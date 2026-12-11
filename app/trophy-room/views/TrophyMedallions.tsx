'use client'

import { useId } from 'react'
import type { TrophyIconStyle } from '@/lib/trophy-room-filters'
import type { TrophyTier } from '@/lib/trophy-utils'

interface MedallionPalette {
  hi: string
  bright: string
  mid: string
  deep: string
  dark: string
  ink: string
  posLabel: string
}

const MEDALLION_PALETTES: Record<TrophyTier, MedallionPalette> = {
  GOLD: {
    hi: '#fef9c3',
    bright: '#fde047',
    mid: '#f59e0b',
    deep: '#b45309',
    dark: '#5c2d0c',
    ink: '#3f1d06',
    posLabel: '1',
  },
  SILVER: {
    hi: '#ffffff',
    bright: '#f1f5f9',
    mid: '#cbd5e1',
    deep: '#64748b',
    dark: '#1e293b',
    ink: '#0f172a',
    posLabel: '2',
  },
  BRONZE: {
    hi: '#ffedd5',
    bright: '#fdba74',
    mid: '#ea8c38',
    deep: '#9a3412',
    dark: '#431407',
    ink: '#2d0c04',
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
): CheckeredCellGeometry[] {
  const rMid = (rInner + rOuter) / 2
  const step = (endDeg - startDeg) / segments
  const polar = (r: number, deg: number): string => {
    const rad = (deg * Math.PI) / 180
    return `${(cx + r * Math.cos(rad)).toFixed(2)},${(cy + r * Math.sin(rad)).toFixed(2)}`
  }

  const cells: CheckeredCellGeometry[] = []
  for (let i = 0; i < segments; i += 1) {
    const a0 = startDeg + i * step
    const a1 = a0 + step
    cells.push({
      outerPoints: `${polar(rMid, a0)} ${polar(rOuter, a0)} ${polar(rOuter, a1)} ${polar(rMid, a1)}`,
      innerPoints: `${polar(rInner, a0)} ${polar(rMid, a0)} ${polar(rMid, a1)} ${polar(rInner, a1)}`,
      even: i % 2 === 0,
    })
  }
  return cells
}

const PODIUM_CHECKERED_ARCS: readonly CheckeredCellGeometry[] = [
  ...buildCheckeredArcGeometry(60, 60, 44.5, 51, -155, -25, 14),
  ...buildCheckeredArcGeometry(60, 60, 44.5, 51, 25, 155, 14),
]

const DENTISTRY_CHECKERED_ARCS: readonly CheckeredCellGeometry[] = [
  ...buildCheckeredArcGeometry(60, 60, 44.5, 50.5, -142, -38, 10),
  ...buildCheckeredArcGeometry(60, 60, 44.5, 50.5, 38, 142, 10),
]

const GOLD_BEAD_POINTS: ReadonlyArray<{ x: string; y: string }> = Array.from(
  { length: 16 },
  (_, index) => {
    const rad = (index * 22.5 * Math.PI) / 180
    return {
      x: (60 + 54.5 * Math.cos(rad)).toFixed(1),
      y: (60 + 54.5 * Math.sin(rad)).toFixed(1),
    }
  }
)

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

export interface PodiumMedallionSvgProps {
  tier: TrophyTier
  position: number
  iconStyle: TrophyIconStyle
  className?: string
}

/**
 * Shared heraldic Podium Trophy medallion used by Metallic Plaques, Heritage Wall,
 * and the Inspect modal.
 * - `standard`: uniform staging championship cup across Gold / Silver / Bronze.
 * - `ornate`: progressive Bronze cast cup -> Silver winged platinum goblet ->
 *   Gold crowned multi-faceted chalice with laurels and outer gold bead studs.
 */
export function PodiumMedallionSvg({
  tier,
  position,
  iconStyle,
  className,
}: PodiumMedallionSvgProps) {
  const rawId = useId()
  const uid = `tr-pm-${sanitizeSvgId(rawId)}`
  const m = MEDALLION_PALETTES[tier]
  const ornate = iconStyle === 'ornate'
  const displayPos =
    Number.isFinite(position) && position > 0 ? String(Math.trunc(position)) : m.posLabel
  const showCheckers = !ornate || tier === 'SILVER' || tier === 'GOLD'

  return (
    <svg
      viewBox="0 0 120 120"
      className={className}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${uid}-rim`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={m.hi} />
          <stop offset="35%" stopColor={m.mid} />
          <stop offset="72%" stopColor={m.deep} />
          <stop offset="100%" stopColor={m.bright} />
        </linearGradient>
        <radialGradient id={`${uid}-disc`} cx="46%" cy="34%" r="64%">
          <stop
            offset="0%"
            stopColor={m.bright}
            stopOpacity={ornate && tier === 'GOLD' ? 0.34 : 0.26}
          />
          <stop offset="52%" stopColor="#131c31" />
          <stop offset="100%" stopColor="#060a14" />
        </radialGradient>
        <linearGradient id={`${uid}-cup`} x1="12%" y1="6%" x2="88%" y2="94%">
          <stop offset="0%" stopColor={m.hi} />
          <stop offset="44%" stopColor={m.mid} />
          <stop offset="100%" stopColor={m.deep} />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="44%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      <circle
        cx="60"
        cy="60"
        r="57"
        fill="#070b14"
        stroke={`url(#${uid}-rim)`}
        strokeWidth={ornate && tier === 'GOLD' ? 3.2 : 2.6}
      />

      {ornate && tier === 'GOLD' && (
        <g>
          {GOLD_BEAD_POINTS.map((pt, index) => (
            <circle key={index} cx={pt.x} cy={pt.y} r="1.4" fill="#fef9c3" opacity="0.85" />
          ))}
        </g>
      )}

      <circle
        cx="60"
        cy="60"
        r="51.5"
        fill="#0b1222"
        stroke={m.mid}
        strokeOpacity="0.35"
        strokeWidth="1"
      />

      {showCheckers ? (
        PODIUM_CHECKERED_ARCS.map((cell, index) => (
          <g key={index} opacity="0.92">
            <polygon points={cell.outerPoints} fill={cell.even ? m.hi : '#0f172a'} />
            <polygon points={cell.innerPoints} fill={cell.even ? '#0f172a' : m.hi} />
          </g>
        ))
      ) : (
        <circle
          cx="60"
          cy="60"
          r="47.5"
          fill="none"
          stroke={m.mid}
          strokeOpacity="0.32"
          strokeWidth="2"
          strokeDasharray="6 4"
        />
      )}

      <circle
        cx="60"
        cy="60"
        r="43.5"
        fill={`url(#${uid}-disc)`}
        stroke={`url(#${uid}-rim)`}
        strokeWidth="2.1"
      />
      <circle
        cx="60"
        cy="60"
        r="39.5"
        fill="none"
        stroke={m.mid}
        strokeOpacity="0.24"
        strokeWidth="1"
        strokeDasharray="3 3"
      />

      {!ornate ? (
        <>
          <g stroke={m.hi} strokeOpacity="0.1" strokeWidth="1.1">
            <line x1="60" y1="22" x2="60" y2="98" />
            <line x1="22" y1="60" x2="98" y2="60" />
            <line x1="33" y1="33" x2="87" y2="87" />
            <line x1="87" y1="33" x2="33" y2="87" />
          </g>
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
          {tier === 'GOLD' ? (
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
        </>
      ) : tier === 'GOLD' ? (
        <>
          <g fill="none" stroke={`url(#${uid}-cup)`} strokeLinecap="round">
            <path d="M30 85 C19 72 19 46 31 30" strokeWidth="2.2" />
            <path d="M90 85 C101 72 101 46 89 30" strokeWidth="2.2" />
          </g>
          <g fill="#fde047" opacity="0.95">
            <ellipse cx="24" cy="39" rx="4.5" ry="2.1" transform="rotate(-42 24 39)" />
            <ellipse cx="21.5" cy="50" rx="4.8" ry="2.2" transform="rotate(-18 21.5 50)" />
            <ellipse cx="21.8" cy="61.5" rx="4.8" ry="2.2" transform="rotate(6 21.8 61.5)" />
            <ellipse cx="25" cy="72.5" rx="4.6" ry="2.1" transform="rotate(28 25 72.5)" />
            <ellipse cx="32" cy="82" rx="4.4" ry="2" transform="rotate(48 32 82)" />
            <ellipse cx="96" cy="39" rx="4.5" ry="2.1" transform="rotate(42 96 39)" />
            <ellipse cx="98.5" cy="50" rx="4.8" ry="2.2" transform="rotate(18 98.5 50)" />
            <ellipse cx="98.2" cy="61.5" rx="4.8" ry="2.2" transform="rotate(-6 98.2 61.5)" />
            <ellipse cx="95" cy="72.5" rx="4.6" ry="2.1" transform="rotate(-28 95 72.5)" />
            <ellipse cx="88" cy="82" rx="4.4" ry="2" transform="rotate(-48 88 82)" />
          </g>
          <path
            d="M50 28 L52.5 21 L56.5 24.5 L60 18.5 L63.5 24.5 L67.5 21 L70 28 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#78350f"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
          <circle cx="60" cy="18" r="1.6" fill="#fffbeb" />
          <path
            d="M40 37 C27 37 25 47 29.5 55 C32.5 61 39 63.5 46 63"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          <path
            d="M39.5 40.5 C32 40.5 31 47.5 33.5 53 C35.5 57.5 39.5 59.5 44.5 59.5"
            fill="none"
            stroke="#fef9c3"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M80 37 C93 37 95 47 90.5 55 C87.5 61 81 63.5 74 63"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          <path
            d="M80.5 40.5 C88 40.5 89 47.5 86.5 53 C84.5 57.5 80.5 59.5 75.5 59.5"
            fill="none"
            stroke="#fef9c3"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M39 34 H81 L78 52 C76 64 69 71 60 72 C51 71 44 64 42 52 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#78350f"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path d="M43 35 H51 L50 64 C46 59 44 53 43 47 Z" fill="#fffbeb" opacity="0.48" />
          <path d="M60 35 H69 L66 68 L60 71 Z" fill="#78350f" opacity="0.22" />
          <rect
            x="37"
            y="31.5"
            width="46"
            height="4.2"
            rx="2"
            fill="#fef3c7"
            stroke="#92400e"
            strokeWidth="1"
          />
          <circle
            cx="60"
            cy="51.5"
            r="10.5"
            fill="#78350f"
            fillOpacity="0.34"
            stroke="#fef3c7"
            strokeWidth="1"
            strokeOpacity="0.7"
          />
          <text
            x="60"
            y="57.5"
            textAnchor="middle"
            fill="#451a03"
            fontSize="17"
            fontWeight="900"
            fontFamily="Georgia, ui-serif, serif"
          >
            {displayPos}
          </text>
          <text
            x="60"
            y="56.7"
            textAnchor="middle"
            fill="#fffbeb"
            fontSize="17"
            fontWeight="900"
            fontFamily="Georgia, ui-serif, serif"
            opacity="0.92"
          >
            {displayPos}
          </text>
          <ellipse
            cx="60"
            cy="74"
            rx="7.5"
            ry="2.6"
            fill="#fef3c7"
            stroke="#78350f"
            strokeWidth="0.8"
          />
          <path
            d="M55.5 75.5 H64.5 L66.5 83.5 H53.5 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#78350f"
            strokeWidth="0.9"
          />
          <path
            d="M44 83.5 H76 L78.5 87.5 H41.5 Z"
            fill="#292524"
            stroke="#92400e"
            strokeWidth="0.8"
          />
          <rect
            x="39"
            y="87.5"
            width="42"
            height="9"
            rx="1.6"
            fill="#141210"
            stroke="#f59e0b"
            strokeOpacity="0.6"
            strokeWidth="1"
          />
          <rect x="46" y="89.8" width="28" height="4.4" rx="1" fill={`url(#${uid}-cup)`} />
        </>
      ) : tier === 'SILVER' ? (
        <>
          <path
            d="M60 19 L62 23.5 L66.5 25.5 L62 27.5 L60 32 L58 27.5 L53.5 25.5 L58 23.5 Z"
            fill="#ffffff"
            opacity="0.95"
          />
          <path
            d="M43 37 L31 40 C29.5 49.5 33.5 58 45 63"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M77 37 L89 40 C90.5 49.5 86.5 58 75 63"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M42 34 H78 L73.5 58 C72 66.5 66.5 72 60 73 C53.5 72 48 66.5 46.5 58 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#475569"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M46.5 35 H53.5 L52.5 66 C49.5 62.5 48 58 47.2 53 Z"
            fill="#ffffff"
            opacity="0.56"
          />
          <path d="M63 35 H69.5 L67.5 67 L63 71 Z" fill="#334155" opacity="0.22" />
          <rect
            x="39.5"
            y="31.5"
            width="41"
            height="3.8"
            rx="1.9"
            fill="#f8fafc"
            stroke="#475569"
            strokeWidth="0.9"
          />
          <text
            x="60"
            y="57.5"
            textAnchor="middle"
            fill="#0f172a"
            fontSize="18"
            fontWeight="900"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
          >
            {displayPos}
          </text>
          <text
            x="60"
            y="56.7"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="18"
            fontWeight="900"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            opacity="0.72"
          >
            {displayPos}
          </text>
          <path
            d="M56 73 H64 L65.8 84 H54.2 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#475569"
            strokeWidth="0.9"
          />
          <rect
            x="46"
            y="83.5"
            width="28"
            height="3.4"
            rx="1.4"
            fill="#e2e8f0"
            stroke="#475569"
            strokeWidth="0.8"
          />
          <rect
            x="41"
            y="87"
            width="38"
            height="8"
            rx="1.6"
            fill="#0f172a"
            stroke="#94a3b8"
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <rect x="49" y="89.2" width="22" height="3.6" rx="0.8" fill="#cbd5e1" />
        </>
      ) : (
        <>
          <path
            d="M39 41 H30 C29 51 33 59 43 62"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M81 41 H90 C91 51 87 59 77 62"
            fill="none"
            stroke={`url(#${uid}-cup)`}
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M38 36 H82 V50 C82 62.5 72.5 71 60 72 C47.5 71 38 62.5 38 50 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#7c2d12"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M43 37 H50 V51 C50 58 52 63 54.5 66.5 C47.5 63.5 43 57.5 43 50 Z"
            fill="#ffedd5"
            opacity="0.44"
          />
          <path d="M39 45.5 H81" stroke="#fed7aa" strokeOpacity="0.42" strokeWidth="1.1" />
          <rect
            x="36"
            y="33.5"
            width="48"
            height="4"
            rx="1.8"
            fill="#fed7aa"
            stroke="#7c2d12"
            strokeWidth="0.9"
          />
          <text
            x="60"
            y="61"
            textAnchor="middle"
            fill="#431407"
            fontSize="18"
            fontWeight="900"
            fontFamily="Georgia, ui-serif, serif"
          >
            {displayPos}
          </text>
          <text
            x="60"
            y="60.2"
            textAnchor="middle"
            fill="#ffedd5"
            fontSize="18"
            fontWeight="900"
            fontFamily="Georgia, ui-serif, serif"
            opacity="0.72"
          >
            {displayPos}
          </text>
          <rect
            x="55"
            y="72"
            width="10"
            height="11.5"
            rx="1.6"
            fill={`url(#${uid}-cup)`}
            stroke="#7c2d12"
            strokeWidth="0.9"
          />
          <path
            d="M46 83.5 H74 L76.5 87.5 H43.5 Z"
            fill={`url(#${uid}-cup)`}
            stroke="#7c2d12"
            strokeWidth="0.9"
          />
          <rect
            x="42"
            y="87.5"
            width="36"
            height="7"
            rx="1.5"
            fill="#17100c"
            stroke="#c2783e"
            strokeOpacity="0.5"
            strokeWidth="1"
          />
        </>
      )}

      <circle cx="60" cy="60" r="43" fill={`url(#${uid}-sheen)`} pointerEvents="none" />
    </svg>
  )
}

export interface DentistryMedallionSvgProps {
  tier: TrophyTier
  iconStyle: TrophyIconStyle
  className?: string
}

/**
 * Shared octagonal Dentistry Award medallion used by Metallic Plaques, Heritage Wall,
 * and the Inspect modal.
 * - `standard`: uniform staging crystalline tooth across Gold / Silver / Bronze.
 * - `ornate`: progressive Bronze cast molar -> Silver faceted platinum molar ->
 *   Gold crowned laurel molar with triple emerald & gold sparkles.
 */
export function DentistryMedallionSvg({ tier, iconStyle, className }: DentistryMedallionSvgProps) {
  const rawId = useId()
  const uid = `tr-dm-${sanitizeSvgId(rawId)}`
  const m = MEDALLION_PALETTES[tier]
  const ornate = iconStyle === 'ornate'
  const showCheckers = !ornate || tier === 'SILVER' || tier === 'GOLD'

  return (
    <svg
      viewBox="0 0 120 120"
      className={className}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${uid}-bezel`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={ornate && tier === 'GOLD' ? '#fef08a' : '#6ee7b7'} />
          <stop offset="38%" stopColor="#10b981" />
          <stop offset="72%" stopColor={m.mid} />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <radialGradient id={`${uid}-field`} cx="50%" cy="42%" r="58%">
          <stop
            offset="0%"
            stopColor="#10b981"
            stopOpacity={ornate && tier === 'GOLD' ? 0.38 : 0.32}
          />
          <stop offset="58%" stopColor="#0b1b20" />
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

      <polygon
        points="38,5 82,5 115,38 115,82 82,115 38,115 5,82 5,38"
        fill="#061217"
        stroke={`url(#${uid}-bezel)`}
        strokeWidth={ornate && tier === 'GOLD' ? 3.2 : 2.6}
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

      {showCheckers &&
        DENTISTRY_CHECKERED_ARCS.map((cell, index) => (
          <g key={index} opacity="0.9">
            <polygon points={cell.outerPoints} fill={cell.even ? '#34d399' : '#064e3b'} />
            <polygon points={cell.innerPoints} fill={cell.even ? '#064e3b' : '#34d399'} />
          </g>
        ))}

      <circle cx="60" cy="60" r="43.5" fill={`url(#${uid}-field)`} stroke={m.mid} strokeWidth="2" />

      {!ornate ? (
        <>
          <polygon
            points="60,18 90,30 102,60 90,90 60,102 30,90 18,60 30,30"
            fill="none"
            stroke="#34d399"
            strokeOpacity="0.28"
            strokeWidth="1.1"
          />
          <polygon points="60,23 86,60 60,97 34,60" fill={`url(#${uid}-prism)`} opacity="0.26" />
          <g stroke="#6ee7b7" strokeWidth="1.8" strokeLinecap="round" opacity="0.75">
            <line x1="60" y1="16.5" x2="60" y2="22" />
            <line x1="16.5" y1="60" x2="22" y2="60" />
            <line x1="98" y1="60" x2="103.5" y2="60" />
          </g>
          <path
            d="M42 30 C32 30 27.5 39 29.8 50.5 C31.6 59.5 35.2 75 39.4 84.5 C41.8 89.8 47.2 89.8 50 83.4 L55.4 69.2 C57 65 63 65 64.6 69.2 L70 83.4 C72.8 89.8 78.2 89.8 80.6 84.5 C84.8 75 88.4 59.5 90.2 50.5 C92.5 39 88 30 78 30 C71.2 30 66.4 34.4 60 34.4 C53.6 34.4 48.8 30 42 30 Z"
            fill={`url(#${uid}-gem)`}
            stroke={m.dark}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <polygon points="42,32 60,36.5 52,55 34,49" fill="#ffffff" opacity="0.3" />
          <polygon points="78,32 86,49 68,55 60,36.5" fill={m.deep} opacity="0.22" />
          <polygon points="52,55 68,55 60,65" fill="#6ee7b7" opacity="0.34" />
          <path
            d="M38.5 38.5 C36 43 35.8 49 37.5 56"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.88"
          />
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
        </>
      ) : tier === 'GOLD' ? (
        <>
          <g fill="none" stroke={`url(#${uid}-gem)`} strokeLinecap="round">
            <path d="M30 85 C19 72 19 48 31 32" strokeWidth="2.1" />
            <path d="M90 85 C101 72 101 48 89 32" strokeWidth="2.1" />
          </g>
          <g fill="#fde047" opacity="0.94">
            <ellipse cx="23.5" cy="43" rx="4.4" ry="2" transform="rotate(-38 23.5 43)" />
            <ellipse cx="21.5" cy="54" rx="4.6" ry="2.1" transform="rotate(-14 21.5 54)" />
            <ellipse cx="22.5" cy="65.5" rx="4.6" ry="2.1" transform="rotate(10 22.5 65.5)" />
            <ellipse cx="26.5" cy="76" rx="4.4" ry="2" transform="rotate(34 26.5 76)" />
            <ellipse cx="96.5" cy="43" rx="4.4" ry="2" transform="rotate(38 96.5 43)" />
            <ellipse cx="98.5" cy="54" rx="4.6" ry="2.1" transform="rotate(14 98.5 54)" />
            <ellipse cx="97.5" cy="65.5" rx="4.6" ry="2.1" transform="rotate(-10 97.5 65.5)" />
            <ellipse cx="93.5" cy="76" rx="4.4" ry="2" transform="rotate(-34 93.5 76)" />
          </g>
          <path
            d="M47 32 L50 22.5 L55.5 27.5 L60 19.5 L64.5 27.5 L70 22.5 L73 32 Z"
            fill={`url(#${uid}-gem)`}
            stroke="#78350f"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <circle cx="50" cy="22" r="1.5" fill="#fffbeb" />
          <circle cx="60" cy="19" r="1.9" fill="#fffbeb" />
          <circle cx="70" cy="22" r="1.5" fill="#fffbeb" />
          <path
            d="M45 36 C36.5 36 32.5 43.5 34.6 53.5 C36.2 61.5 39.2 74.5 43 83 C45 87.5 49.5 87.5 51.8 82 L56.2 70 C57.6 66.5 62.4 66.5 63.8 70 L68.2 82 C70.5 87.5 75 87.5 77 83 C80.8 74.5 83.8 61.5 85.4 53.5 C87.5 43.5 83.5 36 75 36 C69.2 36 65.2 39.8 60 39.8 C54.8 39.8 50.8 36 45 36 Z"
            fill={`url(#${uid}-gem)`}
            stroke="#78350f"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <polygon points="45,38 60,41.5 53,58 38,52.5" fill="#fffbeb" opacity="0.42" />
          <polygon points="75,38 82,52.5 67,58 60,41.5" fill="#b45309" opacity="0.24" />
          <polygon points="53,58 67,58 60,67" fill="#6ee7b7" opacity="0.42" />
          <path
            d="M41.5 43.5 C39.5 47.5 39.3 52.5 40.8 58.5"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.8"
            strokeLinecap="round"
            opacity="0.92"
          />
          <path
            d="M89 22 L91.8 28.5 L98.3 31.3 L91.8 34.1 L89 40.6 L86.2 34.1 L79.7 31.3 L86.2 28.5 Z"
            fill="#fef9c3"
            stroke="#92400e"
            strokeWidth="0.6"
          />
          <path
            d="M30 23 L31.8 27.2 L36 29 L31.8 30.8 L30 35 L28.2 30.8 L24 29 L28.2 27.2 Z"
            fill="#6ee7b7"
          />
          <path
            d="M84 79 L85.4 82.4 L88.8 83.8 L85.4 85.2 L84 88.6 L82.6 85.2 L79.2 83.8 L82.6 82.4 Z"
            fill="#fde047"
          />
        </>
      ) : tier === 'SILVER' ? (
        <>
          <polygon
            points="60,18 90,30 102,60 90,90 60,102 30,90 18,60 30,30"
            fill="none"
            stroke="#34d399"
            strokeOpacity="0.34"
            strokeWidth="1.2"
          />
          <path
            d="M42 31 C32.5 31 28 39.8 30.2 51 C32 59.8 35.5 74.8 39.6 84 C42 89.2 47.2 89.2 50 83 L55.4 69 C57 64.8 63 64.8 64.6 69 L70 83 C72.8 89.2 78 89.2 80.4 84 C84.5 74.8 88 59.8 89.8 51 C92 39.8 87.5 31 78 31 C71.2 31 66.4 35.2 60 35.2 C53.6 35.2 48.8 31 42 31 Z"
            fill={`url(#${uid}-gem)`}
            stroke="#334155"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <polygon points="42,33 60,37.2 52,55.5 34.5,49.5" fill="#ffffff" opacity="0.42" />
          <polygon points="78,33 85.5,49.5 68,55.5 60,37.2" fill="#475569" opacity="0.22" />
          <polygon points="52,55.5 68,55.5 60,65.5" fill="#6ee7b7" opacity="0.36" />
          <path
            d="M38.5 39 C36.2 43.5 36 49.2 37.6 56"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.92"
          />
          <path
            d="M88 21 L90.6 27.4 L97 30 L90.6 32.6 L88 39 L85.4 32.6 L79 30 L85.4 27.4 Z"
            fill="#6ee7b7"
          />
          <path
            d="M29 24 L30.6 27.8 L34.4 29.4 L30.6 31 L29 34.8 L27.4 31 L23.6 29.4 L27.4 27.8 Z"
            fill="#ffffff"
            opacity="0.9"
          />
        </>
      ) : (
        <>
          <path
            d="M43 32 C34 32 29.8 40.5 31.8 51.2 C33.5 59.8 36.8 74 40.6 83 C42.8 88 47.8 88 50.4 82 L55.6 68.8 C57 65 63 65 64.4 68.8 L69.6 82 C72.2 88 77.2 88 79.4 83 C83.2 74 86.5 59.8 88.2 51.2 C90.2 40.5 86 32 77 32 C70.5 32 66 36 60 36 C54 36 49.5 32 43 32 Z"
            fill={`url(#${uid}-gem)`}
            stroke="#7c2d12"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M40 40 C37.8 44.2 37.6 49.5 39 55.8"
            fill="none"
            stroke="#ffedd5"
            strokeWidth="2.8"
            strokeLinecap="round"
            opacity="0.78"
          />
          <path
            d="M85 25 L86.8 29.2 L91 31 L86.8 32.8 L85 37 L83.2 32.8 L79 31 L83.2 29.2 Z"
            fill="#fed7aa"
            opacity="0.88"
          />
        </>
      )}
    </svg>
  )
}
