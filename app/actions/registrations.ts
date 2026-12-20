import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { isVerifiedAdmin, verifyAdminSession } from '@/lib/auth-guards'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { CURRENT_EXPECTATIONS_VERSION } from '@/lib/config'
import {
  buildDiscordWebLink,
  postRosterChangeNotifications,
  refreshAllTeamThreads,
  sendRegistrationNotification,
} from '@/lib/discord'
import {
  extractSnapshotCarClassByTeamId,
  isPlainRecord,
  resolveRaceTeamThreads,
} from '@/lib/discord-thread-map'
import { resolveAppBaseUrl } from '@/lib/discord-utils'
import { Prisma } from '@/lib/generated/prisma/client'
import { TeamAssignmentStrategy } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  CAR_CLASS_DISPLAY_SELECT,
  RACE_WITH_TEAMS_SELECT,
  TEAM_LABEL_SELECT,
  USER_DISCORD_ACCOUNTS_SELECT,
} from '@/lib/prisma-selects'
import { findOverlappingRegistrations, type OverlappingRaceInfo } from '@/lib/registration-utils'
import { refreshEventDiscussionThread } from '@/lib/services/team-notification-service'
import { getAutoMaxDriversPerTeam, getRaceDurationMinutes, isMockUser } from '@/lib/utils'
import {
  postCarClassChangeNotification,
  sendTeamsAssignmentNotificationImpl,
} from './discord-threads'
import { racesWithTeams } from './race-teams-summary'

const logger = createLogger('actions/registrations')

export const RegistrationSchema = z.object({
  raceId: z.string().min(1).max(64),
  carClassId: z.string().min(1, 'Car class is required').max(64),
})

export type RaceTeamUpsertDb = {
  raceTeam?: {
    upsert?: typeof prisma.raceTeam.upsert
  }
}

export type State = {
  message: string
  errors?: Record<string, string[]>
  timestamp?: number
}

export type RegisterForRaceState = State & {
  overlappingRaces?: OverlappingRaceInfo[]
}

export async function upsertRaceTeamSlot(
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

export function isRegistrationUserForeignKeyError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code !== 'P2003') return false
  return JSON.stringify(error.meta ?? {}).includes('Registration_userId_fkey')
}

export async function getOtherRegisteredDriversForRace(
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
        carClass: { select: CAR_CLASS_DISPLAY_SELECT },
        user: {
          select: {
            name: true,
            image: true,
            accounts: USER_DISCORD_ACCOUNTS_SELECT,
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

export async function getAutoTeamId(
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

export async function rebalanceTeamsForClass(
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

export async function registerForRaceImpl(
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
      accounts: USER_DISCORD_ACCOUNTS_SELECT,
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
          select: CAR_CLASS_DISPLAY_SELECT,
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

export async function deleteRegistrationImpl(registrationId: string): Promise<void> {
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
        team: { select: TEAM_LABEL_SELECT },
        user: { select: { name: true } },
        manualDriver: { select: { name: true } },
        carClass: { select: CAR_CLASS_DISPLAY_SELECT },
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
          data: { discordTeamsSnapshot: updatedSnapshot },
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
                select: TEAM_LABEL_SELECT,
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
            select: RACE_WITH_TEAMS_SELECT,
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

        parallelWork.push(updateEventThread)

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

export async function updateRegistrationCarClassImpl(prevState: State, formData: FormData) {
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

export async function updateRegistrationRaceTimeImpl(prevState: State, formData: FormData) {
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

export async function adminRegisterDriverImpl(prevState: State, formData: FormData) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return {
      message: guard.status === 401 ? 'Unauthorized' : 'Only admins can use this function',
      timestamp: Date.now(),
    }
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
            accounts: USER_DISCORD_ACCOUNTS_SELECT,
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
        await sendTeamsAssignmentNotificationImpl(raceId)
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
