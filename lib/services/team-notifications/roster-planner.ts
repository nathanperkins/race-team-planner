import type { Prisma } from '@/lib/generated/prisma/client'
import { deduplicateCarClassNames, getCarClassDisplayName } from '@/lib/car-class-utils'
import { isPlainRecord, resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { buildDiscordWebLink, isSafeDiscordId, type RaceTimeslotData } from '@/lib/discord-utils'
import type {
  EventThreadEventData,
  EventThreadRaceInput,
  EventThreadRaceTeam,
  EventThreadRegistration,
  RefreshEventDiscussionThreadOptions,
  TeamMemberEntry,
  TeamRosterEntry,
} from './types'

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

export function getPreferredRating(
  stats: Array<{ categoryId: number; category: string; irating: number }> | null | undefined
) {
  if (!stats || stats.length === 0) return null
  const preferred =
    stats.find((s) => s.categoryId === 5) ||
    stats.find((s) => s.category?.toLowerCase() === 'sports car') ||
    stats[0]
  return preferred?.irating ?? null
}

export function getDiscordAccountId(
  accounts: Array<{ provider?: string; providerAccountId: string }> | undefined
): string | undefined {
  if (!accounts || accounts.length === 0) return undefined
  const discordAccount = accounts.find((acc) => !acc.provider || acc.provider === 'discord')
  return discordAccount?.providerAccountId
}

/**
 * Build teams list and unassigned list from canonical `RaceTeam` slots and registrations
 * for a single race. `RaceTeam.carClass` is authoritative whenever a `RaceTeam` exists.
 */
export function buildTeamsFromRegistrations(
  registrations: EventThreadRegistration[],
  teamThreads: Record<string, string>,
  guildId: string | undefined,
  raceTeams?: EventThreadRaceTeam[] | null
) {
  const raceTeamByTeamId = new Map((raceTeams ?? []).map((rt) => [rt.teamId, rt]))
  const teamsMap = new Map<string, TeamRosterEntry>()
  const unassigned: TeamMemberEntry[] = []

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

export type EventDiscussionRefreshPlan =
  | { skip: true; error: string }
  | {
      skip: false
      previousThreadId: string | null
      previousMainMessageId: string | null
      storedMainMessageId: string | null
      payload: {
        eventName: string
        raceUrl: string
        track?: string
        trackConfig?: string
        durationMins?: number | null
        tempValue: number | null
        precipChance: number | null
        sportingRuleset?: string | null
        carClasses: string[]
        timeslots: RaceTimeslotData[]
        threadId?: string
        mainMessageId?: string
        updateOnly?: true
      }
    }

export function planEventDiscussionThreadRefresh(input: {
  options: RefreshEventDiscussionThreadOptions
  eventData: EventThreadEventData
  races: EventThreadRaceInput[]
  baseUrl: string
  guildId?: string
}): EventDiscussionRefreshPlan {
  const { options, eventData, races, baseUrl, guildId } = input
  const updateOnly = options.updateOnly === true

  const rawPreviousThreadId = options.existingThreadId ?? eventData.discordTeamsThreadId ?? null
  const previousThreadId =
    typeof rawPreviousThreadId === 'string' ? rawPreviousThreadId.trim() || null : null
  const storedEventThreadId =
    typeof eventData.discordTeamsThreadId === 'string'
      ? eventData.discordTeamsThreadId.trim() || null
      : null

  if (updateOnly && !previousThreadId) {
    return { skip: true, error: 'No linked event thread found' }
  }
  if (updateOnly && previousThreadId && !isSafeDiscordId(previousThreadId)) {
    return { skip: true, error: 'Invalid Discord thread ID' }
  }

  const storedMainMessageId = eventData.discordMainMessageId ?? null
  const previousMainMessageId =
    options.existingMainMessageId !== undefined
      ? options.existingMainMessageId
      : previousThreadId === storedEventThreadId
        ? storedMainMessageId
        : null
  const carClasses = deduplicateCarClassNames([
    ...(eventData.carClasses ?? []),
    ...(eventData.customCarClasses ?? []).map((name) => ({ name })),
  ])
  const timeslots = buildEventTimeslots(races, eventData.discordTeamThreads, guildId)
  const resolvedSportingRuleset =
    options.sportingRuleset !== undefined ? options.sportingRuleset : eventData.sportingRuleset
  const resolvedDurationMins =
    options.durationMins !== undefined ? options.durationMins : eventData.durationMins

  return {
    skip: false,
    previousThreadId,
    previousMainMessageId,
    storedMainMessageId,
    payload: {
      eventName: options.eventName ?? eventData.name ?? '',
      raceUrl: `${baseUrl}/events?eventId=${options.eventId}`,
      track: options.track ?? eventData.track ?? undefined,
      trackConfig: options.trackConfig ?? eventData.trackConfig ?? undefined,
      ...(resolvedDurationMins !== undefined ? { durationMins: resolvedDurationMins } : {}),
      tempValue: options.tempValue !== undefined ? options.tempValue : eventData.tempValue,
      precipChance:
        options.precipChance !== undefined ? options.precipChance : eventData.precipChance,
      ...(resolvedSportingRuleset !== undefined
        ? { sportingRuleset: resolvedSportingRuleset }
        : {}),
      carClasses,
      timeslots,
      threadId: previousThreadId ?? undefined,
      mainMessageId: previousMainMessageId ?? undefined,
      ...(updateOnly ? { updateOnly: true as const } : {}),
    },
  }
}

export function planEventDiscussionPersistence(input: {
  previousThreadId: string | null
  previousMainMessageId: string | null
  storedThreadId: string | null
  storedMainMessageId: string | null
  resultThreadId: string
  resultMainMessageId?: string | null
}): {
  createdOrReplaced: boolean
  nextMainMessageId: string | null
  threadIdChanged: boolean
  mainMessageIdChanged: boolean
  shouldPersist: boolean
  updateData: {
    discordTeamsThreadId?: string
    discordMainMessageId?: string | null
  }
} {
  const {
    previousThreadId,
    previousMainMessageId,
    storedThreadId,
    storedMainMessageId,
    resultThreadId,
    resultMainMessageId,
  } = input

  const createdOrReplaced = resultThreadId !== previousThreadId
  const nextMainMessageId =
    resultMainMessageId !== undefined
      ? resultMainMessageId
      : createdOrReplaced
        ? null
        : previousMainMessageId
  const threadIdChanged = resultThreadId !== storedThreadId
  const mainMessageIdChanged = nextMainMessageId !== storedMainMessageId
  const shouldPersist = createdOrReplaced || threadIdChanged || mainMessageIdChanged

  return {
    createdOrReplaced,
    nextMainMessageId,
    threadIdChanged,
    mainMessageIdChanged,
    shouldPersist,
    updateData: {
      ...(createdOrReplaced || threadIdChanged ? { discordTeamsThreadId: resultThreadId } : {}),
      ...(mainMessageIdChanged ? { discordMainMessageId: nextMainMessageId } : {}),
    },
  }
}
