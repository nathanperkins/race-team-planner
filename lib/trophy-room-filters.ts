import {
  buildResultsTimeframeHref,
  type ResultsTimeframeRawSearchParams,
  type RollingWindowKey,
} from '@/lib/results-timeframe-utils'
import type { TrophyCard, TrophyTier } from '@/lib/trophy-utils'

export type TrophyRoomTypeFilter = 'all' | 'podium' | 'dentistry'
export type TrophyRoomTierFilter = 'all' | 'silver' | 'gold'
export type TrophyRoomViewMode = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'
export type TrophyRoomViewCategory = 'showcase' | 'table'

export interface TrophyRoomViewOption {
  id: TrophyRoomViewMode
  shortLabel: string
  title: string
  badge: string
  category: TrophyRoomViewCategory
}

export const DEFAULT_TROPHY_ROOM_VIEW: TrophyRoomViewMode = 'd'

export const TROPHY_ROOM_VIEW_OPTIONS: readonly TrophyRoomViewOption[] = [
  {
    id: 'a',
    shortLabel: 'A',
    title: 'Glass Cabinet',
    badge: 'Display Case',
    category: 'showcase',
  },
  {
    id: 'b',
    shortLabel: 'B',
    title: 'Heritage Wall',
    badge: 'Gallery Shelves',
    category: 'showcase',
  },
  {
    id: 'c',
    shortLabel: 'C',
    title: 'Metallic Plaques',
    badge: 'Engraved Metal',
    category: 'showcase',
  },
  {
    id: 'd',
    shortLabel: 'D',
    title: 'Clean Web Cards',
    badge: 'Modern Cards',
    category: 'showcase',
  },
  {
    id: 'e',
    shortLabel: 'E',
    title: 'Paddock Table',
    badge: 'Compact Rows',
    category: 'table',
  },
  {
    id: 'f',
    shortLabel: 'F',
    title: 'Season Ledger',
    badge: 'Season Groups',
    category: 'table',
  },
] as const

export interface TrophyRoomFilterState {
  mine: boolean
  type: TrophyRoomTypeFilter
  tier: TrophyRoomTierFilter
  carClass: string
  search: string
  view: TrophyRoomViewMode
  paired: boolean
}

export type TrophyRoomFilterInput = Omit<TrophyRoomFilterState, 'view' | 'paired'> &
  Partial<Pick<TrophyRoomFilterState, 'view' | 'paired'>>

export interface TrophyRoomRawSearchParams extends ResultsTimeframeRawSearchParams {
  mine?: string | string[]
  type?: string | string[]
  tier?: string | string[]
  class?: string | string[]
  q?: string | string[]
  view?: string | string[]
  paired?: string | string[]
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
  paired: true,
})

export const TROPHY_TYPE_OPTIONS: ReadonlyArray<{
  value: TrophyRoomTypeFilter
  label: string
}> = [
  { value: 'all', label: 'All' },
  { value: 'podium', label: 'Podiums' },
  { value: 'dentistry', label: 'Dentistry Awards' },
]

export const TROPHY_TIER_OPTIONS: ReadonlyArray<{
  value: TrophyRoomTierFilter
  label: string
}> = [
  { value: 'all', label: 'All Tiers (Bronze+)' },
  { value: 'silver', label: 'Silver & above' },
  { value: 'gold', label: 'Gold only' },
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
  return 'all'
}

export function parseTrophyTierParam(raw: string | undefined): TrophyRoomTierFilter {
  if (!raw) return 'all'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'gold' || normalized === 'gold-only') return 'gold'
  if (
    normalized === 'silver' ||
    normalized === 'silver-above' ||
    normalized === 'silver+' ||
    normalized === 'silver_plus'
  ) {
    return 'silver'
  }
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
  if (
    normalized === 'a' ||
    normalized === 'b' ||
    normalized === 'c' ||
    normalized === 'd' ||
    normalized === 'e' ||
    normalized === 'f'
  ) {
    return normalized
  }
  return DEFAULT_TROPHY_ROOM_VIEW
}

export function parseTrophyRoomPairedParam(raw: string | undefined): boolean {
  if (!raw) return true
  const normalized = raw.trim().toLowerCase()
  if (
    normalized === '0' ||
    normalized === 'false' ||
    normalized === 'no' ||
    normalized === 'off' ||
    normalized === 'unpaired'
  ) {
    return false
  }
  return true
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
    paired: parseTrophyRoomPairedParam(firstParam(rawParams.paired)),
  }
}

export function matchesTrophyTier(cardTier: TrophyTier, filterTier: TrophyRoomTierFilter): boolean {
  if (filterTier === 'gold') return cardTier === 'GOLD'
  if (filterTier === 'silver') return cardTier === 'GOLD' || cardTier === 'SILVER'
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
  card: Pick<TrophyCard, 'eventName' | 'trackName' | 'trackConfig'>,
  search: string
): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true

  if (card.eventName.toLowerCase().includes(needle)) return true
  if (card.trackName.toLowerCase().includes(needle)) return true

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

export function applyTrophyRoomFilters<T extends TrophyCard>(
  cards: readonly T[],
  filters: TrophyRoomFilterInput,
  options?: ApplyTrophyRoomFiltersOptions
): AppliedTrophyRoomFiltersResult<T> {
  const viewerCustomerId = options?.viewerCustomerId ?? null

  const cardsBeforeClass = cards.filter((card) => {
    if (filters.mine && !matchesMyTrophies(card, viewerCustomerId)) return false
    if (filters.type === 'podium' && card.kind !== 'PODIUM') return false
    if (filters.type === 'dentistry' && card.kind !== 'DENTISTRY') return false
    if (!matchesTrophyTier(card.tier, filters.tier)) return false
    if (!matchesTrophySearch(card, filters.search)) return false
    return true
  })

  const classByLower = new Map<string, string>()
  for (const card of cardsBeforeClass) {
    const trimmed = card.carClassName.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (!classByLower.has(key)) {
      classByLower.set(key, trimmed)
    }
  }

  const availableCarClasses = Array.from(classByLower.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  )

  const trimmedClass = filters.carClass.trim()
  const resolvedCarClass = trimmedClass
    ? (classByLower.get(trimmedClass.toLowerCase()) ?? trimmedClass)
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

  const filteredCards = resolvedCarClass
    ? cardsBeforeClass.filter((card) => matchesTrophyCarClass(card, resolvedCarClass))
    : cardsBeforeClass

  const activeFilterCount = [
    filters.mine,
    filters.type !== 'all',
    filters.tier !== 'all',
    Boolean(resolvedCarClass),
    Boolean(filters.search.trim()),
  ].filter(Boolean).length

  return {
    filteredCards,
    availableCarClasses,
    dropdownCarClasses,
    resolvedCarClass,
    isCarClassDisabled,
    carClassDisabledReason,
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
  if (filters.paired === false) {
    params.paired = '0'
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
