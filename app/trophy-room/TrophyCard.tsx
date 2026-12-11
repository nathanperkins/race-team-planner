import { useId } from 'react'
import { ExternalLink } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatDentistrySummary,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  type TrophyCard as TrophyCardData,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import styles from './trophy-room.module.css'

interface TrophyCardProps {
  card: TrophyCardData
  timeZone: string
}

const PODIUM_TONE_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.podiumGold,
  SILVER: styles.podiumSilver,
  BRONZE: styles.podiumBronze,
}

const DENTISTRY_TONE_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.dentistryGold,
  SILVER: styles.dentistrySilver,
  BRONZE: styles.dentistryBronze,
}

const BADGE_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.badgeGold,
  SILVER: styles.badgeSilver,
  BRONZE: styles.badgeBronze,
}

function formatRaceDate(date: Date, timeZone: string): string {
  if (!Number.isFinite(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(date)
}

export default function TrophyCard({ card, timeZone }: TrophyCardProps) {
  const dentistryTooltipId = useId()
  const isPodium = card.kind === 'PODIUM'
  const cardToneClass = isPodium
    ? PODIUM_TONE_CLASSES[card.tier]
    : DENTISTRY_TONE_CLASSES[card.tier]
  const badgeTierClass = BADGE_TIER_CLASSES[card.tier]

  const primaryBadgeText = isPodium
    ? formatPodiumBadge(card.finishPositionInClass, card.carsInClass, card.carClassName)
    : formatDentistryBadge(card.award)

  const primaryBadgeAriaLabel = isPodium
    ? formatPodiumAccessibleLabel(card.finishPositionInClass, card.carsInClass, card.carClassName)
    : undefined

  const secondaryPillText = isPodium
    ? 'Podium'
    : card.carClassName.trim()
      ? `${card.carClassName.trim()} · ${formatDentistrySummary(card.award.incidents, card.raceDurationMins)}`
      : formatDentistrySummary(card.award.incidents, card.raceDurationMins)

  const trackLabel = card.trackConfig ? `${card.trackName} — ${card.trackConfig}` : card.trackName
  const formattedDate = formatRaceDate(card.startTime, timeZone)
  const isoDate = Number.isFinite(card.startTime.getTime())
    ? card.startTime.toISOString()
    : undefined

  return (
    <article
      className={`${styles.card} ${cardToneClass}`}
      data-trophy-kind={card.kind.toLowerCase()}
      data-trophy-tier={card.tier.toLowerCase()}
    >
      <div className={styles.cardBody}>
        <div className={styles.cardTop}>
          {isPodium ? (
            <PodiumTrophyEmblem tier={card.tier} idSuffix={card.cardId} className={styles.emblem} />
          ) : (
            <DentistryAwardEmblem
              tier={card.tier}
              idSuffix={card.cardId}
              className={styles.emblem}
            />
          )}

          <div className={styles.cardHeading}>
            <div className={styles.badgeRow}>
              {isPodium ? (
                <span
                  className={`${styles.primaryBadge} ${badgeTierClass}`}
                  aria-label={primaryBadgeAriaLabel}
                >
                  {primaryBadgeText}
                </span>
              ) : (
                <Tooltip
                  id={dentistryTooltipId}
                  content={DENTISTRY_AWARD_EXPLANATION}
                  position="bottom"
                  multiline
                >
                  <span
                    className={`${styles.primaryBadge} ${badgeTierClass} ${styles.badgeWithTooltip}`}
                    tabIndex={0}
                    aria-describedby={dentistryTooltipId}
                  >
                    {primaryBadgeText}
                  </span>
                </Tooltip>
              )}
              <span className={styles.secondaryPill}>{secondaryPillText}</span>
            </div>
            <h2 className={styles.eventName}>{card.eventName}</h2>
          </div>
        </div>

        <div className={styles.metaBlock}>
          <div className={styles.trackName} title={trackLabel}>
            {trackLabel}
          </div>
          <div className={styles.metaRow}>
            {formattedDate && (
              <time dateTime={isoDate} className={styles.raceDate}>
                {formattedDate}
              </time>
            )}
            {card.strengthOfField > 0 && (
              <span className={styles.sof}>SOF {card.strengthOfField.toLocaleString('en-US')}</span>
            )}
          </div>
        </div>

        <div className={styles.driversSection}>
          <div className={styles.driversLabel}>Drivers</div>
          {card.drivers.length > 0 ? (
            <ul className={styles.driverList}>
              {card.drivers.map((driver) => (
                <li key={driver.custId} className={styles.driverPill}>
                  {driver.name}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.noDrivers}>Team entry</p>
          )}
        </div>
      </div>

      <footer className={styles.cardFooter}>
        <span className={styles.seasonLabel}>{card.seasonLabel}</span>
        <a
          href={card.iracingResultUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.resultLink}
          aria-label={`View official iRacing result #${card.subsessionId} for ${card.eventName} (opens in a new tab)`}
        >
          <span>iRacing Result #{card.subsessionId}</span>
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </footer>
    </article>
  )
}
