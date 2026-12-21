import { describe, expect, it } from 'vitest'
import type { IRacingEvent } from '@/lib/iracing'
import {
  advanceEventSnapshot,
  buildDisappearedEventCandidates,
  buildNewEventsDigestPayload,
  buildUnmatchedIncomingCandidates,
  groupEventsByExternalId,
  planSingleEventWrite,
} from './event-planner'
import type { ExistingEventSnapshot, PendingDiscoveryEventRow } from './types'

function makeEvent(overrides: Partial<IRacingEvent> = {}): IRacingEvent {
  return {
    externalId: 's42-2026-w1',
    name: 'Spa 24H',
    startTime: '2026-07-01T12:00:00.000Z',
    endTime: '2026-07-02T12:00:00.000Z',
    track: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    iracingTrackId: 163,
    description: '24 hour endurance race',
    licenseGroup: 4,
    tempValue: 68,
    tempUnits: 1,
    relHumidity: 45,
    skies: 2,
    precipChance: 20,
    durationMins: 1440,
    raceWeekNum: 0,
    seriesId: 42,
    seasonId: 5000,
    sportingRuleset: 'iRacing Sporting Code',
    carClassIds: [10, 20],
    races: [
      {
        externalId: 'race-1',
        startTime: '2026-07-01T12:00:00.000Z',
        endTime: '2026-07-02T12:00:00.000Z',
      },
    ],
    ...overrides,
  }
}

function makeSnapshot(overrides: Partial<ExistingEventSnapshot> = {}): ExistingEventSnapshot {
  return {
    id: 'evt-existing',
    externalId: 's42-2026-w1',
    name: 'Spa 24H',
    startTime: new Date('2026-07-01T12:00:00.000Z'),
    endTime: new Date('2026-07-02T12:00:00.000Z'),
    track: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    iracingTrackId: 163,
    description: '24 hour endurance race',
    licenseGroup: 4,
    tempValue: 68,
    tempUnits: 1,
    relHumidity: 45,
    skies: 2,
    precipChance: 20,
    durationMins: 1440,
    raceWeekNum: 0,
    seriesId: 42,
    seasonId: 5000,
    sportingRuleset: 'iRacing Sporting Code',
    carClasses: [
      { id: 'cc-10', externalId: 10 },
      { id: 'cc-20', externalId: 20 },
    ],
    races: [
      {
        id: 'r-1',
        externalId: 'race-1',
        startTime: new Date('2026-07-01T12:00:00.000Z'),
        endTime: new Date('2026-07-02T12:00:00.000Z'),
        eventId: 'evt-existing',
      },
    ],
    ...overrides,
  }
}

const syncNow = new Date('2026-06-15T00:00:00.000Z')
const carClassMap = new Map<number, string>([
  [10, 'cc-10'],
  [20, 'cc-20'],
  [30, 'cc-30'],
])

describe('event-planner (pure unit tests)', () => {
  describe('groupEventsByExternalId', () => {
    it('groups events by externalId in encounter order and skips missing externalIds', () => {
      const e1 = makeEvent({ externalId: 'b', name: 'B1' })
      const e2 = makeEvent({ externalId: '', name: 'Skip' })
      const e3 = makeEvent({ externalId: 'a', name: 'A1' })
      const e4 = makeEvent({ externalId: 'b', name: 'B2' })

      const grouped = groupEventsByExternalId([e1, e2, e3, e4])
      expect(Array.from(grouped.keys())).toEqual(['b', 'a'])
      expect(grouped.get('b')?.map((e) => e.name)).toEqual(['B1', 'B2'])
      expect(grouped.get('a')?.map((e) => e.name)).toEqual(['A1'])
    })
  })

  describe('buildUnmatchedIncomingCandidates', () => {
    it('collects only unmatched upcoming events with resolvable seriesId and flattens race times', () => {
      const matched = makeEvent({ externalId: 'known' })
      const past = makeEvent({
        externalId: 'past-event',
        startTime: '2026-06-01T00:00:00.000Z',
        endTime: '2026-06-02T00:00:00.000Z',
      })
      const unresolvable = makeEvent({
        externalId: 'no-series',
        seriesId: undefined,
      })
      const upcomingA = makeEvent({
        externalId: 'new-42-w1',
        seriesId: 42,
        iracingTrackId: 163,
        races: [
          {
            externalId: 'r1',
            startTime: '2026-07-01T12:00:00.000Z',
            endTime: '2026-07-02T12:00:00.000Z',
          },
        ],
      })
      const upcomingB = makeEvent({
        externalId: 'new-42-w1',
        seriesId: 42,
        seasonId: 5001,
        iracingTrackId: -5, // invalid -> null
        races: [
          {
            externalId: 'r2',
            startTime: '2026-07-01T16:00:00.000Z',
            endTime: '2026-07-02T16:00:00.000Z',
          },
        ],
      })

      const grouped = groupEventsByExternalId([matched, past, unresolvable, upcomingA, upcomingB])
      const existing = new Map<string, ExistingEventSnapshot>([
        ['known', makeSnapshot({ externalId: 'known' })],
      ])

      const result = buildUnmatchedIncomingCandidates(grouped, existing, syncNow)

      expect(Array.from(result.unmatchedSeriesIds)).toEqual([42])
      expect(result.unmatchedIncomingCandidates).toHaveLength(1)
      expect(result.unmatchedIncomingCandidates[0]).toMatchObject({
        externalId: 'new-42-w1',
        seriesId: 42,
        seasonId: 5001,
        iracingTrackId: null,
        raceStartTimesMs: [
          Date.parse('2026-07-01T12:00:00.000Z'),
          Date.parse('2026-07-01T16:00:00.000Z'),
        ],
      })
    })
  })

  describe('buildDisappearedEventCandidates', () => {
    it('excludes incoming externalIds, null externalIds, and past events', () => {
      const rows: ExistingEventSnapshot[] = [
        makeSnapshot({ id: 'still-here', externalId: 'ext-present' }),
        makeSnapshot({ id: 'manual', externalId: null }),
        makeSnapshot({
          id: 'ended',
          externalId: 'ext-ended',
          endTime: new Date('2026-06-14T23:59:59.000Z'),
        }),
        makeSnapshot({
          id: 'disappeared',
          externalId: 'ext-old',
          iracingTrackId: 163,
          carClasses: [{ id: 'cc-10', externalId: 10 }, { id: 'cc-x' }],
        }),
      ]

      const result = buildDisappearedEventCandidates(rows, new Set(['ext-present']), syncNow)

      expect(Array.from(result.disappearedById.keys())).toEqual(['disappeared'])
      expect(result.disappearedCandidates).toHaveLength(1)
      expect(result.disappearedCandidates[0].carClassExternalIds).toEqual([10])
    })
  })

  describe('planSingleEventWrite', () => {
    it('returns mode=noop when metadata, car classes, and races match existing snapshot', () => {
      const plan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: makeEvent(),
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })

      expect(plan.mode).toBe('noop')
      expect(plan.racesToUpsert).toEqual([])
      expect(plan.metadataChanged).toBe(false)
      expect(plan.carClassesChanged).toBe(false)
      expect(plan.isNewlyDiscoveredUpcoming).toBe(false)
    })

    it('returns mode=races_only and deduplicates races with last-entry-wins semantics', () => {
      const event = makeEvent({
        races: [
          {
            externalId: 'race-1',
            startTime: '2026-07-01T12:00:00.000Z',
            endTime: '2026-07-02T12:00:00.000Z',
          },
          {
            externalId: 'race-2',
            startTime: '2026-07-01T16:00:00.000Z',
            endTime: '2026-07-02T16:00:00.000Z',
          },
          {
            externalId: 'race-2',
            startTime: '2026-07-01T16:00:00.000Z',
            endTime: '2026-07-02T17:00:00.000Z', // wins
          },
        ],
      })

      const plan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event,
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })

      expect(plan.mode).toBe('races_only')
      expect(plan.dedupedRaces).toHaveLength(2)
      expect(plan.racesToUpsert).toEqual([
        {
          externalId: 'race-2',
          startTime: '2026-07-01T16:00:00.000Z',
          endTime: '2026-07-02T17:00:00.000Z',
        },
      ])
    })

    it('returns mode=upsert_event for new upcoming event with null discoveryNotifiedAt (or epoch on initial seed)', () => {
      const event = makeEvent({ iracingTrackId: -1 }) // invalid -> omitted
      const normalPlan = planSingleEventWrite({
        externalId: 'new-evt',
        event,
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(normalPlan.mode).toBe('upsert_event')
      expect(normalPlan.isNewEvent).toBe(true)
      expect(normalPlan.isNewlyDiscoveredUpcoming).toBe(true)
      expect(normalPlan.incomingIracingTrackId).toBeUndefined()
      expect('iracingTrackId' in normalPlan.eventCreateData).toBe(false)
      expect(normalPlan.eventCreateData.discoveryNotifiedAt).toBeNull()

      const seedPlan = planSingleEventWrite({
        externalId: 'new-evt',
        event,
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: true,
        syncNow,
      })
      expect(seedPlan.isNewEvent).toBe(false)
      expect(seedPlan.eventCreateData.discoveryNotifiedAt).toEqual(new Date(0))
    })

    it('returns mode=adopt_event, omits carClasses.set when unchanged, and matches races by startTime ms without deleting dropped slots', () => {
      const existing = makeSnapshot({
        id: 'evt-preserved',
        externalId: 'old-season-ext',
        races: [
          {
            id: 'r-match',
            externalId: 'old-race-1',
            startTime: new Date('2026-07-01T12:00:00.000Z'),
            endTime: new Date('2026-07-02T12:00:00.000Z'),
            eventId: 'evt-preserved',
          },
          {
            id: 'r-dropped',
            externalId: 'old-race-dropped',
            startTime: new Date('2026-07-01T08:00:00.000Z'),
            endTime: new Date('2026-07-02T08:00:00.000Z'),
            eventId: 'evt-preserved',
          },
        ],
      })

      const incoming = makeEvent({
        externalId: 'new-season-ext',
        seasonId: 5001,
        races: [
          {
            externalId: 'new-race-1',
            startTime: '2026-07-01T12:00:00.000Z',
            endTime: '2026-07-02T12:00:00.000Z',
          },
          {
            externalId: 'new-race-2',
            startTime: '2026-07-01T16:00:00.000Z',
            endTime: '2026-07-02T16:00:00.000Z',
          },
          {
            startTime: '2026-07-01T20:00:00.000Z',
            endTime: '2026-07-02T20:00:00.000Z',
          },
        ],
      })

      const plan = planSingleEventWrite({
        externalId: 'new-season-ext',
        event: incoming,
        carClassMap,
        currentSnapshot: existing,
        wasKnown: true,
        pendingExternalIdAdoption: true,
        isInitialEventSeed: false,
        syncNow,
      })

      expect(plan.mode).toBe('adopt_event')
      expect('discoveryNotifiedAt' in plan.eventUpdateData).toBe(false)
      expect(plan.carClassesChanged).toBe(false)
      expect('carClasses' in plan.eventUpdateData).toBe(false)
      expect(plan.adoptionRacePlans).toEqual([
        {
          kind: 'update',
          existingId: 'r-match',
          existingExternalId: 'old-race-1',
          externalId: 'new-race-1',
          startTime: new Date('2026-07-01T12:00:00.000Z'),
          endTime: new Date('2026-07-02T12:00:00.000Z'),
        },
        {
          kind: 'upsert',
          externalId: 'new-race-2',
          startTime: new Date('2026-07-01T16:00:00.000Z'),
          endTime: new Date('2026-07-02T16:00:00.000Z'),
        },
        {
          kind: 'create',
          startTime: new Date('2026-07-01T20:00:00.000Z'),
          endTime: new Date('2026-07-02T20:00:00.000Z'),
        },
      ])
    })

    it('includes iracingTrackId and carClasses.set when updating event with changed track ID and classes', () => {
      const incoming = makeEvent({
        iracingTrackId: 999,
        carClassIds: [10, 30],
      })
      const plan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: incoming,
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })

      expect(plan.mode).toBe('upsert_event')
      expect(plan.carClassesChanged).toBe(true)
      expect(plan.eventUpdateData.iracingTrackId).toBe(999)
      expect(plan.eventUpdateData.carClasses).toEqual({
        set: [{ id: 'cc-10' }, { id: 'cc-30' }],
      })
    })
  })

  describe('advanceEventSnapshot', () => {
    it('preserves prior snapshot values when incoming fields are undefined and deduplicates updated race keys', () => {
      const previous = makeSnapshot({
        description: 'Existing desc',
        iracingTrackId: 163,
        tempValue: 75,
        races: [
          {
            id: undefined,
            externalId: 'race-1',
            startTime: new Date('2026-07-01T12:00:00.000Z'),
            endTime: new Date('2026-07-02T12:00:00.000Z'),
            eventId: 'evt-existing',
          },
        ],
      })
      const next = advanceEventSnapshot(previous, {
        savedEventId: 'evt-existing',
        externalId: 's42-2026-w1',
        event: makeEvent({
          description: undefined,
          tempValue: undefined,
          iracingTrackId: undefined,
        }),
        start: new Date('2026-07-01T12:00:00.000Z'),
        end: new Date('2026-07-02T12:00:00.000Z'),
        incomingIracingTrackId: undefined,
        dbCarClassIds: ['cc-10', 'cc-20'],
        writtenRaces: [
          {
            id: 'r-persisted',
            externalId: 'race-1',
            startTime: new Date('2026-07-01T12:00:00.000Z'),
            endTime: new Date('2026-07-02T13:00:00.000Z'),
            eventId: 'evt-existing',
          },
        ],
      })

      expect(next.description).toBe('Existing desc')
      expect(next.iracingTrackId).toBe(163)
      expect(next.tempValue).toBe(75)
      expect(next.races).toHaveLength(1)
      expect(next.races?.[0]).toEqual({
        id: 'r-persisted',
        externalId: 'race-1',
        startTime: new Date('2026-07-01T12:00:00.000Z'),
        endTime: new Date('2026-07-02T13:00:00.000Z'),
        eventId: 'evt-existing',
      })
    })
  })

  describe('buildNewEventsDigestPayload', () => {
    it('deduplicates car classes case-insensitively, sorts them and raceTimes, resolves IDs, and builds URLs', () => {
      const pending: PendingDiscoveryEventRow[] = [
        {
          id: 'evt-42',
          externalId: 'ir_42_5000_w2',
          name: 'Bathurst 12H',
          track: 'Mount Panorama',
          trackConfig: null,
          startTime: new Date('2026-08-01T00:00:00.000Z'),
          endTime: new Date('2026-08-02T00:00:00.000Z'),
          durationMins: 720,
          tempValue: 65,
          precipChance: 0,
          seriesId: null,
          seasonId: null,
          raceWeekNum: null,
          carClasses: [
            { name: 'GT3 Class', shortName: 'GT3', alias: null },
            { name: 'GT3 Duplicate', shortName: 'gt3', alias: '  gt3  ' },
            { name: 'Cup', shortName: 'PCup', alias: 'Porsche Cup' },
            { name: '   ', shortName: '', alias: null },
          ],
          races: [
            { startTime: new Date('2026-08-01T16:00:00.000Z') },
            { startTime: new Date('2026-08-01T02:00:00.000Z') },
          ],
        },
      ]

      const payload = buildNewEventsDigestPayload(pending, 'https://example.com')

      expect(payload).toHaveLength(1)
      expect(payload[0]).toEqual({
        name: 'Bathurst 12H',
        track: 'Mount Panorama',
        trackConfig: null,
        startTime: new Date('2026-08-01T00:00:00.000Z'),
        endTime: new Date('2026-08-02T00:00:00.000Z'),
        raceTimes: [new Date('2026-08-01T02:00:00.000Z'), new Date('2026-08-01T16:00:00.000Z')],
        durationMins: 720,
        tempValue: 65,
        precipChance: 0,
        seriesId: 42,
        seasonId: 5000,
        raceWeekNum: 3,
        carClasses: ['GT3', 'Porsche Cup'],
        eventUrl: 'https://example.com/events?eventId=evt-42',
      })
    })
  })
})
