import { SpanStatusCode, trace } from '@opentelemetry/api'
import { revalidatePath } from 'next/cache'
import { mapWithConcurrency } from '@/lib/concurrency'
import { features } from '@/lib/config'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import {
  fetchCarClasses,
  fetchSpecialEvents,
  fetchTeamMembers,
  type IRacingTeamMember,
} from '@/lib/iracing'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { syncUpcomingIRacePlanLinks } from '@/lib/services/iraceplan-sync-service'
import {
  REAL_TEAM_WHERE,
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
} from '@/lib/services/results-sync-service'
import {
  handleCronSyncFailureAlert,
  handleCronSyncRecoveryAlert,
} from '@/lib/services/sync-alerting'
import { syncCarClasses } from './car-class-executor'
import { buildUsersByCustomerId } from './diff-planners'
import { flushDiscoveryDigestSafely } from './discovery-digest'
import { syncEvents } from './event-executor'
import { applyTeamMembershipDiff, syncTeamMembersRecords } from './team-sync-executor'
import {
  EMPTY_RACER_STATS_MAP,
  RACER_STATS_SELECT,
  SYNC_API_CONCURRENCY,
  SYNC_DB_CONCURRENCY,
  TEAM_SNAPSHOT_SELECT,
  type ExistingTeamSnapshot,
  type IRacePlanSyncSummary,
  type IRacingSyncResult,
  type RacerStatsSnapshot,
  type SyncPhaseDurationsMs,
  type TeamMemberRecord,
} from './types'
import { syncUserStatsInternal } from './user-stats-executor'

const logger = createLogger('sync-service')
const tracer = trace.getTracer('sync-service')

let inFlightSyncPromise: Promise<IRacingSyncResult> | null = null
let inFlightSyncSource: SyncSource | null = null

async function runTimedPhase<T>(
  phaseKey: Exclude<keyof SyncPhaseDurationsMs, 'totalMs'>,
  phaseDurationsMs: SyncPhaseDurationsMs,
  fn: () => Promise<T>
): Promise<T> {
  const start = performance.now()
  return tracer.startActiveSpan(`sync.${phaseKey}`, async (span) => {
    try {
      return await fn()
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      })
      if (error instanceof Error) {
        span.recordException(error)
      }
      throw error
    } finally {
      const durationMs = Math.round(performance.now() - start)
      phaseDurationsMs[phaseKey] = durationMs
      span.setAttribute('sync.phase.duration_ms', durationMs)
      span.end()
    }
  })
}

/**
 * Orchestrates the synchronization of car classes, special events, and driver stats from iRacing.
 * Can be triggered manually by an admin or automatically via a cron job.
 * Coalesces overlapping triggers in-process so concurrent cron/manual requests cannot
 * run duplicate high-volume syncs simultaneously.
 */
export async function runIRacingSync(
  source: SyncSource = SyncSource.MANUAL
): Promise<IRacingSyncResult> {
  if (!features.iracingSync) {
    return { success: false as const, error: 'iRacing integration is not enabled' }
  }

  if (inFlightSyncPromise) {
    const coalescedSource = inFlightSyncSource
    logger.info(
      { source, coalescedSource },
      'iRacing sync already in progress; reusing in-flight sync'
    )
    const result = await inFlightSyncPromise
    if (source === SyncSource.CRON && coalescedSource !== SyncSource.CRON && result.success) {
      await flushDiscoveryDigestSafely(source)
    }
    return result
  }

  inFlightSyncSource = source
  const syncPromise = executeIRacingSync(source).finally(() => {
    if (inFlightSyncPromise === syncPromise) {
      inFlightSyncPromise = null
      inFlightSyncSource = null
    }
  })

  inFlightSyncPromise = syncPromise
  return syncPromise
}

async function executeIRacingSync(source: SyncSource): Promise<IRacingSyncResult> {
  const syncStart = performance.now()
  const phaseDurationsMs: SyncPhaseDurationsMs = {
    fetchGlobal: 0,
    carClasses: 0,
    events: 0,
    users: 0,
    teams: 0,
    totalMs: 0,
  }

  // 1. Initialize Sync Log
  const log = await prisma.syncLog.create({
    data: {
      status: SyncStatus.IN_PROGRESS,
      source,
    },
  })

  try {
    // 2. Fetch Global Data from iRacing API
    const [externalEvents, externalCarClasses] = await runTimedPhase(
      'fetchGlobal',
      phaseDurationsMs,
      () => Promise.all([fetchSpecialEvents(), fetchCarClasses()])
    )
    logger.info(
      `[${source}] Fetched ${externalEvents.length} events and ${externalCarClasses.length} car classes from iRacing.`
    )

    // 3. Sync Car Classes First
    const carClassesResult = await runTimedPhase('carClasses', phaseDurationsMs, () =>
      syncCarClasses(externalCarClasses)
    )
    logger.info(
      `[${source}] Synced ${carClassesResult.carClassMap.size} car classes (created=${carClassesResult.createdCount}, updated=${carClassesResult.updatedCount}, unchanged=${carClassesResult.unchangedCount}).`
    )

    // 4. Sync Special Events
    const eventsResult = await runTimedPhase('events', phaseDurationsMs, () =>
      syncEvents(externalEvents, carClassesResult.carClassMap)
    )
    logger.info(
      `[${source}] Synced ${externalEvents.length} events (written=${eventsResult.writtenCount}, unchanged=${eventsResult.unchangedCount}, new=${eventsResult.newEventsCount}).`
    )

    // 5. Sync Driver Stats for all users with iracingCustomerId
    const usersResult = await runTimedPhase('users', phaseDurationsMs, async () => {
      const usersToSync = await prisma.user.findMany({
        where: {
          iracingCustomerId: { not: null },
        },
        select: { id: true, iracingCustomerId: true, iracingName: true },
      })

      logger.info(`[${source}] Syncing stats for ${usersToSync.length} users...`)

      const existingRacerStats =
        usersToSync.length > 0
          ? await prisma.racerStats.findMany({
              where: {
                userId: { in: usersToSync.map((u) => u.id) },
              },
              select: {
                userId: true,
                ...RACER_STATS_SELECT,
              },
            })
          : []

      const statsByUserId = new Map<string, Map<number, RacerStatsSnapshot>>()
      for (const row of existingRacerStats) {
        let userMap = statsByUserId.get(row.userId)
        if (!userMap) {
          userMap = new Map()
          statsByUserId.set(row.userId, userMap)
        }
        userMap.set(row.categoryId, row)
      }

      let unchangedCount = 0
      let failedCount = 0

      await mapWithConcurrency(usersToSync, SYNC_API_CONCURRENCY, async (user) => {
        try {
          const result = await syncUserStatsInternal(user.id, user.iracingCustomerId ?? undefined, {
            preloadedIracingName: user.iracingName,
            preloadedStats: statsByUserId.get(user.id) ?? EMPTY_RACER_STATS_MAP,
            skipRosterRevalidate: true,
            skipUnchangedRevalidate: true,
          })
          if (!result.changed) {
            unchangedCount += 1
          }
        } catch (userError) {
          failedCount += 1
          logger.error({ err: userError, userId: user.id, source }, 'Failed to sync stats for user')
        }
      })

      return { usersToSync, unchangedCount, failedCount }
    })
    const { usersToSync } = usersResult
    logger.info(
      `[${source}] Finished syncing stats (total=${usersToSync.length}, unchanged=${usersResult.unchangedCount}, failed=${usersResult.failedCount}).`
    )

    // 5a. Reconcile any unlinked historical RaceResultDriver rows for registered users
    let reconciledLinkedCount = 0
    if (usersToSync.length > 0) {
      try {
        const { linkedCount } = await reconcileUnlinkedDriverLinks(usersToSync)
        reconciledLinkedCount = linkedCount
        if (linkedCount > 0) {
          logger.info(
            { source, linkedCount },
            `[${source}] Reconciled ${linkedCount} unlinked race result driver record(s).`
          )
        }
      } catch (reconcileError) {
        logger.error(
          { err: reconcileError, source },
          'Failed to reconcile race result driver links'
        )
      }
    }

    // 5b. Sync iRacing Team Memberships for all registered official iRacing teams.
    // Real iRacing team IDs returned by /data/team/get are negative integers (e.g. -330963),
    // so official vs. manual placeholder teams are distinguished explicitly by Team.isManualPlaceholder.
    const teamsResult = await runTimedPhase('teams', phaseDurationsMs, async () => {
      const teamsToSync = await prisma.team.findMany({
        where: REAL_TEAM_WHERE,
        select: TEAM_SNAPSHOT_SELECT,
      })

      logger.info(`[${source}] Syncing memberships for ${teamsToSync.length} teams...`)

      if (teamsToSync.length === 0) {
        return { totalAttempted: 0, syncedTeamsCount: 0, unchangedCount: 0, failedCount: 0 }
      }

      let failedCount = 0

      type FetchedTeamRoster = {
        team: ExistingTeamSnapshot
        uniqueMembers: IRacingTeamMember[]
      }

      const fetchedRosters = await mapWithConcurrency(
        teamsToSync,
        SYNC_API_CONCURRENCY,
        async (team): Promise<FetchedTeamRoster | null> => {
          if (!team.iracingTeamId || !Number.isInteger(team.iracingTeamId)) {
            logger.warn(
              { teamId: team.id, iracingTeamId: team.iracingTeamId },
              'Skipping team member sync for invalid iracingTeamId'
            )
            return null
          }

          try {
            const iracingMembers = await fetchTeamMembers(team.iracingTeamId)
            // Every valid iRacing team has at least its owner; fetchTeamMembers returns []
            // on transient network/auth errors, so preserve cached memberships rather than wiping.
            if (iracingMembers.length === 0) {
              logger.warn(
                { teamId: team.id, iracingTeamId: team.iracingTeamId },
                'Received empty roster from iRacing; preserving cached team memberships'
              )
              return null
            }

            const uniqueMembers = Array.from(
              new Map(iracingMembers.map((m) => [m.custId, m])).values()
            )
            return { team, uniqueMembers }
          } catch (teamError) {
            failedCount += 1
            logger.error(
              { err: teamError, teamId: team.id, iracingTeamId: team.iracingTeamId, source },
              'Failed to sync memberships for team'
            )
            return null
          }
        }
      )

      const validRosters = fetchedRosters.filter(
        (entry): entry is FetchedTeamRoster => entry !== null
      )

      if (validRosters.length === 0) {
        return {
          totalAttempted: teamsToSync.length,
          syncedTeamsCount: 0,
          unchangedCount: 0,
          failedCount,
        }
      }

      // Deduplicate and batch-sync all TeamMember records once across all fetched teams
      // to eliminate cross-team duplicate upserts and pool contention.
      const allUniqueMembers: Array<{ custId: number; displayName: string }> = []
      for (const { uniqueMembers } of validRosters) {
        for (const member of uniqueMembers) {
          allUniqueMembers.push({ custId: member.custId, displayName: member.displayName })
        }
      }

      let teamMemberByCustId: Map<number, TeamMemberRecord>
      try {
        teamMemberByCustId = await syncTeamMembersRecords(allUniqueMembers)
      } catch (memberSyncError) {
        failedCount += validRosters.length
        logger.error(
          { err: memberSyncError, source, teamsAffected: validRosters.length },
          'Failed to sync team member records'
        )
        return {
          totalAttempted: teamsToSync.length,
          syncedTeamsCount: 0,
          unchangedCount: 0,
          failedCount,
        }
      }

      const usersByCustId = buildUsersByCustomerId(usersToSync)
      let syncedTeamsCount = 0
      let unchangedCount = 0

      await mapWithConcurrency(
        validRosters,
        SYNC_DB_CONCURRENCY,
        async ({ team, uniqueMembers }) => {
          try {
            const teamSyncResult = await applyTeamMembershipDiff(
              team.id,
              uniqueMembers,
              teamMemberByCustId,
              usersByCustId,
              team
            )
            if (teamSyncResult.synced) {
              syncedTeamsCount += 1
              if (!teamSyncResult.changed) {
                unchangedCount += 1
              }
            }
          } catch (teamError) {
            failedCount += 1
            logger.error(
              { err: teamError, teamId: team.id, iracingTeamId: team.iracingTeamId, source },
              'Failed to sync memberships for team'
            )
          }
        }
      )

      return {
        totalAttempted: teamsToSync.length,
        syncedTeamsCount,
        unchangedCount,
        failedCount,
      }
    })
    const { syncedTeamsCount } = teamsResult
    logger.info(
      `[${source}] Finished syncing team memberships (${syncedTeamsCount}/${teamsResult.totalAttempted}, unchanged=${teamsResult.unchangedCount}, failed=${teamsResult.failedCount}).`
    )

    // 5c. Re-evaluate stored INSUFFICIENT_SRG_DRIVERS results against updated SRG team memberships
    let reconciledUpgradedCount = 0
    try {
      const { upgradedCount } = await reconcileInsufficientQualificationResults()
      reconciledUpgradedCount = upgradedCount
      if (upgradedCount > 0) {
        logger.info(
          { source, upgradedCount },
          `[${source}] Retroactively qualified ${upgradedCount} race result(s) after team membership sync.`
        )
      }
    } catch (reconcileError) {
      logger.error(
        { err: reconcileError, source },
        'Failed to reconcile race result participation qualifications'
      )
    }

    // 6. Update Log to Success
    await prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status: SyncStatus.SUCCESS,
        endTime: new Date(),
        count: externalEvents.length,
      },
    })

    if (source === SyncSource.CRON) {
      await flushDiscoveryDigestSafely(source)
    } else if (eventsResult.newEventsCount > 0) {
      logger.info(
        { source, count: eventsResult.newEventsCount },
        `[${source}] Queued ${eventsResult.newEventsCount} new event(s) for the next scheduled discovery digest`
      )
    }

    if (source === SyncSource.CRON) {
      await handleCronSyncRecoveryAlert(log.id, {
        eventsCount: externalEvents.length,
        carClassesCount: externalCarClasses.length,
        usersCount: usersToSync.length,
        teamsCount: syncedTeamsCount,
      })
    }

    revalidatePath('/events')
    revalidatePath('/roster')
    revalidatePath('/admin')
    if (reconciledLinkedCount > 0 || reconciledUpgradedCount > 0) {
      revalidatePath('/hall-of-fame')
      revalidatePath('/trophy-room')
    }

    phaseDurationsMs.totalMs = Math.round(performance.now() - syncStart)

    logger.info(
      {
        source,
        phaseDurationsMs,
        counts: {
          events: externalEvents.length,
          newEvents: eventsResult.newEventsCount,
          carClasses: externalCarClasses.length,
          users: usersToSync.length,
          teams: syncedTeamsCount,
          teamsAttempted: teamsResult.totalAttempted,
        },
        skipped: {
          carClassesUnchanged: carClassesResult.unchangedCount,
          eventsUnchanged: eventsResult.unchangedCount,
          usersUnchanged: usersResult.unchangedCount,
          teamsUnchanged: teamsResult.unchangedCount,
        },
        failures: {
          usersFailed: usersResult.failedCount,
          teamsFailed: teamsResult.failedCount,
        },
      },
      `[${source}] Completed iRacing sync in ${phaseDurationsMs.totalMs}ms`
    )

    // 6b. Optional iRacePlan strategy link auto-sync (isolated — never aborts event sync)
    let iraceplanSync: IRacePlanSyncSummary | undefined
    try {
      const iraceplanResult = await syncUpcomingIRacePlanLinks({
        trigger: source === SyncSource.CRON ? 'cron' : 'manual',
      })
      if (iraceplanResult.status !== 'unconfigured') {
        iraceplanSync =
          iraceplanResult.status === 'failed'
            ? {
                status: 'failed',
                linkedCount: iraceplanResult.linkedCount,
                error: iraceplanResult.error,
              }
            : {
                status: iraceplanResult.status,
                linkedCount: iraceplanResult.linkedCount,
              }
      }
    } catch (iraceplanError) {
      logger.warn(
        { err: iraceplanError, source },
        'Unexpected error running iRacePlan strategy link sync'
      )
      iraceplanSync = {
        status: 'failed',
        linkedCount: 0,
        error: 'iRacePlan sync failed unexpectedly',
      }
    }

    return {
      success: true as const,
      eventsCount: externalEvents.length,
      newEventsCount: eventsResult.newEventsCount,
      carClassesCount: externalCarClasses.length,
      usersCount: usersToSync.length,
      teamsCount: syncedTeamsCount,
      phaseDurationsMs,
      ...(iraceplanSync ? { iraceplanSync } : {}),
    }
  } catch (error: unknown) {
    phaseDurationsMs.totalMs = Math.round(performance.now() - syncStart)
    const message = error instanceof Error ? error.message : 'Unknown error'
    // Log individual CRON sync failures at warn level so transient 1–2 blips do not
    // open GCP Cloud Error Reporting groups; sustained outages escalate to error via
    // ConsecutiveSyncFailureError in handleCronSyncFailureAlert.
    if (source === SyncSource.CRON) {
      logger.warn({ err: error, source, phaseDurationsMs }, 'Failed to sync iRacing data')
    } else {
      logger.error({ err: error, source, phaseDurationsMs }, 'Failed to sync iRacing data')
    }

    // 7. Update Log to Failure
    await prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status: SyncStatus.FAILURE,
        endTime: new Date(),
        error: message,
      },
    })

    if (source === SyncSource.CRON) {
      await handleCronSyncFailureAlert(message, error)
    }

    return {
      success: false as const,
      error: message,
    }
  }
}
