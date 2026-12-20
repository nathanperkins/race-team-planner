import prisma from '@/lib/prisma'
import type { Prisma } from '@/lib/generated/prisma/client'
import { appLocale, appTimeZone } from '@/lib/config'
import { createLogger } from '@/lib/logger'
import {
  addUsersToThread,
  archiveAndLockDiscordThread,
  buildDiscordWebLink,
  createOrUpdateEventThread,
  createOrUpdateTeamThread,
  postRosterChangeNotifications,
  postSilentThreadMessage,
  renameDiscordThread,
} from '@/lib/discord'
import {
  buildEventThreadName,
  buildTeamThreadName,
  formatSafeDiscordErrorMessage,
  isSafeDiscordId,
  resolveAppBaseUrl,
  type RaceTimeslotData,
} from '@/lib/discord-utils'
import { mapWithConcurrency } from '@/lib/concurrency'
import {
  buildEventTeamThreadsMap,
  extractSnapshotCarClassByTeamId,
  getRaceTeamThreads,
  isPlainRecord,
  normalizeTeamsSnapshot,
  resolveRaceTeamThreads,
  setRaceTeamThreads,
} from '@/lib/discord-thread-map'
import { deduplicateCarClassNames, getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  buildRosterChangesFromTeamChangeDetails,
  buildTeamChangeDetails,
} from '@/lib/team-change-summary'

const logger = createLogger('team-notification-service')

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

export type EventThreadRaceTeam = {
  id: string
  teamId: string
  carClassId?: string
  discordThreadId?: string | null
  discordMainMessageId?: string | null
  iracePlanUrl?: string | null
  team: { id: string; name: string; alias?: string | null }
  carClass: { id?: string; name: string; shortName?: string | null; alias?: string | null }
}

export type EventThreadRegistration = {
  id: string
  teamId?: string | null
  raceTeamId?: string | null
  carClassId?: string
  userId?: string | null
  manualDriverId?: string | null
  team: { id: string; name: string; alias?: string | null } | null
  carClass: { id?: string; name: string; shortName?: string | null; alias?: string | null }
  user: {
    name?: string | null
    accounts?: Array<{ provider?: string; providerAccountId: string }>
    racerStats?: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name?: string | null; irating?: number | null } | null
}

export type EventThreadRaceInput = {
  id: string
  startTime: Date
  registrations: EventThreadRegistration[]
  raceTeams?: EventThreadRaceTeam[]
}

type RegistrationRow = {
  id: string
  teamId: string | null
  raceTeamId?: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  raceId: string
  team: { id: string; name: string; alias: string | null } | null
  carClass: { id: string; name: string; shortName: string | null; alias?: string | null }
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
  raceTeamId?: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  team: { id: string; name: string; alias: string | null } | null
  carClass: { id: string; name: string; shortName: string | null; alias?: string | null }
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
    discordTeamsSnapshot: Prisma.JsonValue | null
    raceTeams?: EventThreadRaceTeam[]
    event: {
      id: string
      name: string
      track: string | null
      trackConfig: string | null
      durationMins?: number | null
      tempValue: number | null
      precipChance: number | null
      sportingRuleset?: string | null
      discordTeamsThreadId: string | null
      discordMainMessageId?: string | null
      discordTeamThreads: Prisma.JsonValue | null
      carClasses: Array<{ name: string; shortName?: string | null; alias?: string | null }>
      customCarClasses: string[]
    }
  }
  registrations: RaceAssignmentRegistration[]
  allTeams: Array<{ id: string; name: string; alias: string | null }>
  siblingRaces: Array<{
    id: string
    startTime: Date
    teamsAssigned: boolean
    raceTeams?: EventThreadRaceTeam[]
  }>
  siblingRaceRegistrations: Array<{
    raceId: string
    registrations: RaceAssignmentRegistration[]
    raceTeams?: EventThreadRaceTeam[]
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

function getDiscordAccountId(
  accounts: Array<{ provider?: string; providerAccountId: string }> | undefined
): string | undefined {
  if (!accounts || accounts.length === 0) return undefined
  const discordAccount = accounts.find((acc) => !acc.provider || acc.provider === 'discord')
  return discordAccount?.providerAccountId
}

const raceTeamThreadSelect = {
  id: true,
  teamId: true,
  carClassId: true,
  discordThreadId: true,
  discordMainMessageId: true,
  iracePlanUrl: true,
  team: { select: { id: true, name: true, alias: true } },
  carClass: { select: { id: true, name: true, shortName: true, alias: true } },
} as const

/**
 * Build teams list and unassigned list from canonical `RaceTeam` slots and registrations
 * for a single race. `RaceTeam.carClass` is authoritative whenever a `RaceTeam` exists.
 */
function buildTeamsFromRegistrations(
  registrations: EventThreadRegistration[],
  teamThreads: Record<string, string>,
  guildId: string | undefined,
  raceTeams?: EventThreadRaceTeam[] | null
) {
  const raceTeamByTeamId = new Map((raceTeams ?? []).map((rt) => [rt.teamId, rt]))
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

  // Seed canonical RaceTeam slots first so empty team slots are represented and
  // canonical carClass is always authoritative over individual registrations.
  for (const raceTeam of raceTeams ?? []) {
    const canonicalClassName = getCarClassDisplayName(raceTeam.carClass) || undefined
    teamsMap.set(raceTeam.teamId, {
      name: raceTeam.team.alias || raceTeam.team.name,
      alias: raceTeam.team.alias ?? null,
      officialName: raceTeam.team.name,
      members: [],
      ...(canonicalClassName ? { carClassName: canonicalClassName } : {}),
    })
  }

  registrations.forEach((reg) => {
    const driverName = reg.user?.name || reg.manualDriver?.name || 'Driver'
    const regCarClassName = getCarClassDisplayName(reg.carClass)
    const discordId = getDiscordAccountId(reg.user?.accounts)
    const rating = getPreferredRating(reg.user?.racerStats) ?? reg.manualDriver?.irating ?? 0
    const resolvedTeamId = reg.teamId ?? reg.team?.id ?? null

    const canonicalRaceTeam = resolvedTeamId ? raceTeamByTeamId.get(resolvedTeamId) : undefined
    const teamInfo = canonicalRaceTeam?.team ?? reg.team

    if (resolvedTeamId && teamInfo) {
      const canonicalClassName = getCarClassDisplayName(canonicalRaceTeam?.carClass) || undefined

      const existing = teamsMap.get(resolvedTeamId) || {
        name: teamInfo.alias || teamInfo.name,
        alias: teamInfo.alias ?? null,
        officialName: teamInfo.name,
        members: [],
        ...(canonicalClassName ? { carClassName: canonicalClassName } : {}),
      }
      existing.members.push({
        name: driverName,
        carClass: canonicalClassName ?? regCarClassName,
        discordId,
        registrationId: reg.id,
        rating,
      })
      if (!existing.carClassName) {
        existing.carClassName = canonicalClassName ?? regCarClassName
      }
      teamsMap.set(resolvedTeamId, existing)
    } else {
      unassigned.push({
        name: driverName,
        carClass: regCarClassName,
        discordId,
        registrationId: reg.id,
        rating,
      })
    }
  })

  const teamsList = Array.from(teamsMap.entries()).map(([teamId, team]) => {
    const total = team.members.reduce((sum, member) => sum + member.rating, 0)
    const avgSof = team.members.length > 0 ? Math.round(total / team.members.length) : undefined
    const carClassName = team.carClassName || team.members[0]?.carClass
    const threadId = raceTeamByTeamId.get(teamId)?.discordThreadId || teamThreads[teamId]
    const threadUrl = guildId && threadId ? buildDiscordWebLink({ guildId, threadId }) : undefined
    return { ...team, avgSof, carClassName, threadUrl }
  })
  teamsList.sort((a, b) => a.name.localeCompare(b.name))
  teamsList.forEach((team) => team.members.sort((a, b) => a.name.localeCompare(b.name)))
  unassigned.sort((a, b) => a.name.localeCompare(b.name))

  return { teamsMap, teamsList, unassigned }
}

/**
 * Shared builder for event thread timeslots.
 * Preserves team thread URLs (scoped per raceId) and average SOF across all event-thread updates.
 */
export function buildEventTimeslots(
  races: EventThreadRaceInput[],
  eventTeamThreads: Prisma.JsonValue | Record<string, Record<string, string>> | null | undefined,
  guildId?: string
): RaceTimeslotData[] {
  return [...races]
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
    .map((race) => {
      const raceThreads = resolveRaceTeamThreads(race.raceTeams, eventTeamThreads, race.id)
      const { teamsList, unassigned } = buildTeamsFromRegistrations(
        race.registrations,
        raceThreads,
        guildId,
        race.raceTeams
      )
      return {
        raceStartTime: race.startTime,
        teams: teamsList,
        unassigned: unassigned.length > 0 ? unassigned : undefined,
      }
    })
}

/**
 * Ensures an event-level discussion thread exists and reflects current registrations,
 * preserving team thread URLs and average SOF.
 */
export async function refreshEventDiscussionThread(options: {
  eventId: string
  eventName?: string
  track?: string | null
  trackConfig?: string | null
  durationMins?: number | null
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  existingThreadId?: string | null
  existingMainMessageId?: string | null
  updateOnly?: boolean
  preloaded?: {
    event: {
      id: string
      name: string
      track: string | null
      trackConfig: string | null
      durationMins?: number | null
      tempValue: number | null
      precipChance: number | null
      sportingRuleset?: string | null
      discordTeamsThreadId?: string | null
      discordMainMessageId?: string | null
      discordTeamThreads?: Prisma.JsonValue | null
      carClasses: Array<{ name: string; shortName?: string | null; alias?: string | null }>
      customCarClasses: string[]
    }
    races: EventThreadRaceInput[]
  }
}): Promise<{ threadId: string | null; createdOrReplaced: boolean; error?: string }> {
  const baseUrl = resolveAppBaseUrl()
  const guildId = process.env.DISCORD_GUILD_ID
  const updateOnly = options.updateOnly === true

  let eventData = options.preloaded?.event ?? null
  let allRaces = options.preloaded?.races ?? null

  if (!eventData || !allRaces) {
    const [fetchedEvent, fetchedRaces] = await Promise.all([
      prisma.event.findUnique({
        where: { id: options.eventId },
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
      }),
      prisma.race.findMany({
        where: { eventId: options.eventId },
        select: {
          id: true,
          startTime: true,
          raceTeams: {
            select: raceTeamThreadSelect,
          },
          registrations: {
            select: {
              id: true,
              teamId: true,
              team: { select: { id: true, name: true, alias: true } },
              carClass: { select: { name: true, shortName: true, alias: true } },
              user: {
                select: {
                  name: true,
                  accounts: {
                    where: { provider: 'discord' },
                    select: { providerAccountId: true },
                  },
                  racerStats: { select: { categoryId: true, category: true, irating: true } },
                },
              },
              manualDriver: { select: { name: true, irating: true } },
            },
          },
        },
        orderBy: { startTime: 'asc' },
      }),
    ])
    eventData = fetchedEvent
    allRaces = fetchedRaces
  }

  if (!eventData) {
    logger.warn(
      { eventId: options.eventId },
      'Skipping event discussion thread refresh: event not found'
    )
    return updateOnly
      ? { threadId: null, createdOrReplaced: false, error: 'Event not found' }
      : { threadId: null, createdOrReplaced: false }
  }

  const rawPreviousThreadId = options.existingThreadId ?? eventData.discordTeamsThreadId ?? null
  const previousThreadId =
    typeof rawPreviousThreadId === 'string' ? rawPreviousThreadId.trim() || null : null
  const storedEventThreadId =
    typeof eventData.discordTeamsThreadId === 'string'
      ? eventData.discordTeamsThreadId.trim() || null
      : null
  if (updateOnly && !previousThreadId) {
    return {
      threadId: null,
      createdOrReplaced: false,
      error: 'No linked event thread found',
    }
  }
  if (updateOnly && previousThreadId && !isSafeDiscordId(previousThreadId)) {
    return {
      threadId: null,
      createdOrReplaced: false,
      error: 'Invalid Discord thread ID',
    }
  }

  const storedMainMessageId = eventData.discordMainMessageId ?? null
  const previousMainMessageId =
    options.existingMainMessageId !== undefined
      ? options.existingMainMessageId
      : previousThreadId === storedEventThreadId
        ? storedMainMessageId
        : null
  const carClasses = deduplicateCarClassNames([
    ...(eventData?.carClasses ?? []),
    ...(eventData?.customCarClasses ?? []).map((name) => ({ name })),
  ])
  const timeslots = buildEventTimeslots(allRaces, eventData?.discordTeamThreads, guildId)
  const resolvedSportingRuleset =
    options.sportingRuleset !== undefined ? options.sportingRuleset : eventData?.sportingRuleset
  const resolvedDurationMins =
    options.durationMins !== undefined ? options.durationMins : eventData?.durationMins

  const result = await createOrUpdateEventThread({
    eventName: options.eventName ?? eventData?.name ?? '',
    raceUrl: `${baseUrl}/events?eventId=${options.eventId}`,
    track: options.track ?? eventData?.track ?? undefined,
    trackConfig: options.trackConfig ?? eventData?.trackConfig ?? undefined,
    ...(resolvedDurationMins !== undefined ? { durationMins: resolvedDurationMins } : {}),
    tempValue: options.tempValue !== undefined ? options.tempValue : eventData?.tempValue,
    precipChance:
      options.precipChance !== undefined ? options.precipChance : eventData?.precipChance,
    ...(resolvedSportingRuleset !== undefined ? { sportingRuleset: resolvedSportingRuleset } : {}),
    carClasses,
    timeslots,
    threadId: previousThreadId ?? undefined,
    mainMessageId: previousMainMessageId ?? undefined,
    ...(updateOnly ? { updateOnly: true } : {}),
  })

  if (result.ok && result.threadId) {
    const createdOrReplaced = result.threadId !== previousThreadId
    const nextMainMessageId =
      result.mainMessageId !== undefined
        ? result.mainMessageId
        : createdOrReplaced
          ? null
          : previousMainMessageId
    const threadIdChanged = result.threadId !== (eventData.discordTeamsThreadId ?? null)
    const mainMessageIdChanged = nextMainMessageId !== storedMainMessageId

    if (createdOrReplaced || threadIdChanged || mainMessageIdChanged) {
      const persistUpdate = () =>
        prisma.event.update({
          where: { id: options.eventId },
          data: {
            ...(createdOrReplaced || threadIdChanged
              ? { discordTeamsThreadId: result.threadId }
              : {}),
            ...(mainMessageIdChanged ? { discordMainMessageId: nextMainMessageId } : {}),
          },
        })

      if (updateOnly) {
        try {
          await persistUpdate()
        } catch (error) {
          logger.warn(
            { err: error, eventId: options.eventId },
            'Failed to persist updated event discussion main message ID after thread refresh'
          )
        }
      } else {
        await persistUpdate()
      }
    }
    return { threadId: result.threadId, createdOrReplaced }
  }

  logger.error('Failed to create or update event discussion thread')
  return updateOnly
    ? {
        threadId: null,
        createdOrReplaced: false,
        error: result.error ?? 'Failed to update Discord thread',
      }
    : { threadId: null, createdOrReplaced: false }
}

/**
 * Loads all necessary data from the database for team assignment notifications.
 * Kept outside 'use server' files so it is never exposed as a public Server Action.
 */
export async function loadRaceAssignmentData(raceId: string): Promise<RaceAssignmentData> {
  const registrationInclude = {
    team: { select: { name: true, alias: true, id: true } },
    carClass: { select: { id: true, name: true, shortName: true, alias: true } },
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

  // Load race with event data and canonical RaceTeam slots
  const raceWithEvent = await prisma.race.findUnique({
    where: { id: raceId },
    select: {
      id: true,
      startTime: true,
      teamsAssigned: true,
      discordTeamsSnapshot: true,
      raceTeams: {
        select: raceTeamThreadSelect,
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
  })

  if (!raceWithEvent?.event) {
    throw new Error('Race not found')
  }

  const existingTeamThreadIds = Object.keys(
    resolveRaceTeamThreads(raceWithEvent.raceTeams, raceWithEvent.event.discordTeamThreads, raceId)
  )
  const raceTeamIds = (raceWithEvent.raceTeams ?? []).map((rt) => rt.teamId)
  const snapshotTeamIds = extractSnapshotTeamIds(raceWithEvent.discordTeamsSnapshot)
  const referencedTeamIds = Array.from(
    new Set([...existingTeamThreadIds, ...raceTeamIds, ...snapshotTeamIds])
  )

  // Load data in parallel after getting the base race information
  const [currentRegistrations, allTeams, siblingRaces] = await Promise.all([
    // Load all registrations for the current race, including unassigned drivers
    prisma.registration.findMany({
      where: { raceId },
      include: registrationInclude,
    }),

    // Load teams used in this race plus any teams previously linked via RaceTeam, threads, or snapshot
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

    // Load all sibling races so unassigned ones show as empty timeslots in the event thread
    prisma.race.findMany({
      where: {
        eventId: raceWithEvent.event.id,
        id: { not: raceId },
      },
      select: {
        id: true,
        startTime: true,
        teamsAssigned: true,
        raceTeams: {
          select: raceTeamThreadSelect,
        },
      },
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
      raceTeams: sibling.raceTeams,
    }))

  return {
    raceWithEvent,
    registrations: currentRegistrations,
    allTeams,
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
        carClassName: getCarClassDisplayName(reg.carClass),
      }
    })

    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
    const raceUrl = `${baseUrl}/events/${event.id}`

    const raceTeamByTeamId = new Map((race.raceTeams ?? []).map((rt) => [rt.teamId, rt]))
    const teamThreads = resolveRaceTeamThreads(race.raceTeams, event.discordTeamThreads, raceId)
    const teamMainMessageIds: Record<string, string | null> = {}
    const newlyCreatedOrReplacedTeamThreadIds = new Set<string>()
    const clearedThreadTeamIds = new Set<string>()
    const guildId = process.env.DISCORD_GUILD_ID

    const existingEventThreadId = event.discordTeamsThreadId ?? null
    const existingEventMainMessageId = event.discordMainMessageId ?? null
    const mainEventThreadUrl =
      guildId && existingEventThreadId
        ? buildDiscordWebLink({ guildId, threadId: existingEventThreadId })
        : undefined

    const { teamsMap } = buildTeamsFromRegistrations(
      registrations,
      teamThreads,
      guildId,
      race.raceTeams
    )

    // Determine previous snapshot before updating threads so legacy emptied team threads
    // without a RaceTeam row can still preserve their last-known car class.
    const normalizedPreviousSnapshot = normalizeTeamsSnapshot(race.discordTeamsSnapshot)
    const snapshotCarClassByTeamId = extractSnapshotCarClassByTeamId(race.discordTeamsSnapshot)

    const allTeamsById = new Map(allTeams.map((t) => [t.id, t]))
    const activeTeams = Array.from(teamsMap.entries()).filter(([, team]) => team.members.length > 0)
    const emptiedTeamThreadEntries = Object.entries(teamThreads).filter(
      ([teamId, existingThreadId]) =>
        Boolean(existingThreadId) &&
        (!teamsMap.has(teamId) || (teamsMap.get(teamId)?.members.length ?? 0) === 0)
    )

    await Promise.all([
      ...activeTeams.map(async ([teamId, team]) => {
        const memberDiscordIds = team.members
          .map((member) => member.discordId)
          .filter((id): id is string => Boolean(id))

        try {
          const existingThreadId = teamThreads[teamId]
          const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
          const existingMainMessageId =
            existingThreadId && canonicalRaceTeam?.discordThreadId === existingThreadId
              ? (canonicalRaceTeam.discordMainMessageId ?? null)
              : null
          const teamThreadResult = await createOrUpdateTeamThread({
            teamName: team.name,
            teamAlias: team.alias,
            teamOfficialName: team.officialName,
            eventName: event.name,
            raceStartTime: race.startTime,
            existingThreadId,
            existingMainMessageId,
            mainEventThreadUrl,
            ...(canonicalRaceTeam?.iracePlanUrl !== undefined
              ? { iracePlanUrl: canonicalRaceTeam.iracePlanUrl }
              : {}),
            memberDiscordIds,
            raceUrl,
            track: event.track ?? undefined,
            trackConfig: event.trackConfig ?? undefined,
            tempValue: event.tempValue,
            precipChance: event.precipChance,
            ...(event.sportingRuleset !== undefined
              ? { sportingRuleset: event.sportingRuleset }
              : {}),
            carClassName: team.carClassName,
            members: team.members.map((m) => m.name),
            actorName: user.name || 'Admin',
          })
          if (teamThreadResult?.threadId) {
            if (teamThreadResult.threadId !== existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(teamThreadResult.threadId)
            }
            teamThreads[teamId] = teamThreadResult.threadId
            teamMainMessageIds[teamId] = teamThreadResult.mainMessageId
          }
        } catch (error) {
          logger.error({ err: error }, 'Failed to create team thread')
        }
      }),
      ...emptiedTeamThreadEntries.map(async ([teamId, existingThreadId]) => {
        const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
        const teamRecord = canonicalRaceTeam?.team ?? allTeamsById.get(teamId)
        if (!teamRecord) return
        const canonicalOrLastKnownCarClass =
          getCarClassDisplayName(canonicalRaceTeam?.carClass) || snapshotCarClassByTeamId[teamId]
        const existingMainMessageId =
          canonicalRaceTeam?.discordThreadId === existingThreadId
            ? (canonicalRaceTeam.discordMainMessageId ?? null)
            : null

        try {
          const teamThreadResult = await createOrUpdateTeamThread({
            teamName: teamRecord.alias || teamRecord.name,
            teamAlias: teamRecord.alias ?? undefined,
            teamOfficialName: teamRecord.name,
            eventName: event.name,
            raceStartTime: race.startTime,
            existingThreadId,
            existingMainMessageId,
            mainEventThreadUrl,
            ...(canonicalRaceTeam?.iracePlanUrl !== undefined
              ? { iracePlanUrl: canonicalRaceTeam.iracePlanUrl }
              : {}),
            memberDiscordIds: [],
            raceUrl,
            track: event.track ?? undefined,
            trackConfig: event.trackConfig ?? undefined,
            tempValue: event.tempValue,
            precipChance: event.precipChance,
            ...(event.sportingRuleset !== undefined
              ? { sportingRuleset: event.sportingRuleset }
              : {}),
            carClassName: canonicalOrLastKnownCarClass,
            members: [],
            actorName: user.name || 'Admin',
          })
          if (teamThreadResult?.threadId) {
            if (teamThreadResult.threadId !== existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(teamThreadResult.threadId)
            }
            teamThreads[teamId] = teamThreadResult.threadId
            teamMainMessageIds[teamId] = teamThreadResult.mainMessageId
          } else if (teamThreadResult === null) {
            delete teamThreads[teamId]
            delete teamMainMessageIds[teamId]
            clearedThreadTeamIds.add(teamId)
          }
        } catch (error) {
          logger.error({ err: error, teamId }, 'Failed to update emptied team thread')
        }
      }),
    ])

    await Promise.all(
      activeTeams.map(async ([teamId, team]) => {
        const threadId = teamThreads[teamId]
        if (!threadId) return
        const memberDiscordIds = team.members
          .map((member) => member.discordId)
          .filter((id): id is string => Boolean(id))
        if (memberDiscordIds.length === 0) return
        await addUsersToThread(threadId, memberDiscordIds)
      })
    )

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

    const carClassNameById = new Map<string, string>()
    for (const reg of registrations) {
      if (reg.carClass?.id) {
        carClassNameById.set(reg.carClass.id, getCarClassDisplayName(reg.carClass))
      }
    }
    for (const rt of race.raceTeams ?? []) {
      if (rt.carClass?.id) {
        carClassNameById.set(rt.carClass.id, getCarClassDisplayName(rt.carClass))
      }
    }

    const effectivePreviousSnapshot = normalizedPreviousSnapshot
      ? { ...normalizedPreviousSnapshot }
      : null
    if (effectivePreviousSnapshot) {
      for (const drop of effectiveDrops) {
        if (!(drop.id in effectivePreviousSnapshot)) {
          effectivePreviousSnapshot[drop.id] = {
            teamId: drop.teamId,
            driverName: drop.driverName,
            ...(drop.carClassId ? { carClassId: drop.carClassId } : {}),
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
          ...(snapshot.carClassId ? { carClassId: snapshot.carClassId } : {}),
          carClassName:
            (snapshot.carClassId ? carClassNameById.get(snapshot.carClassId) : undefined) ||
            snapshot.carClassName ||
            currentSnapshot[id]?.carClassName ||
            'Unknown',
        }))
      : []
    const pendingRecords = Object.entries(currentSnapshot).map(([id, snapshot]) => ({
      id,
      driverName: snapshot.driverName,
      teamId: snapshot.teamId,
      teamName: snapshot.teamId ? (teamNameById.get(snapshot.teamId) ?? null) : null,
      carClassId: snapshot.carClassId,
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

    // Build timeslots using the shared helper with updated team threads for this race
    const updatedEventTeamThreads = setRaceTeamThreads(
      event.discordTeamThreads,
      raceId,
      teamThreads
    )
    const updatedCurrentRaceTeams = race.raceTeams?.map((rt) => ({
      ...rt,
      discordThreadId: clearedThreadTeamIds.has(rt.teamId)
        ? null
        : (teamThreads[rt.teamId] ?? rt.discordThreadId ?? null),
      discordMainMessageId: clearedThreadTeamIds.has(rt.teamId)
        ? null
        : Object.hasOwn(teamMainMessageIds, rt.teamId)
          ? teamMainMessageIds[rt.teamId]
          : (rt.discordMainMessageId ?? null),
    }))
    const siblingRaceInputs: EventThreadRaceInput[] = siblingRaces.map((sibling) => {
      const siblingData = siblingRaceRegistrations.find((sr) => sr.raceId === sibling.id)
      return {
        id: sibling.id,
        startTime: sibling.startTime,
        registrations: sibling.teamsAssigned ? (siblingData?.registrations ?? []) : [],
        raceTeams: sibling.teamsAssigned
          ? (siblingData?.raceTeams ?? sibling.raceTeams)
          : undefined,
      }
    })
    const timeslots = buildEventTimeslots(
      [
        {
          id: race.id,
          startTime: race.startTime,
          registrations,
          raceTeams: updatedCurrentRaceTeams,
        },
        ...siblingRaceInputs,
      ],
      updatedEventTeamThreads,
      guildId
    )

    // Combine car classes from relations and custom car classes
    const carClasses = deduplicateCarClassNames([
      ...event.carClasses,
      ...event.customCarClasses.map((name) => ({ name })),
    ])

    // 1. Create or update the event thread with team composition
    const threadResult = await createOrUpdateEventThread({
      eventName: event.name,
      raceUrl,
      track: event.track ?? undefined,
      trackConfig: event.trackConfig ?? undefined,
      ...(event.durationMins !== undefined ? { durationMins: event.durationMins } : {}),
      tempValue: event.tempValue,
      precipChance: event.precipChance,
      ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
      carClasses,
      timeslots,
      threadId: existingEventThreadId,
      mainMessageId: existingEventMainMessageId,
      mentionRegistrationIds: Array.from(mentionRegistrationIds),
    })

    if (!threadResult.ok || !threadResult.threadId) {
      logger.error('Failed to create/update event thread')
      return { message: 'Failed to create event thread' }
    }

    const threadId = threadResult.threadId
    const eventThreadReplaced = threadId !== existingEventThreadId
    const nextEventMainMessageId =
      threadResult.mainMessageId !== undefined
        ? threadResult.mainMessageId
        : eventThreadReplaced
          ? null
          : existingEventMainMessageId
    const eventMainMessageIdChanged = nextEventMainMessageId !== existingEventMainMessageId

    // 2. Post roster change notifications to the event thread and affected team threads
    const isFirstAssignment = normalizedPreviousSnapshot === null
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

    if (rosterChangesForNotification && rosterChangesForNotification.length > 0) {
      await postRosterChangeNotifications(
        threadId,
        rosterChangesForNotification,
        process.env.DISCORD_BOT_TOKEN || '',
        user.name || 'Admin',
        race.startTime,
        teamThreads,
        teamNameById,
        Array.from(newlyCreatedOrReplacedTeamThreadIds),
        teamMentionDiscordIdsRecord
      )
    }

    // 3. Update database with canonical RaceTeam.discordThreadId + discordMainMessageId,
    //    dual-written Event.discordTeamThreads (expand-and-contract safety), and roster snapshot on Race.
    // Lock the Event row inside a transaction so concurrent saves of different
    // timeslots on the same event cannot overwrite each other's discordTeamThreads slice.
    // Keep discordTeamsSnapshot unset when the first save left zero registrations.
    await prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${event.id} FOR UPDATE`
      }
      const latestEvent = await tx.event.findUnique({
        where: { id: event.id },
        select: { discordTeamThreads: true },
      })
      const mergedEventTeamThreads = setRaceTeamThreads(
        latestEvent ? latestEvent.discordTeamThreads : event.discordTeamThreads,
        raceId,
        teamThreads
      )

      if (typeof tx.raceTeam?.updateMany === 'function') {
        for (const [teamId, teamThreadId] of Object.entries(teamThreads)) {
          const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
          const hasResolvedMainMessageId = Object.hasOwn(teamMainMessageIds, teamId)
          const nextMainMessageId = hasResolvedMainMessageId
            ? teamMainMessageIds[teamId]
            : (canonicalRaceTeam?.discordMainMessageId ?? null)
          if (
            canonicalRaceTeam &&
            canonicalRaceTeam.discordThreadId === teamThreadId &&
            (canonicalRaceTeam.discordMainMessageId ?? null) === nextMainMessageId
          ) {
            continue
          }
          await tx.raceTeam.updateMany({
            where: { raceId, teamId },
            data: {
              discordThreadId: teamThreadId,
              ...(hasResolvedMainMessageId || canonicalRaceTeam?.discordThreadId !== teamThreadId
                ? { discordMainMessageId: nextMainMessageId }
                : {}),
            },
          })
        }
        for (const clearedTeamId of clearedThreadTeamIds) {
          await tx.raceTeam.updateMany({
            where: { raceId, teamId: clearedTeamId },
            data: { discordThreadId: null, discordMainMessageId: null },
          })
        }
      }

      await tx.event.update({
        where: { id: event.id },
        data: {
          discordTeamsThreadId: threadId,
          ...(eventMainMessageIdChanged ? { discordMainMessageId: nextEventMainMessageId } : {}),
          discordTeamThreads: mergedEventTeamThreads,
        },
      })

      if (!(isFirstAssignment && registrations.length === 0)) {
        await tx.race.update({
          where: { id: raceId },
          data: { discordTeamsSnapshot: currentSnapshot },
        })
      }
    })

    return { message: 'Success' }
  } catch (error) {
    logger.error({ err: error }, 'Failed to send teams assigned notification')
    return { message: 'Failed to send notification' }
  }
}

export interface DroppedMergeDiscordThread {
  kind: 'event' | 'team'
  droppedThreadId: string
  keptThreadId: string
  raceId?: string
  teamId?: string
}

export interface RefreshMergedEventDiscordThreadsOptions {
  sourceEventName?: string
  droppedThreads?: DroppedMergeDiscordThread[]
}

/**
 * Best-effort post-merge Discord refresh for a synced target event.
 * 1. Refreshes & renames kept team threads and the kept event discussion thread so any
 *    404-deleted kept threads are recreated before redirects are posted.
 * 2. Posts a silent redirect notice to each dropped thread pointing to the live kept
 *    thread, then archives and locks it (treating 404 as a clean no-op).
 * 3. Posts a silent cross-link in each kept thread referencing its archived dropped
 *    thread(s) so participants can easily find older discussion history.
 */
export async function refreshMergedEventDiscordThreads(
  targetEventId: string,
  actorName?: string,
  options?: RefreshMergedEventDiscordThreadsOptions
): Promise<boolean> {
  const event = await prisma.event.findUnique({
    where: { id: targetEventId },
    select: {
      id: true,
      name: true,
      startTime: true,
      endTime: true,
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
      races: {
        orderBy: { startTime: 'asc' },
        select: {
          id: true,
          startTime: true,
          discordTeamsSnapshot: true,
          raceTeams: {
            select: raceTeamThreadSelect,
          },
          registrations: {
            select: {
              id: true,
              teamId: true,
              team: { select: { id: true, name: true, alias: true } },
              carClass: { select: { name: true, shortName: true, alias: true } },
              user: {
                select: {
                  name: true,
                  accounts: {
                    where: { provider: 'discord' },
                    select: { providerAccountId: true },
                  },
                  racerStats: { select: { categoryId: true, category: true, irating: true } },
                },
              },
              manualDriver: { select: { name: true, irating: true } },
            },
          },
        },
      },
    },
  })

  if (!event) {
    return true
  }

  const droppedThreads = options?.droppedThreads ?? []
  const combinedEventTeamThreads = buildEventTeamThreadsMap(event.races, event.discordTeamThreads)
  const raceTeamThreadEntries: Array<{ raceId: string; teamThreads: Record<string, string> }> = []
  for (const [raceId, teamThreads] of Object.entries(combinedEventTeamThreads)) {
    if (Object.keys(teamThreads).length > 0) {
      raceTeamThreadEntries.push({ raceId, teamThreads })
    }
  }

  if (
    !event.discordTeamsThreadId &&
    raceTeamThreadEntries.length === 0 &&
    droppedThreads.length === 0
  ) {
    return true
  }

  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) {
    logger.warn(
      { targetEventId },
      'Skipping merged event Discord thread refresh: DISCORD_BOT_TOKEN not configured'
    )
    return false
  }

  let allSucceeded = true
  const existingEventThreadId = event.discordTeamsThreadId ?? null
  const guildId = process.env.DISCORD_GUILD_ID
  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const raceUrl = `${baseUrl}/events?eventId=${event.id}`

  let effectiveEventTeamThreads: Prisma.JsonValue | Record<string, Record<string, string>> =
    combinedEventTeamThreads
  const effectiveTeamThreadIdByKey = new Map<string, string>()
  let effectiveEventThreadId: string | null = existingEventThreadId

  // Preload team display names for kept and dropped team threads in one query
  const referencedTeamIds = Array.from(
    new Set([
      ...raceTeamThreadEntries.flatMap((entry) => Object.keys(entry.teamThreads)),
      ...droppedThreads
        .filter((d) => d.kind === 'team' && Boolean(d.teamId))
        .map((d) => d.teamId as string),
    ])
  )
  const teamRecords =
    referencedTeamIds.length > 0
      ? await prisma.team.findMany({
          where: { id: { in: referencedTeamIds } },
          select: { id: true, name: true, alias: true },
        })
      : []
  const teamRecordById = new Map(teamRecords.map((team) => [team.id, team]))

  const changedThreadsByRaceId = new Map<
    string,
    Record<
      string,
      { prevThreadId: string; nextThreadId: string | null; nextMainMessageId: string | null }
    >
  >()
  const updatedMainMessageIdsToPersist: Array<{
    raceId: string
    teamId: string
    threadId: string
    mainMessageId: string | null
  }> = []

  // 1. Refresh (and rename only if reused) every race-scoped team thread FIRST so any
  //    404 replacements or emptied-thread prunings are persisted before updating the event thread.
  if (raceTeamThreadEntries.length > 0) {
    const raceById = new Map(event.races.map((race) => [race.id, race]))
    const mainEventThreadUrl =
      guildId && existingEventThreadId
        ? buildDiscordWebLink({ guildId, threadId: existingEventThreadId })
        : undefined

    for (const { raceId, teamThreads } of raceTeamThreadEntries) {
      const race = raceById.get(raceId)
      if (!race) continue

      const raceTeamByTeamId = new Map((race.raceTeams ?? []).map((rt) => [rt.teamId, rt]))
      const { teamsMap } = buildTeamsFromRegistrations(
        race.registrations,
        teamThreads,
        guildId,
        race.raceTeams
      )
      const snapshotCarClassByTeamId = extractSnapshotCarClassByTeamId(race.discordTeamsSnapshot)
      const raceChanges: Record<
        string,
        { prevThreadId: string; nextThreadId: string | null; nextMainMessageId: string | null }
      > = {}

      await Promise.all(
        Object.entries(teamThreads).map(async ([teamId, threadId]) => {
          const activeTeam = teamsMap.get(teamId)
          const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
          const fallbackTeam = canonicalRaceTeam?.team ?? teamRecordById.get(teamId)
          const resolvedTeam = activeTeam
            ? { officialName: activeTeam.officialName, alias: activeTeam.alias }
            : fallbackTeam
              ? { officialName: fallbackTeam.name, alias: fallbackTeam.alias ?? null }
              : null
          if (!resolvedTeam) return

          const teamOfficialName = resolvedTeam.officialName
          const teamAlias = resolvedTeam.alias
          const teamName = teamAlias || teamOfficialName
          const carClassName =
            activeTeam?.carClassName ||
            getCarClassDisplayName(canonicalRaceTeam?.carClass) ||
            snapshotCarClassByTeamId[teamId]
          const memberNames = activeTeam ? activeTeam.members.map((m) => m.name) : []
          const memberDiscordIds = activeTeam
            ? activeTeam.members.map((m) => m.discordId).filter((id): id is string => Boolean(id))
            : []

          const teamThreadName = buildTeamThreadName({
            teamName,
            teamAlias,
            teamOfficialName,
            eventName: event.name,
            raceStartTime: race.startTime,
            locale: appLocale,
            timeZone: appTimeZone,
          })

          const existingMainMessageId =
            canonicalRaceTeam?.discordThreadId === threadId
              ? (canonicalRaceTeam.discordMainMessageId ?? null)
              : null

          try {
            const teamThreadResult = await createOrUpdateTeamThread({
              teamName,
              teamAlias,
              teamOfficialName,
              eventName: event.name,
              raceStartTime: race.startTime,
              existingThreadId: threadId,
              existingMainMessageId,
              mainEventThreadUrl,
              ...(canonicalRaceTeam?.iracePlanUrl !== undefined
                ? { iracePlanUrl: canonicalRaceTeam.iracePlanUrl }
                : {}),
              memberDiscordIds,
              raceUrl,
              track: event.track ?? undefined,
              trackConfig: event.trackConfig ?? undefined,
              tempValue: event.tempValue,
              precipChance: event.precipChance,
              ...(event.sportingRuleset !== undefined
                ? { sportingRuleset: event.sportingRuleset }
                : {}),
              carClassName,
              members: memberNames,
              actorName,
            })

            const updatedThreadId = teamThreadResult?.threadId ?? null
            const updatedMainMessageId = teamThreadResult ? teamThreadResult.mainMessageId : null

            if (updatedThreadId === threadId) {
              effectiveTeamThreadIdByKey.set(`${raceId}:${teamId}`, threadId)
              if (
                canonicalRaceTeam &&
                canonicalRaceTeam.discordThreadId === threadId &&
                updatedMainMessageId !== (canonicalRaceTeam.discordMainMessageId ?? null)
              ) {
                updatedMainMessageIdsToPersist.push({
                  raceId,
                  teamId,
                  threadId,
                  mainMessageId: updatedMainMessageId,
                })
              }
              const renamed = await renameDiscordThread(threadId, teamThreadName, botToken)
              if (!renamed) {
                allSucceeded = false
              }
            } else if (updatedThreadId) {
              effectiveTeamThreadIdByKey.set(`${raceId}:${teamId}`, updatedThreadId)
              raceChanges[teamId] = {
                prevThreadId: threadId,
                nextThreadId: updatedThreadId,
                nextMainMessageId: updatedMainMessageId,
              }
            } else if (memberNames.length === 0) {
              raceChanges[teamId] = {
                prevThreadId: threadId,
                nextThreadId: null,
                nextMainMessageId: null,
              }
            } else {
              allSucceeded = false
            }
          } catch (error) {
            logger.error(
              { err: error, targetEventId, raceId, teamId, threadId },
              'Failed to refresh merged team thread'
            )
            allSucceeded = false
          }
        })
      )

      if (Object.keys(raceChanges).length > 0) {
        changedThreadsByRaceId.set(raceId, raceChanges)
      }
    }

    // 2. Persist any changed team thread mappings under a row lock so concurrent updates
    //    to other timeslots/teams on this event are never overwritten.
    if (changedThreadsByRaceId.size > 0) {
      try {
        effectiveEventTeamThreads = await prisma.$transaction(async (tx) => {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${event.id} FOR UPDATE`
          }
          const latestEvent = await tx.event.findUnique({
            where: { id: event.id },
            select: { discordTeamThreads: true },
          })
          let persistedTeamThreads: Record<string, Record<string, string>> | Prisma.JsonValue =
            latestEvent ? latestEvent.discordTeamThreads : event.discordTeamThreads

          for (const [raceId, raceChanges] of changedThreadsByRaceId.entries()) {
            const currentRaceThreads = getRaceTeamThreads(persistedTeamThreads, raceId)
            for (const [teamId, change] of Object.entries(raceChanges)) {
              if (change.nextThreadId === null) {
                if (currentRaceThreads[teamId] === change.prevThreadId) {
                  delete currentRaceThreads[teamId]
                }
                if (typeof tx.raceTeam?.updateMany === 'function') {
                  await tx.raceTeam.updateMany({
                    where: { raceId, teamId, discordThreadId: change.prevThreadId },
                    data: { discordThreadId: null, discordMainMessageId: null },
                  })
                }
              } else {
                if (
                  !currentRaceThreads[teamId] ||
                  currentRaceThreads[teamId] === change.prevThreadId
                ) {
                  currentRaceThreads[teamId] = change.nextThreadId
                }
                if (typeof tx.raceTeam?.updateMany === 'function') {
                  await tx.raceTeam.updateMany({
                    where: {
                      raceId,
                      teamId,
                      OR: [{ discordThreadId: null }, { discordThreadId: change.prevThreadId }],
                    },
                    data: {
                      discordThreadId: change.nextThreadId,
                      discordMainMessageId: change.nextMainMessageId,
                    },
                  })
                }
              }
            }
            persistedTeamThreads = setRaceTeamThreads(
              persistedTeamThreads,
              raceId,
              currentRaceThreads
            )
          }

          await tx.event.update({
            where: { id: event.id },
            data: {
              discordTeamThreads: persistedTeamThreads as Prisma.InputJsonValue,
            },
          })

          return persistedTeamThreads
        })
      } catch (error) {
        logger.error({ err: error, targetEventId }, 'Failed to persist updated merged team threads')
        allSucceeded = false
      }
    }

    if (
      updatedMainMessageIdsToPersist.length > 0 &&
      typeof prisma.raceTeam?.updateMany === 'function'
    ) {
      try {
        await Promise.all(
          updatedMainMessageIdsToPersist.map(({ raceId, teamId, threadId, mainMessageId }) =>
            prisma.raceTeam.updateMany({
              where: { raceId, teamId, discordThreadId: threadId },
              data: { discordMainMessageId: mainMessageId },
            })
          )
        )
      } catch (error) {
        logger.warn(
          { err: error, targetEventId },
          'Failed to persist updated RaceTeam main message IDs after merge refresh'
        )
      }
    }
  }

  // 3. Refresh the event-level discussion thread AFTER team threads so its embed
  //    immediately includes any recreated or pruned team thread URLs. Rename only when
  //    reusing an existing thread (new 404 replacements already have the target name).
  if (event.discordTeamsThreadId) {
    try {
      const updatedRaces = event.races.map((race) => {
        const raceChanges = changedThreadsByRaceId.get(race.id)
        if (!raceChanges || !race.raceTeams) return race
        return {
          ...race,
          raceTeams: race.raceTeams.map((rt) => {
            const change = raceChanges[rt.teamId]
            if (!change) return rt
            return {
              ...rt,
              discordThreadId: change.nextThreadId,
              discordMainMessageId: change.nextMainMessageId,
            }
          }),
        }
      })
      const refreshResult = await refreshEventDiscussionThread({
        eventId: event.id,
        preloaded: {
          event: {
            ...event,
            discordTeamThreads: effectiveEventTeamThreads as Prisma.JsonValue,
          },
          races: updatedRaces,
        },
      })

      if (!refreshResult.threadId) {
        allSucceeded = false
      } else {
        effectiveEventThreadId = refreshResult.threadId
        if (!refreshResult.createdOrReplaced) {
          const firstStartTime = event.races[0]?.startTime ?? event.startTime
          const lastStartTime = event.races[event.races.length - 1]?.startTime ?? event.endTime
          const eventThreadName = buildEventThreadName(event.name, firstStartTime, {
            locale: appLocale,
            timeZone: appTimeZone,
            lastStartTime,
          })

          const renamed = await renameDiscordThread(
            refreshResult.threadId,
            eventThreadName,
            botToken
          )
          if (!renamed) {
            allSucceeded = false
          }
        }
      }
    } catch (error) {
      logger.error({ err: error, targetEventId }, 'Failed to refresh merged event thread')
      allSucceeded = false
    }
  }

  // 4. Redirect & archive+lock each dropped thread, then post a silent cross-link in
  //    the corresponding live kept thread so participants can reference archived history.
  if (droppedThreads.length > 0) {
    const archivedDroppedByKeptThreadId = new Map<string, string[]>()

    for (const dropped of droppedThreads) {
      const liveKeptThreadId =
        dropped.kind === 'event'
          ? (effectiveEventThreadId ?? dropped.keptThreadId)
          : ((dropped.raceId && dropped.teamId
              ? effectiveTeamThreadIdByKey.get(`${dropped.raceId}:${dropped.teamId}`)
              : undefined) ?? dropped.keptThreadId)

      if (!liveKeptThreadId || liveKeptThreadId === dropped.droppedThreadId) {
        continue
      }

      const teamRecord = dropped.teamId ? teamRecordById.get(dropped.teamId) : undefined
      const teamLabel = teamRecord?.alias || teamRecord?.name
      const redirectMessage =
        dropped.kind === 'team' && teamLabel
          ? `This event was merged into **${event.name}**. Discussion for **${teamLabel}** has moved to <#${liveKeptThreadId}> — this thread is now closed.`
          : `This event was merged into **${event.name}**. Discussion has moved to <#${liveKeptThreadId}> — this thread is now closed.`

      const postStatus = await postSilentThreadMessage(
        dropped.droppedThreadId,
        redirectMessage,
        botToken
      )
      if (postStatus === 'not_found') {
        continue
      }

      const archiveStatus = await archiveAndLockDiscordThread(dropped.droppedThreadId, botToken)
      if (postStatus === 'error' || archiveStatus === 'error') {
        allSucceeded = false
      }

      if (postStatus === 'ok' || archiveStatus === 'ok') {
        const list = archivedDroppedByKeptThreadId.get(liveKeptThreadId) ?? []
        if (!list.includes(dropped.droppedThreadId)) {
          list.push(dropped.droppedThreadId)
        }
        archivedDroppedByKeptThreadId.set(liveKeptThreadId, list)
      }
    }

    const sourceLabel = options?.sourceEventName
      ? `Merged from **${options.sourceEventName}**`
      : 'Merged event'

    for (const [keptThreadId, droppedIds] of archivedDroppedByKeptThreadId.entries()) {
      const threadMentions = droppedIds.map((id) => `<#${id}>`).join(', ')
      const crossLinkMessage =
        droppedIds.length === 1
          ? `${sourceLabel} — archived discussion from the previous thread is available in ${threadMentions}.`
          : `${sourceLabel} — archived discussion from previous threads is available in ${threadMentions}.`

      const crossLinkStatus = await postSilentThreadMessage(
        keptThreadId,
        crossLinkMessage,
        botToken
      )
      if (crossLinkStatus === 'error') {
        allSucceeded = false
      }
    }
  }

  return allSucceeded
}

export interface RefreshDiscordThreadFailure {
  kind: 'event' | 'team'
  label: string
  threadId: string
  error: string
}

export interface RefreshAllEventDiscordThreadsResult {
  success: boolean
  eventFound: boolean
  refreshedCount: number
  failedCount: number
  totalAttempted: number
  discussionThreadRefreshed: boolean
  teamThreadsRefreshed: number
  failures: RefreshDiscordThreadFailure[]
  error?: string
}

const DISCORD_THREAD_REFRESH_CONCURRENCY = 3
const inFlightEventThreadRefreshes = new Set<string>()

/**
 * Refreshes the starter/main message of every Discord thread linked to an event
 * (its event discussion thread plus all linked team threads across every race)
 * strictly in-place: never creates replacement/duplicate threads and never posts
 * driver pings or reply messages. Isolates per-thread errors so one failure does
 * not abort refreshing remaining threads.
 */
export async function refreshAllEventDiscordThreads(
  eventId: string,
  actorName?: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  if (inFlightEventThreadRefreshes.has(eventId)) {
    return {
      success: false,
      eventFound: true,
      refreshedCount: 0,
      failedCount: 0,
      totalAttempted: 0,
      discussionThreadRefreshed: false,
      teamThreadsRefreshed: 0,
      failures: [],
      error: 'A Discord thread refresh is already in progress for this event.',
    }
  }

  inFlightEventThreadRefreshes.add(eventId)
  try {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        name: true,
        startTime: true,
        endTime: true,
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
        races: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            startTime: true,
            discordTeamsSnapshot: true,
            raceTeams: {
              select: raceTeamThreadSelect,
            },
            registrations: {
              select: {
                id: true,
                teamId: true,
                team: { select: { id: true, name: true, alias: true } },
                carClass: { select: { name: true, shortName: true, alias: true } },
                user: {
                  select: {
                    name: true,
                    accounts: {
                      where: { provider: 'discord' },
                      select: { providerAccountId: true },
                    },
                    racerStats: { select: { categoryId: true, category: true, irating: true } },
                  },
                },
                manualDriver: { select: { name: true, irating: true } },
              },
            },
          },
        },
      },
    })

    if (!event) {
      return {
        success: false,
        eventFound: false,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
        error: 'Event not found',
      }
    }

    const discussionThreadId = event.discordTeamsThreadId?.trim() || null
    const guildId = process.env.DISCORD_GUILD_ID

    type TeamRefreshTarget = {
      raceIndex: number
      race: (typeof event.races)[number]
      teamId: string
      threadId: string
      canonicalRaceTeam?: EventThreadRaceTeam
      activeTeam?: ReturnType<typeof buildTeamsFromRegistrations>['teamsMap'] extends Map<
        string,
        infer V
      >
        ? V
        : never
      snapshotCarClass?: string
    }

    const teamTargets: TeamRefreshTarget[] = []
    const seenThreadIds = new Set<string>()
    if (discussionThreadId) {
      seenThreadIds.add(discussionThreadId)
    }

    event.races.forEach((race, raceIndex) => {
      const raceTeamThreads = resolveRaceTeamThreads(
        race.raceTeams,
        event.discordTeamThreads,
        race.id
      )
      const threadEntries = Object.entries(raceTeamThreads)
      if (threadEntries.length === 0) return

      const raceTeamByTeamId = new Map((race.raceTeams ?? []).map((rt) => [rt.teamId, rt]))
      const { teamsMap } = buildTeamsFromRegistrations(
        race.registrations,
        raceTeamThreads,
        guildId,
        race.raceTeams
      )
      const snapshotCarClassByTeamId = extractSnapshotCarClassByTeamId(race.discordTeamsSnapshot)

      for (const [teamId, rawThreadId] of threadEntries) {
        const threadId = rawThreadId.trim()
        if (!threadId || seenThreadIds.has(threadId)) continue
        seenThreadIds.add(threadId)

        teamTargets.push({
          raceIndex,
          race,
          teamId,
          threadId,
          canonicalRaceTeam: raceTeamByTeamId.get(teamId),
          activeTeam: teamsMap.get(teamId),
          snapshotCarClass: snapshotCarClassByTeamId[teamId],
        })
      }
    })

    if (!discussionThreadId && teamTargets.length === 0) {
      return {
        success: true,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
      }
    }

    if (!process.env.DISCORD_BOT_TOKEN) {
      logger.warn(
        { eventId },
        'Skipping event Discord thread refresh: DISCORD_BOT_TOKEN not configured'
      )
      return {
        success: false,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
        error: 'Discord bot is not configured',
      }
    }

    const baseUrl = resolveAppBaseUrl()
    const raceUrl = `${baseUrl}/events?eventId=${event.id}`
    const mainEventThreadUrl =
      guildId && discussionThreadId && isSafeDiscordId(discussionThreadId)
        ? buildDiscordWebLink({ guildId, threadId: discussionThreadId })
        : undefined

    const failures: RefreshDiscordThreadFailure[] = []
    let discussionThreadRefreshed = false
    let teamThreadsRefreshed = 0

    // 1. Refresh the event-level discussion thread in-place (if linked)
    if (discussionThreadId) {
      if (!isSafeDiscordId(discussionThreadId)) {
        failures.push({
          kind: 'event',
          label: 'Event Discussion Thread',
          threadId: discussionThreadId,
          error: 'Invalid Discord thread ID',
        })
      } else {
        try {
          const refreshResult = await refreshEventDiscussionThread({
            eventId: event.id,
            updateOnly: true,
            preloaded: {
              event,
              races: event.races,
            },
          })
          if (refreshResult.threadId) {
            discussionThreadRefreshed = true
          } else {
            failures.push({
              kind: 'event',
              label: 'Event Discussion Thread',
              threadId: discussionThreadId,
              error: refreshResult.error ?? 'Failed to update Discord thread',
            })
          }
        } catch (error) {
          logger.error(
            { err: error, eventId, threadId: discussionThreadId },
            'Failed to refresh event discussion thread'
          )
          failures.push({
            kind: 'event',
            label: 'Event Discussion Thread',
            threadId: discussionThreadId,
            error: formatSafeDiscordErrorMessage(error),
          })
        }
      }
    }

    // 2. Refresh every linked team thread across all races in-place with bounded concurrency
    if (teamTargets.length > 0) {
      const missingTeamIds = Array.from(
        new Set(
          teamTargets
            .filter((target) => !target.activeTeam && !target.canonicalRaceTeam?.team)
            .map((target) => target.teamId)
        )
      )
      const fallbackTeams =
        missingTeamIds.length > 0
          ? await prisma.team.findMany({
              where: { id: { in: missingTeamIds } },
              select: { id: true, name: true, alias: true },
            })
          : []
      const fallbackTeamById = new Map(fallbackTeams.map((t) => [t.id, t]))

      // Count occurrences of each resolved team display name so multi-timeslot labels are distinct
      const teamNameCounts = new Map<string, number>()
      for (const target of teamTargets) {
        const fallbackTeam = target.canonicalRaceTeam?.team ?? fallbackTeamById.get(target.teamId)
        const displayName =
          target.activeTeam?.name || fallbackTeam?.alias || fallbackTeam?.name || null
        if (displayName) {
          teamNameCounts.set(displayName, (teamNameCounts.get(displayName) ?? 0) + 1)
        }
      }

      const updatedMainMessageIdsToPersist: Array<{
        raceId: string
        teamId: string
        threadId: string
        mainMessageId: string | null
      }> = []

      const teamOutcomes = await mapWithConcurrency(
        teamTargets,
        DISCORD_THREAD_REFRESH_CONCURRENCY,
        async (
          target
        ): Promise<{ ok: true } | { ok: false; failure: RefreshDiscordThreadFailure }> => {
          const fallbackTeam = target.canonicalRaceTeam?.team ?? fallbackTeamById.get(target.teamId)
          const resolvedTeam = target.activeTeam
            ? { officialName: target.activeTeam.officialName, alias: target.activeTeam.alias }
            : fallbackTeam
              ? { officialName: fallbackTeam.name, alias: fallbackTeam.alias ?? null }
              : null
          if (!resolvedTeam) {
            return {
              ok: false,
              failure: {
                kind: 'team',
                label: 'Removed Team',
                threadId: target.threadId,
                error: 'Linked team record not found',
              },
            }
          }

          const teamOfficialName = resolvedTeam.officialName
          const teamAlias = resolvedTeam.alias
          const teamName = teamAlias || teamOfficialName
          const label =
            (teamNameCounts.get(teamName) ?? 0) > 1
              ? `${teamName} (Race ${target.raceIndex + 1})`
              : teamName

          if (!isSafeDiscordId(target.threadId)) {
            return {
              ok: false,
              failure: {
                kind: 'team',
                label,
                threadId: target.threadId,
                error: 'Invalid Discord thread ID',
              },
            }
          }

          const carClassName =
            target.activeTeam?.carClassName ||
            getCarClassDisplayName(target.canonicalRaceTeam?.carClass) ||
            target.snapshotCarClass
          const memberNames = target.activeTeam ? target.activeTeam.members.map((m) => m.name) : []
          const rawCanonicalThreadId = target.canonicalRaceTeam?.discordThreadId
          const canonicalThreadId = rawCanonicalThreadId?.trim() || null
          const existingMainMessageId =
            canonicalThreadId === target.threadId
              ? (target.canonicalRaceTeam?.discordMainMessageId ?? null)
              : null

          try {
            const teamThreadResult = await createOrUpdateTeamThread({
              teamName,
              teamAlias,
              teamOfficialName,
              eventName: event.name,
              raceStartTime: target.race.startTime,
              existingThreadId: target.threadId,
              existingMainMessageId,
              mainEventThreadUrl,
              ...(target.canonicalRaceTeam?.iracePlanUrl !== undefined
                ? { iracePlanUrl: target.canonicalRaceTeam.iracePlanUrl }
                : {}),
              memberDiscordIds: [],
              raceUrl,
              track: event.track ?? undefined,
              trackConfig: event.trackConfig ?? undefined,
              tempValue: event.tempValue,
              precipChance: event.precipChance,
              ...(event.sportingRuleset !== undefined
                ? { sportingRuleset: event.sportingRuleset }
                : {}),
              carClassName,
              members: memberNames,
              actorName,
              updateOnly: true,
            })

            if (teamThreadResult?.threadId === target.threadId) {
              if (
                target.canonicalRaceTeam &&
                rawCanonicalThreadId &&
                canonicalThreadId === target.threadId &&
                teamThreadResult.mainMessageId !==
                  (target.canonicalRaceTeam.discordMainMessageId ?? null)
              ) {
                updatedMainMessageIdsToPersist.push({
                  raceId: target.race.id,
                  teamId: target.teamId,
                  threadId: rawCanonicalThreadId,
                  mainMessageId: teamThreadResult.mainMessageId,
                })
              }
              return { ok: true }
            }

            return {
              ok: false,
              failure: {
                kind: 'team',
                label,
                threadId: target.threadId,
                error: 'Failed to update Discord thread',
              },
            }
          } catch (error) {
            logger.error(
              {
                err: error,
                eventId,
                raceId: target.race.id,
                teamId: target.teamId,
                threadId: target.threadId,
              },
              'Failed to refresh linked team Discord thread'
            )
            return {
              ok: false,
              failure: {
                kind: 'team',
                label,
                threadId: target.threadId,
                error: formatSafeDiscordErrorMessage(error),
              },
            }
          }
        }
      )

      for (const outcome of teamOutcomes) {
        if (outcome.ok) {
          teamThreadsRefreshed += 1
        } else {
          failures.push(outcome.failure)
        }
      }

      if (
        updatedMainMessageIdsToPersist.length > 0 &&
        typeof prisma.raceTeam?.updateMany === 'function'
      ) {
        try {
          await mapWithConcurrency(
            updatedMainMessageIdsToPersist,
            DISCORD_THREAD_REFRESH_CONCURRENCY,
            ({ raceId, teamId, threadId, mainMessageId }) =>
              prisma.raceTeam.updateMany({
                where: { raceId, teamId, discordThreadId: threadId },
                data: { discordMainMessageId: mainMessageId },
              })
          )
        } catch (error) {
          logger.warn(
            { err: error, eventId },
            'Failed to persist updated RaceTeam main message IDs after thread refresh'
          )
        }
      }
    }

    const refreshedCount = (discussionThreadRefreshed ? 1 : 0) + teamThreadsRefreshed
    const failedCount = failures.length
    const totalAttempted = refreshedCount + failedCount

    return {
      success: failedCount === 0,
      eventFound: true,
      refreshedCount,
      failedCount,
      totalAttempted,
      discussionThreadRefreshed,
      teamThreadsRefreshed,
      failures,
    }
  } finally {
    inFlightEventThreadRefreshes.delete(eventId)
  }
}
