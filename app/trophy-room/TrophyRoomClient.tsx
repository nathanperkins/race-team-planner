'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { RotateCcw, Search, User, X } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import AdminFeaturePreviewBanner from '@/app/components/AdminFeaturePreviewBanner'
import DentistryThresholdControls from '@/app/components/DentistryThresholdControls'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import Tooltip from '@/components/Tooltip'
import { useAdminPreviewSettings } from '@/lib/admin-preview'
import {
  buildResultsTimeframeHref,
  matchesResultsTimeframe,
  resolveResultsTimeframeFilter,
} from '@/lib/results-timeframe-utils'
import {
  DEFAULT_TROPHY_ROOM_FILTERS,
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
} from '@/lib/trophy-room-filters'
import { expandTrophyCards, type TrophyRaceResultInput } from '@/lib/trophy-utils'
import TrophyCard from './TrophyCard'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import styles from './trophy-room.module.css'

export interface SerializedTrophyRaceResult extends Omit<TrophyRaceResultInput, 'startTime'> {
  startTime: string
}

interface TrophyRoomClientProps {
  results: readonly SerializedTrophyRaceResult[]
  viewerTimeZone: string
  viewerCustomerId?: number | null
  isAdmin?: boolean
  rawSearchParams: TrophyRoomRawSearchParams
  serverNowIso: string
}

const SEARCH_DEBOUNCE_MS = 250

export default function TrophyRoomClient({
  results,
  viewerTimeZone,
  viewerCustomerId = null,
  isAdmin = false,
  rawSearchParams,
  serverNowIso,
}: TrophyRoomClientProps) {
  const router = useRouter()
  const tierSelectId = useId()
  const classSelectId = useId()
  const classTooltipId = useId()
  const searchInputId = useId()
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const { settings, setShowDentistryAwards, setDentistryThresholds, resetDentistryThresholds } =
    useAdminPreviewSettings(isAdmin)

  const now = useMemo(() => new Date(serverNowIso), [serverNowIso])

  const parsedRawFilters = useMemo(() => parseTrophyRoomFilters(rawSearchParams), [rawSearchParams])
  const lastDispatchedSearchRef = useRef(parsedRawFilters.search)

  const [mine, setMine] = useState(parsedRawFilters.mine)
  const [typeFilter, setTypeFilter] = useState<TrophyRoomTypeFilter>(parsedRawFilters.type)
  const [tierFilter, setTierFilter] = useState<TrophyRoomTierFilter>(parsedRawFilters.tier)
  const [carClassFilter, setCarClassFilter] = useState(parsedRawFilters.carClass)
  const [searchInput, setSearchInput] = useState(parsedRawFilters.search)
  const [lastDispatchedSearch, setLastDispatchedSearch] = useState(parsedRawFilters.search)
  const [inFlightSearches, setInFlightSearches] = useState<string[]>([])

  const rawDiscreteKey = `${parsedRawFilters.mine ? '1' : '0'}|${parsedRawFilters.type}|${parsedRawFilters.tier}|${parsedRawFilters.carClass}`
  const [prevRawDiscreteKey, setPrevRawDiscreteKey] = useState(rawDiscreteKey)
  if (rawDiscreteKey !== prevRawDiscreteKey) {
    setPrevRawDiscreteKey(rawDiscreteKey)
    setMine(parsedRawFilters.mine)
    setTypeFilter(parsedRawFilters.type)
    setTierFilter(parsedRawFilters.tier)
    setCarClassFilter(parsedRawFilters.carClass)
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

  const allEligibleCards = useMemo(
    () =>
      expandTrophyCards(results, {
        includeDentistry: settings.showDentistryAwards,
        dentistryThresholds: settings.dentistryThresholds,
        viewerCustomerId,
      }),
    [results, settings.showDentistryAwards, settings.dentistryThresholds, viewerCustomerId]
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
    }),
    [mine, typeFilter, tierFilter, carClassFilter, searchInput]
  )

  const filterResult = useMemo(
    () =>
      applyTrophyRoomFilters(timeframeCards, activeFilters, {
        includeDentistry: settings.showDentistryAwards,
        viewerCustomerId,
      }),
    [timeframeCards, activeFilters, settings.showDentistryAwards, viewerCustomerId]
  )

  const cards = filterResult.filteredCards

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
      toTrophyRoomQueryParams(
        {
          ...activeFilters,
          carClass: filterResult.resolvedCarClass,
        },
        {
          includeDentistry: settings.showDentistryAwards,
        }
      ),
    [activeFilters, filterResult.resolvedCarClass, settings.showDentistryAwards]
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
    (
      nextFilters: TrophyRoomFilterState,
      options?: { mode?: 'push' | 'replace'; includeDentistry?: boolean }
    ) => {
      clearPendingSearchSync()
      const nextSearch = nextFilters.search.trim()
      if (nextSearch !== lastDispatchedSearchRef.current) {
        lastDispatchedSearchRef.current = nextSearch
        setLastDispatchedSearch(nextSearch)
        setInFlightSearches((prev) => [...prev.slice(-19), nextSearch])
      }
      const includeDentistry = options?.includeDentistry ?? settings.showDentistryAwards
      const href = buildTrophyRoomHref(timeframeSelection, nextFilters, { includeDentistry })
      pushUrl(href, options?.mode ?? 'push')
    },
    [clearPendingSearchSync, pushUrl, settings.showDentistryAwards, timeframeSelection]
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
    }
    const includeDentistry = settings.showDentistryAwards
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      lastDispatchedSearchRef.current = trimmedSearch
      setLastDispatchedSearch(trimmedSearch)
      setInFlightSearches((prev) => [...prev.slice(-19), trimmedSearch])
      const href = buildTrophyRoomHref(timeframeSelection, snapshotFilters, { includeDentistry })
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
    syncFiltersToUrl(DEFAULT_TROPHY_ROOM_FILTERS)
  }

  const handleToggleDentistryPreview = () => {
    const nextEnabled = !settings.showDentistryAwards
    setShowDentistryAwards(nextEnabled)
    if (!nextEnabled && typeFilter === 'dentistry') {
      setTypeFilter('all')
      syncFiltersToUrl(
        { ...activeFilters, carClass: filterResult.resolvedCarClass, type: 'all' },
        { mode: 'replace', includeDentistry: false }
      )
    }
  }

  const hasAnyTrophies = allEligibleCards.length > 0
  const isPeriodEmpty = hasAnyTrophies && timeframeCards.length === 0 && filter.timeframe !== 'all'
  const isFilterEmpty = timeframeCards.length > 0 && cards.length === 0

  const { podiumCount, dentistryCount } = useMemo(() => {
    let podium = 0
    let dentistry = 0
    for (const card of cards) {
      if (card.kind === 'PODIUM') {
        podium += 1
      } else {
        dentistry += 1
      }
    }
    return { podiumCount: podium, dentistryCount: dentistry }
  }, [cards])

  const matchSummary = `Showing ${dentistryCount} Dentistry ${dentistryCount === 1 ? 'Award' : 'Awards'} · ${podiumCount} Podium ${podiumCount === 1 ? 'Trophy' : 'Trophies'}`

  const toolbarSummary = useMemo(() => {
    if (settings.showDentistryAwards) {
      const podiumLabel = `${podiumCount} ${podiumCount === 1 ? 'Podium' : 'Podiums'}`
      const dentistryLabel = `${dentistryCount} Dentistry`
      if (filterResult.hasActiveFilters) {
        return `Showing ${cards.length} of ${timeframeCards.length} ${timeframeCards.length === 1 ? 'trophy' : 'trophies'} · ${podiumLabel} · ${dentistryLabel}`
      }
      return `${cards.length} ${cards.length === 1 ? 'trophy' : 'trophies'} · ${podiumLabel} · ${dentistryLabel}`
    }

    if (filterResult.hasActiveFilters) {
      return `Showing ${cards.length} of ${timeframeCards.length} Podium ${timeframeCards.length === 1 ? 'Trophy' : 'Trophies'}`
    }
    return `${cards.length} Podium ${cards.length === 1 ? 'Trophy' : 'Trophies'}`
  }, [
    settings.showDentistryAwards,
    podiumCount,
    dentistryCount,
    filterResult.hasActiveFilters,
    cards.length,
    timeframeCards.length,
  ])

  return (
    <div className={styles.container}>
      <div className={styles.content}>
        {isAdmin && (
          <div className={styles.bannerWrap}>
            <AdminFeaturePreviewBanner feature="trophy-room">
              <div className={styles.previewControlsHeader}>
                <div className={styles.previewToggleGroup}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.showDentistryAwards}
                    aria-label="Dentistry Awards Preview"
                    className={`${styles.switchTrack} ${
                      settings.showDentistryAwards ? styles.switchTrackOn : ''
                    }`}
                    onClick={handleToggleDentistryPreview}
                  >
                    <span
                      className={`${styles.switchThumb} ${
                        settings.showDentistryAwards ? styles.switchThumbOn : ''
                      }`}
                    />
                  </button>
                  <div className={styles.previewToggleText}>
                    <span className={styles.previewToggleLabel}>Dentistry Awards Preview</span>
                    <span className={styles.previewToggleHint}>
                      {settings.showDentistryAwards
                        ? 'Live cutoff tuning active — updates Trophy Room cards instantly.'
                        : `Off — showing ${podiumCount} Podium ${podiumCount === 1 ? 'Trophy' : 'Trophies'} only. Toggle on to preview and tune cutoffs.`}
                    </span>
                  </div>
                </div>
              </div>

              {settings.showDentistryAwards && (
                <DentistryThresholdControls
                  thresholds={settings.dentistryThresholds}
                  onChange={setDentistryThresholds}
                  onReset={resetDentistryThresholds}
                  statusSummary={matchSummary}
                />
              )}
            </AdminFeaturePreviewBanner>
          </div>
        )}

        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <h1 className={styles.title}>Trophy Room</h1>
            <p className={styles.subtitle}>
              {settings.showDentistryAwards
                ? "Celebrating our community's podium finishes and clean-driving Dentistry Awards together — newest first."
                : "Celebrating our community's podium finishes together — newest first."}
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

            {settings.showDentistryAwards && (
              <div className={styles.typeGroup} role="group" aria-label="Trophy type filter">
                {TROPHY_TYPE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={filterResult.effectiveType === option.value}
                    onClick={() => handleTypeSelect(option.value)}
                    className={`${styles.typeButton} ${
                      filterResult.effectiveType === option.value ? styles.typeButtonActive : ''
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}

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

        {cards.length > 0 ? (
          <section
            className={styles.grid}
            aria-label={
              settings.showDentistryAwards
                ? 'Team podium trophies and dentistry awards'
                : 'Team podium trophies'
            }
          >
            {cards.map((card) => (
              <TrophyCard key={card.cardId} card={card} timeZone={viewerTimeZone} />
            ))}
          </section>
        ) : (
          <section className={styles.emptyState} aria-label="Empty trophy room">
            <div className={styles.emptyEmblems} aria-hidden="true">
              <PodiumTrophyEmblem
                tier="GOLD"
                idSuffix="empty-podium"
                className={styles.emptyEmblem}
              />
              {settings.showDentistryAwards && (
                <DentistryAwardEmblem
                  tier="GOLD"
                  idSuffix="empty-dentistry"
                  className={styles.emptyEmblem}
                />
              )}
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
                  ? settings.showDentistryAwards
                    ? 'No podium finishes or clean-driving Dentistry Awards were recorded during this time period.'
                    : 'No podium finishes were recorded during this time period.'
                  : settings.showDentistryAwards
                    ? 'Podium finishes and clean-driving Dentistry Awards from completed team races will appear here automatically once official results sync.'
                    : 'Podium finishes from completed team races will appear here automatically once official results sync.'}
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
                  {settings.showDentistryAwards && (
                    <span className={styles.criteriaPill}>
                      Dentistry: Gold &lt; {settings.dentistryThresholds.gold}x/hr · Silver &lt;{' '}
                      {settings.dentistryThresholds.silver}x/hr · Bronze &lt;{' '}
                      {settings.dentistryThresholds.bronze}x/hr
                    </span>
                  )}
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
      </div>
    </div>
  )
}
