'use client'

import { useRouter } from 'next/navigation'
import { AlertCircle, X } from 'lucide-react'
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
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
} from '@/lib/results-timeframe-utils'
import {
  DEFAULT_TROPHY_ROOM_FILTERS,
  DEFAULT_TROPHY_SURFACE_STYLE,
  applyTrophyDisplayItemFilters,
  parseTrophyRoomFilters,
  toTrophyRoomQueryParams,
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
  type TrophyRoomTierFilter,
  type TrophyRoomTimeframeSelection,
  type TrophyRoomTypeFilter,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import {
  DENTISTRY_THRESHOLDS,
  buildTrophyDisplayItems,
  computeTeamTrophyTotals,
  expandTrophyCards,
  type TrophyDisplayItem,
} from '@/lib/trophy-utils'
import TrophyCabinetSummary from './components/TrophyCabinetSummary'
import TrophyEmptyState from './components/TrophyEmptyState'
import TrophyFiltersToolbar from './components/TrophyFiltersToolbar'
import {
  DEFAULT_CLUBHOUSE_OPTIONS,
  DEFAULT_PLAQUES_OPTIONS,
  DEFAULT_VIEW_OPTIONS_BY_VIEW,
  DEFAULT_WALL_OPTIONS,
  VIEW_PREFERENCE_STORAGE_KEY,
  buildViewFilterFields,
  extractUrlViewOverrides,
  getServerViewOptionsSnapshot,
  getServerViewPreferenceSnapshot,
  getStoredViewOptionsSnapshot,
  getStoredViewPreferenceSnapshot,
  hasExplicitParam,
  parseSampleQueryParam,
  subscribeViewOptions,
  subscribeViewPreference,
  writeStoredViewOptions,
} from './trophy-room-options'
import type {
  ClubhouseViewOptions,
  PartialViewOptionsByView,
  PlaquesViewOptions,
  StoredViewOptionsByView,
  TrophyRoomClientProps,
} from './types'
import ClubhouseWallView from './views/ClubhouseWallView'
import HeritageWallView from './views/HeritageWallView'
import MetallicPlaquesView from './views/MetallicPlaquesView'
import { buildPreviewMockResults } from './views/previewMockData'
import TrophyRoomTour, {
  getServerTrophyRoomTourSeen,
  markTrophyRoomTourSeen,
  readTrophyRoomTourSeen,
  subscribeTrophyRoomTourSeen,
} from './views/TrophyRoomTour'
import TrophySpotlightModal from './views/TrophySpotlightModal'
import styles from './trophy-room.module.css'

export type { SerializedTrophyRaceResult } from './types'

const SEARCH_DEBOUNCE_MS = 250

const PAGE_SURFACE_CLASSES: Record<TrophySurfaceStyle, string> = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
}

export default function TrophyRoomClient({
  results,
  viewerTimeZone,
  viewerCustomerId = null,
  isAdmin = false,
  clubName,
  rawSearchParams,
  serverNowIso,
  defaultUseSampleData,
}: TrophyRoomClientProps) {
  const normalizedClubName = clubName?.trim() || null
  const router = useRouter()
  const tierSelectId = useId()
  const classSelectId = useId()
  const classTooltipId = useId()
  const dentistryFilterTooltipId = useId()
  const doubleAwardsFilterTooltipId = useId()
  const searchInputId = useId()
  const emptyEmblemIdPrefix = useId()
  const viewOptionsPanelId = useId()
  const clubhouseWorkshopDrawerId = useId()
  const [showClubhouseWorkshop, setShowClubhouseWorkshop] = useState(false)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tourButtonRef = useRef<HTMLButtonElement | null>(null)
  const workshopButtonRef = useRef<HTMLButtonElement | null>(null)
  const lastCleanedTrophyParamRef = useRef<string | null>(null)

  const now = useMemo(() => new Date(serverNowIso), [serverNowIso])

  const parsedRawFilters = useMemo(() => parseTrophyRoomFilters(rawSearchParams), [rawSearchParams])
  const rawTrophyParam = useMemo(() => {
    const raw = Array.isArray(rawSearchParams.trophy)
      ? rawSearchParams.trophy[0]
      : rawSearchParams.trophy
    return typeof raw === 'string' ? raw.trim() : ''
  }, [rawSearchParams.trophy])
  const parsedSampleParam = useMemo(
    () => (isAdmin ? parseSampleQueryParam(rawSearchParams.sample) : null),
    [isAdmin, rawSearchParams.sample]
  )
  const resolvedDefaultUseSampleData = isAdmin ? (defaultUseSampleData ?? false) : false
  const lastDispatchedSearchRef = useRef(parsedRawFilters.search)

  const storedViewPreference = useSyncExternalStore(
    subscribeViewPreference,
    getStoredViewPreferenceSnapshot,
    getServerViewPreferenceSnapshot
  )
  const storedViewOptions = useSyncExternalStore(
    subscribeViewOptions,
    getStoredViewOptionsSnapshot,
    getServerViewOptionsSnapshot
  )
  const tourSeen = useSyncExternalStore(
    subscribeTrophyRoomTourSeen,
    readTrophyRoomTourSeen,
    getServerTrophyRoomTourSeen
  )

  const [useSampleData, setUseSampleData] = useState<boolean>(
    parsedSampleParam ?? resolvedDefaultUseSampleData
  )
  const effectiveUseSampleData = isAdmin && useSampleData
  const [mine, setMine] = useState(parsedRawFilters.mine)
  const [typeFilter, setTypeFilter] = useState<TrophyRoomTypeFilter>(parsedRawFilters.type)
  const [tierFilter, setTierFilter] = useState<TrophyRoomTierFilter>(parsedRawFilters.tier)
  const [carClassFilter, setCarClassFilter] = useState(parsedRawFilters.carClass)
  const [explicitViewMode, setExplicitViewMode] = useState<TrophyRoomViewMode | null>(
    hasExplicitParam(rawSearchParams.view) ? parsedRawFilters.view : null
  )
  const [urlViewOverrides, setUrlViewOverrides] = useState<PartialViewOptionsByView>(() =>
    extractUrlViewOverrides(rawSearchParams, parsedRawFilters)
  )
  const [sessionViewOverrides, setSessionViewOverrides] = useState<PartialViewOptionsByView>({})
  const [showViewOptions, setShowViewOptions] = useState(false)
  const [inspectedTrophyId, setInspectedTrophyId] = useState<string | null>(parsedRawFilters.trophy)
  const [missingTrophyNotice, setMissingTrophyNotice] = useState(false)
  const [prevUnmatchedRawTrophy, setPrevUnmatchedRawTrophy] = useState<string | null>(null)
  const [initialHasDeepLink] = useState(() => Boolean(rawTrophyParam))
  const [tourReplaying, setTourReplaying] = useState(false)
  const [tourDismissed, setTourDismissed] = useState(false)
  const [tourFocusOnOpen, setTourFocusOnOpen] = useState(false)
  const [tourStep, setTourStep] = useState(0)
  const [searchInput, setSearchInput] = useState(parsedRawFilters.search)
  const [lastDispatchedSearch, setLastDispatchedSearch] = useState(parsedRawFilters.search)
  const [inFlightSearches, setInFlightSearches] = useState<string[]>([])

  const viewMode: TrophyRoomViewMode =
    explicitViewMode ?? storedViewPreference ?? parsedRawFilters.view

  const [prevSampleParam, setPrevSampleParam] = useState(parsedSampleParam)
  if (parsedSampleParam !== prevSampleParam) {
    setPrevSampleParam(parsedSampleParam)
    if (parsedSampleParam !== null && isAdmin) {
      setUseSampleData(parsedSampleParam)
    }
  }

  const rawDiscreteKey = [
    parsedRawFilters.mine ? '1' : '0',
    parsedRawFilters.type,
    parsedRawFilters.tier,
    parsedRawFilters.carClass,
    hasExplicitParam(rawSearchParams.view) ? parsedRawFilters.view : '',
    hasExplicitParam(rawSearchParams.icon) ? parsedRawFilters.iconStyle : '',
    hasExplicitParam(rawSearchParams.border) ? parsedRawFilters.borderStyle : '',
    hasExplicitParam(rawSearchParams.surface) ? parsedRawFilters.surfaceStyle : '',
    hasExplicitParam(rawSearchParams.specials) ? parsedRawFilters.specialsLayout : '',
    hasExplicitParam(rawSearchParams.size) ? parsedRawFilters.clubhouseSizeMetric : '',
    hasExplicitParam(rawSearchParams.dual) ? parsedRawFilters.clubhouseDualLayout : '',
    hasExplicitParam(rawSearchParams.shelf) ? parsedRawFilters.clubhouseCuration : '',
    hasExplicitParam(rawSearchParams.plaques) ? parsedRawFilters.clubhousePlaqueLayout : '',
    hasExplicitParam(rawSearchParams.jitter) ? parsedRawFilters.clubhouseJitter : '',
    hasExplicitParam(rawSearchParams.labels) ? parsedRawFilters.clubhouseLabels : '',
    parsedRawFilters.trophy ?? '',
  ].join('|')
  const [prevRawDiscreteKey, setPrevRawDiscreteKey] = useState(rawDiscreteKey)
  if (rawDiscreteKey !== prevRawDiscreteKey) {
    setPrevRawDiscreteKey(rawDiscreteKey)
    setMine(parsedRawFilters.mine)
    setTypeFilter(parsedRawFilters.type)
    setTierFilter(parsedRawFilters.tier)
    setCarClassFilter(parsedRawFilters.carClass)
    if (hasExplicitParam(rawSearchParams.view)) {
      setExplicitViewMode(parsedRawFilters.view)
    }
    setUrlViewOverrides(extractUrlViewOverrides(rawSearchParams, parsedRawFilters))
    setSessionViewOverrides({})
    setInspectedTrophyId(parsedRawFilters.trophy)
    if (parsedRawFilters.trophy) {
      setTourReplaying(false)
    }
  }

  const resolvedViewOptions: StoredViewOptionsByView = useMemo(
    () => ({
      clubhouse: {
        ...storedViewOptions.clubhouse,
        ...urlViewOverrides.clubhouse,
        ...sessionViewOverrides.clubhouse,
      },
      plaques: {
        ...storedViewOptions.plaques,
        ...urlViewOverrides.plaques,
        ...sessionViewOverrides.plaques,
      },
      wall: {
        ...storedViewOptions.wall,
        ...urlViewOverrides.wall,
        ...sessionViewOverrides.wall,
      },
    }),
    [storedViewOptions, urlViewOverrides, sessionViewOverrides]
  )

  const activeClubhouseOptions = resolvedViewOptions.clubhouse
  const activePlaquesOptions = resolvedViewOptions.plaques
  const activeWallOptions = resolvedViewOptions.wall

  const iconStyle: TrophyIconStyle =
    viewMode === 'wall' ? activeWallOptions.iconStyle : activePlaquesOptions.iconStyle
  const borderStyle: TrophyBorderStyle =
    viewMode === 'wall' ? activeWallOptions.borderStyle : activePlaquesOptions.borderStyle
  const surfaceStyle: TrophySurfaceStyle =
    viewMode === 'wall'
      ? activeWallOptions.surfaceStyle
      : viewMode === 'plaques'
        ? activePlaquesOptions.surfaceStyle
        : DEFAULT_TROPHY_SURFACE_STYLE
  const specialsLayout: TrophyPlaquesSpecialsLayout =
    viewMode === 'wall' ? activeWallOptions.specialsLayout : activePlaquesOptions.specialsLayout
  const clubhouseSizeMetric = activeClubhouseOptions.sizeMetric
  const clubhouseDualLayout = activeClubhouseOptions.dualLayout
  const clubhouseCuration = activeClubhouseOptions.curation
  const clubhousePlaqueLayout = activeClubhouseOptions.plaqueLayout
  const clubhouseJitter = activeClubhouseOptions.jitter
  const clubhouseLabels = activeClubhouseOptions.labels

  const activeViewCustomizedCount = useMemo(() => {
    if (viewMode === 'clubhouse') {
      return [
        activeClubhouseOptions.sizeMetric !== DEFAULT_CLUBHOUSE_OPTIONS.sizeMetric,
        activeClubhouseOptions.dualLayout !== DEFAULT_CLUBHOUSE_OPTIONS.dualLayout,
        activeClubhouseOptions.curation !== DEFAULT_CLUBHOUSE_OPTIONS.curation,
        activeClubhouseOptions.plaqueLayout !== DEFAULT_CLUBHOUSE_OPTIONS.plaqueLayout,
        activeClubhouseOptions.jitter !== DEFAULT_CLUBHOUSE_OPTIONS.jitter,
        activeClubhouseOptions.labels !== DEFAULT_CLUBHOUSE_OPTIONS.labels,
      ].filter(Boolean).length
    }
    if (viewMode === 'wall') {
      return [
        activeWallOptions.iconStyle !== DEFAULT_WALL_OPTIONS.iconStyle,
        activeWallOptions.borderStyle !== DEFAULT_WALL_OPTIONS.borderStyle,
        activeWallOptions.surfaceStyle !== DEFAULT_WALL_OPTIONS.surfaceStyle,
        activeWallOptions.specialsLayout !== DEFAULT_WALL_OPTIONS.specialsLayout,
      ].filter(Boolean).length
    }
    return [
      activePlaquesOptions.iconStyle !== DEFAULT_PLAQUES_OPTIONS.iconStyle,
      activePlaquesOptions.borderStyle !== DEFAULT_PLAQUES_OPTIONS.borderStyle,
      activePlaquesOptions.surfaceStyle !== DEFAULT_PLAQUES_OPTIONS.surfaceStyle,
      activePlaquesOptions.specialsLayout !== DEFAULT_PLAQUES_OPTIONS.specialsLayout,
    ].filter(Boolean).length
  }, [viewMode, activeClubhouseOptions, activePlaquesOptions, activeWallOptions])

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
    () =>
      effectiveUseSampleData
        ? buildPreviewMockResults(serverNowIso, viewerCustomerId, normalizedClubName)
        : results,
    [effectiveUseSampleData, serverNowIso, viewerCustomerId, normalizedClubName, results]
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

  const dataFilters: TrophyRoomFilterState = useMemo(
    () => ({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      mine,
      type: typeFilter,
      tier: tierFilter,
      carClass: carClassFilter,
      search: searchInput,
    }),
    [mine, typeFilter, tierFilter, carClassFilter, searchInput]
  )

  const activeFilters: TrophyRoomFilterState = useMemo(
    () => ({
      ...dataFilters,
      ...buildViewFilterFields(viewMode, resolvedViewOptions),
      trophy: inspectedTrophyId,
    }),
    [dataFilters, viewMode, resolvedViewOptions, inspectedTrophyId]
  )

  const filterResult = useMemo(
    () =>
      applyTrophyDisplayItemFilters(timeframeDisplayItems, dataFilters, {
        viewerCustomerId,
      }),
    [timeframeDisplayItems, dataFilters, viewerCustomerId]
  )

  const cabinetScopeTotals = useMemo(() => {
    const scopeResult = applyTrophyDisplayItemFilters(
      timeframeDisplayItems,
      {
        ...dataFilters,
        type: 'all',
        tier: 'all',
      },
      { viewerCustomerId }
    )
    return {
      hasAny: scopeResult.filteredCards.length > 0,
      totals: computeTeamTrophyTotals(scopeResult.filteredCards),
    }
  }, [timeframeDisplayItems, dataFilters, viewerCustomerId])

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

  const rawTrophyExists = useMemo(() => {
    if (!parsedRawFilters.trophy) return false
    return allDisplayItems.some(
      (item) =>
        item.raceResultId === parsedRawFilters.trophy || item.itemId === parsedRawFilters.trophy
    )
  }, [allDisplayItems, parsedRawFilters.trophy])

  // Detect unknown or malformed ?trophy= query parameters during render (zero setState in useEffect)
  const unmatchedRawTrophy =
    rawTrophyParam && (!parsedRawFilters.trophy || !rawTrophyExists) ? rawTrophyParam : null
  if (unmatchedRawTrophy !== null && unmatchedRawTrophy !== prevUnmatchedRawTrophy) {
    setPrevUnmatchedRawTrophy(unmatchedRawTrophy)
    setMissingTrophyNotice(true)
    if (inspectedTrophyId !== null) {
      setInspectedTrophyId(null)
    }
  }

  const tourOpen =
    !inspectedItem && (tourReplaying || (!tourSeen && !tourDismissed && !initialHasDeepLink))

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
    if (isAdmin && (effectiveUseSampleData || parsedSampleParam !== null)) {
      params.sample = effectiveUseSampleData ? '1' : '0'
    }
    return params
  }, [
    activeFilters,
    filterResult.resolvedCarClass,
    isAdmin,
    parsedSampleParam,
    effectiveUseSampleData,
  ])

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
      const sampleVal = isAdmin
        ? options?.sampleOverride !== undefined
          ? options.sampleOverride
          : effectiveUseSampleData || parsedSampleParam !== null
            ? effectiveUseSampleData
            : null
        : null
      if (sampleVal !== null) {
        queryParams.sample = sampleVal ? '1' : '0'
      }
      const href = buildResultsTimeframeHref('/trophy-room', timeframeSelection, queryParams)
      pushUrl(href, options?.mode ?? 'push')
    },
    [
      clearPendingSearchSync,
      isAdmin,
      parsedSampleParam,
      pushUrl,
      timeframeSelection,
      effectiveUseSampleData,
    ]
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
      syncFiltersToUrl(snapshotFilters, { mode: 'replace' })
    }, SEARCH_DEBOUNCE_MS)
  }

  const handleSearchSubmit = () => {
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        search: searchInput.trim(),
      },
      { mode: 'replace' }
    )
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

  const persistAndSyncViewOptions = (
    targetView: TrophyRoomViewMode,
    nextOptions: StoredViewOptionsByView
  ) => {
    writeStoredViewOptions(nextOptions)
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        ...buildViewFilterFields(targetView, nextOptions),
      },
      { mode: 'replace' }
    )
  }

  const handleViewChange = (nextView: TrophyRoomViewMode) => {
    setExplicitViewMode(nextView)
    try {
      window.localStorage.setItem(VIEW_PREFERENCE_STORAGE_KEY, nextView)
    } catch {
      // Ignore storage errors
    }
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        ...buildViewFilterFields(nextView, resolvedViewOptions),
      },
      { mode: 'replace' }
    )
  }

  const updateStyledViewOption = <K extends keyof PlaquesViewOptions>(
    key: K,
    value: PlaquesViewOptions[K]
  ) => {
    const targetView: 'plaques' | 'wall' = viewMode === 'wall' ? 'wall' : 'plaques'
    const nextViewBlock =
      targetView === 'wall'
        ? { ...resolvedViewOptions.wall, [key]: value }
        : { ...resolvedViewOptions.plaques, [key]: value }
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      [targetView]: nextViewBlock,
    }
    setSessionViewOverrides((prev) => ({
      ...prev,
      [targetView]: { ...prev[targetView], [key]: value },
    }))
    persistAndSyncViewOptions(targetView, nextAll)
  }

  const updateClubhouseOption = <K extends keyof ClubhouseViewOptions>(
    key: K,
    value: ClubhouseViewOptions[K]
  ) => {
    const nextClubhouse: ClubhouseViewOptions = {
      ...resolvedViewOptions.clubhouse,
      [key]: value,
    }
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      clubhouse: nextClubhouse,
    }
    setSessionViewOverrides((prev) => ({
      ...prev,
      clubhouse: { ...prev.clubhouse, [key]: value },
    }))
    persistAndSyncViewOptions('clubhouse', nextAll)
  }

  const handleIconStyleChange = (nextStyle: TrophyIconStyle) => {
    updateStyledViewOption('iconStyle', nextStyle)
  }

  const handleBorderStyleChange = (nextStyle: TrophyBorderStyle) => {
    updateStyledViewOption('borderStyle', nextStyle)
  }

  const handleSurfaceStyleChange = (nextStyle: TrophySurfaceStyle) => {
    updateStyledViewOption('surfaceStyle', nextStyle)
  }

  const handleSpecialsLayoutChange = (nextLayout: TrophyPlaquesSpecialsLayout) => {
    updateStyledViewOption('specialsLayout', nextLayout)
  }

  const handleClubhouseSizeMetricChange = (nextMetric: TrophyClubhouseSizeMetric) => {
    updateClubhouseOption('sizeMetric', nextMetric)
  }

  const handleClubhouseDualLayoutChange = (nextDual: TrophyClubhouseDualLayout) => {
    updateClubhouseOption('dualLayout', nextDual)
  }

  const handleClubhouseCurationChange = (nextCuration: TrophyClubhouseCuration) => {
    updateClubhouseOption('curation', nextCuration)
  }

  const handleClubhousePlaqueLayoutChange = (nextPlaqueLayout: TrophyClubhousePlaqueLayout) => {
    updateClubhouseOption('plaqueLayout', nextPlaqueLayout)
  }

  const handleClubhouseJitterChange = (nextJitter: TrophyClubhouseJitter) => {
    updateClubhouseOption('jitter', nextJitter)
  }

  const handleClubhouseLabelsChange = (nextLabels: TrophyClubhouseLabels) => {
    updateClubhouseOption('labels', nextLabels)
  }

  const handleResetActiveViewOptions = () => {
    const defaultForView = DEFAULT_VIEW_OPTIONS_BY_VIEW[viewMode]
    const nextAll: StoredViewOptionsByView = {
      ...resolvedViewOptions,
      [viewMode]: defaultForView,
    }
    setUrlViewOverrides((prev) => ({
      ...prev,
      [viewMode]: undefined,
    }))
    setSessionViewOverrides((prev) => ({
      ...prev,
      [viewMode]: defaultForView,
    }))
    persistAndSyncViewOptions(viewMode, nextAll)
  }

  const handleDataSourceChange = (nextSample: boolean) => {
    if (!isAdmin) return
    setUseSampleData(nextSample)
    setInspectedTrophyId(null)
    setMissingTrophyNotice(false)
    syncFiltersToUrl(
      { ...activeFilters, carClass: filterResult.resolvedCarClass, trophy: null },
      { mode: 'replace', sampleOverride: nextSample }
    )
  }

  const handleInspectItem = useCallback(
    (item: TrophyDisplayItem) => {
      setMissingTrophyNotice(false)
      setTourReplaying(false)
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

  // Strip unknown or malformed ?trophy= query parameters from the URL once (zero setState in effect)
  useEffect(() => {
    if (!unmatchedRawTrophy || lastCleanedTrophyParamRef.current === unmatchedRawTrophy) return
    lastCleanedTrophyParamRef.current = unmatchedRawTrophy
    syncFiltersToUrl(
      {
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
        trophy: null,
      },
      { mode: 'replace' }
    )
  }, [activeFilters, filterResult.resolvedCarClass, syncFiltersToUrl, unmatchedRawTrophy])

  const handleCloseTour = useCallback(() => {
    const shouldRestoreFocus = tourFocusOnOpen
    setTourReplaying(false)
    setTourDismissed(true)
    setTourFocusOnOpen(false)
    markTrophyRoomTourSeen()
    if (shouldRestoreFocus) {
      tourButtonRef.current?.focus()
    }
  }, [tourFocusOnOpen])

  const handleReplayTour = useCallback(() => {
    setTourStep(0)
    setTourDismissed(false)
    setTourFocusOnOpen(true)
    setTourReplaying(true)
  }, [])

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
      ...buildViewFilterFields(viewMode, resolvedViewOptions),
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

  const handleCloseWorkshop = useCallback(() => {
    setShowClubhouseWorkshop(false)
    workshopButtonRef.current?.focus()
  }, [])

  const renderActiveView = () => {
    if (viewMode === 'clubhouse') {
      return (
        <ClubhouseWallView
          items={displayItems}
          typeFilter={typeFilter}
          timeZone={viewerTimeZone}
          clubName={normalizedClubName}
          sizeMetric={clubhouseSizeMetric}
          dualLayout={clubhouseDualLayout}
          curation={clubhouseCuration}
          plaqueLayout={clubhousePlaqueLayout}
          jitter={clubhouseJitter}
          labels={clubhouseLabels}
          isAdmin={isAdmin}
          showWorkshop={isAdmin && showClubhouseWorkshop}
          workshopDrawerId={clubhouseWorkshopDrawerId}
          onCloseWorkshop={handleCloseWorkshop}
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
    <div className={`${styles.container} ${PAGE_SURFACE_CLASSES[surfaceStyle]}`}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>Trophy Room</h1>
            <p className={styles.subtitle}>
              Celebrating our community&apos;s podium finishes and clean-driving Dentistry Awards
              together — newest first.
            </p>
          </div>

          <div className={styles.timeframeTourWrap} data-tour-target="timeframe">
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
          </div>
        </header>

        {missingTrophyNotice && (
          <div className={styles.missingTrophyNotice} role="status">
            <div className={styles.missingTrophyText}>
              <AlertCircle size={15} aria-hidden="true" />
              <span>That award wasn&apos;t found in the Trophy Room.</span>
            </div>
            <button
              type="button"
              className={styles.missingTrophyDismiss}
              aria-label="Dismiss award not found notice"
              onClick={() => setMissingTrophyNotice(false)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <TrophyFiltersToolbar
          tierSelectId={tierSelectId}
          classSelectId={classSelectId}
          classTooltipId={classTooltipId}
          dentistryFilterTooltipId={dentistryFilterTooltipId}
          doubleAwardsFilterTooltipId={doubleAwardsFilterTooltipId}
          searchInputId={searchInputId}
          viewOptionsPanelId={viewOptionsPanelId}
          clubhouseWorkshopDrawerId={clubhouseWorkshopDrawerId}
          tourButtonRef={tourButtonRef}
          workshopButtonRef={workshopButtonRef}
          mine={mine}
          typeFilter={typeFilter}
          tierFilter={tierFilter}
          resolvedCarClass={filterResult.resolvedCarClass}
          dropdownCarClasses={filterResult.dropdownCarClasses}
          isCarClassDisabled={filterResult.isCarClassDisabled}
          carClassDisabledReason={filterResult.carClassDisabledReason}
          searchInput={searchInput}
          viewMode={viewMode}
          showViewOptions={showViewOptions}
          activeViewCustomizedCount={activeViewCustomizedCount}
          tourOpen={tourOpen}
          toolbarSummary={toolbarSummary}
          hasActiveFilters={filterResult.hasActiveFilters}
          effectiveUseSampleData={effectiveUseSampleData}
          onToggleMine={handleToggleMine}
          onTypeSelect={handleTypeSelect}
          onTierChange={handleTierChange}
          onCarClassChange={handleCarClassChange}
          onSearchChange={handleSearchChange}
          onSearchSubmit={handleSearchSubmit}
          onClearSearch={handleClearSearch}
          onViewChange={handleViewChange}
          onToggleViewOptions={() => setShowViewOptions((open) => !open)}
          onReplayTour={handleReplayTour}
          onResetFilters={handleResetFilters}
          onResetActiveViewOptions={handleResetActiveViewOptions}
          clubhouseSizeMetric={clubhouseSizeMetric}
          clubhouseDualLayout={clubhouseDualLayout}
          clubhouseCuration={clubhouseCuration}
          clubhousePlaqueLayout={clubhousePlaqueLayout}
          clubhouseJitter={clubhouseJitter}
          clubhouseLabels={clubhouseLabels}
          onClubhouseSizeMetricChange={handleClubhouseSizeMetricChange}
          onClubhouseDualLayoutChange={handleClubhouseDualLayoutChange}
          onClubhouseCurationChange={handleClubhouseCurationChange}
          onClubhousePlaqueLayoutChange={handleClubhousePlaqueLayoutChange}
          onClubhouseJitterChange={handleClubhouseJitterChange}
          onClubhouseLabelsChange={handleClubhouseLabelsChange}
          iconStyle={iconStyle}
          borderStyle={borderStyle}
          surfaceStyle={surfaceStyle}
          specialsLayout={specialsLayout}
          onIconStyleChange={handleIconStyleChange}
          onBorderStyleChange={handleBorderStyleChange}
          onSurfaceStyleChange={handleSurfaceStyleChange}
          onSpecialsLayoutChange={handleSpecialsLayoutChange}
          isAdmin={isAdmin}
          liveResultsCount={results.length}
          hasDisplayItems={displayItems.length > 0}
          showClubhouseWorkshop={showClubhouseWorkshop}
          onDataSourceChange={handleDataSourceChange}
          onToggleClubhouseWorkshop={() => setShowClubhouseWorkshop((open) => !open)}
        />

        {cabinetScopeTotals.hasAny && (
          <TrophyCabinetSummary
            totals={cabinetScopeTotals.totals}
            typeFilter={typeFilter}
            tierFilter={tierFilter}
            onCabinetShortcut={handleCabinetShortcut}
          />
        )}

        <div data-tour-target="showcase">
          {displayItems.length > 0 ? (
            renderActiveView()
          ) : (
            <TrophyEmptyState
              emptyEmblemIdPrefix={emptyEmblemIdPrefix}
              isFilterEmpty={isFilterEmpty}
              isPeriodEmpty={isPeriodEmpty}
              timeframeItemCount={timeframeDisplayItems.length}
              periodLabel={filter.periodLabel}
              timeframe={filter.timeframe}
              hasActiveFilters={filterResult.hasActiveFilters}
              extraQueryParams={extraQueryParams}
              onResetFilters={handleResetFilters}
              onBeforeTimeframeNavigate={handleBeforeTimeframeNavigate}
            />
          )}
        </div>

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

      <TrophyRoomTour
        open={tourOpen}
        stepIndex={tourStep}
        focusOnOpen={tourFocusOnOpen}
        onStepChange={setTourStep}
        onClose={handleCloseTour}
      />

      <TrophySpotlightModal
        item={inspectedItem}
        timeZone={viewerTimeZone}
        viewerCustomerId={viewerCustomerId}
        clubName={normalizedClubName}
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
