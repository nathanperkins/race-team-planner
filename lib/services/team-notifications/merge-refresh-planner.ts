import type { Prisma } from '@/lib/generated/prisma/client'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  buildEventTeamThreadsMap,
  extractSnapshotCarClassByTeamId,
  getRaceTeamThreads,
  setRaceTeamThreads,
} from '@/lib/discord-thread-map'
import { buildEventThreadName, buildTeamThreadName } from '@/lib/discord-utils'
import { buildTeamsFromRegistrations } from './roster-planner'
import type {
  DroppedMergeDiscordThread,
  EventThreadRaceInput,
  EventThreadRaceTeam,
  MainMessageIdPersistenceItem,
  RefreshEventData,
  RefreshRaceData,
  TeamRecord,
  TeamThreadUpdatePayload,
  ThreadChangeEntry,
} from './types'

export type MergeFormattingOptions = {
  locale: string
  timeZone: string
}

export function discoverMergeRefreshTargets(
  event: Pick<RefreshEventData, 'discordTeamsThreadId' | 'discordTeamThreads' | 'races'>,
  droppedThreads: DroppedMergeDiscordThread[]
): {
  combinedEventTeamThreads: Record<string, Record<string, string>>
  raceTeamThreadEntries: Array<{ raceId: string; teamThreads: Record<string, string> }>
  hasWork: boolean
  referencedTeamIds: string[]
} {
  const combinedEventTeamThreads = buildEventTeamThreadsMap(event.races, event.discordTeamThreads)
  const raceTeamThreadEntries: Array<{ raceId: string; teamThreads: Record<string, string> }> = []
  for (const [raceId, teamThreads] of Object.entries(combinedEventTeamThreads)) {
    if (Object.keys(teamThreads).length > 0) {
      raceTeamThreadEntries.push({ raceId, teamThreads })
    }
  }

  const hasWork = Boolean(
    event.discordTeamsThreadId || raceTeamThreadEntries.length > 0 || droppedThreads.length > 0
  )

  const droppedTeamIds = droppedThreads
    .filter(
      (d): d is DroppedMergeDiscordThread & { teamId: string } =>
        d.kind === 'team' && Boolean(d.teamId)
    )
    .map((d) => d.teamId)

  const referencedTeamIds = Array.from(
    new Set([
      ...raceTeamThreadEntries.flatMap((entry) => Object.keys(entry.teamThreads)),
      ...droppedTeamIds,
    ])
  )

  return {
    combinedEventTeamThreads,
    raceTeamThreadEntries,
    hasWork,
    referencedTeamIds,
  }
}

export type PlannedMergeTeamRefresh = {
  teamId: string
  threadId: string
  teamThreadName: string
  memberCount: number
  canonicalRaceTeam?: EventThreadRaceTeam
  payload: TeamThreadUpdatePayload
}

export function planMergeRaceTeamRefreshes(input: {
  event: Pick<
    RefreshEventData,
    'name' | 'track' | 'trackConfig' | 'tempValue' | 'precipChance' | 'sportingRuleset'
  >
  race: RefreshRaceData
  teamThreads: Record<string, string>
  teamRecordById: Map<string, TeamRecord>
  mainEventThreadUrl?: string
  raceUrl: string
  guildId?: string
  actorName?: string
  formatting: MergeFormattingOptions
}): PlannedMergeTeamRefresh[] {
  const {
    event,
    race,
    teamThreads,
    teamRecordById,
    mainEventThreadUrl,
    raceUrl,
    guildId,
    actorName,
    formatting,
  } = input

  const raceTeamByTeamId = new Map((race.raceTeams ?? []).map((rt) => [rt.teamId, rt]))
  const { teamsMap } = buildTeamsFromRegistrations(
    race.registrations,
    teamThreads,
    guildId,
    race.raceTeams
  )
  const snapshotCarClassByTeamId = extractSnapshotCarClassByTeamId(race.discordTeamsSnapshot)

  const plans: PlannedMergeTeamRefresh[] = []
  for (const [teamId, threadId] of Object.entries(teamThreads)) {
    const activeTeam = teamsMap.get(teamId)
    const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
    const fallbackTeam = canonicalRaceTeam?.team ?? teamRecordById.get(teamId)
    const resolvedTeam = activeTeam
      ? { officialName: activeTeam.officialName, alias: activeTeam.alias }
      : fallbackTeam
        ? { officialName: fallbackTeam.name, alias: fallbackTeam.alias ?? null }
        : null
    if (!resolvedTeam) continue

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
      locale: formatting.locale,
      timeZone: formatting.timeZone,
    })

    const existingMainMessageId =
      canonicalRaceTeam?.discordThreadId === threadId
        ? (canonicalRaceTeam.discordMainMessageId ?? null)
        : null

    plans.push({
      teamId,
      threadId,
      teamThreadName,
      memberCount: memberNames.length,
      canonicalRaceTeam,
      payload: {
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
        ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
        carClassName,
        members: memberNames,
        actorName,
      },
    })
  }

  return plans
}

export type MergeTeamRefreshOutcome =
  | {
      kind: 'reused'
      effectiveThreadId: string
      mainMessageIdUpdate?: MainMessageIdPersistenceItem
    }
  | {
      kind: 'replaced'
      effectiveThreadId: string
      change: ThreadChangeEntry
    }
  | {
      kind: 'pruned'
      change: ThreadChangeEntry
    }
  | { kind: 'failed' }

export function classifyMergeTeamRefreshOutcome(input: {
  raceId: string
  teamId: string
  threadId: string
  memberCount: number
  canonicalRaceTeam?: EventThreadRaceTeam
  updatedThreadId: string | null
  updatedMainMessageId: string | null
}): MergeTeamRefreshOutcome {
  const {
    raceId,
    teamId,
    threadId,
    memberCount,
    canonicalRaceTeam,
    updatedThreadId,
    updatedMainMessageId,
  } = input

  if (updatedThreadId === threadId) {
    const mainMessageIdUpdate =
      canonicalRaceTeam &&
      canonicalRaceTeam.discordThreadId === threadId &&
      updatedMainMessageId !== (canonicalRaceTeam.discordMainMessageId ?? null)
        ? {
            raceId,
            teamId,
            threadId,
            mainMessageId: updatedMainMessageId,
          }
        : undefined
    return {
      kind: 'reused',
      effectiveThreadId: threadId,
      ...(mainMessageIdUpdate ? { mainMessageIdUpdate } : {}),
    }
  }

  if (updatedThreadId) {
    return {
      kind: 'replaced',
      effectiveThreadId: updatedThreadId,
      change: {
        prevThreadId: threadId,
        nextThreadId: updatedThreadId,
        nextMainMessageId: updatedMainMessageId,
      },
    }
  }

  if (memberCount === 0) {
    return {
      kind: 'pruned',
      change: {
        prevThreadId: threadId,
        nextThreadId: null,
        nextMainMessageId: null,
      },
    }
  }

  return { kind: 'failed' }
}

export type MergeCasRaceTeamOp =
  | {
      kind: 'clear'
      raceId: string
      teamId: string
      prevThreadId: string
    }
  | {
      kind: 'replace'
      raceId: string
      teamId: string
      prevThreadId: string
      nextThreadId: string
      nextMainMessageId: string | null
    }

export function mergeCasEventTeamThreads(input: {
  persistedTeamThreads: Prisma.JsonValue | Record<string, Record<string, string>>
  changedThreadsByRaceId: Map<string, Record<string, ThreadChangeEntry>>
}): {
  persistedTeamThreads: Record<string, Record<string, string>>
  raceTeamOps: MergeCasRaceTeamOp[]
} {
  const { changedThreadsByRaceId } = input
  let nextTeamThreads: Record<string, Record<string, string>> = buildEventTeamThreadsMap(
    [],
    input.persistedTeamThreads
  )
  const raceTeamOps: MergeCasRaceTeamOp[] = []

  for (const [raceId, raceChanges] of changedThreadsByRaceId.entries()) {
    const currentRaceThreads = getRaceTeamThreads(nextTeamThreads, raceId)
    for (const [teamId, change] of Object.entries(raceChanges)) {
      if (change.nextThreadId === null) {
        if (currentRaceThreads[teamId] === change.prevThreadId) {
          delete currentRaceThreads[teamId]
        }
        raceTeamOps.push({
          kind: 'clear',
          raceId,
          teamId,
          prevThreadId: change.prevThreadId,
        })
      } else {
        if (!currentRaceThreads[teamId] || currentRaceThreads[teamId] === change.prevThreadId) {
          currentRaceThreads[teamId] = change.nextThreadId
        }
        raceTeamOps.push({
          kind: 'replace',
          raceId,
          teamId,
          prevThreadId: change.prevThreadId,
          nextThreadId: change.nextThreadId,
          nextMainMessageId: change.nextMainMessageId,
        })
      }
    }
    nextTeamThreads = setRaceTeamThreads(nextTeamThreads, raceId, currentRaceThreads)
  }

  return { persistedTeamThreads: nextTeamThreads, raceTeamOps }
}

export function patchMergeEventRaces(
  races: RefreshRaceData[],
  changedThreadsByRaceId: Map<string, Record<string, ThreadChangeEntry>>
): EventThreadRaceInput[] {
  return races.map((race) => {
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
}

export function computeMergeEventThreadName(
  event: Pick<RefreshEventData, 'name' | 'startTime' | 'endTime' | 'races'>,
  formatting: MergeFormattingOptions
): string {
  const firstStartTime = event.races[0]?.startTime ?? event.startTime
  const lastStartTime = event.races[event.races.length - 1]?.startTime ?? event.endTime
  return buildEventThreadName(event.name, firstStartTime, {
    locale: formatting.locale,
    timeZone: formatting.timeZone,
    lastStartTime,
  })
}

export function resolveMergeDroppedRedirect(input: {
  dropped: DroppedMergeDiscordThread
  eventName: string
  effectiveEventThreadId: string | null
  effectiveTeamThreadIdByKey: Map<string, string>
  teamRecordById: Map<string, TeamRecord>
}): { liveKeptThreadId: string; redirectMessage: string } | null {
  const { dropped, eventName, effectiveEventThreadId, effectiveTeamThreadIdByKey, teamRecordById } =
    input
  const liveKeptThreadId =
    dropped.kind === 'event'
      ? (effectiveEventThreadId ?? dropped.keptThreadId)
      : ((dropped.raceId && dropped.teamId
          ? effectiveTeamThreadIdByKey.get(`${dropped.raceId}:${dropped.teamId}`)
          : undefined) ?? dropped.keptThreadId)

  if (!liveKeptThreadId || liveKeptThreadId === dropped.droppedThreadId) {
    return null
  }

  const teamRecord = dropped.teamId ? teamRecordById.get(dropped.teamId) : undefined
  const teamLabel = teamRecord?.alias || teamRecord?.name
  const redirectMessage =
    dropped.kind === 'team' && teamLabel
      ? `This event was merged into **${eventName}**. Discussion for **${teamLabel}** has moved to <#${liveKeptThreadId}> — this thread is now closed.`
      : `This event was merged into **${eventName}**. Discussion has moved to <#${liveKeptThreadId}> — this thread is now closed.`

  return { liveKeptThreadId, redirectMessage }
}

export function buildMergeCrossLinkMessage(input: {
  sourceEventName?: string
  droppedIds: string[]
}): string {
  const sourceLabel = input.sourceEventName
    ? `Merged from **${input.sourceEventName}**`
    : 'Merged event'
  const threadMentions = input.droppedIds.map((id) => `<#${id}>`).join(', ')
  return input.droppedIds.length === 1
    ? `${sourceLabel} — archived discussion from the previous thread is available in ${threadMentions}.`
    : `${sourceLabel} — archived discussion from previous threads is available in ${threadMentions}.`
}
