import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { createLogger } from '../lib/logger'
import { fetchTrackCatalog, type IRacingTrackCatalogEntry } from '../lib/iracing'
import { buildTrackCatalogIndex, matchEventToTrackId } from '../lib/track-id-backfill'
import type defaultPrisma from '../lib/prisma'

const logger = createLogger('backfill-event-track-ids')

export const UPDATE_BATCH_SIZE = 500

const BACKFILL_USAGE =
  'Usage: npx tsx scripts/backfill-event-track-ids.ts [--dry-run | --apply] [--force] [--include-manual]'

export interface EventTrackIdBackfillCliOptions {
  dryRun: boolean
  force: boolean
  syncedOnly: boolean
  help: boolean
}

export interface EventTrackIdCandidate {
  id: string
  name: string
  externalId: string | null
  track: string
  trackConfig: string | null
  iracingTrackId: number | null
}

export interface EventTrackIdBackfillDb {
  event: {
    findMany: (args: {
      where: {
        externalId?: { not: null }
        iracingTrackId?: null
      }
      select: {
        id: true
        name: true
        externalId: true
        track: true
        trackConfig: true
        iracingTrackId: true
      }
      orderBy: { startTime: 'desc' }
    }) => Promise<EventTrackIdCandidate[]>
    updateMany: (args: {
      where: { id: { in: string[] }; iracingTrackId?: null }
      data: { iracingTrackId: number }
    }) => Promise<{ count: number }>
  }
}

export interface EventTrackIdBackfillOptions {
  /** Defaults to `true` (dry-run). Pass `false` (or CLI `--apply`) to write updates. */
  dryRun?: boolean
  /** When `true`, also checks and updates events that already have `iracingTrackId` populated. */
  force?: boolean
  /** Defaults to `true` (synced events only). Pass `false` (or CLI `--include-manual`) to include manual events. */
  syncedOnly?: boolean
  db?: EventTrackIdBackfillDb
  fetchTrackCatalogFn?: () => Promise<IRacingTrackCatalogEntry[]>
}

export interface AmbiguousTrackMatchDetail {
  eventId: string
  name: string
  externalId: string | null
  track: string
  trackConfig: string | null
  candidateTrackIds: number[]
  reason: string
}

export interface UnmatchedTrackDetail {
  eventId: string
  name: string
  externalId: string | null
  track: string
  trackConfig: string | null
  reason: string
}

export interface EventTrackIdBackfillResult {
  success: boolean
  dryRun: boolean
  force: boolean
  syncedOnly: boolean
  candidatesChecked: number
  catalogTracksLoaded: number
  apiCallsMade: number
  eventsMatched: number
  syncedMatched: number
  manualMatched: number
  exactConfigMatches: number
  unambiguousTrackOnlyMatches: number
  embeddedConfigMatches: number
  eventsUpdated: number
  eventsUnchanged: number
  eventsSkippedAmbiguous: number
  eventsUnmatched: number
  ambiguousDetails: AmbiguousTrackMatchDetail[]
  unmatchedDetails: UnmatchedTrackDetail[]
  durationMs: number
  error?: string
}

export function parseEventTrackIdBackfillArgs(
  argv: readonly string[]
): EventTrackIdBackfillCliOptions {
  let sawDryRun = false
  let sawApply = false
  const options: EventTrackIdBackfillCliOptions = {
    dryRun: true,
    force: false,
    syncedOnly: true,
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--dry-run') {
      sawDryRun = true
      options.dryRun = true
    } else if (arg === '--apply') {
      sawApply = true
      options.dryRun = false
    } else if (arg === '--force') {
      options.force = true
    } else if (arg === '--include-manual') {
      options.syncedOnly = false
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }

  if (sawDryRun && sawApply) {
    throw new Error('Cannot specify both --dry-run and --apply.')
  }

  return options
}

/**
 * One-time backfill for `Event.iracingTrackId` against iRacing's `/data/track/get`
 * catalog using normalized `(track, trackConfig)` matching.
 *
 * Safety invariants:
 * - Defaults to dry-run (`dryRun: true`); requires explicit `dryRun: false` / `--apply` to write.
 * - Defaults to synced events only (`syncedOnly: true`); pass `syncedOnly: false` / `--include-manual` to opt in.
 * - Fails closed (`success: false`) if the fetched track catalog contains zero valid entries.
 * - Never sends Discord notifications.
 * - Never overwrites an already-populated `iracingTrackId` unless `force: true` (`--force`).
 * - Skips ambiguous collisions rather than guessing.
 */
async function createDefaultEventTrackIdBackfillDb(
  client?: typeof defaultPrisma
): Promise<EventTrackIdBackfillDb> {
  const prisma = client ?? (await import('../lib/prisma')).default
  return {
    event: {
      findMany: (args) => prisma.event.findMany(args),
      updateMany: (args) => prisma.event.updateMany(args),
    },
  }
}

export async function backfillEventTrackIds(
  options?: EventTrackIdBackfillOptions
): Promise<EventTrackIdBackfillResult> {
  const startedAt = performance.now()
  const dryRun = options?.dryRun ?? true
  const force = options?.force ?? false
  const syncedOnly = options?.syncedOnly ?? true
  const db: EventTrackIdBackfillDb = options?.db ?? (await createDefaultEventTrackIdBackfillDb())
  const fetchCatalog = options?.fetchTrackCatalogFn ?? fetchTrackCatalog

  const candidates = await db.event.findMany({
    where: {
      ...(syncedOnly ? { externalId: { not: null } } : {}),
      ...(force ? {} : { iracingTrackId: null }),
    },
    select: {
      id: true,
      name: true,
      externalId: true,
      track: true,
      trackConfig: true,
      iracingTrackId: true,
    },
    orderBy: { startTime: 'desc' },
  })

  const baseResult: EventTrackIdBackfillResult = {
    success: true,
    dryRun,
    force,
    syncedOnly,
    candidatesChecked: candidates.length,
    catalogTracksLoaded: 0,
    apiCallsMade: 0,
    eventsMatched: 0,
    syncedMatched: 0,
    manualMatched: 0,
    exactConfigMatches: 0,
    unambiguousTrackOnlyMatches: 0,
    embeddedConfigMatches: 0,
    eventsUpdated: 0,
    eventsUnchanged: 0,
    eventsSkippedAmbiguous: 0,
    eventsUnmatched: 0,
    ambiguousDetails: [],
    unmatchedDetails: [],
    durationMs: 0,
  }

  if (candidates.length === 0) {
    return {
      ...baseResult,
      durationMs: Math.round(performance.now() - startedAt),
    }
  }

  let catalog: IRacingTrackCatalogEntry[]
  try {
    catalog = await fetchCatalog()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error({ err: error }, 'Failed to fetch iRacing track catalog from /data/track/get')
    return {
      ...baseResult,
      success: false,
      apiCallsMade: 1,
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    }
  }

  const catalogIndex = buildTrackCatalogIndex(catalog)
  if (catalogIndex.validEntriesCount === 0) {
    const message = 'iRacing track catalog returned zero valid track entries; aborting backfill'
    logger.error({ rawCatalogCount: catalog.length }, message)
    return {
      ...baseResult,
      success: false,
      apiCallsMade: 1,
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    }
  }

  logger.info(
    {
      rawCatalogCount: catalog.length,
      validCatalogCount: catalogIndex.validEntriesCount,
      candidatesChecked: candidates.length,
    },
    'Loaded iRacing track catalog for Event.iracingTrackId backfill'
  )

  const eventIdsToUpdateByTrackId = new Map<number, string[]>()
  const ambiguousDetails: AmbiguousTrackMatchDetail[] = []
  const unmatchedDetails: UnmatchedTrackDetail[] = []
  let eventsMatched = 0
  let syncedMatched = 0
  let manualMatched = 0
  let exactConfigMatches = 0
  let unambiguousTrackOnlyMatches = 0
  let embeddedConfigMatches = 0
  let eventsUnchanged = 0
  let eventsSkippedAmbiguous = 0
  let eventsUnmatched = 0

  for (const event of candidates) {
    const match = matchEventToTrackId(event, catalogIndex)

    if (match.status === 'ambiguous') {
      eventsSkippedAmbiguous += 1
      ambiguousDetails.push({
        eventId: event.id,
        name: event.name,
        externalId: event.externalId,
        track: event.track,
        trackConfig: event.trackConfig,
        candidateTrackIds: match.candidateTrackIds,
        reason: match.reason,
      })
      continue
    }

    if (match.status === 'unmatched') {
      eventsUnmatched += 1
      unmatchedDetails.push({
        eventId: event.id,
        name: event.name,
        externalId: event.externalId,
        track: event.track,
        trackConfig: event.trackConfig,
        reason: match.reason,
      })
      continue
    }

    eventsMatched += 1
    if (event.externalId !== null) {
      syncedMatched += 1
    } else {
      manualMatched += 1
    }
    if (match.matchType === 'exact_track_and_config') {
      exactConfigMatches += 1
    } else if (match.matchType === 'embedded_track_and_config') {
      embeddedConfigMatches += 1
    } else {
      unambiguousTrackOnlyMatches += 1
    }

    if (event.iracingTrackId === match.trackId) {
      eventsUnchanged += 1
      continue
    }

    const ids = eventIdsToUpdateByTrackId.get(match.trackId) ?? []
    ids.push(event.id)
    eventIdsToUpdateByTrackId.set(match.trackId, ids)
  }

  if (ambiguousDetails.length > 0) {
    logger.warn(
      {
        dryRun,
        count: ambiguousDetails.length,
        skippedAmbiguous: ambiguousDetails,
      },
      `${dryRun ? '[DRY RUN] ' : ''}Skipped events with ambiguous track catalog matches`
    )
  }

  if (unmatchedDetails.length > 0) {
    logger.info(
      {
        dryRun,
        count: unmatchedDetails.length,
        unmatched: unmatchedDetails,
      },
      `${dryRun ? '[DRY RUN] ' : ''}Events without a matching iRacing catalog track`
    )
  }

  let eventsUpdated = 0
  for (const [trackId, ids] of eventIdsToUpdateByTrackId.entries()) {
    if (dryRun) {
      eventsUpdated += ids.length
      logger.info(
        { iracingTrackId: trackId, eventCount: ids.length, dryRun: true },
        `[DRY RUN] Would set iracingTrackId=${trackId} on ${ids.length} event(s)`
      )
    } else {
      for (let offset = 0; offset < ids.length; offset += UPDATE_BATCH_SIZE) {
        const batch = ids.slice(offset, offset + UPDATE_BATCH_SIZE)
        const updateRes = await db.event.updateMany({
          where: {
            id: { in: batch },
            ...(force ? {} : { iracingTrackId: null }),
          },
          data: { iracingTrackId: trackId },
        })
        eventsUpdated += updateRes.count
      }
    }
  }

  return {
    success: true,
    dryRun,
    force,
    syncedOnly,
    candidatesChecked: candidates.length,
    catalogTracksLoaded: catalogIndex.validEntriesCount,
    apiCallsMade: 1,
    eventsMatched,
    syncedMatched,
    manualMatched,
    exactConfigMatches,
    unambiguousTrackOnlyMatches,
    embeddedConfigMatches,
    eventsUpdated,
    eventsUnchanged,
    eventsSkippedAmbiguous,
    eventsUnmatched,
    ambiguousDetails,
    unmatchedDetails,
    durationMs: Math.round(performance.now() - startedAt),
  }
}

export interface RunEventTrackIdBackfillDependencies {
  backfillFn?: (options?: EventTrackIdBackfillOptions) => Promise<EventTrackIdBackfillResult>
}

export async function runEventTrackIdBackfill(
  argv: readonly string[],
  deps?: RunEventTrackIdBackfillDependencies
): Promise<number> {
  const parsed = parseEventTrackIdBackfillArgs(argv)

  if (parsed.help) {
    logger.info(BACKFILL_USAGE)
    return 0
  }

  const backfillFn = deps?.backfillFn ?? backfillEventTrackIds

  logger.info(
    {
      dryRun: parsed.dryRun,
      force: parsed.force,
      syncedOnly: parsed.syncedOnly,
    },
    parsed.dryRun
      ? '[DRY RUN] Starting Event.iracingTrackId backfill (pass --apply to write changes)'
      : 'Starting Event.iracingTrackId backfill'
  )

  const result = await backfillFn({
    dryRun: parsed.dryRun,
    force: parsed.force,
    syncedOnly: parsed.syncedOnly,
  })

  if (!result.success) {
    logger.error({ error: result.error }, 'Event.iracingTrackId backfill failed')
    return 1
  }

  logger.info(
    {
      dryRun: result.dryRun,
      force: result.force,
      syncedOnly: result.syncedOnly,
      candidatesChecked: result.candidatesChecked,
      catalogTracksLoaded: result.catalogTracksLoaded,
      apiCallsMade: result.apiCallsMade,
      eventsMatched: result.eventsMatched,
      syncedMatched: result.syncedMatched,
      manualMatched: result.manualMatched,
      exactConfigMatches: result.exactConfigMatches,
      unambiguousTrackOnlyMatches: result.unambiguousTrackOnlyMatches,
      embeddedConfigMatches: result.embeddedConfigMatches,
      eventsUpdated: result.eventsUpdated,
      eventsUnchanged: result.eventsUnchanged,
      eventsSkippedAmbiguous: result.eventsSkippedAmbiguous,
      eventsUnmatched: result.eventsUnmatched,
      durationMs: result.durationMs,
    },
    `${result.dryRun ? '[DRY RUN] ' : ''}Event.iracingTrackId backfill complete`
  )

  return 0
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) {
  loadDotenv()
  void (async () => {
    const argv = process.argv.slice(2)
    let parsed: EventTrackIdBackfillCliOptions
    try {
      parsed = parseEventTrackIdBackfillArgs(argv)
    } catch (error) {
      logger.error({ err: error }, 'Invalid CLI arguments for Event.iracingTrackId backfill')
      process.exit(1)
    }

    if (parsed.help) {
      logger.info(BACKFILL_USAGE)
      process.exit(0)
    }

    const { default: prisma } = await import('../lib/prisma')
    const db = await createDefaultEventTrackIdBackfillDb(prisma)
    let exitCode = 1
    try {
      exitCode = await runEventTrackIdBackfill(argv, {
        backfillFn: (opts) =>
          backfillEventTrackIds({
            ...opts,
            db,
          }),
      })
    } catch (error) {
      logger.error({ err: error }, 'Event track ID backfill script crashed')
      exitCode = 1
    } finally {
      await prisma.$disconnect()
    }
    process.exit(exitCode)
  })()
}
