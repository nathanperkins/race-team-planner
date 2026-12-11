'use client'

import { useId } from 'react'
import { ExternalLink, Maximize2 } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatDentistrySummary,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophySeasonGroup,
  type TrophyTier,
} from '@/lib/trophy-utils'
import styles from './CleanWebCardsView.module.css'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import type { TrophyRoomViewProps } from './types'

interface TierVectorPalette {
  pos: string
  iconTop: string
  iconFill: string
  iconHi: string
  iconShade: string
  iconInk: string
  toothTop: string
  toothFill: string
  toothShade: string
  toothSpark: string
}

const TIER_VECTOR_PALETTES: Record<TrophyTier, TierVectorPalette> = {
  GOLD: {
    pos: '1',
    iconTop: '#fbbf24',
    iconFill: '#f59e0b',
    iconHi: '#fde68a',
    iconShade: '#b45309',
    iconInk: '#1c1104',
    toothTop: '#fde68a',
    toothFill: '#f59e0b',
    toothShade: '#b45309',
    toothSpark: '#fef08a',
  },
  SILVER: {
    pos: '2',
    iconTop: '#e2e8f0',
    iconFill: '#cbd5e1',
    iconHi: '#f8fafc',
    iconShade: '#64748b',
    iconInk: '#0f172a',
    toothTop: '#f1f5f9',
    toothFill: '#cbd5e1',
    toothShade: '#64748b',
    toothSpark: '#f8fafc',
  },
  BRONZE: {
    pos: '3',
    iconTop: '#f59e56',
    iconFill: '#ea8c38',
    iconHi: '#fed7aa',
    iconShade: '#9a3412',
    iconInk: '#1f0b03',
    toothTop: '#fdba74',
    toothFill: '#ea8c38',
    toothShade: '#9a3412',
    toothSpark: '#ffedd5',
  },
}

const TOP_ACCENT_PODIUM: Record<TrophyTier, string> = {
  GOLD: styles.topAccentPodiumGold,
  SILVER: styles.topAccentPodiumSilver,
  BRONZE: styles.topAccentPodiumBronze,
}

const TOP_ACCENT_DENTISTRY: Record<TrophyTier, string> = {
  GOLD: styles.topAccentDentistryGold,
  SILVER: styles.topAccentDentistrySilver,
  BRONZE: styles.topAccentDentistryBronze,
}

const TOP_ACCENT_DUAL: Record<TrophyTier, string> = {
  GOLD: styles.topAccentDualGold,
  SILVER: styles.topAccentDualSilver,
  BRONZE: styles.topAccentDualBronze,
}

const TILE_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.tileGold,
  SILVER: styles.tileSilver,
  BRONZE: styles.tileBronze,
}

const TIER_PILL_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.tierPillGold,
  SILVER: styles.tierPillSilver,
  BRONZE: styles.tierPillBronze,
}

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

function FlatPodiumIcon({
  tier,
  position,
  className,
}: {
  tier: TrophyTier
  position?: number
  className?: string
}) {
  const rawId = useId()
  const gradientId = `cd-podium-${tier.toLowerCase()}-${sanitizeSvgId(rawId)}`
  const palette = TIER_VECTOR_PALETTES[tier]
  const label =
    typeof position === 'number' && Number.isFinite(position) && position > 0
      ? String(Math.trunc(position))
      : palette.pos

  return (
    <svg
      className={className}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={palette.iconTop} />
          <stop offset="100%" stopColor={palette.iconFill} />
        </linearGradient>
      </defs>
      <path
        d="M14 13H8.5C8.5 20.5 11.4 25 16.5 25.8"
        stroke={palette.iconFill}
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M34 13H39.5C39.5 20.5 36.6 25 31.5 25.8"
        stroke={palette.iconFill}
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 9.5H34V19C34 25.6 29.6 30.2 24 30.2C18.4 30.2 14 25.6 14 19V9.5Z"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M24 9.5H34V19C34 25.6 29.6 30.2 24 30.2V9.5Z"
        fill={palette.iconShade}
        fillOpacity="0.24"
      />
      <line
        x1="16.5"
        y1="11.5"
        x2="31.5"
        y2="11.5"
        stroke={palette.iconHi}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
      <rect x="21.5" y="30" width="5" height="6" rx="1.2" fill={palette.iconShade} />
      <path d="M16.5 36H31.5L33.5 40.5H14.5L16.5 36Z" fill={palette.iconFill} />
      <rect x="14" y="40" width="20" height="2.6" rx="1.3" fill={palette.iconShade} />
      <text
        x="24"
        y="24.2"
        textAnchor="middle"
        fill={palette.iconInk}
        fontSize="17"
        fontWeight="800"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
      >
        {label}
      </text>
    </svg>
  )
}

function FlatDentistryIcon({ tier, className }: { tier: TrophyTier; className?: string }) {
  const rawId = useId()
  const gradientId = `cd-dentistry-${tier.toLowerCase()}-${sanitizeSvgId(rawId)}`
  const palette = TIER_VECTOR_PALETTES[tier]

  return (
    <svg
      className={className}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={palette.toothTop} />
          <stop offset="100%" stopColor={palette.toothFill} />
        </linearGradient>
      </defs>
      <path
        d="M16.2 11.5C11.6 11.5 9.2 15.6 10.3 21.4C11.2 26 12.8 34.4 14.8 39.4C15.9 42.1 18.6 42.1 19.8 39L22.1 32.3C22.8 30.3 25.2 30.3 25.9 32.3L28.2 39C29.4 42.1 32.1 42.1 33.2 39.4C35.2 34.4 36.8 26 37.7 21.4C38.8 15.6 36.4 11.5 31.8 11.5C28.8 11.5 26.7 13.4 24 13.4C21.3 13.4 19.2 11.5 16.2 11.5Z"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M24 13.4C26.7 13.4 28.8 11.5 31.8 11.5C36.4 11.5 38.8 15.6 37.7 21.4C36.8 26 35.2 34.4 33.2 39.4C32.1 42.1 29.4 42.1 28.2 39L25.9 32.3C25.5 31.3 24.8 30.8 24 30.8V13.4Z"
        fill={palette.toothShade}
        fillOpacity="0.22"
      />
      <path
        d="M15.2 16.2C14.1 18 14 20.5 14.7 23.4"
        stroke={palette.iconHi}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeOpacity="0.82"
      />
      <path
        d="M38.5 7L39.6 10L42.6 11.1L39.6 12.2L38.5 15.2L37.4 12.2L34.4 11.1L37.4 10L38.5 7Z"
        fill={palette.toothSpark}
      />
      <path
        d="M9.5 8.5L10.3 10.4L12.2 11.2L10.3 12L9.5 13.9L8.7 12L6.8 11.2L8.7 10.4L9.5 8.5Z"
        fill="#34d399"
        fillOpacity="0.9"
      />
    </svg>
  )
}

function SpecialStarIcon() {
  return (
    <svg
      className={styles.specialIcon}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 1.75L9.55 6.45L14.25 8L9.55 9.55L8 14.25L6.45 9.55L1.75 8L6.45 6.45L8 1.75Z"
        fill="currentColor"
      />
    </svg>
  )
}

function formatSpecialLabel(item: TrophyDisplayItem): string | null {
  if (!item.isMarquee) {
    return null
  }
  if (
    typeof item.raceDurationMins === 'number' &&
    Number.isFinite(item.raceDurationMins) &&
    item.raceDurationMins > 0
  ) {
    const duration = formatTrophyDuration(item.raceDurationMins)
    if (duration) {
      return `${duration} Special`
    }
  }
  return 'Special Event'
}

function countSeasonAwards(items: readonly TrophyDisplayItem[]): number {
  let awards = 0
  for (const item of items) {
    if (item.podium) awards += 1
    if (item.dentistry) awards += 1
  }
  return awards
}

function formatSeasonCount(items: readonly TrophyDisplayItem[]): string {
  const raceCount = items.length
  const awardCount = countSeasonAwards(items)
  if (awardCount > raceCount) {
    return `${raceCount} ${raceCount === 1 ? 'race' : 'races'} · ${awardCount} awards`
  }
  return `${raceCount} ${raceCount === 1 ? 'trophy' : 'trophies'}`
}

function CleanWebCardItem({
  item,
  timeZone,
  viewerCustomerId,
  onInspect,
}: {
  item: TrophyDisplayItem
  timeZone: string
  viewerCustomerId: number | null
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const dentistryTooltipId = useId()

  const trimmedClass = item.carClassName.trim()
  const classColor = trimmedClass ? getCarClassAccent(trimmedClass) : null
  const specialLabel = formatSpecialLabel(item)
  const durationLabel =
    typeof item.raceDurationMins === 'number' && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''

  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const seriesLabel =
    item.seriesName && item.seriesName.trim().toLowerCase() !== item.eventName.trim().toLowerCase()
      ? item.seriesName.trim()
      : null
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined
  const footerLabel = item.teamName || item.seasonLabel

  const topAccentClass = item.isDual
    ? TOP_ACCENT_DUAL[item.primaryTier]
    : item.podium
      ? TOP_ACCENT_PODIUM[item.primaryTier]
      : TOP_ACCENT_DENTISTRY[item.primaryTier]

  const renderClassPill = () =>
    trimmedClass && classColor ? (
      <span className={styles.classPill}>
        <span
          className={styles.classDot}
          style={{ backgroundColor: classColor }}
          aria-hidden="true"
        />
        <span>{trimmedClass}</span>
      </span>
    ) : null

  const renderSpecialPill = () =>
    specialLabel ? (
      <span className={styles.specialPill}>
        <SpecialStarIcon />
        <span>{specialLabel}</span>
      </span>
    ) : null

  return (
    <article
      className={`${styles.card} ${item.isMarquee ? styles.cardMarquee : ''}`}
      data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
      data-trophy-tier={item.primaryTier.toLowerCase()}
    >
      <div className={`${styles.topAccent} ${topAccentClass}`} aria-hidden="true" />

      {item.isDual && item.podium && item.dentistry ? (
        <div className={`${styles.awardBand} ${styles.awardBandDual}`}>
          <div className={styles.dualGrid}>
            <div className={styles.dualSlot}>
              <div className={styles.dualSlotTop}>
                <div
                  className={`${styles.iconTile} ${styles.iconTileSm} ${TILE_TIER_CLASSES[item.podium.tier]}`}
                >
                  <FlatPodiumIcon
                    tier={item.podium.tier}
                    position={item.podium.finishPositionInClass}
                    className={styles.emblemSvg}
                  />
                </div>
                <div className={styles.dualSlotMeta}>
                  <span className={styles.dualSlotTitle}>
                    {formatTrophyTierLabel(item.podium.tier)} Podium
                  </span>
                  {durationLabel && <span className={styles.dualSlotSub}>{durationLabel}</span>}
                </div>
              </div>
              <div className={styles.dualBadgeWrap}>
                <span
                  className={`${styles.tierPill} ${TIER_PILL_CLASSES[item.podium.tier]}`}
                  aria-label={formatPodiumAccessibleLabel(
                    item.podium.finishPositionInClass,
                    item.podium.carsInClass,
                    item.podium.carClassName
                  )}
                >
                  {formatPodiumBadge(
                    item.podium.finishPositionInClass,
                    item.podium.carsInClass,
                    item.podium.carClassName
                  )}
                </span>
              </div>
            </div>

            <div className={styles.dualDivider} aria-hidden="true" />

            <div className={styles.dualSlot}>
              <div className={styles.dualSlotTop}>
                <div
                  className={`${styles.iconTile} ${styles.iconTileSm} ${TILE_TIER_CLASSES[item.dentistry.tier]}`}
                >
                  <FlatDentistryIcon tier={item.dentistry.tier} className={styles.emblemSvg} />
                </div>
                <div className={styles.dualSlotMeta}>
                  <span className={styles.dualSlotTitle}>Clean Driving</span>
                  <span className={styles.dualSlotSub}>
                    {formatDentistrySummary(
                      item.dentistry.award.incidents,
                      item.dentistry.raceDurationMins
                    )}
                  </span>
                </div>
              </div>
              <div className={styles.dualBadgeWrap}>
                <Tooltip
                  id={dentistryTooltipId}
                  content={DENTISTRY_AWARD_EXPLANATION}
                  position="bottom"
                  multiline
                >
                  <span
                    className={styles.dentistryPill}
                    tabIndex={0}
                    aria-describedby={dentistryTooltipId}
                  >
                    {formatDentistryBadge(item.dentistry.award)}
                  </span>
                </Tooltip>
              </div>
            </div>
          </div>

          <div className={styles.dualMetaTags}>
            <span className={styles.doubleTag}>Double Award</span>
            {renderClassPill()}
            {renderSpecialPill()}
          </div>
        </div>
      ) : item.podium ? (
        <div className={`${styles.awardBand} ${styles.awardBandSingle}`}>
          <div
            className={`${styles.iconTile} ${styles.iconTileLg} ${TILE_TIER_CLASSES[item.podium.tier]}`}
          >
            <FlatPodiumIcon
              tier={item.podium.tier}
              position={item.podium.finishPositionInClass}
              className={styles.emblemSvg}
            />
          </div>
          <div className={styles.awardCopy}>
            <div className={styles.badgeRow}>
              <span
                className={`${styles.tierPill} ${TIER_PILL_CLASSES[item.podium.tier]}`}
                aria-label={formatPodiumAccessibleLabel(
                  item.podium.finishPositionInClass,
                  item.podium.carsInClass,
                  item.podium.carClassName
                )}
              >
                {formatPodiumBadge(
                  item.podium.finishPositionInClass,
                  item.podium.carsInClass,
                  item.podium.carClassName
                )}
              </span>
              {renderClassPill()}
              {renderSpecialPill()}
            </div>
            <div className={styles.awardSubline}>
              <span className={styles.awardKind}>
                {formatTrophyTierLabel(item.podium.tier)} Podium
              </span>
              {durationLabel && (
                <>
                  <span className={styles.sep} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.tabular}>{durationLabel}</span>
                </>
              )}
            </div>
          </div>
        </div>
      ) : item.dentistry ? (
        <div className={`${styles.awardBand} ${styles.awardBandSingle}`}>
          <div
            className={`${styles.iconTile} ${styles.iconTileLg} ${TILE_TIER_CLASSES[item.dentistry.tier]}`}
          >
            <FlatDentistryIcon tier={item.dentistry.tier} className={styles.emblemSvg} />
          </div>
          <div className={styles.awardCopy}>
            <div className={styles.badgeRow}>
              <Tooltip
                id={dentistryTooltipId}
                content={DENTISTRY_AWARD_EXPLANATION}
                position="bottom"
                multiline
              >
                <span
                  className={styles.dentistryPill}
                  tabIndex={0}
                  aria-describedby={dentistryTooltipId}
                >
                  {formatDentistryBadge(item.dentistry.award)}
                </span>
              </Tooltip>
              {renderClassPill()}
              {renderSpecialPill()}
            </div>
            <div className={styles.awardSubline}>
              <span className={styles.awardKind}>Clean Driving</span>
              <span className={styles.sep} aria-hidden="true">
                ·
              </span>
              <span className={styles.tabular}>
                {formatDentistrySummary(
                  item.dentistry.award.incidents,
                  item.dentistry.raceDurationMins
                )}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      <div className={styles.cardBody}>
        <h3 className={styles.eventTitle}>{item.eventName}</h3>

        <div className={styles.metaStack}>
          <div className={styles.trackLine} title={trackLabel}>
            {trackLabel}
          </div>
          {seriesLabel && (
            <div className={styles.seriesLine} title={seriesLabel}>
              {seriesLabel}
            </div>
          )}
          <div className={styles.metaRow}>
            <span className={styles.dateDuration}>
              {formattedDate && <time dateTime={isoDate}>{formattedDate}</time>}
              {formattedDate && durationLabel && (
                <span className={styles.sep} aria-hidden="true">
                  ·
                </span>
              )}
              {durationLabel && <span className={styles.tabular}>{durationLabel}</span>}
            </span>
            {item.strengthOfField > 0 && (
              <span className={styles.sofChip}>
                SOF {item.strengthOfField.toLocaleString('en-US')}
              </span>
            )}
          </div>
        </div>

        <div className={styles.driversSection}>
          <div className={styles.sectionLabel}>Teammates</div>
          <DriverAvatarChips drivers={item.drivers} viewerCustomerId={viewerCustomerId} size="md" />
        </div>
      </div>

      <footer className={styles.cardFooter}>
        <span className={styles.teamName} title={footerLabel}>
          {footerLabel}
        </span>
        <div className={styles.footerActions}>
          <button
            type="button"
            className={styles.inspectButton}
            onClick={() => onInspect(item)}
            aria-label={`Inspect trophy details for ${item.eventName}`}
          >
            <Maximize2 size={12} aria-hidden="true" />
            <span>Inspect</span>
          </button>
          <a
            href={item.iracingResultUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.resultLink}
            aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
          >
            <span>iRacing Result #{item.subsessionId}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      </footer>
    </article>
  )
}

function SeasonSection({
  group,
  timeZone,
  viewerCustomerId,
  onInspect,
}: {
  group: TrophySeasonGroup
  timeZone: string
  viewerCustomerId: number | null
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const headingId = useId()

  return (
    <section className={styles.seasonSection} aria-labelledby={headingId}>
      <header className={styles.seasonHeader}>
        <h2 id={headingId} className={styles.seasonTitle}>
          {group.seasonLabel}
        </h2>
        <span className={styles.seasonCount}>{formatSeasonCount(group.items)}</span>
        <span className={styles.seasonRule} aria-hidden="true" />
      </header>
      <div className={styles.grid}>
        {group.items.map((item) => (
          <CleanWebCardItem
            key={item.itemId}
            item={item}
            timeZone={timeZone}
            viewerCustomerId={viewerCustomerId}
            onInspect={onInspect}
          />
        ))}
      </div>
    </section>
  )
}

export default function CleanWebCardsView({
  items,
  timeZone,
  viewerCustomerId,
  onInspect,
}: TrophyRoomViewProps) {
  if (items.length === 0) {
    return (
      <section
        className={styles.root}
        aria-label="Team podium trophies and dentistry awards"
        data-view-concept="d"
      >
        <div className={styles.emptyState}>
          No SRG honors match the current filters. Clear a filter to view the full Trophy Room.
        </div>
      </section>
    )
  }

  const seasonGroups = groupTrophyDisplayItemsBySeason(items)

  return (
    <section
      className={styles.root}
      aria-label="Team podium trophies and dentistry awards"
      data-view-concept="d"
    >
      {seasonGroups.map((group) => (
        <SeasonSection
          key={group.seasonLabel}
          group={group}
          timeZone={timeZone}
          viewerCustomerId={viewerCustomerId}
          onInspect={onInspect}
        />
      ))}
    </section>
  )
}
