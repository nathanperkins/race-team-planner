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
  parseIsoDateOnlyUtc,
  runBackfill,
} from './backfill-race-results'

describe('backfill-race-results CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
  })

  describe('parseIsoDateOnlyUtc', () => {
    it('parses valid YYYY-MM-DD dates as UTC midnight', () => {
      const date = parseIsoDateOnlyUtc('2026-01-15')
      expect(date.toISOString()).toBe('2026-01-15T00:00:00.000Z')
    })

    it('rejects malformed strings and impossible calendar dates like Feb 30', () => {
      for (const bad of ['2026-2-5', '2026/01/15', '2026-02-30', '2026-13-01', 'not-a-date']) {
        expect(() => parseIsoDateOnlyUtc(bad)).toThrow()
      }
    })
  })

  describe('parseBackfillArgs', () => {
    it('returns sensible defaults when no flags are provided', () => {
      expect(parseBackfillArgs([])).toEqual({
        dryRun: false,
        includeExhausted: false,
        paceMs: DEFAULT_BACKFILL_PACE_MS,
        help: false,
      })
    })

    it('parses --dry-run, --since=YYYY-MM-DD, --include-exhausted, and --pace-ms', () => {
      expect(
        parseBackfillArgs([
          '--dry-run',
          '--since=2025-11-01',
          '--include-exhausted',
          '--pace-ms=250',
        ])
      ).toEqual({
        dryRun: true,
        since: new Date('2025-11-01T00:00:00.000Z'),
        includeExhausted: true,
        paceMs: 250,
        help: false,
      })
    })

    it('supports space-separated --since and --pace-ms flags', () => {
      expect(parseBackfillArgs(['--since', '2026-03-01', '--pace-ms', '0'])).toEqual({
        dryRun: false,
        since: new Date('2026-03-01T00:00:00.000Z'),
        includeExhausted: false,
        paceMs: 0,
        help: false,
      })
    })

    it('rejects unknown flags and invalid --pace-ms values', () => {
      expect(() => parseBackfillArgs(['--bogus'])).toThrow(/Unknown option/)
      expect(() => parseBackfillArgs(['--pace-ms=-5'])).toThrow(/Invalid --pace-ms/)
      expect(() => parseBackfillArgs(['--since'])).toThrow(/Missing value/)
    })
  })

  describe('runBackfill', () => {
    it('invokes syncFn with BACKFILL source, unbounded lookback, dryRun, since, and skipRevalidate', async () => {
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

      const exitCode = await runBackfill(['--dry-run', '--since=2026-01-01', '--pace-ms=100'], {
        syncFn,
      })

      expect(exitCode).toBe(0)
      expect(syncFn).toHaveBeenCalledWith({
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        since: new Date('2026-01-01T00:00:00.000Z'),
        includeStatuses: [ResultsSyncStatus.PENDING],
        dryRun: true,
        paceDelayMs: 100,
        skipRevalidate: true,
      })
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

    it('prints usage and returns 0 on --help without calling syncFn', async () => {
      const syncFn = vi.fn()
      expect(await runBackfill(['--help'], { syncFn })).toBe(0)
      expect(syncFn).not.toHaveBeenCalled()
    })
  })
})
