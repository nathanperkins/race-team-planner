import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { isValidRouteId } from '@/lib/validation'
import DropRegistrationButton from '@/components/DropRegistrationButton'
import EditableCarClass from '@/components/EditableCarClass'
import EditableRaceTime from '@/components/EditableRaceTime'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import OverlapWarningBanner from '@/components/OverlapWarningBanner'
import Tooltip from '@/components/Tooltip'
import { findOverlappingRegistrations } from '@/lib/registration-utils'

import styles from './registrations.module.css'

interface Props {
  params: Promise<{ userId: string }>
  searchParams?: Promise<{ showCompleted?: string | string[]; filter?: string | string[] }>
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
  // - filter=completed: ONLY completed events (endTime <= now), most recent first
  // - filter=upcoming: ONLY upcoming events (endTime > now), soonest first
  // - showCompleted=true: ALL events (no endTime filter)
  // - default: upcoming + past week of completed (endTime >= oneWeekAgo)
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

  const registrations = await prisma.registration.findMany({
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
        startTime: activeFilter === 'completed' ? 'desc' : 'asc',
      },
    },
  })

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
        {subtitleText}
        <Link href={toggleHref} className={styles.toggleLink}>
          {toggleLabel}
        </Link>
      </div>

      <div className={styles.tableCard}>
        {registrations.length === 0 ? (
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
                  {(userId === session.user?.id || session.user?.role === 'ADMIN') && (
                    <th className={styles.th}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {registrations.map((reg) => {
                  const canEdit = userId === session.user?.id || isAdmin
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

                  return (
                    <tr key={reg.id} className={styles.tr}>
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
                        {reg.team ? (
                          <span className={styles.teamPill}>{reg.team.alias || reg.team.name}</span>
                        ) : (
                          <span className={styles.teamPill}>Team Unassigned</span>
                        )}
                      </td>
                      {(userId === session.user?.id || session.user?.role === 'ADMIN') && (
                        <td className={styles.td} data-label="Actions">
                          <div className={styles.actionsGroup}>
                            {raceCompleted ? (
                              <span className={styles.completedText}>Completed</span>
                            ) : (
                              <DropRegistrationButton
                                registrationId={reg.id}
                                isAssignedToTeam={!!reg.team}
                              />
                            )}
                            {!raceCompleted && (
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
                            )}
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
