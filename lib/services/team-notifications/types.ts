import type { Prisma } from '@/lib/generated/prisma/client'

export interface DroppedRegistrationSnapshot {
  id: string
  userId: string | null
  manualDriverId: string | null
  teamId: string | null
  teamName: string | null
  driverName: string
  carClassId?: string
  carClassName?: string
}

export type EventThreadRaceTeam = {
  id: string
  teamId: string
  carClassId?: string
  discordThreadId?: string | null
  discordMainMessageId?: string | null
  iracePlanUrl?: string | null
  team: { id: string; name: string; alias?: string | null }
  carClass: { id?: string; name: string; shortName?: string | null; alias?: string | null }
}

export type EventThreadRegistration = {
  id: string
  teamId?: string | null
  raceTeamId?: string | null
  carClassId?: string
  userId?: string | null
  manualDriverId?: string | null
  team: { id: string; name: string; alias?: string | null } | null
  carClass: { id?: string; name: string; shortName?: string | null; alias?: string | null }
  user: {
    name?: string | null
    accounts?: Array<{ provider?: string; providerAccountId: string }>
    racerStats?: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name?: string | null; irating?: number | null } | null
}

export type EventThreadRaceInput = {
  id: string
  startTime: Date
  registrations: EventThreadRegistration[]
  raceTeams?: EventThreadRaceTeam[]
}

export type TeamRecord = {
  id: string
  name: string
  alias: string | null
}

export type CarClassSummary = {
  name: string
  shortName?: string | null
  alias?: string | null
}

export type RegistrationRow = {
  id: string
  teamId: string | null
  raceTeamId?: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  raceId: string
  team: TeamRecord | null
  carClass: { id: string; name: string; shortName: string | null; alias?: string | null }
  user: {
    name: string | null
    accounts: Array<{ providerAccountId: string }>
    racerStats: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name: string; irating: number | null } | null
}

export type RaceAssignmentRegistration = {
  id: string
  teamId: string | null
  raceTeamId?: string | null
  carClassId: string
  userId: string | null
  manualDriverId: string | null
  team: TeamRecord | null
  carClass: { id: string; name: string; shortName: string | null; alias?: string | null }
  user: {
    name: string | null
    accounts: Array<{ providerAccountId: string }>
    racerStats: Array<{ categoryId: number; category: string; irating: number }>
  } | null
  manualDriver: { name: string; irating: number | null } | null
}

export type RaceAssignmentData = {
  raceWithEvent: {
    id: string
    startTime: Date
    teamsAssigned: boolean
    discordTeamsSnapshot: Prisma.JsonValue | null
    raceTeams?: EventThreadRaceTeam[]
    event: {
      id: string
      name: string
      track: string | null
      trackConfig: string | null
      durationMins?: number | null
      tempValue: number | null
      precipChance: number | null
      sportingRuleset?: string | null
      discordTeamsThreadId: string | null
      discordMainMessageId?: string | null
      discordTeamThreads: Prisma.JsonValue | null
      carClasses: CarClassSummary[]
      customCarClasses: string[]
    }
  }
  registrations: RaceAssignmentRegistration[]
  allTeams: TeamRecord[]
  siblingRaces: Array<{
    id: string
    startTime: Date
    teamsAssigned: boolean
    raceTeams?: EventThreadRaceTeam[]
  }>
  siblingRaceRegistrations: Array<{
    raceId: string
    registrations: RaceAssignmentRegistration[]
    raceTeams?: EventThreadRaceTeam[]
  }>
}

export interface DroppedMergeDiscordThread {
  kind: 'event' | 'team'
  droppedThreadId: string
  keptThreadId: string
  raceId?: string
  teamId?: string
}

export interface RefreshMergedEventDiscordThreadsOptions {
  sourceEventName?: string
  droppedThreads?: DroppedMergeDiscordThread[]
}

export interface RefreshDiscordThreadFailure {
  kind: 'event' | 'team'
  label: string
  threadId: string
  error: string
}

export interface RefreshAllEventDiscordThreadsResult {
  success: boolean
  eventFound: boolean
  refreshedCount: number
  failedCount: number
  totalAttempted: number
  discussionThreadRefreshed: boolean
  teamThreadsRefreshed: number
  failures: RefreshDiscordThreadFailure[]
  error?: string
}

export type TeamMemberEntry = {
  name: string
  carClass: string
  discordId?: string
  registrationId?: string
  rating: number
}

export type TeamRosterEntry = {
  name: string
  alias: string | null
  officialName: string
  members: TeamMemberEntry[]
  carClassName?: string
}

export type EventThreadEventData = {
  id: string
  name: string
  track: string | null
  trackConfig: string | null
  durationMins?: number | null
  tempValue: number | null
  precipChance: number | null
  sportingRuleset?: string | null
  discordTeamsThreadId?: string | null
  discordMainMessageId?: string | null
  discordTeamThreads?: Prisma.JsonValue | null
  carClasses: CarClassSummary[]
  customCarClasses: string[]
}

export interface RefreshEventDiscussionThreadOptions {
  eventId: string
  eventName?: string
  track?: string | null
  trackConfig?: string | null
  durationMins?: number | null
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  existingThreadId?: string | null
  existingMainMessageId?: string | null
  updateOnly?: boolean
  preloaded?: {
    event: EventThreadEventData
    races: EventThreadRaceInput[]
  }
}

export type RefreshEventDiscussionThreadResult = {
  threadId: string | null
  createdOrReplaced: boolean
  error?: string
}

export type TeamThreadUpdatePayload = {
  teamName: string
  teamAlias?: string | null
  teamOfficialName: string
  eventName: string
  raceStartTime: Date
  existingThreadId?: string
  existingMainMessageId?: string | null
  mainEventThreadUrl?: string
  iracePlanUrl?: string | null
  memberDiscordIds: string[]
  raceUrl: string
  track?: string
  trackConfig?: string
  tempValue: number | null
  precipChance: number | null
  sportingRuleset?: string | null
  carClassName?: string
  members: string[]
  actorName?: string
  updateOnly?: boolean
}

export type ThreadChangeEntry = {
  prevThreadId: string
  nextThreadId: string | null
  nextMainMessageId: string | null
}

export type MainMessageIdPersistenceItem = {
  raceId: string
  teamId: string
  threadId: string
  mainMessageId: string | null
}

export type RefreshRaceData = EventThreadRaceInput & {
  discordTeamsSnapshot: Prisma.JsonValue | null
}

export type RefreshEventData = EventThreadEventData & {
  startTime: Date
  endTime: Date
  races: RefreshRaceData[]
}

export type RosterSnapshotEntry = {
  teamId: string | null
  driverName: string
  carClassId: string
  carClassName: string
}

export type RosterSnapshot = Record<string, RosterSnapshotEntry>
