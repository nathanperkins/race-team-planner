import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROLLING_WINDOW,
  ROLLING_WINDOW_OPTIONS,
  buildResultsTimeframeHref,
  getIracingSeasonOption,
  getRollingCutoffDate,
  matchesResultsTimeframe,
  normalizeRollingWindowParam,
  normalizeSeasonParam,
  resolveResultsTimeframeFilter,
  subtractUtcMonths,
} from './results-timeframe-utils'

describe('normalizeRollingWindowParam & ROLLING_WINDOW_OPTIONS', () => {
  it('exposes the 4 rolling window presets with 1y as default', () => {
    expect(DEFAULT_ROLLING_WINDOW).toBe('1y')
    expect(ROLLING_WINDOW_OPTIONS.map((o) => [o.key, o.label, o.months])).toEqual([
      ['3m', 'Last 3 Months', 3],
      ['6m', 'Last 6 Months', 6],
      ['1y', 'Last 1 Year', 12],
      ['2y', 'Last 2 Years', 24],
    ])
  })

  it('normalizes valid rolling params case-insensitively and rejects invalid values', () => {
    expect(normalizeRollingWindowParam('3m')).toBe('3m')
    expect(normalizeRollingWindowParam(' 6M ')).toBe('6m')
    expect(normalizeRollingWindowParam('1Y')).toBe('1y')
    expect(normalizeRollingWindowParam('2y')).toBe('2y')
    expect(normalizeRollingWindowParam('5y')).toBeNull()
    expect(normalizeRollingWindowParam('30d')).toBeNull()
    expect(normalizeRollingWindowParam('')).toBeNull()
    expect(normalizeRollingWindowParam(undefined)).toBeNull()
  })
})

describe('subtractUtcMonths & getRollingCutoffDate', () => {
  it('clamps end-of-month dates safely in UTC across non-leap and leap years', () => {
    // Non-leap year: Mar 31 minus 1 month -> Feb 28
    expect(subtractUtcMonths(new Date('2026-03-31T15:30:45.123Z'), 1).toISOString()).toBe(
      '2026-02-28T15:30:45.123Z'
    )
    // Leap year: Mar 31 minus 1 month -> Feb 29
    expect(subtractUtcMonths(new Date('2024-03-31T08:00:00.000Z'), 1).toISOString()).toBe(
      '2024-02-29T08:00:00.000Z'
    )
    // Leap day Feb 29 minus 1y (12m) -> Feb 28 of previous year
    expect(getRollingCutoffDate('1y', new Date('2024-02-29T12:00:00.000Z')).toISOString()).toBe(
      '2023-02-28T12:00:00.000Z'
    )
    // Leap day Feb 29 minus 2y (24m) -> Feb 28 two years earlier
    expect(getRollingCutoffDate('2y', new Date('2024-02-29T12:00:00.000Z')).toISOString()).toBe(
      '2022-02-28T12:00:00.000Z'
    )
    // May 31 minus 3m -> Feb 28 (non-leap)
    expect(getRollingCutoffDate('3m', new Date('2026-05-31T23:59:59.000Z')).toISOString()).toBe(
      '2026-02-28T23:59:59.000Z'
    )
    // Aug 31 minus 6m -> Feb 28 (non-leap)
    expect(getRollingCutoffDate('6m', new Date('2026-08-31T00:00:00.000Z')).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z'
    )
    // Year rollover: Jan 15 minus 3m -> Oct 15 of prior year
    expect(getRollingCutoffDate('3m', new Date('2026-01-15T10:00:00.000Z')).toISOString()).toBe(
      '2025-10-15T10:00:00.000Z'
    )
  })
})

describe('getIracingSeasonOption & normalizeSeasonParam', () => {
  it('maps post-anchor and pre-anchor dates cleanly without throwing', () => {
    expect(getIracingSeasonOption(new Date('2026-11-22T18:00:00Z'))).toEqual({
      key: '2026-S4',
      label: '2026 S4',
      year: 2026,
      quarter: 4,
    })
    expect(getIracingSeasonOption(new Date('2024-12-16T23:59:59Z'))).toEqual({
      key: '2024-S4',
      label: '2024 S4',
      year: 2024,
      quarter: 4,
    })
  })

  it('normalizes season strings and rejects invalid inputs', () => {
    expect(normalizeSeasonParam('2026-S4')).toBe('2026-S4')
    expect(normalizeSeasonParam('2026 S2')).toBe('2026-S2')
    expect(normalizeSeasonParam('2026-S5')).toBeNull()
  })
})

describe('resolveResultsTimeframeFilter & matchesResultsTimeframe', () => {
  const fixedNow = new Date('2026-12-06T12:00:00.000Z')
  const items = [
    { startTime: new Date('2026-11-15T12:00:00.000Z') }, // within 3m, 6m, 1y, 2y (2026 S4)
    { startTime: new Date('2026-08-01T12:00:00.000Z') }, // within 6m, 1y, 2y (2026 S3)
    { startTime: new Date('2026-02-10T12:00:00.000Z') }, // within 1y, 2y (2026 S1)
    { startTime: new Date('2025-12-06T12:00:00.000Z') }, // exact 1y cutoff boundary (inclusive!)
    { startTime: new Date('2025-12-06T11:59:59.999Z') }, // 1ms before 1y cutoff (excluded from 1y, included in 2y)
    { startTime: new Date('2024-11-01T12:00:00.000Z') }, // > 2y old (only in All-Time / 2024 / 2024 S4)
  ]

  it('defaults to rolling Last 1 Year when timeframe is omitted or unrecognized', () => {
    const defaultFilter = resolveResultsTimeframeFilter(items, {}, fixedNow)
    expect(defaultFilter.timeframe).toBe('rolling')
    expect(defaultFilter.selectedRollingWindow).toBe('1y')
    expect(defaultFilter.periodLabel).toBe('Last 1 Year')
    expect(defaultFilter.rollingCutoff?.toISOString()).toBe('2025-12-06T12:00:00.000Z')
    expect(defaultFilter.availableYears).toEqual([2026, 2025, 2024])
    expect(defaultFilter.availableSeasons.map((s) => s.key)).toEqual([
      '2026-S4',
      '2026-S3',
      '2026-S1',
      '2025-S4',
      '2024-S4',
    ])

    const matched = items.filter((item) => matchesResultsTimeframe(item.startTime, defaultFilter))
    expect(matched).toHaveLength(4) // includes exact 1y cutoff, excludes 1ms earlier and 2024

    // Unrecognized timeframe falls back to rolling 1y
    const unknownFilter = resolveResultsTimeframeFilter(items, { timeframe: 'invalid' }, fixedNow)
    expect(unknownFilter.timeframe).toBe('rolling')
    expect(unknownFilter.selectedRollingWindow).toBe('1y')
  })

  it('supports 3m, 6m, 1y, and 2y rolling windows and falls back to 1y on invalid rolling param', () => {
    const filter3m = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'rolling', rolling: '3m' },
      fixedNow
    )
    expect(filter3m.periodLabel).toBe('Last 3 Months')
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, filter3m))).toHaveLength(1)

    const filter6m = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'rolling', rolling: '6m' },
      fixedNow
    )
    expect(filter6m.periodLabel).toBe('Last 6 Months')
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, filter6m))).toHaveLength(2)

    const filter2y = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'rolling', rolling: '2y' },
      fixedNow
    )
    expect(filter2y.periodLabel).toBe('Last 2 Years')
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, filter2y))).toHaveLength(5)

    // Invalid rolling window falls back to 1y
    const invalidRolling = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'rolling', rolling: '10y' },
      fixedNow
    )
    expect(invalidRolling.selectedRollingWindow).toBe('1y')
    expect(invalidRolling.periodLabel).toBe('Last 1 Year')

    // Explicit `now` override on matchesResultsTimeframe overrides stored cutoff cleanly
    expect(
      matchesResultsTimeframe(
        '2024-11-01T12:00:00.000Z',
        {
          timeframe: 'rolling',
          selectedRollingWindow: '3m',
          selectedYear: null,
          selectedSeason: null,
        },
        new Date('2025-01-01T00:00:00.000Z')
      )
    ).toBe(true)
  })

  it('supports All-Time, Calendar Year, and iRacing Season timeframes with safe fallbacks', () => {
    const allFilter = resolveResultsTimeframeFilter(items, { timeframe: 'all' }, fixedNow)
    expect(allFilter.timeframe).toBe('all')
    expect(allFilter.periodLabel).toBe('All-Time')
    expect(allFilter.rollingCutoff).toBeNull()
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, allFilter))).toHaveLength(6)

    const yearFilter = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'year', year: '2025' },
      fixedNow
    )
    expect(yearFilter.selectedYear).toBe(2025)
    expect(yearFilter.periodLabel).toBe('2025')
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, yearFilter))).toHaveLength(2)

    // Invalid year falls back to latest available year
    const fallbackYear = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'year', year: '1999' },
      fixedNow
    )
    expect(fallbackYear.selectedYear).toBe(2026)

    const seasonFilter = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'season', season: '2026 S3' },
      fixedNow
    )
    expect(seasonFilter.selectedSeason?.key).toBe('2026-S3')
    expect(seasonFilter.periodLabel).toBe('2026 S3')
    expect(items.filter((i) => matchesResultsTimeframe(i.startTime, seasonFilter))).toHaveLength(1)

    // Invalid season falls back to latest available season
    const fallbackSeason = resolveResultsTimeframeFilter(
      items,
      { timeframe: 'season', season: '2020-S1' },
      fixedNow
    )
    expect(fallbackSeason.selectedSeason?.key).toBe('2026-S4')
  })

  it('handles array query params, invalid timestamps, and empty collections safely', () => {
    const arrayParamFilter = resolveResultsTimeframeFilter(
      items,
      { timeframe: ['rolling', 'all'], rolling: ['6m', '3m'] },
      fixedNow
    )
    expect(arrayParamFilter.timeframe).toBe('rolling')
    expect(arrayParamFilter.selectedRollingWindow).toBe('6m')

    expect(
      matchesResultsTimeframe('not-a-date', {
        timeframe: 'all',
        selectedYear: null,
        selectedSeason: null,
      })
    ).toBe(false)

    const emptyYear = resolveResultsTimeframeFilter([], { timeframe: 'year' }, fixedNow)
    expect(emptyYear.selectedYear).toBeNull()
    expect(emptyYear.periodLabel).toBe('Year')

    const emptySeason = resolveResultsTimeframeFilter([], { timeframe: 'season' }, fixedNow)
    expect(emptySeason.selectedSeason).toBeNull()
    expect(emptySeason.periodLabel).toBe('iRacing Season')
  })
})

describe('buildResultsTimeframeHref', () => {
  it('builds canonical clean URLs for default rolling 1y and explicit URLs for all other selections', () => {
    expect(buildResultsTimeframeHref('/hall-of-fame', { timeframe: 'rolling' })).toBe(
      '/hall-of-fame'
    )
    expect(
      buildResultsTimeframeHref('/trophy-room', { timeframe: 'rolling', rollingWindow: '1y' })
    ).toBe('/trophy-room')
    expect(
      buildResultsTimeframeHref('/hall-of-fame', { timeframe: 'rolling', rollingWindow: '3m' })
    ).toBe('/hall-of-fame?timeframe=rolling&rolling=3m')
    expect(buildResultsTimeframeHref('/trophy-room', { timeframe: 'all' })).toBe(
      '/trophy-room?timeframe=all'
    )
    expect(buildResultsTimeframeHref('/hall-of-fame', { timeframe: 'year', year: 2026 })).toBe(
      '/hall-of-fame?timeframe=year&year=2026'
    )
    expect(
      buildResultsTimeframeHref('/trophy-room', { timeframe: 'season', seasonKey: '2026-S4' })
    ).toBe('/trophy-room?timeframe=season&season=2026-S4')
    expect(
      buildResultsTimeframeHref(
        '/trophy-room',
        { timeframe: 'rolling', rollingWindow: '1y' },
        { mine: '1', tier: 'gold', empty: '' }
      )
    ).toBe('/trophy-room?mine=1&tier=gold')
    expect(
      buildResultsTimeframeHref(
        '/trophy-room',
        { timeframe: 'all' },
        { type: 'podium', q: 'glen', timeframe: 'year', rolling: '3m' }
      )
    ).toBe('/trophy-room?timeframe=all&type=podium&q=glen')
  })
})
