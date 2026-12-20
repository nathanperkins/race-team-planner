'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import EventDetailModal from './EventDetailModal'
import EventClassPills from './EventClassPills'
import type { Prisma } from '@/lib/generated/prisma/client'
import styles from '../events/events.module.css'
import {
  getLicenseBadgeInfo,
  formatDuration,
  getSeriesNameOnly,
  isLicenseEligible,
  type LicenseLevel,
} from '@/lib/utils'
import {
  DEFAULT_EVENT_SORT,
  flattenAndSortWeekEvents,
  formatWeekBadge,
  getEventSortLabel,
  isDateSort,
  parseEventSort,
  sortWeekGroups,
  type EventSortOption,
  type WeekContext,
} from '@/lib/event-sort'
import type { CSSProperties } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Globe,
  Pin,
  RotateCcw,
  ShieldCheck,
  ShieldX,
  Timer,
  User,
  X,
} from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import Tooltip from '@/components/Tooltip'
import { deduplicateCarClassBadges } from '@/lib/car-class-utils'
import { EVENT_HORIZON_STEP_DAYS, type EventHorizonState } from '@/lib/event-horizon'
import { filterAndSortActivePinnedEvents, isEventPinActive } from '@/lib/pinned-events'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import { useDismissedPinnedEvents } from '@/lib/use-dismissed-pinned-events'
import type { SyncedCarClassOption } from '@/app/admin/customEventSchema'
import type { MergeEventSuccessResult } from '@/app/admin/mergeEventActions'
import type { PinEventStateUpdate } from '@/app/admin/PinEventButton'
import type { OverlappingRaceInfo } from '@/lib/registration-utils'
import type { EventRaceResultItem } from './EventRaceResults'

type EventWithRaces = Prisma.EventGetPayload<{
  include: {
    carClasses: true
    races: {
      include: {
        raceTeams: {
          include: {
            team: true
            carClass: true
          }
        }
        registrations: {
          include: {
            user: {
              select: {
                id: true
                name: true
                image: true
                iracingCustomerId: true
                racerStats: true
              }
            }
            carClass: true
            team: true
            manualDriver: true
          }
        }
      }
    }
  }
}> & {
  raceResults?: EventRaceResultItem[]
}

type LicenseStyle = CSSProperties & {
  ['--licColor']?: string
}

interface EventsClientProps {
  weeks: Array<{
    weekStart: Date
    weekEnd: Date
    weekNumber: number
    seasonYear?: number
    seasonQuarter?: number
    official?: boolean
    events: EventWithRaces[]
    meta: {
      events: number
      tracks: string[]
      classes: string[]
    }
  }>
  pinnedEvents?: EventWithRaces[]
  sort?: EventSortOption
  isAdmin: boolean
  userId: string
  userLicenseLevel: LicenseLevel | null
  isOnIracingTeam?: boolean
  teams: Array<{
    id: string
    name: string
    iracingTeamId: number | null
    memberCount?: number
    memberCustomerIds?: number[]
  }>
  discordGuildId?: string
  selectedEvent?: EventWithRaces | null
  availableCarClasses?: SyncedCarClassOption[]
  userRegisteredRaces?: OverlappingRaceInfo[]
  iracePlanAutoSyncEnabled?: boolean
  horizon?: EventHorizonState
}

export default function EventsClient({
  weeks,
  pinnedEvents = [],
  sort = DEFAULT_EVENT_SORT,
  isAdmin,
  userId,
  userLicenseLevel,
  isOnIracingTeam,
  teams,
  discordGuildId,
  selectedEvent,
  availableCarClasses = [],
  userRegisteredRaces = [],
  iracePlanAutoSyncEnabled = false,
  horizon,
}: EventsClientProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { timeZone } = useTimeZone()
  const { isDismissed, dismiss } = useDismissedPinnedEvents()
  const activeSort = parseEventSort(sort)
  const groupedByWeek = isDateSort(activeSort)
  const sortedWeeks = useMemo(
    () => (groupedByWeek ? sortWeekGroups(weeks, activeSort) : []),
    [groupedByWeek, weeks, activeSort]
  )
  const sortedEntries = useMemo(
    () => (groupedByWeek ? [] : flattenAndSortWeekEvents(weeks, activeSort)),
    [groupedByWeek, weeks, activeSort]
  )
  // Captured once at render. On a long-lived page, time-based flags (isLive,
  // isRaceStarted) can go stale. Acceptable for now; a useNow() hook could
  // refresh on an interval if accuracy becomes important.
  const now = new Date()

  const visiblePinnedEvents = filterAndSortActivePinnedEvents(pinnedEvents, now).filter(
    (event) => !isDismissed(event.id)
  )

  // Show modal immediately on click without waiting for the RSC round-trip
  const [optimisticEvent, setOptimisticEvent] = useState<EventWithRaces | null>(null)
  const [mergeWarning, setMergeWarning] = useState<string | null>(null)

  // Reset optimistic state when the server confirms no event is selected (e.g. browser back button).
  // Done during render (not an effect) to keep the state machine consistent.
  const [prevSelectedEvent, setPrevSelectedEvent] = useState(selectedEvent)
  if (prevSelectedEvent !== selectedEvent) {
    setPrevSelectedEvent(selectedEvent)
    if (!selectedEvent) setOptimisticEvent(null)
  }

  const displayEvent = selectedEvent ?? optimisticEvent
  const displayEventId = displayEvent?.id

  useEffect(() => {
    if (!displayEventId) return

    const previousBodyOverflow = document.body.style.overflow
    const previousHtmlOverflow = document.documentElement.style.overflow

    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = previousBodyOverflow
      document.documentElement.style.overflow = previousHtmlOverflow
    }
  }, [displayEventId])

  // Update URL when event is selected; show modal immediately via optimistic state
  const handleSelectEvent = (event: EventWithRaces) => {
    setOptimisticEvent(event)
    const params = new URLSearchParams(searchParams.toString())
    params.set('eventId', event.id)
    router.push(`?${params.toString()}`, { scroll: false })
  }

  // Clear URL when modal is closed, preserving other active filter params
  const handleCloseModal = () => {
    setOptimisticEvent(null)
    const params = new URLSearchParams(searchParams.toString())
    params.delete('eventId')
    router.push(`?${params.toString()}`, { scroll: false })
  }

  // Navigate seamlessly to the synced target event after merging a manual event
  const handleEventMerged = (result: MergeEventSuccessResult) => {
    setOptimisticEvent(null)
    setMergeWarning(result.warning ?? null)
    const params = new URLSearchParams(searchParams.toString())
    params.set('eventId', result.targetEventId)
    router.replace(`?${params.toString()}`, { scroll: false })
    router.refresh()
  }

  const handlePinChange = (eventId: string, next: PinEventStateUpdate) => {
    setOptimisticEvent((prev) =>
      prev && prev.id === eventId
        ? {
            ...prev,
            pinnedAt: next.pinnedAt,
            pinNote: next.pinNote,
            ...(next.lastDiscordAnnouncedAt !== undefined
              ? { lastDiscordAnnouncedAt: next.lastDiscordAnnouncedAt }
              : {}),
            ...(next.lastDiscordAnnouncedBy !== undefined
              ? { lastDiscordAnnouncedBy: next.lastDiscordAnnouncedBy }
              : {}),
            ...(next.discordTeamsThreadId !== undefined
              ? { discordTeamsThreadId: next.discordTeamsThreadId }
              : {}),
          }
        : prev
    )
  }

  const updateHorizonParam = (nextDaysValue: string | null) => {
    const params = new URLSearchParams(searchParams.toString())
    if (nextDaysValue) {
      params.set('days', nextDaysValue)
    } else {
      params.delete('days')
    }
    const query = params.toString()
    const target = query
      ? `?${query}`
      : typeof window !== 'undefined'
        ? window.location.pathname
        : '/events'
    router.push(target, { scroll: false })
  }

  const showHorizonBar = Boolean(horizon && (horizon.hiddenEventCount > 0 || horizon.isExpanded))
  const showHorizonEmptyControls = showHorizonBar

  const renderHorizonActions = () => {
    if (!horizon) return null
    const stepDays =
      horizon.nextDays !== null && horizon.days !== null
        ? horizon.nextDays - horizon.days
        : EVENT_HORIZON_STEP_DAYS
    const showStepButton =
      horizon.nextDays !== null &&
      horizon.nextChunkCount > 0 &&
      horizon.nextChunkCount < horizon.hiddenEventCount

    return (
      <>
        {showStepButton && horizon.nextDays !== null && (
          <button
            type="button"
            className={styles.horizonPrimaryBtn}
            onClick={() => updateHorizonParam(String(horizon.nextDays))}
          >
            <ChevronDown size={15} aria-hidden="true" />
            {`Show next ${stepDays} ${stepDays === 1 ? 'day' : 'days'} (+${horizon.nextChunkCount})`}
          </button>
        )}
        {horizon.hiddenEventCount > 0 && (
          <button
            type="button"
            className={showStepButton ? styles.horizonSecondaryBtn : styles.horizonPrimaryBtn}
            onClick={() => updateHorizonParam('all')}
          >
            <ChevronDown size={15} aria-hidden="true" />
            {`Show all (+${horizon.hiddenEventCount})`}
          </button>
        )}
        {horizon.isExpanded && (
          <button
            type="button"
            className={styles.horizonResetBtn}
            onClick={() => updateHorizonParam(null)}
          >
            <RotateCcw size={14} aria-hidden="true" />
            Reset to 30 days
          </button>
        )}
      </>
    )
  }

  const renderEventRow = (
    event: EventWithRaces,
    weekContext?: WeekContext,
    options?: { inPinnedSection?: boolean }
  ) => {
    const licenseBadge = getLicenseBadgeInfo(event.licenseGroup)
    const isEligible = isLicenseEligible(userLicenseLevel, licenseBadge.license)
    const lastRaceEnd = event.races.reduce<Date | null>((latest, race) => {
      const end = new Date(race.endTime)
      if (!latest || end > latest) return end
      return latest
    }, null)
    const liveRaces = event.races.filter((race) => {
      const start = new Date(race.startTime)
      const end = new Date(race.endTime)
      return now >= start && now <= end
    })
    const isLive = liveRaces.length > 0
    const hasLiveCommunityRacer = liveRaces.some((race) => race.registrations.length > 0)
    const isCompleted = lastRaceEnd ? now > lastRaceEnd : now > new Date(event.endTime)
    const isUserRegistered = event.races.some((race) =>
      race.registrations.some((reg) => reg.userId === userId)
    )
    const totalDrivers = event.races.reduce((sum, race) => sum + race.registrations.length, 0)
    const licenseStyle: LicenseStyle = {
      ['--licColor']: licenseBadge.color,
    }
    const badgeStyle = {
      borderColor: licenseBadge.color,
      color: licenseBadge.color,
      backgroundColor: `${licenseBadge.color}30`,
    }

    const eventRight = (variant: 'mobile' | 'desktop') => {
      const isDesktop = variant === 'desktop'
      const variantClass = variant === 'mobile' ? styles.eventRightMobile : styles.eventRightDesktop
      const liveTooltip = hasLiveCommunityRacer
        ? 'Community racers are currently racing in this event'
        : 'Live now — no community racers registered in the active timeslot'
      const licenseTooltip = licenseBadge.isOpenToAll
        ? 'No license requirement — open to all drivers'
        : !isEligible
          ? 'You do not meet the license requirements for this event'
          : 'You are eligible for this event'
      return (
        <div className={`${styles.eventRight} ${variantClass}`}>
          <div className={styles.eventRightTop}>
            {isLive && (
              <Tooltip content={liveTooltip} disabled={!isDesktop}>
                <div
                  className={`${styles.liveBadge}${
                    !hasLiveCommunityRacer ? ` ${styles.liveBadgeMuted}` : ''
                  }`}
                >
                  <span
                    className={`${styles.liveDot}${
                      !hasLiveCommunityRacer ? ` ${styles.liveDotMuted}` : ''
                    }`}
                  />
                  LIVE
                </div>
              </Tooltip>
            )}
            {isUserRegistered && (
              <Tooltip content="You are registered for this event" disabled={!isDesktop}>
                <span
                  className={styles.registeredBadge}
                  role="status"
                  aria-label="You are registered for this event"
                >
                  <Check size={14} />
                  Registered
                </span>
              </Tooltip>
            )}
            <Tooltip content={licenseTooltip} disabled={!isDesktop}>
              <div className={styles.licenseBadge} style={badgeStyle}>
                {licenseBadge.isOpenToAll ? (
                  <Globe size={14} />
                ) : isEligible ? (
                  <ShieldCheck size={14} />
                ) : (
                  <ShieldX size={14} color="#ef4444" />
                )}
                {licenseBadge.label}
              </div>
            </Tooltip>
          </div>
          <div className={styles.driverPill}>
            <User size={12} className={styles.driverIcon} />
            {totalDrivers}
          </div>
        </div>
      )
    }

    const carClassBadges = deduplicateCarClassBadges(event.carClasses)
    const isActivelyPinned = isEventPinActive(event, now)
    const inPinnedSection = options?.inPinnedSection === true

    return (
      <button
        key={inPinnedSection ? undefined : event.id}
        type="button"
        onClick={() => handleSelectEvent(event)}
        className={`${styles.eventRow} ${inPinnedSection ? styles.pinnedEventRow : ''} ${
          isCompleted ? styles.eventRowCompleted : ''
        } ${!isEligible ? styles.eventRowIneligible : ''}`}
        style={licenseStyle}
      >
        {isCompleted && (
          <div className={styles.eventRowOverlay} aria-hidden="true">
            Race Completed
          </div>
        )}
        <div className={styles.eventHeader}>
          <div className={styles.eventLeft}>
            <div className={styles.eventTopLine}>
              <div className={styles.eventTitleGroup}>
                <div className={styles.eventName} title={event.name}>
                  {getSeriesNameOnly(event.name)}
                </div>
                {isActivelyPinned && !inPinnedSection && (
                  <span className={styles.pinnedInlineBadge}>
                    <Pin size={11} aria-hidden="true" />
                    Pinned
                  </span>
                )}
                {event.durationMins && (
                  <span className={styles.durationPill}>
                    <Timer size={12} />
                    {formatDuration(event.durationMins)}
                  </span>
                )}
              </div>
            </div>

            <div className={styles.eventTrack}>
              <span className={styles.trackDot}></span>
              {event.track}
            </div>
            <div className={styles.trackConfig}>{event.trackConfig || ''}</div>
          </div>

          {eventRight('desktop')}
        </div>

        {eventRight('mobile')}

        <div className={styles.racePills}>
          {event.races.map((race) => {
            const raceStart = new Date(race.startTime)
            const raceEnd = new Date(race.endTime)
            const isRaceCompleted = now > raceEnd
            const isRaceLive = now >= raceStart && now <= raceEnd
            const isRaceLiveMuted = isRaceLive && race.registrations.length === 0
            return (
              <div
                key={race.id}
                className={`${styles.racePill} ${
                  isRaceCompleted
                    ? styles.racePillCompleted
                    : isRaceLive
                      ? `${styles.racePillLive}${
                          isRaceLiveMuted ? ` ${styles.racePillLiveMuted}` : ''
                        }`
                      : ''
                }`}
              >
                <span suppressHydrationWarning>{formatRaceDateTime(raceStart, timeZone)}</span>
                <span className={styles.racePillCount}>
                  <User size={12} />
                  {race.registrations.length}
                </span>
              </div>
            )
          })}
        </div>

        {(carClassBadges.length > 0 || weekContext) && (
          <div className={styles.subRow}>
            <div className={styles.subRowMeta}>
              <EventClassPills classBadges={carClassBadges} />
              {weekContext && (
                <span
                  className={styles.weekContextPill}
                  title={
                    weekContext.seasonYear !== undefined && weekContext.seasonQuarter !== undefined
                      ? `${weekContext.seasonYear} - Season ${weekContext.seasonQuarter} - Week ${weekContext.weekNumber}`
                      : `Week ${weekContext.weekNumber}`
                  }
                >
                  {formatWeekBadge(weekContext)}
                </span>
              )}
            </div>
          </div>
        )}
      </button>
    )
  }

  const totalEventCount = groupedByWeek
    ? sortedWeeks.reduce((sum, week) => sum + week.events.length, 0)
    : sortedEntries.length

  return (
    <>
      {mergeWarning && (
        <div className={styles.mergeWarningToast} role="alert">
          <AlertTriangle size={16} className={styles.mergeWarningIcon} aria-hidden="true" />
          <span>{mergeWarning}</span>
          <button
            type="button"
            className={styles.mergeWarningDismiss}
            onClick={() => setMergeWarning(null)}
            aria-label="Dismiss warning"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {visiblePinnedEvents.length > 0 && (
        <section className={styles.pinnedSection} aria-label="Pinned Events">
          <div className={styles.pinnedHeader}>
            <div className={styles.pinnedTitleGroup}>
              <Pin size={16} className={styles.pinnedHeaderIcon} aria-hidden="true" />
              <h2 className={styles.pinnedHeading}>Pinned Events</h2>
            </div>
            <div className={styles.pill}>
              {visiblePinnedEvents.length} {visiblePinnedEvents.length === 1 ? 'event' : 'events'}
            </div>
          </div>

          <div
            className={
              visiblePinnedEvents.length === 1 ? styles.pinnedGridSingle : styles.pinnedGrid
            }
          >
            {visiblePinnedEvents.map((event) => {
              const trimmedNote = event.pinNote?.trim() || null
              return (
                <article key={event.id} className={styles.pinnedCardShell}>
                  <div className={styles.pinnedCardBar}>
                    <div className={styles.pinnedCardBarLeft}>
                      <span className={styles.pinnedInlineBadge}>
                        <Pin size={11} aria-hidden="true" />
                        Pinned
                      </span>
                      {trimmedNote && <span className={styles.pinnedNoteText}>{trimmedNote}</span>}
                    </div>
                    <button
                      type="button"
                      className={styles.pinnedDismissBtn}
                      onClick={() => dismiss(event.id)}
                      aria-label={`Dismiss ${getSeriesNameOnly(event.name)}`}
                      title="Dismiss pinned event"
                    >
                      <X size={13} aria-hidden="true" />
                      Dismiss
                    </button>
                  </div>
                  {renderEventRow(event, undefined, { inPinnedSection: true })}
                </article>
              )
            })}
          </div>
        </section>
      )}

      {totalEventCount === 0 ? (
        <div className={styles.emptyState}>
          {showHorizonEmptyControls && horizon ? (
            <>
              <p className={styles.emptyStateTitle}>
                {horizon.hiddenEventCount > 0 && horizon.days !== null
                  ? `No matching events in the next ${horizon.days} days`
                  : 'No upcoming events found'}
              </p>
              <p className={styles.emptyStateHint}>
                {horizon.hiddenEventCount > 0
                  ? `${horizon.hiddenEventCount} matching ${
                      horizon.hiddenEventCount === 1 ? 'event is' : 'events are'
                    } scheduled further ahead.`
                  : 'Try adjusting your filters or resetting the date range.'}
              </p>
              <div className={styles.horizonActions}>{renderHorizonActions()}</div>
            </>
          ) : (
            <>
              <p className={styles.emptyStateTitle}>No upcoming events found</p>
              <p className={styles.emptyStateHint}>
                Try adjusting or clearing your filters to see more scheduled races.
              </p>
            </>
          )}
        </div>
      ) : groupedByWeek ? (
        <div className={styles.weekGrid}>
          {sortedWeeks.map((week, idx) => (
            <div
              key={`S${week.seasonYear}-Q${week.seasonQuarter}-W${week.weekNumber}`}
              className={`${styles.weekTile} ${idx % 2 === 1 ? styles.alt : ''}`}
            >
              <div className={styles.weekHeader}>
                <div className={styles.weekTitle}>
                  <div className={styles.wk}>
                    {`${week.seasonYear} - Season ${week.seasonQuarter} - Week ${week.weekNumber}`}
                  </div>
                  <div className={styles.range} suppressHydrationWarning>
                    {week.weekStart.toLocaleDateString('en-US', {
                      timeZone: 'UTC',
                      month: 'short',
                      day: 'numeric',
                    })}{' '}
                    –{' '}
                    {week.weekEnd.toLocaleDateString('en-US', {
                      timeZone: 'UTC',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </div>
                  <div className={styles.meta}>{week.meta.events} events</div>
                </div>
                <div className={styles.weekBadge}>
                  <div className={styles.pill}>W{week.weekNumber}</div>
                </div>
              </div>

              <div className={styles.weekBody}>
                {week.events.map((event) => renderEventRow(event))}
              </div>

              <div className={styles.tipText}>Tip: click an event row to view details</div>
            </div>
          ))}
        </div>
      ) : (
        <section
          className={styles.sortedPanel}
          aria-label={`Events sorted by ${getEventSortLabel(activeSort)}`}
        >
          <div className={styles.sortedHeader}>
            <div className={styles.weekTitle}>
              <div className={styles.wk}>Sorted by {getEventSortLabel(activeSort)}</div>
              <div className={styles.meta}>All matching upcoming events across weeks</div>
            </div>
            <div className={styles.weekBadge}>
              <div className={styles.pill}>
                {sortedEntries.length} {sortedEntries.length === 1 ? 'event' : 'events'}
              </div>
            </div>
          </div>

          <div className={styles.sortedGrid}>
            {sortedEntries.map(({ event, week }) => renderEventRow(event, week))}
          </div>

          <div className={styles.tipText}>Tip: click an event row to view details</div>
        </section>
      )}

      {totalEventCount > 0 && showHorizonBar && horizon && (
        <div className={styles.horizonBar} role="region" aria-label="Event schedule range">
          <p className={styles.horizonSummary}>
            {horizon.hiddenEventCount > 0 && horizon.days !== null
              ? `Showing events for the next ${horizon.days} days — ${horizon.hiddenEventCount} more scheduled later`
              : horizon.mode === 'all'
                ? 'Showing all upcoming scheduled events'
                : horizon.days !== null
                  ? `Showing events for the next ${horizon.days} days (full schedule shown)`
                  : 'Showing scheduled events'}
          </p>
          <div className={styles.horizonActions}>{renderHorizonActions()}</div>
        </div>
      )}

      {displayEvent && (
        <EventDetailModal
          event={displayEvent}
          onClose={handleCloseModal}
          onEventMerged={handleEventMerged}
          onPinChange={handlePinChange}
          isAdmin={isAdmin}
          userId={userId}
          userLicenseLevel={userLicenseLevel}
          isOnIracingTeam={isOnIracingTeam}
          teams={teams}
          discordGuildId={discordGuildId}
          availableCarClasses={availableCarClasses}
          userRegisteredRaces={userRegisteredRaces}
          iracePlanAutoSyncEnabled={iracePlanAutoSyncEnabled}
        />
      )}
    </>
  )
}
