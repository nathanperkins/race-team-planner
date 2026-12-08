import { revalidatePath } from 'next/cache'
import { features } from '@/lib/config'
import type { Prisma, PrismaClient, RaceResult } from '@/lib/generated/prisma/client'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import {
  fetchSubsessionResult,
  searchSeriesResults,
  type IRacingResultDriver,
  type IRacingSeriesResultSummary,
  type IRacingSubsessionResult,
  type IRacingTeamResultEntry,
} from '@/lib/iracing'
import { sendRaceResultNotification } from '@/lib/discord'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'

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

/** Timeslot search window around Race.startTime (`startTime - 30m` to `startTime + 60m`). */
export const RESULTS_WINDOW_BEFORE_MINS = 30
export const RESULTS_WINDOW_AFTER_MINS = 60

/** Bounded concurrency for fetching candidate subsessions from iRacing Data API. */
export const RESULTS_SYNC_FETCH_CONCURRENCY = 4

/** Emit split-scan progress logs every N splits during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_INTERVAL = 5

/** Emit split-scan progress logs if at least this much time elapsed since the last log during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_TIME_MS = 10_000

/**
 * Prisma filter matching real registered iRacing teams (handling negative iRacing
 * team IDs while excluding unlinked manual placeholder teams with zero synced members).
 */
export const REAL_TEAM_WHERE: Prisma.TeamWhereInput = {
  OR: [{ iracingTeamId: { gt: 0 } }, { teamMembers: { some: {} } }],
}

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE

export interface UpsertRaceResultInput {
  subsession: IRacingSubsessionResult
  teamEntry: IRacingTeamResultEntry
  race?: { id: string } | null
  event?: { id: string; name: string; durationMins?: number | null } | null
  team?: { id: string } | null
  carClass?: { id: string } | null
  source: RaceResultSource
  eventNameOverride?: string | null
  /** Optional preloaded map of User.iracingCustomerId -> User.id to avoid per-upsert queries. */
  userIdByCustId?: ReadonlyMap<number, string>
  /** Optional preloaded map of CarClass.externalId -> CarClass.id when `carClass` is omitted. */
  carClassIdByExternalId?: ReadonlyMap<number, string>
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
   * Pass `null` for historical backfill (optionally bounded by `since`).
   */
  lookbackHours?: number | null
  /** Optional lower bound on Race.endTime (used by CLI backfill `--since=YYYY-MM-DD`). */
  since?: Date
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
  raceId: string
  eventId: string
  eventName: string
  subsessionId: number
  iracingTeamId: number
  teamName: string
  finishPositionInClass: number
  carsInClass: number
  created?: boolean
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

interface EventTimeslotRef {
  id: string
  startTime: Date
}

interface CandidateRace {
  id: string
  startTime: Date
  endTime: Date
  resultsSyncStatus: ResultsSyncStatus
  event: {
    id: string
    name: string
    seriesId: number | null
    seasonId: number | null
    durationMins: number | null
    races?: EventTimeslotRef[]
  }
  registrations: Array<{
    team: {
      id: string
      iracingTeamId: number
    } | null
  }>
  raceResults: Array<{
    iracingTeamId: number
  }>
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

interface RegisteredTeamRef {
  id: string
  iracingTeamId: number
  name: string
}

interface MatchedSubsessionTeamEntry {
  teamEntry: IRacingTeamResultEntry
  matchedTeam: RegisteredTeamRef
}

function getMatchingTeamEntries(
  subsession: IRacingSubsessionResult | null,
  race: CandidateRace,
  eventRaces: readonly EventTimeslotRef[],
  registeredTeamsByIracingId: ReadonlyMap<number, RegisteredTeamRef>
): MatchedSubsessionTeamEntry[] {
  // Team events only; skip solo special events (e.g., Roar)
  if (!subsession || !subsession.isTeamEvent || subsession.teamEntries.length === 0) {
    return []
  }

  const subStartMs = new Date(subsession.startTime).getTime()
  if (!Number.isNaN(subStartMs) && !isClosestRaceInEvent(race, subStartMs, eventRaces)) {
    return []
  }

  const matched: MatchedSubsessionTeamEntry[] = []
  for (const teamEntry of subsession.teamEntries) {
    const matchedTeam = registeredTeamsByIracingId.get(teamEntry.iracingTeamId)
    if (matchedTeam) {
      matched.push({ teamEntry, matchedTeam })
    }
  }
  return matched
}

function logBackfillMatchedResult(match: MatchedRaceResultSummary, dryRun: boolean): void {
  logger.info(
    {
      dryRun,
      raceId: match.raceId,
      eventId: match.eventId,
      eventName: match.eventName,
      subsessionId: match.subsessionId,
      iracingTeamId: match.iracingTeamId,
      teamName: match.teamName,
      finishPositionInClass: match.finishPositionInClass,
      carsInClass: match.carsInClass,
      ...(match.created !== undefined ? { created: match.created } : {}),
    },
    `${dryRun ? '[DRY RUN] ' : ''}Matched result: ${match.eventName} (${match.teamName}, P${match.finishPositionInClass}/${match.carsInClass}, subsession ${match.subsessionId})`
  )
}

function safeRevalidateResultsPages(): void {
  for (const route of ['/events', '/hall-of-fame', '/trophy-room']) {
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
    userIdByCustId,
    carClassIdByExternalId,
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

  return db.$transaction(async (tx) => {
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
    } else {
      const dbCarClass = await tx.carClass.findUnique({
        where: { externalId: teamEntry.carClassId },
        select: { id: true },
      })
      resolvedCarClassId = dbCarClass?.id ?? null
    }

    const resolvedRaceId = race !== undefined ? (race?.id ?? null) : (existing?.raceId ?? null)
    const resolvedEventId = event !== undefined ? (event?.id ?? null) : (existing?.eventId ?? null)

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
      strengthOfField: subsession.eventStrengthOfField,
      lapsComplete: teamEntry.lapsComplete,
      incidents: teamEntry.incidents,
      reasonOut: teamEntry.reasonOut,
      reasonOutId: teamEntry.reasonOutId,
      isDisqualified: teamEntry.isDisqualified,
      isFinished: teamEntry.isFinished,
      isOfficial: subsession.officialSession,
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
      raceResult,
      created,
      driversCount: dedupedDrivers.length,
    }
  })
}

/**
 * Retroactively links historical `RaceResultDriver` rows to a user when they set
 * or change their `iracingCustomerId`, and clears stale `userId` links when they
 * change or remove their `iracingCustomerId`.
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
    const unlinked = await db.raceResultDriver.updateMany({
      where: { userId },
      data: { userId: null },
    })
    return { linkedCount: 0, unlinkedCount: unlinked.count }
  }

  if (!Number.isSafeInteger(iracingCustomerId) || iracingCustomerId <= 0) {
    throw new Error(`Invalid iracingCustomerId: ${iracingCustomerId}`)
  }

  return db.$transaction(async (tx) => {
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

    return {
      linkedCount: linked.count,
      unlinkedCount: unlinked.count,
    }
  })
}

/**
 * Bulk-reconciles any unlinked `RaceResultDriver` rows (`userId: null`) whose `custId`
 * matches a known registered user. Performs a single indexed read and zero writes when
 * all driver links are already reconciled.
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

  if (userIdByCustId.size === 0) {
    return { linkedCount: 0 }
  }

  const unlinkedCustIds = await db.raceResultDriver.findMany({
    where: {
      userId: null,
      custId: { in: Array.from(userIdByCustId.keys()) },
    },
    select: { custId: true },
    distinct: ['custId'],
  })

  if (unlinkedCustIds.length === 0) {
    return { linkedCount: 0 }
  }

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

  if (updates.length === 0) {
    return { linkedCount: 0 }
  }

  const results = updates.length === 1 ? [await updates[0]] : await db.$transaction(updates)
  const linkedCount = results.reduce((sum, r) => sum + r.count, 0)

  return { linkedCount }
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

  try {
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

    // 1. Fast DB-gated query using Race(resultsSyncStatus, endTime) index
    const candidateRaces: CandidateRace[] = await db.race.findMany({
      where: {
        ...(options?.eventId !== undefined ? { eventId: options.eventId } : {}),
        resultsSyncStatus: { in: includeStatuses },
        endTime: {
          lte: now,
          ...(queryFloorDate ? { gte: queryFloorDate } : {}),
        },
        event: {
          seriesId: { not: null },
          races: {
            some: {
              registrations: {
                some: {},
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
        registrations: {
          where: { teamId: { not: null } },
          select: {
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

    if (candidateRaces.length === 0) {
      const durationMs = Math.round(performance.now() - syncStart)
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

    // 2. Transition races that aged past the 24h lookback cutoff (in the 24–25h grace window)
    //    without issuing any iRacing API calls.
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

    if (!dryRun) {
      for (const race of expiredRaces) {
        const hasExistingResults = race.raceResults.length > 0
        const nextStatus = hasExistingResults
          ? ResultsSyncStatus.COMPLETE
          : ResultsSyncStatus.EXHAUSTED
        await db.race.update({
          where: { id: race.id },
          data: {
            resultsSyncStatus: nextStatus,
            resultsLastCheckedAt: now,
            ...(hasExistingResults ? { resultsSyncedAt: now } : {}),
          },
        })
        if (hasExistingResults) {
          racesCompleted += 1
        } else {
          racesExhausted += 1
        }
      }
    }

    if (activeRaces.length === 0) {
      const durationMs = Math.round(performance.now() - syncStart)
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

    // 3. Preload registered real teams, enrolled users, and car classes once
    const [registeredTeams, enrolledUsers, carClasses] = await Promise.all([
      db.team.findMany({
        where: REAL_TEAM_WHERE,
        select: { id: true, iracingTeamId: true, name: true },
      }),
      db.user.findMany({
        where: { iracingCustomerId: { not: null } },
        select: { id: true, name: true, iracingCustomerId: true },
      }),
      db.carClass.findMany({
        select: { id: true, externalId: true },
      }),
    ])

    const registeredTeamsByIracingId = new Map(
      registeredTeams.map((team) => [team.iracingTeamId, team])
    )
    const userIdByCustId = new Map<number, string>()
    const userNameByCustId = new Map<number, string>()
    for (const user of enrolledUsers) {
      if (user.iracingCustomerId !== null) {
        userIdByCustId.set(user.iracingCustomerId, user.id)
        const trimmedName = user.name?.trim()
        if (trimmedName) {
          userNameByCustId.set(user.iracingCustomerId, trimmedName)
        }
      }
    }
    const carClassIdByExternalId = new Map(carClasses.map((cc) => [cc.externalId, cc.id]))

    if (registeredTeamsByIracingId.size === 0) {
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

    // Group active races by event so overlapping timeslot windows can disambiguate
    // which timeslot a subsession belongs to cleanly.
    const racesByEventId = new Map<string, CandidateRace[]>()
    for (const race of activeRaces) {
      const list = racesByEventId.get(race.event.id)
      if (list) {
        list.push(race)
      } else {
        racesByEventId.set(race.event.id, [race])
      }
    }

    // In-run caches avoid duplicate iRacing API calls when multiple pending races
    // share the same series/window or overlapping subsessions.
    const searchCache = new Map<string, Promise<IRacingSeriesResultSummary[]>>()
    const subsessionCache = new Map<number, Promise<IRacingSubsessionResult | null>>()
    let subsessionsFetched = 0
    let uncachedSearches = 0

    const getSeriesResultsCached = async (
      seriesId: number,
      windowStart: Date,
      windowEnd: Date
    ): Promise<IRacingSeriesResultSummary[]> => {
      const cacheKey = `${seriesId}|${windowStart.toISOString()}|${windowEnd.toISOString()}`
      const cached = searchCache.get(cacheKey)
      if (cached) {
        return cached
      }

      if (paceDelayMs > 0 && uncachedSearches > 0) {
        await sleep(paceDelayMs)
      }
      uncachedSearches += 1

      const promise = searchSeriesResults({
        seriesId,
        startRangeBegin: windowStart,
        startRangeEnd: windowEnd,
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

    // 4. Process each active race with per-race error isolation
    for (let raceIndex = 0; raceIndex < activeRaces.length; raceIndex += 1) {
      const race = activeRaces[raceIndex]
      const seriesId = race.event.seriesId
      if (seriesId === null) continue

      const raceNumber = raceIndex + 1
      const totalRaces = activeRaces.length
      const raceProgress = `[${raceNumber}/${totalRaces}]`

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
            dryRun,
          },
          `${raceProgress} Searching iRacing results: ${race.event.name} (${race.startTime.toISOString()}, seriesId ${seriesId})`
        )
      }

      const windowStart = new Date(race.startTime.getTime() - windowBeforeMs)
      const windowEnd = new Date(race.startTime.getTime() + windowAfterMs)
      const eventRaces: readonly EventTimeslotRef[] =
        race.event.races && race.event.races.length > 0
          ? race.event.races
          : (racesByEventId.get(race.event.id) ?? [race])

      let summaries: IRacingSeriesResultSummary[]
      try {
        summaries = await getSeriesResultsCached(seriesId, windowStart, windowEnd)
      } catch (searchError) {
        errorsCount += 1
        logger.error(
          { err: searchError, raceId: race.id, eventId: race.event.id, seriesId, source },
          'Failed to search iRacing series results for race'
        )
        continue
      }

      // Filter candidate subsessions to this race's season/window and deduplicate IDs
      const candidateSubsessionIds: number[] = []
      const seenSubsessionIds = new Set<number>()
      for (const summary of summaries) {
        if (seenSubsessionIds.has(summary.subsessionId)) continue
        if (
          race.event.seasonId !== null &&
          summary.seasonId > 0 &&
          summary.seasonId !== race.event.seasonId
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

      let hadFetchError = false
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

          const matchedEntries = getMatchingTeamEntries(
            subsession,
            race,
            eventRaces,
            registeredTeamsByIracingId
          )

          if (isBackfill) {
            splitsScanned += 1
            matchesFoundInScan += matchedEntries.length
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

          return { subsession, matchedEntries }
        }
      )

      const matchedTeamIdsThisRun = new Set<number>()

      for (const { subsession, matchedEntries } of fetchedSubsessions) {
        if (!subsession || matchedEntries.length === 0) continue

        for (const { teamEntry, matchedTeam } of matchedEntries) {
          if (dryRun) {
            resultsMatched += 1
            matchedTeamIdsThisRun.add(teamEntry.iracingTeamId)
            const matchSummary: MatchedRaceResultSummary = {
              raceId: race.id,
              eventId: race.event.id,
              eventName: race.event.name,
              subsessionId: subsession.subsessionId,
              iracingTeamId: teamEntry.iracingTeamId,
              teamName: teamEntry.teamName,
              finishPositionInClass: teamEntry.finishPositionInClass,
              carsInClass: teamEntry.carsInClass,
            }
            matches.push(matchSummary)
            if (isBackfill) {
              logBackfillMatchedResult(matchSummary, true)
            }
            continue
          }

          try {
            const upsertRes = await upsertRaceResultFromSubsession({
              subsession,
              teamEntry,
              race: { id: race.id },
              event: race.event,
              team: { id: matchedTeam.id },
              source,
              userIdByCustId,
              carClassIdByExternalId,
              db,
            })

            resultsMatched += 1
            matchedTeamIdsThisRun.add(teamEntry.iracingTeamId)

            if (upsertRes.created) {
              resultsCreated += 1
            } else {
              resultsUpdated += 1
            }

            if (source === RaceResultSource.AUTO_SYNC && upsertRes.created) {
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

                await sendRaceResultNotification({
                  eventName: upsertRes.raceResult.eventName,
                  trackName: upsertRes.raceResult.trackName,
                  trackConfig: upsertRes.raceResult.trackConfig,
                  carClassName: upsertRes.raceResult.carClassName,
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
                  eventUrl: `${baseUrl}/events?eventId=${encodeURIComponent(race.event.id)}`,
                })
              } catch (notifyError) {
                logger.warn(
                  {
                    err: notifyError,
                    raceId: race.id,
                    subsessionId: subsession.subsessionId,
                    iracingTeamId: teamEntry.iracingTeamId,
                  },
                  'Failed to send Discord post-race result notification'
                )
              }
            }

            const matchSummary: MatchedRaceResultSummary = {
              raceId: race.id,
              eventId: race.event.id,
              eventName: race.event.name,
              subsessionId: subsession.subsessionId,
              iracingTeamId: teamEntry.iracingTeamId,
              teamName: teamEntry.teamName,
              finishPositionInClass: teamEntry.finishPositionInClass,
              carsInClass: teamEntry.carsInClass,
              created: upsertRes.created,
            }
            matches.push(matchSummary)
            if (isBackfill) {
              logBackfillMatchedResult(matchSummary, false)
            }
          } catch (upsertError) {
            hadFetchError = true
            errorsCount += 1
            logger.error(
              {
                err: upsertError,
                raceId: race.id,
                subsessionId: subsession.subsessionId,
                iracingTeamId: teamEntry.iracingTeamId,
                source,
              },
              'Failed to upsert RaceResult from subsession'
            )
          }
        }
      }

      if (dryRun) {
        continue
      }

      // Compute race sync status transition
      const allMatchedTeamIds = new Set<number>([
        ...race.raceResults.map((r) => r.iracingTeamId),
        ...matchedTeamIdsThisRun,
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
      if (allAssignedMatched || pastCompleteGraceWithResults) {
        nextStatus = ResultsSyncStatus.COMPLETE
        if (nextStatus !== race.resultsSyncStatus) {
          racesCompleted += 1
        }
      } else if (pastExhaustCutoff) {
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
    }

    if (!dryRun && !options?.skipRevalidate && (resultsCreated > 0 || resultsUpdated > 0)) {
      safeRevalidateResultsPages()
    }

    const durationMs = Math.round(performance.now() - syncStart)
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
