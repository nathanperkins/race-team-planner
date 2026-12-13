import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  backfillEventSportingRulesets,
  DEFAULT_BACKFILL_PACE_MS,
  parseEventRulesetBackfillArgs,
  parseSeasonIdFromExternalId,
  resolveEventSeasonId,
  runEventRulesetBackfill,
  UPDATE_BATCH_SIZE,
  type EventRulesetBackfillDb,
  type EventRulesetCandidate,
} from './backfill-event-rulesets'

function makeEvent(overrides: Partial<EventRulesetCandidate> = {}): EventRulesetCandidate {
  return {
    id: 'evt-1',
    name: 'IMSA Endurance Series - Week 3',
    externalId: 'ir_419_6310_w2',
    seasonId: 6310,
    startTime: new Date('2026-07-12T12:00:00Z'), // 2026 Q3
    sportingRuleset: null,
    ...overrides,
  }
}

function makeMockDb(events: EventRulesetCandidate[]) {
  const findMany = vi.fn().mockResolvedValue(events)
  const updateMany = vi.fn(
    async (args: { where: { id: { in: string[] } }; data: { sportingRuleset: string } }) => ({
      count: args.where.id.in.length,
    })
  )
  const db: EventRulesetBackfillDb = {
    event: {
      findMany,
      updateMany,
    },
  }
  return { db, findMany, updateMany }
}

describe('backfill-event-rulesets CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
  })

  describe('parseEventRulesetBackfillArgs', () => {
    it('returns safe defaults when no flags are provided', () => {
      expect(parseEventRulesetBackfillArgs([])).toEqual({
        dryRun: false,
        overwrite: false,
        paceMs: DEFAULT_BACKFILL_PACE_MS,
        help: false,
      })
    })

    it('parses --dry-run, --overwrite, --pace-ms (equals and space forms), and --help/-h', () => {
      expect(parseEventRulesetBackfillArgs(['--dry-run', '--overwrite', '--pace-ms=150'])).toEqual({
        dryRun: true,
        overwrite: true,
        paceMs: 150,
        help: false,
      })

      expect(parseEventRulesetBackfillArgs(['--pace-ms', '0', '-h'])).toEqual({
        dryRun: false,
        overwrite: false,
        paceMs: 0,
        help: true,
      })
    })

    it('rejects unknown options and invalid --pace-ms values', () => {
      expect(() => parseEventRulesetBackfillArgs(['--unknown'])).toThrow(/Unknown option/)
      expect(() => parseEventRulesetBackfillArgs(['--pace-ms=-1'])).toThrow(/Invalid --pace-ms/)
      expect(() => parseEventRulesetBackfillArgs(['--pace-ms', 'abc'])).toThrow(
        /Invalid or missing value for --pace-ms/
      )
      expect(() => parseEventRulesetBackfillArgs(['--pace-ms'])).toThrow(
        /Invalid or missing value for --pace-ms/
      )
    })
  })

  describe('parseSeasonIdFromExternalId & resolveEventSeasonId', () => {
    it('parses positive 32-bit seasonId from synced externalId and rejects custom/seed/overflow IDs', () => {
      expect(parseSeasonIdFromExternalId('ir_419_6310_w2')).toBe(6310)
      expect(parseSeasonIdFromExternalId('ir_275_6236_w0')).toBe(6236)
      expect(parseSeasonIdFromExternalId('ir_seed_bathurst_2026')).toBeNull()
      expect(parseSeasonIdFromExternalId('ir_419_6310_w2_s0')).toBeNull()
      expect(parseSeasonIdFromExternalId('ir_0_6310_w2')).toBeNull()
      expect(parseSeasonIdFromExternalId('ir_419_0_w2')).toBeNull()
      expect(parseSeasonIdFromExternalId('ir_419_2147483648_w2')).toBeNull()
      expect(parseSeasonIdFromExternalId(null)).toBeNull()
    })

    it('prefers stored Event.seasonId and falls back to parsing externalId when seasonId is null', () => {
      expect(resolveEventSeasonId({ seasonId: 6310, externalId: 'ir_419_9999_w1' })).toBe(6310)
      expect(resolveEventSeasonId({ seasonId: null, externalId: 'ir_275_6236_w4' })).toBe(6236)
      expect(resolveEventSeasonId({ seasonId: null, externalId: 'ir_seed_spa_2026' })).toBeNull()
    })
  })

  describe('backfillEventSportingRulesets', () => {
    it('resolves active seasons in Pass 1 with zero historical quarter API calls', async () => {
      const events = [
        makeEvent({
          id: 'evt-nec-1',
          name: 'NEC Round 1',
          externalId: 'ir_275_6236_w0',
          seasonId: 6236,
          startTime: new Date('2026-04-12T12:00:00Z'),
        }),
        makeEvent({
          id: 'evt-gt-1',
          name: 'GT Endurance Series',
          externalId: 'ir_300_6400_w1',
          seasonId: null, // tests fallback parsing from externalId
          startTime: new Date('2026-07-05T12:00:00Z'),
        }),
      ]
      const { db, findMany, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn().mockResolvedValueOnce(
        new Map<number, string | null>([
          [6236, 'NEC'],
          [6400, 'NONE'],
        ])
      )
      const sleepFn = vi.fn().mockResolvedValue(undefined)

      const result = await backfillEventSportingRulesets({
        db,
        fetchSeasonsFn,
        sleepFn,
        paceDelayMs: 50,
      })

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { externalId: { not: null }, sportingRuleset: null },
        })
      )
      expect(result).toMatchObject({
        success: true,
        dryRun: false,
        candidatesChecked: 2,
        eventsWithSeasonId: 2,
        eventsWithoutSeasonId: 0,
        uniqueSeasonsTargeted: 2,
        seasonsResolved: 2,
        seasonsUnresolved: 0,
        apiCallsMade: 1,
        quartersFetched: [],
        eventsMatched: 2,
        eventsUpdated: 2,
        eventsUnchanged: 0,
        eventsUnmatched: 0,
        rulesetsByCode: { NEC: 1, NONE: 1 },
        errorsCount: 0,
      })
      expect(fetchSeasonsFn).toHaveBeenCalledTimes(1)
      expect(fetchSeasonsFn).toHaveBeenCalledWith()
      expect(sleepFn).not.toHaveBeenCalled()
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-nec-1'] }, sportingRuleset: null },
        data: { sportingRuleset: 'NEC' },
      })
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-gt-1'] }, sportingRuleset: null },
        data: { sportingRuleset: 'NONE' },
      })
    })

    it('queries historical quarters in Pass 2 and same-year fallback quarters in Pass 3 for annual series, stopping early once resolved', async () => {
      const events = [
        // 2026 Q3 IMSA event -> resolved in Pass 2 (2026 Q3)
        makeEvent({
          id: 'evt-glen',
          name: '2026 6 Hours of the Glen',
          externalId: 'ir_280_6436_w0',
          seasonId: 6436,
          startTime: new Date('2026-07-04T12:00:00Z'), // 2026 S3
        }),
        // Autumn 2025 NEC round -> derived 2025 Q4, but annual NEC 2025 lives in 2025 Q1
        makeEvent({
          id: 'evt-nec-2025',
          name: 'NEC 2025 Round 8',
          externalId: 'ir_275_5516_w7',
          seasonId: 5516,
          startTime: new Date('2025-10-18T12:00:00Z'), // 2025 S4
        }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn(
        async (opts?: { seasonYear?: number; seasonQuarter?: number }) => {
          if (!opts) return new Map<number, string | null>() // active seasons don't include either
          if (opts.seasonYear === 2026 && opts.seasonQuarter === 3) {
            return new Map<number, string | null>([[6436, 'IMSA']])
          }
          if (opts.seasonYear === 2025 && opts.seasonQuarter === 4) {
            return new Map<number, string | null>() // NEC 2025 not listed in Q4
          }
          if (opts.seasonYear === 2025 && opts.seasonQuarter === 3) {
            return new Map<number, string | null>()
          }
          if (opts.seasonYear === 2025 && opts.seasonQuarter === 2) {
            return new Map<number, string | null>([[5516, 'NEC']])
          }
          throw new Error(`Should not have queried ${opts.seasonYear}Q${opts.seasonQuarter}`)
        }
      )
      const sleepFn = vi.fn().mockResolvedValue(undefined)

      const result = await backfillEventSportingRulesets({
        db,
        fetchSeasonsFn,
        sleepFn,
        paceDelayMs: 25,
      })

      expect(result).toMatchObject({
        success: true,
        seasonsResolved: 2,
        seasonsUnresolved: 0,
        eventsMatched: 2,
        eventsUpdated: 2,
        eventsUnmatched: 0,
        rulesetsByCode: { IMSA: 1, NEC: 1 },
        errorsCount: 0,
      })
      // Pass 1 (active) + Pass 2 (2026Q3, 2025Q4) + Pass 3 (2025Q3, 2025Q2 -> early exit, skips 2025Q1 & 2026Q1/Q2/Q4!)
      expect(result.quartersFetched).toEqual(['2026Q3', '2025Q4', '2025Q3', '2025Q2'])
      expect(result.apiCallsMade).toBe(5)
      expect(sleepFn).toHaveBeenCalledTimes(4)
      expect(sleepFn).toHaveBeenCalledWith(25)
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-glen'] }, sportingRuleset: null },
        data: { sportingRuleset: 'IMSA' },
      })
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-nec-2025'] }, sportingRuleset: null },
        data: { sportingRuleset: 'NEC' },
      })
    })

    it('never writes NONE for unmatched seasons, unparseable API values, or seed events without seasonId', async () => {
      const events = [
        makeEvent({
          id: 'evt-unmatched',
          name: 'Archived Event',
          externalId: 'ir_999_1111_w0',
          seasonId: 1111,
          startTime: new Date('2025-02-01T12:00:00Z'), // 2025 S1
        }),
        makeEvent({
          id: 'evt-unparseable',
          name: 'Weird Ruleset Event',
          externalId: 'ir_999_2222_w0',
          seasonId: 2222,
          startTime: new Date('2025-02-01T12:00:00Z'),
        }),
        makeEvent({
          id: 'evt-seed',
          name: 'Seed Event',
          externalId: 'ir_seed_bathurst_2026',
          seasonId: null,
          startTime: new Date('2026-02-01T12:00:00Z'),
        }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn(
        async (opts?: { seasonYear?: number; seasonQuarter?: number }) => {
          if (!opts) {
            // 2222 explicitly returned null (failed closed on unparseable car_ruleset)
            return new Map<number, string | null>([[2222, null]])
          }
          return new Map<number, string | null>()
        }
      )

      const result = await backfillEventSportingRulesets({
        db,
        fetchSeasonsFn,
        paceDelayMs: 0,
      })

      expect(result).toMatchObject({
        success: true,
        candidatesChecked: 3,
        eventsWithSeasonId: 2,
        eventsWithoutSeasonId: 1,
        uniqueSeasonsTargeted: 2,
        seasonsResolved: 0,
        seasonsUnresolved: 2,
        eventsMatched: 0,
        eventsUpdated: 0,
        eventsUnmatched: 2,
        rulesetsByCode: {},
        errorsCount: 0,
      })
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('performs zero DB writes in --dry-run mode while reporting exact projected updates', async () => {
      const events = [
        makeEvent({ id: 'evt-1', seasonId: 6310 }),
        makeEvent({ id: 'evt-2', seasonId: 6310, name: 'IMSA Week 4' }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn().mockResolvedValueOnce(new Map([[6310, 'IMSA']]))

      const result = await backfillEventSportingRulesets({
        dryRun: true,
        db,
        fetchSeasonsFn,
        paceDelayMs: 0,
      })

      expect(result).toMatchObject({
        success: true,
        dryRun: true,
        eventsMatched: 2,
        eventsUpdated: 2,
        rulesetsByCode: { IMSA: 2 },
      })
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('supports --overwrite mode, omits sportingRuleset: null filter, and skips unchanged events', async () => {
      const events = [
        makeEvent({ id: 'evt-same', seasonId: 6310, sportingRuleset: 'IMSA' }),
        makeEvent({ id: 'evt-changed', seasonId: 6236, sportingRuleset: 'NONE' }),
      ]
      const { db, findMany, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn().mockResolvedValueOnce(
        new Map([
          [6310, 'IMSA'],
          [6236, 'NEC'],
        ])
      )

      const result = await backfillEventSportingRulesets({
        overwrite: true,
        db,
        fetchSeasonsFn,
        paceDelayMs: 0,
      })

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { externalId: { not: null } },
        })
      )
      expect(result).toMatchObject({
        success: true,
        overwrite: true,
        eventsMatched: 2,
        eventsUnchanged: 1,
        eventsUpdated: 1,
        rulesetsByCode: { IMSA: 1, NEC: 1 },
      })
      expect(updateMany).toHaveBeenCalledTimes(1)
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-changed'] } },
        data: { sportingRuleset: 'NEC' },
      })
    })

    it('returns early with zero API calls when no candidate events have a resolvable seasonId', async () => {
      const { db } = makeMockDb([
        makeEvent({ id: 'seed-only', externalId: 'ir_seed_only', seasonId: null }),
      ])
      const fetchSeasonsFn = vi.fn()

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result).toMatchObject({
        success: true,
        candidatesChecked: 1,
        eventsWithSeasonId: 0,
        eventsWithoutSeasonId: 1,
        apiCallsMade: 0,
      })
      expect(fetchSeasonsFn).not.toHaveBeenCalled()
    })

    it('aborts cleanly if Pass 1 active seasons fetch fails (e.g. auth failure) without spamming historical calls', async () => {
      const { db, updateMany } = makeMockDb([makeEvent()])
      const fetchSeasonsFn = vi.fn().mockRejectedValue(new Error('Missing iRacing credentials.'))

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result).toMatchObject({
        success: false,
        apiCallsMade: 1,
        errorsCount: 1,
        error: 'Missing iRacing credentials.',
      })
      expect(fetchSeasonsFn).toHaveBeenCalledTimes(1)
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('continues resolving other quarters if one historical quarter fetch fails and reports errorsCount', async () => {
      const events = [
        makeEvent({
          id: 'evt-q3',
          seasonId: 6436,
          startTime: new Date('2026-07-04T12:00:00Z'), // 2026 Q3
        }),
        makeEvent({
          id: 'evt-q2',
          seasonId: 6100,
          startTime: new Date('2026-04-12T12:00:00Z'), // 2026 Q2
        }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn(
        async (opts?: { seasonYear?: number; seasonQuarter?: number }) => {
          if (!opts) return new Map<number, string | null>()
          if (opts.seasonYear === 2026 && opts.seasonQuarter === 3) {
            throw new Error('503 Service Unavailable')
          }
          if (opts.seasonYear === 2026 && opts.seasonQuarter === 2) {
            return new Map<number, string | null>([[6100, 'NEC']])
          }
          return new Map<number, string | null>()
        }
      )

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result).toMatchObject({
        success: true,
        eventsMatched: 1,
        eventsUpdated: 1,
        eventsUnmatched: 1,
        errorsCount: 1,
        rulesetsByCode: { NEC: 1 },
      })
      expect(updateMany).toHaveBeenCalledTimes(1)
    })

    it('handles invalid and out-of-range startTime safely without crashing or issuing invalid historical year queries', async () => {
      const events = [
        makeEvent({
          id: 'evt-invalid-date',
          seasonId: 6236,
          startTime: new Date('invalid'),
        }),
        makeEvent({
          id: 'evt-out-of-range',
          seasonId: 9999,
          startTime: new Date('1999-06-01T12:00:00Z'),
        }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn().mockResolvedValueOnce(new Map([[6236, 'NEC']]))

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result).toMatchObject({
        success: true,
        apiCallsMade: 1,
        quartersFetched: [],
        eventsMatched: 1,
        eventsUpdated: 1,
        eventsUnmatched: 1,
        errorsCount: 0,
        rulesetsByCode: { NEC: 1 },
      })
      expect(fetchSeasonsFn).toHaveBeenCalledTimes(1)
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt-invalid-date', seasonId: 6236 }),
        expect.stringContaining('invalid startTime')
      )
      expect(updateMany).toHaveBeenCalledTimes(1)
    })

    it('falls back to (year + 1)Q1 in Pass 3 for early-December pre-anchor dates like 2024-12-12', async () => {
      const events = [
        makeEvent({
          id: 'evt-dec-boundary',
          name: 'IMSA 2025 S1 Week 1',
          externalId: 'ir_419_5201_w0',
          seasonId: 5201,
          startTime: new Date('2024-12-12T12:00:00Z'),
        }),
      ]
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn(
        async (opts?: { seasonYear?: number; seasonQuarter?: number }) => {
          if (opts?.seasonYear === 2025 && opts?.seasonQuarter === 1) {
            return new Map<number, string | null>([[5201, 'IMSA']])
          }
          return new Map<number, string | null>()
        }
      )

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result).toMatchObject({
        success: true,
        seasonsResolved: 1,
        eventsMatched: 1,
        eventsUpdated: 1,
        rulesetsByCode: { IMSA: 1 },
        errorsCount: 0,
      })
      // Pass 2 checks 2024Q4; Pass 3 checks 2025Q1 first (newest-first) and resolves immediately!
      expect(result.quartersFetched).toEqual(['2024Q4', '2025Q1'])
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-dec-boundary'] }, sportingRuleset: null },
        data: { sportingRuleset: 'IMSA' },
      })
    })

    it('chunks updateMany calls by UPDATE_BATCH_SIZE when many events share one ruleset', async () => {
      const total = UPDATE_BATCH_SIZE + 5
      const events = Array.from({ length: total }, (_, idx) =>
        makeEvent({ id: `evt-${idx}`, seasonId: 6400 })
      )
      const { db, updateMany } = makeMockDb(events)
      const fetchSeasonsFn = vi.fn().mockResolvedValueOnce(new Map([[6400, 'NONE']]))

      const result = await backfillEventSportingRulesets({ db, fetchSeasonsFn, paceDelayMs: 0 })

      expect(result.eventsUpdated).toBe(total)
      expect(updateMany).toHaveBeenCalledTimes(2)
      expect(updateMany.mock.calls[0][0].where.id.in).toHaveLength(UPDATE_BATCH_SIZE)
      expect(updateMany.mock.calls[1][0].where.id.in).toHaveLength(5)
    })
  })

  describe('runEventRulesetBackfill', () => {
    it('prints usage and exits 0 on --help without calling backfillFn', async () => {
      const backfillFn = vi.fn()
      const code = await runEventRulesetBackfill(['--help'], { backfillFn })
      expect(code).toBe(0)
      expect(backfillFn).not.toHaveBeenCalled()
      expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('Usage:'))
    })

    it('returns exit code 0 on clean run and exit code 1 when errorsCount > 0 or success is false', async () => {
      const baseSummary = {
        success: true,
        dryRun: true,
        overwrite: false,
        candidatesChecked: 5,
        eventsWithSeasonId: 5,
        eventsWithoutSeasonId: 0,
        uniqueSeasonsTargeted: 2,
        seasonsResolved: 2,
        seasonsUnresolved: 0,
        apiCallsMade: 2,
        quartersFetched: ['2026Q3'],
        eventsMatched: 5,
        eventsUpdated: 5,
        eventsUnchanged: 0,
        eventsUnmatched: 0,
        rulesetsByCode: { IMSA: 3, NONE: 2 },
        errorsCount: 0,
        durationMs: 420,
      }

      const okFn = vi.fn().mockResolvedValue(baseSummary)
      expect(
        await runEventRulesetBackfill(['--dry-run', '--pace-ms=100'], { backfillFn: okFn })
      ).toBe(0)
      expect(okFn).toHaveBeenCalledWith({ dryRun: true, overwrite: false, paceDelayMs: 100 })

      const partialErrFn = vi.fn().mockResolvedValue({ ...baseSummary, errorsCount: 1 })
      expect(await runEventRulesetBackfill([], { backfillFn: partialErrFn })).toBe(1)

      const fatalErrFn = vi.fn().mockResolvedValue({
        ...baseSummary,
        success: false,
        error: 'Auth failed',
      })
      expect(await runEventRulesetBackfill([], { backfillFn: fatalErrFn })).toBe(1)
    })
  })
})
