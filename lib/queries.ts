import type { Prisma } from '@/lib/generated/prisma/client'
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

export async function getEvent(eventId: string) {
  return await prisma.event.findFirst({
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
}
