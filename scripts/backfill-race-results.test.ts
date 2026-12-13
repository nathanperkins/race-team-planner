import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  DEFAULT_BACKFILL_PACE_MS,
  parseBackfillArgs,
  parseIsoDateEndOfDayUtc,
  parseIsoDateOnlyUtc,
  runBackfill,
} from './backfill-race-results'

describe('backfill-race-results CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
  })

  describe('parseIsoDateOnlyUtc & parseIsoDateEndOfDayUtc', () => {
    it('parses valid YYYY-MM-DD dates as UTC midnight', () => {
      const date = parseIsoDateOnlyUtc('2026-01-15')
      expect(date.toISOString()).toBe('2026-01-15T00:00:00.000Z')
    })

    it('parses valid --until YYYY-MM-DD dates as inclusive end-of-day UTC (23:59:59.999Z)', () => {
      const date = parseIsoDateEndOfDayUtc('2025-03-31')
      expect(date.toISOString()).toBe('2025-03-31T23:59:59.999Z')
    })

    it('rejects malformed strings and impossible calendar dates like Feb 30', () => {
      for (const bad of ['2026-2-5', '2026/01/15', '2026-02-30', '2026-13-01', 'not-a-date']) {
        expect(() => parseIsoDateOnlyUtc(bad)).toThrow(/--since/)
        expect(() => parseIsoDateEndOfDayUtc(bad)).toThrow(/--until/)
      }
    })
  })

  describe('parseBackfillArgs', () => {
    it('returns sensible defaults when no flags are provided', () => {
      expect(parseBackfillArgs([])).toEqual({
        dryRun: false,
        includeExhausted: false,
        includeComplete: false,
        reconcileExisting: false,
        backfillSplits: false,
        paceMs: DEFAULT_BACKFILL_PACE_MS,
        help: false,
      })
    })

    it('parses --dry-run, --since=YYYY-MM-DD, --until=YYYY-MM-DD, --include-exhausted, --include-complete, and --pace-ms', () => {
      expect(
        parseBackfillArgs([
          '--dry-run',
          '--since=2025-11-01',
          '--until=2025-12-31',
          '--include-exhausted',
          '--include-complete',
          '--pace-ms=250',
        ])
      ).toEqual({
        dryRun: true,
        since: new Date('2025-11-01T00:00:00.000Z'),
        until: new Date('2025-12-31T23:59:59.999Z'),
        includeExhausted: true,
        includeComplete: true,
        reconcileExisting: false,
        backfillSplits: false,
        paceMs: 250,
        help: false,
      })
    })

    it('supports space-separated --since, --until, and --pace-ms flags plus same-day --since/--until bounds', () => {
      expect(
        parseBackfillArgs(['--since', '2026-03-01', '--until', '2026-03-01', '--pace-ms', '0'])
      ).toEqual({
        dryRun: false,
        since: new Date('2026-03-01T00:00:00.000Z'),
        until: new Date('2026-03-01T23:59:59.999Z'),
        includeExhausted: false,
        includeComplete: false,
        reconcileExisting: false,
        backfillSplits: false,
        paceMs: 0,
        help: false,
      })
    })

    it('rejects inverted date ranges where --since is after --until', () => {
      expect(() => parseBackfillArgs(['--since=2025-04-01', '--until=2025-03-31'])).toThrow(
        /Invalid date range.*--since.*--until/i
      )
    })

    it('parses --reconcile-existing with --dry-run, --since, and --until and rejects combining with --backfill-splits, --include-exhausted, or --include-complete', () => {
      expect(
        parseBackfillArgs([
          '--reconcile-existing',
          '--dry-run',
          '--since=2025-01-01',
          '--until=2025-06-30',
        ])
      ).toEqual({
        dryRun: true,
        since: new Date('2025-01-01T00:00:00.000Z'),
        until: new Date('2025-06-30T23:59:59.999Z'),
        includeExhausted: false,
        includeComplete: false,
        reconcileExisting: true,
        backfillSplits: false,
        paceMs: DEFAULT_BACKFILL_PACE_MS,
        help: false,
      })

      expect(() => parseBackfillArgs(['--reconcile-existing', '--include-exhausted'])).toThrow(
        /cannot be combined/i
      )
      expect(() => parseBackfillArgs(['--reconcile-existing', '--include-complete'])).toThrow(
        /cannot be combined/i
      )
      expect(() => parseBackfillArgs(['--reconcile-existing', '--backfill-splits'])).toThrow(
        /cannot be combined/i
      )
    })

    it('parses --backfill-splits with --dry-run, --since, --until, and --pace-ms and rejects combining with --include-exhausted or --include-complete', () => {
      expect(
        parseBackfillArgs([
          '--backfill-splits',
          '--dry-run',
          '--since=2025-01-01',
          '--until=2025-12-31',
          '--pace-ms=200',
        ])
      ).toEqual({
        dryRun: true,
        since: new Date('2025-01-01T00:00:00.000Z'),
        until: new Date('2025-12-31T23:59:59.999Z'),
        includeExhausted: false,
        includeComplete: false,
        reconcileExisting: false,
        backfillSplits: true,
        paceMs: 200,
        help: false,
      })

      expect(() => parseBackfillArgs(['--backfill-splits', '--include-exhausted'])).toThrow(
        /cannot be combined/i
      )
      expect(() => parseBackfillArgs(['--backfill-splits', '--include-complete'])).toThrow(
        /cannot be combined/i
      )
    })

    it('rejects unknown flags, invalid --pace-ms values, and missing --since/--until values', () => {
      expect(() => parseBackfillArgs(['--bogus'])).toThrow(/Unknown option/)
      expect(() => parseBackfillArgs(['--pace-ms=-5'])).toThrow(/Invalid --pace-ms/)
      expect(() => parseBackfillArgs(['--since'])).toThrow(/Missing value/)
      expect(() => parseBackfillArgs(['--until'])).toThrow(/Missing value/)
    })
  })

  describe('runBackfill', () => {
    it('invokes syncFn with BACKFILL source, unbounded lookback, dryRun, since, until, and skipRevalidate', async () => {
      const syncFn = vi.fn().mockResolvedValue({
        success: true,
        skipped: false,
        dryRun: true,
        racesChecked: 3,
        racesCompleted: 0,
        racesExhausted: 0,
        subsessionsFetched: 6,
        resultsMatched: 1,
        resultsCreated: 0,
        resultsUpdated: 0,
        errorsCount: 0,
        durationMs: 1200,
        matches: [
          {
            raceId: 'race-1',
            eventId: 'ev-1',
            eventName: '24 Hours of Daytona',
            subsessionId: 80123456,
            iracingTeamId: -330963,
            teamName: 'APEX Blue',
            finishPositionInClass: 2,
            carsInClass: 18,
          },
        ],
      })

      const exitCode = await runBackfill(
        ['--dry-run', '--since=2026-01-01', '--until=2026-02-01', '--pace-ms=100'],
        {
          syncFn,
        }
      )

      expect(exitCode).toBe(0)
      expect(syncFn).toHaveBeenCalledWith({
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        since: new Date('2026-01-01T00:00:00.000Z'),
        until: new Date('2026-02-01T23:59:59.999Z'),
        includeStatuses: [ResultsSyncStatus.PENDING],
        dryRun: true,
        paceDelayMs: 100,
        skipRevalidate: true,
      })
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: true,
          since: '2026-01-01T00:00:00.000Z',
          until: '2026-02-01T23:59:59.999Z',
        }),
        '[DRY RUN] Starting historical iRacing race results backfill'
      )
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: true,
          resultsMatched: 1,
          racesChecked: 3,
          subsessionsFetched: 6,
        }),
        '[DRY RUN] Historical race results backfill complete'
      )
      // Matched results are logged in real time inside results-sync-service, not duplicated at the end
      const infoMessages = mockLogger.info.mock.calls.map((call) =>
        typeof call[1] === 'string' ? call[1] : call[0]
      )
      expect(infoMessages.some((msg) => msg.includes('Matched result:'))).toBe(false)
    })

    it('invokes reconcileFn without calling syncFn when --reconcile-existing is passed and forwards since/until', async () => {
      const syncFn = vi.fn()
      const reconcileFn = vi.fn().mockResolvedValue({
        success: true,
        dryRun: true,
        driverLinksUpdated: 2,
        resultsChecked: 10,
        resultsUpgraded: 1,
        resultsDowngraded: 2,
        resultsReclassified: 0,
        racesChecked: 5,
        outcomesUpdated: 4,
        outcomesByTarget: { DNS: 3, NO_SRG_TEAMMATE: 1 },
        durationMs: 42,
      })

      const exitCode = await runBackfill(
        ['--reconcile-existing', '--dry-run', '--since=2025-01-01', '--until=2025-06-30'],
        { syncFn, reconcileFn }
      )

      expect(exitCode).toBe(0)
      expect(syncFn).not.toHaveBeenCalled()
      expect(reconcileFn).toHaveBeenCalledWith({
        dryRun: true,
        since: new Date('2025-01-01T00:00:00.000Z'),
        until: new Date('2025-06-30T23:59:59.999Z'),
      })
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: true,
          since: '2025-01-01T00:00:00.000Z',
          until: '2025-06-30T23:59:59.999Z',
        }),
        '[DRY RUN] Starting zero-API historical race results & outcomes reconciliation'
      )
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: true,
          driverLinksUpdated: 2,
          resultsDowngraded: 2,
          resultsReclassified: 0,
          outcomesUpdated: 4,
        }),
        '[DRY RUN] Historical race results & outcomes reconciliation complete'
      )

      const failedReconcileFn = vi.fn().mockResolvedValue({
        success: false,
        dryRun: false,
        driverLinksUpdated: 0,
        resultsChecked: 0,
        resultsUpgraded: 0,
        resultsDowngraded: 0,
        resultsReclassified: 0,
        racesChecked: 0,
        outcomesUpdated: 0,
        outcomesByTarget: {},
        durationMs: 5,
        error: 'DB error',
      })
      expect(await runBackfill(['--reconcile-existing'], { reconcileFn: failedReconcileFn })).toBe(
        1
      )
    })

    it('forwards COMPLETE status with --include-complete alone and combined with --include-exhausted', async () => {
      const okSync = vi.fn().mockResolvedValue({
        success: true,
        skipped: false,
        dryRun: false,
        racesChecked: 0,
        racesCompleted: 0,
        racesExhausted: 0,
        subsessionsFetched: 0,
        resultsMatched: 0,
        resultsCreated: 0,
        resultsUpdated: 0,
        errorsCount: 0,
        durationMs: 10,
        matches: [],
      })

      expect(await runBackfill(['--include-complete'], { syncFn: okSync })).toBe(0)
      expect(okSync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.COMPLETE],
        })
      )

      expect(
        await runBackfill(['--include-exhausted', '--include-complete'], { syncFn: okSync })
      ).toBe(0)
      expect(okSync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          includeStatuses: [
            ResultsSyncStatus.PENDING,
            ResultsSyncStatus.EXHAUSTED,
            ResultsSyncStatus.COMPLETE,
          ],
        })
      )
    })

    it('returns exit code 1 when sync reports failure or partial errors', async () => {
      const failSync = vi.fn().mockResolvedValue({
        success: false,
        error: 'iRacing auth failed',
      })
      expect(await runBackfill([], { syncFn: failSync })).toBe(1)

      const partialErrorSync = vi.fn().mockResolvedValue({
        success: true,
        skipped: false,
        dryRun: false,
        racesChecked: 2,
        racesCompleted: 1,
        racesExhausted: 0,
        subsessionsFetched: 2,
        resultsMatched: 1,
        resultsCreated: 1,
        resultsUpdated: 0,
        errorsCount: 1,
        durationMs: 300,
        matches: [],
      })
      expect(await runBackfill(['--include-exhausted'], { syncFn: partialErrorSync })).toBe(1)
      expect(partialErrorSync).toHaveBeenCalledWith(
        expect.objectContaining({
          includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED],
        })
      )
    })

    it('invokes backfillSplitsFn without calling syncFn or reconcileFn when --backfill-splits is passed', async () => {
      const syncFn = vi.fn()
      const reconcileFn = vi.fn()
      const backfillSplitsFn = vi.fn().mockResolvedValue({
        success: true,
        dryRun: true,
        candidatesChecked: 5,
        subsessionsQueued: 4,
        subsessionsFetched: 4,
        subsessionsUpdated: 3,
        subsessionsUnavailable: 1,
        rowsUpdated: 4,
        errorsCount: 0,
        durationMs: 310,
      })

      const exitCode = await runBackfill(
        [
          '--backfill-splits',
          '--dry-run',
          '--since=2025-01-01',
          '--until=2025-12-31',
          '--pace-ms=150',
        ],
        { syncFn, reconcileFn, backfillSplitsFn }
      )

      expect(exitCode).toBe(0)
      expect(syncFn).not.toHaveBeenCalled()
      expect(reconcileFn).not.toHaveBeenCalled()
      expect(backfillSplitsFn).toHaveBeenCalledWith({
        dryRun: true,
        since: new Date('2025-01-01T00:00:00.000Z'),
        until: new Date('2025-12-31T23:59:59.999Z'),
        paceDelayMs: 150,
        skipRevalidate: true,
      })

      const partialErrorFn = vi.fn().mockResolvedValue({
        success: true,
        dryRun: false,
        candidatesChecked: 2,
        subsessionsQueued: 2,
        subsessionsFetched: 1,
        subsessionsUpdated: 1,
        subsessionsUnavailable: 0,
        rowsUpdated: 1,
        errorsCount: 1,
        durationMs: 120,
      })
      expect(await runBackfill(['--backfill-splits'], { backfillSplitsFn: partialErrorFn })).toBe(1)

      const failedFn = vi.fn().mockResolvedValue({
        success: false,
        dryRun: false,
        candidatesChecked: 0,
        subsessionsQueued: 0,
        subsessionsFetched: 0,
        subsessionsUpdated: 0,
        subsessionsUnavailable: 0,
        rowsUpdated: 0,
        errorsCount: 0,
        durationMs: 10,
        error: 'iRacing integration is not enabled',
      })
      expect(await runBackfill(['--backfill-splits'], { backfillSplitsFn: failedFn })).toBe(1)
    })

    it('prints usage and returns 0 on --help without calling syncFn, reconcileFn, or backfillSplitsFn', async () => {
      const syncFn = vi.fn()
      const reconcileFn = vi.fn()
      const backfillSplitsFn = vi.fn()
      expect(await runBackfill(['--help'], { syncFn, reconcileFn, backfillSplitsFn })).toBe(0)
      expect(syncFn).not.toHaveBeenCalled()
      expect(reconcileFn).not.toHaveBeenCalled()
      expect(backfillSplitsFn).not.toHaveBeenCalled()
    })
  })
})
