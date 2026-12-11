'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Database,
  Layers,
  LayoutGrid,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  User,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import Tooltip from '@/components/Tooltip'
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
} from '@/lib/results-timeframe-utils'
import {
  DEFAULT_TROPHY_ROOM_FILTERS,
  TROPHY_ROOM_VIEW_OPTIONS,
  TROPHY_TIER_OPTIONS,
  TROPHY_TYPE_OPTIONS,
  applyTrophyRoomFilters,
  buildTrophyRoomHref,
  parseTrophyRoomFilters,
  toTrophyRoomQueryParams,
  type TrophyRoomFilterState,
  type TrophyRoomRawSearchParams,
  type TrophyRoomTierFilter,
  type TrophyRoomTimeframeSelection,
  type TrophyRoomTypeFilter,
  type TrophyRoomViewMode,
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
import CleanWebCardsView from './views/CleanWebCardsView'
import GlassCabinetView from './views/GlassCabinetView'
import HeritageWallView from './views/HeritageWallView'
import MetallicPlaquesView from './views/MetallicPlaquesView'
import PaddockTableView from './views/PaddockTableView'
import { PREVIEW_MOCK_RACE_COUNT, buildPreviewMockResults } from './views/previewMockData'
import SeasonLedgerView from './views/SeasonLedgerView'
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

const SHOWCASE_VIEW_OPTIONS = TROPHY_ROOM_VIEW_OPTIONS.filter(
  (option) => option.category === 'showcase'
)
const TABLE_VIEW_OPTIONS = TROPHY_ROOM_VIEW_OPTIONS.filter((option) => option.category === 'table')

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

  const [useSampleData, setUseSampleData] = useState<boolean>(
    parsedSampleParam ?? resolvedDefaultUseSampleData
  )
  const [mine, setMine] = useState(parsedRawFilters.mine)
  const [typeFilter, setTypeFilter] = useState<TrophyRoomTypeFilter>(parsedRawFilters.type)
  const [tierFilter, setTierFilter] = useState<TrophyRoomTierFilter>(parsedRawFilters.tier)
  const [carClassFilter, setCarClassFilter] = useState(parsedRawFilters.carClass)
  const [viewMode, setViewMode] = useState<TrophyRoomViewMode>(parsedRawFilters.view)
  const [paired, setPaired] = useState(parsedRawFilters.paired)
  const [density, setDensity] = useState<'showcase' | 'compact'>('showcase')
  const [inspectedItem, setInspectedItem] = useState<TrophyDisplayItem | null>(null)
  const [searchInput, setSearchInput] = useState(parsedRawFilters.search)
  const [lastDispatchedSearch, setLastDispatchedSearch] = useState(parsedRawFilters.search)
  const [inFlightSearches, setInFlightSearches] = useState<string[]>([])

  const [prevSampleParam, setPrevSampleParam] = useState(parsedSampleParam)
  if (parsedSampleParam !== prevSampleParam) {
    setPrevSampleParam(parsedSampleParam)
    if (parsedSampleParam !== null) {
      setUseSampleData(parsedSampleParam)
      setInspectedItem(null)
    }
  }

  const rawDiscreteKey = `${parsedRawFilters.mine ? '1' : '0'}|${parsedRawFilters.type}|${parsedRawFilters.tier}|${parsedRawFilters.carClass}|${parsedRawFilters.view}|${parsedRawFilters.paired ? '1' : '0'}`
  const [prevRawDiscreteKey, setPrevRawDiscreteKey] = useState(rawDiscreteKey)
  if (rawDiscreteKey !== prevRawDiscreteKey) {
    setPrevRawDiscreteKey(rawDiscreteKey)
    setMine(parsedRawFilters.mine)
    setTypeFilter(parsedRawFilters.type)
    setTierFilter(parsedRawFilters.tier)
    setCarClassFilter(parsedRawFilters.carClass)
    setViewMode(parsedRawFilters.view)
    setPaired(parsedRawFilters.paired)
    setInspectedItem(null)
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

  const sampleResults = useMemo(
    () => buildPreviewMockResults(now, viewerCustomerId),
    [now, viewerCustomerId]
  )

  const activeResults = useSampleData ? sampleResults : results

  const allEligibleCards = useMemo(
    () =>
      expandTrophyCards(activeResults, {
        viewerCustomerId,
      }),
    [activeResults, viewerCustomerId]
  )

  const filter = useMemo(
    () => resolveResultsTimeframeFilter(allEligibleCards, rawSearchParams, now),
    [allEligibleCards, rawSearchParams, now]
  )

  const timeframeCards = useMemo(
    () => allEligibleCards.filter((card) => matchesResultsTimeframe(card.startTime, filter, now)),
    [allEligibleCards, filter, now]
  )

  const activeFilters: TrophyRoomFilterState = useMemo(
    () => ({
      mine,
      type: typeFilter,
      tier: tierFilter,
      carClass: carClassFilter,
      search: searchInput,
      view: viewMode,
      paired,
    }),
    [mine, typeFilter, tierFilter, carClassFilter, searchInput, viewMode, paired]
  )

  const filterResult = useMemo(
    () =>
      applyTrophyRoomFilters(timeframeCards, activeFilters, {
        viewerCustomerId,
      }),
    [timeframeCards, activeFilters, viewerCustomerId]
  )

  const cards = filterResult.filteredCards

  const displayItems = useMemo(() => buildTrophyDisplayItems(cards, { paired }), [cards, paired])

  const teamTotals = useMemo(() => computeTeamTrophyTotals(cards), [cards])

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

  const extraQueryParams = useMemo(
    () =>
      toTrophyRoomQueryParams({
        ...activeFilters,
        carClass: filterResult.resolvedCarClass,
      }),
    [activeFilters, filterResult.resolvedCarClass]
  )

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
    (nextFilters: TrophyRoomFilterState, options?: { mode?: 'push' | 'replace' }) => {
      clearPendingSearchSync()
      const nextSearch = nextFilters.search.trim()
      if (nextSearch !== lastDispatchedSearchRef.current) {
        lastDispatchedSearchRef.current = nextSearch
        setLastDispatchedSearch(nextSearch)
        setInFlightSearches((prev) => [...prev.slice(-19), nextSearch])
      }
      const href = buildTrophyRoomHref(timeframeSelection, nextFilters)
      pushUrl(href, options?.mode ?? 'push')
    },
    [clearPendingSearchSync, pushUrl, timeframeSelection]
  )

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue)
    clearPendingSearchSync()
    const trimmedSearch = nextValue.trim()
    if (trimmedSearch === lastDispatchedSearchRef.current) {
      return
    }
    const snapshotFilters: TrophyRoomFilterState = {
      mine,
      type: typeFilter,
      tier: tierFilter,
      carClass: filterResult.resolvedCarClass,
      search: trimmedSearch,
      view: viewMode,
      paired,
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
    setViewMode(nextView)
    syncFiltersToUrl({ ...activeFilters, carClass: filterResult.resolvedCarClass, view: nextView })
  }

  const handleTogglePaired = () => {
    const nextPaired = !paired
    setPaired(nextPaired)
    syncFiltersToUrl({
      ...activeFilters,
      carClass: filterResult.resolvedCarClass,
      paired: nextPaired,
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
      paired,
    })
  }

  const handleCloseSpotlight = useCallback(() => {
    setInspectedItem(null)
  }, [])

  const handleDataSourceChange = (nextUseSampleData: boolean) => {
    if (nextUseSampleData === useSampleData) {
      return
    }
    setUseSampleData(nextUseSampleData)
    setInspectedItem(null)
  }

  const hasAnyTrophies = allEligibleCards.length > 0
  const isPeriodEmpty = hasAnyTrophies && timeframeCards.length === 0 && filter.timeframe !== 'all'
  const isFilterEmpty = timeframeCards.length > 0 && cards.length === 0

  const toolbarSummary = useMemo(() => {
    const podiumLabel = `${teamTotals.podiumTotal} ${teamTotals.podiumTotal === 1 ? 'Podium' : 'Podiums'}`
    const dentistryLabel = `${teamTotals.dentistryTotal} Dentistry`
    if (filterResult.hasActiveFilters) {
      return `Showing ${cards.length} of ${timeframeCards.length} ${timeframeCards.length === 1 ? 'trophy' : 'trophies'} · ${podiumLabel} · ${dentistryLabel}`
    }
    return `${cards.length} ${cards.length === 1 ? 'trophy' : 'trophies'} · ${podiumLabel} · ${dentistryLabel}`
  }, [
    teamTotals.podiumTotal,
    teamTotals.dentistryTotal,
    filterResult.hasActiveFilters,
    cards.length,
    timeframeCards.length,
  ])

  const renderActiveView = () => {
    const sharedProps = {
      items: displayItems,
      timeZone: viewerTimeZone,
      viewerCustomerId,
      paired,
      onInspect: setInspectedItem,
    }

    switch (viewMode) {
      case 'a':
        return <GlassCabinetView {...sharedProps} />
      case 'b':
        return <HeritageWallView {...sharedProps} density={density} />
      case 'c':
        return <MetallicPlaquesView {...sharedProps} />
      case 'e':
        return <PaddockTableView {...sharedProps} />
      case 'f':
        return <SeasonLedgerView {...sharedProps} />
      case 'd':
      default:
        return <CleanWebCardsView {...sharedProps} />
    }
  }

  return (
    <div className={styles.container}>
      <div className={styles.content}>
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

        <section className={styles.previewBar} aria-label="Trophy Room layout switcher">
          <div className={styles.previewBarTop}>
            <div className={styles.previewGroups}>
              <div className={styles.previewGroup} role="group" aria-label="Showcase views">
                <span className={styles.previewGroupLabel}>
                  <LayoutGrid size={13} aria-hidden="true" />
                  <span>Showcase</span>
                </span>
                <div className={styles.previewButtonTrack}>
                  {SHOWCASE_VIEW_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={viewMode === option.id}
                      onClick={() => handleViewChange(option.id)}
                      className={`${styles.previewButton} ${
                        viewMode === option.id ? styles.previewButtonActive : ''
                      }`}
                      title={`${option.shortLabel}: ${option.title} (${option.badge})`}
                    >
                      <span className={styles.previewKey}>{option.shortLabel}</span>
                      <span className={styles.previewLabel}>{option.title}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.previewGroup} role="group" aria-label="Table views">
                <span className={styles.previewGroupLabel}>
                  <Table2 size={13} aria-hidden="true" />
                  <span>Table</span>
                </span>
                <div className={styles.previewButtonTrack}>
                  {TABLE_VIEW_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={viewMode === option.id}
                      onClick={() => handleViewChange(option.id)}
                      className={`${styles.previewButton} ${
                        viewMode === option.id ? styles.previewButtonActive : ''
                      }`}
                      title={`${option.shortLabel}: ${option.title} (${option.badge})`}
                    >
                      <span className={styles.previewKey}>{option.shortLabel}</span>
                      <span className={styles.previewLabel}>{option.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className={styles.previewToggles}>
              <div
                className={styles.dataSourceGroup}
                role="group"
                aria-label="Trophy Room data source"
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
              </div>

              <button
                type="button"
                aria-pressed={paired}
                onClick={handleTogglePaired}
                className={`${styles.pairToggleButton} ${paired ? styles.pairToggleButtonActive : ''}`}
              >
                <Layers size={14} aria-hidden="true" />
                <span>Pair Double-Awards</span>
              </button>

              {viewMode === 'b' && (
                <div
                  className={styles.densityGroup}
                  role="group"
                  aria-label="Heritage Wall density"
                >
                  <button
                    type="button"
                    aria-pressed={density === 'showcase'}
                    onClick={() => setDensity('showcase')}
                    className={`${styles.densityButton} ${
                      density === 'showcase' ? styles.densityButtonActive : ''
                    }`}
                  >
                    Showcase
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === 'compact'}
                    onClick={() => setDensity('compact')}
                    className={`${styles.densityButton} ${
                      density === 'compact' ? styles.densityButtonActive : ''
                    }`}
                  >
                    Compact Archive
                  </button>
                </div>
              )}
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

        {cards.length > 0 && (
          <section className={styles.cabinetTotals} aria-label="Team cabinet summary">
            <div className={`${styles.cabinetStat} ${styles.cabinetStatGold}`}>
              <span className={styles.cabinetStatValue}>{teamTotals.podiumGold}</span>
              <span className={styles.cabinetStatLabel}>Gold Podiums</span>
            </div>
            <div className={`${styles.cabinetStat} ${styles.cabinetStatSilver}`}>
              <span className={styles.cabinetStatValue}>{teamTotals.podiumSilver}</span>
              <span className={styles.cabinetStatLabel}>Silver Podiums</span>
            </div>
            <div className={`${styles.cabinetStat} ${styles.cabinetStatBronze}`}>
              <span className={styles.cabinetStatValue}>{teamTotals.podiumBronze}</span>
              <span className={styles.cabinetStatLabel}>Bronze Podiums</span>
            </div>
            <div className={`${styles.cabinetStat} ${styles.cabinetStatDentistry}`}>
              <span className={styles.cabinetStatValue}>{teamTotals.dentistryTotal}</span>
              <span className={styles.cabinetStatLabel}>Dentistry</span>
            </div>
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
                ? `${timeframeCards.length} ${timeframeCards.length === 1 ? 'trophy is' : 'trophies are'} available in ${filter.periodLabel}, but none match the active filter combination.`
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
                    className={styles.emptySecondaryButton}
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className={styles.emptyCriteria}>
                  <span className={styles.criteriaPill}>Podium: 1st–3rd in class</span>
                  <span className={styles.criteriaPill}>
                    Dentistry: Gold &lt; {DENTISTRY_THRESHOLDS.GOLD}x/hr · Silver &lt;{' '}
                    {DENTISTRY_THRESHOLDS.SILVER}x/hr · Bronze &lt; {DENTISTRY_THRESHOLDS.BRONZE}
                    x/hr
                  </span>
                </div>
                {filterResult.hasActiveFilters && (
                  <div className={styles.emptyActionsTopGap}>
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className={styles.emptyActionButton}
                    >
                      Reset filters
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        <footer className={styles.footnote} aria-label="Award criteria">
          <strong>Podium Trophies</strong> award 1st–3rd in class. {DENTISTRY_AWARD_EXPLANATION}
        </footer>
      </div>

      <TrophySpotlightModal
        item={inspectedItem}
        timeZone={viewerTimeZone}
        viewerCustomerId={viewerCustomerId}
        onClose={handleCloseSpotlight}
      />
    </div>
  )
}
