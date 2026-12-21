import { getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  ParticipationQualification,
  RaceResultSource,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import type {
  IRacingResultDriver,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
} from '@/lib/iracing'
import {
  MAX_PG_INT32,
  MS_PER_HOUR,
  MS_PER_MINUTE,
  RESULTS_SYNC_COMPLETE_GRACE_MINS,
  RESULTS_SYNC_EXHAUST_GRACE_HOURS,
  RESULTS_SYNC_LOOKBACK_HOURS,
  RESULTS_TEAM_SWEEP_INTERVAL_HOURS,
  RESULTS_WINDOW_AFTER_MINS,
  RESULTS_WINDOW_BEFORE_MINS,
} from './constants'
import { findMatchingPlannerRaceForSummary } from './matching'
import { normalizeSplitCount } from './qualification'
import type {
  ActiveRaceStatusTransition,
  CandidateRace,
  DateRangeValidationResult,
  DiscoveredSubsessionEntry,
  ExistingRaceResultSnapshot,
  ExpiredRaceTransitionPlan,
  NormalizedUpsertRaceResultFields,
  PlannerRaceMatchRef,
  RaceResultNotificationPayload,
  RegisteredTeamRef,
  SubsessionToFetch,
  SyncLookupMaps,
  SyncQueryBounds,
  TeamSweepDecision,
  TeamSweepRange,
  UpsertRaceResultInput,
} from './types'

export function validateDateRange(since?: Date, until?: Date): DateRangeValidationResult {
  if (since !== undefined && Number.isNaN(since.getTime())) {
    return { valid: false, error: 'Invalid since date.' }
  }
  if (until !== undefined && Number.isNaN(until.getTime())) {
    return { valid: false, error: 'Invalid until date.' }
  }
  if (since && until && since.getTime() > until.getTime()) {
    return {
      valid: false,
      error: `Invalid date range: since (${since.toISOString()}) must be on or before until (${until.toISOString()}).`,
    }
  }

  const startTimeFilter =
    since || until
      ? { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) }
      : undefined

  return { valid: true, startTimeFilter }
}

export function computeSyncQueryBounds(params: {
  now: Date
  lookbackHours: number | null
  since?: Date
  until?: Date
}): SyncQueryBounds {
  const { now, lookbackHours, since, until } = params
  const queryCeilingDate = until && until.getTime() < now.getTime() ? until : now

  const activeLookbackCutoff =
    lookbackHours !== null ? new Date(now.getTime() - lookbackHours * MS_PER_HOUR) : null

  const graceHoursExtra = RESULTS_SYNC_EXHAUST_GRACE_HOURS - RESULTS_SYNC_LOOKBACK_HOURS
  let queryFloorDate: Date | undefined
  if (lookbackHours !== null) {
    queryFloorDate = new Date(now.getTime() - (lookbackHours + graceHoursExtra) * MS_PER_HOUR)
  }
  if (since) {
    queryFloorDate = queryFloorDate && queryFloorDate > since ? queryFloorDate : since
  }

  return { queryCeilingDate, activeLookbackCutoff, queryFloorDate }
}

export function partitionExpiredRaces(
  candidateRaces: readonly CandidateRace[],
  activeLookbackCutoff: Date | null
): { expiredRaces: CandidateRace[]; activeRaces: CandidateRace[] } {
  const expiredRaces: CandidateRace[] = []
  const activeRaces: CandidateRace[] = []

  for (const race of candidateRaces) {
    if (activeLookbackCutoff && race.endTime < activeLookbackCutoff) {
      expiredRaces.push(race)
    } else {
      activeRaces.push(race)
    }
  }

  return { expiredRaces, activeRaces }
}

export function planExpiredRaceTransition(
  race: Pick<CandidateRace, 'resultsSyncStatus' | 'raceResults'>
): ExpiredRaceTransitionPlan {
  const hasExistingResults = race.raceResults.length > 0
  const nextStatus =
    hasExistingResults || race.resultsSyncStatus === ResultsSyncStatus.COMPLETE
      ? ResultsSyncStatus.COMPLETE
      : ResultsSyncStatus.EXHAUSTED
  const statusChanged = nextStatus !== race.resultsSyncStatus
  const shouldSetSyncedAt = nextStatus === ResultsSyncStatus.COMPLETE && statusChanged
  return { nextStatus, statusChanged, shouldSetSyncedAt }
}

/**
 * Determines whether Pass 1 (team_id sweep) should execute:
 * - Targeted event sync: only when activeRaces exist
 * - Backfill: when activeRaces exist OR a valid `since <= queryCeilingDate` range is specified
 * - Automated cron: when activeRaces exist OR >= 4 hours elapsed since last DB RESULTS_SWEEP
 */
export function decideTeamSweepExecution(params: {
  isTargetedEvent: boolean
  isBackfill: boolean
  activeRacesCount: number
  since?: Date
  queryCeilingDate: Date
  lastSweepEndOrStartTime: Date | null
  now: Date
}): TeamSweepDecision {
  const {
    isTargetedEvent,
    isBackfill,
    activeRacesCount,
    since,
    queryCeilingDate,
    lastSweepEndOrStartTime,
    now,
  } = params

  if (isTargetedEvent) {
    return {
      shouldRunTeamSweep: activeRacesCount > 0,
      isPeriodicCatchAllOnly: false,
    }
  }

  if (isBackfill) {
    const hasValidSinceRange = since !== undefined && since.getTime() <= queryCeilingDate.getTime()
    return {
      shouldRunTeamSweep: activeRacesCount > 0 || hasValidSinceRange,
      isPeriodicCatchAllOnly: false,
    }
  }

  if (activeRacesCount > 0) {
    return {
      shouldRunTeamSweep: true,
      isPeriodicCatchAllOnly: false,
    }
  }

  const sweepIntervalMs = RESULTS_TEAM_SWEEP_INTERVAL_HOURS * MS_PER_HOUR
  const elapsedSinceLastSweepMs = lastSweepEndOrStartTime
    ? now.getTime() - lastSweepEndOrStartTime.getTime()
    : Number.POSITIVE_INFINITY

  if (elapsedSinceLastSweepMs >= sweepIntervalMs) {
    return {
      shouldRunTeamSweep: true,
      isPeriodicCatchAllOnly: true,
    }
  }

  return {
    shouldRunTeamSweep: false,
    isPeriodicCatchAllOnly: false,
  }
}

export function computeTeamSweepRange(params: {
  shouldRunTeamSweep: boolean
  registeredTeamsCount: number
  activeRaces: readonly Pick<CandidateRace, 'startTime'>[]
  isTargetedEvent: boolean
  isBackfill: boolean
  since?: Date
  queryCeilingDate: Date
  lookbackHours: number | null
  now: Date
}): TeamSweepRange | null {
  const {
    shouldRunTeamSweep,
    registeredTeamsCount,
    activeRaces,
    isTargetedEvent,
    isBackfill,
    since,
    queryCeilingDate,
    lookbackHours,
    now,
  } = params

  if (!shouldRunTeamSweep || registeredTeamsCount === 0) return null

  const windowBeforeMs = RESULTS_WINDOW_BEFORE_MINS * MS_PER_MINUTE
  const windowAfterMs = RESULTS_WINDOW_AFTER_MINS * MS_PER_MINUTE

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
    const startMs = since?.getTime() ?? activeMinStartMs ?? queryCeilingDate.getTime()
    return { sweepStart: new Date(startMs), sweepEnd: queryCeilingDate }
  }
  const lookbackMs = (lookbackHours ?? RESULTS_SYNC_LOOKBACK_HOURS) * MS_PER_HOUR
  const lookbackStartMs = now.getTime() - lookbackMs
  const startMs =
    activeMinStartMs !== null ? Math.min(lookbackStartMs, activeMinStartMs) : lookbackStartMs
  return { sweepStart: new Date(startMs), sweepEnd: now }
}

export function computeTargetedSeriesId(
  isTargetedEvent: boolean,
  activeRaces: readonly Pick<CandidateRace, 'event'>[]
): number | undefined {
  if (!isTargetedEvent) return undefined
  const targetedSeriesIds = new Set(
    activeRaces.map((r) => r.event.seriesId).filter((id): id is number => id !== null)
  )
  return targetedSeriesIds.size === 1 && activeRaces.every((r) => r.event.seriesId !== null)
    ? Array.from(targetedSeriesIds)[0]
    : undefined
}

/**
 * Selects Pass 1 subsessions requiring a full `/data/results/get` fetch.
 * Skips subsessions that neither match an active race nor have any unpersisted
 * discovered `(subsessionId, iracingTeamId)` pair.
 */
export function selectSubsessionsToFetch(params: {
  discoveredBySubsessionId: ReadonlyMap<number, DiscoveredSubsessionEntry>
  allPlannerRaces: readonly PlannerRaceMatchRef[]
  activeRaceIds: ReadonlySet<string>
  existingPairs: ReadonlySet<string>
}): SubsessionToFetch[] {
  const { discoveredBySubsessionId, allPlannerRaces, activeRaceIds, existingPairs } = params
  const subsessionsToFetch: SubsessionToFetch[] = []

  for (const [subsessionId, entry] of discoveredBySubsessionId.entries()) {
    const preMatchedRace = findMatchingPlannerRaceForSummary(entry.summary, allPlannerRaces)
    const matchesActiveRace = preMatchedRace !== null && activeRaceIds.has(preMatchedRace.id)
    const allDiscoveredAlreadyPersisted = Array.from(entry.discoveredTeamIds).every((teamId) =>
      existingPairs.has(`${subsessionId}:${teamId}`)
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

  return subsessionsToFetch
}

export function computeActiveRaceStatusTransition(params: {
  race: Pick<CandidateRace, 'endTime' | 'resultsSyncStatus' | 'registrations' | 'raceResults'>
  matchedTeamIdsForRace?: ReadonlySet<number>
  registeredTeamIds: ReadonlySet<number>
  hadFetchError: boolean
  now: Date
}): ActiveRaceStatusTransition {
  const { race, matchedTeamIdsForRace, registeredTeamIds, hadFetchError, now } = params

  const allMatchedTeamIds = new Set<number>([
    ...race.raceResults.map((r) => r.iracingTeamId),
    ...(matchedTeamIdsForRace ?? []),
  ])

  const assignedRealTeamIds = new Set<number>()
  for (const reg of race.registrations) {
    if (reg.team && registeredTeamIds.has(reg.team.iracingTeamId)) {
      assignedRealTeamIds.add(reg.team.iracingTeamId)
    }
  }

  const completeGraceMs = RESULTS_SYNC_COMPLETE_GRACE_MINS * MS_PER_MINUTE
  const exhaustCutoffMs = RESULTS_SYNC_LOOKBACK_HOURS * MS_PER_HOUR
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
  } else if (pastExhaustCutoff && race.resultsSyncStatus !== ResultsSyncStatus.COMPLETE) {
    nextStatus = ResultsSyncStatus.EXHAUSTED
  }

  const statusChanged = nextStatus !== race.resultsSyncStatus
  const shouldSetSyncedAt = nextStatus === ResultsSyncStatus.COMPLETE && statusChanged
  const shouldRefreshOutcomes =
    (nextStatus === ResultsSyncStatus.COMPLETE || nextStatus === ResultsSyncStatus.EXHAUSTED) &&
    !hadFetchError

  return {
    nextStatus,
    statusChanged,
    shouldSetSyncedAt,
    shouldRefreshOutcomes,
  }
}

export function collectRegisteredEventCustIds(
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

export function buildSyncLookupMaps(params: {
  registeredTeams: readonly RegisteredTeamRef[]
  enrolledUsers: ReadonlyArray<{
    id: string
    name: string | null
    iracingCustomerId: number | null
  }>
  srgTeamMembers: ReadonlyArray<{ custId: number }>
  carClasses: ReadonlyArray<{
    id: string
    externalId: number
    name: string | null
    shortName: string | null
    alias: string | null
  }>
}): SyncLookupMaps {
  const { registeredTeams, enrolledUsers, srgTeamMembers, carClasses } = params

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
  for (const tm of srgTeamMembers) {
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

  return {
    registeredTeamsByIracingId,
    userIdByCustId,
    userNameByCustId,
    srgCustIds,
    carClassIdByExternalId,
    carClassDisplayNameByExternalId,
  }
}

/**
 * Deduplicates driver entries by valid positive safe-integer `custId` while
 * preserving ALL drivers including 0-lap entries (later entries win).
 */
export function deduplicateDrivers(drivers: readonly IRacingResultDriver[]): IRacingResultDriver[] {
  const driverMap = new Map<number, IRacingResultDriver>()
  for (const driver of drivers) {
    if (!Number.isSafeInteger(driver.custId) || driver.custId <= 0) continue
    driverMap.set(driver.custId, driver)
  }
  return Array.from(driverMap.values())
}

/**
 * Validates and normalizes inputs for `upsertRaceResultFromSubsession` prior to
 * opening the database transaction.
 * Rejects only `iracingTeamId === 0` so negative real iRacing team IDs are preserved.
 */
export function normalizeUpsertRaceResultFields(
  input: Pick<
    UpsertRaceResultInput,
    | 'subsession'
    | 'teamEntry'
    | 'event'
    | 'eventNameOverride'
    | 'countsForParticipation'
    | 'qualificationReason'
  >
): NormalizedUpsertRaceResultFields {
  const {
    subsession,
    teamEntry,
    event,
    eventNameOverride,
    countsForParticipation,
    qualificationReason,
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

  const dedupedDrivers = deduplicateDrivers(teamEntry.driverResults)

  const isValidExternalCarClassId =
    Number.isSafeInteger(teamEntry.carClassId) &&
    teamEntry.carClassId > 0 &&
    teamEntry.carClassId <= MAX_PG_INT32

  return {
    startTime,
    resolvedQualificationReason,
    resolvedCountsForParticipation,
    resolvedOverride,
    eventName,
    raceDurationMins,
    dedupedDrivers,
    isValidExternalCarClassId,
  }
}

/**
 * Resolves `create` and `update` payloads for `RaceResult.upsert`, preserving:
 * - `source` written ONLY on `create`
 * - `eventName` and non-null `splitCount` preserved on `update` when omitted/`null`
 * - Explicit `null` vs omitted `undefined` FK semantics for `race` and `event`
 */
export function resolveUpsertWriteFields(params: {
  normalized: NormalizedUpsertRaceResultFields
  subsession: IRacingSubsessionResult
  teamEntry: IRacingTeamResultEntry
  existing: ExistingRaceResultSnapshot | null
  race?: { id: string } | null
  event?: { id: string; name: string; durationMins?: number | null } | null
  resolvedTeamId: string | null
  resolvedCarClassId: string | null
  source: RaceResultSource
}) {
  const {
    normalized,
    subsession,
    teamEntry,
    existing,
    race,
    event,
    resolvedTeamId,
    resolvedCarClassId,
    source,
  } = params

  const resolvedRaceId = race !== undefined ? (race?.id ?? null) : (existing?.raceId ?? null)
  const resolvedEventId = event !== undefined ? (event?.id ?? null) : (existing?.eventId ?? null)
  const resolvedSplitCount =
    normalizeSplitCount(subsession.splitCount) ?? existing?.splitCount ?? null

  // Preserve a previously linked custom/event name on re-upsert if no explicit override or event was provided
  const updateEventName =
    normalized.resolvedOverride ??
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
    startTime: normalized.startTime,
    raceDurationMins: normalized.raceDurationMins,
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
    countsForParticipation: normalized.resolvedCountsForParticipation,
    qualificationReason: normalized.resolvedQualificationReason,
  }

  return {
    create: {
      subsessionId: subsession.subsessionId,
      iracingTeamId: teamEntry.iracingTeamId,
      eventName: normalized.eventName,
      source,
      ...sharedFields,
    },
    update: {
      eventName: updateEventName,
      ...sharedFields,
    },
  }
}

/**
 * Builds the Discord post-race notification payload ONLY when
 * `source === AUTO_SYNC && created && raceResult.countsForParticipation`.
 */
export function buildRaceResultNotificationPayload(params: {
  source: RaceResultSource
  created: boolean
  raceResult: {
    id: string
    eventId: string | null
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
    countsForParticipation: boolean
  }
  teamEntry: Pick<IRacingTeamResultEntry, 'carClassId' | 'driverResults'>
  matchedEventId: string | null
  carClassDisplayNameByExternalId: ReadonlyMap<number, string>
  userNameByCustId: ReadonlyMap<number, string>
  nextAuthUrl?: string | null
}): RaceResultNotificationPayload | null {
  const {
    source,
    created,
    raceResult,
    teamEntry,
    matchedEventId,
    carClassDisplayNameByExternalId,
    userNameByCustId,
    nextAuthUrl,
  } = params

  if (source !== RaceResultSource.AUTO_SYNC || !created || !raceResult.countsForParticipation) {
    return null
  }

  const baseUrl = (nextAuthUrl || 'http://localhost:3000').replace(/\/+$/, '')
  const dedupedDrivers = deduplicateDrivers(teamEntry.driverResults)
  const targetEventId = matchedEventId ?? raceResult.eventId

  return {
    eventName: raceResult.eventName,
    trackName: raceResult.trackName,
    trackConfig: raceResult.trackConfig,
    carClassName:
      carClassDisplayNameByExternalId.get(teamEntry.carClassId) || raceResult.carClassName,
    teamName: raceResult.teamName,
    subsessionId: raceResult.subsessionId,
    startTime: raceResult.startTime,
    raceDurationMins: raceResult.raceDurationMins,
    finishPosition: raceResult.finishPosition,
    finishPositionInClass: raceResult.finishPositionInClass,
    carsInClass: raceResult.carsInClass,
    carsOverall: raceResult.carsOverall,
    strengthOfField: raceResult.strengthOfField,
    lapsComplete: raceResult.lapsComplete,
    incidents: raceResult.incidents,
    isFinished: raceResult.isFinished,
    isDisqualified: raceResult.isDisqualified,
    reasonOut: raceResult.reasonOut,
    drivers: dedupedDrivers.map((driver) => ({
      custId: driver.custId,
      displayName: driver.displayName,
      plannerName: userNameByCustId.get(driver.custId) ?? null,
      lapsComplete: driver.lapsComplete,
      incidents: driver.incidents,
    })),
    eventUrl: targetEventId
      ? `${baseUrl}/events?eventId=${encodeURIComponent(targetEventId)}`
      : null,
    trophyRoomUrl: `${baseUrl}/trophy-room?trophy=${encodeURIComponent(raceResult.id)}`,
  }
}
