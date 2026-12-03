'use server'

import { verifyAdminSession } from '@/lib/auth-guards'
import { UserFacingError } from '@/lib/errors'
import type { Prisma } from '@/lib/generated/prisma/client'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { createLogger } from '@/lib/logger'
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
      select: { externalId: true },
    })

    if (!existingEvent) return { message: 'Event not found.' }
    if (existingEvent.externalId) {
      return { message: 'Cannot edit synced events. These are managed automatically.' }
    }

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
          description: data.description,
          durationMins: data.durationMins,
          licenseGroup: data.licenseGroup,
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
                carClass: { select: { name: true } },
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
      const registeredClasses = new Set<string>()
      const registeredUserMap = new Map<string, { name: string; discordId?: string }>()
      const raceTimes: Date[] = []

      event.races.forEach((race) => {
        raceTimes.push(race.startTime)
        race.registrations.forEach((reg) => {
          registeredClasses.add(reg.carClass.name)
          if (reg.user?.name) {
            const discordId = reg.user.accounts[0]?.providerAccountId
            registeredUserMap.set(reg.user.name, { name: reg.user.name, discordId })
          } else if (reg.manualDriver?.name) {
            registeredUserMap.set(reg.manualDriver.name, { name: reg.manualDriver.name })
          }
        })
      })

      event.carClasses.forEach((cc) => registeredClasses.add(cc.name))

      return {
        name: event.name,
        track: event.track,
        startTime: event.startTime,
        endTime: event.endTime,
        raceTimes: raceTimes,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        carClasses: Array.from(registeredClasses).sort(),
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

    const validAccounts = accounts.filter((a) => a.providerAccountId)
    let skipped = accounts.length - validAccounts.length
    let failed = 0

    // Fetch nicknames sequentially to avoid overwhelming the Discord API rate limits
    const toUpdate: { userId: string; nick: string }[] = []
    for (const account of validAccounts) {
      try {
        const res = await checkGuildMembership(account.providerAccountId!)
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
