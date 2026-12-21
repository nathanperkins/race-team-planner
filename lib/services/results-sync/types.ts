import type { PrismaClient, RaceResult } from '@/lib/generated/prisma/client'
import type {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import type {
  IRacingResultDriver,
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
} from '@/lib/iracing'

export interface ParticipationQualificationResult {
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
}

export interface UpsertRaceResultInput {
  subsession: IRacingSubsessionResult
  teamEntry: IRacingTeamResultEntry
  race?: { id: string } | null
  event?: { id: string; name: string; durationMins?: number | null } | null
  team?: { id: string } | null
  carClass?: { id: string } | null
  source: RaceResultSource
  eventNameOverride?: string | null
  /** Whether this result qualifies for participation credit (defaults to true for backwards compatibility). */
  countsForParticipation?: boolean
  /** Qualification reason persisted on RaceResult (defaults to QUALIFIED). */
  qualificationReason?: ParticipationQualification
  /** Optional preloaded map of User.iracingCustomerId -> User.id to avoid per-upsert queries. */
  userIdByCustId?: ReadonlyMap<number, string>
  /** Optional preloaded map of CarClass.externalId -> CarClass.id when `carClass` is omitted. */
  carClassIdByExternalId?: ReadonlyMap<number, string>
  /** Optional preloaded map of CarClass.externalId -> display name updated after commit on auto-create. */
  carClassDisplayNameByExternalId?: Map<number, string>
  /** Optional PrismaClient override for integration tests. */
  db?: PrismaClient
}

export interface UpsertRaceResultOutput {
  raceResult: RaceResult
  /** True when the RaceResult row was newly created (false on idempotent updates). */
  created: boolean
  driversCount: number
}

export interface ReconcileDriverLinksResult {
  linkedCount: number
  unlinkedCount: number
}

export interface RunRaceResultsSyncOptions {
  /** Override current time for deterministic testing. */
  now?: Date
  /** Optional Event.id filter to restrict syncing to a single event's races. */
  eventId?: string
  /** Source persisted on newly created RaceResult rows (defaults to AUTO_SYNC). */
  source?: RaceResultSource
  /**
   * Lookback window in hours for automated polling (defaults to 24h).
   * Pass `null` for historical backfill (optionally bounded by `since` and `until`).
   */
  lookbackHours?: number | null
  /** Optional lower bound on Race.endTime (used by CLI backfill `--since=YYYY-MM-DD`). */
  since?: Date
  /** Optional upper bound on Race.endTime and Pass 1 sweep end (capped at `now`; used by CLI backfill `--until=YYYY-MM-DD`). */
  until?: Date
  /** Race resultsSyncStatus values eligible to process (defaults to `[PENDING]`). */
  includeStatuses?: ResultsSyncStatus[]
  /** When true, searches and matches without writing RaceResult or Race updates to DB. */
  dryRun?: boolean
  /** Optional pacing delay in milliseconds between uncached series searches (for backfill). */
  paceDelayMs?: number
  /** Skip Next.js revalidatePath calls (e.g., when invoked from CLI scripts). */
  skipRevalidate?: boolean
  /** Optional PrismaClient override for integration tests. */
  db?: PrismaClient
}

export interface MatchedRaceResultSummary {
  raceId: string | null
  eventId: string | null
  eventName: string
  subsessionId: number
  iracingTeamId: number
  teamName: string
  finishPositionInClass: number
  carsInClass: number
  created?: boolean
  countsForParticipation?: boolean
  qualificationReason?: ParticipationQualification
}

export interface RaceResultsSyncSummary {
  success: true
  skipped: boolean
  dryRun: boolean
  racesChecked: number
  racesCompleted: number
  racesExhausted: number
  subsessionsFetched: number
  resultsMatched: number
  resultsCreated: number
  resultsUpdated: number
  errorsCount: number
  durationMs: number
  matches: MatchedRaceResultSummary[]
}

export type RaceResultsSyncResult =
  | RaceResultsSyncSummary
  | {
      success: false
      error: string
    }

export interface ReconcileExistingOptions {
  dryRun?: boolean
  since?: Date
  until?: Date
  db?: PrismaClient
}

export interface ReconcileExistingResult {
  success: boolean
  dryRun: boolean
  driverLinksUpdated: number
  resultsChecked: number
  resultsUpgraded: number
  resultsDowngraded: number
  resultsReclassified: number
  racesChecked: number
  outcomesUpdated: number
  outcomesByTarget: Partial<Record<RegistrationOutcome, number>>
  durationMs: number
  error?: string
}

export interface BackfillSplitCountsOptions {
  dryRun?: boolean
  since?: Date
  until?: Date
  paceDelayMs?: number
  skipRevalidate?: boolean
  fetchSubsessionFn?: (subsessionId: number) => Promise<IRacingSubsessionResult | null>
  db?: PrismaClient
}

export interface BackfillSplitCountsResult {
  success: boolean
  dryRun: boolean
  candidatesChecked: number
  subsessionsQueued: number
  subsessionsFetched: number
  subsessionsUpdated: number
  subsessionsUnavailable: number
  rowsUpdated: number
  errorsCount: number
  durationMs: number
  error?: string
}

export interface OutcomeRaceResultRef {
  id: string
  raceId: string | null
  eventId: string | null
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
  drivers: ReadonlyArray<{
    userId: string | null
    custId: number
  }>
}

// --- Internal shared types ---

export interface EventTimeslotRef {
  id: string
  startTime: Date
}

export interface EventRegistrationUserRef {
  userId: string | null
  user: {
    iracingCustomerId: number | null
  } | null
}

export interface CandidateRace {
  id: string
  startTime: Date
  endTime: Date
  resultsSyncStatus: ResultsSyncStatus
  event: {
    id: string
    name: string
    track?: string
    trackConfig?: string | null
    seriesId: number | null
    seasonId: number | null
    durationMins: number | null
    races?: Array<
      EventTimeslotRef & {
        registrations?: EventRegistrationUserRef[]
      }
    >
  }
  registrations: Array<{
    id?: string
    userId?: string | null
    resultOutcome?: RegistrationOutcome | null
    user?: {
      iracingCustomerId: number | null
    } | null
    team: {
      id: string
      iracingTeamId: number
    } | null
  }>
  raceResults: Array<{
    iracingTeamId: number
  }>
}

export interface PlannerRaceMatchRef {
  id: string
  startTime: Date
  endTime: Date
  event: {
    id: string
    name: string
    track: string
    trackConfig: string | null
    seriesId: number | null
    seasonId: number | null
    durationMins: number | null
    races: EventTimeslotRef[]
  }
}

export interface RegisteredTeamRef {
  id: string
  iracingTeamId: number
  name: string
}

export type PrismaDbOrTx = Pick<
  PrismaClient,
  'user' | 'teamMember' | 'raceResult' | 'raceResultDriver' | 'registration' | 'race'
>

export interface StartTimeFilter {
  gte?: Date
  lte?: Date
}

export type DateRangeValidationResult =
  { valid: true; startTimeFilter: StartTimeFilter | undefined } | { valid: false; error: string }

export interface SyncQueryBounds {
  queryCeilingDate: Date
  activeLookbackCutoff: Date | null
  queryFloorDate: Date | undefined
}

export interface ExpiredRaceTransitionPlan {
  nextStatus: ResultsSyncStatus
  statusChanged: boolean
  shouldSetSyncedAt: boolean
}

export interface TeamSweepDecision {
  shouldRunTeamSweep: boolean
  isPeriodicCatchAllOnly: boolean
}

export interface TeamSweepRange {
  sweepStart: Date
  sweepEnd: Date
}

export interface DiscoveredSubsessionEntry {
  summary: IRacingSeriesResultSummary
  discoveredTeamIds: Set<number>
}

export interface SubsessionToFetch {
  subsessionId: number
  summary: IRacingSeriesResultSummary
  preMatchedRace: PlannerRaceMatchRef | null
}

export interface ActiveRaceStatusTransition {
  nextStatus: ResultsSyncStatus
  statusChanged: boolean
  shouldSetSyncedAt: boolean
  shouldRefreshOutcomes: boolean
}

export interface SyncLookupMaps {
  registeredTeamsByIracingId: Map<number, RegisteredTeamRef>
  userIdByCustId: Map<number, string>
  userNameByCustId: Map<number, string>
  srgCustIds: Set<number>
  carClassIdByExternalId: Map<number, string>
  carClassDisplayNameByExternalId: Map<number, string>
}

export interface NormalizedUpsertRaceResultFields {
  startTime: Date
  resolvedQualificationReason: ParticipationQualification
  resolvedCountsForParticipation: boolean
  resolvedOverride: string | null
  eventName: string
  raceDurationMins: number | null
  dedupedDrivers: IRacingResultDriver[]
  isValidExternalCarClassId: boolean
}

export interface ExistingRaceResultSnapshot {
  id: string
  raceId: string | null
  eventId: string | null
  teamId: string | null
  carClassId: string | null
  eventName: string
  splitCount: number | null
  source: RaceResultSource
}

export interface RaceResultNotificationPayload {
  eventName: string
  trackName: string
  trackConfig: string | null
  carClassName: string
  teamName: string
  subsessionId: number
  startTime: Date
  raceDurationMins: number | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  strengthOfField: number
  lapsComplete: number
  incidents: number
  isFinished: boolean
  isDisqualified: boolean
  reasonOut: string | null
  drivers: Array<{
    custId: number
    displayName: string
    plannerName: string | null
    lapsComplete: number
    incidents: number
  }>
  eventUrl: string | null
  trophyRoomUrl: string
}

export interface RegistrationOutcomeCandidate {
  id: string
  raceId: string
  userId: string | null
  resultOutcome: RegistrationOutcome | null
  user: {
    iracingCustomerId: number | null
  } | null
}

export interface RegistrationOutcomeUpdatePlan {
  regIdsByOutcome: Map<RegistrationOutcome, string[]>
  updatedCount: number
  countsByOutcome: Partial<Record<RegistrationOutcome, number>>
}

export interface QualificationReconciliationCandidate {
  id: string
  eventId: string | null
  raceId: string | null
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
  drivers: ReadonlyArray<{ custId: number }>
}

export interface QualificationReconciliationChange {
  id: string
  eventId: string | null
  raceId: string | null
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
}

export interface QualificationReconciliationPlan {
  updates: QualificationReconciliationChange[]
  upgradedCount: number
  affectedEventIds: Set<string>
  affectedRaceIds: Set<string>
}

export interface ExistingReconciliationCandidate {
  id: string
  subsessionId: number
  iracingTeamId: number
  eventName: string
  startTime: Date
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
  drivers: ReadonlyArray<{ custId: number }>
}

export interface ExistingReconciliationChange {
  id: string
  subsessionId: number
  eventName: string
  startTime: Date
  fromReason: ParticipationQualification
  toReason: ParticipationQualification
}

export interface ExistingReconciliationPlan {
  resultOverrides: Map<string, ParticipationQualificationResult>
  resultIdsByTarget: Map<ParticipationQualification, string[]>
  changes: ExistingReconciliationChange[]
  resultsUpgraded: number
  resultsDowngraded: number
  resultsReclassified: number
}

export interface SplitBackfillCandidate {
  subsessionId: number
  eventName: string
  isFinished: boolean
  isDisqualified: boolean
  finishPositionInClass: number
  incidents: number
  raceDurationMins: number | null
}

export interface SplitBackfillQueueItem {
  subsessionId: number
  rowCount: number
  eventName: string
}

export interface MatchedTeamEntry {
  teamEntry: IRacingTeamResultEntry
  matchedTeam: RegisteredTeamRef | null
  qualification: ParticipationQualificationResult
}
