import prisma from '@/lib/prisma'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import { ConsecutiveSyncFailureError } from '@/lib/errors'
import { createLogger } from '@/lib/logger'

const logger = createLogger('sync-alerting')

export const DEFAULT_SYNC_FAILURE_ALERT_THRESHOLD = 3

export interface LeadingFailureStreak {
  consecutiveFailures: number
  firstFailureAt: Date | null
  lastSuccessAt: Date | null
}

export interface SyncRecoveryCounts {
  eventsCount: number
  carClassesCount: number
  usersCount: number
  teamsCount: number
}

/**
 * Reads the consecutive cron sync failure alert threshold from
 * `SYNC_FAILURE_ALERT_THRESHOLD` (positive integer >= 1, default 3).
 */
export function getSyncFailureAlertThreshold(): number {
  const raw = process.env.SYNC_FAILURE_ALERT_THRESHOLD?.trim()
  if (!raw || !/^\d+$/.test(raw)) {
    return DEFAULT_SYNC_FAILURE_ALERT_THRESHOLD
  }
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_SYNC_FAILURE_ALERT_THRESHOLD
  }
  return parsed
}

/**
 * Stateless exponential backoff check for consecutive sync failure alerts.
 * Fires only when `consecutiveFailures / threshold` is a positive power of two
 * (e.g., 3, 6, 12, 24, 48... for threshold = 3).
 */
export function shouldAlertForConsecutiveFailures(
  consecutiveFailures: number,
  threshold = DEFAULT_SYNC_FAILURE_ALERT_THRESHOLD
): boolean {
  if (!Number.isInteger(consecutiveFailures) || consecutiveFailures <= 0) {
    return false
  }
  if (!Number.isInteger(threshold) || threshold < 1) {
    return false
  }
  if (consecutiveFailures < threshold || consecutiveFailures % threshold !== 0) {
    return false
  }

  let ratio = consecutiveFailures / threshold
  while (ratio > 1 && ratio % 2 === 0) {
    ratio /= 2
  }
  return ratio === 1
}

/**
 * Computes the exact consecutive leading `FAILURE` count since the most recent
 * `SUCCESS` row for scheduled cron syncs using O(1)-over-the-wire queries
 * (no row-count cap).
 */
export async function getLeadingFailureStreak(
  excludeId?: string,
  source: SyncSource = SyncSource.CRON
): Promise<LeadingFailureStreak> {
  const lastSuccess = await prisma.syncLog.findFirst({
    where: {
      source,
      status: SyncStatus.SUCCESS,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      startTime: true,
      endTime: true,
    },
  })

  const failureStats = await prisma.syncLog.aggregate({
    where: {
      source,
      status: SyncStatus.FAILURE,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      ...(lastSuccess
        ? {
            OR: [
              { startTime: { gt: lastSuccess.startTime } },
              { startTime: lastSuccess.startTime, id: { gt: lastSuccess.id } },
            ],
          }
        : {}),
    },
    _count: { _all: true },
    _min: { startTime: true },
  })

  const consecutiveFailures = failureStats._count._all
  return {
    consecutiveFailures,
    firstFailureAt: consecutiveFailures > 0 ? failureStats._min.startTime : null,
    lastSuccessAt: lastSuccess ? (lastSuccess.endTime ?? lastSuccess.startTime) : null,
  }
}

/**
 * Evaluates recent scheduled cron sync logs after a failure and logs a
 * `ConsecutiveSyncFailureError` at error level on exponential backoff
 * boundaries so GCP Cloud Error Reporting groups and alerts on sustained
 * outages ($0, independent of Discord). Non-fatal — never throws into sync
 * error handling.
 */
export async function handleCronSyncFailureAlert(
  latestError: string,
  cause?: unknown
): Promise<void> {
  try {
    const threshold = getSyncFailureAlertThreshold()
    const { consecutiveFailures, firstFailureAt, lastSuccessAt } = await getLeadingFailureStreak()

    if (!shouldAlertForConsecutiveFailures(consecutiveFailures, threshold)) {
      return
    }

    const err = new ConsecutiveSyncFailureError(
      consecutiveFailures,
      latestError,
      cause !== undefined ? { cause } : undefined
    )

    // Logging a dedicated Error instance at error level populates stack_trace and
    // serviceContext via buildGcpLogMixin, grouping alerts in Cloud Error Reporting ($0).
    logger.error(
      {
        err,
        consecutiveFailures,
        threshold,
        firstFailureAt,
        lastSuccessAt,
      },
      err.message
    )
  } catch (alertError) {
    logger.error({ err: alertError }, 'Failed to evaluate cron sync failure alert')
  }
}

/**
 * Checks whether a successful scheduled cron sync ended an alerted failure
 * streak and emits a structured recovery log if so. Non-fatal.
 */
export async function handleCronSyncRecoveryAlert(
  currentLogId: string,
  counts: SyncRecoveryCounts
): Promise<void> {
  try {
    const threshold = getSyncFailureAlertThreshold()
    const { consecutiveFailures, firstFailureAt } = await getLeadingFailureStreak(currentLogId)

    if (consecutiveFailures < threshold) {
      return
    }

    logger.info(
      {
        previousConsecutiveFailures: consecutiveFailures,
        firstFailureAt,
        ...counts,
      },
      `iRacing cron sync recovered after ${consecutiveFailures} consecutive failures`
    )
  } catch (alertError) {
    logger.error({ err: alertError }, 'Failed to evaluate cron sync recovery alert')
  }
}

/**
 * Evaluates sustained scheduled iRacePlan sync failures (`SyncSource.IRACEPLAN_CRON`)
 * and logs a `ConsecutiveSyncFailureError` on exponential backoff boundaries so
 * GCP Cloud Error Reporting escalates sustained outages without noisy single-blip alerts.
 * Manual admin clicks (`SyncSource.IRACEPLAN_MANUAL`) are excluded so they cannot skip
 * or distort cron alert boundaries. Non-fatal.
 */
export async function handleIRacePlanSyncFailureAlert(
  latestError: string,
  cause?: unknown
): Promise<void> {
  try {
    const threshold = getSyncFailureAlertThreshold()
    const { consecutiveFailures, firstFailureAt, lastSuccessAt } = await getLeadingFailureStreak(
      undefined,
      SyncSource.IRACEPLAN_CRON
    )

    if (!shouldAlertForConsecutiveFailures(consecutiveFailures, threshold)) {
      return
    }

    const err = new ConsecutiveSyncFailureError(consecutiveFailures, latestError, {
      ...(cause !== undefined ? { cause } : {}),
      syncLabel: 'iRacePlan sync',
    })

    logger.error(
      {
        err,
        source: SyncSource.IRACEPLAN_CRON,
        consecutiveFailures,
        threshold,
        firstFailureAt,
        lastSuccessAt,
      },
      err.message
    )
  } catch (alertError) {
    logger.error({ err: alertError }, 'Failed to evaluate iRacePlan sync failure alert')
  }
}

/**
 * Logs structured recovery when a scheduled iRacePlan sync succeeds after an
 * alerted consecutive-failure streak. Non-fatal.
 */
export async function handleIRacePlanSyncRecoveryAlert(
  currentLogId: string,
  linkedCount: number
): Promise<void> {
  try {
    const threshold = getSyncFailureAlertThreshold()
    const { consecutiveFailures, firstFailureAt } = await getLeadingFailureStreak(
      currentLogId,
      SyncSource.IRACEPLAN_CRON
    )

    if (consecutiveFailures < threshold) {
      return
    }

    logger.info(
      {
        source: SyncSource.IRACEPLAN_CRON,
        previousConsecutiveFailures: consecutiveFailures,
        firstFailureAt,
        linkedCount,
      },
      `iRacePlan sync recovered after ${consecutiveFailures} consecutive failures`
    )
  } catch (alertError) {
    logger.error({ err: alertError }, 'Failed to evaluate iRacePlan sync recovery alert')
  }
}
