import {
  buildResultsTimeframeHref,
  type ResultsTimeframeRawSearchParams,
  type RollingWindowKey,
} from '@/lib/results-timeframe-utils'
import {
  sanitizeEventId,
  type TrophyCard,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'

export type TrophyRoomTypeFilter = 'all' | 'podium' | 'dentistry' | 'double'
export type TrophyRoomTierFilter = 'all' | 'gold' | 'silver' | 'bronze'
export type TrophyRoomViewMode = 'plaques' | 'wall' | 'clubhouse'
export type TrophyIconStyle = 'ornate' | 'standard'
export type TrophyBorderStyle = 'ornate' | 'standard'
export type TrophySurfaceStyle = 'gradient' | 'subtle' | 'solid' | 'carbon'
export type TrophyPlaquesSpecialsLayout = 'hero-wide' | 'wide' | 'hero' | 'none'
export type TrophyClubhouseSizeMetric = 'all-splits' | 'overall' | 'in-class'
export type TrophyClubhouseDualLayout = 'paired-full' | 'own-shelf'
export type TrophyClubhouseCuration = 'curated' | 'shuffle' | 'bays' | 'all'
export type TrophyClubhousePlaqueLayout = 'nailed-above' | 'mixed' | 'top-and-shelf' | 'alternating'
export type TrophyClubhouseJitter = 'none' | 'subtle' | 'lived-in' | 'chaotic'
export type TrophyClubhouseLabels = 'hover' | 'minimal' | 'detailed'

export interface TrophyRoomViewOption {
  id: TrophyRoomViewMode
  title: string
  badge: string
}

export const DEFAULT_TROPHY_ROOM_VIEW: TrophyRoomViewMode = 'plaques'
export const DEFAULT_TROPHY_ICON_STYLE: TrophyIconStyle = 'ornate'
export const DEFAULT_TROPHY_BORDER_STYLE: TrophyBorderStyle = 'standard'
export const DEFAULT_TROPHY_SURFACE_STYLE: TrophySurfaceStyle = 'carbon'
export const DEFAULT_TROPHY_PLAQUES_SPECIALS: TrophyPlaquesSpecialsLayout = 'hero'
export const DEFAULT_CLUBHOUSE_SIZE_METRIC: TrophyClubhouseSizeMetric = 'all-splits'
export const DEFAULT_CLUBHOUSE_DUAL_LAYOUT: TrophyClubhouseDualLayout = 'paired-full'
export const DEFAULT_CLUBHOUSE_CURATION: TrophyClubhouseCuration = 'curated'
export const DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT: TrophyClubhousePlaqueLayout = 'nailed-above'
export const DEFAULT_CLUBHOUSE_JITTER: TrophyClubhouseJitter = 'lived-in'
export const DEFAULT_CLUBHOUSE_LABELS: TrophyClubhouseLabels = 'hover'

export const TROPHY_ROOM_VIEW_OPTIONS: readonly TrophyRoomViewOption[] = [
  {
    id: 'plaques',
    title: 'Metallic Plaques',
    badge: 'Engraved Awards',
  },
  {
    id: 'wall',
    title: 'Heritage Wall',
    badge: 'Compact List',
  },
  {
    id: 'clubhouse',
    title: 'Clubhouse Wall',
    badge: 'Eclectic 2D Shelf',
  },
] as const

export const TROPHY_ICON_STYLE_OPTIONS: ReadonlyArray<{
  value: TrophyIconStyle
  label: string
}> = [
  { value: 'ornate', label: 'Ornate' },
  { value: 'standard', label: 'Standard' },
]

export const TROPHY_BORDER_STYLE_OPTIONS: ReadonlyArray<{
  value: TrophyBorderStyle
  label: string
}> = [
  { value: 'ornate', label: 'Ornate' },
  { value: 'standard', label: 'Standard' },
]

export const TROPHY_SURFACE_STYLE_OPTIONS: ReadonlyArray<{
  value: TrophySurfaceStyle
  label: string
}> = [
  { value: 'gradient', label: 'Gradient' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'solid', label: 'Solid Dark' },
  { value: 'carbon', label: 'Carbon' },
]

export const TROPHY_PLAQUES_SPECIALS_OPTIONS: ReadonlyArray<{
  value: TrophyPlaquesSpecialsLayout
  label: string
}> = [
  { value: 'hero-wide', label: 'Hero + Wide' },
  { value: 'wide', label: 'Wide Only' },
  { value: 'hero', label: 'Hero Only' },
  { value: 'none', label: 'Off' },
]

export const TROPHY_CLUBHOUSE_SIZE_OPTIONS: ReadonlyArray<{
  value: TrophyClubhouseSizeMetric
  label: string
}> = [
  { value: 'all-splits', label: 'All Splits' },
  { value: 'overall', label: 'Single Split' },
  { value: 'in-class', label: 'In Class' },
]

export const TROPHY_CLUBHOUSE_DUAL_OPTIONS: ReadonlyArray<{
  value: TrophyClubhouseDualLayout
  label: string
}> = [
  { value: 'paired-full', label: 'Full-Size Pairs' },
  { value: 'own-shelf', label: 'Dentistry Shelf' },
]

export const TROPHY_CLUBHOUSE_CURATION_OPTIONS: ReadonlyArray<{
  value: TrophyClubhouseCuration
  label: string
}> = [
  { value: 'curated', label: 'Highlights' },
  { value: 'shuffle', label: 'Shuffle' },
  { value: 'bays', label: 'Wall Bays' },
  { value: 'all', label: 'Show All' },
]

export const TROPHY_CLUBHOUSE_PLAQUE_OPTIONS: ReadonlyArray<{
  value: TrophyClubhousePlaqueLayout
  label: string
}> = [
  { value: 'nailed-above', label: 'Nailed Above' },
  { value: 'top-and-shelf', label: 'Top + Shelf' },
  { value: 'mixed', label: 'Mixed on Shelves' },
  { value: 'alternating', label: 'Alternating Rows' },
]

export const TROPHY_CLUBHOUSE_JITTER_OPTIONS: ReadonlyArray<{
  value: TrophyClubhouseJitter
  label: string
}> = [
  { value: 'none', label: 'Aligned' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'lived-in', label: 'Lived-In' },
  { value: 'chaotic', label: 'Packed' },
]

export const TROPHY_CLUBHOUSE_LABELS_OPTIONS: ReadonlyArray<{
  value: TrophyClubhouseLabels
  label: string
}> = [
  { value: 'hover', label: 'Hover Only' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'detailed', label: 'Detailed' },
]

export interface TrophyRoomFilterState {
  mine: boolean
  type: TrophyRoomTypeFilter
  tier: TrophyRoomTierFilter
  carClass: string
  search: string
  view: TrophyRoomViewMode
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
  clubhouseSizeMetric: TrophyClubhouseSizeMetric
  clubhouseDualLayout: TrophyClubhouseDualLayout
  clubhouseCuration: TrophyClubhouseCuration
  clubhousePlaqueLayout: TrophyClubhousePlaqueLayout
  clubhouseJitter: TrophyClubhouseJitter
  clubhouseLabels: TrophyClubhouseLabels
  trophy: string | null
}

export type TrophyRoomFilterInput = Pick<
  TrophyRoomFilterState,
  'mine' | 'type' | 'tier' | 'carClass' | 'search'
> &
  Partial<
    Pick<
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
      | 'trophy'
    >
  >

export interface TrophyRoomRawSearchParams extends ResultsTimeframeRawSearchParams {
  mine?: string | string[]
  type?: string | string[]
  tier?: string | string[]
  class?: string | string[]
  q?: string | string[]
  view?: string | string[]
  icon?: string | string[]
  border?: string | string[]
  surface?: string | string[]
  specials?: string | string[]
  size?: string | string[]
  dual?: string | string[]
  shelf?: string | string[]
  plaques?: string | string[]
  jitter?: string | string[]
  labels?: string | string[]
  trophy?: string | string[]
  sample?: string | string[]
}

export type TrophyRoomTimeframeSelection =
  | { timeframe: 'rolling'; rollingWindow?: RollingWindowKey }
  | { timeframe: 'all' }
  | { timeframe: 'year'; year?: number | null }
  | { timeframe: 'season'; seasonKey?: string | null }

export const DEFAULT_TROPHY_ROOM_FILTERS: TrophyRoomFilterState = Object.freeze({
  mine: false,
  type: 'all',
  tier: 'all',
  carClass: '',
  search: '',
  view: DEFAULT_TROPHY_ROOM_VIEW,
  iconStyle: DEFAULT_TROPHY_ICON_STYLE,
  borderStyle: DEFAULT_TROPHY_BORDER_STYLE,
  surfaceStyle: DEFAULT_TROPHY_SURFACE_STYLE,
  specialsLayout: DEFAULT_TROPHY_PLAQUES_SPECIALS,
  clubhouseSizeMetric: DEFAULT_CLUBHOUSE_SIZE_METRIC,
  clubhouseDualLayout: DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  clubhouseCuration: DEFAULT_CLUBHOUSE_CURATION,
  clubhousePlaqueLayout: DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  clubhouseJitter: DEFAULT_CLUBHOUSE_JITTER,
  clubhouseLabels: DEFAULT_CLUBHOUSE_LABELS,
  trophy: null,
})

export const TROPHY_TYPE_OPTIONS: ReadonlyArray<{
  value: TrophyRoomTypeFilter
  label: string
}> = [
  { value: 'all', label: 'All' },
  { value: 'podium', label: 'Podiums' },
  { value: 'dentistry', label: 'Dentistry Awards' },
  { value: 'double', label: 'Double Awards' },
]

export const TROPHY_TIER_OPTIONS: ReadonlyArray<{
  value: TrophyRoomTierFilter
  label: string
}> = [
  { value: 'all', label: 'All Tiers' },
  { value: 'gold', label: 'Gold only' },
  { value: 'silver', label: 'Silver only' },
  { value: 'bronze', label: 'Bronze only' },
]

const MAX_FILTER_PARAM_LENGTH = 200

function firstParam(value: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value
  return typeof candidate === 'string' ? candidate : undefined
}

export function parseMyTrophiesParam(raw: string | undefined): boolean {
  if (!raw) return false
  const normalized = raw.trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes'
}

export function parseTrophyTypeParam(raw: string | undefined): TrophyRoomTypeFilter {
  if (!raw) return 'all'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'podium' || normalized === 'podiums') return 'podium'
  if (normalized === 'dentistry' || normalized === 'dentistry-awards') return 'dentistry'
  if (
    normalized === 'double' ||
    normalized === 'doubles' ||
    normalized === 'dual' ||
    normalized === 'double-awards' ||
    normalized === 'double-honors'
  ) {
    return 'double'
  }
  return 'all'
}

export function parseTrophyTierParam(raw: string | undefined): TrophyRoomTierFilter {
  if (!raw) return 'all'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'gold' || normalized === 'gold-only') return 'gold'
  if (
    normalized === 'silver' ||
    normalized === 'silver-only' ||
    normalized === 'silver-above' ||
    normalized === 'silver+' ||
    normalized === 'silver_plus'
  ) {
    return 'silver'
  }
  if (normalized === 'bronze' || normalized === 'bronze-only') return 'bronze'
  return 'all'
}

export function parseTrophyClassParam(raw: string | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim().slice(0, MAX_FILTER_PARAM_LENGTH).trim()
  if (!trimmed || trimmed.toLowerCase() === 'all') return ''
  return trimmed
}

export function parseTrophySearchParam(raw: string | undefined): string {
  return raw ? raw.trim().slice(0, MAX_FILTER_PARAM_LENGTH) : ''
}

export function parseTrophyRoomViewParam(raw: string | undefined): TrophyRoomViewMode {
  if (!raw) return DEFAULT_TROPHY_ROOM_VIEW
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'clubhouse' || normalized === 'shelf' || normalized === 'shelves') {
    return 'clubhouse'
  }
  if (normalized === 'wall' || normalized === 'heritage' || normalized === 'b') {
    return 'wall'
  }
  if (normalized === 'plaques' || normalized === 'metallic' || normalized === 'c') {
    return 'plaques'
  }
  return DEFAULT_TROPHY_ROOM_VIEW
}

export function parseClubhouseSizeMetricParam(raw: string | undefined): TrophyClubhouseSizeMetric {
  if (!raw) return DEFAULT_CLUBHOUSE_SIZE_METRIC
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'overall' || normalized === 'split' || normalized === 'single') {
    return 'overall'
  }
  if (normalized === 'in-class' || normalized === 'class') {
    return 'in-class'
  }
  if (normalized === 'all-splits' || normalized === 'all' || normalized === 'total') {
    return 'all-splits'
  }
  return DEFAULT_CLUBHOUSE_SIZE_METRIC
}

export function parseClubhouseDualLayoutParam(raw: string | undefined): TrophyClubhouseDualLayout {
  if (!raw) return DEFAULT_CLUBHOUSE_DUAL_LAYOUT
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'own-shelf' || normalized === 'shelf' || normalized === 'dentistry-shelf') {
    return 'own-shelf'
  }
  if (
    normalized === 'paired-full' ||
    normalized === 'separate' ||
    normalized === 'side-by-side' ||
    normalized === 'split' ||
    normalized === 'companion' ||
    normalized === 'pair'
  ) {
    return 'paired-full'
  }
  return DEFAULT_CLUBHOUSE_DUAL_LAYOUT
}

export function parseClubhouseCurationParam(raw: string | undefined): TrophyClubhouseCuration {
  if (!raw) return DEFAULT_CLUBHOUSE_CURATION
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'shuffle' || normalized === 'random') return 'shuffle'
  if (normalized === 'bays' || normalized === 'pages') return 'bays'
  if (normalized === 'all' || normalized === 'stack') return 'all'
  if (normalized === 'curated' || normalized === 'highlights') return 'curated'
  return DEFAULT_CLUBHOUSE_CURATION
}

export function parseClubhousePlaqueLayoutParam(
  raw: string | undefined
): TrophyClubhousePlaqueLayout {
  if (!raw) return DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'nailed-above' || normalized === 'above' || normalized === 'wall-only') {
    return 'nailed-above'
  }
  if (normalized === 'top-and-shelf' || normalized === 'top' || normalized === 'boosted') {
    return 'top-and-shelf'
  }
  if (normalized === 'alternating' || normalized === 'rows' || normalized === 'interleaved') {
    return 'alternating'
  }
  if (normalized === 'mixed' || normalized === 'inline' || normalized === 'authentic') {
    return 'mixed'
  }
  return DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT
}

export function parseClubhouseJitterParam(raw: string | undefined): TrophyClubhouseJitter {
  if (!raw) return DEFAULT_CLUBHOUSE_JITTER
  const normalized = raw.trim().toLowerCase()
  if (
    normalized === 'none' ||
    normalized === 'off' ||
    normalized === 'aligned' ||
    normalized === '0'
  ) {
    return 'none'
  }
  if (normalized === 'subtle' || normalized === 'low' || normalized === 'light') {
    return 'subtle'
  }
  if (
    normalized === 'chaotic' ||
    normalized === 'packed' ||
    normalized === 'high' ||
    normalized === 'heavy'
  ) {
    return 'chaotic'
  }
  if (normalized === 'lived-in' || normalized === 'medium' || normalized === 'default') {
    return 'lived-in'
  }
  return DEFAULT_CLUBHOUSE_JITTER
}

export function parseClubhouseLabelsParam(raw: string | undefined): TrophyClubhouseLabels {
  if (!raw) return DEFAULT_CLUBHOUSE_LABELS
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'minimal' || normalized === 'nameplates' || normalized === 'clean') {
    return 'minimal'
  }
  if (normalized === 'detailed' || normalized === 'full' || normalized === 'all') {
    return 'detailed'
  }
  if (normalized === 'hover' || normalized === 'none' || normalized === 'off') {
    return 'hover'
  }
  return DEFAULT_CLUBHOUSE_LABELS
}

export function parseTrophyIconStyleParam(raw: string | undefined): TrophyIconStyle {
  if (!raw) return DEFAULT_TROPHY_ICON_STYLE
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'standard' || normalized === 'simple' || normalized === 'uniform') {
    return 'standard'
  }
  if (normalized === 'ornate') {
    return 'ornate'
  }
  return DEFAULT_TROPHY_ICON_STYLE
}

export function parseTrophyBorderStyleParam(raw: string | undefined): TrophyBorderStyle {
  if (!raw) return DEFAULT_TROPHY_BORDER_STYLE
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'standard' || normalized === 'simple' || normalized === 'uniform') {
    return 'standard'
  }
  if (normalized === 'ornate') {
    return 'ornate'
  }
  return DEFAULT_TROPHY_BORDER_STYLE
}

export function parseTrophySurfaceStyleParam(raw: string | undefined): TrophySurfaceStyle {
  if (!raw) return DEFAULT_TROPHY_SURFACE_STYLE
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'subtle' || normalized === 'muted' || normalized === 'soft') return 'subtle'
  if (normalized === 'solid' || normalized === 'flat' || normalized === 'none') return 'solid'
  if (normalized === 'carbon' || normalized === 'matte' || normalized === 'brushed') {
    return 'carbon'
  }
  if (normalized === 'gradient' || normalized === 'glow') return 'gradient'
  return DEFAULT_TROPHY_SURFACE_STYLE
}

export function parseTrophyPlaquesSpecialsParam(
  raw: string | undefined
): TrophyPlaquesSpecialsLayout {
  if (!raw) return DEFAULT_TROPHY_PLAQUES_SPECIALS
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'wide' || normalized === 'wide-only') return 'wide'
  if (normalized === 'hero' || normalized === 'hero-only') return 'hero'
  if (normalized === 'none' || normalized === 'off' || normalized === 'standard') return 'none'
  if (normalized === 'hero-wide' || normalized === 'both') return 'hero-wide'
  return DEFAULT_TROPHY_PLAQUES_SPECIALS
}

export function parseTrophyDeepLinkParam(raw: string | undefined): string | null {
  return sanitizeEventId(raw)
}

export function parseTrophyRoomFilters(
  rawParams: TrophyRoomRawSearchParams = {}
): TrophyRoomFilterState {
  return {
    mine: parseMyTrophiesParam(firstParam(rawParams.mine)),
    type: parseTrophyTypeParam(firstParam(rawParams.type)),
    tier: parseTrophyTierParam(firstParam(rawParams.tier)),
    carClass: parseTrophyClassParam(firstParam(rawParams.class)),
    search: parseTrophySearchParam(firstParam(rawParams.q)),
    view: parseTrophyRoomViewParam(firstParam(rawParams.view)),
    iconStyle: parseTrophyIconStyleParam(firstParam(rawParams.icon)),
    borderStyle: parseTrophyBorderStyleParam(firstParam(rawParams.border)),
    surfaceStyle: parseTrophySurfaceStyleParam(firstParam(rawParams.surface)),
    specialsLayout: parseTrophyPlaquesSpecialsParam(firstParam(rawParams.specials)),
    clubhouseSizeMetric: parseClubhouseSizeMetricParam(firstParam(rawParams.size)),
    clubhouseDualLayout: parseClubhouseDualLayoutParam(firstParam(rawParams.dual)),
    clubhouseCuration: parseClubhouseCurationParam(firstParam(rawParams.shelf)),
    clubhousePlaqueLayout: parseClubhousePlaqueLayoutParam(firstParam(rawParams.plaques)),
    clubhouseJitter: parseClubhouseJitterParam(firstParam(rawParams.jitter)),
    clubhouseLabels: parseClubhouseLabelsParam(firstParam(rawParams.labels)),
    trophy: parseTrophyDeepLinkParam(firstParam(rawParams.trophy)),
  }
}

export function matchesTrophyTier(cardTier: TrophyTier, filterTier: TrophyRoomTierFilter): boolean {
  if (filterTier === 'gold') return cardTier === 'GOLD'
  if (filterTier === 'silver') return cardTier === 'SILVER'
  if (filterTier === 'bronze') return cardTier === 'BRONZE'
  return true
}

export function matchesMyTrophies(
  card: Pick<TrophyCard, 'viewerDrove' | 'drivers'>,
  viewerCustomerId?: number | null
): boolean {
  if (card.viewerDrove) return true
  if (typeof viewerCustomerId === 'number' && Number.isFinite(viewerCustomerId)) {
    return card.drivers.some((driver) => driver.custId === viewerCustomerId)
  }
  return false
}

export function matchesTrophySearch(
  card: Pick<
    TrophyCard,
    'eventName' | 'trackName' | 'trackConfig' | 'carClassName' | 'carClassOriginalName'
  >,
  search: string
): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true

  if (card.eventName.toLowerCase().includes(needle)) return true
  if (card.trackName.toLowerCase().includes(needle)) return true
  if (card.carClassName && card.carClassName.toLowerCase().includes(needle)) return true
  if (card.carClassOriginalName && card.carClassOriginalName.toLowerCase().includes(needle)) {
    return true
  }

  if (card.trackConfig) {
    if (card.trackConfig.toLowerCase().includes(needle)) return true
    if (`${card.trackName} — ${card.trackConfig}`.toLowerCase().includes(needle)) return true
    if (`${card.trackName} - ${card.trackConfig}`.toLowerCase().includes(needle)) return true
  }

  return false
}

export function matchesTrophyCarClass(
  card: Pick<TrophyCard, 'carClassName'>,
  carClassFilter: string
): boolean {
  const target = carClassFilter.trim().toLowerCase()
  if (!target) return true
  return card.carClassName.trim().toLowerCase() === target
}

/**
 * Evaluates whether a paired `TrophyDisplayItem` (representing one race with up to two awards)
 * satisfies the active `type` and `tier` filters.
 *
 * When a tier is selected (e.g. `gold`), if EITHER award on the race meets that tier, the entire
 * race item stays visible with BOTH awards intact (e.g. P1 Gold + Silver Dentistry stays paired).
 */
export function matchesDisplayItemTypeAndTier(
  item: Pick<TrophyDisplayItem, 'podium' | 'dentistry'>,
  typeFilter: TrophyRoomTypeFilter,
  tierFilter: TrophyRoomTierFilter
): boolean {
  if (typeFilter === 'podium') {
    return Boolean(item.podium && matchesTrophyTier(item.podium.tier, tierFilter))
  }
  if (typeFilter === 'dentistry') {
    return Boolean(item.dentistry && matchesTrophyTier(item.dentistry.tier, tierFilter))
  }
  if (typeFilter === 'double') {
    if (!item.podium || !item.dentistry) return false
    return (
      matchesTrophyTier(item.podium.tier, tierFilter) ||
      matchesTrophyTier(item.dentistry.tier, tierFilter)
    )
  }

  const podiumMatches = Boolean(item.podium && matchesTrophyTier(item.podium.tier, tierFilter))
  const dentistryMatches = Boolean(
    item.dentistry && matchesTrophyTier(item.dentistry.tier, tierFilter)
  )
  return podiumMatches || dentistryMatches
}

export interface ApplyTrophyRoomFiltersOptions {
  viewerCustomerId?: number | null
}

export interface AppliedTrophyRoomFiltersResult<T extends TrophyCard = TrophyCard> {
  filteredCards: T[]
  availableCarClasses: string[]
  dropdownCarClasses: string[]
  resolvedCarClass: string
  isCarClassDisabled: boolean
  carClassDisabledReason: string | null
  activeFilterCount: number
  hasActiveFilters: boolean
}

export interface AppliedTrophyDisplayItemsResult {
  filteredItems: TrophyDisplayItem[]
  filteredCards: TrophyCard[]
  availableCarClasses: string[]
  dropdownCarClasses: string[]
  resolvedCarClass: string
  isCarClassDisabled: boolean
  carClassDisabledReason: string | null
  activeFilterCount: number
  hasActiveFilters: boolean
}

function resolveCarClassDropdown<
  T extends { carClassName: string; carClassOriginalName?: string | null },
>(itemsBeforeClass: readonly T[], carClassFilter: string) {
  const classByLower = new Map<string, string>()
  const originalClassToCanonical = new Map<string, string>()
  for (const item of itemsBeforeClass) {
    const trimmed = item.carClassName.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    const canonical = classByLower.get(key) ?? trimmed
    if (!classByLower.has(key)) {
      classByLower.set(key, canonical)
    }
    const trimmedOriginal = item.carClassOriginalName?.trim()
    if (trimmedOriginal) {
      const origKey = trimmedOriginal.toLowerCase()
      if (!originalClassToCanonical.has(origKey)) {
        originalClassToCanonical.set(origKey, canonical)
      }
    }
  }

  const availableCarClasses = Array.from(classByLower.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  )

  const trimmedClass = carClassFilter.trim()
  const lowerClass = trimmedClass.toLowerCase()
  const resolvedCarClass = trimmedClass
    ? (classByLower.get(lowerClass) ?? originalClassToCanonical.get(lowerClass) ?? trimmedClass)
    : ''

  const dropdownCarClasses =
    resolvedCarClass && !classByLower.has(resolvedCarClass.toLowerCase())
      ? [...availableCarClasses, resolvedCarClass].sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: 'base' })
        )
      : availableCarClasses

  const isCarClassDisabled = availableCarClasses.length <= 1 && !resolvedCarClass
  const carClassDisabledReason = isCarClassDisabled
    ? availableCarClasses.length === 0
      ? 'No car classes available in the active trophies.'
      : `Only ${availableCarClasses[0]} trophies appear in the active set.`
    : null

  return {
    availableCarClasses,
    dropdownCarClasses,
    resolvedCarClass,
    isCarClassDisabled,
    carClassDisabledReason,
  }
}

export function applyTrophyDisplayItemFilters(
  items: readonly TrophyDisplayItem[],
  filters: TrophyRoomFilterInput,
  options?: ApplyTrophyRoomFiltersOptions
): AppliedTrophyDisplayItemsResult {
  const viewerCustomerId = options?.viewerCustomerId ?? null

  const itemsBeforeClass = items.filter((item) => {
    if (filters.mine && !matchesMyTrophies(item, viewerCustomerId)) return false
    if (!matchesDisplayItemTypeAndTier(item, filters.type, filters.tier)) return false
    if (!matchesTrophySearch(item, filters.search)) return false
    return true
  })

  const classMeta = resolveCarClassDropdown(itemsBeforeClass, filters.carClass)

  const filteredItems = classMeta.resolvedCarClass
    ? itemsBeforeClass.filter((item) => matchesTrophyCarClass(item, classMeta.resolvedCarClass))
    : itemsBeforeClass

  const filteredCards: TrophyCard[] = []
  for (const item of filteredItems) {
    if (item.podium) filteredCards.push(item.podium)
    if (item.dentistry) filteredCards.push(item.dentistry)
  }

  const activeFilterCount = [
    filters.mine,
    filters.type !== 'all',
    filters.tier !== 'all',
    Boolean(classMeta.resolvedCarClass),
    Boolean(filters.search.trim()),
  ].filter(Boolean).length

  return {
    filteredItems,
    filteredCards,
    ...classMeta,
    activeFilterCount,
    hasActiveFilters: activeFilterCount > 0,
  }
}

export function applyTrophyRoomFilters<T extends TrophyCard>(
  cards: readonly T[],
  filters: TrophyRoomFilterInput,
  options?: ApplyTrophyRoomFiltersOptions
): AppliedTrophyRoomFiltersResult<T> {
  const viewerCustomerId = options?.viewerCustomerId ?? null

  const dualRaceResultIds =
    filters.type === 'double'
      ? (() => {
          const byRace = new Map<
            string,
            { hasPodium: boolean; hasDentistry: boolean; tierMatches: boolean }
          >()
          for (const card of cards) {
            const entry = byRace.get(card.raceResultId) ?? {
              hasPodium: false,
              hasDentistry: false,
              tierMatches: false,
            }
            if (card.kind === 'PODIUM') entry.hasPodium = true
            if (card.kind === 'DENTISTRY') entry.hasDentistry = true
            if (matchesTrophyTier(card.tier, filters.tier)) entry.tierMatches = true
            byRace.set(card.raceResultId, entry)
          }
          const ids = new Set<string>()
          for (const [raceResultId, entry] of byRace) {
            if (entry.hasPodium && entry.hasDentistry && entry.tierMatches) {
              ids.add(raceResultId)
            }
          }
          return ids
        })()
      : null

  const cardsBeforeClass = cards.filter((card) => {
    if (filters.mine && !matchesMyTrophies(card, viewerCustomerId)) return false
    if (filters.type === 'double') {
      if (!dualRaceResultIds?.has(card.raceResultId)) return false
    } else {
      if (filters.type === 'podium' && card.kind !== 'PODIUM') return false
      if (filters.type === 'dentistry' && card.kind !== 'DENTISTRY') return false
      if (!matchesTrophyTier(card.tier, filters.tier)) return false
    }
    if (!matchesTrophySearch(card, filters.search)) return false
    return true
  })

  const classMeta = resolveCarClassDropdown(cardsBeforeClass, filters.carClass)

  const filteredCards = classMeta.resolvedCarClass
    ? cardsBeforeClass.filter((card) => matchesTrophyCarClass(card, classMeta.resolvedCarClass))
    : cardsBeforeClass

  const activeFilterCount = [
    filters.mine,
    filters.type !== 'all',
    filters.tier !== 'all',
    Boolean(classMeta.resolvedCarClass),
    Boolean(filters.search.trim()),
  ].filter(Boolean).length

  return {
    filteredCards,
    ...classMeta,
    activeFilterCount,
    hasActiveFilters: activeFilterCount > 0,
  }
}

export function toTrophyRoomQueryParams(filters: TrophyRoomFilterInput): Record<string, string> {
  const params: Record<string, string> = {}

  if (filters.mine) {
    params.mine = '1'
  }
  if (filters.type !== 'all') {
    params.type = filters.type
  }
  if (filters.tier !== 'all') {
    params.tier = filters.tier
  }
  const trimmedClass = filters.carClass.trim()
  if (trimmedClass) {
    params.class = trimmedClass
  }
  const trimmedSearch = filters.search.trim()
  if (trimmedSearch) {
    params.q = trimmedSearch
  }
  if (filters.view && filters.view !== DEFAULT_TROPHY_ROOM_VIEW) {
    params.view = filters.view
  }
  if (filters.iconStyle && filters.iconStyle !== DEFAULT_TROPHY_ICON_STYLE) {
    params.icon = filters.iconStyle
  }
  if (filters.borderStyle && filters.borderStyle !== DEFAULT_TROPHY_BORDER_STYLE) {
    params.border = filters.borderStyle
  }
  if (filters.surfaceStyle && filters.surfaceStyle !== DEFAULT_TROPHY_SURFACE_STYLE) {
    params.surface = filters.surfaceStyle
  }
  if (filters.specialsLayout && filters.specialsLayout !== DEFAULT_TROPHY_PLAQUES_SPECIALS) {
    params.specials = filters.specialsLayout
  }
  if (
    filters.clubhouseSizeMetric &&
    filters.clubhouseSizeMetric !== DEFAULT_CLUBHOUSE_SIZE_METRIC
  ) {
    params.size = filters.clubhouseSizeMetric
  }
  if (
    filters.clubhouseDualLayout &&
    filters.clubhouseDualLayout !== DEFAULT_CLUBHOUSE_DUAL_LAYOUT
  ) {
    params.dual = filters.clubhouseDualLayout
  }
  if (filters.clubhouseCuration && filters.clubhouseCuration !== DEFAULT_CLUBHOUSE_CURATION) {
    params.shelf = filters.clubhouseCuration
  }
  if (
    filters.clubhousePlaqueLayout &&
    filters.clubhousePlaqueLayout !== DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT
  ) {
    params.plaques = filters.clubhousePlaqueLayout
  }
  if (filters.clubhouseJitter && filters.clubhouseJitter !== DEFAULT_CLUBHOUSE_JITTER) {
    params.jitter = filters.clubhouseJitter
  }
  if (filters.clubhouseLabels && filters.clubhouseLabels !== DEFAULT_CLUBHOUSE_LABELS) {
    params.labels = filters.clubhouseLabels
  }
  const safeTrophy = sanitizeEventId(filters.trophy)
  if (safeTrophy) {
    params.trophy = safeTrophy
  }

  return params
}

export function buildTrophyRoomHref(
  timeframeSelection: TrophyRoomTimeframeSelection,
  filters: TrophyRoomFilterInput
): string {
  return buildResultsTimeframeHref(
    '/trophy-room',
    timeframeSelection,
    toTrophyRoomQueryParams(filters)
  )
}
