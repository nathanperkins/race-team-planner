import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  backfillEventTrackIds,
  parseEventTrackIdBackfillArgs,
  runEventTrackIdBackfill,
  UPDATE_BATCH_SIZE,
  type EventTrackIdBackfillDb,
  type EventTrackIdCandidate,
} from './backfill-event-track-ids'
import type { IRacingTrackCatalogEntry } from '../lib/iracing'

const MOCK_CATALOG: IRacingTrackCatalogEntry[] = [
  { track_id: 191, track_name: 'Daytona International Speedway', config_name: 'Oval' },
  { track_id: 192, track_name: 'Daytona International Speedway', config_name: 'Road Course' },
  { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: null },
  { track_id: 252, track_name: 'Nürburgring Combined', config_name: '24h' },
  { track_id: 253, track_name: 'Nürburgring Combined', config_name: 'Gesamtstrecke VLN' },
  { track_id: 95, track_name: 'Sebring International Raceway', config_name: 'International' },
  { track_id: 164, track_name: 'Circuit de Spa-Francorchamps', config_name: 'Endurance' },
]

function makeEvent(overrides: Partial<EventTrackIdCandidate> = {}): EventTrackIdCandidate {
  return {
    id: 'evt-1',
    name: '2026 24 Hours of Daytona',
    externalId: 'ir_444_6100_w0',
    track: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    iracingTrackId: null,
    ...overrides,
  }
}

function makeMockDb(events: EventTrackIdCandidate[]) {
  const findMany = vi.fn().mockResolvedValue(events)
  const updateMany = vi.fn(
    async (args: { where: { id: { in: string[] } }; data: { iracingTrackId: number } }) => ({
      count: args.where.id.in.length,
    })
  )
  const db: EventTrackIdBackfillDb = {
    event: {
      findMany,
      updateMany,
    },
  }
  return { db, findMany, updateMany }
}

describe('backfill-event-track-ids CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
  })

  describe('parseEventTrackIdBackfillArgs', () => {
    it('defaults to --dry-run and synced-only when no flags are provided', () => {
      expect(parseEventTrackIdBackfillArgs([])).toEqual({
        dryRun: true,
        force: false,
        syncedOnly: true,
        help: false,
      })
    })

    it('parses --apply, --dry-run, --force, --include-manual, and --help/-h', () => {
      expect(parseEventTrackIdBackfillArgs(['--apply', '--force', '--include-manual'])).toEqual({
        dryRun: false,
        force: true,
        syncedOnly: false,
        help: false,
      })

      expect(parseEventTrackIdBackfillArgs(['--dry-run', '-h'])).toEqual({
        dryRun: true,
        force: false,
        syncedOnly: true,
        help: true,
      })
    })

    it('rejects conflicting --dry-run and --apply flags as well as unknown options', () => {
      expect(() => parseEventTrackIdBackfillArgs(['--dry-run', '--apply'])).toThrow(
        /Cannot specify both --dry-run and --apply/
      )
      expect(() => parseEventTrackIdBackfillArgs(['--unknown'])).toThrow(/Unknown option/)
    })
  })

  describe('backfillEventTrackIds', () => {
    it('defaults to dry-run + syncedOnly with zero DB writes while reporting matched, ambiguous, and unmatched breakdown', async () => {
      const events: EventTrackIdCandidate[] = [
        // Synced exact match (with diacritics normalization)
        makeEvent({
          id: 'evt-nurb',
          name: 'Nürburgring 24h',
          externalId: 'ir_275_6236_w0',
          track: 'Nurburgring Combined',
          trackConfig: '24H',
        }),
        // Synced embedded config match
        makeEvent({
          id: 'evt-spa-embedded',
          name: 'Spa 24h',
          externalId: 'ir_444_6100_w5',
          track: 'Circuit de Spa-Francorchamps - Endurance',
          trackConfig: null,
        }),
        // Ambiguous multi-config track with null config -> skipped safely
        makeEvent({
          id: 'evt-daytona-ambiguous',
          name: 'Daytona Mystery',
          externalId: 'ir_444_6100_w1',
          track: 'Daytona International Speedway',
          trackConfig: null,
        }),
        // Unmatched unknown track
        makeEvent({
          id: 'evt-unknown',
          name: 'Fantasy Endurance',
          externalId: 'ir_999_6100_w2',
          track: 'Nonexistent Circuit',
          trackConfig: 'GP',
        }),
      ]

      const { db, findMany, updateMany } = makeMockDb(events)
      const fetchTrackCatalogFn = vi.fn().mockResolvedValue(MOCK_CATALOG)

      const result = await backfillEventTrackIds({ db, fetchTrackCatalogFn })

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { externalId: { not: null }, iracingTrackId: null },
        })
      )
      expect(result).toMatchObject({
        success: true,
        dryRun: true,
        force: false,
        syncedOnly: true,
        candidatesChecked: 4,
        catalogTracksLoaded: 7,
        apiCallsMade: 1,
        eventsMatched: 2,
        syncedMatched: 2,
        manualMatched: 0,
        exactConfigMatches: 1,
        unambiguousTrackOnlyMatches: 0,
        embeddedConfigMatches: 1,
        eventsUpdated: 2,
        eventsUnchanged: 0,
        eventsSkippedAmbiguous: 1,
        eventsUnmatched: 1,
      })
      expect(result.ambiguousDetails).toEqual([
        expect.objectContaining({
          eventId: 'evt-daytona-ambiguous',
          candidateTrackIds: [191, 192],
        }),
      ])
      expect(result.unmatchedDetails).toEqual([
        expect.objectContaining({
          eventId: 'evt-unknown',
          track: 'Nonexistent Circuit',
        }),
      ])
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('includes manual events when syncedOnly is false (--include-manual) and writes grouped updates in --apply mode', async () => {
      const events: EventTrackIdCandidate[] = [
        makeEvent({
          id: 'evt-1',
          track: 'Daytona International Speedway',
          trackConfig: 'Road Course',
        }),
        makeEvent({
          id: 'evt-2',
          track: 'Daytona International Speedway',
          trackConfig: 'Road Course',
        }),
        makeEvent({
          id: 'evt-3',
          externalId: null,
          track: 'Mount Panorama Circuit',
          trackConfig: null,
        }),
        makeEvent({
          id: 'evt-ambiguous',
          track: 'Daytona International Speedway',
          trackConfig: null,
        }),
      ]
      const { db, findMany, updateMany } = makeMockDb(events)
      const fetchTrackCatalogFn = vi.fn().mockResolvedValue(MOCK_CATALOG)

      const result = await backfillEventTrackIds({
        dryRun: false,
        syncedOnly: false,
        db,
        fetchTrackCatalogFn,
      })

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { iracingTrackId: null },
        })
      )
      expect(result).toMatchObject({
        success: true,
        dryRun: false,
        syncedOnly: false,
        eventsMatched: 3,
        syncedMatched: 2,
        manualMatched: 1,
        eventsUpdated: 3,
        eventsSkippedAmbiguous: 1,
        eventsUnmatched: 0,
      })
      expect(updateMany).toHaveBeenCalledTimes(2)
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-1', 'evt-2'] }, iracingTrackId: null },
        data: { iracingTrackId: 192 },
      })
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-3'] }, iracingTrackId: null },
        data: { iracingTrackId: 219 },
      })
    })

    it('supports --force mode to overwrite populated iracingTrackId while skipping unchanged rows', async () => {
      const events: EventTrackIdCandidate[] = [
        makeEvent({ id: 'evt-unchanged', iracingTrackId: 192 }),
        makeEvent({ id: 'evt-stale', iracingTrackId: 999 }),
      ]
      const { db, findMany, updateMany } = makeMockDb(events)
      const fetchTrackCatalogFn = vi.fn().mockResolvedValue(MOCK_CATALOG)

      const result = await backfillEventTrackIds({
        dryRun: false,
        force: true,
        db,
        fetchTrackCatalogFn,
      })

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { externalId: { not: null } },
        })
      )
      expect(result).toMatchObject({
        success: true,
        force: true,
        eventsMatched: 2,
        eventsUnchanged: 1,
        eventsUpdated: 1,
      })
      expect(updateMany).toHaveBeenCalledTimes(1)
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['evt-stale'] } },
        data: { iracingTrackId: 192 },
      })
    })

    it('returns early with zero API calls when no candidate events exist', async () => {
      const { db } = makeMockDb([])
      const fetchTrackCatalogFn = vi.fn()

      const result = await backfillEventTrackIds({
        db,
        fetchTrackCatalogFn,
      })

      expect(result).toMatchObject({
        success: true,
        candidatesChecked: 0,
        apiCallsMade: 0,
      })
      expect(fetchTrackCatalogFn).not.toHaveBeenCalled()
    })

    it('chunks updateMany calls by UPDATE_BATCH_SIZE when many events share one track_id', async () => {
      const total = UPDATE_BATCH_SIZE + 5
      const events = Array.from({ length: total }, (_, idx) => makeEvent({ id: `evt-${idx}` }))
      const { db, updateMany } = makeMockDb(events)
      const fetchTrackCatalogFn = vi.fn().mockResolvedValue(MOCK_CATALOG)

      const result = await backfillEventTrackIds({
        dryRun: false,
        db,
        fetchTrackCatalogFn,
      })

      expect(result.eventsUpdated).toBe(total)
      expect(updateMany).toHaveBeenCalledTimes(2)
      expect(updateMany.mock.calls[0][0].where.id.in).toHaveLength(UPDATE_BATCH_SIZE)
      expect(updateMany.mock.calls[1][0].where.id.in).toHaveLength(5)
    })

    it('fails closed (success: false) when /data/track/get returns zero valid track entries', async () => {
      const { db, updateMany } = makeMockDb([makeEvent()])
      const fetchTrackCatalogFn = vi.fn().mockResolvedValue([])

      const result = await backfillEventTrackIds({
        dryRun: false,
        db,
        fetchTrackCatalogFn,
      })

      expect(result).toMatchObject({
        success: false,
        apiCallsMade: 1,
        catalogTracksLoaded: 0,
        error: expect.stringMatching(/zero valid track entries/i),
      })
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('returns success: false cleanly if fetching /data/track/get fails', async () => {
      const { db, updateMany } = makeMockDb([makeEvent()])
      const fetchTrackCatalogFn = vi
        .fn()
        .mockRejectedValue(new Error('Missing iRacing credentials.'))

      const result = await backfillEventTrackIds({
        dryRun: false,
        db,
        fetchTrackCatalogFn,
      })

      expect(result).toMatchObject({
        success: false,
        apiCallsMade: 1,
        error: 'Missing iRacing credentials.',
      })
      expect(updateMany).not.toHaveBeenCalled()
    })
  })

  describe('runEventTrackIdBackfill', () => {
    it('prints usage and exits 0 on --help without calling backfillFn', async () => {
      const backfillFn = vi.fn()
      const code = await runEventTrackIdBackfill(['--help'], { backfillFn })
      expect(code).toBe(0)
      expect(backfillFn).not.toHaveBeenCalled()
      expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('Usage:'))
    })

    it('passes parsed flags (default dryRun=true, syncedOnly=true) and exits 0/1 accordingly', async () => {
      const baseSummary = {
        success: true,
        dryRun: true,
        force: false,
        syncedOnly: true,
        candidatesChecked: 5,
        catalogTracksLoaded: 400,
        apiCallsMade: 1,
        eventsMatched: 4,
        syncedMatched: 4,
        manualMatched: 0,
        exactConfigMatches: 3,
        unambiguousTrackOnlyMatches: 0,
        embeddedConfigMatches: 1,
        eventsUpdated: 4,
        eventsUnchanged: 0,
        eventsSkippedAmbiguous: 1,
        eventsUnmatched: 0,
        ambiguousDetails: [],
        unmatchedDetails: [],
        durationMs: 120,
      }

      const okFn = vi.fn().mockResolvedValue(baseSummary)
      expect(await runEventTrackIdBackfill([], { backfillFn: okFn })).toBe(0)
      expect(okFn).toHaveBeenCalledWith({ dryRun: true, force: false, syncedOnly: true })

      const applyFn = vi.fn().mockResolvedValue({
        ...baseSummary,
        dryRun: false,
        force: true,
        syncedOnly: false,
      })
      expect(
        await runEventTrackIdBackfill(['--apply', '--force', '--include-manual'], {
          backfillFn: applyFn,
        })
      ).toBe(0)
      expect(applyFn).toHaveBeenCalledWith({ dryRun: false, force: true, syncedOnly: false })

      const failFn = vi.fn().mockResolvedValue({
        ...baseSummary,
        success: false,
        error: 'Auth failed',
      })
      expect(await runEventTrackIdBackfill(['--apply'], { backfillFn: failFn })).toBe(1)
    })
  })
})
