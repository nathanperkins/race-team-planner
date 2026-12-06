'use client'

import Link from 'next/link'
import { useMemo } from 'react'
import AdminFeaturePreviewBanner from '@/app/components/AdminFeaturePreviewBanner'
import DentistryThresholdControls from '@/app/components/DentistryThresholdControls'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import { useAdminPreviewSettings } from '@/lib/admin-preview'
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
  type ResultsTimeframeRawSearchParams,
} from '@/lib/results-timeframe-utils'
import { expandTrophyCards, type TrophyRaceResultInput } from '@/lib/trophy-utils'
import TrophyCard from './TrophyCard'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import styles from './trophy-room.module.css'

export interface SerializedTrophyRaceResult extends Omit<TrophyRaceResultInput, 'startTime'> {
  startTime: string
}

interface TrophyRoomClientProps {
  results: readonly SerializedTrophyRaceResult[]
  viewerTimeZone: string
  rawSearchParams: ResultsTimeframeRawSearchParams
  serverNowIso: string
}

export default function TrophyRoomClient({
  results,
  viewerTimeZone,
  rawSearchParams,
  serverNowIso,
}: TrophyRoomClientProps) {
  const { settings, setShowDentistryAwards, setDentistryThresholds, resetDentistryThresholds } =
    useAdminPreviewSettings(true)

  const now = useMemo(() => new Date(serverNowIso), [serverNowIso])

  const allEligibleCards = useMemo(
    () =>
      expandTrophyCards(results, {
        includeDentistry: settings.showDentistryAwards,
        dentistryThresholds: settings.dentistryThresholds,
      }),
    [results, settings.showDentistryAwards, settings.dentistryThresholds]
  )

  const filter = useMemo(
    () => resolveResultsTimeframeFilter(allEligibleCards, rawSearchParams, now),
    [allEligibleCards, rawSearchParams, now]
  )

  const cards = useMemo(
    () => allEligibleCards.filter((card) => matchesResultsTimeframe(card.startTime, filter, now)),
    [allEligibleCards, filter, now]
  )

  const hasAnyTrophies = allEligibleCards.length > 0
  const isPeriodEmpty = hasAnyTrophies && filter.timeframe !== 'all'

  const { podiumCount, dentistryCount } = useMemo(() => {
    let podium = 0
    let dentistry = 0
    for (const card of cards) {
      if (card.kind === 'PODIUM') {
        podium += 1
      } else {
        dentistry += 1
      }
    }
    return { podiumCount: podium, dentistryCount: dentistry }
  }, [cards])

  const matchSummary = `Showing ${dentistryCount} Dentistry ${dentistryCount === 1 ? 'Award' : 'Awards'} · ${podiumCount} Podium ${podiumCount === 1 ? 'Trophy' : 'Trophies'}`

  return (
    <div className={styles.container}>
      <div className={styles.content}>
        <div className={styles.bannerWrap}>
          <AdminFeaturePreviewBanner feature="trophy-room">
            <div className={styles.previewControlsHeader}>
              <div className={styles.previewToggleGroup}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.showDentistryAwards}
                  aria-label="Dentistry Awards Preview"
                  className={`${styles.switchTrack} ${
                    settings.showDentistryAwards ? styles.switchTrackOn : ''
                  }`}
                  onClick={() => setShowDentistryAwards(!settings.showDentistryAwards)}
                >
                  <span
                    className={`${styles.switchThumb} ${
                      settings.showDentistryAwards ? styles.switchThumbOn : ''
                    }`}
                  />
                </button>
                <div className={styles.previewToggleText}>
                  <span className={styles.previewToggleLabel}>Dentistry Awards Preview</span>
                  <span className={styles.previewToggleHint}>
                    {settings.showDentistryAwards
                      ? 'Live cutoff tuning active — updates Trophy Room cards instantly.'
                      : `Off — showing ${podiumCount} Podium ${podiumCount === 1 ? 'Trophy' : 'Trophies'} only. Toggle on to preview and tune cutoffs.`}
                  </span>
                </div>
              </div>
            </div>

            {settings.showDentistryAwards && (
              <DentistryThresholdControls
                thresholds={settings.dentistryThresholds}
                onChange={setDentistryThresholds}
                onReset={resetDentistryThresholds}
                statusSummary={matchSummary}
              />
            )}
          </AdminFeaturePreviewBanner>
        </div>

        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>Trophy Room</h1>
            <p className={styles.subtitle}>
              {settings.showDentistryAwards
                ? "Celebrating our community's podium finishes and clean-driving Dentistry Awards together — newest first."
                : "Celebrating our community's podium finishes together — newest first."}
            </p>
          </div>

          <ResultsTimeframeFilters
            basePath="/trophy-room"
            timeframe={filter.timeframe}
            selectedRollingWindow={filter.selectedRollingWindow}
            selectedYear={filter.selectedYear}
            selectedSeasonKey={filter.selectedSeason?.key ?? null}
            availableYears={filter.availableYears}
            availableSeasons={filter.availableSeasons}
          />
        </header>

        {cards.length > 0 ? (
          <section
            className={styles.grid}
            aria-label={
              settings.showDentistryAwards
                ? 'Team podium trophies and dentistry awards'
                : 'Team podium trophies'
            }
          >
            {cards.map((card) => (
              <TrophyCard key={card.cardId} card={card} timeZone={viewerTimeZone} />
            ))}
          </section>
        ) : (
          <section className={styles.emptyState} aria-label="Empty trophy room">
            <div className={styles.emptyEmblems} aria-hidden="true">
              <PodiumTrophyEmblem
                tier="GOLD"
                idSuffix="empty-podium"
                className={styles.emptyEmblem}
              />
              {settings.showDentistryAwards && (
                <DentistryAwardEmblem
                  tier="GOLD"
                  idSuffix="empty-dentistry"
                  className={styles.emptyEmblem}
                />
              )}
            </div>
            <h2 className={styles.emptyTitle}>
              {isPeriodEmpty
                ? `No trophies on the shelf for ${filter.periodLabel}`
                : 'No trophies on the shelf yet'}
            </h2>
            <p className={styles.emptyDescription}>
              {isPeriodEmpty
                ? settings.showDentistryAwards
                  ? 'No podium finishes or clean-driving Dentistry Awards were recorded during this time period.'
                  : 'No podium finishes were recorded during this time period.'
                : settings.showDentistryAwards
                  ? 'Podium finishes and clean-driving Dentistry Awards from completed team races will appear here automatically once official results sync.'
                  : 'Podium finishes from completed team races will appear here automatically once official results sync.'}
            </p>
            {isPeriodEmpty ? (
              <Link
                href={buildResultsTimeframeHref('/trophy-room', { timeframe: 'all' })}
                className={styles.emptyAction}
              >
                View All-Time Trophies
              </Link>
            ) : (
              <div className={styles.emptyCriteria}>
                <span className={styles.criteriaPill}>Podium: 1st–3rd in class</span>
                {settings.showDentistryAwards && (
                  <span className={styles.criteriaPill}>
                    Dentistry: Gold &lt; {settings.dentistryThresholds.gold}x/hr · Silver &lt;{' '}
                    {settings.dentistryThresholds.silver}x/hr · Bronze &lt;{' '}
                    {settings.dentistryThresholds.bronze}x/hr
                  </span>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
