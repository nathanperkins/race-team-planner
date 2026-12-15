'use client'

import { Dices, ShieldCheck, X } from 'lucide-react'
import {
  type CSSProperties,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import Tooltip from '@/components/Tooltip'
import type {
  TrophyClubhouseCuration,
  TrophyClubhouseDualLayout,
  TrophyClubhouseJitter,
  TrophyClubhouseLabels,
  TrophyClubhousePlaqueLayout,
  TrophyClubhouseSizeMetric,
  TrophyRoomTypeFilter,
} from '@/lib/trophy-room-filters'
import {
  formatIncidentsPerHour,
  formatTrophyTierLabel,
  type TrophyDisplayItem,
} from '@/lib/trophy-utils'
import ClubhouseTrophyArtwork from './ClubhouseTrophyArtwork'
import ClubhouseTrophyWorkshop from './ClubhouseTrophyWorkshop'
import {
  CLUBHOUSE_BUCKET_LEGENDS,
  CLUBHOUSE_SHELF_CAPACITY,
  buildClubhouseEntries,
  curateClubhouseEntries,
  hashClubhouseSeed,
  type ClubhouseSizeBucket,
  type ClubhouseWallEntry,
} from './clubhouseTrophyCatalog'
import styles from './ClubhouseWallView.module.css'

interface ClubhouseWallViewProps {
  items: readonly TrophyDisplayItem[]
  typeFilter?: TrophyRoomTypeFilter
  timeZone?: string
  clubName?: string | null
  sizeMetric: TrophyClubhouseSizeMetric
  dualLayout: TrophyClubhouseDualLayout
  curation: TrophyClubhouseCuration
  plaqueLayout: TrophyClubhousePlaqueLayout
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
  isAdmin?: boolean
  showWorkshop?: boolean
  workshopDrawerId?: string
  onCloseWorkshop?: () => void
  onCurationChange: (next: TrophyClubhouseCuration) => void
  onInspect: (item: TrophyDisplayItem) => void
}

interface ShelfDisplayUnit {
  id: string
  isPair: boolean
  entries: ClubhouseWallEntry[]
  maxBucketRank: number
}

interface ShelfRowSpec {
  id: string
  stencil: string
  badgeText: string
  badgeTone: 'default' | 'gold' | 'emerald'
  units: ShelfDisplayUnit[]
  abovePlaques?: ClubhouseWallEntry[]
  isHero: boolean
  kindGroup: 'mixed' | 'podium' | 'dentistry'
}

type WallDisplayBand =
  | {
      type: 'wall'
      id: string
      stencil: string
      badgeText: string
      badgeTone: 'default' | 'gold' | 'emerald'
      entries: ClubhouseWallEntry[]
    }
  | {
      type: 'shelf'
      shelf: ShelfRowSpec
    }

const BUCKET_ORDER: Record<ClubhouseSizeBucket, number> = {
  small: 0,
  medium: 1,
  major: 2,
  monumental: 3,
}

function padShelfNum(n: number): string {
  return String(n).padStart(2, '0')
}

function buildMetaLine(entry: ClubhouseWallEntry): string {
  const year = entry.item.startTime.getUTCFullYear()
  if (entry.focusKind === 'DENTISTRY' && entry.item.dentistry) {
    return `${formatIncidentsPerHour(entry.item.dentistry.award.incidentsPerHour)} · ${year}`
  }
  const finish = entry.item.podium ? `P${entry.item.podium.finishPositionInClass}` : entry.tier
  return `${finish} · ${year}`
}

function groupShelfUnits(entries: readonly ClubhouseWallEntry[]): ShelfDisplayUnit[] {
  const units: ShelfDisplayUnit[] = []
  const byPairedRace = new Map<string, ShelfDisplayUnit>()

  for (const entry of entries) {
    const rank = BUCKET_ORDER[entry.visual.bucket]
    if (!entry.pairedRaceId) {
      units.push({
        id: entry.key,
        isPair: false,
        entries: [entry],
        maxBucketRank: rank,
      })
      continue
    }

    const existing = byPairedRace.get(entry.pairedRaceId)
    if (existing) {
      existing.entries.push(entry)
      existing.isPair = existing.entries.length > 1
      existing.maxBucketRank = Math.max(existing.maxBucketRank, rank)
      // Always place Podium on the left and its full-sized Dentistry sibling on the right
      existing.entries.sort((a, b) =>
        a.focusKind === b.focusKind ? 0 : a.focusKind === 'PODIUM' ? -1 : 1
      )
    } else {
      const unit: ShelfDisplayUnit = {
        id: `pair:${entry.pairedRaceId}`,
        isPair: false,
        entries: [entry],
        maxBucketRank: rank,
      }
      byPairedRace.set(entry.pairedRaceId, unit)
      units.push(unit)
    }
  }

  return units
}

function sortUnitsForShelf(units: readonly ShelfDisplayUnit[]): ShelfDisplayUnit[] {
  // Ramp small → massive left-to-right, interleaving plaques with trophies inside the same bucket
  return [...units].sort((a, b) => {
    if (a.maxBucketRank !== b.maxBucketRank) return a.maxBucketRank - b.maxBucketRank
    const aPlaque = a.entries.some((e) => e.visual.isPlaque) ? 1 : 0
    const bPlaque = b.entries.some((e) => e.visual.isPlaque) ? 1 : 0
    if (aPlaque !== bPlaque) return bPlaque - aPlaque
    return a.id.localeCompare(b.id)
  })
}

function distributeUnitsBalanced(
  units: readonly ShelfDisplayUnit[],
  perShelf: number
): ShelfDisplayUnit[][] {
  if (units.length === 0) return []
  const totalItems = units.reduce((sum, u) => sum + u.entries.length, 0)
  const shelvesCount = Math.max(1, Math.ceil(totalItems / perShelf))
  const buckets: ShelfDisplayUnit[][] = Array.from({ length: shelvesCount }, () => [])
  const bucketLoads = new Array<number>(shelvesCount).fill(0)
  const bucketPlaques = new Array<number>(shelvesCount).fill(0)

  const sorted = sortUnitsForShelf(units)
  for (const unit of sorted) {
    const plaqueCount = unit.entries.filter((e) => e.visual.isPlaque).length
    let targetIdx = 0
    let bestScore = Number.POSITIVE_INFINITY
    for (let b = 0; b < shelvesCount; b++) {
      // Balance item count first, while spreading plaques evenly across every oak shelf
      const score = bucketLoads[b] * 10 + (plaqueCount > 0 ? bucketPlaques[b] * 4 : 0)
      if (score < bestScore) {
        bestScore = score
        targetIdx = b
      }
    }
    buckets[targetIdx].push(unit)
    bucketLoads[targetIdx] += unit.entries.length
    bucketPlaques[targetIdx] += plaqueCount
  }

  return buckets.filter((chunk) => chunk.length > 0).map((chunk) => sortUnitsForShelf(chunk))
}

function chunkWallPlaques(
  plaques: readonly ClubhouseWallEntry[],
  desiredBands: number
): ClubhouseWallEntry[][] {
  if (plaques.length === 0) return []
  const bandCount = Math.min(plaques.length, Math.max(1, desiredBands))
  const perBand = Math.min(4, Math.max(2, Math.ceil(plaques.length / bandCount)))
  const bands: ClubhouseWallEntry[][] = []
  for (let i = 0; i < plaques.length; i += perBand) {
    bands.push(plaques.slice(i, i + perBand))
  }
  return bands
}

type JitterCssVars = CSSProperties & {
  '--jx-l'?: string
  '--jx-r'?: string
  '--jy'?: string
  '--jrot'?: string
}

const JITTER_CONFIG: Record<
  TrophyClubhouseJitter,
  {
    wallMaxX: number
    wallMaxY: number
    wallTiltMult: number
    shelfMaxX: number
    shelfDepthY: number
    shelfSmallRot: number
    shelfLargeRot: number
  }
> = {
  none: {
    wallMaxX: 0,
    wallMaxY: 0,
    wallTiltMult: 0,
    shelfMaxX: 0,
    shelfDepthY: 0,
    shelfSmallRot: 0,
    shelfLargeRot: 0,
  },
  subtle: {
    wallMaxX: 14,
    wallMaxY: 14,
    wallTiltMult: 0.75,
    shelfMaxX: 10,
    shelfDepthY: 2,
    shelfSmallRot: 0.55,
    shelfLargeRot: 0.2,
  },
  'lived-in': {
    wallMaxX: 28,
    wallMaxY: 26,
    wallTiltMult: 1.35,
    shelfMaxX: 20,
    shelfDepthY: 3.5,
    shelfSmallRot: 1.15,
    shelfLargeRot: 0.35,
  },
  chaotic: {
    wallMaxX: 44,
    wallMaxY: 42,
    wallTiltMult: 2.1,
    shelfMaxX: 32,
    shelfDepthY: 5,
    shelfSmallRot: 1.9,
    shelfLargeRot: 0.65,
  },
}

function getEntryJitterSeed(entry: ClubhouseWallEntry): number {
  return hashClubhouseSeed(
    entry.item.subsessionId * 3 + (entry.focusKind === 'DENTISTRY' ? 14717 : 2909)
  )
}

function getPlaqueTiltDeg(entry: ClubhouseWallEntry, jitter: TrophyClubhouseJitter): number {
  const cfg = JITTER_CONFIG[jitter]
  if (cfg.wallTiltMult === 0) return 0
  // Even plaques with base tiltDeg === 0 (like acrylics) get a subtle organic hang angle under jitter
  const seed = getEntryJitterSeed(entry)
  const fallbackTilt = (((seed >>> 11) % 7) - 3) * 0.45
  const baseTilt = entry.visual.tiltDeg !== 0 ? entry.visual.tiltDeg : fallbackTilt
  return baseTilt * cfg.wallTiltMult
}

function getWallPlaqueJitterStyle(
  entry: ClubhouseWallEntry,
  jitter: TrophyClubhouseJitter
): JitterCssVars | undefined {
  const cfg = JITTER_CONFIG[jitter]
  if (cfg.wallMaxX === 0 && cfg.wallMaxY === 0) return undefined
  const seed = getEntryJitterSeed(entry)
  const leftPx = Math.round(((seed & 0xff) / 255) * cfg.wallMaxX)
  const rightPx = Math.round((((seed >>> 8) & 0xff) / 255) * cfg.wallMaxX)
  const topPx = Math.round((((seed >>> 16) & 0xff) / 255) * cfg.wallMaxY)
  return {
    '--jx-l': `${leftPx}px`,
    '--jx-r': `${rightPx}px`,
    '--jy': `${topPx}px`,
  }
}

function getShelfUnitJitterStyle(
  unit: ShelfDisplayUnit,
  jitter: TrophyClubhouseJitter
): JitterCssVars | undefined {
  const cfg = JITTER_CONFIG[jitter]
  if (cfg.shelfMaxX === 0 && cfg.shelfDepthY === 0 && cfg.shelfSmallRot === 0) return undefined
  const lead = unit.entries[0]
  const seed = getEntryJitterSeed(lead)
  // Asymmetric horizontal spacing creates natural hand-placed clusters & gaps on the oak shelf
  const leftPx = Math.round(((seed & 0xff) / 255) * cfg.shelfMaxX)
  const rightPx = Math.round((((seed >>> 8) & 0xff) / 255) * cfg.shelfMaxX)
  // Subtle plank-depth shift keeps bases grounded on the 30px oak plank while varying front/back depth
  const depthNorm = (((seed >>> 16) & 0xff) / 255) * 2 - 1 // -1..+1
  const depthY = Number((depthNorm * cfg.shelfDepthY).toFixed(1))
  // Tiny placement lean: larger on light shop trophies, barely perceptible on heavy Crown Jewels
  const isHeavy = unit.maxBucketRank >= 2 || unit.isPair
  const maxRot = isHeavy ? cfg.shelfLargeRot : cfg.shelfSmallRot
  const rotNorm = (((seed >>> 22) & 0x3f) / 63) * 2 - 1 // -1..+1
  const rotDeg = Number((rotNorm * maxRot).toFixed(2))
  return {
    '--jx-l': `${leftPx}px`,
    '--jx-r': `${rightPx}px`,
    '--jy': `${depthY}px`,
    '--jrot': `${rotDeg}deg`,
  }
}

interface HoveredAwardPreview {
  entry: ClubhouseWallEntry
  left: number
  top: number
  placement: 'above' | 'below'
}

function formatDurationCompact(mins: number | null): string | null {
  if (typeof mins !== 'number' || !Number.isFinite(mins) || mins <= 0) return null
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours > 0 && remMins > 0) return `${hours}h ${remMins}m`
  if (hours > 0) return `${hours}h`
  return `${remMins}m`
}

function formatShortRaceDate(date: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      ...(timeZone ? { timeZone } : {}),
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function ClubhouseHoverCard({
  preview,
  timeZone,
}: {
  preview: HoveredAwardPreview
  timeZone?: string
}) {
  const { entry, left, top, placement } = preview
  const { item } = entry
  const isDentistry = entry.focusKind === 'DENTISTRY'
  const durationText = formatDurationCompact(item.raceDurationMins)
  const dateText = formatShortRaceDate(item.startTime, timeZone)

  const primaryBadgeClass = isDentistry
    ? styles.hoverCardBadgeDentistry
    : entry.tier === 'GOLD'
      ? styles.hoverCardBadgeGold
      : entry.tier === 'SILVER'
        ? styles.hoverCardBadgeSilver
        : styles.hoverCardBadgeBronze

  const primaryAwardLabel = isDentistry
    ? item.dentistry
      ? `🦷 ${formatTrophyTierLabel(item.dentistry.tier)} Dentistry · ${formatIncidentsPerHour(item.dentistry.award.incidentsPerHour)}`
      : `🦷 ${formatTrophyTierLabel(entry.tier)} Dentistry`
    : item.podium
      ? `${entry.tier === 'GOLD' ? '🥇' : entry.tier === 'SILVER' ? '🥈' : '🥉'} P${item.podium.finishPositionInClass} in ${item.carClassName} (${item.podium.carsInClass} cars)`
      : `Podium · ${item.carClassName}`

  const secondaryAwardLabel = item.isDual
    ? isDentistry && item.podium
      ? `+ P${item.podium.finishPositionInClass} ${item.carClassName}`
      : !isDentistry && item.dentistry
        ? `+ ${formatTrophyTierLabel(item.dentistry.tier)} Dentistry`
        : null
    : null

  return (
    <div
      role="tooltip"
      className={`${styles.hoverCard} ${placement === 'below' ? styles.hoverCardBelow : ''}`}
      style={{ left: `${left}px`, top: `${top}px` }}
    >
      <div className={styles.hoverCardHeader}>
        <div className={styles.hoverCardTitle}>{item.eventName}</div>
        <div className={styles.hoverCardHeaderTags}>
          {item.viewerDrove && <span className={styles.hoverCardYou}>YOU</span>}
          <span className={styles.hoverCardSeason}>{item.seasonLabel}</span>
        </div>
      </div>

      <div className={styles.hoverCardAwards}>
        <span className={`${styles.hoverCardBadge} ${primaryBadgeClass}`}>{primaryAwardLabel}</span>
        {secondaryAwardLabel && (
          <span className={styles.hoverCardBadgeSecondary}>{secondaryAwardLabel}</span>
        )}
      </div>

      <div className={styles.hoverCardFacts}>
        <div>
          {item.trackName}
          {durationText ? ` · ${durationText}` : ''}
        </div>
        {item.carClassHoverTitle && (
          <div className={styles.hoverCardClassNote}>
            Class: {item.carClassName} ({item.carClassHoverTitle})
          </div>
        )}
        <div className={styles.hoverCardMetaRow}>
          {item.teamName && <span>{item.teamName}</span>}
          {item.strengthOfField > 0 && <span>· {item.strengthOfField.toLocaleString()} SoF</span>}
          <span>· {dateText}</span>
        </div>
      </div>

      <div className={styles.hoverCardHardware}>
        <span>{entry.shortTag}</span>
        <span className={styles.hoverCardHint}>Click for details</span>
      </div>
    </div>
  )
}

function TrophySpotButton({
  entry,
  mountMode,
  jitter,
  labels,
  clubName,
  hideMineBadge = false,
  inDualPair = false,
  onHoverStart,
  onHoverEnd,
  onInspect,
}: {
  entry: ClubhouseWallEntry
  mountMode: 'wall-row' | 'inline-wall' | 'shelf'
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
  clubName?: string | null
  hideMineBadge?: boolean
  inDualPair?: boolean
  onHoverStart: (entry: ClubhouseWallEntry, el: HTMLElement) => void
  onHoverEnd: (entryKey: string) => void
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const { item, visual } = entry
  const patinaClass =
    visual.patina === 'patina-antique'
      ? styles.patinaAntique
      : visual.patina === 'patina-warm'
        ? styles.patinaWarm
        : ''

  const artwork = <ClubhouseTrophyArtwork entry={entry} clubName={clubName} />
  const isDentistry = entry.focusKind === 'DENTISTRY'
  const plaqueTilt = getPlaqueTiltDeg(entry, jitter)
  const showTopTags = labels === 'detailed'
  const isHoverOnlyLabels = labels === 'hover'
  const spotLabelClass = isHoverOnlyLabels
    ? `${styles.spotLabel} ${styles.spotLabelTouchOnly}`
    : styles.spotLabel
  const accessibleLabel = `${item.eventName} — ${buildMetaLine(entry)}. Click for full details.`

  const interactionHandlers = {
    onClick: () => {
      onHoverEnd(entry.key)
      onInspect(item)
    },
    onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => onHoverStart(entry, e.currentTarget),
    onMouseLeave: () => onHoverEnd(entry.key),
    onFocus: (e: React.FocusEvent<HTMLButtonElement>) => {
      try {
        if (!e.currentTarget.matches(':focus-visible')) return
      } catch {
        // Fallback for environments without :focus-visible selector support
      }
      onHoverStart(entry, e.currentTarget)
    },
    onBlur: () => onHoverEnd(entry.key),
    'aria-label': accessibleLabel,
  }

  if (mountMode === 'wall-row') {
    return (
      <button
        type="button"
        {...interactionHandlers}
        className={`${styles.plaqueSpot} ${patinaClass}`}
      >
        <span className={styles.wallNail} aria-hidden="true" />
        {showTopTags && item.viewerDrove && !hideMineBadge && (
          <span className={styles.spotMine}>YOU</span>
        )}
        {showTopTags && (
          <span className={`${styles.spotTag} ${isDentistry ? styles.spotTagDentistry : ''}`}>
            {entry.shortTag}
          </span>
        )}
        <div
          className={styles.svgWrap}
          style={{ transform: `rotate(${plaqueTilt.toFixed(1)}deg)` }}
        >
          {artwork}
        </div>
        <div className={spotLabelClass}>
          <div className={styles.spotTitle}>{item.eventName}</div>
          <div className={styles.spotMeta}>{buildMetaLine(entry)}</div>
        </div>
      </button>
    )
  }

  const isInlineWall = mountMode === 'inline-wall'

  return (
    <button
      type="button"
      {...interactionHandlers}
      className={`${styles.trophySpot} ${inDualPair ? styles.trophySpotPaired : ''} ${
        isInlineWall ? styles.inlineWallSpot : ''
      } ${patinaClass}`}
    >
      {showTopTags && item.viewerDrove && !hideMineBadge && (
        <span className={styles.spotMine}>YOU</span>
      )}
      {showTopTags && (
        <span
          className={`${styles.spotTag} ${
            inDualPair && isDentistry
              ? styles.spotTagDentistry
              : visual.isBespoke
                ? styles.spotTagBespoke
                : isDentistry
                  ? styles.spotTagDentistry
                  : ''
          }`}
        >
          {inDualPair && isDentistry
            ? visual.isBespoke
              ? '🦷 ★ Clean Drive'
              : '🦷 Clean Drive'
            : visual.isBespoke
              ? `★ ${entry.shortTag}`
              : entry.shortTag}
        </span>
      )}

      {isInlineWall ? (
        <div className={styles.inlineWallFrame}>
          <span className={styles.wallNail} aria-hidden="true" />
          <div
            className={`${styles.svgWrap} ${styles.inlineWallSvg}`}
            style={{ transform: `rotate(${plaqueTilt.toFixed(1)}deg)` }}
          >
            {artwork}
          </div>
        </div>
      ) : (
        <>
          <div className={styles.svgWrap}>{artwork}</div>
          <div className={styles.contactShadow} aria-hidden="true" />
        </>
      )}

      <div className={spotLabelClass}>
        <div className={styles.spotTitle}>
          {inDualPair && isDentistry ? 'Clean Driving Award' : item.eventName}
        </div>
        <div className={styles.spotMeta}>{buildMetaLine(entry)}</div>
      </div>
    </button>
  )
}

const WallPlaquesBand = memo(function WallPlaquesBand({
  stencil,
  badgeText,
  badgeTone,
  entries,
  jitter,
  labels,
  clubName,
  onHoverStart,
  onHoverEnd,
  onInspect,
}: {
  stencil: string
  badgeText: string
  badgeTone: 'default' | 'gold' | 'emerald'
  entries: readonly ClubhouseWallEntry[]
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
  clubName?: string | null
  onHoverStart: (entry: ClubhouseWallEntry, el: HTMLElement) => void
  onHoverEnd: (entryKey: string) => void
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const badgeClass =
    badgeTone === 'gold'
      ? `${styles.shelfBadge} ${styles.shelfBadgeGold}`
      : badgeTone === 'emerald'
        ? `${styles.shelfBadge} ${styles.shelfBadgeEmerald}`
        : styles.shelfBadge

  return (
    <div className={styles.wallBandRow}>
      {labels === 'detailed' && (
        <div className={styles.shelfHeader}>
          <span className={styles.shelfStencil}>{stencil}</span>
          <span className={badgeClass}>{badgeText}</span>
        </div>
      )}
      <div className={styles.wallPlaquesRow}>
        {entries.map((entry) => (
          <div
            key={entry.key}
            className={styles.aboveWallItem}
            style={getWallPlaqueJitterStyle(entry, jitter)}
          >
            <TrophySpotButton
              entry={entry}
              mountMode="wall-row"
              jitter={jitter}
              labels={labels}
              clubName={clubName}
              onHoverStart={onHoverStart}
              onHoverEnd={onHoverEnd}
              onInspect={onInspect}
            />
          </div>
        ))}
      </div>
    </div>
  )
})

const WoodShelfRow = memo(function WoodShelfRow({
  stencil,
  badgeText,
  badgeTone,
  units,
  abovePlaques,
  isHero,
  allowInlineWall,
  jitter,
  labels,
  clubName,
  onHoverStart,
  onHoverEnd,
  onInspect,
}: {
  stencil: string
  badgeText: string
  badgeTone: 'default' | 'gold' | 'emerald'
  units: readonly ShelfDisplayUnit[]
  abovePlaques?: readonly ClubhouseWallEntry[]
  isHero: boolean
  allowInlineWall: boolean
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
  clubName?: string | null
  onHoverStart: (entry: ClubhouseWallEntry, el: HTMLElement) => void
  onHoverEnd: (entryKey: string) => void
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const badgeClass =
    badgeTone === 'gold'
      ? `${styles.shelfBadge} ${styles.shelfBadgeGold}`
      : badgeTone === 'emerald'
        ? `${styles.shelfBadge} ${styles.shelfBadgeEmerald}`
        : styles.shelfBadge

  const resolveMount = (entry: ClubhouseWallEntry): 'inline-wall' | 'shelf' =>
    allowInlineWall && entry.visual.placement === 'wall' ? 'inline-wall' : 'shelf'

  const hasAbovePlaques = Boolean(abovePlaques && abovePlaques.length > 0)
  const showDetailedChrome = labels === 'detailed'

  return (
    <div className={`${styles.shelfRow} ${hasAbovePlaques ? styles.shelfRowWithAboveWall : ''}`}>
      {showDetailedChrome && (
        <div className={styles.shelfHeader}>
          <span className={styles.shelfStencil}>{stencil}</span>
          <span className={badgeClass}>{badgeText}</span>
        </div>
      )}

      {hasAbovePlaques && abovePlaques && (
        <div className={styles.aboveWallZone}>
          {abovePlaques.map((entry) => (
            <div
              key={entry.key}
              className={styles.aboveWallItem}
              style={getWallPlaqueJitterStyle(entry, jitter)}
            >
              <TrophySpotButton
                entry={entry}
                mountMode="wall-row"
                jitter={jitter}
                labels={labels}
                clubName={clubName}
                onHoverStart={onHoverStart}
                onHoverEnd={onHoverEnd}
                onInspect={onInspect}
              />
            </div>
          ))}
        </div>
      )}

      <div
        className={`${styles.shelfPlankStage} ${
          labels !== 'hover' ? styles.shelfPlankStageLabeled : ''
        }`}
        data-shelf-labeled={labels !== 'hover' ? 'true' : 'false'}
      >
        <div
          className={`${styles.trophiesLineup} ${isHero ? styles.trophiesLineupHero : ''} ${
            hasAbovePlaques ? styles.trophiesLineupLowered : ''
          }`}
        >
          {units.map((unit) => (
            <div
              key={unit.id}
              className={styles.shelfUnitWrap}
              style={getShelfUnitJitterStyle(unit, jitter)}
            >
              {unit.isPair && unit.entries.length > 1 ? (
                <div
                  className={showDetailedChrome ? styles.dualPairGroup : styles.dualPairGroupClean}
                >
                  {showDetailedChrome && (
                    <span className={styles.dualPairRibbon}>DUAL AWARD · SAME RACE</span>
                  )}
                  <div className={styles.dualPairRow}>
                    {unit.entries.map((entry, idx) => (
                      <TrophySpotButton
                        key={entry.key}
                        entry={entry}
                        mountMode={resolveMount(entry)}
                        jitter={jitter}
                        labels={labels}
                        clubName={clubName}
                        hideMineBadge={idx > 0}
                        inDualPair
                        onHoverStart={onHoverStart}
                        onHoverEnd={onHoverEnd}
                        onInspect={onInspect}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <TrophySpotButton
                  entry={unit.entries[0]}
                  mountMode={resolveMount(unit.entries[0])}
                  jitter={jitter}
                  labels={labels}
                  clubName={clubName}
                  onHoverStart={onHoverStart}
                  onHoverEnd={onHoverEnd}
                  onInspect={onInspect}
                />
              )}
            </div>
          ))}
        </div>
        <div className={styles.woodPlank} aria-hidden="true" />
        <div className={styles.shelfBrackets} aria-hidden="true">
          <span className={styles.ironBracket} />
          <span className={styles.ironBracket} />
          <span className={styles.ironBracket} />
        </div>
      </div>
    </div>
  )
})

export default function ClubhouseWallView({
  items,
  typeFilter = 'all',
  timeZone,
  clubName,
  sizeMetric,
  dualLayout,
  curation,
  plaqueLayout,
  jitter,
  labels,
  isAdmin = false,
  showWorkshop = false,
  workshopDrawerId,
  onCloseWorkshop,
  onCurationChange,
  onInspect,
}: ClubhouseWallViewProps) {
  const normalizedClubName = clubName?.trim() || null
  const paddockNoteLabel =
    normalizedClubName && normalizedClubName.length <= 7
      ? `${normalizedClubName.toUpperCase()} PADDOCK`
      : 'CLUB PADDOCK'
  const peelFilterId = `clubhousePeel-${useId().replace(/:/g, '')}`
  const wallRef = useRef<HTMLDivElement | null>(null)
  const [shuffleNonce, setShuffleNonce] = useState(1)
  const [pinSpecials, setPinSpecials] = useState(true)
  const [bayIndex, setBayIndex] = useState(0)
  const [hoveredPreview, setHoveredPreview] = useState<HoveredAwardPreview | null>(null)

  const handleHoverStart = useCallback((entry: ClubhouseWallEntry, el: HTMLElement) => {
    const wallEl = wallRef.current
    if (!wallEl) return
    const wallRect = wallEl.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const rawLeft = elRect.left - wallRect.left + elRect.width / 2
    const minLeft = Math.min(152, wallRect.width / 2)
    const maxLeft = Math.max(minLeft, wallRect.width - 152)
    const clampedLeft = Math.max(minLeft, Math.min(maxLeft, rawLeft))
    const relTop = elRect.top - wallRect.top
    const relBottom = elRect.bottom - wallRect.top
    const placeBelow = relTop < 185
    setHoveredPreview({
      entry,
      left: Math.round(clampedLeft),
      top: Math.round(placeBelow ? relBottom + 8 : relTop - 8),
      placement: placeBelow ? 'below' : 'above',
    })
  }, [])

  const handleHoverEnd = useCallback((entryKey: string) => {
    setHoveredPreview((prev) => (prev?.entry.key === entryKey ? null : prev))
  }, [])

  const allEntries = useMemo(
    () => buildClubhouseEntries(items, sizeMetric, dualLayout, typeFilter, plaqueLayout),
    [items, sizeMetric, dualLayout, typeFilter, plaqueLayout]
  )

  const curated = useMemo(
    () =>
      curateClubhouseEntries(allEntries, curation, {
        shuffleNonce,
        pinSpecials,
        bayIndex,
        capacity: CLUBHOUSE_SHELF_CAPACITY,
        plaqueLayout,
      }),
    [allEntries, curation, shuffleNonce, pinSpecials, bayIndex, plaqueLayout]
  )

  const wallLayoutSignature = useMemo(
    () =>
      [
        typeFilter,
        sizeMetric,
        dualLayout,
        curation,
        plaqueLayout,
        jitter,
        labels,
        shuffleNonce,
        bayIndex,
        pinSpecials ? 1 : 0,
        curated.shown.map((entry) => entry.key).join(','),
      ].join('|'),
    [
      typeFilter,
      sizeMetric,
      dualLayout,
      curation,
      plaqueLayout,
      jitter,
      labels,
      shuffleNonce,
      bayIndex,
      pinSpecials,
      curated.shown,
    ]
  )

  const [prevWallLayoutSignature, setPrevWallLayoutSignature] = useState(wallLayoutSignature)
  if (wallLayoutSignature !== prevWallLayoutSignature) {
    setPrevWallLayoutSignature(wallLayoutSignature)
    if (hoveredPreview !== null) {
      setHoveredPreview(null)
    }
  }

  useEffect(() => {
    if (!hoveredPreview) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHoveredPreview(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [hoveredPreview])

  const uniqueStyleCount = useMemo(
    () => new Set(curated.shown.map((e) => `${e.visual.archetype}:${e.visual.variantDesc}`)).size,
    [curated.shown]
  )

  const plaqueCount = useMemo(
    () => curated.shown.filter((e) => e.visual.isPlaque).length,
    [curated.shown]
  )

  const hasEstimatedSplits = useMemo(
    () => sizeMetric === 'all-splits' && allEntries.some((e) => e.splitsIsEstimated),
    [allEntries, sizeMetric]
  )

  const displayBands = useMemo<WallDisplayBand[]>(() => {
    const perShelf = 6
    const isMixedOnShelves = plaqueLayout === 'mixed'

    const wallOnlyEntries = isMixedOnShelves
      ? []
      : curated.shown.filter((e) => e.visual.placement === 'wall')
    const shelfPool = isMixedOnShelves
      ? curated.shown
      : curated.shown.filter((e) => e.visual.placement !== 'wall')

    const buildShelvesFromPool = (pool: readonly ClubhouseWallEntry[]): ShelfRowSpec[] => {
      if (dualLayout === 'own-shelf') {
        const podiumUnits = groupShelfUnits(pool.filter((e) => e.focusKind === 'PODIUM'))
        const dentistryUnits = groupShelfUnits(pool.filter((e) => e.focusKind === 'DENTISTRY'))
        const built: ShelfRowSpec[] = []

        const podiumChunks = distributeUnitsBalanced(podiumUnits, perShelf)
        podiumChunks.forEach((chunk, i) => {
          const itemCount = chunk.reduce((sum, u) => sum + u.entries.length, 0)
          const hasInlineWall =
            isMixedOnShelves &&
            chunk.some((u) => u.entries.some((e) => e.visual.placement === 'wall'))
          built.push({
            id: `podium-${i + 1}`,
            stencil: `PODIUM SHELF ${padShelfNum(i + 1)} // ${
              hasInlineWall
                ? 'CUPS, NAILED WALL PLAQUES & CROWN JEWELS'
                : 'SHOP CUPS, STANDING PLAQUES & CROWN JEWELS'
            }`,
            badgeText: `${itemCount} podium ${itemCount === 1 ? 'award' : 'awards'}`,
            badgeTone: 'gold',
            units: chunk,
            isHero: chunk.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental')),
            kindGroup: 'podium',
          })
        })

        const dentistryChunks = distributeUnitsBalanced(dentistryUnits, perShelf)
        dentistryChunks.forEach((chunk, i) => {
          const itemCount = chunk.reduce((sum, u) => sum + u.entries.length, 0)
          built.push({
            id: `dent-${i + 1}`,
            stencil:
              dentistryChunks.length > 1
                ? `DENTISTRY SHELF ${padShelfNum(i + 1)} // CLEAN DRIVING TROPHIES & PLAQUES`
                : 'DENTISTRY SHELF // CLEAN DRIVING TROPHIES & PLAQUES (≤2x · ≤3x · ≤4x/HR)',
            badgeText: `${itemCount} clean-drive ${itemCount === 1 ? 'award' : 'awards'}`,
            badgeTone: 'emerald',
            units: chunk,
            isHero: chunk.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental')),
            kindGroup: 'dentistry',
          })
        })

        return built
      }

      const atomicUnits = groupShelfUnits(pool)
      const chunks = distributeUnitsBalanced(atomicUnits, perShelf)
      return chunks.map((chunk, i) => {
        const itemCount = chunk.reduce((sum, u) => sum + u.entries.length, 0)
        const hasPairs = chunk.some((u) => u.isPair)
        const hasInlineWall =
          isMixedOnShelves &&
          chunk.some((u) => u.entries.some((e) => e.visual.placement === 'wall'))
        const hasPlaques = chunk.some((u) => u.entries.some((e) => e.visual.isPlaque))
        const isHero = chunk.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental'))
        const descriptor = hasInlineWall
          ? isHero
            ? 'CROWN JEWELS, NAILED PLAQUES & MIXED TROPHIES'
            : 'NAILED PLAQUES, STANDING PLAQUES & CLUB CUPS'
          : isHero
            ? hasPairs
              ? 'CROWN JEWELS, FULL-SIZE PAIRS & STANDING PLAQUES'
              : 'CROWN JEWELS & MIXED GRID TROPHIES'
            : hasPlaques
              ? 'CLUB CUPS, STANDING PLAQUES & CLEAN DRIVE AWARDS'
              : 'CLUB & SERIES TROPHIES'

        return {
          id: `shelf-${i + 1}`,
          stencil: `SHELF ${padShelfNum(i + 1)} // ${descriptor}`,
          badgeText: `${itemCount} ${itemCount === 1 ? 'item' : 'items'} · small → massive`,
          badgeTone: isHero ? 'gold' : 'default',
          units: chunk,
          isHero,
          kindGroup: 'mixed',
        }
      })
    }

    const shelves = buildShelvesFromPool(shelfPool)

    // Mode 1: Nailed Above Shelves — 100% of plaques are nailed to the cinderblock directly above
    // each oak trophy shelf, moving the shelves down cleanly beneath their nailed wall plaques.
    if (plaqueLayout === 'nailed-above') {
      if (shelves.length === 0) {
        return wallOnlyEntries.length > 0
          ? [
              {
                type: 'wall',
                id: 'wall-only',
                stencil: 'WALL MOUNT // NAILED PLAQUES, BRASS SHIELDS & ACRYLICS',
                badgeText: `${wallOnlyEntries.length} nailed to cinderblock`,
                badgeTone: 'default',
                entries: wallOnlyEntries,
              },
            ]
          : []
      }

      const distributePlaquesToShelves = (
        targetShelves: ShelfRowSpec[],
        plaques: ClubhouseWallEntry[]
      ): ShelfRowSpec[] => {
        if (targetShelves.length === 0 || plaques.length === 0) return targetShelves
        const grouped: ClubhouseWallEntry[][] = targetShelves.map(() => [])
        plaques.forEach((p, idx) => {
          grouped[idx % targetShelves.length].push(p)
        })
        return targetShelves.map((shelf, i) => {
          const attached = grouped[i]
          if (attached.length === 0) return shelf
          const shelfCount = shelf.units.reduce((sum, u) => sum + u.entries.length, 0)
          const labelPrefix =
            shelf.kindGroup === 'podium'
              ? `PODIUM BAY ${padShelfNum(i + 1)}`
              : shelf.kindGroup === 'dentistry'
                ? targetShelves.length > 1
                  ? `DENTISTRY BAY ${padShelfNum(i + 1)}`
                  : 'DENTISTRY BAY'
                : `BAY ${padShelfNum(i + 1)}`
          return {
            ...shelf,
            stencil: `${labelPrefix} // ${attached.length} NAILED ${attached.length === 1 ? 'PLAQUE' : 'PLAQUES'} ABOVE OAK TROPHY SHELF`,
            badgeText: `${attached.length} wall + ${shelfCount} on oak shelf`,
            abovePlaques: attached,
          }
        })
      }

      if (dualLayout === 'own-shelf') {
        const podiumShelves = distributePlaquesToShelves(
          shelves.filter((s) => s.kindGroup === 'podium'),
          wallOnlyEntries.filter((e) => e.focusKind === 'PODIUM')
        )
        const dentistryShelves = distributePlaquesToShelves(
          shelves.filter((s) => s.kindGroup === 'dentistry'),
          wallOnlyEntries.filter((e) => e.focusKind === 'DENTISTRY')
        )
        const bands: WallDisplayBand[] = []
        if (podiumShelves.length === 0 && wallOnlyEntries.some((e) => e.focusKind === 'PODIUM')) {
          const pWalls = wallOnlyEntries.filter((e) => e.focusKind === 'PODIUM')
          bands.push({
            type: 'wall',
            id: 'wall-podium-only',
            stencil: 'PODIUM WALL // NAILED PLAQUES',
            badgeText: `${pWalls.length} nailed to cinderblock`,
            badgeTone: 'gold',
            entries: pWalls,
          })
        }
        podiumShelves.forEach((shelf) => bands.push({ type: 'shelf', shelf }))
        if (
          dentistryShelves.length === 0 &&
          wallOnlyEntries.some((e) => e.focusKind === 'DENTISTRY')
        ) {
          const dWalls = wallOnlyEntries.filter((e) => e.focusKind === 'DENTISTRY')
          bands.push({
            type: 'wall',
            id: 'wall-dent-only',
            stencil: 'DENTISTRY WALL // NAILED CLEAN DRIVE PLAQUES',
            badgeText: `${dWalls.length} nailed to cinderblock`,
            badgeTone: 'emerald',
            entries: dWalls,
          })
        }
        dentistryShelves.forEach((shelf) => bands.push({ type: 'shelf', shelf }))
        return bands
      }

      return distributePlaquesToShelves(shelves, wallOnlyEntries).map((shelf) => ({
        type: 'shelf',
        shelf,
      }))
    }

    // Mode 1A: Mixed directly into the shelf rows (nailed plaques hang behind each shelf bay)
    if (plaqueLayout === 'mixed') {
      return shelves.map((shelf) => ({ type: 'shelf', shelf }))
    }

    // Mode 1B: Classic top wall-mount row + boosted standing plaques across every oak shelf below
    if (plaqueLayout === 'top-and-shelf') {
      const bands: WallDisplayBand[] = []
      if (wallOnlyEntries.length > 0) {
        bands.push({
          type: 'wall',
          id: 'wall-top',
          stencil: 'WALL MOUNT // NAILED PLAQUES, BRASS SHIELDS & ACRYLICS',
          badgeText: `${wallOnlyEntries.length} mounted · + standing plaques on shelves below`,
          badgeTone: 'default',
          entries: wallOnlyEntries,
        })
      }
      for (const shelf of shelves) {
        bands.push({ type: 'shelf', shelf })
      }
      return bands
    }

    // Mode 1C: Alternating wall-mount plaque rows & heavy oak trophy shelves
    const bands: WallDisplayBand[] = []
    if (dualLayout === 'own-shelf') {
      const podiumShelves = shelves.filter((s) => s.kindGroup === 'podium')
      const dentistryShelves = shelves.filter((s) => s.kindGroup === 'dentistry')
      const podiumWallBands = chunkWallPlaques(
        wallOnlyEntries.filter((e) => e.focusKind === 'PODIUM'),
        Math.max(1, podiumShelves.length)
      )
      const dentWallBands = chunkWallPlaques(
        wallOnlyEntries.filter((e) => e.focusKind === 'DENTISTRY'),
        Math.max(1, dentistryShelves.length)
      )

      const maxP = Math.max(podiumWallBands.length, podiumShelves.length)
      for (let i = 0; i < maxP; i++) {
        if (podiumWallBands[i]) {
          bands.push({
            type: 'wall',
            id: `wall-podium-${i + 1}`,
            stencil: `WALL MOUNT ${padShelfNum(i + 1)} // PODIUM PLAQUES & BRASS SHIELDS`,
            badgeText: `${podiumWallBands[i].length} nailed to cinderblock`,
            badgeTone: 'gold',
            entries: podiumWallBands[i],
          })
        }
        if (podiumShelves[i]) {
          bands.push({ type: 'shelf', shelf: podiumShelves[i] })
        }
      }

      const maxD = Math.max(dentWallBands.length, dentistryShelves.length)
      for (let i = 0; i < maxD; i++) {
        if (dentWallBands[i]) {
          bands.push({
            type: 'wall',
            id: `wall-dent-${i + 1}`,
            stencil: `CLEAN DRIVE WALL ${padShelfNum(i + 1)} // NAILED DENTISTRY PLAQUES`,
            badgeText: `${dentWallBands[i].length} nailed to cinderblock`,
            badgeTone: 'emerald',
            entries: dentWallBands[i],
          })
        }
        if (dentistryShelves[i]) {
          bands.push({ type: 'shelf', shelf: dentistryShelves[i] })
        }
      }

      return bands
    }

    const wallBands = chunkWallPlaques(wallOnlyEntries, Math.max(2, shelves.length))
    const maxRows = Math.max(wallBands.length, shelves.length)
    for (let i = 0; i < maxRows; i++) {
      if (wallBands[i]) {
        bands.push({
          type: 'wall',
          id: `wall-alt-${i + 1}`,
          stencil: `WALL MOUNT ${padShelfNum(i + 1)} // NAILED PLAQUES, BRASS SHIELDS & ACRYLICS`,
          badgeText: `${wallBands[i].length} mounted on cinderblock`,
          badgeTone: 'default',
          entries: wallBands[i],
        })
      }
      if (shelves[i]) {
        bands.push({ type: 'shelf', shelf: shelves[i] })
      }
    }
    return bands
  }, [curated.shown, dualLayout, plaqueLayout])

  const legendBuckets = CLUBHOUSE_BUCKET_LEGENDS[sizeMetric]
  const canShuffle = allEntries.length > CLUBHOUSE_SHELF_CAPACITY
  const showShuffleControls = curation === 'shuffle' && canShuffle
  const showBayControls = curation === 'bays' && curated.totalBays > 1
  const hasActionControls = showShuffleControls || showBayControls

  return (
    <div className={styles.wrapper} data-testid="clubhouse-wall-view">
      {/* Compact Shuffle / Bay Strip (hidden entirely when no controls apply) */}
      {hasActionControls && (
        <div className={styles.actionStrip}>
          <div className={styles.actionControls}>
            {showShuffleControls && (
              <>
                <Tooltip
                  multiline
                  content="Keep bespoke special-event Crown Jewels locked on display whenever you restock the shelves."
                >
                  <label className={styles.pinToggle}>
                    <input
                      type="checkbox"
                      checked={pinSpecials}
                      onChange={(e) => setPinSpecials(e.target.checked)}
                    />
                    <span>Pin Crown Jewels</span>
                  </label>
                </Tooltip>
                <Tooltip
                  multiline
                  content="Randomly pull a fresh mix of awards from storage onto the clubhouse wall."
                >
                  <button
                    type="button"
                    className={styles.shuffleBtn}
                    onClick={() => setShuffleNonce((n) => n + 1)}
                  >
                    <Dices size={14} aria-hidden="true" />
                    <span>Restock Shelf</span>
                  </button>
                </Tooltip>
              </>
            )}

            {showBayControls && (
              <div className={styles.bayNav} role="group" aria-label="Wall Bay navigation">
                <button
                  type="button"
                  className={styles.bayBtn}
                  disabled={curated.clampedBayIndex <= 0}
                  onClick={() => setBayIndex(Math.max(0, curated.clampedBayIndex - 1))}
                  aria-label="Previous wall bay"
                >
                  ←
                </button>
                <span className={styles.bayLabel}>
                  Bay {curated.clampedBayIndex + 1} / {curated.totalBays}
                </span>
                <button
                  type="button"
                  className={styles.bayBtn}
                  disabled={curated.clampedBayIndex >= curated.totalBays - 1}
                  onClick={() =>
                    setBayIndex(Math.min(curated.totalBays - 1, curated.clampedBayIndex + 1))
                  }
                  aria-label="Next wall bay"
                >
                  →
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin-Only Trophy Workshop + Wall Diagnostics & Size Bucket Legend */}
      {isAdmin && showWorkshop && (
        <div
          id={workshopDrawerId}
          className={styles.adminWorkshopDrawer}
          role="region"
          aria-label="Admin Trophy Workshop"
        >
          <div className={styles.adminWorkshopBanner}>
            <span className={styles.adminWorkshopBadge}>
              <ShieldCheck size={12} aria-hidden="true" />
              <span>Admin Workshop &amp; Wall Diagnostics</span>
            </span>
            <div className={styles.actionMeta}>
              <Tooltip
                multiline
                content="Number of awards currently displayed on this wall versus all matching awards in the active filters."
              >
                <span className={`${styles.actionPill} ${styles.actionPillAccent}`}>
                  On Wall: {curated.shown.length} / {allEntries.length}
                </span>
              </Tooltip>
              <Tooltip
                multiline
                content="Special Events, Crown Jewels, and Gold finishes always earn physical trophies; Silver & Bronze regular-series finishes roll a weighted mix of plaques and smaller trophies."
              >
                <span className={styles.actionPill}>
                  Plaques: {plaqueCount} · Trophies: {curated.shown.length - plaqueCount}
                </span>
              </Tooltip>
              <Tooltip
                multiline
                content="Distinct physical hardware designs on display — the wall maximizes variety so adjacent awards look earned from different organizers."
              >
                <span className={styles.actionPill}>
                  Unique Styles: {uniqueStyleCount} / {curated.shown.length}
                </span>
              </Tooltip>
              <span>{curated.modeNote}</span>
              {hasEstimatedSplits && (
                <span>· Split totals estimated on Live DB until split counts are synced</span>
              )}
              {onCloseWorkshop && (
                <button
                  type="button"
                  className={styles.adminWorkshopCloseBtn}
                  onClick={onCloseWorkshop}
                  aria-label="Close Admin Trophy Workshop"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className={styles.legendGrid} aria-label="Clubhouse trophy size buckets">
            {legendBuckets.map((b) => (
              <div
                key={b.key}
                className={`${styles.legendCard} ${b.key === 'monumental' ? styles.legendCardMonumental : ''}`}
              >
                <span className={styles.legendIcon} aria-hidden="true">
                  {b.icon}
                </span>
                <div className={styles.legendBody}>
                  <div className={styles.legendHead}>
                    <span className={styles.legendTitle}>{b.title}</span>
                    <span className={styles.legendRange}>{b.range}</span>
                  </div>
                  <div className={styles.legendSub}>{b.sub}</div>
                </div>
              </div>
            ))}
          </div>

          <ClubhouseTrophyWorkshop sizeMetric={sizeMetric} clubName={normalizedClubName} />
        </div>
      )}

      {/* The 2D Weathered Racing Clubhouse Wall */}
      <div
        ref={wallRef}
        className={styles.clubhouseWall}
        onMouseLeave={() => setHoveredPreview(null)}
      >
        <svg
          className={styles.wallOverlay}
          viewBox="0 0 1200 1040"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <filter id={peelFilterId} x="-10%" y="-10%" width="120%" height="120%">
              <feDropShadow
                dx="1.5"
                dy="2.5"
                stdDeviation="2"
                floodColor="#050608"
                floodOpacity="0.72"
              />
            </filter>
          </defs>

          {/* Faded vintage racing stripe across mid wall */}
          <g opacity="0.65">
            <rect x="0" y="346" width="1200" height="24" fill="#7c2020" />
            <rect x="0" y="374" width="1200" height="8" fill="#bfb49b" opacity="0.6" />
            <rect x="0" y="386" width="1200" height="16" fill="#243f66" />
          </g>

          {/* Peeling paint & plaster patches */}
          <path
            d="M44,34 L106,26 L130,54 L114,94 L70,104 L36,82 L30,50 Z"
            fill="#3a3d42"
            opacity="0.65"
          />
          <path d="M52,40 L98,34 L118,56 L106,86 L72,94 L44,76 Z" fill="#4f5258" opacity="0.52" />
          <path
            d="M106,26 L130,54 L114,48 L98,36 Z"
            fill="#1e2025"
            filter={`url(#${peelFilterId})`}
          />

          {/* Chipped plaster along racing stripe */}
          <path d="M196,342 L232,344 L244,362 L224,378 L188,370 Z" fill="#2c2f36" />
          <path d="M202,348 L226,350 L236,362 L220,372 L196,366 Z" fill="#484b52" opacity="0.7" />
          <path d="M232,344 L246,353 L234,358 Z" fill="#5e1616" filter={`url(#${peelFilterId})`} />

          <path d="M675,340 L748,346 L762,382 L730,406 L664,398 L656,364 Z" fill="#282b31" />
          <path d="M684,348 L738,352 L750,378 L724,398 L674,390 Z" fill="#4a4d54" opacity="0.68" />
          <path d="M748,346 L766,364 L746,368 Z" fill="#9a8f78" filter={`url(#${peelFilterId})`} />

          <path d="M1012,350 L1068,343 L1084,380 L1052,404 L1004,392 Z" fill="#2a2d34" />
          <path
            d="M1020,356 L1060,352 L1072,376 L1048,394 L1014,384 Z"
            fill="#464950"
            opacity="0.6"
          />

          {/* Lower right plaster peel */}
          <path
            d="M976,745 L1082,730 L1136,780 L1112,854 L1014,868 L960,816 Z"
            fill="#32353b"
            opacity="0.72"
          />
          <path
            d="M994,758 L1072,746 L1116,786 L1096,836 L1024,846 L978,808 Z"
            fill="#4b4e55"
            opacity="0.52"
          />
          <path
            d="M1082,730 L1118,754 L1084,760 Z"
            fill="#1e2025"
            filter={`url(#${peelFilterId})`}
          />

          {/* Hairline cracks, tire scuffs & unused nail holes */}
          <path
            d="M352,22 L348,74 L356,124 L351,176"
            stroke="#131518"
            strokeWidth="1.4"
            fill="none"
            opacity="0.55"
          />
          <path
            d="M884,598 L890,664 L882,732 L888,796"
            stroke="#121417"
            strokeWidth="1.3"
            fill="none"
            opacity="0.5"
          />
          <path
            d="M142,690 Q235,635 322,678"
            stroke="#0d0e11"
            strokeWidth="14"
            strokeLinecap="round"
            fill="none"
            opacity="0.22"
            strokeDasharray="18 6 10 4"
          />
          <path
            d="M845,250 Q915,222 978,266"
            stroke="#0b0c0f"
            strokeWidth="11"
            strokeLinecap="round"
            fill="none"
            opacity="0.2"
            strokeDasharray="14 6 8 4"
          />
          <circle cx="290" cy="112" r="2.5" fill="#0c0d10" opacity="0.8" />
          <circle cx="604" cy="96" r="2.5" fill="#0c0d10" opacity="0.75" />
          <circle cx="942" cy="644" r="2.5" fill="#0c0d10" opacity="0.75" />

          {/* Taped vintage Daytona track map */}
          <g transform="translate(302 68) rotate(3.2)" opacity="0.68">
            <rect
              x="0"
              y="0"
              width="112"
              height="80"
              rx="2"
              fill="#d8cfb8"
              stroke="#9e947d"
              strokeWidth="1"
            />
            <rect
              x="-8"
              y="-5"
              width="26"
              height="9"
              transform="rotate(-18 6 0)"
              fill="#e7d7ad"
              opacity="0.84"
            />
            <rect
              x="92"
              y="-4"
              width="26"
              height="9"
              transform="rotate(16 104 1)"
              fill="#e7d7ad"
              opacity="0.84"
            />
            <text
              x="10"
              y="15"
              fontSize="6.8"
              fontFamily="monospace"
              fontWeight="bold"
              fill="#3f3a31"
            >
              DAYTONA 24H NOTES
            </text>
            <path
              d="M20,60 Q14,42 25,28 L82,24 Q100,32 90,56 L68,60 L60,46 L46,56 L38,44 L20,60 Z"
              fill="none"
              stroke="#8b2626"
              strokeWidth="2"
            />
            <line
              x1="10"
              y1="70"
              x2="76"
              y2="70"
              stroke="#6b6356"
              strokeWidth="1"
              strokeDasharray="3 2"
            />
          </g>

          {/* Yellowed paddock note */}
          <g transform="translate(22 868) rotate(-3.5)" opacity="0.66">
            <rect
              x="0"
              y="0"
              width="92"
              height="60"
              rx="2"
              fill="#e5d9b6"
              stroke="#a69a7c"
              strokeWidth="1"
            />
            <rect x="32" y="-5" width="26" height="9" fill="#efe2bc" opacity="0.86" />
            <text
              x="8"
              y="15"
              fontSize="6.8"
              fontFamily="monospace"
              fontWeight="bold"
              fill="#2c2924"
            >
              {paddockNoteLabel}
            </text>
            <line x1="8" y1="25" x2="78" y2="25" stroke="#6c6455" strokeWidth="1.2" />
            <line x1="8" y1="35" x2="68" y2="35" stroke="#6c6455" strokeWidth="1.2" />
            <line x1="8" y1="45" x2="82" y2="45" stroke="#6c6455" strokeWidth="1.2" />
          </g>
        </svg>

        <div className={styles.stage}>
          {/* Wall-Mounted Plaque Bands & Heavy Oak Trophy Shelves */}
          {displayBands.map((band) =>
            band.type === 'wall' ? (
              <WallPlaquesBand
                key={band.id}
                stencil={band.stencil}
                badgeText={band.badgeText}
                badgeTone={band.badgeTone}
                entries={band.entries}
                jitter={jitter}
                labels={labels}
                clubName={normalizedClubName}
                onHoverStart={handleHoverStart}
                onHoverEnd={handleHoverEnd}
                onInspect={onInspect}
              />
            ) : (
              <WoodShelfRow
                key={band.shelf.id}
                stencil={band.shelf.stencil}
                badgeText={band.shelf.badgeText}
                badgeTone={band.shelf.badgeTone}
                units={band.shelf.units}
                abovePlaques={band.shelf.abovePlaques}
                isHero={band.shelf.isHero}
                allowInlineWall={plaqueLayout === 'mixed'}
                jitter={jitter}
                labels={labels}
                clubName={normalizedClubName}
                onHoverStart={handleHoverStart}
                onHoverEnd={handleHoverEnd}
                onInspect={onInspect}
              />
            )
          )}

          {/* Storage Footer Strip when curated/shuffled */}
          {allEntries.length > curated.shown.length && (
            <div className={styles.storageFooter}>
              <span>
                Displaying <strong>{curated.shown.length}</strong> of{' '}
                <strong>{allEntries.length}</strong> matching awards on this clubhouse wall (
                {allEntries.length - curated.shown.length} in storage).
              </span>
              <div className={styles.storageLinks}>
                <button
                  type="button"
                  className={styles.storageLinkBtn}
                  onClick={() => {
                    onCurationChange('shuffle')
                    setShuffleNonce((n) => n + 1)
                  }}
                >
                  Shuffle shelf
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  className={styles.storageLinkBtn}
                  onClick={() => {
                    setBayIndex(0)
                    onCurationChange('bays')
                  }}
                >
                  Browse Wall Bays
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  className={styles.storageLinkBtn}
                  onClick={() => onCurationChange('all')}
                >
                  Stack all shelves
                </button>
              </div>
            </div>
          )}
        </div>

        {hoveredPreview && <ClubhouseHoverCard preview={hoveredPreview} timeZone={timeZone} />}
      </div>
    </div>
  )
}
