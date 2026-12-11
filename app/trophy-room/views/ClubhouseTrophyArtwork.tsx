'use client'

import { useId } from 'react'
import { formatIncidentsPerHour, type TrophyTier } from '@/lib/trophy-utils'
import type { ClubhouseWallEntry } from './clubhouseTrophyCatalog'

const METAL_PALETTE: Record<TrophyTier, { hi: string; mid: string; lo: string; label: string }> = {
  GOLD: { hi: '#fff6c2', mid: '#f5b82e', lo: '#966109', label: 'GOLD' },
  SILVER: { hi: '#ffffff', mid: '#cbd5e1', lo: '#64748b', label: 'SILVER' },
  BRONZE: { hi: '#ffd4ae', mid: '#cd7c3e', lo: '#6b3410', label: 'BRONZE' },
}

export function CompanionDentistryTooth({ tier }: { tier: TrophyTier }) {
  const uid = useId().replace(/:/g, '')
  const m = METAL_PALETTE[tier]
  const gradId = `comp-${uid}`

  return (
    <svg width="42" height="54" viewBox="0 0 42 54" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={m.hi} />
          <stop offset="55%" stopColor={m.mid} />
          <stop offset="100%" stopColor={m.lo} />
        </linearGradient>
      </defs>
      <rect
        x="6"
        y="40"
        width="30"
        height="11"
        rx="2"
        fill="#064e3b"
        stroke="#34d399"
        strokeWidth="0.9"
      />
      <rect x="10" y="44" width="22" height="4" rx="1" fill={`url(#${gradId})`} />
      <path
        d="M13,18 C13,11 19,11 21,14 C23,11 29,11 29,18 C29,24 27,27 26,34 C25,38 23,38 22,32 L21,29 L20,32 C19,38 17,38 16,34 C15,27 13,24 13,18 Z"
        fill="#faf8f0"
        stroke={m.mid}
        strokeWidth="1.3"
      />
      <path
        d="M15,12 L17,6 L21,10 L25,6 L27,12 Z"
        fill={`url(#${gradId})`}
        stroke={m.lo}
        strokeWidth="0.6"
      />
    </svg>
  )
}

export default function ClubhouseTrophyArtwork({ entry }: { entry: ClubhouseWallEntry }) {
  const uid = useId().replace(/:/g, '')
  const { item, visual } = entry
  const m = METAL_PALETTE[visual.tier]
  const col = visual.colVar
  const base = visual.baseVar
  const year = String(item.startTime.getUTCFullYear())
  const shortEvt = item.eventName
    .replace(/\s*\(20\d\d\)/, '')
    .slice(0, 18)
    .toUpperCase()
  const finishLabel = item.podium ? `P${item.podium.finishPositionInClass}` : m.label
  const dentRateShort = item.dentistry
    ? formatIncidentsPerHour(item.dentistry.award.incidentsPerHour)
    : m.label

  const mId = `m-${uid}`
  const wId = `w-${uid}`
  const cId = `c-${uid}`
  const bId = `b-${uid}`
  const glId = `gl-${uid}`
  const crId = `cr-${uid}`

  const defs = (
    <defs>
      <linearGradient id={mId} x1="0" y1="0" x2="1" y2="0.6">
        <stop offset="0%" stopColor={m.lo} />
        <stop offset="28%" stopColor={m.hi} />
        <stop offset="60%" stopColor={m.mid} />
        <stop offset="100%" stopColor={m.lo} />
      </linearGradient>
      <linearGradient id={wId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={base.fill1} />
        <stop offset="100%" stopColor={base.fill2} />
      </linearGradient>
      <linearGradient id={cId} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor={col.lo} />
        <stop offset="35%" stopColor={col.hi} />
        <stop offset="70%" stopColor={col.mid} />
        <stop offset="100%" stopColor={col.lo} />
      </linearGradient>
      <linearGradient id={bId} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#8c621b" />
        <stop offset="50%" stopColor="#f8df90" />
        <stop offset="100%" stopColor="#7c5210" />
      </linearGradient>
      <linearGradient id={glId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="rgba(186,230,253,0.34)" />
        <stop offset="50%" stopColor="rgba(30,58,95,0.45)" />
        <stop offset="100%" stopColor="rgba(15,23,42,0.72)" />
      </linearGradient>
      <linearGradient id={crId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="rgba(224,242,254,0.8)" />
        <stop offset="45%" stopColor="rgba(56,189,248,0.28)" />
        <stop offset="100%" stopColor="rgba(15,23,42,0.82)" />
      </linearGradient>
    </defs>
  )

  const arch = visual.archetype

  // ============== WALL-MOUNTED PLAQUES ==============
  if (
    arch === 'vintage-brass-wall' ||
    arch === 'walnut-wall-plaque' ||
    arch === 'mini-shop-plaque' ||
    arch === 'walnut-dent-wall' ||
    arch === 'mini-dent-plaque'
  ) {
    const isSmall = arch === 'mini-shop-plaque' || arch === 'mini-dent-plaque'
    const isDent = arch === 'walnut-dent-wall' || arch === 'mini-dent-plaque'
    const isVin = arch === 'vintage-brass-wall'
    const w = isSmall ? 128 : 162
    const h = isSmall ? 96 : 114

    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        {defs}
        <rect
          x="6"
          y="6"
          width={w - 12}
          height={h - 12}
          rx="6"
          fill={isVin ? '#3f1e14' : '#523018'}
          stroke="#1f1108"
          strokeWidth="2"
        />
        <rect
          x="12"
          y="12"
          width={w - 24}
          height={h - 24}
          rx="3"
          fill={isVin ? '#2c150e' : '#3a210f'}
          stroke="#7c5230"
          strokeWidth="1"
        />
        {isDent ? (
          <>
            <circle cx={w / 2} cy="34" r="15" fill="#064e3b" stroke={m.mid} strokeWidth="1.5" />
            <path
              d={`M${w / 2 - 6},31 C${w / 2 - 6},25 ${w / 2 - 1},25 ${w / 2},28 C${w / 2 + 1},25 ${w / 2 + 6},25 ${w / 2 + 6},31 C${w / 2 + 6},36 ${w / 2 + 4},38 ${w / 2 + 3},43 L${w / 2},39 L${w / 2 - 3},43 C${w / 2 - 4},38 ${w / 2 - 6},36 ${w / 2 - 6},31 Z`}
              fill="#faf8f0"
            />
            <rect x="22" y={h - 44} width={w - 44} height="24" rx="2" fill={`url(#${bId})`} />
            <text
              x={w / 2}
              y={h - 33}
              textAnchor="middle"
              fontSize="7"
              fontFamily="monospace"
              fontWeight="bold"
              fill="#1c1408"
            >
              {shortEvt.slice(0, 14)}
            </text>
            <text
              x={w / 2}
              y={h - 24}
              textAnchor="middle"
              fontSize="6.2"
              fontFamily="monospace"
              fill="#2e210e"
            >
              {`CLEAN · ${dentRateShort}`}
            </text>
          </>
        ) : (
          <>
            <rect
              x="20"
              y="20"
              width={w - 40}
              height={h - 40}
              rx="2"
              fill={isVin ? '#8a7243' : '#18191e'}
              stroke={`url(#${bId})`}
              strokeWidth="1.6"
            />
            <circle
              cx={w / 2}
              cy="35"
              r="9"
              fill={`url(#${mId})`}
              stroke="#291a08"
              strokeWidth="1"
            />
            <text
              x={w / 2}
              y="58"
              textAnchor="middle"
              fontSize="7.2"
              fontFamily="monospace"
              fontWeight="bold"
              fill={isVin ? '#1e160a' : '#f3d78a'}
            >
              {shortEvt.slice(0, 15)}
            </text>
            <text
              x={w / 2}
              y="71"
              textAnchor="middle"
              fontSize="6.5"
              fontFamily="monospace"
              fill={isVin ? '#2d2211' : '#d6d3d1'}
            >
              {`${finishLabel} · ${year} · ${m.label}`}
            </text>
          </>
        )}
        <circle cx="18" cy="18" r="2" fill="#d4af37" />
        <circle cx={w - 18} cy="18" r="2" fill="#d4af37" />
        <circle cx="18" cy={h - 18} r="2" fill="#d4af37" />
        <circle cx={w - 18} cy={h - 18} r="2" fill="#d4af37" />
      </svg>
    )
  }

  if (arch === 'brass-shield-wall') {
    return (
      <svg width="140" height="128" viewBox="0 0 140 128" aria-hidden="true">
        {defs}
        <path
          d="M22,12 L118,12 L118,70 C118,98 70,118 70,118 C70,118 22,98 22,70 Z"
          fill="#3b2312"
          stroke="#1a0e06"
          strokeWidth="2.5"
        />
        <path
          d="M31,20 L109,20 L109,68 C109,90 70,107 70,107 C70,107 31,90 31,68 Z"
          fill={`url(#${mId})`}
          stroke="#422a09"
          strokeWidth="1.4"
        />
        <path
          d="M40,28 L100,28 L100,66 C100,82 70,96 70,96 C70,96 40,82 40,66 Z"
          fill="rgba(18,14,10,0.28)"
        />
        <text
          x="70"
          y="54"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#18120a"
        >
          {finishLabel}
        </text>
        <text
          x="70"
          y="68"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#23190c"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <text x="70" y="80" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#23190c">
          {year}
        </text>
      </svg>
    )
  }

  if (arch === 'acrylic-dent-wall' || arch === 'acrylic-podium-wall') {
    const isDent = arch === 'acrylic-dent-wall'
    return (
      <svg width="166" height="114" viewBox="0 0 166 114" aria-hidden="true">
        {defs}
        <rect
          x="8"
          y="8"
          width="150"
          height="98"
          rx="9"
          fill={`url(#${glId})`}
          stroke="rgba(186,230,253,0.55)"
          strokeWidth="1.5"
        />
        <path d="M12,14 L154,14 L132,36 L12,26 Z" fill="rgba(255,255,255,0.12)" />
        <circle cx="19" cy="19" r="3.6" fill="#e2e8f0" stroke="#475569" />
        <circle cx="147" cy="19" r="3.6" fill="#e2e8f0" stroke="#475569" />
        <circle cx="19" cy="95" r="3.6" fill="#e2e8f0" stroke="#475569" />
        <circle cx="147" cy="95" r="3.6" fill="#e2e8f0" stroke="#475569" />
        {isDent ? (
          <path
            d="M36,42 C36,33 44,33 46,37 C48,33 56,33 56,42 C56,49 53,53 52,61 L46,55 L40,61 C39,53 36,49 36,42 Z"
            fill="none"
            stroke="#6ee7b7"
            strokeWidth="2"
          />
        ) : (
          <path
            d="M36,36 L56,36 L53,53 L46,58 L39,53 Z"
            fill={`url(#${mId})`}
            stroke="#e2e8f0"
            strokeWidth="1"
          />
        )}
        <text
          x="104"
          y="42"
          textAnchor="middle"
          fontSize="6.8"
          fontFamily="monospace"
          fontWeight="bold"
          fill={isDent ? '#6ee7b7' : '#bae6fd'}
        >
          {isDent ? 'CLEAN DRIVE' : 'MAJOR PODIUM'}
        </text>
        <text
          x="104"
          y="57"
          textAnchor="middle"
          fontSize="7.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#f8fafc"
        >
          {shortEvt.slice(0, 13)}
        </text>
        <text
          x="104"
          y="72"
          textAnchor="middle"
          fontSize="6.5"
          fontFamily="monospace"
          fill="#cbd5e1"
        >
          {isDent ? dentRateShort : `${finishLabel} · ${m.label}`}
        </text>
      </svg>
    )
  }

  // ============== LAYER 1 BESPOKE CROWN JEWELS ==============
  if (arch === 'daytona-24') {
    return (
      <svg width="194" height="232" viewBox="0 0 194 232" aria-hidden="true">
        {defs}
        <polygon
          points="20,214 146,214 152,226 14,226"
          fill="#2b1709"
          stroke="#5c381a"
          strokeWidth="1.2"
        />
        <rect
          x="20"
          y="194"
          width="126"
          height="22"
          rx="2"
          fill="#4f2f16"
          stroke="#7c5230"
          strokeWidth="1"
        />
        <rect
          x="30"
          y="176"
          width="106"
          height="19"
          rx="2"
          fill="#3d220f"
          stroke="#6b4423"
          strokeWidth="1"
        />
        <rect x="44" y="164" width="78" height="13" rx="2" fill="#59361a" />
        <rect x="28" y="200" width="110" height="11" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="83"
          y="208"
          textAnchor="middle"
          fontSize="6.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#231404"
        >
          {`DAYTONA 24H · ${year}`}
        </text>
        <rect x="40" y="182" width="86" height="7" rx="1" fill="#cbd5e1" opacity="0.72" />
        <path d="M62,164 L104,164 L96,144 L70,144 Z" fill={`url(#${mId})`} />
        <ellipse cx="83" cy="144" rx="16" ry="5" fill={m.hi} />
        <path d="M74,142 L92,142 L89,122 L77,122 Z" fill={`url(#${mId})`} />
        <path
          d="M50,62 C48,108 62,126 83,128 C104,126 118,108 116,62 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.4"
        />
        <path
          d="M51,72 C24,68 24,104 54,106"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M115,72 C142,68 142,104 112,106"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M52,62 C60,44 106,44 114,62 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1"
        />
        <circle cx="83" cy="40" r="6" fill={m.hi} stroke={m.lo} />
        <circle cx="83" cy="90" r="15" fill="#2e1c06" stroke={m.hi} strokeWidth="1.4" />
        <text
          x="83"
          y="93"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill={m.hi}
        >
          24H
        </text>
        {/* Open Green Leather Winner's Watch Presentation Box */}
        <rect
          x="148"
          y="184"
          width="38"
          height="22"
          rx="2"
          fill="#065f46"
          stroke="#10b981"
          strokeWidth="1"
        />
        <rect
          x="145"
          y="203"
          width="44"
          height="22"
          rx="2.5"
          fill="#064e3b"
          stroke="#34d399"
          strokeWidth="1.2"
        />
        <circle cx="167" cy="214" r="8" fill="#0f172a" stroke="#facc15" strokeWidth="2" />
        <line x1="167" y1="214" x2="167" y2="209" stroke="#fef08a" strokeWidth="1.4" />
        <line x1="167" y1="214" x2="171" y2="215" stroke="#fef08a" strokeWidth="1.2" />
      </svg>
    )
  }

  if (arch === 'lemans-24') {
    const isLeMans = visual.isBespoke
    return (
      <svg width="142" height="232" viewBox="0 0 142 232" aria-hidden="true">
        {defs}
        <rect x="26" y="198" width="90" height="26" rx="3" fill="#2d1a0c" stroke="#6b4423" />
        <rect x="36" y="182" width="70" height="18" rx="2" fill="#18191e" stroke="#475569" />
        <rect x="34" y="205" width="74" height="11" rx="1" fill={`url(#${bId})`} />
        <text
          x="71"
          y="213"
          textAnchor="middle"
          fontSize="6.1"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#201305"
        >
          {isLeMans ? `LE MANS · ${year}` : shortEvt.slice(0, 14)}
        </text>
        <path
          d="M46,182 L66,24 L71,14 L76,24 L96,182 Z"
          fill={`url(#${mId})`}
          stroke={m.hi}
          strokeWidth="1.2"
        />
        <path d="M56,182 L71,36 L86,182 Z" fill="rgba(15,23,42,0.52)" />
        <rect x="53" y="130" width="36" height="5" rx="2" fill="#facc15" />
        <rect x="57" y="92" width="28" height="5" rx="2" fill="#facc15" />
        <circle cx="71" cy="112" r="10" fill="#0f172a" stroke="#fde68a" strokeWidth="1.2" />
        <text
          x="71"
          y="115"
          textAnchor="middle"
          fontSize="6.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#fef08a"
        >
          {isLeMans ? 'ACO' : finishLabel}
        </text>
      </svg>
    )
  }

  if (arch === 'sebring-12') {
    return (
      <svg width="156" height="214" viewBox="0 0 156 214" aria-hidden="true">
        {defs}
        <rect
          x="22"
          y="172"
          width="112"
          height="36"
          rx="2"
          fill="#6b7280"
          stroke="#374151"
          strokeWidth="1.5"
        />
        <line
          x1="58"
          y1="172"
          x2="58"
          y2="208"
          stroke="#374151"
          strokeWidth="1.4"
          strokeDasharray="4 2"
        />
        <line
          x1="98"
          y1="172"
          x2="98"
          y2="208"
          stroke="#374151"
          strokeWidth="1.4"
          strokeDasharray="3 2"
        />
        <rect x="34" y="183" width="88" height="14" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="78"
          y="192"
          textAnchor="middle"
          fontSize="6.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1e1306"
        >
          {`SEBRING 12H · ${year}`}
        </text>
        <rect x="46" y="156" width="64" height="16" fill="#27272a" stroke="#52525b" />
        <path d="M64,156 L92,156 L86,126 L70,126 Z" fill={`url(#${mId})`} />
        <path
          d="M46,66 L110,66 L102,124 C96,132 60,132 54,124 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.3"
        />
        <path
          d="M48,74 L30,80 L34,108 L52,110"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5.5"
          strokeLinejoin="round"
        />
        <path
          d="M108,74 L126,80 L122,108 L104,110"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5.5"
          strokeLinejoin="round"
        />
        <rect
          x="58"
          y="88"
          width="40"
          height="15"
          rx="2"
          fill="#18181b"
          stroke={m.hi}
          strokeWidth="1"
        />
        <text
          x="78"
          y="98"
          textAnchor="middle"
          fontSize="7.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill={m.hi}
        >
          12H
        </text>
      </svg>
    )
  }

  if (arch === 'nurburgring-24') {
    return (
      <svg width="148" height="224" viewBox="0 0 148 224" aria-hidden="true">
        {defs}
        <rect
          x="26"
          y="188"
          width="96"
          height="30"
          rx="3"
          fill="#181b19"
          stroke="#10b981"
          strokeWidth="1.2"
        />
        <rect x="34" y="197" width="80" height="12" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="74"
          y="205"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1a1205"
        >
          NÜRBURGRING 24H
        </text>
        <polygon
          points="44,188 54,48 94,48 104,188"
          fill="#1f2421"
          stroke={m.mid}
          strokeWidth="1.6"
        />
        <polygon points="56,188 64,28 84,28 92,188" fill={`url(#${mId})`} opacity="0.92" />
        <circle cx="74" cy="96" r="22" fill="#0d1f17" stroke="#34d399" strokeWidth="2" />
        <path
          d="M62,104 C58,92 66,80 76,82 C86,84 89,94 82,102 C77,108 66,110 62,104 Z"
          fill="none"
          stroke="#6ee7b7"
          strokeWidth="2.2"
        />
        <rect
          x="57"
          y="135"
          width="34"
          height="14"
          rx="2"
          fill="#0d1f17"
          stroke="#34d399"
          strokeWidth="1"
        />
        <text
          x="74"
          y="144"
          textAnchor="middle"
          fontSize="6.5"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#6ee7b7"
        >
          24H
        </text>
      </svg>
    )
  }

  if (arch === 'bathurst-12') {
    return (
      <svg width="152" height="218" viewBox="0 0 152 218" aria-hidden="true">
        {defs}
        <polygon
          points="18,210 134,210 124,182 96,170 54,174 28,186"
          fill="#3a2414"
          stroke="#7c5230"
          strokeWidth="1.2"
        />
        <rect x="34" y="191" width="84" height="12" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="76"
          y="199"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1f1204"
        >
          BATHURST 12H
        </text>
        <path d="M64,172 L88,172 L82,126 L70,126 Z" fill={`url(#${mId})`} />
        <path
          d="M44,50 C44,96 58,128 76,128 C94,128 108,96 108,50 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.3"
        />
        <path d="M36,54 L116,54 L112,62 L40,62 Z" fill={m.hi} stroke={m.lo} />
        <path d="M54,90 L68,76 L78,86 L86,78 L98,90 Z" fill="#1c1917" opacity="0.68" />
        <text
          x="76"
          y="108"
          textAnchor="middle"
          fontSize="7"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1c1917"
        >
          MT PANORAMA
        </text>
      </svg>
    )
  }

  if (arch === 'suzuka-1000') {
    return (
      <svg width="146" height="206" viewBox="0 0 146 206" aria-hidden="true">
        {defs}
        <rect
          x="28"
          y="166"
          width="90"
          height="32"
          rx="3"
          fill="#14161b"
          stroke="#3f4450"
          strokeWidth="1.4"
        />
        <rect x="38" y="176" width="70" height="12" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="73"
          y="184"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1e1204"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <path
          d="M42,166 C26,132 54,112 76,102 C104,88 116,56 92,38 C68,22 46,44 58,72 C70,98 112,118 100,166"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="10"
          strokeLinecap="round"
        />
        <path
          d="M42,166 C26,132 54,112 76,102 C104,88 116,56 92,38"
          fill="none"
          stroke={m.hi}
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.75"
        />
      </svg>
    )
  }

  if (arch === 'glen-6' || arch === 'track-ribbon') {
    const paths = [
      'M46,162 C26,128 32,96 52,72 C68,52 96,38 104,64 C110,84 82,92 86,114 C90,134 114,132 100,162',
      'M44,162 C36,112 40,56 76,40 C108,28 118,68 92,88 C68,106 106,124 98,162',
      'M50,162 C24,142 36,92 64,82 C92,72 64,42 94,38 C118,36 118,118 96,162',
    ]
    const p = paths[arch === 'glen-6' ? 0 : visual.ribbonVariant % 3]
    return (
      <svg width="144" height="202" viewBox="0 0 144 202" aria-hidden="true">
        {defs}
        <rect
          x="28"
          y="160"
          width="88"
          height="34"
          rx="3"
          fill="#14161b"
          stroke="#3f4450"
          strokeWidth="1.4"
        />
        <rect x="38" y="170" width="68" height="13" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="72"
          y="179"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1e1204"
        >
          {shortEvt.slice(0, 12)}
        </text>
        <path d={p} fill="none" stroke={`url(#${mId})`} strokeWidth="9.5" strokeLinecap="round" />
        <path
          d={p}
          fill="none"
          stroke={m.hi}
          strokeWidth="2.2"
          strokeLinecap="round"
          opacity="0.7"
        />
      </svg>
    )
  }

  if (arch === 'spa-24') {
    return (
      <svg width="154" height="224" viewBox="0 0 154 224" aria-hidden="true">
        {defs}
        <rect x="26" y="186" width="102" height="30" rx="3" fill="#1e1612" stroke="#7c5230" />
        <rect x="36" y="195" width="82" height="12" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="77"
          y="203"
          textAnchor="middle"
          fontSize="6.6"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1e1204"
        >
          SPA 24 HOURS
        </text>
        <path
          d="M52,186 C42,130 56,96 78,76 C94,62 94,38 78,24"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="10"
          strokeLinecap="round"
        />
        <path
          d="M102,186 C112,136 96,104 76,86 C60,72 60,44 76,28"
          fill="none"
          stroke={m.hi}
          strokeWidth="5.5"
          strokeLinecap="round"
          opacity="0.85"
        />
        <circle cx="77" cy="24" r="7" fill={`url(#${mId})`} stroke={m.hi} />
      </svg>
    )
  }

  if (arch === 'monumental-urn') {
    return (
      <svg width="168" height="226" viewBox="0 0 168 226" aria-hidden="true">
        {defs}
        <rect x="24" y="190" width="120" height="28" rx="3" fill="#462812" stroke="#7c5230" />
        <rect x="36" y="172" width="96" height="19" rx="2" fill="#2c1709" />
        <rect x="36" y="198" width="96" height="11" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="84"
          y="206"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#201204"
        >
          {shortEvt.slice(0, 14)}
        </text>
        <path d="M68,172 L100,172 L92,134 L76,134 Z" fill={`url(#${mId})`} />
        <path
          d="M46,56 C44,104 60,136 84,136 C108,136 124,104 122,56 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.4"
        />
        <path
          d="M47,66 C18,62 18,108 54,108"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M121,66 C150,62 150,108 114,108"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path d="M62,56 L84,30 L106,56 Z" fill={`url(#${mId})`} stroke={m.hi} />
      </svg>
    )
  }

  // ============== DENTISTRY SHELF TROPHIES ==============
  if (arch === 'crowned-molar') {
    return (
      <svg width="158" height="226" viewBox="0 0 158 226" aria-hidden="true">
        {defs}
        <rect x="24" y="192" width="110" height="26" rx="3" fill="#452711" stroke="#7c5230" />
        <rect x="36" y="176" width="86" height="18" rx="2" fill="#2d180a" />
        <rect x="36" y="200" width="86" height="11" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="79"
          y="208"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1e1204"
        >
          {shortEvt.slice(0, 14)}
        </text>
        <path d="M62,176 L96,176 L88,142 L70,142 Z" fill={`url(#${mId})`} />
        <rect
          x="50"
          y="132"
          width="58"
          height="10"
          rx="4"
          fill="#10b981"
          stroke="#6ee7b7"
          strokeWidth="1.2"
        />
        <path
          d="M48,74 C48,46 68,46 79,56 C90,46 110,46 110,74 C110,94 102,102 98,128 C96,136 88,136 84,116 L79,106 L74,116 C70,136 62,136 60,128 C56,102 48,94 48,74 Z"
          fill="#faf8f0"
          stroke={`url(#${mId})`}
          strokeWidth="3.5"
        />
        <path
          d="M48,80 C26,76 28,118 56,118"
          fill="none"
          stroke="#10b981"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M110,80 C132,76 130,118 102,118"
          fill="none"
          stroke="#10b981"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M58,50 L62,28 L72,40 L79,22 L86,40 L96,28 L100,50 Z"
          fill={`url(#${mId})`}
          stroke={m.hi}
          strokeWidth="1"
        />
      </svg>
    )
  }

  if (arch === 'ornate-molar-chalice') {
    return (
      <svg width="132" height="186" viewBox="0 0 132 186" aria-hidden="true">
        {defs}
        <rect
          x="30"
          y="152"
          width="72"
          height="26"
          rx="3"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="40" y="160" width="52" height="10" rx="1" fill={`url(#${bId})`} />
        <path d="M56,152 L76,152 L71,122 L61,122 Z" fill={`url(#${mId})`} />
        <ellipse cx="66" cy="120" rx="22" ry="6" fill="#059669" stroke="#6ee7b7" />
        <path
          d="M46,66 C46,44 60,44 66,52 C72,44 86,44 86,66 C86,82 81,90 78,112 L66,100 L54,112 C51,90 46,82 46,66 Z"
          fill="#faf8f0"
          stroke={m.mid}
          strokeWidth="2.5"
        />
      </svg>
    )
  }

  if (arch === 'porcelain-molar') {
    return (
      <svg width="116" height="152" viewBox="0 0 116 152" aria-hidden="true">
        {defs}
        <rect
          x="26"
          y="118"
          width="64"
          height="26"
          rx="3"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="34" y="126" width="48" height="10" rx="1" fill={`url(#${bId})`} />
        <rect x="44" y="108" width="28" height="10" rx="3" fill="#065f46" stroke="#34d399" />
        <path
          d="M40,62 C40,42 52,42 58,49 C64,42 76,42 76,62 C76,78 71,86 68,106 L58,96 L48,106 C45,86 40,78 40,62 Z"
          fill="#faf8f0"
          stroke={m.mid}
          strokeWidth="2"
        />
      </svg>
    )
  }

  if (arch === 'standing-dent-plaque') {
    return (
      <svg width="124" height="154" viewBox="0 0 124 154" aria-hidden="true">
        {defs}
        <rect x="18" y="138" width="88" height="10" rx="2" fill="#3a210f" />
        <rect
          x="26"
          y="28"
          width="72"
          height="112"
          rx="5"
          fill="#4f2f16"
          stroke="#1f1108"
          strokeWidth="2"
        />
        <rect
          x="33"
          y="36"
          width="58"
          height="96"
          rx="2"
          fill="#18191e"
          stroke={`url(#${bId})`}
          strokeWidth="1.2"
        />
        <circle cx="62" cy="64" r="18" fill="#064e3b" stroke={m.mid} strokeWidth="1.5" />
        <path
          d="M54,60 C54,52 60,52 62,56 C64,52 70,52 70,60 C70,66 67,69 66,75 L62,70 L58,75 C57,69 54,66 54,60 Z"
          fill="#faf8f0"
        />
        <rect x="39" y="96" width="46" height="24" rx="1.5" fill={`url(#${bId})`} />
        <text
          x="62"
          y="106"
          textAnchor="middle"
          fontSize="6.4"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#1c1408"
        >
          {shortEvt.slice(0, 9)}
        </text>
        <text
          x="62"
          y="115"
          textAnchor="middle"
          fontSize="5.6"
          fontFamily="monospace"
          fill="#2c1f0a"
        >
          {dentRateShort}
        </text>
      </svg>
    )
  }

  if (arch === 'mini-tooth') {
    return (
      <svg width="86" height="108" viewBox="0 0 86 108" aria-hidden="true">
        {defs}
        <rect
          x="22"
          y="78"
          width="42"
          height="24"
          rx="2"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="28" y="85" width="30" height="9" rx="1" fill={`url(#${bId})`} />
        <rect x="38" y="64" width="10" height="14" fill="#059669" />
        <path
          d="M31,38 C31,26 40,26 43,31 C46,26 55,26 55,38 C55,48 52,52 50,64 L43,58 L36,64 C34,52 31,48 31,38 Z"
          fill="#faf8f0"
          stroke={m.mid}
          strokeWidth="1.6"
        />
      </svg>
    )
  }

  // ============== SMALL SHOP PODIUM TROPHIES ==============
  if (arch === 'little-league') {
    return (
      <svg width="88" height="114" viewBox="0 0 88 114" aria-hidden="true">
        {defs}
        <rect
          x="21"
          y="82"
          width="46"
          height="24"
          rx="2"
          fill={`url(#${wId})`}
          stroke={base.stroke}
          strokeWidth="1.2"
        />
        <rect x="27" y="89" width="34" height="10" rx="1" fill={`url(#${bId})`} />
        <rect
          x="37"
          y="48"
          width="14"
          height="34"
          fill={`url(#${cId})`}
          stroke="#18181b"
          strokeWidth="0.8"
        />
        <line x1="41" y1="48" x2="41" y2="82" stroke="rgba(255,255,255,0.3)" strokeWidth="1" />
        <line x1="47" y1="48" x2="47" y2="82" stroke="rgba(0,0,0,0.3)" strokeWidth="1" />
        <path
          d="M31,24 L57,24 L52,46 L36,46 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1"
        />
        <path d="M31,28 C23,28 23,40 34,40" fill="none" stroke={`url(#${mId})`} strokeWidth="2.5" />
        <path d="M57,28 C65,28 65,40 54,40" fill="none" stroke={`url(#${mId})`} strokeWidth="2.5" />
      </svg>
    )
  }

  if (arch === 'resin-piston') {
    return (
      <svg width="96" height="122" viewBox="0 0 96 122" aria-hidden="true">
        {defs}
        <rect
          x="20"
          y="90"
          width="56"
          height="24"
          rx="2.5"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="28" y="97" width="40" height="10" rx="1" fill={`url(#${bId})`} />
        <path
          d="M41,90 L44,58 L52,58 L55,90 Z"
          fill={`url(#${mId})`}
          stroke="#1f2937"
          strokeWidth="1"
        />
        <circle cx="48" cy="82" r="5" fill="#18181b" stroke={m.mid} strokeWidth="1.5" />
        <rect
          x="30"
          y="26"
          width="36"
          height="34"
          rx="4"
          fill="#94a3b8"
          stroke="#334155"
          strokeWidth="1.4"
        />
        <line x1="30" y1="34" x2="66" y2="34" stroke="#1e293b" strokeWidth="2" />
        <line x1="30" y1="40" x2="66" y2="40" stroke="#1e293b" strokeWidth="2" />
        <circle cx="48" cy="50" r="5.5" fill="#334155" stroke="#e2e8f0" strokeWidth="1.2" />
      </svg>
    )
  }

  if (arch === 'steering-wheel') {
    return (
      <svg width="96" height="118" viewBox="0 0 96 118" aria-hidden="true">
        {defs}
        <rect
          x="20"
          y="88"
          width="56"
          height="22"
          rx="2"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="28" y="94" width="40" height="9" rx="1" fill={`url(#${bId})`} />
        <rect x="43" y="68" width="10" height="20" fill={`url(#${mId})`} />
        <circle cx="48" cy="46" r="22" fill="none" stroke={`url(#${mId})`} strokeWidth="6.5" />
        <line x1="28" y1="46" x2="68" y2="46" stroke={`url(#${mId})`} strokeWidth="4" />
        <line x1="48" y1="46" x2="48" y2="66" stroke={`url(#${mId})`} strokeWidth="4.5" />
        <circle cx="48" cy="46" r="6" fill="#18181b" stroke={m.hi} strokeWidth="1.2" />
      </svg>
    )
  }

  if (arch === 'mini-flag-cup') {
    return (
      <svg width="94" height="116" viewBox="0 0 94 116" aria-hidden="true">
        {defs}
        <rect
          x="18"
          y="86"
          width="58"
          height="22"
          rx="2"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="26" y="92" width="42" height="9" rx="1" fill={`url(#${bId})`} />
        <rect x="42" y="54" width="10" height="32" fill={`url(#${cId})`} />
        <line x1="26" y1="58" x2="68" y2="24" stroke="#d4d4d8" strokeWidth="2" />
        <line x1="68" y1="58" x2="26" y2="24" stroke="#d4d4d8" strokeWidth="2" />
        <rect
          x="22"
          y="24"
          width="18"
          height="12"
          rx="1"
          transform="rotate(-24 31 30)"
          fill="#f8fafc"
          stroke="#18181b"
        />
        <rect
          x="54"
          y="24"
          width="18"
          height="12"
          rx="1"
          transform="rotate(24 63 30)"
          fill="#f8fafc"
          stroke="#18181b"
        />
        <circle cx="47" cy="44" r="9" fill={`url(#${mId})`} stroke={m.lo} />
      </svg>
    )
  }

  // ============== MEDIUM CLUB & VINTAGE TROPHIES ==============
  if (arch === 'pewter-loving-cup') {
    return (
      <svg width="124" height="158" viewBox="0 0 124 158" aria-hidden="true">
        {defs}
        <rect
          x="28"
          y="122"
          width="68"
          height="28"
          rx="3"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="38" y="130" width="48" height="11" rx="1" fill={`url(#${bId})`} />
        <path d="M50,122 L74,122 L68,94 L56,94 Z" fill={`url(#${mId})`} />
        <path
          d="M36,44 C36,78 46,96 62,96 C78,96 88,78 88,44 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.3"
        />
        <path
          d="M37,50 C18,50 18,80 42,80"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M87,50 C106,50 106,80 82,80"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="5"
          strokeLinecap="round"
        />
        <text
          x="62"
          y="72"
          textAnchor="middle"
          fontSize="8"
          fontFamily="monospace"
          fontWeight="bold"
          fill="#291c08"
          opacity="0.72"
        >
          {year}
        </text>
      </svg>
    )
  }

  if (arch === 'wood-column-chalice') {
    return (
      <svg width="118" height="166" viewBox="0 0 118 166" aria-hidden="true">
        {defs}
        <rect x="24" y="132" width="70" height="26" rx="3" fill="#462812" stroke="#7c5230" />
        <rect x="34" y="140" width="50" height="10" rx="1" fill={`url(#${bId})`} />
        <rect
          x="47"
          y="72"
          width="24"
          height="60"
          rx="3"
          fill="#5e371b"
          stroke="#2d1709"
          strokeWidth="1.2"
        />
        <ellipse cx="59" cy="102" rx="14" ry="4" fill={`url(#${mId})`} />
        <path
          d="M40,34 L78,34 L72,72 L46,72 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.2"
        />
        <path
          d="M40,40 L28,48 L32,64 L45,64"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="3.5"
        />
        <path
          d="M78,40 L90,48 L86,64 L73,64"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="3.5"
        />
      </svg>
    )
  }

  if (arch === 'club-decanter') {
    return (
      <svg width="114" height="162" viewBox="0 0 114 162" aria-hidden="true">
        {defs}
        <rect
          x="26"
          y="128"
          width="62"
          height="26"
          rx="3"
          fill={`url(#${wId})`}
          stroke={base.stroke}
        />
        <rect x="35" y="136" width="44" height="10" rx="1" fill={`url(#${bId})`} />
        <path d="M48,128 L66,128 L62,98 L52,98 Z" fill={`url(#${mId})`} />
        <path
          d="M40,56 C32,76 38,98 57,98 C76,98 82,76 74,56 L68,36 L46,36 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.2"
        />
        <path
          d="M74,44 C92,48 92,80 74,84"
          fill="none"
          stroke={`url(#${mId})`}
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <circle cx="57" cy="28" r="5" fill={m.hi} stroke={m.lo} />
      </svg>
    )
  }

  // ============== MAJOR MOTORSPORT ART ==============
  if (arch === 'rac-fluted-cup') {
    return (
      <svg width="134" height="198" viewBox="0 0 134 198" aria-hidden="true">
        {defs}
        <rect x="28" y="162" width="78" height="28" rx="3" fill="#18191e" stroke="#475569" />
        <rect x="38" y="170" width="58" height="11" rx="1" fill={`url(#${bId})`} />
        <path d="M56,162 L78,162 L72,118 L62,118 Z" fill={`url(#${mId})`} />
        <path
          d="M44,32 L90,32 L82,118 L52,118 Z"
          fill={`url(#${mId})`}
          stroke={m.lo}
          strokeWidth="1.3"
        />
        <line x1="56" y1="36" x2="60" y2="114" stroke={m.hi} strokeWidth="2" opacity="0.6" />
        <line x1="67" y1="36" x2="67" y2="114" stroke={m.hi} strokeWidth="2.5" opacity="0.7" />
        <line x1="78" y1="36" x2="74" y2="114" stroke={m.lo} strokeWidth="2" opacity="0.45" />
        <path d="M46,42 C22,42 22,86 50,86" fill="none" stroke={`url(#${mId})`} strokeWidth="5" />
        <path d="M88,42 C112,42 112,86 84,86" fill="none" stroke={`url(#${mId})`} strokeWidth="5" />
      </svg>
    )
  }

  // crystal-obelisk
  return (
    <svg width="128" height="196" viewBox="0 0 128 196" aria-hidden="true">
      {defs}
      <rect x="26" y="160" width="76" height="28" rx="3" fill="#111318" stroke="#475569" />
      <rect x="36" y="168" width="56" height="11" rx="1" fill={`url(#${bId})`} />
      <polygon
        points="40,160 54,28 64,16 74,28 88,160"
        fill={`url(#${crId})`}
        stroke="#bae6fd"
        strokeWidth="1.4"
      />
      <line x1="64" y1="16" x2="64" y2="160" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
      <circle cx="64" cy="92" r="14" fill={`url(#${mId})`} stroke="#f8fafc" strokeWidth="1.2" />
      <text
        x="64"
        y="95"
        textAnchor="middle"
        fontSize="8"
        fontFamily="monospace"
        fontWeight="bold"
        fill="#18120a"
      >
        {finishLabel}
      </text>
    </svg>
  )
}
