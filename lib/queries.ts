import type { Prisma } from '@/lib/generated/prisma/client'
import { buildCarClassAliasLookup, normalizeCarClassLookupKey } from './car-class-utils'
import prisma from './prisma'

export const EVENT_RACE_RESULT_SELECT = {
  id: true,
  subsessionId: true,
  iracingTeamId: true,
  raceId: true,
  eventId: true,
  eventName: true,
  seriesName: true,
  trackName: true,
  trackConfig: true,
  carClassName: true,
  carClass: {
    select: {
      id: true,
      name: true,
      shortName: true,
      alias: true,
    },
  },
  teamName: true,
  startTime: true,
  raceDurationMins: true,
  finishPosition: true,
  finishPositionInClass: true,
  carsInClass: true,
  carsOverall: true,
  strengthOfField: true,
  lapsComplete: true,
  incidents: true,
  reasonOut: true,
  isDisqualified: true,
  isFinished: true,
  isOfficial: true,
  drivers: {
    select: {
      id: true,
      custId: true,
      displayName: true,
      lapsComplete: true,
      incidents: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
    orderBy: [{ lapsComplete: 'desc' as const }, { displayName: 'asc' as const }],
  },
} satisfies Prisma.RaceResultSelect

type LegacyRaceResultShape = {
  carClassName: string
  carClass: {
    id: string
    name: string
    shortName: string
    alias: string | null
  } | null
}

/**
 * Resolves configured aliases for legacy `RaceResult` rows where `carClassId` is `null`
 * by matching `carClassName` against aliased `CarClass` rows. Only queries the database
 * when at least one returned result has `carClass === null`.
 */
export async function attachLegacyRaceResultCarClassAliases<
  TEvent extends { raceResults?: LegacyRaceResultShape[] },
>(events: TEvent[]): Promise<TEvent[]> {
  const hasLegacyResult = events.some((event) =>
    event.raceResults?.some((rr) => rr.carClass === null)
  )
  if (!hasLegacyResult || typeof prisma.carClass?.findMany !== 'function') {
    return events
  }

  const aliasedClasses = await prisma.carClass.findMany({
    where: { alias: { not: null } },
    select: { id: true, name: true, shortName: true, alias: true },
  })
  if (aliasedClasses.length === 0) {
    return events
  }

  const aliasLookup = buildCarClassAliasLookup(aliasedClasses)
  if (aliasLookup.size === 0) {
    return events
  }

  return events.map((event) => {
    if (!event.raceResults?.some((rr) => rr.carClass === null)) {
      return event
    }
    return {
      ...event,
      raceResults: event.raceResults.map((rr) => {
        if (rr.carClass !== null) return rr
        const matched = aliasLookup.get(normalizeCarClassLookupKey(rr.carClassName))
        if (!matched) return rr
        return {
          ...rr,
          carClass: matched,
        }
      }),
    }
  })
}

export async function getEvent(eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId },
    include: {
      carClasses: true,
      raceResults: {
        where: { countsForParticipation: true },
        select: EVENT_RACE_RESULT_SELECT,
        orderBy: [{ finishPositionInClass: 'asc' as const }, { startTime: 'desc' as const }],
      },
      races: {
        orderBy: { startTime: 'asc' as const },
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
                  name: true,
                  id: true,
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
      },
    },
  })

  if (!event) return null
  const [enriched] = await attachLegacyRaceResultCarClassAliases([event])
  return enriched
}
