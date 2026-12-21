import { revalidatePath } from 'next/cache'
import { features } from '@/lib/config'
import { sendRaceResultNotification } from '@/lib/discord'
import {
  RaceResultSource,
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
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  BACKFILL_SPLIT_PROGRESS_INTERVAL,
  BACKFILL_SPLIT_PROGRESS_TIME_MS,
  MS_PER_MINUTE,
  REAL_TEAM_WHERE,
  RESULTS_SYNC_FETCH_CONCURRENCY,
  RESULTS_SYNC_LOOKBACK_HOURS,
  RESULTS_WINDOW_AFTER_MINS,
  RESULTS_WINDOW_BEFORE_MINS,
} from './constants'
import {
  filterPass1TeamEntries,
  filterPass2SubsessionEntries,
  findMatchingPlannerRaceForSubsession,
  findMatchingPlannerRaceForSummary,
  isWithinTimeslotWindow,
  selectPass2CandidateSubsessionIds,
  toPlannerRaceMatchRefs,
} from './matching'
import { evaluateParticipationQualification } from './qualification'
import { updateRegistrationOutcomesForRaces } from './reconcile'
import {
  buildRaceResultNotificationPayload,
  buildSyncLookupMaps,
  collectRegisteredEventCustIds,
  computeActiveRaceStatusTransition,
  computeSyncQueryBounds,
  computeTargetedSeriesId,
  computeTeamSweepRange,
  decideTeamSweepExecution,
  partitionExpiredRaces,
  planExpiredRaceTransition,
  selectSubsessionsToFetch,
  validateDateRange,
} from './sync-planner'
import type {
  CandidateRace,
  DiscoveredSubsessionEntry,
  EventTimeslotRef,
  MatchedRaceResultSummary,
  ParticipationQualificationResult,
  PlannerRaceMatchRef,
  RaceResultsSyncResult,
  RegisteredTeamRef,
  RunRaceResultsSyncOptions,
} from './types'
import { upsertRaceResultFromSubsession } from './upsert'

const logger = createLogger('results-sync-service')

let inFlightResultsSyncPromise: Promise<RaceResultsSyncResult> | null = null

export async function runWithConcurrency<T, R>(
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

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function logBackfillMatchedResult(match: MatchedRaceResultSummary, dryRun: boolean): void {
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

export function safeRevalidateResultsPages(): void {
  for (const route of ['/events', '/hall-of-fame', '/trophy-room', '/roster']) {
    try {
      revalidatePath(route)
    } catch (err) {
      logger.debug({ err, route }, 'Skipped revalidatePath outside Next.js request context')
    }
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

export async function executeRaceResultsSync(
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
    const dateValidation = validateDateRange(options?.since, options?.until)
    if (!dateValidation.valid) {
      return {
        success: false as const,
        error: dateValidation.error,
      }
    }

    const { queryCeilingDate, activeLookbackCutoff, queryFloorDate } = computeSyncQueryBounds({
      now,
      lookbackHours,
      since: options?.since,
      until: options?.until,
    })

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
    const { expiredRaces, activeRaces } = partitionExpiredRaces(
      candidateRaces,
      activeLookbackCutoff
    )

    let racesCompleted = 0
    let racesExhausted = 0

    if (!dryRun && expiredRaces.length > 0) {
      for (const race of expiredRaces) {
        const transition = planExpiredRaceTransition(race)
        await db.race.update({
          where: { id: race.id },
          data: {
            ...(transition.statusChanged ? { resultsSyncStatus: transition.nextStatus } : {}),
            resultsLastCheckedAt: now,
            ...(transition.shouldSetSyncedAt ? { resultsSyncedAt: now } : {}),
          },
        })
        if (transition.statusChanged) {
          if (transition.nextStatus === ResultsSyncStatus.COMPLETE) {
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
    let lastSweepEndOrStartTime: Date | null = null
    if (!isTargetedEvent && !isBackfill && activeRaces.length === 0) {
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
      lastSweepEndOrStartTime = lastSweep ? (lastSweep.endTime ?? lastSweep.startTime) : null
    }

    const { shouldRunTeamSweep, isPeriodicCatchAllOnly } = decideTeamSweepExecution({
      isTargetedEvent,
      isBackfill,
      activeRacesCount: activeRaces.length,
      since: options?.since,
      queryCeilingDate,
      lastSweepEndOrStartTime,
      now,
    })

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

    const {
      registeredTeamsByIracingId,
      userIdByCustId,
      userNameByCustId,
      srgCustIds,
      carClassIdByExternalId,
      carClassDisplayNameByExternalId,
    } = buildSyncLookupMaps({
      registeredTeams,
      enrolledUsers,
      srgTeamMembers: srgTeamMembers ?? [],
      carClasses,
    })
    const registeredTeamIds = new Set(registeredTeamsByIracingId.keys())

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

        const notificationPayload = buildRaceResultNotificationPayload({
          source,
          created: upsertRes.created,
          raceResult: upsertRes.raceResult,
          teamEntry,
          matchedEventId: matchedEvent?.id ?? null,
          carClassDisplayNameByExternalId,
          userNameByCustId,
          nextAuthUrl: process.env.NEXTAUTH_URL,
        })

        if (notificationPayload) {
          try {
            await sendRaceResultNotification(notificationPayload)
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
    const activeRaceIds = new Set(activeRaceById.keys())

    const sweepRange = computeTeamSweepRange({
      shouldRunTeamSweep,
      registeredTeamsCount: registeredTeams.length,
      activeRaces,
      isTargetedEvent,
      isBackfill,
      since: options?.since,
      queryCeilingDate,
      lookbackHours,
      now,
    })

    if (sweepRange && sweepRange.sweepStart.getTime() <= sweepRange.sweepEnd.getTime()) {
      const { sweepStart, sweepEnd } = sweepRange
      const targetedSeriesId = computeTargetedSeriesId(isTargetedEvent, activeRaces)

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

      const discoveredBySubsessionId = new Map<number, DiscoveredSubsessionEntry>()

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

        const subsessionsToFetch = selectSubsessionsToFetch({
          discoveredBySubsessionId,
          allPlannerRaces,
          activeRaceIds,
          existingPairs,
        })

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

          const matchedEntries = filterPass1TeamEntries(
            subsession,
            registeredTeamsByIracingId,
            srgCustIds
          )

          for (const { teamEntry, matchedTeam, qualification } of matchedEntries) {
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

        const candidateSubsessionIds = selectPass2CandidateSubsessionIds({
          driverSearches,
          race,
          eventRaces,
          windowStartMs: windowStart.getTime(),
          windowEndMs: windowEnd.getTime(),
        })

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

            const { matchedTeamEntries, matchedSoloEntries } = filterPass2SubsessionEntries({
              subsession,
              race,
              eventRaces,
              registeredTeamsByIracingId,
              registeredEventCustIdSet,
              srgCustIds,
            })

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

      const hadRaceError = hadFetchError || Boolean(hadFetchErrorByRaceId.get(race.id))
      const transition = computeActiveRaceStatusTransition({
        race,
        matchedTeamIdsForRace: matchedTeamIdsByRaceId.get(race.id),
        registeredTeamIds,
        hadFetchError: hadRaceError,
        now,
      })

      if (transition.statusChanged) {
        if (transition.nextStatus === ResultsSyncStatus.COMPLETE) {
          racesCompleted += 1
        } else if (transition.nextStatus === ResultsSyncStatus.EXHAUSTED) {
          racesExhausted += 1
        }
      }

      await db.race.update({
        where: { id: race.id },
        data: {
          resultsLastCheckedAt: now,
          ...(transition.statusChanged ? { resultsSyncStatus: transition.nextStatus } : {}),
          ...(transition.shouldSetSyncedAt ? { resultsSyncedAt: now } : {}),
        },
      })

      if (transition.shouldRefreshOutcomes) {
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
