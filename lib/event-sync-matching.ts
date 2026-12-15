import { MAX_PG_INT32 } from './track-id-backfill'

export interface SyncEventIdentityCandidate {
  externalId: string
  seriesId: number | null
  seasonId: number | null
  raceWeekNum: number | null
  track: string
  trackConfig: string | null
  iracingTrackId: number | null
  carClassExternalIds: readonly number[]
  raceStartTimesMs: readonly number[]
}

export interface ExistingDisappearedEventCandidate extends SyncEventIdentityCandidate {
  id: string
}

export type SeasonReplacementMatchTier = 'exact-timeslots' | 'majority-timeslots'

export interface SeasonReplacementMatch {
  existingId: string
  previousExternalId: string
  newExternalId: string
  matchTier: SeasonReplacementMatchTier
}

export interface SeasonReplacementMatchResult {
  matchesByIncomingExternalId: Map<string, SeasonReplacementMatch>
  ambiguousIncomingExternalIds: string[]
}

const IRACING_EVENT_EXTERNAL_ID_PATTERN = /^ir_(\d+)_(\d+)_w(\d+)$/

function parsePositiveInt32Group(raw: string | undefined): number | null {
  if (!raw) return null
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_PG_INT32) {
    return null
  }
  return parsed
}

/**
 * Extracts a positive 32-bit `seriesId` from an `ir_<series>_<season>_w<week>` externalId.
 */
export function parseSeriesIdFromExternalId(externalId: string | null | undefined): number | null {
  if (typeof externalId !== 'string') return null
  const match = IRACING_EVENT_EXTERNAL_ID_PATTERN.exec(externalId.trim())
  return match ? parsePositiveInt32Group(match[1]) : null
}

/**
 * Extracts a positive 32-bit `seasonId` from an `ir_<series>_<season>_w<week>` externalId.
 */
export function parseSeasonIdFromExternalId(externalId: string | null | undefined): number | null {
  if (typeof externalId !== 'string') return null
  const match = IRACING_EVENT_EXTERNAL_ID_PATTERN.exec(externalId.trim())
  return match ? parsePositiveInt32Group(match[2]) : null
}

/**
 * Resolves `seasonId` from the explicit DB column, falling back to parsing `ir_<series>_<season>_w<week>`.
 */
export function resolveSeasonId(candidate: {
  seasonId?: number | null
  externalId?: string | null
}): number | null {
  if (
    typeof candidate.seasonId === 'number' &&
    Number.isSafeInteger(candidate.seasonId) &&
    candidate.seasonId > 0 &&
    candidate.seasonId <= MAX_PG_INT32
  ) {
    return candidate.seasonId
  }
  return parseSeasonIdFromExternalId(candidate.externalId)
}

/**
 * Resolves 1-based `raceWeekNum` from the explicit DB column, falling back to parsing `w<zeroBasedWeek>` (+1) or null when unavailable.
 */
export function resolveRaceWeekNum(candidate: {
  raceWeekNum?: number | null
  externalId?: string | null
}): number | null {
  if (
    typeof candidate.raceWeekNum === 'number' &&
    Number.isSafeInteger(candidate.raceWeekNum) &&
    candidate.raceWeekNum >= 0
  ) {
    return candidate.raceWeekNum
  }
  if (typeof candidate.externalId === 'string') {
    const match = IRACING_EVENT_EXTERNAL_ID_PATTERN.exec(candidate.externalId.trim())
    if (match) {
      const zeroBasedWeek = Number(match[3])
      if (
        Number.isSafeInteger(zeroBasedWeek) &&
        zeroBasedWeek >= 0 &&
        zeroBasedWeek < MAX_PG_INT32
      ) {
        return zeroBasedWeek + 1
      }
    }
  }
  return null
}

function normalizeTrackLabel(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function resolvePositiveTrackId(value: number | null | undefined): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_PG_INT32
    ? value
    : null
}

function isSameTrack(a: SyncEventIdentityCandidate, b: SyncEventIdentityCandidate): boolean {
  const trackIdA = resolvePositiveTrackId(a.iracingTrackId)
  const trackIdB = resolvePositiveTrackId(b.iracingTrackId)

  if (trackIdA !== null && trackIdB !== null) {
    return trackIdA === trackIdB
  }

  const normTrackA = normalizeTrackLabel(a.track)
  const normTrackB = normalizeTrackLabel(b.track)
  if (!normTrackA || !normTrackB) {
    return false
  }

  return (
    normTrackA === normTrackB &&
    normalizeTrackLabel(a.trackConfig) === normalizeTrackLabel(b.trackConfig)
  )
}

function hasSameNonNegativeIntSet(a: readonly number[], b: readonly number[]): boolean {
  const setA = new Set<number>()
  for (const val of a) {
    if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 0) {
      setA.add(val)
    }
  }

  const setB = new Set<number>()
  for (const val of b) {
    if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 0) {
      setB.add(val)
    }
  }

  if (setA.size === 0 || setB.size === 0 || setA.size !== setB.size) {
    return false
  }

  for (const item of setA) {
    if (!setB.has(item)) {
      return false
    }
  }
  return true
}

export function resolveSeriesId(candidate: {
  seriesId?: number | null
  externalId?: string | null
}): number | null {
  if (
    typeof candidate.seriesId === 'number' &&
    Number.isSafeInteger(candidate.seriesId) &&
    candidate.seriesId > 0 &&
    candidate.seriesId <= MAX_PG_INT32
  ) {
    return candidate.seriesId
  }
  return parseSeriesIdFromExternalId(candidate.externalId)
}

function classifyPairMatchTier(
  incoming: SyncEventIdentityCandidate,
  existing: ExistingDisappearedEventCandidate
): SeasonReplacementMatchTier | null {
  const incomingSeriesId = resolveSeriesId(incoming)
  const existingSeriesId = resolveSeriesId(existing)
  if (
    incomingSeriesId === null ||
    existingSeriesId === null ||
    incomingSeriesId !== existingSeriesId
  ) {
    return null
  }

  if (existing.externalId === incoming.externalId) {
    return null
  }

  if ((existing.raceWeekNum ?? 1) !== (incoming.raceWeekNum ?? 1)) {
    return null
  }

  if (!isSameTrack(existing, incoming)) {
    return null
  }

  const existingTimes = new Set(existing.raceStartTimesMs.filter((ms) => Number.isFinite(ms)))
  const incomingTimes = new Set(incoming.raceStartTimesMs.filter((ms) => Number.isFinite(ms)))

  if (existingTimes.size === 0 || incomingTimes.size === 0) {
    return null
  }

  let sharedCount = 0
  for (const ms of existingTimes) {
    if (incomingTimes.has(ms)) {
      sharedCount += 1
    }
  }

  if (sharedCount === existingTimes.size && existingTimes.size === incomingTimes.size) {
    return 'exact-timeslots'
  }

  const maxSlots = Math.max(existingTimes.size, incomingTimes.size)
  if (
    sharedCount >= 1 &&
    sharedCount / maxSlots >= 0.5 &&
    hasSameNonNegativeIntSet(existing.carClassExternalIds, incoming.carClassExternalIds)
  ) {
    return 'majority-timeslots'
  }

  return null
}

/**
 * Deterministically pairs unmatched incoming upcoming iRacing events against
 * disappeared upcoming events when iRacing replaces a season_id under the same series.
 * Fails closed (marking entries ambiguous) whenever more than one candidate collides.
 */
export function findSeasonReplacementMatches(
  unmatchedIncoming: readonly SyncEventIdentityCandidate[],
  disappearedExisting: readonly ExistingDisappearedEventCandidate[]
): SeasonReplacementMatchResult {
  const matchesByIncomingExternalId = new Map<string, SeasonReplacementMatch>()
  const ambiguousSet = new Set<string>()

  if (unmatchedIncoming.length === 0 || disappearedExisting.length === 0) {
    return { matchesByIncomingExternalId, ambiguousIncomingExternalIds: [] }
  }

  // Deduplicate inputs defensively
  const uniqueIncoming: SyncEventIdentityCandidate[] = []
  const seenIncomingExtIds = new Set<string>()
  for (const item of unmatchedIncoming) {
    if (!item.externalId || seenIncomingExtIds.has(item.externalId)) continue
    seenIncomingExtIds.add(item.externalId)
    uniqueIncoming.push(item)
  }

  const uniqueExisting: ExistingDisappearedEventCandidate[] = []
  const seenExistingIds = new Set<string>()
  for (const item of disappearedExisting) {
    if (!item.id || seenExistingIds.has(item.id)) continue
    seenExistingIds.add(item.id)
    uniqueExisting.push(item)
  }

  interface TentativeMatch {
    incoming: SyncEventIdentityCandidate
    existing: ExistingDisappearedEventCandidate
    matchTier: SeasonReplacementMatchTier
  }

  const tentativeByExistingId = new Map<string, TentativeMatch[]>()

  // Pass 1: find best candidate per incoming event
  for (const incoming of uniqueIncoming) {
    const exactMatches: TentativeMatch[] = []
    const majorityMatches: TentativeMatch[] = []

    for (const existing of uniqueExisting) {
      const tier = classifyPairMatchTier(incoming, existing)
      if (tier === 'exact-timeslots') {
        exactMatches.push({ incoming, existing, matchTier: tier })
      } else if (tier === 'majority-timeslots') {
        majorityMatches.push({ incoming, existing, matchTier: tier })
      }
    }

    const bestCandidates = exactMatches.length > 0 ? exactMatches : majorityMatches
    if (bestCandidates.length === 1) {
      const winner = bestCandidates[0]
      const list = tentativeByExistingId.get(winner.existing.id) ?? []
      list.push(winner)
      tentativeByExistingId.set(winner.existing.id, list)
    } else if (bestCandidates.length > 1) {
      ambiguousSet.add(incoming.externalId)
    }
  }

  // Pass 2: resolve collisions where multiple incoming events matched the same existing event
  for (const group of tentativeByExistingId.values()) {
    if (group.length === 1) {
      const only = group[0]
      matchesByIncomingExternalId.set(only.incoming.externalId, {
        existingId: only.existing.id,
        previousExternalId: only.existing.externalId,
        newExternalId: only.incoming.externalId,
        matchTier: only.matchTier,
      })
      continue
    }

    const exactWinners = group.filter((entry) => entry.matchTier === 'exact-timeslots')
    if (
      exactWinners.length === 1 &&
      group.every((entry) => entry === exactWinners[0] || entry.matchTier === 'majority-timeslots')
    ) {
      const winner = exactWinners[0]
      matchesByIncomingExternalId.set(winner.incoming.externalId, {
        existingId: winner.existing.id,
        previousExternalId: winner.existing.externalId,
        newExternalId: winner.incoming.externalId,
        matchTier: winner.matchTier,
      })
      for (const entry of group) {
        if (entry !== winner) {
          ambiguousSet.add(entry.incoming.externalId)
        }
      }
    } else {
      for (const entry of group) {
        ambiguousSet.add(entry.incoming.externalId)
      }
    }
  }

  return {
    matchesByIncomingExternalId,
    ambiguousIncomingExternalIds: Array.from(ambiguousSet).sort(),
  }
}
