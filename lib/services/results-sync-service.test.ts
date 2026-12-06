import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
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
    race: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    raceResult: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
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
  REAL_TEAM_WHERE,
  reconcileDriverLinksForUser,
  reconcileUnlinkedDriverLinks,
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
    carsByClass: { 2708: 20 },
    teamEntries: [makeTeamEntry()],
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
    vi.mocked(prisma.race.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.race.update).mockResolvedValue({} as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-blue', iracingTeamId: -330963, name: 'APEX Blue' },
      { id: 'team-red', iracingTeamId: -330964, name: 'APEX Red' },
    ] as never)
    vi.mocked(prisma.team.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-alice', name: 'Alice Planner', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(sendRaceResultNotification).mockResolvedValue(true)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 2708 },
    ] as never)
    vi.mocked(prisma.carClass.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.raceResult.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.raceResult.upsert).mockImplementation((async (args: {
      create: { subsessionId: number; iracingTeamId: number }
    }) => ({
      id: `rr-${args.create.subsessionId}-${args.create.iracingTeamId}`,
      ...args.create,
    })) as never)
    vi.mocked(prisma.raceResultDriver.upsert).mockResolvedValue({} as never)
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

  it('exits fast with 0 iRacing API calls when no tracked races are pending within the 24h lookback', async () => {
    const now = new Date('2026-06-20T19:00:00.000Z')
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
            seriesId: { not: null },
            races: {
              some: {
                registrations: {
                  some: {},
                },
              },
            },
          },
        },
      })
    )
    expect(prisma.team.findMany).not.toHaveBeenCalled()
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('marks expired 24–25h races EXHAUSTED (or COMPLETE if prior results exist) without calling iRacing API', async () => {
    const now = new Date('2026-06-21T18:30:00.000Z') // 24h30m after 2026-06-20T18:00Z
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

    vi.mocked(searchSeriesResults).mockResolvedValue([
      makeSummary({ subsessionId: 80000001 }),
      makeSummary({ subsessionId: 80000002 }),
    ])

    vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
      if (subsessionId === 80000001) {
        return makeSubsession({
          subsessionId: 80000001,
          teamEntries: [
            makeTeamEntry({ iracingTeamId: -330963, teamName: 'APEX Blue' }),
            makeTeamEntry({ iracingTeamId: -999999, teamName: 'Rival Racing' }),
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

    vi.mocked(searchSeriesResults).mockResolvedValue([makeSummary({ subsessionId: 80000010 })])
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
    vi.mocked(searchSeriesResults).mockResolvedValue([
      makeSummary({ subsessionId: 80000055, startTime: '2026-06-20T12:58:00.000Z' }),
    ])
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
    // so race-1300 is absent from candidateRaces but present on race-1200.event.races.
    vi.mocked(prisma.race.findMany).mockResolvedValue([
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

    // Subsession started at 13:00 (inside race-1200's +60m window, but belongs to COMPLETE race-1300)
    vi.mocked(searchSeriesResults).mockResolvedValue([
      makeSummary({ subsessionId: 80000056, startTime: '2026-06-20T13:00:00.000Z' }),
    ])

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

  it('skips solo events where subsession.isTeamEvent is false', async () => {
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

    vi.mocked(searchSeriesResults).mockResolvedValue([makeSummary({ subsessionId: 80000099 })])
    vi.mocked(fetchSubsessionResult).mockResolvedValue(
      makeSubsession({
        subsessionId: 80000099,
        isTeamEvent: false,
        teamEntries: [],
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

    vi.mocked(searchSeriesResults).mockResolvedValue([makeSummary({ subsessionId: 80000077 })])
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

  it('coalesces overlapping runRaceResultsSync calls and releases the lock once completed', async () => {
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
    vi.mocked(searchSeriesResults).mockResolvedValue([makeSummary({ subsessionId: 80000111 })])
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

    it('clears all links for a user when iracingCustomerId is cleared (null)', async () => {
      vi.mocked(prisma.raceResultDriver.updateMany).mockResolvedValueOnce({ count: 2 } as never)

      const res = await reconcileDriverLinksForUser('user-1', null)

      expect(res).toEqual({ linkedCount: 0, unlinkedCount: 2 })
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

    it('sends Discord notification ONLY when source === AUTO_SYNC and created === true', async () => {
      vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockResolvedValueOnce([makeSummary()])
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
      expect(
        vi.mocked(sendRaceResultNotification).mock.calls[0]?.[0]?.trophyRoomUrl
      ).toBeUndefined()
      vi.unstubAllEnvs()
    })

    it('NEVER sends Discord notification when result already existed (created === false)', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockResolvedValueOnce([makeSummary()])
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

    it('NEVER sends Discord notification during BACKFILL or dryRun', async () => {
      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockResolvedValueOnce([makeSummary()])
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(makeSubsession())

      const backfillResult = await runRaceResultsSync({
        now: new Date('2026-06-20T18:30:00.000Z'),
        source: RaceResultSource.BACKFILL,
        lookbackHours: null,
      })
      expect(backfillResult.success).toBe(true)
      expect(sendRaceResultNotification).not.toHaveBeenCalled()

      vi.mocked(prisma.race.findMany).mockResolvedValueOnce([makePendingRace()] as never)
      vi.mocked(searchSeriesResults).mockResolvedValueOnce([makeSummary()])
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
      vi.mocked(searchSeriesResults).mockResolvedValueOnce([makeSummary()])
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
})
