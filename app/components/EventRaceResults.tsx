'use client'

import { ExternalLink, Sparkles, Trophy } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import DentistryThresholdControls from '@/app/components/DentistryThresholdControls'
import { useAdminPreviewSettings } from '@/lib/admin-preview'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import {
  formatDentistryBadge,
  formatDentistrySummary,
  formatOrdinal,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  getDentistryAward,
  getIracingResultUrl,
  getPodiumTier,
  type TrophyTier,
} from '@/lib/trophy-utils'
import styles from './EventRaceResults.module.css'

export interface EventRaceResultDriver {
  id: string
  custId: number
  displayName: string
  lapsComplete: number
  incidents: number
  user?: {
    id: string
    name: string | null
  } | null
}

export interface EventRaceResultItem {
  id: string
  subsessionId: number
  iracingTeamId: number
  raceId?: string | null
  eventId?: string | null
  eventName: string
  seriesName?: string | null
  trackName: string
  trackConfig?: string | null
  carClassName: string
  teamName: string
  startTime: Date | string
  raceDurationMins?: number | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  strengthOfField: number
  lapsComplete: number
  incidents: number
  reasonOut?: string | null
  isDisqualified: boolean
  isFinished: boolean
  isOfficial?: boolean
  drivers: EventRaceResultDriver[]
}

interface EventRaceResultsProps {
  raceResults: readonly EventRaceResultItem[]
  isAdmin?: boolean
}

const PODIUM_MEDAL: Record<TrophyTier, string> = {
  GOLD: '🥇',
  SILVER: '🥈',
  BRONZE: '🥉',
}

function getPodiumBadgeClass(tier: TrophyTier): string {
  switch (tier) {
    case 'GOLD':
      return styles.badgeGold
    case 'SILVER':
      return styles.badgeSilver
    case 'BRONZE':
      return styles.badgeBronze
  }
}

function getCardHighlightClass(podiumTier: TrophyTier | null, hasDentistry: boolean): string {
  if (podiumTier === 'GOLD') return styles.resultCardPodiumGold
  if (podiumTier === 'SILVER') return styles.resultCardPodiumSilver
  if (podiumTier === 'BRONZE') return styles.resultCardPodiumBronze
  if (hasDentistry) return styles.resultCardDentistry
  return ''
}

export default function EventRaceResults({ raceResults, isAdmin = false }: EventRaceResultsProps) {
  const { timeZone } = useTimeZone()
  const { settings, setShowDentistryAwards, setDentistryThresholds, resetDentistryThresholds } =
    useAdminPreviewSettings(isAdmin)

  if (!raceResults || raceResults.length === 0) {
    return null
  }

  const showDentistry = isAdmin && settings.showDentistryAwards

  const sortedResults = [...raceResults].sort((a, b) => {
    const posDiff = a.finishPositionInClass - b.finishPositionInClass
    if (posDiff !== 0) return posDiff
    const timeA = new Date(a.startTime).getTime()
    const timeB = new Date(b.startTime).getTime()
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeB - timeA
    }
    return a.id.localeCompare(b.id)
  })

  return (
    <section
      className={styles.section}
      aria-label="Verified Race Results"
      data-testid="event-race-results"
    >
      <div className={styles.sectionHeader}>
        <div className={styles.sectionTitleGroup}>
          <Trophy size={18} className={styles.sectionIcon} aria-hidden="true" />
          <h2 className={styles.sectionTitle}>Verified Race Results</h2>
        </div>
        {sortedResults.length > 1 && (
          <span className={styles.countPill}>{sortedResults.length} Results</span>
        )}
      </div>

      {isAdmin && (
        <div
          className={styles.adminPreviewBar}
          data-testid="event-dentistry-preview-bar"
          aria-label="Local Admin Preview — Dentistry Awards"
        >
          <div className={styles.adminPreviewTop}>
            <div className={styles.adminPreviewTitleGroup}>
              <span className={styles.adminPreviewPill}>
                <Sparkles size={11} aria-hidden="true" />
                Local Admin Preview — Dentistry Awards
              </span>
              <span className={styles.adminPreviewNote}>
                Secret upcoming feature (shhh!) · Local to this browser · Hidden from regular
                members
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.showDentistryAwards}
              aria-label="Enable Dentistry Awards Preview"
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
          </div>

          {settings.showDentistryAwards && (
            <DentistryThresholdControls
              thresholds={settings.dentistryThresholds}
              onChange={setDentistryThresholds}
              onReset={resetDentistryThresholds}
              compact
            />
          )}
        </div>
      )}

      <div className={styles.resultsList}>
        {sortedResults.map((result) => {
          const podiumTier = getPodiumTier(result)
          const dentistryAward = showDentistry
            ? getDentistryAward(
                {
                  ...result,
                  raceDurationMins: result.raceDurationMins ?? null,
                },
                settings.dentistryThresholds
              )
            : null
          const cardHighlight = getCardHighlightClass(podiumTier, Boolean(dentistryAward))
          const carsNoun = result.carsInClass === 1 ? 'car' : 'cars'
          const iracingUrl = getIracingResultUrl(result.subsessionId)

          const resolvedDrivers = result.drivers.map((driver) => {
            const plannerName = driver.user?.name?.trim()
            const iracingName = driver.displayName.trim()
            return {
              id: driver.id,
              name: plannerName || iracingName || `Driver #${driver.custId}`,
              lapsComplete: driver.lapsComplete,
              incidents: driver.incidents,
            }
          })

          return (
            <article
              key={result.id}
              className={`${styles.resultCard} ${cardHighlight}`}
              data-testid={`race-result-card-${result.id}`}
            >
              <div className={styles.cardHeader}>
                <div className={styles.teamBlock}>
                  <div className={styles.teamTitleRow}>
                    <h3 className={styles.teamName}>{result.teamName}</h3>
                    <span className={styles.classTag}>{result.carClassName}</span>
                  </div>
                  <div className={styles.metaSubline} suppressHydrationWarning>
                    {formatRaceDateTime(result.startTime, timeZone)}
                  </div>
                </div>
                <a
                  href={iracingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.resultLink}
                >
                  iRacing Result
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              </div>

              {(podiumTier || dentistryAward || result.isDisqualified || !result.isFinished) && (
                <div className={styles.badgesRow}>
                  {podiumTier && (
                    <span
                      className={`${styles.badge} ${getPodiumBadgeClass(podiumTier)}`}
                      aria-label={formatPodiumAccessibleLabel(
                        result.finishPositionInClass,
                        result.carsInClass,
                        result.carClassName
                      )}
                    >
                      <span aria-hidden="true">{PODIUM_MEDAL[podiumTier]}</span>
                      {formatPodiumBadge(
                        result.finishPositionInClass,
                        result.carsInClass,
                        result.carClassName
                      )}
                    </span>
                  )}
                  {dentistryAward && typeof result.raceDurationMins === 'number' && (
                    <span className={`${styles.badge} ${styles.badgeDentistry}`}>
                      <span aria-hidden="true">🦷✨</span>
                      {formatDentistryBadge(dentistryAward)} (
                      {formatDentistrySummary(result.incidents, result.raceDurationMins)})
                    </span>
                  )}
                  {result.isDisqualified && (
                    <span className={`${styles.badge} ${styles.badgeStatus}`}>
                      Disqualified{result.reasonOut ? ` · ${result.reasonOut}` : ''}
                    </span>
                  )}
                  {!result.isDisqualified && !result.isFinished && (
                    <span className={`${styles.badge} ${styles.badgeStatus}`}>
                      DNF{result.reasonOut ? ` · ${result.reasonOut}` : ''}
                    </span>
                  )}
                </div>
              )}

              <div className={styles.metricsGrid}>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>Class Finish</span>
                  <span className={styles.metricValue}>
                    {formatOrdinal(result.finishPositionInClass)}
                  </span>
                  {result.carsInClass > 0 && (
                    <span className={styles.metricSub}>
                      out of {result.carsInClass} {carsNoun}
                    </span>
                  )}
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>Overall</span>
                  <span className={styles.metricValue}>P{result.finishPosition}</span>
                  {result.carsOverall > 0 && (
                    <span className={styles.metricSub}>of {result.carsOverall}</span>
                  )}
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>Split SOF</span>
                  <span className={styles.metricValue}>
                    {result.strengthOfField.toLocaleString('en-US')}
                  </span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>Laps</span>
                  <span className={styles.metricValue}>{result.lapsComplete}</span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>Incidents</span>
                  <span className={styles.metricValue}>{result.incidents}x</span>
                </div>
              </div>

              {resolvedDrivers.length > 0 && (
                <div className={styles.driversSection}>
                  <span className={styles.driversLabel}>Drivers</span>
                  <div className={styles.driversList}>
                    {resolvedDrivers.map((driver) => (
                      <span key={driver.id} className={styles.driverChip}>
                        <span>{driver.name}</span>
                        {driver.lapsComplete > 0 && (
                          <span className={styles.driverStat}>
                            {driver.lapsComplete}L · {driver.incidents}x
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
