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
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createLogger } from '@/lib/logger'

const logger = createLogger('EventDetailModal')
import RaceDetails from '@/components/RaceDetails'
import EditEventButton from '@/app/admin/EditEventButton'
import type { SyncedCarClassOption } from '@/app/admin/customEventSchema'
import MergeEventButton from '@/app/admin/MergeEventButton'
import type { MergeEventSuccessResult } from '@/app/admin/mergeEventActions'
import {
  getLicenseBadgeInfo,
  formatDuration,
  getSeriesNameOnly,
  isLicenseEligible,
  LicenseLevel,
} from '@/lib/utils'
import type { Prisma } from '@/lib/generated/prisma/client'
import { getIracingSeasonInfo } from '@/lib/season-utils'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import Tooltip from '@/components/Tooltip'
import { useTimeZone } from '@/components/TimeZoneProvider'
import TimeZoneSelector from '@/components/TimeZoneSelector'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import type { OverlappingRaceInfo } from '@/lib/registration-utils'
import { SportingRulesetStat } from '@/components/SportingRulesetBadge'
import EventRaceResults, { type EventRaceResultItem } from './EventRaceResults'
import styles from './EventDetailModal.module.css'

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
  userRegisteredRaces?: OverlappingRaceInfo[]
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
  userRegisteredRaces = [],
}: EventDetailModalProps) {
  const modalRef = useRef<HTMLDivElement>(null)
  const registrationsPanelId = useId()
  const { timeZone } = useTimeZone()
  const [allDrivers, setAllDrivers] = useState<Driver[]>([])
  const [openDropdowns, setOpenDropdowns] = useState<Record<string, boolean>>({})

  const licenseBadge = getLicenseBadgeInfo(event.licenseGroup)
  const isEligible = isLicenseEligible(userLicenseLevel, licenseBadge.license)

  const currentTime = new Date().getTime()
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
    setPrevEventId(event.id)
    setPrevShouldCollapse(shouldCollapseByDefault)
    setRegistrationsExpanded(!shouldCollapseByDefault)
    setOpenDropdowns({})
  }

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
        .then((res) => res.json())
        .then((data) => setAllDrivers(data))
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
              <TimeZoneSelector compact />
            </div>
            <button className={styles.closeButton} onClick={onClose} type="button">
              <X size={24} />
            </button>
          </div>

          <div className={styles.content}>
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
                    discordTeamsThreadId={event.discordTeamsThreadId}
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
                  {event.carClasses.map((cc) => (
                    <span key={cc.id} className={styles.carClassTag}>
                      <Car size={14} /> {cc.shortName || cc.name}
                    </span>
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
                    }))}
                    onDropdownToggle={(open) => handleDropdownToggle(race.id, open)}
                    discordGuildId={discordGuildId}
                    discordTeamsThreadId={event.discordTeamsThreadId}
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
