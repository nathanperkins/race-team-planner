import { getIracingSeasonInfo } from '@/lib/season-utils'

export type ResultsTimeframe = 'rolling' | 'all' | 'year' | 'season'

export type RollingWindowKey = '3m' | '6m' | '1y' | '2y'

export interface RollingWindowOption {
  key: RollingWindowKey
  label: string
  months: number
}

export interface ResultsSeasonOption {
  /** URL-friendly slug, e.g. "2026-S4" */
  key: string
  /** Human-readable label, e.g. "2026 S4" */
  label: string
  year: number
  quarter: number
}

export interface ResultsTimeframeRawSearchParams {
  timeframe?: string | string[]
  rolling?: string | string[]
  year?: string | string[]
  season?: string | string[]
}

export interface ResolvedResultsTimeframeFilter {
  timeframe: ResultsTimeframe
  selectedRollingWindow: RollingWindowKey
  rollingCutoff: Date | null
  selectedYear: number | null
  selectedSeason: ResultsSeasonOption | null
  periodLabel: string
  availableYears: number[]
  availableSeasons: ResultsSeasonOption[]
}

export interface TimestampedResultItem {
  startTime: Date | string
}

export type ResultsTimeframeMatchFilter = Pick<
  ResolvedResultsTimeframeFilter,
  'timeframe' | 'selectedYear' | 'selectedSeason'
> & {
  selectedRollingWindow?: RollingWindowKey
  rollingCutoff?: Date | null
}

export const DEFAULT_ROLLING_WINDOW: RollingWindowKey = '1y'

export const ROLLING_WINDOW_OPTIONS: readonly RollingWindowOption[] = [
  { key: '3m', label: 'Last 3 Months', months: 3 },
  { key: '6m', label: 'Last 6 Months', months: 6 },
  { key: '1y', label: 'Last 1 Year', months: 12 },
  { key: '2y', label: 'Last 2 Years', months: 24 },
] as const

const ROLLING_WINDOW_BY_KEY: Record<RollingWindowKey, RollingWindowOption> = {
  '3m': ROLLING_WINDOW_OPTIONS[0],
  '6m': ROLLING_WINDOW_OPTIONS[1],
  '1y': ROLLING_WINDOW_OPTIONS[2],
  '2y': ROLLING_WINDOW_OPTIONS[3],
}

const SEASON_ANCHOR_MS = Date.UTC(2024, 11, 17, 0, 0, 0) // 2024-12-17T00:00:00Z = 2025 S1
const ANCHOR_YEAR = 2025
const ANCHOR_QUARTER = 1
const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]
  return value
}

/**
 * Normalizes a rolling window query param (`3m`, `6m`, `1y`, `2y`) and rejects unknown values.
 */
export function normalizeRollingWindowParam(raw: string | undefined): RollingWindowKey | null {
  if (!raw) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === '3m' || normalized === '6m' || normalized === '1y' || normalized === '2y') {
    return normalized
  }
  return null
}

export function getRollingWindowOption(windowKey: RollingWindowKey): RollingWindowOption {
  return ROLLING_WINDOW_BY_KEY[windowKey]
}

/**
 * Subtracts a whole number of calendar months from a UTC timestamp, clamping end-of-month
 * dates safely (e.g., Mar 31 minus 1 month -> Feb 28/29; leap day Feb 29 minus 12 months -> Feb 28).
 */
export function subtractUtcMonths(reference: Date, months: number): Date {
  const safeRef = Number.isNaN(reference.getTime()) ? new Date() : reference
  const totalMonths = safeRef.getUTCFullYear() * 12 + safeRef.getUTCMonth() - months
  const targetYear = Math.floor(totalMonths / 12)
  const targetMonth = ((totalMonths % 12) + 12) % 12
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const clampedDay = Math.min(safeRef.getUTCDate(), daysInTargetMonth)

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      safeRef.getUTCHours(),
      safeRef.getUTCMinutes(),
      safeRef.getUTCSeconds(),
      safeRef.getUTCMilliseconds()
    )
  )
}

/**
 * Returns the inclusive UTC cutoff timestamp for a rolling lookback window relative to `now`.
 */
export function getRollingCutoffDate(
  windowKey: RollingWindowKey = DEFAULT_ROLLING_WINDOW,
  now: Date = new Date()
): Date {
  return subtractUtcMonths(now, getRollingWindowOption(windowKey).months)
}

/**
 * Maps any race start timestamp to an iRacing season option (`YYYY S#`).
 * Delegates on/after the 2025 S1 anchor to `getIracingSeasonInfo`, and extrapolates
 * backwards in 13-week seasons for pre-anchor historical imports so they never throw.
 */
export function getIracingSeasonOption(date: Date | string): ResultsSeasonOption {
  const parsed = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid race start timestamp')
  }

  let seasonYear: number
  let seasonQuarter: number

  if (parsed.getTime() >= SEASON_ANCHOR_MS) {
    const info = getIracingSeasonInfo(parsed)
    seasonYear = info.seasonYear
    seasonQuarter = info.seasonQuarter
  } else {
    const diff = parsed.getTime() - SEASON_ANCHOR_MS
    const totalWeeks = Math.floor(diff / MS_PER_WEEK)
    const totalSeasons = Math.floor(totalWeeks / 13)
    const zeroBasedQuarter = ANCHOR_QUARTER - 1 + totalSeasons
    seasonYear = ANCHOR_YEAR + Math.floor(zeroBasedQuarter / 4)
    seasonQuarter = (((zeroBasedQuarter % 4) + 4) % 4) + 1
  }

  return {
    key: `${seasonYear}-S${seasonQuarter}`,
    label: `${seasonYear} S${seasonQuarter}`,
    year: seasonYear,
    quarter: seasonQuarter,
  }
}

export function normalizeSeasonParam(raw: string | undefined): string | null {
  if (!raw) return null
  const match = raw.trim().match(/^(\d{4})[\s-]+S([1-4])$/i)
  if (!match) return null
  return `${match[1]}-S${match[2]}`
}

/**
 * Resolves timeframe filter state from raw URL search params and available timestamped items.
 * Defaults to `rolling` (`1y` — Last 1 Year) when `timeframe` is omitted or unrecognized.
 */
export function resolveResultsTimeframeFilter(
  items: readonly TimestampedResultItem[],
  rawParams: ResultsTimeframeRawSearchParams = {},
  now: Date = new Date()
): ResolvedResultsTimeframeFilter {
  const yearSet = new Set<number>()
  const seasonMap = new Map<string, ResultsSeasonOption>()

  for (const item of items) {
    const start = item.startTime instanceof Date ? item.startTime : new Date(item.startTime)
    if (Number.isNaN(start.getTime())) continue

    yearSet.add(start.getUTCFullYear())
    const seasonOption = getIracingSeasonOption(start)
    seasonMap.set(seasonOption.key, seasonOption)
  }

  const availableYears = Array.from(yearSet).sort((a, b) => b - a)
  const availableSeasons = Array.from(seasonMap.values()).sort(
    (a, b) => b.year - a.year || b.quarter - a.quarter
  )

  const rawTimeframe = firstParam(rawParams.timeframe)?.trim().toLowerCase()
  const timeframe: ResultsTimeframe =
    rawTimeframe === 'all' ||
    rawTimeframe === 'year' ||
    rawTimeframe === 'season' ||
    rawTimeframe === 'rolling'
      ? rawTimeframe
      : 'rolling'

  const selectedRollingWindow =
    normalizeRollingWindowParam(firstParam(rawParams.rolling)) ?? DEFAULT_ROLLING_WINDOW

  if (timeframe === 'all') {
    return {
      timeframe: 'all',
      selectedRollingWindow: DEFAULT_ROLLING_WINDOW,
      rollingCutoff: null,
      selectedYear: null,
      selectedSeason: null,
      periodLabel: 'All-Time',
      availableYears,
      availableSeasons,
    }
  }

  if (timeframe === 'year') {
    const rawYear = firstParam(rawParams.year)
    const parsedYear = rawYear && /^\d{4}$/.test(rawYear.trim()) ? Number(rawYear.trim()) : null
    const selectedYear =
      parsedYear !== null && availableYears.includes(parsedYear)
        ? parsedYear
        : (availableYears[0] ?? null)

    return {
      timeframe: 'year',
      selectedRollingWindow: DEFAULT_ROLLING_WINDOW,
      rollingCutoff: null,
      selectedYear,
      selectedSeason: null,
      periodLabel: selectedYear !== null ? String(selectedYear) : 'Year',
      availableYears,
      availableSeasons,
    }
  }

  if (timeframe === 'season') {
    const normalizedSeason = normalizeSeasonParam(firstParam(rawParams.season))
    const selectedSeason =
      (normalizedSeason
        ? availableSeasons.find((option) => option.key === normalizedSeason)
        : undefined) ??
      availableSeasons[0] ??
      null

    return {
      timeframe: 'season',
      selectedRollingWindow: DEFAULT_ROLLING_WINDOW,
      rollingCutoff: null,
      selectedYear: null,
      selectedSeason,
      periodLabel: selectedSeason ? selectedSeason.label : 'iRacing Season',
      availableYears,
      availableSeasons,
    }
  }

  const rollingOption = getRollingWindowOption(selectedRollingWindow)
  return {
    timeframe: 'rolling',
    selectedRollingWindow,
    rollingCutoff: getRollingCutoffDate(selectedRollingWindow, now),
    selectedYear: null,
    selectedSeason: null,
    periodLabel: rollingOption.label,
    availableYears,
    availableSeasons,
  }
}

/**
 * Checks whether a race start timestamp falls inside the resolved timeframe filter.
 */
export function matchesResultsTimeframe(
  startTime: Date | string,
  filter: ResultsTimeframeMatchFilter,
  now?: Date
): boolean {
  const start = startTime instanceof Date ? startTime : new Date(startTime)
  if (Number.isNaN(start.getTime())) return false

  if (filter.timeframe === 'all') {
    return true
  }

  if (filter.timeframe === 'rolling') {
    const windowKey = filter.selectedRollingWindow ?? DEFAULT_ROLLING_WINDOW
    const cutoff = now
      ? getRollingCutoffDate(windowKey, now)
      : (filter.rollingCutoff ?? getRollingCutoffDate(windowKey, new Date()))
    return start.getTime() >= cutoff.getTime()
  }

  if (filter.timeframe === 'year') {
    return filter.selectedYear !== null && start.getUTCFullYear() === filter.selectedYear
  }

  if (filter.timeframe === 'season') {
    return (
      filter.selectedSeason !== null &&
      getIracingSeasonOption(start).key === filter.selectedSeason.key
    )
  }

  return false
}

const RESERVED_TIMEFRAME_KEYS = new Set(['timeframe', 'rolling', 'year', 'season'])

function appendExtraParams(
  params: URLSearchParams,
  extraParams?: Record<string, string | undefined>
): void {
  if (!extraParams) return
  for (const [key, value] of Object.entries(extraParams)) {
    if (!RESERVED_TIMEFRAME_KEYS.has(key) && value !== undefined && value !== '') {
      params.set(key, value)
    }
  }
}

/**
 * Builds the canonical URL for a results timeframe selection.
 * Default (`rolling` + `1y`) resolves to the bare `basePath` (unless `extraParams`
 * are non-empty), while `all` always includes `?timeframe=all` so it does not fall
 * back to the default rolling view.
 */
export function buildResultsTimeframeHref(
  basePath: '/hall-of-fame' | '/trophy-room',
  selection:
    | { timeframe: 'rolling'; rollingWindow?: RollingWindowKey }
    | { timeframe: 'all' }
    | { timeframe: 'year'; year?: number | null }
    | { timeframe: 'season'; seasonKey?: string | null },
  extraParams?: Record<string, string | undefined>
): string {
  const params = new URLSearchParams()

  if (selection.timeframe === 'rolling') {
    const windowKey = selection.rollingWindow ?? DEFAULT_ROLLING_WINDOW
    if (windowKey !== DEFAULT_ROLLING_WINDOW) {
      params.set('timeframe', 'rolling')
      params.set('rolling', windowKey)
    }
  } else if (selection.timeframe === 'all') {
    params.set('timeframe', 'all')
  } else {
    params.set('timeframe', selection.timeframe)
    if (selection.timeframe === 'year' && selection.year != null) {
      params.set('year', String(selection.year))
    } else if (selection.timeframe === 'season' && selection.seasonKey) {
      params.set('season', selection.seasonKey)
    }
  }

  appendExtraParams(params, extraParams)

  const query = params.toString()
  return query ? `${basePath}?${query}` : basePath
}
