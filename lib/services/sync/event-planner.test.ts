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
      if (normalPlan.mode === 'upsert_event') {
        expect('iracingTrackId' in normalPlan.eventCreateData).toBe(false)
        expect(normalPlan.eventCreateData.discoveryNotifiedAt).toBeNull()
      }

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
      expect(seedPlan.mode).toBe('upsert_event')
      expect(seedPlan.isNewEvent).toBe(false)
      if (seedPlan.mode === 'upsert_event') {
        expect(seedPlan.eventCreateData.discoveryNotifiedAt).toEqual(new Date(0))
      }
    })

    it('detects existing race mismatches on eventId, startTime, and endTime as races_only', () => {
      const eventWithEndChange = makeEvent({
        races: [
          {
            externalId: 'race-1',
            startTime: '2026-07-01T12:00:00.000Z',
            endTime: '2026-07-02T13:00:00.000Z',
          },
        ],
      })
      const endPlan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: eventWithEndChange,
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(endPlan.mode).toBe('races_only')
      expect(endPlan.racesToUpsert).toHaveLength(1)

      const startPlan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: makeEvent({
          races: [
            {
              externalId: 'race-1',
              startTime: '2026-07-01T11:00:00.000Z',
              endTime: '2026-07-02T12:00:00.000Z',
            },
          ],
        }),
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(startPlan.mode).toBe('races_only')
      expect(startPlan.racesToUpsert).toHaveLength(1)

      const wrongEventPlan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: makeEvent(),
        carClassMap,
        currentSnapshot: makeSnapshot({
          races: [
            {
              id: 'r-1',
              externalId: 'race-1',
              startTime: new Date('2026-07-01T12:00:00.000Z'),
              endTime: new Date('2026-07-02T12:00:00.000Z'),
              eventId: 'evt-other',
            },
          ],
        }),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(wrongEventPlan.mode).toBe('races_only')
      expect(wrongEventPlan.racesToUpsert).toHaveLength(1)
    })

    it('preserves multiple fallback races without externalId and returns noop when their timeslots match', () => {
      const event = makeEvent({
        races: [
          {
            startTime: '2026-07-01T12:00:00.000Z',
            endTime: '2026-07-02T12:00:00.000Z',
          },
          {
            startTime: '2026-07-01T16:00:00.000Z',
            endTime: '2026-07-02T16:00:00.000Z',
          },
        ],
      })

      const noopPlan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event,
        carClassMap,
        currentSnapshot: makeSnapshot({
          races: [
            {
              id: 'r-1',
              externalId: null,
              startTime: new Date('2026-07-01T12:00:00.000Z'),
              endTime: new Date('2026-07-02T12:00:00.000Z'),
              eventId: 'evt-existing',
            },
            {
              id: 'r-2',
              externalId: null,
              startTime: new Date('2026-07-01T16:00:00.000Z'),
              endTime: new Date('2026-07-02T16:00:00.000Z'),
              eventId: 'evt-existing',
            },
          ],
        }),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })

      expect(noopPlan.dedupedRaces).toHaveLength(2)
      expect(noopPlan.racesToUpsert).toEqual([])
      expect(noopPlan.mode).toBe('noop')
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
      expect(plan.carClassesChanged).toBe(false)
      if (plan.mode === 'adopt_event') {
        expect('discoveryNotifiedAt' in plan.eventUpdateData).toBe(false)
        expect('carClasses' in plan.eventUpdateData).toBe(false)
      }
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

    it('handles adopt_event edge cases: missing snapshot, unchanged race, empty externalId, and race without id', () => {
      const noSnapshotPlan = planSingleEventWrite({
        externalId: 'new-ext',
        event: makeEvent(),
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: true,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(noSnapshotPlan.mode).toBe('upsert_event')

      const unchangedAdoptPlan = planSingleEventWrite({
        externalId: 'new-ext',
        event: makeEvent(),
        carClassMap,
        currentSnapshot: makeSnapshot(),
        wasKnown: true,
        pendingExternalIdAdoption: true,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(unchangedAdoptPlan.mode).toBe('adopt_event')
      expect(unchangedAdoptPlan.metadataChanged).toBe(false)
      expect(unchangedAdoptPlan.carClassesChanged).toBe(false)
      expect(unchangedAdoptPlan.adoptionRacePlans).toEqual([])

      const edgeAdoptPlan = planSingleEventWrite({
        externalId: 'new-ext',
        event: makeEvent({
          races: [
            {
              externalId: '',
              startTime: '2026-07-01T12:00:00.000Z',
              endTime: '2026-07-02T14:00:00.000Z',
            },
            {
              externalId: 'r-no-id',
              startTime: '2026-07-01T16:00:00.000Z',
              endTime: '2026-07-02T16:00:00.000Z',
            },
          ],
        }),
        carClassMap,
        currentSnapshot: makeSnapshot({
          races: [
            {
              id: 'r-match',
              externalId: 'old-ext',
              startTime: new Date('2026-07-01T12:00:00.000Z'),
              endTime: new Date('2026-07-02T12:00:00.000Z'),
              eventId: 'evt-existing',
            },
            {
              id: undefined,
              externalId: 'old-no-id',
              startTime: new Date('2026-07-01T16:00:00.000Z'),
              endTime: new Date('2026-07-02T16:00:00.000Z'),
              eventId: 'evt-existing',
            },
          ],
        }),
        wasKnown: true,
        pendingExternalIdAdoption: true,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(edgeAdoptPlan.mode).toBe('adopt_event')
      expect(edgeAdoptPlan.adoptionRacePlans).toEqual([
        {
          kind: 'update',
          existingId: 'r-match',
          existingExternalId: 'old-ext',
          externalId: undefined,
          startTime: new Date('2026-07-01T12:00:00.000Z'),
          endTime: new Date('2026-07-02T14:00:00.000Z'),
        },
      ])
    })

    it('includes iracingTrackId and carClasses.set when updating event with changed track ID and classes, and omits them when unchanged/invalid', () => {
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
      if (plan.mode === 'upsert_event') {
        expect(plan.eventUpdateData.iracingTrackId).toBe(999)
        expect(plan.eventUpdateData.carClasses).toEqual({
          set: [{ id: 'cc-10' }, { id: 'cc-30' }],
        })
      }

      const metaOnlyPlan = planSingleEventWrite({
        externalId: 's42-2026-w1',
        event: makeEvent({ name: 'Renamed Event', iracingTrackId: null }),
        carClassMap,
        currentSnapshot: makeSnapshot({ iracingTrackId: 163 }),
        wasKnown: true,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(metaOnlyPlan.mode).toBe('upsert_event')
      expect(metaOnlyPlan.metadataChanged).toBe(true)
      expect(metaOnlyPlan.carClassesChanged).toBe(false)
      if (metaOnlyPlan.mode === 'upsert_event') {
        expect('carClasses' in metaOnlyPlan.eventUpdateData).toBe(false)
        expect('iracingTrackId' in metaOnlyPlan.eventUpdateData).toBe(false)
      }
    })

    it('handles end === syncNow boundary, past new events, default +24h duration, and seriesId fallback from externalId', () => {
      const boundaryEvent = makeEvent({
        startTime: '2026-06-14T00:00:00.000Z',
        endTime: syncNow.toISOString(),
      })
      const boundaryPlan = planSingleEventWrite({
        externalId: 'new-boundary',
        event: boundaryEvent,
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(boundaryPlan.isNewlyDiscoveredUpcoming).toBe(false)
      if (boundaryPlan.mode === 'upsert_event') {
        expect(boundaryPlan.eventCreateData.discoveryNotifiedAt).toEqual(new Date(0))
      }

      const pastPlan = planSingleEventWrite({
        externalId: 'new-past',
        event: makeEvent({
          startTime: '2026-06-01T00:00:00.000Z',
          endTime: '2026-06-02T00:00:00.000Z',
        }),
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(pastPlan.isNewlyDiscoveredUpcoming).toBe(false)
      if (pastPlan.mode === 'upsert_event') {
        expect(pastPlan.eventCreateData.discoveryNotifiedAt).toEqual(new Date(0))
      }

      const defaultDurationPlan = planSingleEventWrite({
        externalId: 'ir_99_5000_w0',
        event: makeEvent({
          startTime: '2026-06-14T12:00:00.000Z',
          endTime: '',
        }),
        carClassMap,
        currentSnapshot: undefined,
        wasKnown: false,
        pendingExternalIdAdoption: false,
        isInitialEventSeed: false,
        syncNow,
      })
      expect(defaultDurationPlan.end).toEqual(new Date('2026-06-15T12:00:00.000Z'))
      expect(defaultDurationPlan.isNewlyDiscoveredUpcoming).toBe(true)

      const fallbackSeries = buildUnmatchedIncomingCandidates(
        groupEventsByExternalId([
          makeEvent({
            externalId: 'ir_77_5000_w0',
            seriesId: undefined,
            startTime: '2026-06-14T12:00:00.000Z',
            endTime: '',
          }),
        ]),
        new Map(),
        syncNow
      )
      expect(Array.from(fallbackSeries.unmatchedSeriesIds)).toEqual([77])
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

    it('handles undefined currentSnapshot, explicit null overwriting prior non-null, and replacing fallback race keyed by startTime', () => {
      const fromEmpty = advanceEventSnapshot(undefined, {
        savedEventId: 'evt-new',
        externalId: 'ext-new',
        event: makeEvent({ description: undefined, iracingTrackId: undefined }),
        start: new Date('2026-07-01T12:00:00.000Z'),
        end: new Date('2026-07-02T12:00:00.000Z'),
        incomingIracingTrackId: undefined,
        dbCarClassIds: ['cc-10'],
        writtenRaces: [],
      })
      expect(fromEmpty.id).toBe('evt-new')
      expect(fromEmpty.description).toBeNull()
      expect(fromEmpty.iracingTrackId).toBeNull()
      expect(fromEmpty.races).toEqual([])

      const startTime = new Date('2026-07-01T12:00:00.000Z')
      const replaced = advanceEventSnapshot(
        makeSnapshot({
          sportingRuleset: 'Old Ruleset',
          races: [
            {
              id: undefined,
              externalId: null,
              startTime,
              endTime: new Date('2026-07-02T12:00:00.000Z'),
              eventId: 'evt-existing',
            },
          ],
        }),
        {
          savedEventId: 'evt-existing',
          externalId: 's42-2026-w1',
          event: makeEvent({ sportingRuleset: null }),
          start: startTime,
          end: new Date('2026-07-02T12:00:00.000Z'),
          incomingIracingTrackId: 163,
          dbCarClassIds: ['cc-10'],
          writtenRaces: [
            {
              id: 'r-now-persisted',
              externalId: 'race-assigned',
              startTime,
              endTime: new Date('2026-07-02T12:00:00.000Z'),
              eventId: 'evt-existing',
            },
          ],
        }
      )
      expect(replaced.sportingRuleset).toBeNull()
      expect(replaced.races).toHaveLength(1)
      expect(replaced.races?.[0].id).toBe('r-now-persisted')
    })
  })

  describe('buildNewEventsDigestPayload', () => {
    it('returns an empty array when pendingEvents is empty', () => {
      expect(buildNewEventsDigestPayload([], 'https://example.com')).toEqual([])
    })

    it('deduplicates car classes case-insensitively, sorts them and raceTimes, resolves IDs (including explicit raceWeekNum 0), and builds URLs', () => {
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
        {
          id: 'evt-0',
          externalId: 'ir_42_5000_w2',
          name: 'Week Zero Event',
          track: 'Daytona',
          trackConfig: 'Road',
          startTime: new Date('2026-08-03T00:00:00.000Z'),
          endTime: new Date('2026-08-04T00:00:00.000Z'),
          durationMins: 180,
          tempValue: 70,
          precipChance: 10,
          seriesId: 42,
          seasonId: 5000,
          raceWeekNum: 0,
          carClasses: [],
          races: [],
        },
      ]

      const payload = buildNewEventsDigestPayload(pending, 'https://example.com')

      expect(payload).toHaveLength(2)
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
      expect(payload[1].raceWeekNum).toBe(0)
    })
  })
})
