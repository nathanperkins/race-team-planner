'use client'

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useEffect, useId, useMemo, useRef } from 'react'
import { ExternalLink, Maximize2 } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  formatDentistryBadge,
  formatDentistrySummary,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import type { TrophyRoomViewProps } from './types'
import styles from './GlassCabinetView.module.css'

function sanitizeSvgId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '')
}

const PODIUM_TONE_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.tonePodiumGold,
  SILVER: styles.tonePodiumSilver,
  BRONZE: styles.tonePodiumBronze,
}

const PILL_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.pillGold,
  SILVER: styles.pillSilver,
  BRONZE: styles.pillBronze,
}

const GLOW_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.glowGold,
  SILVER: styles.glowSilver,
  BRONZE: styles.glowBronze,
}

const RISER_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.riserGold,
  SILVER: styles.riserSilver,
  BRONZE: styles.riserBronze,
}

interface DentistryPalette {
  hi: string
  mid: string
  deep: string
  stroke: string
  plateHi: string
  plateMid: string
  plateDark: string
  spark: string
}

const DENTISTRY_PALETTES: Record<TrophyTier, DentistryPalette> = {
  GOLD: {
    hi: '#fffbeb',
    mid: '#fcd34d',
    deep: '#b45309',
    stroke: '#92400e',
    plateHi: '#fef3c7',
    plateMid: '#f59e0b',
    plateDark: '#78350f',
    spark: '#fef08a',
  },
  SILVER: {
    hi: '#ffffff',
    mid: '#e2e8f0',
    deep: '#64748b',
    stroke: '#475569',
    plateHi: '#f8fafc',
    plateMid: '#cbd5e1',
    plateDark: '#334155',
    spark: '#e0f2fe',
  },
  BRONZE: {
    hi: '#fff7ed',
    mid: '#f0a25e',
    deep: '#9a3412',
    stroke: '#7c2d12',
    plateHi: '#ffedd5',
    plateMid: '#d97706',
    plateDark: '#6c2710',
    spark: '#fed7aa',
  },
}

// ---------------------------------------------------------------------------
// Bespoke Sculptural Museum SVG Trophies (unique useId() gradient IDs)
// ---------------------------------------------------------------------------

function GoldChaliceSvg({ isTall }: { isTall: boolean }) {
  const rawId = useId()
  const id = `ca-g-${sanitizeSvgId(rawId)}`
  const height = isTall ? 104 : 94
  const width = Math.round((height * 96) / 108)

  return (
    <svg
      className={styles.trophySvg}
      width={width}
      height={height}
      viewBox="0 0 96 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${id}-cup`} x1="12%" y1="4%" x2="88%" y2="96%">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="28%" stopColor="#fbbf24" />
          <stop offset="62%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#78350f" />
        </linearGradient>
        <linearGradient id={`${id}-facet`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#fde68a" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#92400e" stopOpacity="0.25" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#b45309" />
          <stop offset="30%" stopColor="#fef3c7" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="82%" stopColor="#fef9c3" />
          <stop offset="100%" stopColor="#92400e" />
        </linearGradient>
        <linearGradient id={`${id}-plinth`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#272422" />
          <stop offset="50%" stopColor="#141210" />
          <stop offset="100%" stopColor="#090807" />
        </linearGradient>
        <linearGradient id={`${id}-brass`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#92400e" />
          <stop offset="25%" stopColor="#fde68a" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="85%" stopColor="#fef3c7" />
          <stop offset="100%" stopColor="#78350f" />
        </linearGradient>
      </defs>
      {/* Crown finial star glint above rim */}
      <path
        d="M48 4 L50 9.5 L55.5 11.5 L50 13.5 L48 19 L46 13.5 L40.5 11.5 L46 9.5 Z"
        fill="#fef3c7"
        opacity="0.95"
      />
      {/* Ornate scrolled endurance handles */}
      <path
        d="M26 24 C12 24 9 34 13 43 C16 50 23 53 31 53"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M25 28 C16 28 15 35 17.5 41 C19.5 46 24 48.5 30 49"
        stroke="#fef3c7"
        strokeWidth="1.2"
        strokeLinecap="round"
        fill="none"
        opacity="0.7"
      />
      <path
        d="M70 24 C84 24 87 34 83 43 C80 50 73 53 65 53"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M71 28 C80 28 81 35 78.5 41 C76.5 46 72 48.5 66 49"
        stroke="#fef3c7"
        strokeWidth="1.2"
        strokeLinecap="round"
        fill="none"
        opacity="0.7"
      />
      {/* Laurel crown flanks hugging chalice */}
      <path
        d="M22 57 C17 51 16 44 19 37"
        stroke="#f59e0b"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.85"
      />
      <ellipse
        cx="17.5"
        cy="51.5"
        rx="3.4"
        ry="1.8"
        transform="rotate(-38 17.5 51.5)"
        fill="#fde68a"
        opacity="0.85"
      />
      <ellipse
        cx="16.5"
        cy="45.5"
        rx="3.2"
        ry="1.7"
        transform="rotate(-18 16.5 45.5)"
        fill="#fbbf24"
        opacity="0.85"
      />
      <ellipse
        cx="18.2"
        cy="39.5"
        rx="3.0"
        ry="1.6"
        transform="rotate(8 18.2 39.5)"
        fill="#fde68a"
        opacity="0.85"
      />
      <path
        d="M74 57 C79 51 80 44 77 37"
        stroke="#f59e0b"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.85"
      />
      <ellipse
        cx="78.5"
        cy="51.5"
        rx="3.4"
        ry="1.8"
        transform="rotate(38 78.5 51.5)"
        fill="#fde68a"
        opacity="0.85"
      />
      <ellipse
        cx="79.5"
        cy="45.5"
        rx="3.2"
        ry="1.7"
        transform="rotate(18 79.5 45.5)"
        fill="#fbbf24"
        opacity="0.85"
      />
      <ellipse
        cx="77.8"
        cy="39.5"
        rx="3.0"
        ry="1.6"
        transform="rotate(-8 77.8 39.5)"
        fill="#fde68a"
        opacity="0.85"
      />
      {/* Multi-faceted endurance chalice body */}
      <path
        d="M25 21 H71 L68 41 C66 53 58 61 48 62 C38 61 30 53 28 41 Z"
        fill={`url(#${id}-cup)`}
        stroke="#92400e"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      {/* Geometric crystal facets on bowl */}
      <path d="M29 22 L38 22 L37 54 C32 49 30 43 29 37 Z" fill={`url(#${id}-facet)`} />
      <path d="M48 22 L57 22 L54 58 L48 61 Z" fill="#78350f" opacity="0.22" />
      <path d="M61 22 L68 22 L66 40 C64.5 47 61 52 57 56 Z" fill="#fef3c7" opacity="0.28" />
      {/* Beveled upper chalice lip */}
      <rect
        x="23"
        y="18"
        width="50"
        height="4.5"
        rx="2.2"
        fill={`url(#${id}-rim)`}
        stroke="#78350f"
        strokeWidth="0.9"
      />
      {/* Centerpiece medallion & P1 numeral */}
      <circle
        cx="48"
        cy="39"
        r="11.5"
        fill="#78350f"
        fillOpacity="0.32"
        stroke="#fef3c7"
        strokeWidth="1"
        strokeOpacity="0.6"
      />
      <text
        x="48"
        y="45"
        textAnchor="middle"
        fill="#451a03"
        fontSize="18"
        fontWeight="800"
        fontFamily="Georgia, ui-serif, serif"
      >
        1
      </text>
      <text
        x="48"
        y="44.2"
        textAnchor="middle"
        fill="#fffbeb"
        fontSize="18"
        fontWeight="800"
        fontFamily="Georgia, ui-serif, serif"
        opacity="0.9"
      >
        1
      </text>
      {/* Fluted stem + knops */}
      <ellipse
        cx="48"
        cy="64"
        rx="8.5"
        ry="3"
        fill={`url(#${id}-rim)`}
        stroke="#78350f"
        strokeWidth="0.9"
      />
      <path d="M43 66 H53 L55 77 H41 Z" fill={`url(#${id}-cup)`} stroke="#78350f" strokeWidth="1" />
      <ellipse
        cx="48"
        cy="77.5"
        rx="12"
        ry="3.2"
        fill={`url(#${id}-rim)`}
        stroke="#78350f"
        strokeWidth="0.9"
      />
      {/* Stepped obsidian plinth with engraved riveted brass plate */}
      <path d="M27 81 H69 L72 86 H24 Z" fill="#292524" stroke="#57534e" strokeWidth="0.9" />
      <rect
        x="21"
        y="86"
        width="54"
        height="17"
        rx="2"
        fill={`url(#${id}-plinth)`}
        stroke="#44403c"
        strokeWidth="1"
      />
      <path d="M23 87 H73" stroke="#fde68a" strokeOpacity="0.38" strokeWidth="1" />
      <rect
        x="30"
        y="90"
        width="36"
        height="9"
        rx="1.2"
        fill={`url(#${id}-brass)`}
        stroke="#78350f"
        strokeWidth="0.8"
      />
      <line
        x1="36"
        y1="93.2"
        x2="60"
        y2="93.2"
        stroke="#451a03"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.72"
      />
      <line
        x1="40"
        y1="96.2"
        x2="56"
        y2="96.2"
        stroke="#451a03"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.5"
      />
      <circle cx="32.4" cy="94.5" r="0.9" fill="#451a03" opacity="0.7" />
      <circle cx="63.6" cy="94.5" r="0.9" fill="#451a03" opacity="0.7" />
      <rect
        x="18"
        y="102.5"
        width="60"
        height="3.5"
        rx="1.4"
        fill="#0c0a09"
        stroke="#d97706"
        strokeOpacity="0.45"
        strokeWidth="0.8"
      />
    </svg>
  )
}

function SilverGobletSvg({ isTall }: { isTall: boolean }) {
  const rawId = useId()
  const id = `ca-s-${sanitizeSvgId(rawId)}`
  const height = isTall ? 100 : 92
  const width = Math.round((height * 96) / 108)

  return (
    <svg
      className={styles.trophySvg}
      width={width}
      height={height}
      viewBox="0 0 96 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${id}-body`} x1="8%" y1="0%" x2="92%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="30%" stopColor="#e2e8f0" />
          <stop offset="65%" stopColor="#94a3b8" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="32%" stopColor="#f8fafc" />
          <stop offset="60%" stopColor="#cbd5e1" />
          <stop offset="84%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={`${id}-plinth`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="55%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#060911" />
        </linearGradient>
      </defs>
      {/* Brushed-platinum swept wing handles */}
      <path
        d="M29 22 L17 25 C15 35 19 45 31 51"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M67 22 L79 25 C81 35 77 45 65 51"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Tall tapered brushed-platinum goblet */}
      <path
        d="M28 18 H68 L63 47 C61.5 56 55.5 62 48 63 C40.5 62 34.5 56 33 47 Z"
        fill={`url(#${id}-body)`}
        stroke="#475569"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Vertical brushed sheen planes */}
      <path d="M33 19 H41 L40 56 C36.5 52 34.8 47 34 42 Z" fill="#ffffff" opacity="0.58" />
      <path d="M51 19 H58 L56 58 L51 61 Z" fill="#334155" opacity="0.22" />
      <path d="M60 19 H65 L62 44 C61 49 59.5 53 57.5 56 Z" fill="#f8fafc" opacity="0.35" />
      {/* Crisp beveled rim & ice-platinum sparkle */}
      <rect
        x="25.5"
        y="15.5"
        width="45"
        height="4"
        rx="2"
        fill={`url(#${id}-rim)`}
        stroke="#475569"
        strokeWidth="0.9"
      />
      <path
        d="M66 11 L67.2 14 L70.2 15.2 L67.2 16.4 L66 19.4 L64.8 16.4 L61.8 15.2 L64.8 14 Z"
        fill="#f8fafc"
        opacity="0.9"
      />
      {/* Center engraved numeral 2 */}
      <text
        x="48"
        y="45"
        textAnchor="middle"
        fill="#1e293b"
        fontSize="18"
        fontWeight="800"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        2
      </text>
      <text
        x="48"
        y="44.2"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="18"
        fontWeight="800"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        opacity="0.72"
      >
        2
      </text>
      {/* Tapered aero-column stem */}
      <path
        d="M44 63 H52 L54 79 H42 Z"
        fill={`url(#${id}-body)`}
        stroke="#475569"
        strokeWidth="1"
      />
      <rect
        x="37"
        y="77.5"
        width="22"
        height="3.5"
        rx="1.6"
        fill={`url(#${id}-rim)`}
        stroke="#475569"
        strokeWidth="0.8"
      />
      {/* Stepped obsidian-slate plinth with brushed platinum plate */}
      <path d="M28 81 H68 L71 86 H25 Z" fill="#1e293b" stroke="#475569" strokeWidth="0.9" />
      <rect
        x="22"
        y="86"
        width="52"
        height="17"
        rx="2"
        fill={`url(#${id}-plinth)`}
        stroke="#334155"
        strokeWidth="1"
      />
      <path d="M24 87 H72" stroke="#e2e8f0" strokeOpacity="0.35" strokeWidth="1" />
      <rect
        x="31"
        y="90"
        width="34"
        height="9"
        rx="1.2"
        fill={`url(#${id}-rim)`}
        stroke="#475569"
        strokeWidth="0.8"
      />
      <line
        x1="37"
        y1="93.2"
        x2="59"
        y2="93.2"
        stroke="#0f172a"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.7"
      />
      <line
        x1="41"
        y1="96.2"
        x2="55"
        y2="96.2"
        stroke="#0f172a"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.45"
      />
      <rect
        x="19"
        y="102.5"
        width="58"
        height="3.5"
        rx="1.4"
        fill="#090d16"
        stroke="#94a3b8"
        strokeOpacity="0.4"
        strokeWidth="0.8"
      />
    </svg>
  )
}

function BronzeCupSvg({ isTall }: { isTall: boolean }) {
  const rawId = useId()
  const id = `ca-b-${sanitizeSvgId(rawId)}`
  const height = isTall ? 98 : 90
  const width = Math.round((height * 96) / 108)

  return (
    <svg
      className={styles.trophySvg}
      width={width}
      height={height}
      viewBox="0 0 96 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${id}-cup`} x1="10%" y1="5%" x2="90%" y2="95%">
          <stop offset="0%" stopColor="#ffedd5" />
          <stop offset="28%" stopColor="#ea8c43" />
          <stop offset="65%" stopColor="#b45309" />
          <stop offset="100%" stopColor="#6c2710" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#7c2d12" />
          <stop offset="30%" stopColor="#fed7aa" />
          <stop offset="58%" stopColor="#d97706" />
          <stop offset="84%" stopColor="#ffedd5" />
          <stop offset="100%" stopColor="#7c2d12" />
        </linearGradient>
        <linearGradient id={`${id}-plinth`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#291d17" />
          <stop offset="55%" stopColor="#17100c" />
          <stop offset="100%" stopColor="#0b0806" />
        </linearGradient>
      </defs>
      {/* Cast-bronze squared-arc handles */}
      <path
        d="M25 27 H15 C14 38 18 48 29 51"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M71 27 H81 C82 38 78 48 67 51"
        stroke={`url(#${id}-rim)`}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Broad grounded cast-bronze endurance cup */}
      <path
        d="M24 22 H72 V37 C72 51 62 61 48 62 C34 61 24 51 24 37 Z"
        fill={`url(#${id}-cup)`}
        stroke="#7c2d12"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      {/* Copper specular facet & waist band */}
      <path
        d="M29 23 H37 V38 C37 46 39 52 42 56 C34 53 29 46 29 37 Z"
        fill="#ffedd5"
        opacity="0.45"
      />
      <path d="M25 32 H71" stroke="#fed7aa" strokeOpacity="0.42" strokeWidth="1.2" />
      <path d="M25.5 34.5 H70.5" stroke="#7c2d12" strokeOpacity="0.45" strokeWidth="1" />
      {/* Heavy cast rim */}
      <rect
        x="22"
        y="19"
        width="52"
        height="4.5"
        rx="2"
        fill={`url(#${id}-rim)`}
        stroke="#7c2d12"
        strokeWidth="0.9"
      />
      {/* Engraved numeral 3 */}
      <text
        x="48"
        y="51"
        textAnchor="middle"
        fill="#431407"
        fontSize="18"
        fontWeight="800"
        fontFamily="Georgia, ui-serif, serif"
      >
        3
      </text>
      <text
        x="48"
        y="50.2"
        textAnchor="middle"
        fill="#ffedd5"
        fontSize="18"
        fontWeight="800"
        fontFamily="Georgia, ui-serif, serif"
        opacity="0.72"
      >
        3
      </text>
      {/* Collared sturdy stem */}
      <rect
        x="42.5"
        y="62"
        width="11"
        height="15"
        rx="1.8"
        fill={`url(#${id}-cup)`}
        stroke="#7c2d12"
        strokeWidth="1"
      />
      <ellipse
        cx="48"
        cy="69"
        rx="7.5"
        ry="2.4"
        fill={`url(#${id}-rim)`}
        stroke="#7c2d12"
        strokeWidth="0.8"
      />
      <path
        d="M34 76.5 H62 L65 81 H31 Z"
        fill={`url(#${id}-rim)`}
        stroke="#7c2d12"
        strokeWidth="0.9"
      />
      {/* Dark mahogany/obsidian plinth with burnished bronze plate */}
      <rect
        x="22"
        y="81"
        width="52"
        height="22"
        rx="2"
        fill={`url(#${id}-plinth)`}
        stroke="#44332a"
        strokeWidth="1"
      />
      <path d="M24 82.5 H72" stroke="#fdba74" strokeOpacity="0.34" strokeWidth="1" />
      <rect
        x="31"
        y="88"
        width="34"
        height="9"
        rx="1.2"
        fill={`url(#${id}-rim)`}
        stroke="#7c2d12"
        strokeWidth="0.8"
      />
      <line
        x1="37"
        y1="91.2"
        x2="59"
        y2="91.2"
        stroke="#431407"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.72"
      />
      <line
        x1="41"
        y1="94.2"
        x2="55"
        y2="94.2"
        stroke="#431407"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.48"
      />
      <rect
        x="19"
        y="102.5"
        width="58"
        height="3.5"
        rx="1.4"
        fill="#0b0806"
        stroke="#c2783e"
        strokeOpacity="0.42"
        strokeWidth="0.8"
      />
    </svg>
  )
}

function PodiumSculptureSvg({ tier, isTall }: { tier: TrophyTier; isTall: boolean }) {
  if (tier === 'GOLD') return <GoldChaliceSvg isTall={isTall} />
  if (tier === 'SILVER') return <SilverGobletSvg isTall={isTall} />
  return <BronzeCupSvg isTall={isTall} />
}

function DentistryMolarSvg({ tier, isTall }: { tier: TrophyTier; isTall: boolean }) {
  const rawId = useId()
  const id = `ca-d-${tier.toLowerCase()}-${sanitizeSvgId(rawId)}`
  const height = isTall ? 100 : 92
  const width = Math.round((height * 96) / 108)
  const palette = DENTISTRY_PALETTES[tier]

  return (
    <svg
      className={styles.trophySvg}
      width={width}
      height={height}
      viewBox="0 0 96 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={`${id}-molar`} x1="16%" y1="6%" x2="86%" y2="94%">
          <stop offset="0%" stopColor={palette.hi} />
          <stop offset="44%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.deep} />
        </linearGradient>
        <linearGradient id={`${id}-emerald`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#065f46" />
          <stop offset="30%" stopColor="#6ee7b7" />
          <stop offset="55%" stopColor="#10b981" />
          <stop offset="84%" stopColor="#a7f3d0" />
          <stop offset="100%" stopColor="#064e3b" />
        </linearGradient>
        <linearGradient id={`${id}-plate`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={palette.plateDark} />
          <stop offset="28%" stopColor={palette.plateHi} />
          <stop offset="56%" stopColor={palette.plateMid} />
          <stop offset="84%" stopColor={palette.plateHi} />
          <stop offset="100%" stopColor={palette.plateDark} />
        </linearGradient>
        <linearGradient id={`${id}-plinth`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#142321" />
          <stop offset="55%" stopColor="#0b1514" />
          <stop offset="100%" stopColor="#060c0b" />
        </linearGradient>
      </defs>
      {/* Subtle emerald halo ring behind molar */}
      <circle
        cx="48"
        cy="40"
        r="24"
        stroke={`url(#${id}-emerald)`}
        strokeWidth="1.4"
        strokeDasharray="3 3"
        opacity="0.55"
      />
      {/* Museum-spotlight star glints */}
      <path
        d="M74 12 L75.7 16.5 L80.2 18.2 L75.7 19.9 L74 24.4 L72.3 19.9 L67.8 18.2 L72.3 16.5 Z"
        fill="#a7f3d0"
      />
      <path
        d="M21 15 L22.1 17.8 L24.9 18.9 L22.1 20 L21 22.8 L19.9 20 L17.1 18.9 L19.9 17.8 Z"
        fill={palette.spark}
        opacity="0.9"
      />
      {/* Sculptural faceted porcelain-metallic molar trophy */}
      <path
        d="M35 18 C27 18 22.5 24.5 24.5 34 C26.2 42 29.2 55.5 32.8 64 C34.8 68.5 39.2 68.5 41.2 63.2 L44.8 52.8 C46 49.4 50 49.4 51.2 52.8 L54.8 63.2 C56.8 68.5 61.2 68.5 63.2 64 C66.8 55.5 69.8 42 71.5 34 C73.5 24.5 69 18 61 18 C56 18 52.2 21.2 48 21.2 C43.8 21.2 40 18 35 18 Z"
        fill={`url(#${id}-molar)`}
        stroke={palette.stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Faceted porcelain bevel highlights */}
      <path
        d="M35.5 21.5 C30.5 22 27.8 26.2 28.8 33.2 C29.8 39.5 32 48 34.5 55.5 C33.5 46 33.5 37 35 30 C36.2 25 38.5 23 41 22.4 C39 21.8 37.2 21.4 35.5 21.5 Z"
        fill="#ffffff"
        opacity="0.62"
      />
      <path
        d="M48 23.2 C52 24.8 55.5 24 59.5 22.5 C63.5 24.5 65 29.5 64 36 C62.5 44.5 60 54 57.5 60 C58.8 50 59.5 38 56 30.5 C53.8 26.5 51 24.8 48 23.2 Z"
        fill="#064e3b"
        opacity="0.16"
      />
      {/* Emerald-rimmed crown bezel accent */}
      <path
        d="M32 23.5 C36 21 41.5 23.5 48 24.2 C54.5 23.5 60 21 64 23.5"
        stroke="#34d399"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.82"
      />
      {/* Emerald museum cradle pedestal post */}
      <path
        d="M42 66 H54 L56 75 H40 Z"
        fill={`url(#${id}-emerald)`}
        stroke="#064e3b"
        strokeWidth="0.9"
      />
      <ellipse
        cx="48"
        cy="75.5"
        rx="14"
        ry="3.4"
        fill={`url(#${id}-emerald)`}
        stroke="#064e3b"
        strokeWidth="0.9"
      />
      {/* Stepped dark obsidian-emerald museum plinth */}
      <path
        d="M27 79 H69 L72 84.5 H24 Z"
        fill="#132623"
        stroke="#34d399"
        strokeOpacity="0.45"
        strokeWidth="0.9"
      />
      <rect
        x="21"
        y="84.5"
        width="54"
        height="18.5"
        rx="2"
        fill={`url(#${id}-plinth)`}
        stroke="#1f3b36"
        strokeWidth="1"
      />
      <path d="M23 86 H73" stroke="#6ee7b7" strokeOpacity="0.48" strokeWidth="1" />
      {/* Tier-matched engraved metallic plate on emerald plinth */}
      <rect
        x="30"
        y="89.5"
        width="36"
        height="9"
        rx="1.2"
        fill={`url(#${id}-plate)`}
        stroke={palette.stroke}
        strokeWidth="0.8"
      />
      <line
        x1="36"
        y1="92.8"
        x2="60"
        y2="92.8"
        stroke="#0b1514"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.72"
      />
      <line
        x1="40"
        y1="95.8"
        x2="56"
        y2="95.8"
        stroke="#0b1514"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.48"
      />
      <rect
        x="18"
        y="102.5"
        width="60"
        height="3.5"
        rx="1.4"
        fill="#060c0b"
        stroke="#10b981"
        strokeOpacity="0.5"
        strokeWidth="0.8"
      />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Individual Illuminated Glass Cabinet Bay
// ---------------------------------------------------------------------------

interface GlassCabinetBayProps {
  item: TrophyDisplayItem
  timeZone: string
  viewerCustomerId: number | null
  onInspect: (item: TrophyDisplayItem) => void
}

function GlassCabinetBay({ item, timeZone, viewerCustomerId, onInspect }: GlassCabinetBayProps) {
  const dentistryTooltipId = useId()
  const bayRef = useRef<HTMLElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const pointerPosRef = useRef<{ x: number; y: number }>({ x: 50, y: 24 })

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
  }, [])

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch' || typeof window === 'undefined') {
      return
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    const bayEl = bayRef.current
    if (!bayEl) {
      return
    }

    const rect = bayEl.getBoundingClientRect()
    if (!rect.width || !rect.height) {
      return
    }

    pointerPosRef.current = {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    }

    if (rafIdRef.current !== null) {
      return
    }

    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null
      const el = bayRef.current
      if (!el) {
        return
      }
      el.style.setProperty('--ca-mx', `${pointerPosRef.current.x.toFixed(1)}%`)
      el.style.setProperty('--ca-my', `${pointerPosRef.current.y.toFixed(1)}%`)
      el.style.setProperty('--ca-sheen-opacity', '1')
    })
  }

  const handlePointerLeave = () => {
    if (rafIdRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    bayRef.current?.style.setProperty('--ca-sheen-opacity', '0')
  }

  const podium = item.podium
  const dentistry = item.dentistry
  const isDual = Boolean(item.isDual && podium && dentistry)
  const isMarquee = item.isMarquee

  const toneClass = podium ? PODIUM_TONE_CLASSES[podium.tier] : styles.toneDentistry
  const bayClassName = [
    styles.bay,
    toneClass,
    isDual ? styles.bayDual : '',
    isMarquee ? styles.bayMarquee : '',
    isMarquee ? styles.bayWide : '',
  ]
    .filter(Boolean)
    .join(' ')

  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined
  const durationLabel =
    typeof item.raceDurationMins === 'number' && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''
  const dentistrySummary = dentistry
    ? formatDentistrySummary(dentistry.award.incidents, dentistry.raceDurationMins)
    : ''
  const trimmedCarClass = item.carClassName.trim()
  const classColor = getCarClassAccent(item.carClassName)

  const metaParts: { key: string; node: ReactNode }[] = []
  if (formattedDate) {
    metaParts.push({
      key: 'date',
      node: <time dateTime={isoDate}>{formattedDate}</time>,
    })
  }
  if (item.strengthOfField > 0) {
    metaParts.push({
      key: 'sof',
      node: <span className={styles.sof}>SOF {item.strengthOfField.toLocaleString('en-US')}</span>,
    })
  }
  if (typeof item.lapsComplete === 'number' && item.lapsComplete > 0) {
    metaParts.push({
      key: 'laps',
      node: <span>{item.lapsComplete.toLocaleString('en-US')} laps</span>,
    })
  }

  const footerLabel = item.teamName?.trim() || item.seasonLabel || 'SRG Team Entry'

  return (
    <article
      ref={bayRef}
      className={bayClassName}
      data-trophy-kind={isDual ? 'dual' : item.primaryKind.toLowerCase()}
      data-trophy-tier={item.primaryTier.toLowerCase()}
      data-marquee={isMarquee ? 'true' : undefined}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerLeave}
    >
      {/* Top Illuminated Glass Vitrine Compartment */}
      <div className={styles.vitrine}>
        {/* Recessed Overhead LED Gallery Spotlight Fixture(s) */}
        <div className={styles.lampBar} aria-hidden="true">
          <span className={styles.lampLens} />
          {(isDual || isMarquee) && (
            <span className={`${styles.lampLens} ${styles.lampLensSecondary}`} />
          )}
        </div>

        {/* Volumetric Spotlight Cones */}
        <div
          className={`${styles.spotlightCone} ${isDual ? styles.spotlightPrimary : ''}`}
          aria-hidden="true"
        />
        {isDual && (
          <div
            className={`${styles.spotlightCone} ${styles.spotlightEmerald}`}
            aria-hidden="true"
          />
        )}

        {/* Top Vitrine Metadata Corner Stamps */}
        <div className={styles.vitrineTopBar}>
          {isMarquee ? (
            <span className={styles.marqueeCrest}>
              <span className={styles.crestStar} aria-hidden="true">
                &#9733;
              </span>
              Special Event
            </span>
          ) : (
            <span className={styles.classTag}>
              <span
                className={styles.classPip}
                style={{ backgroundColor: classColor }}
                aria-hidden="true"
              />
              {trimmedCarClass || 'Endurance'}
            </span>
          )}

          {isDual ? (
            <span className={styles.dualStamp}>Twin Hardware</span>
          ) : durationLabel ? (
            <span className={styles.durationStamp}>{durationLabel}</span>
          ) : null}
        </div>

        {/* Trophy Sculpture Stage */}
        <div className={styles.stage}>
          {isDual && podium && dentistry ? (
            <div className={`${styles.dualStage} ${isMarquee ? styles.dualStageMarquee : ''}`}>
              <div className={styles.trophyFigure}>
                <PodiumSculptureSvg tier={podium.tier} isTall={isMarquee} />
                <div
                  className={`${styles.shelfGlow} ${GLOW_TIER_CLASSES[podium.tier]}`}
                  aria-hidden="true"
                />
              </div>
              <div className={styles.twinDivider} aria-hidden="true" />
              <div className={styles.trophyFigure}>
                <DentistryMolarSvg tier={dentistry.tier} isTall={isMarquee} />
                <div className={`${styles.shelfGlow} ${styles.glowEmerald}`} aria-hidden="true" />
              </div>
              <div className={styles.twinRiser} aria-hidden="true">
                <span className={`${styles.twinRiserLeft} ${RISER_TIER_CLASSES[podium.tier]}`} />
                <span className={styles.twinRiserRight} />
              </div>
            </div>
          ) : podium ? (
            <div className={styles.singleStage}>
              <div className={styles.trophyFigure}>
                <PodiumSculptureSvg tier={podium.tier} isTall={isMarquee} />
                <div
                  className={`${styles.shelfGlow} ${GLOW_TIER_CLASSES[podium.tier]}`}
                  aria-hidden="true"
                />
              </div>
            </div>
          ) : dentistry ? (
            <div className={styles.singleStage}>
              <div className={styles.trophyFigure}>
                <DentistryMolarSvg tier={dentistry.tier} isTall={isMarquee} />
                <div className={`${styles.shelfGlow} ${styles.glowEmerald}`} aria-hidden="true" />
              </div>
            </div>
          ) : null}
        </div>

        {/* Smoked-Glass Front Reflection + Pointer-Tracked Glare */}
        <div className={styles.glassSheen} aria-hidden="true" />

        {/* Beveled Smoked-Glass & Metallic Shelf Ledge */}
        <div className={styles.shelfLedge} aria-hidden="true">
          <div className={styles.shelfReflection} />
          <div className={styles.shelfGlassEdge} />
        </div>
      </div>

      {/* Top Metallic Bevel Trim */}
      <div className={styles.nameplateTrim} aria-hidden="true" />

      {/* Engraved Riveted Metallic Nameplate Footer */}
      <div className={styles.nameplate}>
        <div className={styles.pillRow}>
          {podium && (
            <span
              className={`${styles.pill} ${styles.pillPodium} ${PILL_TIER_CLASSES[podium.tier]}`}
              aria-label={formatPodiumAccessibleLabel(
                podium.finishPositionInClass,
                podium.carsInClass,
                podium.carClassName
              )}
            >
              {formatPodiumBadge(
                podium.finishPositionInClass,
                podium.carsInClass,
                podium.carClassName
              )}
            </span>
          )}

          {dentistry && (
            <Tooltip
              id={dentistryTooltipId}
              content={DENTISTRY_AWARD_EXPLANATION}
              position="bottom"
              multiline
              className={styles.tooltipWrap}
            >
              <span
                className={`${styles.pill} ${styles.pillDentistry}`}
                tabIndex={0}
                aria-describedby={dentistryTooltipId}
              >
                {formatDentistryBadge(dentistry.award)}
              </span>
            </Tooltip>
          )}

          {dentistrySummary && (
            <span className={`${styles.pill} ${styles.pillMeta}`}>{dentistrySummary}</span>
          )}

          {!podium && trimmedCarClass && (
            <span className={`${styles.pill} ${styles.pillMeta}`}>{trimmedCarClass}</span>
          )}
        </div>

        <h4 className={styles.eventTitle}>{item.eventName}</h4>
        <p className={styles.trackLine} title={trackLabel}>
          {trackLabel}
        </p>

        {metaParts.length > 0 && (
          <div className={styles.metaLine}>
            {metaParts.map((part, index) => (
              <span key={part.key}>
                {index > 0 && (
                  <span className={styles.metaSep} aria-hidden="true">
                    {' · '}
                  </span>
                )}
                {part.node}
              </span>
            ))}
          </div>
        )}

        <div className={styles.crewRow}>
          <span className={styles.crewLabel}>Crew</span>
          <DriverAvatarChips
            drivers={item.drivers}
            viewerCustomerId={viewerCustomerId}
            size="md"
            className={styles.crewList}
          />
        </div>

        <footer className={styles.nameplateFooter}>
          <span className={styles.teamEngraving} title={footerLabel}>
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
              onClick={(event) => event.stopPropagation()}
              aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
            >
              <span>iRacing Result #{item.subsessionId}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </footer>
      </div>
    </article>
  )
}

// ---------------------------------------------------------------------------
// View A: Illuminated Glass Display Cabinet
// ---------------------------------------------------------------------------

export default function GlassCabinetView({
  items,
  timeZone,
  viewerCustomerId,
  onInspect,
}: TrophyRoomViewProps) {
  const seasonGroups = useMemo(() => groupTrophyDisplayItemsBySeason(items), [items])
  const totalCount = items.length
  const seasonCount = seasonGroups.length

  return (
    <section
      className={styles.root}
      aria-label="Illuminated Glass Display Cabinet"
      data-view-concept="a"
    >
      <div className={styles.cabinet}>
        <header className={styles.crown}>
          <div className={styles.crownTitleGroup}>
            <span className={styles.crownEmblem} aria-hidden="true">
              &#9874;
            </span>
            <h2 className={styles.crownHeading}>SRG Trophy Display Cabinet</h2>
            <span className={styles.crownCount}>
              {totalCount} {totalCount === 1 ? 'Exhibit' : 'Exhibits'}
              {seasonCount > 0
                ? ` · ${seasonCount} ${seasonCount === 1 ? 'Season' : 'Seasons'}`
                : ''}
            </span>
          </div>

          <div className={styles.dentistryLegend} role="note">
            <strong>Dentistry Cutoffs:</strong>
            <span>
              Gold &lt; {DENTISTRY_THRESHOLDS.GOLD}x/hr · Silver &lt; {DENTISTRY_THRESHOLDS.SILVER}
              x/hr · Bronze &lt; {DENTISTRY_THRESHOLDS.BRONZE}x/hr
            </span>
          </div>
        </header>

        {totalCount === 0 ? (
          <div className={styles.emptyCabinet}>
            <p className={styles.emptyTitle}>Display Shelf Ready</p>
            <p className={styles.emptyCopy}>
              No trophies match the current filter selection. Adjust filters to illuminate other
              shelves in the cabinet.
            </p>
          </div>
        ) : (
          <div className={styles.seasonsStack}>
            {seasonGroups.map((group) => {
              const count = group.items.length
              return (
                <section
                  key={group.seasonLabel}
                  className={styles.seasonCompartment}
                  aria-label={`${group.seasonLabel} shelf`}
                >
                  <div className={styles.seasonRail}>
                    <div className={styles.seasonPlaque}>
                      <span className={styles.seasonPin} aria-hidden="true" />
                      <h3 className={styles.seasonName}>{group.seasonLabel}</h3>
                      <span className={styles.seasonPin} aria-hidden="true" />
                    </div>
                    <div className={styles.seasonRule} aria-hidden="true" />
                    <span className={styles.seasonBadge}>
                      {count} {count === 1 ? 'Trophy Bay' : 'Trophy Bays'}
                    </span>
                  </div>

                  <div className={styles.bayGrid}>
                    {group.items.map((item) => (
                      <GlassCabinetBay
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
          </div>
        )}
      </div>
    </section>
  )
}
