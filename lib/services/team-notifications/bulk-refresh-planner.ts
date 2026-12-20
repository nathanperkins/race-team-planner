import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { extractSnapshotCarClassByTeamId, resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { buildDiscordWebLink, isSafeDiscordId } from '@/lib/discord-utils'
import { buildTeamsFromRegistrations } from './roster-planner'
import type {
  EventThreadRaceTeam,
  MainMessageIdPersistenceItem,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
  RefreshEventData,
  RefreshRaceData,
  TeamRecord,
  TeamRosterEntry,
  TeamThreadUpdatePayload,
} from './types'

export type BulkTeamRefreshTarget = {
  raceIndex: number
  race: RefreshRaceData
  teamId: string
  threadId: string
  canonicalRaceTeam?: EventThreadRaceTeam
  activeTeam?: TeamRosterEntry
  snapshotCarClass?: string
}

export function discoverBulkRefreshTargets(
  event: Pick<RefreshEventData, 'discordTeamsThreadId' | 'discordTeamThreads' | 'races'>,
  guildId?: string
): {
  discussionThreadId: string | null
  teamTargets: BulkTeamRefreshTarget[]
  missingTeamIds: string[]
} {
  const discussionThreadId = event.discordTeamsThreadId?.trim() || null
  const teamTargets: BulkTeamRefreshTarget[] = []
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

  const missingTeamIds = Array.from(
    new Set(
      teamTargets
        .filter((target) => !target.activeTeam && !target.canonicalRaceTeam?.team)
        .map((target) => target.teamId)
    )
  )

  return {
    discussionThreadId,
    teamTargets,
    missingTeamIds,
  }
}

export function buildBulkMainEventThreadUrl(
  guildId: string | undefined,
  discussionThreadId: string | null
): string | undefined {
  return guildId && discussionThreadId && isSafeDiscordId(discussionThreadId)
    ? buildDiscordWebLink({ guildId, threadId: discussionThreadId })
    : undefined
}

export function buildBulkTeamNameCounts(
  teamTargets: BulkTeamRefreshTarget[],
  fallbackTeamById: Map<string, TeamRecord>
): Map<string, number> {
  // Count occurrences of each resolved team display name so multi-timeslot labels are distinct
  const teamNameCounts = new Map<string, number>()
  for (const target of teamTargets) {
    const fallbackTeam = target.canonicalRaceTeam?.team ?? fallbackTeamById.get(target.teamId)
    const displayName = target.activeTeam?.name || fallbackTeam?.alias || fallbackTeam?.name || null
    if (displayName) {
      teamNameCounts.set(displayName, (teamNameCounts.get(displayName) ?? 0) + 1)
    }
  }
  return teamNameCounts
}

export type BulkTeamRefreshPlan =
  | { skip: true; failure: RefreshDiscordThreadFailure }
  | {
      skip: false
      label: string
      rawCanonicalThreadId: string | null | undefined
      canonicalThreadId: string | null
      payload: TeamThreadUpdatePayload
    }

export function planBulkTeamThreadRefresh(input: {
  target: BulkTeamRefreshTarget
  event: Pick<
    RefreshEventData,
    'name' | 'track' | 'trackConfig' | 'tempValue' | 'precipChance' | 'sportingRuleset'
  >
  fallbackTeamById: Map<string, TeamRecord>
  teamNameCounts: Map<string, number>
  mainEventThreadUrl?: string
  raceUrl: string
  actorName?: string
}): BulkTeamRefreshPlan {
  const {
    target,
    event,
    fallbackTeamById,
    teamNameCounts,
    mainEventThreadUrl,
    raceUrl,
    actorName,
  } = input

  const fallbackTeam = target.canonicalRaceTeam?.team ?? fallbackTeamById.get(target.teamId)
  const resolvedTeam = target.activeTeam
    ? { officialName: target.activeTeam.officialName, alias: target.activeTeam.alias }
    : fallbackTeam
      ? { officialName: fallbackTeam.name, alias: fallbackTeam.alias ?? null }
      : null
  if (!resolvedTeam) {
    return {
      skip: true,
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
      skip: true,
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

  return {
    skip: false,
    label,
    rawCanonicalThreadId,
    canonicalThreadId,
    payload: {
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
      ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
      carClassName,
      members: memberNames,
      actorName,
      updateOnly: true,
    },
  }
}

export function evaluateBulkTeamRefreshOutcome(input: {
  target: BulkTeamRefreshTarget
  label: string
  rawCanonicalThreadId: string | null | undefined
  canonicalThreadId: string | null
  resultThreadId: string | undefined
  resultMainMessageId: string | null
}):
  | { ok: true; mainMessageIdUpdate?: MainMessageIdPersistenceItem }
  | { ok: false; failure: RefreshDiscordThreadFailure } {
  const {
    target,
    label,
    rawCanonicalThreadId,
    canonicalThreadId,
    resultThreadId,
    resultMainMessageId,
  } = input

  if (resultThreadId === target.threadId) {
    // Compare using trimmed ID, but preserve untrimmed rawCanonicalThreadId for the SQL WHERE clause.
    const mainMessageIdUpdate =
      target.canonicalRaceTeam &&
      rawCanonicalThreadId &&
      canonicalThreadId === target.threadId &&
      resultMainMessageId !== (target.canonicalRaceTeam.discordMainMessageId ?? null)
        ? {
            raceId: target.race.id,
            teamId: target.teamId,
            threadId: rawCanonicalThreadId,
            mainMessageId: resultMainMessageId,
          }
        : undefined
    return {
      ok: true,
      ...(mainMessageIdUpdate ? { mainMessageIdUpdate } : {}),
    }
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
}

export function aggregateBulkRefreshResult(input: {
  discussionThreadRefreshed: boolean
  teamThreadsRefreshed: number
  failures: RefreshDiscordThreadFailure[]
}): RefreshAllEventDiscordThreadsResult {
  const { discussionThreadRefreshed, teamThreadsRefreshed, failures } = input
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
}
