'use client'

import type { ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  DEFAULT_ROLLING_WINDOW,
  ROLLING_WINDOW_OPTIONS,
  buildResultsTimeframeHref,
  normalizeRollingWindowParam,
  type ResultsSeasonOption,
  type ResultsTimeframe,
  type RollingWindowKey,
} from '@/lib/results-timeframe-utils'
import styles from './ResultsTimeframeFilters.module.css'

export interface ResultsTimeframeFiltersProps {
  basePath: '/hall-of-fame' | '/trophy-room'
  timeframe: ResultsTimeframe
  selectedRollingWindow: RollingWindowKey
  selectedYear: number | null
  selectedSeasonKey: string | null
  availableYears: number[]
  availableSeasons: ResultsSeasonOption[]
  extraQueryParams?: Record<string, string | undefined>
  onBeforeNavigate?: () => void
}

export default function ResultsTimeframeFilters({
  basePath,
  timeframe,
  selectedRollingWindow,
  selectedYear,
  selectedSeasonKey,
  availableYears,
  availableSeasons,
  extraQueryParams,
  onBeforeNavigate,
}: ResultsTimeframeFiltersProps) {
  const router = useRouter()

  const handleTimeframeSelect = (nextTimeframe: ResultsTimeframe) => {
    onBeforeNavigate?.()
    if (nextTimeframe === 'rolling') {
      router.push(
        buildResultsTimeframeHref(
          basePath,
          {
            timeframe: 'rolling',
            rollingWindow: selectedRollingWindow,
          },
          extraQueryParams
        )
      )
      return
    }

    if (nextTimeframe === 'all') {
      router.push(buildResultsTimeframeHref(basePath, { timeframe: 'all' }, extraQueryParams))
      return
    }

    if (nextTimeframe === 'year') {
      router.push(
        buildResultsTimeframeHref(
          basePath,
          {
            timeframe: 'year',
            year: selectedYear ?? availableYears[0] ?? null,
          },
          extraQueryParams
        )
      )
      return
    }

    router.push(
      buildResultsTimeframeHref(
        basePath,
        {
          timeframe: 'season',
          seasonKey: selectedSeasonKey ?? availableSeasons[0]?.key ?? null,
        },
        extraQueryParams
      )
    )
  }

  const handleRollingChange = (e: ChangeEvent<HTMLSelectElement>) => {
    onBeforeNavigate?.()
    const nextWindow = normalizeRollingWindowParam(e.target.value) ?? DEFAULT_ROLLING_WINDOW
    router.push(
      buildResultsTimeframeHref(
        basePath,
        {
          timeframe: 'rolling',
          rollingWindow: nextWindow,
        },
        extraQueryParams
      )
    )
  }

  const handleYearChange = (e: ChangeEvent<HTMLSelectElement>) => {
    onBeforeNavigate?.()
    const parsedYear = Number(e.target.value)
    router.push(
      buildResultsTimeframeHref(
        basePath,
        {
          timeframe: 'year',
          year: Number.isFinite(parsedYear) ? parsedYear : null,
        },
        extraQueryParams
      )
    )
  }

  const handleSeasonChange = (e: ChangeEvent<HTMLSelectElement>) => {
    onBeforeNavigate?.()
    router.push(
      buildResultsTimeframeHref(
        basePath,
        {
          timeframe: 'season',
          seasonKey: e.target.value,
        },
        extraQueryParams
      )
    )
  }

  return (
    <div className={styles.controls}>
      <div className={styles.segmentedGroup} role="group" aria-label="Timeframe filter">
        <button
          type="button"
          className={`${styles.periodButton} ${timeframe === 'rolling' ? styles.periodButtonActive : ''}`}
          aria-pressed={timeframe === 'rolling'}
          onClick={() => handleTimeframeSelect('rolling')}
        >
          Rolling
        </button>
        <button
          type="button"
          className={`${styles.periodButton} ${timeframe === 'all' ? styles.periodButtonActive : ''}`}
          aria-pressed={timeframe === 'all'}
          onClick={() => handleTimeframeSelect('all')}
        >
          All-Time
        </button>
        <button
          type="button"
          className={`${styles.periodButton} ${timeframe === 'year' ? styles.periodButtonActive : ''}`}
          aria-pressed={timeframe === 'year'}
          disabled={availableYears.length === 0}
          onClick={() => handleTimeframeSelect('year')}
        >
          Year
        </button>
        <button
          type="button"
          className={`${styles.periodButton} ${timeframe === 'season' ? styles.periodButtonActive : ''}`}
          aria-pressed={timeframe === 'season'}
          disabled={availableSeasons.length === 0}
          onClick={() => handleTimeframeSelect('season')}
        >
          iRacing Season
        </button>
      </div>

      {timeframe === 'rolling' && (
        <select
          aria-label="Select rolling time period"
          className={styles.periodSelect}
          value={selectedRollingWindow}
          onChange={handleRollingChange}
        >
          {ROLLING_WINDOW_OPTIONS.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      {timeframe === 'year' && availableYears.length > 0 && (
        <select
          aria-label="Select calendar year"
          className={styles.periodSelect}
          value={selectedYear !== null ? String(selectedYear) : String(availableYears[0])}
          onChange={handleYearChange}
        >
          {availableYears.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>
      )}

      {timeframe === 'season' && availableSeasons.length > 0 && (
        <select
          aria-label="Select iRacing season"
          className={styles.periodSelect}
          value={selectedSeasonKey ?? availableSeasons[0].key}
          onChange={handleSeasonChange}
        >
          {availableSeasons.map((season) => (
            <option key={season.key} value={season.key}>
              {season.label}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
