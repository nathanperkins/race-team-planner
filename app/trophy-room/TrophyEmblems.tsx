import type { TrophyTier } from '@/lib/trophy-utils'

interface EmblemProps {
  tier: TrophyTier
  idSuffix: string
  className?: string
}

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-')
}

const PODIUM_PALETTES: Record<
  TrophyTier,
  { main: string; hi: string; dark: string; base: string; label: string }
> = {
  GOLD: {
    main: '#f59e0b',
    hi: '#fde68a',
    dark: '#b45309',
    base: '#78350f',
    label: '1',
  },
  SILVER: {
    main: '#cbd5e1',
    hi: '#f8fafc',
    dark: '#64748b',
    base: '#334155',
    label: '2',
  },
  BRONZE: {
    main: '#d97706',
    hi: '#fdba74',
    dark: '#9a3412',
    base: '#7c2d12',
    label: '3',
  },
}

const DENTISTRY_PALETTES: Record<
  TrophyTier,
  { main: string; hi: string; dark: string; spark: string }
> = {
  GOLD: {
    main: '#f59e0b',
    hi: '#fef3c7',
    dark: '#b45309',
    spark: '#fde68a',
  },
  SILVER: {
    main: '#cbd5e1',
    hi: '#ffffff',
    dark: '#64748b',
    spark: '#e2e8f0',
  },
  BRONZE: {
    main: '#d97706',
    hi: '#ffedd5',
    dark: '#9a3412',
    spark: '#fdba74',
  },
}

export function PodiumTrophyEmblem({ tier, idSuffix, className }: EmblemProps) {
  const palette = PODIUM_PALETTES[tier]
  const gradientId = `podium-cup-${tier.toLowerCase()}-${sanitizeSvgId(idSuffix)}`

  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={palette.hi} />
          <stop offset="48%" stopColor={palette.main} />
          <stop offset="100%" stopColor={palette.dark} />
        </linearGradient>
      </defs>
      <path
        d="M18 16 H10 C10 27 14 33 21 34"
        fill="none"
        stroke={palette.main}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M46 16 H54 C54 27 50 33 43 34"
        fill="none"
        stroke={palette.main}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M18 12 H46 V24 C46 34 39.5 40 32 40 C24.5 40 18 34 18 24 Z"
        fill={`url(#${gradientId})`}
        stroke={palette.dark}
        strokeWidth="1.4"
      />
      <path
        d="M23 16 V24 C23 29 25.5 33 28.5 35"
        fill="none"
        stroke={palette.hi}
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.65"
      />
      <rect x="29" y="40" width="6" height="10" rx="1.5" fill={palette.dark} />
      <path
        d="M21 50 H43 L46 56 H18 Z"
        fill={`url(#${gradientId})`}
        stroke={palette.dark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <rect x="20" y="55" width="24" height="3" rx="1.5" fill={palette.base} />
      <text
        x="32"
        y="29"
        textAnchor="middle"
        fill={palette.base}
        fontSize="14"
        fontWeight="800"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {palette.label}
      </text>
    </svg>
  )
}

export function DentistryAwardEmblem({ tier, idSuffix, className }: EmblemProps) {
  const palette = DENTISTRY_PALETTES[tier]
  const gradientId = `dentistry-tooth-${tier.toLowerCase()}-${sanitizeSvgId(idSuffix)}`

  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <linearGradient id={gradientId} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor={palette.hi} />
          <stop offset="52%" stopColor={palette.main} />
          <stop offset="100%" stopColor={palette.dark} />
        </linearGradient>
      </defs>
      <path
        d="M21 15 C15 15 12 20.5 13.5 28 C14.7 34 16.8 45.5 19.5 52.5 C21 56 24.5 56 26.2 51.8 L29.4 42.5 C30.4 39.8 33.6 39.8 34.6 42.5 L37.8 51.8 C39.5 56 43 56 44.5 52.5 C47.2 45.5 49.3 34 50.5 28 C52 20.5 49 15 43 15 C39 15 35.8 17.5 32 17.5 C28.2 17.5 25 15 21 15 Z"
        fill={`url(#${gradientId})`}
        stroke={palette.dark}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M19.5 21 C18.2 23.5 18 26.8 19 31"
        fill="none"
        stroke={palette.hi}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.8"
      />
      <path
        d="M51 9 L52.5 13 L56.5 14.5 L52.5 16 L51 20 L49.5 16 L45.5 14.5 L49.5 13 Z"
        fill={palette.spark}
        stroke={palette.dark}
        strokeWidth="0.6"
      />
      <path
        d="M12 10 L13 12.2 L15.2 13.2 L13 14.2 L12 16.4 L11 14.2 L8.8 13.2 L11 12.2 Z"
        fill={palette.spark}
        opacity="0.9"
      />
    </svg>
  )
}
