import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  SyncSource,
  SyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  fetchSubsessionResult,
  searchSeriesResults,
  type IRacingSeriesResultSummary,
  type IRacingSubsessionResult,
  type IRacingTeamResultEntry,
} from '@/lib/iracing'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

const mockFeatures = {
  iracingSync: true,
}

vi.mock('@/lib/config', () => ({
  get features() {
    return mockFeatures
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

vi.mock('@/lib/iracing', () => ({
  searchSeriesResults: vi.fn(),
  fetchSubsessionResult: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(),
    syncLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    race: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    teamMember: {
      findMany: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      createMany: vi.fn(),
      upsert: vi.fn(),
    },
    registration: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    raceResult: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    raceResultDriver: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/discord', () => ({
  sendRaceResultNotification: vi.fn(),
}))

import { sendRaceResultNotification } from '@/lib/discord'

import {
  BACKFILL_SPLIT_PROGRESS_INTERVAL,
  BACKFILL_SPLIT_PROGRESS_TIME_MS,
  backfillMissingSplitCounts,
  computeRegistrationOutcome,
  doesTrackMatch,
  evaluateParticipationQualification,
  isDurationCompatible,
  isTrophySplitBackfillCandidate,
  matchesManualEventGuards,
  normalizeTrackName,
  REAL_TEAM_WHERE,
  reconcileDriverLinksForUser,
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
  refreshFinalizedOutcomesForEvent,
  RESULTS_TEAM_SWEEP_INTERVAL_HOURS,
  runRaceResultsSync,
  upsertRaceResultFromSubsession,
} from './results-sync-service'

function makeTeamEntry(overrides: Partial<IRacingTeamResultEntry> = {}): IRacingTeamResultEntry {
  return {
    iracingTeamId: -330963,
    teamName: 'APEX Blue',
    carClassId: 2708,
    carClassName: 'GT3 Class',
    carClassShortName: 'GT3',
    carId: 132,
    carName: 'BMW M4 GT3',
    finishPosition: 4,
    finishPositionInClass: 2,
    carsInClass: 20,
    carsOverall: 45,
    lapsComplete: 210,
    incidents: 8,
    reasonOut: 'Running',
    reasonOutId: 0,
    isDisqualified: false,
    isFinished: true,
    driverResults: [
      { custId: 1001, displayName: 'Alice Driver', lapsComplete: 120, incidents: 4 },
      { custId: 1002, displayName: 'Bob ZeroLap', lapsComplete: 0, incidents: 0 },
    ],
    ...overrides,
  }
}

function makeSubsession(overrides: Partial<IRacingSubsessionResult> = {}): IRacingSubsessionResult {
  return {
    subsessionId: 80123456,
    sessionId: 200001,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Special Events',
    sessionName: 'Watkins Glen 6h',
    seasonName: '2026 Season 3',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    startTime: '2026-06-20T12:00:00.000Z',
    endTime: '2026-06-20T18:05:00.000Z',
    officialSession: true,
    isTeamEvent: true,
    eventStrengthOfField: 2450,
    eventLapsComplete: 215,
    raceDurationMins: 362,
    carsOverall: 45,
    splitCount: 12,
    carsByClass: { 2708: 20 },
    teamEntries: [makeTeamEntry()],
    soloEntries: [],
    ...overrides,
  }
}

function makeSummary(
  overrides: Partial<IRacingSeriesResultSummary> = {}
): IRacingSeriesResultSummary {
  return {
    subsessionId: 80123456,
    sessionId: 200001,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Special Events',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    startTime: '2026-06-20T12:00:00.000Z',
    endTime: '2026-06-20T18:05:00.000Z',
    eventStrengthOfField: 2450,
    officialSession: true,
    driverChanges: true,
    eventType: 5,
    raceWeekNum: 1,
    numDrivers: 120,
    eventLapsComplete: 215,
    ...overrides,
  }
}

function setupDefaultTransactionMock() {
  vi.mocked(prisma.$transaction).mockImplementation(async (arg: unknown) => {
    if (Array.isArray(arg)) {
      return Promise.all(arg)
    }
    if (typeof arg === 'function') {
      return arg(prisma as never)
    }
    return []
  })
}

describe('results-sync-service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    mockFeatures.iracingSync = true
    setupDefaultTransactionMock()
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValue(null as never)
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sweep-log-1' } as never)
    vi.mocked(prisma.race.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.race.update).mockResolvedValue({} as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-blue', iracingTeamId: -330963, name: 'APEX Blue' },
      { id: 'team-red', iracingTeamId: -330964, name: 'APEX Red' },
    ] as never)
    vi.mocked(prisma.team.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { custId: 1001 },
      { custId: 1002 },
    ] as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-alice', name: 'Alice Planner', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(sendRaceResultNotification).mockResolvedValue(true)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 2708 },
    ] as never)
    vi.mocked(prisma.carClass.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.carClass.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.carClass.upsert).mockImplementation((async (args: {
      create: { externalId: number }
    }) => ({
      id: `cc-auto-${args.create.externalId}`,
    })) as never)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.registration.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.raceResult.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.raceResult.upsert).mockImplementation((async (args: {
      create: {
        subsessionId: number
        iracingTeamId: number
        countsForParticipation?: boolean
        qualificationReason?: ParticipationQualification
      }
    }) => ({
      id: `rr-${args.create.subsessionId}-${args.create.iracingTeamId}`,
      ...args.create,
    })) as never)
    vi.mocked(prisma.raceResult.update).mockResolvedValue({} as never)
    vi.mocked(prisma.raceResult.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.raceResultDriver.upsert).mockResolvedValue({} as never)
    vi.mocked(prisma.raceResultDriver.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.raceResultDriver.deleteMany).mockResolvedValue({ count: 0 } as never)
  })

  it('returns error immediately when iRacing sync feature flag is disabled', async () => {
    mockFeatures.iracingSync = false

    const result = await runRaceResultsSync()

    expect(result).toEqual({
      success: false,
      error: 'iRacing integration is not enabled',
    })
    expect(prisma.race.findMany).not.toHaveBeenCalled()
    expect(searchSeriesResults).not.toHaveBeenCalled()
  })

  it('exits fast with 0 iRacing API calls when no tracked races are pending and recent RESULTS_SWEEP < 4h ago', async () => {
    const now = new Date('2026-06-20T19:00:00.000Z')
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce({
      endTime: new Date(now.getTime() - 30 * 60 * 1000),
      startTime: new Date(now.getTime() - 30 * 60 * 1000),
    } as never)

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      skipped: true,
      racesChecked: 0,
      subsessionsFetched: 0,
      resultsMatched: 0,
    })

    // Verifies bounded lookback (25h query floor = 24h active + 1h exhaust grace)
    expect(prisma.race.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          resultsSyncStatus: { in: [ResultsSyncStatus.PENDING] },
          endTime: {
            lte: now,
            gte: new Date(now.getTime() - 25 * 60 * 60 * 1000),
          },
          event: {
            races: {
              some: {
                registrations: {
                  some: {
                    userId: { not: null },
                  },
                },
              },
            },
          },
        },
      })
    )
    expect(prisma.syncLog.findFirst).toHaveBeenCalledWith({
      where: {
        source: SyncSource.RESULTS_SWEEP,
        status: SyncStatus.SUCCESS,
      },
      orderBy: { endTime: 'desc' },
      select: { endTime: true, startTime: true },
    })
    expect(prisma.team.findMany).not.toHaveBeenCalled()
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('marks expired 24–25h races EXHAUSTED (or COMPLETE if prior results exist) without calling iRacing API when recent sweep < 4h ago', async () => {
    const now = new Date('2026-06-21T18:30:00.000Z') // 24h30m after 2026-06-20T18:00Z
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce({
      endTime: new Date(now.getTime() - 30 * 60 * 1000),
      startTime: new Date(now.getTime() - 30 * 60 * 1000),
    } as never)
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-expired-empty',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: '6h', seriesId: 444, seasonId: 5100, durationMins: 360 },
        registrations: [],
        raceResults: [],
      },
      {
        id: 'race-expired-partial',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-2', name: '6h B', seriesId: 445, seasonId: 5100, durationMins: 360 },
        registrations: [],
        raceResults: [{ iracingTeamId: -330963 }],
      },
    ] as never)

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      skipped: false,
      racesChecked: 2,
      racesCompleted: 1,
      racesExhausted: 1,
      subsessionsFetched: 0,
    })
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-expired-empty' },
      data: {
        resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
        resultsLastCheckedAt: now,
      },
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-expired-partial' },
      data: {
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        resultsLastCheckedAt: now,
        resultsSyncedAt: now,
      },
    })
  })

  it('matches org teams across multiple splits, handles negative team IDs, preserves 0-lap drivers, and marks race COMPLETE', async () => {
    const now = new Date('2026-06-20T18:30:00.000Z') // 30m after race end
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-1',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: {
          id: 'ev-1',
          name: 'Watkins Glen 6h',
          seriesId: 444,
          seasonId: 5100,
          durationMins: 360,
        },
        registrations: [
          { team: { id: 'team-blue', iracingTeamId: -330963 } },
          { team: { id: 'team-red', iracingTeamId: -330964 } },
        ],
        raceResults: [],
      },
    ] as never)

    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) => {
      if (teamId === -330963) return [makeSummary({ subsessionId: 80000001 })]
      if (teamId === -330964) return [makeSummary({ subsessionId: 80000002 })]
      return []
    })

    vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
      if (subsessionId === 80000001) {
        return makeSubsession({
          subsessionId: 80000001,
          teamEntries: [
            makeTeamEntry({ iracingTeamId: -330963, teamName: 'APEX Blue' }),
            makeTeamEntry({
              iracingTeamId: -999999,
              teamName: 'Rival Racing',
              driverResults: [
                { custId: 888001, displayName: 'Rival One', lapsComplete: 210, incidents: 4 },
              ],
            }),
          ],
        })
      }
      return makeSubsession({
        subsessionId: 80000002,
        teamEntries: [
          makeTeamEntry({
            iracingTeamId: -330964,
            teamName: 'APEX Red',
            finishPosition: 1,
            finishPositionInClass: 1,
          }),
        ],
      })
    })

    const result = await runRaceResultsSync({ now })

    expect(prisma.team.findMany).toHaveBeenCalledWith({
      where: REAL_TEAM_WHERE,
      select: { id: true, iracingTeamId: true, name: true },
    })
    expect(result).toMatchObject({
      success: true,
      skipped: false,
      racesChecked: 1,
      racesCompleted: 1,
      racesExhausted: 0,
      subsessionsFetched: 2,
      resultsMatched: 2,
      resultsCreated: 2,
      resultsUpdated: 0,
      errorsCount: 0,
    })

    // Both negative-ID org teams were upserted (rival team skipped)
    expect(prisma.raceResult.upsert).toHaveBeenCalledTimes(2)
    expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { subsessionId_iracingTeamId: { subsessionId: 80000001, iracingTeamId: -330963 } },
        create: expect.objectContaining({
          raceDurationMins: 360, // preferred Event.durationMins over derived 362
          eventName: 'Watkins Glen 6h',
          source: RaceResultSource.AUTO_SYNC,
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        }),
      })
    )
    // 0-lap driver (custId 1002) was persisted alongside lapsComplete > 0 driver
    expect(prisma.raceResultDriver.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          custId: 1002,
          userId: null,
          lapsComplete: 0,
        }),
      })
    )
    // Linked registered user (custId 1001)
    expect(prisma.raceResultDriver.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          custId: 1001,
          userId: 'user-alice',
        }),
      })
    )
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-1' },
      data: {
        resultsLastCheckedAt: now,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        resultsSyncedAt: now,
      },
    })
    expect(revalidatePath).toHaveBeenCalledWith('/hall-of-fame')
    expect(revalidatePath).toHaveBeenCalledWith('/trophy-room')
  })

  it('catches swapped team colors and waits until 90m past endTime before marking COMPLETE', async () => {
    const raceStart = new Date('2026-06-20T12:00:00.000Z')
    const raceEnd = new Date('2026-06-20T18:00:00.000Z')

    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-swap',
        startTime: raceStart,
        endTime: raceEnd,
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: '6h', seriesId: 444, seasonId: 5100, durationMins: 360 },
        // Planner assigned APEX Blue (-330963), but drivers actually ran APEX Red (-330964)
        registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
        raceResults: [],
      },
    ] as never)

    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330964 ? [makeSummary({ subsessionId: 80000010 })] : []
    )
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000010,
        teamEntries: [makeTeamEntry({ iracingTeamId: -330964, teamName: 'APEX Red' })],
      })
    )

    // At +30m: Team Red is saved, but since assigned Team Blue hasn't matched and < 90m elapsed, stays PENDING
    const at30m = new Date(raceEnd.getTime() + 30 * 60 * 1000)
    const first = await runRaceResultsSync({ now: at30m })
    expect(first).toMatchObject({
      success: true,
      resultsMatched: 1,
      racesCompleted: 0,
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-swap' },
      data: { resultsLastCheckedAt: at30m },
    })

    // At +95m: >= 1 result exists and >= 90m elapsed -> transitions to COMPLETE
    vi.mocked(prisma.race.update).mockClear()
    const at95m = new Date(raceEnd.getTime() + 95 * 60 * 1000)
    const second = await runRaceResultsSync({ now: at95m })
    expect(second).toMatchObject({
      success: true,
      resultsMatched: 1,
      racesCompleted: 1,
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-swap' },
      data: {
        resultsLastCheckedAt: at95m,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        resultsSyncedAt: at95m,
      },
    })
  })

  it('catches swapped timeslots and disambiguates overlapping windows to the closest timeslot without duplicate fetches', async () => {
    const now = new Date('2026-06-20T16:00:00.000Z')
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-1200',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T13:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: 'Enduro', seriesId: 444, seasonId: 5100, durationMins: 60 },
        registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
        raceResults: [],
      },
      {
        id: 'race-1300',
        startTime: new Date('2026-06-20T13:00:00.000Z'),
        endTime: new Date('2026-06-20T14:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: 'Enduro', seriesId: 444, seasonId: 5100, durationMins: 60 },
        registrations: [], // Team swapped to 13:00 timeslot at last minute!
        raceResults: [],
      },
    ] as never)

    // Subsession started at 12:58 — inside 12:00's [+60m] window AND 13:00's [-30m] window
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963
        ? [makeSummary({ subsessionId: 80000055, startTime: '2026-06-20T12:58:00.000Z' })]
        : []
    )
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000055,
        startTime: '2026-06-20T12:58:00.000Z',
        teamEntries: [makeTeamEntry({ iracingTeamId: -330963 })],
      })
    )

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      subsessionsFetched: 1,
      resultsMatched: 1,
      racesCompleted: 1,
    })
    expect(fetchSubsessionResult).toHaveBeenCalledTimes(1)
    // Linked ONLY to race-1300 (closest to 12:58), NOT race-1200
    expect(prisma.raceResult.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ raceId: 'race-1300' }),
      })
    )
  })

  it('does not steal a sibling COMPLETE timeslot subsession when an earlier overlapping timeslot is still PENDING', async () => {
    const now = new Date('2026-06-20T16:00:00.000Z')
    // Only race-1200 is still PENDING in candidateRaces; race-1300 already transitioned to COMPLETE,
    // so race-1300 is absent from candidateRaces but present on race-1200.event.races and already persisted.
    vi.mocked(prisma.race.findMany)
      .mockResolvedValueOnce([
        {
          id: 'race-1200',
          startTime: new Date('2026-06-20T12:00:00.000Z'),
          endTime: new Date('2026-06-20T13:00:00.000Z'),
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-1',
            name: 'Enduro',
            seriesId: 444,
            seasonId: 5100,
            durationMins: 60,
            races: [
              { id: 'race-1200', startTime: new Date('2026-06-20T12:00:00.000Z') },
              { id: 'race-1300', startTime: new Date('2026-06-20T13:00:00.000Z') },
            ],
          },
          registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
          raceResults: [],
        },
      ] as never)
      .mockResolvedValueOnce([] as never)

    vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
      { subsessionId: 80000056, iracingTeamId: -330963 },
    ] as never)

    // Subsession started at 13:00 (inside race-1200's +60m window, but belongs to COMPLETE race-1300)
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963
        ? [makeSummary({ subsessionId: 80000056, startTime: '2026-06-20T13:00:00.000Z' })]
        : []
    )

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      racesChecked: 1,
      subsessionsFetched: 0,
      resultsMatched: 0,
      racesCompleted: 0,
    })
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
    expect(prisma.raceResult.upsert).not.toHaveBeenCalled()
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-1200' },
      data: { resultsLastCheckedAt: now },
    })
  })

  it('skips solo events when no registered driver matched', async () => {
    const now = new Date('2026-06-20T18:30:00.000Z')
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-solo',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-roar', name: 'Roar', seriesId: 500, seasonId: 5100, durationMins: 144 },
        registrations: [],
        raceResults: [],
      },
    ] as never)

    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963 ? [makeSummary({ subsessionId: 80000099 })] : []
    )
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000099,
        isTeamEvent: false,
        teamEntries: [],
        soloEntries: [
          makeTeamEntry({
            iracingTeamId: 999888,
            teamName: 'Random Solo Driver',
            driverResults: [
              { custId: 999888, displayName: 'Random Solo Driver', lapsComplete: 50, incidents: 2 },
            ],
          }),
        ],
      })
    )

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      subsessionsFetched: 1,
      resultsMatched: 0,
      resultsCreated: 0,
      racesCompleted: 0,
    })
    expect(prisma.raceResult.upsert).not.toHaveBeenCalled()
  })

  it('does not mark race COMPLETE or EXHAUSTED when a subsession fetch or DB upsert fails', async () => {
    const now = new Date('2026-06-21T18:00:00.000Z') // exactly 24h after race end
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-err',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: '6h', seriesId: 444, seasonId: 5100, durationMins: 360 },
        registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
        raceResults: [],
      },
    ] as never)

    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963 ? [makeSummary({ subsessionId: 80000077 })] : []
    )
    vi.mocked(fetchSubsessionResult).mockRejectedValue(new Error('iRacing 503'))

    const result = await runRaceResultsSync({ now })

    expect(result).toMatchObject({
      success: true,
      errorsCount: 1,
      racesCompleted: 0,
      racesExhausted: 0,
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-err' },
      data: { resultsLastCheckedAt: now },
    })
  })

  it('keeps race PENDING when allAssignedMatched is true but Pass 2 searchSeriesResults fails, and finalizes + computes outcomes on retry', async () => {
    const raceStart = new Date('2026-06-20T12:00:00.000Z')
    const raceEnd = new Date('2026-06-20T18:00:00.000Z')
    const now = new Date('2026-06-20T18:20:00.000Z') // < 90m grace; relies on allAssignedMatched

    const makeRaceRow = (existingResults: Array<{ iracingTeamId: number }>) => ({
      id: 'race-pass2-err',
      startTime: raceStart,
      endTime: raceEnd,
      resultsSyncStatus: ResultsSyncStatus.PENDING,
      event: {
        id: 'ev-pass2',
        name: 'Watkins Glen 6h',
        seriesId: 444,
        seasonId: 5100,
        durationMins: 360,
        races: [
          {
            id: 'race-pass2-err',
            startTime: raceStart,
            registrations: [
              { userId: 'user-alice', user: { iracingCustomerId: 1001 } },
              { userId: 'user-charlie', user: { iracingCustomerId: 1003 } },
            ],
          },
        ],
      },
      registrations: [
        {
          id: 'reg-alice',
          userId: 'user-alice',
          resultOutcome: null,
          user: { iracingCustomerId: 1001 },
          team: { id: 'team-blue', iracingTeamId: -330963 },
        },
        {
          id: 'reg-charlie',
          userId: 'user-charlie',
          resultOutcome: null,
          user: { iracingCustomerId: 1003 },
          team: null,
        },
      ],
      raceResults: existingResults,
    })

    // Run 1: Pass 1 matches assigned APEX Blue (-330963), but Pass 2 fails for Charlie (1003)
    vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makeRaceRow([])] as never)
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId, custId }) => {
      if (teamId === -330963) return [makeSummary({ subsessionId: 80000088 })]
      if (custId === 1003) throw new Error('iRacing 503 for Charlie')
      return []
    })
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000088,
        teamEntries: [makeTeamEntry({ iracingTeamId: -330963, teamName: 'APEX Blue' })],
      })
    )

    const firstRun = await runRaceResultsSync({ now })

    expect(firstRun).toMatchObject({
      success: true,
      errorsCount: 1,
      racesCompleted: 0,
      racesExhausted: 0,
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-pass2-err' },
      data: { resultsLastCheckedAt: now },
    })
    expect(prisma.registration.updateMany).not.toHaveBeenCalled()

    // Run 2 (retry): Pass 2 succeeds -> transitions to COMPLETE and computes Registration outcomes
    vi.mocked(prisma.race.update).mockClear()
    const retryNow = new Date('2026-06-20T18:35:00.000Z')
    vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
      makeRaceRow([{ iracingTeamId: -330963 }]),
    ] as never)
    vi.mocked(prisma.raceResult.findMany)
      .mockResolvedValueOnce([{ subsessionId: 80000088, iracingTeamId: -330963 }] as never)
      .mockResolvedValueOnce([
        {
          id: 'rr-80000088--330963',
          raceId: 'race-pass2-err',
          eventId: 'ev-pass2',
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
          drivers: [
            { userId: 'user-alice', custId: 1001 },
            { userId: null, custId: 1002 },
          ],
        },
      ] as never)
    vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
      {
        id: 'reg-alice',
        raceId: 'race-pass2-err',
        userId: 'user-alice',
        resultOutcome: null,
        race: { eventId: 'ev-pass2' },
        user: { iracingCustomerId: 1001 },
      },
      {
        id: 'reg-charlie',
        raceId: 'race-pass2-err',
        userId: 'user-charlie',
        resultOutcome: null,
        race: { eventId: 'ev-pass2' },
        user: { iracingCustomerId: 1003 },
      },
    ] as never)
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963 ? [makeSummary({ subsessionId: 80000088 })] : []
    )

    const secondRun = await runRaceResultsSync({ now: retryNow })

    expect(secondRun).toMatchObject({
      success: true,
      errorsCount: 0,
      racesCompleted: 1,
      racesExhausted: 0,
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-pass2-err' },
      data: {
        resultsLastCheckedAt: retryNow,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        resultsSyncedAt: retryNow,
      },
    })
    expect(prisma.registration.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['reg-alice'] } },
      data: { resultOutcome: RegistrationOutcome.VERIFIED },
    })
    expect(prisma.registration.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['reg-charlie'] } },
      data: { resultOutcome: RegistrationOutcome.DNS },
    })
  })

  it('coalesces overlapping runRaceResultsSync calls and releases the lock once completed', async () => {
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValue({
      endTime: new Date(),
      startTime: new Date(),
    } as never)

    let resolveFind!: (rows: unknown[]) => void
    const deferred = new Promise<unknown[]>((resolve) => {
      resolveFind = resolve
    })
    vi.mocked(prisma.race.findMany).mockImplementationOnce(() => deferred as never)

    const p1 = runRaceResultsSync()
    const p2 = runRaceResultsSync()

    resolveFind([])
    const [r1, r2] = await Promise.all([p1, p2])

    expect(r1).toEqual(r2)
    expect(r1.success).toBe(true)
    expect(prisma.race.findMany).toHaveBeenCalledTimes(1)

    // Subsequent call starts a fresh run
    vi.mocked(prisma.race.findMany).mockResolvedValueOnce([] as never)
    const r3 = await runRaceResultsSync()
    expect(r3.success).toBe(true)
    expect(prisma.race.findMany).toHaveBeenCalledTimes(2)
  })

  it('filters db.race.findMany by eventId when options.eventId is provided (including manual events)', async () => {
    const now = new Date('2026-06-20T19:00:00.000Z')
    const result = await runRaceResultsSync({
      now,
      eventId: 'evt-target-123',
      source: RaceResultSource.BACKFILL,
      lookbackHours: null,
      includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED],
      skipRevalidate: true,
    })

    expect(result).toMatchObject({
      success: true,
      skipped: true,
      racesChecked: 0,
    })
    expect(prisma.race.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          eventId: 'evt-target-123',
          resultsSyncStatus: { in: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED] },
          endTime: {
            lte: now,
          },
          event: {
            races: {
              some: {
                registrations: {
                  some: {
                    userId: { not: null },
                  },
                },
              },
            },
          },
        },
      })
    )
  })

  it('does not coalesce targeted eventId syncs with an in-flight global AUTO_SYNC run', async () => {
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValue({
      endTime: new Date(),
      startTime: new Date(),
    } as never)

    let resolveGlobal!: (rows: unknown[]) => void
    const globalDeferred = new Promise<unknown[]>((resolve) => {
      resolveGlobal = resolve
    })
    vi.mocked(prisma.race.findMany)
      .mockImplementationOnce(() => globalDeferred as never)
      .mockResolvedValueOnce([] as never)

    const globalRun = runRaceResultsSync()
    const targetedRun = runRaceResultsSync({
      eventId: 'evt-only-this',
      source: RaceResultSource.AUTO_SYNC,
    })

    const targetedResult = await targetedRun
    expect(targetedResult.success).toBe(true)
    expect(prisma.race.findMany).toHaveBeenCalledTimes(2)
    expect(prisma.race.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ eventId: 'evt-only-this' }),
      })
    )

    resolveGlobal([])
    const globalResult = await globalRun
    expect(globalResult.success).toBe(true)
  })

  it('supports dryRun mode with zero DB writes and returns matched results', async () => {
    const now = new Date('2026-06-21T00:00:00.000Z')
    vi.mocked(prisma.race.findMany).mockResolvedValue([
      {
        id: 'race-dry',
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-20T18:00:00.000Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: { id: 'ev-1', name: '6h Dry', seriesId: 444, seasonId: 5100, durationMins: 360 },
        registrations: [],
        raceResults: [],
      },
    ] as never)
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
      teamId === -330963 ? [makeSummary({ subsessionId: 80000111 })] : []
    )
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000111,
        teamEntries: [makeTeamEntry({ iracingTeamId: -330963 })],
      })
    )

    const result = await runRaceResultsSync({
      now,
      source: RaceResultSource.BACKFILL,
      lookbackHours: null,
      dryRun: true,
      skipRevalidate: true,
    })

    expect(result).toMatchObject({
      success: true,
      dryRun: true,
      resultsMatched: 1,
      resultsCreated: 0,
      resultsUpdated: 0,
      racesCompleted: 0,
    })
    if (result.success) {
      expect(result.matches).toHaveLength(1)
      expect(result.matches[0]).toMatchObject({
        subsessionId: 80000111,
        iracingTeamId: -330963,
        eventName: '6h Dry',
      })
    }
    expect(prisma.raceResult.upsert).not.toHaveBeenCalled()
    expect(prisma.race.update).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  describe('upsertRaceResultFromSubsession', () => {
    it('returns created=true on first insert and created=false on idempotent re-upsert', async () => {
      const subsession = makeSubsession({ raceDurationMins: 355 })
      const teamEntry = makeTeamEntry()

      vi.mocked(prisma.raceResult.findUnique).mockResolvedValueOnce(null as never)
      const first = await upsertRaceResultFromSubsession({
        subsession,
        teamEntry,
        event: { id: 'ev-1', name: 'Custom Event', durationMins: 360 },
        source: RaceResultSource.ADMIN_IMPORT,
        eventNameOverride: '  League Finale 6h  ',
      })

      expect(first.created).toBe(true)
      expect(first.driversCount).toBe(2)
      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            eventName: 'League Finale 6h',
            raceDurationMins: 360,
            source: RaceResultSource.ADMIN_IMPORT,
          }),
        })
      )

      vi.mocked(prisma.raceResult.findUnique).mockResolvedValueOnce({
        id: 'rr-existing',
        raceId: null,
        eventId: 'ev-1',
        teamId: null,
        carClassId: null,
        eventName: 'League Finale 6h',
        source: RaceResultSource.ADMIN_IMPORT,
      } as never)
      const second = await upsertRaceResultFromSubsession({
        subsession,
        teamEntry,
        source: RaceResultSource.BACKFILL,
      })

      expect(second.created).toBe(false)
      expect(prisma.raceResultDriver.deleteMany).toHaveBeenCalledTimes(1)
    })

    it('falls back to subsession.raceDurationMins when event durationMins is absent', async () => {
      const subsession = makeSubsession({ raceDurationMins: 145 })
      await upsertRaceResultFromSubsession({
        subsession,
        teamEntry: makeTeamEntry(),
        source: RaceResultSource.ADMIN_IMPORT,
      })

      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            raceDurationMins: 145,
          }),
        })
      )
    })

    it('rejects invalid subsessionId, zero iracingTeamId, or malformed startTime', async () => {
      await expect(
        upsertRaceResultFromSubsession({
          subsession: makeSubsession({ subsessionId: 0 }),
          teamEntry: makeTeamEntry(),
          source: RaceResultSource.AUTO_SYNC,
        })
      ).rejects.toThrow(/Invalid subsessionId/)

      await expect(
        upsertRaceResultFromSubsession({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({ iracingTeamId: 0 }),
          source: RaceResultSource.AUTO_SYNC,
        })
      ).rejects.toThrow(/Invalid iracingTeamId/)

      await expect(
        upsertRaceResultFromSubsession({
          subsession: makeSubsession({ startTime: 'not-a-timestamp' }),
          teamEntry: makeTeamEntry(),
          source: RaceResultSource.AUTO_SYNC,
        })
      ).rejects.toThrow(/Invalid subsession startTime/)
    })

    it('auto-creates missing CarClass rows atomically with createMany(skipDuplicates) + findUnique and updates caches after commit', async () => {
      const carClassIdByExternalId = new Map<number, string>([[2708, 'cc-gt3']])
      const carClassDisplayNameByExternalId = new Map<number, string>([[2708, 'GT3']])
      vi.mocked(prisma.carClass.findUnique).mockResolvedValueOnce({
        id: 'cc-imsa23',
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: 'GT3',
      } as never)

      await upsertRaceResultFromSubsession({
        subsession: makeSubsession(),
        teamEntry: makeTeamEntry({
          carClassId: 4011,
          carClassName: 'IMSA23',
          carClassShortName: null,
        }),
        source: RaceResultSource.BACKFILL,
        carClassIdByExternalId,
        carClassDisplayNameByExternalId,
      })

      expect(prisma.carClass.createMany).toHaveBeenCalledWith({
        data: [
          {
            externalId: 4011,
            name: 'IMSA23',
            shortName: 'IMSA23',
          },
        ],
        skipDuplicates: true,
      })
      expect(prisma.carClass.findUnique).toHaveBeenCalledWith({
        where: { externalId: 4011 },
        select: { id: true, name: true, shortName: true, alias: true },
      })
      expect(carClassIdByExternalId.get(4011)).toBe('cc-imsa23')
      expect(carClassDisplayNameByExternalId.get(4011)).toBe('GT3')
      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            carClassId: 'cc-imsa23',
          }),
        })
      )
    })

    it('does not poison carClassIdByExternalId or carClassDisplayNameByExternalId when the transaction rolls back', async () => {
      const carClassIdByExternalId = new Map<number, string>()
      const carClassDisplayNameByExternalId = new Map<number, string>()
      vi.mocked(prisma.carClass.findUnique).mockResolvedValueOnce({
        id: 'cc-rolled-back',
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: null,
      } as never)
      vi.mocked(prisma.raceResult.upsert).mockRejectedValueOnce(new Error('DB write failed'))

      await expect(
        upsertRaceResultFromSubsession({
          subsession: makeSubsession(),
          teamEntry: makeTeamEntry({
            carClassId: 4098,
            carClassName: 'IMSA23',
            carClassShortName: null,
          }),
          source: RaceResultSource.BACKFILL,
          carClassIdByExternalId,
          carClassDisplayNameByExternalId,
        })
      ).rejects.toThrow('DB write failed')

      expect(carClassIdByExternalId.has(4098)).toBe(false)
      expect(carClassDisplayNameByExternalId.has(4098)).toBe(false)
    })

    it('skips auto-creating CarClass rows when carClassId is non-positive, exceeds 32-bit Postgres Int, or carClassName is blank', async () => {
      await upsertRaceResultFromSubsession({
        subsession: makeSubsession(),
        teamEntry: makeTeamEntry({ carClassId: 0, carClassName: 'Unknown' }),
        source: RaceResultSource.BACKFILL,
      })
      await upsertRaceResultFromSubsession({
        subsession: makeSubsession(),
        teamEntry: makeTeamEntry({ carClassId: 2_147_483_648, carClassName: 'OverflowClass' }),
        source: RaceResultSource.BACKFILL,
      })
      await upsertRaceResultFromSubsession({
        subsession: makeSubsession(),
        teamEntry: makeTeamEntry({ carClassId: 4099, carClassName: '   ' }),
        source: RaceResultSource.BACKFILL,
      })

      expect(prisma.carClass.createMany).not.toHaveBeenCalled()
    })
  })

  describe('reconcileDriverLinksForUser & reconcileUnlinkedDriverLinks', () => {
    it('unlinks stale custId rows and links matching custId rows in a transaction when customerId is set or changed', async () => {
      vi.mocked(prisma.raceResultDriver.updateMany)
        .mockResolvedValueOnce({ count: 1 } as never)
        .mockResolvedValueOnce({ count: 3 } as never)

      const res = await reconcileDriverLinksForUser('user-1', 123456)

      expect(res).toEqual({ linkedCount: 3, unlinkedCount: 1 })
      expect(prisma.raceResultDriver.updateMany).toHaveBeenNthCalledWith(1, {
        where: { userId: 'user-1', custId: { not: 123456 } },
        data: { userId: null },
      })
      expect(prisma.raceResultDriver.updateMany).toHaveBeenNthCalledWith(2, {
        where: {
          custId: 123456,
          OR: [{ userId: null }, { userId: { not: 'user-1' } }],
        },
        data: { userId: 'user-1' },
      })
    })

    it('clears all links for a user in a transaction when iracingCustomerId is cleared (null)', async () => {
      vi.mocked(prisma.raceResultDriver.updateMany).mockResolvedValueOnce({ count: 2 } as never)

      const res = await reconcileDriverLinksForUser('user-1', null)

      expect(res).toEqual({ linkedCount: 0, unlinkedCount: 2 })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect(prisma.raceResultDriver.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        data: { userId: null },
      })
    })

    it('rejects invalid iracingCustomerId values', async () => {
      await expect(reconcileDriverLinksForUser('user-1', 0)).rejects.toThrow(/Invalid/)
      await expect(reconcileDriverLinksForUser('user-1', -42)).rejects.toThrow(/Invalid/)
    })

    it('performs zero writes in reconcileUnlinkedDriverLinks when all drivers are already linked', async () => {
      vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce([] as never)

      const res = await reconcileUnlinkedDriverLinks([
        { id: 'u1', iracingCustomerId: 1001 },
        { id: 'u2', iracingCustomerId: null },
      ])

      expect(res).toEqual({ linkedCount: 0 })
      expect(prisma.raceResultDriver.updateMany).not.toHaveBeenCalled()
    })

    it('batch-links unlinked RaceResultDriver rows in reconcileUnlinkedDriverLinks', async () => {
      vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce([
        { custId: 1001 },
        { custId: 1002 },
      ] as never)
      vi.mocked(prisma.raceResultDriver.updateMany)
        .mockResolvedValueOnce({ count: 2 } as never)
        .mockResolvedValueOnce({ count: 1 } as never)

      const res = await reconcileUnlinkedDriverLinks([
        { id: 'u1', iracingCustomerId: 1001 },
        { id: 'u2', iracingCustomerId: 1002 },
      ])

      expect(res).toEqual({ linkedCount: 3 })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    })

    it('performs zero writes in reconcileInsufficientQualificationResults when no rows exist or none newly qualify', async () => {
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([] as never)

      const emptyRes = await reconcileInsufficientQualificationResults()
      expect(emptyRes).toEqual({ upgradedCount: 0 })
      expect(prisma.user.findMany).not.toHaveBeenCalled()
      expect(prisma.teamMember.findMany).not.toHaveBeenCalled()
      expect(prisma.raceResult.updateMany).not.toHaveBeenCalled()
      expect(prisma.raceResult.update).not.toHaveBeenCalled()
      expect(prisma.registration.updateMany).not.toHaveBeenCalled()

      // Stored INSUFFICIENT_SRG_DRIVERS row still only has 1 SRG driver -> zero writes
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          id: 'rr-still-1',
          eventId: 'ev-1',
          raceId: 'race-1',
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
          drivers: [{ custId: 1001 }, { custId: 9999 }],
        },
      ] as never)

      const unchangedRes = await reconcileInsufficientQualificationResults()
      expect(unchangedRes).toEqual({ upgradedCount: 0 })
      expect(prisma.raceResult.updateMany).not.toHaveBeenCalled()
      expect(prisma.raceResult.update).not.toHaveBeenCalled()
      expect(prisma.registration.updateMany).not.toHaveBeenCalled()
      expect(searchSeriesResults).not.toHaveBeenCalled()
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('batch-upgrades INSUFFICIENT_SRG_DRIVERS to QUALIFIED via updateMany and updates finalized Registration outcomes when a non-User TeamMember joins an official SRG team', async () => {
      // Alice (1001) + Dave (9009, TeamMember with NO planner User account)
      vi.mocked(prisma.user.findMany).mockResolvedValueOnce([{ iracingCustomerId: 1001 }] as never)
      vi.mocked(prisma.teamMember.findMany).mockResolvedValueOnce([
        { custId: 1001 },
        { custId: 9009 },
      ] as never)

      vi.mocked(prisma.raceResult.findMany)
        // 1. reconcileInsufficientQualificationResults lookup
        .mockResolvedValueOnce([
          {
            id: 'rr-upgrade-1',
            eventId: 'ev-1',
            raceId: 'race-1',
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ custId: 1001 }, { custId: 9009 }],
          },
        ] as never)
        // 2. updateRegistrationOutcomesForRaces lookup after upgrade
        .mockResolvedValueOnce([
          {
            id: 'rr-upgrade-1',
            raceId: 'race-1',
            eventId: 'ev-1',
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [
              { userId: 'user-alice', custId: 1001 },
              { userId: null, custId: 9009 },
            ],
          },
        ] as never)

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        { id: 'race-1', eventId: 'ev-1' },
      ] as never)
      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
        {
          id: 'reg-alice',
          raceId: 'race-1',
          userId: 'user-alice',
          resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
          race: { eventId: 'ev-1' },
          user: { iracingCustomerId: 1001 },
        },
        {
          id: 'reg-bob',
          raceId: 'race-1',
          userId: 'user-bob',
          resultOutcome: RegistrationOutcome.DNS,
          race: { eventId: 'ev-1' },
          user: { iracingCustomerId: 1002 },
        },
      ] as never)

      // Calling reconcileUnlinkedDriverLinks with 0 unlinked users still triggers Path B re-qualification!
      const res = await reconcileUnlinkedDriverLinks([])
      expect(res).toEqual({ linkedCount: 0 })

      expect(prisma.raceResult.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['rr-upgrade-1'] } },
        data: {
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        },
      })
      expect(prisma.raceResult.update).not.toHaveBeenCalled()
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-alice'] } },
        data: { resultOutcome: RegistrationOutcome.VERIFIED },
      })
      expect(prisma.registration.updateMany).toHaveBeenCalledTimes(1)
      expect(searchSeriesResults).not.toHaveBeenCalled()
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('refreshFinalizedOutcomesForEvent updates outcomes only for COMPLETE/EXHAUSTED races on the event', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        { id: 'race-fin-1', eventId: 'evt-1' },
      ] as never)
      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
        {
          id: 'reg-1',
          raceId: 'race-fin-1',
          userId: 'user-alice',
          resultOutcome: RegistrationOutcome.DNS,
          race: { eventId: 'evt-1' },
          user: { iracingCustomerId: 1001 },
        },
      ] as never)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          id: 'rr-imported',
          raceId: null,
          eventId: 'evt-1',
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
          drivers: [
            { userId: 'user-alice', custId: 1001 },
            { userId: null, custId: 1002 },
          ],
        },
      ] as never)

      await refreshFinalizedOutcomesForEvent('evt-1')

      expect(prisma.race.findMany).toHaveBeenCalledWith({
        where: {
          eventId: 'evt-1',
          resultsSyncStatus: {
            in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
          },
        },
        select: { id: true, eventId: true },
      })
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-1'] } },
        data: { resultOutcome: RegistrationOutcome.VERIFIED },
      })
    })

    it('refreshFinalizedOutcomesForEvent reconciles unfinalized null registrations to DNS when no results exist', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        { id: 'race-fin-empty', eventId: 'evt-empty' },
      ] as never)
      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
        {
          id: 'reg-unfinalized',
          raceId: 'race-fin-empty',
          userId: 'user-alice',
          resultOutcome: null,
          user: { iracingCustomerId: 1001 },
        },
      ] as never)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([] as never)

      await refreshFinalizedOutcomesForEvent('evt-empty')

      expect(prisma.registration.findMany).toHaveBeenCalledWith({
        where: {
          userId: { not: null },
          raceId: { in: ['race-fin-empty'] },
        },
        select: {
          id: true,
          raceId: true,
          userId: true,
          resultOutcome: true,
          user: {
            select: {
              iracingCustomerId: true,
            },
          },
        },
      })
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-unfinalized'] } },
        data: { resultOutcome: RegistrationOutcome.DNS },
      })
    })
  })

  describe('post-race Discord notifications (#48)', () => {
    const makePendingRace = () => ({
      id: 'race-notif-1',
      startTime: new Date('2026-06-20T12:00:00.000Z'),
      endTime: new Date('2026-06-20T18:00:00.000Z'),
      resultsSyncStatus: ResultsSyncStatus.PENDING,
      event: {
        id: 'event-glen',
        name: 'Watkins Glen 6 Hours',
        seriesId: 444,
        seasonId: 5100,
        durationMins: 360,
        races: [{ id: 'race-notif-1', startTime: new Date('2026-06-20T12:00:00.000Z') }],
      },
      registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
      raceResults: [],
    })

    it('sends Discord notification ONLY when source === AUTO_SYNC, created === true, and countsForParticipation === true', async () => {
      vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())

      const result = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(result.success).toBe(true)
      expect(sendRaceResultNotification).toHaveBeenCalledTimes(1)
      expect(sendRaceResultNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          eventName: 'Watkins Glen 6 Hours',
          teamName: 'APEX Blue',
          subsessionId: 80123456,
          finishPositionInClass: 2,
          carsInClass: 20,
          eventUrl: 'https://planner.example.com/events?eventId=event-glen',
          drivers: [
            expect.objectContaining({
              custId: 1001,
              displayName: 'Alice Driver',
              plannerName: 'Alice Planner',
            }),
            expect.objectContaining({
              custId: 1002,
              displayName: 'Bob ZeroLap',
              plannerName: null,
            }),
          ],
        })
      )
      expect(vi.mocked(sendRaceResultNotification).mock.calls[0]?.[0]?.trophyRoomUrl).toBe(
        'https://planner.example.com/trophy-room?trophy=rr-80123456--330963'
      )
      vi.unstubAllEnvs()
    })

    it('NEVER sends Discord notification when result already existed (created === false)', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())
      vi.mocked(prisma.raceResult.findUnique).mockResolvedValueOnce({
        id: 'rr-existing',
        raceId: 'race-notif-1',
        eventId: 'event-glen',
        teamId: 'team-blue',
        carClassId: 'cc-gt3',
        eventName: 'Watkins Glen 6 Hours',
        source: RaceResultSource.AUTO_SYNC,
      } as never)

      const result = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.resultsCreated).toBe(0)
        expect(result.resultsUpdated).toBe(1)
      }
      expect(sendRaceResultNotification).not.toHaveBeenCalled()
    })

    it('NEVER sends Discord notification when countsForParticipation === false (INSUFFICIENT_SRG_DRIVERS or SOLO_ENTRY)', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(
        makeSubsession({
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -330963,
              driverResults: [
                { custId: 1001, displayName: 'Alice Driver', lapsComplete: 100, incidents: 2 },
                { custId: 999999, displayName: 'External Guest', lapsComplete: 100, incidents: 2 },
              ],
            }),
          ],
        })
      )

      const result = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.resultsCreated).toBe(1)
        expect(result.matches[0]?.countsForParticipation).toBe(false)
        expect(result.matches[0]?.qualificationReason).toBe(
          ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
        )
      }
      expect(sendRaceResultNotification).not.toHaveBeenCalled()
    })

    it('NEVER sends Discord notification during BACKFILL or dryRun', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())

      const backfillResult = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
      })
      expect(backfillResult.success).toBe(true)
      expect(sendRaceResultNotification).not.toHaveBeenCalled()

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())

      const dryRunResult = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.AUTO_SYNC,
        dryRun: true,
      })
      expect(dryRunResult.success).toBe(true)
      expect(sendRaceResultNotification).not.toHaveBeenCalled()
    })

    it('isolates Discord notification errors without failing sync or blocking COMPLETE status', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? [makeSummary()] : []
      )
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())
      vi.mocked(sendRaceResultNotification).mockRejectedValueOnce(new Error('Discord 503'))

      const result = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.resultsCreated).toBe(1)
        expect(result.racesCompleted).toBe(1)
        expect(result.errorsCount).toBe(0)
      }
      expect(prisma.race.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'race-notif-1' },
          data: expect.objectContaining({
            resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          }),
        })
      )
      expect(mockLogger.warn).toHaveBeenCalled()
    })
  })

  describe('backfill real-time progress logging', () => {
    const getInfoMessages = () =>
      mockLogger.info.mock.calls.map((call) => (typeof call[1] === 'string' ? call[1] : call[0]))

    it('logs an info-level no-op message for BACKFILL when 0 candidate races exist, but stays at debug for AUTO_SYNC when recent sweep < 4h ago', async () => {
      const now = new Date('2026-06-20T19:00:00.000Z')
      vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce({
        endTime: new Date(now.getTime() - 30 * 60 * 1000),
        startTime: new Date(now.getTime() - 30 * 60 * 1000),
      } as never)

      await runRaceResultsSync({
        now,
        source: RaceResultSource.AUTO_SYNC,
      })
      expect(mockLogger.info).not.toHaveBeenCalled()
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ source: RaceResultSource.AUTO_SYNC }),
        'No pending races for results sync (fast no-op)'
      )

      resetMockLogger()

      await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        dryRun: true,
        skipRevalidate: true,
      })
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          source: RaceResultSource.BACKFILL,
          dryRun: true,
          candidateRacesCount: 0,
        }),
        '[DRY RUN] No candidate races found to backfill'
      )

      resetMockLogger()

      await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        dryRun: false,
        skipRevalidate: true,
      })
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          source: RaceResultSource.BACKFILL,
          dryRun: false,
          candidateRacesCount: 0,
        }),
        'No candidate races found to backfill'
      )
    })

    it.each([true, false])(
      'logs candidate counts, team sweep matches, and Pass 2 unlinked driver searches during BACKFILL (dryRun=%s)',
      async (dryRun) => {
        const now = new Date('2026-06-21T00:00:00.000Z')
        const race1Start = new Date('2026-06-20T08:00:00.000Z')
        const race2Start = new Date('2026-06-20T12:00:00.000Z')
        const race3Start = new Date('2026-06-20T16:00:00.000Z')

        vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
          {
            id: 'race-1',
            startTime: race1Start,
            endTime: new Date('2026-06-20T11:00:00.000Z'),
            resultsSyncStatus: ResultsSyncStatus.PENDING,
            event: {
              id: 'ev-sebring',
              name: 'Sebring 12hr',
              seriesId: 444,
              seasonId: 5100,
              durationMins: 180,
              races: [
                {
                  id: 'race-1',
                  startTime: race1Start,
                  registrations: [{ userId: 'user-alice', user: { iracingCustomerId: 1001 } }],
                },
                {
                  id: 'race-2',
                  startTime: race2Start,
                  registrations: [{ userId: 'user-charlie', user: { iracingCustomerId: 1003 } }],
                },
              ],
            },
            registrations: [
              {
                id: 'reg-1',
                userId: 'user-alice',
                user: { iracingCustomerId: 1001 },
                team: { id: 'team-blue', iracingTeamId: -330963 },
              },
            ],
            raceResults: [],
          },
          {
            id: 'race-2',
            startTime: race2Start,
            endTime: new Date('2026-06-20T15:00:00.000Z'),
            resultsSyncStatus: ResultsSyncStatus.PENDING,
            event: {
              id: 'ev-sebring',
              name: 'Sebring 12hr',
              seriesId: 444,
              seasonId: 5100,
              durationMins: 180,
              races: [
                {
                  id: 'race-1',
                  startTime: race1Start,
                  registrations: [{ userId: 'user-alice', user: { iracingCustomerId: 1001 } }],
                },
                {
                  id: 'race-2',
                  startTime: race2Start,
                  registrations: [{ userId: 'user-charlie', user: { iracingCustomerId: 1003 } }],
                },
              ],
            },
            registrations: [
              {
                id: 'reg-2',
                userId: 'user-charlie',
                user: { iracingCustomerId: 1003 },
                team: null,
              },
            ],
            raceResults: [],
          },
          {
            id: 'race-3',
            startTime: race3Start,
            endTime: new Date('2026-06-20T22:00:00.000Z'),
            resultsSyncStatus: ResultsSyncStatus.PENDING,
            event: {
              id: 'ev-glen',
              name: 'Watkins Glen 6h',
              seriesId: 445,
              seasonId: 5101,
              durationMins: 360,
              races: [
                {
                  id: 'race-3',
                  startTime: race3Start,
                  registrations: [{ userId: 'user-alice', user: { iracingCustomerId: 1001 } }],
                },
              ],
            },
            registrations: [{ team: { id: 'team-red', iracingTeamId: -330964 } }],
            raceResults: [],
          },
        ] as never)

        vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) => {
          if (teamId === -330963) {
            return [
              makeSummary({
                subsessionId: 80001001,
                seriesId: 444,
                seasonId: 5100,
                startTime: race1Start.toISOString(),
              }),
            ]
          }
          if (teamId === -330964) {
            return [
              makeSummary({
                subsessionId: 80003001,
                seriesId: 445,
                seasonId: 5101,
                startTime: race3Start.toISOString(),
              }),
            ]
          }
          return []
        })

        vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
          if (subsessionId === 80001001) {
            return makeSubsession({
              subsessionId: 80001001,
              seriesId: 444,
              seasonId: 5100,
              startTime: race1Start.toISOString(),
              teamEntries: [
                makeTeamEntry({
                  iracingTeamId: -330963,
                  teamName: 'APEX Blue',
                  finishPositionInClass: 2,
                  carsInClass: 20,
                }),
              ],
            })
          }
          return makeSubsession({
            subsessionId: 80003001,
            seriesId: 445,
            seasonId: 5101,
            startTime: race3Start.toISOString(),
            teamEntries: [
              makeTeamEntry({
                iracingTeamId: -330964,
                teamName: 'APEX Red',
                finishPositionInClass: 1,
                carsInClass: 15,
              }),
            ],
          })
        })

        const result = await runRaceResultsSync({
          now,
          source: RaceResultSource.BACKFILL,
          lookbackHours: null,
          dryRun,
          skipRevalidate: true,
        })

        expect(result.success).toBe(true)

        const prefix = dryRun ? '[DRY RUN] ' : ''
        const messages = getInfoMessages()

        expect(mockLogger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            candidateRacesCount: 3,
            distinctEventsCount: 2,
            dryRun,
          }),
          `${prefix}Found 3 candidate race(s) across 2 event(s) to backfill`
        )

        expect(messages).toContain(`${prefix}Sweeping iRacing results across 2 SRG team(s)`)
        expect(messages).toContain(
          `${prefix}Matched result: Sebring 12hr (APEX Blue, P2/20, subsession 80001001)`
        )
        expect(messages).toContain(
          `${prefix}Matched result: Watkins Glen 6h (APEX Red, P1/15, subsession 80003001)`
        )
        expect(messages).toContain(
          `[2/3] Searching iRacing results: Sebring 12hr (${race2Start.toISOString()}, 1 unlinked driver(s))`
        )
        expect(messages).toContain('[2/3] No candidate splits found for Sebring 12hr')

        // Verify Pass 1 match is logged BEFORE Pass 2 unlinked driver search starts
        const race1MatchIdx = messages.indexOf(
          `${prefix}Matched result: Sebring 12hr (APEX Blue, P2/20, subsession 80001001)`
        )
        const race2SearchIdx = messages.indexOf(
          `[2/3] Searching iRacing results: Sebring 12hr (${race2Start.toISOString()}, 1 unlinked driver(s))`
        )
        expect(race1MatchIdx).toBeGreaterThan(-1)
        expect(race2SearchIdx).toBeGreaterThan(race1MatchIdx)

        // Race 2 had 0 candidate splits -> should not emit a split-scan progress log
        expect(messages.some((m) => m.includes('[2/3] Sebring 12hr: scanned'))).toBe(false)
      }
    )

    it('emits periodic split-scan progress during a multi-split BACKFILL Pass 2 scan even with 0 matches', async () => {
      const now = new Date('2026-06-21T00:00:00.000Z')
      const raceStart = new Date('2026-06-20T12:00:00.000Z')
      const totalSplits = BACKFILL_SPLIT_PROGRESS_INTERVAL * 2 + 2 // 12 splits

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-big',
          startTime: raceStart,
          endTime: new Date('2026-06-20T18:00:00.000Z'),
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-sebring',
            name: 'Sebring 12hr',
            seriesId: 444,
            seasonId: 5100,
            durationMins: 720,
            races: [
              {
                id: 'race-big',
                startTime: raceStart,
                registrations: [{ userId: 'user-charlie', user: { iracingCustomerId: 1003 } }],
              },
            ],
          },
          registrations: [
            {
              id: 'reg-charlie',
              userId: 'user-charlie',
              user: { iracingCustomerId: 1003 },
              team: null,
            },
          ],
          raceResults: [],
        },
      ] as never)

      const summaries = Array.from({ length: totalSplits }, (_, idx) =>
        makeSummary({
          subsessionId: 80005000 + idx,
          startTime: raceStart.toISOString(),
        })
      )
      vi.mocked(searchSeriesResults).mockImplementation(async ({ custId }) =>
        custId === 1003 ? summaries : []
      )
      vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) =>
        makeSubsession({
          subsessionId,
          startTime: raceStart.toISOString(),
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -999999,
              teamName: 'Rival Racing',
              driverResults: [
                { custId: 888001, displayName: 'Rival One', lapsComplete: 100, incidents: 2 },
              ],
            }),
          ],
        })
      )

      const result = await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        dryRun: true,
        skipRevalidate: true,
      })

      expect(result).toMatchObject({
        success: true,
        subsessionsFetched: totalSplits,
        resultsMatched: 0,
      })

      const messages = getInfoMessages()
      expect(messages).toContain(
        `[1/1] Fetching ${totalSplits} candidate split(s) for Sebring 12hr`
      )
      expect(messages).toContain(
        `[1/1] Sebring 12hr: scanned 5/${totalSplits} splits (42%) — 0 matches so far`
      )
      expect(messages).toContain(
        `[1/1] Sebring 12hr: scanned 10/${totalSplits} splits (83%) — 0 matches so far`
      )
      expect(messages).toContain(
        `[1/1] Sebring 12hr: scanned ${totalSplits}/${totalSplits} splits (100%) — 0 matches found`
      )
    })

    it('emits time-based split-scan progress when elapsed time exceeds BACKFILL_SPLIT_PROGRESS_TIME_MS and does not duplicate on exact interval completion', async () => {
      const now = new Date('2026-06-21T00:00:00.000Z')
      const raceStart = new Date('2026-06-20T12:00:00.000Z')
      const totalSplits = BACKFILL_SPLIT_PROGRESS_INTERVAL // 5 splits (exact interval multiple)

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-slow',
          startTime: raceStart,
          endTime: new Date('2026-06-20T18:00:00.000Z'),
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-daytona',
            name: 'Daytona 24h',
            seriesId: 444,
            seasonId: 5100,
            durationMins: 1440,
            races: [
              {
                id: 'race-slow',
                startTime: raceStart,
                registrations: [{ userId: 'user-charlie', user: { iracingCustomerId: 1003 } }],
              },
            ],
          },
          registrations: [
            {
              id: 'reg-charlie',
              userId: 'user-charlie',
              user: { iracingCustomerId: 1003 },
              team: null,
            },
          ],
          raceResults: [],
        },
      ] as never)

      const summaries = Array.from({ length: totalSplits }, (_, idx) =>
        makeSummary({
          subsessionId: 80006000 + idx,
          startTime: raceStart.toISOString(),
        })
      )
      vi.mocked(searchSeriesResults).mockImplementation(async ({ custId }) =>
        custId === 1003 ? summaries : []
      )

      let fakePerfNow = 1000
      const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakePerfNow)

      vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
        if (subsessionId === 80006000) {
          return makeSubsession({
            subsessionId,
            startTime: raceStart.toISOString(),
            teamEntries: [
              makeTeamEntry({
                iracingTeamId: -999999,
                teamName: 'Rival Racing',
                driverResults: [
                  { custId: 888001, displayName: 'Rival One', lapsComplete: 100, incidents: 2 },
                ],
              }),
            ],
          })
        }
        // Allow split 0 to complete first so splitsScanned === 2 when the elapsed-time threshold fires
        await Promise.resolve()
        if (subsessionId === 80006001) {
          fakePerfNow += BACKFILL_SPLIT_PROGRESS_TIME_MS + 500
        }
        return makeSubsession({
          subsessionId,
          startTime: raceStart.toISOString(),
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -999999,
              teamName: 'Rival Racing',
              driverResults: [
                { custId: 888001, displayName: 'Rival One', lapsComplete: 100, incidents: 2 },
              ],
            }),
          ],
        })
      })

      try {
        const result = await runRaceResultsSync({
          now,
          source: RaceResultSource.BACKFILL,
          lookbackHours: null,
          dryRun: true,
          skipRevalidate: true,
        })
        expect(result.success).toBe(true)
      } finally {
        perfSpy.mockRestore()
      }

      const scanMessages = getInfoMessages().filter((m) => m.includes('Daytona 24h: scanned'))
      expect(scanMessages).toEqual([
        `[1/1] Daytona 24h: scanned 2/${totalSplits} splits (40%) — 0 matches so far`,
        `[1/1] Daytona 24h: scanned ${totalSplits}/${totalSplits} splits (100%) — 0 matches found`,
      ])
    })

    it('keeps AUTO_SYNC logs concise without per-race, per-split, or per-match info spam', async () => {
      const now = new Date('2026-06-20T18:30:00.000Z')
      const raceStart = new Date('2026-06-20T12:00:00.000Z')
      const totalSplits = BACKFILL_SPLIT_PROGRESS_INTERVAL * 2 + 2

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-cron',
          startTime: raceStart,
          endTime: new Date('2026-06-20T18:00:00.000Z'),
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-cron',
            name: 'Sebring 12hr',
            seriesId: 444,
            seasonId: 5100,
            durationMins: 360,
            races: [{ id: 'race-cron', startTime: raceStart }],
          },
          registrations: [{ team: { id: 'team-blue', iracingTeamId: -330963 } }],
          raceResults: [],
        },
      ] as never)

      const summaries = Array.from({ length: totalSplits }, (_, idx) =>
        makeSummary({
          subsessionId: 80007000 + idx,
          startTime: raceStart.toISOString(),
        })
      )
      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) =>
        teamId === -330963 ? summaries : []
      )
      vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) =>
        makeSubsession({
          subsessionId,
          startTime: raceStart.toISOString(),
          teamEntries:
            subsessionId === 80007000
              ? [makeTeamEntry({ iracingTeamId: -330963, teamName: 'APEX Blue' })]
              : [
                  makeTeamEntry({
                    iracingTeamId: -999999,
                    teamName: 'Rival Racing',
                    driverResults: [
                      { custId: 888001, displayName: 'Rival One', lapsComplete: 100, incidents: 2 },
                    ],
                  }),
                ],
        })
      )

      const result = await runRaceResultsSync({
        now,
        source: RaceResultSource.AUTO_SYNC,
      })

      expect(result).toMatchObject({
        success: true,
        subsessionsFetched: totalSplits,
        resultsMatched: 1,
      })

      const messages = getInfoMessages()
      expect(messages).toHaveLength(1)
      expect(messages[0]).toMatch(/^\[AUTO_SYNC\] Completed iRacing race results sync in \d+ms$/)
    })
  })

  describe('evaluateParticipationQualification, manual-event guards, and registration outcomes (#406)', () => {
    it('evaluates SOLO_ENTRY, INSUFFICIENT_SRG_DRIVERS, and QUALIFIED (including 1-driver team-series solo runs, 0-lap SRG drivers, and duplicate custId checks)', () => {
      const srgCustIds = new Set([1001, 1002])

      // Solo event never qualifies
      expect(
        evaluateParticipationQualification(false, [{ custId: 1001 }, { custId: 1002 }], srgCustIds)
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      })

      // 1 driver in a team-enabled series (e.g. Production Endurance Challenge solo entry) -> SOLO_ENTRY
      expect(evaluateParticipationQualification(true, [{ custId: 1001 }], srgCustIds)).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      })

      // Same SRG driver listed twice with no other drivers -> still only 1 distinct driver -> SOLO_ENTRY
      expect(
        evaluateParticipationQualification(true, [{ custId: 1001 }, { custId: 1001 }], srgCustIds)
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      })

      // 1 SRG driver + 1 non-SRG outsider -> INSUFFICIENT_SRG_DRIVERS
      expect(
        evaluateParticipationQualification(true, [{ custId: 1001 }, { custId: 9999 }], srgCustIds)
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })

      // Duplicate SRG driver + 1 non-SRG outsider -> 2 distinct drivers, 1 SRG -> INSUFFICIENT_SRG_DRIVERS
      expect(
        evaluateParticipationQualification(
          true,
          [{ custId: 1001 }, { custId: 1001 }, { custId: 9999 }],
          srgCustIds
        )
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })

      // Empty driver list -> INSUFFICIENT_SRG_DRIVERS
      expect(evaluateParticipationQualification(true, [], srgCustIds)).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })

      // 2 distinct SRG drivers (even with 0 laps) -> QUALIFIED
      expect(
        evaluateParticipationQualification(true, [{ custId: 1001 }, { custId: 1002 }], srgCustIds)
      ).toEqual({
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
      })
    })

    it('matches manual track names and duration bounds cleanly while rejecting sprint mismatches and unrelated tracks', () => {
      expect(normalizeTrackName('Circuit de Spa-Francorchamps')).toBe(
        'circuit de spa francorchamps'
      )
      expect(doesTrackMatch('Circuit de Spa-Francorchamps', 'Spa')).toBe(true)
      expect(
        doesTrackMatch('Daytona International Speedway', 'Daytona Road Course', 'Road Course')
      ).toBe(true)
      expect(doesTrackMatch('Michelin Raceway Road Atlanta', 'Road Atlanta')).toBe(true)
      expect(doesTrackMatch('Road America', 'Road Atlanta')).toBe(false)
      expect(doesTrackMatch('Circuit de Barcelona-Catalunya', 'Spa')).toBe(false)

      // Duration compatibility: tolerance is max(45, eventDurationMins * 0.5)
      expect(isDurationCompatible(360, 362)).toBe(true)
      expect(isDurationCompatible(360, 20)).toBe(false) // daily sprint vs 6h endurance
      expect(isDurationCompatible(60, 95)).toBe(true) // within 45m tolerance
      expect(isDurationCompatible(null, 20)).toBe(true)

      const raceStart = new Date('2026-06-20T12:00:00.000Z')
      const race = {
        id: 'race-manual-1',
        startTime: raceStart,
        event: { track: 'Road Atlanta', durationMins: 360 },
      }
      const eventRaces = [{ id: 'race-manual-1', startTime: raceStart }]

      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-20T12:05:00.000Z',
            trackName: 'Michelin Raceway Road Atlanta',
            trackConfig: 'Full Course',
            raceDurationMins: 358,
          },
          race,
          eventRaces
        )
      ).toBe(true)

      // Daily 20m sprint at Road Atlanta at same start time must be rejected
      expect(
        matchesManualEventGuards(
          {
            startTime: '2026-06-20T12:05:00.000Z',
            trackName: 'Michelin Raceway Road Atlanta',
            trackConfig: 'Full Course',
            raceDurationMins: 20,
          },
          race,
          eventRaces
        )
      ).toBe(false)
    })

    it('computes all 4 RegistrationOutcome variants with strict precedence', () => {
      const base = { raceId: 'race-1', eventId: 'ev-1' }

      // 1. VERIFIED takes top priority over SOLO_ENTRY / INSUFFICIENT
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u1',
          iracingCustomerId: 1001,
          eventRaceResults: [
            {
              id: 'rr-solo',
              raceId: 'race-1',
              eventId: 'ev-1',
              countsForParticipation: false,
              qualificationReason: ParticipationQualification.SOLO_ENTRY,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
            {
              id: 'rr-qual',
              raceId: 'race-2',
              eventId: 'ev-1',
              countsForParticipation: true,
              qualificationReason: ParticipationQualification.QUALIFIED,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
          ],
        })
      ).toBe(RegistrationOutcome.VERIFIED)

      // 2. SOLO_RACE beats NO_SRG_TEAMMATE and DNS
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u1',
          iracingCustomerId: 1001,
          eventRaceResults: [
            {
              id: 'rr-solo',
              raceId: 'race-1',
              eventId: 'ev-1',
              countsForParticipation: false,
              qualificationReason: ParticipationQualification.SOLO_ENTRY,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
          ],
        })
      ).toBe(RegistrationOutcome.SOLO_RACE)

      // 3. NO_SRG_TEAMMATE
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u1',
          iracingCustomerId: 1001,
          eventRaceResults: [
            {
              id: 'rr-insuff',
              raceId: 'race-1',
              eventId: 'ev-1',
              countsForParticipation: false,
              qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
          ],
        })
      ).toBe(RegistrationOutcome.NO_SRG_TEAMMATE)

      // 4. DNS when 0 results exist on the event
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u1',
          iracingCustomerId: 1001,
          eventRaceResults: [],
        })
      ).toBe(RegistrationOutcome.DNS)

      // 5. DNS when another driver has a QUALIFIED result on the event but this user did not race
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u2',
          iracingCustomerId: 1002,
          eventRaceResults: [
            {
              id: 'rr-qual',
              raceId: 'race-1',
              eventId: 'ev-1',
              countsForParticipation: true,
              qualificationReason: ParticipationQualification.QUALIFIED,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
          ],
        })
      ).toBe(RegistrationOutcome.DNS)

      // 6. DNS when event has only non-qualifying results for another driver (0 qualified results)
      expect(
        computeRegistrationOutcome({
          ...base,
          userId: 'u2',
          iracingCustomerId: 1002,
          eventRaceResults: [
            {
              id: 'rr-solo-other',
              raceId: 'race-1',
              eventId: 'ev-1',
              countsForParticipation: false,
              qualificationReason: ParticipationQualification.SOLO_ENTRY,
              drivers: [{ userId: 'u1', custId: 1001 }],
            },
            {
              id: 'rr-insuff-other',
              raceId: 'race-2',
              eventId: 'ev-1',
              countsForParticipation: false,
              qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
              drivers: [{ userId: 'u3', custId: 1003 }],
            },
          ],
        })
      ).toBe(RegistrationOutcome.DNS)
    })

    it('runs 4h periodic catch-all team_id sweep when 0 pending races exist, skips /data/results/get for persisted subsessions, and stores spontaneous results', async () => {
      const now = new Date('2026-06-20T19:00:00.000Z')
      const fourHoursAgo = new Date(
        now.getTime() - RESULTS_TEAM_SWEEP_INTERVAL_HOURS * 60 * 60 * 1000
      )

      vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce({
        endTime: fourHoursAgo,
        startTime: fourHoursAgo,
      } as never)

      // Pass 1 discovers 2 subsessions for team-blue:
      // - 80009001 is ALREADY in RaceResult (must skip fetchSubsessionResult!)
      // - 80009002 is NEW spontaneous official SRG race (must fetch & persist with eventId: null, raceId: null!)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        { subsessionId: 80009001, iracingTeamId: -330963 },
      ] as never)

      vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId }) => {
        if (teamId === -330963) {
          return [
            makeSummary({ subsessionId: 80009001, seriesId: 999 }),
            makeSummary({ subsessionId: 80009002, seriesId: 999 }),
          ]
        }
        return []
      })
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(
        makeSubsession({
          subsessionId: 80009002,
          seriesId: 999,
          sessionName: 'Spontaneous IMSA Endurance',
          teamEntries: [makeTeamEntry({ iracingTeamId: -330963, teamName: 'APEX Blue' })],
        })
      )

      const result = await runRaceResultsSync({ now })

      expect(result).toMatchObject({
        success: true,
        skipped: false,
        racesChecked: 0,
        subsessionsFetched: 1, // 80009001 skipped, only 80009002 fetched!
        resultsMatched: 1,
        resultsCreated: 1,
      })
      expect(fetchSubsessionResult).toHaveBeenCalledTimes(1)
      expect(fetchSubsessionResult).toHaveBeenCalledWith(80009002)

      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            subsessionId: 80009002,
            eventId: null,
            raceId: null,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
          }),
        })
      )
      expect(prisma.syncLog.create).toHaveBeenCalledWith({
        data: {
          source: SyncSource.RESULTS_SWEEP,
          status: SyncStatus.SUCCESS,
          startTime: now,
          endTime: now,
          count: 1,
        },
      })
      // Spontaneous QUALIFIED race notifies Discord with eventUrl: null
      expect(sendRaceResultNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          subsessionId: 80009002,
          eventUrl: null,
        })
      )
    })

    it('runs Pass 2 cust_id lookup for manual events (seriesId: null), enforces sprint duration guard, stores solo entries with team: null, and sets Registration.resultOutcome', async () => {
      const raceStart = new Date('2026-06-20T12:00:00.000Z')
      const raceEnd = new Date('2026-06-20T18:00:00.000Z')
      const now = new Date('2026-06-20T20:00:00.000Z') // 120m after endTime (> 90m complete grace)

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-manual',
          startTime: raceStart,
          endTime: raceEnd,
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-manual',
            name: 'Community 6h at Road Atlanta',
            track: 'Road Atlanta',
            trackConfig: null,
            seriesId: null,
            seasonId: null,
            durationMins: 360,
            races: [
              {
                id: 'race-manual',
                startTime: raceStart,
                registrations: [
                  { userId: 'user-alice', user: { iracingCustomerId: 1001 } },
                  { userId: 'user-charlie', user: { iracingCustomerId: 1003 } },
                ],
              },
            ],
          },
          registrations: [
            {
              id: 'reg-alice',
              userId: 'user-alice',
              resultOutcome: null,
              user: { iracingCustomerId: 1001 },
              team: null,
            },
            {
              id: 'reg-charlie',
              userId: 'user-charlie',
              resultOutcome: null,
              user: { iracingCustomerId: 1003 },
              team: null,
            },
          ],
          raceResults: [],
        },
      ] as never)

      // Pass 1 (teamId) finds nothing; Pass 2 (custId 1001) finds two subsessions at Road Atlanta:
      // 80008001 is a 20m daily sprint (must be rejected by manual-event duration guard!)
      // 80008002 is a solo 6h race at Road Atlanta (persisted as SOLO_ENTRY with teamId: null)
      // custId 1003 (Charlie) has no races (DNS)
      vi.mocked(searchSeriesResults).mockImplementation(async ({ custId }) => {
        if (custId === 1001) {
          return [
            makeSummary({
              subsessionId: 80008001,
              seriesId: 12,
              trackName: 'Michelin Raceway Road Atlanta',
              startTime: '2026-06-20T12:05:00.000Z',
            }),
            makeSummary({
              subsessionId: 80008002,
              seriesId: 0,
              trackName: 'Michelin Raceway Road Atlanta',
              startTime: '2026-06-20T12:10:00.000Z',
              driverChanges: false,
            }),
          ]
        }
        return []
      })

      vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
        if (subsessionId === 80008001) {
          return makeSubsession({
            subsessionId: 80008001,
            seriesId: 12,
            trackName: 'Michelin Raceway Road Atlanta',
            startTime: '2026-06-20T12:05:00.000Z',
            raceDurationMins: 20, // Sprint!
            isTeamEvent: false,
            teamEntries: [],
            soloEntries: [
              makeTeamEntry({
                iracingTeamId: 1001,
                teamName: 'Alice Driver',
                driverResults: [
                  { custId: 1001, displayName: 'Alice Driver', lapsComplete: 15, incidents: 0 },
                ],
              }),
            ],
          })
        }
        return makeSubsession({
          subsessionId: 80008002,
          seriesId: null,
          trackName: 'Michelin Raceway Road Atlanta',
          startTime: '2026-06-20T12:10:00.000Z',
          raceDurationMins: 360,
          isTeamEvent: false,
          teamEntries: [],
          soloEntries: [
            makeTeamEntry({
              iracingTeamId: 1001,
              teamName: 'Alice Driver',
              driverResults: [
                { custId: 1001, displayName: 'Alice Driver', lapsComplete: 200, incidents: 4 },
              ],
            }),
          ],
        })
      })

      // Finalize outcomes query mocks
      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
        {
          id: 'reg-alice',
          raceId: 'race-manual',
          userId: 'user-alice',
          resultOutcome: null,
          race: { eventId: 'ev-manual' },
          user: { iracingCustomerId: 1001 },
        },
        {
          id: 'reg-charlie',
          raceId: 'race-manual',
          userId: 'user-charlie',
          resultOutcome: null,
          race: { eventId: 'ev-manual' },
          user: { iracingCustomerId: 1003 },
        },
      ] as never)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          id: 'rr-solo-1001',
          raceId: 'race-manual',
          eventId: 'ev-manual',
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.SOLO_ENTRY,
          drivers: [{ userId: 'user-alice', custId: 1001 }],
        },
      ] as never)

      const result = await runRaceResultsSync({ now })

      expect(result).toMatchObject({
        success: true,
        resultsMatched: 1,
        resultsCreated: 1,
        racesCompleted: 1,
      })

      // Solo entry persisted once (sprint 80008001 rejected!), with teamId: null and SOLO_ENTRY
      expect(prisma.raceResult.upsert).toHaveBeenCalledTimes(1)
      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { subsessionId_iracingTeamId: { subsessionId: 80008002, iracingTeamId: 1001 } },
          create: expect.objectContaining({
            raceId: 'race-manual',
            eventId: 'ev-manual',
            teamId: null,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.SOLO_ENTRY,
          }),
        })
      )
      // NEVER queried prisma.team with positive driver custId!
      expect(prisma.team.findUnique).not.toHaveBeenCalled()
      // NEVER sent Discord notification for non-qualifying SOLO_ENTRY
      expect(sendRaceResultNotification).not.toHaveBeenCalled()

      // Registration outcomes updated cleanly (Alice -> SOLO_RACE, Charlie -> DNS)
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-alice'] } },
        data: { resultOutcome: RegistrationOutcome.SOLO_RACE },
      })
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-charlie'] } },
        data: { resultOutcome: RegistrationOutcome.DNS },
      })
    })

    it('classifies 1-driver solo runs in team-enabled series (e.g. Production Endurance Challenge) as SOLO_ENTRY and SOLO_RACE', async () => {
      const raceStart = new Date('2026-12-05T07:00:00.000Z')
      const raceEnd = new Date('2026-12-05T09:14:00.000Z')
      const now = new Date('2026-12-05T12:00:00.000Z')

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-pec',
          startTime: raceStart,
          endTime: raceEnd,
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'ev-pec',
            name: 'Production Endurance Challenge - 2026 Season 4 - Week 12',
            track: 'Oulton Park Circuit',
            trackConfig: 'Island Historic',
            seriesId: 584,
            seasonId: 6450,
            durationMins: 120,
            races: [
              {
                id: 'race-pec',
                startTime: raceStart,
                registrations: [{ userId: 'user-alice', user: { iracingCustomerId: 1001 } }],
              },
            ],
          },
          registrations: [
            {
              id: 'reg-alice-pec',
              userId: 'user-alice',
              resultOutcome: null,
              user: { iracingCustomerId: 1001 },
              team: null,
            },
          ],
          raceResults: [],
        },
      ] as never)

      vi.mocked(searchSeriesResults).mockImplementation(async ({ custId }) =>
        custId === 1001
          ? [
              makeSummary({
                subsessionId: 90598911,
                seriesId: 584,
                seasonId: 6450,
                seriesName: 'Production Endurance Challenge',
                trackName: 'Oulton Park Circuit',
                trackConfig: 'Island Historic',
                startTime: '2026-12-05T07:00:00.000Z',
                driverChanges: true,
              }),
            ]
          : []
      )

      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(
        makeSubsession({
          subsessionId: 90598911,
          seriesId: 584,
          seasonId: 6450,
          seriesName: 'Production Endurance Challenge',
          trackName: 'Oulton Park Circuit',
          trackConfig: 'Island Historic',
          startTime: '2026-12-05T07:00:00.000Z',
          raceDurationMins: 120,
          isTeamEvent: true,
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -999111,
              teamName: 'Team Alice',
              driverResults: [
                { custId: 1001, displayName: 'Alice Driver', lapsComplete: 81, incidents: 3 },
              ],
            }),
          ],
          soloEntries: [],
        })
      )

      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([
        {
          id: 'reg-alice-pec',
          raceId: 'race-pec',
          userId: 'user-alice',
          resultOutcome: null,
          race: { eventId: 'ev-pec' },
          user: { iracingCustomerId: 1001 },
        },
      ] as never)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          id: 'rr-pec-solo',
          raceId: 'race-pec',
          eventId: 'ev-pec',
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.SOLO_ENTRY,
          drivers: [{ userId: 'user-alice', custId: 1001 }],
        },
      ] as never)

      const result = await runRaceResultsSync({ now })

      expect(result).toMatchObject({
        success: true,
        resultsMatched: 1,
        resultsCreated: 1,
        racesCompleted: 1,
      })
      expect(prisma.raceResult.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { subsessionId_iracingTeamId: { subsessionId: 90598911, iracingTeamId: -999111 } },
          create: expect.objectContaining({
            raceId: 'race-pec',
            eventId: 'ev-pec',
            teamId: null,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.SOLO_ENTRY,
          }),
        })
      )
      expect(sendRaceResultNotification).not.toHaveBeenCalled()
      expect(prisma.registration.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['reg-alice-pec'] } },
        data: { resultOutcome: RegistrationOutcome.SOLO_RACE },
      })
    })
  })

  describe('backfill --until bounds, validation, and COMPLETE preservation (#439)', () => {
    it('rejects invalid Date values and inverted since > until ranges with zero DB or API calls', async () => {
      const invalidSince = await runRaceResultsSync({
        source: RaceResultSource.BACKFILL,
        since: new Date('not-a-date'),
        skipRevalidate: true,
      })
      expect(invalidSince).toEqual({ success: false, error: 'Invalid since date.' })

      const invalidUntil = await runRaceResultsSync({
        source: RaceResultSource.BACKFILL,
        until: new Date('not-a-date'),
        skipRevalidate: true,
      })
      expect(invalidUntil).toEqual({ success: false, error: 'Invalid until date.' })

      const inverted = await runRaceResultsSync({
        source: RaceResultSource.BACKFILL,
        since: new Date('2025-05-01T00:00:00.000Z'),
        until: new Date('2025-04-30T23:59:59.999Z'),
        skipRevalidate: true,
      })
      expect(inverted).toMatchObject({
        success: false,
        error: expect.stringMatching(/since.*must be on or before until/i),
      })

      expect(prisma.race.findMany).not.toHaveBeenCalled()
      expect(searchSeriesResults).not.toHaveBeenCalled()
    })

    it('caps candidateRaces endTime.lte and Pass 1 sweepEnd at until when until < now', async () => {
      const now = new Date('2026-12-09T00:00:00.000Z')
      const since = new Date('2025-01-01T00:00:00.000Z')
      const until = new Date('2025-06-30T23:59:59.999Z')
      vi.mocked(searchSeriesResults).mockResolvedValue([])

      const res = await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        since,
        until,
        skipRevalidate: true,
      })

      expect(res).toMatchObject({ success: true, skipped: false })
      expect(prisma.race.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            endTime: {
              lte: until,
              gte: since,
            },
          }),
        })
      )
      expect(searchSeriesResults).toHaveBeenCalledWith(
        expect.objectContaining({
          startRangeBegin: since,
          startRangeEnd: until,
        })
      )
    })

    it('clamps until > now down to now for candidateRaces endTime.lte and Pass 1 sweepEnd', async () => {
      const now = new Date('2026-06-20T12:00:00.000Z')
      const since = new Date('2026-06-01T00:00:00.000Z')
      const futureUntil = new Date('2026-12-31T23:59:59.999Z')
      vi.mocked(searchSeriesResults).mockResolvedValue([])

      const res = await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        since,
        until: futureUntil,
        skipRevalidate: true,
      })

      expect(res).toMatchObject({ success: true, skipped: false })
      expect(prisma.race.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            endTime: {
              lte: now,
              gte: since,
            },
          }),
        })
      )
      expect(searchSeriesResults).toHaveBeenCalledWith(
        expect.objectContaining({
          startRangeBegin: since,
          startRangeEnd: now,
        })
      )
    })

    it('skips cleanly with zero iRacing API calls when since > now', async () => {
      const now = new Date('2026-06-20T12:00:00.000Z')
      const futureSince = new Date('2026-07-01T00:00:00.000Z')

      const res = await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        since: futureSince,
        skipRevalidate: true,
      })

      expect(res).toMatchObject({
        success: true,
        skipped: true,
        subsessionsFetched: 0,
      })
      expect(searchSeriesResults).not.toHaveBeenCalled()
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('never downgrades a COMPLETE race to EXHAUSTED when re-scanning with COMPLETE included', async () => {
      const raceStart = new Date('2025-05-01T12:00:00.000Z')
      const raceEnd = new Date('2025-05-01T16:00:00.000Z')
      const now = new Date('2026-06-20T12:00:00.000Z')

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([
        {
          id: 'race-complete-old',
          startTime: raceStart,
          endTime: raceEnd,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: {
            id: 'ev-complete-old',
            name: 'Past Special Event',
            track: 'Sebring International Raceway',
            trackConfig: null,
            seriesId: 444,
            seasonId: 5100,
            durationMins: 240,
            races: [
              {
                id: 'race-complete-old',
                startTime: raceStart,
                registrations: [{ userId: 'user-alice', user: { iracingCustomerId: 1001 } }],
              },
            ],
          },
          registrations: [
            {
              id: 'reg-complete-alice',
              userId: 'user-alice',
              resultOutcome: RegistrationOutcome.DNS,
              user: { iracingCustomerId: 1001 },
              team: null,
            },
          ],
          raceResults: [],
        },
      ] as never)

      vi.mocked(searchSeriesResults).mockResolvedValue([])
      vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([] as never)
      vi.mocked(prisma.raceResult.findMany).mockResolvedValue([] as never)

      const res = await runRaceResultsSync({
        now,
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
        includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.COMPLETE],
        skipRevalidate: true,
      })

      expect(res).toMatchObject({
        success: true,
        racesChecked: 1,
        racesCompleted: 0,
        racesExhausted: 0,
      })
      expect(prisma.race.update).toHaveBeenCalledWith({
        where: { id: 'race-complete-old' },
        data: {
          resultsLastCheckedAt: now,
        },
      })
    })
  })

  describe('isTrophySplitBackfillCandidate & backfillMissingSplitCounts', () => {
    it('identifies podium and inclusive 5-minute-ceiled dentistry trophy candidates accurately', () => {
      // Podiums (even with high incidents or null duration)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 3,
          incidents: 80,
          raceDurationMins: null,
        })
      ).toBe(true)

      // Boundary Dentistry: 24x in 356m (ceils to 360m = 4.00x/hr <= 4.00)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 8,
          incidents: 24,
          raceDurationMins: 356,
        })
      ).toBe(true)

      // Just over Bronze Dentistry: 25x in 360m = 4.17x/hr > 4.00
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 8,
          incidents: 25,
          raceDurationMins: 360,
        })
      ).toBe(false)

      // DNF or DQ never qualifies
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: false,
          isDisqualified: false,
          finishPositionInClass: 1,
          incidents: 0,
          raceDurationMins: 360,
        })
      ).toBe(false)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: true,
          finishPositionInClass: 1,
          incidents: 0,
          raceDurationMins: 360,
        })
      ).toBe(false)
    })

    it('deduplicates subsessions, tracks unavailable subsessions, and isolates fetch errors', async () => {
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          id: 'rr-1',
          subsessionId: 700001,
          eventName: 'Daytona 24h',
          startTime: new Date('2026-01-18T13:00:00Z'),
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 1,
          incidents: 20,
          raceDurationMins: 1440,
        },
        {
          id: 'rr-2',
          subsessionId: 700001,
          eventName: 'Daytona 24h',
          startTime: new Date('2026-01-18T13:00:00Z'),
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 3,
          incidents: 40,
          raceDurationMins: 1440,
        },
        {
          id: 'rr-3',
          subsessionId: 700002,
          eventName: 'Old Purged Race',
          startTime: new Date('2024-05-01T12:00:00Z'),
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 2,
          incidents: 10,
          raceDurationMins: 360,
        },
        {
          id: 'rr-4',
          subsessionId: 700003,
          eventName: 'Transient Error Race',
          startTime: new Date('2026-02-01T12:00:00Z'),
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 2,
          incidents: 8,
          raceDurationMins: 360,
        },
        {
          id: 'rr-5',
          subsessionId: 700004,
          eventName: 'Non-Trophy High Incidents',
          startTime: new Date('2026-02-10T12:00:00Z'),
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 9,
          incidents: 50,
          raceDurationMins: 180,
        },
      ] as never)

      vi.mocked(prisma.raceResult.updateMany).mockResolvedValueOnce({ count: 2 } as never)

      const fetchSubsessionFn = vi.fn(async (subId: number) => {
        if (subId === 700001) return makeSubsession({ subsessionId: subId, splitCount: 40 })
        if (subId === 700002) return null
        if (subId === 700003) throw new Error('503 Service Unavailable')
        return null
      })

      const res = await backfillMissingSplitCounts({
        dryRun: false,
        fetchSubsessionFn,
        skipRevalidate: true,
      })

      expect(res).toMatchObject({
        success: true,
        dryRun: false,
        candidatesChecked: 4,
        subsessionsQueued: 3,
        subsessionsFetched: 2,
        subsessionsUpdated: 1,
        subsessionsUnavailable: 1,
        rowsUpdated: 2,
        errorsCount: 1,
      })
      expect(fetchSubsessionFn).toHaveBeenCalledTimes(3)
      expect(fetchSubsessionFn).not.toHaveBeenCalledWith(700004)
      expect(prisma.raceResult.updateMany).toHaveBeenCalledTimes(1)
      expect(prisma.raceResult.updateMany).toHaveBeenCalledWith({
        where: { subsessionId: 700001, splitCount: null },
        data: { splitCount: 40 },
      })
    })

    it('rejects inverted or invalid since/until bounds and respects features.iracingSync guard', async () => {
      const fetchSubsessionFn = vi.fn()
      const inverted = await backfillMissingSplitCounts({
        since: new Date('2026-05-01T00:00:00Z'),
        until: new Date('2026-04-01T00:00:00Z'),
        fetchSubsessionFn,
      })
      expect(inverted.success).toBe(false)
      expect(inverted.error).toMatch(/since.*must be on or before until/i)

      const invalidSince = await backfillMissingSplitCounts({
        since: new Date('invalid'),
        fetchSubsessionFn,
      })
      expect(invalidSince.success).toBe(false)
      expect(invalidSince.error).toMatch(/Invalid since date/i)

      const invalidUntil = await backfillMissingSplitCounts({
        until: new Date('invalid'),
        fetchSubsessionFn,
      })
      expect(invalidUntil.success).toBe(false)
      expect(invalidUntil.error).toMatch(/Invalid until date/i)

      mockFeatures.iracingSync = false
      try {
        const disabled = await backfillMissingSplitCounts()
        expect(disabled.success).toBe(false)
        expect(disabled.error).toBe('iRacing integration is not enabled')
      } finally {
        mockFeatures.iracingSync = true
      }

      expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
      expect(fetchSubsessionFn).not.toHaveBeenCalled()
    })

    it('forwards since/until bounds, uses groupBy in dryRun, and treats null/non-positive splitCount payloads as unavailable', async () => {
      const since = new Date('2026-01-01T00:00:00Z')
      const until = new Date('2026-06-30T23:59:59.999Z')

      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          subsessionId: 710001,
          eventName: 'Valid Split Race',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 1,
          incidents: 4,
          raceDurationMins: 360,
        },
        {
          subsessionId: 710002,
          eventName: 'Missing Split Metadata Race',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 2,
          incidents: 8,
          raceDurationMins: 360,
        },
        {
          subsessionId: 710003,
          eventName: 'Zero Split Payload Race',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 3,
          incidents: 10,
          raceDurationMins: 360,
        },
      ] as never)

      vi.mocked(prisma.raceResult.groupBy).mockResolvedValueOnce([
        { subsessionId: 710001, _count: { _all: 3 } },
        { subsessionId: 710002, _count: { _all: 1 } },
        { subsessionId: 710003, _count: { _all: 1 } },
      ] as never)

      const fetchSubsessionFn = vi.fn(async (subId: number) => {
        if (subId === 710001) return makeSubsession({ subsessionId: subId, splitCount: 18 })
        if (subId === 710002) return makeSubsession({ subsessionId: subId, splitCount: null })
        if (subId === 710003) return makeSubsession({ subsessionId: subId, splitCount: 0 })
        return null
      })

      const res = await backfillMissingSplitCounts({
        dryRun: true,
        since,
        until,
        fetchSubsessionFn,
        skipRevalidate: true,
      })

      expect(prisma.raceResult.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            splitCount: null,
            countsForParticipation: true,
            isFinished: true,
            isDisqualified: false,
            startTime: { gte: since, lte: until },
          }),
        })
      )
      expect(res).toMatchObject({
        success: true,
        dryRun: true,
        candidatesChecked: 3,
        subsessionsQueued: 3,
        subsessionsFetched: 3,
        subsessionsUpdated: 1,
        subsessionsUnavailable: 2,
        rowsUpdated: 3,
        errorsCount: 0,
      })
      expect(prisma.raceResult.updateMany).not.toHaveBeenCalled()
    })
  })
})
