import { getCarClassDisplayName } from '../car-class-utils'
import { getIRacePlanApiKey } from '../config'
import { resolveRaceTeamThreads } from '../discord-thread-map'
import { normalizeSeriesName } from '../discord-utils'
import { SyncSource, SyncStatus } from '../generated/prisma/enums'
import {
  buildIRacePlanPlanningUrl,
  fetchIRacePlanPlanningDetail,
  fetchIRacePlanPlannings,
  IRACEPLAN_DEFAULT_PLANNINGS_LIMIT,
  IRacePlanApiError,
  MAX_RETRY_AFTER_MS,
  sanitizeIRacePlanError,
  type IRacePlanPlanningDetail,
  type IRacePlanPlanningListItem,
} from '../iraceplan-api'
import { validateIRacePlanUrl } from '../iraceplan-utils'
import { createLogger } from '../logger'

const logger = createLogger('iraceplan-sync-service')

/** Default ±30 minute window for matching iRacePlan session start times to race timeslots. */
export const DEFAULT_TIMESLOT_WINDOW_MS = 30 * 60 * 1000
/** Maximum number of retries per planning detail fetch after HTTP 429 during historical backfill. */
export const DEFAULT_BACKFILL_MAX_RATE_LIMIT_RETRIES = 2
/** Maximum retry delay (ms) allowed during historical backfill before aborting cleanly. */
export const DEFAULT_BACKFILL_MAX_RETRY_AFTER_MS = 10_000
/** Base exponential backoff delay (ms) when HTTP 429 omits a valid `Retry-After` header. */
export const DEFAULT_BACKFILL_RETRY_BASE_MS = 1_000

const EVENT_NAME_STOP_WORDS = new Set([
  'the',
  'of',
  'at',
  'in',
  'by',
  'for',
  'and',
  'with',
  'presented',
  'powered',
  'iracing',
  'official',
  'special',
  'event',
  'events',
  'series',
  'race',
  'racing',
  'season',
  'week',
  'fixed',
  'open',
  'team',
  'endurance',
])

const TRACK_CONFIG_FILLER_WORDS = new Set([
  'course',
  'circuit',
  'layout',
  'config',
  'configuration',
])

export interface IRacePlanCandidateRaceTeam {
  raceTeamId: string
  raceId: string
  raceStartTime: Date
  raceEndTime: Date
  iracePlanUrl: string | null
  discordThreadId?: string | null
  discordMainMessageId?: string | null
  team: {
    id: string
    name: string
    alias?: string | null
    iracingTeamId: number | null
    isManualPlaceholder?: boolean
  }
  carClass?: {
    id: string
    name: string
    shortName: string
    alias?: string | null
  }
  event: {
    id: string
    name: string
    track: string
    trackConfig?: string | null
    iracingTrackId?: number | null
    tempValue?: number | null
    precipChance?: number | null
    sportingRuleset?: string | null
    discordTeamsThreadId?: string | null
    discordTeamThreads?: unknown
  }
  registrations?: Array<{
    raceTeamId?: string | null
    teamId?: string | null
    user?: {
      name: string | null
      accounts?: Array<{ providerAccountId: string }>
    } | null
    manualDriver?: {
      name: string
    } | null
  }>
}

export interface IRacePlanRaceTeamMatch {
  raceTeamId: string
  planningId: number
  iracePlanUrl: string
  candidate: IRacePlanCandidateRaceTeam
  planning: IRacePlanPlanningListItem
}

export interface MatchIRacePlanResult {
  matches: IRacePlanRaceTeamMatch[]
  skippedAlreadyLinkedIds: string[]
  ambiguousRaceTeamIds: string[]
  unmatchedRaceTeamIds: string[]
}

export interface MatchIRacePlanOptions {
  timeslotWindowMs?: number
}

/**
 * Normalizes track or event names by stripping diacritics, lowercasing,
 * replacing punctuation with spaces, and collapsing whitespace.
 */
export function normalizeIRacePlanText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokenizeSignificantWords(value: string, stopWords: ReadonlySet<string>): Set<string> {
  const normalized = normalizeIRacePlanText(value)
  if (!normalized) return new Set()

  const tokens = new Set<string>()
  for (const token of normalized.split(' ')) {
    if (token.length < 2) continue
    if (/^(19|20)\d{2}$/.test(token)) continue
    if (/^[sw]\d{1,2}$/.test(token)) continue
    if (stopWords.has(token)) continue
    tokens.add(token)
  }
  return tokens
}

function extractPlanningTrackParts(rawTrackName: string): {
  full: string
  base: string
  config: string | null
} {
  const trimmed = rawTrackName.trim()
  const full = normalizeIRacePlanText(trimmed)

  const dashMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  if (dashMatch) {
    return {
      full,
      base: normalizeIRacePlanText(dashMatch[1]),
      config: normalizeIRacePlanText(dashMatch[2]) || null,
    }
  }

  const parenMatch = trimmed.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
  if (parenMatch) {
    return {
      full,
      base: normalizeIRacePlanText(parenMatch[1]),
      config: normalizeIRacePlanText(parenMatch[2]) || null,
    }
  }

  return { full, base: full, config: null }
}

function areTrackConfigsCompatible(eventConfigNorm: string, planningConfigNorm: string): boolean {
  if (!eventConfigNorm || !planningConfigNorm) return true
  if (
    eventConfigNorm === planningConfigNorm ||
    eventConfigNorm.includes(planningConfigNorm) ||
    planningConfigNorm.includes(eventConfigNorm)
  ) {
    return true
  }

  const eventTokens = tokenizeSignificantWords(eventConfigNorm, TRACK_CONFIG_FILLER_WORDS)
  const planningTokens = tokenizeSignificantWords(planningConfigNorm, TRACK_CONFIG_FILLER_WORDS)
  if (eventTokens.size === 0 || planningTokens.size === 0) {
    return eventConfigNorm === planningConfigNorm
  }

  for (const token of eventTokens) {
    if (planningTokens.has(token)) {
      return true
    }
  }
  return false
}

/**
 * Checks whether an iRacePlan track matches an Event's track.
 * Prefers exact `iracingTrackId` equality whenever both sides provide a positive integer ID,
 * and falls back cleanly to diacritic/punctuation-insensitive track + config matching.
 */
export function doesIRacePlanTrackMatch(
  event: { track: string; trackConfig?: string | null; iracingTrackId?: number | null },
  planningTrack: { iracing_id: number; name: string } | null | undefined
): boolean {
  if (!planningTrack) return false

  const eventTrackId = event.iracingTrackId
  if (
    typeof eventTrackId === 'number' &&
    Number.isSafeInteger(eventTrackId) &&
    eventTrackId > 0 &&
    Number.isSafeInteger(planningTrack.iracing_id) &&
    planningTrack.iracing_id > 0
  ) {
    return eventTrackId === planningTrack.iracing_id
  }

  const eventTrackNorm = normalizeIRacePlanText(event.track)
  if (!eventTrackNorm || !planningTrack.name?.trim()) return false

  const eventConfigNorm = event.trackConfig ? normalizeIRacePlanText(event.trackConfig) : ''
  const eventFullNorm = eventConfigNorm ? `${eventTrackNorm} ${eventConfigNorm}` : eventTrackNorm
  const planningParts = extractPlanningTrackParts(planningTrack.name)

  if (!planningParts.full) return false

  if (planningParts.full === eventFullNorm) return true

  if (planningParts.base === eventTrackNorm) {
    if (eventConfigNorm && planningParts.config) {
      return areTrackConfigsCompatible(eventConfigNorm, planningParts.config)
    }
    return true
  }

  // Handle planning track names that embed the config without a separator
  // (e.g. "Sebring International Raceway International" vs event track "Sebring International Raceway")
  const baseMatches =
    (eventTrackNorm.length >= 4 && planningParts.base.includes(eventTrackNorm)) ||
    (planningParts.base.length >= 4 && eventTrackNorm.includes(planningParts.base))

  if (!baseMatches) return false

  if (eventConfigNorm) {
    if (planningParts.config) {
      return areTrackConfigsCompatible(eventConfigNorm, planningParts.config)
    }
    if (planningParts.base.startsWith(`${eventTrackNorm} `)) {
      const embeddedConfig = planningParts.base.slice(eventTrackNorm.length + 1).trim()
      if (embeddedConfig) {
        return areTrackConfigsCompatible(eventConfigNorm, embeddedConfig)
      }
    }
  }

  return true
}

/**
 * Scores event/series name similarity in `[0, 1]` to disambiguate events sharing
 * the same team, timeslot window, and track.
 */
export function scoreEventNameSimilarity(eventName: string, sessionName: string): number {
  const normEvent = normalizeIRacePlanText(normalizeSeriesName(eventName))
  const normSession = normalizeIRacePlanText(normalizeSeriesName(sessionName))

  if (!normEvent || !normSession) return 0
  if (normEvent === normSession) return 1

  const eventTokens = tokenizeSignificantWords(normEvent, EVENT_NAME_STOP_WORDS)
  const sessionTokens = tokenizeSignificantWords(normSession, EVENT_NAME_STOP_WORDS)

  if (eventTokens.size === 0 || sessionTokens.size === 0) {
    if (normEvent.includes(normSession) || normSession.includes(normEvent)) {
      return 0.5
    }
    return 0
  }

  let intersection = 0
  for (const token of eventTokens) {
    if (sessionTokens.has(token)) {
      intersection += 1
    }
  }

  if (intersection === 0) return 0

  const union = eventTokens.size + sessionTokens.size - intersection
  const jaccard = intersection / union
  const containment = intersection / Math.min(eventTokens.size, sessionTokens.size)
  return Number((jaccard * 0.6 + containment * 0.4).toFixed(4))
}

function isEligiblePlanningForMatching(planning: IRacePlanPlanningListItem):
  | {
      valid: true
      iracePlanUrl: string
      absTeamId: number
      startMs: number
    }
  | { valid: false } {
  if (planning.type.trim().toLowerCase() !== 'team') {
    return { valid: false }
  }

  const iracePlanUrl = buildIRacePlanPlanningUrl(planning.id)
  if (!iracePlanUrl) {
    return { valid: false }
  }

  const rawTeamId = planning.registrable?.iracing_id
  if (typeof rawTeamId !== 'number' || !Number.isSafeInteger(rawTeamId) || rawTeamId === 0) {
    return { valid: false }
  }

  const startMs = Date.parse(planning.session.start_at)
  if (!Number.isFinite(startMs)) {
    return { valid: false }
  }

  return {
    valid: true,
    iracePlanUrl,
    absTeamId: Math.abs(rawTeamId),
    startMs,
  }
}

interface CandidatePlanningPair {
  candidate: IRacePlanCandidateRaceTeam
  planning: IRacePlanPlanningListItem
  iracePlanUrl: string
  score: number
}

function collectMatchingPairs(
  plannings: readonly IRacePlanPlanningListItem[],
  candidates: readonly IRacePlanCandidateRaceTeam[],
  timeslotWindowMs: number
): {
  pairsByCandidateId: Map<string, CandidatePlanningPair[]>
  eligibleCandidates: IRacePlanCandidateRaceTeam[]
  alreadyLinkedIds: Set<string>
  skippedAlreadyLinkedIds: string[]
} {
  const skippedAlreadyLinkedIds: string[] = []
  const alreadyLinkedIds = new Set<string>()
  const claimedCanonicalUrls = new Set<string>()
  const participatingCandidates: IRacePlanCandidateRaceTeam[] = []
  const eligibleCandidates: IRacePlanCandidateRaceTeam[] = []

  for (const candidate of candidates) {
    const rawUrl = candidate.iracePlanUrl?.trim()
    const isAlreadyLinked = Boolean(rawUrl && rawUrl.length > 0)
    if (isAlreadyLinked) {
      skippedAlreadyLinkedIds.push(candidate.raceTeamId)
      alreadyLinkedIds.add(candidate.raceTeamId)
      const validated = validateIRacePlanUrl(rawUrl)
      if (validated.valid && validated.url) {
        claimedCanonicalUrls.add(validated.url)
      }
    }

    if (candidate.team.isManualPlaceholder) {
      continue
    }
    const teamId = candidate.team.iracingTeamId
    if (typeof teamId !== 'number' || !Number.isSafeInteger(teamId) || teamId === 0) {
      continue
    }

    // Keep already-linked non-placeholder candidates participating in Pass 1/Pass 2
    // contention so an already-linked slot (even with a different manual URL) still
    // prevents an unrelated sibling event slot from stealing its planning.
    participatingCandidates.push(candidate)
    if (!isAlreadyLinked) {
      eligibleCandidates.push(candidate)
    }
  }

  interface EligiblePlanning {
    planning: IRacePlanPlanningListItem
    iracePlanUrl: string
    startMs: number
  }

  const eligiblePlanningsByTeamId = new Map<number, EligiblePlanning[]>()
  for (const planning of plannings) {
    const check = isEligiblePlanningForMatching(planning)
    if (!check.valid || claimedCanonicalUrls.has(check.iracePlanUrl)) {
      continue
    }
    const bucket = eligiblePlanningsByTeamId.get(check.absTeamId)
    const entry: EligiblePlanning = {
      planning,
      iracePlanUrl: check.iracePlanUrl,
      startMs: check.startMs,
    }
    if (bucket) {
      bucket.push(entry)
    } else {
      eligiblePlanningsByTeamId.set(check.absTeamId, [entry])
    }
  }

  const pairsByCandidateId = new Map<string, CandidatePlanningPair[]>()

  for (const candidate of participatingCandidates) {
    const teamId = candidate.team.iracingTeamId
    if (teamId === null) continue
    const teamPlannings = eligiblePlanningsByTeamId.get(Math.abs(teamId))
    if (!teamPlannings) continue
    const raceStartMs = candidate.raceStartTime.getTime()
    if (!Number.isFinite(raceStartMs)) continue

    const matchedPairs: CandidatePlanningPair[] = []
    for (const entry of teamPlannings) {
      if (Math.abs(raceStartMs - entry.startMs) > timeslotWindowMs) continue
      if (!doesIRacePlanTrackMatch(candidate.event, entry.planning.track)) continue

      matchedPairs.push({
        candidate,
        planning: entry.planning,
        iracePlanUrl: entry.iracePlanUrl,
        score: scoreEventNameSimilarity(candidate.event.name, entry.planning.session.name),
      })
    }

    if (matchedPairs.length > 0) {
      pairsByCandidateId.set(candidate.raceTeamId, matchedPairs)
    }
  }

  return { pairsByCandidateId, eligibleCandidates, alreadyLinkedIds, skippedAlreadyLinkedIds }
}

/**
 * Pure deterministic matcher pairing iRacePlan team plannings onto unlinked
 * `RaceTeam` slots using:
 * 1. Team identity (`Math.abs(team.iracingTeamId) === Math.abs(registrable.iracing_id)`)
 * 2. Timeslot start window (`±30m` by default)
 * 3. Track match (`iracingTrackId` when available on both sides, else normalized track/config)
 * 4. Series/event name disambiguation when multiple events/plannings collide,
 *    skipping genuinely ambiguous conflicts rather than guessing.
 */
export function matchIRacePlanPlanningsToRaceTeams(
  plannings: readonly IRacePlanPlanningListItem[],
  candidates: readonly IRacePlanCandidateRaceTeam[],
  options?: MatchIRacePlanOptions
): MatchIRacePlanResult {
  const timeslotWindowMs = options?.timeslotWindowMs ?? DEFAULT_TIMESLOT_WINDOW_MS
  const { pairsByCandidateId, eligibleCandidates, alreadyLinkedIds, skippedAlreadyLinkedIds } =
    collectMatchingPairs(plannings, candidates, timeslotWindowMs)

  const ambiguousSet = new Set<string>()
  const tentativeByCandidateId = new Map<string, CandidatePlanningPair>()

  // Pass 1: resolve each candidate RaceTeam against matching plannings
  for (const [raceTeamId, pairs] of pairsByCandidateId) {
    if (pairs.length === 1) {
      tentativeByCandidateId.set(raceTeamId, pairs[0])
      continue
    }

    const sorted = [...pairs].sort((a, b) => b.score - a.score)
    if (sorted[0].score > 0 && sorted[0].score > sorted[1].score) {
      tentativeByCandidateId.set(raceTeamId, sorted[0])
    } else if (!alreadyLinkedIds.has(raceTeamId)) {
      ambiguousSet.add(raceTeamId)
    }
  }

  // Pass 2: resolve collisions where the same planning tentatively matched >1 RaceTeam
  const candidatesByPlanningId = new Map<number, CandidatePlanningPair[]>()
  for (const pair of tentativeByCandidateId.values()) {
    const list = candidatesByPlanningId.get(pair.planning.id) ?? []
    list.push(pair)
    candidatesByPlanningId.set(pair.planning.id, list)
  }

  const finalMatches: IRacePlanRaceTeamMatch[] = []
  for (const pairs of candidatesByPlanningId.values()) {
    if (pairs.length === 1) {
      const winner = pairs[0]
      if (!alreadyLinkedIds.has(winner.candidate.raceTeamId)) {
        finalMatches.push({
          raceTeamId: winner.candidate.raceTeamId,
          planningId: winner.planning.id,
          iracePlanUrl: winner.iracePlanUrl,
          candidate: winner.candidate,
          planning: winner.planning,
        })
      }
      continue
    }

    const sorted = [...pairs].sort((a, b) => b.score - a.score)
    if (sorted[0].score > 0 && sorted[0].score > sorted[1].score) {
      const winner = sorted[0]
      if (!alreadyLinkedIds.has(winner.candidate.raceTeamId)) {
        finalMatches.push({
          raceTeamId: winner.candidate.raceTeamId,
          planningId: winner.planning.id,
          iracePlanUrl: winner.iracePlanUrl,
          candidate: winner.candidate,
          planning: winner.planning,
        })
      }
      for (let i = 1; i < sorted.length; i++) {
        if (!alreadyLinkedIds.has(sorted[i].candidate.raceTeamId)) {
          ambiguousSet.add(sorted[i].candidate.raceTeamId)
        }
      }
    } else {
      for (const pair of pairs) {
        if (!alreadyLinkedIds.has(pair.candidate.raceTeamId)) {
          ambiguousSet.add(pair.candidate.raceTeamId)
        }
      }
    }
  }

  finalMatches.sort((a, b) => a.raceTeamId.localeCompare(b.raceTeamId))
  const matchedIds = new Set(finalMatches.map((m) => m.raceTeamId))
  const unmatchedRaceTeamIds = eligibleCandidates
    .map((c) => c.raceTeamId)
    .filter((id) => !matchedIds.has(id) && !ambiguousSet.has(id))

  return {
    matches: finalMatches,
    skippedAlreadyLinkedIds,
    ambiguousRaceTeamIds: Array.from(ambiguousSet).sort(),
    unmatchedRaceTeamIds,
  }
}

export interface IRacePlanTeamThreadNotifyParams {
  candidate: IRacePlanCandidateRaceTeam
  iracePlanUrl: string
  existingThreadId: string
}

export interface IRacePlanSyncDb {
  syncLog: {
    create: (args: { data: { status: SyncStatus; source: SyncSource } }) => Promise<{ id: string }>
    update: (args: {
      where: { id: string }
      data: { status: SyncStatus; endTime: Date; count?: number; error?: string }
    }) => Promise<unknown>
    findFirst?: (args: {
      where: { source: SyncSource; status: { in: SyncStatus[] } }
      orderBy: Array<{ endTime: 'desc' } | { startTime: 'desc' }>
      select: { status: true }
    }) => Promise<{ status: SyncStatus } | null>
  }
  raceTeam: {
    findMany: (args: {
      where: {
        race: { endTime: { gte?: Date; lt?: Date } }
        team: { isManualPlaceholder: false }
      }
      select: Record<string, unknown>
    }) => Promise<IRacePlanCandidateRaceTeam[]>
    findNotificationContext?: (raceTeamId: string) => Promise<IRacePlanCandidateRaceTeam | null>
    updateMany: (args: {
      where: { id: string; iracePlanUrl: null }
      data: { iracePlanUrl: string }
    }) => Promise<{ count: number }>
    update?: (args: {
      where: { id: string }
      data: { discordThreadId?: string; discordMainMessageId?: string | null }
    }) => Promise<unknown>
  }
}

export interface SyncUpcomingIRacePlanOptions {
  trigger?: 'cron' | 'manual'
  now?: Date
  apiKey?: string | null
  timeslotWindowMs?: number
  db?: IRacePlanSyncDb
  fetchPlanningsFn?: (apiKey: string) => Promise<IRacePlanPlanningListItem[]>
  notifyTeamThreadFn?: (params: IRacePlanTeamThreadNotifyParams) => Promise<boolean | void>
  evaluateFailureAlertFn?: (error: string, cause?: unknown) => Promise<void>
  evaluateRecoveryAlertFn?: (logId: string, linkedCount: number) => Promise<void>
  skipRevalidate?: boolean
}

export type SyncUpcomingIRacePlanResult =
  | {
      status: 'unconfigured'
      success: true
      linkedCount: 0
      candidatesChecked: 0
      skippedAlreadyLinked: 0
      skippedAmbiguous: 0
      notificationsSent: 0
    }
  | {
      status: 'linked' | 'no_changes'
      success: true
      linkedCount: number
      candidatesChecked: number
      skippedAlreadyLinked: number
      skippedAmbiguous: number
      notificationsSent: number
    }
  | {
      status: 'failed'
      success: false
      error: string
      linkedCount: number
      candidatesChecked: number
      skippedAlreadyLinked: number
      skippedAmbiguous: number
      notificationsSent: number
    }

const RACE_TEAM_SYNC_MATCH_SELECT = {
  id: true,
  raceId: true,
  iracePlanUrl: true,
  discordThreadId: true,
  discordMainMessageId: true,
  team: {
    select: {
      id: true,
      name: true,
      alias: true,
      iracingTeamId: true,
      isManualPlaceholder: true,
    },
  },
  race: {
    select: {
      id: true,
      startTime: true,
      endTime: true,
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          iracingTrackId: true,
          discordTeamsThreadId: true,
          discordTeamThreads: true,
        },
      },
    },
  },
} as const

const RACE_TEAM_SYNC_SELECT = {
  id: true,
  raceId: true,
  iracePlanUrl: true,
  discordThreadId: true,
  discordMainMessageId: true,
  team: {
    select: {
      id: true,
      name: true,
      alias: true,
      iracingTeamId: true,
      isManualPlaceholder: true,
    },
  },
  carClass: {
    select: {
      id: true,
      name: true,
      shortName: true,
      alias: true,
    },
  },
  race: {
    select: {
      id: true,
      startTime: true,
      endTime: true,
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          iracingTrackId: true,
          tempValue: true,
          precipChance: true,
          sportingRuleset: true,
          discordTeamsThreadId: true,
          discordTeamThreads: true,
        },
      },
      registrations: {
        select: {
          raceTeamId: true,
          teamId: true,
          user: {
            select: {
              name: true,
              accounts: {
                where: { provider: 'discord' },
                select: { providerAccountId: true },
              },
            },
          },
          manualDriver: {
            select: { name: true },
          },
        },
      },
    },
  },
} as const

const RACE_TEAM_BACKFILL_SELECT = {
  id: true,
  raceId: true,
  iracePlanUrl: true,
  team: {
    select: {
      id: true,
      name: true,
      alias: true,
      iracingTeamId: true,
      isManualPlaceholder: true,
    },
  },
  race: {
    select: {
      id: true,
      startTime: true,
      endTime: true,
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          iracingTrackId: true,
        },
      },
    },
  },
} as const

function mapPrismaRowToCandidate(row: {
  id: string
  raceId: string
  iracePlanUrl: string | null
  discordThreadId?: string | null
  discordMainMessageId?: string | null
  team: {
    id: string
    name: string
    alias: string | null
    iracingTeamId: number
    isManualPlaceholder: boolean
  }
  carClass?: {
    id: string
    name: string
    shortName: string
    alias: string | null
  }
  race: {
    id: string
    startTime: Date
    endTime: Date
    event: {
      id: string
      name: string
      track: string
      trackConfig: string | null
      iracingTrackId: number | null
      tempValue?: number | null
      precipChance?: number | null
      sportingRuleset?: string | null
      discordTeamsThreadId?: string | null
      discordTeamThreads?: unknown
    }
    registrations?: Array<{
      raceTeamId: string | null
      teamId: string | null
      user: {
        name: string | null
        accounts: Array<{ providerAccountId: string }>
      } | null
      manualDriver: { name: string } | null
    }>
  }
}): IRacePlanCandidateRaceTeam {
  return {
    raceTeamId: row.id,
    raceId: row.raceId,
    raceStartTime: row.race.startTime,
    raceEndTime: row.race.endTime,
    iracePlanUrl: row.iracePlanUrl,
    discordThreadId: row.discordThreadId ?? null,
    discordMainMessageId: row.discordMainMessageId ?? null,
    team: row.team,
    ...(row.carClass ? { carClass: row.carClass } : {}),
    event: row.race.event,
    ...(row.race.registrations ? { registrations: row.race.registrations } : {}),
  }
}

function createDefaultDbAdapter(): IRacePlanSyncDb {
  return {
    syncLog: {
      create: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.syncLog.create(args)
      },
      update: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.syncLog.update(args)
      },
      findFirst: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.syncLog.findFirst(args)
      },
    },
    raceTeam: {
      findMany: async (args) => {
        const { default: prisma } = await import('../prisma')
        const rows = await prisma.raceTeam.findMany({
          where: args.where,
          select: RACE_TEAM_SYNC_MATCH_SELECT,
        })
        return rows.map(mapPrismaRowToCandidate)
      },
      findNotificationContext: async (raceTeamId) => {
        const { default: prisma } = await import('../prisma')
        const row = await prisma.raceTeam.findUnique({
          where: { id: raceTeamId },
          select: RACE_TEAM_SYNC_SELECT,
        })
        return row ? mapPrismaRowToCandidate(row) : null
      },
      updateMany: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.raceTeam.updateMany(args)
      },
      update: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.raceTeam.update(args)
      },
    },
  }
}

function createDefaultBackfillDbAdapter(): HistoricalBackfillDb {
  return {
    raceTeam: {
      findMany: async (args) => {
        const { default: prisma } = await import('../prisma')
        const rows = await prisma.raceTeam.findMany({
          where: args.where,
          select: RACE_TEAM_BACKFILL_SELECT,
        })
        return rows.map(mapPrismaRowToCandidate)
      },
      updateMany: async (args) => {
        const { default: prisma } = await import('../prisma')
        return prisma.raceTeam.updateMany(args)
      },
    },
  }
}

async function defaultNotifyTeamThread(
  params: IRacePlanTeamThreadNotifyParams,
  db: IRacePlanSyncDb
): Promise<boolean> {
  const { buildDiscordWebLink, createOrUpdateTeamThread, sendTeamThreadStrategyLinkNotification } =
    await import('../discord')
  const { candidate, iracePlanUrl, existingThreadId } = params
  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const guildId = process.env.DISCORD_GUILD_ID
  const event = candidate.event
  const teamDisplayName = candidate.team.alias || candidate.team.name
  const mainEventThreadUrl =
    guildId && event.discordTeamsThreadId
      ? buildDiscordWebLink({ guildId, threadId: event.discordTeamsThreadId })
      : undefined

  const teamRegistrations = (candidate.registrations ?? []).filter(
    (reg) => reg.raceTeamId === candidate.raceTeamId || reg.teamId === candidate.team.id
  )
  const memberNames = teamRegistrations
    .map((reg) => reg.user?.name || reg.manualDriver?.name || 'Driver')
    .sort((a, b) => a.localeCompare(b))
  const memberDiscordIds = teamRegistrations
    .map((reg) => reg.user?.accounts?.[0]?.providerAccountId)
    .filter((id): id is string => Boolean(id))

  const existingMainMessageId =
    existingThreadId === candidate.discordThreadId ? (candidate.discordMainMessageId ?? null) : null

  const threadResult = await createOrUpdateTeamThread({
    teamName: teamDisplayName,
    teamAlias: candidate.team.alias,
    teamOfficialName: candidate.team.name,
    eventName: event.name,
    raceStartTime: candidate.raceStartTime,
    existingThreadId,
    existingMainMessageId,
    mainEventThreadUrl,
    iracePlanUrl,
    memberDiscordIds,
    raceUrl: `${baseUrl}/events/${event.id}`,
    track: event.track ?? undefined,
    trackConfig: event.trackConfig ?? undefined,
    tempValue: event.tempValue,
    precipChance: event.precipChance,
    ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
    ...(candidate.carClass ? { carClassName: getCarClassDisplayName(candidate.carClass) } : {}),
    members: memberNames,
    actorName: 'iRacePlan Sync',
  })

  if (
    threadResult &&
    db.raceTeam.update &&
    (threadResult.threadId !== candidate.discordThreadId ||
      threadResult.mainMessageId !== (candidate.discordMainMessageId ?? null))
  ) {
    await db.raceTeam.update({
      where: { id: candidate.raceTeamId },
      data: {
        ...(threadResult.threadId !== candidate.discordThreadId
          ? { discordThreadId: threadResult.threadId }
          : {}),
        ...(threadResult.mainMessageId !== (candidate.discordMainMessageId ?? null)
          ? { discordMainMessageId: threadResult.mainMessageId }
          : {}),
      },
    })
  }

  const targetThreadId = threadResult?.threadId ?? existingThreadId
  if (!targetThreadId) {
    return false
  }
  return sendTeamThreadStrategyLinkNotification(targetThreadId, {
    action: 'added',
    url: iracePlanUrl,
    source: 'auto_sync',
    teamName: teamDisplayName,
  })
}

async function revalidateIRacePlanPaths(
  touchedEventIds: Iterable<string>,
  includeEvents: boolean
): Promise<void> {
  try {
    const { revalidatePath } = await import('next/cache')
    revalidatePath('/admin')
    if (includeEvents) {
      revalidatePath('/events')
      for (const eventId of touchedEventIds) {
        revalidatePath(`/events/${eventId}`)
      }
    }
  } catch {
    // Ignore outside Next.js request context (e.g. unit tests / scripts)
  }
}

/**
 * Syncs missing iRacePlan strategy links for upcoming race team slots.
 *
 * - Fetches upcoming plannings from the headquarter endpoint
 *   (`GET /api/v1/headquarter/plannings?period=upcoming&limit=100`, requires a Headquarter API key).
 * - Returns a silent no-op (`status: 'unconfigured'`) when `IRACEPLAN_API_KEY` is unset.
 * - Never overwrites manually entered or previously synced `iracePlanUrl` values
 *   (guarded in both the matcher and atomic `where: { id, iracePlanUrl: null }` DB updates).
 * - Refreshes existing Discord team threads and posts a one-time silent discovery message
 *   only when a strategy link is newly populated.
 * - Records runs visibly in `SyncLog` (`SyncSource.IRACEPLAN_CRON` for scheduled runs,
 *   `SyncSource.IRACEPLAN_MANUAL` for manual admin runs), escalates sustained scheduled
 *   failures to alerting, and never throws so event/results syncs are never aborted.
 */
export async function syncUpcomingIRacePlanLinks(
  options: SyncUpcomingIRacePlanOptions = {}
): Promise<SyncUpcomingIRacePlanResult> {
  const trigger = options.trigger ?? 'manual'
  const syncSource = trigger === 'cron' ? SyncSource.IRACEPLAN_CRON : SyncSource.IRACEPLAN_MANUAL
  const apiKey =
    options.apiKey !== undefined ? options.apiKey?.trim() || null : getIRacePlanApiKey()

  if (!apiKey) {
    return {
      status: 'unconfigured',
      success: true,
      linkedCount: 0,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    }
  }

  const db = options.db ?? createDefaultDbAdapter()
  const fetchPlanningsFn =
    options.fetchPlanningsFn ??
    ((key: string) =>
      fetchIRacePlanPlannings(key, undefined, {
        period: 'upcoming',
        limit: IRACEPLAN_DEFAULT_PLANNINGS_LIMIT,
      }))
  const notifyTeamThreadFn =
    options.notifyTeamThreadFn ?? ((params) => defaultNotifyTeamThread(params, db))
  const evaluateFailureAlertFn =
    options.evaluateFailureAlertFn ??
    (async (errMsg: string, cause?: unknown) => {
      const { handleIRacePlanSyncFailureAlert } = await import('./sync-alerting')
      return handleIRacePlanSyncFailureAlert(errMsg, cause)
    })
  const evaluateRecoveryAlertFn =
    options.evaluateRecoveryAlertFn ??
    (async (logId: string, count: number) => {
      const { handleIRacePlanSyncRecoveryAlert } = await import('./sync-alerting')
      return handleIRacePlanSyncRecoveryAlert(logId, count)
    })
  const now = options.now ?? new Date()

  let syncLogId: string | null = null
  let linkedCount = 0
  let candidatesChecked = 0
  let skippedAlreadyLinked = 0
  let skippedAmbiguous = 0
  let notificationsSent = 0

  try {
    const log = await db.syncLog.create({
      data: {
        status: SyncStatus.IN_PROGRESS,
        source: syncSource,
      },
    })
    syncLogId = log.id

    const raceTeamQueryArgs = {
      where: {
        race: { endTime: { gte: now } },
        team: { isManualPlaceholder: false },
      },
      select: RACE_TEAM_SYNC_MATCH_SELECT,
    } as const

    let candidates: IRacePlanCandidateRaceTeam[]
    let plannings: IRacePlanPlanningListItem[]

    if (trigger === 'manual') {
      const [fetchedPlannings, fetchedCandidates] = await Promise.all([
        fetchPlanningsFn(apiKey),
        db.raceTeam.findMany(raceTeamQueryArgs),
      ])
      plannings = fetchedPlannings
      candidates = fetchedCandidates
      candidatesChecked = candidates.length
    } else {
      candidates = await db.raceTeam.findMany(raceTeamQueryArgs)
      candidatesChecked = candidates.length
      const hasUnlinkedCandidates = candidates.some((c) => !c.iracePlanUrl?.trim())

      if (!hasUnlinkedCandidates) {
        const latestCompleted = db.syncLog.findFirst
          ? await db.syncLog.findFirst({
              where: {
                source: SyncSource.IRACEPLAN_CRON,
                status: { in: [SyncStatus.SUCCESS, SyncStatus.FAILURE] },
              },
              orderBy: [{ endTime: 'desc' }, { startTime: 'desc' }],
              select: { status: true },
            })
          : null

        if (latestCompleted?.status !== SyncStatus.FAILURE) {
          skippedAlreadyLinked = candidates.length

          await db.syncLog.update({
            where: { id: syncLogId },
            data: {
              status: SyncStatus.SUCCESS,
              endTime: new Date(),
              count: 0,
            },
          })

          if (!options.skipRevalidate) {
            await revalidateIRacePlanPaths([], false)
          }

          logger.info(
            {
              trigger,
              source: syncSource,
              candidatesChecked: candidates.length,
              skippedAlreadyLinked: candidates.length,
              fastPathSkippedApi: true,
            },
            `[${syncSource}] Skipped iRacePlan API fetch (no unlinked upcoming team slots)`
          )

          return {
            status: 'no_changes',
            success: true,
            linkedCount: 0,
            candidatesChecked: candidates.length,
            skippedAlreadyLinked: candidates.length,
            skippedAmbiguous: 0,
            notificationsSent: 0,
          }
        }
      }

      plannings = await fetchPlanningsFn(apiKey)
    }

    const matchResult = matchIRacePlanPlanningsToRaceTeams(plannings, candidates, {
      timeslotWindowMs: options.timeslotWindowMs,
    })
    skippedAlreadyLinked = matchResult.skippedAlreadyLinkedIds.length
    skippedAmbiguous = matchResult.ambiguousRaceTeamIds.length

    const touchedEventIds = new Set<string>()

    for (const match of matchResult.matches) {
      const updateResult = await db.raceTeam.updateMany({
        where: { id: match.raceTeamId, iracePlanUrl: null },
        data: { iracePlanUrl: match.iracePlanUrl },
      })

      if (updateResult.count !== 1) {
        continue
      }

      linkedCount += 1
      touchedEventIds.add(match.candidate.event.id)

      const resolvedThreads = resolveRaceTeamThreads(
        [
          {
            teamId: match.candidate.team.id,
            discordThreadId: match.candidate.discordThreadId ?? null,
          },
        ],
        match.candidate.event.discordTeamThreads,
        match.candidate.raceId
      )
      const existingThreadId = resolvedThreads[match.candidate.team.id]
      if (existingThreadId) {
        try {
          const fullCandidate = db.raceTeam.findNotificationContext
            ? await db.raceTeam.findNotificationContext(match.raceTeamId)
            : match.candidate
          if (!fullCandidate) {
            logger.warn(
              { raceTeamId: match.raceTeamId, existingThreadId },
              'Skipping Discord notification: race team slot no longer exists'
            )
            continue
          }
          const notified = await notifyTeamThreadFn({
            candidate: fullCandidate,
            iracePlanUrl: match.iracePlanUrl,
            existingThreadId,
          })
          if (notified !== false) {
            notificationsSent += 1
          }
        } catch (discordError) {
          logger.warn(
            {
              err: discordError,
              raceTeamId: match.raceTeamId,
              existingThreadId,
            },
            'Failed to notify Discord team thread for auto-synced iRacePlan link'
          )
        }
      }
    }

    await db.syncLog.update({
      where: { id: syncLogId },
      data: {
        status: SyncStatus.SUCCESS,
        endTime: new Date(),
        count: linkedCount,
      },
    })

    if (trigger === 'cron') {
      await evaluateRecoveryAlertFn(syncLogId, linkedCount)
    }

    if (!options.skipRevalidate) {
      await revalidateIRacePlanPaths(touchedEventIds, linkedCount > 0)
    }

    logger.info(
      {
        trigger,
        source: syncSource,
        planningsFetched: plannings.length,
        candidatesChecked,
        linkedCount,
        skippedAlreadyLinked,
        skippedAmbiguous,
        notificationsSent,
      },
      `[${syncSource}] Completed iRacePlan link sync (linked=${linkedCount})`
    )

    return {
      status: linkedCount > 0 ? 'linked' : 'no_changes',
      success: true,
      linkedCount,
      candidatesChecked,
      skippedAlreadyLinked,
      skippedAmbiguous,
      notificationsSent,
    }
  } catch (error: unknown) {
    const sanitizedError = sanitizeIRacePlanError(error, apiKey)
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? (error as { status?: number }).status
        : undefined

    if (trigger === 'cron') {
      logger.warn(
        { trigger, source: syncSource, status, error: sanitizedError },
        'Scheduled iRacePlan strategy link sync failed'
      )
    } else {
      logger.error(
        { trigger, source: syncSource, status, error: sanitizedError },
        'Manual iRacePlan strategy link sync failed'
      )
    }

    if (syncLogId) {
      try {
        await db.syncLog.update({
          where: { id: syncLogId },
          data: {
            status: SyncStatus.FAILURE,
            endTime: new Date(),
            error: sanitizedError,
          },
        })
      } catch (logError) {
        logger.error({ err: logError, source: syncSource }, 'Failed to update iRacePlan SyncLog')
      }

      if (!options.skipRevalidate) {
        await revalidateIRacePlanPaths([], false)
      }
    }

    if (trigger === 'cron') {
      await evaluateFailureAlertFn(sanitizedError, new Error(sanitizedError))
    }

    return {
      status: 'failed',
      success: false,
      error: sanitizedError,
      linkedCount,
      candidatesChecked,
      skippedAlreadyLinked,
      skippedAmbiguous,
      notificationsSent,
    }
  }
}

export interface HistoricalBackfillDb {
  raceTeam: {
    findMany: (args: {
      where: {
        race: { endTime: { lt: Date } }
        team: { isManualPlaceholder: false }
      }
      select: Record<string, unknown>
    }) => Promise<IRacePlanCandidateRaceTeam[]>
    updateMany: (args: {
      where: { id: string; iracePlanUrl: null }
      data: { iracePlanUrl: string }
    }) => Promise<{ count: number }>
  }
}

export interface BackfillHistoricalIRacePlanOptions {
  dryRun?: boolean
  now?: Date
  apiKey?: string | null
  timeslotWindowMs?: number
  paceDelayMs?: number
  maxRateLimitRetries?: number
  maxRetryAfterMs?: number
  db?: HistoricalBackfillDb
  fetchPlanningsFn?: (apiKey: string) => Promise<IRacePlanPlanningListItem[]>
  fetchPlanningDetailFn?: (planningId: number, apiKey: string) => Promise<IRacePlanPlanningDetail>
  sleepFn?: (ms: number) => Promise<void>
}

export interface BackfillHistoricalIRacePlanResult {
  success: boolean
  dryRun: boolean
  candidatesChecked: number
  skippedAlreadyLinked: number
  matchedWithStrategies: number
  skippedEmptyShell: number
  skippedAmbiguous: number
  updatedCount: number
  plannedLinks: Array<{
    raceTeamId: string
    planningId: number
    iracePlanUrl: string
    teamName: string
    eventName: string
  }>
  error?: string
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchPlanningDetailWithRateLimitRetry(params: {
  planningId: number
  apiKey: string
  fetchPlanningDetailFn: (planningId: number, apiKey: string) => Promise<IRacePlanPlanningDetail>
  sleepFn: (ms: number) => Promise<void>
  maxRateLimitRetries: number
  maxRetryAfterMs: number
}): Promise<IRacePlanPlanningDetail> {
  const {
    planningId,
    apiKey,
    fetchPlanningDetailFn,
    sleepFn,
    maxRateLimitRetries,
    maxRetryAfterMs,
  } = params

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchPlanningDetailFn(planningId, apiKey)
    } catch (error: unknown) {
      if (error instanceof IRacePlanApiError && error.isRateLimited) {
        const delayMs = error.retryAfterMs ?? DEFAULT_BACKFILL_RETRY_BASE_MS * 2 ** attempt
        if (attempt < maxRateLimitRetries && delayMs <= maxRetryAfterMs) {
          logger.warn(
            { planningId, attempt: attempt + 1, delayMs },
            'iRacePlan API rate-limited during historical backfill; retrying'
          )
          await sleepFn(delayMs)
          continue
        }
      }
      throw error
    }
  }
}

/**
 * One-time historical backfill for completed past race team slots.
 *
 * - Fetches past plannings from the headquarter endpoint
 *   (`GET /api/v1/headquarter/plannings?period=past&limit=100`, requires a Headquarter API key).
 * - Supports dry-run preview (default) and apply modes.
 * - Verifies each matched planning via `GET /api/v1/plannings/<id>` (supports both Personal and
 *   Headquarter API keys) and skips empty post-race shells (`strategies.length === 0`) before
 *   finalizing ambiguity resolution.
 * - Never overwrites existing manually entered or previously synced links.
 * - Never refreshes Discord threads or posts Discord notifications.
 */
export async function backfillHistoricalIRacePlanLinks(
  options: BackfillHistoricalIRacePlanOptions = {}
): Promise<BackfillHistoricalIRacePlanResult> {
  const dryRun = options.dryRun !== false
  const apiKey =
    options.apiKey !== undefined ? options.apiKey?.trim() || null : getIRacePlanApiKey()

  if (!apiKey) {
    return {
      success: false,
      dryRun,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      matchedWithStrategies: 0,
      skippedEmptyShell: 0,
      skippedAmbiguous: 0,
      updatedCount: 0,
      plannedLinks: [],
      error: 'IRACEPLAN_API_KEY is not configured',
    }
  }

  const db = options.db ?? createDefaultBackfillDbAdapter()
  const fetchPlanningsFn =
    options.fetchPlanningsFn ??
    ((key: string) =>
      fetchIRacePlanPlannings(key, undefined, {
        period: 'past',
        limit: IRACEPLAN_DEFAULT_PLANNINGS_LIMIT,
      }))
  const fetchPlanningDetailFn = options.fetchPlanningDetailFn ?? fetchIRacePlanPlanningDetail
  const sleepFn = options.sleepFn ?? defaultSleep
  const paceDelayMs = Math.max(0, options.paceDelayMs ?? 0)
  const rawMaxRetries = options.maxRateLimitRetries ?? DEFAULT_BACKFILL_MAX_RATE_LIMIT_RETRIES
  const maxRateLimitRetries = Number.isFinite(rawMaxRetries)
    ? Math.max(0, Math.floor(rawMaxRetries))
    : 0
  const rawMaxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_BACKFILL_MAX_RETRY_AFTER_MS
  const maxRetryAfterMs = Number.isFinite(rawMaxRetryAfterMs)
    ? Math.min(Math.max(0, rawMaxRetryAfterMs), MAX_RETRY_AFTER_MS)
    : DEFAULT_BACKFILL_MAX_RETRY_AFTER_MS
  const now = options.now ?? new Date()
  const timeslotWindowMs = options.timeslotWindowMs ?? DEFAULT_TIMESLOT_WINDOW_MS

  try {
    const candidates = await db.raceTeam.findMany({
      where: {
        race: { endTime: { lt: now } },
        team: { isManualPlaceholder: false },
      },
      select: RACE_TEAM_BACKFILL_SELECT,
    })

    if (!candidates.some((c) => !c.iracePlanUrl?.trim())) {
      return {
        success: true,
        dryRun,
        candidatesChecked: candidates.length,
        skippedAlreadyLinked: candidates.length,
        matchedWithStrategies: 0,
        skippedEmptyShell: 0,
        skippedAmbiguous: 0,
        updatedCount: 0,
        plannedLinks: [],
      }
    }

    const plannings = await fetchPlanningsFn(apiKey)

    // Collect all candidate-to-planning pairs passing deterministic team/timeslot/track criteria
    const { pairsByCandidateId, alreadyLinkedIds, skippedAlreadyLinkedIds } = collectMatchingPairs(
      plannings,
      candidates,
      timeslotWindowMs
    )

    // Fetch details once per distinct planning ID matched by at least one unlinked candidate
    // to filter out empty post-race shells without wasting calls on already-linked slots.
    const candidatePlanningIds = new Set<number>()
    for (const [raceTeamId, pairs] of pairsByCandidateId) {
      if (alreadyLinkedIds.has(raceTeamId)) continue
      for (const pair of pairs) {
        candidatePlanningIds.add(pair.planning.id)
      }
    }

    const strategyBearingPlanningIds = new Set<number>()
    const emptyShellPlanningIds = new Set<number>()
    let detailFetchIndex = 0

    for (const planningId of candidatePlanningIds) {
      if (paceDelayMs > 0 && detailFetchIndex > 0) {
        await sleepFn(paceDelayMs)
      }
      detailFetchIndex += 1

      let detail: IRacePlanPlanningDetail
      try {
        detail = await fetchPlanningDetailWithRateLimitRetry({
          planningId,
          apiKey,
          fetchPlanningDetailFn,
          sleepFn,
          maxRateLimitRetries,
          maxRetryAfterMs,
        })
      } catch (detailError: unknown) {
        if (detailError instanceof IRacePlanApiError && detailError.status === 404) {
          logger.warn(
            { planningId },
            'Skipping iRacePlan planning during historical backfill: detail returned HTTP 404'
          )
          continue
        }
        throw detailError
      }

      if (Array.isArray(detail.strategies) && detail.strategies.length > 0) {
        strategyBearingPlanningIds.add(planningId)
      } else {
        emptyShellPlanningIds.add(planningId)
      }
    }

    // Re-run deterministic matcher using ONLY strategy-bearing plannings so empty post-race
    // auto-created shells never block or cause false ambiguity against real strategy plans.
    const strategyBearingPlannings = plannings.filter((p) => strategyBearingPlanningIds.has(p.id))
    const matchResult = matchIRacePlanPlanningsToRaceTeams(strategyBearingPlannings, candidates, {
      timeslotWindowMs,
    })

    let updatedCount = 0
    const plannedLinks: BackfillHistoricalIRacePlanResult['plannedLinks'] = []

    for (const match of matchResult.matches) {
      plannedLinks.push({
        raceTeamId: match.raceTeamId,
        planningId: match.planningId,
        iracePlanUrl: match.iracePlanUrl,
        teamName: match.candidate.team.alias || match.candidate.team.name,
        eventName: match.candidate.event.name,
      })

      if (!dryRun) {
        const res = await db.raceTeam.updateMany({
          where: { id: match.raceTeamId, iracePlanUrl: null },
          data: { iracePlanUrl: match.iracePlanUrl },
        })
        if (res.count === 1) {
          updatedCount += 1
        }
      }
    }

    return {
      success: true,
      dryRun,
      candidatesChecked: candidates.length,
      skippedAlreadyLinked: skippedAlreadyLinkedIds.length,
      matchedWithStrategies: matchResult.matches.length,
      skippedEmptyShell: emptyShellPlanningIds.size,
      skippedAmbiguous: matchResult.ambiguousRaceTeamIds.length,
      updatedCount,
      plannedLinks,
    }
  } catch (error: unknown) {
    return {
      success: false,
      dryRun,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      matchedWithStrategies: 0,
      skippedEmptyShell: 0,
      skippedAmbiguous: 0,
      updatedCount: 0,
      plannedLinks: [],
      error: sanitizeIRacePlanError(error, apiKey),
    }
  }
}
