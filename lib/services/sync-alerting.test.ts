import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import { ConsecutiveSyncFailureError, UserFacingError } from '@/lib/errors'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

const mockSyncLogFindFirst = vi.fn()
const mockSyncLogAggregate = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    syncLog: {
      findFirst: (...args: unknown[]) => mockSyncLogFindFirst(...args),
      aggregate: (...args: unknown[]) => mockSyncLogAggregate(...args),
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  getLeadingFailureStreak,
  getSyncFailureAlertThreshold,
  handleCronSyncFailureAlert,
  handleCronSyncRecoveryAlert,
  handleIRacePlanSyncFailureAlert,
  handleIRacePlanSyncRecoveryAlert,
  shouldAlertForConsecutiveFailures,
} from './sync-alerting'

describe('sync-alerting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    vi.stubEnv('SYNC_FAILURE_ALERT_THRESHOLD', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('getSyncFailureAlertThreshold', () => {
    it('defaults to 3 when unset, empty, or invalid', () => {
      expect(getSyncFailureAlertThreshold()).toBe(3)

      for (const invalid of ['   ', '0', '-2', '3.5', '3abc', 'abc', 'NaN']) {
        vi.stubEnv('SYNC_FAILURE_ALERT_THRESHOLD', invalid)
        expect(getSyncFailureAlertThreshold()).toBe(3)
      }
    })

    it('parses valid positive integer thresholds >= 1', () => {
      vi.stubEnv('SYNC_FAILURE_ALERT_THRESHOLD', '1')
      expect(getSyncFailureAlertThreshold()).toBe(1)

      vi.stubEnv('SYNC_FAILURE_ALERT_THRESHOLD', ' 5 ')
      expect(getSyncFailureAlertThreshold()).toBe(5)

      vi.stubEnv('SYNC_FAILURE_ALERT_THRESHOLD', '12')
      expect(getSyncFailureAlertThreshold()).toBe(12)
    })
  })

  describe('shouldAlertForConsecutiveFailures', () => {
    it('follows stateless exponential backoff for default threshold 3 (3, 6, 12, 24, 48...)', () => {
      const alertingCounts = new Set([3, 6, 12, 24, 48])
      for (let i = 0; i <= 50; i++) {
        expect(shouldAlertForConsecutiveFailures(i)).toBe(alertingCounts.has(i))
      }
      expect(shouldAlertForConsecutiveFailures(192)).toBe(true)
    })

    it('supports custom thresholds like 1 and 2', () => {
      expect(shouldAlertForConsecutiveFailures(1, 1)).toBe(true)
      expect(shouldAlertForConsecutiveFailures(2, 1)).toBe(true)
      expect(shouldAlertForConsecutiveFailures(3, 1)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(4, 1)).toBe(true)
      expect(shouldAlertForConsecutiveFailures(8, 1)).toBe(true)

      expect(shouldAlertForConsecutiveFailures(1, 2)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(2, 2)).toBe(true)
      expect(shouldAlertForConsecutiveFailures(4, 2)).toBe(true)
      expect(shouldAlertForConsecutiveFailures(6, 2)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(8, 2)).toBe(true)
    })

    it('returns false for non-positive or non-integer inputs', () => {
      expect(shouldAlertForConsecutiveFailures(0, 3)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(-3, 3)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(3.5, 3)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(3, 0)).toBe(false)
      expect(shouldAlertForConsecutiveFailures(3, -1)).toBe(false)
    })
  })

  describe('getLeadingFailureStreak', () => {
    it('returns zeroes and nulls when no sync logs exist', async () => {
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 0 },
        _min: { startTime: null },
      })

      await expect(getLeadingFailureStreak()).resolves.toEqual({
        consecutiveFailures: 0,
        firstFailureAt: null,
        lastSuccessAt: null,
      })

      expect(mockSyncLogFindFirst).toHaveBeenCalledWith({
        where: {
          source: SyncSource.CRON,
          status: SyncStatus.SUCCESS,
        },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
        select: { id: true, startTime: true, endTime: true },
      })
      expect(mockSyncLogAggregate).toHaveBeenCalledWith({
        where: {
          source: SyncSource.CRON,
          status: SyncStatus.FAILURE,
        },
        _count: { _all: true },
        _min: { startTime: true },
      })
    })

    it('counts leading failures after last success using exact tie-breaking filter and supports >100 failures', async () => {
      const lastSuccessStart = new Date('2026-12-01T00:00:00Z')
      const lastSuccessEnd = new Date('2026-12-01T00:02:00Z')
      const firstFail = new Date('2026-12-01T04:00:00Z')

      mockSyncLogFindFirst.mockResolvedValueOnce({
        id: 'success-1',
        startTime: lastSuccessStart,
        endTime: lastSuccessEnd,
      })
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 192 },
        _min: { startTime: firstFail },
      })

      await expect(getLeadingFailureStreak()).resolves.toEqual({
        consecutiveFailures: 192,
        firstFailureAt: firstFail,
        lastSuccessAt: lastSuccessEnd,
      })

      expect(mockSyncLogAggregate).toHaveBeenCalledWith({
        where: {
          source: SyncSource.CRON,
          status: SyncStatus.FAILURE,
          OR: [
            { startTime: { gt: lastSuccessStart } },
            { startTime: lastSuccessStart, id: { gt: 'success-1' } },
          ],
        },
        _count: { _all: true },
        _min: { startTime: true },
      })
    })

    it('falls back to startTime when last success endTime is null and applies excludeId', async () => {
      const successStart = new Date('2026-12-03T00:00:00Z')
      mockSyncLogFindFirst.mockResolvedValueOnce({
        id: 'success-0',
        startTime: successStart,
        endTime: null,
      })
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 0 },
        _min: { startTime: null },
      })

      await expect(getLeadingFailureStreak('current-log-id')).resolves.toEqual({
        consecutiveFailures: 0,
        firstFailureAt: null,
        lastSuccessAt: successStart,
      })

      expect(mockSyncLogFindFirst).toHaveBeenCalledWith({
        where: {
          source: SyncSource.CRON,
          status: SyncStatus.SUCCESS,
          id: { not: 'current-log-id' },
        },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
        select: { id: true, startTime: true, endTime: true },
      })
      expect(mockSyncLogAggregate).toHaveBeenCalledWith({
        where: {
          source: SyncSource.CRON,
          status: SyncStatus.FAILURE,
          id: { not: 'current-log-id' },
          OR: [
            { startTime: { gt: successStart } },
            { startTime: successStart, id: { gt: 'success-0' } },
          ],
        },
        _count: { _all: true },
        _min: { startTime: true },
      })
    })
  })

  describe('handleCronSyncFailureAlert', () => {
    it('does not alert when consecutive failures are below threshold or between backoff steps', async () => {
      const now = new Date('2026-12-03T12:00:00Z')
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 2 },
        _min: { startTime: now },
      })

      await handleCronSyncFailureAlert('iRacing 503')

      expect(mockLogger.error).not.toHaveBeenCalled()

      // 4 consecutive failures (between 3 and 6) -> suppressed
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 4 },
        _min: { startTime: now },
      })

      await handleCronSyncFailureAlert('iRacing 503')
      expect(mockLogger.error).not.toHaveBeenCalled()
    })

    it('logs ConsecutiveSyncFailureError for Cloud Error Reporting at backoff boundaries including >100 failures', async () => {
      const t1 = new Date('2026-12-03T04:00:00Z')
      const lastOk = new Date('2026-12-03T00:01:00Z')
      const rootCause = new Error('OAuth token expired')

      mockSyncLogFindFirst.mockResolvedValueOnce({
        id: 'success-1',
        startTime: lastOk,
        endTime: lastOk,
      })
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 3 },
        _min: { startTime: t1 },
      })

      await handleCronSyncFailureAlert('OAuth token expired', rootCause)

      expect(mockLogger.error).toHaveBeenCalledTimes(1)
      const [logPayload, logMessage] = mockLogger.error.mock.calls[0]
      expect(logPayload.err).toBeInstanceOf(ConsecutiveSyncFailureError)
      expect(logPayload.err).not.toBeInstanceOf(UserFacingError)
      expect(logPayload.err.name).toBe('ConsecutiveSyncFailureError')
      expect(logPayload.err.consecutiveFailures).toBe(3)
      expect(logPayload.err.latestError).toBe('OAuth token expired')
      expect(logPayload.err.cause).toBe(rootCause)
      expect(logPayload.consecutiveFailures).toBe(3)
      expect(logPayload.threshold).toBe(3)
      expect(logPayload.firstFailureAt).toEqual(t1)
      expect(logPayload.lastSuccessAt).toEqual(lastOk)
      expect(logMessage).toBe('iRacing cron sync failed 3 consecutive times: OAuth token expired')

      // 192 consecutive failures (3 * 2^6 > 100) still fires accurately without pinning at 100
      mockSyncLogFindFirst.mockResolvedValueOnce({
        id: 'success-1',
        startTime: lastOk,
        endTime: lastOk,
      })
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 192 },
        _min: { startTime: t1 },
      })

      await handleCronSyncFailureAlert('Still down')
      expect(mockLogger.error).toHaveBeenCalledTimes(2)
      const [secondPayload, secondMessage] = mockLogger.error.mock.calls[1]
      expect(secondPayload.err).toBeInstanceOf(ConsecutiveSyncFailureError)
      expect(secondPayload.consecutiveFailures).toBe(192)
      expect(secondMessage).toBe('iRacing cron sync failed 192 consecutive times: Still down')
    })

    it('is non-fatal if Prisma throws', async () => {
      mockSyncLogFindFirst.mockRejectedValueOnce(new Error('DB temporarily unavailable'))

      await expect(handleCronSyncFailureAlert('upstream error')).resolves.toBeUndefined()
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ err: expect.any(Error) }),
        'Failed to evaluate cron sync failure alert'
      )
    })
  })

  describe('handleCronSyncRecoveryAlert', () => {
    const counts = { eventsCount: 10, carClassesCount: 5, usersCount: 20, teamsCount: 3 }

    it('does not log recovery when previous failure streak is below threshold', async () => {
      const now = new Date('2026-12-03T12:00:00Z')
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 2 },
        _min: { startTime: now },
      })

      await handleCronSyncRecoveryAlert('current-log-id', counts)

      expect(mockSyncLogFindFirst).toHaveBeenCalledWith({
        where: {
          id: { not: 'current-log-id' },
          source: SyncSource.CRON,
          status: SyncStatus.SUCCESS,
        },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
        select: { id: true, startTime: true, endTime: true },
      })
      expect(mockLogger.info).not.toHaveBeenCalled()
    })

    it('logs structured info recovery when streak >= threshold (including >100 failures)', async () => {
      const t1 = new Date('2026-12-01T04:00:00Z')
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 145 },
        _min: { startTime: t1 },
      })

      await handleCronSyncRecoveryAlert('current-log-id', counts)

      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          previousConsecutiveFailures: 145,
          firstFailureAt: t1,
          ...counts,
        }),
        'iRacing cron sync recovered after 145 consecutive failures'
      )
    })

    it('is non-fatal when DB throws', async () => {
      mockSyncLogFindFirst.mockRejectedValueOnce(new Error('DB error'))

      await expect(handleCronSyncRecoveryAlert('log-1', counts)).resolves.toBeUndefined()
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ err: expect.any(Error) }),
        'Failed to evaluate cron sync recovery alert'
      )
    })
  })

  describe('handleIRacePlanSyncFailureAlert', () => {
    it('filters leading failure streaks strictly by SyncSource.IRACEPLAN_CRON and labels ConsecutiveSyncFailureError', async () => {
      const t1 = new Date('2026-12-03T04:00:00Z')
      const lastOk = new Date('2026-12-03T00:01:00Z')
      const rootCause = new Error('HTTP 429')

      mockSyncLogFindFirst.mockResolvedValueOnce({
        id: 'irp-ok-1',
        startTime: lastOk,
        endTime: lastOk,
      })
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 3 },
        _min: { startTime: t1 },
      })

      await handleIRacePlanSyncFailureAlert('iRacePlan API rate-limited (HTTP 429)', rootCause)

      expect(mockSyncLogFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            source: SyncSource.IRACEPLAN_CRON,
            status: SyncStatus.SUCCESS,
          }),
        })
      )
      expect(mockSyncLogAggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            source: SyncSource.IRACEPLAN_CRON,
            status: SyncStatus.FAILURE,
          }),
        })
      )
      expect(mockLogger.error).toHaveBeenCalledTimes(1)
      const [logPayload, logMessage] = mockLogger.error.mock.calls[0]
      expect(logPayload.err).toBeInstanceOf(ConsecutiveSyncFailureError)
      expect(logPayload.source).toBe(SyncSource.IRACEPLAN_CRON)
      expect(logPayload.consecutiveFailures).toBe(3)
      expect(logMessage).toBe(
        'iRacePlan sync failed 3 consecutive times: iRacePlan API rate-limited (HTTP 429)'
      )
    })

    it('suppresses alerts below threshold', async () => {
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 2 },
        _min: { startTime: new Date('2026-12-03T12:00:00Z') },
      })

      await handleIRacePlanSyncFailureAlert('HTTP 503')
      expect(mockLogger.error).not.toHaveBeenCalled()
    })
  })

  describe('handleIRacePlanSyncRecoveryAlert', () => {
    it('logs recovery when IRACEPLAN_CRON recovers from an alerted streak', async () => {
      const t1 = new Date('2026-12-01T04:00:00Z')
      mockSyncLogFindFirst.mockResolvedValueOnce(null)
      mockSyncLogAggregate.mockResolvedValueOnce({
        _count: { _all: 6 },
        _min: { startTime: t1 },
      })

      await handleIRacePlanSyncRecoveryAlert('irp-log-now', 2)

      expect(mockSyncLogFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { not: 'irp-log-now' },
            source: SyncSource.IRACEPLAN_CRON,
            status: SyncStatus.SUCCESS,
          }),
        })
      )
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          source: SyncSource.IRACEPLAN_CRON,
          previousConsecutiveFailures: 6,
          firstFailureAt: t1,
          linkedCount: 2,
        }),
        'iRacePlan sync recovered after 6 consecutive failures'
      )
    })
  })
})
