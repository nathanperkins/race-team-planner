'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Calendar,
  ChevronsDownUp,
  ChevronsUpDown,
  Layers,
  Search,
  Trophy,
  X,
} from 'lucide-react'
import PinnedEventsStrip from '@/components/PinnedEventsStrip'
import Tooltip from '@/components/Tooltip'
import type { DriverHubData } from '@/lib/driver-hub-data'
import {
  DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
  DRIVER_HUB_ROLLING_WINDOW_OPTIONS,
  buildDriverHubHref,
  filterDriverHubCompletedEntries,
  getDefaultDriverHubCompletedFilters,
  groupScheduledEntriesBySeason,
  normalizeDriverHubRollingParam,
  partitionDriverHubOverview,
  type DriverHubCompletedEntry,
  type DriverHubFilterState,
  type DriverHubSourceFilter,
  type DriverHubTab,
  type DriverHubUpcomingEntry,
} from '@/lib/driver-hub-utils'
import type { RegistrationsOutcomeFilter } from '@/lib/registration-filters'
import type { ResultsTimeframe } from '@/lib/results-timeframe-utils'
import CompletedRaceCard, { isCompletedEntryExpandable } from './CompletedRaceCard'
import DriverHubHeader from './DriverHubHeader'
import UpcomingRaceCard from './UpcomingRaceCard'
import styles from './driver-hub.module.css'

const SEARCH_DEBOUNCE_MS = 250

export interface DriverHubClientProps {
  data: DriverHubData
  initialFilters: DriverHubFilterState
  appBaseUrl: string
  discordGuildId?: string
  clubName?: string | null
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function normalizeUpcomingEntries(
  entries: ReadonlyArray<DriverHubUpcomingEntry>
): DriverHubUpcomingEntry[] {
  return entries.map((entry) => ({
    ...entry,
    startTime: toDate(entry.startTime),
    endTime: toDate(entry.endTime),
    availableRaces: entry.availableRaces.map((r) => ({
      ...r,
      startTime: toDate(r.startTime),
    })),
  }))
}

function normalizeCompletedEntries(
  entries: ReadonlyArray<DriverHubCompletedEntry>
): DriverHubCompletedEntry[] {
  return entries.map((entry) => ({
    ...entry,
    sortTime: toDate(entry.sortTime),
    registeredStartTime: entry.registeredStartTime ? toDate(entry.registeredStartTime) : null,
    collapsedBackupTimes: entry.collapsedBackupTimes.map((t) => toDate(t)),
  }))
}

function filtersEqual(a: DriverHubFilterState, b: DriverHubFilterState): boolean {
  return (
    a.tab === b.tab &&
    a.timeframe === b.timeframe &&
    a.rolling === b.rolling &&
    a.year === b.year &&
    a.season === b.season &&
    a.q === b.q &&
    a.source === b.source &&
    a.outcome === b.outcome &&
    a.carClass === b.carClass &&
    a.team === b.team &&
    a.collapseBackups === b.collapseBackups
  )
}

export default function DriverHubClient({
  data,
  initialFilters,
  appBaseUrl,
  discordGuildId,
  clubName,
}: DriverHubClientProps) {
  const router = useRouter()
  const normalizedClubName = clubName?.trim() || null

  const now = useMemo(() => toDate(data.nowIso), [data.nowIso])
  const upcomingEntries = useMemo(
    () => normalizeUpcomingEntries(data.upcomingEntries),
    [data.upcomingEntries]
  )
  const completedEntries = useMemo(
    () => normalizeCompletedEntries(data.completedEntries),
    [data.completedEntries]
  )
  const backupSlotEntries = useMemo(
    () => normalizeCompletedEntries(data.backupSlotEntries),
    [data.backupSlotEntries]
  )

  const [localFilters, setLocalFilters] = useState<DriverHubFilterState>(initialFilters)
  const [searchInput, setSearchInput] = useState(initialFilters.q)
  const [pendingDispatches, setPendingDispatches] = useState<string[]>([])
  const [prevInitialFilters, setPrevInitialFilters] = useState<DriverHubFilterState>(initialFilters)
  const [externalResetCounter, setExternalResetCounter] = useState(0)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPendingSearchTimer = useCallback(() => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
  }, [])

  // Sync external URL navigation (Back/Forward or sidebar links) during render without
  // overwriting in-flight local filter updates, comparing canonical hrefs so round-trip
  // canonicalization (e.g. rolling='1y' -> timeframe='all') never triggers a false reset.
  const initialHref = buildDriverHubHref(data.driver.id, initialFilters)
  if (!filtersEqual(prevInitialFilters, initialFilters)) {
    setPrevInitialFilters(initialFilters)
    const matchIdx = pendingDispatches.indexOf(initialHref)
    if (matchIdx >= 0) {
      setPendingDispatches(pendingDispatches.slice(matchIdx + 1))
    } else {
      setLocalFilters(initialFilters)
      setSearchInput(initialFilters.q)
      setPendingDispatches([])
      setExternalResetCounter((c) => c + 1)
    }
  }

  useEffect(() => {
    if (externalResetCounter > 0) {
      clearPendingSearchTimer()
    }
  }, [externalResetCounter, clearPendingSearchTimer])

  useEffect(() => clearPendingSearchTimer, [clearPendingSearchTimer])

  const lastEffectiveHref =
    pendingDispatches.length > 0 ? pendingDispatches[pendingDispatches.length - 1] : initialHref

  const dispatchState = useCallback(
    (nextState: DriverHubFilterState, mode: 'push' | 'replace' = 'replace') => {
      setLocalFilters(nextState)
      const href = buildDriverHubHref(data.driver.id, nextState)
      if (href !== lastEffectiveHref) {
        setPendingDispatches((prev) => [...prev, href])
        if (mode === 'push') {
          router.push(href, { scroll: false })
        } else {
          router.replace(href, { scroll: false })
        }
      }
    },
    [data.driver.id, lastEffectiveHref, router]
  )

  const overview = useMemo(
    () => partitionDriverHubOverview(upcomingEntries, completedEntries, now),
    [upcomingEntries, completedEntries, now]
  )

  const scheduledGroups = useMemo(
    () => groupScheduledEntriesBySeason(upcomingEntries),
    [upcomingEntries]
  )

  const filteredCompleted = useMemo(
    () =>
      filterDriverHubCompletedEntries(
        completedEntries,
        backupSlotEntries,
        {
          timeframe: localFilters.timeframe,
          rolling: localFilters.rolling,
          year: localFilters.year,
          season: localFilters.season,
          q: searchInput,
          source: localFilters.source,
          outcome: localFilters.outcome,
          carClass: localFilters.carClass,
          team: localFilters.team,
          collapseBackups: localFilters.collapseBackups,
        },
        now
      ),
    [
      completedEntries,
      backupSlotEntries,
      localFilters.timeframe,
      localFilters.rolling,
      localFilters.year,
      localFilters.season,
      searchInput,
      localFilters.source,
      localFilters.outcome,
      localFilters.carClass,
      localFilters.team,
      localFilters.collapseBackups,
      now,
    ]
  )

  const outcomeOptions = useMemo<
    ReadonlyArray<{ value: RegistrationsOutcomeFilter; label: string }>
  >(
    () => [
      { value: 'all', label: 'All Outcomes' },
      {
        value: 'verified',
        label: normalizedClubName ? `Verified ${normalizedClubName} Team` : 'Verified Team',
      },
      {
        value: 'non-qualifying',
        label: normalizedClubName
          ? `Non-Qualifying (Solo / No ${normalizedClubName} Teammate)`
          : 'Non-Qualifying (Solo / No Club Teammate)',
      },
      { value: 'did-not-race', label: 'Did Not Race' },
      { value: 'pending', label: 'Pending Sync' },
    ],
    [normalizedClubName]
  )

  const activeCarClass = filteredCompleted.resolvedCarClass
  const carClassOptions = useMemo(() => {
    if (
      activeCarClass &&
      !filteredCompleted.availableCarClasses.some(
        (cc) => cc.toLowerCase() === activeCarClass.toLowerCase()
      )
    ) {
      return [...filteredCompleted.availableCarClasses, activeCarClass].sort((a, b) =>
        a.localeCompare(b)
      )
    }
    return filteredCompleted.availableCarClasses
  }, [filteredCompleted.availableCarClasses, activeCarClass])

  const activeTeam = useMemo(() => {
    if (!localFilters.team) return ''
    return (
      filteredCompleted.availableTeams.find(
        (t) => t.toLowerCase() === localFilters.team.toLowerCase()
      ) ?? localFilters.team
    )
  }, [filteredCompleted.availableTeams, localFilters.team])

  const teamOptions = useMemo(() => {
    if (
      activeTeam &&
      !filteredCompleted.availableTeams.some((t) => t.toLowerCase() === activeTeam.toLowerCase())
    ) {
      return [...filteredCompleted.availableTeams, activeTeam].sort((a, b) => a.localeCompare(b))
    }
    return filteredCompleted.availableTeams
  }, [filteredCompleted.availableTeams, activeTeam])

  const handleTabChange = (nextTab: DriverHubTab) => {
    clearPendingSearchTimer()
    if (nextTab === localFilters.tab) return
    const nextState: DriverHubFilterState = {
      ...getDefaultDriverHubCompletedFilters(),
      tab: nextTab,
    }
    setSearchInput('')
    dispatchState(nextState, 'push')
  }

  const updateCompletedFilters = (
    patch: Partial<Omit<DriverHubFilterState, 'tab'>>,
    mode: 'push' | 'replace' = 'replace'
  ) => {
    clearPendingSearchTimer()
    const nextState: DriverHubFilterState = {
      ...localFilters,
      tab: 'completed',
      q: (patch.q ?? searchInput).trim(),
      ...patch,
    }
    dispatchState(nextState, mode)
  }

  const handleTimeframeSelect = (nextTimeframe: ResultsTimeframe) => {
    const resolved = filteredCompleted.resolvedTimeframe
    if (nextTimeframe === 'rolling') {
      updateCompletedFilters({
        timeframe: 'rolling',
        rolling: localFilters.rolling || DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
        year: null,
        season: null,
      })
      return
    }
    if (nextTimeframe === 'all') {
      updateCompletedFilters({
        timeframe: 'all',
        rolling: DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
        year: null,
        season: null,
      })
      return
    }
    if (nextTimeframe === 'year') {
      updateCompletedFilters({
        timeframe: 'year',
        rolling: DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
        year: localFilters.year ?? resolved.availableYears[0] ?? null,
        season: null,
      })
      return
    }
    updateCompletedFilters({
      timeframe: 'season',
      rolling: DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
      year: null,
      season: localFilters.season ?? resolved.availableSeasons[0]?.key ?? null,
    })
  }

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue)
    clearPendingSearchTimer()
    const trimmed = nextValue.trim()
    const snapshot: DriverHubFilterState = {
      ...localFilters,
      tab: 'completed',
      q: trimmed,
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      dispatchState(snapshot, 'replace')
    }, SEARCH_DEBOUNCE_MS)
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      updateCompletedFilters({ q: searchInput }, 'replace')
    }
  }

  const handleClearFilters = () => {
    clearPendingSearchTimer()
    setSearchInput('')
    const resetState: DriverHubFilterState = {
      ...getDefaultDriverHubCompletedFilters(),
      tab: 'completed',
    }
    dispatchState(resetState, 'replace')
  }

  const toggleCardExpanded = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }, [])

  const expandableVisibleKeys = useMemo(
    () => filteredCompleted.entries.filter(isCompletedEntryExpandable).map((entry) => entry.key),
    [filteredCompleted.entries]
  )

  const allVisibleExpanded =
    expandableVisibleKeys.length > 0 && expandableVisibleKeys.every((key) => expandedKeys.has(key))

  const handleToggleExpandAll = () => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (allVisibleExpanded) {
        for (const key of expandableVisibleKeys) {
          next.delete(key)
        }
      } else {
        for (const key of expandableVisibleKeys) {
          next.add(key)
        }
      }
      return next
    })
  }

  const isOutcomeDisabled =
    filteredCompleted.totalInTimeframe === 0 && localFilters.outcome === 'all'
  const isCarClassDisabled = carClassOptions.length === 0 && !activeCarClass
  const isTeamDisabled = teamOptions.length === 0 && !activeTeam

  const tabCounts = {
    overview: overview.upcomingWithinWindow.length + overview.recentCompletedWithinWindow.length,
    scheduled: overview.totalScheduledCount,
    completed: overview.totalCompletedCount,
  }

  const activeTimeframe = filteredCompleted.resolvedTimeframe

  return (
    <div className={styles.pageContainer}>
      <DriverHubHeader
        driver={data.driver}
        isOwnProfile={data.isOwnProfile}
        kpis={data.kpis}
        activeTab={localFilters.tab}
        onTabChange={handleTabChange}
        tabCounts={tabCounts}
      />

      {localFilters.tab === 'overview' && (
        <div
          id="driver-hub-panel-overview"
          role="tabpanel"
          aria-labelledby="driver-hub-tab-overview"
          className={styles.tabPanel}
        >
          {data.isOwnProfile && data.pinnedEvents.length > 0 && (
            <PinnedEventsStrip pinnedEvents={data.pinnedEvents} />
          )}

          <section className={styles.sectionBlock} aria-label="Upcoming schedule">
            <div className={styles.sectionHeader}>
              <div>
                <h2 className={styles.sectionTitle}>
                  Upcoming Schedule
                  <span className={styles.countPill}>{overview.upcomingWithinWindow.length}</span>
                </h2>
                <p className={styles.sectionSubtitle}>Races starting within the next 14 days</p>
              </div>

              {overview.laterScheduledCount > 0 && (
                <button
                  type="button"
                  className={styles.textActionBtn}
                  onClick={() => handleTabChange('scheduled')}
                >
                  View all scheduled ({overview.totalScheduledCount})
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>

            {overview.upcomingWithinWindow.length > 0 ? (
              <div className={styles.cardList}>
                {overview.upcomingWithinWindow.map((entry) => (
                  <UpcomingRaceCard
                    key={entry.key}
                    entry={entry}
                    canEdit={data.canEdit}
                    isOwnProfile={data.isOwnProfile}
                    appBaseUrl={appBaseUrl}
                    discordGuildId={discordGuildId}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.emptyBox}>
                <p className={styles.emptyText}>
                  {overview.laterScheduledCount > 0
                    ? `No upcoming races in the next 14 days — ${overview.laterScheduledCount} scheduled ${
                        overview.laterScheduledCount === 1 ? 'race' : 'races'
                      } further ahead.`
                    : overview.totalCompletedCount === 0
                      ? `No registrations found for ${data.driver.displayName}.`
                      : `No upcoming races scheduled for ${data.driver.displayName}.`}
                </p>
                <div className={styles.emptyActions}>
                  {overview.laterScheduledCount > 0 && (
                    <button
                      type="button"
                      className={styles.primaryCtaBtn}
                      onClick={() => handleTabChange('scheduled')}
                    >
                      View all scheduled ({overview.totalScheduledCount})
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  )}
                  {data.isOwnProfile && (
                    <Link href="/events" className={styles.externalLinkBtn}>
                      <Calendar size={14} aria-hidden="true" />
                      Browse Events
                    </Link>
                  )}
                </div>
              </div>
            )}
          </section>

          <div className={styles.sectionDivider} aria-hidden="true" />

          <section className={styles.sectionBlock} aria-label="Recent completed races">
            <div className={styles.sectionHeader}>
              <div>
                <h2 className={styles.sectionTitle}>
                  Recent Completed Races
                  <span className={`${styles.countPill} ${styles.countPillMuted}`}>
                    {overview.recentCompletedWithinWindow.length}
                  </span>
                </h2>
                <p className={styles.sectionSubtitle}>
                  Completed and past races from the past 14 days
                </p>
              </div>

              <button
                type="button"
                className={styles.textActionBtn}
                onClick={() => handleTabChange('completed')}
              >
                View all completed races
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>

            {overview.recentCompletedWithinWindow.length > 0 ? (
              <div className={styles.cardList}>
                {overview.recentCompletedWithinWindow.map((entry) => (
                  <CompletedRaceCard
                    key={entry.key}
                    entry={entry}
                    isExpanded={expandedKeys.has(entry.key)}
                    onToggleExpand={() => toggleCardExpanded(entry.key)}
                    clubName={normalizedClubName}
                    isOwnProfile={data.isOwnProfile}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.emptyBox}>
                <p className={styles.emptyText}>
                  No completed races in the past 14 days for {data.driver.displayName}.
                </p>
                {overview.totalCompletedCount > 0 && (
                  <button
                    type="button"
                    className={styles.utilityBtn}
                    onClick={() => handleTabChange('completed')}
                  >
                    View all completed races ({overview.totalCompletedCount})
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {localFilters.tab === 'scheduled' && (
        <div
          id="driver-hub-panel-scheduled"
          role="tabpanel"
          aria-labelledby="driver-hub-tab-scheduled"
          className={styles.tabPanel}
        >
          {scheduledGroups.length > 0 ? (
            scheduledGroups.map((group) => (
              <section
                key={group.seasonKey}
                className={styles.seasonGroup}
                aria-label={group.seasonLabel}
                data-testid="scheduled-season-group"
              >
                <div className={styles.seasonDivider}>
                  <div className={styles.seasonLeft}>
                    <span
                      className={`${styles.seasonDiamond} ${styles.seasonDiamondBlue}`}
                      aria-hidden="true"
                    />
                    <h2 className={`${styles.seasonTitle} ${styles.seasonTitleBlue}`}>
                      {group.seasonLabel}
                    </h2>
                    <span className={styles.seasonRule} aria-hidden="true" />
                  </div>
                  <div className={styles.seasonStats}>
                    <span className={styles.seasonChip}>
                      {group.count} {group.count === 1 ? 'scheduled race' : 'scheduled races'}
                    </span>
                  </div>
                </div>

                <div className={styles.cardList}>
                  {group.entries.map((entry) => (
                    <UpcomingRaceCard
                      key={entry.key}
                      entry={entry}
                      canEdit={data.canEdit}
                      isOwnProfile={data.isOwnProfile}
                      appBaseUrl={appBaseUrl}
                      discordGuildId={discordGuildId}
                    />
                  ))}
                </div>
              </section>
            ))
          ) : (
            <div className={styles.emptyBox}>
              <p className={styles.emptyText}>
                No scheduled upcoming races found for {data.driver.displayName}.
              </p>
              {data.isOwnProfile && (
                <Link href="/events" className={styles.primaryCtaBtn}>
                  <Calendar size={14} aria-hidden="true" />
                  Browse Events
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      {localFilters.tab === 'completed' && (
        <div
          id="driver-hub-panel-completed"
          role="tabpanel"
          aria-labelledby="driver-hub-tab-completed"
          className={styles.tabPanel}
        >
          <section className={styles.filterCard} aria-label="Completed race filters">
            <div className={styles.timeframeBar}>
              <div className={styles.timeframeControls}>
                <div className={styles.segmentedGroup} role="group" aria-label="Timeframe filter">
                  <button
                    type="button"
                    className={`${styles.periodBtn} ${
                      activeTimeframe.timeframe === 'rolling' ? styles.periodBtnActive : ''
                    }`}
                    aria-pressed={activeTimeframe.timeframe === 'rolling'}
                    onClick={() => handleTimeframeSelect('rolling')}
                  >
                    Rolling
                  </button>
                  <button
                    type="button"
                    className={`${styles.periodBtn} ${
                      activeTimeframe.timeframe === 'all' ? styles.periodBtnActive : ''
                    }`}
                    aria-pressed={activeTimeframe.timeframe === 'all'}
                    onClick={() => handleTimeframeSelect('all')}
                  >
                    All-Time
                  </button>
                  <button
                    type="button"
                    className={`${styles.periodBtn} ${
                      activeTimeframe.timeframe === 'year' ? styles.periodBtnActive : ''
                    }`}
                    aria-pressed={activeTimeframe.timeframe === 'year'}
                    disabled={activeTimeframe.availableYears.length === 0}
                    onClick={() => handleTimeframeSelect('year')}
                  >
                    Year
                  </button>
                  <button
                    type="button"
                    className={`${styles.periodBtn} ${
                      activeTimeframe.timeframe === 'season' ? styles.periodBtnActive : ''
                    }`}
                    aria-pressed={activeTimeframe.timeframe === 'season'}
                    disabled={activeTimeframe.availableSeasons.length === 0}
                    onClick={() => handleTimeframeSelect('season')}
                  >
                    iRacing Season
                  </button>
                </div>

                {activeTimeframe.timeframe === 'rolling' && (
                  <select
                    aria-label="Select rolling time period"
                    className={styles.periodSelect}
                    value={activeTimeframe.selectedRollingWindow}
                    onChange={(e) => {
                      const nextWindow =
                        normalizeDriverHubRollingParam(e.target.value) ??
                        DRIVER_HUB_DEFAULT_ROLLING_WINDOW
                      updateCompletedFilters({
                        timeframe: 'rolling',
                        rolling: nextWindow,
                        year: null,
                        season: null,
                      })
                    }}
                  >
                    {DRIVER_HUB_ROLLING_WINDOW_OPTIONS.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                )}

                {activeTimeframe.timeframe === 'year' &&
                  activeTimeframe.availableYears.length > 0 && (
                    <select
                      aria-label="Select calendar year"
                      className={styles.periodSelect}
                      value={
                        activeTimeframe.selectedYear !== null
                          ? String(activeTimeframe.selectedYear)
                          : String(activeTimeframe.availableYears[0])
                      }
                      onChange={(e) => {
                        const parsed = Number(e.target.value)
                        updateCompletedFilters({
                          timeframe: 'year',
                          year: Number.isFinite(parsed) ? parsed : null,
                          season: null,
                        })
                      }}
                    >
                      {activeTimeframe.availableYears.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  )}

                {activeTimeframe.timeframe === 'season' &&
                  activeTimeframe.availableSeasons.length > 0 && (
                    <select
                      aria-label="Select iRacing season"
                      className={styles.periodSelect}
                      value={
                        activeTimeframe.selectedSeason?.key ??
                        activeTimeframe.availableSeasons[0].key
                      }
                      onChange={(e) =>
                        updateCompletedFilters({
                          timeframe: 'season',
                          year: null,
                          season: e.target.value,
                        })
                      }
                    >
                      {activeTimeframe.availableSeasons.map((season) => (
                        <option key={season.key} value={season.key}>
                          {season.label}
                        </option>
                      ))}
                    </select>
                  )}
              </div>

              <Link href="/hall-of-fame" className={styles.hofInlineLink}>
                <Trophy size={13} aria-hidden="true" />
                Hall of Fame
              </Link>
            </div>

            <div className={styles.filterFieldsGrid}>
              <div className={styles.filterField}>
                <label htmlFor="driver-hub-search" className={styles.filterLabel}>
                  Search
                </label>
                <div className={styles.searchWrap}>
                  <Search size={14} className={styles.searchIcon} aria-hidden="true" />
                  <input
                    id="driver-hub-search"
                    type="text"
                    className={styles.searchInput}
                    placeholder="Event, track, class, team, driver..."
                    value={searchInput}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                  />
                </div>
              </div>

              <div className={styles.filterField}>
                <label htmlFor="driver-hub-source" className={styles.filterLabel}>
                  Source
                </label>
                <select
                  id="driver-hub-source"
                  className={styles.filterSelect}
                  value={localFilters.source}
                  disabled={
                    filteredCompleted.totalInTimeframe === 0 && localFilters.source === 'all'
                  }
                  onChange={(e) =>
                    updateCompletedFilters({
                      source: e.target.value as DriverHubSourceFilter,
                    })
                  }
                >
                  <option value="all">All Sources</option>
                  <option value="registered">Registered</option>
                  <option value="spontaneous">Spontaneous</option>
                </select>
              </div>

              <div className={styles.filterField}>
                <label htmlFor="driver-hub-outcome" className={styles.filterLabel}>
                  Outcome
                </label>
                <select
                  id="driver-hub-outcome"
                  className={styles.filterSelect}
                  value={localFilters.outcome}
                  disabled={isOutcomeDisabled}
                  onChange={(e) =>
                    updateCompletedFilters({
                      outcome: e.target.value as RegistrationsOutcomeFilter,
                    })
                  }
                >
                  {outcomeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.filterField}>
                <label htmlFor="driver-hub-car-class" className={styles.filterLabel}>
                  Car Class
                </label>
                <select
                  id="driver-hub-car-class"
                  className={styles.filterSelect}
                  value={activeCarClass}
                  disabled={isCarClassDisabled}
                  onChange={(e) => updateCompletedFilters({ carClass: e.target.value })}
                >
                  <option value="">{isCarClassDisabled ? 'No Classes' : 'All Classes'}</option>
                  {carClassOptions.map((cc) => (
                    <option
                      key={cc}
                      value={cc}
                      title={filteredCompleted.carClassHoverTitleByDisplayName[cc]}
                    >
                      {cc}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.filterField}>
                <label htmlFor="driver-hub-team" className={styles.filterLabel}>
                  Team
                </label>
                <select
                  id="driver-hub-team"
                  className={styles.filterSelect}
                  value={activeTeam}
                  disabled={isTeamDisabled}
                  onChange={(e) => updateCompletedFilters({ team: e.target.value })}
                >
                  <option value="">{isTeamDisabled ? 'No Teams' : 'All Teams'}</option>
                  {teamOptions.map((teamName) => (
                    <option key={teamName} value={teamName}>
                      {teamName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className={styles.filterSummaryRow}>
              <div className={styles.filterSummaryLeft} aria-live="polite">
                <span className={styles.countText}>
                  Showing {filteredCompleted.matchingCount} of {filteredCompleted.totalInTimeframe}
                </span>

                {(filteredCompleted.collapsedBackupCount > 0 || !localFilters.collapseBackups) && (
                  <Tooltip
                    content="Unused backup availability timeslots on events where you raced are collapsed by default so they are not double-counted."
                    multiline
                  >
                    <button
                      type="button"
                      className={`${styles.utilityBtn} ${
                        !localFilters.collapseBackups ? styles.utilityBtnActive : ''
                      }`}
                      aria-pressed={!localFilters.collapseBackups}
                      onClick={() =>
                        updateCompletedFilters({
                          collapseBackups: !localFilters.collapseBackups,
                        })
                      }
                    >
                      <Layers size={13} aria-hidden="true" />
                      {localFilters.collapseBackups
                        ? `${filteredCompleted.collapsedBackupCount} backup ${
                            filteredCompleted.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'
                          } collapsed`
                        : 'Showing backup timeslots'}
                    </button>
                  </Tooltip>
                )}
              </div>

              <div className={styles.filterSummaryRight}>
                {expandableVisibleKeys.length > 0 && (
                  <button
                    type="button"
                    className={styles.utilityBtn}
                    onClick={handleToggleExpandAll}
                  >
                    {allVisibleExpanded ? (
                      <>
                        <ChevronsDownUp size={13} aria-hidden="true" />
                        Collapse all
                      </>
                    ) : (
                      <>
                        <ChevronsUpDown size={13} aria-hidden="true" />
                        Expand all
                      </>
                    )}
                  </button>
                )}

                {filteredCompleted.hasActiveFilters && (
                  <button type="button" className={styles.clearBtn} onClick={handleClearFilters}>
                    <X size={13} aria-hidden="true" />
                    Clear Filters
                  </button>
                )}
              </div>
            </div>
          </section>

          {filteredCompleted.totalInTimeframe === 0 ? (
            <div className={styles.emptyBox}>
              <p className={styles.emptyText}>
                {completedEntries.length === 0
                  ? `No completed races found for ${data.driver.displayName}.`
                  : `No completed races found for ${data.driver.displayName} in ${activeTimeframe.periodLabel}.`}
              </p>
              {completedEntries.length > 0 && activeTimeframe.timeframe !== 'all' && (
                <button
                  type="button"
                  className={styles.utilityBtn}
                  onClick={() => handleTimeframeSelect('all')}
                >
                  View All-Time ({completedEntries.length})
                </button>
              )}
            </div>
          ) : filteredCompleted.entries.length === 0 ? (
            <div className={styles.emptyBox}>
              <p className={styles.emptyText}>No completed races match the current filters.</p>
              {filteredCompleted.hasActiveFilters && (
                <button type="button" className={styles.clearBtn} onClick={handleClearFilters}>
                  <X size={13} aria-hidden="true" />
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            filteredCompleted.seasonGroups.map((group) => (
              <section
                key={group.seasonKey}
                className={styles.seasonGroup}
                aria-label={group.seasonLabel}
                data-testid="completed-season-group"
              >
                <div className={styles.seasonDivider}>
                  <div className={styles.seasonLeft}>
                    <span className={styles.seasonDiamond} aria-hidden="true" />
                    <h2 className={styles.seasonTitle}>{group.seasonLabel}</h2>
                    <span className={styles.seasonRule} aria-hidden="true" />
                  </div>

                  <div className={styles.seasonStats}>
                    <span className={styles.seasonChip}>
                      {group.counts.races} {group.counts.races === 1 ? 'race' : 'races'}
                    </span>
                    <span className={`${styles.seasonChip} ${styles.seasonChipVerified}`}>
                      {group.counts.verified} verified
                    </span>
                    <span className={`${styles.seasonChip} ${styles.seasonChipPodium}`}>
                      {group.counts.podiums} {group.counts.podiums === 1 ? 'podium' : 'podiums'}
                    </span>
                    <span className={`${styles.seasonChip} ${styles.seasonChipDentistry}`}>
                      {group.counts.dentistry} dentistry
                    </span>
                  </div>
                </div>

                <div className={styles.cardList}>
                  {group.entries.map((entry) => (
                    <CompletedRaceCard
                      key={entry.key}
                      entry={entry}
                      isExpanded={expandedKeys.has(entry.key)}
                      onToggleExpand={() => toggleCardExpanded(entry.key)}
                      clubName={normalizedClubName}
                      isOwnProfile={data.isOwnProfile}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  )
}
