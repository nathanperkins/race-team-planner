'use server'

import { verifyAdminSession } from '@/lib/auth-guards'
import { UserFacingError } from '@/lib/errors'
import type { Prisma } from '@/lib/generated/prisma/client'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { createLogger } from '@/lib/logger'
import { deduplicateCarClassNames } from '@/lib/car-class-utils'
import {
  importCustomEventsBatchSchema,
  type ImportCustomEventSubmission,
} from '@/lib/custom-event-import'
import { parseCustomCarClassNames, validateCustomEventForm } from './customEventSchema'

const logger = createLogger('admin-actions')

interface State {
  message: string
}

const MAX_CAR_CLASS_CREATE_ATTEMPTS = 3

class CarClassCreateConflictError extends Error {
  constructor(cause?: unknown) {
    super('Car class creation conflict', cause !== undefined ? { cause } : undefined)
    this.name = 'CarClassCreateConflictError'
  }
}

async function runWithCarClassConflictRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < MAX_CAR_CLASS_CREATE_ATTEMPTS; attempt++) {
    try {
      return await fn()
    } catch (error: unknown) {
      if (
        error instanceof CarClassCreateConflictError &&
        attempt < MAX_CAR_CLASS_CREATE_ATTEMPTS - 1
      ) {
        continue
      }
      throw error
    }
  }
  throw new CarClassCreateConflictError()
}

/**
 * Resolves synced carClassIds and optional custom fallback class names inside an active
 * transaction, verifying synced IDs exist, preferring synced classes (externalId >= 0) on
 * case-insensitive shortName matches, and allocating negative placeholder externalIds on create.
 */
async function resolveCarClassConnections(
  tx: Prisma.TransactionClient,
  carClassIds: string[],
  customClassNames: string[]
): Promise<{ id: string }[]> {
  const uniqueIds = Array.from(new Set(carClassIds))
  const connectedIds = new Set<string>()
  const selectedShortNames = new Set<string>()
  const connections: { id: string }[] = []

  if (uniqueIds.length > 0) {
    const found = await tx.carClass.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, shortName: true },
    })

    if (found.length !== uniqueIds.length) {
      throw new UserFacingError('One or more selected car classes could not be found.')
    }

    const foundById = new Map(found.map((cc) => [cc.id, cc]))
    for (const id of uniqueIds) {
      const cc = foundById.get(id)
      if (!cc || connectedIds.has(cc.id)) continue
      connectedIds.add(cc.id)
      if (cc.shortName) {
        selectedShortNames.add(cc.shortName.trim().toLowerCase())
      }
      connections.push({ id: cc.id })
    }
  }

  const seenCustomNames = new Set<string>()
  for (const rawName of customClassNames) {
    const className = rawName.trim()
    if (!className) continue

    const lowerName = className.toLowerCase()
    if (selectedShortNames.has(lowerName) || seenCustomNames.has(lowerName)) {
      continue
    }
    seenCustomNames.add(lowerName)

    // Prefer synced car classes (externalId >= 0) over negative placeholders
    let carClass = await tx.carClass.findFirst({
      where: { shortName: { equals: className, mode: 'insensitive' } },
      orderBy: { externalId: 'desc' },
    })

    if (!carClass) {
      const minNegativeClass = await tx.carClass.findFirst({
        where: { externalId: { lt: 0 } },
        orderBy: { externalId: 'asc' },
        select: { externalId: true },
      })
      const nextExternalId = (minNegativeClass?.externalId ?? 0) - 1

      try {
        carClass = await tx.carClass.create({
          data: {
            name: className,
            shortName: className,
            externalId: nextExternalId,
          },
        })
      } catch (error: unknown) {
        const dbError = error as { code?: string }
        if (dbError.code === 'P2002') {
          throw new CarClassCreateConflictError(error)
        }
        throw error
      }
    }

    if (carClass && !connectedIds.has(carClass.id)) {
      connectedIds.add(carClass.id)
      if (carClass.shortName) {
        selectedShortNames.add(carClass.shortName.trim().toLowerCase())
      }
      connections.push({ id: carClass.id })
    }
  }

  return connections
}

export async function createCustomEvent(prevState: State, formData: FormData): Promise<State> {
  try {
    const guard = await verifyAdminSession()

    if (!guard.authorized) {
      return { message: 'Unauthorized. Admin access required.' }
    }

    const validation = validateCustomEventForm(formData)
    if (!validation.success) {
      return { message: validation.error }
    }

    const { data, startDates } = validation

    // Sort start dates to find the earliest event start and latest event end
    const sortedStartDates = [...startDates].sort((a, b) => a.getTime() - b.getTime())
    const earliestStart = sortedStartDates[0]

    const duration = data.durationMins ? data.durationMins : 60
    const latestEnd = new Date(
      sortedStartDates[sortedStartDates.length - 1].getTime() + duration * 60000
    )

    const customCarClasses = parseCustomCarClassNames(data.carClasses)

    // Resolve car classes and create the event atomically in a single transaction
    await runWithCarClassConflictRetry(() =>
      prisma.$transaction(async (tx) => {
        const carClassConnections = await resolveCarClassConnections(
          tx,
          data.carClassIds,
          customCarClasses
        )

        const eventData: Prisma.EventCreateInput = {
          name: data.name,
          track: data.track,
          trackConfig: data.trackConfig,
          description: data.description,
          durationMins: data.durationMins,
          licenseGroup: data.licenseGroup,
          tempValue: data.tempValue,
          tempUnits: data.tempUnits,
          relHumidity: data.relHumidity,
          skies: data.skies,
          precipChance: data.precipChance,
          sportingRuleset: data.sportingRuleset,
          startTime: earliestStart,
          endTime: latestEnd,
          races: {
            create: sortedStartDates.map((sd) => ({
              startTime: sd,
              endTime: new Date(sd.getTime() + duration * 60000),
            })),
          },
          ...(carClassConnections.length > 0
            ? {
                carClasses: {
                  connect: carClassConnections,
                },
              }
            : {}),
        }

        await tx.event.create({ data: eventData })
      })
    )

    revalidatePath('/events')
    revalidatePath('/admin')

    return { message: 'Success' }
  } catch (error: unknown) {
    if (error instanceof UserFacingError) {
      return { message: error.message }
    }
    logger.error({ err: error }, 'Error creating custom event')
    return { message: 'Failed to create event. Please try again.' }
  }
}

export type ImportCustomEventsResult =
  | {
      success: true
      importedCount: number
      totalRacesCount: number
      createdEvents: Array<{ id: string; name: string; racesCount: number }>
    }
  | {
      success: false
      error: string
    }

const MAX_NEW_CUSTOM_CAR_CLASSES_PER_BATCH = 50

export async function importCustomEvents(input: {
  events: ImportCustomEventSubmission[]
}): Promise<ImportCustomEventsResult> {
  try {
    const guard = await verifyAdminSession()

    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    const parsed = importCustomEventsBatchSchema.safeParse(input)
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      if (firstIssue) {
        const eventIdx =
          firstIssue.path[0] === 'events' && typeof firstIssue.path[1] === 'number'
            ? firstIssue.path[1]
            : null
        const prefix = eventIdx !== null ? `Event #${eventIdx + 1}: ` : ''
        return { success: false, error: `${prefix}${firstIssue.message}` }
      }
      return { success: false, error: 'Invalid import payload.' }
    }

    const createdEvents = await runWithCarClassConflictRetry(() =>
      prisma.$transaction(
        async (tx) => {
          // 1. Batch-verify all referenced synced carClassIds in a single query
          const allSyncedIds = Array.from(
            new Set(parsed.data.events.flatMap((ev) => ev.carClassIds))
          )
          const syncedById = new Map<string, { id: string; shortName: string }>()

          if (allSyncedIds.length > 0) {
            const foundSynced = await tx.carClass.findMany({
              where: { id: { in: allSyncedIds } },
              select: { id: true, shortName: true },
            })
            if (foundSynced.length !== allSyncedIds.length) {
              throw new UserFacingError('One or more selected car classes could not be found.')
            }
            for (const cc of foundSynced) {
              syncedById.set(cc.id, cc)
            }
          }

          // 2. Collect deduplicated custom class names needed across the batch
          const neededCustomNames = new Map<string, string>()
          for (const ev of parsed.data.events) {
            const evSyncedShortNames = new Set<string>()
            for (const id of ev.carClassIds) {
              const cc = syncedById.get(id)
              if (cc?.shortName) {
                evSyncedShortNames.add(cc.shortName.trim().toLowerCase())
              }
            }
            for (const rawName of ev.customCarClasses) {
              const trimmed = rawName.trim()
              if (!trimmed) continue
              const lower = trimmed.toLowerCase()
              if (!evSyncedShortNames.has(lower) && !neededCustomNames.has(lower)) {
                neededCustomNames.set(lower, trimmed)
              }
            }
          }

          // 3. Resolve existing custom classes in one batched query (preferring synced externalId >= 0)
          const resolvedCustomByLower = new Map<string, { id: string; shortName: string }>()
          if (neededCustomNames.size > 0) {
            const existingMatches = await tx.carClass.findMany({
              where: {
                OR: Array.from(neededCustomNames.values()).map((name) => ({
                  shortName: { equals: name, mode: 'insensitive' as const },
                })),
              },
              orderBy: { externalId: 'desc' },
              select: { id: true, shortName: true },
            })
            for (const cc of existingMatches) {
              const key = cc.shortName.trim().toLowerCase()
              if (key && !resolvedCustomByLower.has(key)) {
                resolvedCustomByLower.set(key, cc)
              }
            }

            const missingNames = Array.from(neededCustomNames.entries()).filter(
              ([lower]) => !resolvedCustomByLower.has(lower)
            )
            if (missingNames.length > MAX_NEW_CUSTOM_CAR_CLASSES_PER_BATCH) {
              throw new UserFacingError(
                `At most ${MAX_NEW_CUSTOM_CAR_CLASSES_PER_BATCH} new custom car classes can be created in a single import.`
              )
            }

            if (missingNames.length > 0) {
              const minNegativeClass = await tx.carClass.findFirst({
                where: { externalId: { lt: 0 } },
                orderBy: { externalId: 'asc' },
                select: { externalId: true },
              })
              let nextExternalId = (minNegativeClass?.externalId ?? 0) - 1

              for (const [lower, className] of missingNames) {
                try {
                  const createdClass = await tx.carClass.create({
                    data: {
                      name: className,
                      shortName: className,
                      externalId: nextExternalId,
                    },
                  })
                  nextExternalId -= 1
                  resolvedCustomByLower.set(lower, {
                    id: createdClass.id,
                    shortName: createdClass.shortName,
                  })
                } catch (error: unknown) {
                  const dbError = error as { code?: string }
                  if (dbError.code === 'P2002') {
                    throw new CarClassCreateConflictError(error)
                  }
                  throw error
                }
              }
            }
          }

          // 4. Create each event and its timeslots using pre-resolved car class connections
          const results: Array<{ id: string; name: string; racesCount: number }> = []

          for (const ev of parsed.data.events) {
            const uniqueTimes = new Map<number, Date>()
            for (const iso of ev.startTimesIso) {
              const date = new Date(iso)
              const timeMs = date.getTime()
              if (Number.isFinite(timeMs) && !uniqueTimes.has(timeMs)) {
                uniqueTimes.set(timeMs, date)
              }
            }

            const sortedStartDates = Array.from(uniqueTimes.values()).sort(
              (a, b) => a.getTime() - b.getTime()
            )
            if (sortedStartDates.length === 0) {
              throw new UserFacingError(`Event "${ev.name}" has no valid start times.`)
            }

            const duration = ev.durationMins ? ev.durationMins : 60
            const earliestStart = sortedStartDates[0]
            const latestEnd = new Date(
              sortedStartDates[sortedStartDates.length - 1].getTime() + duration * 60000
            )

            const connectedIds = new Set<string>()
            const selectedShortNames = new Set<string>()
            const carClassConnections: { id: string }[] = []

            for (const id of ev.carClassIds) {
              const cc = syncedById.get(id)
              if (!cc || connectedIds.has(cc.id)) continue
              connectedIds.add(cc.id)
              if (cc.shortName) selectedShortNames.add(cc.shortName.trim().toLowerCase())
              carClassConnections.push({ id: cc.id })
            }

            for (const rawName of ev.customCarClasses) {
              const lower = rawName.trim().toLowerCase()
              if (!lower || selectedShortNames.has(lower)) continue
              const cc = resolvedCustomByLower.get(lower)
              if (!cc || connectedIds.has(cc.id)) continue
              connectedIds.add(cc.id)
              selectedShortNames.add(lower)
              carClassConnections.push({ id: cc.id })
            }

            const eventData: Prisma.EventCreateInput = {
              name: ev.name,
              track: ev.track,
              trackConfig: ev.trackConfig,
              description: ev.description,
              durationMins: ev.durationMins,
              licenseGroup: ev.licenseGroup,
              sportingRuleset: ev.sportingRuleset,
              tempValue: ev.tempValue,
              tempUnits: ev.tempUnits,
              relHumidity: ev.relHumidity,
              skies: ev.skies,
              precipChance: ev.precipChance,
              startTime: earliestStart,
              endTime: latestEnd,
              races: {
                create: sortedStartDates.map((sd) => ({
                  startTime: sd,
                  endTime: new Date(sd.getTime() + duration * 60000),
                })),
              },
              ...(carClassConnections.length > 0
                ? {
                    carClasses: {
                      connect: carClassConnections,
                    },
                  }
                : {}),
            }

            const created = await tx.event.create({
              data: eventData,
              select: { id: true, name: true },
            })
            results.push({
              id: created.id,
              name: created.name,
              racesCount: sortedStartDates.length,
            })
          }

          return results
        },
        { timeout: 15_000 }
      )
    )

    revalidatePath('/events')
    revalidatePath('/admin')

    const totalRacesCount = createdEvents.reduce((sum, ev) => sum + ev.racesCount, 0)
    logger.info(
      {
        userId: guard.userId,
        importedCount: createdEvents.length,
        totalRacesCount,
      },
      'Imported custom events'
    )

    return {
      success: true,
      importedCount: createdEvents.length,
      totalRacesCount,
      createdEvents,
    }
  } catch (error: unknown) {
    if (error instanceof UserFacingError) {
      return { success: false, error: error.message }
    }
    logger.error({ err: error }, 'Error importing custom events')
    return { success: false, error: 'Failed to import events. Please try again.' }
  }
}

export async function updateCustomEvent(prevState: State, formData: FormData): Promise<State> {
  try {
    const guard = await verifyAdminSession()

    if (!guard.authorized) {
      return { message: 'Unauthorized. Admin access required.' }
    }

    const eventId = formData.get('eventId') as string
    if (!eventId) return { message: 'Event ID is required.' }

    const validation = validateCustomEventForm(formData)
    if (!validation.success) {
      return { message: validation.error }
    }

    const { data, startDates } = validation

    // Sort start dates to find the earliest event start and latest event end
    const sortedStartDates = [...startDates].sort((a, b) => a.getTime() - b.getTime())
    const earliestStart = sortedStartDates[0]

    // Verify event is editable (not synced)
    const existingEvent = await prisma.event.findUnique({
      where: { id: eventId },
      select: { externalId: true, track: true, trackConfig: true },
    })

    if (!existingEvent) return { message: 'Event not found.' }
    if (existingEvent.externalId) {
      return { message: 'Cannot edit synced events. These are managed automatically.' }
    }

    const trackChanged =
      existingEvent.track !== data.track ||
      (existingEvent.trackConfig ?? null) !== (data.trackConfig ?? null)

    // Calculate end time based on duration (default to 1 hour if not provided)
    const duration = data.durationMins ? data.durationMins : 60
    const latestEnd = new Date(
      sortedStartDates[sortedStartDates.length - 1].getTime() + duration * 60000
    )

    const customCarClasses = parseCustomCarClassNames(data.carClasses)

    await runWithCarClassConflictRetry(() =>
      prisma.$transaction(async (tx) => {
        const carClassConnections = await resolveCarClassConnections(
          tx,
          data.carClassIds,
          customCarClasses
        )

        const updateData: Prisma.EventUpdateInput = {
          name: data.name,
          track: data.track,
          trackConfig: data.trackConfig,
          ...(trackChanged ? { iracingTrackId: null } : {}),
          description: data.description,
          durationMins: data.durationMins,
          licenseGroup: data.licenseGroup,
          sportingRuleset: data.sportingRuleset,
          tempValue: data.tempValue,
          tempUnits: data.tempUnits,
          relHumidity: data.relHumidity,
          skies: data.skies,
          precipChance: data.precipChance,
          startTime: earliestStart,
          endTime: latestEnd,
          carClasses: {
            set: carClassConnections,
          },
        }

        await tx.event.update({
          where: { id: eventId },
          data: updateData,
        })

        // Handle races
        const existingRaces = await tx.race.findMany({ where: { eventId } })
        const existingRaceIds = existingRaces.map((r) => r.id)

        const newRaceIdsToKeep: string[] = []

        for (let i = 0; i < startDates.length; i++) {
          const sd = startDates[i]
          const rId = data.raceIds ? data.raceIds[i] : undefined
          const raceEnd = new Date(sd.getTime() + duration * 60000)

          if (rId && existingRaceIds.includes(rId)) {
            // Update existing race
            await tx.race.update({
              where: { id: rId },
              data: { startTime: sd, endTime: raceEnd },
            })
            newRaceIdsToKeep.push(rId)
          } else {
            // Create new race
            const newR = await tx.race.create({
              data: {
                eventId,
                startTime: sd,
                endTime: raceEnd,
              },
            })
            newRaceIdsToKeep.push(newR.id)
          }
        }

        // Delete races that were removed
        const racesToDelete = existingRaceIds.filter((id) => !newRaceIdsToKeep.includes(id))
        if (racesToDelete.length > 0) {
          await tx.race.deleteMany({
            where: { id: { in: racesToDelete } },
          })
        }
      })
    )

    revalidatePath('/events')
    revalidatePath(`/events/${eventId}`)
    revalidatePath('/admin')

    return { message: 'Success' }
  } catch (error: unknown) {
    if (error instanceof UserFacingError) {
      return { message: error.message }
    }
    logger.error({ err: error }, 'Error updating custom event')
    return { message: 'Failed to update event. Please try again.' }
  }
}

export async function deleteCustomEvent(
  eventId: string
): Promise<{ success: boolean; message: string }> {
  try {
    const guard = await verifyAdminSession()

    if (!guard.authorized) {
      return { success: false, message: 'Unauthorized. Admin access required.' }
    }

    // Verify event is editable (not synced)
    const existingEvent = await prisma.event.findUnique({
      where: { id: eventId },
      select: { externalId: true },
    })

    if (!existingEvent) return { success: false, message: 'Event not found.' }
    if (existingEvent.externalId) {
      return {
        success: false,
        message: 'Cannot delete synced events. These are managed automatically.',
      }
    }

    // Delete the event (cascade will delete races and registrations)
    await prisma.event.delete({
      where: { id: eventId },
    })

    revalidatePath('/events')
    revalidatePath('/admin')

    return { success: true, message: 'Event deleted successfully.' }
  } catch (error) {
    logger.error({ err: error }, 'Error deleting custom event')
    return { success: false, message: 'Failed to delete event. Please try again.' }
  }
}

export async function triggerWeeklyReportAction() {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return { success: false, message: 'Unauthorized' }
    }

    const startWindow = new Date()
    const endWindow = new Date()
    endWindow.setDate(endWindow.getDate() + 7)

    const events = await prisma.event.findMany({
      where: {
        startTime: {
          gte: startWindow,
          lt: endWindow,
        },
      },
      include: {
        races: {
          include: {
            registrations: {
              include: {
                user: {
                  select: {
                    name: true,
                    accounts: {
                      where: { provider: 'discord' },
                      select: { providerAccountId: true },
                    },
                  },
                },
                carClass: { select: { name: true, shortName: true, alias: true } },
                manualDriver: { select: { name: true, image: true } },
              },
            },
          },
        },
        carClasses: true,
      },
      orderBy: {
        startTime: 'asc',
      },
    })

    if (events.length === 0) {
      return { success: true, message: 'No events found for the upcoming 7 days.', count: 0 }
    }

    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'

    const formattedEvents = events.map((event) => {
      const registeredClasses: Array<{
        name: string
        shortName?: string | null
        alias?: string | null
      }> = []
      const registeredUserMap = new Map<string, { name: string; discordId?: string }>()
      const raceTimes: Date[] = []

      event.races.forEach((race) => {
        raceTimes.push(race.startTime)
        race.registrations.forEach((reg) => {
          registeredClasses.push(reg.carClass)
          if (reg.user?.name) {
            const discordId = reg.user.accounts[0]?.providerAccountId
            registeredUserMap.set(reg.user.name, { name: reg.user.name, discordId })
          } else if (reg.manualDriver?.name) {
            registeredUserMap.set(reg.manualDriver.name, { name: reg.manualDriver.name })
          }
        })
      })

      event.carClasses.forEach((cc) => registeredClasses.push(cc))

      return {
        name: event.name,
        track: event.track,
        durationMins: event.durationMins,
        startTime: event.startTime,
        endTime: event.endTime,
        raceTimes: raceTimes,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        carClasses: deduplicateCarClassNames(registeredClasses).sort((a, b) => a.localeCompare(b)),
        registeredUsers: Array.from(registeredUserMap.values()),
        eventUrl: `${baseUrl}/events?eventId=${event.id}`,
      }
    })

    const { sendWeeklyScheduleNotification, verifyNotificationsChannel, verifyGuildAccess } =
      await import('@/lib/discord')
    const success = await sendWeeklyScheduleNotification(formattedEvents)

    let locationInfo = ''
    if (success) {
      const [channel, guild] = await Promise.all([
        verifyNotificationsChannel(),
        verifyGuildAccess(),
      ])
      const channelName = channel?.name || 'Unknown Channel'
      const guildName = guild?.name || 'Unknown Server'
      locationInfo = `\nSent to #${channelName} in ${guildName}.`
    }

    return {
      success,
      count: events.length,
      message: success
        ? `Notification sent successfully!${locationInfo}`
        : 'Failed to send notification via Discord API.',
    }
  } catch (error) {
    logger.error({ err: error }, 'Error triggering weekly report')
    return { success: false, message: 'Internal server error' }
  }
}

export async function backfillDiscordNicknamesAction() {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return { success: false, message: 'Unauthorized' }
    }

    const accounts = await prisma.account.findMany({
      where: { provider: 'discord' },
      select: { providerAccountId: true, userId: true, user: { select: { name: true } } },
    })

    const { checkGuildMembership } = await import('@/lib/discord')

    const validAccounts = accounts.filter((a): a is typeof a & { providerAccountId: string } =>
      Boolean(a.providerAccountId)
    )
    let skipped = accounts.length - validAccounts.length
    let failed = 0

    // Fetch nicknames sequentially to avoid overwhelming the Discord API rate limits
    const toUpdate: { userId: string; nick: string }[] = []
    for (const account of validAccounts) {
      try {
        const res = await checkGuildMembership(account.providerAccountId)
        if (res.nick && res.nick !== account.user.name) {
          toUpdate.push({ userId: account.userId, nick: res.nick })
        } else {
          skipped++
        }
      } catch (err) {
        logger.error(
          { err, discordId: account.providerAccountId },
          'Failed to fetch Discord nickname'
        )
        failed++
      }
    }

    // Batch all DB writes in a single transaction
    if (toUpdate.length > 0) {
      await prisma.$transaction(
        toUpdate.map(({ userId, nick }) =>
          prisma.user.update({ where: { id: userId }, data: { name: nick } })
        )
      )
    }

    return {
      success: true,
      message: `Done. Updated: ${toUpdate.length}, Skipped (no nick or already current): ${skipped}, Failed: ${failed}.`,
    }
  } catch (error) {
    logger.error({ err: error }, 'Error running Discord nickname backfill')
    return { success: false, message: 'Internal server error' }
  }
}
