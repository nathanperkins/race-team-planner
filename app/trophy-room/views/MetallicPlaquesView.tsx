'use client'

import { ExternalLink, Maximize2 } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, type CSSProperties, type PointerEvent } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatPodiumAccessibleLabel,
  formatTrophyDuration,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import styles from './MetallicPlaquesView.module.css'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import type { TrophyRoomViewProps } from './types'

interface MetalPalette {
  hi: string
  bright: string
  mid: string
  deep: string
  dark: string
  ink: string
  rimStart: string
  rimMid: string
  rimEnd: string
  plateTop: string
  plateMid: string
  plateBot: string
  glow: string
  halo: string
  hairline: string
  pillBg: string
  pillBorder: string
  pillText: string
  foilHue: string
  posLabel: string
}

const METAL_PALETTES: Record<TrophyTier, MetalPalette> = {
  GOLD: {
    hi: '#fef9c3',
    bright: '#fde047',
    mid: '#f59e0b',
    deep: '#b45309',
    dark: '#5c2d0c',
    ink: '#3f1d06',
    rimStart: '#fef08a',
    rimMid: '#d97706',
    rimEnd: '#78350f',
    plateTop: 'rgba(66, 44, 12, 0.94)',
    plateMid: '#121826',
    plateBot: '#090e1a',
    glow: 'rgba(245, 158, 11, 0.34)',
    halo: 'rgba(251, 191, 36, 0.28)',
    hairline: 'rgba(253, 224, 71, 0.34)',
    pillBg: 'rgba(245, 158, 11, 0.16)',
    pillBorder: 'rgba(251, 191, 36, 0.48)',
    pillText: '#fef08a',
    foilHue: 'rgba(254, 240, 138, 0.26)',
    posLabel: '1',
  },
  SILVER: {
    hi: '#ffffff',
    bright: '#f1f5f9',
    mid: '#cbd5e1',
    deep: '#64748b',
    dark: '#1e293b',
    ink: '#0f172a',
    rimStart: '#f8fafc',
    rimMid: '#94a3b8',
    rimEnd: '#334155',
    plateTop: 'rgba(42, 53, 72, 0.94)',
    plateMid: '#111827',
    plateBot: '#090e1a',
    glow: 'rgba(203, 213, 225, 0.28)',
    halo: 'rgba(226, 232, 240, 0.24)',
    hairline: 'rgba(226, 232, 240, 0.30)',
    pillBg: 'rgba(203, 213, 225, 0.14)',
    pillBorder: 'rgba(203, 213, 225, 0.44)',
    pillText: '#f1f5f9',
    foilHue: 'rgba(226, 232, 240, 0.24)',
    posLabel: '2',
  },
  BRONZE: {
    hi: '#ffedd5',
    bright: '#fdba74',
    mid: '#ea8c38',
    deep: '#9a3412',
    dark: '#431407',
    ink: '#2d0c04',
    rimStart: '#fed7aa',
    rimMid: '#c25e1e',
    rimEnd: '#5a210c',
    plateTop: 'rgba(64, 30, 15, 0.94)',
    plateMid: '#141724',
    plateBot: '#0a0d17',
    glow: 'rgba(234, 140, 56, 0.30)',
    halo: 'rgba(251, 146, 60, 0.25)',
    hairline: 'rgba(253, 186, 116, 0.32)',
    pillBg: 'rgba(234, 140, 56, 0.16)',
    pillBorder: 'rgba(251, 146, 60, 0.45)',
    pillText: '#fed7aa',
    foilHue: 'rgba(253, 186, 116, 0.24)',
    posLabel: '3',
  },
}

interface CheckeredCellGeometry {
  outerPoints: string
  innerPoints: string
  even: boolean
}

function buildCheckeredArcGeometry(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
  segments: number
): readonly CheckeredCellGeometry[] {
  const cells: CheckeredCellGeometry[] = []
  const step = (endDeg - startDeg) / segments
  const rMid = (rInner + rOuter) / 2

  for (let i = 0; i < segments; i += 1) {
    const a0 = ((startDeg + i * step) * Math.PI) / 180
    const a1 = ((startDeg + (i + 1) * step) * Math.PI) / 180

    const ox0 = cx + rMid * Math.cos(a0)
    const oy0 = cy + rMid * Math.sin(a0)
    const ox1 = cx + rOuter * Math.cos(a0)
    const oy1 = cy + rOuter * Math.sin(a0)
    const ox2 = cx + rOuter * Math.cos(a1)
    const oy2 = cy + rOuter * Math.sin(a1)
    const ox3 = cx + rMid * Math.cos(a1)
    const oy3 = cy + rMid * Math.sin(a1)

    const ix0 = cx + rInner * Math.cos(a0)
    const iy0 = cy + rInner * Math.sin(a0)
    const ix1 = cx + rMid * Math.cos(a0)
    const iy1 = cy + rMid * Math.sin(a0)
    const ix2 = cx + rMid * Math.cos(a1)
    const iy2 = cy + rMid * Math.sin(a1)
    const ix3 = cx + rInner * Math.cos(a1)
    const iy3 = cy + rInner * Math.sin(a1)

    cells.push({
      outerPoints: `${ox0.toFixed(1)},${oy0.toFixed(1)} ${ox1.toFixed(1)},${oy1.toFixed(1)} ${ox2.toFixed(1)},${oy2.toFixed(1)} ${ox3.toFixed(1)},${oy3.toFixed(1)}`,
      innerPoints: `${ix0.toFixed(1)},${iy0.toFixed(1)} ${ix1.toFixed(1)},${iy1.toFixed(1)} ${ix2.toFixed(1)},${iy2.toFixed(1)} ${ix3.toFixed(1)},${iy3.toFixed(1)}`,
      even: i % 2 === 0,
    })
  }

  return cells
}

const PODIUM_CHECKERED_ARCS = buildCheckeredArcGeometry(60, 60, 44.5, 50.5, -155, -25, 16)
const DENTISTRY_CHECKERED_ARCS = buildCheckeredArcGeometry(60, 60, 45, 49.5, 25, 155, 12)

function sanitizeSvgId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '')
}

type StageStyleVars = CSSProperties & {
  '--cc-glow': string
}

type PlaqueStyleVars = CSSProperties & {
  '--cc-rim-start': string
  '--cc-rim-mid': string
  '--cc-rim-end': string
  '--cc-plate-top': string
  '--cc-plate-mid': string
  '--cc-plate-bot': string
  '--cc-glow': string
  '--cc-halo': string
  '--cc-hairline': string
  '--cc-foil-hue': string
}

type PillStyleVars = CSSProperties & {
  '--cc-pill-bg': string
  '--cc-pill-border': string
  '--cc-pill-text': string
}

const MAX_TILT_DEG = 6.5

function canUsePointerTilt(pointerType: string): boolean {
  if (pointerType === 'touch') {
    return false
  }
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return false
  }
  if (window.matchMedia('(pointer: coarse)').matches) {
    return false
  }
  return true
}

function PodiumMedallionSvg({
  tier,
  position,
  className,
}: {
  tier: TrophyTier
  position: number
  className: string
}) {
  const rawId = useId()
  const uid = `cc-pm-${sanitizeSvgId(rawId)}`
  const m = METAL_PALETTES[tier]
  const displayPos = `P${position > 0 ? Math.trunc(position) : m.posLabel}`
  const isGold = tier === 'GOLD'

  return (
    <svg
      viewBox="0 0 120 120"
      className={`${styles.medallionSvg} ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${uid}-rim`} x1="12%" y1="4%" x2="88%" y2="96%">
          <stop offset="0%" stopColor={m.hi} />
          <stop offset="32%" stopColor={m.mid} />
          <stop offset="72%" stopColor={m.deep} />
          <stop offset="100%" stopColor={m.hi} />
        </linearGradient>
        <radialGradient id={`${uid}-disc`} cx="45%" cy="32%" r="64%">
          <stop offset="0%" stopColor={m.deep} stopOpacity="0.55" />
          <stop offset="55%" stopColor="#111827" />
          <stop offset="100%" stopColor="#050811" />
        </radialGradient>
        <linearGradient id={`${uid}-cup`} x1="18%" y1="8%" x2="82%" y2="92%">
          <stop offset="0%" stopColor={m.hi} />
          <stop offset="44%" stopColor={m.mid} />
          <stop offset="100%" stopColor={m.deep} />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor={m.hi} stopOpacity="0.16" />
        </linearGradient>
      </defs>

      {/* Outer Machined Octagon Crest Base */}
      <polygon
        points="38,5 82,5 115,38 115,82 82,115 38,115 5,82 5,38"
        fill="#0b1120"
        stroke={`url(#${uid}-rim)`}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <polygon
        points="40,9 80,9 111,40 111,80 80,111 40,111 9,80 9,40"
        fill="none"
        stroke={m.hi}
        strokeOpacity="0.28"
        strokeWidth="1"
      />

      {/* Circular Checkered-Flag Bezel Track */}
      <circle cx="60" cy="60" r="51" fill="#090e1a" stroke={m.deep} strokeWidth="1.2" />
      {PODIUM_CHECKERED_ARCS.map((cell, index) => (
        <g key={index} opacity="0.9">
          <polygon points={cell.outerPoints} fill={cell.even ? m.hi : '#0f172a'} />
          <polygon points={cell.innerPoints} fill={cell.even ? '#0f172a' : m.hi} />
        </g>
      ))}

      {/* Recessed Sunburst Inner Medallion Disc */}
      <circle
        cx="60"
        cy="60"
        r="43.5"
        fill={`url(#${uid}-disc)`}
        stroke={`url(#${uid}-rim)`}
        strokeWidth="2.2"
      />
      <circle
        cx="60"
        cy="60"
        r="39"
        fill="none"
        stroke={m.mid}
        strokeOpacity="0.26"
        strokeWidth="1"
        strokeDasharray="3 3"
      />

      {/* Subtle Radial Sunburst Rays */}
      <g stroke={m.hi} strokeOpacity="0.1" strokeWidth="1.1">
        <line x1="60" y1="22" x2="60" y2="98" />
        <line x1="22" y1="60" x2="98" y2="60" />
        <line x1="33" y1="33" x2="87" y2="87" />
        <line x1="87" y1="33" x2="33" y2="87" />
      </g>

      {/* Embossed Laurel Wreath Framing the Cup */}
      <g fill="none" stroke={`url(#${uid}-cup)`} strokeLinecap="round">
        <path d="M31 80 C22 68 22 48 31 35" strokeWidth="2.2" />
        <path d="M89 80 C98 68 98 48 89 35" strokeWidth="2.2" />
      </g>
      <g fill={m.mid} opacity="0.88">
        <ellipse cx="25" cy="46" rx="4.4" ry="2.1" transform="rotate(-35 25 46)" />
        <ellipse cx="23.5" cy="57" rx="4.6" ry="2.1" transform="rotate(-12 23.5 57)" />
        <ellipse cx="25" cy="68" rx="4.4" ry="2.1" transform="rotate(16 25 68)" />
        <ellipse cx="30" cy="78" rx="4.2" ry="2" transform="rotate(38 30 78)" />
        <ellipse cx="95" cy="46" rx="4.4" ry="2.1" transform="rotate(35 95 46)" />
        <ellipse cx="96.5" cy="57" rx="4.6" ry="2.1" transform="rotate(12 96.5 57)" />
        <ellipse cx="95" cy="68" rx="4.4" ry="2.1" transform="rotate(-16 95 68)" />
        <ellipse cx="90" cy="78" rx="4.2" ry="2" transform="rotate(-38 90 78)" />
      </g>

      {isGold ? (
        <path
          d="M60 17 L62.3 22.2 L68 23 L63.8 26.8 L64.9 32.4 L60 29.6 L55.1 32.4 L56.2 26.8 L52 23 L57.7 22.2 Z"
          fill={m.hi}
          stroke={m.deep}
          strokeWidth="0.7"
        />
      ) : (
        <polygon
          points="60,19 65,24.5 60,30 55,24.5"
          fill={`url(#${uid}-cup)`}
          stroke={m.dark}
          strokeWidth="0.8"
        />
      )}

      {/* Sculpted Championship Chalice Silhouette */}
      <path
        d="M42 40 H34 C33.5 52 38 59 46 61"
        fill="none"
        stroke={`url(#${uid}-cup)`}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <path
        d="M78 40 H86 C86.5 52 82 59 74 61"
        fill="none"
        stroke={`url(#${uid}-cup)`}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <path
        d="M40 36 H80 V51 C80 63.5 71 72 60 72 C49 72 40 63.5 40 51 Z"
        fill={`url(#${uid}-cup)`}
        stroke={m.dark}
        strokeWidth="1.4"
      />
      <ellipse cx="60" cy="36" rx="20" ry="3.8" fill={m.hi} stroke={m.deep} strokeWidth="1.1" />
      <path
        d="M45 41 V51 C45 58 49 64 54.5 67"
        fill="none"
        stroke={m.hi}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.62"
      />
      <rect x="56" y="72" width="8" height="10" rx="1.5" fill={`url(#${uid}-cup)`} />
      <path
        d="M46 82 H74 L77 88 H43 Z"
        fill={`url(#${uid}-cup)`}
        stroke={m.dark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <rect
        x="40"
        y="88"
        width="40"
        height="5"
        rx="2"
        fill="#1e293b"
        stroke={m.mid}
        strokeOpacity="0.55"
        strokeWidth="1"
      />

      {/* Bold Embossed Position Numeral */}
      <text
        x="60"
        y="60"
        textAnchor="middle"
        fill={m.ink}
        fontSize="19"
        fontWeight="900"
        letterSpacing="-0.5"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
      >
        {displayPos}
      </text>

      {/* Gloss Diagonal Lens Overlay */}
      <circle cx="60" cy="60" r="43" fill={`url(#${uid}-sheen)`} pointerEvents="none" />
    </svg>
  )
}

function DentistryMedallionSvg({ tier, className }: { tier: TrophyTier; className: string }) {
  const rawId = useId()
  const uid = `cc-dm-${sanitizeSvgId(rawId)}`
  const m = METAL_PALETTES[tier]

  return (
    <svg
      viewBox="0 0 120 120"
      className={`${styles.medallionSvg} ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${uid}-bezel`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#6ee7b7" />
          <stop offset="35%" stopColor="#10b981" />
          <stop offset="72%" stopColor={m.mid} />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <radialGradient id={`${uid}-field`} cx="50%" cy="42%" r="58%">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.34" />
          <stop offset="56%" stopColor="#0b1b20" />
          <stop offset="100%" stopColor="#050b12" />
        </radialGradient>
        <linearGradient id={`${uid}-gem`} x1="12%" y1="6%" x2="88%" y2="94%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="28%" stopColor={m.hi} />
          <stop offset="65%" stopColor={m.mid} />
          <stop offset="100%" stopColor={m.deep} />
        </linearGradient>
        <linearGradient id={`${uid}-prism`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#a7f3d0" stopOpacity="0.72" />
          <stop offset="50%" stopColor="#10b981" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.32" />
        </linearGradient>
      </defs>

      {/* Octagonal Emerald-Anodized Seal Frame */}
      <polygon
        points="38,5 82,5 115,38 115,82 82,115 38,115 5,82 5,38"
        fill="#061217"
        stroke={`url(#${uid}-bezel)`}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <circle
        cx="60"
        cy="60"
        r="50.5"
        fill="#071319"
        stroke="#10b981"
        strokeOpacity="0.45"
        strokeWidth="1.1"
      />
      {DENTISTRY_CHECKERED_ARCS.map((cell, index) => (
        <g key={index} opacity="0.9">
          <polygon points={cell.outerPoints} fill={cell.even ? '#34d399' : '#064e3b'} />
          <polygon points={cell.innerPoints} fill={cell.even ? '#064e3b' : '#34d399'} />
        </g>
      ))}

      {/* Recessed Crystalline Chamber */}
      <circle cx="60" cy="60" r="43.5" fill={`url(#${uid}-field)`} stroke={m.mid} strokeWidth="2" />
      <polygon
        points="60,18 90,30 102,60 90,90 60,102 30,90 18,60 30,30"
        fill="none"
        stroke="#34d399"
        strokeOpacity="0.28"
        strokeWidth="1.1"
      />
      <polygon points="60,23 86,60 60,97 34,60" fill={`url(#${uid}-prism)`} opacity="0.26" />

      {/* Precision Compass Ticks */}
      <g stroke="#6ee7b7" strokeWidth="1.8" strokeLinecap="round" opacity="0.75">
        <line x1="60" y1="16.5" x2="60" y2="22" />
        <line x1="16.5" y1="60" x2="22" y2="60" />
        <line x1="98" y1="60" x2="103.5" y2="60" />
      </g>

      {/* Sculpted Faceted Crystalline Clean-Driving Emblem */}
      <path
        d="M42 30 C32 30 27.5 39 29.8 50.5 C31.6 59.5 35.2 75 39.4 84.5 C41.8 89.8 47.2 89.8 50 83.4 L55.4 69.2 C57 65 63 65 64.6 69.2 L70 83.4 C72.8 89.8 78.2 89.8 80.6 84.5 C84.8 75 88.4 59.5 90.2 50.5 C92.5 39 88 30 78 30 C71.2 30 66.4 34.4 60 34.4 C53.6 34.4 48.8 30 42 30 Z"
        fill={`url(#${uid}-gem)`}
        stroke={m.dark}
        strokeWidth="1.7"
        strokeLinejoin="round"
      />

      {/* Internal Crystal Facet Lines */}
      <polygon points="42,32 60,36.5 52,55 34,49" fill="#ffffff" opacity="0.3" />
      <polygon points="78,32 86,49 68,55 60,36.5" fill={m.deep} opacity="0.22" />
      <polygon points="52,55 68,55 60,65" fill="#6ee7b7" opacity="0.34" />
      <path
        d="M42 32 L52 55 L42 82 M78 32 L68 55 L78 82 M52 55 L68 55"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.38"
        strokeWidth="1"
      />

      {/* Specular Gloss Rim */}
      <path
        d="M38.5 38.5 C36 43 35.8 49 37.5 56"
        fill="none"
        stroke="#ffffff"
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.88"
      />

      {/* Emerald Prismatic Sparkle Glints */}
      <path
        d="M89 21 L91.8 27.8 L98.6 30.6 L91.8 33.4 L89 40.2 L86.2 33.4 L79.4 30.6 L86.2 27.8 Z"
        fill="#6ee7b7"
        stroke="#064e3b"
        strokeWidth="0.8"
      />
      <path
        d="M29 22 L30.8 26.2 L35 28 L30.8 29.8 L29 34 L27.2 29.8 L23 28 L27.2 26.2 Z"
        fill="#ffffff"
        opacity="0.92"
      />
      <circle cx="88" cy="79" r="2.2" fill="#34d399" opacity="0.85" />
    </svg>
  )
}

function MedallionShowcase({ item }: { item: TrophyDisplayItem }) {
  if (item.isDual && item.podium && item.dentistry) {
    return (
      <div className={styles.dualStage}>
        <div className={styles.dualHalo} aria-hidden="true" />
        <div className={styles.dualCrests}>
          <div className={styles.dualLeft}>
            <PodiumMedallionSvg
              tier={item.podium.tier}
              position={item.podium.finishPositionInClass}
              className={styles.medallionDualPodium}
            />
          </div>
          <div className={styles.dualClasp} aria-hidden="true">
            <span className={styles.dualClaspGem} />
          </div>
          <div className={styles.dualRight}>
            <DentistryMedallionSvg
              tier={item.dentistry.tier}
              className={styles.medallionDualDentistry}
            />
          </div>
        </div>
        <div className={styles.cleanPodiumTag}>
          <span className={styles.cleanPodiumStar} aria-hidden="true">
            ✦
          </span>
          <span>Clean Podium Dual Crest</span>
        </div>
      </div>
    )
  }

  if (item.podium) {
    return (
      <div className={styles.singleStage}>
        <div className={styles.singleHalo} aria-hidden="true" />
        <PodiumMedallionSvg
          tier={item.podium.tier}
          position={item.podium.finishPositionInClass}
          className={styles.medallionSingle}
        />
      </div>
    )
  }

  if (item.dentistry) {
    return (
      <div className={styles.singleStage}>
        <div className={`${styles.singleHalo} ${styles.singleHaloEmerald}`} aria-hidden="true" />
        <DentistryMedallionSvg tier={item.dentistry.tier} className={styles.medallionSingle} />
      </div>
    )
  }

  return null
}

function formatMarqueeRibbonLabel(raceDurationMins: number | null): string {
  if (raceDurationMins !== null && Number.isFinite(raceDurationMins) && raceDurationMins > 0) {
    if (raceDurationMins >= 60 && raceDurationMins % 60 === 0) {
      return `★ ${raceDurationMins / 60}H SPECIAL`
    }
    const formatted = formatTrophyDuration(raceDurationMins)
    if (formatted && formatted.length <= 5) {
      return `★ ${formatted.toUpperCase()} SPECIAL`
    }
  }
  return '★ SPECIAL'
}

function formatPodiumPillText(
  finishPositionInClass: number,
  carsInClass: number,
  carClassName: string
): string {
  const trimmedClass = carClassName.trim()
  const posPart =
    Number.isFinite(carsInClass) && carsInClass > 0
      ? `P${Math.trunc(finishPositionInClass)}/${Math.trunc(carsInClass)}`
      : `P${Math.trunc(finishPositionInClass)}`

  return trimmedClass ? `${posPart} ${trimmedClass}` : posPart
}

function countSeasonAwards(seasonItems: readonly TrophyDisplayItem[]): number {
  let awards = 0
  for (const item of seasonItems) {
    if (item.podium) awards += 1
    if (item.dentistry) awards += 1
  }
  return awards
}

function MetallicPlaqueCard({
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
  const plaqueRef = useRef<HTMLElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null)

  const resetTilt = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    pendingCoordsRef.current = null
    const el = plaqueRef.current
    if (!el) return
    el.classList.remove(styles.tilting)
    el.style.setProperty('--cc-rx', '0deg')
    el.style.setProperty('--cc-ry', '0deg')
    el.style.setProperty('--cc-glint', '0')
  }, [])

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
  }, [])

  const applyTilt = useCallback(() => {
    rafIdRef.current = null
    const el = plaqueRef.current
    const coords = pendingCoordsRef.current
    if (!el || !coords) return

    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const px = Math.min(1, Math.max(0, (coords.x - rect.left) / rect.width))
    const py = Math.min(1, Math.max(0, (coords.y - rect.top) / rect.height))

    const rotY = (px - 0.5) * 2 * MAX_TILT_DEG
    const rotX = (0.5 - py) * 2 * MAX_TILT_DEG
    const foilAngle = 95 + px * 55 - py * 20

    el.style.setProperty('--cc-rx', `${rotX.toFixed(2)}deg`)
    el.style.setProperty('--cc-ry', `${rotY.toFixed(2)}deg`)
    el.style.setProperty('--cc-mx', `${(px * 100).toFixed(1)}%`)
    el.style.setProperty('--cc-my', `${(py * 100).toFixed(1)}%`)
    el.style.setProperty('--cc-foil-angle', `${foilAngle.toFixed(1)}deg`)
    el.style.setProperty('--cc-glint', '1')
  }, [])

  const handlePointerEnter = useCallback((event: PointerEvent<HTMLElement>) => {
    if (!canUsePointerTilt(event.pointerType)) return
    plaqueRef.current?.classList.add(styles.tilting)
  }, [])

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!canUsePointerTilt(event.pointerType)) return
      pendingCoordsRef.current = { x: event.clientX, y: event.clientY }
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(applyTilt)
      }
    },
    [applyTilt]
  )

  const isDentistryOnly = !item.podium && Boolean(item.dentistry)
  const metal = METAL_PALETTES[item.primaryTier]
  const classAccent = getCarClassAccent(item.carClassName)
  const trimmedClass = item.carClassName.trim()

  const rimStart = isDentistryOnly ? '#6ee7b7' : metal.rimStart
  const rimMid = isDentistryOnly ? '#10b981' : metal.rimMid
  const rimEnd = isDentistryOnly ? '#064e3b' : metal.rimEnd
  const plateTop = isDentistryOnly ? 'rgba(9, 46, 42, 0.95)' : metal.plateTop
  const glow = isDentistryOnly ? 'rgba(16, 185, 129, 0.34)' : metal.glow
  const halo = isDentistryOnly ? 'rgba(16, 185, 129, 0.28)' : metal.halo
  const hairline = isDentistryOnly ? 'rgba(52, 211, 153, 0.34)' : metal.hairline
  const foilHue = isDentistryOnly ? 'rgba(110, 231, 183, 0.24)' : metal.foilHue

  const stageStyle: StageStyleVars = { '--cc-glow': glow }
  const plaqueStyle: PlaqueStyleVars = {
    '--cc-rim-start': rimStart,
    '--cc-rim-mid': rimMid,
    '--cc-rim-end': rimEnd,
    '--cc-plate-top': plateTop,
    '--cc-plate-mid': metal.plateMid,
    '--cc-plate-bot': metal.plateBot,
    '--cc-glow': glow,
    '--cc-halo': halo,
    '--cc-hairline': hairline,
    '--cc-foil-hue': foilHue,
  }

  const durationLabel =
    item.raceDurationMins !== null && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''

  const headerDurationText = durationLabel
    ? item.raceDurationMins !== null && item.raceDurationMins >= 180
      ? `${durationLabel} Endurance`
      : durationLabel
    : ''

  const trackLine =
    item.trackConfig &&
    item.trackConfig.trim().toLowerCase() !== item.trackName.trim().toLowerCase()
      ? `${item.trackName} — ${item.trackConfig}`
      : item.trackName

  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined

  const thirdColLabel = item.dentistry
    ? 'Clean Rate'
    : durationLabel
      ? 'Duration'
      : item.lapsComplete && item.lapsComplete > 0
        ? 'Laps'
        : 'Duration'
  const thirdColValue = item.dentistry
    ? `${item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr`
    : durationLabel
      ? durationLabel
      : item.lapsComplete && item.lapsComplete > 0
        ? item.lapsComplete.toLocaleString('en-US')
        : '—'

  const podiumMetal = item.podium ? METAL_PALETTES[item.podium.tier] : null
  const podiumPillStyle: PillStyleVars | undefined = podiumMetal
    ? {
        '--cc-pill-bg': podiumMetal.pillBg,
        '--cc-pill-border': podiumMetal.pillBorder,
        '--cc-pill-text': podiumMetal.pillText,
      }
    : undefined

  return (
    <div
      className={`${styles.plaqueStage} ${item.isMarquee ? styles.isMarquee : ''}`}
      style={stageStyle}
    >
      <article
        ref={plaqueRef}
        className={styles.plaque}
        style={plaqueStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={resetTilt}
        onPointerCancel={resetTilt}
      >
        <div className={styles.plaqueFrame}>
          <div className={styles.plaqueFrameBg} aria-hidden="true" />
          <div className={styles.plaqueInner}>
            {/* Clipped Chamfered Metal Plate Backdrop (Grain, Engraved Hairline, Rivets) */}
            <div className={styles.plaqueClipBackdrop} aria-hidden="true">
              <div className={styles.brushedGrain} />
              <div className={styles.engravedBorder} />
              <span className={`${styles.rivet} ${styles.rivetTl}`} />
              <span className={`${styles.rivet} ${styles.rivetTr}`} />
              <span className={`${styles.rivet} ${styles.rivetBl}`} />
              <span className={`${styles.rivet} ${styles.rivetBr}`} />
            </div>

            {/* Clipped Prismatic Foil Sheen Overlay */}
            <div className={styles.foilSheen} aria-hidden="true" />

            {/* Clipped Diagonal Marquee Corner Sash */}
            {item.isMarquee && (
              <div className={styles.plaqueOverlayClip} aria-hidden="true">
                <div className={styles.marqueeRibbon} title="Marquee Endurance Special Event">
                  <span className={styles.marqueeRibbonText}>
                    {formatMarqueeRibbonLabel(item.raceDurationMins)}
                  </span>
                </div>
              </div>
            )}

            {/* Plaque Top Header Row */}
            <div className={styles.plaqueHeader}>
              <span className={styles.teamTag}>{item.teamName?.trim() || 'Team Entry'}</span>
              {!item.isMarquee && headerDurationText ? (
                <span className={styles.durationTag}>{headerDurationText}</span>
              ) : item.isMarquee ? (
                <span className={styles.marqueeSpacer} aria-hidden="true" />
              ) : null}
            </div>

            {/* Bespoke Heraldic Medallion Centerpiece */}
            <div className={styles.medallionZone}>
              <MedallionShowcase item={item} />
            </div>

            {/* Award Pills & Event Engraving */}
            <div className={styles.identityBlock}>
              <div className={styles.awardRow}>
                {item.podium && podiumMetal && podiumPillStyle && (
                  <span
                    className={styles.awardPill}
                    style={podiumPillStyle}
                    aria-label={formatPodiumAccessibleLabel(
                      item.podium.finishPositionInClass,
                      item.podium.carsInClass,
                      item.podium.carClassName
                    )}
                  >
                    <span
                      className={styles.awardDot}
                      style={{ backgroundColor: podiumMetal.bright }}
                      aria-hidden="true"
                    />
                    <span>
                      {formatPodiumPillText(
                        item.podium.finishPositionInClass,
                        item.podium.carsInClass,
                        item.podium.carClassName
                      )}
                    </span>
                  </span>
                )}
                {item.dentistry && (
                  <Tooltip
                    id={dentistryTooltipId}
                    content={DENTISTRY_AWARD_EXPLANATION}
                    position="top"
                    multiline
                    className={styles.dentistryTooltipWrap}
                  >
                    <span
                      className={`${styles.awardPill} ${styles.awardPillDentistry}`}
                      tabIndex={0}
                      aria-describedby={dentistryTooltipId}
                    >
                      <span
                        className={`${styles.awardDot} ${styles.awardDotEmerald}`}
                        aria-hidden="true"
                      />
                      <span>{formatDentistryBadge(item.dentistry.award)}</span>
                    </span>
                  </Tooltip>
                )}
              </div>

              <h3 className={styles.eventTitle}>{item.eventName}</h3>
              <p className={styles.trackLine} title={trackLine}>
                <span
                  className={styles.classDot}
                  style={{ backgroundColor: classAccent }}
                  aria-hidden="true"
                />
                <span className={styles.trackText}>{trackLine}</span>
              </p>
            </div>

            {/* Recessed 3-Column Engraved Telemetry Strip */}
            <div className={styles.telemetryStrip}>
              <div className={styles.telemetryCell}>
                <div className={styles.telemetryLabel}>Class</div>
                <div className={styles.telemetryVal} title={trimmedClass || 'Open'}>
                  <span
                    className={styles.telemetryDot}
                    style={{ backgroundColor: classAccent }}
                    aria-hidden="true"
                  />
                  <span className={styles.telemetryValText}>{trimmedClass || 'Open'}</span>
                </div>
              </div>
              <div className={styles.telemetryCell}>
                <div className={styles.telemetryLabel}>Split SOF</div>
                <div className={`${styles.telemetryVal} ${styles.mono}`}>
                  {item.strengthOfField > 0 ? item.strengthOfField.toLocaleString('en-US') : '—'}
                </div>
              </div>
              <div className={styles.telemetryCell}>
                <div className={styles.telemetryLabel}>{thirdColLabel}</div>
                <div
                  className={`${styles.telemetryVal} ${styles.mono} ${
                    item.dentistry ? styles.valEmerald : ''
                  }`}
                >
                  {thirdColValue}
                </div>
              </div>
            </div>

            {/* Teammates & Engraved Footer */}
            <div className={styles.plaqueBottom}>
              <div className={styles.crewWrap}>
                <DriverAvatarChips
                  drivers={item.drivers}
                  viewerCustomerId={viewerCustomerId}
                  size="md"
                />
              </div>

              <footer className={styles.plaqueFooter}>
                {formattedDate && (
                  <time dateTime={isoDate} className={styles.footerDate}>
                    {formattedDate}
                  </time>
                )}
                <div className={styles.plaqueFooterActions}>
                  <button
                    type="button"
                    className={styles.inspectButton}
                    onClick={() => {
                      resetTilt()
                      onInspect(item)
                    }}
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
            </div>
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * Concept C — Collector's Metallic Plaques.
 * Season-grouped chamfered forged-metal championship plaques with bespoke heraldic medallions,
 * interlocking Clean Podium dual-crests, diagonal Special Event sashes, and pointer-tracked
 * subtle 3D tilt + prismatic foil sheen.
 */
export default function MetallicPlaquesView({
  items,
  timeZone,
  viewerCustomerId,
  onInspect,
}: TrophyRoomViewProps) {
  if (items.length === 0) {
    return (
      <section
        className={styles.galleryRoot}
        data-view-concept="c"
        aria-label="Collector's metallic trophy plaques"
      >
        <div className={styles.emptyState}>
          No championship plaques match the current filters. Try clearing a filter to inspect the
          full collector wall.
        </div>
      </section>
    )
  }

  const seasonGroups = groupTrophyDisplayItemsBySeason(items)

  return (
    <section
      className={styles.galleryRoot}
      data-view-concept="c"
      aria-label="Collector's metallic trophy plaques"
    >
      {seasonGroups.map((group) => {
        const awardCount = countSeasonAwards(group.items)
        const plaqueWord = group.items.length === 1 ? 'plaque' : 'plaques'
        const awardWord = awardCount === 1 ? 'award' : 'awards'
        const metaText =
          awardCount > group.items.length
            ? `${group.items.length} ${plaqueWord} · ${awardCount} ${awardWord}`
            : `${group.items.length} ${plaqueWord}`

        return (
          <section
            key={group.seasonLabel}
            className={styles.seasonSection}
            aria-label={group.seasonLabel}
          >
            <header className={styles.seasonBar}>
              <span className={styles.seasonDiamond} aria-hidden="true" />
              <h2 className={styles.seasonTitle}>{group.seasonLabel}</h2>
              <span className={styles.seasonRule} aria-hidden="true" />
              <span className={styles.seasonMeta}>{metaText}</span>
            </header>

            <div className={styles.plaqueGrid}>
              {group.items.map((item) => (
                <MetallicPlaqueCard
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
      })}
    </section>
  )
}
