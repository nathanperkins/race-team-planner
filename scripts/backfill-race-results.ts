import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { RaceResultSource, ResultsSyncStatus } from '../lib/generated/prisma/enums'
import { createLogger } from '../lib/logger'
import type {
  BackfillSplitCountsOptions,
  BackfillSplitCountsResult,
  RaceResultsSyncResult,
  ReconcileExistingOptions,
  ReconcileExistingResult,
  RunRaceResultsSyncOptions,
} from '../lib/services/results-sync-service'

const logger = createLogger('backfill-race-results')

export const DEFAULT_BACKFILL_PACE_MS = 500
const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface BackfillCliOptions {
  dryRun: boolean
  since?: Date
  until?: Date
  includeExhausted: boolean
  includeComplete: boolean
  reconcileExisting: boolean
  backfillSplits: boolean
  paceMs: number
  help: boolean
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export function parseIsoDateOnlyUtc(value: string, flagName = '--since'): Date {
  const match = DATE_ONLY_PATTERN.exec(value)
  if (!match) {
    throw new Error(`Invalid ${flagName} date "${value}". Expected YYYY-MM-DD format.`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date for ${flagName}: "${value}".`)
  }
  return parsed
}

export function parseIsoDateEndOfDayUtc(value: string, flagName = '--until'): Date {
  const startOfDay = parseIsoDateOnlyUtc(value, flagName)
  return new Date(startOfDay.getTime() + MS_PER_DAY - 1)
}

export function parseBackfillArgs(argv: readonly string[]): BackfillCliOptions {
  const options: BackfillCliOptions = {
    dryRun: false,
    includeExhausted: false,
    includeComplete: false,
    reconcileExisting: false,
    backfillSplits: false,
    paceMs: DEFAULT_BACKFILL_PACE_MS,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--include-exhausted') {
      options.includeExhausted = true
    } else if (arg === '--include-complete') {
      options.includeComplete = true
    } else if (arg === '--reconcile-existing') {
      options.reconcileExisting = true
    } else if (arg === '--backfill-splits') {
      options.backfillSplits = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg.startsWith('--since=')) {
      options.since = parseIsoDateOnlyUtc(arg.slice('--since='.length), '--since')
    } else if (arg === '--since') {
      const next = argv[i + 1]
      if (!next) {
        throw new Error('Missing value for --since. Expected YYYY-MM-DD.')
      }
      options.since = parseIsoDateOnlyUtc(next, '--since')
      i += 1
    } else if (arg.startsWith('--until=')) {
      options.until = parseIsoDateEndOfDayUtc(arg.slice('--until='.length), '--until')
    } else if (arg === '--until') {
      const next = argv[i + 1]
      if (!next) {
        throw new Error('Missing value for --until. Expected YYYY-MM-DD.')
      }
      options.until = parseIsoDateEndOfDayUtc(next, '--until')
      i += 1
    } else if (arg.startsWith('--pace-ms=')) {
      const raw = arg.slice('--pace-ms='.length)
      if (!/^\d+$/.test(raw)) {
        throw new Error(`Invalid --pace-ms value "${raw}". Expected a non-negative integer.`)
      }
      options.paceMs = Number.parseInt(raw, 10)
    } else if (arg === '--pace-ms') {
      const next = argv[i + 1]
      if (!next || !/^\d+$/.test(next)) {
        throw new Error('Invalid or missing value for --pace-ms. Expected a non-negative integer.')
      }
      options.paceMs = Number.parseInt(next, 10)
      i += 1
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }

  if (options.since && options.until && options.since.getTime() > options.until.getTime()) {
    throw new Error(
      `Invalid date range: --since (${options.since.toISOString().slice(0, 10)}) must be on or before --until (${options.until.toISOString().slice(0, 10)}).`
    )
  }

  if (
    options.reconcileExisting &&
    (options.includeExhausted || options.includeComplete || options.backfillSplits)
  ) {
    throw new Error(
      '--reconcile-existing performs zero-API local database reconciliation only and cannot be combined with --backfill-splits, --include-exhausted, or --include-complete'
    )
  }

  if (options.backfillSplits && (options.includeExhausted || options.includeComplete)) {
    throw new Error(
      '--backfill-splits backfills missing split counts on existing trophy RaceResult rows only and cannot be combined with --include-exhausted or --include-complete'
    )
  }

  return options
}

export interface RunBackfillDependencies {
  syncFn?: (options?: RunRaceResultsSyncOptions) => Promise<RaceResultsSyncResult>
  reconcileFn?: (options?: ReconcileExistingOptions) => Promise<ReconcileExistingResult>
  backfillSplitsFn?: (options?: BackfillSplitCountsOptions) => Promise<BackfillSplitCountsResult>
}

export async function runBackfill(
  argv: readonly string[],
  deps?: RunBackfillDependencies
): Promise<number> {
  const parsed = parseBackfillArgs(argv)

  if (parsed.help) {
    logger.info(
      'Usage: npx tsx scripts/backfill-race-results.ts [--dry-run] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--include-exhausted] [--include-complete] [--reconcile-existing] [--backfill-splits] [--pace-ms=500]'
    )
    return 0
  }

  if (parsed.reconcileExisting) {
    const reconcileFn =
      deps?.reconcileFn ??
      (await import('../lib/services/results-sync-service')).reconcileExistingRaceResultsAndOutcomes

    logger.info(
      {
        dryRun: parsed.dryRun,
        since: parsed.since?.toISOString() ?? null,
        until: parsed.until?.toISOString() ?? null,
      },
      parsed.dryRun
        ? '[DRY RUN] Starting zero-API historical race results & outcomes reconciliation'
        : 'Starting zero-API historical race results & outcomes reconciliation'
    )

    const result = await reconcileFn({
      dryRun: parsed.dryRun,
      since: parsed.since,
      until: parsed.until,
    })

    if (!result.success) {
      logger.error(
        { error: result.error },
        'Historical race results & outcomes reconciliation failed'
      )
      return 1
    }

    logger.info(
      {
        dryRun: result.dryRun,
        driverLinksUpdated: result.driverLinksUpdated,
        resultsChecked: result.resultsChecked,
        resultsUpgraded: result.resultsUpgraded,
        resultsDowngraded: result.resultsDowngraded,
        resultsReclassified: result.resultsReclassified,
        racesChecked: result.racesChecked,
        outcomesUpdated: result.outcomesUpdated,
        outcomesByTarget: result.outcomesByTarget,
        durationMs: result.durationMs,
      },
      `${result.dryRun ? '[DRY RUN] ' : ''}Historical race results & outcomes reconciliation complete`
    )

    return 0
  }

  if (parsed.backfillSplits) {
    const backfillSplitsFn =
      deps?.backfillSplitsFn ??
      (await import('../lib/services/results-sync-service')).backfillMissingSplitCounts

    logger.info(
      {
        dryRun: parsed.dryRun,
        since: parsed.since?.toISOString() ?? null,
        until: parsed.until?.toISOString() ?? null,
        paceMs: parsed.paceMs,
      },
      parsed.dryRun
        ? '[DRY RUN] Starting targeted trophy splitCount backfill'
        : 'Starting targeted trophy splitCount backfill'
    )

    const result = await backfillSplitsFn({
      dryRun: parsed.dryRun,
      since: parsed.since,
      until: parsed.until,
      paceDelayMs: parsed.paceMs,
      skipRevalidate: true,
    })

    if (!result.success) {
      logger.error({ error: result.error }, 'Targeted trophy splitCount backfill failed')
      return 1
    }

    logger.info(
      {
        dryRun: result.dryRun,
        candidatesChecked: result.candidatesChecked,
        subsessionsQueued: result.subsessionsQueued,
        subsessionsFetched: result.subsessionsFetched,
        subsessionsUpdated: result.subsessionsUpdated,
        subsessionsUnavailable: result.subsessionsUnavailable,
        rowsUpdated: result.rowsUpdated,
        errorsCount: result.errorsCount,
        durationMs: result.durationMs,
      },
      `${result.dryRun ? '[DRY RUN] ' : ''}Targeted trophy splitCount backfill complete`
    )

    return result.errorsCount > 0 ? 1 : 0
  }

  const syncFn =
    deps?.syncFn ?? (await import('../lib/services/results-sync-service')).runRaceResultsSync

  const includeStatuses: ResultsSyncStatus[] = [ResultsSyncStatus.PENDING]
  if (parsed.includeExhausted) {
    includeStatuses.push(ResultsSyncStatus.EXHAUSTED)
  }
  if (parsed.includeComplete) {
    includeStatuses.push(ResultsSyncStatus.COMPLETE)
  }

  logger.info(
    {
      dryRun: parsed.dryRun,
      since: parsed.since?.toISOString() ?? null,
      until: parsed.until?.toISOString() ?? null,
      includeStatuses,
      paceMs: parsed.paceMs,
    },
    parsed.dryRun
      ? '[DRY RUN] Starting historical iRacing race results backfill'
      : 'Starting historical iRacing race results backfill'
  )

  const result = await syncFn({
    source: RaceResultSource.BACKFILL,
    lookbackHours: null,
    since: parsed.since,
    until: parsed.until,
    includeStatuses,
    dryRun: parsed.dryRun,
    paceDelayMs: parsed.paceMs,
    skipRevalidate: true,
  })

  if (!result.success) {
    logger.error({ error: result.error }, 'Historical iRacing race results backfill failed')
    return 1
  }

  logger.info(
    {
      dryRun: result.dryRun,
      skipped: result.skipped,
      racesChecked: result.racesChecked,
      racesCompleted: result.racesCompleted,
      racesExhausted: result.racesExhausted,
      subsessionsFetched: result.subsessionsFetched,
      resultsMatched: result.resultsMatched,
      resultsCreated: result.resultsCreated,
      resultsUpdated: result.resultsUpdated,
      errorsCount: result.errorsCount,
      durationMs: result.durationMs,
    },
    `${result.dryRun ? '[DRY RUN] ' : ''}Historical race results backfill complete`
  )

  return result.errorsCount > 0 ? 1 : 0
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) {
  loadDotenv()
  void (async () => {
    const { default: prisma } = await import('../lib/prisma')
    try {
      const exitCode = await runBackfill(process.argv.slice(2))
      await prisma.$disconnect()
      process.exit(exitCode)
    } catch (error) {
      logger.error({ err: error }, 'Backfill script crashed')
      await prisma.$disconnect()
      process.exit(1)
    }
  })()
}
