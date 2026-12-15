import {
  DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyRoomTypeFilter,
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
  // Layer 2: Monumental Fallback + Dentistry Shelf Awards
  | 'monumental-urn'
  | 'crowned-molar'
  | 'ornate-molar-chalice'
  | 'porcelain-molar'
  | 'standing-dent-plaque'
  | 'mini-tooth'
  // Layer 2: Freestanding Shelf Plaques (mixed right onto the oak shelves!)
  | 'standing-mini-plaque'
  | 'standing-walnut-plaque'
  | 'standing-acrylic-block'
  | 'standing-acrylic-dent-block'
  | 'standing-monumental-plaque'
  // Layer 2: Wall-Mounted Plaques (nailed directly to the cinderblock wall)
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
  isPlaque: boolean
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
  /** Non-null when this award is paired side-by-side with its full-sized sibling from the same race. */
  pairedRaceId: string | null
  visual: ClubhouseAwardVisual
  estimatedSplits: number
  splitsIsEstimated: boolean
  metricValue: number
  shortTag: string
}

export const CLUBHOUSE_SHELF_CAPACITY = 16

const COLUMN_COLORS: readonly ClubhouseColumnColor[] = [
  { name: 'Crimson Foil', hi: '#f87171', mid: '#b91c1c', lo: '#450a0a' },
  { name: 'Cobalt Foil', hi: '#60a5fa', mid: '#1d4ed8', lo: '#172554' },
  { name: 'Emerald Foil', hi: '#34d399', mid: '#047857', lo: '#022c22' },
  { name: 'Onyx Fluted', hi: '#a1a1aa', mid: '#27272a', lo: '#09090b' },
  { name: 'Amber Foil', hi: '#fbbf24', mid: '#b45309', lo: '#451a03' },
]

const BASE_MATERIALS: readonly ClubhouseBaseMaterial[] = [
  { name: 'White Faux-Marble', fill1: '#f5f5f4', fill2: '#a8a29e', stroke: '#57534e' },
  { name: 'Black Marble', fill1: '#353842', fill2: '#15171c', stroke: '#52525b' },
  { name: 'Warm Walnut', fill1: '#623c22', fill2: '#221208', stroke: '#1b0e06' },
  { name: 'Dark Mahogany', fill1: '#5d2b1c', fill2: '#260f09', stroke: '#1b0a05' },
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
      sub: '1-split shop trophies, Little League, pistons & club plaques',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Regional / Club',
      range: '50–249 total',
      sub: '2–5 splits · Vintage pewter cups, walnut & easel plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Major Event',
      range: '250–899 total',
      sub: '6–16 splits · Track sculptures, glass blocks & standoff shields',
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
      sub: 'Shop classics, Little League, resin pistons & club plaques',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Medium Split',
      range: '20–39 cars',
      sub: 'Vintage pewter cups, walnut & standing easel plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Major Split',
      range: '40–51 cars',
      sub: 'Track-ribbon sculptures, acrylic blocks & glass shields',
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
      sub: 'Shop classics, Little League, resin pistons & club plaques',
      icon: '🧒',
    },
    {
      key: 'medium',
      title: 'Medium Class',
      range: '10–19 in class',
      sub: 'Vintage pewter cups, walnut & standing easel plaques',
      icon: '🏛️',
    },
    {
      key: 'major',
      title: 'Large Class',
      range: '20–39 in class',
      sub: 'Track-ribbon sculptures, acrylic blocks & glass shields',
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

  if (duration >= 1400 || RE_24H.test(hay)) {
    return { splitCount: 32, isEstimated: true }
  }
  if (duration >= 700 || RE_12H.test(hay)) {
    return { splitCount: 24, isEstimated: true }
  }
  if (
    hay.includes('special event') ||
    hay.includes('petit le mans') ||
    hay.includes('suzuka 10') ||
    RE_GLEN_6.test(hay) ||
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
  if (hay.includes('le mans') && !hay.includes('petit') && (duration >= 1000 || RE_24H.test(hay))) {
    return 'lemans-24'
  }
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
  if (hay.includes('watkins glen') || hay.includes('hours of the glen') || RE_GLEN_6.test(hay)) {
    return 'glen-6'
  }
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

const PLAQUE_ARCHETYPES = new Set<ClubhouseArchetype>([
  ...WALL_ARCHETYPES,
  'standing-mini-plaque',
  'standing-walnut-plaque',
  'standing-dent-plaque',
  'standing-acrylic-block',
  'standing-acrylic-dent-block',
  'standing-monumental-plaque',
])

const DENTISTRY_ARCHETYPES = new Set<ClubhouseArchetype>([
  'mini-tooth',
  'mini-dent-plaque',
  'standing-dent-plaque',
  'standing-acrylic-dent-block',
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

/**
 * Identifies iRacing Special Events & marquee endurance classics (10h+ endurance races,
 * bespoke Crown Jewels, marquee named events, or explicit "Special Event" series/titles).
 * Special events always award physical standing trophies rather than plaques.
 */
export function isSpecialClubhouseEvent(item: TrophyDisplayItem): boolean {
  if (item.isMarquee || matchBespokeCrownJewel(item) !== null) {
    return true
  }
  const hay = `${item.eventName} ${item.seriesName ?? ''}`.toLowerCase()
  return hay.includes('special event')
}

export function resolveClubhouseAwardVisual(
  item: TrophyDisplayItem,
  focusKind: TrophyKind,
  tier: TrophyTier,
  bucket: ClubhouseSizeBucket,
  options?: { forceShelf?: boolean; boostShelfPlaques?: boolean; plaquesAlwaysOnWall?: boolean }
): ClubhouseAwardVisual {
  const forceShelf = options?.forceShelf ?? false
  const boostShelfPlaques = options?.boostShelfPlaques ?? false
  const plaquesAlwaysOnWall = options?.plaquesAlwaysOnWall ?? false
  const seed = hashClubhouseSeed(item.subsessionId + (focusKind === 'DENTISTRY' ? 9973 : 0))
  const colVar = COLUMN_COLORS[seed % COLUMN_COLORS.length]
  const baseVar = BASE_MATERIALS[(seed >>> 4) % BASE_MATERIALS.length]
  const tiltDeg = (((seed >>> 8) % 5) - 2) * 0.85
  const bespokeKey = matchBespokeCrownJewel(item)
  const isSpecial = isSpecialClubhouseEvent(item)
  // Special Events, Crown Jewels, and all Gold finishes (P1 / Gold Dentistry) always earn
  // physical standing trophies; Silver & Bronze series finishes roll a weighted organic mix
  // of plaques and smaller trophies.
  const mustBeTrophy = isSpecial || tier === 'GOLD'

  // Layer 1: Bespoke Crown Jewels (always physical trophies, never plaques)
  if (bespokeKey && (bucket === 'monumental' || bucket === 'major')) {
    if (focusKind === 'DENTISTRY') {
      // Give monumental/major bespoke Dentistry awards full-sized distinct heirlooms (never small!)
      const arch: ClubhouseArchetype =
        bucket === 'monumental' ? 'crowned-molar' : 'ornate-molar-chalice'
      return {
        layer: 'Layer 1 · Bespoke Crown Jewel',
        isBespoke: true,
        isPlaque: false,
        bucket,
        placement: 'shelf',
        archetype: arch,
        variantDesc: `${item.eventName} · ${formatTrophyTierLabel(tier)} ${
          arch === 'crowned-molar' ? 'Crowned Molar Heirloom' : 'Ornate Enamel Molar Chalice'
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
      isPlaque: false,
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

  // Layer 2: Dentistry procedural pool (Gold & Special Events -> physical molars; Silver/Bronze series -> weighted plaques + molars)
  if (focusKind === 'DENTISTRY') {
    if (bucket === 'small') {
      const opts: ClubhouseArchetype[] = mustBeTrophy
        ? ['mini-tooth']
        : plaquesAlwaysOnWall
          ? ['mini-dent-plaque', 'mini-dent-plaque', 'mini-tooth']
          : forceShelf
            ? ['standing-dent-plaque', 'standing-dent-plaque', 'mini-tooth']
            : boostShelfPlaques
              ? ['standing-dent-plaque', 'mini-dent-plaque', 'standing-dent-plaque', 'mini-tooth']
              : ['mini-dent-plaque', 'standing-dent-plaque', 'mini-tooth']
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Small Shop Pool',
        isBespoke: false,
        isPlaque: PLAQUE_ARCHETYPES.has(arch),
        bucket,
        placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'mini-tooth'
            ? `Little League “Good Brush” Tooth (${baseVar.name})`
            : arch === 'standing-dent-plaque'
              ? 'Standing Walnut Dentistry Easel Plaque'
              : 'Humble Clean-Drive Club Wall Plaque',
        tier,
        colVar,
        baseVar,
        tiltDeg: WALL_ARCHETYPES.has(arch) ? tiltDeg : 0,
        patina: '',
        ribbonVariant: 0,
      }
    }
    if (bucket === 'medium') {
      const opts: ClubhouseArchetype[] = mustBeTrophy
        ? ['porcelain-molar']
        : plaquesAlwaysOnWall
          ? ['walnut-dent-wall', 'acrylic-dent-wall', 'walnut-dent-wall', 'porcelain-molar']
          : forceShelf
            ? ['standing-dent-plaque', 'standing-dent-plaque', 'porcelain-molar']
            : boostShelfPlaques
              ? ['walnut-dent-wall', 'standing-dent-plaque', 'acrylic-dent-wall', 'porcelain-molar']
              : ['walnut-dent-wall', 'standing-dent-plaque', 'acrylic-dent-wall', 'porcelain-molar']
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Regional Club Pool',
        isBespoke: false,
        isPlaque: PLAQUE_ARCHETYPES.has(arch),
        bucket,
        placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'standing-dent-plaque'
            ? 'Standing Desktop Walnut Dentistry Plaque'
            : arch === 'porcelain-molar'
              ? `Glazed Porcelain Molar on ${baseVar.name}`
              : arch === 'acrylic-dent-wall'
                ? 'Smoked-Glass Standoff Clean-Drive Wall Shield'
                : 'Beveled Walnut Dentistry Wall Plaque',
        tier,
        colVar,
        baseVar,
        tiltDeg: WALL_ARCHETYPES.has(arch) ? tiltDeg : 0,
        patina: arch === 'acrylic-dent-wall' ? '' : 'patina-warm',
        ribbonVariant: 0,
      }
    }
    if (bucket === 'major') {
      const opts: ClubhouseArchetype[] = mustBeTrophy
        ? ['ornate-molar-chalice']
        : plaquesAlwaysOnWall
          ? ['acrylic-dent-wall', 'walnut-dent-wall', 'ornate-molar-chalice']
          : forceShelf
            ? ['standing-acrylic-dent-block', 'standing-acrylic-dent-block', 'ornate-molar-chalice']
            : boostShelfPlaques
              ? [
                  'standing-acrylic-dent-block',
                  'acrylic-dent-wall',
                  'standing-acrylic-dent-block',
                  'ornate-molar-chalice',
                ]
              : ['acrylic-dent-wall', 'standing-acrylic-dent-block', 'ornate-molar-chalice']
      const arch = opts[seed % opts.length]
      return {
        layer: 'Layer 2 · Major Motorsport Pool',
        isBespoke: false,
        isPlaque: PLAQUE_ARCHETYPES.has(arch),
        bucket,
        placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
        archetype: arch,
        variantDesc:
          arch === 'acrylic-dent-wall'
            ? 'Smoked-Glass Standoff Clean-Drive Wall Shield'
            : arch === 'walnut-dent-wall'
              ? 'Beveled Walnut Dentistry Wall Plaque'
              : arch === 'standing-acrylic-dent-block'
                ? 'Freestanding Beveled Smoked-Crystal Clean-Drive Block'
                : 'Ornate Enamel-Collar Molar Chalice',
        tier,
        colVar,
        baseVar,
        tiltDeg: WALL_ARCHETYPES.has(arch) ? tiltDeg : 0,
        patina: arch === 'walnut-dent-wall' ? 'patina-warm' : '',
        ribbonVariant: 0,
      }
    }
    const monumentalDentArch: ClubhouseArchetype =
      !mustBeTrophy && !plaquesAlwaysOnWall && boostShelfPlaques && seed % 2 === 0
        ? 'standing-acrylic-dent-block'
        : 'crowned-molar'
    return {
      layer: 'Layer 2 · Monumental Fallback',
      isBespoke: false,
      isPlaque: PLAQUE_ARCHETYPES.has(monumentalDentArch),
      bucket,
      placement: 'shelf',
      archetype: monumentalDentArch,
      variantDesc:
        monumentalDentArch === 'standing-acrylic-dent-block'
          ? 'Optical-Crystal Clean-Drive Monolith'
          : 'Monumental Crowned Molar Heirloom',
      tier,
      colVar,
      baseVar,
      tiltDeg: 0,
      patina: '',
      ribbonVariant: 0,
    }
  }

  // Layer 2: Podium procedural pools (Gold & Special Events -> physical cups/sculptures; Silver/Bronze series -> weighted plaques + cups)
  if (bucket === 'small') {
    const opts: ClubhouseArchetype[] = mustBeTrophy
      ? ['little-league', 'resin-piston', 'steering-wheel', 'mini-flag-cup']
      : plaquesAlwaysOnWall
        ? [
            'mini-shop-plaque',
            'mini-shop-plaque',
            'little-league',
            'resin-piston',
            'mini-shop-plaque',
          ]
        : forceShelf
          ? [
              'standing-mini-plaque',
              'standing-mini-plaque',
              'little-league',
              'resin-piston',
              'steering-wheel',
            ]
          : boostShelfPlaques
            ? [
                'standing-mini-plaque',
                'mini-shop-plaque',
                'standing-mini-plaque',
                'little-league',
                'resin-piston',
              ]
            : [
                'mini-shop-plaque',
                'standing-mini-plaque',
                'little-league',
                'resin-piston',
                'steering-wheel',
              ]
    const arch = opts[seed % opts.length]
    const names: Record<string, string> = {
      'little-league': `Little League Fluted Column · ${colVar.name} on ${baseVar.name}`,
      'resin-piston': `Cast-Resin Engine Piston · ${baseVar.name}`,
      'standing-mini-plaque': 'Beveled Walnut Tabletop Easel Plaque',
      'steering-wheel': `Vintage Drilled Wood-Rim Steering Wheel · ${baseVar.name}`,
      'mini-flag-cup': `Cast-Metal Laurel Shop Riser · ${colVar.name}`,
      'mini-shop-plaque': 'Small Local Club Wall Plaque',
    }
    return {
      layer: 'Layer 2 · Small Shop Pool',
      isBespoke: false,
      isPlaque: PLAQUE_ARCHETYPES.has(arch),
      bucket,
      placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg: WALL_ARCHETYPES.has(arch) ? tiltDeg : 0,
      patina: '',
      ribbonVariant: 0,
    }
  }

  if (bucket === 'medium') {
    const opts: ClubhouseArchetype[] = mustBeTrophy
      ? ['pewter-loving-cup', 'wood-column-chalice', 'club-decanter']
      : plaquesAlwaysOnWall
        ? [
            'vintage-brass-wall',
            'walnut-wall-plaque',
            'brass-shield-wall',
            'pewter-loving-cup',
            'wood-column-chalice',
          ]
        : forceShelf
          ? [
              'standing-walnut-plaque',
              'standing-walnut-plaque',
              'pewter-loving-cup',
              'wood-column-chalice',
              'club-decanter',
            ]
          : boostShelfPlaques
            ? [
                'vintage-brass-wall',
                'standing-walnut-plaque',
                'walnut-wall-plaque',
                'standing-walnut-plaque',
                'brass-shield-wall',
                'pewter-loving-cup',
              ]
            : [
                'walnut-wall-plaque',
                'vintage-brass-wall',
                'brass-shield-wall',
                'standing-walnut-plaque',
                'pewter-loving-cup',
                'club-decanter',
              ]
    const arch = opts[seed % opts.length]
    const patina: ClubhousePatina = seed % 2 === 0 ? 'patina-antique' : 'patina-warm'
    const names: Record<string, string> = {
      'pewter-loving-cup': `Antique Tarnished Pewter Loving Cup · ${baseVar.name}`,
      'wood-column-chalice': `Turned Walnut Spindle Cup · ${patina === 'patina-antique' ? 'Aged' : 'Satin'}`,
      'standing-walnut-plaque': 'Standing Desktop Walnut Checkered-Crest Plaque',
      'walnut-wall-plaque': 'Beveled Walnut & Checkered Crest Wall Plaque',
      'brass-shield-wall': 'Heraldic Brass Shield on Dark Oak',
      'club-decanter': 'Classic Motorsport Club Goblet',
      'vintage-brass-wall': 'Oxidized Brass Plate on Scratched Mahogany',
    }
    return {
      layer: 'Layer 2 · Regional Club Pool',
      isBespoke: false,
      isPlaque: PLAQUE_ARCHETYPES.has(arch),
      bucket,
      placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg: WALL_ARCHETYPES.has(arch) ? tiltDeg : 0,
      patina,
      ribbonVariant: 0,
    }
  }

  if (bucket === 'major') {
    const opts: ClubhouseArchetype[] = mustBeTrophy
      ? ['track-ribbon', 'rac-fluted-cup', 'crystal-obelisk']
      : plaquesAlwaysOnWall
        ? [
            'acrylic-podium-wall',
            'brass-shield-wall',
            'track-ribbon',
            'acrylic-podium-wall',
            'rac-fluted-cup',
          ]
        : forceShelf
          ? [
              'standing-acrylic-block',
              'standing-acrylic-block',
              'track-ribbon',
              'rac-fluted-cup',
              'crystal-obelisk',
            ]
          : boostShelfPlaques
            ? [
                'standing-acrylic-block',
                'acrylic-podium-wall',
                'standing-acrylic-block',
                'track-ribbon',
                'rac-fluted-cup',
              ]
            : [
                'acrylic-podium-wall',
                'standing-acrylic-block',
                'track-ribbon',
                'rac-fluted-cup',
                'crystal-obelisk',
              ]
    const arch = opts[seed % opts.length]
    const ribbonVariant = seed % 3
    const names: Record<string, string> = {
      'track-ribbon': `Monaco-Style Circuit Ribbon Sculpture · Variant #${ribbonVariant + 1}`,
      'rac-fluted-cup': 'Tall RAC Fluted Championship Chalice',
      'standing-acrylic-block': 'Freestanding Beveled Smoked-Crystal Award Block',
      'crystal-obelisk': 'Faceted Smoked-Crystal Obelisk',
      'acrylic-podium-wall': 'Laser-Etched Frosted-Glass Standoff Wall Plaque',
      'brass-shield-wall': 'Heraldic Brass Shield on Dark Oak',
    }
    return {
      layer: 'Layer 2 · Major Motorsport Pool',
      isBespoke: false,
      isPlaque: PLAQUE_ARCHETYPES.has(arch),
      bucket,
      placement: WALL_ARCHETYPES.has(arch) ? 'wall' : 'shelf',
      archetype: arch,
      variantDesc: names[arch],
      tier,
      colVar,
      baseVar,
      tiltDeg: arch === 'brass-shield-wall' ? tiltDeg : 0,
      patina: arch === 'brass-shield-wall' ? 'patina-warm' : '',
      ribbonVariant,
    }
  }

  const monumentalOpts: ClubhouseArchetype[] =
    mustBeTrophy || plaquesAlwaysOnWall
      ? ['monumental-urn', 'lemans-24']
      : boostShelfPlaques
        ? [
            'standing-monumental-plaque',
            'monumental-urn',
            'standing-monumental-plaque',
            'lemans-24',
          ]
        : ['monumental-urn', 'lemans-24', 'standing-monumental-plaque']
  const fallbackArch = monumentalOpts[seed % monumentalOpts.length]
  return {
    layer: 'Layer 2 · Monumental Fallback',
    isBespoke: false,
    isPlaque: PLAQUE_ARCHETYPES.has(fallbackArch),
    bucket,
    placement: 'shelf',
    archetype: fallbackArch,
    variantDesc:
      fallbackArch === 'standing-monumental-plaque'
        ? 'Framed Walnut & Velvet Shadow-Box Championship Plaque'
        : fallbackArch === 'monumental-urn'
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
  typeFilter: TrophyRoomTypeFilter = 'all',
  plaqueLayout: TrophyClubhousePlaqueLayout = DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT
): ClubhouseWallEntry[] {
  const entries: ClubhouseWallEntry[] = []
  const boostShelfPlaques = plaqueLayout === 'top-and-shelf'
  const plaquesAlwaysOnWall = plaqueLayout === 'nailed-above'

  const pushEntry = (
    item: TrophyDisplayItem,
    focusKind: TrophyKind,
    tier: TrophyTier,
    pairedRaceId: string | null,
    forceShelf: boolean
  ) => {
    const { splitCount, isEstimated } = resolveEstimatedSplits(item)
    const { bucket, metricValue, shortTag } = classifyClubhouseBucket(item, sizeMetric, splitCount)
    const visual = resolveClubhouseAwardVisual(item, focusKind, tier, bucket, {
      forceShelf,
      boostShelfPlaques,
      plaquesAlwaysOnWall,
    })
    entries.push({
      key: `${item.raceResultId}:${focusKind}`,
      item,
      focusKind,
      tier,
      pairedRaceId,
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
    const isPairedFull = dualLayout === 'paired-full' && hasP && hasD
    // In 'mixed' and 'nailed-above' modes, nailed wall plaques hang directly inside or above
    // each shelf bay, so Silver/Bronze regular-series awards can roll wall plaques naturally
    // (while Gold finishes and Special Events are always standing trophies).
    // In 'top-and-shelf' and 'alternating', keep both halves of a dual pair on the oak shelf.
    const forceShelfForPair =
      isPairedFull && plaqueLayout !== 'mixed' && plaqueLayout !== 'nailed-above'

    if (hasP && item.podium) {
      pushEntry(
        item,
        'PODIUM',
        item.podium.tier,
        isPairedFull ? item.raceResultId : null,
        forceShelfForPair
      )
    }
    if (hasD && item.dentistry) {
      pushEntry(
        item,
        'DENTISTRY',
        item.dentistry.tier,
        isPairedFull ? item.raceResultId : null,
        forceShelfForPair
      )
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
  const dualW = entry.pairedRaceId ? 10 : 0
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

/**
 * Groups paired full-size dual awards (`pairedRaceId !== null`) into atomic units so
 * Highlights, Shuffle, and Wall Bays keep a race's Podium trophy and Dentistry trophy
 * standing side-by-side instead of splitting them across pages or dropping half a pair.
 */
function groupIntoAtomicUnits(entries: readonly ClubhouseWallEntry[]): ClubhouseWallEntry[][] {
  const units: ClubhouseWallEntry[][] = []
  const byPairedRace = new Map<string, ClubhouseWallEntry[]>()

  for (const entry of entries) {
    if (!entry.pairedRaceId) {
      units.push([entry])
      continue
    }
    const existing = byPairedRace.get(entry.pairedRaceId)
    if (existing) {
      existing.push(entry)
    } else {
      const pair = [entry]
      byPairedRace.set(entry.pairedRaceId, pair)
      units.push(pair)
    }
  }
  return units
}

export function curateClubhouseEntries(
  allEntries: readonly ClubhouseWallEntry[],
  curation: TrophyClubhouseCuration,
  options: {
    shuffleNonce: number
    pinSpecials: boolean
    bayIndex: number
    capacity?: number
    plaqueLayout?: TrophyClubhousePlaqueLayout
  }
): CuratedClubhouseResult {
  const cap = options.capacity ?? CLUBHOUSE_SHELF_CAPACITY
  const plaqueLayout = options.plaqueLayout ?? DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT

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

  const units = groupIntoAtomicUnits(allEntries)

  if (curation === 'bays') {
    const bays: ClubhouseWallEntry[][] = []
    let current: ClubhouseWallEntry[] = []
    for (const unit of units) {
      if (current.length > 0 && current.length + unit.length > cap) {
        bays.push(current)
        current = []
      }
      current.push(...unit)
    }
    if (current.length > 0) bays.push(current)

    const totalBays = Math.max(1, bays.length)
    const clampedBayIndex = Math.max(0, Math.min(totalBays - 1, options.bayIndex))
    return {
      shown: bays[clampedBayIndex] ?? [],
      totalBays,
      clampedBayIndex,
      modeNote: `Wall Bay ${clampedBayIndex + 1} of ${totalBays}`,
    }
  }

  if (curation === 'shuffle') {
    const pinnedUnits: ClubhouseWallEntry[][] = []
    if (options.pinSpecials) {
      for (const unit of units) {
        if (!unit.some((e) => e.visual.isBespoke)) continue
        pinnedUnits.push(unit)
        if (pinnedUnits.length >= 3) break
      }
    }
    const pinnedKeys = new Set(pinnedUnits.flatMap((u) => u.map((e) => e.key)))
    const restUnits = units.filter((u) => !u.some((e) => pinnedKeys.has(e.key)))

    const unitHash = (u: ClubhouseWallEntry[]) =>
      hashClubhouseSeed(
        u[0].item.subsessionId +
          (u[0].focusKind === 'DENTISTRY' ? 9973 : 0) +
          options.shuffleNonce * 7919
      )
    restUnits.sort((a, b) => unitHash(a) - unitHash(b))

    const picked: ClubhouseWallEntry[] = []
    for (const unit of [...pinnedUnits, ...restUnits]) {
      if (picked.length + unit.length > cap && picked.length > 0) continue
      picked.push(...unit)
      if (picked.length >= cap) break
    }

    return {
      shown: picked,
      totalBays: 1,
      clampedBayIndex: 0,
      modeNote: options.pinSpecials
        ? `Shuffled mix (${pinnedUnits.length} Crown Jewel${pinnedUnits.length === 1 ? '' : 's'} pinned)`
        : 'Full random shelf restock',
    }
  }

  // Default: 'curated' — Best Highlights + balanced plaques (wall + shelf) + zero-repeat pass
  const unitScore = (u: ClubhouseWallEntry[]) => Math.max(...u.map(prestigeScore))
  const sortedUnits = [...units].sort((a, b) => unitScore(b) - unitScore(a))

  const wallUnits = sortedUnits.filter((u) => u.some((e) => e.visual.placement === 'wall'))
  const shelfPlaqueUnits = sortedUnits.filter((u) =>
    u.some((e) => e.visual.placement === 'shelf' && e.visual.isPlaque)
  )
  const smallUnits = sortedUnits.filter((u) =>
    u.some((e) => e.visual.bucket === 'small' && e.visual.placement === 'shelf')
  )

  const picked: ClubhouseWallEntry[] = []
  const seenKeys = new Set<string>()
  const seenArchetypes = new Set<ClubhouseArchetype>()

  const addUnit = (unit: ClubhouseWallEntry[], requireUniqueArchetype: boolean) => {
    if (unit.some((e) => seenKeys.has(e.key))) return
    if (picked.length + unit.length > cap) return
    if (requireUniqueArchetype && unit.some((e) => seenArchetypes.has(e.visual.archetype))) return
    for (const e of unit) {
      seenKeys.add(e.key)
      seenArchetypes.add(e.visual.archetype)
      picked.push(e)
    }
  }

  const wallTarget =
    plaqueLayout === 'nailed-above' || plaqueLayout === 'alternating'
      ? 6
      : plaqueLayout === 'top-and-shelf'
        ? 3
        : 4
  const shelfPlaqueTarget =
    plaqueLayout === 'nailed-above' ? 0 : plaqueLayout === 'top-and-shelf' ? 4 : 2

  // 1) Guarantee nailed wall plaques (more in nailed-above & alternating so every shelf bay gets plaques)
  for (const u of wallUnits) {
    if (picked.filter((p) => p.visual.placement === 'wall').length >= wallTarget) break
    addUnit(u, true)
  }
  if (plaqueLayout === 'nailed-above' || plaqueLayout === 'alternating') {
    for (const u of wallUnits) {
      if (picked.filter((p) => p.visual.placement === 'wall').length >= wallTarget) break
      addUnit(u, false)
    }
  }

  // 2) Guarantee freestanding shelf plaques mixed onto the oak shelves
  for (const u of shelfPlaqueUnits) {
    if (
      picked.filter((p) => p.visual.placement === 'shelf' && p.visual.isPlaque).length >=
      shelfPlaqueTarget
    ) {
      break
    }
    addUnit(u, true)
  }
  if (plaqueLayout === 'top-and-shelf') {
    for (const u of shelfPlaqueUnits) {
      if (
        picked.filter((p) => p.visual.placement === 'shelf' && p.visual.isPlaque).length >=
        shelfPlaqueTarget
      ) {
        break
      }
      addUnit(u, false)
    }
  }

  // 3) Guarantee up to 2 charming small-grid shop trophies on the shelves for scale contrast
  for (const u of smallUnits) {
    if (
      picked.filter((p) => p.visual.bucket === 'small' && p.visual.placement === 'shelf').length >=
      2
    ) {
      break
    }
    addUnit(u, true)
  }
  // 4) Fill remaining slots with distinct top Crown Jewels & dual pairs
  for (const u of sortedUnits) addUnit(u, true)
  // 5) Backfill remaining slots if still under capacity
  for (const u of sortedUnits) addUnit(u, false)

  return {
    shown: picked,
    totalBays: 1,
    clampedBayIndex: 0,
    modeNote: `Curated mix of plaques & trophies (${picked.length} of ${allEntries.length})`,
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
      { value: 'pewter-loving-cup', label: 'Antique Tarnished Pewter Loving Cup (Medium)' },
      { value: 'wood-column-chalice', label: 'Turned Wood Spindle Cup (Medium)' },
      { value: 'club-decanter', label: 'Motorsport Club Goblet (Medium)' },
      { value: 'track-ribbon', label: 'Monaco-Style Circuit Ribbon Sculpture (Major)' },
      { value: 'rac-fluted-cup', label: 'Tall RAC Fluted Chalice (Major)' },
      { value: 'crystal-obelisk', label: 'Faceted Crystal Obelisk (Major)' },
      { value: 'monumental-urn', label: 'Monumental 3-Tier Championship Urn (Massive)' },
    ],
  },
  {
    groupLabel: 'Layer 2 · Freestanding Shelf Plaques',
    options: [
      { value: 'standing-mini-plaque', label: 'Leaning Oak Club Easel Plaque (Small)' },
      { value: 'standing-walnut-plaque', label: 'Standing Desktop Walnut Podium Plaque (Medium)' },
      { value: 'standing-dent-plaque', label: 'Standing Desktop Walnut Dentistry Plaque (Medium)' },
      { value: 'standing-acrylic-block', label: 'Freestanding Beveled Acrylic Block (Major)' },
      {
        value: 'standing-acrylic-dent-block',
        label: 'Freestanding Acrylic Clean-Drive Block (Major)',
      },
      {
        value: 'standing-monumental-plaque',
        label: 'Framed Walnut & Velvet Shadow-Box Plaque (Massive)',
      },
    ],
  },
  {
    groupLabel: 'Layer 2 · Wall-Mounted Plaques',
    options: [
      { value: 'mini-shop-plaque', label: 'Small Local Club Plaque (Small)' },
      { value: 'mini-dent-plaque', label: 'Small Local Clean-Drive Plaque (Small)' },
      { value: 'vintage-brass-wall', label: 'Oxidized Brass on Mahogany (Medium)' },
      { value: 'walnut-wall-plaque', label: 'Beveled Walnut Checkered Plaque (Medium)' },
      { value: 'brass-shield-wall', label: 'Heraldic Brass Shield on Oak (Medium)' },
      { value: 'acrylic-podium-wall', label: 'Smoked-Glass Standoff Plaque (Major)' },
      { value: 'walnut-dent-wall', label: 'Beveled Walnut Dentistry Plaque (Medium)' },
      { value: 'acrylic-dent-wall', label: 'Frosted-Glass Clean-Drive Shield (Major)' },
    ],
  },
  {
    groupLabel: 'Layer 2 · Dentistry Shelf Trophies',
    options: [
      { value: 'mini-tooth', label: 'Little League “Good Brush” Tooth (Small)' },
      { value: 'porcelain-molar', label: 'Glazed Porcelain Molar (Medium)' },
      { value: 'ornate-molar-chalice', label: 'Emerald-Ringed Molar Chalice (Major)' },
      { value: 'crowned-molar', label: 'Crowned Molar Heirloom (Massive)' },
    ],
  },
] as const

const WORKSHOP_STYLE_LABEL_MAP = new Map<ClubhouseWorkshopStyleChoice, string>(
  CLUBHOUSE_WORKSHOP_STYLE_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label] as const))
)

export interface ClubhouseWorkshopInput {
  sizeMetric: TrophyClubhouseSizeMetric
  sliderValue: number
  styleChoice: ClubhouseWorkshopStyleChoice
  tier: TrophyTier
  variantSeed: number
  showDualPair: boolean
  clubName?: string | null
}

export interface ClubhouseWorkshopPreview {
  primary: ClubhouseWallEntry
  pairedDentistry: ClubhouseWallEntry | null
}

export function buildClubhouseWorkshopPreview(
  input: ClubhouseWorkshopInput
): ClubhouseWorkshopPreview {
  const { sizeMetric, sliderValue, styleChoice, tier, variantSeed, showDualPair, clubName } = input
  const normalizedClub = clubName?.trim() || null

  let splitCount = 1
  let carsOverall = 40
  let carsInClass = 16
  if (sizeMetric === 'all-splits') {
    if (sliderValue <= 58) {
      splitCount = 1
      carsOverall = Math.max(6, sliderValue)
    } else {
      splitCount = Math.max(2, Math.ceil(sliderValue / 58))
      carsOverall = Math.max(10, Math.ceil(sliderValue / splitCount))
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
    'glen-6': 'Watkins Glen 6 Hours',
    'spa-24': 'Spa 24 Hours',
  }

  const bucketDefaultTitles: Record<ClubhouseSizeBucket, string> = {
    small: 'Production Endurance Split',
    medium: 'GT Endurance Club 4h',
    major: 'IMSA Premier 6 Hours',
    monumental: 'Endurance 24h Special',
  }

  const fallbackChampionshipTitle = normalizedClub
    ? `${normalizedClub} Endurance Championship`
    : 'Club Endurance Championship'

  const eventName =
    styleChoice !== 'AUTO_PODIUM' && styleChoice !== 'AUTO_DENTISTRY'
      ? (bespokeEventTitles[styleChoice] ?? fallbackChampionshipTitle)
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
    teamName: normalizedClub ? `${normalizedClub} - Carbon` : 'Team - Carbon',
    trackName: 'Workshop Bench',
    trackConfig: null,
    carClassName: 'GT3',
    startTime,
    seasonLabel: '2026 S3',
    strengthOfField: 2650,
    finishPositionInClass: finishPosition,
    carsInClass,
    carsOverall,
    splitCount,
    raceDurationMins: 360,
    lapsComplete: 210,
    incidents: focusKind === 'DENTISTRY' || showDualPair ? Math.round(dentRate * 6) : null,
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
      focusKind === 'DENTISTRY' || showDualPair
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
    isDual: focusKind === 'PODIUM' && showDualPair,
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
    visual = resolveClubhouseAwardVisual(syntheticItem, focusKind, tier, bucket, {
      forceShelf: showDualPair && focusKind === 'PODIUM',
    })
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
      isPlaque: PLAQUE_ARCHETYPES.has(styleChoice),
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

  const canPair = focusKind === 'PODIUM' && showDualPair && visual.placement === 'shelf'

  const primary: ClubhouseWallEntry = {
    key: `workshop-preview:${focusKind}`,
    item: syntheticItem,
    focusKind,
    tier,
    pairedRaceId: canPair ? 'workshop-preview' : null,
    visual,
    estimatedSplits: splitCount,
    splitsIsEstimated: false,
    metricValue,
    shortTag,
  }

  let pairedDentistry: ClubhouseWallEntry | null = null
  if (canPair) {
    const dentVisual = resolveClubhouseAwardVisual(syntheticItem, 'DENTISTRY', tier, bucket, {
      forceShelf: true,
    })
    pairedDentistry = {
      key: 'workshop-preview:DENTISTRY',
      item: syntheticItem,
      focusKind: 'DENTISTRY',
      tier,
      pairedRaceId: 'workshop-preview',
      visual: dentVisual,
      estimatedSplits: splitCount,
      splitsIsEstimated: false,
      metricValue,
      shortTag,
    }
  }

  return { primary, pairedDentistry }
}
