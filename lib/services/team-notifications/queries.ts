import prisma from '@/lib/prisma'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { extractSnapshotTeamIds } from './roster-planner'
import type { RaceAssignmentData, RegistrationRow } from './types'

export const raceTeamThreadSelect = {
  id: true,
  teamId: true,
  carClassId: true,
  discordThreadId: true,
  discordMainMessageId: true,
  iracePlanUrl: true,
  team: { select: { id: true, name: true, alias: true } },
  carClass: { select: { id: true, name: true, shortName: true, alias: true } },
} as const

export const eventThreadRaceSelect = {
  id: true,
  startTime: true,
  raceTeams: {
    select: raceTeamThreadSelect,
  },
  registrations: {
    select: {
      id: true,
      teamId: true,
      team: { select: { id: true, name: true, alias: true } },
      carClass: { select: { name: true, shortName: true, alias: true } },
      user: {
        select: {
          name: true,
          accounts: {
            where: { provider: 'discord' as const },
            select: { providerAccountId: true },
          },
          racerStats: { select: { categoryId: true, category: true, irating: true } },
        },
      },
      manualDriver: { select: { name: true, irating: true } },
    },
  },
} as const

export const eventWithRacesRefreshSelect = {
  id: true,
  name: true,
  startTime: true,
  endTime: true,
  track: true,
  trackConfig: true,
  durationMins: true,
  tempValue: true,
  precipChance: true,
  sportingRuleset: true,
  discordTeamsThreadId: true,
  discordMainMessageId: true,
  discordTeamThreads: true,
  carClasses: { select: { name: true, shortName: true, alias: true } },
  customCarClasses: true,
  races: {
    orderBy: { startTime: 'asc' as const },
    select: {
      ...eventThreadRaceSelect,
      discordTeamsSnapshot: true,
    },
  },
} as const

/**
 * Loads all necessary data from the database for team assignment notifications.
 * Kept outside 'use server' files so it is never exposed as a public Server Action.
 */
export async function loadRaceAssignmentData(raceId: string): Promise<RaceAssignmentData> {
  const registrationInclude = {
    team: { select: { name: true, alias: true, id: true } },
    carClass: { select: { id: true, name: true, shortName: true, alias: true } },
    user: {
      select: {
        name: true,
        accounts: {
          where: { provider: 'discord' as const },
          select: { providerAccountId: true },
        },
        racerStats: { select: { categoryId: true, category: true, irating: true } },
      },
    },
    manualDriver: { select: { name: true, irating: true } },
  }

  // Load race with event data and canonical RaceTeam slots
  const raceWithEvent = await prisma.race.findUnique({
    where: { id: raceId },
    select: {
      id: true,
      startTime: true,
      teamsAssigned: true,
      discordTeamsSnapshot: true,
      raceTeams: {
        select: raceTeamThreadSelect,
      },
      event: {
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          durationMins: true,
          tempValue: true,
          precipChance: true,
          sportingRuleset: true,
          discordTeamsThreadId: true,
          discordMainMessageId: true,
          discordTeamThreads: true,
          carClasses: { select: { name: true, shortName: true, alias: true } },
          customCarClasses: true,
        },
      },
    },
  })

  if (!raceWithEvent?.event) {
    throw new Error('Race not found')
  }

  const existingTeamThreadIds = Object.keys(
    resolveRaceTeamThreads(raceWithEvent.raceTeams, raceWithEvent.event.discordTeamThreads, raceId)
  )
  const raceTeamIds = (raceWithEvent.raceTeams ?? []).map((rt) => rt.teamId)
  const snapshotTeamIds = extractSnapshotTeamIds(raceWithEvent.discordTeamsSnapshot)
  const referencedTeamIds = Array.from(
    new Set([...existingTeamThreadIds, ...raceTeamIds, ...snapshotTeamIds])
  )

  // Load data in parallel after getting the base race information
  const [currentRegistrations, allTeams, siblingRaces] = await Promise.all([
    // Load all registrations for the current race, including unassigned drivers
    prisma.registration.findMany({
      where: { raceId },
      include: registrationInclude,
    }),

    // Load teams used in this race plus any teams previously linked via RaceTeam, threads, or snapshot
    prisma.team.findMany({
      where:
        referencedTeamIds.length > 0
          ? {
              OR: [{ registrations: { some: { raceId } } }, { id: { in: referencedTeamIds } }],
            }
          : {
              registrations: {
                some: {
                  raceId: raceId,
                },
              },
            },
      select: { id: true, name: true, alias: true },
    }),

    // Load all sibling races so unassigned ones show as empty timeslots in the event thread
    prisma.race.findMany({
      where: {
        eventId: raceWithEvent.event.id,
        id: { not: raceId },
      },
      select: {
        id: true,
        startTime: true,
        teamsAssigned: true,
        raceTeams: {
          select: raceTeamThreadSelect,
        },
      },
      orderBy: { startTime: 'asc' },
    }),
  ])

  // Load registrations for sibling races that have teams assigned
  const assignedSiblingIds = siblingRaces
    .filter((race) => race.teamsAssigned)
    .map((race) => race.id)
  let siblingRegistrations: RegistrationRow[] = []
  if (assignedSiblingIds.length > 0) {
    siblingRegistrations = await prisma.registration.findMany({
      where: { raceId: { in: assignedSiblingIds } },
      include: registrationInclude,
    })
  }

  const siblingRaceRegistrations = siblingRaces
    .filter((sibling) => sibling.teamsAssigned)
    .map((sibling) => ({
      raceId: sibling.id,
      registrations: siblingRegistrations.filter((r) => r.raceId === sibling.id),
      raceTeams: sibling.raceTeams,
    }))

  return {
    raceWithEvent,
    registrations: currentRegistrations,
    allTeams,
    siblingRaces,
    siblingRaceRegistrations,
  }
}
