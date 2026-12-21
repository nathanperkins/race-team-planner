import { describe, expect, it } from 'vitest'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import type {
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
} from '@/lib/iracing'
import { MAX_PG_INT32 } from './constants'
import {
  buildRaceResultNotificationPayload,
  buildSyncLookupMaps,
  collectRegisteredEventCustIds,
  computeActiveRaceStatusTransition,
  computeSyncQueryBounds,
  computeTargetedSeriesId,
  computeTeamSweepRange,
  decideTeamSweepExecution,
  deduplicateDrivers,
  normalizeUpsertRaceResultFields,
  partitionExpiredRaces,
  planExpiredRaceTransition,
  resolveUpsertWriteFields,
  selectSubsessionsToFetch,
  validateDateRange,
} from './sync-planner'
import type { CandidateRace, DiscoveredSubsessionEntry, PlannerRaceMatchRef } from './types'

const HOUR = 60 * 60 * 1000
const MIN = 60 * 1000

function makeSubsession(overrides: Partial<IRacingSubsessionResult> = {}): IRacingSubsessionResult {
  return {
    subsessionId: 5001,
    seriesId: 10,
    seriesName: 'IMSA Endurance',
    seasonId: 500,
    sessionName: 'IMSA Endurance - Spa',
    startTime: '2026-06-01T14:00:00.000Z',
    trackName: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    raceDurationMins: 160,
    eventStrengthOfField: 2500,
    splitCount: 6,
    officialSession: true,
    isTeamEvent: true,
    teamEntries: [],
    soloEntries: [],
    ...overrides,
  } as IRacingSubsessionResult
}

function makeTeamEntry(overrides: Partial<IRacingTeamResultEntry> = {}): IRacingTeamResultEntry {
  return {
    iracingTeamId: -330963,
    teamName: 'SRG Blue',
    carClassId: 2708,
    carClassName: 'GT3 Class',
    carClassShortName: 'GT3',
    carId: null,
    carName: null,
    finishPosition: 2,
    finishPositionInClass: 1,
    carsInClass: 10,
    carsOverall: 24,
    lapsComplete: 90,
    incidents: 3,
    reasonOut: 'Running',
    reasonOutId: 0,
    isDisqualified: false,
    isFinished: true,
    driverResults: [
      { custId: 101, displayName: 'Alice', lapsComplete: 50, incidents: 1 },
      { custId: 102, displayName: 'Bob', lapsComplete: 0, incidents: 0 },
    ],
    ...overrides,
  }
}

function makeCandidateRace(overrides: Partial<CandidateRace> = {}): CandidateRace {
  return {
    id: 'race-1',
    startTime: new Date('2026-06-01T14:00:00.000Z'),
    endTime: new Date('2026-06-01T16:40:00.000Z'),
    resultsSyncStatus: ResultsSyncStatus.PENDING,
    event: {
      id: 'event-1',
      name: 'Spa 2.6h',
      track: 'Spa',
      trackConfig: null,
      seriesId: 10,
      seasonId: 500,
      durationMins: 160,
      races: [],
    },
    registrations: [],
    raceResults: [],
    ...overrides,
  }
}

describe('results-sync/sync-planner', () => {
  describe('validateDateRange', () => {
    it('accepts valid/undefined bounds and builds startTimeFilter', () => {
      const since = new Date('2026-06-01T00:00:00.000Z')
      const until = new Date('2026-06-02T00:00:00.000Z')
      expect(validateDateRange()).toEqual({ valid: true, startTimeFilter: undefined })
      expect(validateDateRange(since, until)).toEqual({
        valid: true,
        startTimeFilter: { gte: since, lte: until },
      })
    })

    it('rejects invalid dates and reversed ranges with explicit error messages', () => {
      const badSince = validateDateRange(new Date('bad'))
      expect(badSince.valid).toBe(false)
      if (!badSince.valid) {
        expect(badSince.error).toBe('Invalid since date.')
      }

      const badUntil = validateDateRange(undefined, new Date('bad'))
      expect(badUntil.valid).toBe(false)
      if (!badUntil.valid) {
        expect(badUntil.error).toBe('Invalid until date.')
      }

      const reversed = validateDateRange(
        new Date('2026-06-03T00:00:00.000Z'),
        new Date('2026-06-02T00:00:00.000Z')
      )
      expect(reversed.valid).toBe(false)
      if (!reversed.valid) {
        expect(reversed.error).toBe(
          'Invalid date range: since (2026-06-03T00:00:00.000Z) must be on or before until (2026-06-02T00:00:00.000Z).'
        )
      }
    })
  })

  describe('computeSyncQueryBounds, partitionExpiredRaces, planExpiredRaceTransition', () => {
    const now = new Date('2026-06-02T18:00:00.000Z')

    it('applies 24h lookback, 25h floor grace window, until capping, null lookback, and since clamping', () => {
      const bounds = computeSyncQueryBounds({
        now,
        lookbackHours: 24,
        until: new Date('2026-06-10T00:00:00.000Z'),
      })
      expect(bounds.queryCeilingDate).toEqual(now)
      expect(bounds.activeLookbackCutoff?.getTime()).toBe(now.getTime() - 24 * HOUR)
      expect(bounds.queryFloorDate?.getTime()).toBe(now.getTime() - 25 * HOUR)

      const earlierUntil = new Date('2026-06-01T12:00:00.000Z')
      const olderSince = new Date('2026-05-01T00:00:00.000Z')
      const newerSince = new Date(now.getTime() - 10 * HOUR)

      expect(
        computeSyncQueryBounds({
          now,
          lookbackHours: null,
          since: olderSince,
          until: earlierUntil,
        })
      ).toEqual({
        queryCeilingDate: earlierUntil,
        activeLookbackCutoff: null,
        queryFloorDate: olderSince,
      })

      expect(
        computeSyncQueryBounds({
          now,
          lookbackHours: 24,
          since: olderSince,
        }).queryFloorDate?.getTime()
      ).toBe(now.getTime() - 25 * HOUR)

      expect(
        computeSyncQueryBounds({
          now,
          lookbackHours: 24,
          since: newerSince,
        }).queryFloorDate
      ).toEqual(newerSince)
    })

    it('partitions expired vs active races (exact boundary stays active) and transitions expired races cleanly', () => {
      const cutoff = new Date(now.getTime() - 24 * HOUR)
      const expiredWithResults = makeCandidateRace({
        id: 'exp-1',
        endTime: new Date(cutoff.getTime() - 1000),
        raceResults: [{ iracingTeamId: -330963 }],
      })
      const expiredEmpty = makeCandidateRace({
        id: 'exp-2',
        endTime: new Date(cutoff.getTime() - 1000),
      })
      const expiredAlreadyComplete = makeCandidateRace({
        id: 'exp-3',
        endTime: new Date(cutoff.getTime() - 1000),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      })
      const activeBoundary = makeCandidateRace({
        id: 'act-boundary',
        endTime: cutoff,
      })
      const active = makeCandidateRace({
        id: 'act-1',
        endTime: new Date(cutoff.getTime() + 1000),
      })

      const { expiredRaces, activeRaces } = partitionExpiredRaces(
        [expiredWithResults, expiredEmpty, expiredAlreadyComplete, activeBoundary, active],
        cutoff
      )
      expect(expiredRaces.map((r) => r.id)).toEqual(['exp-1', 'exp-2', 'exp-3'])
      expect(activeRaces.map((r) => r.id)).toEqual(['act-boundary', 'act-1'])

      expect(planExpiredRaceTransition(expiredWithResults)).toEqual({
        nextStatus: ResultsSyncStatus.COMPLETE,
        statusChanged: true,
        shouldSetSyncedAt: true,
      })
      expect(planExpiredRaceTransition(expiredEmpty)).toEqual({
        nextStatus: ResultsSyncStatus.EXHAUSTED,
        statusChanged: true,
        shouldSetSyncedAt: false,
      })
      expect(planExpiredRaceTransition(expiredAlreadyComplete)).toEqual({
        nextStatus: ResultsSyncStatus.COMPLETE,
        statusChanged: false,
        shouldSetSyncedAt: false,
      })
    })
  })

  describe('decideTeamSweepExecution, computeTeamSweepRange, computeTargetedSeriesId', () => {
    const now = new Date('2026-06-02T18:00:00.000Z')

    it('gates targeted, backfill, and cron sweeps including 4-hour interval and null lastSweep', () => {
      expect(
        decideTeamSweepExecution({
          isTargetedEvent: true,
          isBackfill: false,
          activeRacesCount: 0,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: false, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: true,
          isBackfill: false,
          activeRacesCount: 1,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: true, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: true,
          activeRacesCount: 0,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: false, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: true,
          activeRacesCount: 0,
          since: new Date(now.getTime() + HOUR),
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: false, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: true,
          activeRacesCount: 0,
          since: new Date(now.getTime() - 48 * HOUR),
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: true, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: false,
          activeRacesCount: 2,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: new Date(now.getTime() - HOUR),
          now,
        })
      ).toEqual({ shouldRunTeamSweep: true, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: false,
          activeRacesCount: 0,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: new Date(now.getTime() - 3.9 * HOUR),
          now,
        })
      ).toEqual({ shouldRunTeamSweep: false, isPeriodicCatchAllOnly: false })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: false,
          activeRacesCount: 0,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: new Date(now.getTime() - 4 * HOUR),
          now,
        })
      ).toEqual({ shouldRunTeamSweep: true, isPeriodicCatchAllOnly: true })

      expect(
        decideTeamSweepExecution({
          isTargetedEvent: false,
          isBackfill: false,
          activeRacesCount: 0,
          queryCeilingDate: now,
          lastSweepEndOrStartTime: null,
          now,
        })
      ).toEqual({ shouldRunTeamSweep: true, isPeriodicCatchAllOnly: true })
    })

    it('computes sweep ranges for targeted, backfill, default cron, and disabled/empty inputs', () => {
      const race = makeCandidateRace({
        startTime: new Date('2026-06-01T14:00:00.000Z'),
      })
      const backfillSince = new Date('2026-05-20T00:00:00.000Z')
      const backfillCeiling = new Date('2026-06-01T20:00:00.000Z')

      expect(
        computeTeamSweepRange({
          shouldRunTeamSweep: true,
          registeredTeamsCount: 1,
          activeRaces: [race],
          isTargetedEvent: true,
          isBackfill: false,
          queryCeilingDate: now,
          lookbackHours: 24,
          now,
        })
      ).toEqual({
        sweepStart: new Date(race.startTime.getTime() - 30 * MIN),
        sweepEnd: new Date(race.startTime.getTime() + 60 * MIN),
      })

      expect(
        computeTeamSweepRange({
          shouldRunTeamSweep: true,
          registeredTeamsCount: 1,
          activeRaces: [race],
          isTargetedEvent: false,
          isBackfill: true,
          since: backfillSince,
          queryCeilingDate: backfillCeiling,
          lookbackHours: null,
          now,
        })
      ).toEqual({
        sweepStart: backfillSince,
        sweepEnd: backfillCeiling,
      })

      expect(
        computeTeamSweepRange({
          shouldRunTeamSweep: true,
          registeredTeamsCount: 1,
          activeRaces: [race],
          isTargetedEvent: false,
          isBackfill: false,
          queryCeilingDate: now,
          lookbackHours: 24,
          now,
        })
      ).toEqual({
        sweepStart: new Date(race.startTime.getTime() - 30 * MIN),
        sweepEnd: now,
      })

      expect(
        computeTeamSweepRange({
          shouldRunTeamSweep: false,
          registeredTeamsCount: 1,
          activeRaces: [race],
          isTargetedEvent: false,
          isBackfill: false,
          queryCeilingDate: now,
          lookbackHours: 24,
          now,
        })
      ).toBeNull()

      expect(
        computeTeamSweepRange({
          shouldRunTeamSweep: true,
          registeredTeamsCount: 0,
          activeRaces: [race],
          isTargetedEvent: false,
          isBackfill: false,
          queryCeilingDate: now,
          lookbackHours: 24,
          now,
        })
      ).toBeNull()

      expect(computeTargetedSeriesId(true, [race])).toBe(10)
      expect(
        computeTargetedSeriesId(true, [
          race,
          makeCandidateRace({ event: { ...race.event, seriesId: 20 } }),
        ])
      ).toBeUndefined()
    })
  })

  describe('selectSubsessionsToFetch', () => {
    it('skips subsessions that do not match an active race when all discovered pairs are already persisted', () => {
      const plannerRace: PlannerRaceMatchRef = {
        id: 'race-active',
        startTime: new Date('2026-06-01T14:00:00.000Z'),
        endTime: new Date('2026-06-01T16:00:00.000Z'),
        event: {
          id: 'ev-1',
          name: 'IMSA',
          track: 'Spa',
          trackConfig: null,
          seriesId: 10,
          seasonId: 500,
          durationMins: 120,
          races: [{ id: 'race-active', startTime: new Date('2026-06-01T14:00:00.000Z') }],
        },
      }
      const discovered = new Map<number, DiscoveredSubsessionEntry>([
        [
          1,
          {
            summary: {
              subsessionId: 1,
              seriesId: 10,
              seasonId: 500,
              startTime: '2026-06-01T14:00:00.000Z',
              trackName: 'Spa',
              trackConfig: null,
            } as IRacingSeriesResultSummary,
            discoveredTeamIds: new Set([-330963]),
          },
        ],
        [
          2,
          {
            summary: {
              subsessionId: 2,
              seriesId: 99,
              seasonId: 500,
              startTime: '2026-06-01T10:00:00.000Z',
              trackName: 'Monza',
              trackConfig: null,
            } as IRacingSeriesResultSummary,
            discoveredTeamIds: new Set([-330963]),
          },
        ],
        [
          3,
          {
            summary: {
              subsessionId: 3,
              seriesId: 99,
              seasonId: 500,
              startTime: '2026-06-01T10:00:00.000Z',
              trackName: 'Monza',
              trackConfig: null,
            } as IRacingSeriesResultSummary,
            discoveredTeamIds: new Set([-330963, -330964]),
          },
        ],
      ])

      const result = selectSubsessionsToFetch({
        discoveredBySubsessionId: discovered,
        allPlannerRaces: [plannerRace],
        activeRaceIds: new Set(['race-active']),
        existingPairs: new Set(['1:-330963', '2:-330963', '3:-330963']),
      })

      expect(result.map((item) => item.subsessionId)).toEqual([1, 3])
      expect(result[0].preMatchedRace?.id).toBe('race-active')
      expect(result[1].preMatchedRace).toBeNull()
    })
  })

  describe('computeActiveRaceStatusTransition', () => {
    const endTime = new Date('2026-06-01T16:00:00.000Z')
    const baseRace = makeCandidateRace({
      endTime,
      registrations: [{ userId: 'u-1', team: { id: 't-1', iracingTeamId: -330963 } }],
    })

    it('suppresses COMPLETE/EXHAUSTED transitions and outcome refreshes when hadFetchError is true', () => {
      expect(
        computeActiveRaceStatusTransition({
          race: baseRace,
          matchedTeamIdsForRace: new Set([-330963]),
          registeredTeamIds: new Set([-330963]),
          hadFetchError: true,
          now: new Date(endTime.getTime() + 25 * HOUR),
        })
      ).toEqual({
        nextStatus: ResultsSyncStatus.PENDING,
        statusChanged: false,
        shouldSetSyncedAt: false,
        shouldRefreshOutcomes: false,
      })
    })

    it('handles partial assigned teams, placeholder teams, pre-threshold boundaries, and already-COMPLETE races', () => {
      const twoTeamRace = makeCandidateRace({
        endTime,
        registrations: [
          { userId: 'u-1', team: { id: 't-1', iracingTeamId: -330963 } },
          { userId: 'u-2', team: { id: 't-2', iracingTeamId: -330964 } },
          { userId: 'u-3', team: { id: 't-manual', iracingTeamId: -111 } }, // non-registered placeholder
        ],
      })

      // Partial assigned teams before 90m stays PENDING
      expect(
        computeActiveRaceStatusTransition({
          race: twoTeamRace,
          matchedTeamIdsForRace: new Set([-330963]),
          registeredTeamIds: new Set([-330963, -330964]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 89 * MIN),
        }).nextStatus
      ).toBe(ResultsSyncStatus.PENDING)

      // Matching both real teams completes even though non-registered placeholder is unmatched
      expect(
        computeActiveRaceStatusTransition({
          race: twoTeamRace,
          matchedTeamIdsForRace: new Set([-330963, -330964]),
          registeredTeamIds: new Set([-330963, -330964]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 5 * MIN),
        }).nextStatus
      ).toBe(ResultsSyncStatus.COMPLETE)

      // 23h59m with zero matches stays PENDING
      expect(
        computeActiveRaceStatusTransition({
          race: baseRace,
          registeredTeamIds: new Set([-330963]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 24 * HOUR - MIN),
        }).nextStatus
      ).toBe(ResultsSyncStatus.PENDING)

      // Already-COMPLETE race past 24h stays COMPLETE with no status change
      expect(
        computeActiveRaceStatusTransition({
          race: makeCandidateRace({ endTime, resultsSyncStatus: ResultsSyncStatus.COMPLETE }),
          registeredTeamIds: new Set([-330963]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 25 * HOUR),
        })
      ).toEqual({
        nextStatus: ResultsSyncStatus.COMPLETE,
        statusChanged: false,
        shouldSetSyncedAt: false,
        shouldRefreshOutcomes: true,
      })
    })

    it('completes when all assigned real teams match or after 90m grace with results, and exhausts after 24h', () => {
      expect(
        computeActiveRaceStatusTransition({
          race: baseRace,
          matchedTeamIdsForRace: new Set([-330963]),
          registeredTeamIds: new Set([-330963]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 5 * MIN),
        })
      ).toEqual({
        nextStatus: ResultsSyncStatus.COMPLETE,
        statusChanged: true,
        shouldSetSyncedAt: true,
        shouldRefreshOutcomes: true,
      })

      expect(
        computeActiveRaceStatusTransition({
          race: makeCandidateRace({ endTime }),
          matchedTeamIdsForRace: new Set([-999999]),
          registeredTeamIds: new Set([-330963]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 90 * MIN),
        }).nextStatus
      ).toBe(ResultsSyncStatus.COMPLETE)

      expect(
        computeActiveRaceStatusTransition({
          race: baseRace,
          registeredTeamIds: new Set([-330963]),
          hadFetchError: false,
          now: new Date(endTime.getTime() + 24 * HOUR),
        }).nextStatus
      ).toBe(ResultsSyncStatus.EXHAUSTED)
    })
  })

  describe('collectRegisteredEventCustIds and buildSyncLookupMaps', () => {
    it('collects positive unique custIds across race, event.races, and sibling races', () => {
      const race = makeCandidateRace({
        registrations: [{ user: { iracingCustomerId: 101 }, team: null }],
        event: {
          id: 'ev-1',
          name: 'Ev',
          seriesId: 10,
          seasonId: 500,
          durationMins: 120,
          races: [
            {
              id: 'r-other',
              startTime: new Date('2026-06-01T18:00:00.000Z'),
              registrations: [{ userId: 'u-2', user: { iracingCustomerId: 102 } }],
            },
          ],
        },
      })
      const sibling = makeCandidateRace({
        id: 'r-sib',
        registrations: [
          { user: { iracingCustomerId: 103 }, team: null },
          { user: { iracingCustomerId: -1 }, team: null },
        ],
      })

      expect(
        collectRegisteredEventCustIds(race, new Map([['ev-1', [race, sibling]]])).sort()
      ).toEqual([101, 102, 103])
    })

    it('builds lookup maps combining users, team members, car class IDs, and display names', () => {
      const maps = buildSyncLookupMaps({
        registeredTeams: [{ id: 't-1', iracingTeamId: -330963, name: 'SRG' }],
        enrolledUsers: [{ id: 'u-1', name: ' Alice ', iracingCustomerId: 101 }],
        srgTeamMembers: [{ custId: 202 }],
        carClasses: [
          { id: 'cc-1', externalId: 2708, name: 'GT3 Class', shortName: 'GT3', alias: 'GT3 Pro' },
        ],
      })

      expect(maps.registeredTeamsByIracingId.get(-330963)?.id).toBe('t-1')
      expect(maps.userIdByCustId.get(101)).toBe('u-1')
      expect(maps.userNameByCustId.get(101)).toBe('Alice')
      expect(Array.from(maps.srgCustIds).sort()).toEqual([101, 202])
      expect(maps.carClassIdByExternalId.get(2708)).toBe('cc-1')
      expect(maps.carClassDisplayNameByExternalId.get(2708)).toBe('GT3 Pro')
    })
  })

  describe('normalizeUpsertRaceResultFields and resolveUpsertWriteFields', () => {
    it('validates subsessionId, iracingTeamId, startTime, and isValidExternalCarClassId boundaries', () => {
      for (const badId of [0, -1, 1.5]) {
        expect(() =>
          normalizeUpsertRaceResultFields({
            subsession: makeSubsession({ subsessionId: badId }),
            teamEntry: makeTeamEntry(),
          })
        ).toThrow(`Invalid subsessionId: ${badId}`)
      }

      expect(() =>
        normalizeUpsertRaceResultFields({
          subsession: makeSubsession({ startTime: 'not-a-date' }),
          teamEntry: makeTeamEntry(),
        })
      ).toThrow('Invalid subsession startTime: not-a-date')

      expect(() =>
        normalizeUpsertRaceResultFields({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({ iracingTeamId: 0 }),
        })
      ).toThrow('Invalid iracingTeamId: 0')

      expect(
        normalizeUpsertRaceResultFields({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({ carClassId: 0 }),
        }).isValidExternalCarClassId
      ).toBe(false)
      expect(
        normalizeUpsertRaceResultFields({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({ carClassId: MAX_PG_INT32 }),
        }).isValidExternalCarClassId
      ).toBe(true)
      expect(
        normalizeUpsertRaceResultFields({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({ carClassId: MAX_PG_INT32 + 1 }),
        }).isValidExternalCarClassId
      ).toBe(false)
    })

    it('accepts negative team IDs, prefers event.durationMins, and preserves 0-lap drivers', () => {
      const normalized = normalizeUpsertRaceResultFields({
        subsession: makeSubsession({ raceDurationMins: 160 }),
        teamEntry: makeTeamEntry({
          iracingTeamId: -330963,
          driverResults: [
            { custId: 101, displayName: 'Alice', lapsComplete: 10, incidents: 1 },
            { custId: 101, displayName: 'Alice Updated', lapsComplete: 20, incidents: 2 },
            { custId: 102, displayName: 'Zero Lap', lapsComplete: 0, incidents: 0 },
            { custId: 0, displayName: 'Invalid', lapsComplete: 5, incidents: 0 },
          ],
        }),
        event: { id: 'ev-1', name: 'Custom Event', durationMins: 180 },
      })

      expect(normalized.raceDurationMins).toBe(180)
      expect(normalized.eventName).toBe('Custom Event')
      expect(normalized.dedupedDrivers.map((d) => [d.custId, d.lapsComplete])).toEqual([
        [101, 20],
        [102, 0],
      ])
      expect(
        deduplicateDrivers([{ custId: -5, displayName: 'Bad', lapsComplete: 1, incidents: 0 }])
      ).toEqual([])
    })

    it('writes source only on create, handles existing null vs update, and distinguishes explicit null vs undefined FKs', () => {
      const subsession = makeSubsession({ splitCount: null })
      const teamEntry = makeTeamEntry()
      const normalized = normalizeUpsertRaceResultFields({ subsession, teamEntry })

      const existing = {
        id: 'rr-1',
        raceId: 'existing-race',
        eventId: 'existing-event',
        teamId: 'existing-team',
        carClassId: 'existing-cc',
        eventName: 'Linked Event Name',
        splitCount: 8,
        source: RaceResultSource.ADMIN_IMPORT,
      }

      const fields = resolveUpsertWriteFields({
        normalized,
        subsession,
        teamEntry,
        existing,
        race: null, // explicit null clears raceId
        event: undefined, // omitted preserves existing eventId
        resolvedTeamId: 'existing-team',
        resolvedCarClassId: 'existing-cc',
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(fields.create.source).toBe(RaceResultSource.AUTO_SYNC)
      expect('source' in fields.update).toBe(false)
      expect(fields.update.eventName).toBe('Linked Event Name')
      expect(fields.update.splitCount).toBe(8)
      expect(fields.update.raceId).toBeNull()
      expect(fields.update.eventId).toBe('existing-event')

      const overrideFields = resolveUpsertWriteFields({
        normalized,
        subsession: makeSubsession({ splitCount: 12 }),
        teamEntry,
        existing,
        race: undefined, // omitted preserves existing raceId
        event: null, // explicit null clears eventId
        resolvedTeamId: 'existing-team',
        resolvedCarClassId: 'existing-cc',
        source: RaceResultSource.AUTO_SYNC,
      })
      expect(overrideFields.update.splitCount).toBe(12)
      expect(overrideFields.update.raceId).toBe('existing-race')
      expect(overrideFields.update.eventId).toBeNull()

      const createFields = resolveUpsertWriteFields({
        normalized,
        subsession: makeSubsession({ splitCount: 5 }),
        teamEntry,
        existing: null,
        race: { id: 'new-race' },
        event: { id: 'new-event', name: 'New Event' },
        resolvedTeamId: 'new-team',
        resolvedCarClassId: 'new-cc',
        source: RaceResultSource.AUTO_SYNC,
      })
      expect(createFields.create.source).toBe(RaceResultSource.AUTO_SYNC)
      expect(createFields.create.raceId).toBe('new-race')
      expect(createFields.create.eventId).toBe('new-event')
      expect(createFields.create.splitCount).toBe(5)
    })
  })

  describe('buildRaceResultNotificationPayload', () => {
    const baseRaceResult = {
      id: 'rr-1',
      eventId: 'ev-1',
      eventName: 'Spa 2.6h',
      trackName: 'Spa',
      trackConfig: null,
      carClassName: 'GT3 Class',
      teamName: 'SRG Blue',
      subsessionId: 5001,
      startTime: new Date('2026-06-01T14:00:00.000Z'),
      raceDurationMins: 160,
      finishPosition: 2,
      finishPositionInClass: 1,
      carsInClass: 10,
      carsOverall: 24,
      strengthOfField: 2500,
      lapsComplete: 90,
      incidents: 3,
      isFinished: true,
      isDisqualified: false,
      reasonOut: 'Running',
      countsForParticipation: true,
    }

    it('gates notifications strictly on AUTO_SYNC && created && countsForParticipation', () => {
      const base = {
        raceResult: baseRaceResult,
        teamEntry: makeTeamEntry(),
        matchedEventId: 'ev-1',
        carClassDisplayNameByExternalId: new Map([[2708, 'GT3 Pro']]),
        userNameByCustId: new Map([[101, 'Alice P']]),
        nextAuthUrl: 'https://planner.example.com/',
      }

      expect(
        buildRaceResultNotificationPayload({
          ...base,
          source: RaceResultSource.BACKFILL,
          created: true,
        })
      ).toBeNull()
      expect(
        buildRaceResultNotificationPayload({
          ...base,
          source: RaceResultSource.AUTO_SYNC,
          created: false,
        })
      ).toBeNull()
      expect(
        buildRaceResultNotificationPayload({
          ...base,
          source: RaceResultSource.AUTO_SYNC,
          created: true,
          raceResult: { ...baseRaceResult, countsForParticipation: false },
        })
      ).toBeNull()

      const payload = buildRaceResultNotificationPayload({
        ...base,
        source: RaceResultSource.AUTO_SYNC,
        created: true,
      })
      expect(payload).not.toBeNull()
      expect(payload?.carClassName).toBe('GT3 Pro')
      expect(payload?.eventUrl).toBe('https://planner.example.com/events?eventId=ev-1')
      expect(payload?.trophyRoomUrl).toBe('https://planner.example.com/trophy-room?trophy=rr-1')
      expect(payload?.drivers[0].plannerName).toBe('Alice P')
      expect(payload?.drivers[1].plannerName).toBeNull()
    })
  })
})
