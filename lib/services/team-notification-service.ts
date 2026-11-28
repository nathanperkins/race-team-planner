import prisma from '@/lib/prisma'
import type { Prisma } from '@/lib/generated/prisma/client'
import { createLogger } from '@/lib/logger'
import { postRosterChangeNotifications } from '@/lib/discord'

const logger = createLogger('team-notification-service')

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function extractSnapshotTeamIds(rawSnapshot: unknown): string[] {
  if (!isPlainRecord(rawSnapshot)) return []
  return Object.values(rawSnapshot)
    .map((entry) => {
      if (typeof entry === 'string') return entry
      if (isPlainRecord(entry) && typeof entry.teamId === 'string') return entry.teamId
      return null
    })
    .filter((id): id is string => Boolean(id))
}

export interface DroppedRegistrationSnapshot {
  id: string
  userId: string | null
  manualDriverId: string | null
  teamId: string | null
  teamName: string | null
  driverName: string
  carClassId?: string
  carClassName?: string
}

type RegistrationRow = {
  id: string
  teamId: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  raceId: string
  team: { id: string; name: string; alias: string | null } | null
  carClass: { id: string; name: string; shortName: string | null }
  user: {
    name: string | null
    accounts: Array<{ providerAccountId: string }>
    racerStats: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name: string; irating: number | null } | null
}

type RaceAssignmentRegistration = {
  id: string
  teamId: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  team: { id: string; name: string; alias: string | null } | null
  carClass: { id: string; name: string; shortName: string | null }
  user: {
    name: string | null
    accounts: Array<{ providerAccountId: string }>
    racerStats: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name: string; irating: number | null } | null
}

export type RaceAssignmentData = {
  raceWithEvent: {
    id: string
    startTime: Date
    teamsAssigned: boolean
    discordTeamsThreadId: string | null
    discordTeamsSnapshot: Prisma.JsonValue | null
    discordTeamThreads: Prisma.JsonValue | null
    event: {
      id: string
      name: string
      track: string | null
      trackConfig: string | null
      tempValue: number | null
      precipChance: number | null
      carClasses: Array<{ name: string }>
      customCarClasses: string[]
    }
  }
  registrations: RaceAssignmentRegistration[]
  allTeams: Array<{ id: string; name: string; alias: string | null }>
  existingEventThreadRecord: { discordTeamsThreadId: string | null } | null
  siblingRaces: Array<{
    id: string
    startTime: Date
    discordTeamThreads: Prisma.JsonValue | null
    teamsAssigned: boolean
  }>
  siblingRaceRegistrations: Array<{
    raceId: string
    registrations: RaceAssignmentRegistration[]
  }>
}

function getPreferredRating(
  stats: Array<{ categoryId: number; category: string; irating: number }> | null | undefined
) {
  if (!stats || stats.length === 0) return null
  const preferred =
    stats.find((s) => s.categoryId === 5) ||
    stats.find((s) => s.category?.toLowerCase() === 'sports car') ||
    stats[0]
  return preferred?.irating ?? null
}

/** Build teams list and unassigned list from registrations for a single race. */
function buildTeamsFromRegistrations(
  registrations: RegistrationRow[],
  teamThreads: Record<string, string>,
  guildId: string | undefined,
  buildDiscordWebLink: (opts: { guildId: string; threadId: string }) => string
) {
  const teamsMap = new Map<
    string,
    {
      name: string
      alias: string | null
      officialName: string
      members: Array<{
        name: string
        carClass: string
        discordId?: string
        registrationId?: string
        rating: number
      }>
      carClassName?: string
    }
  >()
  const unassigned: Array<{
    name: string
    carClass: string
    discordId?: string
    registrationId?: string
    rating: number
  }> = []

  registrations.forEach((reg) => {
    const driverName = reg.user?.name || reg.manualDriver?.name || 'Driver'
    const carClassName = reg.carClass?.shortName || reg.carClass?.name || ''
    const discordId = reg.user?.accounts?.[0]?.providerAccountId
    const rating =
      getPreferredRating(
        (
          reg.user as {
            racerStats?: Array<{ categoryId: number; category: string; irating: number }>
          } | null
        )?.racerStats
      ) ??
      reg.manualDriver?.irating ??
      0
    if (reg.teamId && reg.team) {
      const existing = teamsMap.get(reg.teamId) || {
        name: reg.team.alias || reg.team.name,
        alias: reg.team.alias ?? null,
        officialName: reg.team.name,
        members: [],
      }
      existing.members.push({
        name: driverName,
        carClass: carClassName,
        discordId,
        registrationId: reg.id,
        rating,
      })
      if (!existing.carClassName) {
        existing.carClassName = carClassName
      }
      teamsMap.set(reg.teamId, existing)
    } else {
      unassigned.push({
        name: driverName,
        carClass: carClassName,
        discordId,
        registrationId: reg.id,
        rating,
      })
    }
  })

  const teamsList = Array.from(teamsMap.entries()).map(([teamId, team]) => {
    const total = team.members.reduce((sum, member) => sum + member.rating, 0)
    const avgSof = team.members.length ? Math.round(total / team.members.length) : 0
    const carClassName = team.carClassName || team.members[0]?.carClass
    const threadId = teamThreads[teamId]
    const threadUrl = guildId && threadId ? buildDiscordWebLink({ guildId, threadId }) : undefined
    return { ...team, avgSof, carClassName, threadUrl }
  })
  teamsList.sort((a, b) => a.name.localeCompare(b.name))
  teamsList.forEach((team) => team.members.sort((a, b) => a.name.localeCompare(b.name)))
  unassigned.sort((a, b) => a.name.localeCompare(b.name))

  return { teamsMap, teamsList, unassigned }
}

/**
 * Loads all necessary data from the database for team assignment notifications.
 * Kept outside 'use server' files so it is never exposed as a public Server Action.
 */
export async function loadRaceAssignmentData(raceId: string): Promise<RaceAssignmentData> {
  const registrationInclude = {
    team: { select: { name: true, alias: true, id: true } },
    carClass: { select: { id: true, name: true, shortName: true } },
    user: {
      select: {
        name: true,
        accounts: {
          where: { provider: 'discord' as const },
          select: { providerAccountId: true },
        },
        racerStats: { select: { categoryId: true, category: true, irating: true } },
      },
    },
    manualDriver: { select: { name: true, irating: true } },
  }

  // Load race with event data
  const raceWithEvent = await prisma.race.findUnique({
    where: { id: raceId },
    select: {
      id: true,
      startTime: true,
      teamsAssigned: true,
      discordTeamsThreadId: true,
      discordTeamsSnapshot: true,
      discordTeamThreads: true,
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          tempValue: true,
          precipChance: true,
          carClasses: { select: { name: true } },
          customCarClasses: true,
        },
      },
    },
  })

  if (!raceWithEvent?.event) {
    throw new Error('Race not found')
  }

  const existingTeamThreadIds = isPlainRecord(raceWithEvent.discordTeamThreads)
    ? Object.keys(raceWithEvent.discordTeamThreads)
    : []
  const snapshotTeamIds = extractSnapshotTeamIds(raceWithEvent.discordTeamsSnapshot)
  const referencedTeamIds = Array.from(new Set([...existingTeamThreadIds, ...snapshotTeamIds]))

  // Load data in parallel after getting the base race information
  const [currentRegistrations, allTeams, existingEventThreadRecord, siblingRaces] =
    await Promise.all([
      // Load all registrations for the current race, including unassigned drivers
      prisma.registration.findMany({
        where: { raceId },
        include: registrationInclude,
      }),

      // Load teams used in this race plus any teams previously linked via threads or snapshot
      prisma.team.findMany({
        where:
          referencedTeamIds.length > 0
            ? {
                OR: [{ registrations: { some: { raceId } } }, { id: { in: referencedTeamIds } }],
              }
            : {
                registrations: {
                  some: {
                    raceId: raceId,
                  },
                },
              },
        select: { id: true, name: true, alias: true },
      }),

      // Load existing event thread
      prisma.race.findFirst({
        where: {
          eventId: raceWithEvent.event.id,
          NOT: { discordTeamsThreadId: null },
        },
        select: { discordTeamsThreadId: true },
      }),

      // Load all sibling races so unassigned ones show as empty timeslots in the event thread
      prisma.race.findMany({
        where: {
          eventId: raceWithEvent.event.id,
          id: { not: raceId },
        },
        select: { id: true, startTime: true, discordTeamThreads: true, teamsAssigned: true },
        orderBy: { startTime: 'asc' },
      }),
    ])

  // Load registrations for sibling races that have teams assigned
  const assignedSiblingIds = siblingRaces
    .filter((race) => race.teamsAssigned)
    .map((race) => race.id)
  let siblingRegistrations: RegistrationRow[] = []
  if (assignedSiblingIds.length > 0) {
    siblingRegistrations = await prisma.registration.findMany({
      where: { raceId: { in: assignedSiblingIds } },
      include: registrationInclude,
    })
  }

  const siblingRaceRegistrations = siblingRaces
    .filter((sibling) => sibling.teamsAssigned)
    .map((sibling) => ({
      raceId: sibling.id,
      registrations: siblingRegistrations.filter((r) => r.raceId === sibling.id),
    }))

  return {
    raceWithEvent,
    registrations: currentRegistrations,
    allTeams,
    existingEventThreadRecord,
    siblingRaces,
    siblingRaceRegistrations,
  }
}

/**
 * Sends team assignment notifications with preloaded database data.
 * Kept outside 'use server' files so callers must go through the authenticated
 * sendTeamsAssignmentNotification Server Action.
 */
export async function sendTeamsAssignmentNotificationWithData(
  data: RaceAssignmentData,
  user: { id: string; name?: string; role: string },
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
): Promise<{ message: string }> {
  const {
    raceWithEvent: race,
    registrations,
    allTeams,
    existingEventThreadRecord,
    siblingRaces,
    siblingRaceRegistrations,
  } = data
  const { event } = race
  const raceId = race.id
  try {
    // Build current snapshot from registrations
    const currentSnapshot: Record<
      string,
      { teamId: string | null; driverName: string; carClassId: string; carClassName: string }
    > = {}
    registrations.forEach((reg) => {
      const driverName = reg.user?.name || reg.manualDriver?.name || 'Driver'
      currentSnapshot[reg.id] = {
        teamId: reg.teamId ?? reg.team?.id ?? null,
        driverName,
        carClassId: reg.carClass.id,
        carClassName: reg.carClass.shortName || reg.carClass.name,
      }
    })

    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
    const raceUrl = `${baseUrl}/events/${event.id}`

    const teamThreads = (race.discordTeamThreads as Record<string, string> | null) ?? {}
    const newlyCreatedOrReplacedTeamThreadIds = new Set<string>()
    const guildId = process.env.DISCORD_GUILD_ID
    const { addUsersToThread, buildDiscordWebLink, createOrUpdateTeamThread } =
      await import('@/lib/discord')

    const existingEventThreadId =
      existingEventThreadRecord?.discordTeamsThreadId ?? race.discordTeamsThreadId
    const mainEventThreadUrl =
      guildId && existingEventThreadId
        ? buildDiscordWebLink({ guildId, threadId: existingEventThreadId })
        : undefined

    const { teamsMap, teamsList, unassigned } = buildTeamsFromRegistrations(
      registrations as RegistrationRow[],
      teamThreads,
      guildId,
      buildDiscordWebLink
    )

    // Determine mentions and previous snapshot before updating threads so emptied team threads
    // can preserve their last-known car class.
    const previousSnapshot =
      (race.discordTeamsSnapshot as
        | Record<
            string,
            {
              teamId: string | null
              driverName: string
              carClassId?: string
              carClassName?: string
            }
          >
        | Record<string, string | null>
        | null) ?? null
    const isLegacyPreviousSnapshot =
      previousSnapshot &&
      Object.values(previousSnapshot).some((v) => typeof v === 'string' || v === null)
    const normalizedPreviousSnapshot: Record<
      string,
      { teamId: string | null; driverName: string; carClassName?: string }
    > | null = previousSnapshot
      ? isLegacyPreviousSnapshot
        ? Object.fromEntries(
            Object.entries(previousSnapshot as Record<string, string | null>).map(
              ([id, teamId]) => [id, { teamId, driverName: 'Driver', carClassName: undefined }]
            )
          )
        : (previousSnapshot as Record<
            string,
            { teamId: string | null; driverName: string; carClassName?: string }
          >)
      : null

    const allTeamsById = new Map(allTeams.map((t) => [t.id, t]))
    const emptiedTeamThreadEntries = Object.entries(teamThreads).filter(
      ([teamId, existingThreadId]) => Boolean(existingThreadId) && !teamsMap.has(teamId)
    )

    await Promise.all([
      ...Array.from(teamsMap.entries()).map(async ([teamId, team]) => {
        const memberDiscordIds = team.members
          .map((member) => member.discordId)
          .filter((id): id is string => Boolean(id))

        try {
          const existingThreadId = teamThreads[teamId]
          const threadId = await createOrUpdateTeamThread({
            teamName: team.name,
            teamAlias: team.alias,
            teamOfficialName: team.officialName,
            eventName: event.name,
            raceStartTime: race.startTime,
            existingThreadId,
            mainEventThreadUrl,
            memberDiscordIds,
            raceUrl,
            track: event.track ?? undefined,
            trackConfig: event.trackConfig ?? undefined,
            tempValue: event.tempValue,
            precipChance: event.precipChance,
            carClassName: team.carClassName,
            members: team.members.map((m) => m.name),
            actorName: user.name || 'Admin',
          })
          if (threadId) {
            if (threadId !== existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(threadId)
            }
            teamThreads[teamId] = threadId
          }
        } catch (error) {
          logger.error({ err: error }, 'Failed to create team thread')
        }
      }),
      ...emptiedTeamThreadEntries.map(async ([teamId, existingThreadId]) => {
        const teamRecord = allTeamsById.get(teamId)
        if (!teamRecord) return
        const lastKnownCarClass = normalizedPreviousSnapshot
          ? Object.values(normalizedPreviousSnapshot).find(
              (s) => s.teamId === teamId && s.carClassName
            )?.carClassName
          : undefined

        try {
          const threadId = await createOrUpdateTeamThread({
            teamName: teamRecord.alias || teamRecord.name,
            teamAlias: teamRecord.alias ?? undefined,
            teamOfficialName: teamRecord.name,
            eventName: event.name,
            raceStartTime: race.startTime,
            existingThreadId,
            mainEventThreadUrl,
            memberDiscordIds: [],
            raceUrl,
            track: event.track ?? undefined,
            trackConfig: event.trackConfig ?? undefined,
            tempValue: event.tempValue,
            precipChance: event.precipChance,
            carClassName: lastKnownCarClass,
            members: [],
            actorName: user.name || 'Admin',
          })
          if (threadId) {
            if (threadId !== existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(threadId)
            }
            teamThreads[teamId] = threadId
          } else if (threadId === null) {
            delete teamThreads[teamId]
          }
        } catch (error) {
          logger.error({ err: error, teamId }, 'Failed to update emptied team thread')
        }
      }),
    ])

    await Promise.all(
      Array.from(teamsMap.entries()).map(async ([teamId, team]) => {
        const threadId = teamThreads[teamId]
        if (!threadId) return
        const memberDiscordIds = team.members
          .map((member) => member.discordId)
          .filter((id): id is string => Boolean(id))
        if (memberDiscordIds.length === 0) return
        await addUsersToThread(threadId, memberDiscordIds)
      })
    )

    // Update thread URLs in teamsList after creating threads
    for (const team of teamsList) {
      const teamId = Array.from(teamsMap.entries()).find(([, t]) => t.name === team.name)?.[0]
      if (teamId && teamThreads[teamId] && guildId) {
        team.threadUrl = buildDiscordWebLink({ guildId, threadId: teamThreads[teamId] })
      }
    }

    const mentionRegistrationIds = new Set<string>()

    // Exclude any dropped record whose driver was re-added in the same save
    const effectiveDrops = (options?.droppedRegistrations ?? []).filter(
      (drop) =>
        !registrations.some(
          (reg) =>
            reg.id === drop.id ||
            (drop.userId !== null && reg.userId === drop.userId) ||
            (drop.manualDriverId !== null && reg.manualDriverId === drop.manualDriverId)
        )
    )

    // Count remaining sibling registrations across other timeslots in the same event (#147 parity)
    const droppedUserIds = Array.from(
      new Set(effectiveDrops.map((d) => d.userId).filter((id): id is string => Boolean(id)))
    )
    const stillRegisteredCountByRegId = new Map<string, number>()
    if (droppedUserIds.length > 0 && siblingRaces.length > 0) {
      const siblingRegsForDropped = await prisma.registration.findMany({
        where: {
          raceId: { in: siblingRaces.map((s) => s.id) },
          userId: { in: droppedUserIds },
        },
        select: { userId: true },
      })
      const countByUserId = new Map<string, number>()
      for (const row of siblingRegsForDropped ?? []) {
        if (!row.userId) continue
        countByUserId.set(row.userId, (countByUserId.get(row.userId) ?? 0) + 1)
      }
      for (const drop of effectiveDrops) {
        if (drop.userId) {
          stillRegisteredCountByRegId.set(drop.id, countByUserId.get(drop.userId) ?? 0)
        }
      }
    }

    // Build team name mapping - include ALL teams, not just those with current members
    // This ensures we can look up team names for drivers who moved FROM teams
    const teamNameById = new Map(allTeams.map((team) => [team.id, team.alias || team.name]))
    for (const drop of effectiveDrops) {
      if (drop.teamId && drop.teamName && !teamNameById.has(drop.teamId)) {
        teamNameById.set(drop.teamId, drop.teamName)
      }
    }

    const { buildRosterChangesFromTeamChangeDetails, buildTeamChangeDetails } =
      await import('@/lib/team-change-summary')

    const effectivePreviousSnapshot = normalizedPreviousSnapshot
      ? { ...normalizedPreviousSnapshot }
      : null
    if (effectivePreviousSnapshot) {
      for (const drop of effectiveDrops) {
        if (!(drop.id in effectivePreviousSnapshot)) {
          effectivePreviousSnapshot[drop.id] = {
            teamId: drop.teamId,
            driverName: drop.driverName,
            carClassName: drop.carClassName,
          }
        }
      }
    }

    const originalRecords = effectivePreviousSnapshot
      ? Object.entries(effectivePreviousSnapshot).map(([id, snapshot]) => ({
          id,
          driverName: snapshot.driverName || currentSnapshot[id]?.driverName || 'Driver',
          teamId: snapshot.teamId,
          teamName: snapshot.teamId ? (teamNameById.get(snapshot.teamId) ?? null) : null,
          carClassName: snapshot.carClassName || currentSnapshot[id]?.carClassName || 'Unknown',
        }))
      : []
    const pendingRecords = Object.entries(currentSnapshot).map(([id, snapshot]) => ({
      id,
      driverName: snapshot.driverName,
      teamId: snapshot.teamId,
      teamName: snapshot.teamId ? (teamNameById.get(snapshot.teamId) ?? null) : null,
      carClassName: snapshot.carClassName,
    }))
    const sharedChangeDetails = buildTeamChangeDetails({
      originalRecords,
      pendingRecords,
      teamNameById,
    })
    const rosterChanges = effectivePreviousSnapshot
      ? buildRosterChangesFromTeamChangeDetails(sharedChangeDetails, {
          stillRegisteredCountByRegistrationId: stillRegisteredCountByRegId,
        })
      : []

    // Event-thread mentions: only newly registered drivers.
    if (normalizedPreviousSnapshot) {
      Object.entries(currentSnapshot).forEach(([regId]) => {
        if (!(regId in normalizedPreviousSnapshot)) {
          mentionRegistrationIds.add(regId)
        }
      })
    }

    // Team-thread mentions: drivers added/moved into a team during this save.
    const registrationDiscordIdById = new Map<string, string>()
    registrations.forEach((reg) => {
      const discordId = reg.user?.accounts?.[0]?.providerAccountId
      if (discordId) {
        registrationDiscordIdById.set(reg.id, discordId)
      }
    })
    const teamMentionDiscordIdsByTeamId = new Map<string, Set<string>>()
    sharedChangeDetails.forEach((detail) => {
      if (!detail.toTeamId) return
      if (detail.type !== 'added' && detail.type !== 'moved') return
      const discordId = registrationDiscordIdById.get(detail.registrationId)
      if (!discordId) return
      const existing = teamMentionDiscordIdsByTeamId.get(detail.toTeamId) ?? new Set<string>()
      existing.add(discordId)
      teamMentionDiscordIdsByTeamId.set(detail.toTeamId, existing)
    })
    const teamMentionDiscordIdsRecord = Object.fromEntries(
      Array.from(teamMentionDiscordIdsByTeamId.entries()).map(([teamId, ids]) => [
        teamId,
        Array.from(ids),
      ])
    )

    // Build timeslots: current race + all other races in the event
    const timeslots: Array<{
      raceStartTime: Date
      teams: typeof teamsList
      unassigned?: typeof unassigned
    }> = []

    // Add current race timeslot
    timeslots.push({
      raceStartTime: race.startTime,
      teams: teamsList,
      unassigned: unassigned.length > 0 ? unassigned : undefined,
    })

    // Add sibling race timeslots
    for (const sibling of siblingRaces) {
      if (sibling.teamsAssigned) {
        const siblingRegs = siblingRaceRegistrations.find(
          (sr) => sr.raceId === sibling.id
        )?.registrations
        if (siblingRegs) {
          const siblingThreads = (sibling.discordTeamThreads as Record<string, string> | null) ?? {}
          const { teamsList: sibTeams, unassigned: sibUnassigned } = buildTeamsFromRegistrations(
            siblingRegs as RegistrationRow[],
            siblingThreads,
            guildId,
            buildDiscordWebLink
          )
          timeslots.push({
            raceStartTime: sibling.startTime,
            teams: sibTeams,
            unassigned: sibUnassigned.length > 0 ? sibUnassigned : undefined,
          })
        }
      } else {
        // Show empty timeslot for races without teams assigned yet
        timeslots.push({
          raceStartTime: sibling.startTime,
          teams: [],
        })
      }
    }

    // Sort timeslots by start time
    timeslots.sort((a, b) => a.raceStartTime.getTime() - b.raceStartTime.getTime())

    // Determine if event thread already exists (meaning this is a 2nd+ timeslot assignment)
    const existingThreadId = existingEventThreadId

    // Combine car classes from relations and custom car classes
    const carClasses = [
      ...event.carClasses.map((carClass) => carClass.name),
      ...event.customCarClasses,
    ]

    const { createOrUpdateEventThread, sendTeamsAssignedNotification } =
      await import('@/lib/discord')

    // 1. Create or update the event thread with team composition
    const threadResult = await createOrUpdateEventThread({
      eventName: event.name,
      raceUrl,
      track: event.track ?? undefined,
      trackConfig: event.trackConfig ?? undefined,
      tempValue: event.tempValue,
      precipChance: event.precipChance,
      carClasses,
      timeslots,
      threadId: existingThreadId,
      mentionRegistrationIds: Array.from(mentionRegistrationIds),
    })

    if (!threadResult.ok) {
      logger.error('Failed to create/update event thread')
      return { message: 'Failed to create event thread' }
    }

    const threadId = threadResult.threadId!

    // 2. Send chat notification
    // Scenario 1: First save with any registrations → post "Teams Assigned"
    //   (includes the case where all drivers are unassigned — no teams yet, plus any drops)
    // Scenario 1b: First save where all drivers were dropped → post drop notification to event thread only
    // Scenario 2: Update with actual changes → post "Teams Updated" + roster changes
    // Scenario 3: No change → skip entirely
    const isFirstAssignment = previousSnapshot === null
    const firstSaveDroppedChanges =
      isFirstAssignment && effectiveDrops.length > 0
        ? effectiveDrops
            .map((drop) => ({
              type: 'dropped' as const,
              driverName: drop.driverName,
              fromTeam:
                (drop.teamId ? (teamNameById.get(drop.teamId) ?? drop.teamName) : null) ||
                'Unassigned',
              stillRegisteredCount: stillRegisteredCountByRegId.get(drop.id) ?? 0,
              ...(drop.carClassName && drop.carClassName !== 'Unknown'
                ? { carClassName: drop.carClassName }
                : {}),
            }))
            .sort((a, b) => a.driverName.localeCompare(b.driverName))
        : []
    const rosterChangesForNotification = isFirstAssignment
      ? firstSaveDroppedChanges.length > 0
        ? firstSaveDroppedChanges
        : undefined
      : rosterChanges.length > 0
        ? rosterChanges
        : undefined

    if (
      (isFirstAssignment && registrations.length > 0) ||
      (!isFirstAssignment && rosterChangesForNotification)
    ) {
      await sendTeamsAssignedNotification(
        threadId,
        {
          eventName: event.name,
          raceStartTime: race.startTime,
          timeslots,
          eventUrl: raceUrl,
          rosterChanges: rosterChangesForNotification,
          adminName: user.name || 'Admin',
          teamThreads,
          teamNameById,
          suppressTeamThreadIds: Array.from(newlyCreatedOrReplacedTeamThreadIds),
          teamMentionDiscordIdsByTeamId: teamMentionDiscordIdsRecord,
        },
        {
          title: isFirstAssignment ? '🏁 Teams Assigned' : '🏁 Teams Updated',
        }
      )
    } else if (
      isFirstAssignment &&
      registrations.length === 0 &&
      firstSaveDroppedChanges.length > 0
    ) {
      await postRosterChangeNotifications(
        threadId,
        firstSaveDroppedChanges,
        process.env.DISCORD_BOT_TOKEN || '',
        user.name || 'Admin',
        race.startTime,
        teamThreads,
        teamNameById,
        Array.from(newlyCreatedOrReplacedTeamThreadIds),
        teamMentionDiscordIdsRecord
      )
    }

    // 3. Update database with thread info and roster snapshot
    // Keep discordTeamsSnapshot unset when the first save left zero registrations so a future
    // first assignment still emits "Teams Assigned".
    await prisma.race.update({
      where: { id: raceId },
      data: {
        ...(isFirstAssignment && registrations.length === 0
          ? {}
          : { discordTeamsSnapshot: currentSnapshot }),
        discordTeamThreads: teamThreads,
      },
    })

    await prisma.race.updateMany({
      where: { eventId: event.id },
      data: { discordTeamsThreadId: threadId },
    })

    return { message: 'Success' }
  } catch (error) {
    logger.error({ err: error }, 'Failed to send teams assigned notification')
    return { message: 'Failed to send notification' }
  }
}
