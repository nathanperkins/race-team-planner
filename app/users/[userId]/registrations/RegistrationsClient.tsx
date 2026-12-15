'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { CalendarOff, CheckCircle2, Clock, ExternalLink, Info, Search, User, X } from 'lucide-react'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import DropRegistrationButton from '@/components/DropRegistrationButton'
import EditableCarClass from '@/components/EditableCarClass'
import EditableRaceTime from '@/components/EditableRaceTime'
import FormattedDate from '@/components/FormattedDate'
import OverlapWarningBanner from '@/components/OverlapWarningBanner'
import Tooltip from '@/components/Tooltip'
import {
  buildRegistrationsHref,
  filterRegistrationItems,
  getRegistrationOutcomeMeta,
  type RegistrationsFilterState,
  type RegistrationsOutcomeFilter,
  type RegistrationsViewFilter,
  type RegistrationRecordInput,
  type RegistrationRowOutcome,
  type ResolvedRegistrationItem,
} from '@/lib/registration-filters'
import { findOverlappingRegistrations, type RegisteredRaceWindow } from '@/lib/registration-utils'
import styles from './registrations.module.css'

const VERIFIED_RACE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const SHORT_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const VIEW_OPTIONS: ReadonlyArray<{ value: RegistrationsViewFilter; label: string }> = [
  { value: 'recent', label: 'Upcoming & Recent' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All' },
]

const SEARCH_DEBOUNCE_MS = 250

export interface RegistrationsClientProps {
  userId: string
  userName: string
  canEdit: boolean
  appBaseUrl: string
  discordGuildId?: string
  clubName?: string | null
  initialFilters: RegistrationsFilterState
  items: ResolvedRegistrationItem<RegistrationRecordInput>[]
  collapsedBackupCount: number
  upcomingRaceWindows: RegisteredRaceWindow[]
  nowIso: string
}

function filtersEqual(a: RegistrationsFilterState, b: RegistrationsFilterState): boolean {
  return (
    a.view === b.view &&
    a.outcome === b.outcome &&
    a.q === b.q &&
    a.carClass === b.carClass &&
    a.team === b.team
  )
}

function renderOutcomeIcon(outcome: Exclude<RegistrationRowOutcome, 'UPCOMING'>) {
  switch (outcome) {
    case 'VERIFIED':
      return <CheckCircle2 size={13} aria-hidden="true" />
    case 'SOLO_RACE':
      return <User size={13} aria-hidden="true" />
    case 'NO_SRG_TEAMMATE':
      return <Info size={13} aria-hidden="true" />
    case 'DNS':
      return <CalendarOff size={13} aria-hidden="true" />
    case 'PENDING_SYNC':
      return <Clock size={13} aria-hidden="true" />
  }
}

function getOutcomeBadgeClass(tone: ReturnType<typeof getRegistrationOutcomeMeta>['tone']): string {
  switch (tone) {
    case 'verified':
      return styles.verifiedBadge
    case 'non-qualifying':
      return styles.nonQualifyingBadge
    case 'muted':
      return styles.mutedBadge
    case 'pending':
      return styles.pendingBadge
  }
}

export default function RegistrationsClient({
  userId,
  userName,
  canEdit,
  appBaseUrl,
  discordGuildId,
  clubName,
  initialFilters,
  items,
  collapsedBackupCount,
  upcomingRaceWindows,
  nowIso,
}: RegistrationsClientProps) {
  const router = useRouter()
  const pathname = usePathname()
  const normalizedClubName = clubName?.trim() || null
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

  const [localFilters, setLocalFilters] = useState<RegistrationsFilterState>(initialFilters)
  const [searchInput, setSearchInput] = useState(initialFilters.q)
  const [pendingDispatches, setPendingDispatches] = useState<RegistrationsFilterState[]>([])
  const [prevInitialFilters, setPrevInitialFilters] =
    useState<RegistrationsFilterState>(initialFilters)
  const [externalResetCounter, setExternalResetCounter] = useState(0)

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPendingSearchTimer = useCallback(() => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
  }, [])

  // Sync external URL navigation (e.g., Back/Forward or Sidebar link) during render
  // while acknowledging our own in-flight FIFO dispatches (including superseded echoes)
  // without overwriting in-progress local filters or cancelling pending search timers.
  if (!filtersEqual(prevInitialFilters, initialFilters)) {
    setPrevInitialFilters(initialFilters)
    const matchIdx = pendingDispatches.findIndex((d) => filtersEqual(d, initialFilters))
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

  const activeView = localFilters.view
  const activeOutcome = activeView === 'upcoming' ? 'all' : localFilters.outcome
  const rawCarClass = localFilters.carClass
  const rawTeam = localFilters.team

  const nowMs = useMemo(() => new Date(nowIso).getTime(), [nowIso])

  const {
    filteredItems: rawFilteredItems,
    availableCarClasses,
    availableTeams,
    resolvedCarClass,
    completedItemCount,
  } = useMemo(
    () =>
      filterRegistrationItems(items, {
        outcome: activeOutcome,
        q: searchInput,
        carClass: rawCarClass,
        team: rawTeam,
      }),
    [items, activeOutcome, searchInput, rawCarClass, rawTeam]
  )

  const activeCarClass = resolvedCarClass

  const activeTeam = useMemo(() => {
    if (!rawTeam) return ''
    return availableTeams.find((t) => t.toLowerCase() === rawTeam.toLowerCase()) ?? rawTeam
  }, [availableTeams, rawTeam])

  const filteredItems = rawFilteredItems

  const canonicalPath = `/users/${encodeURIComponent(userId)}/registrations`
  const basePath = pathname || canonicalPath

  const buildUrl = useCallback(
    (next: RegistrationsFilterState) => {
      const target = buildRegistrationsHref(userId, next)
      if (pathname && pathname !== canonicalPath) {
        const queryPart = target.includes('?') ? target.slice(target.indexOf('?')) : ''
        return `${basePath}${queryPart}`
      }
      return target
    },
    [userId, pathname, canonicalPath, basePath]
  )

  const lastEffectiveState =
    pendingDispatches.length > 0 ? pendingDispatches[pendingDispatches.length - 1] : initialFilters

  const handleViewChange = (nextView: RegistrationsViewFilter) => {
    clearPendingSearchTimer()
    const nextState: RegistrationsFilterState = {
      view: nextView,
      outcome: nextView === 'upcoming' ? 'all' : activeOutcome,
      q: searchInput.trim(),
      carClass: activeCarClass,
      team: activeTeam,
    }
    setLocalFilters(nextState)
    if (!filtersEqual(lastEffectiveState, nextState)) {
      setPendingDispatches((prev) => [...prev, nextState])
      router.push(buildUrl(nextState))
    }
  }

  const syncSecondaryFilter = (patch: Partial<RegistrationsFilterState>, replace = true) => {
    clearPendingSearchTimer()
    const nextState: RegistrationsFilterState = {
      view: activeView,
      outcome: patch.outcome ?? activeOutcome,
      q: (patch.q ?? searchInput).trim(),
      carClass: patch.carClass ?? activeCarClass,
      team: patch.team ?? activeTeam,
    }
    setLocalFilters(nextState)
    if (!filtersEqual(lastEffectiveState, nextState)) {
      setPendingDispatches((prev) => [...prev, nextState])
      const href = buildUrl(nextState)
      if (replace) {
        router.replace(href, { scroll: false })
      } else {
        router.push(href)
      }
    }
  }

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue)
    clearPendingSearchTimer()
    const trimmed = nextValue.trim()
    const snapshot: RegistrationsFilterState = {
      view: activeView,
      outcome: activeOutcome,
      q: trimmed,
      carClass: activeCarClass,
      team: activeTeam,
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      if (!filtersEqual(lastEffectiveState, snapshot)) {
        setPendingDispatches((prev) => [...prev, snapshot])
        router.replace(buildUrl(snapshot), { scroll: false })
      }
    }, SEARCH_DEBOUNCE_MS)
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      syncSecondaryFilter({ q: searchInput }, true)
    }
  }

  const handleClearFilters = () => {
    clearPendingSearchTimer()
    setSearchInput('')
    const clearedState: RegistrationsFilterState = {
      view: activeView,
      outcome: 'all',
      q: '',
      carClass: '',
      team: '',
    }
    setLocalFilters(clearedState)
    if (!filtersEqual(lastEffectiveState, clearedState)) {
      setPendingDispatches((prev) => [...prev, clearedState])
      router.replace(buildUrl(clearedState), { scroll: false })
    }
  }

  const carClassOptions = useMemo(() => {
    if (
      activeCarClass &&
      !availableCarClasses.some((cc) => cc.toLowerCase() === activeCarClass.toLowerCase())
    ) {
      return [...availableCarClasses, activeCarClass].sort((a, b) => a.localeCompare(b))
    }
    return availableCarClasses
  }, [availableCarClasses, activeCarClass])

  const teamOptions = useMemo(() => {
    if (activeTeam && !availableTeams.some((t) => t.toLowerCase() === activeTeam.toLowerCase())) {
      return [...availableTeams, activeTeam].sort((a, b) => a.localeCompare(b))
    }
    return availableTeams
  }, [availableTeams, activeTeam])

  const isOutcomeDisabled =
    activeView === 'upcoming' || (completedItemCount === 0 && activeOutcome === 'all')
  const outcomeDisabledTooltip =
    activeView === 'upcoming'
      ? 'Outcome filtering applies to Completed, All, or Upcoming & Recent views.'
      : 'No completed registrations in this view to filter by outcome.'

  const isCarClassDisabled = carClassOptions.length === 0 && !activeCarClass
  const isTeamDisabled = teamOptions.length === 0 && !activeTeam

  const hasActiveSecondaryFilters =
    activeOutcome !== 'all' ||
    searchInput.trim().length > 0 ||
    activeCarClass.length > 0 ||
    activeTeam.length > 0

  const subtitleText =
    activeView === 'completed'
      ? 'Showing completed events only.'
      : activeView === 'upcoming'
        ? 'Showing upcoming events only.'
        : activeView === 'all'
          ? 'Showing all upcoming and completed events.'
          : 'Showing upcoming events and completed events from the past week.'

  const emptyTimeframeMessage =
    activeView === 'completed'
      ? `No completed registrations found for ${userName}.`
      : activeView === 'upcoming'
        ? `No upcoming registrations found for ${userName}.`
        : `No registrations found for ${userName}.`

  const hasCompletedOrResultItems = items.some((item) => item.outcome !== 'UPCOMING')
  const showTrailingColumn = canEdit || activeView === 'completed' || hasCompletedOrResultItems
  const trailingColumnHeader =
    activeView === 'completed' || !canEdit
      ? 'Result'
      : activeView === 'upcoming' || !hasCompletedOrResultItems
        ? 'Actions'
        : 'Result / Actions'

  return (
    <>
      <div className={styles.subtitle}>
        <span>{subtitleText}</span>
        {activeView === 'completed' && (
          <Link href="/hall-of-fame" className={styles.toggleLink}>
            Hall of Fame
          </Link>
        )}
      </div>

      <section className={styles.filterBar} aria-label="Registration filters">
        <div className={styles.filterTopRow}>
          <div className={styles.segmentedGroup} role="group" aria-label="Timeframe filter">
            {VIEW_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`${styles.viewButton} ${
                  activeView === option.value ? styles.viewButtonActive : ''
                }`}
                aria-pressed={activeView === option.value}
                onClick={() => handleViewChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.filterControls}>
          <div className={styles.filterGroup}>
            <Tooltip content="Filter by event name or track." multiline>
              <label htmlFor="registrations-search" className={styles.filterLabel}>
                Event / Track
              </label>
            </Tooltip>
            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} aria-hidden="true" />
              <input
                id="registrations-search"
                type="text"
                className={styles.filterInput}
                placeholder="Search events or tracks..."
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                onKeyDown={handleSearchKeyDown}
              />
            </div>
          </div>

          <div className={styles.filterGroup}>
            <Tooltip content="Filter past registrations by iRacing sync outcome." multiline>
              <label htmlFor="registrations-outcome" className={styles.filterLabel}>
                Outcome
              </label>
            </Tooltip>
            <Tooltip
              content={outcomeDisabledTooltip}
              disabled={!isOutcomeDisabled}
              multiline
              className={styles.controlTooltip}
            >
              <select
                id="registrations-outcome"
                className={styles.filterSelect}
                value={activeOutcome}
                disabled={isOutcomeDisabled}
                onChange={(e) =>
                  syncSecondaryFilter({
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
            </Tooltip>
          </div>

          <div className={styles.filterGroup}>
            <Tooltip content="Filter by car class (e.g., GT3, LMP2)." multiline>
              <label htmlFor="registrations-car-class" className={styles.filterLabel}>
                Car Class
              </label>
            </Tooltip>
            <Tooltip
              content="No car classes available to filter."
              disabled={!isCarClassDisabled}
              className={styles.controlTooltip}
            >
              <select
                id="registrations-car-class"
                className={styles.filterSelect}
                value={activeCarClass}
                disabled={isCarClassDisabled}
                onChange={(e) => syncSecondaryFilter({ carClass: e.target.value })}
              >
                <option value="">{isCarClassDisabled ? 'No Classes' : 'All Classes'}</option>
                {carClassOptions.map((cc) => (
                  <option key={cc} value={cc}>
                    {cc}
                  </option>
                ))}
              </select>
            </Tooltip>
          </div>

          <div className={styles.filterGroup}>
            <Tooltip
              content={
                normalizedClubName
                  ? `Filter by assigned or verified ${normalizedClubName} team.`
                  : 'Filter by assigned or verified team.'
              }
              multiline
            >
              <label htmlFor="registrations-team" className={styles.filterLabel}>
                Team
              </label>
            </Tooltip>
            <Tooltip
              content="No teams available to filter."
              disabled={!isTeamDisabled}
              className={styles.controlTooltip}
            >
              <select
                id="registrations-team"
                className={styles.filterSelect}
                value={activeTeam}
                disabled={isTeamDisabled}
                onChange={(e) => syncSecondaryFilter({ team: e.target.value })}
              >
                <option value="">{isTeamDisabled ? 'No Teams' : 'All Teams'}</option>
                {teamOptions.map((teamName) => (
                  <option key={teamName} value={teamName}>
                    {teamName}
                  </option>
                ))}
              </select>
            </Tooltip>
          </div>
        </div>

        <div className={styles.filterSummaryRow}>
          <div className={styles.countGroup} aria-live="polite">
            <span className={styles.countText}>
              Showing {filteredItems.length} of {items.length}
            </span>
            {collapsedBackupCount > 0 && (
              <Tooltip
                content="Unused backup availability timeslots on events where you raced are collapsed so they are not double-counted."
                multiline
              >
                <span className={styles.backupSummaryChip} tabIndex={0}>
                  {collapsedBackupCount} backup{' '}
                  {collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'} collapsed
                </span>
              </Tooltip>
            )}
          </div>

          {hasActiveSecondaryFilters && (
            <button type="button" className={styles.clearButton} onClick={handleClearFilters}>
              <X size={14} aria-hidden="true" />
              Clear Filters
            </button>
          )}
        </div>
      </section>

      <div className={styles.tableCard}>
        {items.length === 0 ? (
          <p className={styles.emptyText}>{emptyTimeframeMessage}</p>
        ) : filteredItems.length === 0 ? (
          <div className={styles.emptyFilterState}>
            <p className={styles.emptyText}>No registrations match the current filters.</p>
            {hasActiveSecondaryFilters && (
              <button type="button" className={styles.emptyResetBtn} onClick={handleClearFilters}>
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead className={styles.thead}>
                <tr>
                  <th className={styles.th}>Event</th>
                  <th className={styles.th}>Race Time</th>
                  <th className={styles.th}>Car Class</th>
                  <th className={styles.th}>Team</th>
                  {showTrailingColumn && <th className={styles.th}>{trailingColumnHeader}</th>}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const trackLabel = item.trackConfig
                    ? `${item.trackName} (${item.trackConfig})`
                    : item.trackName

                  if (item.kind === 'result-only') {
                    const outcomeMeta = getRegistrationOutcomeMeta(
                      item.outcome as Exclude<RegistrationRowOutcome, 'UPCOMING'>,
                      {
                        verifiedTeamName: item.teamDisplayName,
                        collapsedBackupCount: item.collapsedBackupCount,
                        clubName: normalizedClubName,
                      }
                    )

                    return (
                      <tr key={item.key} className={styles.tr}>
                        <td className={`${styles.td} ${styles.eventCell}`} data-label="Event">
                          <div className={styles.eventLine}>
                            {item.eventId ? (
                              <Link
                                href={`/events?eventId=${item.eventId}`}
                                className={styles.eventName}
                              >
                                {item.eventName}
                              </Link>
                            ) : (
                              <span className={styles.eventName}>{item.eventName}</span>
                            )}
                            <span className={styles.trackText}>{trackLabel}</span>
                          </div>
                          {item.collapsedBackupCount > 0 && (
                            <span className={styles.contextSubline}>
                              +{item.collapsedBackupCount} backup{' '}
                              {item.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'} collapsed
                            </span>
                          )}
                        </td>
                        <td className={styles.td} data-label="Race Time">
                          <div className={styles.timePill}>
                            <FormattedDate
                              date={item.sortTime}
                              format={VERIFIED_RACE_TIME_FORMAT}
                            />
                          </div>
                        </td>
                        <td className={styles.td} data-label="Car Class">
                          <Tooltip
                            content={item.carClassHoverTitle ?? ''}
                            disabled={!item.carClassHoverTitle}
                            position="bottom"
                          >
                            <div
                              className={styles.classPill}
                              tabIndex={item.carClassHoverTitle ? 0 : undefined}
                            >
                              {item.carClassName}
                            </div>
                          </Tooltip>
                        </td>
                        <td className={styles.td} data-label="Team">
                          <span className={styles.teamPill}>{item.teamDisplayName}</span>
                        </td>
                        {showTrailingColumn && (
                          <td className={styles.td} data-label={trailingColumnHeader}>
                            <div className={styles.resultStack}>
                              <div className={styles.actionsGroup}>
                                <Tooltip
                                  content={outcomeMeta.tooltip}
                                  position="bottom"
                                  multiline
                                  className={styles.resultTooltip}
                                >
                                  <span
                                    className={`${styles.outcomeBadge} ${getOutcomeBadgeClass(outcomeMeta.tone)}`}
                                    tabIndex={0}
                                  >
                                    {renderOutcomeIcon(
                                      item.outcome as Exclude<RegistrationRowOutcome, 'UPCOMING'>
                                    )}
                                    {outcomeMeta.label}
                                  </span>
                                </Tooltip>
                                {item.iRacingResultUrl && (
                                  <a
                                    href={item.iRacingResultUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={styles.iracingResultLink}
                                  >
                                    iRacing Result
                                    <ExternalLink size={12} aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </td>
                        )}
                      </tr>
                    )
                  }

                  const reg = item.registration!
                  const raceEndMs = new Date(reg.race.endTime).getTime()
                  const raceCompleted = raceEndMs <= nowMs
                  const lockedByTeams = reg.race.teamsAssigned
                  const readOnly = !canEdit || lockedByTeams || raceCompleted
                  const overlappingRaces = raceCompleted
                    ? []
                    : findOverlappingRegistrations(
                        {
                          raceId: reg.raceId,
                          startTime: reg.race.startTime,
                          endTime: reg.race.endTime,
                        },
                        upcomingRaceWindows
                      )

                  const teamTooltip =
                    item.teamSwapped && item.registeredTeamName
                      ? `Swapped from ${item.registeredTeamName} to ${item.teamDisplayName} in official iRacing results`
                      : item.teamResolvedFromUnassigned
                        ? `Assigned to ${item.teamDisplayName} in official iRacing results`
                        : undefined

                  const outcomeMeta =
                    item.outcome !== 'UPCOMING'
                      ? getRegistrationOutcomeMeta(item.outcome, {
                          teamSwapped: item.teamSwapped,
                          teamResolvedFromUnassigned: item.teamResolvedFromUnassigned,
                          registeredTeamName: item.registeredTeamName,
                          verifiedTeamName: item.teamDisplayName,
                          timeslotSwapped: item.timeslotSwapped,
                          collapsedBackupCount: item.collapsedBackupCount,
                          withinSyncWindow: item.withinSyncWindow,
                          clubName: normalizedClubName,
                        })
                      : null

                  return (
                    <tr key={item.key} className={styles.tr}>
                      <td className={`${styles.td} ${styles.eventCell}`} data-label="Event">
                        <div className={styles.eventLine}>
                          <Link
                            href={`/events?eventId=${reg.race.eventId}`}
                            className={styles.eventName}
                          >
                            {reg.race.event.name}
                          </Link>
                          <span className={styles.trackText}>{reg.race.event.track}</span>
                        </div>
                        {item.collapsedBackupCount > 0 && (
                          <span className={styles.contextSubline}>
                            +{item.collapsedBackupCount} backup{' '}
                            {item.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'} collapsed
                          </span>
                        )}
                        {overlappingRaces.length > 0 && (
                          <OverlapWarningBanner
                            overlappingRaces={overlappingRaces}
                            variant="registered"
                            className={styles.overlapBanner}
                          />
                        )}
                      </td>
                      <td className={styles.td} data-label="Race Time">
                        {item.timeslotSwapped ? (
                          <Tooltip
                            content="Raced in a different timeslot than originally registered."
                            position="bottom"
                            multiline
                          >
                            <div className={styles.timePill} tabIndex={0}>
                              <FormattedDate
                                date={item.sortTime}
                                format={VERIFIED_RACE_TIME_FORMAT}
                              />
                              {item.registeredStartTime && (
                                <span className={styles.swapTag}>
                                  (from{' '}
                                  <FormattedDate
                                    date={item.registeredStartTime}
                                    format={SHORT_TIME_FORMAT}
                                    hideTimezone
                                  />
                                  )
                                </span>
                              )}
                            </div>
                          </Tooltip>
                        ) : (
                          <Tooltip
                            content="Teams Assigned, contact an admin to change"
                            position="bottom"
                            disabled={!lockedByTeams || raceCompleted}
                            className={
                              lockedByTeams && !raceCompleted ? styles.lockedPillWrap : undefined
                            }
                          >
                            <div className={styles.timePill}>
                              <EditableRaceTime
                                registrationId={reg.id}
                                currentRaceId={reg.raceId}
                                currentRaceStartTime={new Date(reg.race.startTime)}
                                availableRaces={reg.race.event.races.map((r) => ({
                                  id: r.id,
                                  startTime: new Date(r.startTime),
                                }))}
                                readOnly={readOnly}
                              />
                            </div>
                          </Tooltip>
                        )}
                      </td>
                      <td className={styles.td} data-label="Car Class">
                        <Tooltip
                          content={
                            item.carClassHoverTitle
                              ? `${item.carClassHoverTitle} — Teams Assigned, contact an admin to change`
                              : 'Teams Assigned, contact an admin to change'
                          }
                          position="bottom"
                          multiline={Boolean(item.carClassHoverTitle)}
                          disabled={!lockedByTeams || raceCompleted}
                          className={
                            lockedByTeams && !raceCompleted ? styles.lockedPillWrap : undefined
                          }
                        >
                          <div
                            className={styles.classPill}
                            tabIndex={lockedByTeams && !raceCompleted ? 0 : undefined}
                          >
                            <EditableCarClass
                              registrationId={reg.id}
                              currentCarClassId={reg.carClass.id}
                              currentCarClassShortName={item.carClassName}
                              currentCarClassHoverTitle={
                                lockedByTeams && !raceCompleted
                                  ? null
                                  : (item.carClassHoverTitle ?? null)
                              }
                              carClasses={reg.race.event.carClasses}
                              readOnly={readOnly}
                              showLabel={false}
                              variant="table"
                            />
                          </div>
                        </Tooltip>
                      </td>
                      <td className={styles.td} data-label="Team">
                        <Tooltip
                          content={teamTooltip ?? ''}
                          disabled={!teamTooltip}
                          position="bottom"
                          multiline
                        >
                          <span className={styles.teamPill} tabIndex={teamTooltip ? 0 : undefined}>
                            <span>{item.teamDisplayName}</span>
                            {item.teamSwapped && item.registeredTeamName && (
                              <span className={styles.swapTag}>
                                (from {item.registeredTeamName})
                              </span>
                            )}
                          </span>
                        </Tooltip>
                      </td>
                      {showTrailingColumn && (
                        <td className={styles.td} data-label={trailingColumnHeader}>
                          {outcomeMeta ? (
                            <div className={styles.resultStack}>
                              <div className={styles.actionsGroup}>
                                <Tooltip
                                  content={outcomeMeta.tooltip}
                                  position="bottom"
                                  multiline
                                  className={styles.resultTooltip}
                                >
                                  <span
                                    className={`${styles.outcomeBadge} ${getOutcomeBadgeClass(outcomeMeta.tone)}`}
                                    tabIndex={0}
                                  >
                                    {renderOutcomeIcon(
                                      item.outcome as Exclude<RegistrationRowOutcome, 'UPCOMING'>
                                    )}
                                    {outcomeMeta.label}
                                  </span>
                                </Tooltip>
                                {item.iRacingResultUrl && (
                                  <a
                                    href={item.iRacingResultUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={styles.iracingResultLink}
                                  >
                                    iRacing Result
                                    <ExternalLink size={12} aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </div>
                          ) : canEdit ? (
                            <div className={styles.actionsGroup}>
                              <DropRegistrationButton
                                registrationId={reg.id}
                                isAssignedToTeam={!!reg.team}
                              />
                              <AddToCalendarButton
                                raceId={reg.raceId}
                                startTime={reg.race.startTime}
                                endTime={reg.race.endTime}
                                eventId={reg.race.eventId}
                                eventName={reg.race.event.name}
                                track={reg.race.event.track}
                                trackConfig={reg.race.event.trackConfig}
                                discordTeamsThreadId={reg.race.event.discordTeamsThreadId}
                                discordGuildId={discordGuildId}
                                appBaseUrl={appBaseUrl}
                                durationMins={reg.race.event.durationMins}
                                tempValue={reg.race.event.tempValue}
                                tempUnits={reg.race.event.tempUnits}
                                relHumidity={reg.race.event.relHumidity}
                                carClasses={reg.race.event.carClasses}
                              />
                            </div>
                          ) : null}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
