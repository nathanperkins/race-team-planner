'use client'

import {
  X,
  Cloud,
  Globe,
  ShieldCheck,
  ShieldX,
  Thermometer,
  Droplets,
  Timer,
  MapPin,
  Calendar,
  Car,
  ChevronDown,
  ChevronRight,
  Pin,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createLogger } from '@/lib/logger'
import {
  refreshEventDiscordThreads,
  type RefreshAllEventDiscordThreadsResult,
  type RefreshDiscordThreadFailure,
} from '@/app/actions'

const logger = createLogger('EventDetailModal')
import RaceDetails from '@/components/RaceDetails'
import EditEventButton from '@/app/admin/EditEventButton'
import type { SyncedCarClassOption } from '@/app/admin/customEventSchema'
import MergeEventButton from '@/app/admin/MergeEventButton'
import type { MergeEventSuccessResult } from '@/app/admin/mergeEventActions'
import AnnounceEventButton, { type AnnounceEventStateUpdate } from '@/app/admin/AnnounceEventButton'
import PinEventButton, {
  type PinEventAnnouncementContext,
  type PinEventStateUpdate,
} from '@/app/admin/PinEventButton'
import {
  getLicenseBadgeInfo,
  formatDuration,
  getSeriesNameOnly,
  isLicenseEligible,
  type LicenseLevel,
} from '@/lib/utils'
import type { Prisma } from '@/lib/generated/prisma/client'
import { getIracingSeasonInfo } from '@/lib/season-utils'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import Tooltip from '@/components/Tooltip'
import { useTimeZone } from '@/components/TimeZoneProvider'
import TimeZoneSelector from '@/components/TimeZoneSelector'
import { deduplicateCarClassBadges } from '@/lib/car-class-utils'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { isEventPinActive } from '@/lib/pinned-events'
import type { OverlappingRaceInfo } from '@/lib/registration-utils'
import { SportingRulesetStat } from '@/components/SportingRulesetBadge'
import EventRaceResults, { type EventRaceResultItem } from './EventRaceResults'
import styles from './EventDetailModal.module.css'

type RefreshThreadsFeedback = {
  variant: 'success' | 'warning' | 'error'
  message: string
}

function formatFailureSummary(failures: RefreshDiscordThreadFailure[]): string {
  const visible = failures.slice(0, 3).map((failure) => `${failure.label} — ${failure.error}`)
  const remaining = failures.length - visible.length
  return remaining > 0 ? `${visible.join('; ')}; +${remaining} more` : visible.join('; ')
}

function formatRefreshDiscordFeedback(
  result: RefreshAllEventDiscordThreadsResult
): RefreshThreadsFeedback {
  if (result.error && result.totalAttempted === 0) {
    return { variant: 'error', message: result.error }
  }

  if (result.totalAttempted === 0) {
    return { variant: 'warning', message: 'No linked Discord threads found to refresh.' }
  }

  if (result.failedCount === 0) {
    const threadLabel = result.refreshedCount === 1 ? 'thread' : 'threads'
    return {
      variant: 'success',
      message: `Refreshed ${result.refreshedCount} Discord ${threadLabel}.`,
    }
  }

  const failureDetails = formatFailureSummary(result.failures)

  if (result.refreshedCount > 0) {
    return {
      variant: 'warning',
      message: `Refreshed ${result.refreshedCount} of ${result.totalAttempted} Discord threads (${result.failedCount} failed${failureDetails ? `: ${failureDetails}` : ''}).`,
    }
  }

  const threadLabel = result.totalAttempted === 1 ? 'thread' : 'threads'
  return {
    variant: 'error',
    message: `Failed to refresh ${result.failedCount} Discord ${threadLabel}${failureDetails ? `: ${failureDetails}` : ''}.`,
  }
}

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

interface Driver {
  id: string
  name: string | null
  image: string | null
  iracingCustomerId?: number | null
  isManual?: boolean
}

interface EventDetailModalProps {
  event: EventWithRaces
  onClose: () => void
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
  availableCarClasses?: SyncedCarClassOption[]
  onEventMerged?: (result: MergeEventSuccessResult) => void
  onPinChange?: (eventId: string, next: PinEventStateUpdate) => void
  userRegisteredRaces?: OverlappingRaceInfo[]
  iracePlanAutoSyncEnabled?: boolean
}

export default function EventDetailModal({
  event,
  onClose,
  isAdmin,
  userId,
  userLicenseLevel,
  isOnIracingTeam,
  teams,
  discordGuildId,
  availableCarClasses = [],
  onEventMerged,
  onPinChange,
  userRegisteredRaces = [],
  iracePlanAutoSyncEnabled = false,
}: EventDetailModalProps) {
  const modalRef = useRef<HTMLDivElement>(null)
  const refreshButtonRef = useRef<HTMLButtonElement>(null)
  const refreshRequestIdRef = useRef(0)
  const isRefreshingRef = useRef(false)
  const registrationsPanelId = useId()
  const { timeZone } = useTimeZone()
  const [allDrivers, setAllDrivers] = useState<Driver[]>([])
  const [openDropdowns, setOpenDropdowns] = useState<Record<string, boolean>>({})
  const [isRefreshingThreads, setIsRefreshingThreads] = useState(false)
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshThreadsFeedback | null>(null)

  useEffect(() => {
    return () => {
      refreshRequestIdRef.current += 1
      isRefreshingRef.current = false
    }
  }, [event.id])

  const licenseBadge = getLicenseBadgeInfo(event.licenseGroup)
  const isEligible = isLicenseEligible(userLicenseLevel, licenseBadge.license)

  const currentTime = new Date().getTime()
  const eventEndMs = new Date(event.endTime).getTime()
  const isUpcomingEvent = Number.isFinite(eventEndMs) && eventEndMs > currentTime

  const eventPinnedAtMs = event.pinnedAt ? new Date(event.pinnedAt).getTime() : null
  const eventAnnouncedAtMs = event.lastDiscordAnnouncedAt
    ? new Date(event.lastDiscordAnnouncedAt).getTime()
    : null
  const currentPinSyncKey = `${event.id}:${eventPinnedAtMs ?? 'null'}:${event.pinNote ?? ''}:${eventAnnouncedAtMs ?? 'null'}:${event.lastDiscordAnnouncedBy ?? ''}:${event.discordTeamsThreadId ?? ''}`
  const [prevPinSyncKey, setPrevPinSyncKey] = useState(currentPinSyncKey)
  const [localPinState, setLocalPinState] = useState<PinEventStateUpdate>(() => ({
    pinnedAt: event.pinnedAt ? new Date(event.pinnedAt) : null,
    pinNote: event.pinNote ?? null,
    lastDiscordAnnouncedAt: event.lastDiscordAnnouncedAt
      ? new Date(event.lastDiscordAnnouncedAt)
      : null,
    lastDiscordAnnouncedBy: event.lastDiscordAnnouncedBy ?? null,
    discordTeamsThreadId: event.discordTeamsThreadId ?? null,
  }))
  if (currentPinSyncKey !== prevPinSyncKey) {
    setPrevPinSyncKey(currentPinSyncKey)
    setLocalPinState({
      pinnedAt: event.pinnedAt ? new Date(event.pinnedAt) : null,
      pinNote: event.pinNote ?? null,
      lastDiscordAnnouncedAt: event.lastDiscordAnnouncedAt
        ? new Date(event.lastDiscordAnnouncedAt)
        : null,
      lastDiscordAnnouncedBy: event.lastDiscordAnnouncedBy ?? null,
      discordTeamsThreadId: event.discordTeamsThreadId ?? null,
    })
  }

  const isActivelyPinned = isEventPinActive(
    { pinnedAt: localPinState.pinnedAt, endTime: event.endTime },
    new Date(currentTime)
  )

  const handlePinChange = (next: PinEventStateUpdate) => {
    setLocalPinState((prev) => ({
      ...prev,
      ...next,
    }))
    onPinChange?.(event.id, next)
  }

  const handleAnnounced = (next: AnnounceEventStateUpdate) => {
    const merged: PinEventStateUpdate = {
      pinnedAt: localPinState.pinnedAt,
      pinNote: localPinState.pinNote,
      lastDiscordAnnouncedAt: next.lastDiscordAnnouncedAt,
      lastDiscordAnnouncedBy: next.lastDiscordAnnouncedBy,
      ...(next.discordTeamsThreadId !== undefined
        ? { discordTeamsThreadId: next.discordTeamsThreadId }
        : {}),
    }
    setLocalPinState((prev) => ({
      ...prev,
      ...merged,
    }))
    onPinChange?.(event.id, merged)
  }

  const hasVerifiedResults = Boolean(event.raceResults && event.raceResults.length > 0)
  const allRacesEnded =
    event.races.length > 0 &&
    event.races.every((r) => {
      const ms = new Date(r.endTime).getTime()
      return !Number.isNaN(ms) && ms < currentTime
    })
  const shouldCollapseByDefault = hasVerifiedResults && allRacesEnded

  const [prevEventId, setPrevEventId] = useState(event.id)
  const [prevShouldCollapse, setPrevShouldCollapse] = useState(shouldCollapseByDefault)
  const [registrationsExpanded, setRegistrationsExpanded] = useState(!shouldCollapseByDefault)
  if (event.id !== prevEventId || shouldCollapseByDefault !== prevShouldCollapse) {
    const eventChanged = event.id !== prevEventId
    setPrevEventId(event.id)
    setPrevShouldCollapse(shouldCollapseByDefault)
    setRegistrationsExpanded(!shouldCollapseByDefault)
    setOpenDropdowns({})
    if (eventChanged) {
      setIsRefreshingThreads(false)
      setRefreshFeedback(null)
    }
  }

  const effectiveTeamsThreadId = localPinState.discordTeamsThreadId ?? event.discordTeamsThreadId

  const hasLinkedDiscordThreads = useMemo(() => {
    if (typeof effectiveTeamsThreadId === 'string' && effectiveTeamsThreadId.trim().length > 0) {
      return true
    }
    return event.races.some((race) =>
      Object.values(resolveRaceTeamThreads(race.raceTeams, event.discordTeamThreads, race.id)).some(
        (threadId) => threadId.trim().length > 0
      )
    )
  }, [effectiveTeamsThreadId, event.discordTeamThreads, event.races])

  const handleRefreshDiscordThreads = useCallback(async () => {
    if (isRefreshingRef.current) return
    const targetEventId = event.id
    const requestId = ++refreshRequestIdRef.current
    isRefreshingRef.current = true
    setIsRefreshingThreads(true)
    setRefreshFeedback(null)

    try {
      const result = await refreshEventDiscordThreads(targetEventId)
      if (refreshRequestIdRef.current !== requestId) return
      setRefreshFeedback(formatRefreshDiscordFeedback(result))
    } catch (error) {
      logger.error({ err: error, eventId: targetEventId }, 'Failed to refresh Discord threads')
      if (refreshRequestIdRef.current !== requestId) return
      setRefreshFeedback({
        variant: 'error',
        message: 'Failed to refresh Discord threads. Please try again.',
      })
    } finally {
      if (refreshRequestIdRef.current === requestId) {
        isRefreshingRef.current = false
        setIsRefreshingThreads(false)
      }
    }
  }, [event.id])

  const handleDismissRefreshFeedback = useCallback(() => {
    setRefreshFeedback(null)
    ;(refreshButtonRef.current ?? modalRef.current)?.focus()
  }, [])

  const distinctDriverCount = useMemo(
    () =>
      new Set(
        event.races.flatMap((r) =>
          r.registrations.map((reg) => {
            const userKey = reg.userId ?? reg.user?.id
            if (userKey) return `user:${userKey}`
            const manualKey = reg.manualDriverId ?? reg.manualDriver?.id
            if (manualKey) return `manual:${manualKey}`
            return `reg:${reg.id}`
          })
        )
      ).size,
    [event.races]
  )
  const timeslotCount = event.races.length
  const driverCountLabel = `${distinctDriverCount} ${distinctDriverCount === 1 ? 'driver' : 'drivers'}`
  const timeslotCountLabel = `${timeslotCount} ${timeslotCount === 1 ? 'timeslot' : 'timeslots'}`

  const showRegistrations = !shouldCollapseByDefault || registrationsExpanded
  const isAnyDropdownOpen = showRegistrations && Object.values(openDropdowns).some(Boolean)
  const displayRaces = useMemo(() => {
    const nowMs = new Date().getTime()
    const activeOrUpcoming: EventWithRaces['races'] = []
    const completed: EventWithRaces['races'] = []

    event.races.forEach((race) => {
      const endTimeMs = new Date(race.endTime).getTime()
      if (Number.isNaN(endTimeMs) || endTimeMs >= nowMs) {
        activeOrUpcoming.push(race)
      } else {
        completed.push(race)
      }
    })

    return [...activeOrUpcoming, ...completed]
  }, [event.races])

  const handleDropdownToggle = useCallback((raceId: string, open: boolean) => {
    setOpenDropdowns((prev) => {
      if (prev[raceId] === open) return prev
      return { ...prev, [raceId]: open }
    })
  }, [])

  // Fetch all drivers for admin search
  useEffect(() => {
    if (isAdmin) {
      fetch('/api/drivers')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.json() as Promise<unknown>
        })
        .then((data) => {
          if (Array.isArray(data)) {
            setAllDrivers(data as Driver[])
          }
        })
        .catch((err) => logger.error({ err }, 'Failed to fetch drivers'))
    }
  }, [isAdmin])

  const seasonInfo = getIracingSeasonInfo(event.startTime)

  // Close on backdrop click
  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === modalRef.current) {
      onClose()
    }
  }

  return (
    <div className={styles.backdrop} ref={modalRef} onClick={handleBackdropClick}>
      <div className={styles.modal}>
        {isAnyDropdownOpen && <div className={styles.modalDim} aria-hidden="true" />}
        <div className={styles.modalScroll}>
          <div className={styles.header}>
            <div className={styles.headerTop}>
              {event.externalId && (
                <span className={styles.badge}>
                  <Cloud size={14} /> Synced
                </span>
              )}
              {isAdmin && !event.externalId && (
                <>
                  <EditEventButton
                    availableCarClasses={availableCarClasses}
                    event={{
                      id: event.id,
                      name: event.name,
                      track: event.track,
                      trackConfig: event.trackConfig,
                      description: event.description,
                      startTime: event.startTime,
                      endTime: event.endTime,
                      durationMins: event.durationMins,
                      licenseGroup: event.licenseGroup,
                      tempValue: event.tempValue,
                      tempUnits: event.tempUnits,
                      relHumidity: event.relHumidity,
                      skies: event.skies,
                      precipChance: event.precipChance,
                      sportingRuleset: event.sportingRuleset,
                      carClasses: event.carClasses,
                      races: event.races.map((r) => ({
                        id: r.id,
                        startTime: r.startTime,
                        endTime: r.endTime,
                      })),
                    }}
                  />
                  <MergeEventButton
                    event={{ id: event.id, name: event.name }}
                    {...(onEventMerged ? { onMerged: onEventMerged } : {})}
                  />
                </>
              )}
              {isAdmin &&
                isUpcomingEvent &&
                (() => {
                  const announcementContext: PinEventAnnouncementContext = {
                    fullEventName: event.name,
                    track: event.track,
                    trackConfig: event.trackConfig,
                    durationMins: event.durationMins,
                    raceTimes: event.races.map((race) => race.startTime),
                    carClasses: [
                      ...deduplicateCarClassBadges(event.carClasses).map((badge) => badge.label),
                      ...(event.customCarClasses ?? []),
                    ],
                    tempValue: event.tempValue,
                    precipChance: event.precipChance,
                    sportingRuleset: event.sportingRuleset,
                    registeredCount: distinctDriverCount,
                    hasDiscussionThread:
                      typeof effectiveTeamsThreadId === 'string' &&
                      effectiveTeamsThreadId.trim().length > 0,
                    lastDiscordAnnouncedAt: localPinState.lastDiscordAnnouncedAt,
                    lastDiscordAnnouncedBy: localPinState.lastDiscordAnnouncedBy,
                  }

                  return (
                    <>
                      <PinEventButton
                        eventId={event.id}
                        eventName={getSeriesNameOnly(event.name)}
                        isPinned={isActivelyPinned}
                        pinNote={localPinState.pinNote}
                        announcementContext={announcementContext}
                        onPinChange={handlePinChange}
                        onAnnouncementSent={(feedback) => setRefreshFeedback(feedback)}
                      />
                      <AnnounceEventButton
                        eventId={event.id}
                        eventName={getSeriesNameOnly(event.name)}
                        announcementContext={announcementContext}
                        onAnnounced={handleAnnounced}
                        onAnnouncementSent={(feedback) => setRefreshFeedback(feedback)}
                      />
                    </>
                  )
                })()}
              {isAdmin && hasLinkedDiscordThreads && (
                <button
                  ref={refreshButtonRef}
                  type="button"
                  className={styles.refreshThreadsButton}
                  onClick={handleRefreshDiscordThreads}
                  disabled={isRefreshingThreads}
                  aria-busy={isRefreshingThreads}
                  title="Refresh content in all linked Discord threads for this event"
                >
                  <RefreshCw
                    size={14}
                    className={
                      isRefreshingThreads
                        ? `${styles.refreshButtonIcon} ${styles.spinIcon}`
                        : styles.refreshButtonIcon
                    }
                    aria-hidden="true"
                  />
                  {isRefreshingThreads ? 'Refreshing...' : 'Refresh Discord Threads'}
                </button>
              )}
              <TimeZoneSelector compact />
            </div>
            <button className={styles.closeButton} onClick={onClose} type="button">
              <X size={24} />
            </button>
          </div>

          <div aria-live="polite" aria-atomic="true">
            {refreshFeedback && (
              <div
                role={refreshFeedback.variant === 'success' ? 'status' : 'alert'}
                className={`${styles.refreshFeedback} ${
                  refreshFeedback.variant === 'success'
                    ? styles.refreshFeedbackSuccess
                    : refreshFeedback.variant === 'warning'
                      ? styles.refreshFeedbackWarning
                      : styles.refreshFeedbackError
                }`}
              >
                {refreshFeedback.variant === 'success' ? (
                  <CheckCircle2
                    size={16}
                    className={styles.refreshFeedbackIcon}
                    aria-hidden="true"
                  />
                ) : refreshFeedback.variant === 'warning' ? (
                  <AlertTriangle
                    size={16}
                    className={styles.refreshFeedbackIcon}
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    size={16}
                    className={styles.refreshFeedbackIcon}
                    aria-hidden="true"
                  />
                )}
                <span className={styles.refreshFeedbackMessage}>{refreshFeedback.message}</span>
                <button
                  type="button"
                  className={styles.refreshFeedbackDismiss}
                  onClick={handleDismissRefreshFeedback}
                  aria-label="Dismiss refresh status"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <div className={styles.content}>
            {isActivelyPinned && (
              <div className={styles.pinnedBanner} role="status" aria-label="Pinned Event Notice">
                <span className={styles.pinnedBannerBadge}>
                  <Pin size={13} aria-hidden="true" />
                  Pinned
                </span>
                {localPinState.pinNote && (
                  <span className={styles.pinnedBannerNote}>{localPinState.pinNote}</span>
                )}
              </div>
            )}

            <div className={styles.titleRow}>
              <div>
                <div className={styles.titleWithBadge}>
                  <h1 className={styles.eventTitle}>{getSeriesNameOnly(event.name)}</h1>
                  <Tooltip
                    content={
                      licenseBadge.isOpenToAll
                        ? 'No license requirement — open to all drivers'
                        : isEligible
                          ? 'You are eligible for this event'
                          : 'You do not meet the license requirements for this event'
                    }
                  >
                    <div
                      className={styles.licenseBadgeInline}
                      style={{
                        borderColor: licenseBadge.color,
                        color: licenseBadge.color,
                        backgroundColor: `${licenseBadge.color}30`,
                      }}
                    >
                      {licenseBadge.isOpenToAll ? (
                        <Globe size={18} />
                      ) : isEligible ? (
                        <ShieldCheck size={18} />
                      ) : (
                        <ShieldX size={18} color="#ef4444" />
                      )}
                      {licenseBadge.label}
                    </div>
                  </Tooltip>
                </div>
                <div className={styles.trackName}>
                  <MapPin size={16} /> {event.track}
                  {event.trackConfig && ` - ${event.trackConfig}`}
                </div>
                <div className={styles.eventMeta}>
                  {seasonInfo.seasonYear} • Season {seasonInfo.seasonQuarter} • Week{' '}
                  {event.raceWeekNum != null && event.raceWeekNum > 0
                    ? event.raceWeekNum
                    : seasonInfo.raceWeek}
                </div>
                {event.description && (
                  <p className={styles.description}>
                    {event.description
                      .split('\n')
                      .filter(
                        (line) => !line.toLowerCase().includes('races') && !line.includes('GMT')
                      )
                      .join('\n')}
                  </p>
                )}
              </div>
            </div>

            <div className={styles.carClassList}>
              {displayRaces.map((race) => {
                const raceCompleted = new Date() > new Date(race.endTime)
                const pillContent = (
                  <span suppressHydrationWarning>
                    <Calendar size={14} /> {formatRaceDateTime(race.startTime, timeZone)}
                  </span>
                )
                return raceCompleted ? (
                  <span key={race.id} className={styles.carClassTag}>
                    {pillContent}
                  </span>
                ) : (
                  <AddToCalendarButton
                    key={race.id}
                    raceId={race.id}
                    startTime={race.startTime}
                    endTime={race.endTime}
                    eventId={event.id}
                    eventName={event.name}
                    track={event.track}
                    trackConfig={event.trackConfig}
                    discordTeamsThreadId={effectiveTeamsThreadId}
                    discordGuildId={discordGuildId}
                    durationMins={event.durationMins}
                    tempValue={event.tempValue}
                    tempUnits={event.tempUnits}
                    relHumidity={event.relHumidity}
                    carClasses={event.carClasses}
                  >
                    {pillContent}
                  </AddToCalendarButton>
                )
              })}
            </div>

            {event.carClasses.length > 0 && (
              <div className={styles.carClassSection}>
                <div className={styles.carClassList}>
                  {deduplicateCarClassBadges(event.carClasses).map((badge) => (
                    <Tooltip
                      key={badge.label}
                      content={badge.hoverTitle ?? ''}
                      disabled={!badge.hoverTitle}
                    >
                      <span
                        className={styles.carClassTag}
                        tabIndex={badge.hoverTitle ? 0 : undefined}
                      >
                        <Car size={14} /> {badge.label}
                      </span>
                    </Tooltip>
                  ))}
                </div>
              </div>
            )}

            {/* Stats Bar */}
            <div className={styles.statsBar}>
              <div className={styles.statsItem}>
                <Timer size={18} className={styles.statsIcon} />
                <div>
                  <span className={styles.statsLabel}>Duration</span>
                  <span className={styles.statsValue}>
                    {event.durationMins ? formatDuration(event.durationMins) : 'N/A'}
                  </span>
                </div>
              </div>

              {event.tempValue !== null && (
                <div className={styles.statsItem}>
                  <Thermometer size={18} className={styles.statsIcon} />
                  <div>
                    <span className={styles.statsLabel}>Temp</span>
                    <span className={styles.statsValue}>
                      {event.tempValue}°{event.tempUnits || 'F'}
                    </span>
                  </div>
                </div>
              )}

              {event.relHumidity !== null && (
                <div className={styles.statsItem}>
                  <Droplets size={18} className={styles.statsIcon} />
                  <div>
                    <span className={styles.statsLabel}>Humidity</span>
                    <span className={styles.statsValue}>{event.relHumidity}%</span>
                  </div>
                </div>
              )}

              <SportingRulesetStat
                sportingRuleset={event.sportingRuleset}
                isSyncedEvent={Boolean(event.externalId)}
              />
            </div>

            {/* Verified Race Results */}
            {hasVerifiedResults && event.raceResults && (
              <EventRaceResults raceResults={event.raceResults} />
            )}

            {/* Race Sessions */}
            {(() => {
              const renderRaceCards = () =>
                displayRaces.map((race) => (
                  <RaceDetails
                    key={race.id}
                    race={race}
                    userId={userId}
                    isAdmin={isAdmin}
                    allDrivers={allDrivers}
                    teams={teams}
                    carClasses={event.carClasses.map((cc) => ({
                      id: cc.id,
                      name: cc.name,
                      shortName: cc.shortName,
                      alias: cc.alias,
                    }))}
                    onDropdownToggle={(open) => handleDropdownToggle(race.id, open)}
                    discordGuildId={discordGuildId}
                    discordTeamsThreadId={effectiveTeamsThreadId}
                    discordTeamThreads={resolveRaceTeamThreads(
                      race.raceTeams,
                      event.discordTeamThreads,
                      race.id
                    )}
                    eventId={event.id}
                    eventName={event.name}
                    eventTrack={event.track}
                    eventTrackConfig={event.trackConfig}
                    eventDurationMins={event.durationMins}
                    eventTempValue={event.tempValue}
                    eventTempUnits={event.tempUnits}
                    eventRelHumidity={event.relHumidity}
                    eventLicenseGroup={event.licenseGroup}
                    userLicenseLevel={userLicenseLevel}
                    isOnIracingTeam={isOnIracingTeam}
                    userRegisteredRaces={userRegisteredRaces}
                    iracePlanAutoSyncEnabled={iracePlanAutoSyncEnabled}
                  />
                ))

              if (!shouldCollapseByDefault) {
                return <div className={styles.racesSection}>{renderRaceCards()}</div>
              }

              return (
                <section
                  className={styles.preRaceSection}
                  aria-label="Pre-Race Registrations & Teams"
                >
                  <button
                    type="button"
                    className={styles.preRaceToggle}
                    aria-expanded={registrationsExpanded}
                    aria-controls={registrationsPanelId}
                    onClick={() => {
                      if (registrationsExpanded) {
                        setOpenDropdowns({})
                      }
                      setRegistrationsExpanded((prev) => !prev)
                    }}
                  >
                    <span className={styles.preRaceToggleLeft}>
                      {registrationsExpanded ? (
                        <ChevronDown
                          size={18}
                          className={styles.preRaceChevron}
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          size={18}
                          className={styles.preRaceChevron}
                          aria-hidden="true"
                        />
                      )}
                      <span className={styles.preRaceTitleGroup}>
                        <span className={styles.preRaceTitle}>
                          Pre-Race Registrations &amp; Teams
                        </span>{' '}
                        <span className={styles.preRaceMeta}>
                          {driverCountLabel} · {timeslotCountLabel}
                        </span>
                      </span>
                    </span>{' '}
                    <span className={styles.preRaceActionCue}>
                      {registrationsExpanded ? 'Hide' : 'Show'}
                    </span>
                  </button>

                  {registrationsExpanded && (
                    <div id={registrationsPanelId} className={styles.racesSection}>
                      {renderRaceCards()}
                    </div>
                  )}
                </section>
              )
            })()}
          </div>
        </div>
      </div>
    </div>
  )
}
