'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Award,
  Database,
  LayoutGrid,
  List,
  RotateCcw,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import Tooltip from '@/components/Tooltip'
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
} from '@/lib/results-timeframe-utils'
import {
  DEFAULT_TROPHY_ROOM_FILTERS,
  TROPHY_BORDER_STYLE_OPTIONS,
  TROPHY_CLUBHOUSE_CURATION_OPTIONS,
  TROPHY_CLUBHOUSE_DUAL_OPTIONS,
  TROPHY_CLUBHOUSE_JITTER_OPTIONS,
  TROPHY_CLUBHOUSE_PLAQUE_OPTIONS,
  TROPHY_CLUBHOUSE_SIZE_OPTIONS,
  TROPHY_ICON_STYLE_OPTIONS,
  TROPHY_PLAQUES_SPECIALS_OPTIONS,
  TROPHY_ROOM_VIEW_OPTIONS,
  TROPHY_SURFACE_STYLE_OPTIONS,
  TROPHY_TIER_OPTIONS,
  TROPHY_TYPE_OPTIONS,
  applyTrophyDisplayItemFilters,
  buildTrophyRoomHref,
  parseTrophyRoomFilters,
  toTrophyRoomQueryParams,
  type TrophyBorderStyle,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhouseJitter,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyIconStyle,
  type TrophyPlaquesSpecialsLayout,
  type TrophyRoomFilterState,
  type TrophyRoomRawSearchParams,
  type TrophyRoomTierFilter,
  type TrophyRoomTimeframeSelection,
  type TrophyRoomTypeFilter,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  buildTrophyDisplayItems,
  computeTeamTrophyTotals,
  expandTrophyCards,
  type TrophyDisplayItem,
  type TrophyRaceResultInput,
} from '@/lib/trophy-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import ClubhouseWallView from './views/ClubhouseWallView'
import HeritageWallView from './views/HeritageWallView'
import MetallicPlaquesView from './views/MetallicPlaquesView'
import { PREVIEW_MOCK_RACE_COUNT, buildPreviewMockResults } from './views/previewMockData'
import TrophySpotlightModal from './views/TrophySpotlightModal'
import styles from './trophy-room.module.css'

export interface SerializedTrophyRaceResult extends Omit<TrophyRaceResultInput, 'startTime'> {
  startTime: string
}

interface TrophyRoomClientProps {
  results: readonly SerializedTrophyRaceResult[]
  viewerTimeZone: string
  viewerCustomerId?: number | null
  rawSearchParams: TrophyRoomRawSearchParams
  serverNowIso: string
  defaultUseSampleData?: boolean
}

const SEARCH_DEBOUNCE_MS = 250
const VIEW_PREFERENCE_STORAGE_KEY = 'srg:trophy-room:view'

const VIEW_OPTION_TOOLTIPS: Record<TrophyRoomViewMode, string> = {
  plaques: 'Engraved metallic award plaques grouped by season.',
  wall: 'Compact heritage list organized by season with optional hero banner.',
  clubhouse:
    'Weathered 2D racing clubhouse wall with realistic trophies & plaques scaled by event size.',
}

const CLUBHOUSE_SIZE_TOOLTIPS: Record<TrophyClubhouseSizeMetric, string> = {
  'all-splits':
    'Scales trophy size by estimated total cars across all splits (biggest 24h special events get monumental heirlooms).',
  overall: 'Scales trophy size by the total cars competing in our split (all classes combined).',
  'in-class': 'Scales trophy size strictly by the number of cars in our car class.',
}

const CLUBHOUSE_DUAL_TOOLTIPS: Record<TrophyClubhouseDualLayout, string> = {
  'paired-full':
    'Shows both a full-sized Podium trophy and a full-sized Dentistry trophy side-by-side on the same shelf.',
  'own-shelf':
    'Displays Podium trophies on upper oak shelves and gives Clean Driving (Dentistry) awards their own shelf below.',
}

const CLUBHOUSE_CURATION_TOOLTIPS: Record<TrophyClubhouseCuration, string> = {
  curated:
    'Curates a realistic 16-award clubhouse wall mixing Crown Jewels, plaques, and small shop cups without repeating styles.',
  shuffle: 'Randomly restocks the shelves with a fresh 16-award mix (optionally pinning specials).',
  bays: 'Paginates your full trophy collection into browsable 16-award wall bays.',
  all: 'Stacks every matching award onto as many shelves as needed.',
}

const CLUBHOUSE_PLAQUE_TOOLTIPS: Record<TrophyClubhousePlaqueLayout, string> = {
  'nailed-above':
    'All plaques are nailed directly to the cinderblock wall above each oak trophy shelf — only trophies sit on the wood.',
  mixed:
    'Nailed wall plaques hang right behind each shelf bay between trophies, alongside freestanding plaques on the wood.',
  'top-and-shelf':
    'Classic nailed wall-mount plaque row at the top plus freestanding easel and crystal plaques mixed onto every shelf below.',
  alternating:
    'Alternates dedicated cinderblock wall-mount plaque rows between heavy oak trophy shelves.',
}

const CLUBHOUSE_JITTER_TOOLTIPS: Record<TrophyClubhouseJitter, string> = {
  none: 'Ruler-straight spacing, level nails, and uniform shelf alignment (zero jitter).',
  subtle: 'Gentle hand-placed horizontal spacing, slight nail-height stagger, and soft tilt.',
  'lived-in':
    'Authentic clubhouse scatter — varied gaps between trophies, uneven nail heights, subtle plank depth, and casual crooked hangs.',
  chaotic:
    'Heavy packed-garage scatter with wider spacing swings, bolder nail-height steps, and livelier angles.',
}

const ICON_STYLE_TOOLTIPS: Record<TrophyIconStyle, string> = {
  ornate:
    'Tier-differentiated ornate trophy & dentistry icons (laurel/crown accents on higher tiers).',
  standard: 'Uniform clean icons across Gold, Silver, and Bronze.',
}

const BORDER_STYLE_TOOLTIPS: Record<TrophyBorderStyle, string> = {
  ornate: 'Richer metallic framing, corner details, and tier accent glow.',
  standard: 'Cleaner uniform borders and subtle card framing.',
}

const SURFACE_STYLE_TOOLTIPS: Record<TrophySurfaceStyle, string> = {
  gradient: 'Rich metallic radial glow across page and plaques.',
  subtle: 'Softer, toned-down ambient sheen.',
  solid: 'Flat dark slate surface without background gradients.',
  carbon: 'Matte brushed carbon-fiber texture.',
}

const SPECIALS_LAYOUT_TOOLTIPS: Record<TrophyPlaquesSpecialsLayout, string> = {
  'hero-wide': 'Spotlight banner for the top special event plus wide plaques for other specials.',
  wide: 'Wide 2-column plaques for major endurance specials (no top hero banner).',
  hero: 'Top spotlight hero banner for the premier event, standard plaques below.',
  none: 'Uniform grid of standard plaques for all events.',
}

const PAGE_SURFACE_CLASSES: Record<TrophySurfaceStyle, string> = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
}

function subscribeViewPreference(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === VIEW_PREFERENCE_STORAGE_KEY) {
      callback()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

function getStoredViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  try {
    const stored = window.localStorage.getItem(VIEW_PREFERENCE_STORAGE_KEY)
    return stored === 'plaques' || stored === 'wall' || stored === 'clubhouse' ? stored : null
  } catch {
    return null
  }
}

function getServerViewPreferenceSnapshot(): TrophyRoomViewMode | null {
  return null
}

function parseSampleQueryParam(raw: string | string[] | undefined): boolean | null {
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

function hasExplicitViewParam(raw: string | string[] | undefined): boolean {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim().length > 0
}

export default function TrophyRoomClient({
  results,
  viewerTimeZone,
  viewerCustomerId = null,
  rawSearchParams,
  serverNowIso,
  defaultUseSampleData,
}: TrophyRoomClientProps) {
  const router = useRouter()
  const tierSelectId = useId()
  const classSelectId = useId()
  const classTooltipId = useId()
  const dentistryFilterTooltipId = useId()
  const searchInputId = useId()
  const emptyEmblemIdPrefix = useId()
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const now = useMemo(() => new Date(serverNowIso), [serverNowIso])

  const parsedRawFilters = useMemo(() => parseTrophyRoomFilters(rawSearchParams), [rawSearchParams])
  const parsedSampleParam = useMemo(
    () => parseSampleQueryParam(rawSearchParams.sample),
    [rawSearchParams.sample]
  )
  const resolvedDefaultUseSampleData = defaultUseSampleData ?? process.env.NODE_ENV !== 'test'
  const lastDispatchedSearchRef = useRef(parsedRawFilters.search)

  const storedViewPreference = useSyncExternalStore(
    subscribeViewPreference,
    getStoredViewPreferenceSnapshot,
    getServerViewPreferenceSnapshot
  )

  const [useSampleData, setUseSampleData] = useState<boolean>(
    parsedSampleParam ?? resolvedDefaultUseSampleData
  )
  const [mine, setMine] = useState(parsedRawFilters.mine)
  const [typeFilter, setTypeFilter] = useState<TrophyRoomTypeFilter>(parsedRawFilters.type)
  const [tierFilter, setTierFilter] = useState<TrophyRoomTierFilter>(parsedRawFilters.tier)
  const [carClassFilter, setCarClassFilter] = useState(parsedRawFilters.carClass)
  const [explicitViewMode, setExplicitViewMode] = useState<TrophyRoomViewMode | null>(
    hasExplicitViewParam(rawSearchParams.view) ? parsedRawFilters.view : null
  )
  const [iconStyle, setIconStyle] = useState<TrophyIconStyle>(parsedRawFilters.iconStyle)
  const [borderStyle, setBorderStyle] = useState<TrophyBorderStyle>(parsedRawFilters.borderStyle)
  const [surfaceStyle, setSurfaceStyle] = useState<TrophySurfaceStyle>(
    parsedRawFilters.surfaceStyle
  )
  const [specialsLayout, setSpecialsLayout] = useState<TrophyPlaquesSpecialsLayout>(
    parsedRawFilters.specialsLayout
  )
  const [clubhouseSizeMetric, setClubhouseSizeMetric] = useState<TrophyClubhouseSizeMetric>(
    parsedRawFilters.clubhouseSizeMetric
  )
  const [clubhouseDualLayout, setClubhouseDualLayout] = useState<TrophyClubhouseDualLayout>(
    parsedRawFilters.clubhouseDualLayout
  )
  const [clubhouseCuration, setClubhouseCuration] = useState<TrophyClubhouseCuration>(
    parsedRawFilters.clubhouseCuration
  )
  const [clubhousePlaqueLayout, setClubhousePlaqueLayout] = useState<TrophyClubhousePlaqueLayout>(
    parsedRawFilters.clubhousePlaqueLayout
  )
  const [clubhouseJitter, setClubhouseJitter] = useState<TrophyClubhouseJitter>(
    parsedRawFilters.clubhouseJitter
  )
  const [inspectedTrophyId, setInspectedTrophyId] = useState<string | null>(parsedRawFilters.trophy)
  const [searchInput, setSearchInput] = useState(parsedRawFilters.search)
  const [lastDispatchedSearch, setLastDispatchedSearch] = useState(parsedRawFilters.search)
  const [inFlightSearches, setInFlightSearches] = useState<string[]>([])

  const viewMode: TrophyRoomViewMode =
    explicitViewMode ?? storedViewPreference ?? parsedRawFilters.view

  const [prevSampleParam, setPrevSampleParam] = useState(parsedSampleParam)
  if (parsedSampleParam !== prevSampleParam) {
    setPrevSampleParam(parsedSampleParam)
    if (parsedSampleParam !== null) {
      setUseSampleData(parsedSampleParam)
    }
  }

  const rawDiscreteKey = [
    parsedRawFilters.mine ? '1' : '0',
    parsedRawFilters.type,
    parsedRawFilters.tier,
    parsedRawFilters.carClass,
    parsedRawFilters.view,
    parsedRawFilters.iconStyle,
    parsedRawFilters.borderStyle,
    parsedRawFilters.surfaceStyle,
    parsedRawFilters.specialsLayout,
    parsedRawFilters.clubhouseSizeMetric,
    parsedRawFilters.clubhouseDualLayout,
    parsedRawFilters.clubhouseCuration,
    parsedRawFilters.clubhousePlaqueLayout,
    parsedRawFilters.clubhouseJitter,
    parsedRawFilters.trophy ?? '',
  ].join('|')
  const [prevRawDiscreteKey, setPrevRawDiscreteKey] = useState(rawDiscreteKey)
  if (rawDiscreteKey !== prevRawDiscreteKey) {
    setPrevRawDiscreteKey(rawDiscreteKey)
    setMine(parsedRawFilters.mine)
    setTypeFilter(parsedRawFilters.type)
    setTierFilter(parsedRawFilters.tier)
    setCarClassFilter(parsedRawFilters.carClass)
    if (hasExplicitViewParam(rawSearchParams.view)) {
      setExplicitViewMode(parsedRawFilters.view)
    }
    setIconStyle(parsedRawFilters.iconStyle)
    setBorderStyle(parsedRawFilters.borderStyle)
    setSurfaceStyle(parsedRawFilters.surfaceStyle)
    setSpecialsLayout(parsedRawFilters.specialsLayout)
    setClubhouseSizeMetric(parsedRawFilters.clubhouseSizeMetric)
    setClubhouseDualLayout(parsedRawFilters.clubhouseDualLayout)
    setClubhouseCuration(parsedRawFilters.clubhouseCuration)
    setClubhousePlaqueLayout(parsedRawFilters.clubhousePlaqueLayout)
    setClubhouseJitter(parsedRawFilters.clubhouseJitter)
    setInspectedTrophyId(parsedRawFilters.trophy)
  }

  const [prevRawSearch, setPrevRawSearch] = useState(parsedRawFilters.search)
  if (parsedRawFilters.search !== prevRawSearch) {
    setPrevRawSearch(parsedRawFilters.search)
    const matchIndex = inFlightSearches.indexOf(parsedRawFilters.search)
    if (matchIndex !== -1) {
      setInFlightSearches(inFlightSearches.slice(matchIndex + 1))
    } else {
      setSearchInput(parsedRawFilters.search)
      setLastDispatchedSearch(parsedRawFilters.search)
      setInFlightSearches([])
    }
  }

  useEffect(() => {
    lastDispatchedSearchRef.current = lastDispatchedSearch
  }, [lastDispatchedSearch])

  const clearPendingSearchSync = useCallback(() => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
  }, [])

  useEffect(() => clearPendingSearchSync, [clearPendingSearchSync])

  const activeSourceResults = useMemo(
    () => (useSampleData ? buildPreviewMockResults(serverNowIso, viewerCustomerId) : results),
    [useSampleData, serverNowIso, viewerCustomerId, results]
  )

  const allCards = useMemo(
    () => expandTrophyCards(activeSourceResults, { viewerCustomerId }),
    [activeSourceResults, viewerCustomerId]
  )

  const allDisplayItems = useMemo(
    () => buildTrophyDisplayItems(allCards, { paired: true }),
    [allCards]
  )

  const filter = useMemo(
    () => resolveResultsTimeframeFilter(allCards, rawSearchParams, now),
    [allCards, rawSearchParams, now]
  )

  const timeframeCards = useMemo(
    () => allCards.filter((card) => matchesResultsTimeframe(card.startTime, filter)),
    [allCards, filter]
  )

  const timeframeDisplayItems = useMemo(
    () => buildTrophyDisplayItems(timeframeCards, { paired: true }),
    [timeframeCards]
  )

  const activeFilters: TrophyRoomFilterState = useMemo(
    () => ({
      mine,
      type: typeFilter,
      tier: tierFilter,
      carClass: carClassFilter,
      search: searchInput,
      view: viewMode,
      iconStyle,
      borderStyle,
      surfaceStyle,
      specialsLayout,
      clubhouseSizeMetric,
      clubhouseDualLayout,
      clubhouseCuration,
      clubhousePlaqueLayout,
      clubhouseJitter,
      trophy: inspectedTrophyId,
    }),
    [
      mine,
      typeFilter,
      tierFilter,
      carClassFilter,
      searchInput,
      viewMode,
      iconStyle,
      borderStyle,
      surfaceStyle,
      specialsLayout,
      clubhouseSizeMetric,
      clubhouseDualLayout,
      clubhouseCuration,
      clubhousePlaqueLayout,
      clubhouseJitter,
      inspectedTrophyId,
    ]
  )

  const filterResult = useMemo(
    () =>
      applyTrophyDisplayItemFilters(timeframeDisplayItems, activeFilters, {
        viewerCustomerId,
      }),
    [timeframeDisplayItems, activeFilters, viewerCustomerId]
  )

  const cabinetScopeTotals = useMemo(() => {
    const scopeResult = applyTrophyDisplayItemFilters(
      timeframeDisplayItems,
      {
        ...activeFilters,
        type: 'all',
        tier: 'all',
      },
      { viewerCustomerId }
    )
    return {
      hasAny: scopeResult.filteredCards.length > 0,
      totals: computeTeamTrophyTotals(scopeResult.filteredCards),
    }
  }, [timeframeDisplayItems, activeFilters, viewerCustomerId])

  const displayItems = filterResult.filteredItems
  const cards = filterResult.filteredCards
  const teamTotals = useMemo(() => computeTeamTrophyTotals(cards), [cards])

  // Look up deep-linked / inspected award across ALL earned awards (even if outside the active timeframe)
  const inspectedItem = useMemo(() => {
    if (!inspectedTrophyId) return null
    return (
      allDisplayItems.find(
        (item) => item.raceResultId === inspectedTrophyId || item.itemId === inspectedTrophyId
      ) ?? null
    )
  }, [allDisplayItems, inspectedTrophyId])

  const inspectedIndex = useMemo(() => {
    if (!inspectedItem) return -1
    return displayItems.findIndex(
      (item) =>
        item.raceResultId === inspectedItem.raceResultId || item.itemId === inspectedItem.itemId
    )
  }, [displayItems, inspectedItem])

  const timeframeSelection: TrophyRoomTimeframeSelection = useMemo(() => {
    if (filter.timeframe === 'all') {
      return { timeframe: 'all' }
    }
    if (filter.timeframe === 'year') {
      return { timeframe: 'year', year: filter.selectedYear }
    }
    if (filter.timeframe === 'season') {
      return { timeframe: 'season', seasonKey: filter.selectedSeason?.key ?? null }
    }
    return { timeframe: 'rolling', rollingWindow: filter.selectedRollingWindow }
  }, [filter.timeframe, filter.selectedRollingWindow, filter.selectedYear, filter.selectedSeason])

  const extraQueryParams = useMemo(() => {
    const params = toTrophyRoomQueryParams({
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
    })
    if (parsedSampleParam !== null) {
      params.sample = useSampleData ? '1' : '0'
    }
    return params
  }, [activeFilters, filterResult.resolvedCarClass, parsedSampleParam, useSampleData])

  const pushUrl = useCallback(
    (href: string, mode: 'push' | 'replace' = 'push') => {
      if (mode === 'replace' && typeof router.replace === 'function') {
        router.replace(href, { scroll: false })
        return
      }
      router.push(href, { scroll: false })
    },
    [router]
  )

  const handleBeforeTimeframeNavigate = useCallback(() => {
    clearPendingSearchSync()
    const trimmedSearch = searchInput.trim()
    if (trimmedSearch !== lastDispatchedSearchRef.current) {
      lastDispatchedSearchRef.current = trimmedSearch
      setLastDispatchedSearch(trimmedSearch)
      setInFlightSearches((prev) => [...prev.slice(-19), trimmedSearch])
    }
  }, [clearPendingSearchSync, searchInput])

  const syncFiltersToUrl = useCallback(
    (
      nextFilters: TrophyRoomFilterState,
      options?: { mode?: 'push' | 'replace'; sampleOverride?: boolean }
    ) => {
      clearPendingSearchSync()
      const nextSearch = nextFilters.search.trim()
      if (nextSearch !== lastDispatchedSearchRef.current) {
        lastDispatchedSearchRef.current = nextSearch
        setLastDispatchedSearch(nextSearch)
        setInFlightSearches((prev) => [...prev.slice(-19), nextSearch])
      }
      const queryParams = toTrophyRoomQueryParams(nextFilters)
      const sampleVal =
        options?.sampleOverride !== undefined
          ? options.sampleOverride
          : parsedSampleParam !== null
            ? useSampleData
            : null
      if (sampleVal !== null) {
        queryParams.sample = sampleVal ? '1' : '0'
      }
      const href = buildResultsTimeframeHref('/trophy-room', timeframeSelection, queryParams)
      pushUrl(href, options?.mode ?? 'push')
    },
    [clearPendingSearchSync, parsedSampleParam, pushUrl, timeframeSelection, useSampleData]
  )

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue)
    clearPendingSearchSync()
    const trimmedSearch = nextValue.trim()
    if (trimmedSearch === lastDispatchedSearchRef.current) {
      return
    }
    const snapshotFilters: TrophyRoomFilterState = {
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
      search: trimmedSearch,
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      lastDispatchedSearchRef.current = trimmedSearch
      setLastDispatchedSearch(trimmedSearch)
      setInFlightSearches((prev) => [...prev.slice(-19), trimmedSearch])
      const href = buildTrophyRoomHref(timeframeSelection, snapshotFilters)
      pushUrl(href, 'replace')
    }, SEARCH_DEBOUNCE_MS)
  }

  const handleToggleMine = () => {
    const nextMine = !mine
    setMine(nextMine)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, mine: nextMine })
  }

  const handleTypeSelect = (nextType: TrophyRoomTypeFilter) => {
    setTypeFilter(nextType)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, type: nextType })
  }

  const handleTierChange = (nextTier: TrophyRoomTierFilter) => {
    setTierFilter(nextTier)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, tier: nextTier })
  }

  const handleCarClassChange = (nextClass: string) => {
    setCarClassFilter(nextClass)
    syncFiltersToUrl({ ...activeFilters, carClass: nextClass })
  }

  const handleViewChange = (nextView: TrophyRoomViewMode) => {
    setExplicitViewMode(nextView)
    try {
      window.localStorage.setItem(VIEW_PREFERENCE_STORAGE_KEY, nextView)
    } catch {
      // Ignore storage errors
    }
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, view: nextView },
      { mode: 'replace' }
    )
  }

  const handleIconStyleChange = (nextStyle: TrophyIconStyle) => {
    setIconStyle(nextStyle)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, iconStyle: nextStyle },
      { mode: 'replace' }
    )
  }

  const handleBorderStyleChange = (nextStyle: TrophyBorderStyle) => {
    setBorderStyle(nextStyle)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, borderStyle: nextStyle },
      { mode: 'replace' }
    )
  }

  const handleSurfaceStyleChange = (nextStyle: TrophySurfaceStyle) => {
    setSurfaceStyle(nextStyle)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, surfaceStyle: nextStyle },
      { mode: 'replace' }
    )
  }

  const handleSpecialsLayoutChange = (nextLayout: TrophyPlaquesSpecialsLayout) => {
    setSpecialsLayout(nextLayout)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, specialsLayout: nextLayout },
      { mode: 'replace' }
    )
  }

  const handleClubhouseSizeMetricChange = (nextMetric: TrophyClubhouseSizeMetric) => {
    setClubhouseSizeMetric(nextMetric)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        clubhouseSizeMetric: nextMetric,
      },
      { mode: 'replace' }
    )
  }

  const handleClubhouseDualLayoutChange = (nextDual: TrophyClubhouseDualLayout) => {
    setClubhouseDualLayout(nextDual)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        clubhouseDualLayout: nextDual,
      },
      { mode: 'replace' }
    )
  }

  const handleClubhouseCurationChange = (nextCuration: TrophyClubhouseCuration) => {
    setClubhouseCuration(nextCuration)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        clubhouseCuration: nextCuration,
      },
      { mode: 'replace' }
    )
  }

  const handleClubhousePlaqueLayoutChange = (nextPlaqueLayout: TrophyClubhousePlaqueLayout) => {
    setClubhousePlaqueLayout(nextPlaqueLayout)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        clubhousePlaqueLayout: nextPlaqueLayout,
      },
      { mode: 'replace' }
    )
  }

  const handleClubhouseJitterChange = (nextJitter: TrophyClubhouseJitter) => {
    setClubhouseJitter(nextJitter)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        clubhouseJitter: nextJitter,
      },
      { mode: 'replace' }
    )
  }

  const handleDataSourceChange = (nextSample: boolean) => {
    setUseSampleData(nextSample)
    setInspectedTrophyId(null)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, trophy: null },
      { mode: 'replace', sampleOverride: nextSample }
    )
  }

  const handleInspectItem = useCallback(
    (item: TrophyDisplayItem) => {
      setInspectedTrophyId(item.raceResultId)
      syncFiltersToUrl(
        {
          ...activeFilters,
          carClass: filterResult.resolvedCarClass,
          trophy: item.raceResultId,
        },
        { mode: 'replace' }
      )
    },
    [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl]
  )

  const handleCloseModal = useCallback(() => {
    setInspectedTrophyId(null)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        trophy: null,
      },
      { mode: 'replace' }
    )
  }, [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl])

  const handleNavigatePrevious = useCallback(() => {
    if (inspectedIndex > 0) {
      handleInspectItem(displayItems[inspectedIndex - 1])
    }
  }, [displayItems, handleInspectItem, inspectedIndex])

  const handleNavigateNext = useCallback(() => {
    if (inspectedIndex >= 0 && inspectedIndex < displayItems.length - 1) {
      handleInspectItem(displayItems[inspectedIndex + 1])
    }
  }, [displayItems, handleInspectItem, inspectedIndex])

  const handleCabinetShortcut = (
    targetType: TrophyRoomTypeFilter,
    targetTier: TrophyRoomTierFilter
  ) => {
    const isAlreadyActive = typeFilter === targetType && tierFilter === targetTier
    const nextType: TrophyRoomTypeFilter = isAlreadyActive ? 'all' : targetType
    const nextTier: TrophyRoomTierFilter = isAlreadyActive ? 'all' : targetTier
    setTypeFilter(nextType)
    setTierFilter(nextTier)
    syncFiltersToUrl({
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
      type: nextType,
      tier: nextTier,
    })
  }

  const handleClearSearch = () => {
    setSearchInput('')
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, search: '' },
      { mode: 'replace' }
    )
  }

  const handleResetFilters = () => {
    setMine(DEFAULT_TROPHY_ROOM_FILTERS.mine)
    setTypeFilter(DEFAULT_TROPHY_ROOM_FILTERS.type)
    setTierFilter(DEFAULT_TROPHY_ROOM_FILTERS.tier)
    setCarClassFilter(DEFAULT_TROPHY_ROOM_FILTERS.carClass)
    setSearchInput(DEFAULT_TROPHY_ROOM_FILTERS.search)
    syncFiltersToUrl({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      view: viewMode,
      iconStyle,
      borderStyle,
      surfaceStyle,
      specialsLayout,
      clubhouseSizeMetric,
      clubhouseDualLayout,
      clubhouseCuration,
      clubhousePlaqueLayout,
      clubhouseJitter,
      trophy: inspectedTrophyId,
    })
  }

  const isPeriodEmpty = timeframeDisplayItems.length === 0 && allDisplayItems.length > 0
  const isFilterEmpty = timeframeDisplayItems.length > 0 && displayItems.length === 0

  const toolbarSummary = useMemo(() => {
    const podiumCount = teamTotals.podiumTotal
    const dentistryCount = teamTotals.dentistryTotal
    const totalCount = cards.length
    const podiumNoun = podiumCount === 1 ? 'Podium' : 'Podiums'
    if (filterResult.hasActiveFilters) {
      const poolNoun = timeframeCards.length === 1 ? 'trophy' : 'trophies'
      return `Showing ${totalCount} of ${timeframeCards.length} ${poolNoun} · ${podiumCount} ${podiumNoun} · ${dentistryCount} Dentistry`
    }
    const trophyNoun = totalCount === 1 ? 'trophy' : 'trophies'
    return `${totalCount} ${trophyNoun} · ${podiumCount} ${podiumNoun} · ${dentistryCount} Dentistry`
  }, [
    cards.length,
    timeframeCards.length,
    teamTotals.podiumTotal,
    teamTotals.dentistryTotal,
    filterResult.hasActiveFilters,
  ])

  const renderActiveView = () => {
    if (viewMode === 'clubhouse') {
      return (
        <ClubhouseWallView
          items={displayItems}
          typeFilter={typeFilter}
          sizeMetric={clubhouseSizeMetric}
          dualLayout={clubhouseDualLayout}
          curation={clubhouseCuration}
          plaqueLayout={clubhousePlaqueLayout}
          jitter={clubhouseJitter}
          onCurationChange={handleClubhouseCurationChange}
          onInspect={handleInspectItem}
        />
      )
    }

    const sharedProps = {
      items: displayItems,
      timeZone: viewerTimeZone,
      viewerCustomerId,
      iconStyle,
      borderStyle,
      surfaceStyle,
      specialsLayout,
      onInspect: handleInspectItem,
    }

    if (viewMode === 'wall') {
      return <HeritageWallView {...sharedProps} />
    }
    return <MetallicPlaquesView {...sharedProps} />
  }

  return (
    <div className={`${styles.page} ${PAGE_SURFACE_CLASSES[surfaceStyle]}`}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>Trophy Room</h1>
            <p className={styles.subtitle}>
              Celebrating our community&apos;s podium finishes and clean-driving Dentistry Awards
              together — newest first.
            </p>
          </div>

          <ResultsTimeframeFilters
            basePath="/trophy-room"
            timeframe={filter.timeframe}
            selectedRollingWindow={filter.selectedRollingWindow}
            selectedYear={filter.selectedYear}
            selectedSeasonKey={filter.selectedSeason?.key ?? null}
            availableYears={filter.availableYears}
            availableSeasons={filter.availableSeasons}
            extraQueryParams={extraQueryParams}
            onBeforeNavigate={handleBeforeTimeframeNavigate}
          />
        </header>

        <section className={styles.previewBar} aria-label="Trophy Room layout and style controls">
          <div className={styles.previewBarTop}>
            <div className={styles.previewGroups}>
              <div className={styles.previewGroup} role="group" aria-label="Trophy Room view">
                <Tooltip
                  multiline
                  position="bottom"
                  content="Switch between Trophy Room presentation concepts to compare layouts."
                >
                  <span className={styles.previewGroupLabel}>
                    <LayoutGrid size={13} aria-hidden="true" />
                    <span>View</span>
                  </span>
                </Tooltip>
                <div className={styles.previewButtonTrack}>
                  {TROPHY_ROOM_VIEW_OPTIONS.map((option) => (
                    <Tooltip
                      key={option.id}
                      multiline
                      position="bottom"
                      content={VIEW_OPTION_TOOLTIPS[option.id]}
                    >
                      <button
                        type="button"
                        aria-pressed={viewMode === option.id}
                        onClick={() => handleViewChange(option.id)}
                        className={`${styles.previewButton} ${
                          viewMode === option.id ? styles.previewButtonActive : ''
                        }`}
                      >
                        {option.id === 'plaques' ? (
                          <LayoutGrid size={13} aria-hidden="true" />
                        ) : option.id === 'clubhouse' ? (
                          <Award size={13} aria-hidden="true" />
                        ) : (
                          <List size={13} aria-hidden="true" />
                        )}
                        <span className={styles.previewLabel}>{option.title}</span>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              </div>

              {viewMode === 'clubhouse' ? (
                <>
                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Clubhouse trophy sizing metric"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Metric used to scale trophies from Little League shop cups up to monumental Crown Jewels."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Size</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_CLUBHOUSE_SIZE_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={CLUBHOUSE_SIZE_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={clubhouseSizeMetric === option.value}
                            onClick={() => handleClubhouseSizeMetricChange(option.value)}
                            className={`${styles.previewButton} ${
                              clubhouseSizeMetric === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Clubhouse dual-award layout"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="How races that win both a Podium finish and a Clean Driving Dentistry Award are arranged."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Pairs</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_CLUBHOUSE_DUAL_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={CLUBHOUSE_DUAL_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={clubhouseDualLayout === option.value}
                            onClick={() => handleClubhouseDualLayoutChange(option.value)}
                            className={`${styles.previewButton} ${
                              clubhouseDualLayout === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Clubhouse shelf curation mode"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Controls how many awards appear on the wall at once when your collection grows past 16."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Shelf</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_CLUBHOUSE_CURATION_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={CLUBHOUSE_CURATION_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={clubhouseCuration === option.value}
                            onClick={() => handleClubhouseCurationChange(option.value)}
                            className={`${styles.previewButton} ${
                              clubhouseCuration === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Clubhouse plaque placement layout"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Controls where Silver/Bronze series plaques hang relative to oak shelves (Special Events, Crown Jewels & Gold finishes are always physical trophies)."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Plaques</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_CLUBHOUSE_PLAQUE_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={CLUBHOUSE_PLAQUE_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={clubhousePlaqueLayout === option.value}
                            onClick={() => handleClubhousePlaqueLayoutChange(option.value)}
                            className={`${styles.previewButton} ${
                              clubhousePlaqueLayout === option.value
                                ? styles.previewButtonActive
                                : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>
                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Clubhouse placement jitter"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Controls how much random spacing, nail-height stagger, plank-depth shift, and hang tilt are applied so awards feel hand-placed instead of ruler-aligned."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Jitter</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_CLUBHOUSE_JITTER_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={CLUBHOUSE_JITTER_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={clubhouseJitter === option.value}
                            onClick={() => handleClubhouseJitterChange(option.value)}
                            className={`${styles.previewButton} ${
                              clubhouseJitter === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.previewGroup} role="group" aria-label="Icon style">
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Controls how ornate the trophy and dentistry emblems look across Gold, Silver, and Bronze."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Icons</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_ICON_STYLE_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={ICON_STYLE_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={iconStyle === option.value}
                            onClick={() => handleIconStyleChange(option.value)}
                            className={`${styles.previewButton} ${
                              iconStyle === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Border and background style"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Controls the ornateness of plaque borders, corner trim, and tier framing."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Background</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_BORDER_STYLE_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={BORDER_STYLE_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={borderStyle === option.value}
                            onClick={() => handleBorderStyleChange(option.value)}
                            className={`${styles.previewButton} ${
                              borderStyle === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  <div
                    className={styles.previewGroup}
                    role="group"
                    aria-label="Surface and gradient style"
                  >
                    <Tooltip
                      multiline
                      position="bottom"
                      content="Adjusts the background surface finish (radial gradient glow, subtle sheen, flat dark, or carbon)."
                    >
                      <span className={styles.previewGroupLabel}>
                        <span>Surface</span>
                      </span>
                    </Tooltip>
                    <div className={styles.previewButtonTrack}>
                      {TROPHY_SURFACE_STYLE_OPTIONS.map((option) => (
                        <Tooltip
                          key={option.value}
                          multiline
                          position="bottom"
                          content={SURFACE_STYLE_TOOLTIPS[option.value]}
                        >
                          <button
                            type="button"
                            aria-pressed={surfaceStyle === option.value}
                            onClick={() => handleSurfaceStyleChange(option.value)}
                            className={`${styles.previewButton} ${
                              surfaceStyle === option.value ? styles.previewButtonActive : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>{option.label}</span>
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>

                  {viewMode === 'plaques' ? (
                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Special events layout"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Controls whether major endurance special events get spotlight hero banners or wider plaques."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Specials</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        {TROPHY_PLAQUES_SPECIALS_OPTIONS.map((option) => (
                          <Tooltip
                            key={option.value}
                            multiline
                            position="bottom"
                            content={SPECIALS_LAYOUT_TOOLTIPS[option.value]}
                          >
                            <button
                              type="button"
                              aria-pressed={specialsLayout === option.value}
                              onClick={() => handleSpecialsLayoutChange(option.value)}
                              className={`${styles.previewButton} ${
                                specialsLayout === option.value ? styles.previewButtonActive : ''
                              }`}
                            >
                              <span className={styles.previewLabel}>{option.label}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div
                      className={styles.previewGroup}
                      role="group"
                      aria-label="Heritage Wall hero banner"
                    >
                      <Tooltip
                        multiline
                        position="bottom"
                        content="Toggles the featured top spotlight banner for the premier special event in Heritage Wall."
                      >
                        <span className={styles.previewGroupLabel}>
                          <span>Hero</span>
                        </span>
                      </Tooltip>
                      <div className={styles.previewButtonTrack}>
                        <Tooltip
                          multiline
                          position="bottom"
                          content="Show the featured top special-event hero banner above the season list."
                        >
                          <button
                            type="button"
                            aria-pressed={
                              specialsLayout === 'hero-wide' || specialsLayout === 'hero'
                            }
                            onClick={() =>
                              handleSpecialsLayoutChange(
                                specialsLayout === 'hero' ? 'hero' : 'hero-wide'
                              )
                            }
                            className={`${styles.previewButton} ${
                              specialsLayout === 'hero-wide' || specialsLayout === 'hero'
                                ? styles.previewButtonActive
                                : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>On</span>
                          </button>
                        </Tooltip>
                        <Tooltip
                          multiline
                          position="bottom"
                          content="Hide the hero banner and show every event in the compact season list."
                        >
                          <button
                            type="button"
                            aria-pressed={specialsLayout === 'none' || specialsLayout === 'wide'}
                            onClick={() => handleSpecialsLayoutChange('none')}
                            className={`${styles.previewButton} ${
                              specialsLayout === 'none' || specialsLayout === 'wide'
                                ? styles.previewButtonActive
                                : ''
                            }`}
                          >
                            <span className={styles.previewLabel}>Off</span>
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className={styles.previewToggles}>
              <div
                className={styles.dataSourceGroup}
                role="group"
                aria-label="Trophy Room data source"
              >
                <Tooltip
                  multiline
                  position="bottom"
                  content="Preview layouts using 20 diverse sample races across all grid sizes and seasons — does not modify the database."
                >
                  <button
                    type="button"
                    aria-pressed={useSampleData}
                    onClick={() => handleDataSourceChange(true)}
                    className={`${styles.dataSourceButton} ${
                      useSampleData ? styles.dataSourceButtonSampleActive : ''
                    }`}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    <span>Sample Data ({PREVIEW_MOCK_RACE_COUNT})</span>
                  </button>
                </Tooltip>
                <Tooltip
                  multiline
                  position="bottom"
                  content="Render your real synced iRacing race results from the database."
                >
                  <button
                    type="button"
                    aria-pressed={!useSampleData}
                    onClick={() => handleDataSourceChange(false)}
                    className={`${styles.dataSourceButton} ${
                      !useSampleData ? styles.dataSourceButtonLiveActive : ''
                    }`}
                  >
                    <Database size={13} aria-hidden="true" />
                    <span>Live DB ({results.length})</span>
                  </button>
                </Tooltip>
              </div>
            </div>
          </div>

          {useSampleData && (
            <div className={styles.previewSampleNotice} role="status">
              <span className={styles.previewSamplePill}>Sample Preview</span>
              <span>
                Showing {PREVIEW_MOCK_RACE_COUNT} sample trophies for layout preview — staging DB
                untouched
              </span>
            </div>
          )}
        </section>

        {cabinetScopeTotals.hasAny && (
          <section className={styles.cabinetTotals} aria-label="Team cabinet summary">
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'gold'}
              onClick={() => handleCabinetShortcut('podium', 'gold')}
              title={
                typeFilter === 'podium' && tierFilter === 'gold'
                  ? 'Clear Gold Podiums filter'
                  : 'Filter to Gold Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatGold} ${
                typeFilter === 'podium' && tierFilter === 'gold' ? styles.cabinetStatGoldActive : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumGold}
              </span>
              <span className={styles.cabinetStatLabel}>Gold Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'silver'}
              onClick={() => handleCabinetShortcut('podium', 'silver')}
              title={
                typeFilter === 'podium' && tierFilter === 'silver'
                  ? 'Clear Silver+ Podiums filter'
                  : 'Filter to Silver & Gold Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatSilver} ${
                typeFilter === 'podium' && tierFilter === 'silver'
                  ? styles.cabinetStatSilverActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumSilver}
              </span>
              <span className={styles.cabinetStatLabel}>Silver Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'podium' && tierFilter === 'all'}
              onClick={() => handleCabinetShortcut('podium', 'all')}
              title={
                typeFilter === 'podium' && tierFilter === 'all'
                  ? 'Clear Podiums filter'
                  : 'Filter to All Podiums'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatBronze} ${
                typeFilter === 'podium' && tierFilter === 'all'
                  ? styles.cabinetStatBronzeActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.podiumBronze}
              </span>
              <span className={styles.cabinetStatLabel}>Bronze Podiums</span>
            </button>
            <button
              type="button"
              aria-pressed={typeFilter === 'dentistry' && tierFilter === 'all'}
              onClick={() => handleCabinetShortcut('dentistry', 'all')}
              title={
                typeFilter === 'dentistry' && tierFilter === 'all'
                  ? 'Clear Dentistry Awards filter'
                  : 'Filter to Dentistry Awards'
              }
              className={`${styles.cabinetStat} ${styles.cabinetStatDentistry} ${
                typeFilter === 'dentistry' && tierFilter === 'all'
                  ? styles.cabinetStatDentistryActive
                  : ''
              }`}
            >
              <span className={styles.cabinetStatValue}>
                {cabinetScopeTotals.totals.dentistryTotal}
              </span>
              <span className={styles.cabinetStatLabel}>Dentistry</span>
            </button>
          </section>
        )}

        <section className={styles.filtersToolbar} aria-label="Trophy Room filters">
          <div className={styles.filtersControlsRow}>
            <button
              type="button"
              aria-pressed={mine}
              onClick={handleToggleMine}
              className={`${styles.myTrophiesButton} ${mine ? styles.myTrophiesButtonActive : ''}`}
            >
              <User size={14} aria-hidden="true" />
              <span>My Trophies</span>
            </button>

            <div className={styles.typeGroup} role="group" aria-label="Trophy type filter">
              {TROPHY_TYPE_OPTIONS.map((option) => {
                const button = (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={typeFilter === option.value}
                    aria-describedby={
                      option.value === 'dentistry' ? dentistryFilterTooltipId : undefined
                    }
                    onClick={() => handleTypeSelect(option.value)}
                    className={`${styles.typeButton} ${
                      typeFilter === option.value ? styles.typeButtonActive : ''
                    }`}
                  >
                    {option.label}
                  </button>
                )

                if (option.value === 'dentistry') {
                  return (
                    <Tooltip
                      key={option.value}
                      id={dentistryFilterTooltipId}
                      content={DENTISTRY_AWARD_EXPLANATION}
                      position="bottom"
                      multiline
                      className={styles.typeTooltipWrap}
                    >
                      {button}
                    </Tooltip>
                  )
                }

                return button
              })}
            </div>

            <div className={styles.selectField}>
              <label htmlFor={tierSelectId} className={styles.filterLabel}>
                Tier
              </label>
              <select
                id={tierSelectId}
                aria-label="Award Tier"
                className={styles.filterSelect}
                value={tierFilter}
                onChange={(e) => handleTierChange(e.target.value as TrophyRoomTierFilter)}
              >
                {TROPHY_TIER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.selectField}>
              <label htmlFor={classSelectId} className={styles.filterLabel}>
                Class
              </label>
              <Tooltip
                id={classTooltipId}
                content={filterResult.carClassDisabledReason ?? ''}
                disabled={!filterResult.isCarClassDisabled}
                multiline
                className={styles.classTooltipWrap}
              >
                <select
                  id={classSelectId}
                  aria-label="Car Class"
                  className={styles.filterSelect}
                  value={filterResult.resolvedCarClass}
                  disabled={filterResult.isCarClassDisabled}
                  aria-describedby={filterResult.isCarClassDisabled ? classTooltipId : undefined}
                  onChange={(e) => handleCarClassChange(e.target.value)}
                >
                  <option value="">All Classes</option>
                  {filterResult.dropdownCarClasses.map((carClass) => (
                    <option key={carClass} value={carClass}>
                      {carClass}
                    </option>
                  ))}
                </select>
              </Tooltip>
            </div>

            <div className={styles.searchField}>
              <label htmlFor={searchInputId} className={styles.srOnly}>
                Search by event or track
              </label>
              <Search size={14} className={styles.searchIcon} aria-hidden="true" />
              <input
                id={searchInputId}
                type="search"
                aria-label="Search by event or track"
                placeholder="Search event or track..."
                className={styles.searchInput}
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    syncFiltersToUrl(
                      {
                        ...activeFilters,
                        carClass: filterResult.resolvedCarClass,
                        search: searchInput.trim(),
                      },
                      { mode: 'replace' }
                    )
                  }
                }}
              />
              {searchInput.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear search"
                  className={styles.clearSearchButton}
                  onClick={handleClearSearch}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className={styles.filtersMetaRow}>
            <p className={styles.resultsSummary} aria-live="polite">
              {toolbarSummary}
            </p>

            {filterResult.hasActiveFilters && (
              <button
                type="button"
                className={styles.resetFiltersButton}
                onClick={handleResetFilters}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Reset filters</span>
              </button>
            )}
          </div>
        </section>

        {displayItems.length > 0 ? (
          renderActiveView()
        ) : (
          <section className={styles.emptyState} aria-label="Empty trophy room">
            <div className={styles.emptyEmblems} aria-hidden="true">
              <PodiumTrophyEmblem
                tier="GOLD"
                idSuffix={`${emptyEmblemIdPrefix}-empty-podium`}
                className={styles.emptyEmblem}
              />
              <DentistryAwardEmblem
                tier="GOLD"
                idSuffix={`${emptyEmblemIdPrefix}-empty-dentistry`}
                className={styles.emptyEmblem}
              />
            </div>
            <h2 className={styles.emptyTitle}>
              {isFilterEmpty
                ? 'No trophies match your filters'
                : isPeriodEmpty
                  ? `No trophies on the shelf for ${filter.periodLabel}`
                  : 'No trophies on the shelf yet'}
            </h2>
            <p className={styles.emptyDescription}>
              {isFilterEmpty
                ? `${timeframeDisplayItems.length} ${timeframeDisplayItems.length === 1 ? 'race is' : 'races are'} available in ${filter.periodLabel}, but none match the active filter combination.`
                : isPeriodEmpty
                  ? 'No podium finishes or clean-driving Dentistry Awards were recorded during this time period.'
                  : 'Podium finishes and clean-driving Dentistry Awards from completed team races will appear here automatically once official results sync.'}
            </p>
            {isFilterEmpty ? (
              <div className={styles.emptyActions}>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className={styles.emptyActionButton}
                >
                  Reset filters
                </button>
                {filter.timeframe !== 'all' && (
                  <Link
                    href={buildResultsTimeframeHref(
                      '/trophy-room',
                      { timeframe: 'all' },
                      extraQueryParams
                    )}
                    onClick={handleBeforeTimeframeNavigate}
                    className={styles.emptySecondaryAction}
                  >
                    View All-Time Trophies
                  </Link>
                )}
              </div>
            ) : isPeriodEmpty ? (
              <div className={styles.emptyActions}>
                <Link
                  href={buildResultsTimeframeHref(
                    '/trophy-room',
                    { timeframe: 'all' },
                    extraQueryParams
                  )}
                  onClick={handleBeforeTimeframeNavigate}
                  className={styles.emptyAction}
                >
                  View All-Time Trophies
                </Link>
                {filterResult.hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className={styles.emptySecondaryActionButton}
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <Link href="/events" className={styles.emptyAction}>
                Browse Upcoming Events
              </Link>
            )}
          </section>
        )}

        <footer className={styles.dentistryFooter} aria-label="Dentistry Award criteria">
          <p className={styles.dentistryFooterText}>
            <strong>Dentistry Awards</strong> celebrate clean driving in finished, non-disqualified
            team races: <strong>Gold ≤ {DENTISTRY_THRESHOLDS.GOLD}x/hr</strong> ·{' '}
            <strong>Silver ≤ {DENTISTRY_THRESHOLDS.SILVER}x/hr</strong> ·{' '}
            <strong>Bronze ≤ {DENTISTRY_THRESHOLDS.BRONZE}x/hr</strong> (race duration rounded up to
            the nearest 5 min).
          </p>
        </footer>
      </div>

      <TrophySpotlightModal
        item={inspectedItem}
        timeZone={viewerTimeZone}
        viewerCustomerId={viewerCustomerId}
        iconStyle={iconStyle}
        surfaceStyle={surfaceStyle}
        currentIndex={inspectedIndex}
        totalCount={inspectedIndex >= 0 ? displayItems.length : 0}
        onNavigatePrevious={handleNavigatePrevious}
        onNavigateNext={handleNavigateNext}
        onClose={handleCloseModal}
      />
    </div>
  )
}
