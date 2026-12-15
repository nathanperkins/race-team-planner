'use client'

import { memo, useId } from 'react'
import { formatIncidentsPerHour, type TrophyTier } from '@/lib/trophy-utils'
import type { ClubhouseWallEntry } from './clubhouseTrophyCatalog'

const METAL_PALETTES: Record<
  TrophyTier,
  { hi: string; bright: string; mid: string; deep: string; dark: string; label: string }
> = {
  GOLD: {
    hi: '#fff9c4',
    bright: '#fde047',
    mid: '#f59e0b',
    deep: '#b45309',
    dark: '#5b2606',
    label: 'GOLD',
  },
  SILVER: {
    hi: '#ffffff',
    bright: '#f1f5f9',
    mid: '#cbd5e1',
    deep: '#64748b',
    dark: '#1e293b',
    label: 'SILVER',
  },
  BRONZE: {
    hi: '#ffedd5',
    bright: '#fdba74',
    mid: '#ea8c38',
    deep: '#9a3412',
    dark: '#431407',
    label: 'BRONZE',
  },
}

function ClubhouseTrophyArtworkInner({
  entry,
  clubName,
}: {
  entry: ClubhouseWallEntry
  clubName?: string | null
}) {
  const uid = useId().replace(/:/g, '')
  const { item, visual } = entry
  const m = METAL_PALETTES[visual.tier]
  const col = visual.colVar
  const base = visual.baseVar
  const year = String(item.startTime.getUTCFullYear())
  const shortEvt = item.eventName
    .replace(/\s*\(20\d\d\)/, '')
    .replace(/^Production Endurance Challenge\s*[—-]\s*/i, 'PEC ')
    .replace(/^IMSA Endurance Series\s*[—-]\s*/i, 'IMSA ')
    .replace(/^Global Endurance Tour\s*[—-]\s*/i, '')
    .slice(0, 18)
    .toUpperCase()
  const finishLabel = item.podium ? `P${item.podium.finishPositionInClass}` : m.label
  const placeWord =
    item.podium?.finishPositionInClass === 1
      ? '1ST PLACE'
      : item.podium?.finishPositionInClass === 2
        ? '2ND PLACE'
        : item.podium?.finishPositionInClass === 3
          ? '3RD PLACE'
          : m.label
  const dentRateShort = item.dentistry
    ? formatIncidentsPerHour(item.dentistry.award.incidentsPerHour)
    : m.label
  const teamShort = (item.teamName?.trim() || clubName?.trim() || 'Club')
    .toUpperCase()
    .slice(0, 14)
    .trimEnd()

  const mId = `${uid}-m`
  const mvId = `${uid}-mv`
  const woodId = `${uid}-wood`
  const mahogId = `${uid}-mahog`
  const pewterId = `${uid}-pewter`
  const colId = `${uid}-col`
  const marbleId = `${uid}-marble`
  const baseId = `${uid}-base`
  const plateId = `${uid}-plate`
  const oldBrassId = `${uid}-oldbrass`
  const toothId = `${uid}-tooth`
  const glassId = `${uid}-glass`
  const concreteId = `${uid}-conc`

  const sharedDefs = (
    <defs>
      <linearGradient id={mId} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor={m.deep} />
        <stop offset="28%" stopColor={m.hi} />
        <stop offset="56%" stopColor={m.mid} />
        <stop offset="86%" stopColor={m.bright} />
        <stop offset="100%" stopColor={m.dark} />
      </linearGradient>
      <linearGradient id={mvId} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor={m.hi} />
        <stop offset="45%" stopColor={m.mid} />
        <stop offset="100%" stopColor={m.dark} />
      </linearGradient>
      <linearGradient id={woodId} x1="0%" y1="0%" x2="100%" y2="14%">
        <stop offset="0%" stopColor="#3c2212" />
        <stop offset="30%" stopColor="#623c22" />
        <stop offset="68%" stopColor="#472915" />
        <stop offset="100%" stopColor="#221208" />
      </linearGradient>
      <linearGradient id={mahogId} x1="0%" y1="0%" x2="100%" y2="25%">
        <stop offset="0%" stopColor="#421c12" />
        <stop offset="40%" stopColor="#5d2b1c" />
        <stop offset="100%" stopColor="#260f09" />
      </linearGradient>
      <linearGradient id={pewterId} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#4b5058" />
        <stop offset="30%" stopColor="#a8adb4" />
        <stop offset="58%" stopColor="#6d7279" />
        <stop offset="85%" stopColor="#9ca1a8" />
        <stop offset="100%" stopColor="#31353b" />
      </linearGradient>
      <linearGradient id={colId} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor={col.lo} />
        <stop offset="32%" stopColor={col.hi} />
        <stop offset="65%" stopColor={col.mid} />
        <stop offset="100%" stopColor={col.lo} />
      </linearGradient>
      <linearGradient id={marbleId} x1="0%" y1="0%" x2="100%" y2="20%">
        <stop offset="0%" stopColor="#e7e5e4" />
        <stop offset="45%" stopColor="#f5f5f4" />
        <stop offset="100%" stopColor="#a8a29e" />
      </linearGradient>
      <linearGradient id={baseId} x1="0%" y1="0%" x2="100%" y2="20%">
        <stop offset="0%" stopColor={base.fill1} />
        <stop offset="100%" stopColor={base.fill2} />
      </linearGradient>
      <linearGradient id={plateId} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#fef3c7" />
        <stop offset="52%" stopColor="#d97706" />
        <stop offset="100%" stopColor="#78350f" />
      </linearGradient>
      <linearGradient id={oldBrassId} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#c4a66a" />
        <stop offset="48%" stopColor="#8b6f38" />
        <stop offset="100%" stopColor="#4c3b1c" />
      </linearGradient>
      <linearGradient id={toothId} x1="15%" y1="0%" x2="85%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" />
        <stop
          offset="45%"
          stopColor={
            visual.tier === 'GOLD' ? '#fef9c3' : visual.tier === 'BRONZE' ? '#ffedd5' : '#f1f5f9'
          }
        />
        <stop
          offset="100%"
          stopColor={
            visual.tier === 'GOLD' ? '#eab308' : visual.tier === 'BRONZE' ? '#c2692c' : '#94a3b8'
          }
        />
      </linearGradient>
      <linearGradient id={glassId} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="rgba(186,230,253,0.34)" />
        <stop offset="50%" stopColor="rgba(30,41,59,0.58)" />
        <stop offset="100%" stopColor="rgba(56,189,248,0.22)" />
      </linearGradient>
      <linearGradient id={concreteId} x1="0%" y1="0%" x2="100%" y2="25%">
        <stop offset="0%" stopColor="#787d86" />
        <stop offset="48%" stopColor="#5b6069" />
        <stop offset="100%" stopColor="#3c4048" />
      </linearGradient>
    </defs>
  )

  const arch = visual.archetype

  // =========================================================================
  // WALL-MOUNTED PLAQUES (V1 STUDIO-LIT CRAFTSMANSHIP)
  // =========================================================================

  // 1) Vintage Tarnished Brass-on-Mahogany Plaque (verdigris wear, rivets, scratch, serif!)
  if (arch === 'vintage-brass-wall' || arch === 'mini-shop-plaque') {
    const isMini = arch === 'mini-shop-plaque'
    const W = isMini ? 132 : 162
    const H = isMini ? 99 : 122
    return (
      <svg viewBox="0 0 180 135" width={W} height={H} aria-hidden="true">
        {sharedDefs}
        <rect
          x="6"
          y="6"
          width="168"
          height="123"
          rx="5"
          fill={`url(#${isMini ? woodId : mahogId})`}
          stroke="#1b0a05"
          strokeWidth="2.5"
        />
        <rect
          x="13"
          y="13"
          width="154"
          height="109"
          rx="3"
          fill="none"
          stroke="#7c4732"
          strokeWidth="1.2"
          opacity="0.6"
        />
        <rect
          x="22"
          y="22"
          width="136"
          height="91"
          rx="2"
          fill={`url(#${isMini ? plateId : oldBrassId})`}
          stroke="#3b2b10"
          strokeWidth="1.4"
        />
        <rect
          x="27"
          y="27"
          width="126"
          height="81"
          fill="none"
          stroke="#3b2b10"
          strokeWidth="0.9"
          strokeDasharray="3 2"
        />
        <circle cx="29" cy="29" r="2.2" fill="#3a2a10" />
        <circle cx="151" cy="29" r="2.2" fill="#3a2a10" />
        <circle cx="29" cy="106" r="2.2" fill="#3a2a10" />
        <circle cx="151" cy="106" r="2.2" fill="#3a2a10" />
        {!isMini && (
          <>
            <circle cx="34" cy="102" r="7" fill="#365314" opacity="0.24" />
            <circle cx="144" cy="34" r="6" fill="#365314" opacity="0.2" />
            <line
              x1="42"
              y1="98"
              x2="72"
              y2="82"
              stroke="#e5d4a6"
              strokeWidth="0.8"
              opacity="0.5"
            />
          </>
        )}
        <text
          x="90"
          y="46"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="serif"
          fontWeight="700"
          fill="#2d1f0a"
          letterSpacing="1.2"
        >
          {`${year} · ${teamShort}`}
        </text>
        <line x1="42" y1="53" x2="138" y2="53" stroke="#2d1f0a" strokeWidth="1" />
        <text
          x="90"
          y="73"
          textAnchor="middle"
          fontSize="11.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#231707"
        >
          {shortEvt.slice(0, 14)}
        </text>
        <text
          x="90"
          y="92"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="monospace"
          fontWeight="700"
          fill="#3b280d"
        >
          {`${placeWord} · ${m.label}`}
        </text>
      </svg>
    )
  }

  // 2) Classic Trophy-Shop Notched Beveled Walnut Wall Plaque (checkered medallion + black/gold shop plate!)
  if (arch === 'walnut-wall-plaque' || arch === 'walnut-dent-wall' || arch === 'mini-dent-plaque') {
    const isDent = arch === 'walnut-dent-wall' || arch === 'mini-dent-plaque'
    const isMini = arch === 'mini-dent-plaque'
    const W = isMini ? 134 : 164
    const H = isMini ? 103 : 126
    return (
      <svg viewBox="0 0 180 138" width={W} height={H} aria-hidden="true">
        {sharedDefs}
        <path
          d="M16,6 H164 L174,16 V122 L164,132 H16 L6,122 V16 Z"
          fill={`url(#${woodId})`}
          stroke="#1b0e06"
          strokeWidth="2.2"
        />
        <path
          d="M21,12 H159 L167,20 V118 L159,126 H21 L13,118 V20 Z"
          fill="none"
          stroke="#855835"
          strokeWidth="1.2"
        />
        {isDent ? (
          <>
            <circle cx="48" cy="68" r="24" fill="#064e3b" stroke="#34d399" strokeWidth="2" />
            <path
              d="M36,64 C32,54 36,46 44,49 C46,50 50,50 52,49 C60,46 64,54 60,64 C57,72 55,80 51,80 C49,80 49,72 48,72 C47,72 47,80 45,80 C41,80 39,72 36,64 Z"
              fill={`url(#${toothId})`}
              stroke="#b45309"
              strokeWidth="1.5"
            />
          </>
        ) : (
          <>
            <circle
              cx="48"
              cy="68"
              r="24"
              fill={`url(#${mId})`}
              stroke="#451a03"
              strokeWidth="1.6"
            />
            <circle cx="48" cy="68" r="18" fill="#18181b" />
            <path
              d="M37,62 H44 V68 H37 Z M44,68 H51 V74 H44 Z M51,62 H58 V68 H51 Z"
              fill="#f8fafc"
            />
            <path
              d="M44,62 H51 V68 H44 Z M37,68 H44 V74 H37 Z M51,68 H58 V74 H51 Z"
              fill="#52525b"
            />
          </>
        )}
        <rect
          x="80"
          y="28"
          width="78"
          height="80"
          rx="2"
          fill="#171717"
          stroke={`url(#${plateId})`}
          strokeWidth="2"
        />
        <text
          x="119"
          y="48"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="sans-serif"
          fontWeight="800"
          fill={isDent ? '#6ee7b7' : '#fde68a'}
        >
          {isDent ? 'CLEAN DRIVE' : placeWord}
        </text>
        <line
          x1="90"
          y1="55"
          x2="148"
          y2="55"
          stroke={isDent ? '#10b981' : '#d97706'}
          strokeWidth="1"
        />
        <text
          x="119"
          y="70"
          textAnchor="middle"
          fontSize="8"
          fontFamily="sans-serif"
          fontWeight="700"
          fill="#e5e7eb"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text
          x="119"
          y="83"
          textAnchor="middle"
          fontSize="7.2"
          fontFamily="monospace"
          fill="#cbd5e1"
        >
          {teamShort.slice(0, 11).trimEnd()}
        </text>
        <text
          x="119"
          y="96"
          textAnchor="middle"
          fontSize="7.2"
          fontFamily="monospace"
          fill={isDent ? '#6ee7b7' : '#fbbf24'}
        >
          {isDent ? `${dentRateShort} · ${m.label}` : `${year} · ${finishLabel}`}
        </text>
      </svg>
    )
  }

  // 3) Heraldic Brass Shield Mounted on Beveled Dark Oak
  if (arch === 'brass-shield-wall') {
    return (
      <svg viewBox="0 0 156 144" width="144" height="133" aria-hidden="true">
        {sharedDefs}
        <path
          d="M24,10 H132 V76 C132,108 78,134 78,134 C78,134 24,108 24,76 Z"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="2.5"
        />
        <path
          d="M32,18 H124 V74 C124,100 78,122 78,122 C78,122 32,100 32,74 Z"
          fill="none"
          stroke="#855835"
          strokeWidth="1.1"
        />
        <path
          d="M37,23 H119 V72 C119,95 78,115 78,115 C78,115 37,95 37,72 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.6"
        />
        <path
          d="M44,30 H112 V70 C112,88 78,105 78,105 C78,105 44,88 44,70 Z"
          fill="rgba(22, 14, 6, 0.28)"
          stroke={m.hi}
          strokeOpacity="0.45"
          strokeWidth="0.9"
        />
        <circle cx="44" cy="30" r="2" fill={m.dark} />
        <circle cx="112" cy="30" r="2" fill={m.dark} />
        <circle cx="78" cy="108" r="2" fill={m.dark} />
        <text
          x="78"
          y="54"
          textAnchor="middle"
          fontSize="13"
          fontFamily="serif"
          fontWeight="900"
          fill="#231507"
        >
          {finishLabel}
        </text>
        <line x1="54" y1="60" x2="102" y2="60" stroke="#2d1c08" strokeWidth="1" />
        <text
          x="78"
          y="73"
          textAnchor="middle"
          fontSize="7.5"
          fontFamily="sans-serif"
          fontWeight="800"
          fill="#1e1306"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text
          x="78"
          y="86"
          textAnchor="middle"
          fontSize="7.2"
          fontFamily="monospace"
          fontWeight="700"
          fill="#3a250b"
        >
          {`${year} · ${m.label}`}
        </text>
      </svg>
    )
  }

  // 4) Modern Laser-Etched Frosted Glass / Acrylic Wall Plaque on Machined Standoffs
  if (arch === 'acrylic-dent-wall' || arch === 'acrylic-podium-wall') {
    const isDent = arch === 'acrylic-dent-wall'
    return (
      <svg viewBox="0 0 180 132" width="164" height="120" aria-hidden="true">
        {sharedDefs}
        <rect x="12" y="10" width="160" height="114" rx="8" fill="#090d16" opacity="0.55" />
        <rect
          x="8"
          y="6"
          width="160"
          height="114"
          rx="8"
          fill={`url(#${glassId})`}
          stroke="#93c5fd"
          strokeOpacity="0.6"
          strokeWidth="1.8"
        />
        <line
          x1="16"
          y1="12"
          x2="160"
          y2="12"
          stroke="#ffffff"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <circle cx="20" cy="18" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
        <circle cx="156" cy="18" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
        <circle cx="20" cy="108" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
        <circle cx="156" cy="108" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
        {isDent ? (
          <path
            d="M40,62 C35,48 41,38 50,41 C53,42 57,42 60,41 C69,38 75,48 70,62 C67,71 64,81 60,81 C57,81 56,72 55,72 C54,72 53,81 50,81 C46,81 43,71 40,62 Z"
            fill="none"
            stroke="#6ee7b7"
            strokeWidth="2.2"
          />
        ) : (
          <g fill="none" stroke="#e2e8f0" strokeLinecap="round" strokeLinejoin="round">
            {/* Crisp laser-etched hairline laurel wreath & chalice silhouette on smoked glass */}
            <path d="M40,42 H68 L63,65 C61,73 47,73 45,65 Z" strokeWidth="1.9" />
            <path d="M40,46 C33,47 33,59 43,61 M68,46 C75,47 75,59 65,61" strokeWidth="1.6" />
            <path d="M54,72 V81 M45,81 H63" strokeWidth="1.9" />
            <path
              d="M35,76 C28,64 29,48 37,39 M73,76 C80,64 79,48 71,39"
              stroke="#93c5fd"
              strokeOpacity="0.7"
              strokeWidth="1.3"
              strokeDasharray="3 3"
            />
          </g>
        )}
        <text
          x="116"
          y="44"
          textAnchor="middle"
          fontSize="8.2"
          fontFamily="monospace"
          fontWeight="700"
          fill={isDent ? '#6ee7b7' : '#bae6fd'}
        >
          {isDent ? 'CLEAN DRIVE' : placeWord}
        </text>
        <text
          x="116"
          y="63"
          textAnchor="middle"
          fontSize="10"
          fontFamily="sans-serif"
          fontWeight="800"
          fill="#f8fafc"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text
          x="116"
          y="79"
          textAnchor="middle"
          fontSize="8.2"
          fontFamily="monospace"
          fill="#cbd5e1"
        >
          {isDent ? `${dentRateShort} · ${m.label}` : `${finishLabel} · ${m.label}`}
        </text>
        <text
          x="116"
          y="93"
          textAnchor="middle"
          fontSize="7.4"
          fontFamily="monospace"
          fill="#94a3b8"
        >
          {`${year} · ${teamShort.slice(0, 10).trimEnd()}`}
        </text>
      </svg>
    )
  }

  // =========================================================================
  // FREESTANDING SHELF PLAQUES (V1 STUDIO-LIT WALNUT & OPTICAL CRYSTAL)
  // =========================================================================

  // 5a) Small Beveled Walnut & Aged-Brass Tabletop Easel Plaque (Small Shelf Plaque)
  if (arch === 'standing-mini-plaque') {
    return (
      <svg viewBox="0 0 116 112" width="106" height="102" aria-hidden="true">
        {sharedDefs}
        {/* Subtle dark bronze rear easel struts */}
        <path
          d="M24,102 L32,80 M92,102 L84,80"
          stroke="#451a03"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        {/* Beveled walnut board */}
        <path
          d="M18,10 H98 L104,16 V88 L98,94 H18 L12,88 V16 Z"
          fill={`url(#${woodId})`}
          stroke="#1b0e06"
          strokeWidth="2"
        />
        <path
          d="M21,14 H95 L100,19 V85 L95,90 H21 L16,85 V19 Z"
          fill="none"
          stroke="#855835"
          strokeWidth="1"
          opacity="0.7"
        />
        {/* Recessed brushed antique brass plate with corner rivets */}
        <rect
          x="22"
          y="20"
          width="72"
          height="64"
          rx="2"
          fill={`url(#${oldBrassId})`}
          stroke="#3b2b10"
          strokeWidth="1.2"
        />
        <rect
          x="26"
          y="24"
          width="64"
          height="56"
          fill="none"
          stroke="#3b2b10"
          strokeWidth="0.8"
          strokeDasharray="2.5 2"
        />
        <circle cx="28" cy="26" r="1.5" fill="#3a2a10" />
        <circle cx="88" cy="26" r="1.5" fill="#3a2a10" />
        <circle cx="28" cy="78" r="1.5" fill="#3a2a10" />
        <circle cx="88" cy="78" r="1.5" fill="#3a2a10" />
        <text
          x="58"
          y="40"
          textAnchor="middle"
          fontSize="7.4"
          fontFamily="serif"
          fontWeight="800"
          fill="#261706"
          letterSpacing="0.8"
        >
          {placeWord}
        </text>
        <line x1="34" y1="45" x2="82" y2="45" stroke="#2d1f0a" strokeWidth="0.9" />
        <text
          x="58"
          y="59"
          textAnchor="middle"
          fontSize="7.8"
          fontFamily="serif"
          fontWeight="900"
          fill="#1f1305"
        >
          {shortEvt.slice(0, 11)}
        </text>
        <text
          x="58"
          y="72"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="700"
          fill="#3b280d"
        >
          {`${year} · ${m.label}`}
        </text>
        {/* Dark walnut easel ledge resting solidly on oak shelf */}
        <rect
          x="10"
          y="94"
          width="96"
          height="12"
          rx="2.5"
          fill="#3b2212"
          stroke="#140a04"
          strokeWidth="1.5"
        />
        <line x1="14" y1="97" x2="102" y2="97" stroke="#8c5a34" strokeWidth="0.9" opacity="0.55" />
      </svg>
    )
  }

  // 5b) Monumental Framed Walnut & Velvet Shadow-Box Championship Plaque (Massive Shelf Plaque!)
  if (arch === 'standing-monumental-plaque') {
    return (
      <svg viewBox="0 0 186 218" width="166" height="196" aria-hidden="true">
        {sharedDefs}
        {/* Deep walnut shadow-box outer frame */}
        <rect
          x="14"
          y="10"
          width="158"
          height="176"
          rx="6"
          fill={`url(#${mahogId})`}
          stroke="#180904"
          strokeWidth="2.8"
        />
        <rect
          x="22"
          y="18"
          width="142"
          height="160"
          rx="3"
          fill="none"
          stroke={`url(#${plateId})`}
          strokeWidth="1.8"
        />
        {/* Recessed dark velvet mat */}
        <rect
          x="27"
          y="23"
          width="132"
          height="150"
          rx="2"
          fill="#111318"
          stroke="#050608"
          strokeWidth="2"
        />
        {/* Brass corner brackets */}
        <path
          d="M27,37 V23 H41 M145,23 H159 V37 M27,159 V173 H41 M145,173 H159 V159"
          fill="none"
          stroke={`url(#${plateId})`}
          strokeWidth="2.4"
        />
        {/* Cast metallic laurel wreath & checkered crest mounted inside shadow box */}
        <circle cx="93" cy="76" r="34" fill="#181b22" stroke={`url(#${mId})`} strokeWidth="3.2" />
        <circle cx="93" cy="76" r="26" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.6" />
        <circle cx="93" cy="76" r="20" fill="#18181b" />
        <path d="M80,68 H89 V76 H80 Z M89,76 H98 V84 H89 Z M98,68 H106 V76 H98 Z" fill="#f8fafc" />
        <path d="M89,68 H98 V76 H89 Z M80,76 H89 V84 H80 Z M98,76 H106 V84 H98 Z" fill="#52525b" />
        {/* Engraved championship brass plate */}
        <rect
          x="36"
          y="120"
          width="114"
          height="42"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.2"
        />
        <circle cx="42" cy="126" r="1.6" fill="#451a03" />
        <circle cx="144" cy="126" r="1.6" fill="#451a03" />
        <circle cx="42" cy="156" r="1.6" fill="#451a03" />
        <circle cx="144" cy="156" r="1.6" fill="#451a03" />
        <text
          x="93"
          y="135"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#261103"
        >
          {shortEvt.slice(0, 14)}
        </text>
        <text
          x="93"
          y="150"
          textAnchor="middle"
          fontSize="7.6"
          fontFamily="monospace"
          fontWeight="800"
          fill="#3f1d06"
        >
          {`${placeWord} · ${year} · ${teamShort}`}
        </text>
        {/* Heavy mahogany display pedestal base */}
        <rect
          x="6"
          y="186"
          width="174"
          height="22"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#180a04"
          strokeWidth="2"
        />
        <line
          x1="12"
          y1="190"
          x2="174"
          y2="190"
          stroke="#9a6b44"
          strokeWidth="1.2"
          opacity="0.65"
        />
      </svg>
    )
  }

  // 5c) Standing Desktop Walnut Plaque (Podium & Dentistry variants on wooden easel foot!)
  if (arch === 'standing-walnut-plaque' || arch === 'standing-dent-plaque') {
    const isDent = arch === 'standing-dent-plaque'
    return (
      <svg viewBox="0 0 132 164" width="122" height="152" aria-hidden="true">
        {sharedDefs}
        <path
          d="M22,10 H110 L118,18 V138 H14 V18 Z"
          fill={`url(#${woodId})`}
          stroke="#1b0e06"
          strokeWidth="2"
        />
        <rect
          x="22"
          y="18"
          width="88"
          height="112"
          rx="2"
          fill="#13171f"
          stroke={isDent ? '#10b981' : '#d97706'}
          strokeWidth="1.4"
        />
        {isDent ? (
          <>
            <circle cx="66" cy="56" r="24" fill="#064e3b" stroke="#34d399" strokeWidth="2" />
            <path
              d="M54,52 C50,42 54,34 62,37 C64,38 68,38 70,37 C78,34 82,42 78,52 C75,60 73,68 69,68 C67,68 67,60 66,60 C65,60 65,68 63,68 C59,68 57,60 54,52 Z"
              fill={`url(#${toothId})`}
              stroke="#b45309"
              strokeWidth="1.5"
            />
          </>
        ) : (
          <>
            <circle
              cx="66"
              cy="56"
              r="24"
              fill={`url(#${mId})`}
              stroke={m.dark}
              strokeWidth="1.8"
            />
            <circle cx="66" cy="56" r="18" fill="#18181b" />
            <path
              d="M55,50 H62 V56 H55 Z M62,56 H69 V62 H62 Z M69,50 H76 V56 H69 Z"
              fill="#f8fafc"
            />
            <path
              d="M62,50 H69 V56 H62 Z M55,56 H62 V62 H55 Z M69,56 H76 V62 H69 Z"
              fill="#52525b"
            />
          </>
        )}
        <rect
          x="30"
          y="88"
          width="72"
          height="34"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="66"
          y="102"
          textAnchor="middle"
          fontSize="8.2"
          fontFamily="sans-serif"
          fontWeight="900"
          fill="#2b1204"
        >
          {shortEvt.slice(0, 11)}
        </text>
        <text
          x="66"
          y="114"
          textAnchor="middle"
          fontSize="6.8"
          fontFamily="monospace"
          fontWeight="700"
          fill="#451a03"
        >
          {isDent ? `CLEAN · ${dentRateShort}` : `${placeWord} · ${year}`}
        </text>
        {/* Wooden easel foot ledge */}
        <rect
          x="8"
          y="138"
          width="116"
          height="18"
          rx="3"
          fill="#4a2b16"
          stroke="#1a0d05"
          strokeWidth="1.6"
        />
        <line x1="12" y1="141" x2="120" y2="141" stroke="#8c5a34" strokeWidth="1" opacity="0.6" />
      </svg>
    )
  }

  // 6) Freestanding Thick Beveled Smoked-Crystal Award Block (Major Shelf Plaque)
  if (arch === 'standing-acrylic-block' || arch === 'standing-acrylic-dent-block') {
    const isDent = arch === 'standing-acrylic-dent-block'
    return (
      <svg viewBox="0 0 144 198" width="132" height="182" aria-hidden="true">
        {sharedDefs}
        {/* Subtle recessed shadow thickness behind optical crystal slab */}
        <polygon points="28,18 124,18 131,27 131,156 20,156 20,27" fill="#070a10" opacity="0.52" />
        {/* Thick optical crystal beveled slab */}
        <polygon
          points="24,14 120,14 128,24 128,156 16,156 16,24"
          fill={`url(#${glassId})`}
          stroke="#93c5fd"
          strokeOpacity="0.52"
          strokeWidth="1.6"
        />
        {/* Internal beveled glass facet sheen */}
        <polygon points="26,18 118,18 100,46 20,36" fill="#ffffff" opacity="0.14" />
        <line
          x1="24"
          y1="22"
          x2="24"
          y2="152"
          stroke="#ffffff"
          strokeOpacity="0.3"
          strokeWidth="1.4"
        />
        <line
          x1="120"
          y1="22"
          x2="120"
          y2="152"
          stroke="#bae6fd"
          strokeOpacity="0.2"
          strokeWidth="1.2"
        />
        {/* Crisp laser-etched inner hairline emblem (zero chunky badge fill) */}
        {isDent ? (
          <path
            d="M57,64 C52,51 58,41 67,44 C70,45 74,45 77,44 C86,41 92,51 87,64 C84,73 81,83 77,83 C74,83 73,74 72,74 C71,74 70,83 67,83 C63,83 60,73 57,64 Z"
            fill="none"
            stroke="#6ee7b7"
            strokeWidth="2.1"
          />
        ) : (
          <g fill="none" stroke="#f1f5f9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M56,46 H88 L83,70 C80,78 64,78 61,70 Z" strokeWidth="1.9" />
            <path d="M56,50 C48,51 48,64 59,66 M88,50 C96,51 96,64 85,66" strokeWidth="1.6" />
            <path d="M72,77 V86 M62,86 H82" strokeWidth="1.9" />
          </g>
        )}
        <line
          x1="40"
          y1="96"
          x2="104"
          y2="96"
          stroke="#cbd5e1"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        <text
          x="72"
          y="112"
          textAnchor="middle"
          fontSize="8.2"
          fontFamily="monospace"
          fontWeight="700"
          fill={isDent ? '#6ee7b7' : '#bae6fd'}
        >
          {isDent ? 'CLEAN DRIVE' : placeWord}
        </text>
        <text
          x="72"
          y="128"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="sans-serif"
          fontWeight="800"
          fill="#f8fafc"
        >
          {shortEvt.slice(0, 13)}
        </text>
        <text
          x="72"
          y="142"
          textAnchor="middle"
          fontSize="7.4"
          fontFamily="monospace"
          fill="#cbd5e1"
        >
          {isDent ? `${dentRateShort} · ${m.label}` : `${year} · ${m.label}`}
        </text>
        {/* Brushed pewter & piano-black pedestal bar */}
        <rect
          x="14"
          y="156"
          width="116"
          height="10"
          rx="1.5"
          fill={`url(#${pewterId})`}
          stroke="#1e293b"
          strokeWidth="1.2"
        />
        <rect
          x="8"
          y="166"
          width="128"
          height="24"
          rx="3"
          fill="#14161c"
          stroke="#3f3f46"
          strokeWidth="1.4"
        />
        <rect
          x="30"
          y="172"
          width="84"
          height="12"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="0.8"
        />
        <line x1="40" y1="178" x2="104" y2="178" stroke="#451a03" strokeWidth="1.2" opacity="0.7" />
      </svg>
    )
  }

  // =========================================================================
  // LAYER 1: BESPOKE CROWN JEWELS (V1 STUDIO-LIT HEIRLOOMS!)
  // =========================================================================

  // 7) DAYTONA 24 MASSIVE HEIRLOOM URN + OPEN WINNER'S WATCH PRESENTATION BOX!
  if (arch === 'daytona-24') {
    return (
      <svg viewBox="0 0 245 316" width="198" height="256" aria-hidden="true">
        {sharedDefs}
        <path
          d="M52,56 C14,48 12,118 58,130 C38,110 36,76 54,68"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M158,56 C196,48 198,118 152,130 C172,110 174,76 156,68"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M54,48 C66,22 144,22 156,48 Z"
          fill={`url(#${mvId})`}
          stroke={m.dark}
          strokeWidth="1.6"
        />
        <path
          d="M90,26 L96,12 L105,18 L114,12 L120,26 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.2"
        />
        <circle cx="105" cy="9" r="6.5" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.3" />
        <path
          d="M48,48 H162 L150,124 C144,150 124,162 105,162 C86,162 66,150 60,124 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="2"
        />
        <ellipse cx="105" cy="48" rx="57" ry="8.5" fill={m.hi} stroke={m.deep} strokeWidth="1.6" />
        <rect x="54" y="72" width="102" height="14" rx="2" fill={m.dark} opacity="0.28" />
        <circle cx="105" cy="108" r="22" fill={`url(#${mvId})`} stroke={m.hi} strokeWidth="2" />
        <circle cx="105" cy="108" r="16" fill="#18120a" opacity="0.56" />
        <text
          x="105"
          y="113"
          textAnchor="middle"
          fontSize="14"
          fontWeight="900"
          fontFamily="serif"
          fill={m.hi}
        >
          24H
        </text>
        <path
          d="M66,62 L74,132"
          stroke="#ffffff"
          strokeOpacity="0.46"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        {/* Turned Stem & 3-Tier Octagonal Oak Pedestal */}
        <path
          d="M88,162 H122 L114,186 L128,196 L114,206 H132 L140,218 H70 L78,206 H96 L82,196 L96,186 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <polygon
          points="48,218 162,218 172,238 38,238"
          fill="#5e381e"
          stroke="#1c0f06"
          strokeWidth="1.5"
        />
        <rect
          x="30"
          y="238"
          width="150"
          height="30"
          rx="2"
          fill={`url(#${woodId})`}
          stroke="#190c05"
          strokeWidth="1.6"
        />
        <rect
          x="36"
          y="244"
          width="138"
          height="18"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <line x1="48" y1="250" x2="162" y2="250" stroke="#451a03" strokeWidth="1.8" opacity="0.8" />
        <line
          x1="62"
          y1="256"
          x2="148"
          y2="256"
          stroke="#451a03"
          strokeWidth="1.4"
          opacity="0.68"
        />
        <rect
          x="16"
          y="268"
          width="178"
          height="38"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.8"
        />
        <rect
          x="26"
          y="276"
          width="158"
          height="22"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.1"
        />
        <text
          x="105"
          y="291"
          textAnchor="middle"
          fontSize="10"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {`DAYTONA 24H · ${year}`}
        </text>
        {/* Open Green Leather Winner's Watch Presentation Box */}
        <g transform="translate(184 242)">
          <rect
            x="4"
            y="0"
            width="46"
            height="32"
            rx="3"
            fill="#064e3b"
            stroke="#022c22"
            strokeWidth="1.4"
          />
          <rect x="8" y="4" width="38" height="24" rx="2" fill="#ecfdf5" opacity="0.16" />
          <rect
            x="2"
            y="30"
            width="50"
            height="34"
            rx="3"
            fill="#065f46"
            stroke="#022c22"
            strokeWidth="1.5"
          />
          <rect x="8" y="34" width="38" height="24" rx="3" fill="#1c1917" />
          <rect x="22" y="34" width="10" height="24" fill={`url(#${mId})`} />
          <circle cx="27" cy="46" r="8.5" fill="#111827" stroke="#fde047" strokeWidth="2.2" />
          <circle cx="27" cy="46" r="1.5" fill="#fde047" />
          <line x1="27" y1="46" x2="27" y2="40" stroke="#f8fafc" strokeWidth="1.2" />
          <line x1="27" y1="46" x2="31" y2="48" stroke="#fde047" strokeWidth="1.2" />
        </g>
      </svg>
    )
  }

  // 8) LE MANS 1.30M ARCHITECTURAL GOLD & TRANSLUCENT PLEXIGLASS SPIRE
  if (arch === 'lemans-24') {
    const isLeMans = visual.isBespoke
    return (
      <svg viewBox="0 0 154 310" width="132" height="260" aria-hidden="true">
        {sharedDefs}
        <polygon
          points="77,10 100,224 54,224"
          fill={`url(#${glassId})`}
          stroke="#bae6fd"
          strokeOpacity="0.55"
          strokeWidth="1.4"
        />
        <path
          d="M44,224 C34,140 50,58 77,12 C62,76 58,154 62,224 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <path
          d="M110,224 C120,140 104,58 77,12 C92,76 96,154 92,224 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <ellipse
          cx="77"
          cy="86"
          rx="22"
          ry="5"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="4.5"
        />
        <ellipse
          cx="77"
          cy="144"
          rx="30"
          ry="6"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5"
        />
        <text
          x="77"
          y="122"
          textAnchor="middle"
          fontSize="11"
          fontFamily="sans-serif"
          fontWeight="900"
          fill={m.hi}
        >
          {isLeMans ? '24H' : finishLabel}
        </text>
        <rect
          x="34"
          y="224"
          width="86"
          height="16"
          rx="2"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.4"
        />
        <rect
          x="24"
          y="240"
          width="106"
          height="24"
          rx="2"
          fill="#18181b"
          stroke="#52525b"
          strokeWidth="1.4"
        />
        <rect
          x="14"
          y="264"
          width="126"
          height="40"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#160b05"
          strokeWidth="1.6"
        />
        <rect
          x="28"
          y="274"
          width="98"
          height="20"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="77"
          y="288"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {isLeMans ? `LE MANS · ${year}` : shortEvt.slice(0, 14)}
        </text>
      </svg>
    )
  }

  // 9) SEBRING 12H — BRUTALIST CONCRETE AIRFIELD SLAB PLINTH & HEAVY ENDURANCE CUP
  if (arch === 'sebring-12') {
    return (
      <svg viewBox="0 0 184 264" width="162" height="232" aria-hidden="true">
        {sharedDefs}
        {/* Angular industrial bolted handles */}
        <path
          d="M52,54 L26,64 L32,116 L58,120"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7.5"
          strokeLinejoin="round"
        />
        <path
          d="M132,54 L158,64 L152,116 L126,120"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7.5"
          strokeLinejoin="round"
        />
        {/* Heavy riveted endurance chalice */}
        <path
          d="M46,42 H138 L128,124 C122,142 108,150 92,150 C76,150 62,142 56,124 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="2"
        />
        <ellipse cx="92" cy="42" rx="46" ry="7" fill={m.hi} stroke={m.deep} strokeWidth="1.4" />
        <path
          d="M62,56 L68,124"
          stroke="#ffffff"
          strokeOpacity="0.42"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <rect
          x="64"
          y="80"
          width="56"
          height="24"
          rx="3"
          fill="#18181b"
          stroke={m.hi}
          strokeWidth="1.4"
        />
        <text
          x="92"
          y="97"
          textAnchor="middle"
          fontSize="13"
          fontFamily="serif"
          fontWeight="900"
          fill={m.hi}
        >
          12H
        </text>
        {/* Turned pedestal */}
        <path
          d="M76,150 H108 L102,174 H118 L124,186 H60 L66,174 H82 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.4"
        />
        {/* Steel mounting collar */}
        <rect
          x="44"
          y="186"
          width="96"
          height="14"
          rx="2"
          fill="#27272a"
          stroke="#52525b"
          strokeWidth="1.4"
        />
        {/* Brutalist Runway Concrete Slab Base ("Respect the Bumps"!) */}
        <polygon
          points="22,200 162,200 170,254 14,254"
          fill={`url(#${concreteId})`}
          stroke="#1f2329"
          strokeWidth="2"
        />
        <line
          x1="66"
          y1="200"
          x2="64"
          y2="254"
          stroke="#262a31"
          strokeWidth="1.8"
          strokeDasharray="5 3"
        />
        <line
          x1="118"
          y1="200"
          x2="120"
          y2="254"
          stroke="#262a31"
          strokeWidth="1.8"
          strokeDasharray="4 3"
        />
        <line
          x1="26"
          y1="204"
          x2="158"
          y2="204"
          stroke="#e5e7eb"
          strokeOpacity="0.25"
          strokeWidth="1.4"
        />
        <rect
          x="34"
          y="216"
          width="116"
          height="24"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.1"
        />
        <text
          x="92"
          y="232"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {`SEBRING 12H · ${year}`}
        </text>
      </svg>
    )
  }

  // 10) NÜRBURGRING 24H — FORGED IRON & BRUSHED GOLD EIFEL ENDURANCE TOWER
  if (arch === 'nurburgring-24') {
    return (
      <svg viewBox="0 0 176 286" width="152" height="248" aria-hidden="true">
        {sharedDefs}
        {/* Forged gunmetal fluted outer pylons */}
        <polygon
          points="44,210 58,34 118,34 132,210"
          fill={`url(#${pewterId})`}
          stroke="#16191f"
          strokeWidth="2"
        />
        <line
          x1="56"
          y1="42"
          x2="48"
          y2="204"
          stroke="#111318"
          strokeOpacity="0.45"
          strokeWidth="2"
        />
        <line
          x1="120"
          y1="42"
          x2="128"
          y2="204"
          stroke="#111318"
          strokeOpacity="0.45"
          strokeWidth="2"
        />
        {/* Sculpted brushed-gold central monolith with chamfered peak */}
        <polygon
          points="62,210 72,18 88,10 104,18 114,210"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.6"
        />
        <path
          d="M75,24 L69,202"
          stroke="#ffffff"
          strokeOpacity="0.45"
          strokeWidth="3.8"
          strokeLinecap="round"
        />
        {/* Cast dark-slate & antique-brass Nordschleife circuit relief medallion */}
        <circle
          cx="88"
          cy="104"
          r="29"
          fill={`url(#${oldBrassId})`}
          stroke="#261808"
          strokeWidth="2"
        />
        <circle cx="88" cy="104" r="24" fill="#171b18" stroke="#3a2a10" strokeWidth="1.2" />
        <path
          d="M73,114 C68,99 78,86 90,89 C102,92 106,104 98,113 C92,120 79,122 73,114 Z"
          fill="none"
          stroke={`url(#${plateId})`}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        {/* Recessed forged bronze 24H crest bar */}
        <rect
          x="64"
          y="150"
          width="48"
          height="20"
          rx="2"
          fill="#1b1c1e"
          stroke={`url(#${oldBrassId})`}
          strokeWidth="1.4"
        />
        <text
          x="88"
          y="164"
          textAnchor="middle"
          fontSize="10"
          fontFamily="serif"
          fontWeight="900"
          fill={m.hi}
          letterSpacing="1"
        >
          24H
        </text>
        {/* Stepped dark gunmetal & heavy aged oak plinth */}
        <polygon
          points="36,210 140,210 148,228 28,228"
          fill="#1e2024"
          stroke="#0f1115"
          strokeWidth="1.5"
        />
        <line x1="38" y1="213" x2="138" y2="213" stroke="#9ca3af" strokeOpacity="0.3" />
        <rect
          x="18"
          y="228"
          width="140"
          height="48"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.8"
        />
        <rect
          x="30"
          y="239"
          width="116"
          height="26"
          rx="1.5"
          fill={`url(#${oldBrassId})`}
          stroke="#3b260b"
          strokeWidth="1.1"
        />
        <circle cx="35" cy="244" r="1.4" fill="#3a2a10" />
        <circle cx="141" cy="244" r="1.4" fill="#3a2a10" />
        <circle cx="35" cy="260" r="1.4" fill="#3a2a10" />
        <circle cx="141" cy="260" r="1.4" fill="#3a2a10" />
        <text
          x="88"
          y="251"
          textAnchor="middle"
          fontSize="8.2"
          fontFamily="serif"
          fontWeight="900"
          fill="#261505"
        >
          NÜRBURGRING 24H
        </text>
        <text
          x="88"
          y="261"
          textAnchor="middle"
          fontSize="6.6"
          fontFamily="monospace"
          fontWeight="700"
          fill="#3b260b"
        >
          {`${finishLabel} · ${year}`}
        </text>
      </svg>
    )
  }

  // 11) BATHURST 12H — MOUNT PANORAMA TERRACED RIDGE CHALICE
  if (arch === 'bathurst-12') {
    return (
      <svg viewBox="0 0 184 274" width="158" height="236" aria-hidden="true">
        {sharedDefs}
        {/* Wide flanged Peter Brock-inspired rim & tall chalice */}
        <path
          d="M46,42 H138 L126,126 C120,148 106,158 92,158 C78,158 64,148 58,126 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.8"
        />
        <path
          d="M36,34 H148 L140,48 H44 Z"
          fill={`url(#${mvId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <ellipse cx="92" cy="34" rx="56" ry="6.5" fill={m.hi} stroke={m.deep} strokeWidth="1.2" />
        <path
          d="M62,56 L70,132"
          stroke="#ffffff"
          strokeOpacity="0.45"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        {/* Engraved Mountain Silhouette */}
        <path d="M64,104 L82,82 L94,96 L104,86 L120,104 Z" fill="#18120a" opacity="0.6" />
        <text
          x="92"
          y="124"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#2b1706"
        >
          MT PANORAMA
        </text>
        {/* Turned stem */}
        <path
          d="M78,158 H106 L100,192 H84 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.4"
        />
        {/* Terraced mountain-ridge walnut plinth */}
        <polygon
          points="18,262 166,262 154,214 118,194 64,198 30,218"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="2"
        />
        <rect
          x="38"
          y="226"
          width="108"
          height="22"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.1"
        />
        <text
          x="92"
          y="241"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {`BATHURST 12H · ${year}`}
        </text>
      </svg>
    )
  }

  // 12) SUZUKA 1000KM — 3-LAYER SCULPTURAL FIGURE-8 CROSSOVER RIBBON
  if (arch === 'suzuka-1000') {
    return (
      <svg viewBox="0 0 166 254" width="146" height="224" aria-hidden="true">
        {sharedDefs}
        {/* Outer dark bevel + 5-stop metallic ribbon + specular highlight */}
        <path
          d="M46,174 C24,138 56,112 84,98 C118,80 132,42 104,22 C74,4 46,32 62,68 C78,104 128,124 116,174"
          fill="none"
          stroke={m.dark}
          strokeWidth="17"
          strokeLinecap="round"
        />
        <path
          d="M46,174 C24,138 56,112 84,98 C118,80 132,42 104,22 C74,4 46,32 62,68 C78,104 128,124 116,174"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d="M46,174 C24,138 56,112 84,98 C118,80 132,42 104,22"
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.54"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        {/* Red/white kerb stripe at 130R apex */}
        <path
          d="M88,15 Q110,16 118,32"
          fill="none"
          stroke="#dc2626"
          strokeWidth="3.2"
          strokeDasharray="5 4"
        />
        {/* Heavy angled piano-black obsidian plinth */}
        <polygon
          points="36,174 130,174 144,240 22,240"
          fill="#111318"
          stroke="#475569"
          strokeWidth="1.6"
        />
        <line
          x1="38"
          y1="178"
          x2="128"
          y2="178"
          stroke="#ffffff"
          strokeOpacity="0.25"
          strokeWidth="1.5"
        />
        <rect
          x="42"
          y="196"
          width="82"
          height="28"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="83"
          y="209"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="sans-serif"
          fontWeight="900"
          fill="#2b1204"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text
          x="83"
          y="220"
          textAnchor="middle"
          fontSize="7"
          fontFamily="monospace"
          fontWeight="700"
          fill="#451a03"
        >
          {`${finishLabel} · ${year}`}
        </text>
      </svg>
    )
  }

  // 13) MONACO / WATKINS GLEN VERTICAL CIRCUIT RIBBON SCULPTURE (V1 EXACT CRAFT!)
  if (arch === 'glen-6' || arch === 'track-ribbon') {
    const paths = [
      'M52,162 C26,142 22,94 46,66 C66,42 62,18 86,16 C112,14 130,38 122,68 C114,96 84,96 90,118 C96,138 124,132 118,162',
      'M48,162 C36,112 40,46 82,24 C118,10 132,58 102,84 C74,106 118,124 108,162',
      'M56,162 C22,142 36,88 70,74 C102,62 70,26 104,20 C130,18 130,114 106,162',
    ]
    const p = paths[arch === 'glen-6' ? 0 : visual.ribbonVariant % 3]
    return (
      <svg viewBox="0 0 156 240" width="140" height="216" aria-hidden="true">
        {sharedDefs}
        <path
          d={p}
          fill="none"
          stroke={m.dark}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={p}
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="11.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={p}
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.48"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M74,17 Q96,13 112,26"
          fill="none"
          stroke="#dc2626"
          strokeWidth="3.2"
          strokeDasharray="5 4"
        />
        <polygon
          points="34,162 122,162 136,226 20,226"
          fill="#111318"
          stroke="#475569"
          strokeWidth="1.6"
        />
        <line
          x1="36"
          y1="165"
          x2="120"
          y2="165"
          stroke="#ffffff"
          strokeOpacity="0.25"
          strokeWidth="1.5"
        />
        <rect
          x="40"
          y="182"
          width="76"
          height="28"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="78"
          y="195"
          textAnchor="middle"
          fontSize="8"
          fontFamily="sans-serif"
          fontWeight="900"
          fill="#2b1204"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text
          x="78"
          y="206"
          textAnchor="middle"
          fontSize="7"
          fontFamily="monospace"
          fontWeight="700"
          fill="#451a03"
        >
          {`${finishLabel} · ${year}`}
        </text>
      </svg>
    )
  }

  // 14) SPA 24H — EAU ROUGE / RAIDILLON TWIN-ARC SCULPTURE
  if (arch === 'spa-24') {
    return (
      <svg viewBox="0 0 176 276" width="154" height="242" aria-hidden="true">
        {sharedDefs}
        {/* Sweeping twin Raidillon sculpted metallic arcs */}
        <path
          d="M54,204 C40,136 58,96 86,70 C106,52 106,24 88,14"
          fill="none"
          stroke={m.dark}
          strokeWidth="16"
          strokeLinecap="round"
        />
        <path
          d="M54,204 C40,136 58,96 86,70 C106,52 106,24 88,14"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="11.5"
          strokeLinecap="round"
        />
        <path
          d="M122,204 C136,142 114,104 88,80 C68,62 68,30 88,16"
          fill="none"
          stroke={m.dark}
          strokeWidth="11"
          strokeLinecap="round"
        />
        <path
          d="M122,204 C136,142 114,104 88,80 C68,62 68,30 88,16"
          fill="none"
          stroke={`url(#${mvId})`}
          strokeWidth="7.5"
          strokeLinecap="round"
        />
        <circle cx="88" cy="18" r="9" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.5" />
        <circle cx="85" cy="15" r="2.5" fill="#ffffff" opacity="0.7" />
        {/* Stepped mahogany & brass Belgian crest plinth */}
        <rect
          x="34"
          y="204"
          width="108"
          height="16"
          rx="2"
          fill="#18181b"
          stroke="#52525b"
          strokeWidth="1.4"
        />
        <rect
          x="20"
          y="220"
          width="136"
          height="44"
          rx="3"
          fill={`url(#${mahogId})`}
          stroke="#140a04"
          strokeWidth="1.8"
        />
        <rect
          x="32"
          y="231"
          width="112"
          height="22"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="88"
          y="246"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {`SPA 24 HOURS · ${year}`}
        </text>
      </svg>
    )
  }

  // 15) MONUMENTAL 3-TIER CHAMPIONSHIP URN (FALLBACK HEIRLOOM)
  if (arch === 'monumental-urn') {
    return (
      <svg viewBox="0 0 210 310" width="174" height="256" aria-hidden="true">
        {sharedDefs}
        <path
          d="M52,56 C14,48 12,118 58,130 C38,110 36,76 54,68"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M158,56 C196,48 198,118 152,130 C172,110 174,76 156,68"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M54,48 C66,22 144,22 156,48 Z"
          fill={`url(#${mvId})`}
          stroke={m.dark}
          strokeWidth="1.6"
        />
        <circle cx="105" cy="16" r="7" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.3" />
        <path
          d="M48,48 H162 L150,124 C144,150 124,162 105,162 C86,162 66,150 60,124 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="2"
        />
        <ellipse cx="105" cy="48" rx="57" ry="8.5" fill={m.hi} stroke={m.deep} strokeWidth="1.6" />
        <path
          d="M66,62 L74,132"
          stroke="#ffffff"
          strokeOpacity="0.46"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M88,162 H122 L114,186 L128,196 L114,206 H132 L140,218 H70 L78,206 H96 L82,196 L96,186 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <polygon
          points="48,218 162,218 172,238 38,238"
          fill="#5e381e"
          stroke="#1c0f06"
          strokeWidth="1.5"
        />
        <rect
          x="30"
          y="238"
          width="150"
          height="30"
          rx="2"
          fill={`url(#${woodId})`}
          stroke="#190c05"
          strokeWidth="1.6"
        />
        <rect
          x="16"
          y="268"
          width="178"
          height="36"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.8"
        />
        <rect
          x="26"
          y="275"
          width="158"
          height="22"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.1"
        />
        <text
          x="105"
          y="290"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {shortEvt.slice(0, 15)}
        </text>
      </svg>
    )
  }

  // =========================================================================
  // FULL-SIZED DENTISTRY TROPHIES (V1 STUDIO-LIT GLOSSY PORCELAIN!)
  // =========================================================================

  // 16) TOWERING CROWNED MOLAR HEIRLOOM (V1 EXACT CRAFT!)
  if (arch === 'crowned-molar') {
    return (
      <svg viewBox="0 0 210 310" width="166" height="246" aria-hidden="true">
        {sharedDefs}
        <path
          d="M72,38 L78,16 L94,28 L105,8 L116,28 L132,16 L138,38 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.8"
        />
        <circle cx="105" cy="8" r="4.5" fill="#fef9c3" stroke={m.deep} strokeWidth="1" />
        <circle cx="78" cy="16" r="3.2" fill="#10b981" />
        <circle cx="132" cy="16" r="3.2" fill="#10b981" />
        <path
          d="M54,132 C26,112 24,66 56,46"
          fill="none"
          stroke="#10b981"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M156,132 C184,112 186,66 154,46"
          fill="none"
          stroke="#10b981"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M62,92 C50,58 64,34 88,42 C96,45 114,45 122,42 C146,34 160,58 148,92 C140,118 131,148 120,148 C112,148 110,122 105,122 C100,122 98,148 90,148 C79,148 70,118 62,92 Z"
          fill={`url(#${toothId})`}
          stroke={m.deep}
          strokeWidth="2.8"
        />
        <path
          d="M69,56 Q80,44 91,52"
          stroke="#ffffff"
          strokeWidth="5"
          strokeLinecap="round"
          fill="none"
          opacity="0.92"
        />
        <rect
          x="66"
          y="148"
          width="78"
          height="12"
          rx="4"
          fill="#047857"
          stroke="#6ee7b7"
          strokeWidth="1.5"
        />
        <path
          d="M88,160 H122 L114,186 L128,196 L114,206 H132 L140,218 H70 L78,206 H96 L82,196 L96,186 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <polygon
          points="48,218 162,218 172,238 38,238"
          fill="#5e381e"
          stroke="#1c0f06"
          strokeWidth="1.5"
        />
        <rect
          x="30"
          y="238"
          width="150"
          height="30"
          rx="2"
          fill={`url(#${woodId})`}
          stroke="#190c05"
          strokeWidth="1.6"
        />
        <rect
          x="36"
          y="244"
          width="138"
          height="18"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <rect
          x="16"
          y="268"
          width="178"
          height="36"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.8"
        />
        <rect
          x="26"
          y="275"
          width="158"
          height="22"
          rx="2"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1.1"
        />
        <text
          x="105"
          y="290"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {`${shortEvt.slice(0, 12)} · ${dentRateShort}`}
        </text>
      </svg>
    )
  }

  // 17) ORNATE ENAMEL-COLLAR MOLAR CHALICE (MAJOR)
  if (arch === 'ornate-molar-chalice') {
    return (
      <svg viewBox="0 0 156 226" width="138" height="200" aria-hidden="true">
        {sharedDefs}
        {/* Sculpted metallic laurel side arms cradling the porcelain molar */}
        <path
          d="M42,102 C22,86 22,52 44,38"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="4.8"
          strokeLinecap="round"
        />
        <path
          d="M114,102 C134,86 134,52 112,38"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="4.8"
          strokeLinecap="round"
        />
        <path
          d="M46,72 C36,44 48,24 68,30 C74,32 82,32 88,30 C108,24 120,44 110,72 C104,92 98,116 89,116 C83,116 82,96 78,96 C74,96 73,116 67,116 C58,116 52,92 46,72 Z"
          fill={`url(#${toothId})`}
          stroke={m.deep}
          strokeWidth="2.3"
        />
        <path
          d="M52,44 Q62,34 71,40"
          stroke="#ffffff"
          strokeWidth="4.2"
          strokeLinecap="round"
          fill="none"
          opacity="0.9"
        />
        <path
          d="M95,46 C100,62 96,86 90,104"
          stroke={m.dark}
          strokeOpacity="0.16"
          strokeWidth="4"
          strokeLinecap="round"
          fill="none"
        />
        {/* Turned dark racing-green enamel & brass collar */}
        <ellipse
          cx="78"
          cy="118"
          rx="30"
          ry="7"
          fill="#10372b"
          stroke={`url(#${plateId})`}
          strokeWidth="1.6"
        />
        <path
          d="M64,124 H92 L86,156 H100 L106,168 H50 L56,156 H70 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <rect
          x="24"
          y="168"
          width="108"
          height="48"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.6"
        />
        <rect
          x="36"
          y="180"
          width="84"
          height="24"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="78"
          y="195"
          textAnchor="middle"
          fontSize="8"
          fontFamily="monospace"
          fontWeight="800"
          fill="#3b1605"
        >
          {`CLEAN · ${dentRateShort}`}
        </text>
      </svg>
    )
  }

  // 18) GLAZED PORCELAIN MOLAR ON TURNED WALNUT (MEDIUM)
  if (arch === 'porcelain-molar') {
    return (
      <svg viewBox="0 0 132 176" width="122" height="162" aria-hidden="true">
        {sharedDefs}
        <path
          d="M40,62 C32,38 42,22 58,27 C63,29 69,29 74,27 C90,22 100,38 92,62 C87,78 82,98 75,98 C70,98 69,82 66,82 C63,82 62,98 57,98 C50,98 45,78 40,62 Z"
          fill={`url(#${toothId})`}
          stroke={m.deep}
          strokeWidth="2.1"
        />
        <path
          d="M46,38 Q54,30 62,36"
          stroke="#ffffff"
          strokeWidth="3.6"
          strokeLinecap="round"
          fill="none"
          opacity="0.92"
        />
        <path
          d="M82,42 C85,56 82,74 77,90"
          stroke={m.dark}
          strokeOpacity="0.16"
          strokeWidth="3.2"
          strokeLinecap="round"
          fill="none"
        />
        {/* Muted hunter-green felt cushion & brushed brass ferrule */}
        <rect
          x="44"
          y="98"
          width="44"
          height="10"
          rx="2.5"
          fill="#11382c"
          stroke="#2d6a54"
          strokeWidth="1.1"
        />
        <rect
          x="36"
          y="108"
          width="60"
          height="8"
          rx="2"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.1"
        />
        <rect
          x="22"
          y="116"
          width="88"
          height="50"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.6"
        />
        <rect
          x="34"
          y="129"
          width="64"
          height="24"
          rx="1.5"
          fill={`url(#${oldBrassId})`}
          stroke="#3b260b"
          strokeWidth="1"
        />
        <text
          x="66"
          y="144"
          textAnchor="middle"
          fontSize="7.8"
          fontFamily="monospace"
          fontWeight="800"
          fill="#261505"
        >
          {dentRateShort}
        </text>
      </svg>
    )
  }

  // 19) LITTLE LEAGUE "GOOD BRUSH" MINI TOOTH TROPHY (V1 EXACT CRAFT!)
  if (arch === 'mini-tooth') {
    return (
      <svg viewBox="0 0 100 124" width="88" height="110" aria-hidden="true">
        {sharedDefs}
        <path
          d="M38,34 C32,22 37,12 46,15 C49,16 51,16 54,15 C63,12 68,22 62,34 C59,42 57,50 53,50 C51,50 51,42 50,42 C49,42 49,50 47,50 C43,50 41,42 38,34 Z"
          fill={`url(#${toothId})`}
          stroke={m.deep}
          strokeWidth="1.7"
        />
        <circle cx="43" cy="21" r="2.2" fill="#ffffff" />
        <rect
          x="44"
          y="51"
          width="12"
          height="24"
          rx="1.5"
          fill="#059669"
          stroke="#064e3b"
          strokeWidth="1"
        />
        <rect x="36" y="74" width="28" height="5" rx="1.5" fill={`url(#${mId})`} />
        <rect
          x="22"
          y="79"
          width="56"
          height="36"
          rx="2.5"
          fill={`url(#${marbleId})`}
          stroke="#57534e"
          strokeWidth="1.2"
        />
        <path d="M26,88 Q42,94 52,85" stroke="#a8a29e" strokeWidth="1" fill="none" opacity="0.55" />
        <rect
          x="30"
          y="89"
          width="40"
          height="16"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="0.8"
        />
        <line x1="36" y1="95" x2="64" y2="95" stroke="#451a03" strokeWidth="1.3" />
        <line x1="40" y1="100" x2="60" y2="100" stroke="#451a03" strokeWidth="1.1" />
      </svg>
    )
  }

  // =========================================================================
  // SMALL SHOP PODIUM TROPHIES (V1 EXACT CRAFT!)
  // =========================================================================

  // 20) LITTLE LEAGUE FLUTED COLUMN CUP (VEINED MARBLE + CROOKED BRASS STICKER!)
  if (arch === 'little-league') {
    return (
      <svg viewBox="0 0 100 132" width="90" height="118" aria-hidden="true">
        {sharedDefs}
        <path
          d="M36,16 H64 L59,36 C57,42 43,42 41,36 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.2"
        />
        <path
          d="M36,20 C29,20 29,32 38,32"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M64,20 C71,20 71,32 62,32"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <ellipse cx="50" cy="16" rx="14" ry="3" fill={m.hi} stroke={m.deep} strokeWidth="1" />
        {/* Fluted hollow plastic-foil column */}
        <rect
          x="42"
          y="44"
          width="16"
          height="40"
          rx="1"
          fill={`url(#${colId})`}
          stroke="#18181b"
          strokeWidth="1"
        />
        <line x1="46" y1="45" x2="46" y2="83" stroke="#ffffff" strokeWidth="1" opacity="0.45" />
        <line x1="50" y1="45" x2="50" y2="83" stroke="#000000" strokeWidth="1" opacity="0.45" />
        <line x1="54" y1="45" x2="54" y2="83" stroke="#ffffff" strokeWidth="0.9" opacity="0.35" />
        <rect x="36" y="41" width="28" height="4.5" rx="1" fill={`url(#${mId})`} />
        <rect x="34" y="83" width="32" height="5" rx="1.5" fill={`url(#${mId})`} />
        {/* Faux-marble square trophy-shop block with marble veining */}
        <rect
          x="20"
          y="88"
          width="60"
          height="36"
          rx="2"
          fill={`url(#${baseId})`}
          stroke={base.stroke}
          strokeWidth="1.2"
        />
        <path
          d="M24,96 Q40,104 52,94 M56,114 Q68,108 76,118"
          stroke="#a8a29e"
          strokeWidth="1"
          fill="none"
          opacity="0.45"
        />
        {/* Slightly crooked brass trophy-shop sticker! */}
        <g transform="rotate(-1.4 50 106)">
          <rect
            x="29"
            y="98"
            width="42"
            height="16"
            rx="1"
            fill={`url(#${plateId})`}
            stroke="#451a03"
            strokeWidth="0.8"
          />
          <line
            x1="35"
            y1="104"
            x2="65"
            y2="104"
            stroke="#451a03"
            strokeWidth="1.3"
            opacity="0.8"
          />
          <line
            x1="39"
            y1="109"
            x2="61"
            y2="109"
            stroke="#451a03"
            strokeWidth="1.1"
            opacity="0.65"
          />
        </g>
      </svg>
    )
  }

  // 21) CAST-RESIN ENGINE PISTON TROPHY (V1 EXACT CRAFT!)
  if (arch === 'resin-piston') {
    return (
      <svg viewBox="0 0 120 158" width="108" height="142" aria-hidden="true">
        {sharedDefs}
        <rect
          x="34"
          y="18"
          width="52"
          height="44"
          rx="5"
          fill={`url(#${pewterId})`}
          stroke="#1f2937"
          strokeWidth="1.6"
        />
        <line x1="35" y1="27" x2="85" y2="27" stroke="#111827" strokeWidth="2.4" />
        <line x1="35" y1="33" x2="85" y2="33" stroke="#111827" strokeWidth="2.4" />
        <line x1="35" y1="39" x2="85" y2="39" stroke="#111827" strokeWidth="2" />
        <circle cx="60" cy="50" r="8" fill="#1e293b" stroke="#9ca3af" strokeWidth="1.6" />
        <circle cx="60" cy="50" r="4" fill="#090d16" />
        <path
          d="M52,58 L68,58 L74,104 L46,104 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.5"
        />
        <rect x="56" y="66" width="8" height="30" rx="3" fill={m.dark} opacity="0.4" />
        <circle
          cx="60"
          cy="106"
          r="14"
          fill={`url(#${pewterId})`}
          stroke="#1f2937"
          strokeWidth="1.5"
        />
        <circle cx="60" cy="106" r="6" fill="#111827" />
        <rect
          x="20"
          y="118"
          width="80"
          height="34"
          rx="3"
          fill="#18181b"
          stroke="#3f3f46"
          strokeWidth="1.4"
        />
        <rect
          x="30"
          y="126"
          width="60"
          height="18"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="0.9"
        />
        <line x1="38" y1="133" x2="82" y2="133" stroke="#451a03" strokeWidth="1.6" opacity="0.8" />
        <line x1="44" y1="139" x2="76" y2="139" stroke="#451a03" strokeWidth="1.2" opacity="0.65" />
      </svg>
    )
  }

  // 22) VINTAGE DRILLED 3-SPOKE WOOD-RIM STEERING WHEEL TROPHY
  if (arch === 'steering-wheel') {
    return (
      <svg viewBox="0 0 118 152" width="106" height="136" aria-hidden="true">
        {sharedDefs}
        {/* Brushed aluminum 3-spoke core with drilled lightening holes */}
        <path
          d="M32,52 H86 L82,58 H36 Z M54,54 H64 L62,82 H56 Z"
          fill={`url(#${pewterId})`}
          stroke="#1f2937"
          strokeWidth="1.2"
        />
        {/* Turned wood-veneer steering wheel rim with metallic rivet highlight */}
        <circle cx="59" cy="52" r="29" fill="none" stroke="#1b0e06" strokeWidth="10.5" />
        <circle cx="59" cy="52" r="29" fill="none" stroke={`url(#${woodId})`} strokeWidth="7.5" />
        <path
          d="M36,34 A29,29 0 0,1 82,34"
          fill="none"
          stroke="#b07d52"
          strokeOpacity="0.45"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        {/* Drilled spoke lightening holes */}
        <circle cx="43" cy="54" r="2.2" fill="#111318" />
        <circle cx="75" cy="54" r="2.2" fill="#111318" />
        <circle cx="59" cy="69" r="2.2" fill="#111318" />
        {/* Center machined horn boss with metallic crest */}
        <circle cx="59" cy="52" r="9.5" fill="#18181b" stroke={`url(#${mId})`} strokeWidth="2" />
        <circle cx="59" cy="52" r="4" fill={`url(#${mId})`} />
        {/* Turned metallic riser column */}
        <path
          d="M52,82 H66 L69,108 H49 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.3"
        />
        <rect x="44" y="105" width="30" height="5" rx="1.5" fill={`url(#${mId})`} />
        {/* Heavy dark lacquered shop plinth */}
        <rect
          x="20"
          y="110"
          width="78"
          height="34"
          rx="2.5"
          fill="#18181b"
          stroke="#3f3f46"
          strokeWidth="1.4"
        />
        <rect
          x="30"
          y="119"
          width="58"
          height="16"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="0.9"
        />
        <line x1="38" y1="125" x2="80" y2="125" stroke="#451a03" strokeWidth="1.4" opacity="0.8" />
        <line x1="44" y1="130" x2="74" y2="130" stroke="#451a03" strokeWidth="1.1" opacity="0.65" />
      </svg>
    )
  }

  // 23) CLASSIC CAST-METAL MOTORSPORT CUP ON FLUTED MARBLE RISER
  if (arch === 'mini-flag-cup') {
    return (
      <svg viewBox="0 0 112 148" width="98" height="130" aria-hidden="true">
        {sharedDefs}
        {/* Sculpted metallic laurel wreath & miniature chalice topper */}
        <path
          d="M36,44 C24,34 26,18 40,14 M76,44 C88,34 86,18 72,14"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <path
          d="M40,18 H72 L67,42 C65,50 47,50 45,42 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.3"
        />
        <ellipse cx="56" cy="18" rx="16" ry="3.2" fill={m.hi} stroke={m.deep} strokeWidth="1" />
        <path
          d="M46,24 L49,40"
          stroke="#ffffff"
          strokeOpacity="0.48"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        {/* Turned collar + fluted metallic foil column */}
        <rect x="42" y="49" width="28" height="5" rx="1.2" fill={`url(#${mId})`} />
        <rect
          x="48"
          y="54"
          width="16"
          height="46"
          rx="1"
          fill={`url(#${colId})`}
          stroke="#18181b"
          strokeWidth="1"
        />
        <line x1="52" y1="55" x2="52" y2="99" stroke="#ffffff" strokeWidth="1" opacity="0.38" />
        <line x1="56" y1="55" x2="56" y2="99" stroke="#090d16" strokeWidth="1" opacity="0.38" />
        <line x1="60" y1="55" x2="60" y2="99" stroke="#ffffff" strokeWidth="0.9" opacity="0.3" />
        <rect x="40" y="99" width="32" height="5.5" rx="1.5" fill={`url(#${mId})`} />
        {/* Veined white marble trophy-shop base with crooked brass sticker */}
        <rect
          x="22"
          y="104"
          width="68"
          height="36"
          rx="2"
          fill={`url(#${marbleId})`}
          stroke="#57534e"
          strokeWidth="1.2"
        />
        <path
          d="M26,112 Q44,120 58,110 M62,130 Q74,124 86,134"
          stroke="#a8a29e"
          strokeWidth="1"
          fill="none"
          opacity="0.6"
        />
        <g transform="rotate(1.1 56 122)">
          <rect
            x="31"
            y="114"
            width="50"
            height="16"
            rx="1"
            fill={`url(#${plateId})`}
            stroke="#451a03"
            strokeWidth="0.8"
          />
          <line
            x1="38"
            y1="120"
            x2="74"
            y2="120"
            stroke="#451a03"
            strokeWidth="1.3"
            opacity="0.8"
          />
          <line
            x1="43"
            y1="125"
            x2="69"
            y2="125"
            stroke="#451a03"
            strokeWidth="1.1"
            opacity="0.65"
          />
        </g>
      </svg>
    )
  }

  // =========================================================================
  // MEDIUM CLUB & VINTAGE TROPHIES (V1 EXACT CRAFT!)
  // =========================================================================

  // 24) VINTAGE TARNISHED PEWTER LOVING CUP (V1 EXACT CRAFT!)
  if (arch === 'pewter-loving-cup') {
    return (
      <svg viewBox="0 0 140 188" width="126" height="170" aria-hidden="true">
        {sharedDefs}
        <path
          d="M40,34 C18,36 18,74 44,80"
          fill="none"
          stroke={`url(#${pewterId})`}
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M100,34 C122,36 122,74 96,80"
          fill="none"
          stroke={`url(#${pewterId})`}
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M36,28 H104 L96,76 C92,94 80,102 70,102 C60,102 48,94 44,76 Z"
          fill={`url(#${pewterId})`}
          stroke="#1f2329"
          strokeWidth="1.6"
        />
        <ellipse
          cx="70"
          cy="28"
          rx="34"
          ry="5.5"
          fill="#cbd5e1"
          stroke="#475569"
          strokeWidth="1.2"
        />
        <rect x="42" y="52" width="56" height="8" fill="#272a30" opacity="0.32" />
        <ellipse cx="83" cy="68" rx="6" ry="4" fill="#1e2024" opacity="0.22" />
        <text
          x="70"
          y="74"
          textAnchor="middle"
          fontSize="11"
          fontFamily="serif"
          fontWeight="800"
          fill="#1f242c"
          opacity="0.72"
        >
          {year}
        </text>
        <path
          d="M60,102 H80 L76,120 H88 L92,130 H48 L52,120 H64 Z"
          fill={`url(#${pewterId})`}
          stroke="#1f2329"
          strokeWidth="1.2"
        />
        <rect
          x="26"
          y="130"
          width="88"
          height="48"
          rx="3"
          fill="#231710"
          stroke="#110a06"
          strokeWidth="1.6"
        />
        <rect
          x="38"
          y="140"
          width="64"
          height="26"
          rx="1.5"
          fill={`url(#${oldBrassId})`}
          stroke="#2b1e0a"
          strokeWidth="1"
        />
        <line x1="46" y1="150" x2="94" y2="150" stroke="#2b1e0a" strokeWidth="1.7" opacity="0.75" />
        <line x1="52" y1="158" x2="88" y2="158" stroke="#2b1e0a" strokeWidth="1.3" opacity="0.65" />
      </svg>
    )
  }

  // 25) TRADITIONAL TURNED WOOD-SPINDLE COLUMN TROPHY (V1 EXACT CRAFT!)
  if (arch === 'wood-column-chalice') {
    return (
      <svg viewBox="0 0 140 206" width="126" height="186" aria-hidden="true">
        {sharedDefs}
        <path
          d="M48,18 H92 L86,52 C83,64 57,64 54,52 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.4"
        />
        <path
          d="M48,24 C34,26 34,48 50,52"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="3.8"
          strokeLinecap="round"
        />
        <path
          d="M92,24 C106,26 106,48 90,52"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="3.8"
          strokeLinecap="round"
        />
        <rect x="52" y="64" width="36" height="7" rx="2" fill={`url(#${mId})`} />
        <path
          d="M58,71 H82 C86,92 80,104 84,122 C86,134 80,144 82,154 H58 C60,144 54,134 56,122 C60,104 54,92 58,71 Z"
          fill={`url(#${woodId})`}
          stroke="#1b0e06"
          strokeWidth="1.5"
        />
        <circle cx="30" cy="144" r="7" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1" />
        <circle cx="110" cy="144" r="7" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1" />
        <rect
          x="18"
          y="152"
          width="104"
          height="46"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#1a0d05"
          strokeWidth="1.6"
        />
        <rect
          x="30"
          y="162"
          width="80"
          height="26"
          rx="1.5"
          fill={`url(#${oldBrassId})`}
          stroke="#3b260b"
          strokeWidth="1"
        />
        <line x1="40" y1="171" x2="100" y2="171" stroke="#3b260b" strokeWidth="1.8" opacity="0.8" />
        <line x1="48" y1="179" x2="92" y2="179" stroke="#3b260b" strokeWidth="1.3" opacity="0.65" />
      </svg>
    )
  }

  // 26) CLASSIC MOTORSPORT CLUB DECANTER / PITCHER TROPHY
  if (arch === 'club-decanter') {
    return (
      <svg viewBox="0 0 138 194" width="124" height="174" aria-hidden="true">
        {sharedDefs}
        <path
          d="M84,48 C110,50 112,92 84,96"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M52,32 H80 L84,56 C96,74 92,102 68,106 C44,102 40,74 52,56 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.6"
        />
        <path
          d="M56,42 L52,92"
          stroke="#ffffff"
          strokeOpacity="0.45"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle cx="66" cy="24" r="6" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.2" />
        <path
          d="M56,106 H78 L74,132 H86 L90,140 H44 L48,132 H60 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.3"
        />
        <rect
          x="24"
          y="140"
          width="88"
          height="44"
          rx="3"
          fill={`url(#${woodId})`}
          stroke="#140a04"
          strokeWidth="1.6"
        />
        <rect
          x="36"
          y="150"
          width="64"
          height="24"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <line x1="44" y1="159" x2="92" y2="159" stroke="#451a03" strokeWidth="1.6" opacity="0.8" />
        <line x1="50" y1="166" x2="86" y2="166" stroke="#451a03" strokeWidth="1.2" opacity="0.65" />
      </svg>
    )
  }

  // =========================================================================
  // MAJOR MOTORSPORT ART TROPHIES
  // =========================================================================

  // 27) TALL RAC FLUTED CHAMPIONSHIP CHALICE
  if (arch === 'rac-fluted-cup') {
    return (
      <svg viewBox="0 0 156 242" width="138" height="214" aria-hidden="true">
        {sharedDefs}
        <path
          d="M48,44 C18,42 18,98 52,102"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          d="M108,44 C138,42 138,98 104,102"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          d="M44,30 H112 L100,126 C96,138 60,138 56,126 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.8"
        />
        <ellipse cx="78" cy="30" rx="34" ry="5.5" fill={m.hi} stroke={m.deep} strokeWidth="1.3" />
        <line
          x1="60"
          y1="38"
          x2="64"
          y2="124"
          stroke="#ffffff"
          strokeOpacity="0.45"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <line
          x1="78"
          y1="38"
          x2="78"
          y2="128"
          stroke="#ffffff"
          strokeOpacity="0.32"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <line
          x1="94"
          y1="38"
          x2="90"
          y2="124"
          stroke={m.dark}
          strokeOpacity="0.35"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M64,136 H92 L86,174 H102 L108,186 H48 L54,174 H70 Z"
          fill={`url(#${mId})`}
          stroke={m.dark}
          strokeWidth="1.4"
        />
        <rect
          x="26"
          y="186"
          width="104"
          height="44"
          rx="3"
          fill="#14161c"
          stroke="#475569"
          strokeWidth="1.6"
        />
        <rect
          x="38"
          y="196"
          width="80"
          height="24"
          rx="1.5"
          fill={`url(#${plateId})`}
          stroke="#451a03"
          strokeWidth="1"
        />
        <text
          x="78"
          y="211"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="serif"
          fontWeight="900"
          fill="#3b1605"
        >
          {shortEvt.slice(0, 12)}
        </text>
      </svg>
    )
  }

  // 28) FACETED SMOKED-CRYSTAL OBELISK
  return (
    <svg viewBox="0 0 148 238" width="132" height="212" aria-hidden="true">
      {sharedDefs}
      <polygon
        points="44,178 60,26 74,12 88,26 104,178"
        fill={`url(#${glassId})`}
        stroke="#bae6fd"
        strokeOpacity="0.7"
        strokeWidth="1.6"
      />
      <polygon points="74,12 88,26 104,178 74,178" fill="rgba(15, 23, 42, 0.35)" />
      <line
        x1="74"
        y1="12"
        x2="74"
        y2="178"
        stroke="#ffffff"
        strokeOpacity="0.52"
        strokeWidth="1.4"
      />
      <circle cx="74" cy="102" r="19" fill={`url(#${mId})`} stroke={m.dark} strokeWidth="1.6" />
      <text
        x="74"
        y="107"
        textAnchor="middle"
        fontSize="11"
        fontFamily="serif"
        fontWeight="900"
        fill="#241506"
      >
        {finishLabel}
      </text>
      <rect
        x="30"
        y="178"
        width="88"
        height="12"
        rx="1.5"
        fill={`url(#${pewterId})`}
        stroke="#1e293b"
        strokeWidth="1.2"
      />
      <rect
        x="20"
        y="190"
        width="108"
        height="38"
        rx="3"
        fill="#12141a"
        stroke="#475569"
        strokeWidth="1.5"
      />
      <rect
        x="34"
        y="199"
        width="80"
        height="20"
        rx="1.5"
        fill={`url(#${plateId})`}
        stroke="#451a03"
        strokeWidth="1"
      />
      <text
        x="74"
        y="212"
        textAnchor="middle"
        fontSize="8"
        fontFamily="monospace"
        fontWeight="800"
        fill="#3b1605"
      >
        {shortEvt.slice(0, 12)}
      </text>
    </svg>
  )
}

const ClubhouseTrophyArtwork = memo(ClubhouseTrophyArtworkInner)
export default ClubhouseTrophyArtwork
