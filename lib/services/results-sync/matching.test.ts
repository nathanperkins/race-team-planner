import { describe, expect, it } from 'vitest'
import { ParticipationQualification, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import type {
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
} from '@/lib/iracing'
import {
  doesTrackMatch,
  filterPass1TeamEntries,
  filterPass2SubsessionEntries,
  findMatchingPlannerRaceForSubsession,
  findMatchingPlannerRaceForSummary,
  isClosestRaceInEvent,
  isDurationCompatible,
  isWithinTimeslotWindow,
  matchesManualEventGuards,
  normalizeTrackName,
  passesPass2EventGuard,
  selectPass2CandidateSubsessionIds,
  toPlannerRaceMatchRefs,
} from './matching'
import type { CandidateRace, PlannerRaceMatchRef, RegisteredTeamRef } from './types'

function makeSummary(
  overrides: Partial<IRacingSeriesResultSummary> = {}
): IRacingSeriesResultSummary {
  return {
    subsessionId: 1001,
    seriesId: 10,
    seriesName: 'IMSA Endurance',
    seasonId: 500,
    startTime: '2026-06-01T14:00:00.000Z',
    trackName: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    ...overrides,
  } as IRacingSeriesResultSummary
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
    finishPosition: 3,
    finishPositionInClass: 1,
    carsInClass: 12,
    carsOverall: 30,
    lapsComplete: 100,
    incidents: 4,
    reasonOut: 'Running',
    reasonOutId: 0,
    isDisqualified: false,
    isFinished: true,
    driverResults: [
      { custId: 101, displayName: 'Alice', lapsComplete: 50, incidents: 2 },
      { custId: 102, displayName: 'Bob', lapsComplete: 50, incidents: 2 },
    ],
    ...overrides,
  }
}

function makeSubsession(overrides: Partial<IRacingSubsessionResult> = {}): IRacingSubsessionResult {
  return {
    subsessionId: 1001,
    seriesId: 10,
    seriesName: 'IMSA Endurance',
    seasonId: 500,
    sessionName: 'IMSA Endurance - Spa',
    startTime: '2026-06-01T14:00:00.000Z',
    trackName: 'Circuit de Spa-Francorchamps',
    trackConfig: 'Grand Prix Pits',
    raceDurationMins: 160,
    eventStrengthOfField: 2400,
    splitCount: 4,
    officialSession: true,
    isTeamEvent: true,
    teamEntries: [],
    soloEntries: [],
    ...overrides,
  } as IRacingSubsessionResult
}

function makePlannerRace(overrides: Partial<PlannerRaceMatchRef> = {}): PlannerRaceMatchRef {
  return {
    id: 'race-1',
    startTime: new Date('2026-06-01T14:00:00.000Z'),
    endTime: new Date('2026-06-01T16:40:00.000Z'),
    event: {
      id: 'event-1',
      name: 'Spa 2.6h',
      track: 'Spa',
      trackConfig: null,
      seriesId: 10,
      seasonId: 500,
      durationMins: 160,
      races: [{ id: 'race-1', startTime: new Date('2026-06-01T14:00:00.000Z') }],
    },
    ...overrides,
  }
}

describe('results-sync/matching', () => {
  describe('normalizeTrackName and doesTrackMatch', () => {
    it('normalizes punctuation, casing, and whitespace', () => {
      expect(normalizeTrackName('  Circuit de Spa-Francorchamps! ')).toBe(
        'circuit de spa francorchamps'
      )
    })

    it('matches exact names (including generic-only), forward/reverse distinctive subsets, and track + config combinations', () => {
      expect(doesTrackMatch('Road Course', 'Road Course')).toBe(true)
      expect(doesTrackMatch('Circuit de Spa-Francorchamps', 'Spa')).toBe(true)
      expect(doesTrackMatch('Spa', 'Circuit de Spa-Francorchamps')).toBe(true)
      expect(
        doesTrackMatch('Daytona International Speedway', 'Daytona Road Course', 'Road Course')
      ).toBe(true)
      expect(doesTrackMatch('Road Course', 'Daytona Road Course')).toBe(false)
      expect(doesTrackMatch('Road Atlanta', 'Road Course')).toBe(false)
      expect(doesTrackMatch('', 'Spa')).toBe(false)
      expect(doesTrackMatch('Monza', 'Silverstone')).toBe(false)
    })

    it('rejects config-only match when base track shares no distinctive token', () => {
      expect(doesTrackMatch('Unknown Speedway', 'Daytona Road Course', 'Daytona Road Course')).toBe(
        false
      )
    })
  })

  describe('isDurationCompatible', () => {
    it('allows unknown/zero durations and applies max(45, 50%) tolerance', () => {
      expect(isDurationCompatible(null, 60)).toBe(true)
      expect(isDurationCompatible(60, 0)).toBe(true)
      expect(isDurationCompatible(60, 105)).toBe(true)
      expect(isDurationCompatible(60, 106)).toBe(false)
      expect(isDurationCompatible(240, 360)).toBe(true)
      expect(isDurationCompatible(240, 361)).toBe(false)
    })
  })

  describe('isWithinTimeslotWindow and isClosestRaceInEvent', () => {
    const base = new Date('2026-06-01T14:00:00.000Z')

    it('checks inclusive [-30m, +60m] window', () => {
      expect(isWithinTimeslotWindow(base.getTime() - 30 * 60_000, base)).toBe(true)
      expect(isWithinTimeslotWindow(base.getTime() - 31 * 60_000, base)).toBe(false)
      expect(isWithinTimeslotWindow(base.getTime() + 60 * 60_000, base)).toBe(true)
      expect(isWithinTimeslotWindow(base.getTime() + 61 * 60_000, base)).toBe(false)
    })

    it('selects closest race and breaks exact ties by earlier startTime then lexicographical id', () => {
      const r1 = { id: 'race-b', startTime: new Date('2026-06-01T14:00:00.000Z') }
      const r2 = { id: 'race-a', startTime: new Date('2026-06-01T14:00:00.000Z') }
      const r3 = { id: 'race-c', startTime: new Date('2026-06-01T15:00:00.000Z') }
      const subMs = new Date('2026-06-01T14:30:00.000Z').getTime()

      expect(isClosestRaceInEvent(r2, subMs, [r1, r2, r3])).toBe(true)
      expect(isClosestRaceInEvent(r1, subMs, [r1, r2, r3])).toBe(false)
      expect(isClosestRaceInEvent(r3, subMs, [r1, r2, r3])).toBe(false)

      // Midpoint tie with distinct startTimes prefers earlier startTime even if id sorts later
      const early = { id: 'race-z', startTime: new Date('2026-06-01T14:00:00.000Z') }
      const late = { id: 'race-a', startTime: new Date('2026-06-01T15:00:00.000Z') }
      expect(isClosestRaceInEvent(early, subMs, [early, late])).toBe(true)
      expect(isClosestRaceInEvent(late, subMs, [early, late])).toBe(false)
    })
  })

  describe('matchesManualEventGuards', () => {
    const race = {
      id: 'race-manual',
      startTime: new Date('2026-06-01T14:00:00.000Z'),
      event: { track: 'Daytona Road Course', durationMins: 180 },
    }
    const eventRaces = [
      { id: 'race-manual', startTime: race.startTime },
      { id: 'race-later', startTime: new Date('2026-06-01T15:30:00.000Z') },
    ]

    it('passes when window, closest race, track+config, and duration all match', () => {
      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-01T14:15:00.000Z',
            trackName: 'Daytona International Speedway',
            trackConfig: 'Road Course',
            raceDurationMins: 180,
          },
          race,
          eventRaces
        )
      ).toBe(true)
    })

    it('rejects invalid timestamp, sprint duration mismatch, wrong track, or closer sibling slot', () => {
      expect(
        matchesManualEventGuards(
          {
            startTime: 'not-a-date',
            trackName: 'Daytona International Speedway',
            trackConfig: 'Road Course',
            raceDurationMins: 180,
          },
          race,
          eventRaces
        )
      ).toBe(false)
      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-01T14:15:00.000Z',
            trackName: 'Daytona International Speedway',
            trackConfig: 'Road Course',
            raceDurationMins: 30,
          },
          race,
          eventRaces
        )
      ).toBe(false)
      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-01T14:15:00.000Z',
            trackName: 'Monza',
            trackConfig: 'Grand Prix',
            raceDurationMins: 180,
          },
          race,
          eventRaces
        )
      ).toBe(false)
      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-01T14:50:00.000Z',
            trackName: 'Daytona International Speedway',
            trackConfig: 'Road Course',
            raceDurationMins: 180,
          },
          race,
          eventRaces
        )
      ).toBe(false)
    })
  })

  describe('toPlannerRaceMatchRefs and findMatchingPlannerRace*', () => {
    it('falls back to self timeslot when event.races is omitted', () => {
      const candidate: CandidateRace = {
        id: 'race-1',
        startTime: new Date('2026-06-01T14:00:00.000Z'),
        endTime: new Date('2026-06-01T16:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: {
          id: 'event-1',
          name: 'Event',
          seriesId: null,
          seasonId: null,
          durationMins: 120,
        },
        registrations: [],
        raceResults: [],
      }

      const refs = toPlannerRaceMatchRefs([candidate])
      expect(refs[0].event.track).toBe('')
      expect(refs[0].event.races).toEqual([{ id: 'race-1', startTime: candidate.startTime }])
    })

    it('prefers synced race match over manual match for both summary and subsession', () => {
      const manualRace = makePlannerRace({
        id: 'race-manual',
        startTime: new Date('2026-06-01T14:00:00.000Z'),
        event: {
          id: 'event-manual',
          name: 'Manual Spa',
          track: 'Spa',
          trackConfig: null,
          seriesId: null,
          seasonId: null,
          durationMins: 160,
          races: [{ id: 'race-manual', startTime: new Date('2026-06-01T14:00:00.000Z') }],
        },
      })
      const syncedRace = makePlannerRace({
        id: 'race-synced',
        startTime: new Date('2026-06-01T14:20:00.000Z'),
        event: {
          id: 'event-synced',
          name: 'Synced Spa',
          track: 'Spa',
          trackConfig: null,
          seriesId: 10,
          seasonId: 500,
          durationMins: 160,
          races: [{ id: 'race-synced', startTime: new Date('2026-06-01T14:20:00.000Z') }],
        },
      })

      expect(findMatchingPlannerRaceForSummary(makeSummary(), [manualRace, syncedRace])?.id).toBe(
        'race-synced'
      )
      expect(
        findMatchingPlannerRaceForSubsession(makeSubsession(), [manualRace, syncedRace])?.id
      ).toBe('race-synced')
    })

    it('enforces manual duration guards on subsession matching but only track match on summary', () => {
      const manualRace = makePlannerRace({
        id: 'race-manual',
        event: {
          id: 'event-manual',
          name: 'Manual Spa',
          track: 'Spa',
          trackConfig: null,
          seriesId: null,
          seasonId: null,
          durationMins: 240,
          races: [{ id: 'race-manual', startTime: new Date('2026-06-01T14:00:00.000Z') }],
        },
      })
      expect(findMatchingPlannerRaceForSummary(makeSummary(), [manualRace])?.id).toBe('race-manual')
      expect(
        findMatchingPlannerRaceForSubsession(makeSubsession({ raceDurationMins: 30 }), [manualRace])
      ).toBeNull()
    })

    it('returns null when series or season conflicts', () => {
      const syncedRace = makePlannerRace()
      expect(
        findMatchingPlannerRaceForSummary(makeSummary({ seriesId: 99 }), [syncedRace])
      ).toBeNull()
      expect(
        findMatchingPlannerRaceForSubsession(makeSubsession({ seasonId: 999 }), [syncedRace])
      ).toBeNull()
    })
  })

  describe('Pass 1 and Pass 2 filters/selectors', () => {
    const team: RegisteredTeamRef = { id: 'team-1', iracingTeamId: -330963, name: 'SRG Blue' }
    const registeredTeamsByIracingId = new Map([[-330963, team]])
    const srgCustIds = new Set([101, 102])

    it('filterPass1TeamEntries keeps synced teams or qualifying (>= 2 SRG) non-synced entries and skips non-team events', () => {
      expect(
        filterPass1TeamEntries(
          makeSubsession({ isTeamEvent: false, teamEntries: [makeTeamEntry()] }),
          registeredTeamsByIracingId,
          srgCustIds
        )
      ).toEqual([])

      const sub = makeSubsession({
        teamEntries: [
          makeTeamEntry({
            iracingTeamId: -330963,
            driverResults: [
              { custId: 101, displayName: 'A', lapsComplete: 1, incidents: 0 },
              { custId: 999, displayName: 'Guest', lapsComplete: 1, incidents: 0 },
            ],
          }),
          makeTeamEntry({
            iracingTeamId: -777777,
            driverResults: [
              { custId: 101, displayName: 'A', lapsComplete: 1, incidents: 0 },
              { custId: 102, displayName: 'B', lapsComplete: 1, incidents: 0 },
            ],
          }),
          makeTeamEntry({
            iracingTeamId: -888888,
            driverResults: [
              { custId: 101, displayName: 'A', lapsComplete: 1, incidents: 0 },
              { custId: 999, displayName: 'Guest', lapsComplete: 1, incidents: 0 },
            ],
          }),
        ],
      })

      const res = filterPass1TeamEntries(sub, registeredTeamsByIracingId, srgCustIds)
      expect(res.map((r) => r.teamEntry.iracingTeamId)).toEqual([-330963, -777777])
      expect(res[0].matchedTeam?.id).toBe('team-1')
      expect(res[0].qualification.qualificationReason).toBe(
        ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
      )
      expect(res[1].matchedTeam).toBeNull()
      expect(res[1].qualification.countsForParticipation).toBe(true)
    })

    it('selectPass2CandidateSubsessionIds deduplicates across driver searches and filters synced/manual summaries', () => {
      const raceStart = new Date('2026-06-01T14:00:00.000Z')
      const syncedRace = {
        id: 'race-1',
        startTime: raceStart,
        event: {
          id: 'event-1',
          name: 'IMSA',
          track: 'Spa',
          seriesId: 10,
          seasonId: 500,
          durationMins: 160,
        },
      }
      const eventRaces = [
        { id: 'race-1', startTime: raceStart },
        { id: 'race-2', startTime: new Date('2026-06-01T15:00:00.000Z') },
      ]

      const syncedIds = selectPass2CandidateSubsessionIds({
        driverSearches: [
          {
            summaries: [
              makeSummary({ subsessionId: 1 }),
              makeSummary({ subsessionId: 2, seriesId: 99 }), // wrong series
              makeSummary({ subsessionId: 3, seasonId: 999 }), // wrong season
              makeSummary({ subsessionId: 4, startTime: '2026-06-01T14:40:00.000Z' }), // closer to race-2
              makeSummary({ subsessionId: 5, startTime: '2026-06-01T13:00:00.000Z' }), // outside window
              makeSummary({ subsessionId: 6, startTime: 'not-a-date' }), // invalid timestamp
            ],
          },
          {
            summaries: [
              makeSummary({ subsessionId: 1 }), // cross-driver duplicate
              makeSummary({ subsessionId: 7 }),
            ],
          },
        ],
        race: syncedRace,
        eventRaces,
        windowStartMs: raceStart.getTime() - 30 * 60_000,
        windowEndMs: raceStart.getTime() + 60 * 60_000,
      })

      expect(syncedIds).toEqual([1, 7])

      const manualRace = {
        id: 'race-manual',
        startTime: raceStart,
        event: {
          id: 'event-manual',
          name: 'Manual Spa',
          track: 'Spa',
          seriesId: null,
          seasonId: null,
          durationMins: 160,
        },
      }
      const manualIds = selectPass2CandidateSubsessionIds({
        driverSearches: [
          {
            summaries: [
              makeSummary({ subsessionId: 10, trackName: 'Circuit de Spa-Francorchamps' }),
              makeSummary({ subsessionId: 11, trackName: 'Monza' }),
            ],
          },
        ],
        race: manualRace,
        eventRaces: [{ id: 'race-manual', startTime: raceStart }],
        windowStartMs: raceStart.getTime() - 30 * 60_000,
        windowEndMs: raceStart.getTime() + 60 * 60_000,
      })

      expect(manualIds).toEqual([10])
    })

    it('passesPass2EventGuard covers manual and synced branches with negative cases', () => {
      const raceStart = new Date('2026-06-01T14:00:00.000Z')
      const eventRaces = [{ id: 'race-1', startTime: raceStart }]
      const syncedRace = {
        id: 'race-1',
        startTime: raceStart,
        event: {
          id: 'event-1',
          name: 'IMSA',
          track: 'Spa',
          seriesId: 10,
          seasonId: 500,
          durationMins: 160,
        },
      }
      const manualRace = {
        id: 'race-1',
        startTime: raceStart,
        event: {
          id: 'event-1',
          name: 'Manual Spa',
          track: 'Spa',
          seriesId: null,
          seasonId: null,
          durationMins: 160,
        },
      }

      expect(
        passesPass2EventGuard({ subsession: makeSubsession(), race: syncedRace, eventRaces })
      ).toBe(true)
      expect(
        passesPass2EventGuard({
          subsession: makeSubsession({ seriesId: 99 }),
          race: syncedRace,
          eventRaces,
        })
      ).toBe(false)
      expect(
        passesPass2EventGuard({
          subsession: makeSubsession({ seasonId: 999 }),
          race: syncedRace,
          eventRaces,
        })
      ).toBe(false)
      expect(
        passesPass2EventGuard({
          subsession: makeSubsession({ startTime: 'not-a-date' }),
          race: syncedRace,
          eventRaces,
        })
      ).toBe(false)
      expect(
        passesPass2EventGuard({ subsession: makeSubsession(), race: manualRace, eventRaces })
      ).toBe(true)
      expect(
        passesPass2EventGuard({
          subsession: makeSubsession({ raceDurationMins: 30 }),
          race: manualRace,
          eventRaces,
        })
      ).toBe(false)
    })

    it('filterPass2SubsessionEntries keeps team & solo matches with metadata and handles null/guard-fail/non-team/missing soloEntries', () => {
      const raceStart = new Date('2026-06-01T14:00:00.000Z')
      const race = {
        id: 'race-1',
        startTime: raceStart,
        event: {
          id: 'event-1',
          name: 'IMSA',
          track: 'Spa',
          seriesId: 10,
          seasonId: 500,
          durationMins: 160,
        },
      }
      const eventRaces = [{ id: 'race-1', startTime: raceStart }]
      const sub = makeSubsession({
        teamEntries: [
          makeTeamEntry({ iracingTeamId: -330963 }), // registered team with 2 SRG drivers
          makeTeamEntry({
            iracingTeamId: -444444,
            driverResults: [
              { custId: 201, displayName: 'Reg Driver', lapsComplete: 10, incidents: 0 },
              { custId: 999, displayName: 'Other', lapsComplete: 10, incidents: 0 },
            ],
          }),
          makeTeamEntry({
            iracingTeamId: -555555,
            driverResults: [
              { custId: 888, displayName: 'Stranger 1', lapsComplete: 10, incidents: 0 },
              { custId: 999, displayName: 'Stranger 2', lapsComplete: 10, incidents: 0 },
            ],
          }),
        ],
        soloEntries: [
          makeTeamEntry({ iracingTeamId: 201, teamName: 'Solo Reg' }),
          makeTeamEntry({ iracingTeamId: 999, teamName: 'Solo Stranger' }),
        ],
      })

      const filtered = filterPass2SubsessionEntries({
        subsession: sub,
        race,
        eventRaces,
        registeredTeamsByIracingId,
        registeredEventCustIdSet: new Set([201]),
        srgCustIds,
      })

      expect(filtered.matchedTeamEntries.map((e) => e.teamEntry.iracingTeamId)).toEqual([
        -330963, -444444,
      ])
      expect(filtered.matchedTeamEntries[0].matchedTeam?.id).toBe('team-1')
      expect(filtered.matchedTeamEntries[0].qualification).toEqual({
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
      })
      expect(filtered.matchedTeamEntries[1].matchedTeam).toBeNull()
      expect(filtered.matchedTeamEntries[1].qualification).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })
      expect(filtered.matchedSoloEntries.map((e) => e.iracingTeamId)).toEqual([201])

      expect(
        filterPass2SubsessionEntries({
          subsession: null,
          race,
          eventRaces,
          registeredTeamsByIracingId,
          registeredEventCustIdSet: new Set([201]),
          srgCustIds,
        })
      ).toEqual({ matchedTeamEntries: [], matchedSoloEntries: [] })

      expect(
        filterPass2SubsessionEntries({
          subsession: makeSubsession({
            seriesId: 99,
            teamEntries: [makeTeamEntry()],
            soloEntries: [makeTeamEntry({ iracingTeamId: 201 })],
          }),
          race,
          eventRaces,
          registeredTeamsByIracingId,
          registeredEventCustIdSet: new Set([201]),
          srgCustIds,
        })
      ).toEqual({ matchedTeamEntries: [], matchedSoloEntries: [] })

      const nonTeam = filterPass2SubsessionEntries({
        subsession: makeSubsession({
          isTeamEvent: false,
          teamEntries: [makeTeamEntry()],
          soloEntries: [makeTeamEntry({ iracingTeamId: 201 })],
        }),
        race,
        eventRaces,
        registeredTeamsByIracingId,
        registeredEventCustIdSet: new Set([201]),
        srgCustIds,
      })
      expect(nonTeam.matchedTeamEntries).toEqual([])
      expect(nonTeam.matchedSoloEntries.map((e) => e.iracingTeamId)).toEqual([201])

      const subWithoutSolo: Partial<IRacingSubsessionResult> & IRacingSubsessionResult =
        makeSubsession()
      delete (subWithoutSolo as { soloEntries?: IRacingTeamResultEntry[] }).soloEntries
      const withoutSolo = filterPass2SubsessionEntries({
        subsession: subWithoutSolo,
        race,
        eventRaces,
        registeredTeamsByIracingId,
        registeredEventCustIdSet: new Set([201]),
        srgCustIds,
      })
      expect(withoutSolo).toEqual({ matchedTeamEntries: [], matchedSoloEntries: [] })
    })
  })
})
