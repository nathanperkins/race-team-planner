import type {
  TrophyClubhouseCuration,
  TrophyClubhouseDualLayout,
  TrophyClubhouseSizeMetric,
  TrophyRoomTypeFilter,
} from '@/lib/trophy-room-filters'
import {
  formatTrophyTierLabel,
  type TrophyDisplayItem,
  type TrophyKind,
  type TrophyTier,
} from '@/lib/trophy-utils'

export type ClubhouseSizeBucket = 'small' | 'medium' | 'major' | 'monumental'

export type ClubhousePlacement = 'wall' | 'shelf'

export type ClubhousePatina = '' | 'patina-antique' | 'patina-warm'

export type ClubhouseArchetype =
  // Layer 1: Bespoke Crown Jewels
  | 'daytona-24'
  | 'lemans-24'
  | 'sebring-12'
  | 'nurburgring-24'
  | 'bathurst-12'
  | 'suzuka-1000'
  | 'glen-6'
  | 'spa-24'
  // Layer 2: Monumental Fallback + Dentistry Heirlooms
  | 'monumental-urn'
  | 'crowned-molar'
  | 'ornate-molar-chalice'
  | 'porcelain-molar'
  | 'standing-dent-plaque'
  | 'mini-tooth'
  // Layer 2: Wall Plaques
  | 'vintage-brass-wall'
  | 'walnut-wall-plaque'
  | 'mini-shop-plaque'
  | 'walnut-dent-wall'
  | 'mini-dent-plaque'
  | 'brass-shield-wall'
  | 'acrylic-dent-wall'
  | 'acrylic-podium-wall'
  // Layer 2: Small Shop Podium Trophies
  | 'little-league'
  | 'resin-piston'
  | 'steering-wheel'
  | 'mini-flag-cup'
  // Layer 2: Medium Club & Vintage Cups
  | 'pewter-loving-cup'
  | 'wood-column-chalice'
  | 'club-decanter'
  // Layer 2: Major Motorsport Art
  | 'track-ribbon'
  | 'rac-fluted-cup'
  | 'crystal-obelisk'

export interface ClubhouseColumnColor {
  name: string
  hi: string
  mid: string
  lo: string
}

export interface ClubhouseBaseMaterial {
  name: string
  fill1: string
  fill2: string
  stroke: string
}

export interface ClubhouseBucketMeta {
  key: ClubhouseSizeBucket
  title: string
  range: string
  sub: string
  icon: string
}

export interface ClubhouseAwardVisual {
  layer: string
  isBespoke: boolean
  bucket: ClubhouseSizeBucket
  placement: ClubhousePlacement
  archetype: ClubhouseArchetype
  variantDesc: string
  tier: TrophyTier
  colVar: ClubhouseColumnColor
  baseVar: ClubhouseBaseMaterial
  tiltDeg: number
  patina: ClubhousePatina
  ribbonVariant: number
}

export interface ClubhouseWallEntry {
  key: string
  item: TrophyDisplayItem
  focusKind: TrophyKind
  tier: TrophyTier
  companionDentTier: TrophyTier | null
  visual: ClubhouseAwardVisual
  estimatedSplits: number
  splitsIsEstimated: boolean
  metricValue: number
  shortTag: string
}

export const CLUBHOUSE_SHELF_CAPACITY = 14

const COLUMN_COLORS: readonly ClubhouseColumnColor[] = [
  { name: 'Crimson Foil', hi: '#f87171', mid: '#dc2626', lo: '#7f1d1d' },
  { name: 'Cobalt Foil', hi: '#60a5fa', mid: '#2563eb', lo: '#1e3a8a' },
  { name: 'Emerald Foil', hi: '#34d399', mid: '#059669', lo: '#064e3b' },
  { name: 'Onyx Fluted', hi: '#71717a', mid: '#27272a', lo: '#09090b' },
  { name: 'Amber Foil', hi: '#fbbf24', mid: '#d97706', lo: '#78350f' },
]

const BASE_MATERIALS: readonly ClubhouseBaseMaterial[] = [
  { name: 'White Faux-Marble', fill1: '#f5f4f0', fill2: '#cfccc4', stroke: '#a8a29e' },
  { name: 'Black Marble', fill1: '#353842', fill2: '#15171c', stroke: '#52525b' },
  { name: 'Warm Walnut', fill1: '#6e4527', fill2: '#39200e', stroke: '#8c5a34' },
  { name: 'Dark Mahogany', fill1: '#592c1e', fill2: '#2d130b', stroke: '#7c3f2c' },
]

export const CLUBHOUSE_BUCKET_LEGENDS: Record<
  TrophyClubhouseSizeMetric,
  readonly ClubhouseBucketMeta[]
> = {
  'all-splits': [
    {
      key: 'small',
      title: 'Small Event',
      range: '< 50 total',
      sub: '1-split shop trophies, Little League & pistons',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Regional / Club',
      range: '50–249 total',
      sub: '2–5 splits · Vintage pewter cups & walnut plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Major Event',
      range: '250–899 total',
      sub: '6–16 splits · Track sculptures & frosted shields',
      icon: '🏎️',
    },
    {
      key: 'monumental',
      title: 'Monumental',
      range: '900+ / 24h',
      sub: '18+ splits · Crown Jewels & towering heirlooms',
      icon: '👑',
    },
  ],
  overall: [
    {
      key: 'small',
      title: 'Small Split',
      range: '< 20 cars',
      sub: 'Shop classics, Little League & resin pistons',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Medium Split',
      range: '20–39 cars',
      sub: 'Vintage pewter cups & beveled walnut plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Major Split',
      range: '40–51 cars',
      sub: 'Track-ribbon sculptures & frosted glass shields',
      icon: '🏎️',
    },
    {
      key: 'monumental',
      title: 'Massive Split',
      range: '52+ / 24h',
      sub: 'Crown Jewels & monumental heirlooms',
      icon: '👑',
    },
  ],
  'in-class': [
    {
      key: 'small',
      title: 'Small Class',
      range: '< 10 in class',
      sub: 'Shop classics, Little League & resin pistons',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Medium Class',
      range: '10–19 in class',
      sub: 'Vintage pewter cups & beveled walnut plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Large Class',
      range: '20–39 in class',
      sub: 'Track-ribbon sculptures & frosted glass shields',
      icon: '🏎️',
    },
    {
      key: 'monumental',
      title: 'Huge Class',
      range: '40+ in class',
      sub: 'Single-class GT3 marathons & Crown Jewels',
      icon: '👑',
    },
  ],
}

export function hashClubhouseSeed(n: number): number {
  let x = (n ^ 0x45d9f3b) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0
  return (x ^ (x >>> 16)) >>> 0
}

/**
 * Resolves split count for an event. Uses exact `splitCount` when stored (Sample Data or
 * once `associated_subsession_ids.length` is persisted), otherwise estimates cleanly from
 * event duration, special-event cues, and single-split grid size so Live DB immediately
 * shows realistic scale contrast.
 */
export function resolveEstimatedSplits(item: TrophyDisplayItem): {
  splitCount: number
  isEstimated: boolean
} {
  if (
    typeof item.splitCount === 'number' &&
    Number.isFinite(item.splitCount) &&
    item.splitCount > 0
  ) {
    return { splitCount: Math.trunc(item.splitCount), isEstimated: false }
  }

  const hay = `${item.eventName} ${item.seriesName ?? ''} ${item.trackName}`.toLowerCase()
  const duration = item.raceDurationMins ?? 0
  const cars = Math.max(1, item.carsOverall)

  if (duration >= 1400 || hay.includes('24 hour') || hay.includes('24h')) {
    return { splitCount: 32, isEstimated: true }
  }
  if (duration >= 700 || hay.includes('12 hour') || hay.includes('12h')) {
    return { splitCount: 24, isEstimated: true }
  }
  if (
    hay.includes('special event') ||
    hay.includes('petit le mans') ||
    hay.includes('suzuka 10') ||
    hay.includes('glen 6') ||
    hay.includes('indy 6')
  ) {
    return { splitCount: 14, isEstimated: true }
  }
  if (cars <= 22) {
    return { splitCount: 1, isEstimated: true }
  }
  if (duration >= 350) {
    return { splitCount: 6, isEstimated: true }
  }
  if (cars >= 40) {
    return { splitCount: 5, isEstimated: true }
  }
  return { splitCount: 3, isEstimated: true }
}

const RE_24H = /\b24\s*(?:h|hr|hrs|hour|hours)\b/i
const RE_12H = /\b12\s*(?:h|hr|hrs|hour|hours)\b/i
const RE_10H_OR_1000 = /\b(?:1000\s*km|1000|10\s*(?:h|hr|hrs|hour|hours))\b/i
const RE_SPA_WORD = /\bspa\b/i
const RE_GLEN_6 = /\bglen\s*6\s*(?:h|hr|hrs|hour|hours)?\b/i

export function matchBespokeCrownJewel(item: TrophyDisplayItem): ClubhouseArchetype | null {
  const hay = `${item.eventName} ${item.seriesName ?? ''} ${item.trackName}`.toLowerCase()
  const duration = item.raceDurationMins ?? 0

  if (hay.includes('daytona') && (duration >= 1000 || RE_24H.test(hay))) return 'daytona-24'
  if (hay.includes('le mans') && !hay.includes('petit')) return 'lemans-24'
  if (hay.includes('sebring') && (duration >= 600 || RE_12H.test(hay))) return 'sebring-12'
  if (
    (hay.includes('nürburgring') || hay.includes('nurburgring')) &&
    (duration >= 1000 || RE_24H.test(hay))
  ) {
    return 'nurburgring-24'
  }
  if (
    (hay.includes('bathurst') || hay.includes('panorama')) &&
    (duration >= 600 || RE_12H.test(hay))
  ) {
    return 'bathurst-12'
  }
  if (hay.includes('suzuka') && (duration >= 300 || RE_10H_OR_1000.test(hay))) {
    return 'suzuka-1000'
  }
  if (hay.includes('watkins glen') || RE_GLEN_6.test(hay)) return 'glen-6'
  if (RE_SPA_WORD.test(hay) && (duration >= 1000 || RE_24H.test(hay))) return 'spa-24'
  return null
}

export function classifyClubhouseBucket(
  item: TrophyDisplayItem,
  metric: TrophyClubhouseSizeMetric,
  splitCount: number
): { bucket: ClubhouseSizeBucket; metricValue: number; shortTag: string } {
  const duration = item.raceDurationMins ?? 0
  if (metric === 'all-splits') {
    const total = Math.max(1, item.carsOverall * splitCount)
    const bucket: ClubhouseSizeBucket =
      total >= 900 || duration >= 1400
        ? 'monumental'
        : total >= 250
          ? 'major'
          : total >= 50
            ? 'medium'
            : 'small'
    return { bucket, metricValue: total, shortTag: `${total.toLocaleString()} total` }
  }

  if (metric === 'overall') {
    const v = Math.max(1, item.carsOverall)
    const bucket: ClubhouseSizeBucket =
      v >= 52 || duration >= 1400 ? 'monumental' : v >= 40 ? 'major' : v >= 20 ? 'medium' : 'small'
    return { bucket, metricValue: v, shortTag: `${v} cars` }
  }

  const v = Math.max(1, item.carsInClass)
  const bucket: ClubhouseSizeBucket =
    v >= 40 ? 'monumental' : v >= 20 ? 'major' : v >= 10 ? 'medium' : 'small'
  return { bucket, metricValue: v, shortTag: `${v} class` }
}

const BESPOKE_NAMES: Partial<Record<ClubhouseArchetype, string>> = {
  'daytona-24': 'Daytona 24h Octagonal Urn + Winner’s Watch Case',
  'lemans-24': 'ACO Le Mans Architectural Gold Spire',
  'sebring-12': 'Sebring 12h Concrete-Block Airfield Plinth & Cup',
  'nurburgring-24': 'Nürburgring 24h “Green Hell” Iron & Gold Tower',
  'bathurst-12': 'Bathurst 12h Mount Panorama Ridge Chalice',
  'suzuka-1000': 'Suzuka Figure-8 Chrome/Gold Sculpture',
  'glen-6': 'Watkins Glen Vertical Circuit Ribbon',
  'spa-24': 'Spa 24h Eau Rouge Twin-Arc Sculpture',
}

export function resolveClubhouseAwardVisual(
  item: TrophyDisplayItem,
  focusKind: TrophyKind,
  tier: TrophyTier,
  bucket: ClubhouseSizeBucket
): ClubhouseAwardVisual {
  const seed = hashClubhouseSeed(item.subsessionId + (focusKind === 'DENTISTRY' ? 9973 : 0))
  const colVar = COLUMN_COLORS[seed % COLUMN_COLORS.length]
  const baseVar = BASE_MATERIALS[(seed >>> 4) % BASE_MATERIALS.length]
  const tiltDeg = (((seed >>> 8) % 5) - 2) * 0.85
  const bespokeKey = matchBespokeCrownJewel(item)

  // Layer 1: Bespoke Crown Jewels
  if (bespokeKey && (bucket === 'monumental' || bucket === 'major')) {
    if (focusKind === 'DENTISTRY') {
      const arch: ClubhouseArchetype =
        bucket === 'monumental' ? 'crowned-molar' : 'ornate-molar-chalice'
      return {
        layer: 'Layer 1 · Bespoke Crown Jewel',
        isBespoke: true,
        bucket,
        placement: 'shelf',
        archetype: arch,
        variantDesc: `${item.eventName} · ${formatTrophyTierLabel(tier)} ${
          arch === 'crowned-molar' ? 'Crowned Molar Heirloom' : 'Emerald Molar Chalice'
        }`,
        tier,
        colVar,
        baseVar,
        tiltDeg: 0,
        patina: '',
        ribbonVariant: 0,
      }
    }
    return {
      layer: 'Layer 1 · Bespoke Crown Jewel',
      isBespoke: true,
      bucket,
      placement: 'shelf',
      archetype: bespokeKey,
      variantDesc: BESPOKE_NAMES[bespokeKey] ?? bespokeKey,
      tier,
      colVar,
      baseVar,
      tiltDeg: 0,
      patina: '',
      ribbonVariant: 0,
    }
  }

  // Layer 2: Dentistry procedural pool
  if (focusKind === 'DENTISTRY') {
    if (bucket === 'small') {
      const opts: ClubhouseArchetype[] = ['mini-tooth', 'mini-dent-plaque']
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Small Shop Pool',
        isBespoke: false,
        bucket,
        placement: arch === 'mini-dent-plaque' ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'mini-tooth'
            ? `Mini Shop Tooth (${baseVar.name})`
            : 'Humble Clean-Drive Club Plaque',
        tier,
        colVar,
        baseVar,
        tiltDeg,
        patina: '',
        ribbonVariant: 0,
      }
    }
    if (bucket === 'medium') {
      const opts: ClubhouseArchetype[] = [
        'standing-dent-plaque',
        'porcelain-molar',
        'walnut-dent-wall',
      ]
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Regional Club Pool',
        isBespoke: false,
        bucket,
        placement: arch === 'walnut-dent-wall' ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'standing-dent-plaque'
            ? 'Standing Walnut Dentistry Easel'
            : arch === 'porcelain-molar'
              ? `Glazed Molar on ${baseVar.name}`
              : 'Beveled Walnut Dentistry Wall Plaque',
        tier,
        colVar,
        baseVar,
        tiltDeg,
        patina: 'patina-warm',
        ribbonVariant: 0,
      }
    }
    if (bucket === 'major') {
      const opts: ClubhouseArchetype[] = ['acrylic-dent-wall', 'ornate-molar-chalice']
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Major Motorsport Pool',
        isBespoke: false,
        bucket,
        placement: arch === 'acrylic-dent-wall' ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'acrylic-dent-wall'
            ? 'Smoked-Glass Standoff Clean-Drive Shield'
            : 'Emerald-Ringed Molar Chalice',
        tier,
        colVar,
        baseVar,
        tiltDeg: 0,
        patina: '',
        ribbonVariant: 0,
      }
    }
    return {
      layer: 'Layer 2 · Monumental Fallback',
      isBespoke: false,
      bucket,
      placement: 'shelf',
      archetype: 'crowned-molar',
      variantDesc: 'Monumental Crowned Molar Heirloom',
      tier,
      colVar,
      baseVar,
      tiltDeg: 0,
      patina: '',
      ribbonVariant: 0,
    }
  }

  // Layer 2: Podium procedural pools
  if (bucket === 'small') {
    const opts: ClubhouseArchetype[] = [
      'little-league',
      'resin-piston',
      'steering-wheel',
      'mini-flag-cup',
      'mini-shop-plaque',
    ]
    const arch = opts[seed % opts.length]
    const names: Record<string, string> = {
      'little-league': `Little League Cup · ${colVar.name} on ${baseVar.name}`,
      'resin-piston': `Cast-Resin Engine Piston · ${baseVar.name}`,
      'steering-wheel': `GT Steering Wheel Riser · ${baseVar.name}`,
      'mini-flag-cup': `Twin-Checkered Shop Riser · ${colVar.name}`,
      'mini-shop-plaque': 'Small Local Club Wall Plaque',
    }
    return {
      layer: 'Layer 2 · Small Shop Pool',
      isBespoke: false,
      bucket,
      placement: arch === 'mini-shop-plaque' ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg,
      patina: '',
      ribbonVariant: 0,
    }
  }

  if (bucket === 'medium') {
    const opts: ClubhouseArchetype[] = [
      'pewter-loving-cup',
      'wood-column-chalice',
      'walnut-wall-plaque',
      'brass-shield-wall',
      'club-decanter',
      'vintage-brass-wall',
    ]
    const arch = opts[seed % opts.length]
    const isWall =
      arch === 'walnut-wall-plaque' || arch === 'brass-shield-wall' || arch === 'vintage-brass-wall'
    const patina: ClubhousePatina = seed % 2 === 0 ? 'patina-antique' : 'patina-warm'
    const names: Record<string, string> = {
      'pewter-loving-cup': `Antique Tarnished Loving Cup · ${baseVar.name}`,
      'wood-column-chalice': `Turned Walnut Column Cup · ${patina === 'patina-antique' ? 'Aged' : 'Satin'}`,
      'walnut-wall-plaque': 'Beveled Walnut & Checkered Crest Wall Plaque',
      'brass-shield-wall': 'Heraldic Brass Shield on Dark Oak',
      'club-decanter': 'Classic Motorsport Club Goblet',
      'vintage-brass-wall': 'Oxidized Brass Plate on Scratched Mahogany',
    }
    return {
      layer: 'Layer 2 · Regional Club Pool',
      isBespoke: false,
      bucket,
      placement: isWall ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg,
      patina,
      ribbonVariant: 0,
    }
  }

  if (bucket === 'major') {
    const opts: ClubhouseArchetype[] = [
      'track-ribbon',
      'rac-fluted-cup',
      'crystal-obelisk',
      'acrylic-podium-wall',
    ]
    const arch = opts[seed % opts.length]
    const ribbonVariant = seed % 3
    const names: Record<string, string> = {
      'track-ribbon': `Custom Circuit Ribbon Sculpture · Variant #${ribbonVariant + 1}`,
      'rac-fluted-cup': 'Tall RAC Fluted Championship Chalice',
      'crystal-obelisk': 'Faceted Smoked-Crystal Obelisk',
      'acrylic-podium-wall': 'Brushed Aluminum & Glass Standoff Plaque',
    }
    return {
      layer: 'Layer 2 · Major Motorsport Pool',
      isBespoke: false,
      bucket,
      placement: arch === 'acrylic-podium-wall' ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg: 0,
      patina: '',
      ribbonVariant,
    }
  }

  const fallbackArch: ClubhouseArchetype = seed % 2 === 0 ? 'monumental-urn' : 'lemans-24'
  return {
    layer: 'Layer 2 · Monumental Fallback',
    isBespoke: false,
    bucket,
    placement: 'shelf',
    archetype: fallbackArch,
    variantDesc:
      fallbackArch === 'monumental-urn'
        ? 'Monumental 3-Tier Championship Urn'
        : 'Architectural Gold Endurance Spire',
    tier,
    colVar,
    baseVar,
    tiltDeg: 0,
    patina: '',
    ribbonVariant: 0,
  }
}

export function buildClubhouseEntries(
  items: readonly TrophyDisplayItem[],
  sizeMetric: TrophyClubhouseSizeMetric,
  dualLayout: TrophyClubhouseDualLayout,
  typeFilter: TrophyRoomTypeFilter = 'all'
): ClubhouseWallEntry[] {
  const entries: ClubhouseWallEntry[] = []

  const pushEntry = (
    item: TrophyDisplayItem,
    focusKind: TrophyKind,
    tier: TrophyTier,
    companionDentTier: TrophyTier | null
  ) => {
    const { splitCount, isEstimated } = resolveEstimatedSplits(item)
    const { bucket, metricValue, shortTag } = classifyClubhouseBucket(item, sizeMetric, splitCount)
    const visual = resolveClubhouseAwardVisual(item, focusKind, tier, bucket)
    entries.push({
      key: `${item.raceResultId}:${focusKind}`,
      item,
      focusKind,
      tier,
      companionDentTier,
      visual,
      estimatedSplits: splitCount,
      splitsIsEstimated: isEstimated,
      metricValue,
      shortTag,
    })
  }

  for (const item of items) {
    const hasP = Boolean(item.podium) && typeFilter !== 'dentistry'
    const hasD = Boolean(item.dentistry) && typeFilter !== 'podium'

    if (dualLayout === 'companion') {
      if (hasP && item.podium) {
        pushEntry(
          item,
          'PODIUM',
          item.podium.tier,
          hasD && item.dentistry ? item.dentistry.tier : null
        )
      } else if (hasD && item.dentistry) {
        pushEntry(item, 'DENTISTRY', item.dentistry.tier, null)
      }
    } else {
      if (hasP && item.podium) {
        pushEntry(item, 'PODIUM', item.podium.tier, null)
      }
      if (hasD && item.dentistry) {
        pushEntry(item, 'DENTISTRY', item.dentistry.tier, null)
      }
    }
  }

  return entries
}

function prestigeScore(entry: ClubhouseWallEntry): number {
  const bucketW: Record<ClubhouseSizeBucket, number> = {
    monumental: 100,
    major: 60,
    medium: 30,
    small: 12,
  }
  const tierW: Record<TrophyTier, number> = { GOLD: 24, SILVER: 14, BRONZE: 8 }
  const bespokeW = entry.visual.isBespoke ? 35 : 0
  const dualW = entry.companionDentTier ? 12 : 0
  return (
    bucketW[entry.visual.bucket] +
    tierW[entry.tier] +
    bespokeW +
    dualW +
    entry.item.strengthOfField / 500
  )
}

export interface CuratedClubhouseResult {
  shown: ClubhouseWallEntry[]
  totalBays: number
  clampedBayIndex: number
  modeNote: string
}

export function curateClubhouseEntries(
  allEntries: readonly ClubhouseWallEntry[],
  curation: TrophyClubhouseCuration,
  options: {
    shuffleNonce: number
    pinSpecials: boolean
    bayIndex: number
    capacity?: number
  }
): CuratedClubhouseResult {
  const cap = options.capacity ?? CLUBHOUSE_SHELF_CAPACITY

  if (curation === 'all' || allEntries.length <= cap) {
    return {
      shown: [...allEntries],
      totalBays: 1,
      clampedBayIndex: 0,
      modeNote:
        allEntries.length <= cap
          ? `All ${allEntries.length} fit naturally on 1 wall`
          : `Showing all ${allEntries.length} across stacked shelves`,
    }
  }

  if (curation === 'bays') {
    const totalBays = Math.max(1, Math.ceil(allEntries.length / cap))
    const clampedBayIndex = Math.max(0, Math.min(totalBays - 1, options.bayIndex))
    const start = clampedBayIndex * cap
    return {
      shown: allEntries.slice(start, start + cap),
      totalBays,
      clampedBayIndex,
      modeNote: `Wall Bay ${clampedBayIndex + 1} of ${totalBays}`,
    }
  }

  if (curation === 'shuffle') {
    const pinned: ClubhouseWallEntry[] = []
    if (options.pinSpecials) {
      const seenRaceIds = new Set<string>()
      for (const entry of allEntries) {
        if (!entry.visual.isBespoke || seenRaceIds.has(entry.item.raceResultId)) continue
        seenRaceIds.add(entry.item.raceResultId)
        pinned.push(entry)
        if (pinned.length >= 4) break
      }
    }
    const pinnedKeys = new Set(pinned.map((e) => e.key))
    const rest = allEntries.filter((e) => !pinnedKeys.has(e.key))
    const entryHash = (e: ClubhouseWallEntry) =>
      hashClubhouseSeed(
        e.item.subsessionId + (e.focusKind === 'DENTISTRY' ? 9973 : 0) + options.shuffleNonce * 7919
      )
    rest.sort((a, b) => entryHash(a) - entryHash(b))
    return {
      shown: [...pinned, ...rest].slice(0, cap),
      totalBays: 1,
      clampedBayIndex: 0,
      modeNote: options.pinSpecials
        ? `Shuffled mix (${pinned.length} Crown Jewels pinned)`
        : 'Full random shelf restock',
    }
  }

  // Default: 'curated' — Best Highlights + zero-repeat archetype pass + scale contrast
  const sorted = [...allEntries].sort((a, b) => prestigeScore(b) - prestigeScore(a))
  const wallPool = sorted.filter((x) => x.visual.placement === 'wall')
  const smallPool = sorted.filter((x) => x.visual.bucket === 'small')
  const picked: ClubhouseWallEntry[] = []
  const seenKeys = new Set<string>()
  const seenArchetypes = new Set<ClubhouseArchetype>()

  const addUnique = (entry: ClubhouseWallEntry) => {
    if (
      seenKeys.has(entry.key) ||
      seenArchetypes.has(entry.visual.archetype) ||
      picked.length >= cap
    ) {
      return
    }
    seenKeys.add(entry.key)
    seenArchetypes.add(entry.visual.archetype)
    picked.push(entry)
  }

  const addAny = (entry: ClubhouseWallEntry) => {
    if (seenKeys.has(entry.key) || picked.length >= cap) return
    seenKeys.add(entry.key)
    picked.push(entry)
  }

  for (const item of wallPool) {
    if (picked.filter((p) => p.visual.placement === 'wall').length < 3) addUnique(item)
  }
  for (const item of smallPool) {
    if (picked.filter((p) => p.visual.bucket === 'small').length < 2) addUnique(item)
  }
  for (const item of sorted) addUnique(item)
  for (const item of sorted) addAny(item)

  return {
    shown: picked,
    totalBays: 1,
    clampedBayIndex: 0,
    modeNote: `Curated highlights + zero-repeat (${picked.length} of ${allEntries.length})`,
  }
}

export type ClubhouseWorkshopStyleChoice = 'AUTO_PODIUM' | 'AUTO_DENTISTRY' | ClubhouseArchetype

export interface ClubhouseWorkshopStyleOption {
  value: ClubhouseWorkshopStyleChoice
  label: string
}

export interface ClubhouseWorkshopStyleGroup {
  groupLabel: string
  options: readonly ClubhouseWorkshopStyleOption[]
}

export const CLUBHOUSE_WORKSHOP_STYLE_GROUPS: readonly ClubhouseWorkshopStyleGroup[] = [
  {
    groupLabel: 'Auto by Event Size',
    options: [
      { value: 'AUTO_PODIUM', label: 'Auto Podium (Small Shop → Monumental)' },
      { value: 'AUTO_DENTISTRY', label: 'Auto Dentistry (Mini Tooth → Crowned Molar)' },
    ],
  },
  {
    groupLabel: 'Layer 1 · Bespoke Crown Jewels',
    options: [
      { value: 'daytona-24', label: 'Daytona 24h Urn + Watch Box' },
      { value: 'lemans-24', label: 'ACO Le Mans 1.3m Gold Spire' },
      { value: 'sebring-12', label: 'Sebring 12h Concrete Plinth & Cup' },
      { value: 'nurburgring-24', label: 'Nürburgring 24h Green Hell Tower' },
      { value: 'bathurst-12', label: 'Bathurst 12h Mount Panorama Chalice' },
      { value: 'suzuka-1000', label: 'Suzuka 1000km Figure-8 Sculpture' },
      { value: 'glen-6', label: 'Watkins Glen 6h Track Ribbon' },
      { value: 'spa-24', label: 'Spa 24h Eau Rouge Twin-Arc' },
    ],
  },
  {
    groupLabel: 'Layer 2 · Podium Shelf Trophies',
    options: [
      { value: 'little-league', label: 'Little League Fluted Column Cup (Small)' },
      { value: 'resin-piston', label: 'Cast-Resin Engine Piston (Small)' },
      { value: 'steering-wheel', label: 'GT Steering Wheel Riser (Small)' },
      { value: 'mini-flag-cup', label: 'Twin-Checkered Shop Riser (Small)' },
      { value: 'pewter-loving-cup', label: 'Antique Tarnished Loving Cup (Medium)' },
      { value: 'wood-column-chalice', label: 'Turned Wood Column Chalice (Medium)' },
      { value: 'club-decanter', label: 'Motorsport Club Goblet (Medium)' },
      { value: 'track-ribbon', label: 'Custom Circuit Ribbon Sculpture (Major)' },
      { value: 'rac-fluted-cup', label: 'Tall RAC Fluted Chalice (Major)' },
      { value: 'crystal-obelisk', label: 'Faceted Crystal Obelisk (Major)' },
      { value: 'monumental-urn', label: 'Monumental 3-Tier Championship Urn (Massive)' },
    ],
  },
  {
    groupLabel: 'Layer 2 · Wall-Mounted Plaques',
    options: [
      { value: 'mini-shop-plaque', label: 'Small Local Club Plaque (Small)' },
      { value: 'vintage-brass-wall', label: 'Oxidized Brass on Mahogany (Medium)' },
      { value: 'walnut-wall-plaque', label: 'Beveled Walnut Club Plaque (Medium)' },
      { value: 'brass-shield-wall', label: 'Heraldic Brass Shield on Oak (Medium)' },
      { value: 'acrylic-podium-wall', label: 'Smoked-Glass Standoff Plaque (Major)' },
      { value: 'walnut-dent-wall', label: 'Beveled Walnut Dentistry Plaque (Medium)' },
      { value: 'acrylic-dent-wall', label: 'Frosted-Glass Clean-Drive Shield (Major)' },
    ],
  },
  {
    groupLabel: 'Layer 2 · Dentistry Shelf Awards',
    options: [
      { value: 'mini-tooth', label: 'Mini Shop Tooth (Small)' },
      { value: 'standing-dent-plaque', label: 'Standing Walnut Dentistry Easel (Medium)' },
      { value: 'porcelain-molar', label: 'Glazed Porcelain Molar (Medium)' },
      { value: 'ornate-molar-chalice', label: 'Emerald-Ringed Molar Chalice (Major)' },
      { value: 'crowned-molar', label: 'Crowned Molar Heirloom (Massive)' },
    ],
  },
] as const

const WALL_ARCHETYPES = new Set<ClubhouseArchetype>([
  'vintage-brass-wall',
  'walnut-wall-plaque',
  'mini-shop-plaque',
  'walnut-dent-wall',
  'mini-dent-plaque',
  'brass-shield-wall',
  'acrylic-dent-wall',
  'acrylic-podium-wall',
])

const DENTISTRY_ARCHETYPES = new Set<ClubhouseArchetype>([
  'mini-tooth',
  'mini-dent-plaque',
  'standing-dent-plaque',
  'porcelain-molar',
  'walnut-dent-wall',
  'acrylic-dent-wall',
  'ornate-molar-chalice',
  'crowned-molar',
])

const BESPOKE_ARCHETYPES = new Set<ClubhouseArchetype>([
  'daytona-24',
  'lemans-24',
  'sebring-12',
  'nurburgring-24',
  'bathurst-12',
  'suzuka-1000',
  'glen-6',
  'spa-24',
])

const WORKSHOP_STYLE_LABEL_MAP = new Map<ClubhouseWorkshopStyleChoice, string>(
  CLUBHOUSE_WORKSHOP_STYLE_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label] as const))
)

export interface ClubhouseWorkshopInput {
  sizeMetric: TrophyClubhouseSizeMetric
  sliderValue: number
  styleChoice: ClubhouseWorkshopStyleChoice
  tier: TrophyTier
  variantSeed: number
  withCompanionTooth: boolean
}

export function buildClubhouseWorkshopEntry(input: ClubhouseWorkshopInput): ClubhouseWallEntry {
  const { sizeMetric, sliderValue, styleChoice, tier, variantSeed, withCompanionTooth } = input

  // Translate the single slider value cleanly into synthetic splitCount / carsOverall / carsInClass
  let splitCount = 1
  let carsOverall = 40
  let carsInClass = 16
  if (sizeMetric === 'all-splits') {
    if (sliderValue <= 58) {
      splitCount = 1
      carsOverall = Math.max(6, sliderValue)
    } else {
      splitCount = Math.max(2, Math.ceil(sliderValue / 58))
      carsOverall = Math.max(10, Math.round(sliderValue / splitCount))
    }
    carsInClass = Math.max(6, Math.round(carsOverall * 0.4))
  } else if (sizeMetric === 'overall') {
    carsOverall = Math.max(6, sliderValue)
    splitCount = carsOverall >= 52 ? 28 : carsOverall >= 40 ? 8 : carsOverall >= 20 ? 3 : 1
    carsInClass = Math.max(4, Math.round(carsOverall * 0.45))
  } else {
    carsInClass = Math.max(4, sliderValue)
    carsOverall = Math.min(60, Math.max(carsInClass, Math.round(carsInClass * 1.4)))
    splitCount = carsInClass >= 40 ? 24 : carsInClass >= 20 ? 8 : carsInClass >= 10 ? 3 : 1
  }

  const isDentFocus =
    styleChoice === 'AUTO_DENTISTRY' ||
    (styleChoice !== 'AUTO_PODIUM' && DENTISTRY_ARCHETYPES.has(styleChoice))
  const focusKind: TrophyKind = isDentFocus ? 'DENTISTRY' : 'PODIUM'
  const finishPosition = tier === 'GOLD' ? 1 : tier === 'SILVER' ? 2 : 3
  const dentRate = tier === 'GOLD' ? 1.5 : tier === 'SILVER' ? 2.5 : 3.5

  const previewBucket: ClubhouseSizeBucket =
    sizeMetric === 'all-splits'
      ? sliderValue >= 900
        ? 'monumental'
        : sliderValue >= 250
          ? 'major'
          : sliderValue >= 50
            ? 'medium'
            : 'small'
      : sizeMetric === 'overall'
        ? sliderValue >= 52
          ? 'monumental'
          : sliderValue >= 40
            ? 'major'
            : sliderValue >= 20
              ? 'medium'
              : 'small'
        : sliderValue >= 40
          ? 'monumental'
          : sliderValue >= 20
            ? 'major'
            : sliderValue >= 10
              ? 'medium'
              : 'small'

  const bespokeEventTitles: Partial<Record<ClubhouseArchetype, string>> = {
    'daytona-24': 'Daytona 24 Hours',
    'lemans-24': '24 Hours of Le Mans',
    'sebring-12': 'Sebring 12 Hours',
    'nurburgring-24': 'Nürburgring 24 Hours',
    'bathurst-12': 'Bathurst 12 Hours',
    'suzuka-1000': 'Suzuka 1000km',
    'glen-6': '6 Hours of the Glen',
    'spa-24': 'Spa 24 Hours',
  }

  const bucketDefaultTitles: Record<ClubhouseSizeBucket, string> = {
    small: 'Production Endurance Split',
    medium: 'GT Endurance Club 4h',
    major: 'IMSA Premier 6 Hours',
    monumental: 'Endurance 24h Special',
  }

  const eventName =
    styleChoice !== 'AUTO_PODIUM' && styleChoice !== 'AUTO_DENTISTRY'
      ? (bespokeEventTitles[styleChoice] ?? 'SRG Endurance Championship')
      : bucketDefaultTitles[previewBucket]

  const startTime = new Date('2026-06-21T14:00:00.000Z')
  const syntheticSubsessionId = 91000000 + variantSeed * 137

  const syntheticItem: TrophyDisplayItem = {
    itemId: 'workshop-preview',
    raceResultId: 'workshop-preview',
    subsessionId: syntheticSubsessionId,
    eventId: null,
    eventName,
    seriesName: 'Trophy Workshop Preview',
    teamName: 'SRG - Carbon',
    trackName: 'Workshop Bench',
    trackConfig: null,
    carClassName: 'GT3',
    startTime,
    seasonLabel: '2026 S3',
    strengthOfField: 2650,
    carsInClass,
    carsOverall,
    splitCount,
    raceDurationMins: 360,
    lapsComplete: 210,
    drivers: [],
    viewerDrove: false,
    iracingResultUrl: 'https://members-ng.iracing.com',
    podium:
      focusKind === 'PODIUM'
        ? {
            cardId: 'workshop:podium',
            kind: 'PODIUM',
            tier,
            raceResultId: 'workshop-preview',
            subsessionId: syntheticSubsessionId,
            eventName,
            trackName: 'Workshop Bench',
            trackConfig: null,
            carClassName: 'GT3',
            startTime,
            seasonLabel: '2026 S3',
            strengthOfField: 2650,
            drivers: [],
            viewerDrove: false,
            iracingResultUrl: 'https://members-ng.iracing.com',
            finishPositionInClass: finishPosition,
            carsInClass,
          }
        : null,
    dentistry:
      focusKind === 'DENTISTRY' || withCompanionTooth
        ? {
            cardId: 'workshop:dentistry',
            kind: 'DENTISTRY',
            tier,
            raceResultId: 'workshop-preview',
            subsessionId: syntheticSubsessionId,
            eventName,
            trackName: 'Workshop Bench',
            trackConfig: null,
            carClassName: 'GT3',
            startTime,
            seasonLabel: '2026 S3',
            strengthOfField: 2650,
            drivers: [],
            viewerDrove: false,
            iracingResultUrl: 'https://members-ng.iracing.com',
            raceDurationMins: 360,
            award: {
              tier,
              incidentsPerHour: dentRate,
              incidents: Math.round(dentRate * 6),
              durationHours: 6,
            },
          }
        : null,
    isDual: focusKind === 'PODIUM' && withCompanionTooth,
    primaryTier: tier,
    primaryKind: focusKind,
    isMarquee: false,
  }

  const { bucket, metricValue, shortTag } = classifyClubhouseBucket(
    syntheticItem,
    sizeMetric,
    splitCount
  )

  let visual: ClubhouseAwardVisual
  if (styleChoice === 'AUTO_PODIUM' || styleChoice === 'AUTO_DENTISTRY') {
    visual = resolveClubhouseAwardVisual(syntheticItem, focusKind, tier, bucket)
  } else {
    const seed = hashClubhouseSeed(syntheticSubsessionId)
    const colVar = COLUMN_COLORS[seed % COLUMN_COLORS.length]
    const baseVar = BASE_MATERIALS[(seed >>> 4) % BASE_MATERIALS.length]
    const isWall = WALL_ARCHETYPES.has(styleChoice)
    const isBespoke = BESPOKE_ARCHETYPES.has(styleChoice)
    const patina: ClubhousePatina =
      styleChoice === 'pewter-loving-cup' || styleChoice === 'vintage-brass-wall'
        ? 'patina-antique'
        : styleChoice === 'wood-column-chalice' || styleChoice === 'standing-dent-plaque'
          ? 'patina-warm'
          : ''
    visual = {
      layer: isBespoke ? 'Layer 1 · Bespoke Crown Jewel' : 'Layer 2 · Procedural Pool',
      isBespoke,
      bucket,
      placement: isWall ? 'wall' : 'shelf',
      archetype: styleChoice,
      variantDesc: WORKSHOP_STYLE_LABEL_MAP.get(styleChoice) ?? styleChoice,
      tier,
      colVar,
      baseVar,
      tiltDeg: isWall ? (((seed >>> 8) % 5) - 2) * 0.7 : 0,
      patina,
      ribbonVariant: seed % 3,
    }
  }

  return {
    key: 'workshop-preview',
    item: syntheticItem,
    focusKind,
    tier,
    companionDentTier: focusKind === 'PODIUM' && withCompanionTooth ? tier : null,
    visual,
    estimatedSplits: splitCount,
    splitsIsEstimated: false,
    metricValue,
    shortTag,
  }
}
