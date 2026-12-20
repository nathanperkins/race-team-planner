import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { createLogger } from '../lib/logger'
import {
  fetchSeasonsSportingRulesets,
  type FetchSeasonsSportingRulesetsOptions,
} from '../lib/iracing'
import { getIracingSeasonOption } from '../lib/results-timeframe-utils'

const logger = createLogger('backfill-event-rulesets')

export const DEFAULT_BACKFILL_PACE_MS = 500
export const UPDATE_BATCH_SIZE = 500
const MIN_IRACING_SEASON_YEAR = 2008
const MAX_IRACING_SEASON_YEAR = 2100
const MAX_PG_INT32 = 2_147_483_647
const EXTERNAL_ID_PATTERN = /^ir_([0-9]{1,10})_([0-9]{1,10})_w[0-9]+$/

export interface EventRulesetBackfillCliOptions {
  dryRun: boolean
  overwrite: boolean
  paceMs: number
  help: boolean
}

export interface EventRulesetCandidate {
  id: string
  name: string
  externalId: string | null
  seasonId: number | null
  startTime: Date
  sportingRuleset: string | null
}

export interface EventRulesetBackfillDb {
  event: {
    findMany: (args: {
      where: { externalId: { not: null }; sportingRuleset?: null }
      select: {
        id: true
        name: true
        externalId: true
        seasonId: true
        startTime: true
        sportingRuleset: true
      }
      orderBy: { startTime: 'desc' }
    }) => Promise<EventRulesetCandidate[]>
    updateMany: (args: {
      where: { id: { in: string[] }; sportingRuleset?: null }
      data: { sportingRuleset: string }
    }) => Promise<{ count: number }>
  }
}

export interface EventRulesetBackfillOptions {
  dryRun?: boolean
  overwrite?: boolean
  paceDelayMs?: number
  db?: EventRulesetBackfillDb
  fetchSeasonsFn?: (
    options?: FetchSeasonsSportingRulesetsOptions
  ) => Promise<Map<number, string | null>>
  sleepFn?: (ms: number) => Promise<void>
}

export interface EventRulesetBackfillResult {
  success: boolean
  dryRun: boolean
  overwrite: boolean
  candidatesChecked: number
  eventsWithSeasonId: number
  eventsWithoutSeasonId: number
  uniqueSeasonsTargeted: number
  seasonsResolved: number
  seasonsUnresolved: number
  apiCallsMade: number
  quartersFetched: string[]
  eventsMatched: number
  eventsUpdated: number
  eventsUnchanged: number
  eventsUnmatched: number
  rulesetsByCode: Record<string, number>
  errorsCount: number
  durationMs: number
  error?: string
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Parses a positive 32-bit `seasonId` from a synced iRacing event's `externalId`
 * (`ir_<seriesId>_<seasonId>_w<week>`). Returns `null` for custom/seed/invalid IDs.
 */
export function parseSeasonIdFromExternalId(externalId: string | null | undefined): number | null {
  if (typeof externalId !== 'string') return null
  const match = EXTERNAL_ID_PATTERN.exec(externalId.trim())
  if (!match) return null
  const seriesId = Number.parseInt(match[1], 10)
  const seasonId = Number.parseInt(match[2], 10)
  if (
    !Number.isSafeInteger(seriesId) ||
    seriesId < 1 ||
    seriesId > MAX_PG_INT32 ||
    !Number.isSafeInteger(seasonId) ||
    seasonId < 1 ||
    seasonId > MAX_PG_INT32
  ) {
    return null
  }
  return seasonId
}

/**
 * Resolves the authoritative iRacing `seasonId` for a synced event from its stored
 * `seasonId` column, falling back to parsing `externalId`.
 */
export function resolveEventSeasonId(event: {
  seasonId?: number | null
  externalId?: string | null
}): number | null {
  if (
    typeof event.seasonId === 'number' &&
    Number.isSafeInteger(event.seasonId) &&
    event.seasonId >= 1 &&
    event.seasonId <= MAX_PG_INT32
  ) {
    return event.seasonId
  }
  return parseSeasonIdFromExternalId(event.externalId)
}

/**
 * Maps an event's start timestamp to its iRacing `(seasonYear, seasonQuarter)`.
 */
export function deriveCandidateSeasonQuarter(startTime: Date): {
  seasonYear: number
  seasonQuarter: number
} {
  const option = getIracingSeasonOption(startTime)
  return { seasonYear: option.year, seasonQuarter: option.quarter }
}

export function parseEventRulesetBackfillArgs(
  argv: readonly string[]
): EventRulesetBackfillCliOptions {
  const options: EventRulesetBackfillCliOptions = {
    dryRun: false,
    overwrite: false,
    paceMs: DEFAULT_BACKFILL_PACE_MS,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--overwrite') {
      options.overwrite = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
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

  return options
}

function formatQuarterKey(seasonYear: number, seasonQuarter: number): string {
  return `${seasonYear}Q${seasonQuarter}`
}

function parseQuarterKey(key: string): { seasonYear: number; seasonQuarter: number } {
  const [yearStr, quarterStr] = key.split('Q')
  return {
    seasonYear: Number.parseInt(yearStr, 10),
    seasonQuarter: Number.parseInt(quarterStr, 10),
  }
}

function sortQuarterKeysDesc(keys: Iterable<string>): string[] {
  return Array.from(keys).sort((a, b) => {
    const pa = parseQuarterKey(a)
    const pb = parseQuarterKey(b)
    return pb.seasonYear - pa.seasonYear || pb.seasonQuarter - pa.seasonQuarter
  })
}

/**
 * Authoritatively backfills `Event.sportingRuleset` on past synced iRacing events
 * using `/data/series/seasons` (active seasons + historical `?season_year=YYYY&season_quarter=Q`).
 *
 * Safety invariants:
 * - Never sends Discord notifications.
 * - Only updates events whose `seasonId` explicitly matches a season returned by
 *   `/data/series/seasons` with a valid non-null ruleset (`'IMSA'`, `'NEC'`, `'NONE'`, etc.).
 * - Never defaults unmatched events or unparseable API values to `'NONE'`.
 */
async function createDefaultEventRulesetBackfillDb(): Promise<EventRulesetBackfillDb> {
  const { default: prisma } = await import('../lib/prisma')
  return {
    event: {
      findMany: (args) => prisma.event.findMany(args),
      updateMany: (args) => prisma.event.updateMany(args),
    },
  }
}

export async function backfillEventSportingRulesets(
  options?: EventRulesetBackfillOptions
): Promise<EventRulesetBackfillResult> {
  const startedAt = performance.now()
  const dryRun = options?.dryRun ?? false
  const overwrite = options?.overwrite ?? false
  const paceDelayMs = Math.max(0, Math.floor(options?.paceDelayMs ?? DEFAULT_BACKFILL_PACE_MS))
  const db: EventRulesetBackfillDb = options?.db ?? (await createDefaultEventRulesetBackfillDb())
  const fetchSeasons = options?.fetchSeasonsFn ?? fetchSeasonsSportingRulesets
  const sleep = options?.sleepFn ?? defaultSleep

  const candidates = await db.event.findMany({
    where: {
      externalId: { not: null },
      ...(overwrite ? {} : { sportingRuleset: null }),
    },
    select: {
      id: true,
      name: true,
      externalId: true,
      seasonId: true,
      startTime: true,
      sportingRuleset: true,
    },
    orderBy: { startTime: 'desc' },
  })

  const resolvableEvents: Array<EventRulesetCandidate & { resolvedSeasonId: number }> = []
  let eventsWithoutSeasonId = 0

  for (const event of candidates) {
    const resolvedSeasonId = resolveEventSeasonId(event)
    if (resolvedSeasonId === null) {
      eventsWithoutSeasonId += 1
      continue
    }
    resolvableEvents.push({ ...event, resolvedSeasonId })
  }

  const baseResult: EventRulesetBackfillResult = {
    success: true,
    dryRun,
    overwrite,
    candidatesChecked: candidates.length,
    eventsWithSeasonId: resolvableEvents.length,
    eventsWithoutSeasonId,
    uniqueSeasonsTargeted: 0,
    seasonsResolved: 0,
    seasonsUnresolved: 0,
    apiCallsMade: 0,
    quartersFetched: [],
    eventsMatched: 0,
    eventsUpdated: 0,
    eventsUnchanged: 0,
    eventsUnmatched: 0,
    rulesetsByCode: {},
    errorsCount: 0,
    durationMs: 0,
  }

  if (resolvableEvents.length === 0) {
    return {
      ...baseResult,
      durationMs: Math.round(performance.now() - startedAt),
    }
  }

  const unresolvedSeasonIds = new Set<number>()
  const primaryQuarterKeysBySeason = new Map<number, Set<string>>()
  const relevantYearsBySeason = new Map<number, Set<number>>()
  const extraFallbackQuarterKeysBySeason = new Map<number, Set<string>>()

  const isSupportedSeasonYear = (year: number): boolean =>
    Number.isSafeInteger(year) && year >= MIN_IRACING_SEASON_YEAR && year <= MAX_IRACING_SEASON_YEAR

  for (const event of resolvableEvents) {
    const sid = event.resolvedSeasonId
    unresolvedSeasonIds.add(sid)

    if (!(event.startTime instanceof Date) || Number.isNaN(event.startTime.getTime())) {
      logger.warn(
        { eventId: event.id, seasonId: sid },
        'Skipping historical quarter derivation for event with invalid startTime'
      )
      continue
    }

    const derived = deriveCandidateSeasonQuarter(event.startTime)
    const utcYear = event.startTime.getUTCFullYear()

    if (isSupportedSeasonYear(derived.seasonYear)) {
      const primaryKey = formatQuarterKey(derived.seasonYear, derived.seasonQuarter)
      const qSet = primaryQuarterKeysBySeason.get(sid) ?? new Set<string>()
      qSet.add(primaryKey)
      primaryQuarterKeysBySeason.set(sid, qSet)

      const ySet = relevantYearsBySeason.get(sid) ?? new Set<number>()
      ySet.add(derived.seasonYear)
      relevantYearsBySeason.set(sid, ySet)
    }

    if (isSupportedSeasonYear(utcYear)) {
      const ySet = relevantYearsBySeason.get(sid) ?? new Set<number>()
      ySet.add(utcYear)
      relevantYearsBySeason.set(sid, ySet)

      // Early-to-mid December races can belong to next year's Season 1 (e.g. 2024-12-12 -> 2025Q1)
      if (
        event.startTime.getUTCMonth() === 11 &&
        derived.seasonYear === utcYear &&
        isSupportedSeasonYear(utcYear + 1)
      ) {
        const extraSet = extraFallbackQuarterKeysBySeason.get(sid) ?? new Set<string>()
        extraSet.add(formatQuarterKey(utcYear + 1, 1))
        extraFallbackQuarterKeysBySeason.set(sid, extraSet)
      }
    }
  }

  const uniqueSeasonsTargeted = unresolvedSeasonIds.size
  const resolvedRulesetBySeasonId = new Map<number, string | null>()
  const fetchedQuarterKeys = new Set<string>()
  const quartersFetched: string[] = []
  let apiCallsMade = 0
  let errorsCount = 0

  const countResolvedValidSeasons = (): number => {
    let count = 0
    for (const value of resolvedRulesetBySeasonId.values()) {
      if (value !== null) count += 1
    }
    return count
  }

  const applySeasonMap = (seasonMap: Map<number, string | null>) => {
    for (const sid of Array.from(unresolvedSeasonIds)) {
      if (seasonMap.has(sid)) {
        resolvedRulesetBySeasonId.set(sid, seasonMap.get(sid) ?? null)
        unresolvedSeasonIds.delete(sid)
      }
    }
  }

  // Pass 1: Active seasons (/data/series/seasons). Abort early if credentials/auth fail.
  try {
    apiCallsMade += 1
    const activeSeasons = await fetchSeasons()
    applySeasonMap(activeSeasons)
    logger.info(
      {
        seasonsReturned: activeSeasons.size,
        resolvedAfterActive: countResolvedValidSeasons(),
        remainingUnresolved: unresolvedSeasonIds.size,
      },
      'Fetched active iRacing seasons'
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error({ err: error }, 'Failed to fetch active iRacing seasons')
    return {
      ...baseResult,
      success: false,
      uniqueSeasonsTargeted,
      seasonsUnresolved: unresolvedSeasonIds.size,
      apiCallsMade,
      errorsCount: 1,
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    }
  }

  const fetchHistoricalQuarter = async (seasonYear: number, seasonQuarter: number) => {
    const key = formatQuarterKey(seasonYear, seasonQuarter)
    if (fetchedQuarterKeys.has(key)) return
    fetchedQuarterKeys.add(key)

    if (paceDelayMs > 0 && apiCallsMade > 0) {
      await sleep(paceDelayMs)
    }

    apiCallsMade += 1
    quartersFetched.push(key)

    try {
      const seasonMap = await fetchSeasons({ seasonYear, seasonQuarter })
      const resolvedBefore = countResolvedValidSeasons()
      applySeasonMap(seasonMap)
      const newlyResolved = countResolvedValidSeasons() - resolvedBefore
      logger.info(
        {
          quarter: key,
          seasonsReturned: seasonMap.size,
          newlyResolved,
          remainingUnresolved: unresolvedSeasonIds.size,
        },
        `Fetched historical iRacing seasons for ${key}`
      )
    } catch (error) {
      errorsCount += 1
      logger.error(
        { err: error, seasonYear, seasonQuarter },
        `Failed to fetch historical iRacing seasons for ${key}`
      )
    }
  }

  // Pass 2: Exact derived (seasonYear, seasonQuarter) pairs for unresolved seasons (newest-first)
  if (unresolvedSeasonIds.size > 0) {
    const exactQuarterKeys = new Set<string>()
    for (const sid of unresolvedSeasonIds) {
      const keys = primaryQuarterKeysBySeason.get(sid)
      if (keys) {
        for (const k of keys) exactQuarterKeys.add(k)
      }
    }

    for (const key of sortQuarterKeysDesc(exactQuarterKeys)) {
      if (unresolvedSeasonIds.size === 0) break
      const stillNeeded = Array.from(unresolvedSeasonIds).some((sid) =>
        primaryQuarterKeysBySeason.get(sid)?.has(key)
      )
      if (!stillNeeded) continue
      const { seasonYear, seasonQuarter } = parseQuarterKey(key)
      await fetchHistoricalQuarter(seasonYear, seasonQuarter)
    }
  }

  // Pass 3: Remaining quarters (1..4) of years that still have unresolved seasons
  // plus targeted (year + 1)Q1 for December boundary dates (handles annual series
  // such as NEC/Creventic registered under an earlier quarter, and early-Dec S1 starts)
  if (unresolvedSeasonIds.size > 0) {
    const fallbackQuarterKeys = new Set<string>()
    for (const sid of unresolvedSeasonIds) {
      const years = relevantYearsBySeason.get(sid)
      if (years) {
        for (const year of years) {
          for (let quarter = 1; quarter <= 4; quarter += 1) {
            const key = formatQuarterKey(year, quarter)
            if (!fetchedQuarterKeys.has(key)) {
              fallbackQuarterKeys.add(key)
            }
          }
        }
      }
      const extraKeys = extraFallbackQuarterKeysBySeason.get(sid)
      if (extraKeys) {
        for (const key of extraKeys) {
          if (!fetchedQuarterKeys.has(key)) {
            fallbackQuarterKeys.add(key)
          }
        }
      }
    }

    for (const key of sortQuarterKeysDesc(fallbackQuarterKeys)) {
      if (unresolvedSeasonIds.size === 0) break
      const { seasonYear, seasonQuarter } = parseQuarterKey(key)
      const quarterStillNeeded = Array.from(unresolvedSeasonIds).some(
        (sid) =>
          relevantYearsBySeason.get(sid)?.has(seasonYear) ||
          extraFallbackQuarterKeysBySeason.get(sid)?.has(key)
      )
      if (!quarterStillNeeded) continue
      await fetchHistoricalQuarter(seasonYear, seasonQuarter)
    }
  }

  // Group matched events by ruleset code for batched, race-safe updates
  const rulesetsByCode: Record<string, number> = {}
  const eventIdsToUpdateByCode = new Map<string, string[]>()
  const notableMatches: Array<{
    eventId: string
    name: string
    seasonId: number
    sportingRuleset: string
  }> = []
  let eventsMatched = 0
  let eventsUnchanged = 0
  let eventsUnmatched = 0

  for (const event of resolvableEvents) {
    if (!resolvedRulesetBySeasonId.has(event.resolvedSeasonId)) {
      eventsUnmatched += 1
      continue
    }

    const resolvedCode = resolvedRulesetBySeasonId.get(event.resolvedSeasonId) ?? null
    if (!resolvedCode) {
      // Unparseable car_ruleset value returned by iRacing: fail closed (leave untouched)
      eventsUnmatched += 1
      continue
    }

    eventsMatched += 1
    rulesetsByCode[resolvedCode] = (rulesetsByCode[resolvedCode] ?? 0) + 1

    if (event.sportingRuleset === resolvedCode) {
      eventsUnchanged += 1
      continue
    }

    const ids = eventIdsToUpdateByCode.get(resolvedCode) ?? []
    ids.push(event.id)
    eventIdsToUpdateByCode.set(resolvedCode, ids)

    if (resolvedCode !== 'NONE') {
      notableMatches.push({
        eventId: event.id,
        name: event.name,
        seasonId: event.resolvedSeasonId,
        sportingRuleset: resolvedCode,
      })
    }
  }

  if (notableMatches.length > 0) {
    logger.info(
      {
        dryRun,
        count: notableMatches.length,
        matches: notableMatches,
      },
      `${dryRun ? '[DRY RUN] ' : ''}Matched non-default series sporting rulesets`
    )
  }

  let eventsUpdated = 0
  for (const [code, ids] of eventIdsToUpdateByCode.entries()) {
    if (dryRun) {
      eventsUpdated += ids.length
      logger.info(
        { sportingRuleset: code, eventCount: ids.length, dryRun: true },
        `[DRY RUN] Would set sportingRuleset=${code} on ${ids.length} event(s)`
      )
    } else {
      for (let offset = 0; offset < ids.length; offset += UPDATE_BATCH_SIZE) {
        const batch = ids.slice(offset, offset + UPDATE_BATCH_SIZE)
        const updateRes = await db.event.updateMany({
          where: {
            id: { in: batch },
            ...(overwrite ? {} : { sportingRuleset: null }),
          },
          data: { sportingRuleset: code },
        })
        eventsUpdated += updateRes.count
      }
    }
  }

  const seasonsResolved = countResolvedValidSeasons()

  return {
    success: true,
    dryRun,
    overwrite,
    candidatesChecked: candidates.length,
    eventsWithSeasonId: resolvableEvents.length,
    eventsWithoutSeasonId,
    uniqueSeasonsTargeted,
    seasonsResolved,
    seasonsUnresolved: uniqueSeasonsTargeted - seasonsResolved,
    apiCallsMade,
    quartersFetched,
    eventsMatched,
    eventsUpdated,
    eventsUnchanged,
    eventsUnmatched,
    rulesetsByCode,
    errorsCount,
    durationMs: Math.round(performance.now() - startedAt),
  }
}

export interface RunEventRulesetBackfillDependencies {
  backfillFn?: (options?: EventRulesetBackfillOptions) => Promise<EventRulesetBackfillResult>
}

export async function runEventRulesetBackfill(
  argv: readonly string[],
  deps?: RunEventRulesetBackfillDependencies
): Promise<number> {
  const parsed = parseEventRulesetBackfillArgs(argv)

  if (parsed.help) {
    logger.info(
      'Usage: npx tsx scripts/backfill-event-rulesets.ts [--dry-run] [--overwrite] [--pace-ms=500]'
    )
    return 0
  }

  const backfillFn = deps?.backfillFn ?? backfillEventSportingRulesets

  logger.info(
    {
      dryRun: parsed.dryRun,
      overwrite: parsed.overwrite,
      paceMs: parsed.paceMs,
    },
    parsed.dryRun
      ? '[DRY RUN] Starting historical Event.sportingRuleset backfill'
      : 'Starting historical Event.sportingRuleset backfill'
  )

  const result = await backfillFn({
    dryRun: parsed.dryRun,
    overwrite: parsed.overwrite,
    paceDelayMs: parsed.paceMs,
  })

  if (!result.success) {
    logger.error({ error: result.error }, 'Historical Event.sportingRuleset backfill failed')
    return 1
  }

  logger.info(
    {
      dryRun: result.dryRun,
      overwrite: result.overwrite,
      candidatesChecked: result.candidatesChecked,
      eventsWithSeasonId: result.eventsWithSeasonId,
      eventsWithoutSeasonId: result.eventsWithoutSeasonId,
      uniqueSeasonsTargeted: result.uniqueSeasonsTargeted,
      seasonsResolved: result.seasonsResolved,
      seasonsUnresolved: result.seasonsUnresolved,
      apiCallsMade: result.apiCallsMade,
      quartersFetched: result.quartersFetched,
      eventsMatched: result.eventsMatched,
      eventsUpdated: result.eventsUpdated,
      eventsUnchanged: result.eventsUnchanged,
      eventsUnmatched: result.eventsUnmatched,
      rulesetsByCode: result.rulesetsByCode,
      errorsCount: result.errorsCount,
      durationMs: result.durationMs,
    },
    `${result.dryRun ? '[DRY RUN] ' : ''}Historical Event.sportingRuleset backfill complete`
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
      const exitCode = await runEventRulesetBackfill(process.argv.slice(2))
      await prisma.$disconnect()
      process.exit(exitCode)
    } catch (error) {
      logger.error({ err: error }, 'Event ruleset backfill script crashed')
      await prisma.$disconnect()
      process.exit(1)
    }
  })()
}
