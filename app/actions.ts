'use server'

import { randomUUID } from 'node:crypto'
import { auth } from '@/lib/auth'
import { isVerifiedAdmin } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { CURRENT_EXPECTATIONS_VERSION } from '@/lib/config'
import { getAutoMaxDriversPerTeam, getRaceDurationMinutes, isMockUser } from '@/lib/utils'
import { Prisma } from '@/lib/generated/prisma/client'
import { TeamAssignmentStrategy } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import { UserFacingError } from '@/lib/errors'
import {
  buildDiscordWebLink,
  createOrUpdateTeamThread,
  postRosterChangeNotifications,
  refreshAllTeamThreads,
  sendRegistrationNotification,
  sendTeamThreadStrategyLinkNotification,
} from '@/lib/discord'
import { resolveAppBaseUrl, resolveStrategyLinkChangeAction } from '@/lib/discord-utils'
import {
  extractSnapshotCarClassByTeamId,
  isPlainRecord,
  resolveRaceTeamThreads,
} from '@/lib/discord-thread-map'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { validateIRacePlanUrl } from '@/lib/iraceplan-utils'
import { isValidRouteId } from '@/lib/validation'
import {
  loadRaceAssignmentData,
  refreshAllEventDiscordThreads,
  refreshEventDiscussionThread,
  sendTeamsAssignmentNotificationWithData,
  type DroppedRegistrationSnapshot,
  type RefreshAllEventDiscordThreadsResult,
  type RefreshDiscordThreadFailure,
} from '@/lib/services/team-notification-service'
import { findOverlappingRegistrations, type OverlappingRaceInfo } from '@/lib/registration-utils'

export type {
  DroppedRegistrationSnapshot,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
}

const logger = createLogger('actions')

const RegistrationSchema = z.object({
  raceId: z.string().min(1).max(64),
  carClassId: z.string().min(1, 'Car class is required').max(64),
})

const SaveRaceRegistrationUpdateSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

const SaveRaceNewTeamsSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      name: z.string().trim().min(1).max(100),
    })
  )
  .max(100)

const SaveRaceTeamNameOverridesSchema = z
  .record(z.string().min(1).max(64), z.string().trim().max(100))
  .refine((overrides) => Object.keys(overrides).length <= 100, 'Too many team name overrides')

const SaveRacePendingAdditionsSchema = z
  .array(
    z.object({
      tempId: z.string().max(64).optional(),
      userId: z.string().min(1).max(64).nullable().optional(),
      manualDriverId: z.string().min(1).max(64).nullable().optional(),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

const SaveRacePendingDropsSchema = z.array(z.string().min(1).max(64)).max(500)

const SaveRaceTeamsSchema = z
  .array(
    z.object({
      teamId: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
    })
  )
  .max(100)

type RaceTeamUpsertDb = {
  raceTeam?: {
    upsert?: typeof prisma.raceTeam.upsert
  }
}

async function upsertRaceTeamSlot(
  db: RaceTeamUpsertDb,
  raceId: string,
  teamId: string,
  carClassId: string
): Promise<string | null> {
  if (typeof db.raceTeam?.upsert !== 'function') return null
  const raceTeam = await db.raceTeam.upsert({
    where: { raceId_teamId: { raceId, teamId } },
    create: { raceId, teamId, carClassId },
    update: { carClassId },
    select: { id: true },
  })
  return raceTeam?.id ?? null
}

type State = {
  message: string
  errors?: Record<string, string[]>
  timestamp?: number
}

type RegisterForRaceState = State & {
  overlappingRaces?: OverlappingRaceInfo[]
}

function isRegistrationUserForeignKeyError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code !== 'P2003') return false
  return JSON.stringify(error.meta ?? {}).includes('Registration_userId_fkey')
}

async function getOtherRegisteredDriversForRace(
  raceId: string,
  excludeRegistrationId: string
): Promise<Array<{ name: string; carClassId?: string; carClassName: string; discordId?: string }>> {
  const registrations =
    (await prisma.registration.findMany({
      where: {
        raceId,
        id: { not: excludeRegistrationId },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        carClassId: true,
        carClass: {
          select: {
            name: true,
            shortName: true,
            alias: true,
          },
        },
        user: {
          select: {
            name: true,
            image: true,
            accounts: {
              where: { provider: 'discord' },
              select: { providerAccountId: true },
            },
          },
        },
        manualDriver: {
          select: {
            name: true,
            irating: true,
          },
        },
      },
    })) ?? []

  return registrations
    .map((reg) => {
      const name = reg.user?.name || reg.manualDriver?.name || ''
      if (!name) return null
      const carClassName = getCarClassDisplayName(reg.carClass)
      if (!carClassName) return null
      const discordId = reg.user?.accounts?.[0]?.providerAccountId
      return {
        name,
        ...(reg.carClassId ? { carClassId: reg.carClassId } : {}),
        carClassName,
        ...(discordId ? { discordId } : {}),
      }
    })
    .filter(
      (
        entry
      ): entry is { name: string; carClassId?: string; carClassName: string; discordId?: string } =>
        !!entry
    )
}

async function getAutoTeamId(
  raceId: string,
  carClassId: string,
  options?: {
    excludeRegistrationId?: string
    maxDriversPerTeam?: number | null
  }
): Promise<string | null> {
  const excludeRegistrationId = options?.excludeRegistrationId
  const [registrations, existingRaceTeams] = await Promise.all([
    prisma.registration.findMany({
      where: {
        raceId,
        ...(excludeRegistrationId ? { id: { not: excludeRegistrationId } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: { carClassId: true, teamId: true },
    }),
    typeof prisma.raceTeam?.findMany === 'function'
      ? prisma.raceTeam.findMany({
          where: { raceId },
          select: { teamId: true, carClassId: true },
        })
      : Promise.resolve([]),
  ])

  let maxDriversPerTeam = options?.maxDriversPerTeam ?? null
  if (maxDriversPerTeam === undefined || maxDriversPerTeam === null) {
    const race = await prisma.race.findUnique({
      where: { id: raceId },
      select: { maxDriversPerTeam: true, startTime: true, endTime: true },
    })
    if (race) {
      maxDriversPerTeam =
        race.maxDriversPerTeam ??
        getAutoMaxDriversPerTeam(getRaceDurationMinutes(race.startTime, race.endTime))
    }
  }

  const usedTeamIds = new Set<string>()
  const teamCounts = new Map<string, number>()

  for (const raceTeam of existingRaceTeams ?? []) {
    if (raceTeam.carClassId === carClassId) {
      teamCounts.set(raceTeam.teamId, 0)
    } else {
      usedTeamIds.add(raceTeam.teamId)
    }
  }

  for (const reg of registrations) {
    if (!reg.teamId) continue
    if (reg.carClassId === carClassId && !usedTeamIds.has(reg.teamId)) {
      teamCounts.set(reg.teamId, (teamCounts.get(reg.teamId) || 0) + 1)
    } else if (reg.carClassId !== carClassId) {
      usedTeamIds.add(reg.teamId)
    }
  }

  const teams = await prisma.team.findMany({
    orderBy: { name: 'asc' },
    select: { id: true },
  })

  if (teamCounts.size === 0) {
    const nextTeam = teams.find((team) => !usedTeamIds.has(team.id))
    return nextTeam?.id || null
  }

  const sortedTeams = Array.from(teamCounts.entries()).sort((a, b) => a[1] - b[1])
  const hasCapacity =
    !maxDriversPerTeam || sortedTeams.some(([, count]) => count < maxDriversPerTeam)

  if (hasCapacity) {
    return sortedTeams[0]?.[0] || null
  }

  const nextTeam = teams.find((team) => !usedTeamIds.has(team.id) && !teamCounts.has(team.id))
  if (nextTeam) return nextTeam.id

  return sortedTeams[0]?.[0] || null
}

async function rebalanceTeamsForClass(
  raceId: string,
  carClassId: string,
  maxDriversPerTeam: number | null,
  strategy: TeamAssignmentStrategy | null
) {
  if (!maxDriversPerTeam || maxDriversPerTeam < 1) return

  const [registrations, existingRaceTeams] = await Promise.all([
    prisma.registration.findMany({
      where: { raceId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        teamId: true,
        raceTeamId: true,
        carClassId: true,
        user: {
          select: {
            racerStats: {
              select: {
                categoryId: true,
                category: true,
                irating: true,
              },
            },
          },
        },
      },
    }),
    typeof prisma.raceTeam?.findMany === 'function'
      ? prisma.raceTeam.findMany({
          where: { raceId },
          select: { id: true, teamId: true, carClassId: true },
        })
      : Promise.resolve([]),
  ])

  const classRegistrations = registrations.filter((reg) => reg.carClassId === carClassId)
  if (classRegistrations.length === 0) return

  const usedTeamIds = new Set<string>()
  const raceTeamSeedIds = new Set<string>()
  for (const raceTeam of existingRaceTeams ?? []) {
    if (raceTeam.carClassId === carClassId) {
      raceTeamSeedIds.add(raceTeam.teamId)
    } else {
      usedTeamIds.add(raceTeam.teamId)
    }
  }
  for (const reg of registrations) {
    if (reg.teamId && reg.carClassId !== carClassId) {
      usedTeamIds.add(reg.teamId)
    }
  }

  const teams = await prisma.team.findMany({
    orderBy: { name: 'asc' },
    select: { id: true },
  })

  const teamIdsForClass = Array.from(
    new Set([
      ...raceTeamSeedIds,
      ...(classRegistrations.map((reg) => reg.teamId).filter(Boolean) as string[]),
    ])
  ).filter((id) => !usedTeamIds.has(id))

  if (teamIdsForClass.length === 0) {
    const firstTeam = teams.find((team) => !usedTeamIds.has(team.id))
    if (!firstTeam) return
    teamIdsForClass.push(firstTeam.id)
  }

  const requiredTeams = Math.ceil(classRegistrations.length / maxDriversPerTeam)
  if (requiredTeams > teamIdsForClass.length) {
    const availableTeamIds = teams
      .map((team) => team.id)
      .filter((id) => !usedTeamIds.has(id) && !teamIdsForClass.includes(id))

    for (const id of availableTeamIds) {
      teamIdsForClass.push(id)
      if (teamIdsForClass.length >= requiredTeams) break
    }
  }

  let orderedTeamIds = teams.map((team) => team.id).filter((id) => teamIdsForClass.includes(id))

  if (requiredTeams < orderedTeamIds.length) {
    orderedTeamIds = orderedTeamIds.slice(0, requiredTeams)
  }

  if (orderedTeamIds.length === 0) return

  // Ensure canonical RaceTeam rows exist for every target team before linking registrations
  const raceTeamIdByTeamId = new Map<string, string>()
  for (const teamId of orderedTeamIds) {
    const raceTeamId = await upsertRaceTeamSlot(prisma, raceId, teamId, carClassId)
    if (raceTeamId) {
      raceTeamIdByTeamId.set(teamId, raceTeamId)
    }
  }

  const updates: Promise<unknown>[] = []

  if (strategy === TeamAssignmentStrategy.BALANCED_IRATING) {
    const withRatings = classRegistrations.map((reg) => {
      const stats = reg.user?.racerStats || []
      const preferred =
        stats.find((s) => s.categoryId === 5) ||
        stats.find((s) => s.category?.toLowerCase() === 'sports car') ||
        stats[0]
      return {
        ...reg,
        rating: preferred?.irating ?? 0,
      }
    })

    const sortedByRating = withRatings.sort((a, b) => b.rating - a.rating)

    const teamBuckets = orderedTeamIds.map((id) => ({
      id,
      total: 0,
      count: 0,
      regs: [] as typeof sortedByRating,
    }))

    for (const entry of sortedByRating) {
      const candidates = teamBuckets.filter((team) => team.count < maxDriversPerTeam)
      const available = candidates.length > 0 ? candidates : teamBuckets

      let target = available[0]
      for (const team of available) {
        if (team.total < target.total) {
          target = team
        }
      }

      target.total += entry.rating
      target.count += 1
      target.regs.push(entry)
    }

    const computeGap = () => {
      const avgs = teamBuckets.map((team) => (team.count === 0 ? 0 : team.total / team.count))
      return Math.max(...avgs) - Math.min(...avgs)
    }

    let improved = true
    let guard = 0
    while (improved && guard < 50) {
      guard += 1
      improved = false
      let bestSwap: {
        a: number
        b: number
        i: number
        j: number
        delta: number
      } | null = null
      const currentGap = computeGap()

      for (let a = 0; a < teamBuckets.length; a += 1) {
        for (let b = a + 1; b < teamBuckets.length; b += 1) {
          const teamA = teamBuckets[a]
          const teamB = teamBuckets[b]
          for (let i = 0; i < teamA.regs.length; i += 1) {
            for (let j = 0; j < teamB.regs.length; j += 1) {
              const ra = teamA.regs[i].rating
              const rb = teamB.regs[j].rating
              const nextTotalA = teamA.total - ra + rb
              const nextTotalB = teamB.total - rb + ra
              const avgA = teamA.count === 0 ? 0 : nextTotalA / teamA.count
              const avgB = teamB.count === 0 ? 0 : nextTotalB / teamB.count
              const avgs = teamBuckets.map((team, idx) => {
                if (idx === a) return avgA
                if (idx === b) return avgB
                return team.count === 0 ? 0 : team.total / team.count
              })
              const gap = Math.max(...avgs) - Math.min(...avgs)
              const delta = currentGap - gap
              if (delta > 1 && (!bestSwap || delta > bestSwap.delta)) {
                bestSwap = { a, b, i, j, delta }
              }
            }
          }
        }
      }

      if (bestSwap) {
        const teamA = teamBuckets[bestSwap.a]
        const teamB = teamBuckets[bestSwap.b]
        const entryA = teamA.regs[bestSwap.i]
        const entryB = teamB.regs[bestSwap.j]
        if (!entryA || !entryB) {
          break
        }
        teamA.regs[bestSwap.i] = entryB
        teamB.regs[bestSwap.j] = entryA
        teamA.total = teamA.total - entryA.rating + entryB.rating
        teamB.total = teamB.total - entryB.rating + entryA.rating
        improved = true
      }
    }

    for (const team of teamBuckets) {
      const targetRaceTeamId = raceTeamIdByTeamId.get(team.id) ?? null
      for (const entry of team.regs) {
        if (!entry) continue
        if (
          entry.teamId !== team.id ||
          (targetRaceTeamId && entry.raceTeamId !== targetRaceTeamId)
        ) {
          updates.push(
            prisma.registration.update({
              where: { id: entry.id },
              data: {
                teamId: team.id,
                ...(targetRaceTeamId ? { raceTeamId: targetRaceTeamId } : {}),
              },
            })
          )
        }
      }
    }
  } else {
    const baseCount = Math.floor(classRegistrations.length / orderedTeamIds.length)
    let remainder = classRegistrations.length % orderedTeamIds.length
    let regIndex = 0

    for (const teamId of orderedTeamIds) {
      const targetCount = baseCount + (remainder > 0 ? 1 : 0)
      if (remainder > 0) remainder -= 1
      const targetRaceTeamId = raceTeamIdByTeamId.get(teamId) ?? null

      for (let i = 0; i < targetCount; i += 1) {
        const reg = classRegistrations[regIndex]
        regIndex += 1
        if (
          reg &&
          (reg.teamId !== teamId || (targetRaceTeamId && reg.raceTeamId !== targetRaceTeamId))
        ) {
          updates.push(
            prisma.registration.update({
              where: { id: reg.id },
              data: {
                teamId,
                ...(targetRaceTeamId ? { raceTeamId: targetRaceTeamId } : {}),
              },
            })
          )
        }
      }
    }
  }

  if (updates.length > 0) {
    await Promise.all(updates)
  }
}

export async function registerForRace(
  prevState: RegisterForRaceState,
  formData: FormData
): Promise<RegisterForRaceState> {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized' }
  }

  const rawRaceId = formData.get('raceId')
  if (!rawRaceId) return { message: 'Race ID required' }

  const validatedFields = RegistrationSchema.safeParse({
    raceId: rawRaceId,
    carClassId: formData.get('carClassId'),
  })

  if (!validatedFields.success) {
    return { message: 'Invalid fields', errors: validatedFields.error.flatten().fieldErrors }
  }

  const { raceId, carClassId } = validatedFields.data

  const racePromise = prisma.race.findUnique({
    where: { id: raceId },
    select: {
      startTime: true,
      endTime: true,
      eventId: true,
      maxDriversPerTeam: true,
      teamsAssigned: true,
      teamAssignmentStrategy: true,
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          durationMins: true,
          tempValue: true,
          precipChance: true,
          carClasses: {
            select: { id: true },
          },
        },
      },
    },
  })

  const userPromise = prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      expectationsVersion: true,
      iracingCustomerId: true,
      name: true,
      email: true,
      image: true,
      accounts: {
        where: { provider: 'discord' },
        select: { providerAccountId: true },
      },
    },
  })

  const [user, race] = await Promise.all([userPromise, racePromise])

  if (!race) return { message: 'Race not found' }
  if (new Date() > race.endTime) {
    return { message: 'Usage of time machine detected! This race has already finished.' }
  }

  if (!user || (user.expectationsVersion ?? 0) < CURRENT_EXPECTATIONS_VERSION) {
    return { message: 'You must agree to the team expectations before signing up.' }
  }

  if (!user.iracingCustomerId && !isMockUser(user)) {
    return { message: 'You must link your iRacing Customer ID in your profile before signing up.' }
  }

  const allowedCarClassIds = race.event.carClasses?.map((c) => c.id).filter(Boolean)
  if (
    allowedCarClassIds &&
    allowedCarClassIds.length > 0 &&
    !allowedCarClassIds.includes(carClassId)
  ) {
    return { message: 'Invalid car class for this event' }
  }

  try {
    const teamId = null

    const [registration, existingOverlappingRegs] = await Promise.all([
      prisma.registration.create({
        data: {
          userId: session.user.id,
          raceId,
          carClassId,
          teamId,
        },
      }),
      prisma.registration
        .findMany({
          where: {
            userId: session.user.id,
            raceId: { not: raceId },
            race: {
              startTime: { lt: race.endTime },
              endTime: { gt: race.startTime },
            },
          },
          select: {
            raceId: true,
            race: {
              select: {
                startTime: true,
                endTime: true,
                eventId: true,
                event: {
                  select: {
                    name: true,
                    track: true,
                  },
                },
              },
            },
          },
          orderBy: {
            race: {
              startTime: 'asc',
            },
          },
        })
        .then((rows) => rows ?? [])
        .catch((overlapError) => {
          logger.warn(
            { err: overlapError, raceId, userId: session.user.id },
            'Failed to check overlapping registrations'
          )
          return []
        }),
    ])

    const overlappingRaces = findOverlappingRegistrations(
      {
        raceId,
        startTime: race.startTime,
        endTime: race.endTime,
      },
      existingOverlappingRegs
        .filter((reg): reg is typeof reg & { race: NonNullable<typeof reg.race> } =>
          Boolean(reg?.raceId && reg?.race?.startTime && reg?.race?.endTime && reg?.race?.event)
        )
        .map((reg) => ({
          raceId: reg.raceId,
          eventId: reg.race.eventId,
          eventName: reg.race.event.name,
          track: reg.race.event.track,
          startTime: reg.race.startTime,
          endTime: reg.race.endTime,
        }))
    )

    // Send Discord notification (non-blocking)
    try {
      const baseUrl = resolveAppBaseUrl()
      // Ensure event-level discussion thread exists as soon as the first driver signs up.
      const discussionThreadId = await refreshEventDiscussionThread({
        eventId: race.eventId,
        eventName: race.event.name,
        track: race.event.track,
        trackConfig: race.event.trackConfig,
        ...(race.event.durationMins !== undefined ? { durationMins: race.event.durationMins } : {}),
        tempValue: race.event.tempValue,
        precipChance: race.event.precipChance,
      }).then((thread) => thread.threadId)

      const discordAccount = user.accounts[0]

      // Only send notification if we have both thread ID and guild ID
      const guildId = process.env.DISCORD_GUILD_ID
      if (discussionThreadId && guildId) {
        const otherRegisteredDrivers = getOtherRegisteredDriversForRace(raceId, registration.id)
        const carClass = prisma.carClass.findUniqueOrThrow({
          where: { id: carClassId },
          select: { name: true, shortName: true, alias: true },
        })

        const [resolvedDrivers, resolvedCarClass] = await Promise.all([
          otherRegisteredDrivers,
          carClass,
        ])
        await sendRegistrationNotification({
          userName: user.name || 'Unknown User',
          userAvatarUrl: user.image || undefined,
          eventName: race.event.name,
          raceStartTime: race.startTime,
          ...(race.event.durationMins !== undefined
            ? { durationMins: race.event.durationMins }
            : {}),
          carClassId,
          carClassName: getCarClassDisplayName(resolvedCarClass),
          eventUrl: `${baseUrl}/events?eventId=${race.event.id}`,
          discordUser: discordAccount?.providerAccountId
            ? {
                id: discordAccount.providerAccountId,
                name: user.name || 'Unknown',
              }
            : undefined,
          otherRegisteredDrivers: resolvedDrivers,
          threadId: discussionThreadId,
          guildId,
          track: race.event.track ?? undefined,
          trackConfig: race.event.trackConfig ?? undefined,
        })
      }
    } catch (notificationError) {
      // Log but don't fail the registration if notification fails
      logger.error({ err: notificationError }, 'Failed to send Discord notification')
    }

    revalidatePath('/events')
    revalidatePath(`/events/${race.eventId}`)
    revalidatePath(`/users/${session.user.id}/registrations`)
    revalidatePath(`/drivers/${session.user.id}`)
    return overlappingRaces.length > 0
      ? { message: 'Success', overlappingRaces }
      : { message: 'Success' }
  } catch (e) {
    logger.error({ err: e }, 'Registration error')
    if (isRegistrationUserForeignKeyError(e)) {
      return {
        message:
          'Your account could not be found in the database. Please sign out, sign back in, and try again.',
      }
    }
    return { message: 'Failed to register. You might be already registered for this race.' }
  }
}

export async function deleteRegistration(registrationId: string): Promise<void> {
  const session = await auth()
  if (!session || !session.user?.id) {
    throw new Error('Not authenticated')
  }

  if (!registrationId) {
    throw new Error('Registration ID required')
  }

  try {
    const registration = await prisma.registration.findUnique({
      where: {
        id: registrationId,
      },
      select: {
        id: true,
        userId: true,
        teamId: true,
        team: { select: { id: true, name: true, alias: true } },
        user: { select: { name: true } },
        manualDriver: { select: { name: true } },
        carClass: { select: { name: true, shortName: true, alias: true } },
        race: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            eventId: true,
            discordTeamsSnapshot: true,
            raceTeams: {
              select: {
                id: true,
                teamId: true,
                carClassId: true,
                discordThreadId: true,
              },
            },
            // Fetch event thread metadata and sibling registrations in a single round-trip
            event: {
              select: {
                discordTeamsThreadId: true,
                discordTeamThreads: true,
                races: {
                  select: {
                    registrations: { select: { id: true, userId: true } },
                  },
                },
              },
            },
          },
        },
      },
    })

    if (!registration) {
      // Nothing to delete because there is no registration associated with the user.
      return
    }

    const isAdmin = await isVerifiedAdmin(session)
    const isOwner = registration.userId === session.user.id

    if (!isAdmin && !isOwner) {
      throw new Error('Unauthorized to delete this registration')
    }

    if (registration.race && new Date() > registration.race.endTime) {
      throw new Error('Cannot drop from a completed race')
    }

    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'

    const deletePromise = prisma.registration.delete({
      where: {
        id: registrationId,
      },
    })

    const parallelWork: Array<Promise<unknown>> = [deletePromise]

    // Keep race.discordTeamsSnapshot in sync so subsequent Team Modal saves do not emit a
    // duplicate drop notification for a registration that already dropped here.
    const existingSnapshot = registration.race.discordTeamsSnapshot
    if (isPlainRecord(existingSnapshot) && registrationId in existingSnapshot) {
      const updatedSnapshot = { ...existingSnapshot }
      delete updatedSnapshot[registrationId]
      parallelWork.push(
        prisma.race.update({
          where: { id: registration.race.id },
          data: { discordTeamsSnapshot: updatedSnapshot as Prisma.InputJsonValue },
        })
      )
    }

    // Emit roster-change notifications for user/admin drops without blocking the drop flow.
    try {
      const raceStartTime = registration.race.startTime
      const eventThreadId = registration.race.event?.discordTeamsThreadId ?? null
      const teamThreads = resolveRaceTeamThreads(
        registration.race.raceTeams,
        registration.race.event?.discordTeamThreads,
        registration.race.id
      )
      if (eventThreadId) {
        // Count how many OTHER registrations this user still has in the same event.
        // Computed locally from data already fetched in findUnique — no extra round-trip.
        const stillRegisteredCount = registration.userId
          ? (registration.race.event?.races ?? [])
              .flatMap((r) => r.registrations)
              .filter((r) => r.userId === registration.userId && r.id !== registrationId).length
          : 0

        const carClassName = getCarClassDisplayName(registration.carClass) || undefined

        const teamThreadIds = Object.keys(teamThreads)
        const teamsPromise =
          teamThreadIds.length > 0
            ? prisma.team.findMany({
                select: { id: true, name: true, alias: true },
                where: {
                  id: { in: teamThreadIds },
                },
              })
            : Promise.resolve([])

        const driverName =
          registration.user?.name || registration.manualDriver?.name || 'Unknown Driver'
        const actorName = session.user.name || driverName

        const rosterUpdate = teamsPromise.then((teams) => {
          const teamNameById = new Map(teams.map((team) => [team.id, team.alias || team.name]))
          const fromTeam = registration.team?.alias || registration.team?.name || 'Unassigned'
          return postRosterChangeNotifications(
            eventThreadId,
            [
              {
                type: 'dropped',
                driverName,
                fromTeam,
                stillRegisteredCount,
                ...(carClassName ? { carClassName } : {}),
              },
            ],
            process.env.DISCORD_BOT_TOKEN || '',
            actorName,
            raceStartTime,
            teamThreads,
            teamNameById
          )
        })
        parallelWork.push(rosterUpdate)

        // Update the main event discussion post and team discussion posts to reflect the drop
        const races = deletePromise.then(() =>
          prisma.race.findMany({
            where: { eventId: registration.race.eventId },
            select: {
              id: true,
              startTime: true,
              endTime: true,
              eventId: true,
              raceTeams: {
                select: {
                  id: true,
                  teamId: true,
                  carClassId: true,
                  discordThreadId: true,
                  discordMainMessageId: true,
                  iracePlanUrl: true,
                  team: { select: { id: true, name: true, alias: true } },
                  carClass: { select: { id: true, name: true, shortName: true, alias: true } },
                },
              },
              registrations: {
                select: {
                  id: true,
                  teamId: true,
                  user: {
                    select: {
                      name: true,
                      image: true,
                      accounts: { select: { provider: true, providerAccountId: true } },
                      racerStats: { select: { categoryId: true, category: true, irating: true } },
                    },
                  },
                  manualDriver: { select: { name: true, irating: true } },
                  team: {
                    select: {
                      id: true,
                      name: true,
                      alias: true,
                    },
                  },
                  carClass: { select: { name: true, shortName: true, alias: true } },
                },
              },
              event: {
                select: {
                  id: true,
                  name: true,
                  track: true,
                  trackConfig: true,
                  durationMins: true,
                  tempValue: true,
                  precipChance: true,
                  sportingRuleset: true,
                  discordTeamsThreadId: true,
                  discordMainMessageId: true,
                  discordTeamThreads: true,
                  carClasses: { select: { name: true, shortName: true, alias: true } },
                  customCarClasses: true,
                },
              },
            },
            orderBy: { startTime: 'asc' },
          })
        )

        const updateEventThread = races.then((allRaces) => {
          if (allRaces.length > 0 && allRaces[0].event) {
            return refreshEventDiscussionThread({
              eventId: registration.race.eventId,
              existingThreadId: eventThreadId,
              preloaded: {
                event: allRaces[0].event,
                races: allRaces,
              },
            })
          }
        })

        parallelWork.push(updateEventThread as Promise<void>)

        // Update team discussion posts strictly for the dropped race timeslot
        if (teamThreadIds.length > 0) {
          const fallbackCarClassByTeamId = extractSnapshotCarClassByTeamId(existingSnapshot)
          if (registration.teamId && carClassName) {
            fallbackCarClassByTeamId[registration.teamId] = carClassName
          }
          const guildId = process.env.DISCORD_GUILD_ID
          const mainEventThreadUrl = guildId
            ? buildDiscordWebLink({ guildId, threadId: eventThreadId })
            : undefined

          const refreshTeamThreads = Promise.all([races, teamsPromise]).then(
            async ([allRaces, teams]) => {
              const droppedRaceOnly = allRaces.filter((r) => r.id === registration.race.id)
              const droppedRace = droppedRaceOnly[0]
              const raceTeamByTeamId = new Map(
                (droppedRace?.raceTeams ?? []).map((rt) => [rt.teamId, rt])
              )
              const remainingMembersByTeamId = new Map<string, number>()
              for (const reg of droppedRace?.registrations ?? []) {
                if (reg.teamId) {
                  remainingMembersByTeamId.set(
                    reg.teamId,
                    (remainingMembersByTeamId.get(reg.teamId) ?? 0) + 1
                  )
                }
              }
              const teamMainMessageIds: Record<string, string | null> = {}
              for (const [teamId, threadId] of Object.entries(teamThreads)) {
                const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
                if (canonicalRaceTeam?.discordThreadId === threadId) {
                  teamMainMessageIds[teamId] = canonicalRaceTeam.discordMainMessageId ?? null
                }
              }

              const threadResults = await refreshAllTeamThreads(
                racesWithTeams(droppedRaceOnly),
                teamThreads,
                process.env.DISCORD_BOT_TOKEN || '',
                baseUrl,
                {
                  raceId: registration.race.id,
                  allTeams: teams.map((t) => ({ id: t.id, name: t.name, alias: t.alias ?? null })),
                  fallbackCarClassByTeamId,
                  teamMainMessageIds,
                  actorName,
                  mainEventThreadUrl,
                }
              )

              if (
                threadResults &&
                typeof threadResults === 'object' &&
                typeof prisma.raceTeam?.updateMany === 'function'
              ) {
                const hasBotToken = Boolean(process.env.DISCORD_BOT_TOKEN)
                const raceTeamUpdates: Promise<unknown>[] = []

                for (const [teamId, result] of Object.entries(threadResults)) {
                  const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
                  if (!canonicalRaceTeam) continue
                  const remainingMembersForTeam = remainingMembersByTeamId.get(teamId) ?? 0

                  if (result === null) {
                    if (
                      hasBotToken &&
                      remainingMembersForTeam === 0 &&
                      (canonicalRaceTeam.discordThreadId !== null ||
                        canonicalRaceTeam.discordMainMessageId !== null)
                    ) {
                      raceTeamUpdates.push(
                        prisma.raceTeam.updateMany({
                          where: {
                            raceId: registration.race.id,
                            teamId,
                            discordThreadId: canonicalRaceTeam.discordThreadId,
                          },
                          data: { discordThreadId: null, discordMainMessageId: null },
                        })
                      )
                    }
                  } else if (
                    result.threadId !== canonicalRaceTeam.discordThreadId ||
                    result.mainMessageId !== (canonicalRaceTeam.discordMainMessageId ?? null)
                  ) {
                    raceTeamUpdates.push(
                      prisma.raceTeam.updateMany({
                        where: {
                          raceId: registration.race.id,
                          teamId,
                          discordThreadId: canonicalRaceTeam.discordThreadId,
                        },
                        data: {
                          discordThreadId: result.threadId,
                          discordMainMessageId: result.mainMessageId,
                        },
                      })
                    )
                  }
                }

                if (raceTeamUpdates.length > 0) {
                  await Promise.all(raceTeamUpdates)
                }
              }
            }
          )

          parallelWork.push(refreshTeamThreads)
        }
      }
      await Promise.all(parallelWork)
    } catch (notificationError) {
      logger.error({ err: notificationError }, 'Failed to send drop notification')
    }

    if (registration.race?.eventId) {
      revalidatePath(`/events/${registration.race.eventId}`)
    }
    revalidatePath(`/users/${registration.userId}/registrations`)
    if (registration.userId) {
      revalidatePath(`/drivers/${registration.userId}`)
    }
  } catch (e) {
    logger.error({ err: e }, 'Delete registration error')
    throw new Error('Failed to delete registration')
  }

  // Redirecting throws a NEXT_REDIRECT error which appears as a failure to the
  // client component so we rely on revalidatePath to update the UI on the
  // client.
}

export async function updateRegistrationCarClass(prevState: State, formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized', timestamp: Date.now() }
  }

  const registrationId = formData.get('registrationId') as string
  const carClassId = formData.get('carClassId') as string

  if (!registrationId || !carClassId) {
    return { message: 'Registration ID and Car Class ID required', timestamp: Date.now() }
  }

  try {
    const registration = await prisma.registration.findUnique({
      where: { id: registrationId },
      include: {
        race: {
          include: {
            event: {
              select: {
                discordTeamsThreadId: true,
                carClasses: {
                  select: { id: true },
                },
              },
            },
          },
        },
        team: true,
        user: true,
        manualDriver: true,
        carClass: true,
      },
    })

    if (!registration) return { message: 'Registration not found', timestamp: Date.now() }

    const isAdmin = await isVerifiedAdmin(session)
    const isOwner = registration.userId === session.user.id

    if (!isAdmin && !isOwner) {
      return { message: 'Unauthorized', timestamp: Date.now() }
    }

    // Once teams are assigned, non-admin users can still change class while unassigned.
    if (!isAdmin && registration.race.teamsAssigned && registration.teamId) {
      return { message: 'Teams are already assigned for this race', timestamp: Date.now() }
    }

    if (new Date() > registration.race.endTime) {
      return { message: 'Cannot update a completed race', timestamp: Date.now() }
    }

    const allowedCarClassIds = registration.race.event?.carClasses?.map((c) => c.id).filter(Boolean)
    if (
      allowedCarClassIds &&
      allowedCarClassIds.length > 0 &&
      !allowedCarClassIds.includes(carClassId)
    ) {
      return { message: 'Invalid car class for this event', timestamp: Date.now() }
    }

    const resolvedMaxDrivers =
      registration.race.maxDriversPerTeam ??
      getAutoMaxDriversPerTeam(
        getRaceDurationMinutes(registration.race.startTime, registration.race.endTime)
      )
    const preserveUnassigned = !registration.teamId
    const teamId = preserveUnassigned
      ? null
      : await getAutoTeamId(registration.raceId, carClassId, {
          excludeRegistrationId: registrationId,
          maxDriversPerTeam: resolvedMaxDrivers,
        })
    const raceTeamId = teamId
      ? await upsertRaceTeamSlot(prisma, registration.raceId, teamId, carClassId)
      : null

    await prisma.registration.update({
      where: { id: registrationId },
      data: { carClassId, teamId, raceTeamId },
    })

    if (!preserveUnassigned) {
      await rebalanceTeamsForClass(
        registration.raceId,
        carClassId,
        resolvedMaxDrivers,
        registration.race.teamAssignmentStrategy
      )
    }

    revalidatePath(`/events/${registration.race.eventId}`)
    revalidatePath(`/users/${registration.userId}/registrations`)
    if (registration.userId) {
      revalidatePath(`/drivers/${registration.userId}`)
    }

    await postCarClassChangeNotification(registration, carClassId, session.user.name)

    return { message: 'Success', timestamp: Date.now() }
  } catch (e) {
    logger.error({ err: e }, 'Update registration error')
    return { message: 'Failed to update registration', timestamp: Date.now() }
  }
}

async function postCarClassChangeNotification(
  registration: Prisma.RegistrationGetPayload<{
    include: {
      carClass: true
      team: true
      user: true
      manualDriver: true
      race: {
        include: {
          event: {
            select: {
              discordTeamsThreadId: true
            }
          }
        }
      }
    }
  }>,
  carClassId: string,
  userName: string | null | undefined
) {
  const oldCarClass = registration.carClass
  // Get the new car class name
  const newCarClass = await prisma.carClass.findUnique({
    where: { id: carClassId },
  })

  // Get team information
  const teamName = registration.team?.alias || registration.team?.name || 'Unassigned'

  // Get driver name
  const driverName = registration.user?.name || registration.manualDriver?.name || 'Unknown Driver'

  const eventThreadId = registration.race.event?.discordTeamsThreadId
  if (eventThreadId && oldCarClass?.name && newCarClass?.name) {
    await postRosterChangeNotifications(
      eventThreadId,
      [
        {
          type: 'teamClassChanged',
          teamName,
          fromClass: getCarClassDisplayName(oldCarClass),
          toClass: getCarClassDisplayName(newCarClass),
          drivers: [driverName],
        },
      ],
      process.env.DISCORD_BOT_TOKEN || '',
      userName || driverName,
      registration.race.startTime
    )
  }
}

export async function updateRegistrationRaceTime(prevState: State, formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized', timestamp: Date.now() }
  }

  const registrationId = formData.get('registrationId') as string
  const raceId = formData.get('raceId') as string

  if (!registrationId || !raceId) {
    return { message: 'Registration ID and Race ID required', timestamp: Date.now() }
  }

  try {
    const registration = await prisma.registration.findUnique({
      where: { id: registrationId },
      include: { race: true, carClass: true },
    })

    if (!registration) return { message: 'Registration not found', timestamp: Date.now() }

    const isAdmin = await isVerifiedAdmin(session)
    const isOwner = registration.userId === session.user.id

    if (!isAdmin && !isOwner) {
      return { message: 'Unauthorized', timestamp: Date.now() }
    }

    if (!isAdmin && registration.race.teamsAssigned) {
      return { message: 'Teams are already assigned for this race', timestamp: Date.now() }
    }

    if (new Date() > registration.race.endTime) {
      return { message: 'Cannot update a completed race', timestamp: Date.now() }
    }

    const targetRace = await prisma.race.findUnique({
      where: { id: raceId },
      select: {
        startTime: true,
        endTime: true,
        eventId: true,
        teamsAssigned: true,
        maxDriversPerTeam: true,
        teamAssignmentStrategy: true,
      },
    })

    if (!targetRace) {
      return { message: 'Race not found', timestamp: Date.now() }
    }

    if (targetRace.eventId !== registration.race.eventId) {
      return { message: 'Target race must belong to the same event', timestamp: Date.now() }
    }

    if (!isAdmin && targetRace.teamsAssigned) {
      return { message: 'Teams are already assigned for the target race', timestamp: Date.now() }
    }

    if (new Date() > targetRace.endTime) {
      return { message: 'Cannot update a completed race', timestamp: Date.now() }
    }

    if (targetRace.teamsAssigned) {
      const resolvedMaxDrivers =
        targetRace.maxDriversPerTeam ??
        getAutoMaxDriversPerTeam(getRaceDurationMinutes(targetRace.startTime, targetRace.endTime))
      const teamId = await getAutoTeamId(raceId, registration.carClassId, {
        excludeRegistrationId: registrationId,
        maxDriversPerTeam: resolvedMaxDrivers,
      })
      const raceTeamId = teamId
        ? await upsertRaceTeamSlot(prisma, raceId, teamId, registration.carClassId)
        : null

      await prisma.registration.update({
        where: { id: registrationId },
        data: { raceId, teamId, raceTeamId },
      })

      await rebalanceTeamsForClass(
        raceId,
        registration.carClassId,
        resolvedMaxDrivers,
        targetRace.teamAssignmentStrategy
      )
    } else {
      await prisma.registration.update({
        where: { id: registrationId },
        data: { raceId, teamId: null, raceTeamId: null },
      })
    }

    revalidatePath(`/events/${registration.race.eventId}`)
    revalidatePath(`/events/${targetRace.eventId}`)
    revalidatePath(`/users/${registration.userId}/registrations`)
    if (registration.userId) {
      revalidatePath(`/drivers/${registration.userId}`)
    }

    return { message: 'Success', timestamp: Date.now() }
  } catch (e) {
    logger.error({ err: e }, 'Update race time error')
    // Handle unique constraint error
    if (e && typeof e === 'object' && 'code' in e && (e as { code: string }).code === 'P2002') {
      return { message: 'You are already registered for that race session.', timestamp: Date.now() }
    }
    return { message: 'Failed to update race session', timestamp: Date.now() }
  }
}

export async function updateRaceTeamSettings(formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized' }
  }

  if (!(await isVerifiedAdmin(session))) {
    return { message: 'Only admins can update max drivers' }
  }

  const raceId = formData.get('raceId') as string
  const rawValue = (formData.get('maxDriversPerTeam') as string | null) ?? ''
  const rawStrategy = (formData.get('teamAssignmentStrategy') as string | null) ?? ''

  if (!raceId) {
    return { message: 'Race ID required' }
  }

  let maxDriversPerTeam: number | null = null
  const trimmed = rawValue.trim()
  if (trimmed.length > 0) {
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
      return { message: 'Max drivers must be a positive number' }
    }
    maxDriversPerTeam = Math.floor(parsed)
  }

  const teamAssignmentStrategy =
    rawStrategy === TeamAssignmentStrategy.BALANCED_IRATING
      ? TeamAssignmentStrategy.BALANCED_IRATING
      : TeamAssignmentStrategy.BALANCED_IRATING

  const race = await prisma.race.update({
    where: { id: raceId },
    data: { maxDriversPerTeam, teamAssignmentStrategy },
    select: { eventId: true },
  })

  if (maxDriversPerTeam && maxDriversPerTeam > 0) {
    const classIds = await prisma.registration.findMany({
      where: { raceId },
      select: { carClassId: true },
      distinct: ['carClassId'],
    })

    for (const { carClassId } of classIds) {
      await rebalanceTeamsForClass(raceId, carClassId, maxDriversPerTeam, teamAssignmentStrategy)
    }
  }

  revalidatePath('/events')
  revalidatePath(`/events/${race.eventId}`)

  return { message: 'Success' }
}

/**
 * Dedicated data loading functions to avoid duplication across helper functions
 * Each function loads only the specific fields needed by the calling functions
 */

/**
 * Loads team data for use in team operations
 * If raceId is provided, only loads teams that are used in that race
 */
async function loadTeamsData(
  raceId?: string
): Promise<Array<{ id: string; name: string; iracingTeamId: number | null }>> {
  const whereClause = raceId
    ? {
        OR: [
          {
            registrations: {
              some: {
                raceId: raceId,
              },
            },
          },
          {
            raceTeams: {
              some: {
                raceId: raceId,
              },
            },
          },
        ],
      }
    : {}

  return await prisma.team.findMany({
    where: whereClause,
    select: {
      id: true,
      name: true,
      iracingTeamId: true,
    },
  })
}

/**
 * Loads users by their IDs
 */
async function loadUsersByIds(userIds: string[]): Promise<Array<{ id: string }>> {
  if (userIds.length === 0) return []
  return await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true },
  })
}

/**
 * Loads manual drivers by their IDs
 */
async function loadManualDriversByIds(manualDriverIds: string[]): Promise<Array<{ id: string }>> {
  if (manualDriverIds.length === 0) return []
  return await prisma.manualDriver.findMany({
    where: { id: { in: manualDriverIds } },
    select: { id: true },
  })
}

/**
 * Loads registrations by their IDs
 */
async function loadRegistrationsByIds(registrationIds: string[]) {
  if (registrationIds.length === 0) return []
  return await prisma.registration.findMany({
    where: { id: { in: registrationIds } },
    select: {
      id: true,
      userId: true,
      raceId: true,
      teamId: true,
      raceTeamId: true,
    },
  })
}

/**
 * Loads car class IDs for a race
 */
async function loadCarClassIdsForRace(raceId: string) {
  return await prisma.registration.findMany({
    where: { raceId },
    select: { carClassId: true },
    distinct: ['carClassId'],
  })
}

/**
 * Loads registration existence for multiple user-race pairs in batch
 */
async function loadUserRegistrationExistenceBatch(
  raceId: string,
  userIds: string[]
): Promise<Array<string>> {
  if (userIds.length === 0) return []
  const registrations = await prisma.registration.findMany({
    where: {
      raceId,
      userId: { in: userIds },
    },
    select: { id: true, userId: true },
  })
  const resultMap = new Map<string, string>()
  userIds.forEach((userId) => resultMap.set(userId, ''))
  registrations.forEach((reg) => {
    if (reg.userId) resultMap.set(reg.userId, reg.id)
  })
  return userIds.map((userId) => {
    const result = resultMap.get(userId)
    return result !== undefined ? result : ''
  })
}

/**
 * Loads registration existence for multiple manual driver-race pairs in batch
 */
async function loadManualDriverRegistrationExistenceBatch(
  raceId: string,
  manualDriverIds: string[]
): Promise<Array<string>> {
  if (manualDriverIds.length === 0) return []
  const registrations = await prisma.registration.findMany({
    where: {
      raceId,
      manualDriverId: { in: manualDriverIds },
    },
    select: { id: true, manualDriverId: true },
  })
  const resultMap = new Map<string, string>()
  manualDriverIds.forEach((manualDriverId) => resultMap.set(manualDriverId, ''))
  registrations.forEach((reg) => {
    if (reg.manualDriverId) resultMap.set(reg.manualDriverId, reg.id)
  })
  return manualDriverIds.map((manualDriverId) => {
    const result = resultMap.get(manualDriverId)
    return result !== undefined ? result : ''
  })
}

/**
 * Handles team name overrides and new team creation.
 * Renames run after new teams are created so they can reference the new IDs.
 */
async function processTeamEdits(
  isAdmin: boolean,
  newTeams: Array<{ id: string; name: string }>,
  teamNameOverrides: Record<string, string>,
  race: {
    id: string
    raceTeams?: Array<{ teamId: string; discordThreadId: string | null }>
    event: {
      discordTeamThreads: Prisma.JsonValue | null
    } | null
  }
): Promise<Map<string, string>> {
  if (!isAdmin) return new Map()

  const teamOperations: Promise<unknown>[] = []
  const tempTeamMap = new Map<string, string>()

  // Fetch existing teams data once for both rename and new team operations
  let existingTeamsData: Array<{ id: string; name: string; iracingTeamId: number | null }> = []
  if (Object.keys(teamNameOverrides).length > 0 || newTeams.length > 0) {
    existingTeamsData = await loadTeamsData(race.id)
  }

  // Handle team name overrides
  if (Object.keys(teamNameOverrides).length > 0) {
    const existingTeamNames = new Set(existingTeamsData.map((team) => team.name))
    const teamById = new Map(existingTeamsData.map((team) => [team.id, team]))

    const renameUpdates: Array<{ id: string; name: string }> = []

    for (const [teamId, rawName] of Object.entries(teamNameOverrides)) {
      const current = teamById.get(teamId)
      if (!current) continue
      let name = rawName.trim() || 'Team'
      if (name === current.name) continue
      existingTeamNames.delete(current.name)
      if (existingTeamNames.has(name)) {
        let suffix = 2
        while (existingTeamNames.has(`${name} ${suffix}`)) {
          suffix += 1
        }
        name = `${name} ${suffix}`
      }
      existingTeamNames.add(name)
      renameUpdates.push({ id: teamId, name })
    }

    // Check if any teams being renamed have Discord threads for this race
    const threadMap = resolveRaceTeamThreads(
      race.raceTeams,
      race.event?.discordTeamThreads,
      race.id
    )
    for (const update of renameUpdates) {
      if (threadMap[update.id]) {
        throw new UserFacingError(
          'Cannot rename team: Discord thread already exists for this team. Team names are immutable after thread creation to prevent confusion.'
        )
      }
    }

    // Batch team rename updates
    if (renameUpdates.length > 0) {
      teamOperations.push(
        prisma.$transaction(
          renameUpdates.map((update) =>
            prisma.team.update({
              where: { id: update.id },
              data: { name: update.name },
            })
          )
        )
      )
    }
  }

  // Handle new teams
  if (newTeams.length > 0) {
    const existingTeamNames = new Set(existingTeamsData.map((team) => team.name))
    const existingTeamIds = new Set(
      existingTeamsData
        .map((team) => team.iracingTeamId)
        .filter((value): value is number => typeof value === 'number')
    )
    let baseId = -Math.floor(Date.now() / 1000)

    const teamsToCreate = newTeams.map((team) => {
      let name = team.name.trim() || 'Team'
      if (existingTeamNames.has(name)) {
        let suffix = 2
        while (existingTeamNames.has(`${name} ${suffix}`)) {
          suffix += 1
        }
        name = `${name} ${suffix}`
      }
      existingTeamNames.add(name)

      while (existingTeamIds.has(baseId)) {
        baseId -= 1
      }
      const iracingTeamId = baseId
      baseId -= 1
      existingTeamIds.add(iracingTeamId)

      const id = randomUUID()
      if (team.id) {
        tempTeamMap.set(team.id, id)
      }

      return {
        id,
        name,
        iracingTeamId,
        isManualPlaceholder: true,
      }
    })

    // Create all teams in a single batch with pre-generated IDs
    await prisma.team.createMany({
      data: teamsToCreate,
    })
  }

  // Execute team operations in parallel
  if (teamOperations.length > 0) {
    await Promise.all(teamOperations)
  }

  return tempTeamMap
}

/**
 * Processes pending drops, additions, updates, and canonical RaceTeam slots.
 * Combines all RaceTeam and Registration mutations into a single atomic transaction
 * so Registration.carClassId, Registration.teamId, and Registration.raceTeamId remain
 * strictly synchronized with canonical RaceTeam.carClassId.
 */
async function processRegistrationEdits(
  isAdmin: boolean,
  session: { user: { id: string } },
  raceId: string,
  pendingDrops: string[],
  pendingAdditions: Array<{
    tempId?: string
    userId?: string | null
    manualDriverId?: string | null
    carClassId: string
    teamId: string | null
  }>,
  updates: Array<{ id: string; carClassId: string; teamId: string | null }>,
  tempTeamMap: Map<string, string> = new Map(),
  allowedCarClassIds?: Set<string>,
  explicitRaceTeams: Array<{ teamId: string; carClassId: string }> = [],
  hasExplicitRaceTeams = false
): Promise<{
  teamsWereAssigned: boolean
  droppedRegistrations: DroppedRegistrationSnapshot[]
}> {
  let teamsWereAssigned = false
  let droppedRegistrations: DroppedRegistrationSnapshot[] = []

  const resolveTeamId = (teamId: string | null | undefined): string | null => {
    if (!teamId) return null
    return tempTeamMap.get(teamId) ?? teamId
  }

  // Map each active teamId in this race to its single canonical carClassId.
  // Explicit RaceTeam entries (including empty pre-allocated slots) take priority.
  const canonicalClassByTeamId = new Map<string, string>()

  if (isAdmin && explicitRaceTeams.length > 0) {
    for (const slot of explicitRaceTeams) {
      if (
        allowedCarClassIds &&
        allowedCarClassIds.size > 0 &&
        !allowedCarClassIds.has(slot.carClassId)
      ) {
        throw new UserFacingError('Invalid car class for this event')
      }
      const resolvedTeamId = resolveTeamId(slot.teamId)
      if (!resolvedTeamId) continue
      canonicalClassByTeamId.set(resolvedTeamId, slot.carClassId)
      teamsWereAssigned = true
    }
  }

  // BATCHED PENDING DROPS - capture pre-drop metadata first so unassigned racers who signed up
  // outside Team Picker still emit drop notifications on save.
  const hasDrops = isAdmin && pendingDrops.length > 0
  if (hasDrops) {
    const rowsToDrop = await prisma.registration.findMany({
      where: { id: { in: pendingDrops }, raceId },
      select: {
        id: true,
        userId: true,
        manualDriverId: true,
        teamId: true,
        team: { select: { id: true, name: true, alias: true } },
        user: { select: { name: true } },
        manualDriver: { select: { name: true } },
        carClass: { select: { id: true, name: true, shortName: true, alias: true } },
      },
    })
    droppedRegistrations = (rowsToDrop ?? []).map((row) => ({
      id: row.id,
      userId: row.userId ?? null,
      manualDriverId: row.manualDriverId ?? null,
      teamId: row.teamId ?? null,
      teamName: row.team?.alias || row.team?.name || null,
      driverName: row.user?.name || row.manualDriver?.name || 'Driver',
      carClassId: row.carClass?.id,
      carClassName: getCarClassDisplayName(row.carClass) || undefined,
    }))
  }

  // Prepare pending additions (validate users/manual drivers before opening transaction)
  const pendingAdditionUpdates: Array<{
    id: string
    carClassId: string
    teamId: string | null
  }> = []
  const pendingNewRegistrations: Array<{
    userId?: string | null
    manualDriverId?: string | null
    carClassId: string
    teamId: string | null
  }> = []

  if (isAdmin && pendingAdditions.length > 0) {
    const userAdditions = pendingAdditions.filter((a): a is typeof a & { userId: string } =>
      Boolean(a.userId)
    )
    const manualDriverAdditions = pendingAdditions.filter(
      (a): a is typeof a & { manualDriverId: string } => Boolean(a.manualDriverId)
    )

    const userIds = userAdditions.map((a) => a.userId)
    const manualDriverIds = manualDriverAdditions.map((a) => a.manualDriverId)

    // Fetch all required data in a single parallel call
    const [existingUsers, existingManualDrivers, userExistingRegs, manualDriverExistingRegs] =
      await Promise.all([
        loadUsersByIds(userIds),
        loadManualDriversByIds(manualDriverIds),
        loadUserRegistrationExistenceBatch(raceId, userIds),
        loadManualDriverRegistrationExistenceBatch(raceId, manualDriverIds),
      ])

    const existingUserIds = new Set(existingUsers.map((u) => u.id))
    const existingManualDriverIds = new Set(existingManualDrivers.map((d) => d.id))

    // Check for non-existent users/drivers
    for (const addition of pendingAdditions) {
      if (addition.userId && !existingUserIds.has(addition.userId)) {
        throw new UserFacingError(
          'One of the selected drivers no longer exists. Please refresh and try again.'
        )
      }
      if (addition.manualDriverId && !existingManualDriverIds.has(addition.manualDriverId)) {
        throw new UserFacingError(
          'One of the selected manual drivers no longer exists. Please refresh and try again.'
        )
      }
    }

    // Build maps for O(1) lookup by driver ID
    const userExistingMap = new Map(userIds.map((id, i) => [id, userExistingRegs[i]]))
    const manualDriverExistingMap = new Map(
      manualDriverIds.map((id, i) => [id, manualDriverExistingRegs[i]])
    )

    for (const addition of userAdditions) {
      const resolvedTeamId = resolveTeamId(addition.teamId)
      let effectiveCarClassId = addition.carClassId
      if (resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, addition.carClassId)
        }
      }

      const existingId = userExistingMap.get(addition.userId)
      if (existingId) {
        pendingAdditionUpdates.push({
          id: existingId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      } else {
        pendingNewRegistrations.push({
          userId: addition.userId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      }
    }

    for (const addition of manualDriverAdditions) {
      const resolvedTeamId = resolveTeamId(addition.teamId)
      let effectiveCarClassId = addition.carClassId
      if (resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, addition.carClassId)
        }
      }

      const existingId = manualDriverExistingMap.get(addition.manualDriverId)
      if (existingId) {
        pendingAdditionUpdates.push({
          id: existingId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      } else {
        pendingNewRegistrations.push({
          manualDriverId: addition.manualDriverId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      }
    }
  }

  // Prepare registration updates (enforce ownership & authorization before opening transaction)
  const preparedUpdates: Array<{
    id: string
    carClassId: string
    teamId: string | null
    preservedRaceTeamId: string | null
  }> = []

  if (updates.length > 0) {
    const droppedIdSet = new Set(pendingDrops)
    const regs = await loadRegistrationsByIds(updates.map((u) => u.id))
    const regMap = new Map(regs.map((reg) => [reg.id, reg]))

    for (const update of updates) {
      if (droppedIdSet.has(update.id)) continue
      const reg = regMap.get(update.id)
      if (!reg || reg.raceId !== raceId) continue
      if (!isAdmin && reg.userId !== session.user.id) continue

      if (!isAdmin) {
        if (update.teamId !== reg.teamId) {
          throw new UserFacingError('Only admins can modify team assignments')
        }
        if (
          allowedCarClassIds &&
          allowedCarClassIds.size > 0 &&
          !allowedCarClassIds.has(update.carClassId)
        ) {
          throw new UserFacingError('Invalid car class for this event')
        }
      }

      const resolvedTeamId = isAdmin ? resolveTeamId(update.teamId) : reg.teamId
      let effectiveCarClassId = update.carClassId
      if (isAdmin && resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, update.carClassId)
        }
      }

      preparedUpdates.push({
        id: update.id,
        carClassId: effectiveCarClassId,
        teamId: resolvedTeamId,
        preservedRaceTeamId: reg.raceTeamId ?? null,
      })
    }
  }

  const hasWrites =
    hasDrops ||
    pendingAdditionUpdates.length > 0 ||
    pendingNewRegistrations.length > 0 ||
    preparedUpdates.length > 0 ||
    canonicalClassByTeamId.size > 0 ||
    (isAdmin && hasExplicitRaceTeams)

  // Execute all RaceTeam and Registration mutations atomically in a single transaction
  if (hasWrites) {
    await prisma.$transaction(async (tx) => {
      if (hasDrops) {
        await tx.registration.deleteMany({ where: { id: { in: pendingDrops }, raceId } })
      }

      const raceTeamIdByTeamId = new Map<string, string>()
      if (isAdmin && canonicalClassByTeamId.size > 0) {
        for (const [teamId, carClassId] of canonicalClassByTeamId.entries()) {
          const raceTeamId = await upsertRaceTeamSlot(tx, raceId, teamId, carClassId)
          if (raceTeamId) {
            raceTeamIdByTeamId.set(teamId, raceTeamId)
          }
        }
      }

      for (const update of pendingAdditionUpdates) {
        const raceTeamId = update.teamId ? (raceTeamIdByTeamId.get(update.teamId) ?? null) : null
        await tx.registration.update({
          where: { id: update.id },
          data: {
            carClassId: update.carClassId,
            teamId: update.teamId,
            raceTeamId,
          },
        })
      }

      if (pendingNewRegistrations.length > 0) {
        const createData: Prisma.RegistrationCreateManyInput[] = pendingNewRegistrations.map(
          (entry) => {
            const raceTeamId = entry.teamId ? (raceTeamIdByTeamId.get(entry.teamId) ?? null) : null
            return {
              ...(entry.userId !== undefined ? { userId: entry.userId } : {}),
              ...(entry.manualDriverId !== undefined
                ? { manualDriverId: entry.manualDriverId }
                : {}),
              raceId,
              carClassId: entry.carClassId,
              teamId: entry.teamId,
              raceTeamId,
            }
          }
        )
        await tx.registration.createMany({ data: createData })
      }

      for (const update of preparedUpdates) {
        const raceTeamId = isAdmin
          ? update.teamId
            ? (raceTeamIdByTeamId.get(update.teamId) ?? null)
            : null
          : update.preservedRaceTeamId
        await tx.registration.update({
          where: { id: update.id },
          data: {
            carClassId: update.carClassId,
            teamId: update.teamId,
            raceTeamId,
          },
        })
      }

      // Ensure any untouched registrations assigned to an updated RaceTeam stay strictly in sync
      if (
        isAdmin &&
        canonicalClassByTeamId.size > 0 &&
        typeof tx.registration?.updateMany === 'function'
      ) {
        for (const [teamId, carClassId] of canonicalClassByTeamId.entries()) {
          const raceTeamId = raceTeamIdByTeamId.get(teamId) ?? null
          await tx.registration.updateMany({
            where: { raceId, teamId },
            data: {
              carClassId,
              ...(raceTeamId ? { raceTeamId } : {}),
            },
          })
        }
      }

      // Clean up removed empty RaceTeam slots only when the caller explicitly provided `raceTeams`
      // so legacy/partial callers omitting `raceTeams` never wipe pre-allocated empty slots.
      if (isAdmin && hasExplicitRaceTeams && typeof tx.raceTeam?.deleteMany === 'function') {
        const keepTeamIds = Array.from(canonicalClassByTeamId.keys())
        await tx.raceTeam.deleteMany({
          where: {
            raceId,
            ...(keepTeamIds.length > 0 ? { teamId: { notIn: keepTeamIds } } : {}),
            discordThreadId: null,
            registrations: { none: {} },
          },
        })
      }
    })
  }

  return { teamsWereAssigned, droppedRegistrations }
}

/**
 * Persists race settings and sends a notification when teams have been assigned.
 * Must run after applyTeamRebalancing so the notification reflects the final state.
 */
async function updateRaceSettings(
  raceId: string,
  maxDriversPerTeam: number | null,
  teamAssignmentStrategy: TeamAssignmentStrategy | null,
  teamsWereAssigned: boolean,
  alreadyAssigned: boolean,
  droppedRegistrations?: DroppedRegistrationSnapshot[]
): Promise<void> {
  const teamsAssigned = alreadyAssigned || teamsWereAssigned
  await prisma.race.update({
    where: { id: raceId },
    data: {
      maxDriversPerTeam,
      teamAssignmentStrategy: teamAssignmentStrategy || undefined,
      teamsAssigned,
    },
  })

  // Always update the event thread on team picker save so it reflects current registrations,
  // even when there are only unassigned drivers. Roster change notifications are posted to
  // the event and affected team threads only when there are actual changes.
  try {
    await sendTeamsAssignmentNotification(
      raceId,
      droppedRegistrations && droppedRegistrations.length > 0 ? { droppedRegistrations } : undefined
    )
  } catch (notificationError) {
    logger.error({ err: notificationError }, 'Failed to send teams assigned notification')
  }
}

/**
 * Applies team rebalancing across all car classes in parallel
 */
async function applyTeamRebalancing(
  raceId: string,
  maxDriversPerTeam: number | null,
  teamAssignmentStrategy: TeamAssignmentStrategy | null,
  raceStartTime: Date,
  raceEndTime: Date
): Promise<void> {
  const resolvedMaxDrivers =
    maxDriversPerTeam ??
    getAutoMaxDriversPerTeam(getRaceDurationMinutes(raceStartTime, raceEndTime))

  if (!resolvedMaxDrivers || resolvedMaxDrivers <= 0) return

  // Single query to get all car class IDs for rebalancing
  const classIds = await loadCarClassIdsForRace(raceId)

  // Execute rebalancing for each class in parallel
  await Promise.all(
    classIds.map(({ carClassId }) =>
      rebalanceTeamsForClass(raceId, carClassId, resolvedMaxDrivers, teamAssignmentStrategy)
    )
  )
}

export async function saveRaceEdits(formData: FormData) {
  try {
    const session = await auth()
    if (!session || !session.user?.id) {
      return { message: 'Unauthorized' }
    }
    const rawRaceId = formData.get('raceId')
    if (typeof rawRaceId !== 'string' || !rawRaceId.trim()) {
      return { message: 'Race ID required' }
    }
    const raceId = rawRaceId.trim()
    const rawMaxDrivers =
      typeof formData.get('maxDriversPerTeam') === 'string'
        ? (formData.get('maxDriversPerTeam') as string)
        : ''
    const rawStrategy =
      typeof formData.get('teamAssignmentStrategy') === 'string'
        ? (formData.get('teamAssignmentStrategy') as string)
        : ''
    const rawApplyRebalance =
      typeof formData.get('applyRebalance') === 'string'
        ? (formData.get('applyRebalance') as string)
        : 'false'
    const rawUpdates =
      typeof formData.get('registrationUpdates') === 'string'
        ? (formData.get('registrationUpdates') as string)
        : '[]'
    const rawNewTeams =
      typeof formData.get('newTeams') === 'string' ? (formData.get('newTeams') as string) : '[]'
    const rawPendingAdditions =
      typeof formData.get('pendingAdditions') === 'string'
        ? (formData.get('pendingAdditions') as string)
        : '[]'
    const rawPendingDrops =
      typeof formData.get('pendingDrops') === 'string'
        ? (formData.get('pendingDrops') as string)
        : '[]'
    const rawTeamNameOverrides =
      typeof formData.get('teamNameOverrides') === 'string'
        ? (formData.get('teamNameOverrides') as string)
        : '{}'
    const hasExplicitRaceTeams = formData.has('raceTeams')
    const rawRaceTeams =
      typeof formData.get('raceTeams') === 'string' ? (formData.get('raceTeams') as string) : '[]'

    const race = await prisma.race.findUnique({
      where: { id: raceId },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        eventId: true,
        maxDriversPerTeam: true,
        teamsAssigned: true,
        discordTeamsSnapshot: true,
        raceTeams: {
          select: {
            teamId: true,
            discordThreadId: true,
          },
        },
        event: {
          select: {
            discordTeamThreads: true,
            carClasses: {
              select: { id: true },
            },
          },
        },
      },
    })

    if (!race) return { message: 'Race not found' }
    if (new Date() > race.endTime) {
      return { message: 'Cannot update a completed race' }
    }

    const isAdmin = await isVerifiedAdmin(session)
    if (!isAdmin && race.teamsAssigned) {
      return { message: 'Teams are already assigned for this race' }
    }

    let maxDriversPerTeam: number | null = null
    const trimmed = rawMaxDrivers.trim()
    if (trimmed.length > 0) {
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
        return { message: 'Max drivers must be a positive number' }
      }
      maxDriversPerTeam = Math.floor(parsed)
    }

    const teamAssignmentStrategy =
      rawStrategy === TeamAssignmentStrategy.BALANCED_IRATING
        ? TeamAssignmentStrategy.BALANCED_IRATING
        : TeamAssignmentStrategy.BALANCED_IRATING

    let updates: z.infer<typeof SaveRaceRegistrationUpdateSchema> = []
    try {
      const parsedUpdates = SaveRaceRegistrationUpdateSchema.safeParse(JSON.parse(rawUpdates))
      if (!parsedUpdates.success) {
        return { message: 'Invalid registration updates' }
      }
      updates = parsedUpdates.data
    } catch {
      return { message: 'Invalid registration updates' }
    }

    let newTeams: z.infer<typeof SaveRaceNewTeamsSchema> = []
    try {
      const parsedNewTeams = SaveRaceNewTeamsSchema.safeParse(JSON.parse(rawNewTeams))
      if (!parsedNewTeams.success) {
        return { message: 'Invalid team updates' }
      }
      newTeams = parsedNewTeams.data
    } catch {
      return { message: 'Invalid team updates' }
    }

    let teamNameOverrides: z.infer<typeof SaveRaceTeamNameOverridesSchema> = {}
    try {
      const parsedOverrides = SaveRaceTeamNameOverridesSchema.safeParse(
        JSON.parse(rawTeamNameOverrides)
      )
      if (!parsedOverrides.success) {
        return { message: 'Invalid team name overrides' }
      }
      teamNameOverrides = parsedOverrides.data
    } catch {
      return { message: 'Invalid team name overrides' }
    }

    let pendingAdditions: z.infer<typeof SaveRacePendingAdditionsSchema> = []
    try {
      const parsedAdditions = SaveRacePendingAdditionsSchema.safeParse(
        JSON.parse(rawPendingAdditions)
      )
      if (!parsedAdditions.success) {
        return { message: 'Invalid pending additions' }
      }
      pendingAdditions = parsedAdditions.data
    } catch {
      return { message: 'Invalid pending additions' }
    }

    let pendingDrops: z.infer<typeof SaveRacePendingDropsSchema> = []
    try {
      const parsedDrops = SaveRacePendingDropsSchema.safeParse(JSON.parse(rawPendingDrops))
      if (!parsedDrops.success) {
        return { message: 'Invalid pending drops' }
      }
      pendingDrops = parsedDrops.data
    } catch {
      return { message: 'Invalid pending drops' }
    }

    let explicitRaceTeams: z.infer<typeof SaveRaceTeamsSchema> = []
    try {
      const parsedRaceTeams = SaveRaceTeamsSchema.safeParse(JSON.parse(rawRaceTeams))
      if (!parsedRaceTeams.success) {
        return { message: 'Invalid race team slots' }
      }
      explicitRaceTeams = parsedRaceTeams.data
    } catch {
      return { message: 'Invalid race team slots' }
    }

    // Process team edits (name overrides and new teams)
    let tempTeamMap: Map<string, string> = new Map()
    try {
      tempTeamMap = await processTeamEdits(isAdmin, newTeams, teamNameOverrides, race)
    } catch (error) {
      if (error instanceof UserFacingError) {
        return { message: error.message }
      }
      throw error
    }

    const allowedCarClassIds = race.event?.carClasses
      ? new Set(race.event.carClasses.map((c) => c.id))
      : undefined

    // Process registration and canonical RaceTeam edits atomically
    let teamsWereAssigned = false
    let droppedRegistrations: DroppedRegistrationSnapshot[] = []
    try {
      const result = await processRegistrationEdits(
        isAdmin,
        session,
        raceId,
        pendingDrops,
        pendingAdditions,
        updates,
        tempTeamMap,
        allowedCarClassIds,
        explicitRaceTeams,
        hasExplicitRaceTeams
      )
      teamsWereAssigned = result.teamsWereAssigned
      droppedRegistrations = result.droppedRegistrations
    } catch (error) {
      if (error instanceof UserFacingError) {
        return { message: error.message }
      }
      throw error
    }

    if (isAdmin) {
      // Rebalance first so the notification in updateRaceSettings reflects final team state
      if (rawApplyRebalance === 'true') {
        await applyTeamRebalancing(
          raceId,
          maxDriversPerTeam,
          teamAssignmentStrategy,
          race.startTime,
          race.endTime
        )
      }
      await updateRaceSettings(
        raceId,
        maxDriversPerTeam,
        teamAssignmentStrategy,
        teamsWereAssigned,
        race.teamsAssigned,
        droppedRegistrations
      )
    }

    revalidatePath('/events')
    revalidatePath(`/events/${race.eventId}`)

    return { message: 'Success' }
  } catch (error) {
    logger.error({ err: error }, 'Save race edits error')
    if (error instanceof Prisma.PrismaClientInitializationError) {
      return { message: 'Database connection failed' }
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P1001') {
        return { message: 'Database server is unreachable' }
      }
      if (error.code === 'P1002') {
        return { message: 'Database connection timed out' }
      }
      if (isRegistrationUserForeignKeyError(error)) {
        return {
          message: 'One of the selected drivers no longer exists. Please refresh and try again.',
        }
      }
    }
    if (error instanceof UserFacingError) {
      return { message: error.message }
    }
    return { message: 'Failed to save changes' }
  }
}

interface RaceWithTeamsRegistrationInput {
  id: string
  teamId?: string | null
  team?: { id: string; name: string; alias?: string | null } | null
  carClass: { name: string; shortName?: string | null; alias?: string | null }
  user?: {
    name?: string | null
    image?: string | null
    accounts?: Array<{ provider: string; providerAccountId: string }>
  } | null
  manualDriver?: { name?: string | null } | null
}

interface RaceWithTeamsRaceTeamInput {
  id: string
  teamId: string
  carClassId?: string
  discordThreadId?: string | null
  iracePlanUrl?: string | null
  team: { id: string; name: string; alias?: string | null }
  carClass: { name: string; shortName?: string | null; alias?: string | null }
}

interface RaceWithTeamsInput {
  id: string
  startTime: Date
  raceTeams?: RaceWithTeamsRaceTeamInput[]
  registrations: RaceWithTeamsRegistrationInput[]
  event: {
    id: string
    name: string
    track?: string | null
    trackConfig?: string | null
    tempValue?: number | null
    precipChance?: number | null
    sportingRuleset?: string | null
    carClasses: Array<{ name: string; shortName?: string | null; alias?: string | null }>
    customCarClasses: string[]
  }
}

interface RaceTeamSummary {
  id: string
  name: string
  alias: string | null
  iracePlanUrl?: string | null
  carClass: { name: string; shortName?: string | null; alias?: string | null } | null
  registrations: Array<{
    id: string
    user: {
      name: string | null
      image: string | null
      accounts: Array<{ provider: string; providerAccountId: string }>
    } | null
    manualDriver: { name: string } | null
  }>
}

interface RaceWithTeamsOutput {
  id: string
  startTime: Date
  event: {
    id: string
    name: string
    track: string | null
    trackConfig: string | null
    tempValue: number | null
    precipChance: number | null
    sportingRuleset?: string | null
    carClasses: Array<{ name: string; shortName?: string | null; alias?: string | null }>
    customCarClasses: string[]
  }
  teams: RaceTeamSummary[]
}

function racesWithTeams(races: RaceWithTeamsInput[]): RaceWithTeamsOutput[] {
  return races.map((race) => {
    // Seed from canonical RaceTeam slots first so carClass is always authoritative
    // and empty team slots (e.g. after the last driver drops) retain their class.
    const teamMap = new Map<string, RaceTeamSummary>()
    for (const raceTeam of race.raceTeams ?? []) {
      teamMap.set(raceTeam.teamId, {
        id: raceTeam.team.id,
        name: raceTeam.team.name,
        alias: raceTeam.team.alias ?? null,
        ...(raceTeam.iracePlanUrl !== undefined ? { iracePlanUrl: raceTeam.iracePlanUrl } : {}),
        carClass: raceTeam.carClass,
        registrations: [],
      })
    }

    race.registrations.forEach((reg) => {
      if (reg.team && reg.teamId) {
        let teamEntry = teamMap.get(reg.teamId)
        if (!teamEntry) {
          teamEntry = {
            id: reg.team.id,
            name: reg.team.name,
            alias: reg.team.alias ?? null,
            carClass: reg.carClass,
            registrations: [],
          }
          teamMap.set(reg.teamId, teamEntry)
        }
        teamEntry.registrations.push({
          id: reg.id,
          user: reg.user
            ? {
                name: reg.user.name ?? null,
                image: reg.user.image ?? null,
                accounts: reg.user.accounts ?? [],
              }
            : null,
          manualDriver: reg.manualDriver ? { name: reg.manualDriver.name ?? 'Unknown' } : null,
        })
      }
    })

    return {
      id: race.id,
      startTime: race.startTime,
      event: {
        ...race.event,
        track: race.event.track ?? null,
        trackConfig: race.event.trackConfig ?? null,
        tempValue: race.event.tempValue ?? null,
        precipChance: race.event.precipChance ?? null,
      },
      teams: Array.from(teamMap.values()),
    }
  })
}

export type UpdateIRacePlanUrlResult =
  { success: true; iracePlanUrl: string | null } | { success: false; error: string }

/**
 * Sets or clears the iRacePlan strategy URL for a canonical `RaceTeam` slot.
 * Authorized for verified admins only.
 * Best-effort syncs the team's Discord thread starter embed and link button when present.
 */
export async function updateRaceTeamIRacePlanUrl(input: {
  raceTeamId: string
  iracePlanUrl: string | null
}): Promise<UpdateIRacePlanUrlResult> {
  try {
    const session = await auth()
    if (!session || !session.user?.id) {
      return { success: false, error: 'Unauthorized' }
    }

    if (!(await isVerifiedAdmin(session))) {
      return {
        success: false,
        error: 'Only admins can update the iRacePlan link.',
      }
    }

    const raceTeamId = typeof input?.raceTeamId === 'string' ? input.raceTeamId.trim() : ''
    if (!isValidRouteId(raceTeamId)) {
      return { success: false, error: 'Invalid race team ID.' }
    }

    const validation = validateIRacePlanUrl(input?.iracePlanUrl)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    const raceTeam = await prisma.raceTeam.findUnique({
      where: { id: raceTeamId },
      select: {
        id: true,
        raceId: true,
        teamId: true,
        iracePlanUrl: true,
        discordThreadId: true,
        discordMainMessageId: true,
        team: { select: { id: true, name: true, alias: true } },
        carClass: { select: { id: true, name: true, shortName: true, alias: true } },
        race: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            eventId: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                tempValue: true,
                precipChance: true,
                sportingRuleset: true,
                discordTeamsThreadId: true,
                discordTeamThreads: true,
              },
            },
            registrations: {
              select: {
                id: true,
                userId: true,
                teamId: true,
                raceTeamId: true,
                user: {
                  select: {
                    name: true,
                    accounts: {
                      where: { provider: 'discord' },
                      select: { providerAccountId: true },
                    },
                  },
                },
                manualDriver: { select: { name: true } },
              },
            },
          },
        },
      },
    })

    if (!raceTeam || !raceTeam.race?.event) {
      return { success: false, error: 'Team slot not found.' }
    }

    if (new Date() > raceTeam.race.endTime) {
      return { success: false, error: 'Cannot update iRacePlan link for a completed race.' }
    }

    const changeAction = resolveStrategyLinkChangeAction(raceTeam.iracePlanUrl, validation.url)

    const teamRegistrations = raceTeam.race.registrations.filter(
      (reg) => reg.raceTeamId === raceTeam.id || reg.teamId === raceTeam.teamId
    )

    await prisma.raceTeam.update({
      where: { id: raceTeam.id },
      data: { iracePlanUrl: validation.url },
    })

    // Best-effort refresh of the Discord team thread starter embed & Open iRacePlan link button
    const resolvedThreads = resolveRaceTeamThreads(
      [{ teamId: raceTeam.teamId, discordThreadId: raceTeam.discordThreadId }],
      raceTeam.race.event.discordTeamThreads,
      raceTeam.raceId
    )
    const existingThreadId = resolvedThreads[raceTeam.teamId]
    if (existingThreadId) {
      try {
        const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
        const guildId = process.env.DISCORD_GUILD_ID
        const event = raceTeam.race.event
        const teamDisplayName = raceTeam.team.alias || raceTeam.team.name
        const actorName = session.user.name || 'Admin'
        const mainEventThreadUrl =
          guildId && event.discordTeamsThreadId
            ? buildDiscordWebLink({ guildId, threadId: event.discordTeamsThreadId })
            : undefined
        const memberNames = teamRegistrations
          .map((reg) => reg.user?.name || reg.manualDriver?.name || 'Driver')
          .sort((a, b) => a.localeCompare(b))
        const memberDiscordIds = teamRegistrations
          .map((reg) => reg.user?.accounts?.[0]?.providerAccountId)
          .filter((id): id is string => Boolean(id))
        const existingMainMessageId =
          existingThreadId === raceTeam.discordThreadId
            ? (raceTeam.discordMainMessageId ?? null)
            : null

        const threadResult = await createOrUpdateTeamThread({
          teamName: teamDisplayName,
          teamAlias: raceTeam.team.alias,
          teamOfficialName: raceTeam.team.name,
          eventName: event.name,
          raceStartTime: raceTeam.race.startTime,
          existingThreadId,
          existingMainMessageId,
          mainEventThreadUrl,
          iracePlanUrl: validation.url,
          memberDiscordIds,
          raceUrl: `${baseUrl}/events/${event.id}`,
          track: event.track ?? undefined,
          trackConfig: event.trackConfig ?? undefined,
          tempValue: event.tempValue,
          precipChance: event.precipChance,
          ...(event.sportingRuleset !== undefined
            ? { sportingRuleset: event.sportingRuleset }
            : {}),
          carClassName: getCarClassDisplayName(raceTeam.carClass),
          members: memberNames,
          actorName,
        })

        if (
          threadResult &&
          (threadResult.threadId !== raceTeam.discordThreadId ||
            threadResult.mainMessageId !== (raceTeam.discordMainMessageId ?? null))
        ) {
          await prisma.raceTeam.update({
            where: { id: raceTeam.id },
            data: {
              ...(threadResult.threadId !== raceTeam.discordThreadId
                ? { discordThreadId: threadResult.threadId }
                : {}),
              ...(threadResult.mainMessageId !== (raceTeam.discordMainMessageId ?? null)
                ? { discordMainMessageId: threadResult.mainMessageId }
                : {}),
            },
          })
        }

        const targetThreadId = threadResult?.threadId ?? existingThreadId
        if (changeAction && targetThreadId) {
          await sendTeamThreadStrategyLinkNotification(targetThreadId, {
            action: changeAction,
            url: validation.url,
            source: 'admin',
            teamName: teamDisplayName,
            actorName,
          })
        }
      } catch (discordError) {
        logger.warn(
          { err: discordError, raceTeamId: raceTeam.id, existingThreadId },
          'Failed to sync iRacePlan URL update to Discord team thread'
        )
      }
    }

    revalidatePath('/events')
    revalidatePath(`/events/${raceTeam.race.eventId}`)

    return { success: true, iracePlanUrl: validation.url }
  } catch (error) {
    logger.error({ err: error }, 'Failed to update RaceTeam iRacePlan URL')
    return { success: false, error: 'Failed to save iRacePlan URL. Please try again.' }
  }
}

/**
 * Orchestration layer for team assignment notifications.
 * This function handles the "Business Logic":
 * 1. Fetches raw data from Prisma (Registrations, Users, RacerStats).
 * 2. Processes logic like calculating average SOF and mapping team compositions.
 * 3. Identifies which users have changed teams (Snapshots) to determine who to mention.
 * 4. Coordinates calls to lib/discord.ts to perform the actual API actions.
 * 5. Persists the resulting Discord IDs (Thread IDs) and Snapshots back to the database.
 */
export async function sendTeamsAssignmentNotification(
  raceId: string,
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized' }
  }

  if (!(await isVerifiedAdmin(session))) {
    return { message: 'Only admins can send notifications' }
  }

  if (!raceId) {
    return { message: 'Race ID required' }
  }

  try {
    // Load all necessary data from database
    const data = await loadRaceAssignmentData(raceId)

    // Execute the notification logic with preloaded data
    return await sendTeamsAssignmentNotificationWithData(
      data,
      {
        id: session.user.id,
        name: session.user.name || undefined,
        role: session.user.role,
      },
      options
    )
  } catch (error) {
    logger.error({ err: error }, 'Failed to send teams assigned notification')
    return { message: 'Failed to send notification' }
  }
}

export async function agreeToExpectations() {
  const session = await auth()
  if (!session || !session.user?.id) {
    throw new Error('Unauthorized')
  }

  await prisma.user.update({
    where: { id: session.user.id },
    data: { expectationsVersion: CURRENT_EXPECTATIONS_VERSION },
  })

  revalidatePath('/expectations')
  revalidatePath('/profile')
  revalidatePath('/roster')
  revalidatePath('/events/[id]', 'page')

  return {
    success: true,
    data: { expectationsVersion: CURRENT_EXPECTATIONS_VERSION },
  }
}
export async function adminRegisterDriver(prevState: State, formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized', timestamp: Date.now() }
  }

  // Admin only
  if (!(await isVerifiedAdmin(session))) {
    return { message: 'Only admins can use this function', timestamp: Date.now() }
  }

  const raceId = formData.get('raceId') as string
  const userId = formData.get('userId') as string
  const carClassId = formData.get('carClassId') as string

  if (!raceId || !userId || !carClassId) {
    return { message: 'Missing required fields', timestamp: Date.now() }
  }

  try {
    // Check race exists and is not completed
    const race = await prisma.race.findUnique({
      where: { id: raceId },
      select: {
        startTime: true,
        endTime: true,
        eventId: true,
        maxDriversPerTeam: true,
        teamsAssigned: true,
        teamAssignmentStrategy: true,
        event: {
          select: {
            carClasses: {
              select: { id: true },
            },
          },
        },
      },
    })

    if (!race) return { message: 'Race not found', timestamp: Date.now() }
    if (new Date() > race.endTime) {
      return { message: 'Cannot register for a completed race', timestamp: Date.now() }
    }

    const allowedCarClassIds = race.event?.carClasses?.map((c) => c.id).filter(Boolean)
    if (
      allowedCarClassIds &&
      allowedCarClassIds.length > 0 &&
      !allowedCarClassIds.includes(carClassId)
    ) {
      return { message: 'Invalid car class for this event', timestamp: Date.now() }
    }

    const teamId = null

    // Check if it's a regular user or a manual driver
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    })

    if (user) {
      // Check if already registered
      const existing = await prisma.registration.findUnique({
        where: { userId_raceId: { userId, raceId } },
      })

      if (existing) {
        return { message: 'User already registered for this race', timestamp: Date.now() }
      }

      // Create registration
      await prisma.registration.create({
        data: {
          userId,
          raceId,
          carClassId,
          teamId,
        },
      })
    } else {
      // Check if it's a manual driver
      const manualDriver = await prisma.manualDriver.findUnique({
        where: { id: userId },
        select: { id: true },
      })

      if (!manualDriver) return { message: 'Driver not found', timestamp: Date.now() }

      // Check if already registered
      const existing = await prisma.registration.findUnique({
        where: { manualDriverId_raceId: { manualDriverId: userId, raceId } },
      })

      if (existing) {
        return { message: 'Driver already registered for this race', timestamp: Date.now() }
      }

      // Create registration
      await prisma.registration.create({
        data: {
          manualDriverId: userId,
          raceId,
          carClassId,
          teamId,
        },
      })
    }

    // Admin-registered drivers stay unassigned until teams are set.
    revalidatePath(`/events`)

    const registration = await prisma.registration.findFirst({
      where: {
        ...(user ? { userId } : { manualDriverId: userId }),
        raceId,
      },
      include: {
        carClass: true,
        manualDriver: true,
        team: true,
        user: {
          select: {
            name: true,
            image: true,
            iracingCustomerId: true,
            accounts: {
              where: { provider: 'discord' },
              select: { providerAccountId: true },
            },
            racerStats: {
              select: {
                category: true,
                categoryId: true,
                irating: true,
                safetyRating: true,
                groupName: true,
              },
            },
          },
        },
        race: {
          select: {
            startTime: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                durationMins: true,
                tempValue: true,
                precipChance: true,
              },
            },
          },
        },
      },
    })

    // Send Discord notifications (non-blocking)
    try {
      const baseUrl = resolveAppBaseUrl()
      // Ensure event-level discussion thread exists
      const discussionThread = await refreshEventDiscussionThread({
        eventId: race.eventId,
        eventName: registration?.race.event.name || '',
        track: registration?.race.event.track ?? null,
        trackConfig: registration?.race.event.trackConfig ?? null,
        ...(registration?.race.event.durationMins !== undefined
          ? { durationMins: registration.race.event.durationMins }
          : {}),
        tempValue: registration?.race.event.tempValue ?? null,
        precipChance: registration?.race.event.precipChance ?? null,
      })
      const discussionThreadId = discussionThread.threadId

      // Send registration notification for regular users (not manual drivers)
      // Only send if we have both thread ID and guild ID
      const guildId = process.env.DISCORD_GUILD_ID
      if (registration?.user && discussionThreadId && guildId) {
        const discordAccount = registration.user.accounts[0]
        const otherRegisteredDrivers = await getOtherRegisteredDriversForRace(
          raceId,
          registration.id
        )

        await sendRegistrationNotification({
          userName: registration.user.name || 'Unknown User',
          userAvatarUrl: registration.user.image || undefined,
          eventName: registration.race.event.name,
          raceStartTime: registration.race.startTime,
          ...(registration.race.event.durationMins !== undefined
            ? { durationMins: registration.race.event.durationMins }
            : {}),
          carClassId: registration.carClassId || carClassId,
          carClassName: getCarClassDisplayName(registration.carClass),
          eventUrl: `${baseUrl}/events?eventId=${registration.race.event.id}`,
          discordUser: discordAccount?.providerAccountId
            ? {
                id: discordAccount.providerAccountId,
                name: registration.user.name || 'Unknown',
              }
            : undefined,
          otherRegisteredDrivers,
          threadId: discussionThreadId,
          guildId,
          track: registration.race.event.track ?? undefined,
          trackConfig: registration.race.event.trackConfig ?? undefined,
        })
      }
    } catch (notificationError) {
      // Log but don't fail the registration if notification fails
      logger.error({ err: notificationError }, 'Failed to send Discord notification')
    }

    if (race.teamsAssigned) {
      try {
        await sendTeamsAssignmentNotification(raceId)
      } catch (notificationError) {
        logger.error(
          { err: notificationError },
          'Failed to refresh teams assigned notification after adding driver'
        )
      }
    }

    return { message: 'Success', timestamp: Date.now(), registration }
  } catch (e) {
    logger.error({ err: e }, 'Admin register driver error')
    if (isRegistrationUserForeignKeyError(e)) {
      return {
        message:
          'Selected user no longer exists in the database. Please refresh driver search and try again.',
        timestamp: Date.now(),
      }
    }
    return { message: 'Failed to register driver', timestamp: Date.now() }
  }
}

export async function refreshEventDiscordThreads(
  eventId: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  const emptyFailure = (error: string): RefreshAllEventDiscordThreadsResult => ({
    success: false,
    eventFound: false,
    refreshedCount: 0,
    failedCount: 0,
    totalAttempted: 0,
    discussionThreadRefreshed: false,
    teamThreadsRefreshed: 0,
    failures: [],
    error,
  })

  const normalizedEventId = typeof eventId === 'string' ? eventId.trim() : ''
  const safeEventId = isValidRouteId(normalizedEventId) ? normalizedEventId : undefined

  try {
    const session = await auth()
    if (!session || !session.user?.id) {
      return emptyFailure('Unauthorized')
    }

    if (!(await isVerifiedAdmin(session))) {
      return emptyFailure('Only admins can refresh Discord threads.')
    }

    if (!safeEventId) {
      return emptyFailure('Invalid event ID.')
    }

    const result = await refreshAllEventDiscordThreads(safeEventId, session.user.name || undefined)

    if (result.refreshedCount > 0) {
      revalidatePath('/events')
    }

    return result
  } catch (error) {
    logger.error(
      { err: error, ...(safeEventId ? { eventId: safeEventId } : {}) },
      'Failed to refresh event Discord threads'
    )
    return emptyFailure('Failed to refresh Discord threads.')
  }
}
