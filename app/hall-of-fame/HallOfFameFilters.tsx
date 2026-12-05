'use client'

import { useRouter } from 'next/navigation'
import type { HallOfFameSeasonOption, HallOfFameTimeframe } from '@/lib/hall-of-fame-utils'
import styles from './hall-of-fame.module.css'

interface HallOfFameFiltersProps {
  timeframe: HallOfFameTimeframe
  selectedYear: number | null
  selectedSeasonKey: string | null
  availableYears: number[]
  availableSeasons: HallOfFameSeasonOption[]
}

export default function HallOfFameFilters({
  timeframe,
  selectedYear,
  selectedSeasonKey,
  availableYears,
  availableSeasons,
}: HallOfFameFiltersProps) {
  const router = useRouter()

  const handleTimeframeSelect = (nextTimeframe: HallOfFameTimeframe) => {
    if (nextTimeframe === 'all') {
      router.push('/hall-of-fame')
      return
    }

    const params = new URLSearchParams()
    params.set('timeframe', nextTimeframe)

    if (nextTimeframe === 'year') {
      const targetYear = selectedYear ?? availableYears[0]
      if (targetYear !== undefined) {
        params.set('year', String(targetYear))
      }
    } else if (nextTimeframe === 'season') {
      const targetSeason = selectedSeasonKey ?? availableSeasons[0]?.key
      if (targetSeason) {
        params.set('season', targetSeason)
      }
    }

    router.push(`/hall-of-fame?${params.toString()}`)
  }

  const handleYearChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const params = new URLSearchParams({
      timeframe: 'year',
      year: e.target.value,
    })
    router.push(`/hall-of-fame?${params.toString()}`)
  }

  const handleSeasonChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const params = new URLSearchParams({
      timeframe: 'season',
      season: e.target.value,
    })
    router.push(`/hall-of-fame?${params.toString()}`)
  }

  return (
    <div className={styles.controls}>
      <div className={styles.segmentedGroup} role="group" aria-label="Timeframe filter">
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
