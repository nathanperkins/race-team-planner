export const MAX_PG_INT32 = 2_147_483_647

/**
 * Validates an iRacing numeric `track_id` as a positive 32-bit safe integer
 * (matching PostgreSQL INT4 bounds). Returns `null` for missing, non-integer,
 * non-positive, or out-of-range values.
 */
export function parseIRacingTrackId(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_PG_INT32
    ? value
    : null
}

export interface TrackCatalogItem {
  track_id: number
  track_name: string
  config_name?: string | null
  retired?: boolean
}

export interface TrackCatalogIndex {
  byTrackAndConfig: ReadonlyMap<string, ReadonlyMap<number, TrackCatalogItem>>
  byTrackOnly: ReadonlyMap<string, ReadonlyMap<number, TrackCatalogItem>>
  byCombinedTrackAndConfig: ReadonlyMap<string, ReadonlyMap<number, TrackCatalogItem>>
  validEntriesCount: number
}

export type TrackIdMatchType =
  'exact_track_and_config' | 'unambiguous_track_only' | 'embedded_track_and_config'

export type TrackIdMatchResult =
  | {
      status: 'matched'
      trackId: number
      matchType: TrackIdMatchType
      matchedTrackName: string
      matchedConfigName: string | null
    }
  | {
      status: 'ambiguous'
      candidateTrackIds: number[]
      reason: string
    }
  | {
      status: 'unmatched'
      reason: string
    }

const TRACK_CONFIG_SEPARATOR = '\0'

/**
 * Normalizes a track or configuration name for deterministic catalog matching:
 * strips Unicode diacritics (e.g. "Nürburgring" -> "nurburgring"), lowercases,
 * collapses punctuation/whitespace to single spaces, and trims.
 */
export function normalizeTrackText(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function makeTrackConfigKey(normTrack: string, normConfig: string): string {
  return `${normTrack}${TRACK_CONFIG_SEPARATOR}${normConfig}`
}

function addToBucket(
  map: Map<string, Map<number, TrackCatalogItem>>,
  key: string,
  trackId: number,
  entry: TrackCatalogItem
): void {
  let bucket = map.get(key)
  if (!bucket) {
    bucket = new Map<number, TrackCatalogItem>()
    map.set(key, bucket)
  }
  bucket.set(trackId, entry)
}

/**
 * Builds normalized lookup maps from iRacing's `/data/track/get` catalog.
 * Invalid entries (non-positive/overflowing `track_id` or blank `track_name`)
 * are ignored, and duplicate rows sharing the same `track_id` are deduplicated
 * upfront so one `track_id` cannot pollute multiple buckets.
 */
export function buildTrackCatalogIndex(catalog: readonly TrackCatalogItem[]): TrackCatalogIndex {
  const byTrackAndConfig = new Map<string, Map<number, TrackCatalogItem>>()
  const byTrackOnly = new Map<string, Map<number, TrackCatalogItem>>()
  const byCombinedTrackAndConfig = new Map<string, Map<number, TrackCatalogItem>>()
  const seenTrackIds = new Set<number>()

  for (const entry of catalog) {
    const trackId = parseIRacingTrackId(entry.track_id)
    if (trackId === null) continue
    if (seenTrackIds.has(trackId)) continue

    const normTrack = normalizeTrackText(entry.track_name)
    if (!normTrack) continue

    seenTrackIds.add(trackId)

    const normConfig = normalizeTrackText(entry.config_name)
    const normalizedEntry: TrackCatalogItem = {
      track_id: trackId,
      track_name: entry.track_name.trim(),
      config_name:
        typeof entry.config_name === 'string' && entry.config_name.trim().length > 0
          ? entry.config_name.trim()
          : null,
      retired: entry.retired === true,
    }

    addToBucket(byTrackOnly, normTrack, trackId, normalizedEntry)

    if (normConfig.length > 0) {
      addToBucket(
        byTrackAndConfig,
        makeTrackConfigKey(normTrack, normConfig),
        trackId,
        normalizedEntry
      )
      addToBucket(byCombinedTrackAndConfig, `${normTrack} ${normConfig}`, trackId, normalizedEntry)
    }
  }

  return {
    byTrackAndConfig,
    byTrackOnly,
    byCombinedTrackAndConfig,
    validEntriesCount: seenTrackIds.size,
  }
}

/**
 * Resolves a non-empty candidate bucket using active-vs-retired disambiguation:
 * - If the bucket has 1 entry (active or retired), match it.
 * - If the bucket has >1 entries, narrow to active entries (`retired !== true`):
 *   if exactly 1 active entry remains, match it deterministically; otherwise fail
 *   closed as `'ambiguous'`.
 */
function resolveCandidateBucket(
  bucket: ReadonlyMap<number, TrackCatalogItem>,
  resolveMatchType: (matched: TrackCatalogItem) => TrackIdMatchType,
  ambiguousReason: string
): TrackIdMatchResult {
  if (bucket.size === 1) {
    const [trackId, matched] = Array.from(bucket.entries())[0]
    return {
      status: 'matched',
      trackId,
      matchType: resolveMatchType(matched),
      matchedTrackName: matched.track_name,
      matchedConfigName: matched.config_name ?? null,
    }
  }

  const activeEntries = Array.from(bucket.entries()).filter(([, item]) => item.retired !== true)
  if (activeEntries.length === 1) {
    const [trackId, matched] = activeEntries[0]
    return {
      status: 'matched',
      trackId,
      matchType: resolveMatchType(matched),
      matchedTrackName: matched.track_name,
      matchedConfigName: matched.config_name ?? null,
    }
  }

  const candidateIds = (
    activeEntries.length > 1 ? activeEntries.map(([id]) => id) : Array.from(bucket.keys())
  ).sort((a, b) => a - b)

  return {
    status: 'ambiguous',
    candidateTrackIds: candidateIds,
    reason: ambiguousReason,
  }
}

/**
 * Matches a planner Event's `(track, trackConfig)` against a prebuilt iRacing
 * track catalog index.
 *
 * Matching rules (fail-closed on ambiguity, preferring active over retired tracks):
 * - When `trackConfig` is non-empty: requires a unique normalized `(track, config)` match
 *   (narrowing to active tracks if a retired duplicate shares the same name/config).
 * - When `trackConfig` is empty/null: checks normalized `track_name` matches first,
 *   then falls back to embedded `"<track_name> <config_name>"` matches (e.g.
 *   `"Circuit de Spa-Francorchamps - Endurance"` with `trackConfig: null`).
 * - Ambiguous multi-config or colliding-ID matches are never guessed and return `status: 'ambiguous'`.
 */
export function matchEventToTrackId(
  event: { track: string; trackConfig?: string | null },
  index: TrackCatalogIndex
): TrackIdMatchResult {
  const normTrack = normalizeTrackText(event.track)
  if (!normTrack) {
    return { status: 'unmatched', reason: 'Event track name is empty' }
  }

  const normConfig = normalizeTrackText(event.trackConfig)

  if (normConfig.length > 0) {
    const exactMatches = index.byTrackAndConfig.get(makeTrackConfigKey(normTrack, normConfig))
    if (!exactMatches || exactMatches.size === 0) {
      return {
        status: 'unmatched',
        reason: 'No catalog entry matched normalized track and config',
      }
    }
    return resolveCandidateBucket(
      exactMatches,
      () => 'exact_track_and_config',
      'Multiple catalog track_ids matched normalized track and config'
    )
  }

  const trackMatches = index.byTrackOnly.get(normTrack)
  if (trackMatches && trackMatches.size > 0) {
    return resolveCandidateBucket(
      trackMatches,
      (matched) =>
        normalizeTrackText(matched.config_name).length > 0
          ? 'unambiguous_track_only'
          : 'exact_track_and_config',
      'Multiple catalog configurations exist for track name with empty config'
    )
  }

  const combinedMatches = index.byCombinedTrackAndConfig.get(normTrack)
  if (combinedMatches && combinedMatches.size > 0) {
    return resolveCandidateBucket(
      combinedMatches,
      () => 'embedded_track_and_config',
      'Multiple catalog track_ids matched embedded track and config'
    )
  }

  return {
    status: 'unmatched',
    reason: 'No catalog entry matched normalized track name',
  }
}
