import { auth } from '@/lib/auth'
import { getClubName } from '@/lib/config'
import prisma from '@/lib/prisma'
import { notFound, redirect } from 'next/navigation'
import { isValidRouteId } from '@/lib/validation'
import { buildCarClassAliasLookup } from '@/lib/car-class-utils'
import {
  mergeAndCollapseRegistrations,
  parseRegistrationsSearchParams,
  type RegistrationsRawSearchParams,
} from '@/lib/registration-filters'
import RegistrationsClient from './RegistrationsClient'

import styles from './registrations.module.css'

interface Props {
  params: Promise<{ userId: string }>
  searchParams?: Promise<RegistrationsRawSearchParams>
}

export default async function UserRegistrationsPage({ params, searchParams }: Props) {
  const session = await auth()
  if (!session) redirect('/login')

  const { userId } = await params
  if (!isValidRouteId(userId)) {
    notFound()
  }

  const resolvedSearchParams = (await searchParams) || {}
  const initialFilters = parseRegistrationsSearchParams(resolvedSearchParams)
  const activeView = initialFilters.view

  const appBaseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const discordGuildId = process.env.DISCORD_GUILD_ID
  const canEdit = userId === session.user?.id || session.user?.role === 'ADMIN'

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

  const now = new Date()
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

  // Timeframe modes:
  // - filter=completed: ONLY completed events (endTime <= now) + stored iRacing results, newest first
  // - filter=upcoming: ONLY upcoming events (endTime > now), soonest first
  // - filter=all / legacy showCompleted=true: ALL events + stored iRacing results
  // - default (recent): upcoming + past week of completed & stored results (endTime/startTime >= oneWeekAgo)
  const whereClause =
    activeView === 'completed'
      ? {
          userId,
          race: {
            endTime: {
              lte: now,
            },
          },
        }
      : activeView === 'upcoming'
        ? {
            userId,
            race: {
              endTime: {
                gt: now,
              },
            },
          }
        : activeView === 'all'
          ? { userId }
          : {
              userId,
              race: {
                endTime: {
                  gte: oneWeekAgo,
                },
              },
            }

  const resultsWhere =
    activeView === 'completed' || activeView === 'all'
      ? { userId }
      : {
          userId,
          raceResult: {
            startTime: {
              gte: oneWeekAgo,
            },
          },
        }

  const sortOrder = activeView === 'completed' ? 'desc' : 'asc'

  const [registrations, rawParticipations, aliasedCarClasses] = await Promise.all([
    prisma.registration.findMany({
      where: whereClause,
      select: {
        id: true,
        raceId: true,
        teamId: true,
        resultOutcome: true,
        carClass: {
          select: {
            id: true,
            name: true,
            shortName: true,
            alias: true,
          },
        },
        team: {
          select: {
            id: true,
            name: true,
            alias: true,
          },
        },
        race: {
          select: {
            id: true,
            eventId: true,
            startTime: true,
            endTime: true,
            teamsAssigned: true,
            resultsSyncStatus: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                discordTeamsThreadId: true,
                durationMins: true,
                tempValue: true,
                tempUnits: true,
                relHumidity: true,
                carClasses: {
                  select: {
                    id: true,
                    name: true,
                    shortName: true,
                    alias: true,
                  },
                },
                races: {
                  select: {
                    id: true,
                    startTime: true,
                  },
                  orderBy: {
                    startTime: 'asc',
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        race: {
          startTime: sortOrder,
        },
      },
    }),
    activeView === 'upcoming'
      ? Promise.resolve([])
      : prisma.raceResultDriver.findMany({
          where: resultsWhere,
          select: {
            id: true,
            lapsComplete: true,
            incidents: true,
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
                countsForParticipation: true,
                qualificationReason: true,
                finishPositionInClass: true,
                carsInClass: true,
                team: {
                  select: {
                    name: true,
                    alias: true,
                  },
                },
                carClass: {
                  select: {
                    id: true,
                    shortName: true,
                    name: true,
                    alias: true,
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
    typeof prisma.carClass?.findMany === 'function'
      ? prisma.carClass.findMany({
          where: { alias: { not: null } },
          select: { name: true, shortName: true, alias: true },
        })
      : Promise.resolve([]),
  ])

  // In default Upcoming & Recent view, if a completed registration in the past week belongs
  // to a multi-race event whose other timeslot ran slightly earlier than oneWeekAgo, load those
  // event-linked results so backup timeslot collapsing remains accurate without leaking >7d standalone rows.
  let participations = rawParticipations
  if (activeView === 'recent') {
    const matchedEventIds = new Set(
      rawParticipations.map((p) => p.raceResult.eventId).filter((id): id is string => Boolean(id))
    )
    const missingMultiRaceEventIds = Array.from(
      new Set(
        registrations
          .filter(
            (reg) =>
              reg.race.endTime <= now &&
              reg.race.event.races.length > 1 &&
              !matchedEventIds.has(reg.race.eventId)
          )
          .map((reg) => reg.race.eventId)
      )
    )
    if (missingMultiRaceEventIds.length > 0) {
      const extraParticipations = await prisma.raceResultDriver.findMany({
        where: {
          userId,
          raceResult: {
            eventId: { in: missingMultiRaceEventIds },
          },
        },
        select: {
          id: true,
          lapsComplete: true,
          incidents: true,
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
              countsForParticipation: true,
              qualificationReason: true,
              finishPositionInClass: true,
              carsInClass: true,
              team: {
                select: {
                  name: true,
                  alias: true,
                },
              },
              carClass: {
                select: {
                  id: true,
                  shortName: true,
                  name: true,
                  alias: true,
                },
              },
            },
          },
        },
      })
      if (extraParticipations && extraParticipations.length > 0) {
        const seenIds = new Set(participations.map((p) => p.id))
        participations = [
          ...participations,
          ...extraParticipations.filter((p) => !seenIds.has(p.id)),
        ]
      }
    }
  }

  const carClassAliasLookup = buildCarClassAliasLookup(aliasedCarClasses ?? [])
  const { items: rawItems, collapsedBackupCount } = mergeAndCollapseRegistrations(
    registrations,
    participations,
    sortOrder,
    now,
    carClassAliasLookup
  )

  const items =
    activeView === 'recent'
      ? rawItems.filter(
          (item) => item.kind !== 'result-only' || item.sortTime.getTime() >= oneWeekAgo.getTime()
        )
      : rawItems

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

  const isOwnPage = userId === session.user?.id || user.name === session.user?.name

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {isOwnPage ? 'My Registrations' : `${user.name}'s Registrations`}
        </h1>
      </header>

      <RegistrationsClient
        userId={userId}
        userName={user.name ?? 'Driver'}
        canEdit={canEdit}
        appBaseUrl={appBaseUrl}
        discordGuildId={discordGuildId}
        clubName={getClubName()}
        initialFilters={initialFilters}
        items={items}
        collapsedBackupCount={collapsedBackupCount}
        upcomingRaceWindows={upcomingRaceWindows}
        nowIso={now.toISOString()}
      />
    </div>
  )
}
