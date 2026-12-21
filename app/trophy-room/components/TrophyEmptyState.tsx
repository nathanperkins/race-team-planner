'use client'

import Link from 'next/link'
import { buildResultsTimeframeHref, type ResultsTimeframe } from '@/lib/results-timeframe-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from '../TrophyEmblems'
import styles from '../trophy-room.module.css'

export interface TrophyEmptyStateProps {
  emptyEmblemIdPrefix: string
  isFilterEmpty: boolean
  isPeriodEmpty: boolean
  timeframeItemCount: number
  periodLabel: string
  timeframe: ResultsTimeframe
  hasActiveFilters: boolean
  extraQueryParams: Record<string, string | undefined>
  onResetFilters: () => void
  onBeforeTimeframeNavigate: () => void
}

export default function TrophyEmptyState({
  emptyEmblemIdPrefix,
  isFilterEmpty,
  isPeriodEmpty,
  timeframeItemCount,
  periodLabel,
  timeframe,
  hasActiveFilters,
  extraQueryParams,
  onResetFilters,
  onBeforeTimeframeNavigate,
}: TrophyEmptyStateProps) {
  return (
    <section className={styles.emptyState} aria-label="Empty trophy room">
      <div className={styles.emptyEmblems} aria-hidden="true">
        <PodiumTrophyEmblem
          tier="GOLD"
          idSuffix={`${emptyEmblemIdPrefix}-empty-podium`}
          className={styles.emptyEmblem}
        />
        <DentistryAwardEmblem
          tier="GOLD"
          idSuffix={`${emptyEmblemIdPrefix}-empty-dentistry`}
          className={styles.emptyEmblem}
        />
      </div>
      <h2 className={styles.emptyTitle}>
        {isFilterEmpty
          ? 'No trophies match your filters'
          : isPeriodEmpty
            ? `No trophies on the shelf for ${periodLabel}`
            : 'No trophies on the shelf yet'}
      </h2>
      <p className={styles.emptyDescription}>
        {isFilterEmpty
          ? `${timeframeItemCount} ${timeframeItemCount === 1 ? 'race is' : 'races are'} available in ${periodLabel}, but none match the active filter combination.`
          : isPeriodEmpty
            ? 'No podium finishes or clean-driving Dentistry Awards were recorded during this time period.'
            : 'Podium finishes and clean-driving Dentistry Awards from completed team races will appear here automatically once official results sync.'}
      </p>
      {isFilterEmpty ? (
        <div className={styles.emptyActions}>
          <button type="button" onClick={onResetFilters} className={styles.emptyActionButton}>
            Reset filters
          </button>
          {timeframe !== 'all' && (
            <Link
              href={buildResultsTimeframeHref(
                '/trophy-room',
                { timeframe: 'all' },
                extraQueryParams
              )}
              onClick={onBeforeTimeframeNavigate}
              className={styles.emptySecondaryAction}
            >
              View All-Time Trophies
            </Link>
          )}
        </div>
      ) : isPeriodEmpty ? (
        <div className={styles.emptyActions}>
          <Link
            href={buildResultsTimeframeHref('/trophy-room', { timeframe: 'all' }, extraQueryParams)}
            onClick={onBeforeTimeframeNavigate}
            className={styles.emptyAction}
          >
            View All-Time Trophies
          </Link>
          {hasActiveFilters && (
            <button type="button" onClick={onResetFilters} className={styles.emptySecondaryButton}>
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <Link href="/events" className={styles.emptyAction}>
          Browse Upcoming Events
        </Link>
      )}
    </section>
  )
}
