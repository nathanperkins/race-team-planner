'use client'

import { Dices, Wrench } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import type {
  TrophyClubhouseCuration,
  TrophyClubhouseDualLayout,
  TrophyClubhouseSizeMetric,
  TrophyRoomTypeFilter,
} from '@/lib/trophy-room-filters'
import { formatIncidentsPerHour, type TrophyDisplayItem } from '@/lib/trophy-utils'
import ClubhouseTrophyArtwork from './ClubhouseTrophyArtwork'
import ClubhouseTrophyWorkshop from './ClubhouseTrophyWorkshop'
import {
  CLUBHOUSE_BUCKET_LEGENDS,
  CLUBHOUSE_SHELF_CAPACITY,
  buildClubhouseEntries,
  curateClubhouseEntries,
  type ClubhouseSizeBucket,
  type ClubhouseWallEntry,
} from './clubhouseTrophyCatalog'
import styles from './ClubhouseWallView.module.css'

interface ClubhouseWallViewProps {
  items: readonly TrophyDisplayItem[]
  typeFilter?: TrophyRoomTypeFilter
  sizeMetric: TrophyClubhouseSizeMetric
  dualLayout: TrophyClubhouseDualLayout
  curation: TrophyClubhouseCuration
  onCurationChange: (next: TrophyClubhouseCuration) => void
  onInspect: (item: TrophyDisplayItem) => void
}

interface ShelfDisplayUnit {
  id: string
  isPair: boolean
  entries: ClubhouseWallEntry[]
  maxBucketRank: number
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

function sortUnitsByScaleAscending(units: readonly ShelfDisplayUnit[]): ShelfDisplayUnit[] {
  return [...units].sort((a, b) => a.maxBucketRank - b.maxBucketRank)
}

function TrophySpotButton({
  entry,
  isWall,
  hideMineBadge = false,
  inDualPair = false,
  onInspect,
}: {
  entry: ClubhouseWallEntry
  isWall: boolean
  hideMineBadge?: boolean
  inDualPair?: boolean
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const { item, visual } = entry
  const patinaClass =
    visual.patina === 'patina-antique'
      ? styles.patinaAntique
      : visual.patina === 'patina-warm'
        ? styles.patinaWarm
        : ''

  const artwork = <ClubhouseTrophyArtwork entry={entry} />
  const titleTooltip = `${item.eventName} · ${visual.variantDesc} (${visual.layer})`
  const isDentistry = entry.focusKind === 'DENTISTRY'

  if (isWall) {
    return (
      <button
        type="button"
        onClick={() => onInspect(item)}
        className={`${styles.plaqueSpot} ${patinaClass}`}
        title={titleTooltip}
      >
        <span className={styles.wallNail} aria-hidden="true" />
        {item.viewerDrove && !hideMineBadge && <span className={styles.spotMine}>YOU</span>}
        <span className={`${styles.spotTag} ${isDentistry ? styles.spotTagDentistry : ''}`}>
          {entry.shortTag}
        </span>
        <div
          className={styles.svgWrap}
          style={{ transform: `rotate(${visual.tiltDeg.toFixed(1)}deg)` }}
        >
          {artwork}
        </div>
        <div className={styles.spotLabel}>
          <div className={styles.spotTitle}>{item.eventName}</div>
          <div className={styles.spotMeta}>{buildMetaLine(entry)}</div>
        </div>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => onInspect(item)}
      className={`${styles.trophySpot} ${inDualPair ? styles.trophySpotPaired : ''} ${patinaClass}`}
      title={titleTooltip}
    >
      {item.viewerDrove && !hideMineBadge && <span className={styles.spotMine}>YOU</span>}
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
      <div className={styles.svgWrap}>{artwork}</div>
      <div className={styles.contactShadow} aria-hidden="true" />
      <div className={styles.spotLabel}>
        <div className={styles.spotTitle}>
          {inDualPair && isDentistry ? 'Clean Driving Award' : item.eventName}
        </div>
        <div className={styles.spotMeta}>{buildMetaLine(entry)}</div>
      </div>
    </button>
  )
}

function WoodShelfRow({
  stencil,
  badgeText,
  badgeTone,
  units,
  isHero,
  onInspect,
}: {
  stencil: string
  badgeText: string
  badgeTone: 'default' | 'gold' | 'emerald'
  units: readonly ShelfDisplayUnit[]
  isHero: boolean
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const badgeClass =
    badgeTone === 'gold'
      ? `${styles.shelfBadge} ${styles.shelfBadgeGold}`
      : badgeTone === 'emerald'
        ? `${styles.shelfBadge} ${styles.shelfBadgeEmerald}`
        : styles.shelfBadge

  return (
    <div className={styles.shelfRow}>
      <div className={styles.shelfHeader}>
        <span className={styles.shelfStencil}>{stencil}</span>
        <span className={badgeClass}>{badgeText}</span>
      </div>
      <div className={`${styles.trophiesLineup} ${isHero ? styles.trophiesLineupHero : ''}`}>
        {units.map((unit) =>
          unit.isPair && unit.entries.length > 1 ? (
            <div key={unit.id} className={styles.dualPairGroup}>
              <span className={styles.dualPairRibbon}>DUAL AWARD · SAME RACE</span>
              <div className={styles.dualPairRow}>
                {unit.entries.map((entry, idx) => (
                  <TrophySpotButton
                    key={entry.key}
                    entry={entry}
                    isWall={false}
                    hideMineBadge={idx > 0}
                    inDualPair
                    onInspect={onInspect}
                  />
                ))}
              </div>
            </div>
          ) : (
            <TrophySpotButton
              key={unit.entries[0].key}
              entry={unit.entries[0]}
              isWall={false}
              onInspect={onInspect}
            />
          )
        )}
      </div>
      <div className={styles.woodPlank} aria-hidden="true" />
      <div className={styles.shelfBrackets} aria-hidden="true">
        <span className={styles.ironBracket} />
        <span className={styles.ironBracket} />
        <span className={styles.ironBracket} />
      </div>
    </div>
  )
}

export default function ClubhouseWallView({
  items,
  typeFilter = 'all',
  sizeMetric,
  dualLayout,
  curation,
  onCurationChange,
  onInspect,
}: ClubhouseWallViewProps) {
  const peelFilterId = `clubhousePeel-${useId().replace(/:/g, '')}`
  const [shuffleNonce, setShuffleNonce] = useState(1)
  const [pinSpecials, setPinSpecials] = useState(true)
  const [bayIndex, setBayIndex] = useState(0)
  const [showWorkshop, setShowWorkshop] = useState(false)

  const allEntries = useMemo(
    () => buildClubhouseEntries(items, sizeMetric, dualLayout, typeFilter),
    [items, sizeMetric, dualLayout, typeFilter]
  )

  const curated = useMemo(
    () =>
      curateClubhouseEntries(allEntries, curation, {
        shuffleNonce,
        pinSpecials,
        bayIndex,
        capacity: CLUBHOUSE_SHELF_CAPACITY,
      }),
    [allEntries, curation, shuffleNonce, pinSpecials, bayIndex]
  )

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

  const wallPlaques = useMemo(
    () => curated.shown.filter((e) => e.visual.placement === 'wall'),
    [curated.shown]
  )

  const shelfEntries = useMemo(
    () => curated.shown.filter((e) => e.visual.placement !== 'wall'),
    [curated.shown]
  )

  const shelves = useMemo(() => {
    const perShelf = 6

    if (dualLayout === 'own-shelf') {
      const podiumUnits = sortUnitsByScaleAscending(
        groupShelfUnits(shelfEntries.filter((e) => e.focusKind === 'PODIUM'))
      )
      const dentistryUnits = sortUnitsByScaleAscending(
        groupShelfUnits(shelfEntries.filter((e) => e.focusKind === 'DENTISTRY'))
      )
      const built: Array<{
        id: string
        stencil: string
        badgeText: string
        badgeTone: 'default' | 'gold' | 'emerald'
        units: ShelfDisplayUnit[]
        isHero: boolean
      }> = []

      for (let i = 0; i < podiumUnits.length; i += perShelf) {
        const chunk = podiumUnits.slice(i, i + perShelf)
        const idx = Math.floor(i / perShelf) + 1
        const itemCount = chunk.reduce((sum, u) => sum + u.entries.length, 0)
        built.push({
          id: `podium-${idx}`,
          stencil: `PODIUM SHELF ${padShelfNum(idx)} // SHOP CUPS, STANDING PLAQUES & CROWN JEWELS`,
          badgeText: `${itemCount} podium ${itemCount === 1 ? 'award' : 'awards'}`,
          badgeTone: 'gold',
          units: chunk,
          isHero: chunk.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental')),
        })
      }

      for (let i = 0; i < dentistryUnits.length; i += perShelf) {
        const chunk = dentistryUnits.slice(i, i + perShelf)
        const idx = Math.floor(i / perShelf) + 1
        const itemCount = chunk.reduce((sum, u) => sum + u.entries.length, 0)
        built.push({
          id: `dent-${idx}`,
          stencil:
            dentistryUnits.length > perShelf
              ? `DENTISTRY SHELF ${padShelfNum(idx)} // CLEAN DRIVING TROPHIES & PLAQUES`
              : 'DENTISTRY SHELF // CLEAN DRIVING TROPHIES & PLAQUES (≤2x · ≤3x · ≤4x/HR)',
          badgeText: `${itemCount} clean-drive ${itemCount === 1 ? 'award' : 'awards'}`,
          badgeTone: 'emerald',
          units: chunk,
          isHero: chunk.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental')),
        })
      }

      return built
    }

    if (shelfEntries.length === 0) return []
    const atomicUnits = sortUnitsByScaleAscending(groupShelfUnits(shelfEntries))
    const shelvesCount = Math.max(1, Math.ceil(shelfEntries.length / perShelf))
    const buckets: ShelfDisplayUnit[][] = Array.from({ length: shelvesCount }, () => [])
    const bucketLoads = new Array<number>(shelvesCount).fill(0)

    // Distribute atomic units across shelves so dual pairs are never split across shelves
    // and every shelf gets a natural mix of small → monumental awards
    for (const unit of atomicUnits) {
      let targetIdx = 0
      for (let b = 1; b < shelvesCount; b++) {
        if (bucketLoads[b] < bucketLoads[targetIdx]) {
          targetIdx = b
        }
      }
      buckets[targetIdx].push(unit)
      bucketLoads[targetIdx] += unit.entries.length
    }

    return buckets
      .filter((chunk) => chunk.length > 0)
      .map((chunk, i) => {
        const ordered = sortUnitsByScaleAscending(chunk)
        const itemCount = ordered.reduce((sum, u) => sum + u.entries.length, 0)
        const hasPairs = ordered.some((u) => u.isPair)
        const hasPlaques = ordered.some((u) => u.entries.some((e) => e.visual.isPlaque))
        const isHero = ordered.some((u) => u.entries.some((x) => x.visual.bucket === 'monumental'))
        const descriptor = isHero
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
          badgeTone: isHero ? ('gold' as const) : ('default' as const),
          units: ordered,
          isHero,
        }
      })
  }, [dualLayout, shelfEntries])

  const legendBuckets = CLUBHOUSE_BUCKET_LEGENDS[sizeMetric]
  const canShuffle = allEntries.length > CLUBHOUSE_SHELF_CAPACITY

  return (
    <div className={styles.wrapper} data-testid="clubhouse-wall-view">
      {/* Dynamic Size Bucket Legend */}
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

      {/* Clubhouse Wall Status & Shuffle / Bay Action Strip */}
      <div className={styles.actionStrip}>
        <div className={styles.actionMeta}>
          <span className={`${styles.actionPill} ${styles.actionPillAccent}`}>
            On Wall: {curated.shown.length} / {allEntries.length}
          </span>
          <span className={styles.actionPill}>
            Plaques: {plaqueCount} · Trophies: {curated.shown.length - plaqueCount}
          </span>
          <span className={styles.actionPill}>
            Unique Styles: {uniqueStyleCount} / {curated.shown.length}
          </span>
          <span>{curated.modeNote}</span>
          {hasEstimatedSplits && (
            <span>· Split totals estimated on Live DB until split counts are synced</span>
          )}
        </div>

        <div className={styles.actionControls}>
          {curation === 'shuffle' && canShuffle && (
            <>
              <label className={styles.pinToggle}>
                <input
                  type="checkbox"
                  checked={pinSpecials}
                  onChange={(e) => setPinSpecials(e.target.checked)}
                />
                <span>Pin Crown Jewels</span>
              </label>
              <button
                type="button"
                className={styles.shuffleBtn}
                onClick={() => setShuffleNonce((n) => n + 1)}
              >
                <Dices size={14} aria-hidden="true" />
                <span>Restock Shelf</span>
              </button>
            </>
          )}

          {curation === 'bays' && curated.totalBays > 1 && (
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

          <button
            type="button"
            aria-expanded={showWorkshop}
            onClick={() => setShowWorkshop((open) => !open)}
            className={`${styles.workshopToggleBtn} ${
              showWorkshop ? styles.workshopToggleBtnActive : ''
            }`}
          >
            <Wrench size={13} aria-hidden="true" />
            <span>{showWorkshop ? 'Hide Workshop' : 'Trophy Workshop'}</span>
          </button>
        </div>
      </div>

      {showWorkshop && <ClubhouseTrophyWorkshop sizeMetric={sizeMetric} />}

      {/* The 2D Weathered Racing Clubhouse Wall */}
      <div className={styles.clubhouseWall}>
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

          {/* Yellowed SRG paddock note */}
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
              SRG PADDOCK
            </text>
            <line x1="8" y1="25" x2="78" y2="25" stroke="#6c6455" strokeWidth="1.2" />
            <line x1="8" y1="35" x2="68" y2="35" stroke="#6c6455" strokeWidth="1.2" />
            <line x1="8" y1="45" x2="82" y2="45" stroke="#6c6455" strokeWidth="1.2" />
          </g>
        </svg>

        <div className={styles.stage}>
          {/* Wall-Mounted Plaques Row */}
          {wallPlaques.length > 0 && (
            <div>
              <div className={styles.shelfHeader}>
                <span className={styles.shelfStencil}>
                  WALL MOUNT // NAILED PLAQUES, BRASS SHIELDS &amp; ACRYLICS
                </span>
                <span className={styles.shelfBadge}>
                  {wallPlaques.length} mounted · Click any plaque or trophy to inspect
                </span>
              </div>
              <div className={styles.wallPlaquesRow}>
                {wallPlaques.map((entry) => (
                  <TrophySpotButton key={entry.key} entry={entry} isWall onInspect={onInspect} />
                ))}
              </div>
            </div>
          )}

          {/* Heavy Oak Trophy Shelves */}
          {shelves.map((shelf) => (
            <WoodShelfRow
              key={shelf.id}
              stencil={shelf.stencil}
              badgeText={shelf.badgeText}
              badgeTone={shelf.badgeTone}
              units={shelf.units}
              isHero={shelf.isHero}
              onInspect={onInspect}
            />
          ))}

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
      </div>
    </div>
  )
}
