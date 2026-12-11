'use client'

import { useId, useMemo, useState } from 'react'
import { ExternalLink, Maximize2, RotateCcw } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  formatOrdinal,
  formatPodiumAccessibleLabel,
  formatTrophyDuration,
  formatTrophyTierLabel,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from '../TrophyEmblems'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import type { TrophyRoomViewProps } from './types'
import styles from './PaddockTableView.module.css'

type SortKey = 'date' | 'event' | 'tier' | 'sof'
type SortDir = 'asc' | 'desc'

interface SortState {
  key: SortKey
  dir: SortDir
}

const DEFAULT_SORT: SortState = {
  key: 'date',
  dir: 'desc',
}

const DEFAULT_SORT_DIRS: Record<SortKey, SortDir> = {
  date: 'desc',
  event: 'asc',
  tier: 'desc',
  sof: 'desc',
}

const SORT_LABELS: Record<SortKey, string> = {
  date: 'Date',
  event: 'Event',
  tier: 'Awards',
  sof: 'SOF',
}

const MOBILE_SORT_OPTIONS: readonly { key: SortKey; label: string }[] = [
  { key: 'date', label: 'Date' },
  { key: 'event', label: 'Event' },
  { key: 'tier', label: 'Awards' },
  { key: 'sof', label: 'SOF' },
]

const ROW_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.tierGold,
  SILVER: styles.tierSilver,
  BRONZE: styles.tierBronze,
}

const PILL_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.pillGold,
  SILVER: styles.pillSilver,
  BRONZE: styles.pillBronze,
}

function tierWeight(tier: TrophyTier): number {
  switch (tier) {
    case 'GOLD':
      return 3
    case 'SILVER':
      return 2
    case 'BRONZE':
      return 1
  }
}

function toValidTimestamp(date: Date): number {
  const time = date.getTime()
  return Number.isFinite(time) ? time : 0
}

/**
 * Computes a deterministic prestige score for Awards-column sorting:
 * Primary tier (Gold > Silver > Bronze) -> Dual award bonus & secondary tier ->
 * Podium finish position (P1 > P2 > P3) -> Cleaner Dentistry rate (lower inc/hr first).
 */
function computePrestigeScore(item: TrophyDisplayItem): number {
  const podiumWeight = item.podium ? tierWeight(item.podium.tier) : 0
  const dentistryWeight = item.dentistry ? tierWeight(item.dentistry.tier) : 0
  const topWeight = Math.max(tierWeight(item.primaryTier), podiumWeight, dentistryWeight)
  const secondaryWeight = item.isDual ? Math.min(podiumWeight, dentistryWeight) : 0

  let score = topWeight * 10000
  if (item.isDual) {
    score += 2000 + secondaryWeight * 400
  }
  if (item.podium && Number.isFinite(item.podium.finishPositionInClass)) {
    score += Math.max(0, 4 - item.podium.finishPositionInClass) * 100
  }
  if (item.dentistry && Number.isFinite(item.dentistry.award.incidentsPerHour)) {
    score += Math.max(0, Math.round((5 - item.dentistry.award.incidentsPerHour) * 10))
  }
  return score
}

function countTotalAwards(items: readonly TrophyDisplayItem[]): number {
  let total = 0
  for (const item of items) {
    const count = (item.podium ? 1 : 0) + (item.dentistry ? 1 : 0)
    total += count > 0 ? count : 1
  }
  return total
}

function SortArrows() {
  return (
    <span className={styles.sortIcons} aria-hidden="true">
      <svg
        className={`${styles.sortArrow} ${styles.sortUp}`}
        viewBox="0 0 10 6"
        width="9"
        height="6"
      >
        <path d="M5 0.5L9.2 5.5H0.8L5 0.5Z" fill="currentColor" />
      </svg>
      <svg
        className={`${styles.sortArrow} ${styles.sortDown}`}
        viewBox="0 0 10 6"
        width="9"
        height="6"
      >
        <path d="M5 5.5L0.8 0.5H9.2L5 5.5Z" fill="currentColor" />
      </svg>
    </span>
  )
}

interface PaddockRowProps {
  item: TrophyDisplayItem
  rowIndex: number
  totalRows: number
  timeZone: string
  viewerCustomerId: number | null
  viewId: string
  onInspect: (item: TrophyDisplayItem) => void
}

function PaddockTableRow({
  item,
  rowIndex,
  totalRows,
  timeZone,
  viewerCustomerId,
  viewId,
  onInspect,
}: PaddockRowProps) {
  const dentistryTooltipId = useId()
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined
  const durationLabel =
    typeof item.raceDurationMins === 'number' && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''
  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const classDotColor = getCarClassAccent(item.carClassName)
  const sofLabel = item.strengthOfField > 0 ? item.strengthOfField.toLocaleString('en-US') : '—'
  const tooltipPosition = rowIndex === 0 && totalRows > 2 ? 'bottom' : 'top'

  const rowClassName = [
    styles.row,
    ROW_TIER_CLASSES[item.primaryTier],
    item.isMarquee ? styles.rowMarquee : '',
    item.isDual ? styles.rowDual : '',
  ]
    .filter(Boolean)
    .join(' ')

  const podiumPlaceText = item.podium
    ? Number.isFinite(item.podium.carsInClass) && item.podium.carsInClass > 0
      ? `${formatOrdinal(item.podium.finishPositionInClass)} of ${Math.trunc(item.podium.carsInClass)}`
      : formatOrdinal(item.podium.finishPositionInClass)
    : ''

  const dentistrySubMetric = item.dentistry
    ? `${item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr · ${item.dentistry.award.incidents}x`
    : ''

  return (
    <tr
      className={rowClassName}
      data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
      data-trophy-tier={item.primaryTier.toLowerCase()}
    >
      <td className={`${styles.td} ${styles.tdDate}`}>
        {formattedDate ? (
          <time dateTime={isoDate} className={`${styles.datePrimary} ${styles.tabular}`}>
            {formattedDate}
          </time>
        ) : (
          <span className={`${styles.datePrimary} ${styles.tabular}`}>—</span>
        )}
        {(item.seasonLabel || durationLabel) && (
          <div className={styles.dateMeta}>
            {item.seasonLabel && <span className={styles.seasonTag}>{item.seasonLabel}</span>}
            {durationLabel && (
              <span className={`${styles.durationTag} ${styles.tabular}`}>{durationLabel}</span>
            )}
          </div>
        )}
      </td>

      <td className={`${styles.td} ${styles.tdEvent}`}>
        <div className={styles.eventHead}>
          <span className={styles.eventName}>{item.eventName}</span>
          {item.isMarquee && (
            <span className={styles.marqueePill}>
              <span className={styles.marqueeStar} aria-hidden="true">
                ★
              </span>
              <span>Special</span>
            </span>
          )}
        </div>
        {trackLabel && (
          <div className={styles.trackSub} title={trackLabel}>
            {trackLabel}
          </div>
        )}
      </td>

      <td className={`${styles.td} ${styles.tdAwards}`}>
        <div className={styles.awardsStack}>
          {item.podium && (
            <span
              className={`${styles.awardPill} ${PILL_TIER_CLASSES[item.podium.tier]}`}
              aria-label={formatPodiumAccessibleLabel(
                item.podium.finishPositionInClass,
                item.podium.carsInClass,
                item.podium.carClassName
              )}
            >
              <PodiumTrophyEmblem
                tier={item.podium.tier}
                idSuffix={`${viewId}-${item.itemId}-podium`}
                className={styles.emblemSvg}
              />
              <span className={styles.awardText}>
                <span className={styles.awardMain}>{podiumPlaceText}</span>
                <span className={styles.awardSub}>Podium</span>
              </span>
            </span>
          )}

          {item.dentistry && (
            <Tooltip
              id={dentistryTooltipId}
              content={DENTISTRY_AWARD_EXPLANATION}
              position={tooltipPosition}
              multiline
            >
              <span
                className={`${styles.awardPill} ${styles.awardDentistry} ${PILL_TIER_CLASSES[item.dentistry.tier]}`}
                tabIndex={0}
                aria-describedby={dentistryTooltipId}
              >
                <DentistryAwardEmblem
                  tier={item.dentistry.tier}
                  idSuffix={`${viewId}-${item.itemId}-dentistry`}
                  className={styles.emblemSvg}
                />
                <span className={styles.awardText}>
                  <span className={styles.awardMain}>
                    {formatTrophyTierLabel(item.dentistry.tier)} Dentistry
                  </span>
                  {dentistrySubMetric && (
                    <span className={`${styles.awardSub} ${styles.tabular}`}>
                      {dentistrySubMetric}
                    </span>
                  )}
                </span>
              </span>
            </Tooltip>
          )}
        </div>
      </td>

      <td className={`${styles.td} ${styles.tdClass}`}>
        <div className={styles.classLine}>
          <span
            className={styles.classDot}
            style={{ backgroundColor: classDotColor }}
            aria-hidden="true"
          />
          <span className={styles.className}>{item.carClassName || 'Class'}</span>
        </div>
        <div className={`${styles.sofLine} ${styles.tabular}`}>
          <span className={styles.sofLabel}>SOF</span>
          <span className={styles.sofVal}>{sofLabel}</span>
        </div>
        {typeof item.lapsComplete === 'number' &&
          Number.isFinite(item.lapsComplete) &&
          item.lapsComplete > 0 && (
            <div className={`${styles.lapsSub} ${styles.tabular}`}>
              {item.lapsComplete.toLocaleString('en-US')} laps
            </div>
          )}
      </td>

      <td className={`${styles.td} ${styles.tdCrew}`}>
        {item.teamName && (
          <div className={styles.teamName} title={item.teamName}>
            {item.teamName}
          </div>
        )}
        <DriverAvatarChips drivers={item.drivers} viewerCustomerId={viewerCustomerId} size="md" />
      </td>

      <td className={`${styles.td} ${styles.tdActions}`}>
        <div className={styles.actionsGroup}>
          <button
            type="button"
            className={styles.inspectBtn}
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
            className={`${styles.resultLink} ${styles.tabular}`}
            aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
          >
            <span>iRacing Result #{item.subsessionId}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      </td>
    </tr>
  )
}

/**
 * Concept E — Paddock Honors Table (Sortable Table View 1).
 * Clean, airy dark-slate sortable data table on desktop with 6 columns and
 * responsive stacked table-cards with a compact sort bar below 768px.
 */
export default function PaddockTableView({
  items,
  timeZone,
  viewerCustomerId,
  paired,
  onInspect,
}: TrophyRoomViewProps) {
  const viewId = useId()
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT)

  const handleSortClick = (key: SortKey) => {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      }
      return { key, dir: DEFAULT_SORT_DIRS[key] }
    })
  }

  const handleResetSort = () => {
    setSort(DEFAULT_SORT)
  }

  const isDefaultSort = sort.key === DEFAULT_SORT.key && sort.dir === DEFAULT_SORT.dir

  const sortedItems = useMemo(() => {
    const indexed = items.map((item, originalIndex) => ({ item, originalIndex }))
    const mult = sort.dir === 'asc' ? 1 : -1

    indexed.sort((a, b) => {
      let diff = 0
      switch (sort.key) {
        case 'date':
          diff = toValidTimestamp(a.item.startTime) - toValidTimestamp(b.item.startTime)
          break
        case 'event':
          diff = a.item.eventName.localeCompare(b.item.eventName, undefined, {
            sensitivity: 'base',
          })
          break
        case 'tier':
          diff = computePrestigeScore(a.item) - computePrestigeScore(b.item)
          break
        case 'sof': {
          const aSof = Number.isFinite(a.item.strengthOfField) ? a.item.strengthOfField : 0
          const bSof = Number.isFinite(b.item.strengthOfField) ? b.item.strengthOfField : 0
          diff = aSof - bSof
          break
        }
      }

      if (diff !== 0) {
        return diff * mult
      }

      // Deterministic tie-breaker preserving original chronological & podium-before-dentistry order
      return a.originalIndex - b.originalIndex || a.item.itemId.localeCompare(b.item.itemId)
    })

    return indexed.map((entry) => entry.item)
  }, [items, sort])

  const totalAwards = useMemo(() => countTotalAwards(items), [items])
  const entryNoun = items.length === 1 ? 'entry' : 'entries'
  const awardNoun = totalAwards === 1 ? 'award' : 'awards'
  const countText =
    totalAwards > items.length
      ? `${items.length} ${entryNoun} · ${totalAwards} ${awardNoun}`
      : `${items.length} ${entryNoun}`

  const getAriaSort = (key: SortKey): 'ascending' | 'descending' | 'none' => {
    if (sort.key !== key) return 'none'
    return sort.dir === 'asc' ? 'ascending' : 'descending'
  }

  if (items.length === 0) {
    return (
      <section
        className={styles.root}
        aria-label="Team podium trophies and dentistry awards table"
        data-view-concept="e"
        data-paired={paired ? 'true' : 'false'}
      >
        <div className={styles.emptyState}>
          No SRG honors match the current filters. Clear a filter to view the full Paddock Honors
          Table.
        </div>
      </section>
    )
  }

  return (
    <section
      className={styles.root}
      aria-label="Team podium trophies and dentistry awards table"
      data-view-concept="e"
      data-paired={paired ? 'true' : 'false'}
    >
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <span className={styles.ledgerKicker}>Paddock Honors Ledger</span>
          <span className={styles.ledgerDivider} aria-hidden="true" />
          <span className={`${styles.ledgerCount} ${styles.tabular}`}>{countText}</span>
          <div className={styles.sortStatusGroup}>
            <span className={styles.sortStatus} aria-live="polite">
              <span>Sort:</span>
              <span className={styles.sortStatusVal}>
                {SORT_LABELS[sort.key]} {sort.dir === 'asc' ? '↑' : '↓'}
              </span>
            </span>
            {!isDefaultSort && (
              <button type="button" className={styles.resetSortPill} onClick={handleResetSort}>
                <RotateCcw size={12} aria-hidden="true" />
                <span>Reset Sort</span>
              </button>
            )}
          </div>
        </div>

        <div className={styles.dentistryLegend}>
          <span>Dentistry:</span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendDot} ${styles.legendGold}`} aria-hidden="true" />
            <span>Gold &lt; {DENTISTRY_THRESHOLDS.GOLD}x/hr</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendDot} ${styles.legendSilver}`} aria-hidden="true" />
            <span>Silver &lt; {DENTISTRY_THRESHOLDS.SILVER}x/hr</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendDot} ${styles.legendBronze}`} aria-hidden="true" />
            <span>Bronze &lt; {DENTISTRY_THRESHOLDS.BRONZE}x/hr</span>
          </span>
        </div>
      </div>

      <div className={styles.mobileSortBar} role="group" aria-label="Sort honors">
        <span className={styles.mobileSortLabel}>Sort:</span>
        {MOBILE_SORT_OPTIONS.map((option) => {
          const isActive = sort.key === option.key
          const directionLabel = sort.dir === 'asc' ? 'ascending' : 'descending'
          const ariaLabel = isActive
            ? `Sort by ${option.label}, currently ${directionLabel}`
            : `Sort by ${option.label}`
          return (
            <button
              key={option.key}
              type="button"
              className={styles.mobileSortBtn}
              aria-pressed={isActive}
              aria-label={ariaLabel}
              onClick={() => handleSortClick(option.key)}
            >
              <span>{option.label}</span>
              {isActive && (
                <span className={styles.mobileSortDir} aria-hidden="true">
                  {sort.dir === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className={styles.tableShell}>
        <div
          className={`${styles.tableScroll} ${sortedItems.length <= 2 ? styles.tableScrollCompact : ''}`}
        >
          <table className={styles.table} aria-label="SRG Paddock Honors Table">
            <thead className={styles.thead}>
              <tr>
                <th className={styles.th} scope="col" aria-sort={getAriaSort('date')}>
                  <button
                    type="button"
                    className={styles.sortBtn}
                    onClick={() => handleSortClick('date')}
                  >
                    <span>Date &amp; Season</span>
                    <SortArrows />
                  </button>
                </th>
                <th className={styles.th} scope="col" aria-sort={getAriaSort('event')}>
                  <button
                    type="button"
                    className={styles.sortBtn}
                    onClick={() => handleSortClick('event')}
                  >
                    <span>Event &amp; Track</span>
                    <SortArrows />
                  </button>
                </th>
                <th className={styles.th} scope="col" aria-sort={getAriaSort('tier')}>
                  <button
                    type="button"
                    className={styles.sortBtn}
                    onClick={() => handleSortClick('tier')}
                  >
                    <span>Awards</span>
                    <SortArrows />
                  </button>
                </th>
                <th className={styles.th} scope="col" aria-sort={getAriaSort('sof')}>
                  <button
                    type="button"
                    className={styles.sortBtn}
                    onClick={() => handleSortClick('sof')}
                  >
                    <span>Class &amp; SOF</span>
                    <SortArrows />
                  </button>
                </th>
                <th className={styles.th} scope="col">
                  <span>SRG Crew</span>
                </th>
                <th className={`${styles.th} ${styles.thActions}`} scope="col">
                  <span>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className={styles.tbody}>
              {sortedItems.map((item, rowIndex) => (
                <PaddockTableRow
                  key={item.itemId}
                  item={item}
                  rowIndex={rowIndex}
                  totalRows={sortedItems.length}
                  timeZone={timeZone}
                  viewerCustomerId={viewerCustomerId}
                  viewId={viewId}
                  onInspect={onInspect}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
