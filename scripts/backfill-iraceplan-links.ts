import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { createLogger } from '../lib/logger'
import {
  backfillHistoricalIRacePlanLinks,
  type BackfillHistoricalIRacePlanOptions,
  type BackfillHistoricalIRacePlanResult,
} from '../lib/services/iraceplan-sync-service'

const logger = createLogger('backfill-iraceplan-links')

export const DEFAULT_BACKFILL_PACE_MS = 250

export interface IRacePlanBackfillCliOptions {
  dryRun: boolean
  paceMs: number
  help: boolean
}

export function parseIRacePlanBackfillArgs(argv: readonly string[]): IRacePlanBackfillCliOptions {
  let seenDryRun = false
  let seenApply = false
  let paceMs = DEFAULT_BACKFILL_PACE_MS
  let help = false

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true
      continue
    }
    if (arg === '--dry-run') {
      seenDryRun = true
      continue
    }
    if (arg === '--apply') {
      seenApply = true
      continue
    }
    if (arg.startsWith('--pace-ms=')) {
      const raw = arg.slice('--pace-ms='.length).trim()
      if (!/^\d+$/.test(raw)) {
        throw new Error(`Invalid --pace-ms value: "${raw}". Expected a non-negative integer.`)
      }
      paceMs = Number.parseInt(raw, 10)
      continue
    }
    throw new Error(`Unknown argument: "${arg}". Run with --help for usage.`)
  }

  if (seenDryRun && seenApply) {
    throw new Error('Cannot pass both --dry-run and --apply at the same time.')
  }

  return {
    dryRun: !seenApply,
    paceMs,
    help,
  }
}

export interface RunIRacePlanBackfillDependencies {
  backfillFn?: (
    options?: BackfillHistoricalIRacePlanOptions
  ) => Promise<BackfillHistoricalIRacePlanResult>
}

export async function runIRacePlanBackfill(
  argv: readonly string[],
  deps?: RunIRacePlanBackfillDependencies
): Promise<number> {
  const parsed = parseIRacePlanBackfillArgs(argv)

  if (parsed.help) {
    logger.info(
      'Usage: npx tsx scripts/backfill-iraceplan-links.ts [--dry-run | --apply] [--pace-ms=250]'
    )
    return 0
  }

  const backfillFn = deps?.backfillFn ?? backfillHistoricalIRacePlanLinks

  logger.info(
    { dryRun: parsed.dryRun, paceMs: parsed.paceMs },
    parsed.dryRun
      ? '[DRY RUN] Starting one-time historical iRacePlan strategy link backfill'
      : 'Starting one-time historical iRacePlan strategy link backfill'
  )

  const result = await backfillFn({
    dryRun: parsed.dryRun,
    paceDelayMs: parsed.paceMs,
  })

  if (!result.success) {
    logger.error({ error: result.error }, 'Historical iRacePlan backfill failed')
    return 1
  }

  logger.info(
    {
      dryRun: result.dryRun,
      candidatesChecked: result.candidatesChecked,
      skippedAlreadyLinked: result.skippedAlreadyLinked,
      matchedWithStrategies: result.matchedWithStrategies,
      skippedEmptyShell: result.skippedEmptyShell,
      skippedAmbiguous: result.skippedAmbiguous,
      updated: result.updatedCount,
      plannedLinks: result.plannedLinks,
    },
    `${result.dryRun ? '[DRY RUN] ' : ''}Historical iRacePlan strategy link backfill complete`
  )

  return 0
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) {
  loadDotenv()
  void (async () => {
    const { default: prisma } = await import('../lib/prisma')
    try {
      const exitCode = await runIRacePlanBackfill(process.argv.slice(2))
      await prisma.$disconnect()
      process.exit(exitCode)
    } catch (error) {
      logger.error({ err: error }, 'Historical iRacePlan backfill script crashed')
      await prisma.$disconnect()
      process.exit(1)
    }
  })()
}
