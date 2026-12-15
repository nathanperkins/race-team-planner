import { revalidatePath } from 'next/cache'
import { features } from '@/lib/config'
import type { Prisma, PrismaClient, RaceResult } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  SyncSource,
  SyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  fetchSubsessionResult,
  searchSeriesResults,
  type IRacingResultDriver,
  type IRacingSeriesResultSummary,
  type IRacingSubsessionResult,
  type IRacingTeamResultEntry,
} from '@/lib/iracing'
import { sendRaceResultNotification } from '@/lib/discord'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { DENTISTRY_THRESHOLDS, getPodiumTier } from '@/lib/trophy-utils'

const logger = createLogger('results-sync-service')

/** Automated 30-min cron only polls races finished within the last 24 hours. */
export const RESULTS_SYNC_LOOKBACK_HOURS = 24

/**
 * Extra 1-hour grace window (25h total) in the DB query so races that pass the
 * 24h cutoff between cron ticks are cleanly transitioned to EXHAUSTED/COMPLETE
 * without issuing any iRacing API calls (and without touching older historical rows).
 */
export const RESULTS_SYNC_EXHAUST_GRACE_HOURS = 25

/** Mark a race COMPLETE once >= 1 result is persisted and 90 minutes have passed since endTime. */
export const RESULTS_SYNC_COMPLETE_GRACE_MINS = 90

/** Periodic catch-all team_id sweep interval when 0 pending planner races exist. */
export const RESULTS_TEAM_SWEEP_INTERVAL_HOURS = 4

/** Timeslot search window around Race.startTime (`startTime - 30m` to `startTime + 60m`). */
export const RESULTS_WINDOW_BEFORE_MINS = 30
export const RESULTS_WINDOW_AFTER_MINS = 60

/** Bounded concurrency for fetching candidate subsessions and searches from iRacing Data API. */
export const RESULTS_SYNC_FETCH_CONCURRENCY = 4

/** Emit split-scan progress logs every N splits during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_INTERVAL = 5

/** Emit split-scan progress logs if at least this much time elapsed since the last log during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_TIME_MS = 10_000

/**
 * Prisma filter matching real registered iRacing teams (`isManualPlaceholder: false`),
 * ensuring negative iRacing team IDs and even retired 0-member official SRG teams match
 * while excluding manually created placeholder teams.
 */
export const REAL_TEAM_WHERE: Prisma.TeamWhereInput = {
  isManualPlaceholder: false,
}

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MAX_PG_INT32 = 2_147_483_647

const GENERIC_TRACK_TOKENS = new Set([
  'road',
  'course',
  'circuit',
  'international',
  'speedway',
  'raceway',
  'park',
  'grand',
  'prix',
  'track',
  'de',
  'di',
  'del',
  'the',
  'at',
  'and',
  'gp',
  'motor',
  'motorsports',
  'motorsport',
])

export interface ParticipationQualificationResult {
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
}

/**
 * Evaluates whether an iRacing result entry counts toward SRG participation
 * (Hall of Fame, Trophy Room, Events results, Roster completed counts).
 *
 * Rules:
 * - Solo entries (`!isTeamEvent`) never qualify (`SOLO_ENTRY`).
 * - Single-driver entries in team-enabled iRacing series that allow min-1 driver
 *   (e.g. Production Endurance Challenge, GT Endurance, NEC) also classify as `SOLO_ENTRY`.
 * - Multi-driver team entries require >= 2 distinct SRG drivers (`custId > 0 && srgCustIds.has(custId)`),
 *   including 0-lap registered drivers (rule 2B).
 * - Multi-driver team entries with < 2 distinct SRG drivers are still stored with
 *   `countsForParticipation = false` and `INSUFFICIENT_SRG_DRIVERS`.
 */
export function evaluateParticipationQualification(
  isTeamEvent: boolean,
  driverResults: readonly { custId: number }[],
  srgCustIds: ReadonlySet<number>
): ParticipationQualificationResult {
  if (!isTeamEvent) {
    return {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    }
  }

  const distinctAllCustIds = new Set<number>()
  const distinctSrgCustIds = new Set<number>()
  for (const driver of driverResults) {
    if (Number.isSafeInteger(driver.custId) && driver.custId > 0) {
      distinctAllCustIds.add(driver.custId)
      if (srgCustIds.has(driver.custId)) {
        distinctSrgCustIds.add(driver.custId)
      }
    }
  }

  if (distinctAllCustIds.size === 1) {
    return {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    }
  }

  if (distinctSrgCustIds.size >= 2) {
    return {
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
    }
  }

  return {
    countsForParticipation: false,
    qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
  }
}

/** Normalizes a track name for fuzzy comparison across manual and iRacing names. */
export function normalizeTrackName(trackName: string): string {
  return trackName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeTrackName(normalized: string): string[] {
  return normalized.length === 0 ? [] : normalized.split(' ')
}

function isTokenSubset(shorterTokens: readonly string[], longerSet: ReadonlySet<string>): boolean {
  if (shorterTokens.length === 0) return false
  let hasDistinctiveToken = false
  for (const token of shorterTokens) {
    if (!longerSet.has(token)) return false
    if (token.length >= 3 && !GENERIC_TRACK_TOKENS.has(token)) {
      hasDistinctiveToken = true
    }
  }
  return hasDistinctiveToken
}

/**
 * Checks whether an iRacing subsession track matches a planner manual Event track
 * (handling abbreviations such as "Spa" vs "Circuit de Spa-Francorchamps" or
 * "Daytona Road Course" vs "Daytona International Speedway" + "Road Course" config).
 */
export function doesTrackMatch(
  subsessionTrackName: string,
  eventTrackName: string,
  subsessionTrackConfig?: string | null
): boolean {
  const normSub = normalizeTrackName(subsessionTrackName)
  const normEvent = normalizeTrackName(eventTrackName)
  if (!normSub || !normEvent) return false
  if (normSub === normEvent) return true

  const subTokens = tokenizeTrackName(normSub)
  const eventTokens = tokenizeTrackName(normEvent)
  const subSet = new Set(subTokens)
  const eventSet = new Set(eventTokens)

  if (isTokenSubset(eventTokens, subSet) || isTokenSubset(subTokens, eventSet)) {
    return true
  }

  if (subsessionTrackConfig) {
    const combinedSub = normalizeTrackName(`${subsessionTrackName} ${subsessionTrackConfig}`)
    const combinedTokens = tokenizeTrackName(combinedSub)
    const combinedSet = new Set(combinedTokens)
    if (
      isTokenSubset(eventTokens, combinedSet) &&
      eventTokens.some((t) => subSet.has(t) && t.length >= 3 && !GENERIC_TRACK_TOKENS.has(t))
    ) {
      return true
    }
  }

  return false
}

/**
 * Checks duration compatibility between a manual planner Event and a discovered
 * subsession so unrelated daily sprint sessions cannot attach to endurance events.
 */
export function isDurationCompatible(
  eventDurationMins: number | null | undefined,
  subsessionDurationMins: number | null | undefined
): boolean {
  if (
    eventDurationMins == null ||
    eventDurationMins <= 0 ||
    subsessionDurationMins == null ||
    subsessionDurationMins <= 0
  ) {
    return true
  }
  const toleranceMins = Math.max(45, eventDurationMins * 0.5)
  return Math.abs(subsessionDurationMins - eventDurationMins) <= toleranceMins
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

interface EventTimeslotRef {
  id: string
  startTime: Date
}

interface EventRegistrationUserRef {
  userId: string | null
  user: {
    iracingCustomerId: number | null
  } | null
}

interface CandidateRace {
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

interface PlannerRaceMatchRef {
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

let inFlightResultsSyncPromise: Promise<RaceResultsSyncResult> | null = null

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)

  async function worker() {
    while (true) {
      const idx = nextIndex
      if (idx >= items.length) return
      nextIndex += 1
      results[idx] = await fn(items[idx])
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return results
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isClosestRaceInEvent(
  targetRace: EventTimeslotRef,
  subsessionStartMs: number,
  eventRaces: readonly EventTimeslotRef[]
): boolean {
  const targetDelta = Math.abs(subsessionStartMs - targetRace.startTime.getTime())
  for (const other of eventRaces) {
    if (other.id === targetRace.id) continue
    const otherDelta = Math.abs(subsessionStartMs - other.startTime.getTime())
    if (otherDelta < targetDelta) return false
    if (
      otherDelta === targetDelta &&
      (other.startTime.getTime() < targetRace.startTime.getTime() ||
        (other.startTime.getTime() === targetRace.startTime.getTime() && other.id < targetRace.id))
    ) {
      return false
    }
  }
  return true
}

function isWithinTimeslotWindow(subsessionStartMs: number, raceStartTime: Date): boolean {
  const minStartMs = raceStartTime.getTime() - RESULTS_WINDOW_BEFORE_MINS * MS_PER_MINUTE
  const maxStartMs = raceStartTime.getTime() + RESULTS_WINDOW_AFTER_MINS * MS_PER_MINUTE
  return subsessionStartMs >= minStartMs && subsessionStartMs <= maxStartMs
}

/**
 * Safety guard for linking a discovered subsession to a manual planner Event (`seriesId === null`).
 * Requires timeslot window match (`[-30m, +60m]`), closest race on event, normalized track match,
 * and compatible race duration when both durations are known.
 */
export function matchesManualEventGuards(
  subsession: {
    startTime: string
    trackName: string
    trackConfig?: string | null
    raceDurationMins: number | null
  },
  race: {
    id: string
    startTime: Date
    event: {
      track: string
      durationMins: number | null
    }
  },
  eventRaces: readonly EventTimeslotRef[]
): boolean {
  const subStartMs = new Date(subsession.startTime).getTime()
  if (Number.isNaN(subStartMs)) return false
  if (!isWithinTimeslotWindow(subStartMs, race.startTime)) return false
  if (!isClosestRaceInEvent(race, subStartMs, eventRaces)) return false
  if (!doesTrackMatch(subsession.trackName, race.event.track, subsession.trackConfig)) return false
  if (!isDurationCompatible(race.event.durationMins, subsession.raceDurationMins)) return false
  return true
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

/**
 * Computes the authoritative `RegistrationOutcome` for a single user registration
 * when its race is finalized (`COMPLETE` or `EXHAUSTED` with no fetch errors).
 *
 * Returns one of the 4 finalized outcomes (`VERIFIED`, `SOLO_RACE`,
 * `NO_SRG_TEAMMATE`, `DNS`).
 */
export function computeRegistrationOutcome(params: {
  raceId: string
  eventId: string
  userId: string
  iracingCustomerId: number | null
  eventRaceResults: readonly OutcomeRaceResultRef[]
}): RegistrationOutcome {
  const { raceId, eventId, userId, iracingCustomerId, eventRaceResults } = params

  const matchesDriver = (rr: OutcomeRaceResultRef): boolean =>
    rr.drivers.some(
      (driver) =>
        driver.userId === userId ||
        (iracingCustomerId !== null && driver.custId === iracingCustomerId)
    )

  const matchesRaceOrEvent = (rr: OutcomeRaceResultRef): boolean =>
    rr.raceId === raceId || rr.eventId === eventId

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        (rr.qualificationReason === ParticipationQualification.QUALIFIED ||
          rr.countsForParticipation) &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.VERIFIED
  }

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        rr.qualificationReason === ParticipationQualification.SOLO_ENTRY &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.SOLO_RACE
  }

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        rr.qualificationReason === ParticipationQualification.INSUFFICIENT_SRG_DRIVERS &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.NO_SRG_TEAMMATE
  }

  return RegistrationOutcome.DNS
}

interface RegisteredTeamRef {
  id: string
  iracingTeamId: number
  name: string
}

function logBackfillMatchedResult(match: MatchedRaceResultSummary, dryRun: boolean): void {
  const eventLabel = match.eventName
  logger.info(
    {
      dryRun,
      raceId: match.raceId,
      eventId: match.eventId,
      eventName: eventLabel,
      subsessionId: match.subsessionId,
      iracingTeamId: match.iracingTeamId,
      teamName: match.teamName,
      finishPositionInClass: match.finishPositionInClass,
      carsInClass: match.carsInClass,
      countsForParticipation: match.countsForParticipation,
      qualificationReason: match.qualificationReason,
      ...(match.created !== undefined ? { created: match.created } : {}),
    },
    `${dryRun ? '[DRY RUN] ' : ''}Matched result: ${eventLabel} (${match.teamName}, P${match.finishPositionInClass}/${match.carsInClass}, subsession ${match.subsessionId})`
  )
}

function safeRevalidateResultsPages(): void {
  for (const route of ['/events', '/hall-of-fame', '/trophy-room', '/roster']) {
    try {
      revalidatePath(route)
    } catch (err) {
      logger.debug({ err, route }, 'Skipped revalidatePath outside Next.js request context')
    }
  }
}

/**
 * Shared atomic upsert for a single team's result entry within an iRacing subsession.
 * Upserts `RaceResult` by `(subsessionId, iracingTeamId)` and all `RaceResultDriver`
 * entries from `teamEntry.driverResults` (including 0-lap registered drivers), linking
 * `User.iracingCustomerId` -> `userId` and preferring `event.durationMins` over derived
 * subsession duration when available.
 *
 * Exported for reuse across automated sync (#341), CLI backfill, Admin Import (#342),
 * and post-race notifications (#48).
 */
export async function upsertRaceResultFromSubsession(
  input: UpsertRaceResultInput
): Promise<UpsertRaceResultOutput> {
  const {
    subsession,
    teamEntry,
    race,
    event,
    team,
    carClass,
    source,
    eventNameOverride,
    countsForParticipation,
    qualificationReason,
    userIdByCustId,
    carClassIdByExternalId,
    carClassDisplayNameByExternalId,
    db = prisma,
  } = input

  if (!Number.isSafeInteger(subsession.subsessionId) || subsession.subsessionId <= 0) {
    throw new Error(`Invalid subsessionId: ${subsession.subsessionId}`)
  }

  if (!Number.isSafeInteger(teamEntry.iracingTeamId) || teamEntry.iracingTeamId === 0) {
    throw new Error(`Invalid iracingTeamId: ${teamEntry.iracingTeamId}`)
  }

  const startTime = new Date(subsession.startTime)
  if (Number.isNaN(startTime.getTime())) {
    throw new Error(`Invalid subsession startTime: ${subsession.startTime}`)
  }

  const resolvedQualificationReason: ParticipationQualification =
    qualificationReason ??
    (countsForParticipation === false
      ? ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
      : ParticipationQualification.QUALIFIED)

  const resolvedCountsForParticipation: boolean =
    countsForParticipation ?? resolvedQualificationReason === ParticipationQualification.QUALIFIED

  const trimmedOverride = eventNameOverride?.trim()
  const resolvedOverride = trimmedOverride && trimmedOverride.length > 0 ? trimmedOverride : null
  const eventName =
    resolvedOverride ?? event?.name ?? subsession.sessionName ?? subsession.seriesName

  const raceDurationMins =
    event?.durationMins != null && event.durationMins > 0
      ? event.durationMins
      : subsession.raceDurationMins

  // Deduplicate drivers by custId while preserving ALL drivers including 0-lap entries
  const driverMap = new Map<number, IRacingResultDriver>()
  for (const driver of teamEntry.driverResults) {
    if (!Number.isSafeInteger(driver.custId) || driver.custId <= 0) continue
    driverMap.set(driver.custId, driver)
  }
  const dedupedDrivers = Array.from(driverMap.values())

  const isValidExternalCarClassId =
    Number.isSafeInteger(teamEntry.carClassId) &&
    teamEntry.carClassId > 0 &&
    teamEntry.carClassId <= MAX_PG_INT32

  const txResult = await db.$transaction(async (tx) => {
    let autoCreatedCarClass: { externalId: number; id: string; displayName: string } | null = null

    const existing = await tx.raceResult.findUnique({
      where: {
        subsessionId_iracingTeamId: {
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
        },
      },
      select: {
        id: true,
        raceId: true,
        eventId: true,
        teamId: true,
        carClassId: true,
        eventName: true,
        splitCount: true,
        source: true,
      },
    })

    const created = existing === null

    let resolvedTeamId: string | null
    if (team !== undefined) {
      resolvedTeamId = team?.id ?? null
    } else if (existing?.teamId) {
      resolvedTeamId = existing.teamId
    } else {
      const dbTeam = await tx.team.findUnique({
        where: { iracingTeamId: teamEntry.iracingTeamId },
        select: { id: true },
      })
      resolvedTeamId = dbTeam?.id ?? null
    }

    let resolvedCarClassId: string | null
    if (carClass !== undefined) {
      resolvedCarClassId = carClass?.id ?? null
    } else if (carClassIdByExternalId !== undefined) {
      resolvedCarClassId =
        carClassIdByExternalId.get(teamEntry.carClassId) ?? existing?.carClassId ?? null
    } else if (existing?.carClassId) {
      resolvedCarClassId = existing.carClassId
    } else if (isValidExternalCarClassId) {
      const dbCarClass = await tx.carClass.findUnique({
        where: { externalId: teamEntry.carClassId },
        select: { id: true },
      })
      resolvedCarClassId = dbCarClass?.id ?? null
    } else {
      resolvedCarClassId = null
    }

    if (
      !resolvedCarClassId &&
      carClass === undefined &&
      isValidExternalCarClassId &&
      typeof teamEntry.carClassName === 'string' &&
      teamEntry.carClassName.trim().length > 0 &&
      typeof tx.carClass?.createMany === 'function' &&
      typeof tx.carClass?.findUnique === 'function'
    ) {
      const trimmedClassName = teamEntry.carClassName.trim()
      const trimmedShortName = teamEntry.carClassShortName?.trim() || trimmedClassName
      await tx.carClass.createMany({
        data: [
          {
            externalId: teamEntry.carClassId,
            name: trimmedClassName,
            shortName: trimmedShortName,
          },
        ],
        skipDuplicates: true,
      })
      const persistedCarClass = await tx.carClass.findUnique({
        where: { externalId: teamEntry.carClassId },
        select: { id: true, name: true, shortName: true, alias: true },
      })
      if (persistedCarClass) {
        resolvedCarClassId = persistedCarClass.id
        autoCreatedCarClass = {
          externalId: teamEntry.carClassId,
          id: persistedCarClass.id,
          displayName:
            getCarClassDisplayName({
              alias: persistedCarClass.alias,
              shortName: persistedCarClass.shortName,
              name: persistedCarClass.name ?? trimmedClassName,
            }) || trimmedClassName,
        }
      }
    }

    const resolvedRaceId = race !== undefined ? (race?.id ?? null) : (existing?.raceId ?? null)
    const resolvedEventId = event !== undefined ? (event?.id ?? null) : (existing?.eventId ?? null)
    const resolvedSplitCount =
      normalizeSplitCount(subsession.splitCount) ?? existing?.splitCount ?? null

    // Preserve a previously linked custom/event name on re-upsert if no explicit override or event was provided
    const updateEventName =
      resolvedOverride ??
      event?.name ??
      existing?.eventName ??
      subsession.sessionName ??
      subsession.seriesName

    const sharedFields = {
      raceId: resolvedRaceId,
      eventId: resolvedEventId,
      teamId: resolvedTeamId,
      carClassId: resolvedCarClassId,
      seriesName: subsession.seriesName,
      trackName: subsession.trackName,
      trackConfig: subsession.trackConfig,
      carClassName: teamEntry.carClassName,
      teamName: teamEntry.teamName,
      startTime,
      raceDurationMins,
      finishPosition: teamEntry.finishPosition,
      finishPositionInClass: teamEntry.finishPositionInClass,
      carsInClass: teamEntry.carsInClass,
      carsOverall: teamEntry.carsOverall,
      splitCount: resolvedSplitCount,
      strengthOfField: subsession.eventStrengthOfField,
      lapsComplete: teamEntry.lapsComplete,
      incidents: teamEntry.incidents,
      reasonOut: teamEntry.reasonOut,
      reasonOutId: teamEntry.reasonOutId,
      isDisqualified: teamEntry.isDisqualified,
      isFinished: teamEntry.isFinished,
      isOfficial: subsession.officialSession,
      countsForParticipation: resolvedCountsForParticipation,
      qualificationReason: resolvedQualificationReason,
    }

    const raceResult = await tx.raceResult.upsert({
      where: {
        subsessionId_iracingTeamId: {
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
        },
      },
      create: {
        subsessionId: subsession.subsessionId,
        iracingTeamId: teamEntry.iracingTeamId,
        eventName,
        source,
        ...sharedFields,
      },
      update: {
        eventName: updateEventName,
        ...sharedFields,
      },
    })

    let resolvedUserMap: ReadonlyMap<number, string>
    if (userIdByCustId !== undefined) {
      resolvedUserMap = userIdByCustId
    } else if (dedupedDrivers.length > 0) {
      const matchingUsers = await tx.user.findMany({
        where: {
          iracingCustomerId: {
            in: dedupedDrivers.map((d) => d.custId),
          },
        },
        select: { id: true, iracingCustomerId: true },
      })
      const map = new Map<number, string>()
      for (const user of matchingUsers) {
        if (user.iracingCustomerId !== null) {
          map.set(user.iracingCustomerId, user.id)
        }
      }
      resolvedUserMap = map
    } else {
      resolvedUserMap = new Map()
    }

    const driverCustIds = dedupedDrivers.map((d) => d.custId)
    if (existing) {
      await tx.raceResultDriver.deleteMany({
        where: {
          raceResultId: raceResult.id,
          ...(driverCustIds.length > 0 ? { custId: { notIn: driverCustIds } } : {}),
        },
      })
    }

    for (const driver of dedupedDrivers) {
      const linkedUserId = resolvedUserMap.get(driver.custId) ?? null
      await tx.raceResultDriver.upsert({
        where: {
          raceResultId_custId: {
            raceResultId: raceResult.id,
            custId: driver.custId,
          },
        },
        create: {
          raceResultId: raceResult.id,
          custId: driver.custId,
          userId: linkedUserId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
        update: {
          userId: linkedUserId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
      })
    }

    return {
      output: {
        raceResult,
        created,
        driversCount: dedupedDrivers.length,
      },
      autoCreatedCarClass,
    }
  })

  if (txResult.autoCreatedCarClass) {
    if (
      carClassIdByExternalId &&
      typeof (carClassIdByExternalId as Map<number, string>).set === 'function'
    ) {
      ;(carClassIdByExternalId as Map<number, string>).set(
        txResult.autoCreatedCarClass.externalId,
        txResult.autoCreatedCarClass.id
      )
    }
    if (
      carClassDisplayNameByExternalId &&
      txResult.autoCreatedCarClass.displayName &&
      typeof carClassDisplayNameByExternalId.set === 'function'
    ) {
      carClassDisplayNameByExternalId.set(
        txResult.autoCreatedCarClass.externalId,
        txResult.autoCreatedCarClass.displayName
      )
    }
  }

  return txResult.output
}

type PrismaDbOrTx = Pick<
  PrismaClient,
  'user' | 'teamMember' | 'raceResult' | 'raceResultDriver' | 'registration' | 'race'
>

async function loadSrgCustIds(db: Pick<PrismaClient, 'user' | 'teamMember'>): Promise<Set<number>> {
  const [users, teamMembers] = await Promise.all([
    typeof db.user?.findMany === 'function'
      ? db.user.findMany({
          where: { iracingCustomerId: { not: null } },
          select: { iracingCustomerId: true },
        })
      : Promise.resolve([]),
    typeof db.teamMember?.findMany === 'function'
      ? db.teamMember.findMany({
          where: { teams: { some: REAL_TEAM_WHERE } },
          select: { custId: true },
        })
      : Promise.resolve([]),
  ])

  const srgCustIds = new Set<number>()
  for (const user of users ?? []) {
    if (
      user.iracingCustomerId !== null &&
      Number.isSafeInteger(user.iracingCustomerId) &&
      user.iracingCustomerId > 0
    ) {
      srgCustIds.add(user.iracingCustomerId)
    }
  }
  for (const tm of teamMembers ?? []) {
    if (Number.isSafeInteger(tm.custId) && tm.custId > 0) {
      srgCustIds.add(tm.custId)
    }
  }
  return srgCustIds
}

async function updateRegistrationOutcomesForRaces(
  db: Pick<PrismaClient, 'registration' | 'raceResult'>,
  finalizedRaces: ReadonlyArray<{ id: string; eventId: string }>,
  options?: {
    dryRun?: boolean
    resultOverrides?: ReadonlyMap<string, ParticipationQualificationResult>
  }
): Promise<{
  updatedCount: number
  countsByOutcome: Partial<Record<RegistrationOutcome, number>>
}> {
  if (
    finalizedRaces.length === 0 ||
    typeof db.registration?.findMany !== 'function' ||
    typeof db.registration?.updateMany !== 'function' ||
    typeof db.raceResult?.findMany !== 'function'
  ) {
    return { updatedCount: 0, countsByOutcome: {} }
  }

  const raceIds = Array.from(new Set(finalizedRaces.map((r) => r.id)))
  const eventIds = Array.from(new Set(finalizedRaces.map((r) => r.eventId)))

  const [raceRegistrations, eventRaceResults] = await Promise.all([
    db.registration.findMany({
      where: {
        userId: { not: null },
        raceId: { in: raceIds },
      },
      select: {
        id: true,
        raceId: true,
        userId: true,
        resultOutcome: true,
        user: {
          select: {
            iracingCustomerId: true,
          },
        },
      },
    }),
    db.raceResult.findMany({
      where: {
        OR: [{ raceId: { in: raceIds } }, { eventId: { in: eventIds } }],
      },
      select: {
        id: true,
        raceId: true,
        eventId: true,
        countsForParticipation: true,
        qualificationReason: true,
        drivers: {
          select: {
            userId: true,
            custId: true,
          },
        },
      },
    }),
  ])

  const regsByRaceId = new Map<string, typeof raceRegistrations>()

  for (const reg of raceRegistrations ?? []) {
    if (!reg.userId) continue

    let raceRegs = regsByRaceId.get(reg.raceId)
    if (!raceRegs) {
      raceRegs = []
      regsByRaceId.set(reg.raceId, raceRegs)
    }
    raceRegs.push(reg)
  }

  const regIdsByOutcome = new Map<RegistrationOutcome, string[]>()

  for (const race of finalizedRaces) {
    const raceRegs = regsByRaceId.get(race.id)
    if (!raceRegs || raceRegs.length === 0) continue

    const scopedResults = (eventRaceResults ?? [])
      .filter((rr) => rr.raceId === race.id || rr.eventId === race.eventId)
      .map((rr) => {
        const override = options?.resultOverrides?.get(rr.id)
        return override
          ? {
              ...rr,
              countsForParticipation: override.countsForParticipation,
              qualificationReason: override.qualificationReason,
            }
          : rr
      })

    for (const reg of raceRegs) {
      if (!reg.userId) continue
      const outcome = computeRegistrationOutcome({
        raceId: race.id,
        eventId: race.eventId,
        userId: reg.userId,
        iracingCustomerId: reg.user?.iracingCustomerId ?? null,
        eventRaceResults: scopedResults,
      })

      if (reg.resultOutcome !== outcome) {
        const list = regIdsByOutcome.get(outcome)
        if (list) {
          list.push(reg.id)
        } else {
          regIdsByOutcome.set(outcome, [reg.id])
        }
      }
    }
  }

  let updatedCount = 0
  const countsByOutcome: Partial<Record<RegistrationOutcome, number>> = {}

  for (const [outcome, ids] of regIdsByOutcome.entries()) {
    updatedCount += ids.length
    countsByOutcome[outcome] = ids.length
    if (!options?.dryRun) {
      await db.registration.updateMany({
        where: { id: { in: ids } },
        data: { resultOutcome: outcome },
      })
    }
  }

  return { updatedCount, countsByOutcome }
}

/**
 * Refreshes `Registration.resultOutcome` on any finalized (`COMPLETE` or `EXHAUSTED`)
 * races belonging to `eventId` (e.g., after an admin imports results for an event).
 */
export async function refreshFinalizedOutcomesForEvent(
  eventId: string,
  db: PrismaClient = prisma
): Promise<void> {
  if (!eventId || typeof db.race?.findMany !== 'function') {
    return
  }

  const finalizedRaces = await db.race.findMany({
    where: {
      eventId,
      resultsSyncStatus: {
        in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
      },
    },
    select: { id: true, eventId: true },
  })

  if (finalizedRaces && finalizedRaces.length > 0) {
    await updateRegistrationOutcomesForRaces(db, finalizedRaces)
  }
}

async function reconcileQualificationForResultIds(
  db: PrismaDbOrTx,
  raceResultIds: readonly string[],
  options?: { refreshOutcomesForAll?: boolean }
): Promise<{ upgradedCount: number }> {
  if (
    raceResultIds.length === 0 ||
    typeof db.raceResult?.findMany !== 'function' ||
    typeof db.raceResult?.update !== 'function'
  ) {
    return { upgradedCount: 0 }
  }

  const results = await db.raceResult.findMany({
    where: {
      id: { in: Array.from(new Set(raceResultIds)) },
    },
    select: {
      id: true,
      eventId: true,
      raceId: true,
      countsForParticipation: true,
      qualificationReason: true,
      drivers: {
        select: { custId: true },
      },
    },
  })

  if (!results || results.length === 0) {
    return { upgradedCount: 0 }
  }

  const hasNonSolo = results.some(
    (rr) => rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY
  )
  const srgCustIds = hasNonSolo ? await loadSrgCustIds(db) : new Set<number>()
  const affectedEventIds = new Set<string>()
  const affectedRaceIds = new Set<string>()
  let upgradedCount = 0

  for (const rr of results) {
    let qualificationChanged = false
    if (rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY) {
      const evalRes = evaluateParticipationQualification(true, rr.drivers, srgCustIds)
      if (
        evalRes.countsForParticipation !== rr.countsForParticipation ||
        evalRes.qualificationReason !== rr.qualificationReason
      ) {
        await db.raceResult.update({
          where: { id: rr.id },
          data: {
            countsForParticipation: evalRes.countsForParticipation,
            qualificationReason: evalRes.qualificationReason,
          },
        })
        qualificationChanged = true
        if (evalRes.qualificationReason === ParticipationQualification.QUALIFIED) {
          upgradedCount += 1
        }
      }
    }

    if (qualificationChanged || options?.refreshOutcomesForAll) {
      if (rr.eventId) affectedEventIds.add(rr.eventId)
      if (rr.raceId) affectedRaceIds.add(rr.raceId)
    }
  }

  if (
    (affectedEventIds.size > 0 || affectedRaceIds.size > 0) &&
    typeof db.race?.findMany === 'function'
  ) {
    const finalizedRaces = await db.race.findMany({
      where: {
        resultsSyncStatus: {
          in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
        },
        OR: [
          ...(affectedEventIds.size > 0 ? [{ eventId: { in: Array.from(affectedEventIds) } }] : []),
          ...(affectedRaceIds.size > 0 ? [{ id: { in: Array.from(affectedRaceIds) } }] : []),
        ],
      },
      select: { id: true, eventId: true },
    })

    if (finalizedRaces && finalizedRaces.length > 0) {
      await updateRegistrationOutcomesForRaces(db, finalizedRaces)
    }
  }

  return { upgradedCount }
}

/**
 * Re-evaluates stored non-solo `RaceResult` rows marked `INSUFFICIENT_SRG_DRIVERS`
 * against the latest `srgCustIds` (`User.iracingCustomerId ∪ TeamMember.custId` on
 * non-placeholder SRG teams) without issuing any iRacing API calls, upgrading
 * newly-qualifying rows to `QUALIFIED` and refreshing finalized `Registration.resultOutcome`.
 *
 * Performs a single indexed read and zero writes when no row changes.
 */
export async function reconcileInsufficientQualificationResults(
  db: PrismaClient = prisma
): Promise<{ upgradedCount: number }> {
  if (typeof db.raceResult?.findMany !== 'function') {
    return { upgradedCount: 0 }
  }

  const insufficientResults = await db.raceResult.findMany({
    where: {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    },
    select: {
      id: true,
      eventId: true,
      raceId: true,
      countsForParticipation: true,
      qualificationReason: true,
      drivers: {
        select: { custId: true },
      },
    },
  })

  if (!insufficientResults || insufficientResults.length === 0) {
    return { upgradedCount: 0 }
  }

  const srgCustIds = await loadSrgCustIds(db)
  const qualifyingResults: Array<{
    id: string
    eventId: string | null
    raceId: string | null
  }> = []

  for (const rr of insufficientResults) {
    const evalRes = evaluateParticipationQualification(true, rr.drivers, srgCustIds)
    if (
      evalRes.countsForParticipation &&
      evalRes.qualificationReason === ParticipationQualification.QUALIFIED
    ) {
      qualifyingResults.push({
        id: rr.id,
        eventId: rr.eventId,
        raceId: rr.raceId,
      })
    }
  }

  if (qualifyingResults.length === 0) {
    return { upgradedCount: 0 }
  }

  const applyUpgrade = async (tx: PrismaDbOrTx): Promise<void> => {
    const affectedEventIds = new Set<string>()
    const affectedRaceIds = new Set<string>()
    const qualifyingIds: string[] = []

    for (const rr of qualifyingResults) {
      qualifyingIds.push(rr.id)
      if (rr.eventId) affectedEventIds.add(rr.eventId)
      if (rr.raceId) affectedRaceIds.add(rr.raceId)
    }

    if (typeof tx.raceResult?.updateMany === 'function') {
      await tx.raceResult.updateMany({
        where: { id: { in: qualifyingIds } },
        data: {
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        },
      })
    } else if (typeof tx.raceResult?.update === 'function') {
      for (const id of qualifyingIds) {
        await tx.raceResult.update({
          where: { id },
          data: {
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
          },
        })
      }
    }

    if (
      (affectedEventIds.size > 0 || affectedRaceIds.size > 0) &&
      typeof tx.race?.findMany === 'function'
    ) {
      const finalizedRaces = await tx.race.findMany({
        where: {
          resultsSyncStatus: {
            in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
          },
          OR: [
            ...(affectedEventIds.size > 0
              ? [{ eventId: { in: Array.from(affectedEventIds) } }]
              : []),
            ...(affectedRaceIds.size > 0 ? [{ id: { in: Array.from(affectedRaceIds) } }] : []),
          ],
        },
        select: { id: true, eventId: true },
      })

      if (finalizedRaces && finalizedRaces.length > 0) {
        await updateRegistrationOutcomesForRaces(tx, finalizedRaces)
      }
    }
  }

  if (typeof db.$transaction === 'function') {
    await db.$transaction(async (tx) => applyUpgrade(tx))
  } else {
    await applyUpgrade(db)
  }

  return { upgradedCount: qualifyingResults.length }
}

/**
 * Retroactively links historical `RaceResultDriver` rows to a user when they set
 * or change their `iracingCustomerId`, clears stale `userId` links when they
 * change or remove their `iracingCustomerId`, and re-evaluates qualification and
 * finalized registration outcomes on affected results.
 */
export async function reconcileDriverLinksForUser(
  userId: string,
  iracingCustomerId: number | null,
  db: PrismaClient = prisma
): Promise<ReconcileDriverLinksResult> {
  if (!userId) {
    throw new Error('Invalid userId')
  }

  if (iracingCustomerId === null) {
    const clearLinks = async (tx: PrismaDbOrTx): Promise<ReconcileDriverLinksResult> => {
      const affectedResults =
        typeof tx.raceResult?.findMany === 'function'
          ? await tx.raceResult.findMany({
              where: {
                drivers: { some: { userId } },
              },
              select: { id: true },
            })
          : []

      const unlinked = await tx.raceResultDriver.updateMany({
        where: { userId },
        data: { userId: null },
      })

      if (unlinked.count > 0 && affectedResults && affectedResults.length > 0) {
        await reconcileQualificationForResultIds(
          tx,
          affectedResults.map((r) => r.id),
          { refreshOutcomesForAll: true }
        )
      }

      return { linkedCount: 0, unlinkedCount: unlinked.count }
    }

    return typeof db.$transaction === 'function'
      ? db.$transaction(async (tx) => clearLinks(tx))
      : clearLinks(db)
  }

  if (!Number.isSafeInteger(iracingCustomerId) || iracingCustomerId <= 0) {
    throw new Error(`Invalid iracingCustomerId: ${iracingCustomerId}`)
  }

  return db.$transaction(async (tx) => {
    const affectedResults =
      typeof tx.raceResult?.findMany === 'function'
        ? await tx.raceResult.findMany({
            where: {
              drivers: {
                some: {
                  OR: [
                    { userId, custId: { not: iracingCustomerId } },
                    { custId: iracingCustomerId },
                  ],
                },
              },
            },
            select: { id: true },
          })
        : []

    const unlinked = await tx.raceResultDriver.updateMany({
      where: {
        userId,
        custId: { not: iracingCustomerId },
      },
      data: { userId: null },
    })

    const linked = await tx.raceResultDriver.updateMany({
      where: {
        custId: iracingCustomerId,
        OR: [{ userId: null }, { userId: { not: userId } }],
      },
      data: { userId },
    })

    if ((unlinked.count > 0 || linked.count > 0) && affectedResults && affectedResults.length > 0) {
      await reconcileQualificationForResultIds(
        tx,
        affectedResults.map((r) => r.id),
        { refreshOutcomesForAll: true }
      )
    }

    return {
      linkedCount: linked.count,
      unlinkedCount: unlinked.count,
    }
  })
}

/**
 * Bulk-reconciles any unlinked `RaceResultDriver` rows (`userId: null`) whose `custId`
 * matches a known registered user, and re-evaluates any `INSUFFICIENT_SRG_DRIVERS`
 * results against current SRG team/user membership. Performs zero writes when nothing changes.
 */
export async function reconcileUnlinkedDriverLinks(
  users: ReadonlyArray<{ id: string; iracingCustomerId: number | null }>,
  db: PrismaClient = prisma
): Promise<{ linkedCount: number }> {
  const userIdByCustId = new Map<number, string>()
  for (const user of users) {
    if (
      user.iracingCustomerId !== null &&
      Number.isSafeInteger(user.iracingCustomerId) &&
      user.iracingCustomerId > 0
    ) {
      userIdByCustId.set(user.iracingCustomerId, user.id)
    }
  }

  let linkedCount = 0

  if (userIdByCustId.size > 0) {
    const unlinkedCustIds = await db.raceResultDriver.findMany({
      where: {
        userId: null,
        custId: { in: Array.from(userIdByCustId.keys()) },
      },
      select: { custId: true },
      distinct: ['custId'],
    })

    if (unlinkedCustIds.length > 0) {
      const linkedCustIdsList = unlinkedCustIds.map((r) => r.custId)
      const affectedResults =
        typeof db.raceResult?.findMany === 'function'
          ? await db.raceResult.findMany({
              where: {
                drivers: {
                  some: {
                    custId: { in: linkedCustIdsList },
                  },
                },
              },
              select: { id: true },
            })
          : []

      const updates = unlinkedCustIds
        .map(({ custId }) => {
          const userId = userIdByCustId.get(custId)
          if (!userId) return null
          return db.raceResultDriver.updateMany({
            where: { custId, userId: null },
            data: { userId },
          })
        })
        .filter((op): op is NonNullable<typeof op> => op !== null)

      if (updates.length > 0) {
        const results = updates.length === 1 ? [await updates[0]] : await db.$transaction(updates)
        linkedCount = results.reduce((sum, r) => sum + r.count, 0)

        if (linkedCount > 0 && affectedResults && affectedResults.length > 0) {
          await reconcileQualificationForResultIds(
            db,
            affectedResults.map((r) => r.id),
            { refreshOutcomesForAll: true }
          )
        }
      }
    }
  }

  await reconcileInsufficientQualificationResults(db)

  return { linkedCount }
}

/**
 * Performs a zero-API, idempotent local reconciliation across all stored historical
 * `RaceResultDriver`, `RaceResult`, and finalized `Race` / `Registration` records:
 * 1. Links any unlinked `RaceResultDriver` (`userId: null`) whose `custId` matches a `User`.
 * 2. Re-evaluates `RaceResult.countsForParticipation` & `qualificationReason` against current SRG
 *    membership (including downgrading legacy rows that had `< 2` SRG drivers on deploy).
 * 3. Populates or refreshes `Registration.resultOutcome` on every `COMPLETE` / `EXHAUSTED` race.
 *
 * When `dryRun: true`, computes and logs every pending change without writing to the database.
 */
export async function reconcileExistingRaceResultsAndOutcomes(
  options?: ReconcileExistingOptions
): Promise<ReconcileExistingResult> {
  const startedAt = performance.now()
  const dryRun = options?.dryRun ?? false
  const since = options?.since
  const until = options?.until
  const db = options?.db ?? prisma

  const buildInvalidResult = (error: string): ReconcileExistingResult => ({
    success: false,
    dryRun,
    driverLinksUpdated: 0,
    resultsChecked: 0,
    resultsUpgraded: 0,
    resultsDowngraded: 0,
    resultsReclassified: 0,
    racesChecked: 0,
    outcomesUpdated: 0,
    outcomesByTarget: {},
    durationMs: Math.round(performance.now() - startedAt),
    error,
  })

  if (since !== undefined && Number.isNaN(since.getTime())) {
    return buildInvalidResult('Invalid since date.')
  }
  if (until !== undefined && Number.isNaN(until.getTime())) {
    return buildInvalidResult('Invalid until date.')
  }
  if (since && until && since.getTime() > until.getTime()) {
    return buildInvalidResult(
      `Invalid date range: since (${since.toISOString()}) must be on or before until (${until.toISOString()}).`
    )
  }

  const startTimeFilter =
    since || until
      ? { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) }
      : undefined

  try {
    let driverLinksUpdated = 0
    let resultsChecked = 0
    let resultsUpgraded = 0
    let resultsDowngraded = 0
    let resultsReclassified = 0
    let racesChecked = 0
    let outcomesUpdated = 0
    let outcomesByTarget: Partial<Record<RegistrationOutcome, number>> = {}

    const runWork = async (tx: PrismaDbOrTx): Promise<void> => {
      // Step A: Catch up any unlinked RaceResultDriver rows for registered users
      const users = await tx.user.findMany({
        where: { iracingCustomerId: { not: null } },
        select: { id: true, iracingCustomerId: true },
      })
      const userIdByCustId = new Map<number, string>()
      for (const user of users) {
        if (
          user.iracingCustomerId !== null &&
          Number.isSafeInteger(user.iracingCustomerId) &&
          user.iracingCustomerId > 0
        ) {
          userIdByCustId.set(user.iracingCustomerId, user.id)
        }
      }

      if (userIdByCustId.size > 0) {
        const unlinkedDrivers = await tx.raceResultDriver.findMany({
          where: {
            userId: null,
            custId: { in: Array.from(userIdByCustId.keys()) },
            ...(startTimeFilter ? { raceResult: { startTime: startTimeFilter } } : {}),
          },
          select: { id: true, custId: true },
        })

        const driverIdsByUserId = new Map<string, string[]>()
        for (const driver of unlinkedDrivers) {
          const matchedUserId = userIdByCustId.get(driver.custId)
          if (!matchedUserId) continue
          driverLinksUpdated += 1
          const ids = driverIdsByUserId.get(matchedUserId)
          if (ids) {
            ids.push(driver.id)
          } else {
            driverIdsByUserId.set(matchedUserId, [driver.id])
          }
        }

        if (!dryRun) {
          for (const [userId, ids] of driverIdsByUserId.entries()) {
            await tx.raceResultDriver.updateMany({
              where: { id: { in: ids }, userId: null },
              data: { userId },
            })
          }
        }
      }

      // Step B: Re-evaluate RaceResult qualification against current SRG membership
      const srgCustIds = await loadSrgCustIds(tx)
      const storedResults = await tx.raceResult.findMany({
        where: startTimeFilter ? { startTime: startTimeFilter } : undefined,
        select: {
          id: true,
          subsessionId: true,
          iracingTeamId: true,
          eventName: true,
          startTime: true,
          countsForParticipation: true,
          qualificationReason: true,
          drivers: {
            select: { custId: true },
          },
        },
      })

      resultsChecked = storedResults.length
      const resultOverrides = new Map<string, ParticipationQualificationResult>()
      const resultIdsByTarget = new Map<ParticipationQualification, string[]>()

      for (const rr of storedResults) {
        const isTeamEvent =
          rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY && rr.iracingTeamId < 0
        const evalRes = evaluateParticipationQualification(isTeamEvent, rr.drivers, srgCustIds)

        if (
          evalRes.countsForParticipation !== rr.countsForParticipation ||
          evalRes.qualificationReason !== rr.qualificationReason
        ) {
          resultOverrides.set(rr.id, evalRes)
          if (evalRes.countsForParticipation && !rr.countsForParticipation) {
            resultsUpgraded += 1
          } else if (!evalRes.countsForParticipation && rr.countsForParticipation) {
            resultsDowngraded += 1
          } else {
            resultsReclassified += 1
          }

          const bucket = resultIdsByTarget.get(evalRes.qualificationReason)
          if (bucket) {
            bucket.push(rr.id)
          } else {
            resultIdsByTarget.set(evalRes.qualificationReason, [rr.id])
          }

          logger.info(
            {
              dryRun,
              subsessionId: rr.subsessionId,
              eventName: rr.eventName,
              startTime: rr.startTime,
              fromReason: rr.qualificationReason,
              toReason: evalRes.qualificationReason,
            },
            `${dryRun ? '[DRY RUN] ' : ''}Reconciling RaceResult qualification: ${rr.eventName} (subsession ${rr.subsessionId}: ${rr.qualificationReason} -> ${evalRes.qualificationReason})`
          )
        }
      }

      if (!dryRun) {
        for (const [targetReason, ids] of resultIdsByTarget.entries()) {
          await tx.raceResult.updateMany({
            where: { id: { in: ids } },
            data: {
              countsForParticipation: targetReason === ParticipationQualification.QUALIFIED,
              qualificationReason: targetReason,
            },
          })
        }
      }

      // Step C: Populate / refresh Registration.resultOutcome across finalized races
      const finalizedRaces = await tx.race.findMany({
        where: {
          resultsSyncStatus: {
            in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
          },
          ...(startTimeFilter ? { startTime: startTimeFilter } : {}),
        },
        select: { id: true, eventId: true },
      })

      racesChecked = finalizedRaces.length
      const outcomeSummary = await updateRegistrationOutcomesForRaces(tx, finalizedRaces, {
        dryRun,
        resultOverrides: dryRun ? resultOverrides : undefined,
      })
      outcomesUpdated = outcomeSummary.updatedCount
      outcomesByTarget = outcomeSummary.countsByOutcome
    }

    if (!dryRun && typeof db.$transaction === 'function') {
      await db.$transaction(async (tx) => runWork(tx))
    } else {
      await runWork(db)
    }

    return {
      success: true,
      dryRun,
      driverLinksUpdated,
      resultsChecked,
      resultsUpgraded,
      resultsDowngraded,
      resultsReclassified,
      racesChecked,
      outcomesUpdated,
      outcomesByTarget,
      durationMs: Math.round(performance.now() - startedAt),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error({ err: error, dryRun }, 'Zero-API race results reconciliation failed')
    return {
      success: false,
      dryRun,
      driverLinksUpdated: 0,
      resultsChecked: 0,
      resultsUpgraded: 0,
      resultsDowngraded: 0,
      resultsReclassified: 0,
      racesChecked: 0,
      outcomesUpdated: 0,
      outcomesByTarget: {},
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    }
  }
}

const DENTISTRY_DURATION_ROUND_MINS = 5
const MAX_PG_INT4 = 2_147_483_647

function normalizeSplitCount(value: number | null | undefined): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_PG_INT4
    ? value
    : null
}

/**
 * Checks whether a finished, non-disqualified, qualifying `RaceResult` is eligible
 * for a Podium or Dentistry trophy. Uses the inclusive 5-minute-ceiled duration
 * rule so boundary Dentistry finishes are backfilled consistently.
 */
export function isTrophySplitBackfillCandidate(row: {
  isFinished: boolean
  isDisqualified: boolean
  finishPositionInClass: number
  incidents: number
  raceDurationMins: number | null
}): boolean {
  if (!row.isFinished || row.isDisqualified) return false
  if (getPodiumTier(row) !== null) return true
  if (
    row.raceDurationMins == null ||
    !Number.isFinite(row.raceDurationMins) ||
    row.raceDurationMins <= 0 ||
    !Number.isFinite(row.incidents) ||
    row.incidents < 0
  ) {
    return false
  }
  const effectiveDurationMins =
    Math.ceil(row.raceDurationMins / DENTISTRY_DURATION_ROUND_MINS) * DENTISTRY_DURATION_ROUND_MINS
  return row.incidents * 60 <= DENTISTRY_THRESHOLDS.BRONZE * effectiveDurationMins
}

/**
 * Targeted historical backfill for `RaceResult.splitCount`:
 * 1. Finds qualifying, finished, non-disqualified trophy-eligible `RaceResult` rows
 *    where `splitCount IS NULL` (optionally bounded by `since` / `until`).
 * 2. Deduplicates by `subsessionId` so each unique timeslot split is fetched once
 *    from iRacing `/data/results/get`.
 * 3. Updates `splitCount` across all `splitCount IS NULL` rows sharing that
 *    `subsessionId` (skipped when `dryRun: true`).
 *
 * Completely idempotent: re-running skips rows that already have `splitCount`.
 */
export async function backfillMissingSplitCounts(
  options?: BackfillSplitCountsOptions
): Promise<BackfillSplitCountsResult> {
  const startedAt = performance.now()
  const dryRun = options?.dryRun ?? false
  const since = options?.since
  const until = options?.until
  const paceDelayMs = Math.max(0, Math.floor(options?.paceDelayMs ?? 0))
  const db = options?.db ?? prisma
  const fetchSubsession = options?.fetchSubsessionFn ?? fetchSubsessionResult

  const buildErrorResult = (error: string): BackfillSplitCountsResult => ({
    success: false,
    dryRun,
    candidatesChecked: 0,
    subsessionsQueued: 0,
    subsessionsFetched: 0,
    subsessionsUpdated: 0,
    subsessionsUnavailable: 0,
    rowsUpdated: 0,
    errorsCount: 0,
    durationMs: Math.round(performance.now() - startedAt),
    error,
  })

  if (!options?.fetchSubsessionFn && !features.iracingSync) {
    return buildErrorResult('iRacing integration is not enabled')
  }
  if (since !== undefined && Number.isNaN(since.getTime())) {
    return buildErrorResult('Invalid since date.')
  }
  if (until !== undefined && Number.isNaN(until.getTime())) {
    return buildErrorResult('Invalid until date.')
  }
  if (since && until && since.getTime() > until.getTime()) {
    return buildErrorResult(
      `Invalid date range: since (${since.toISOString()}) must be on or before until (${until.toISOString()}).`
    )
  }

  const startTimeFilter =
    since || until
      ? { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) }
      : undefined

  try {
    const rawCandidates = await db.raceResult.findMany({
      where: {
        splitCount: null,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        ...(startTimeFilter ? { startTime: startTimeFilter } : {}),
        OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
      },
      select: {
        subsessionId: true,
        eventName: true,
        isFinished: true,
        isDisqualified: true,
        finishPositionInClass: true,
        incidents: true,
        raceDurationMins: true,
      },
      orderBy: { startTime: 'desc' },
    })

    const trophyCandidates = rawCandidates.filter(isTrophySplitBackfillCandidate)
    const subsessionsById = new Map<number, { rowCount: number; eventName: string }>()
    for (const row of trophyCandidates) {
      const existing = subsessionsById.get(row.subsessionId)
      if (existing) {
        existing.rowCount += 1
      } else {
        subsessionsById.set(row.subsessionId, {
          rowCount: 1,
          eventName: row.eventName,
        })
      }
    }

    const queue = Array.from(subsessionsById.entries())
    const dryRunRowCountBySubsession = new Map<number, number>()
    if (dryRun && queue.length > 0 && typeof db.raceResult.groupBy === 'function') {
      const grouped = await db.raceResult.groupBy({
        by: ['subsessionId'],
        where: {
          subsessionId: { in: queue.map(([subsessionId]) => subsessionId) },
          splitCount: null,
        },
        _count: { _all: true },
      })
      if (Array.isArray(grouped)) {
        for (const entry of grouped) {
          dryRunRowCountBySubsession.set(entry.subsessionId, entry._count._all)
        }
      }
    }

    let subsessionsFetched = 0
    let subsessionsUpdated = 0
    let subsessionsUnavailable = 0
    let rowsUpdated = 0
    let errorsCount = 0

    for (let idx = 0; idx < queue.length; idx += 1) {
      const [subsessionId, meta] = queue[idx]
      if (paceDelayMs > 0 && idx > 0) {
        await sleep(paceDelayMs)
      }

      try {
        const subsession = await fetchSubsession(subsessionId)
        subsessionsFetched += 1

        const validSplitCount = normalizeSplitCount(subsession?.splitCount)

        if (validSplitCount === null) {
          subsessionsUnavailable += 1
          logger.info(
            {
              progress: `${idx + 1}/${queue.length}`,
              subsessionId,
              eventName: meta.eventName,
              dryRun,
            },
            `[${idx + 1}/${queue.length}] No splitCount available from iRacing for subsession ${subsessionId} (${meta.eventName})`
          )
          continue
        }

        if (dryRun) {
          const targetRowCount = dryRunRowCountBySubsession.get(subsessionId) ?? meta.rowCount
          if (targetRowCount > 0) {
            subsessionsUpdated += 1
          }
          rowsUpdated += targetRowCount
          logger.info(
            {
              progress: `${idx + 1}/${queue.length}`,
              subsessionId,
              eventName: meta.eventName,
              splitCount: validSplitCount,
              rowCount: targetRowCount,
              dryRun: true,
            },
            `[DRY RUN] [${idx + 1}/${queue.length}] Would set splitCount=${validSplitCount} on ${targetRowCount} row(s) for subsession ${subsessionId} (${meta.eventName})`
          )
        } else {
          const updateRes = await db.raceResult.updateMany({
            where: { subsessionId, splitCount: null },
            data: { splitCount: validSplitCount },
          })
          if (updateRes.count > 0) {
            subsessionsUpdated += 1
          }
          rowsUpdated += updateRes.count
          logger.info(
            {
              progress: `${idx + 1}/${queue.length}`,
              subsessionId,
              eventName: meta.eventName,
              splitCount: validSplitCount,
              rowsUpdated: updateRes.count,
            },
            `[${idx + 1}/${queue.length}] Set splitCount=${validSplitCount} on ${updateRes.count} row(s) for subsession ${subsessionId} (${meta.eventName})`
          )
        }
      } catch (err) {
        errorsCount += 1
        logger.error(
          {
            err,
            progress: `${idx + 1}/${queue.length}`,
            subsessionId,
            eventName: meta.eventName,
            dryRun,
          },
          `[${idx + 1}/${queue.length}] Failed to backfill splitCount for subsession ${subsessionId} (${meta.eventName})`
        )
      }
    }

    if (!dryRun && !options?.skipRevalidate && rowsUpdated > 0) {
      safeRevalidateResultsPages()
    }

    return {
      success: true,
      dryRun,
      candidatesChecked: trophyCandidates.length,
      subsessionsQueued: queue.length,
      subsessionsFetched,
      subsessionsUpdated,
      subsessionsUnavailable,
      rowsUpdated,
      errorsCount,
      durationMs: Math.round(performance.now() - startedAt),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error({ err: error, dryRun }, 'Targeted trophy splitCount backfill failed')
    return buildErrorResult(message)
  }
}

/**
 * Orchestrates automated post-race iRacing results ingestion (or historical backfill
 * when called with `source: BACKFILL` and `lookbackHours: null`).
 *
 * Coalesces overlapping automated cron runs in-process so concurrent triggers cannot
 * run duplicate iRacing searches simultaneously.
 */
export async function runRaceResultsSync(
  options?: RunRaceResultsSyncOptions
): Promise<RaceResultsSyncResult> {
  if (!features.iracingSync) {
    return { success: false as const, error: 'iRacing integration is not enabled' }
  }

  const source = options?.source ?? RaceResultSource.AUTO_SYNC
  const shouldCoalesce =
    source === RaceResultSource.AUTO_SYNC &&
    !options?.dryRun &&
    !options?.db &&
    options?.eventId === undefined

  if (shouldCoalesce && inFlightResultsSyncPromise) {
    logger.info('iRacing results sync already in progress; reusing in-flight sync')
    return inFlightResultsSyncPromise
  }

  const syncPromise = executeRaceResultsSync(options).finally(() => {
    if (shouldCoalesce && inFlightResultsSyncPromise === syncPromise) {
      inFlightResultsSyncPromise = null
    }
  })

  if (shouldCoalesce) {
    inFlightResultsSyncPromise = syncPromise
  }

  return syncPromise
}

function toPlannerRaceMatchRefs(races: readonly CandidateRace[]): PlannerRaceMatchRef[] {
  return races.map((race) => ({
    id: race.id,
    startTime: race.startTime,
    endTime: race.endTime,
    event: {
      id: race.event.id,
      name: race.event.name,
      track: race.event.track ?? '',
      trackConfig: race.event.trackConfig ?? null,
      seriesId: race.event.seriesId,
      seasonId: race.event.seasonId,
      durationMins: race.event.durationMins,
      races:
        race.event.races && race.event.races.length > 0
          ? race.event.races.map((r) => ({ id: r.id, startTime: r.startTime }))
          : [{ id: race.id, startTime: race.startTime }],
    },
  }))
}

function findMatchingPlannerRaceForSummary(
  summary: IRacingSeriesResultSummary,
  plannerRaces: readonly PlannerRaceMatchRef[]
): PlannerRaceMatchRef | null {
  const subStartMs = new Date(summary.startTime).getTime()
  if (Number.isNaN(subStartMs)) return null

  let bestSynced: { race: PlannerRaceMatchRef; delta: number } | null = null
  let bestManual: { race: PlannerRaceMatchRef; delta: number } | null = null

  for (const race of plannerRaces) {
    if (!isWithinTimeslotWindow(subStartMs, race.startTime)) continue
    if (!isClosestRaceInEvent(race, subStartMs, race.event.races)) continue
    const delta = Math.abs(subStartMs - race.startTime.getTime())

    if (race.event.seriesId !== null) {
      if (summary.seriesId > 0 && summary.seriesId !== race.event.seriesId) continue
      if (
        race.event.seasonId !== null &&
        summary.seasonId > 0 &&
        summary.seasonId !== race.event.seasonId
      ) {
        continue
      }
      if (!bestSynced || delta < bestSynced.delta) {
        bestSynced = { race, delta }
      }
    } else if (doesTrackMatch(summary.trackName, race.event.track, summary.trackConfig)) {
      if (!bestManual || delta < bestManual.delta) {
        bestManual = { race, delta }
      }
    }
  }

  return bestSynced?.race ?? bestManual?.race ?? null
}

function findMatchingPlannerRaceForSubsession(
  subsession: IRacingSubsessionResult,
  plannerRaces: readonly PlannerRaceMatchRef[]
): PlannerRaceMatchRef | null {
  const subStartMs = new Date(subsession.startTime).getTime()
  if (Number.isNaN(subStartMs)) return null

  let bestSynced: { race: PlannerRaceMatchRef; delta: number } | null = null
  let bestManual: { race: PlannerRaceMatchRef; delta: number } | null = null

  for (const race of plannerRaces) {
    if (!isWithinTimeslotWindow(subStartMs, race.startTime)) continue
    if (!isClosestRaceInEvent(race, subStartMs, race.event.races)) continue
    const delta = Math.abs(subStartMs - race.startTime.getTime())

    if (race.event.seriesId !== null) {
      if (
        subsession.seriesId !== null &&
        subsession.seriesId > 0 &&
        subsession.seriesId !== race.event.seriesId
      ) {
        continue
      }
      if (
        race.event.seasonId !== null &&
        subsession.seasonId !== null &&
        subsession.seasonId > 0 &&
        subsession.seasonId !== race.event.seasonId
      ) {
        continue
      }
      if (!bestSynced || delta < bestSynced.delta) {
        bestSynced = { race, delta }
      }
    } else if (matchesManualEventGuards(subsession, race, race.event.races)) {
      if (!bestManual || delta < bestManual.delta) {
        bestManual = { race, delta }
      }
    }
  }

  return bestSynced?.race ?? bestManual?.race ?? null
}

function collectRegisteredEventCustIds(
  race: CandidateRace,
  racesByEventId: ReadonlyMap<string, CandidateRace[]>
): number[] {
  const custIds = new Set<number>()
  for (const reg of race.registrations) {
    const cid = reg.user?.iracingCustomerId
    if (cid !== null && cid !== undefined && Number.isSafeInteger(cid) && cid > 0) {
      custIds.add(cid)
    }
  }
  for (const evRace of race.event.races ?? []) {
    for (const reg of evRace.registrations ?? []) {
      const cid = reg.user?.iracingCustomerId
      if (cid !== null && cid !== undefined && Number.isSafeInteger(cid) && cid > 0) {
        custIds.add(cid)
      }
    }
  }
  for (const sibling of racesByEventId.get(race.event.id) ?? []) {
    for (const reg of sibling.registrations) {
      const cid = reg.user?.iracingCustomerId
      if (cid !== null && cid !== undefined && Number.isSafeInteger(cid) && cid > 0) {
        custIds.add(cid)
      }
    }
  }
  return Array.from(custIds)
}

async function executeRaceResultsSync(
  options?: RunRaceResultsSyncOptions
): Promise<RaceResultsSyncResult> {
  const syncStart = performance.now()
  const now = options?.now ?? new Date()
  const source = options?.source ?? RaceResultSource.AUTO_SYNC
  const isBackfill = source === RaceResultSource.BACKFILL
  const dryRun = options?.dryRun ?? false
  const dryRunPrefix = dryRun ? '[DRY RUN] ' : ''
  const paceDelayMs = options?.paceDelayMs ?? 0
  const db = options?.db ?? prisma
  const includeStatuses = options?.includeStatuses ?? [ResultsSyncStatus.PENDING]
  const lookbackHours =
    options?.lookbackHours !== undefined
      ? options.lookbackHours
      : isBackfill
        ? null
        : RESULTS_SYNC_LOOKBACK_HOURS
  const isTargetedEvent = options?.eventId !== undefined
  const isAutoSyncGlobal = source === RaceResultSource.AUTO_SYNC && !isTargetedEvent

  try {
    if (options?.since !== undefined && Number.isNaN(options.since.getTime())) {
      return {
        success: false as const,
        error: 'Invalid since date.',
      }
    }
    if (options?.until !== undefined && Number.isNaN(options.until.getTime())) {
      return {
        success: false as const,
        error: 'Invalid until date.',
      }
    }
    if (options?.since && options?.until && options.since.getTime() > options.until.getTime()) {
      return {
        success: false as const,
        error: `Invalid date range: since (${options.since.toISOString()}) must be on or before until (${options.until.toISOString()}).`,
      }
    }

    const queryCeilingDate =
      options?.until && options.until.getTime() < now.getTime() ? options.until : now

    const activeLookbackCutoff =
      lookbackHours !== null ? new Date(now.getTime() - lookbackHours * MS_PER_HOUR) : null

    const graceHoursExtra = RESULTS_SYNC_EXHAUST_GRACE_HOURS - RESULTS_SYNC_LOOKBACK_HOURS
    let queryFloorDate: Date | undefined
    if (lookbackHours !== null) {
      queryFloorDate = new Date(now.getTime() - (lookbackHours + graceHoursExtra) * MS_PER_HOUR)
    }
    if (options?.since) {
      queryFloorDate =
        queryFloorDate && queryFloorDate > options.since ? queryFloorDate : options.since
    }

    // 1. Fast DB-gated query using Race(resultsSyncStatus, endTime) index.
    //    Includes BOTH synced and manual events that have user registrations.
    const candidateRaces: CandidateRace[] = await db.race.findMany({
      where: {
        ...(options?.eventId !== undefined ? { eventId: options.eventId } : {}),
        resultsSyncStatus: { in: includeStatuses },
        endTime: {
          lte: queryCeilingDate,
          ...(queryFloorDate ? { gte: queryFloorDate } : {}),
        },
        event: {
          races: {
            some: {
              registrations: {
                some: {
                  userId: { not: null },
                },
              },
            },
          },
        },
      },
      orderBy: { startTime: 'asc' },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        resultsSyncStatus: true,
        event: {
          select: {
            id: true,
            name: true,
            track: true,
            trackConfig: true,
            seriesId: true,
            seasonId: true,
            durationMins: true,
            races: {
              select: {
                id: true,
                startTime: true,
                registrations: {
                  where: { userId: { not: null } },
                  select: {
                    userId: true,
                    user: {
                      select: {
                        iracingCustomerId: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        registrations: {
          where: {
            OR: [{ teamId: { not: null } }, { userId: { not: null } }],
          },
          select: {
            id: true,
            userId: true,
            resultOutcome: true,
            user: {
              select: {
                iracingCustomerId: true,
              },
            },
            team: {
              select: { id: true, iracingTeamId: true },
            },
          },
        },
        raceResults: {
          select: { iracingTeamId: true },
        },
      },
    })

    // 2. Partition into expired races (24-25h grace window) vs active races,
    //    finalizing expired races without issuing iRacing API calls.
    const expiredRaces: CandidateRace[] = []
    const activeRaces: CandidateRace[] = []

    for (const race of candidateRaces) {
      if (activeLookbackCutoff && race.endTime < activeLookbackCutoff) {
        expiredRaces.push(race)
      } else {
        activeRaces.push(race)
      }
    }

    let racesCompleted = 0
    let racesExhausted = 0

    if (!dryRun && expiredRaces.length > 0) {
      for (const race of expiredRaces) {
        const hasExistingResults = race.raceResults.length > 0
        const nextStatus =
          hasExistingResults || race.resultsSyncStatus === ResultsSyncStatus.COMPLETE
            ? ResultsSyncStatus.COMPLETE
            : ResultsSyncStatus.EXHAUSTED
        await db.race.update({
          where: { id: race.id },
          data: {
            ...(nextStatus !== race.resultsSyncStatus ? { resultsSyncStatus: nextStatus } : {}),
            resultsLastCheckedAt: now,
            ...(nextStatus === ResultsSyncStatus.COMPLETE && nextStatus !== race.resultsSyncStatus
              ? { resultsSyncedAt: now }
              : {}),
          },
        })
        if (nextStatus !== race.resultsSyncStatus) {
          if (nextStatus === ResultsSyncStatus.COMPLETE) {
            racesCompleted += 1
          } else {
            racesExhausted += 1
          }
        }
      }

      await updateRegistrationOutcomesForRaces(
        db,
        expiredRaces.map((r) => ({ id: r.id, eventId: r.event.id }))
      )
    }

    // 3. Determine whether Pass 1 (team_id sweep) should execute:
    //    - Targeted event sync: only when activeRaces exist
    //    - Backfill: when activeRaces exist OR a valid --since <= queryCeilingDate range is specified
    //    - Automated cron: when activeRaces exist OR >= 4 hours elapsed since last DB RESULTS_SWEEP
    let shouldRunTeamSweep = false
    let isPeriodicCatchAllOnly = false

    if (isTargetedEvent) {
      shouldRunTeamSweep = activeRaces.length > 0
    } else if (isBackfill) {
      const hasValidSinceRange =
        options?.since !== undefined && options.since.getTime() <= queryCeilingDate.getTime()
      shouldRunTeamSweep = activeRaces.length > 0 || hasValidSinceRange
    } else if (activeRaces.length > 0) {
      shouldRunTeamSweep = true
    } else {
      const lastSweep =
        typeof db.syncLog?.findFirst === 'function'
          ? await db.syncLog.findFirst({
              where: {
                source: SyncSource.RESULTS_SWEEP,
                status: SyncStatus.SUCCESS,
              },
              orderBy: { endTime: 'desc' },
              select: { endTime: true, startTime: true },
            })
          : null

      const lastSweepTime = lastSweep ? (lastSweep.endTime ?? lastSweep.startTime) : null
      const sweepIntervalMs = RESULTS_TEAM_SWEEP_INTERVAL_HOURS * MS_PER_HOUR
      const elapsedSinceLastSweepMs = lastSweepTime
        ? now.getTime() - lastSweepTime.getTime()
        : Number.POSITIVE_INFINITY

      if (elapsedSinceLastSweepMs >= sweepIntervalMs) {
        shouldRunTeamSweep = true
        isPeriodicCatchAllOnly = true
      }
    }

    if (!shouldRunTeamSweep && activeRaces.length === 0) {
      const durationMs = Math.round(performance.now() - syncStart)
      if (expiredRaces.length > 0) {
        logger.info(
          {
            source,
            dryRun,
            expiredProcessed: expiredRaces.length,
            racesCompleted,
            racesExhausted,
            durationMs,
          },
          'Finalized expired pending races without iRacing API calls'
        )
        return {
          success: true,
          skipped: false,
          dryRun,
          racesChecked: expiredRaces.length,
          racesCompleted,
          racesExhausted,
          subsessionsFetched: 0,
          resultsMatched: 0,
          resultsCreated: 0,
          resultsUpdated: 0,
          errorsCount: 0,
          durationMs,
          matches: [],
        }
      }

      if (isBackfill) {
        logger.info(
          { source, dryRun, candidateRacesCount: 0, durationMs },
          `${dryRunPrefix}No candidate races found to backfill`
        )
      } else {
        logger.debug({ source, durationMs }, 'No pending races for results sync (fast no-op)')
      }
      return {
        success: true,
        skipped: true,
        dryRun,
        racesChecked: 0,
        racesCompleted: 0,
        racesExhausted: 0,
        subsessionsFetched: 0,
        resultsMatched: 0,
        resultsCreated: 0,
        resultsUpdated: 0,
        errorsCount: 0,
        durationMs,
        matches: [],
      }
    }

    if (isBackfill && activeRaces.length > 0) {
      const distinctEventsCount = new Set(activeRaces.map((r) => r.event.id)).size
      logger.info(
        {
          candidateRacesCount: activeRaces.length,
          distinctEventsCount,
          dryRun,
        },
        `${dryRunPrefix}Found ${activeRaces.length} candidate race(s) across ${distinctEventsCount} event(s) to backfill`
      )
    }

    // 4. Preload non-placeholder SRG teams, enrolled users, SRG team members (rule 1A), and car classes once
    const [registeredTeams, enrolledUsers, srgTeamMembers, carClasses] = await Promise.all([
      db.team.findMany({
        where: REAL_TEAM_WHERE,
        select: { id: true, iracingTeamId: true, name: true },
      }),
      db.user.findMany({
        where: { iracingCustomerId: { not: null } },
        select: { id: true, name: true, iracingCustomerId: true },
      }),
      typeof db.teamMember?.findMany === 'function'
        ? db.teamMember.findMany({
            where: {
              teams: {
                some: REAL_TEAM_WHERE,
              },
            },
            select: { custId: true },
          })
        : Promise.resolve([]),
      db.carClass.findMany({
        select: { id: true, externalId: true, name: true, shortName: true, alias: true },
      }),
    ])

    const registeredTeamsByIracingId = new Map<number, RegisteredTeamRef>(
      registeredTeams.map((team) => [team.iracingTeamId, team])
    )
    const userIdByCustId = new Map<number, string>()
    const userNameByCustId = new Map<number, string>()
    const srgCustIds = new Set<number>()

    for (const user of enrolledUsers) {
      if (user.iracingCustomerId !== null) {
        userIdByCustId.set(user.iracingCustomerId, user.id)
        if (Number.isSafeInteger(user.iracingCustomerId) && user.iracingCustomerId > 0) {
          srgCustIds.add(user.iracingCustomerId)
        }
        const trimmedName = user.name?.trim()
        if (trimmedName) {
          userNameByCustId.set(user.iracingCustomerId, trimmedName)
        }
      }
    }
    for (const tm of srgTeamMembers ?? []) {
      if (Number.isSafeInteger(tm.custId) && tm.custId > 0) {
        srgCustIds.add(tm.custId)
      }
    }

    const carClassIdByExternalId = new Map(carClasses.map((cc) => [cc.externalId, cc.id]))
    const carClassDisplayNameByExternalId = new Map<number, string>()
    for (const cc of carClasses) {
      if (typeof cc.name === 'string' || typeof cc.alias === 'string') {
        const displayName = getCarClassDisplayName({
          alias: cc.alias,
          shortName: cc.shortName,
          name: cc.name ?? '',
        })
        if (displayName) {
          carClassDisplayNameByExternalId.set(cc.externalId, displayName)
        }
      }
    }

    if (registeredTeamsByIracingId.size === 0 && activeRaces.length === 0) {
      const durationMs = Math.round(performance.now() - syncStart)
      logger.warn(
        { source, pendingRaces: activeRaces.length },
        'No registered iRacing teams found; skipping results sync'
      )
      return {
        success: true,
        skipped: true,
        dryRun,
        racesChecked: expiredRaces.length,
        racesCompleted,
        racesExhausted,
        subsessionsFetched: 0,
        resultsMatched: 0,
        resultsCreated: 0,
        resultsUpdated: 0,
        errorsCount: 0,
        durationMs,
        matches: [],
      }
    }

    // Group active races by event so overlapping timeslot windows disambiguate cleanly.
    const racesByEventId = new Map<string, CandidateRace[]>()
    for (const race of activeRaces) {
      const list = racesByEventId.get(race.event.id)
      if (list) {
        list.push(race)
      } else {
        racesByEventId.set(race.event.id, [race])
      }
    }

    // In-run caches avoid duplicate iRacing API calls across Pass 1 and Pass 2.
    const searchCache = new Map<string, Promise<IRacingSeriesResultSummary[]>>()
    const subsessionCache = new Map<number, Promise<IRacingSubsessionResult | null>>()
    let subsessionsFetched = 0
    let uncachedSearches = 0

    const getSeriesResultsCached = async (searchParams: {
      seriesId?: number
      teamId?: number
      custId?: number
      windowStart: Date
      windowEnd: Date
    }): Promise<IRacingSeriesResultSummary[]> => {
      const cacheKey = `${searchParams.seriesId ?? ''}|${searchParams.teamId ?? ''}|${searchParams.custId ?? ''}|${searchParams.windowStart.toISOString()}|${searchParams.windowEnd.toISOString()}`
      const cached = searchCache.get(cacheKey)
      if (cached) {
        return cached
      }

      if (paceDelayMs > 0 && uncachedSearches > 0) {
        await sleep(paceDelayMs)
      }
      uncachedSearches += 1

      const promise = searchSeriesResults({
        seriesId: searchParams.seriesId,
        teamId: searchParams.teamId,
        custId: searchParams.custId,
        startRangeBegin: searchParams.windowStart,
        startRangeEnd: searchParams.windowEnd,
        officialOnly: true,
      })
      searchCache.set(cacheKey, promise)
      return promise
    }

    const getSubsessionCached = (subsessionId: number): Promise<IRacingSubsessionResult | null> => {
      const cached = subsessionCache.get(subsessionId)
      if (cached) {
        return cached
      }
      subsessionsFetched += 1
      const promise = fetchSubsessionResult(subsessionId)
      subsessionCache.set(subsessionId, promise)
      return promise
    }

    let resultsMatched = 0
    let resultsCreated = 0
    let resultsUpdated = 0
    let errorsCount = 0
    const matches: MatchedRaceResultSummary[] = []

    const windowBeforeMs = RESULTS_WINDOW_BEFORE_MINS * MS_PER_MINUTE
    const windowAfterMs = RESULTS_WINDOW_AFTER_MINS * MS_PER_MINUTE
    const completeGraceMs = RESULTS_SYNC_COMPLETE_GRACE_MINS * MS_PER_MINUTE
    const exhaustCutoffMs = RESULTS_SYNC_LOOKBACK_HOURS * MS_PER_HOUR

    // Shared in-run deduplication and tracking across Pass 1 and Pass 2
    const upsertedKeysThisRun = new Set<string>()
    const matchedCustIdsByEventId = new Map<string, Set<number>>()
    const matchedTeamIdsByRaceId = new Map<string, Set<number>>()
    const hadFetchErrorByRaceId = new Map<string, boolean>()

    const recordMatchedDriversForEvent = (
      eventId: string | null,
      drivers: readonly IRacingResultDriver[]
    ) => {
      if (!eventId) return
      let set = matchedCustIdsByEventId.get(eventId)
      if (!set) {
        set = new Set()
        matchedCustIdsByEventId.set(eventId, set)
      }
      for (const driver of drivers) {
        if (Number.isSafeInteger(driver.custId) && driver.custId > 0) {
          set.add(driver.custId)
        }
      }
    }

    const recordMatchedTeamForRace = (raceId: string | null, iracingTeamId: number) => {
      if (!raceId) return
      let set = matchedTeamIdsByRaceId.get(raceId)
      if (!set) {
        set = new Set()
        matchedTeamIdsByRaceId.set(raceId, set)
      }
      set.add(iracingTeamId)
    }

    const persistResultEntry = async (params: {
      subsession: IRacingSubsessionResult
      teamEntry: IRacingTeamResultEntry
      matchedRace: { id: string } | null
      matchedEvent: { id: string; name: string; durationMins?: number | null } | null
      matchedTeam: { id: string } | null
      qualification: ParticipationQualificationResult
    }): Promise<boolean> => {
      const { subsession, teamEntry, matchedRace, matchedEvent, matchedTeam, qualification } =
        params
      const dedupKey = `${subsession.subsessionId}:${teamEntry.iracingTeamId}`
      if (upsertedKeysThisRun.has(dedupKey)) {
        return true
      }

      if (dryRun) {
        upsertedKeysThisRun.add(dedupKey)
        resultsMatched += 1
        recordMatchedTeamForRace(matchedRace?.id ?? null, teamEntry.iracingTeamId)
        recordMatchedDriversForEvent(matchedEvent?.id ?? null, teamEntry.driverResults)

        const matchSummary: MatchedRaceResultSummary = {
          raceId: matchedRace?.id ?? null,
          eventId: matchedEvent?.id ?? null,
          eventName: matchedEvent?.name ?? subsession.sessionName ?? subsession.seriesName,
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
          teamName: teamEntry.teamName,
          finishPositionInClass: teamEntry.finishPositionInClass,
          carsInClass: teamEntry.carsInClass,
          countsForParticipation: qualification.countsForParticipation,
          qualificationReason: qualification.qualificationReason,
        }
        matches.push(matchSummary)
        if (isBackfill) {
          logBackfillMatchedResult(matchSummary, true)
        }
        return true
      }

      try {
        const upsertRes = await upsertRaceResultFromSubsession({
          subsession,
          teamEntry,
          ...(matchedRace ? { race: { id: matchedRace.id } } : {}),
          ...(matchedEvent ? { event: matchedEvent } : {}),
          team: matchedTeam ? { id: matchedTeam.id } : null,
          source,
          countsForParticipation: qualification.countsForParticipation,
          qualificationReason: qualification.qualificationReason,
          userIdByCustId,
          carClassIdByExternalId,
          carClassDisplayNameByExternalId,
          db,
        })

        upsertedKeysThisRun.add(dedupKey)
        resultsMatched += 1
        recordMatchedTeamForRace(matchedRace?.id ?? null, teamEntry.iracingTeamId)
        recordMatchedDriversForEvent(matchedEvent?.id ?? null, teamEntry.driverResults)

        if (upsertRes.created) {
          resultsCreated += 1
        } else {
          resultsUpdated += 1
        }

        if (
          source === RaceResultSource.AUTO_SYNC &&
          upsertRes.created &&
          upsertRes.raceResult.countsForParticipation
        ) {
          try {
            const baseUrl = (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(
              /\/+$/,
              ''
            )
            const dedupedDrivers = new Map<number, IRacingResultDriver>()
            for (const driver of teamEntry.driverResults) {
              if (!Number.isSafeInteger(driver.custId) || driver.custId <= 0) continue
              dedupedDrivers.set(driver.custId, driver)
            }

            const targetEventId = matchedEvent?.id ?? upsertRes.raceResult.eventId
            await sendRaceResultNotification({
              eventName: upsertRes.raceResult.eventName,
              trackName: upsertRes.raceResult.trackName,
              trackConfig: upsertRes.raceResult.trackConfig,
              carClassName:
                carClassDisplayNameByExternalId.get(teamEntry.carClassId) ||
                upsertRes.raceResult.carClassName,
              teamName: upsertRes.raceResult.teamName,
              subsessionId: upsertRes.raceResult.subsessionId,
              startTime: upsertRes.raceResult.startTime,
              raceDurationMins: upsertRes.raceResult.raceDurationMins,
              finishPosition: upsertRes.raceResult.finishPosition,
              finishPositionInClass: upsertRes.raceResult.finishPositionInClass,
              carsInClass: upsertRes.raceResult.carsInClass,
              carsOverall: upsertRes.raceResult.carsOverall,
              strengthOfField: upsertRes.raceResult.strengthOfField,
              lapsComplete: upsertRes.raceResult.lapsComplete,
              incidents: upsertRes.raceResult.incidents,
              isFinished: upsertRes.raceResult.isFinished,
              isDisqualified: upsertRes.raceResult.isDisqualified,
              reasonOut: upsertRes.raceResult.reasonOut,
              drivers: Array.from(dedupedDrivers.values()).map((driver) => ({
                custId: driver.custId,
                displayName: driver.displayName,
                plannerName: userNameByCustId.get(driver.custId) ?? null,
                lapsComplete: driver.lapsComplete,
                incidents: driver.incidents,
              })),
              eventUrl: targetEventId
                ? `${baseUrl}/events?eventId=${encodeURIComponent(targetEventId)}`
                : null,
              trophyRoomUrl: `${baseUrl}/trophy-room?trophy=${encodeURIComponent(upsertRes.raceResult.id)}`,
            })
          } catch (notifyError) {
            logger.warn(
              {
                err: notifyError,
                raceId: matchedRace?.id ?? null,
                subsessionId: subsession.subsessionId,
                iracingTeamId: teamEntry.iracingTeamId,
              },
              'Failed to send Discord post-race result notification'
            )
          }
        }

        const matchSummary: MatchedRaceResultSummary = {
          raceId: matchedRace?.id ?? null,
          eventId: matchedEvent?.id ?? null,
          eventName: upsertRes.raceResult.eventName,
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
          teamName: teamEntry.teamName,
          finishPositionInClass: teamEntry.finishPositionInClass,
          carsInClass: teamEntry.carsInClass,
          created: upsertRes.created,
          countsForParticipation: upsertRes.raceResult.countsForParticipation,
          qualificationReason: upsertRes.raceResult.qualificationReason,
        }
        matches.push(matchSummary)
        if (isBackfill) {
          logBackfillMatchedResult(matchSummary, false)
        }
        return true
      } catch (upsertError) {
        if (matchedRace) {
          hadFetchErrorByRaceId.set(matchedRace.id, true)
        }
        errorsCount += 1
        logger.error(
          {
            err: upsertError,
            raceId: matchedRace?.id ?? null,
            subsessionId: subsession.subsessionId,
            iracingTeamId: teamEntry.iracingTeamId,
            source,
          },
          'Failed to upsert RaceResult from subsession'
        )
        return false
      }
    }

    // 5. Pass 1: team_id sweep across non-placeholder SRG teams
    //    Captures both planner-registered and spontaneous unregistered team races.
    let pass1GlobalSearchError = false
    const activeRaceById = new Map(activeRaces.map((r) => [r.id, r]))

    const sweepRange = (() => {
      if (!shouldRunTeamSweep || registeredTeams.length === 0) return null

      const activeMinStartMs =
        activeRaces.length > 0
          ? Math.min(...activeRaces.map((r) => r.startTime.getTime())) - windowBeforeMs
          : null
      const activeMaxStartMs =
        activeRaces.length > 0
          ? Math.max(...activeRaces.map((r) => r.startTime.getTime())) + windowAfterMs
          : null

      if (isTargetedEvent && activeMinStartMs !== null && activeMaxStartMs !== null) {
        return { sweepStart: new Date(activeMinStartMs), sweepEnd: new Date(activeMaxStartMs) }
      }
      if (isBackfill) {
        const startMs = options?.since?.getTime() ?? activeMinStartMs ?? queryCeilingDate.getTime()
        return { sweepStart: new Date(startMs), sweepEnd: queryCeilingDate }
      }
      const lookbackMs = (lookbackHours ?? RESULTS_SYNC_LOOKBACK_HOURS) * MS_PER_HOUR
      const lookbackStartMs = now.getTime() - lookbackMs
      const startMs =
        activeMinStartMs !== null ? Math.min(lookbackStartMs, activeMinStartMs) : lookbackStartMs
      return { sweepStart: new Date(startMs), sweepEnd: now }
    })()

    if (sweepRange && sweepRange.sweepStart.getTime() <= sweepRange.sweepEnd.getTime()) {
      const { sweepStart, sweepEnd } = sweepRange

      const targetedSeriesIds = new Set(
        activeRaces.map((r) => r.event.seriesId).filter((id): id is number => id !== null)
      )
      const targetedSeriesId =
        isTargetedEvent &&
        targetedSeriesIds.size === 1 &&
        activeRaces.every((r) => r.event.seriesId !== null)
          ? Array.from(targetedSeriesIds)[0]
          : undefined

      if (isBackfill) {
        logger.info(
          {
            teamsCount: registeredTeams.length,
            sweepStart: sweepStart.toISOString(),
            sweepEnd: sweepEnd.toISOString(),
            dryRun,
          },
          `${dryRunPrefix}Sweeping iRacing results across ${registeredTeams.length} SRG team(s)`
        )
      } else if (isPeriodicCatchAllOnly) {
        logger.debug(
          {
            teamsCount: registeredTeams.length,
            sweepStart: sweepStart.toISOString(),
            sweepEnd: sweepEnd.toISOString(),
          },
          'Running periodic 4h team_id catch-all results sweep'
        )
      }

      const discoveredBySubsessionId = new Map<
        number,
        { summary: IRacingSeriesResultSummary; discoveredTeamIds: Set<number> }
      >()

      const sweepTeam = async (team: RegisteredTeamRef) => {
        try {
          const teamSummaries = await getSeriesResultsCached({
            seriesId: targetedSeriesId,
            teamId: team.iracingTeamId,
            windowStart: sweepStart,
            windowEnd: sweepEnd,
          })
          return { team, teamSummaries, errored: false }
        } catch (searchError) {
          errorsCount += 1
          pass1GlobalSearchError = true
          logger.error(
            { err: searchError, teamId: team.id, iracingTeamId: team.iracingTeamId, source },
            'Failed to search iRacing results for team during sweep'
          )
          return { team, teamSummaries: [] as IRacingSeriesResultSummary[], errored: true }
        }
      }

      const teamSweepOutputs =
        paceDelayMs > 0
          ? await (async () => {
              const rows = []
              for (const team of registeredTeams) {
                rows.push(await sweepTeam(team))
              }
              return rows
            })()
          : await runWithConcurrency(registeredTeams, RESULTS_SYNC_FETCH_CONCURRENCY, sweepTeam)

      for (const { team, teamSummaries } of teamSweepOutputs) {
        for (const summary of teamSummaries) {
          const existing = discoveredBySubsessionId.get(summary.subsessionId)
          if (existing) {
            existing.discoveredTeamIds.add(team.iracingTeamId)
          } else {
            discoveredBySubsessionId.set(summary.subsessionId, {
              summary,
              discoveredTeamIds: new Set([team.iracingTeamId]),
            })
          }
        }
      }

      if (discoveredBySubsessionId.size > 0) {
        const plannerRacesById = new Map<string, PlannerRaceMatchRef>()
        for (const ref of toPlannerRaceMatchRefs(activeRaces)) {
          plannerRacesById.set(ref.id, ref)
        }

        const initialPlannerRaces = Array.from(plannerRacesById.values())
        const unmatchedSummaries: IRacingSeriesResultSummary[] = []
        for (const { summary } of discoveredBySubsessionId.values()) {
          if (!findMatchingPlannerRaceForSummary(summary, initialPlannerRaces)) {
            unmatchedSummaries.push(summary)
          }
        }

        // Only query additional planner races when Pass 1 discovered subsessions outside activeRaces
        if (
          !isTargetedEvent &&
          unmatchedSummaries.length > 0 &&
          typeof db.race?.findMany === 'function'
        ) {
          const summaryTimes = unmatchedSummaries
            .map((s) => new Date(s.startTime).getTime())
            .filter((ms) => !Number.isNaN(ms))
          if (summaryTimes.length > 0) {
            const extraRaces = await db.race.findMany({
              where: {
                startTime: {
                  gte: new Date(Math.min(...summaryTimes) - windowAfterMs),
                  lte: new Date(Math.max(...summaryTimes) + windowBeforeMs),
                },
              },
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
                    seriesId: true,
                    seasonId: true,
                    durationMins: true,
                    races: {
                      select: {
                        id: true,
                        startTime: true,
                      },
                    },
                  },
                },
              },
            })
            for (const r of extraRaces ?? []) {
              if (!plannerRacesById.has(r.id)) {
                plannerRacesById.set(r.id, {
                  id: r.id,
                  startTime: r.startTime,
                  endTime: r.endTime,
                  event: {
                    id: r.event.id,
                    name: r.event.name,
                    track: r.event.track ?? '',
                    trackConfig: r.event.trackConfig ?? null,
                    seriesId: r.event.seriesId,
                    seasonId: r.event.seasonId,
                    durationMins: r.event.durationMins,
                    races:
                      r.event.races && r.event.races.length > 0
                        ? r.event.races
                        : [{ id: r.id, startTime: r.startTime }],
                  },
                })
              }
            }
          }
        }

        const allPlannerRaces = Array.from(plannerRacesById.values())
        const discoveredSubsessionIds = Array.from(discoveredBySubsessionId.keys())
        const existingResultRows =
          typeof db.raceResult?.findMany === 'function'
            ? await db.raceResult.findMany({
                where: { subsessionId: { in: discoveredSubsessionIds } },
                select: { subsessionId: true, iracingTeamId: true },
              })
            : []

        const existingPairs = new Set(
          (existingResultRows ?? []).map((r) => `${r.subsessionId}:${r.iracingTeamId}`)
        )

        const subsessionsToFetch: Array<{
          subsessionId: number
          summary: IRacingSeriesResultSummary
          preMatchedRace: PlannerRaceMatchRef | null
        }> = []

        for (const [subsessionId, entry] of discoveredBySubsessionId.entries()) {
          const preMatchedRace = findMatchingPlannerRaceForSummary(entry.summary, allPlannerRaces)
          const matchesActiveRace = preMatchedRace !== null && activeRaceById.has(preMatchedRace.id)
          const allDiscoveredAlreadyPersisted = Array.from(entry.discoveredTeamIds).every(
            (teamId) => existingPairs.has(`${subsessionId}:${teamId}`)
          )

          if (!matchesActiveRace && allDiscoveredAlreadyPersisted) {
            continue
          }

          subsessionsToFetch.push({
            subsessionId,
            summary: entry.summary,
            preMatchedRace,
          })
        }

        const fetchedPass1 = await runWithConcurrency(
          subsessionsToFetch,
          RESULTS_SYNC_FETCH_CONCURRENCY,
          async (item) => {
            try {
              const subsession = await getSubsessionCached(item.subsessionId)
              return { ...item, subsession, errored: false }
            } catch (subsessionError) {
              errorsCount += 1
              const summaryStartMs = new Date(item.summary.startTime).getTime()
              if (item.preMatchedRace && activeRaceById.has(item.preMatchedRace.id)) {
                hadFetchErrorByRaceId.set(item.preMatchedRace.id, true)
              } else if (!Number.isNaN(summaryStartMs)) {
                for (const activeRace of activeRaces) {
                  if (isWithinTimeslotWindow(summaryStartMs, activeRace.startTime)) {
                    hadFetchErrorByRaceId.set(activeRace.id, true)
                  }
                }
              }
              logger.error(
                {
                  err: subsessionError,
                  raceId: item.preMatchedRace?.id ?? null,
                  subsessionId: item.subsessionId,
                  source,
                },
                'Failed to fetch iRacing subsession result during team sweep'
              )
              return { ...item, subsession: null, errored: true }
            }
          }
        )

        const extraFinalizedRacesToRefresh = new Map<string, { id: string; eventId: string }>()

        for (const { subsession } of fetchedPass1) {
          if (!subsession || !subsession.isTeamEvent || subsession.teamEntries.length === 0) {
            continue
          }

          const matchedPlannerRace = findMatchingPlannerRaceForSubsession(
            subsession,
            allPlannerRaces
          )

          if (isTargetedEvent && matchedPlannerRace?.event.id !== options?.eventId) {
            continue
          }

          for (const teamEntry of subsession.teamEntries) {
            const matchedTeam = registeredTeamsByIracingId.get(teamEntry.iracingTeamId) ?? null
            const qualification = evaluateParticipationQualification(
              true,
              teamEntry.driverResults,
              srgCustIds
            )

            // Store whenever it involves a synced SRG team OR qualifies (>= 2 SRG drivers)
            if (!matchedTeam && !qualification.countsForParticipation) {
              continue
            }

            const persisted = await persistResultEntry({
              subsession,
              teamEntry,
              matchedRace: matchedPlannerRace ? { id: matchedPlannerRace.id } : null,
              matchedEvent: matchedPlannerRace ? matchedPlannerRace.event : null,
              matchedTeam: matchedTeam ? { id: matchedTeam.id } : null,
              qualification,
            })

            if (
              persisted &&
              !dryRun &&
              matchedPlannerRace &&
              !activeRaceById.has(matchedPlannerRace.id)
            ) {
              extraFinalizedRacesToRefresh.set(matchedPlannerRace.id, {
                id: matchedPlannerRace.id,
                eventId: matchedPlannerRace.event.id,
              })
            }
          }
        }

        if (
          !dryRun &&
          extraFinalizedRacesToRefresh.size > 0 &&
          typeof db.race?.findMany === 'function'
        ) {
          const finalizedExtra = await db.race.findMany({
            where: {
              id: { in: Array.from(extraFinalizedRacesToRefresh.keys()) },
              resultsSyncStatus: {
                in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
              },
            },
            select: { id: true, eventId: true },
          })
          if (finalizedExtra && finalizedExtra.length > 0) {
            await updateRegistrationOutcomesForRaces(db, finalizedExtra)
          }
        }
      }

      if (isAutoSyncGlobal && !dryRun && !pass1GlobalSearchError) {
        if (typeof db.syncLog?.create === 'function') {
          const sweepTimestamp = options?.now ? now : new Date()
          await db.syncLog.create({
            data: {
              source: SyncSource.RESULTS_SWEEP,
              status: SyncStatus.SUCCESS,
              startTime: sweepTimestamp,
              endTime: sweepTimestamp,
              count: subsessionsFetched,
            },
          })
        }
      }
    }

    // 6. Preload existing RaceResultDriver custIds for active events so Pass 2 skips
    //    drivers already captured in DB (or matched during Pass 1).
    const activeEventIds = Array.from(new Set(activeRaces.map((r) => r.event.id)))
    if (activeEventIds.length > 0 && typeof db.raceResultDriver?.findMany === 'function') {
      const existingDrivers = await db.raceResultDriver.findMany({
        where: {
          raceResult: {
            eventId: { in: activeEventIds },
          },
        },
        select: {
          custId: true,
          raceResult: {
            select: { eventId: true },
          },
        },
      })
      for (const row of existingDrivers ?? []) {
        const evId = row.raceResult?.eventId
        if (!evId) continue
        let set = matchedCustIdsByEventId.get(evId)
        if (!set) {
          set = new Set()
          matchedCustIdsByEventId.set(evId, set)
        }
        set.add(row.custId)
      }
    }

    // 7. Pass 2: cust_id pass for active planner-registered races (both synced and manual).
    //    Only searches users who do NOT already have a RaceResultDriver for that event.
    for (let raceIndex = 0; raceIndex < activeRaces.length; raceIndex += 1) {
      const race = activeRaces[raceIndex]
      const seriesId = race.event.seriesId
      const raceNumber = raceIndex + 1
      const totalRaces = activeRaces.length
      const raceProgress = `[${raceNumber}/${totalRaces}]`

      const eventRaces: readonly EventTimeslotRef[] =
        race.event.races && race.event.races.length > 0
          ? race.event.races.map((r) => ({ id: r.id, startTime: r.startTime }))
          : (racesByEventId.get(race.event.id) ?? [race])

      const registeredEventCustIds = collectRegisteredEventCustIds(race, racesByEventId)
      const registeredEventCustIdSet = new Set(registeredEventCustIds)
      const alreadyMatchedCustIds = matchedCustIdsByEventId.get(race.event.id)
      const unmatchedCustIds = registeredEventCustIds.filter(
        (custId) => !alreadyMatchedCustIds?.has(custId)
      )

      let hadFetchError = Boolean(hadFetchErrorByRaceId.get(race.id)) || pass1GlobalSearchError

      if (unmatchedCustIds.length > 0) {
        if (isBackfill) {
          logger.info(
            {
              raceIndex: raceNumber,
              totalRaces,
              raceId: race.id,
              eventId: race.event.id,
              eventName: race.event.name,
              startTime: race.startTime.toISOString(),
              seriesId,
              unmatchedDriversCount: unmatchedCustIds.length,
              dryRun,
            },
            `${raceProgress} Searching iRacing results: ${race.event.name} (${race.startTime.toISOString()}, ${unmatchedCustIds.length} unlinked driver(s))`
          )
        }

        const windowStart = new Date(race.startTime.getTime() - windowBeforeMs)
        const windowEnd = new Date(race.startTime.getTime() + windowAfterMs)

        const candidateSubsessionIds: number[] = []
        const seenSubsessionIds = new Set<number>()

        const searchDriver = async (custId: number) => {
          try {
            const summaries = await getSeriesResultsCached({
              seriesId: seriesId ?? undefined,
              custId,
              windowStart,
              windowEnd,
            })
            return { summaries, errored: false }
          } catch (searchError) {
            hadFetchError = true
            errorsCount += 1
            logger.error(
              {
                err: searchError,
                raceId: race.id,
                eventId: race.event.id,
                custId,
                seriesId,
                source,
              },
              'Failed to search iRacing driver results for race'
            )
            return { summaries: [] as IRacingSeriesResultSummary[], errored: true }
          }
        }

        const driverSearches =
          paceDelayMs > 0
            ? await (async () => {
                const rows = []
                for (const custId of unmatchedCustIds) {
                  rows.push(await searchDriver(custId))
                }
                return rows
              })()
            : await runWithConcurrency(
                unmatchedCustIds,
                RESULTS_SYNC_FETCH_CONCURRENCY,
                searchDriver
              )

        for (const { summaries } of driverSearches) {
          for (const summary of summaries) {
            if (seenSubsessionIds.has(summary.subsessionId)) continue
            if (seriesId !== null) {
              if (summary.seriesId > 0 && summary.seriesId !== seriesId) continue
              if (
                race.event.seasonId !== null &&
                summary.seasonId > 0 &&
                summary.seasonId !== race.event.seasonId
              ) {
                continue
              }
            } else if (
              !doesTrackMatch(summary.trackName, race.event.track ?? '', summary.trackConfig)
            ) {
              continue
            }

            const summaryStartMs = new Date(summary.startTime).getTime()
            if (
              Number.isNaN(summaryStartMs) ||
              summaryStartMs < windowStart.getTime() ||
              summaryStartMs > windowEnd.getTime()
            ) {
              continue
            }
            if (!isClosestRaceInEvent(race, summaryStartMs, eventRaces)) {
              continue
            }
            seenSubsessionIds.add(summary.subsessionId)
            candidateSubsessionIds.push(summary.subsessionId)
          }
        }

        const totalSplits = candidateSubsessionIds.length
        if (isBackfill) {
          if (totalSplits > 0) {
            logger.info(
              {
                raceIndex: raceNumber,
                totalRaces,
                raceId: race.id,
                eventId: race.event.id,
                eventName: race.event.name,
                seriesId,
                candidateSplitsCount: totalSplits,
                dryRun,
              },
              `${raceProgress} Fetching ${totalSplits} candidate split(s) for ${race.event.name}`
            )
          } else {
            logger.info(
              {
                raceIndex: raceNumber,
                totalRaces,
                raceId: race.id,
                eventId: race.event.id,
                eventName: race.event.name,
                seriesId,
                candidateSplitsCount: 0,
                dryRun,
              },
              `${raceProgress} No candidate splits found for ${race.event.name}`
            )
          }
        }

        let splitsScanned = 0
        let matchesFoundInScan = 0
        let lastProgressLogMs = performance.now()

        const fetchedSubsessions = await runWithConcurrency(
          candidateSubsessionIds,
          RESULTS_SYNC_FETCH_CONCURRENCY,
          async (subsessionId) => {
            let subsession: IRacingSubsessionResult | null = null
            try {
              subsession = await getSubsessionCached(subsessionId)
            } catch (subsessionError) {
              hadFetchError = true
              errorsCount += 1
              logger.error(
                { err: subsessionError, raceId: race.id, subsessionId, source },
                'Failed to fetch iRacing subsession result'
              )
            }

            const matchedTeamEntries: Array<{
              teamEntry: IRacingTeamResultEntry
              matchedTeam: RegisteredTeamRef | null
              qualification: ParticipationQualificationResult
            }> = []
            const matchedSoloEntries: IRacingTeamResultEntry[] = []

            if (subsession) {
              const subStartMs = new Date(subsession.startTime).getTime()
              const passesEventGuard =
                seriesId === null
                  ? matchesManualEventGuards(
                      subsession,
                      {
                        id: race.id,
                        startTime: race.startTime,
                        event: {
                          track: race.event.track ?? '',
                          durationMins: race.event.durationMins,
                        },
                      },
                      eventRaces
                    )
                  : !Number.isNaN(subStartMs) &&
                    isWithinTimeslotWindow(subStartMs, race.startTime) &&
                    isClosestRaceInEvent(race, subStartMs, eventRaces) &&
                    (subsession.seriesId === null ||
                      subsession.seriesId === 0 ||
                      subsession.seriesId === seriesId) &&
                    (race.event.seasonId === null ||
                      subsession.seasonId === null ||
                      subsession.seasonId === 0 ||
                      subsession.seasonId === race.event.seasonId)

              if (passesEventGuard) {
                if (subsession.isTeamEvent && subsession.teamEntries.length > 0) {
                  for (const teamEntry of subsession.teamEntries) {
                    const matchedTeam =
                      registeredTeamsByIracingId.get(teamEntry.iracingTeamId) ?? null
                    const hasRegisteredDriver = teamEntry.driverResults.some((d) =>
                      registeredEventCustIdSet.has(d.custId)
                    )
                    if (!matchedTeam && !hasRegisteredDriver) continue

                    const qualification = evaluateParticipationQualification(
                      true,
                      teamEntry.driverResults,
                      srgCustIds
                    )
                    matchedTeamEntries.push({ teamEntry, matchedTeam, qualification })
                  }
                }

                for (const soloEntry of subsession.soloEntries ?? []) {
                  if (registeredEventCustIdSet.has(soloEntry.iracingTeamId)) {
                    matchedSoloEntries.push(soloEntry)
                  }
                }
              }
            }

            if (isBackfill && totalSplits > 0) {
              splitsScanned += 1
              matchesFoundInScan += matchedTeamEntries.length + matchedSoloEntries.length
              const nowMs = performance.now()
              const isComplete = splitsScanned === totalSplits
              const hitCountInterval = splitsScanned % BACKFILL_SPLIT_PROGRESS_INTERVAL === 0
              const hitTimeInterval = nowMs - lastProgressLogMs >= BACKFILL_SPLIT_PROGRESS_TIME_MS

              if (isComplete || hitCountInterval || hitTimeInterval) {
                lastProgressLogMs = nowMs
                const percent = Math.round((splitsScanned / totalSplits) * 100)
                const matchLabel =
                  matchesFoundInScan === 1 ? '1 match' : `${matchesFoundInScan} matches`
                logger.info(
                  {
                    raceIndex: raceNumber,
                    totalRaces,
                    raceId: race.id,
                    eventId: race.event.id,
                    eventName: race.event.name,
                    splitsScanned,
                    totalSplits,
                    percent,
                    matchesFound: matchesFoundInScan,
                    dryRun,
                  },
                  `${raceProgress} ${race.event.name}: scanned ${splitsScanned}/${totalSplits} splits (${percent}%) — ${matchLabel} ${isComplete ? 'found' : 'so far'}`
                )
              }
            }

            return { subsession, matchedTeamEntries, matchedSoloEntries }
          }
        )

        for (const { subsession, matchedTeamEntries, matchedSoloEntries } of fetchedSubsessions) {
          if (!subsession) continue

          for (const { teamEntry, matchedTeam, qualification } of matchedTeamEntries) {
            await persistResultEntry({
              subsession,
              teamEntry,
              matchedRace: { id: race.id },
              matchedEvent: race.event,
              matchedTeam: matchedTeam ? { id: matchedTeam.id } : null,
              qualification,
            })
          }

          for (const soloEntry of matchedSoloEntries) {
            const soloQualification = evaluateParticipationQualification(
              false,
              soloEntry.driverResults,
              srgCustIds
            )
            await persistResultEntry({
              subsession,
              teamEntry: soloEntry,
              matchedRace: { id: race.id },
              matchedEvent: race.event,
              // Solo entries use positive custId as synthetic iracingTeamId — never match Team
              matchedTeam: null,
              qualification: soloQualification,
            })
          }
        }
      }

      if (dryRun) {
        continue
      }

      // Compute race sync status transition
      const allMatchedTeamIds = new Set<number>([
        ...race.raceResults.map((r) => r.iracingTeamId),
        ...(matchedTeamIdsByRaceId.get(race.id) ?? []),
      ])

      const assignedRealTeamIds = new Set<number>()
      for (const reg of race.registrations) {
        if (reg.team && registeredTeamsByIracingId.has(reg.team.iracingTeamId)) {
          assignedRealTeamIds.add(reg.team.iracingTeamId)
        }
      }

      const elapsedSinceEndMs = now.getTime() - race.endTime.getTime()
      const allAssignedMatched =
        assignedRealTeamIds.size > 0 &&
        Array.from(assignedRealTeamIds).every((teamId) => allMatchedTeamIds.has(teamId))
      const pastCompleteGraceWithResults =
        !hadFetchError && allMatchedTeamIds.size > 0 && elapsedSinceEndMs >= completeGraceMs
      const pastExhaustCutoff = !hadFetchError && elapsedSinceEndMs >= exhaustCutoffMs

      let nextStatus: ResultsSyncStatus = race.resultsSyncStatus
      if ((!hadFetchError && allAssignedMatched) || pastCompleteGraceWithResults) {
        nextStatus = ResultsSyncStatus.COMPLETE
        if (nextStatus !== race.resultsSyncStatus) {
          racesCompleted += 1
        }
      } else if (pastExhaustCutoff && race.resultsSyncStatus !== ResultsSyncStatus.COMPLETE) {
        nextStatus = ResultsSyncStatus.EXHAUSTED
        if (nextStatus !== race.resultsSyncStatus) {
          racesExhausted += 1
        }
      }

      await db.race.update({
        where: { id: race.id },
        data: {
          resultsLastCheckedAt: now,
          ...(nextStatus !== race.resultsSyncStatus ? { resultsSyncStatus: nextStatus } : {}),
          ...(nextStatus === ResultsSyncStatus.COMPLETE && nextStatus !== race.resultsSyncStatus
            ? { resultsSyncedAt: now }
            : {}),
        },
      })

      if (
        (nextStatus === ResultsSyncStatus.COMPLETE || nextStatus === ResultsSyncStatus.EXHAUSTED) &&
        !hadFetchError
      ) {
        await updateRegistrationOutcomesForRaces(db, [{ id: race.id, eventId: race.event.id }])
      }
    }

    if (!dryRun && !options?.skipRevalidate && (resultsCreated > 0 || resultsUpdated > 0)) {
      safeRevalidateResultsPages()
    }

    const durationMs = Math.round(performance.now() - syncStart)
    if (isPeriodicCatchAllOnly && expiredRaces.length === 0) {
      logger.info(
        {
          source,
          dryRun,
          teamsSwept: registeredTeams.length,
          subsessionsFetched,
          resultsMatched,
          resultsCreated,
          resultsUpdated,
          errorsCount,
          durationMs,
        },
        `[${source}] Periodic team results sweep completed in ${durationMs}ms`
      )
    } else {
      logger.info(
        {
          source,
          dryRun,
          racesChecked: candidateRaces.length,
          racesCompleted,
          racesExhausted,
          subsessionsFetched,
          resultsMatched,
          resultsCreated,
          resultsUpdated,
          errorsCount,
          durationMs,
        },
        `[${source}] Completed iRacing race results sync in ${durationMs}ms`
      )
    }

    return {
      success: true,
      skipped: false,
      dryRun,
      racesChecked: candidateRaces.length,
      racesCompleted,
      racesExhausted,
      subsessionsFetched,
      resultsMatched,
      resultsCreated,
      resultsUpdated,
      errorsCount,
      durationMs,
      matches,
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    logger.error({ err: error, source }, 'Failed to sync iRacing race results')
    return {
      success: false as const,
      error: message,
    }
  }
}
