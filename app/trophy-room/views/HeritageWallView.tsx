'use client'

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import type { TrophyRoomViewProps } from './types'
import styles from './HeritageWallView.module.css'

interface MetallicPalette {
  hi: string
  bright: string
  main: string
  deep: string
}

const METALLIC_PALETTES: Record<TrophyTier, MetallicPalette> = {
  GOLD: {
    hi: '#fef3c7',
    bright: '#fcd34d',
    main: '#f59e0b',
    deep: '#b45309',
  },
  SILVER: {
    hi: '#ffffff',
    bright: '#e2e8f0',
    main: '#94a3b8',
    deep: '#475569',
  },
  BRONZE: {
    hi: '#ffedd5',
    bright: '#fdba74',
    main: '#d97706',
    deep: '#9a3412',
  },
}

const PILL_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.pillGold,
  SILVER: styles.pillSilver,
  BRONZE: styles.pillBronze,
}

const HERO_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: '',
  SILVER: styles.heroTierSilver,
  BRONZE: styles.heroTierBronze,
}

const PLAQUE_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.plaqueTierGold,
  SILVER: styles.plaqueTierSilver,
  BRONZE: styles.plaqueTierBronze,
}

type ClassAccentStyle = CSSProperties & {
  '--hw-class-color': string
}

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

function formatSeasonBanner(seasonLabel: string): string {
  const trimmed = seasonLabel.trim()
  if (!trimmed) {
    return 'ARCHIVE'
  }

  const match = trimmed.match(/^(\d{4})\s*S(\d+)$/i)
  if (match) {
    return `${match[1]} SEASON ${match[2]}`
  }

  return trimmed.toUpperCase()
}

function formatSof(sof: number): string {
  if (!Number.isFinite(sof) || sof <= 0) {
    return '—'
  }
  return Math.trunc(sof).toLocaleString('en-US')
}

function toIsoDate(date: Date): string | undefined {
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

function scoreMarqueeCandidate(item: TrophyDisplayItem, index: number): number {
  const dualBoost = item.isDual ? 500 : 0
  const podiumPos = item.podium ? item.podium.finishPositionInClass : 5
  const podiumBoost = podiumPos === 1 ? 400 : podiumPos === 2 ? 250 : podiumPos === 3 ? 150 : 0
  const durationHours = item.raceDurationMins ? item.raceDurationMins / 60 : 0
  const durationBoost = Math.min(durationHours, 24) * 12
  const dentistryTier = item.dentistry?.tier ?? null
  const dentistryBoost =
    dentistryTier === 'GOLD'
      ? 90
      : dentistryTier === 'SILVER'
        ? 50
        : dentistryTier === 'BRONZE'
          ? 20
          : 0

  // Preserve newest-first recency as deterministic tie-breaker
  return dualBoost + podiumBoost + durationBoost + dentistryBoost - index * 0.5
}

/**
 * Promotes the premier Special Event triumph (`isMarquee`, preferring P1, dual honors,
 * and longest duration), falling back cleanly to `items[0]` when no marquee matches.
 */
function selectHeroItem(items: readonly TrophyDisplayItem[]): TrophyDisplayItem | null {
  if (items.length === 0) {
    return null
  }

  let bestMarquee: TrophyDisplayItem | null = null
  let bestScore = -Infinity

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (!item.isMarquee) {
      continue
    }
    const score = scoreMarqueeCandidate(item, i)
    if (score > bestScore) {
      bestMarquee = item
      bestScore = score
    }
  }

  return bestMarquee ?? items[0]
}

// =========================================================================
// Bespoke Motorsport SVGs (Laurel Heritage Crests & Clean-Driving Shields)
// =========================================================================

function HeroMedallionSvg({ item }: { item: TrophyDisplayItem }) {
  const rawId = useId()
  const uid = sanitizeSvgId(rawId)
  const hasPodium = Boolean(item.podium)
  const hasDentistry = Boolean(item.dentistry)
  const primaryTier: TrophyTier = item.podium?.tier ?? item.dentistry?.tier ?? item.primaryTier
  const pal = METALLIC_PALETTES[primaryTier]
  const dentPal = item.dentistry ? METALLIC_PALETTES[item.dentistry.tier] : pal
  const posText = item.podium ? `P${Math.trunc(item.podium.finishPositionInClass)}` : ''

  const metalGradId = `hw-hm-metal-${uid}`
  const plateGradId = `hw-hm-plate-${uid}`
  const laurelGradId = `hw-hm-laurel-${uid}`
  const dentGradId = `hw-hm-dent-${uid}`

  return (
    <svg
      viewBox="0 0 112 112"
      className={styles.heroSvg}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={metalGradId} x1="12%" y1="6%" x2="88%" y2="94%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="44%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
        <linearGradient id={plateGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="55%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#090e1a" />
        </linearGradient>
        <linearGradient id={laurelGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="55%" stopColor={pal.bright} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
        <linearGradient id={dentGradId} x1="10%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor={dentPal.hi} />
          <stop offset="52%" stopColor={dentPal.main} />
          <stop offset="100%" stopColor={dentPal.deep} />
        </linearGradient>
      </defs>

      {/* Outer machined heritage bezel */}
      <circle
        cx="56"
        cy="56"
        r="52"
        fill={`url(#${plateGradId})`}
        stroke={`url(#${metalGradId})`}
        strokeWidth="2.5"
      />
      <circle
        cx="56"
        cy="56"
        r="46"
        fill="none"
        stroke={pal.main}
        strokeOpacity="0.35"
        strokeWidth="1"
        strokeDasharray="3 4"
      />

      {/* Precision motorsport bezel rivets (N / E / S / W) */}
      <circle cx="56" cy="8" r="2" fill={pal.bright} />
      <circle cx="104" cy="56" r="2" fill={pal.bright} />
      <circle cx="56" cy="104" r="2" fill={pal.bright} />
      <circle cx="8" cy="56" r="2" fill={pal.bright} />

      {/* Sweeping Left Endurance Laurel Branch */}
      <g fill={`url(#${laurelGradId})`} opacity="0.95">
        <path
          d="M22 76 C14 66 13 51 18 37 C20 31 24 25 29 21"
          fill="none"
          stroke={`url(#${laurelGradId})`}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <ellipse cx="17" cy="68" rx="5.2" ry="2.6" transform="rotate(-35 17 68)" />
        <ellipse cx="14.5" cy="58" rx="5.5" ry="2.6" transform="rotate(-14 14.5 58)" />
        <ellipse cx="15.5" cy="47" rx="5.5" ry="2.6" transform="rotate(8 15.5 47)" />
        <ellipse cx="19" cy="36" rx="5.2" ry="2.5" transform="rotate(28 19 36)" />
        <ellipse cx="25" cy="26.5" rx="4.8" ry="2.4" transform="rotate(46 25 26.5)" />
        <ellipse cx="25" cy="77" rx="5" ry="2.4" transform="rotate(-55 25 77)" />
        <ellipse cx="34" cy="84" rx="5" ry="2.3" transform="rotate(-70 34 84)" />
      </g>

      {/* Sweeping Right Endurance Laurel Branch */}
      <g fill={`url(#${laurelGradId})`} opacity="0.95">
        <path
          d="M90 76 C98 66 99 51 94 37 C92 31 88 25 83 21"
          fill="none"
          stroke={`url(#${laurelGradId})`}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <ellipse cx="95" cy="68" rx="5.2" ry="2.6" transform="rotate(35 95 68)" />
        <ellipse cx="97.5" cy="58" rx="5.5" ry="2.6" transform="rotate(14 97.5 58)" />
        <ellipse cx="96.5" cy="47" rx="5.5" ry="2.6" transform="rotate(-8 96.5 47)" />
        <ellipse cx="93" cy="36" rx="5.2" ry="2.5" transform="rotate(-28 93 36)" />
        <ellipse cx="87" cy="26.5" rx="4.8" ry="2.4" transform="rotate(-46 87 26.5)" />
        <ellipse cx="87" cy="77" rx="5" ry="2.4" transform="rotate(55 87 77)" />
        <ellipse cx="78" cy="84" rx="5" ry="2.3" transform="rotate(70 78 84)" />
      </g>

      {/* Top Motorsport Star Crest */}
      <path
        d="M56 14 L58.3 19.6 L64.4 20.1 L59.7 24.1 L61.2 30 L56 26.8 L50.8 30 L52.3 24.1 L47.6 20.1 L53.7 19.6 Z"
        fill={pal.bright}
        stroke={pal.deep}
        strokeWidth="0.8"
      />

      {/* Central Heraldic Endurance Shield */}
      <path
        d="M32 34 H80 V57 C80 73 69 83.5 56 89 C43 83.5 32 73 32 57 Z"
        fill={hasPodium ? `url(#${metalGradId})` : '#0f2922'}
        stroke={hasPodium ? pal.hi : `url(#${dentGradId})`}
        strokeWidth={hasPodium ? 1.8 : 2.6}
        strokeLinejoin="round"
      />

      {hasPodium ? (
        <>
          <path
            d="M36.5 38.5 H75.5 V56.5 C75.5 69.5 66.5 78.5 56 83.5 C45.5 78.5 36.5 69.5 36.5 56.5 Z"
            fill="#0b1220"
            fillOpacity="0.86"
            stroke={pal.bright}
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <g opacity="0.22" fill={pal.bright}>
            <rect x="41" y="42" width="5" height="5" />
            <rect x="51" y="42" width="5" height="5" />
            <rect x="61" y="42" width="5" height="5" />
            <rect x="46" y="47" width="5" height="5" />
            <rect x="56" y="47" width="5" height="5" />
            <rect x="66" y="47" width="5" height="5" />
          </g>
          <text
            x="56"
            y="71"
            textAnchor="middle"
            fill={pal.hi}
            fontSize="30"
            fontWeight="900"
            letterSpacing="-0.04em"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
          >
            {posText}
          </text>
        </>
      ) : (
        <>
          <path
            d="M46 43 C41.5 43 39 47.4 40.3 53.2 C41.2 57.6 42.9 66.2 45 71.4 C46.2 74.1 48.9 74.1 50.2 70.9 L52.6 64 C53.4 61.9 58.6 61.9 59.4 64 L61.8 70.9 C63.1 74.1 65.8 74.1 67 71.4 C69.1 66.2 70.8 57.6 71.7 53.2 C73 47.4 70.5 43 66 43 C62.7 43 60.1 45 56 45 C51.9 45 49.3 43 46 43 Z"
            fill={`url(#${dentGradId})`}
            stroke={dentPal.deep}
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M45 48 C43.9 50 43.8 52.6 44.6 55.6"
            fill="none"
            stroke={dentPal.hi}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.85"
          />
          <path
            d="M68 38 L69.4 41.3 L72.7 42.7 L69.4 44.1 L68 47.4 L66.6 44.1 L63.3 42.7 L66.6 41.3 Z"
            fill="#6ee7b7"
          />
        </>
      )}

      {hasPodium && hasDentistry && (
        <g transform="translate(70, 68)">
          <circle cx="16" cy="16" r="15.5" fill="#062820" stroke={dentPal.bright} strokeWidth="2" />
          <path
            d="M11 9.5 C8.6 9.5 7.4 11.7 8 14.8 C8.5 17.2 9.4 21.5 10.6 24.1 C11.2 25.4 12.6 25.4 13.3 23.8 L14.6 20.2 C15 19.1 17 19.1 17.4 20.2 L18.7 23.8 C19.4 25.4 20.8 25.4 21.4 24.1 C22.6 21.5 23.5 17.2 24 14.8 C24.6 11.7 23.4 9.5 21 9.5 C19.3 9.5 17.9 10.6 16 10.6 C14.1 10.6 12.7 9.5 11 9.5 Z"
            fill={`url(#${dentGradId})`}
            stroke={dentPal.deep}
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
          <path
            d="M23.5 6.5 L24.5 8.8 L26.8 9.8 L24.5 10.8 L23.5 13.1 L22.5 10.8 L20.2 9.8 L22.5 8.8 Z"
            fill="#6ee7b7"
          />
        </g>
      )}
    </svg>
  )
}

function VictoryCrestSvg({
  tier,
  position,
  sizeClass,
}: {
  tier: TrophyTier
  position: number
  sizeClass: string
}) {
  const rawId = useId()
  const gradId = `hw-vc-${sanitizeSvgId(rawId)}`
  const pal = METALLIC_PALETTES[tier]
  const label = `P${Math.trunc(position) || 1}`

  return (
    <svg
      viewBox="0 0 64 64"
      className={`${styles.crestSvg} ${sizeClass}`}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={gradId} x1="10%" y1="5%" x2="90%" y2="95%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="48%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
      </defs>
      <path
        d="M12 46 C6.5 38 6.5 24 14 14"
        fill="none"
        stroke={pal.main}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path
        d="M52 46 C57.5 38 57.5 24 50 14"
        fill="none"
        stroke={pal.main}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.85"
      />
      <ellipse
        cx="9"
        cy="36"
        rx="3.8"
        ry="1.8"
        transform="rotate(-20 9 36)"
        fill={pal.bright}
        opacity="0.9"
      />
      <ellipse
        cx="9.5"
        cy="26"
        rx="3.8"
        ry="1.8"
        transform="rotate(14 9.5 26)"
        fill={pal.bright}
        opacity="0.9"
      />
      <ellipse
        cx="55"
        cy="36"
        rx="3.8"
        ry="1.8"
        transform="rotate(20 55 36)"
        fill={pal.bright}
        opacity="0.9"
      />
      <ellipse
        cx="54.5"
        cy="26"
        rx="3.8"
        ry="1.8"
        transform="rotate(-14 54.5 26)"
        fill={pal.bright}
        opacity="0.9"
      />

      <path
        d="M16 11 H48 V33 C48 45.5 40.5 53 32 57 C23.5 53 16 45.5 16 33 Z"
        fill={`url(#${gradId})`}
        stroke={pal.hi}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M20 15 H44 V32.5 C44 42.2 38.2 48.2 32 51.6 C25.8 48.2 20 42.2 20 32.5 Z"
        fill="#0b1220"
        fillOpacity="0.88"
      />
      <rect x="23" y="18" width="18" height="2.4" rx="1.2" fill={pal.main} opacity="0.85" />
      <text
        x="32"
        y="41"
        textAnchor="middle"
        fill={pal.hi}
        fontSize="23"
        fontWeight="900"
        letterSpacing="-0.04em"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
      >
        {label}
      </text>
    </svg>
  )
}

function DentistryShieldSvg({ tier, sizeClass }: { tier: TrophyTier; sizeClass: string }) {
  const rawId = useId()
  const uid = sanitizeSvgId(rawId)
  const pal = METALLIC_PALETTES[tier]
  const rimGradId = `hw-ds-rim-${uid}`
  const bgGradId = `hw-ds-bg-${uid}`
  const toothGradId = `hw-ds-tooth-${uid}`

  return (
    <svg
      viewBox="0 0 64 64"
      className={`${styles.crestSvg} ${sizeClass}`}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="50%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
        <linearGradient id={bgGradId} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor="#0f332a" />
          <stop offset="100%" stopColor="#091522" />
        </linearGradient>
        <linearGradient id={toothGradId} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="55%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
      </defs>

      <path
        d="M32 6 L54 14 V33 C54 46.5 44.5 54.5 32 59 C19.5 54.5 10 46.5 10 33 V14 Z"
        fill={`url(#${bgGradId})`}
        stroke={`url(#${rimGradId})`}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M32 10.5 L49.5 17 V32.8 C49.5 43.4 42 50 32 54 C22 50 14.5 43.4 14.5 32.8 V17 Z"
        fill="none"
        stroke="#34d399"
        strokeOpacity="0.32"
        strokeWidth="1"
      />

      <path
        d="M24 21 C19.8 21 17.6 25.1 18.8 30.6 C19.6 34.8 21.2 42.6 23.2 47.4 C24.2 49.8 26.8 49.8 28 46.9 L30.2 40.5 C30.9 38.6 33.1 38.6 33.8 40.5 L36 46.9 C37.2 49.8 39.8 49.8 40.8 47.4 C42.8 42.6 44.4 34.8 45.2 30.6 C46.4 25.1 44.2 21 40 21 C37 21 34.7 22.9 32 22.9 C29.3 22.9 27 21 24 21 Z"
        fill={`url(#${toothGradId})`}
        stroke={pal.deep}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M23 25.5 C22 27.4 21.9 29.8 22.6 32.6"
        fill="none"
        stroke={pal.hi}
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path
        d="M46 15 L47.4 18.2 L50.6 19.6 L47.4 21 L46 24.2 L44.6 21 L41.4 19.6 L44.6 18.2 Z"
        fill="#6ee7b7"
      />
    </svg>
  )
}

function EmblemBay({ item, compact }: { item: TrophyDisplayItem; compact: boolean }) {
  const hasPodium = Boolean(item.podium)
  const hasDentistry = Boolean(item.dentistry)
  const isDual = hasPodium && hasDentistry

  const sizeClass = compact
    ? isDual
      ? styles.crestMini
      : styles.crestCompact
    : isDual
      ? styles.crestDual
      : styles.crestPlaque

  const bayClass = [
    styles.emblemBay,
    isDual ? styles.emblemDual : '',
    compact ? styles.emblemBayCompact : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={bayClass}>
      {item.podium && (
        <VictoryCrestSvg
          tier={item.podium.tier}
          position={item.podium.finishPositionInClass}
          sizeClass={sizeClass}
        />
      )}
      {item.dentistry && <DentistryShieldSvg tier={item.dentistry.tier} sizeClass={sizeClass} />}
      {!hasPodium && !hasDentistry && (
        <VictoryCrestSvg tier={item.primaryTier} position={1} sizeClass={sizeClass} />
      )}
    </div>
  )
}

// =========================================================================
// Shared Award Badges (with accessible Dentistry Tooltip)
// =========================================================================

function AwardBadges({ item, compact }: { item: TrophyDisplayItem; compact: boolean }) {
  const dentistryTooltipId = useId()

  return (
    <>
      {item.podium && (
        <span
          className={`${styles.awardPill} ${PILL_TIER_CLASSES[item.podium.tier]}`}
          aria-label={formatPodiumAccessibleLabel(
            item.podium.finishPositionInClass,
            item.podium.carsInClass,
            item.podium.carClassName
          )}
        >
          {compact
            ? `P${Math.trunc(item.podium.finishPositionInClass)}${item.podium.carsInClass > 0 ? `/${Math.trunc(item.podium.carsInClass)}` : ''}`
            : formatPodiumBadge(
                item.podium.finishPositionInClass,
                item.podium.carsInClass,
                item.podium.carClassName
              )}
        </span>
      )}

      {item.dentistry && (
        <Tooltip
          id={dentistryTooltipId}
          content={DENTISTRY_AWARD_EXPLANATION}
          position="bottom"
          multiline
          className={styles.dentistryTooltipWrap}
        >
          <span
            className={`${styles.awardPill} ${PILL_TIER_CLASSES[item.dentistry.tier]} ${styles.pillDentistry}`}
            tabIndex={0}
            aria-describedby={dentistryTooltipId}
          >
            {compact
              ? `${formatTrophyTierLabel(item.dentistry.tier)} ${item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr`
              : formatDentistryBadge(item.dentistry.award)}
          </span>
        </Tooltip>
      )}

      {item.isDual && !compact && <span className={styles.dualTag}>Double Honors</span>}
    </>
  )
}

// =========================================================================
// Marquee Special Event Hero Feature (Showcase Mode)
// =========================================================================

function MarqueeHeroBanner({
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
  const heroRef = useRef<HTMLElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null)
  const classHex = getCarClassAccent(item.carClassName)
  const trackDisplay = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = toIsoDate(item.startTime)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''

  const finishVal = item.podium
    ? `P${Math.trunc(item.podium.finishPositionInClass)}${
        item.podium.carsInClass > 0 ? ` / ${Math.trunc(item.podium.carsInClass)}` : ''
      }`
    : 'FIN'

  const cleanVal = item.dentistry ? `${item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr` : '—'
  const cleanSub = item.dentistry ? `${item.dentistry.award.incidents}x total` : 'Podium Honor'
  const durationSub = item.lapsComplete
    ? `${item.lapsComplete.toLocaleString('en-US')} laps`
    : 'Endurance'

  const eyebrowTitle = item.isMarquee ? 'MARQUEE SPECIAL EVENT' : 'FEATURED ENDURANCE HONOR'
  const showSeriesSub =
    Boolean(item.seriesName) &&
    item.seriesName?.trim().toLowerCase() !== item.eventName.trim().toLowerCase()

  const cancelPendingSpotlight = useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    pendingCoordsRef.current = null
  }, [])

  useEffect(() => cancelPendingSpotlight, [cancelPendingSpotlight])

  const applySpotlight = useCallback(() => {
    rafIdRef.current = null
    const heroEl = heroRef.current
    const coords = pendingCoordsRef.current
    if (!heroEl || !coords) {
      return
    }
    const rect = heroEl.getBoundingClientRect()
    if (!rect.width || !rect.height) {
      return
    }
    const xPct = Math.max(0, Math.min(100, ((coords.x - rect.left) / rect.width) * 100))
    const yPct = Math.max(0, Math.min(100, ((coords.y - rect.top) / rect.height) * 100))
    heroEl.style.setProperty('--hw-mx', `${xPct.toFixed(1)}%`)
    heroEl.style.setProperty('--hw-my', `${yPct.toFixed(1)}%`)
  }, [])

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'touch' || typeof window === 'undefined') {
        return
      }
      if (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        return
      }
      pendingCoordsRef.current = { x: event.clientX, y: event.clientY }
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(applySpotlight)
      }
    },
    [applySpotlight]
  )

  const heroClass = [
    styles.hero,
    HERO_TIER_CLASSES[item.primaryTier],
    item.isDual ? styles.heroDual : '',
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle: ClassAccentStyle = {
    '--hw-class-color': classHex,
  }

  return (
    <section className={styles.heroSection} aria-label="Featured Marquee Endurance Triumph">
      <article
        ref={heroRef}
        className={heroClass}
        style={accentStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
        onPointerMove={handlePointerMove}
        onPointerLeave={cancelPendingSpotlight}
        onPointerCancel={cancelPendingSpotlight}
      >
        <div className={styles.heroBackdrop} aria-hidden="true">
          <div className={styles.heroKerb} />
          <div className={styles.heroSpotlight} />
        </div>

        <header className={styles.heroEyebrow}>
          <div className={styles.heroEyebrowLeft}>
            <span className={styles.kerbFlag} aria-hidden="true" />
            <span className={styles.eyebrowKicker}>{eyebrowTitle}</span>
            {item.seasonLabel && (
              <>
                <span className={styles.eyebrowSep} aria-hidden="true">
                  /
                </span>
                <span className={styles.eyebrowMeta}>{formatSeasonBanner(item.seasonLabel)}</span>
              </>
            )}
            {formattedDate && (
              <>
                <span className={styles.eyebrowSep} aria-hidden="true">
                  /
                </span>
                <time dateTime={isoDate} className={styles.eyebrowMeta}>
                  {formattedDate}
                </time>
              </>
            )}
          </div>

          <div className={styles.heroEyebrowRight}>
            {item.carClassName && (
              <span className={styles.classBadge}>
                <span
                  className={styles.classSwatch}
                  style={{ backgroundColor: classHex }}
                  aria-hidden="true"
                />
                {item.carClassName}
              </span>
            )}
            <button
              type="button"
              className={styles.heroInspectButton}
              onClick={() => onInspect(item)}
              aria-label={`Inspect trophy details for ${item.eventName}`}
            >
              <span>Inspect</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </header>

        <div className={styles.heroGrid}>
          <div className={styles.heroPedestal}>
            <div className={styles.heroHalo} aria-hidden="true" />
            <HeroMedallionSvg item={item} />
            <div className={styles.pedestalBase} aria-hidden="true" />
          </div>

          <div className={styles.heroChronicle}>
            <div className={styles.awardRow}>
              <AwardBadges item={item} compact={false} />
            </div>

            <h2 className={styles.heroTitle}>{item.eventName}</h2>

            <div className={styles.heroSubline}>
              {trackDisplay && <span className={styles.heroTrack}>{trackDisplay}</span>}
              {showSeriesSub && item.seriesName && (
                <>
                  <span className={styles.metaDot} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.heroSeries}>{item.seriesName}</span>
                </>
              )}
            </div>

            {item.teamName && (
              <div className={styles.heroTeam}>
                Entry: <strong>{item.teamName}</strong>
              </div>
            )}

            <div className={styles.crewBlock}>
              <div className={styles.crewLabel}>Team Crew</div>
              <DriverAvatarChips
                drivers={item.drivers}
                viewerCustomerId={viewerCustomerId}
                size="md"
              />
            </div>
          </div>

          <aside className={styles.heroTelemetry} aria-label="Race telemetry summary">
            <div className={styles.teleGrid}>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>FINISH</span>
                <span className={`${styles.teleVal} ${styles.teleAccent}`}>{finishVal}</span>
                <span className={styles.teleSub}>{item.carClassName || 'Class'}</span>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>SPLIT SOF</span>
                <span className={styles.teleVal}>{formatSof(item.strengthOfField)}</span>
                <span className={styles.teleSub}>Strength of Field</span>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>DURATION</span>
                <span className={styles.teleVal}>{durationLabel || '—'}</span>
                <span className={styles.teleSub}>{durationSub}</span>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>CLEAN RATE</span>
                <span className={`${styles.teleVal} ${item.dentistry ? styles.teleClean : ''}`}>
                  {cleanVal}
                </span>
                <span className={styles.teleSub}>{cleanSub}</span>
              </div>
            </div>

            <div className={styles.heroFooterLink}>
              <a
                href={item.iracingResultUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.extLink}
                aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
              >
                <span>iRacing Result #{item.subsessionId}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
          </aside>
        </div>
      </article>
    </section>
  )
}

// =========================================================================
// Chronological Season Timeline Plaque (Showcase Mode)
// =========================================================================

function TimelinePlaque({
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
  const classHex = getCarClassAccent(item.carClassName)
  const trackDisplay = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = toIsoDate(item.startTime)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''

  const plaqueClass = [
    styles.plaque,
    PLAQUE_TIER_CLASSES[item.primaryTier],
    item.isDual ? styles.plaqueDual : '',
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle: ClassAccentStyle = {
    '--hw-class-color': classHex,
  }

  return (
    <div className={styles.timelineItem}>
      <span className={styles.timelineTick} aria-hidden="true" />
      <article
        className={plaqueClass}
        style={accentStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
      >
        <div className={styles.classBar} aria-hidden="true" />

        <div className={styles.plaqueInner}>
          <EmblemBay item={item} compact={false} />

          <div className={styles.plaqueBody}>
            <div className={styles.plaqueTags}>
              {item.isMarquee && <span className={styles.marqueeTag}>Special Event</span>}
              <AwardBadges item={item} compact={false} />
              {item.carClassName && (
                <span className={`${styles.classBadge} ${styles.classBadgeSm}`}>
                  <span
                    className={styles.classSwatch}
                    style={{ backgroundColor: classHex }}
                    aria-hidden="true"
                  />
                  {item.carClassName}
                </span>
              )}
              {durationLabel && <span className={styles.durationTag}>{durationLabel}</span>}
            </div>

            <h3 className={styles.plaqueTitle}>{item.eventName}</h3>

            <div className={styles.plaqueCircuit}>
              {trackDisplay && <span className={styles.plaqueTrack}>{trackDisplay}</span>}
              {item.teamName && (
                <>
                  <span className={styles.metaDot} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.plaqueTeam}>{item.teamName}</span>
                </>
              )}
            </div>

            <div className={styles.plaqueCrew}>
              <DriverAvatarChips
                drivers={item.drivers}
                viewerCustomerId={viewerCustomerId}
                size="md"
              />
            </div>
          </div>

          <div className={styles.plaqueTelemetry}>
            <div className={styles.plaqueStats}>
              {formattedDate && (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>DATE</span>
                  <time dateTime={isoDate} className={styles.plaqueStatV}>
                    {formattedDate}
                  </time>
                </div>
              )}
              {item.strengthOfField > 0 && (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>SOF</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>
                    {formatSof(item.strengthOfField)}
                  </span>
                </div>
              )}
              {item.dentistry ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>INCIDENTS</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono} ${styles.cleanText}`}>
                    {item.dentistry.award.incidents}x
                  </span>
                </div>
              ) : item.lapsComplete ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>LAPS</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>
                    {item.lapsComplete.toLocaleString('en-US')}
                  </span>
                </div>
              ) : durationLabel ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>DURATION</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>{durationLabel}</span>
                </div>
              ) : null}
            </div>

            <div className={styles.plaqueActions}>
              <a
                href={item.iracingResultUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.extLink}
                aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
              >
                <span>iRacing Result #{item.subsessionId}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
              <button
                type="button"
                className={styles.plaqueInspectButton}
                onClick={() => onInspect(item)}
                aria-label={`Inspect trophy details for ${item.eventName}`}
              >
                <span>Inspect</span>
                <span className={styles.inspectArrow} aria-hidden="true">
                  →
                </span>
              </button>
            </div>
          </div>
        </div>
      </article>
    </div>
  )
}

// =========================================================================
// Compact Timing-Board Honors Ledger Row (Compact Density Mode)
// =========================================================================

function CompactLedgerRow({
  item,
  index,
  timeZone,
  viewerCustomerId,
  onInspect,
}: {
  item: TrophyDisplayItem
  index: number
  timeZone: string
  viewerCustomerId: number | null
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const classHex = getCarClassAccent(item.carClassName)
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = toIsoDate(item.startTime)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''

  const rowClass = [
    styles.row,
    index % 2 === 1 ? styles.rowAlt : '',
    item.isMarquee ? styles.rowMarquee : '',
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle: ClassAccentStyle = {
    '--hw-class-color': classHex,
  }

  return (
    <article
      className={rowClass}
      style={accentStyle}
      data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
      data-trophy-tier={item.primaryTier.toLowerCase()}
    >
      <div className={styles.classBarCompact} aria-hidden="true" />

      <div className={styles.rowEmblem}>
        <EmblemBay item={item} compact />
      </div>

      <div className={styles.rowHonors}>
        <AwardBadges item={item} compact />
        {item.carClassName && (
          <span className={styles.rowClass}>
            <span
              className={styles.classSwatch}
              style={{ backgroundColor: classHex }}
              aria-hidden="true"
            />
            {item.carClassName}
          </span>
        )}
      </div>

      <div className={styles.rowEvent}>
        <div className={styles.rowEventTop}>
          {item.isMarquee && (
            <span
              className={styles.marqueeDot}
              title="Marquee Special Event"
              aria-label="Special Event"
            >
              ★
            </span>
          )}
          <h3 className={styles.rowTitle} title={item.eventName}>
            {item.eventName}
          </h3>
        </div>
        <div className={styles.rowSub}>
          {item.trackName && <span>{item.trackName}</span>}
          {durationLabel && (
            <>
              <span className={styles.metaDot} aria-hidden="true">
                ·
              </span>
              <span className={styles.mono}>{durationLabel}</span>
            </>
          )}
          {formattedDate && (
            <>
              <span className={styles.metaDot} aria-hidden="true">
                ·
              </span>
              <time dateTime={isoDate}>{formattedDate}</time>
            </>
          )}
        </div>
      </div>

      <div className={styles.rowCrew}>
        <DriverAvatarChips
          drivers={item.drivers}
          viewerCustomerId={viewerCustomerId}
          size="md"
          className={styles.compactDriverList}
        />
      </div>

      <div className={styles.rowTele}>
        <div className={styles.rowTeleTop}>
          <span className={`${styles.rowSof} ${styles.mono}`}>
            {item.strengthOfField > 0 ? `SOF ${formatSof(item.strengthOfField)}` : '—'}
          </span>
          <button
            type="button"
            className={styles.rowInspectButton}
            onClick={() => onInspect(item)}
            aria-label={`Inspect trophy details for ${item.eventName}`}
          >
            <span>Inspect</span>
            <span className={styles.inspectArrow} aria-hidden="true">
              <ChevronRight size={15} />
            </span>
          </button>
        </div>
        <a
          href={item.iracingResultUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.extLink}
          aria-label={`View official iRacing result #${item.subsessionId} for ${item.eventName} (opens in a new tab)`}
        >
          <span>iRacing Result #{item.subsessionId}</span>
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
    </article>
  )
}

/**
 * Concept B — Endurance Heritage Wall.
 * Promotes the premier Special Event triumph into a full-width editorial hero banner above a
 * chronological season timeline of endurance race plaques, and switches to a dense Timing-Board
 * Honors Ledger when `density === 'compact'`.
 */
export default function HeritageWallView({
  items,
  timeZone,
  viewerCustomerId,
  density = 'showcase',
  onInspect,
}: TrophyRoomViewProps) {
  const isCompact = density === 'compact'

  const heroItem = useMemo(() => (isCompact ? null : selectHeroItem(items)), [isCompact, items])

  const timelineItems = useMemo(
    () => (heroItem ? items.filter((item) => item.itemId !== heroItem.itemId) : items),
    [heroItem, items]
  )

  const seasonGroups = useMemo(
    () => groupTrophyDisplayItemsBySeason(isCompact ? items : timelineItems),
    [isCompact, items, timelineItems]
  )

  if (items.length === 0) {
    return (
      <div className={styles.wall} data-view-concept="b" data-density={density}>
        <section className={styles.empty} aria-label="Empty Heritage Wall">
          <div className={styles.emptyEmblems} aria-hidden="true">
            <VictoryCrestSvg tier="GOLD" position={1} sizeClass={styles.crestPlaque} />
            <DentistryShieldSvg tier="GOLD" sizeClass={styles.crestPlaque} />
          </div>
          <h2 className={styles.emptyTitle}>No endurance honors match this view</h2>
          <p className={styles.emptyCopy}>
            Adjust the active filters to explore the Endurance Heritage Wall. Podium trophies
            celebrate P1–P3 class finishes, and {DENTISTRY_AWARD_EXPLANATION}
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className={styles.wall} data-view-concept="b" data-density={density}>
      {isCompact ? (
        <section className={styles.archive} aria-label="Compact Endurance Honors Ledger">
          <div className={styles.archiveHead}>
            <div className={styles.archiveHeadLeft}>
              <span className={styles.kerbFlag} aria-hidden="true" />
              <span className={styles.archiveKicker}>ENDURANCE HONORS LEDGER</span>
              <span className={styles.archiveTotal}>
                {items.length} {items.length === 1 ? 'Honor' : 'Honors'}
              </span>
            </div>
            <div className={styles.archiveHeadCols} aria-hidden="true">
              <span>HONOR</span>
              <span>EVENT &amp; CIRCUIT</span>
              <span>TEAM CREW</span>
              <span>TELEMETRY</span>
            </div>
          </div>

          <div className={styles.archiveGroups}>
            {seasonGroups.map((group) => (
              <div key={group.seasonLabel} className={styles.archiveSeason}>
                <header className={styles.archiveSeasonBar}>
                  <span className={styles.archiveSeasonDot} aria-hidden="true" />
                  <h2 className={styles.archiveSeasonTitle}>
                    {formatSeasonBanner(group.seasonLabel)}
                  </h2>
                  <span className={styles.archiveSeasonCount}>
                    {group.items.length} {group.items.length === 1 ? 'Honor' : 'Honors'}
                  </span>
                </header>
                <div className={styles.archiveRows}>
                  {group.items.map((item, idx) => (
                    <CompactLedgerRow
                      key={item.itemId}
                      item={item}
                      index={idx}
                      timeZone={timeZone}
                      viewerCustomerId={viewerCustomerId}
                      onInspect={onInspect}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <>
          {heroItem && (
            <MarqueeHeroBanner
              item={heroItem}
              timeZone={timeZone}
              viewerCustomerId={viewerCustomerId}
              onInspect={onInspect}
            />
          )}

          {seasonGroups.length > 0 && (
            <section
              className={styles.timelineSection}
              aria-label="Chronological Season Heritage Timeline"
            >
              <div className={styles.timelineRail} aria-hidden="true" />
              {seasonGroups.map((group) => (
                <div key={group.seasonLabel} className={styles.seasonGroup}>
                  <header className={styles.seasonHeader}>
                    <span className={styles.seasonNode} aria-hidden="true" />
                    <h2 className={styles.seasonTitle}>{formatSeasonBanner(group.seasonLabel)}</h2>
                    <span className={styles.seasonRule} aria-hidden="true" />
                    <span className={styles.seasonCount}>
                      {group.items.length} {group.items.length === 1 ? 'Honor' : 'Honors'}
                    </span>
                  </header>

                  <div className={styles.seasonPlaques}>
                    {group.items.map((item) => (
                      <TimelinePlaque
                        key={item.itemId}
                        item={item}
                        timeZone={timeZone}
                        viewerCustomerId={viewerCustomerId}
                        onInspect={onInspect}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
