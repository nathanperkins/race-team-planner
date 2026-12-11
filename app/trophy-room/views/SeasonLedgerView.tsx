'use client'

import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { useId, useMemo, useState, type CSSProperties, type MouseEvent } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyDriverDisplay,
  type TrophyTier,
} from '@/lib/trophy-utils'
import {
  DriverAvatarChips,
  formatRaceDate,
  getCarClassAccent,
  getDriverColor,
  getDriverInitials,
  isSafeAvatarUrl,
} from './shared'
import styles from './SeasonLedgerView.module.css'
import type { TrophyRoomViewProps } from './types'

interface TierVisualMeta {
  label: string
  accent: string
  dot: string
  pillBg: string
  pillBorder: string
  pillText: string
  iconFill: string
  drawerTint: string
}

const TIER_META: Record<TrophyTier, TierVisualMeta> = {
  GOLD: {
    label: 'Gold',
    accent: '#f59e0b',
    dot: '#fbbf24',
    pillBg: 'rgba(245, 158, 11, 0.15)',
    pillBorder: 'rgba(251, 191, 36, 0.42)',
    pillText: '#fde68a',
    iconFill: '#fbbf24',
    drawerTint: 'rgba(245, 158, 11, 0.08)',
  },
  SILVER: {
    label: 'Silver',
    accent: '#cbd5e1',
    dot: '#e2e8f0',
    pillBg: 'rgba(203, 213, 225, 0.13)',
    pillBorder: 'rgba(203, 213, 225, 0.36)',
    pillText: '#f1f5f9',
    iconFill: '#e2e8f0',
    drawerTint: 'rgba(203, 213, 225, 0.07)',
  },
  BRONZE: {
    label: 'Bronze',
    accent: '#ea8c38',
    dot: '#fb923c',
    pillBg: 'rgba(234, 140, 56, 0.15)',
    pillBorder: 'rgba(251, 146, 60, 0.4)',
    pillText: '#fed7aa',
    iconFill: '#fb923c',
    drawerTint: 'rgba(234, 140, 56, 0.08)',
  },
}

const MAX_STACK_AVATARS = 3

interface SeasonTeamSummary {
  podiumGold: number
  podiumSilver: number
  podiumBronze: number
  dentistryTotal: number
  uniqueRaceCount: number
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const normalized = hex.replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return null
  }
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  }
}

function getCarClassPillStyle(carClassName: string): CSSProperties {
  const hex = getCarClassAccent(carClassName)
  const rgb = parseHexColor(hex)
  if (!rgb) {
    return {}
  }

  const textR = Math.round(rgb.r + (255 - rgb.r) * 0.65)
  const textG = Math.round(rgb.g + (255 - rgb.g) * 0.65)
  const textB = Math.round(rgb.b + (255 - rgb.b) * 0.65)

  return {
    backgroundColor: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.15)`,
    borderColor: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.38)`,
    color: `rgb(${textR}, ${textG}, ${textB})`,
  }
}

/**
 * Computes strictly team-wide season totals across the season's visible items.
 * Intentionally never computes per-driver counts or rankings.
 */
function computeSeasonTeamSummary(seasonItems: readonly TrophyDisplayItem[]): SeasonTeamSummary {
  const uniqueRaceIds = new Set<string>()
  let podiumGold = 0
  let podiumSilver = 0
  let podiumBronze = 0
  let dentistryTotal = 0

  for (const item of seasonItems) {
    uniqueRaceIds.add(item.raceResultId)
    if (item.podium) {
      if (item.podium.tier === 'GOLD') podiumGold += 1
      else if (item.podium.tier === 'SILVER') podiumSilver += 1
      else podiumBronze += 1
    }
    if (item.dentistry) {
      dentistryTotal += 1
    }
  }

  return {
    podiumGold,
    podiumSilver,
    podiumBronze,
    dentistryTotal,
    uniqueRaceCount: uniqueRaceIds.size,
  }
}

function MiniTrophyIcon({ color }: { color: string }) {
  return (
    <svg
      className={styles.inlineIcon}
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M7 4H17V10C17 13.3 14.8 15.8 12 16C9.2 15.8 7 13.3 7 10V4Z"
        fill={color}
        fillOpacity="0.28"
        stroke={color}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M7 6H4.5C4.5 9.2 5.6 11 7.6 11.4M17 6H19.5C19.5 9.2 18.4 11 16.4 11.4"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path d="M12 16V19.5M8.5 20H15.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

function MiniDentistryIcon() {
  return (
    <svg
      className={styles.inlineIcon}
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8.5 4.5C6.2 4.5 5 6.5 5.6 9.2C6 11.3 6.8 15.4 7.8 18C8.3 19.3 9.6 19.3 10.2 17.8L11.4 14.5C11.7 13.7 12.3 13.7 12.6 14.5L13.8 17.8C14.4 19.3 15.7 19.3 16.2 18C17.2 15.4 18 11.3 18.4 9.2C19 6.5 17.8 4.5 15.5 4.5C14.1 4.5 13 5.4 12 5.4C11 5.4 9.9 4.5 8.5 4.5Z"
        fill="rgba(52, 211, 153, 0.24)"
        stroke="#6ee7b7"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M19.2 3L19.9 4.7L21.6 5.4L19.9 6.1L19.2 7.8L18.5 6.1L16.8 5.4L18.5 4.7Z"
        fill="#a7f3d0"
      />
    </svg>
  )
}

function CrewAvatarCircle({
  driver,
  isViewer,
}: {
  driver: TrophyDriverDisplay
  isViewer: boolean
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const safeSrc = isSafeAvatarUrl(driver.image) ? driver.image.trim() : null
  const showImage = Boolean(safeSrc && failedSrc !== safeSrc)

  return (
    <span
      className={`${styles.avatarCircle} ${isViewer ? styles.avatarViewer : ''}`}
      style={showImage ? undefined : { backgroundColor: getDriverColor(driver.custId) }}
      title={isViewer ? `${driver.name} (You)` : driver.name}
    >
      {showImage && safeSrc ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={safeSrc}
          alt=""
          referrerPolicy="no-referrer"
          className={styles.avatarImg}
          onError={() => setFailedSrc(safeSrc)}
        />
      ) : (
        getDriverInitials(driver.name)
      )}
    </span>
  )
}

function CrewAvatarStack({
  drivers,
  viewerCustomerId,
}: {
  drivers: readonly TrophyDriverDisplay[]
  viewerCustomerId: number | null
}) {
  const labelId = useId()
  const popoverId = useId()

  if (drivers.length === 0) {
    return <span className={styles.crewEmpty}>Team entry</span>
  }

  const visibleDrivers = drivers.slice(0, MAX_STACK_AVATARS)
  const overflowCount = drivers.length - visibleDrivers.length
  const fullNames = drivers.map((driver) => driver.name).join(', ')

  return (
    <div
      className={styles.avatarStackWrap}
      role="group"
      tabIndex={0}
      aria-labelledby={labelId}
      aria-describedby={popoverId}
    >
      <span id={labelId} className={styles.srOnly}>
        Teammates: {fullNames}
      </span>
      <div className={styles.avatarStack} aria-hidden="true">
        {visibleDrivers.map((driver) => {
          const isViewer =
            typeof viewerCustomerId === 'number' &&
            Number.isFinite(viewerCustomerId) &&
            driver.custId === viewerCustomerId

          return <CrewAvatarCircle key={driver.custId} driver={driver} isViewer={isViewer} />
        })}
        {overflowCount > 0 && (
          <span className={`${styles.avatarCircle} ${styles.avatarOverflow}`} title={fullNames}>
            +{overflowCount}
          </span>
        )}
      </div>
      <div id={popoverId} className={styles.crewPopover} role="tooltip">
        <div className={styles.crewPopoverLabel}>Crew on this entry</div>
        <div className={styles.crewPopoverNames}>{fullNames}</div>
      </div>
    </div>
  )
}

interface SeasonLedgerRowProps {
  item: TrophyDisplayItem
  isOpen: boolean
  timeZone: string
  viewerCustomerId: number | null
  onToggle: (itemId: string) => void
  onInspect: (item: TrophyDisplayItem) => void
}

function SeasonLedgerRow({
  item,
  isOpen,
  timeZone,
  viewerCustomerId,
  onToggle,
  onInspect,
}: SeasonLedgerRowProps) {
  const drawerDomId = useId()
  const dentistryTooltipId = useId()

  const isDentistryOnly = !item.podium && Boolean(item.dentistry)
  const primaryMeta = TIER_META[item.primaryTier]
  const rowAccent = isDentistryOnly ? '#10b981' : primaryMeta.accent
  const classPillStyle = getCarClassPillStyle(item.carClassName)
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined
  const sofFormatted =
    typeof item.strengthOfField === 'number' && item.strengthOfField > 0
      ? item.strengthOfField.toLocaleString('en-US')
      : '—'
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''
  const trackFull = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName

  const trimmedClassName = item.carClassName.trim()
  const lapsLabel =
    item.lapsComplete !== null && item.lapsComplete > 0
      ? `${item.lapsComplete.toLocaleString('en-US')} laps`
      : ''
  const formatMetaSummary = [durationLabel, lapsLabel].filter(Boolean).join(' · ')

  const podiumPositionText = item.podium
    ? item.podium.carsInClass > 0
      ? `P${item.podium.finishPositionInClass}/${item.podium.carsInClass}`
      : `P${item.podium.finishPositionInClass}`
    : ''

  const handleRowClick = (event: MouseEvent<HTMLTableRowElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest('button, a, [tabindex], [role="tooltip"]')
    ) {
      return
    }
    const selection = typeof window !== 'undefined' ? window.getSelection() : null
    if (selection && selection.toString().length > 0) {
      return
    }
    onToggle(item.itemId)
  }

  return (
    <tbody
      role="rowgroup"
      className={`${styles.rowGroup} ${isOpen ? styles.isOpen : ''}`}
      data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
      data-trophy-tier={item.primaryTier.toLowerCase()}
      style={{ '--row-accent': rowAccent } as CSSProperties}
    >
      <tr role="row" className={styles.rowMain} onClick={handleRowClick}>
        <td role="cell" className={styles.colChevron}>
          <button
            type="button"
            className={styles.chevronBtn}
            aria-expanded={isOpen}
            aria-controls={drawerDomId}
            aria-label={`${isOpen ? 'Collapse' : 'Expand'} details for ${item.eventName}`}
            title={isOpen ? 'Collapse details' : 'Expand details'}
            onClick={() => onToggle(item.itemId)}
          >
            <ChevronRight size={15} className={styles.chevronSvg} aria-hidden="true" />
          </button>
        </td>

        <td role="cell" className={styles.colAwards}>
          {item.podium && (
            <span
              className={styles.badgePodium}
              style={{
                backgroundColor: TIER_META[item.podium.tier].pillBg,
                borderColor: TIER_META[item.podium.tier].pillBorder,
                color: TIER_META[item.podium.tier].pillText,
              }}
              title={`${formatPodiumAccessibleLabel(
                item.podium.finishPositionInClass,
                item.podium.carsInClass,
                item.podium.carClassName
              )} (${formatTrophyTierLabel(item.podium.tier)} Podium)`}
              aria-label={`${formatPodiumAccessibleLabel(
                item.podium.finishPositionInClass,
                item.podium.carsInClass,
                item.podium.carClassName
              )} (${formatTrophyTierLabel(item.podium.tier)} Podium)`}
            >
              <MiniTrophyIcon color={TIER_META[item.podium.tier].iconFill} />
              <span className={styles.nums}>{podiumPositionText}</span>
            </span>
          )}

          {item.dentistry && (
            <Tooltip
              id={dentistryTooltipId}
              content={DENTISTRY_AWARD_EXPLANATION}
              position="bottom"
              multiline
            >
              <span
                className={styles.badgeDentistry}
                tabIndex={0}
                aria-describedby={dentistryTooltipId}
                aria-label={`${formatTrophyTierLabel(item.dentistry.tier)} Dentistry Award, ${item.dentistry.award.incidentsPerHour.toFixed(2)} incidents per hour`}
              >
                <span
                  className={styles.dentPip}
                  style={{ backgroundColor: TIER_META[item.dentistry.tier].dot }}
                  aria-hidden="true"
                />
                <MiniDentistryIcon />
                <span className={styles.nums}>
                  {item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr
                </span>
              </span>
            </Tooltip>
          )}
        </td>

        <td role="cell" className={styles.colEvent}>
          <span className={styles.eventTitleRow}>
            <button
              type="button"
              className={styles.eventTitleBtn}
              onClick={() => onInspect(item)}
              aria-label={`Inspect ${item.eventName}`}
            >
              {item.eventName}
            </button>
            {item.isMarquee && (
              <span
                className={styles.marqueePill}
                title={
                  durationLabel
                    ? `${durationLabel} Marquee Endurance Event`
                    : 'Marquee Endurance Event'
                }
              >
                ★ {durationLabel || 'Special'}
              </span>
            )}
          </span>
          <span className={styles.trackInline} title={item.trackName}>
            <span className={styles.trackDot} aria-hidden="true">
              ·
            </span>
            <span className={styles.trackNameText}>{item.trackName}</span>
          </span>
        </td>

        <td role="cell" className={styles.colCrew}>
          <CrewAvatarStack drivers={item.drivers} viewerCustomerId={viewerCustomerId} />
        </td>

        <td role="cell" className={`${styles.colMeta} ${styles.nums}`}>
          <span className={styles.metaPrimaryLine}>
            {trimmedClassName && (
              <>
                <span className={styles.classTag} style={classPillStyle} title={trimmedClassName}>
                  {trimmedClassName}
                </span>
                <span className={styles.metaSep} aria-hidden="true">
                  ·
                </span>
              </>
            )}
            <span className={styles.metaSof} title="Split Strength of Field">
              {sofFormatted}
            </span>
          </span>
          {formattedDate && (
            <>
              <span className={styles.metaSepDesktop} aria-hidden="true">
                ·
              </span>
              <time dateTime={isoDate} className={styles.metaDate}>
                {formattedDate}
              </time>
            </>
          )}
        </td>

        <td role="cell" className={styles.colAction}>
          <button
            type="button"
            className={styles.inspectBtn}
            onClick={() => onInspect(item)}
            aria-label={`Inspect trophy details for ${item.eventName}`}
          >
            Inspect
          </button>
        </td>
      </tr>

      <tr role="row" className={styles.drawerRow} aria-hidden={!isOpen}>
        <td role="cell" colSpan={6} className={styles.drawerCell}>
          <div
            id={drawerDomId}
            className={styles.drawer}
            role="region"
            aria-label={`Details for ${item.eventName}`}
          >
            <div
              className={styles.drawerInner}
              style={{ '--drawer-guide': rowAccent } as CSSProperties}
            >
              <div className={styles.drawerContent}>
                <div className={styles.drawerGrid}>
                  <div className={styles.detailBlock}>
                    <div className={styles.detailLabel}>SRG Team</div>
                    <div className={styles.detailValue}>{item.teamName || 'SRG Team Entry'}</div>
                  </div>

                  <div className={styles.detailBlock}>
                    <div className={styles.detailLabel}>Class &amp; Format</div>
                    <div className={`${styles.detailValue} ${styles.detailClassRow}`}>
                      {trimmedClassName && (
                        <span
                          className={`${styles.classTag} ${styles.classTagFull}`}
                          style={classPillStyle}
                        >
                          {trimmedClassName}
                        </span>
                      )}
                      {formatMetaSummary && (
                        <span className={`${styles.detailSecondary} ${styles.nums}`}>
                          {formatMetaSummary}
                        </span>
                      )}
                      {!trimmedClassName && !formatMetaSummary && (
                        <span className={styles.detailSecondary}>—</span>
                      )}
                    </div>
                  </div>

                  <div className={styles.detailBlock}>
                    <div className={styles.detailLabel}>Track &amp; Config</div>
                    <div className={styles.detailValue}>{trackFull}</div>
                  </div>

                  <div className={styles.detailBlock}>
                    <div className={styles.detailLabel}>Date &amp; Split SOF</div>
                    <div className={`${styles.detailValue} ${styles.nums}`}>
                      {formattedDate ? `${formattedDate} · ` : ''}SOF {sofFormatted}
                    </div>
                  </div>
                </div>

                <div
                  className={`${styles.breakdownRow} ${item.isDual ? styles.breakdownDual : ''}`}
                >
                  {item.podium && (
                    <div
                      className={styles.breakdownCard}
                      style={{
                        backgroundColor: TIER_META[item.podium.tier].drawerTint,
                        borderColor: TIER_META[item.podium.tier].pillBorder,
                      }}
                    >
                      <div
                        className={styles.breakdownHead}
                        style={{ color: TIER_META[item.podium.tier].pillText }}
                      >
                        <MiniTrophyIcon color={TIER_META[item.podium.tier].iconFill} />
                        <span>{formatTrophyTierLabel(item.podium.tier)} Podium Trophy</span>
                      </div>
                      <div className={styles.breakdownDetail}>
                        Finished{' '}
                        <strong className={styles.strongLight}>
                          {formatPodiumBadge(
                            item.podium.finishPositionInClass,
                            item.podium.carsInClass,
                            item.podium.carClassName
                          )}
                        </strong>
                        {item.strengthOfField > 0 && (
                          <>
                            {' '}
                            · Split SOF <span className={styles.nums}>{sofFormatted}</span>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {item.dentistry && (
                    <div className={`${styles.breakdownCard} ${styles.breakdownDentistry}`}>
                      <div className={`${styles.breakdownHead} ${styles.breakdownDentTitle}`}>
                        <span
                          className={styles.dentPip}
                          style={{ backgroundColor: TIER_META[item.dentistry.tier].dot }}
                          aria-hidden="true"
                        />
                        <MiniDentistryIcon />
                        <span>{formatTrophyTierLabel(item.dentistry.tier)} Dentistry Award</span>
                      </div>
                      <div className={styles.breakdownDetail}>
                        <strong className={`${styles.strongLight} ${styles.nums}`}>
                          {item.dentistry.award.incidents}x
                        </strong>{' '}
                        across{' '}
                        <strong className={`${styles.strongLight} ${styles.nums}`}>
                          {formatTrophyDuration(item.dentistry.raceDurationMins)}
                        </strong>{' '}
                        ={' '}
                        <strong className={`${styles.dentRate} ${styles.nums}`}>
                          {item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr
                        </strong>
                        <span className={styles.cutoffNote}>
                          Cutoffs: Gold &lt; {DENTISTRY_THRESHOLDS.GOLD}x/hr · Silver &lt;{' '}
                          {DENTISTRY_THRESHOLDS.SILVER}x/hr · Bronze &lt;{' '}
                          {DENTISTRY_THRESHOLDS.BRONZE}x/hr
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className={styles.drawerBottom}>
                  <div className={styles.rosterSection}>
                    <div className={styles.detailLabel}>Teammates on this Entry</div>
                    <div className={styles.rosterChipsWrap}>
                      <DriverAvatarChips
                        drivers={item.drivers}
                        viewerCustomerId={viewerCustomerId}
                        size="md"
                      />
                    </div>
                  </div>

                  <div className={styles.drawerActions}>
                    <button
                      type="button"
                      className={styles.actionSecondary}
                      tabIndex={isOpen ? undefined : -1}
                      onClick={() => onInspect(item)}
                    >
                      Open Spotlight
                    </button>
                    <a
                      href={item.iracingResultUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.actionPrimary}
                      tabIndex={isOpen ? undefined : -1}
                      aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
                    >
                      <span>iRacing Result #{item.subsessionId}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </td>
      </tr>
    </tbody>
  )
}

function SeasonMiniTotals({ summary }: { summary: SeasonTeamSummary }) {
  const entries: {
    key: string
    label: string
    dotColor: string
    className: string
    title: string
  }[] = []

  if (summary.podiumGold > 0) {
    entries.push({
      key: 'gold',
      label: `${summary.podiumGold} Gold`,
      dotColor: '#fbbf24',
      className: styles.seasonStatGold,
      title: 'Team Gold podiums in this season',
    })
  }
  if (summary.podiumSilver > 0) {
    entries.push({
      key: 'silver',
      label: `${summary.podiumSilver} Silver`,
      dotColor: '#e2e8f0',
      className: styles.seasonStatSilver,
      title: 'Team Silver podiums in this season',
    })
  }
  if (summary.podiumBronze > 0) {
    entries.push({
      key: 'bronze',
      label: `${summary.podiumBronze} Bronze`,
      dotColor: '#fb923c',
      className: styles.seasonStatBronze,
      title: 'Team Bronze podiums in this season',
    })
  }
  if (summary.dentistryTotal > 0) {
    entries.push({
      key: 'dentistry',
      label: `${summary.dentistryTotal} Dentistry`,
      dotColor: '#34d399',
      className: styles.seasonStatDent,
      title: 'Team Dentistry Awards in this season',
    })
  }

  return (
    <div className={`${styles.seasonStats} ${styles.nums}`} aria-label="Season team award totals">
      {entries.map((entry, index) => (
        <span
          key={entry.key}
          className={`${styles.seasonStat} ${entry.className}`}
          title={entry.title}
        >
          {index > 0 && (
            <span className={styles.seasonSep} aria-hidden="true">
              ·
            </span>
          )}
          <span
            className={styles.statDot}
            style={{ backgroundColor: entry.dotColor }}
            aria-hidden="true"
          />
          <span>{entry.label}</span>
        </span>
      ))}
    </div>
  )
}

/**
 * View F — Season Ledger with Expandable Rows (Table View 2).
 * Calm, season-grouped ledger with single-line scannable rows, overlapping crew avatars,
 * and smooth inline expandable detail drawers.
 */
export default function SeasonLedgerView({
  items,
  timeZone,
  viewerCustomerId,
  paired,
  onInspect,
}: TrophyRoomViewProps) {
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())

  const groups = useMemo(() => groupTrophyDisplayItemsBySeason(items), [items])

  const visibleOpenCount = useMemo(
    () => items.reduce((count, item) => (expandedIds.has(item.itemId) ? count + 1 : count), 0),
    [items, expandedIds]
  )

  const allOpen = items.length > 0 && visibleOpenCount === items.length

  const openSummaryText =
    visibleOpenCount > 0
      ? `${visibleOpenCount} of ${items.length} expanded`
      : `${items.length} ${items.length === 1 ? 'entry' : 'entries'} · compact`

  const handleToggleRow = (itemId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) {
        next.delete(itemId)
      } else {
        next.add(itemId)
      }
      return next
    })
  }

  const handleToggleAll = () => {
    if (allOpen) {
      setExpandedIds(new Set())
      return
    }
    setExpandedIds(new Set(items.map((item) => item.itemId)))
  }

  if (items.length === 0) {
    return (
      <section
        className={styles.root}
        aria-label="Season ledger of team trophies"
        data-view-concept="f"
      >
        <div className={styles.emptyState}>
          No SRG honors match the current filters. Clear a filter to view the full Season Ledger.
        </div>
      </section>
    )
  }

  return (
    <section
      className={styles.root}
      aria-label="Season ledger of team trophies"
      data-view-concept="f"
    >
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <span className={styles.toolbarDot} aria-hidden="true" />
          <span className={styles.toolbarHint}>
            Expand any row for crew roster, track config &amp; Dentistry breakdown — or click{' '}
            <strong className={styles.toolbarHintStrong}>Inspect</strong> for Spotlight.
          </span>
        </div>

        <div className={styles.toolbarRight}>
          <span className={`${styles.openCount} ${styles.nums}`} aria-live="polite">
            {openSummaryText}
          </span>
          <button
            type="button"
            className={styles.expandAllBtn}
            aria-pressed={allOpen}
            disabled={items.length === 0}
            onClick={handleToggleAll}
          >
            <ChevronDown
              size={13}
              className={`${styles.expandAllIcon} ${allOpen ? styles.expandAllIconOpen : ''}`}
              aria-hidden="true"
            />
            <span>{allOpen ? 'Collapse All' : 'Expand All'}</span>
          </button>
        </div>
      </div>

      {groups.map((group) => {
        const summary = computeSeasonTeamSummary(group.items)
        const raceCount = summary.uniqueRaceCount
        const countLabel =
          !paired && group.items.length !== raceCount
            ? `${group.items.length} awards · ${raceCount} ${raceCount === 1 ? 'race' : 'races'}`
            : `${raceCount} ${raceCount === 1 ? 'race' : 'races'}`

        return (
          <section
            key={group.seasonLabel}
            className={styles.seasonCard}
            aria-label={group.seasonLabel}
          >
            <header className={styles.seasonBanner}>
              <div className={styles.seasonHeading}>
                <span className={styles.seasonBar} aria-hidden="true" />
                <h2 className={styles.seasonTitle}>{group.seasonLabel}</h2>
                <span className={`${styles.seasonCount} ${styles.nums}`}>{countLabel}</span>
              </div>
              <SeasonMiniTotals summary={summary} />
            </header>

            <table
              role="table"
              className={styles.ledgerTable}
              aria-label={`${group.seasonLabel} trophy ledger`}
            >
              <thead role="rowgroup" className={styles.tableHead}>
                <tr role="row" className={styles.colHeaders}>
                  <th role="columnheader" scope="col" className={styles.colHeaderCell}>
                    <span className={styles.srOnly}>Expand row</span>
                  </th>
                  <th role="columnheader" scope="col" className={styles.colHeaderCell}>
                    Awards
                  </th>
                  <th role="columnheader" scope="col" className={styles.colHeaderCell}>
                    Event &amp; Circuit
                  </th>
                  <th role="columnheader" scope="col" className={styles.colHeaderCell}>
                    Crew
                  </th>
                  <th
                    role="columnheader"
                    scope="col"
                    className={`${styles.colHeaderCell} ${styles.colHeaderRight}`}
                  >
                    Class · SOF · Date
                  </th>
                  <th
                    role="columnheader"
                    scope="col"
                    className={`${styles.colHeaderCell} ${styles.colHeaderRight}`}
                  >
                    Action
                  </th>
                </tr>
              </thead>

              {group.items.map((item) => (
                <SeasonLedgerRow
                  key={item.itemId}
                  item={item}
                  isOpen={expandedIds.has(item.itemId)}
                  timeZone={timeZone}
                  viewerCustomerId={viewerCustomerId}
                  onToggle={handleToggleRow}
                  onInspect={onInspect}
                />
              ))}
            </table>
          </section>
        )
      })}
    </section>
  )
}
