import type { NewEventNotificationData } from '@/lib/discord-utils'
import type { IRacingCarClass, IRacingEvent, IRacingLicense, IRacingRace } from '@/lib/iracing'

/**
 * Bounded concurrency for outbound iRacing API requests during bulk syncs.
 * Keeps in-flight requests low enough to avoid iRacing HTTP 429 rate limits
 * while delivering ~4x speedup over sequential loops.
 */
export const SYNC_API_CONCURRENCY = 4

/**
 * Bounded concurrency for parallel PostgreSQL write operations during bulk syncs.
 * Leaves headroom inside node-postgres's default pool (max 10) for live web traffic.
 */
export const SYNC_DB_CONCURRENCY = 4

export const TEAM_SYNC_COOLDOWN_MS = 2 * 60 * 1000

export interface SyncPhaseDurationsMs {
  fetchGlobal: number
  carClasses: number
  events: number
  users: number
  teams: number
  totalMs: number
}

export interface IRacePlanSyncSummary {
  status: 'linked' | 'no_changes' | 'failed'
  linkedCount: number
  error?: string
}

export type IRacingSyncResult =
  | {
      success: true
      eventsCount: number
      newEventsCount: number
      carClassesCount: number
      usersCount: number
      teamsCount: number
      phaseDurationsMs?: SyncPhaseDurationsMs
      iraceplanSync?: IRacePlanSyncSummary
    }
  | {
      success: false
      error: string
    }

export interface RacerStatsSnapshot {
  categoryId: number
  category: string
  irating: number
  licenseLevel: number
  licenseGroup: number
  safetyRating: number
  cpi: number
  ttRating: number
  mprNumRaces: number
  color: string
  groupName: string
}

export interface SyncUserStatsOptions {
  preloadedIracingName?: string | null
  preloadedStats?: ReadonlyMap<number, RacerStatsSnapshot>
  /** When true, skips per-user `/roster` revalidation (caller revalidates `/roster` once). */
  skipRosterRevalidate?: boolean
  /** When true, skips `/users/${userId}` revalidation if nothing changed in DB. */
  skipUnchangedRevalidate?: boolean
}

export interface FlushDiscoveryDigestResult {
  flushedCount: number
  sent: boolean
  reason: 'no_pending_events' | 'already_sent_window' | 'outside_window' | 'sent' | 'send_failed'
}

export type UserTeamSyncResult =
  | {
      success: true
      skippedCooldown: false
      syncedTeamsCount: number
      totalTeamsCount: number
      lastSyncedAt: string
    }
  | {
      success: true
      skippedCooldown: true
      retryAfterSeconds: number
      lastSyncedAt: string
    }
  | {
      success: false
      error: string
    }

export interface ExistingRaceSnapshot {
  id?: string
  externalId: string | null
  startTime: Date
  endTime: Date
  eventId: string
}

export interface ExistingEventSnapshot {
  id: string
  externalId: string | null
  name?: string
  startTime?: Date
  endTime?: Date
  track?: string
  trackConfig?: string | null
  iracingTrackId?: number | null
  description?: string | null
  licenseGroup?: number | null
  tempValue?: number | null
  tempUnits?: number | null
  relHumidity?: number | null
  skies?: number | null
  precipChance?: number | null
  durationMins?: number | null
  raceWeekNum?: number | null
  seriesId?: number | null
  seasonId?: number | null
  sportingRuleset?: string | null
  carClasses?: Array<{ id: string; externalId?: number }>
  races?: ExistingRaceSnapshot[]
}

export const EVENT_SNAPSHOT_SELECT = {
  id: true,
  externalId: true,
  name: true,
  startTime: true,
  endTime: true,
  track: true,
  trackConfig: true,
  iracingTrackId: true,
  description: true,
  licenseGroup: true,
  tempValue: true,
  tempUnits: true,
  relHumidity: true,
  skies: true,
  precipChance: true,
  durationMins: true,
  raceWeekNum: true,
  seriesId: true,
  seasonId: true,
  sportingRuleset: true,
  carClasses: { select: { id: true, externalId: true } },
  races: {
    select: {
      id: true,
      externalId: true,
      startTime: true,
      endTime: true,
      eventId: true,
    },
  },
} as const

export interface ExistingTeamSnapshot {
  id: string
  iracingTeamId: number
  teamMembers?: Array<{ id: string }>
  members?: Array<{ id: string }>
  roles?: Array<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }>
}

export interface TeamMemberRecord {
  id: string
  custId: number
  displayName: string
}

export interface TeamMemberInput {
  custId: number
  displayName: string
}

export const RACER_STATS_SELECT = {
  categoryId: true,
  category: true,
  irating: true,
  licenseLevel: true,
  licenseGroup: true,
  safetyRating: true,
  cpi: true,
  ttRating: true,
  mprNumRaces: true,
  color: true,
  groupName: true,
} as const

export const TEAM_SNAPSHOT_SELECT = {
  id: true,
  iracingTeamId: true,
  teamMembers: { select: { id: true } },
  members: { select: { id: true } },
  roles: { select: { teamMemberId: true, isOwner: true, isAdmin: true } },
} as const

export const EMPTY_RACER_STATS_MAP: ReadonlyMap<number, RacerStatsSnapshot> = new Map()

export interface ExistingCarClassRow {
  id: string
  externalId: number
  name: string
  shortName: string
  alias: string | null
}

export interface CarClassSyncPlan {
  uniqueByExternalId: Map<number, IRacingCarClass>
  carClassMap: Map<number, string>
  carClassNameByExternalId: Map<number, string>
  toCreate: IRacingCarClass[]
  toUpdate: IRacingCarClass[]
  unchangedCount: number
}

export interface TeamMemberRecordsSyncPlan {
  uniqueByCustId: Map<number, TeamMemberInput>
  resolvedByCustId: Map<number, TeamMemberRecord>
  toCreate: TeamMemberInput[]
  toUpdate: TeamMemberInput[]
}

export interface DesiredTeamRole {
  teamMemberId: string
  teamId: string
  isOwner: boolean
  isAdmin: boolean
}

export interface TeamMembershipDiffPlan {
  memberCount: number
  desiredTeamMemberIds: string[]
  desiredUserIds: string[]
  desiredRoles: DesiredTeamRole[]
  teamMembersChanged: boolean
  enrolledUsersChanged: boolean
  rolesChanged: boolean
  hasChanges: boolean
}

export interface UserStatsSyncPlan {
  shouldUpdateName: boolean
  changedLicenses: IRacingLicense[]
  totalLicenses: number
  hasChanges: boolean
}

export type TeamSyncCooldownDecision =
  { skip: false } | { skip: true; retryAfterSeconds: number; lastSyncedAt: string }

export interface PendingDiscoveryEventRow {
  id: string
  externalId: string | null
  name: string
  track: string
  trackConfig: string | null
  startTime: Date
  endTime: Date
  durationMins: number | null
  tempValue: number | null
  precipChance: number | null
  seriesId: number | null
  seasonId: number | null
  raceWeekNum: number | null
  carClasses: ReadonlyArray<{ name: string; shortName: string; alias: string | null }>
  races: ReadonlyArray<{ startTime: Date }>
}

export type DigestPayload = NewEventNotificationData[]

export type AdoptionRaceWritePlan =
  | {
      kind: 'update'
      existingId: string
      existingExternalId: string | null
      externalId: string | undefined
      startTime: Date
      endTime: Date
    }
  | {
      kind: 'upsert'
      externalId: string
      startTime: Date
      endTime: Date
    }
  | {
      kind: 'create'
      startTime: Date
      endTime: Date
    }

export interface EventWriteUpdateData {
  name: string
  startTime: Date
  endTime: Date
  track: string
  trackConfig: string | null | undefined
  iracingTrackId?: number
  description: string | null | undefined
  licenseGroup: number | null | undefined
  tempValue: number | null | undefined
  tempUnits: number | null | undefined
  relHumidity: number | null | undefined
  skies: number | null | undefined
  precipChance: number | null | undefined
  durationMins: number | null | undefined
  raceWeekNum: number | null | undefined
  seriesId: number | null | undefined
  seasonId: number | null | undefined
  sportingRuleset: string | null | undefined
  carClasses?: { set: Array<{ id: string }> }
}

export interface EventWriteCreateData {
  externalId: string
  name: string
  startTime: Date
  endTime: Date
  track: string
  trackConfig: string | null | undefined
  iracingTrackId?: number
  description: string | null | undefined
  licenseGroup: number | null | undefined
  tempValue: number | null | undefined
  tempUnits: number | null | undefined
  relHumidity: number | null | undefined
  skies: number | null | undefined
  precipChance: number | null | undefined
  durationMins: number | null | undefined
  raceWeekNum: number | null | undefined
  seriesId: number | null | undefined
  seasonId: number | null | undefined
  sportingRuleset: string | null | undefined
  discoveryNotifiedAt: Date | null
  carClasses: { connect: Array<{ id: string }> }
}

interface EventWritePlanBase {
  event: IRacingEvent
  externalId: string
  start: Date
  end: Date
  incomingIracingTrackId: number | undefined
  dbCarClassIds: string[]
  isNewEvent: boolean
  isNewlyDiscoveredUpcoming: boolean
  metadataChanged: boolean
  carClassesChanged: boolean
  dedupedRaces: IRacingRace[]
  racesToUpsert: IRacingRace[]
  existingRacesByExternalId: Map<string, ExistingRaceSnapshot>
  existingRacesByStartMs: Map<number, ExistingRaceSnapshot>
  adoptionRacePlans: AdoptionRaceWritePlan[]
}

export type EventWritePlan =
  | (EventWritePlanBase & { mode: 'noop' })
  | (EventWritePlanBase & { mode: 'races_only' })
  | (EventWritePlanBase & { mode: 'adopt_event'; eventUpdateData: EventWriteUpdateData })
  | (EventWritePlanBase & {
      mode: 'upsert_event'
      eventUpdateData: EventWriteUpdateData
      eventCreateData: EventWriteCreateData
    })
