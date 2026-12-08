import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { CheckCircle2, ExternalLink } from 'lucide-react'
import { isValidRouteId } from '@/lib/validation'
import { mergeRegistrationsWithVerifiedResults } from '@/lib/hall-of-fame-utils'
import DropRegistrationButton from '@/components/DropRegistrationButton'
import EditableCarClass from '@/components/EditableCarClass'
import EditableRaceTime from '@/components/EditableRaceTime'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import OverlapWarningBanner from '@/components/OverlapWarningBanner'
import FormattedDate from '@/components/FormattedDate'
import Tooltip from '@/components/Tooltip'
import AdminPreviewHallOfFameLink from '@/app/components/AdminPreviewHallOfFameLink'
import { findOverlappingRegistrations } from '@/lib/registration-utils'

import styles from './registrations.module.css'

interface Props {
  params: Promise<{ userId: string }>
  searchParams?: Promise<{ showCompleted?: string | string[]; filter?: string | string[] }>
}

const VERIFIED_RACE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

export default async function UserRegistrationsPage({ params, searchParams }: Props) {
  const session = await auth()
  if (!session) redirect('/login')

  const { userId } = await params
  if (!isValidRouteId(userId)) {
    notFound()
  }
  const resolvedSearchParams = (await searchParams) || {}
  const rawShowCompleted = Array.isArray(resolvedSearchParams.showCompleted)
    ? resolvedSearchParams.showCompleted[0]
    : resolvedSearchParams.showCompleted
  const rawFilter = Array.isArray(resolvedSearchParams.filter)
    ? resolvedSearchParams.filter[0]
    : resolvedSearchParams.filter
  const activeFilter = rawFilter === 'completed' || rawFilter === 'upcoming' ? rawFilter : null

  const appBaseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const discordGuildId = process.env.DISCORD_GUILD_ID
  const isAdmin = session.user?.role === 'ADMIN'
  const canEdit = userId === session.user?.id || isAdmin

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
    },
  })

  // For now, any user is allowed to view anybody's sign-ups. We just want to
  // make sure they are a valid user.
  if (!user) {
    notFound()
  }

  // Calculate cutoff date for filtering
  const now = new Date()
  const showAllCompleted = activeFilter === null && rawShowCompleted === 'true'
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

  // Filter modes:
  // - filter=completed: ONLY completed events (endTime <= now) + verified iRacing results, most recent first
  // - filter=upcoming: ONLY upcoming events (endTime > now), soonest first
  // - showCompleted=true: ALL events + verified iRacing results (no endTime filter)
  // - default: upcoming + past week of completed & verified results (startTime/endTime >= oneWeekAgo)
  const whereClause =
    activeFilter === 'completed'
      ? {
          userId,
          race: {
            endTime: {
              lte: now,
            },
          },
        }
      : activeFilter === 'upcoming'
        ? {
            userId,
            race: {
              endTime: {
                gt: now,
              },
            },
          }
        : showAllCompleted
          ? { userId }
          : {
              userId,
              race: {
                endTime: {
                  gte: oneWeekAgo,
                },
              },
            }

  const verifiedResultsWhere =
    activeFilter === 'completed' || showAllCompleted
      ? {
          userId,
          raceResult: {
            countsForParticipation: true,
          },
        }
      : {
          userId,
          raceResult: {
            countsForParticipation: true,
            startTime: {
              gte: oneWeekAgo,
            },
          },
        }

  const sortOrder = activeFilter === 'completed' ? 'desc' : 'asc'

  const [registrations, verifiedParticipations] = await Promise.all([
    prisma.registration.findMany({
      where: whereClause,
      include: {
        race: {
          include: {
            event: {
              include: {
                carClasses: true,
                races: true,
              },
            },
          },
        },
        carClass: true,
        team: true,
      },
      orderBy: {
        race: {
          startTime: sortOrder,
        },
      },
    }),
    activeFilter === 'upcoming'
      ? Promise.resolve([])
      : prisma.raceResultDriver.findMany({
          where: verifiedResultsWhere,
          select: {
            id: true,
            raceResult: {
              select: {
                id: true,
                subsessionId: true,
                raceId: true,
                eventId: true,
                teamId: true,
                eventName: true,
                trackName: true,
                trackConfig: true,
                carClassName: true,
                teamName: true,
                startTime: true,
                source: true,
                team: {
                  select: {
                    name: true,
                    alias: true,
                  },
                },
                carClass: {
                  select: {
                    shortName: true,
                    name: true,
                  },
                },
              },
            },
          },
          orderBy: {
            raceResult: {
              startTime: sortOrder,
            },
          },
        }),
  ])

  const mergedItems = mergeRegistrationsWithVerifiedResults(
    registrations,
    verifiedParticipations,
    sortOrder
  )

  const hasVerifiedResults = mergedItems.some(
    (item) => item.kind === 'verified-only' || item.verifiedResult !== null
  )
  const showTrailingColumn = canEdit || activeFilter === 'completed' || hasVerifiedResults

  const upcomingRaceWindows = registrations
    .filter((reg) => reg.race.endTime > now)
    .map((reg) => ({
      raceId: reg.raceId,
      eventId: reg.race.eventId,
      eventName: reg.race.event.name,
      track: reg.race.event.track,
      startTime: reg.race.startTime,
      endTime: reg.race.endTime,
    }))

  const subtitleText =
    activeFilter === 'completed'
      ? 'Showing completed events only.'
      : activeFilter === 'upcoming'
        ? 'Showing upcoming events only.'
        : showAllCompleted
          ? 'Showing all events including old completed events.'
          : 'Showing upcoming events and completed events from the past week.'

  const toggleHref =
    activeFilter === 'completed' || showAllCompleted
      ? `/users/${userId}/registrations`
      : `/users/${userId}/registrations?showCompleted=true`

  const toggleLabel =
    activeFilter === 'completed'
      ? 'Show upcoming & recent events'
      : showAllCompleted
        ? 'Hide old completed events'
        : 'Show all completed events'

  const emptyMessage =
    activeFilter === 'completed'
      ? `No completed registrations found for ${user.name}.`
      : activeFilter === 'upcoming'
        ? `No upcoming registrations found for ${user.name}.`
        : `No registrations found for ${user.name}.`

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {user.name === session.user?.name ? 'My Registrations' : `${user.name}'s Registrations`}
        </h1>
      </header>

      <div className={styles.subtitle}>
        <span>{subtitleText}</span>
        <Link href={toggleHref} className={styles.toggleLink}>
          {toggleLabel}
        </Link>
        {activeFilter === 'completed' && (
          <AdminPreviewHallOfFameLink isAdmin={isAdmin} className={styles.toggleLink} />
        )}
      </div>

      <div className={styles.tableCard}>
        {mergedItems.length === 0 ? (
          <p className={styles.emptyText}>{emptyMessage}</p>
        ) : (
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead className={styles.thead}>
                <tr>
                  <th className={styles.th}>Event</th>
                  <th className={styles.th}>Race Time</th>
                  <th className={styles.th}>Car Class</th>
                  <th className={styles.th}>Team</th>
                  {showTrailingColumn && (
                    <th className={styles.th}>
                      {activeFilter === 'completed' || !canEdit ? 'Result' : 'Actions'}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {mergedItems.map((item) => {
                  if (item.kind === 'verified-only') {
                    const trackLabel = item.trackConfig
                      ? `${item.trackName} (${item.trackConfig})`
                      : item.trackName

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
                        </td>
                        <td className={styles.td} data-label="Race Time">
                          <div className={styles.timePill}>
                            <FormattedDate
                              date={item.startTime}
                              format={VERIFIED_RACE_TIME_FORMAT}
                            />
                          </div>
                        </td>
                        <td className={styles.td} data-label="Car Class">
                          <div className={styles.classPill}>{item.carClassName}</div>
                        </td>
                        <td className={styles.td} data-label="Team">
                          <span className={styles.teamPill}>{item.teamName}</span>
                        </td>
                        {showTrailingColumn && (
                          <td className={styles.td} data-label="Result">
                            <div className={styles.actionsGroup}>
                              <span className={styles.verifiedBadge}>
                                <CheckCircle2 size={13} aria-hidden="true" />
                                Verified Result
                              </span>
                              <a
                                href={item.iRacingResultUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={styles.iracingResultLink}
                              >
                                iRacing Result
                                <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            </div>
                          </td>
                        )}
                      </tr>
                    )
                  }

                  const reg = item.registration
                  const verifiedResult = item.verifiedResult
                  const raceCompleted = reg.race.endTime <= now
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
                  const displayedTeamName = verifiedResult?.teamSwapped
                    ? verifiedResult.verifiedTeamName
                    : reg.team
                      ? reg.team.alias || reg.team.name
                      : 'Team Unassigned'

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
                        {overlappingRaces.length > 0 && (
                          <OverlapWarningBanner
                            overlappingRaces={overlappingRaces}
                            variant="registered"
                            className={styles.overlapBanner}
                          />
                        )}
                      </td>
                      <td className={styles.td} data-label="Race Time">
                        <Tooltip
                          content="Teams Assigned, contact an admin to change"
                          position="bottom"
                          disabled={!lockedByTeams}
                          className={lockedByTeams ? styles.lockedPillWrap : undefined}
                        >
                          <div className={styles.timePill}>
                            <EditableRaceTime
                              registrationId={reg.id}
                              currentRaceId={reg.raceId}
                              currentRaceStartTime={reg.race.startTime}
                              availableRaces={reg.race.event.races.map((r) => ({
                                id: r.id,
                                startTime: r.startTime,
                              }))}
                              readOnly={readOnly}
                            />
                          </div>
                        </Tooltip>
                      </td>
                      <td className={styles.td} data-label="Car Class">
                        <Tooltip
                          content="Teams Assigned, contact an admin to change"
                          position="bottom"
                          disabled={!lockedByTeams}
                          className={lockedByTeams ? styles.lockedPillWrap : undefined}
                        >
                          <div className={styles.classPill}>
                            <EditableCarClass
                              registrationId={reg.id}
                              currentCarClassId={reg.carClassId}
                              currentCarClassShortName={reg.carClass.shortName}
                              carClasses={reg.race.event.carClasses}
                              readOnly={readOnly}
                              showLabel={false}
                              variant="table"
                            />
                          </div>
                        </Tooltip>
                      </td>
                      <td className={styles.td} data-label="Team">
                        <span
                          className={styles.teamPill}
                          title={
                            verifiedResult?.teamSwapped
                              ? 'Verified iRacing team from official race result'
                              : undefined
                          }
                        >
                          {displayedTeamName}
                        </span>
                      </td>
                      {showTrailingColumn && (
                        <td
                          className={styles.td}
                          data-label={
                            activeFilter === 'completed' || !canEdit ? 'Result' : 'Actions'
                          }
                        >
                          <div className={styles.actionsGroup}>
                            {verifiedResult ? (
                              <>
                                <span className={styles.verifiedBadge}>
                                  <CheckCircle2 size={13} aria-hidden="true" />
                                  Verified Result
                                </span>
                                <a
                                  href={verifiedResult.iRacingResultUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={styles.iracingResultLink}
                                >
                                  iRacing Result
                                  <ExternalLink size={12} aria-hidden="true" />
                                </a>
                              </>
                            ) : raceCompleted ? (
                              <span className={styles.completedText}>Completed</span>
                            ) : canEdit ? (
                              <>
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
                              </>
                            ) : null}
                          </div>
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
    </div>
  )
}
