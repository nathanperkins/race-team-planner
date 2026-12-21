import { features } from '@/lib/config'
import { fetchSubsessionResult } from '@/lib/iracing'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { normalizeSplitCount, planSplitCountBackfillQueue } from './qualification'
import { safeRevalidateResultsPages, sleep } from './sync-executor'
import { validateDateRange } from './sync-planner'
import type { BackfillSplitCountsOptions, BackfillSplitCountsResult } from './types'

const logger = createLogger('results-sync-service')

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
  const dateValidation = validateDateRange(since, until)
  if (!dateValidation.valid) {
    return buildErrorResult(dateValidation.error)
  }

  const { startTimeFilter } = dateValidation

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

    const { trophyCandidates, queue } = planSplitCountBackfillQueue(rawCandidates)
    const dryRunRowCountBySubsession = new Map<number, number>()
    if (dryRun && queue.length > 0 && typeof db.raceResult.groupBy === 'function') {
      const grouped = await db.raceResult.groupBy({
        by: ['subsessionId'],
        where: {
          subsessionId: { in: queue.map((item) => item.subsessionId) },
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
      const meta = queue[idx]
      const { subsessionId } = meta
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
