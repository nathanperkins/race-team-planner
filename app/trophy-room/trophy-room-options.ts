import {
  DEFAULT_CLUBHOUSE_CURATION,
  DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  DEFAULT_CLUBHOUSE_JITTER,
  DEFAULT_CLUBHOUSE_LABELS,
  DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  DEFAULT_CLUBHOUSE_SIZE_METRIC,
  DEFAULT_TROPHY_BORDER_STYLE,
  DEFAULT_TROPHY_ICON_STYLE,
  DEFAULT_TROPHY_PLAQUES_SPECIALS,
  DEFAULT_TROPHY_SURFACE_STYLE,
  parseClubhouseCurationParam,
  parseClubhouseDualLayoutParam,
  parseClubhouseJitterParam,
  parseClubhouseLabelsParam,
  parseClubhousePlaqueLayoutParam,
  parseClubhouseSizeMetricParam,
  parseTrophyBorderStyleParam,
  parseTrophyIconStyleParam,
  parseTrophyPlaquesSpecialsParam,
  parseTrophySurfaceStyleParam,
  type TrophyBorderStyle,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhouseJitter,
  type TrophyClubhouseLabels,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyIconStyle,
  type TrophyPlaquesSpecialsLayout,
  type TrophyRoomFilterState,
  type TrophyRoomRawSearchParams,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import type {
  ClubhouseViewOptions,
  PartialViewOptionsByView,
  PlaquesViewOptions,
  StoredViewOptionsByView,
  WallViewOptions,
} from './types'

export const DEFAULT_CLUBHOUSE_OPTIONS: ClubhouseViewOptions = Object.freeze({
  sizeMetric: DEFAULT_CLUBHOUSE_SIZE_METRIC,
  dualLayout: DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  curation: DEFAULT_CLUBHOUSE_CURATION,
  plaqueLayout: DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  jitter: DEFAULT_CLUBHOUSE_JITTER,
  labels: DEFAULT_CLUBHOUSE_LABELS,
})

export const DEFAULT_PLAQUES_OPTIONS: PlaquesViewOptions = Object.freeze({
  iconStyle: DEFAULT_TROPHY_ICON_STYLE,
  borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
  surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
  specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
})

export const DEFAULT_WALL_OPTIONS: WallViewOptions = Object.freeze({
  iconStyle: DEFAULT_TROPHY_ICON_STYLE,
  borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
  surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
  specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
})

export const DEFAULT_VIEW_OPTIONS_BY_VIEW: StoredViewOptionsByView = Object.freeze({
  clubhouse: DEFAULT_CLUBHOUSE_OPTIONS,
  plaques: DEFAULT_PLAQUES_OPTIONS,
  wall: DEFAULT_WALL_OPTIONS,
})

export const VIEW_PREFERENCE_STORAGE_KEY = 'srg:trophy-room:view'
export const VIEW_OPTIONS_STORAGE_KEY = 'srg:trophy-room:view-options:v2'

export const VIEW_OPTION_TOOLTIPS: Record<TrophyRoomViewMode, string> = {
  plaques: 'Engraved metallic award plaques grouped by season.',
  wall: 'Compact heritage list organized by season with optional hero banner.',
  clubhouse:
    'Weathered 2D racing clubhouse wall with realistic trophies & plaques scaled by event size.',
}

export const VIEW_TITLES: Record<TrophyRoomViewMode, string> = {
  plaques: 'Metallic Plaques',
  wall: 'Heritage Wall',
  clubhouse: 'Clubhouse Wall',
}

export const CLUBHOUSE_SIZE_TOOLTIPS: Record<TrophyClubhouseSizeMetric, string> = {
  'all-splits':
    'Scales trophy size by total cars across all splits (uses synced iRacing split counts, falling back to estimates for older results).',
  overall: 'Scales trophy size by the total cars competing in our split (all classes combined).',
  'in-class': 'Scales trophy size strictly by the number of cars in our car class.',
}

export const CLUBHOUSE_DUAL_TOOLTIPS: Record<TrophyClubhouseDualLayout, string> = {
  'paired-full':
    'Shows both a full-sized Podium trophy and a full-sized Dentistry trophy side-by-side on the same shelf.',
  'own-shelf':
    'Displays Podium trophies on upper oak shelves and gives Clean Driving (Dentistry) awards their own shelf below.',
}

export const CLUBHOUSE_CURATION_TOOLTIPS: Record<TrophyClubhouseCuration, string> = {
  curated:
    'Curates a realistic 16-award clubhouse wall mixing Crown Jewels, plaques, and small shop cups without repeating styles.',
  shuffle: 'Randomly restocks the shelves with a fresh 16-award mix (optionally pinning specials).',
  bays: 'Paginates your full trophy collection into browsable 16-award wall bays.',
  all: 'Stacks every matching award onto as many shelves as needed.',
}

export const CLUBHOUSE_PLAQUE_TOOLTIPS: Record<TrophyClubhousePlaqueLayout, string> = {
  'nailed-above':
    'All plaques are nailed directly to the cinderblock wall above each oak trophy shelf — only trophies sit on the wood.',
  mixed:
    'Nailed wall plaques hang right behind each shelf bay between trophies, alongside freestanding plaques on the wood.',
  'top-and-shelf':
    'Classic nailed wall-mount plaque row at the top plus freestanding easel and crystal plaques mixed onto every shelf below.',
  alternating:
    'Alternates dedicated cinderblock wall-mount plaque rows between heavy oak trophy shelves.',
}

export const CLUBHOUSE_JITTER_TOOLTIPS: Record<TrophyClubhouseJitter, string> = {
  none: 'Ruler-straight spacing, level nails, and uniform shelf alignment (zero jitter).',
  subtle: 'Gentle hand-placed horizontal spacing, slight nail-height stagger, and soft tilt.',
  'lived-in':
    'Authentic clubhouse scatter — varied gaps between trophies, uneven nail heights, subtle plank depth, and casual crooked hangs.',
  chaotic:
    'Heavy packed-garage scatter with wider spacing swings, bolder nail-height steps, and livelier angles.',
}

export const CLUBHOUSE_LABELS_TOOLTIPS: Record<TrophyClubhouseLabels, string> = {
  hover:
    'Clean uncluttered clubhouse wall — hover or focus any trophy or plaque to see quick details, and click to open the full breakdown.',
  minimal:
    'Shows compact event nameplates below each award while keeping top tags and shelf headers hidden.',
  detailed:
    'Shows all shelf headers, event grid-size tags, dual-award ribbons, and permanent nameplates.',
}

export const ICON_STYLE_TOOLTIPS: Record<TrophyIconStyle, string> = {
  ornate:
    'Tier-differentiated ornate trophy & dentistry icons (laurel/crown accents on higher tiers).',
  standard: 'Uniform clean icons across Gold, Silver, and Bronze.',
}

export const BORDER_STYLE_TOOLTIPS: Record<TrophyBorderStyle, string> = {
  ornate: 'Richer metallic framing, corner details, and tier accent glow.',
  standard: 'Cleaner uniform borders and subtle card framing.',
}

export const SURFACE_STYLE_TOOLTIPS: Record<TrophySurfaceStyle, string> = {
  gradient: 'Rich metallic radial glow across page and plaques.',
  subtle: 'Softer, toned-down ambient sheen.',
  solid: 'Flat dark slate surface without background gradients.',
  carbon: 'Matte brushed carbon-fiber texture.',
}

export const SPECIALS_LAYOUT_TOOLTIPS: Record<TrophyPlaquesSpecialsLayout, string> = {
  'hero-wide': 'Spotlight banner for the top special event plus wide plaques for other specials.',
  wide: 'Wide 2-column plaques for major endurance specials (no top hero banner).',
  hero: 'Top spotlight hero banner for the premier event, standard plaques below.',
  none: 'Uniform grid of standard plaques for all events.',
}

export function subscribeViewPreference(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === VIEW_PREFERENCE_STORAGE_KEY) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

export function getStoredViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  try {
    const stored = window.localStorage.getItem(VIEW_PREFERENCE_STORAGE_KEY)
    return stored === 'plaques' || stored === 'wall' || stored === 'clubhouse' ? stored : null
  } catch {
    return null
  }
}

export function getServerViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  return null
}

const viewOptionsListeners = new Set<() => void>()
let cachedViewOptionsRaw: string | null = null
let cachedViewOptionsSnapshot: StoredViewOptionsByView = DEFAULT_VIEW_OPTIONS_BY_VIEW

export function subscribeViewOptions(callback: () => void): () => void {
  viewOptionsListeners.add(callback)
  if (typeof window === 'undefined') {
    return () => {
      viewOptionsListeners.delete(callback)
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === VIEW_OPTIONS_STORAGE_KEY || event.key === null) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    viewOptionsListeners.delete(callback)
    window.removeEventListener('storage', onStorage)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseStoredViewOptionsJson(raw: string): StoredViewOptionsByView {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return DEFAULT_VIEW_OPTIONS_BY_VIEW
    }
    const rawClubhouse = isRecord(parsed.clubhouse) ? parsed.clubhouse : {}
    const rawPlaques = isRecord(parsed.plaques) ? parsed.plaques : {}
    const rawWall = isRecord(parsed.wall) ? parsed.wall : {}

    const asStr = (val: unknown): string | undefined => (typeof val === 'string' ? val : undefined)
    const wallSpecialsRaw = parseTrophyPlaquesSpecialsParam(asStr(rawWall.specialsLayout))

    return {
      clubhouse: {
        sizeMetric: parseClubhouseSizeMetricParam(asStr(rawClubhouse.sizeMetric)),
        dualLayout: parseClubhouseDualLayoutParam(asStr(rawClubhouse.dualLayout)),
        curation: parseClubhouseCurationParam(asStr(rawClubhouse.curation)),
        plaqueLayout: parseClubhousePlaqueLayoutParam(asStr(rawClubhouse.plaqueLayout)),
        jitter: parseClubhouseJitterParam(asStr(rawClubhouse.jitter)),
        labels: parseClubhouseLabelsParam(asStr(rawClubhouse.labels)),
      },
      plaques: {
        iconStyle: parseTrophyIconStyleParam(asStr(rawPlaques.iconStyle)),
        borderStyle: parseTrophyBorderStyleParam(asStr(rawPlaques.borderStyle)),
        surfaceStyle: parseTrophySurfaceStyleParam(asStr(rawPlaques.surfaceStyle)),
        specialsLayout: parseTrophyPlaquesSpecialsParam(asStr(rawPlaques.specialsLayout)),
      },
      wall: {
        iconStyle: parseTrophyIconStyleParam(asStr(rawWall.iconStyle)),
        borderStyle: parseTrophyBorderStyleParam(asStr(rawWall.borderStyle)),
        surfaceStyle: parseTrophySurfaceStyleParam(asStr(rawWall.surfaceStyle)),
        specialsLayout: wallSpecialsRaw === 'none' || wallSpecialsRaw === 'wide' ? 'none' : 'hero',
      },
    }
  } catch {
    return DEFAULT_VIEW_OPTIONS_BY_VIEW
  }
}

export function getStoredViewOptionsSnapshot(): StoredViewOptionsByView {
  try {
    const raw = window.localStorage.getItem(VIEW_OPTIONS_STORAGE_KEY)
    if (!raw) {
      cachedViewOptionsRaw = null
      cachedViewOptionsSnapshot = DEFAULT_VIEW_OPTIONS_BY_VIEW
      return DEFAULT_VIEW_OPTIONS_BY_VIEW
    }
    if (raw === cachedViewOptionsRaw) {
      return cachedViewOptionsSnapshot
    }
    cachedViewOptionsRaw = raw
    cachedViewOptionsSnapshot = parseStoredViewOptionsJson(raw)
    return cachedViewOptionsSnapshot
  } catch {
    return DEFAULT_VIEW_OPTIONS_BY_VIEW
  }
}

export function getServerViewOptionsSnapshot(): StoredViewOptionsByView {
  return DEFAULT_VIEW_OPTIONS_BY_VIEW
}

export function writeStoredViewOptions(next: StoredViewOptionsByView): void {
  try {
    const serialized = JSON.stringify(next)
    cachedViewOptionsRaw = serialized
    cachedViewOptionsSnapshot = next
    window.localStorage.setItem(VIEW_OPTIONS_STORAGE_KEY, serialized)
  } catch {
    // Ignore storage errors (e.g. private browsing quota)
  }
  for (const listener of viewOptionsListeners) {
    listener()
  }
}

export function parseSampleQueryParam(raw: string | string[] | undefined): boolean | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') {
    return null
  }
  const normalized = value.trim().toLowerCase()
  if (
    normalized === '0' ||
    normalized === 'false' ||
    normalized === 'no' ||
    normalized === 'off' ||
    normalized === 'live'
  ) {
    return false
  }
  if (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === 'on' ||
    normalized === 'sample'
  ) {
    return true
  }
  return null
}

export function hasExplicitParam(raw: string | string[] | undefined): boolean {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim().length > 0
}

export function extractUrlViewOverrides(
  rawSearchParams: TrophyRoomRawSearchParams,
  parsed: TrophyRoomFilterState
): PartialViewOptionsByView {
  const overrides: PartialViewOptionsByView = {}

  const clubhouse: Partial<ClubhouseViewOptions> = {}
  if (hasExplicitParam(rawSearchParams.size)) clubhouse.sizeMetric = parsed.clubhouseSizeMetric
  if (hasExplicitParam(rawSearchParams.dual)) clubhouse.dualLayout = parsed.clubhouseDualLayout
  if (hasExplicitParam(rawSearchParams.shelf)) clubhouse.curation = parsed.clubhouseCuration
  if (hasExplicitParam(rawSearchParams.plaques))
    clubhouse.plaqueLayout = parsed.clubhousePlaqueLayout
  if (hasExplicitParam(rawSearchParams.jitter)) clubhouse.jitter = parsed.clubhouseJitter
  if (hasExplicitParam(rawSearchParams.labels)) clubhouse.labels = parsed.clubhouseLabels
  if (Object.keys(clubhouse).length > 0) overrides.clubhouse = clubhouse

  const styleOverrides: Partial<PlaquesViewOptions> = {}
  if (hasExplicitParam(rawSearchParams.icon)) styleOverrides.iconStyle = parsed.iconStyle
  if (hasExplicitParam(rawSearchParams.border)) styleOverrides.borderStyle = parsed.borderStyle
  if (hasExplicitParam(rawSearchParams.surface)) styleOverrides.surfaceStyle = parsed.surfaceStyle
  if (hasExplicitParam(rawSearchParams.specials)) {
    styleOverrides.specialsLayout = parsed.specialsLayout
  }
  if (Object.keys(styleOverrides).length > 0) {
    if (parsed.view === 'wall') {
      const wallSpecials = styleOverrides.specialsLayout
      overrides.wall = {
        ...styleOverrides,
        ...(wallSpecials !== undefined
          ? { specialsLayout: wallSpecials === 'none' || wallSpecials === 'wide' ? 'none' : 'hero' }
          : {}),
      }
    } else {
      overrides.plaques = styleOverrides
    }
  }

  return overrides
}

export function buildViewFilterFields(
  targetView: TrophyRoomViewMode,
  options: StoredViewOptionsByView
): Pick<
  TrophyRoomFilterState,
  | 'view'
  | 'iconStyle'
  | 'borderStyle'
  | 'surfaceStyle'
  | 'specialsLayout'
  | 'clubhouseSizeMetric'
  | 'clubhouseDualLayout'
  | 'clubhouseCuration'
  | 'clubhousePlaqueLayout'
  | 'clubhouseJitter'
  | 'clubhouseLabels'
> {
  if (targetView === 'clubhouse') {
    return {
      view: 'clubhouse',
      iconStyle: DEFAULT_TROPHY_ICON_STYLE,
      borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
      surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
      specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
      clubhouseSizeMetric: options.clubhouse.sizeMetric,
      clubhouseDualLayout: options.clubhouse.dualLayout,
      clubhouseCuration: options.clubhouse.curation,
      clubhousePlaqueLayout: options.clubhouse.plaqueLayout,
      clubhouseJitter: options.clubhouse.jitter,
      clubhouseLabels: options.clubhouse.labels,
    }
  }

  const styled = targetView === 'wall' ? options.wall : options.plaques
  return {
    view: targetView,
    iconStyle: styled.iconStyle,
    borderStyle: styled.borderStyle,
    surfaceStyle: styled.surfaceStyle,
    specialsLayout: styled.specialsLayout,
    clubhouseSizeMetric: DEFAULT_CLUBHOUSE_SIZE_METRIC,
    clubhouseDualLayout: DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
    clubhouseCuration: DEFAULT_CLUBHOUSE_CURATION,
    clubhousePlaqueLayout: DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
    clubhouseJitter: DEFAULT_CLUBHOUSE_JITTER,
    clubhouseLabels: DEFAULT_CLUBHOUSE_LABELS,
  }
}
