import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import EventFilters from '../components/EventFilters'
import LastSyncStatus from '@/components/LastSyncStatus'
import TimeZoneSelector from '@/components/TimeZoneSelector'
import EventsClient from '../components/EventsClient'
import type { Prisma } from '@/lib/generated/prisma/client'
import { getLicenseLevelFromName, getLicenseForGroup, isLicenseEligible } from '@/lib/utils'
import { E2E_IRACEPLAN_SYNC_COOKIE, isIRacePlanSyncEnabledForRequest } from '@/lib/config'
import { isValidRouteId } from '@/lib/validation'
import {
  EVENT_RACE_RESULT_SELECT,
  attachLegacyRaceResultCarClassAliases,
  getEvent,
} from '@/lib/queries'
import {
  DEFAULT_TIMEZONE,
  TIMEZONE_COOKIE_NAME,
  getDayBoundsInTimeZone,
  getWeekStartInTimeZone,
  parseTimeZoneCookie,
} from '@/lib/timezone-utils'

import styles from './events.module.css'
import { getIracingSeasonInfo } from '@/lib/season-utils'
import { DEFAULT_EVENT_SORT, parseEventSort, sortWeekGroups } from '@/lib/event-sort'
import {
  deduplicateCarClassNames,
  getCarClassDisplayName,
  resolveCarClassFilterSelection,
} from '@/lib/car-class-utils'
import { filterAndSortActivePinnedEvents } from '@/lib/pinned-events'
import {
  computeEventHorizonCutoff,
  DEFAULT_EVENT_HORIZON_DAYS,
  EVENT_HORIZON_STEP_DAYS,
  MAX_EVENT_HORIZON_DAYS,
  parseEventHorizonParam,
  resolveEventHorizonAnchor,
  type EventHorizonState,
} from '@/lib/event-horizon'

type RawSearchParam = string | string[] | undefined

function firstParam(value: RawSearchParam): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function joinParam(value: RawSearchParam): string | undefined {
  if (Array.isArray(value)) return value.join(',')
  return value
}

interface PageProps {
  searchParams: Promise<{
    registrations?: RawSearchParam
    carClass?: RawSearchParam
    racer?: RawSearchParam
    from?: RawSearchParam
    to?: RawSearchParam
    name?: RawSearchParam
    eligible?: RawSearchParam
    sort?: RawSearchParam
    days?: RawSearchParam
    eventId?: RawSearchParam
  }>
}

interface WeekGroup {
  weekStart: Date
  weekEnd: Date
  weekNumber: number
  seasonYear?: number
  seasonQuarter?: number
  official?: boolean
  events: EventWithRaces[]
  meta: {
    events: number
    tracks: Set<string>
    classes: Set<string>
  }
}

const EVENT_LIST_INCLUDE = {
  carClasses: true,
  raceResults: {
    where: { countsForParticipation: true },
    select: EVENT_RACE_RESULT_SELECT,
    orderBy: [{ finishPositionInClass: 'asc' as const }, { startTime: 'desc' as const }],
  },
  races: {
    include: {
      raceTeams: {
        include: {
          team: true,
          carClass: true,
        },
      },
      registrations: {
        include: {
          user: {
            select: {
              id: true,
              name: true,
              image: true,
              iracingCustomerId: true,
              racerStats: true,
            },
          },
          carClass: true,
          team: true,
          manualDriver: true,
        },
      },
    },
    orderBy: {
      startTime: 'asc' as const,
    },
  },
} satisfies Prisma.EventInclude

type EventWithRaces = Prisma.EventGetPayload<{
  include: typeof EVENT_LIST_INCLUDE
}>

export default async function EventsPage({ searchParams }: PageProps) {
  const session = await auth()
  if (!session) redirect('/login')

  const rawParams = await searchParams
  const activeSort = parseEventSort(firstParam(rawParams.sort))
  const horizonSelection = parseEventHorizonParam(firstParam(rawParams.days))
  const params = {
    registrations: firstParam(rawParams.registrations),
    carClass: firstParam(rawParams.carClass),
    racer: joinParam(rawParams.racer),
    from: firstParam(rawParams.from),
    to: firstParam(rawParams.to),
    name: firstParam(rawParams.name),
    eligible: firstParam(rawParams.eligible),
    sort: activeSort === DEFAULT_EVENT_SORT ? undefined : activeSort,
    eventId: firstParam(rawParams.eventId),
  }

  const userProfilePromise = prisma.user.findUnique({
    where: { id: session.user.id },
    include: { racerStats: true },
  })

  const userLicenseLevelPromise = userProfilePromise
    .then((user) => user?.racerStats?.find((s) => s.categoryId === 5) ?? user?.racerStats?.[0])
    .then((stats) => getLicenseLevelFromName(stats?.groupName))

  const userIsOnIracingTeamPromise = userProfilePromise.then(async (user) => {
    if (!user?.iracingCustomerId) return false

    const teamMembership = await prisma.teamMember.findUnique({
      where: { custId: user.iracingCustomerId },
      select: { id: true },
    })

    return !!teamMembership
  })

  // Fetch unique racers (users who have signed up)
  const racersPromise = prisma.user.findMany({
    where: {
      registrations: {
        some: {},
      },
    },
    select: {
      id: true,
      name: true,
    },
    orderBy: {
      name: 'asc',
    },
  })

  const teamsPromise = prisma.team
    .findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        teamMembers: {
          select: { custId: true },
        },
      },
    })
    .then((teams) =>
      teams.map((team) => ({
        id: team.id,
        name: team.alias || team.name,
        iracingTeamId: team.iracingTeamId,
        memberCount: team.teamMembers.length,
        memberCustomerIds: team.teamMembers.map((member) => member.custId),
      }))
    )

  // Build Prisma filter object (similar to dashboard)
  const where: Prisma.EventWhereInput = {}

  if (params.registrations === 'any') {
    where.races = { some: { registrations: { some: {} } } }
  } else if (params.registrations === 'none') {
    where.races = { every: { registrations: { none: {} } } }
  } else if (params.registrations === 'mine' && session.user?.id) {
    where.races = {
      some: {
        registrations: {
          some: {
            userId: session.user.id,
          },
        },
      },
    }
  }

  if (params.racer) {
    const racerIds = Array.from(
      new Set(
        params.racer
          .split(',')
          .map((id) => id.trim())
          .filter(isValidRouteId)
      )
    ).slice(0, 20)

    if (racerIds.length > 0) {
      where.AND = racerIds.map((id) => ({
        races: {
          some: {
            registrations: {
              some: {
                userId: id,
              },
            },
          },
        },
      }))
    }
  }

  // Time filtering (anchored in the viewer's selected timezone cookie, falling back to UTC)
  const cookieStore = await cookies()
  const viewerTimeZone =
    parseTimeZoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value) ?? DEFAULT_TIMEZONE
  const now = new Date()
  const startTimeFilter: Prisma.DateTimeFilter = {}

  if (params.from) {
    const dayBounds = getDayBoundsInTimeZone(params.from, viewerTimeZone)
    if (dayBounds) {
      startTimeFilter.gte = dayBounds.startOfDay
    } else {
      const d = new Date(params.from)
      if (!isNaN(d.getTime())) startTimeFilter.gte = d
    }
  } else {
    startTimeFilter.gte = getWeekStartInTimeZone(now, viewerTimeZone)
  }

  if (params.to) {
    const dayBounds = getDayBoundsInTimeZone(params.to, viewerTimeZone)
    if (dayBounds) {
      startTimeFilter.lte = dayBounds.endOfDay
    } else {
      const d = new Date(params.to)
      if (!isNaN(d.getTime())) startTimeFilter.lte = d
    }
  }

  where.startTime = startTimeFilter

  if (params.name) {
    const searchName = params.name.trim().slice(0, 200)
    if (searchName.length > 0) {
      where.OR = [
        { name: { contains: searchName, mode: 'insensitive' } },
        { track: { contains: searchName, mode: 'insensitive' } },
        {
          carClasses: {
            some: {
              OR: [
                { alias: { contains: searchName, mode: 'insensitive' } },
                { shortName: { contains: searchName, mode: 'insensitive' } },
                { name: { contains: searchName, mode: 'insensitive' } },
              ],
            },
          },
        },
      ]
    }
  }

  // Fetch unique car classes for the filter dropdown based on current filters
  const carClassesPromise = prisma.carClass.findMany({
    where: {
      events: {
        some: where,
      },
    },
    orderBy: { shortName: 'asc' },
  })

  // Finally add car class filter to events query (expanding combined aliases to all matching IDs)
  let resolvedCarClassParam = params.carClass
  if (params.carClass) {
    const availableClasses = await carClassesPromise
    let selection = resolveCarClassFilterSelection(availableClasses, params.carClass)
    if (
      selection.carClassIds.length === 0 &&
      isValidRouteId(params.carClass) &&
      typeof prisma.carClass?.findUnique === 'function'
    ) {
      const dbClass = await prisma.carClass.findUnique({
        where: { id: params.carClass },
        select: { name: true, shortName: true, alias: true },
      })
      if (dbClass) {
        const displayName = getCarClassDisplayName(dbClass)
        if (displayName) {
          selection = resolveCarClassFilterSelection(availableClasses, displayName)
        }
      }
    }

    if (selection.carClassIds.length > 1) {
      where.carClasses = {
        some: {
          id: { in: selection.carClassIds },
        },
      }
      resolvedCarClassParam = selection.selectedValue
    } else if (selection.carClassIds.length === 1) {
      where.carClasses = {
        some: {
          id: selection.carClassIds[0],
        },
      }
      resolvedCarClassParam = selection.selectedValue
    } else if (isValidRouteId(params.carClass)) {
      where.carClasses = {
        some: {
          id: params.carClass,
        },
      }
    } else {
      where.carClasses = {
        some: {
          OR: [
            { alias: { equals: params.carClass, mode: 'insensitive' } },
            { shortName: { equals: params.carClass, mode: 'insensitive' } },
            { name: { equals: params.carClass, mode: 'insensitive' } },
          ],
        },
      }
    }
  }

  const hasExplicitToDate = startTimeFilter.lte instanceof Date
  const isHorizonActive = !hasExplicitToDate && horizonSelection.mode === 'days'
  const horizonAnchor = resolveEventHorizonAnchor(
    now,
    startTimeFilter.gte instanceof Date ? startTimeFilter.gte : undefined
  )
  const horizonCutoff =
    isHorizonActive && horizonSelection.mode === 'days'
      ? computeEventHorizonCutoff(horizonAnchor, horizonSelection.days)
      : null
  const nextHorizonDays =
    isHorizonActive && horizonSelection.mode === 'days'
      ? Math.min(MAX_EVENT_HORIZON_DAYS, horizonSelection.days + EVENT_HORIZON_STEP_DAYS)
      : null
  const nextHorizonCutoff =
    isHorizonActive &&
    horizonSelection.mode === 'days' &&
    nextHorizonDays !== null &&
    nextHorizonDays > horizonSelection.days
      ? computeEventHorizonCutoff(horizonAnchor, nextHorizonDays)
      : null

  const listWhere: Prisma.EventWhereInput =
    isHorizonActive && horizonCutoff
      ? {
          ...where,
          startTime: {
            ...startTimeFilter,
            lte: horizonCutoff,
          },
        }
      : where

  const [filteredEventsRaw, pinnedEventsRaw, beyondHorizonRaw] = await Promise.all([
    prisma.event.findMany({
      where: listWhere,
      include: EVENT_LIST_INCLUDE,
      orderBy: {
        startTime: 'asc',
      },
    }),
    prisma.event.findMany({
      where: {
        pinnedAt: { not: null },
        endTime: { gt: now },
      },
      include: EVENT_LIST_INCLUDE,
      orderBy: [{ startTime: 'asc' }, { pinnedAt: 'asc' }, { id: 'asc' }],
    }),
    isHorizonActive && horizonCutoff
      ? prisma.event.findMany({
          where: {
            ...where,
            startTime: {
              ...startTimeFilter,
              gt: horizonCutoff,
            },
          },
          select: {
            id: true,
            startTime: true,
            licenseGroup: true,
          },
        })
      : Promise.resolve([] as Array<{ id: string; startTime: Date; licenseGroup: number | null }>),
  ])

  let events: EventWithRaces[] = filteredEventsRaw
  let beyondHorizonRows = beyondHorizonRaw

  // Apply eligible filter if requested
  if (params.eligible === 'true') {
    const userLicenseLevel = await userLicenseLevelPromise
    events = events.filter((event) => {
      const license = getLicenseForGroup(event.licenseGroup)
      return isLicenseEligible(userLicenseLevel, license)
    })
    beyondHorizonRows = beyondHorizonRows.filter((row) => {
      const license = getLicenseForGroup(row.licenseGroup)
      return isLicenseEligible(userLicenseLevel, license)
    })
  }

  const hiddenEventCount = beyondHorizonRows.length
  const nextChunkCount =
    isHorizonActive && nextHorizonCutoff !== null
      ? beyondHorizonRows.filter((row) => row.startTime <= nextHorizonCutoff).length
      : 0

  const horizon: EventHorizonState = {
    mode: !hasExplicitToDate ? horizonSelection.mode : 'custom',
    days: !hasExplicitToDate && horizonSelection.mode === 'days' ? horizonSelection.days : null,
    nextDays:
      isHorizonActive &&
      horizonSelection.mode === 'days' &&
      nextHorizonDays !== null &&
      nextHorizonDays > horizonSelection.days
        ? nextHorizonDays
        : null,
    nextChunkCount,
    hiddenEventCount,
    isExpanded:
      !hasExplicitToDate &&
      (horizonSelection.mode === 'all' ||
        (horizonSelection.mode === 'days' && horizonSelection.days > DEFAULT_EVENT_HORIZON_DAYS)),
  }

  const [enrichedEvents, enrichedPinnedEvents] = await Promise.all([
    attachLegacyRaceResultCarClassAliases(events),
    attachLegacyRaceResultCarClassAliases(pinnedEventsRaw),
  ])
  events = enrichedEvents
  const pinnedEvents: EventWithRaces[] = filterAndSortActivePinnedEvents(enrichedPinnedEvents, now)

  // Group events by Season Info
  // We use a Map to group by a unique key (S{Year}Q{Quarter}W{Week})
  // But we want to preserve the order based on time.
  const weekMap = new Map<string, WeekGroup>()

  events.forEach((event) => {
    const seasonInfo = getIracingSeasonInfo(event.startTime)

    const weekKey = `S${seasonInfo.seasonYear}-Q${seasonInfo.seasonQuarter}-W${seasonInfo.raceWeek}`

    if (!weekMap.has(weekKey)) {
      weekMap.set(weekKey, {
        weekStart: seasonInfo.weekStart,
        weekEnd: seasonInfo.weekEnd,
        weekNumber: seasonInfo.raceWeek,
        seasonYear: seasonInfo.seasonYear,
        seasonQuarter: seasonInfo.seasonQuarter,
        official: true, // Calculated weeks are "official" in terms of schedule
        events: [],
        meta: {
          events: 0,
          tracks: new Set(),
          classes: new Set(),
        },
      })
    }

    const week = weekMap.get(weekKey)!
    week.events.push(event)
    week.meta.events++
    week.meta.tracks.add(event.track)
  })

  const weeks = sortWeekGroups(Array.from(weekMap.values()), activeSort)

  // Serialize weeks data for client component (convert Sets to arrays)
  const serializedWeeks = weeks.map((week) => ({
    ...week,
    meta: {
      events: week.meta.events,
      tracks: Array.from(week.meta.tracks),
      classes: deduplicateCarClassNames(week.events.flatMap((event) => event.carClasses)),
    },
  }))

  // Find the selected event from search params
  const selectedEventPromise = params.eventId
    ? events.find((event) => event.id === params.eventId) ||
      pinnedEvents.find((event) => event.id === params.eventId) ||
      getEvent(params.eventId)
    : Promise.resolve(null)

  const userRegisteredRacesPromise = session.user?.id
    ? prisma.registration
        .findMany({
          where: {
            userId: session.user.id,
            race: {
              endTime: {
                gt: now,
              },
            },
          },
          select: {
            raceId: true,
            race: {
              select: {
                startTime: true,
                endTime: true,
                eventId: true,
                event: {
                  select: {
                    name: true,
                    track: true,
                  },
                },
              },
            },
          },
          orderBy: {
            race: {
              startTime: 'asc',
            },
          },
        })
        .then((registrations) =>
          registrations.map((reg) => ({
            raceId: reg.raceId,
            eventId: reg.race.eventId,
            eventName: reg.race.event.name,
            track: reg.race.event.track,
            startTime: reg.race.startTime.toISOString(),
            endTime: reg.race.endTime.toISOString(),
          }))
        )
    : Promise.resolve([])

  const syncedCarClassesPromise =
    session.user.role === 'ADMIN'
      ? prisma.carClass.findMany({
          where: { externalId: { gte: 0 } },
          select: { id: true, name: true, shortName: true, alias: true, externalId: true },
          orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
        })
      : Promise.resolve([])

  const [
    carClasses,
    racers,
    userLicenseLevel,
    userIsOnIracingTeam,
    teams,
    selectedEvent,
    syncedCarClasses,
    userRegisteredRaces,
  ] = await Promise.all([
    carClassesPromise,
    racersPromise,
    userLicenseLevelPromise,
    userIsOnIracingTeamPromise,
    teamsPromise,
    selectedEventPromise,
    syncedCarClassesPromise,
    userRegisteredRacesPromise,
  ])

  const filterParams = {
    ...params,
    carClass: resolvedCarClassParam,
  }

  const iracePlanAutoSyncEnabled = isIRacePlanSyncEnabledForRequest(
    cookieStore.get(E2E_IRACEPLAN_SYNC_COOKIE)?.value
  )

  return (
    <main className={styles.main}>
      <div className={styles.topRow}>
        <div className={styles.titleGroup}>
          <h1>Upcoming Events</h1>
          <LastSyncStatus />
        </div>
        <TimeZoneSelector />
      </div>

      <EventFilters carClasses={carClasses} racers={racers} currentFilters={filterParams} />

      <EventsClient
        weeks={serializedWeeks}
        pinnedEvents={pinnedEvents}
        sort={activeSort}
        horizon={horizon}
        isAdmin={session.user.role === 'ADMIN'}
        userId={session.user.id}
        userLicenseLevel={userLicenseLevel}
        isOnIracingTeam={userIsOnIracingTeam}
        teams={teams}
        discordGuildId={process.env.DISCORD_GUILD_ID}
        selectedEvent={selectedEvent}
        availableCarClasses={syncedCarClasses}
        userRegisteredRaces={userRegisteredRaces}
        iracePlanAutoSyncEnabled={iracePlanAutoSyncEnabled}
      />
    </main>
  )
}
