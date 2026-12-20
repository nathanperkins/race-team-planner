import type { CarClassDisplayPayload, TeamLabelPayload } from '@/lib/prisma-selects'

type CarClassLabel = Pick<CarClassDisplayPayload, 'name'> &
  Partial<Pick<CarClassDisplayPayload, 'shortName' | 'alias'>>

type TeamLabelInput = Pick<TeamLabelPayload, 'id' | 'name'> &
  Partial<Pick<TeamLabelPayload, 'alias'>>

export interface RaceWithTeamsRegistrationInput {
  id: string
  teamId?: string | null
  team?: TeamLabelInput | null
  carClass: CarClassLabel
  user?: {
    name?: string | null
    image?: string | null
    accounts?: Array<{ provider: string; providerAccountId: string }>
  } | null
  manualDriver?: { name?: string | null } | null
}

export interface RaceWithTeamsRaceTeamInput {
  id: string
  teamId: string
  carClassId?: string
  discordThreadId?: string | null
  iracePlanUrl?: string | null
  team: TeamLabelInput
  carClass: CarClassLabel
}

export interface RaceWithTeamsInput {
  id: string
  startTime: Date
  raceTeams?: RaceWithTeamsRaceTeamInput[]
  registrations: RaceWithTeamsRegistrationInput[]
  event: {
    id: string
    name: string
    track?: string | null
    trackConfig?: string | null
    tempValue?: number | null
    precipChance?: number | null
    sportingRuleset?: string | null
    carClasses: CarClassLabel[]
    customCarClasses: string[]
  }
}

export interface RaceTeamSummary {
  id: string
  name: string
  alias: string | null
  iracePlanUrl?: string | null
  carClass: CarClassLabel | null
  registrations: Array<{
    id: string
    user: {
      name: string | null
      image: string | null
      accounts: Array<{ provider: string; providerAccountId: string }>
    } | null
    manualDriver: { name: string } | null
  }>
}

export interface RaceWithTeamsOutput {
  id: string
  startTime: Date
  event: {
    id: string
    name: string
    track: string | null
    trackConfig: string | null
    tempValue: number | null
    precipChance: number | null
    sportingRuleset?: string | null
    carClasses: CarClassLabel[]
    customCarClasses: string[]
  }
  teams: RaceTeamSummary[]
}

/**
 * Groups registrations under canonical `RaceTeam` slots so team car classes remain
 * authoritative and empty team slots retain their class.
 */
export function racesWithTeams(races: RaceWithTeamsInput[]): RaceWithTeamsOutput[] {
  return races.map((race) => {
    // Seed from canonical RaceTeam slots first so carClass is always authoritative
    // and empty team slots (e.g. after the last driver drops) retain their class.
    const teamMap = new Map<string, RaceTeamSummary>()
    for (const raceTeam of race.raceTeams ?? []) {
      teamMap.set(raceTeam.teamId, {
        id: raceTeam.team.id,
        name: raceTeam.team.name,
        alias: raceTeam.team.alias ?? null,
        ...(raceTeam.iracePlanUrl !== undefined ? { iracePlanUrl: raceTeam.iracePlanUrl } : {}),
        carClass: raceTeam.carClass,
        registrations: [],
      })
    }

    race.registrations.forEach((reg) => {
      if (reg.team && reg.teamId) {
        let teamEntry = teamMap.get(reg.teamId)
        if (!teamEntry) {
          teamEntry = {
            id: reg.team.id,
            name: reg.team.name,
            alias: reg.team.alias ?? null,
            carClass: reg.carClass,
            registrations: [],
          }
          teamMap.set(reg.teamId, teamEntry)
        }
        teamEntry.registrations.push({
          id: reg.id,
          user: reg.user
            ? {
                name: reg.user.name ?? null,
                image: reg.user.image ?? null,
                accounts: reg.user.accounts ?? [],
              }
            : null,
          manualDriver: reg.manualDriver ? { name: reg.manualDriver.name ?? 'Unknown' } : null,
        })
      }
    })

    return {
      id: race.id,
      startTime: race.startTime,
      event: {
        ...race.event,
        track: race.event.track ?? null,
        trackConfig: race.event.trackConfig ?? null,
        tempValue: race.event.tempValue ?? null,
        precipChance: race.event.precipChance ?? null,
      },
      teams: Array.from(teamMap.values()),
    }
  })
}
