import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { buildCarClassAliasLookup } from '@/lib/car-class-utils'
import { getClubName } from '@/lib/config'
import { getRollingCutoffDate, type HallOfFameParticipationInput } from '@/lib/hall-of-fame-utils'
import {
  buildHomeOpenSignups,
  buildHomePinnedEvents,
  buildHomeRecentHonors,
  buildHomeScheduleItems,
  resolveViewerHallOfFameStanding,
  selectNextUpRegistration,
  type HomeRecentHonorInput,
} from '@/lib/home-page-utils'
import prisma from '@/lib/prisma'
import { getDentistryAward, getPodiumTier } from '@/lib/trophy-utils'
import HomePageView from './HomePageView'

export const metadata: Metadata = {
  title: 'Pit Wall',
  description:
    'Your upcoming races, personal schedule, open community signups, and latest team honors.',
}

const MAX_HONOR_CANDIDATES = 500
const RECENT_HONORS_LIMIT = 3

export default async function HomePage() {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const userId = session.user.id
  const viewerCustomerId = session.user.iracingCustomerId ?? null
  const discordGuildId = process.env.DISCORD_GUILD_ID ?? null
  const now = new Date()
  const rollingCutoff = getRollingCutoffDate('1y', now)

  const [
    requestHeaders,
    viewerRegistrations,
    upcomingEvents,
    pinnedEventsRaw,
    honorCandidates,
    rollingParticipations,
    aliasedCarClasses,
  ] = await Promise.all([
    headers(),
    prisma.registration.findMany({
      where: {
        userId,
        race: {
          endTime: { gt: now },
        },
      },
      orderBy: {
        race: {
          startTime: 'asc',
        },
      },
      select: {
        id: true,
        raceId: true,
        teamId: true,
        carClass: {
          select: {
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
        raceTeam: {
          select: {
            id: true,
            teamId: true,
            discordThreadId: true,
            iracePlanUrl: true,
            registrations: {
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    iracingName: true,
                    image: true,
                  },
                },
                manualDriver: {
                  select: {
                    id: true,
                    name: true,
                    image: true,
                  },
                },
              },
            },
          },
        },
        race: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                durationMins: true,
                sportingRuleset: true,
                discordTeamThreads: true,
              },
            },
          },
        },
      },
    }),
    prisma.event.findMany({
      where: {
        endTime: { gt: now },
      },
      orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
      take: 12,
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        durationMins: true,
        sportingRuleset: true,
        races: {
          where: {
            endTime: { gt: now },
          },
          orderBy: {
            startTime: 'asc',
          },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            registrations: {
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
              },
            },
          },
        },
      },
    }),
    prisma.event.findMany({
      where: {
        pinnedAt: { not: null },
        endTime: { gt: now },
      },
      orderBy: [{ startTime: 'asc' }, { pinnedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        pinnedAt: true,
        pinNote: true,
        sportingRuleset: true,
        races: {
          where: {
            endTime: { gt: now },
          },
          orderBy: {
            startTime: 'asc',
          },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            registrations: {
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
              },
            },
          },
        },
      },
    }),
    // Step 1: Lightweight scalar eligibility scan so non-trophy races never silently truncate recent honors.
    prisma.raceResult.findMany({
      where: {
        countsForParticipation: true,
        isDisqualified: false,
        isFinished: true,
        OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
      },
      orderBy: [{ startTime: 'desc' }, { subsessionId: 'desc' }, { id: 'asc' }],
      take: MAX_HONOR_CANDIDATES,
      select: {
        id: true,
        isFinished: true,
        isDisqualified: true,
        finishPositionInClass: true,
        incidents: true,
        raceDurationMins: true,
      },
    }),
    // Rolling 1y HoF rank/count depends solely on distinct subsessionId per userId (no User/RacerStats joins).
    prisma.raceResultDriver.findMany({
      where: {
        userId: { not: null },
        raceResult: {
          countsForParticipation: true,
          startTime: { gte: rollingCutoff },
        },
      },
      select: {
        userId: true,
        raceResultId: true,
        raceResult: {
          select: {
            subsessionId: true,
            startTime: true,
          },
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

  const userAgent = requestHeaders.get('user-agent') ?? ''

  const topHonorIds = honorCandidates
    .filter((row) => Boolean(getPodiumTier(row) || getDentistryAward(row)))
    .slice(0, RECENT_HONORS_LIMIT)
    .map((row) => row.id)

  // Step 2: Hydrate only the top 3 trophy-eligible results with narrow non-PII fields (no drivers.user join).
  const hydratedHonors =
    topHonorIds.length > 0
      ? await prisma.raceResult.findMany({
          where: { id: { in: topHonorIds } },
          select: {
            id: true,
            subsessionId: true,
            eventId: true,
            eventName: true,
            seriesName: true,
            teamName: true,
            trackName: true,
            trackConfig: true,
            carClassName: true,
            carClass: {
              select: {
                name: true,
                shortName: true,
                alias: true,
              },
            },
            startTime: true,
            raceDurationMins: true,
            finishPositionInClass: true,
            carsInClass: true,
            strengthOfField: true,
            incidents: true,
            isFinished: true,
            isDisqualified: true,
            drivers: {
              select: {
                userId: true,
                custId: true,
              },
            },
          },
        })
      : []

  const honorsById = new Map(hydratedHonors.map((row) => [row.id, row]))
  const orderedHonors: HomeRecentHonorInput[] = topHonorIds
    .map((id) => honorsById.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
  const carClassAliasLookup = buildCarClassAliasLookup(aliasedCarClasses ?? [])

  const nextUp = selectNextUpRegistration(viewerRegistrations, {
    viewerUserId: userId,
    discordGuildId,
    userAgent,
    now,
  })

  const scheduleItems = buildHomeScheduleItems(viewerRegistrations, {
    now,
    limit: 3,
  })

  const openSignups = buildHomeOpenSignups(upcomingEvents, {
    viewerUserId: userId,
    now,
    limit: 4,
  })

  const pinnedEvents = buildHomePinnedEvents(pinnedEventsRaw, {
    viewerUserId: userId,
    now,
  })

  const recentHonors = buildHomeRecentHonors(orderedHonors, {
    viewerUserId: userId,
    viewerCustomerId,
    limit: RECENT_HONORS_LIMIT,
    carClassAliasLookup,
  })

  const participations: HallOfFameParticipationInput[] = rollingParticipations
    .filter((row): row is typeof row & { userId: string } => Boolean(row.userId))
    .map((row) => ({
      userId: row.userId,
      raceResultId: row.raceResultId,
      subsessionId: row.raceResult.subsessionId,
      startTime: row.raceResult.startTime,
      user: {
        id: row.userId,
        name: null,
        image: null,
      },
    }))

  const hofStanding = resolveViewerHallOfFameStanding(participations, userId, now)

  return (
    <HomePageView
      userId={userId}
      userName={session.user.name ?? null}
      clubName={getClubName()}
      pinnedEvents={pinnedEvents}
      nextUp={nextUp}
      scheduleItems={scheduleItems}
      openSignups={openSignups}
      recentHonors={recentHonors}
      hofStanding={hofStanding}
    />
  )
}
