/**
 * Real PostgreSQL integration tests for race results upsert idempotency,
 * two-pass results discovery, participation qualification, registration outcomes,
 * 4h SyncLog sweep gating, and retroactive driver link reconciliation (#341, #406).
 *
 * Run against isolated test DB:
 *   DATABASE_URL_TEST="postgresql://postgres:password@127.0.0.1:5433/test_results_sync" npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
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
import { sendRaceResultNotification } from '@/lib/discord'
import {
  backfillMissingSplitCounts,
  reconcileDriverLinksForUser,
  reconcileExistingRaceResultsAndOutcomes,
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
  runRaceResultsSync,
  upsertRaceResultFromSubsession,
} from '@/lib/services/results-sync-service'
import { createTestPrisma, truncateAll } from '@/lib/test-db'

vi.mock('@/lib/config', () => ({
  features: {
    iracingSync: true,
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/iracing', () => ({
  searchSeriesResults: vi.fn(),
  fetchSubsessionResult: vi.fn(),
}))

vi.mock('@/lib/discord', () => ({
  sendRaceResultNotification: vi.fn().mockResolvedValue(true),
}))

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
})

beforeEach(async () => {
  vi.clearAllMocks()
  await truncateAll(testPrisma)
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

function makeSubsession(overrides: Partial<IRacingSubsessionResult> = {}): IRacingSubsessionResult {
  return {
    subsessionId: 88123456,
    sessionId: 991000,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Endurance Series',
    sessionName: 'Watkins Glen 6h',
    seasonName: '2026 Season 3',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    startTime: '2026-06-20T12:00:00.000Z',
    endTime: '2026-06-20T18:05:00.000Z',
    officialSession: true,
    isTeamEvent: true,
    eventStrengthOfField: 2650,
    eventLapsComplete: 214,
    raceDurationMins: 365,
    carsOverall: 50,
    splitCount: 10,
    carsByClass: { 2708: 22 },
    teamEntries: [],
    soloEntries: [],
    ...overrides,
  }
}

function makeSummary(
  overrides: Partial<IRacingSeriesResultSummary> = {}
): IRacingSeriesResultSummary {
  return {
    subsessionId: 88123456,
    sessionId: 991000,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Endurance Series',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    startTime: '2026-06-20T12:00:00.000Z',
    endTime: '2026-06-20T18:05:00.000Z',
    eventStrengthOfField: 2650,
    officialSession: true,
    driverChanges: true,
    eventType: 5,
    raceWeekNum: 1,
    numDrivers: 100,
    eventLapsComplete: 214,
    ...overrides,
  }
}

function makeTeamEntry(overrides: Partial<IRacingTeamResultEntry> = {}): IRacingTeamResultEntry {
  return {
    iracingTeamId: -330963,
    teamName: 'APEX Endurance Blue',
    carClassId: 2708,
    carClassName: 'GT3 Class',
    carClassShortName: 'GT3',
    carId: 132,
    carName: 'BMW M4 GT3',
    finishPosition: 3,
    finishPositionInClass: 1,
    carsInClass: 22,
    carsOverall: 50,
    lapsComplete: 214,
    incidents: 6,
    reasonOut: 'Running',
    reasonOutId: 0,
    isDisqualified: false,
    isFinished: true,
    driverResults: [
      { custId: 100101, displayName: 'Alice Linked', lapsComplete: 110, incidents: 2 },
      { custId: 100102, displayName: 'Bob ZeroLap Registered', lapsComplete: 0, incidents: 0 },
      { custId: 100103, displayName: 'Charlie FutureUser', lapsComplete: 104, incidents: 4 },
    ],
    ...overrides,
  }
}

describe('results-sync-service real PostgreSQL integration (#341, #406)', () => {
  it('upserts RaceResult and all RaceResultDrivers (including 0-lap drivers) idempotently with accurate created flag', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const team = await testPrisma.team.create({
      data: { name: 'APEX Endurance Blue', iracingTeamId: -330963 },
    })
    const event = await testPrisma.event.create({
      data: {
        name: 'Watkins Glen 6 Hour',
        track: 'Watkins Glen International',
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
        durationMins: 360,
        seriesId: 444,
        seasonId: 5100,
        customCarClasses: [],
      },
    })
    const race = await testPrisma.race.create({
      data: {
        eventId: event.id,
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
      },
    })
    const alice = await testPrisma.user.create({
      data: { email: 'alice@example.com', name: 'Alice', iracingCustomerId: 100101 },
    })

    const subsession = makeSubsession()
    const teamEntry = makeTeamEntry()

    // First insert -> created: true
    const first = await upsertRaceResultFromSubsession({
      subsession,
      teamEntry,
      race: { id: race.id },
      event: { id: event.id, name: event.name, durationMins: event.durationMins },
      source: RaceResultSource.AUTO_SYNC,
      db: testPrisma,
    })

    expect(first.created).toBe(true)
    expect(first.driversCount).toBe(3)
    expect(first.raceResult.iracingTeamId).toBe(-330963)
    expect(first.raceResult.teamId).toBe(team.id)
    expect(first.raceResult.carClassId).toBe(carClass.id)
    expect(first.raceResult.raceDurationMins).toBe(360) // prefers Event.durationMins over derived 365
    expect(first.raceResult.eventName).toBe('Watkins Glen 6 Hour')
    expect(first.raceResult.countsForParticipation).toBe(true)
    expect(first.raceResult.qualificationReason).toBe(ParticipationQualification.QUALIFIED)

    const persistedDrivers = await testPrisma.raceResultDriver.findMany({
      where: { raceResultId: first.raceResult.id },
      orderBy: { custId: 'asc' },
    })
    expect(persistedDrivers).toHaveLength(3)
    expect(
      persistedDrivers.map((d) => ({ custId: d.custId, userId: d.userId, laps: d.lapsComplete }))
    ).toEqual([
      { custId: 100101, userId: alice.id, laps: 110 },
      { custId: 100102, userId: null, laps: 0 },
      { custId: 100103, userId: null, laps: 104 },
    ])

    // Second idempotent re-upsert with updated incidents -> created: false, zero duplicates
    const second = await upsertRaceResultFromSubsession({
      subsession,
      teamEntry: makeTeamEntry({ incidents: 8 }),
      race: { id: race.id },
      event: { id: event.id, name: event.name, durationMins: event.durationMins },
      source: RaceResultSource.BACKFILL,
      db: testPrisma,
    })

    expect(second.created).toBe(false)
    expect(second.raceResult.id).toBe(first.raceResult.id)
    expect(second.raceResult.incidents).toBe(8)
    // Original AUTO_SYNC source preserved on re-upsert
    expect(second.raceResult.source).toBe(RaceResultSource.AUTO_SYNC)

    const totalResults = await testPrisma.raceResult.count()
    const totalDrivers = await testPrisma.raceResultDriver.count()
    expect(totalResults).toBe(1)
    expect(totalDrivers).toBe(3)
  })

  it('reconcileDriverLinksForUser retroactively links, swaps, clears RaceResultDriver links, and updates qualification & finalized outcomes in PostgreSQL', async () => {
    // 1. Store an INSUFFICIENT_SRG_DRIVERS RaceResult on a finalized race where Alice (User) + Charlie (unlinked guest) raced
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const alice = await testPrisma.user.create({
      data: { email: 'alice@example.com', name: 'Alice', iracingCustomerId: 100101 },
    })
    const event = await testPrisma.event.create({
      data: {
        name: 'Spa 6h',
        track: 'Circuit de Spa-Francorchamps',
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
        customCarClasses: [],
      },
    })
    const race = await testPrisma.race.create({
      data: {
        eventId: event.id,
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    const regAlice = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: race.id,
        carClassId: carClass.id,
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
    })

    const firstResult = await upsertRaceResultFromSubsession({
      subsession: makeSubsession({ subsessionId: 88200001 }),
      teamEntry: makeTeamEntry({
        driverResults: [
          { custId: 100101, displayName: 'Alice Linked', lapsComplete: 110, incidents: 2 },
          { custId: 100103, displayName: 'Charlie FutureUser', lapsComplete: 104, incidents: 4 },
        ],
      }),
      race: { id: race.id },
      event: { id: event.id, name: event.name, durationMins: 360 },
      team: null,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      source: RaceResultSource.BACKFILL,
      db: testPrisma,
    })

    expect(firstResult.raceResult.countsForParticipation).toBe(false)
    expect(firstResult.raceResult.qualificationReason).toBe(
      ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
    )

    // Charlie joins later and sets iracingCustomerId = 100103 -> flips result to QUALIFIED & Alice's outcome to VERIFIED!
    const charlie = await testPrisma.user.create({
      data: { email: 'charlie@example.com', name: 'Charlie', iracingCustomerId: 100103 },
    })

    const linked = await reconcileDriverLinksForUser(charlie.id, 100103, testPrisma)
    expect(linked).toEqual({ linkedCount: 1, unlinkedCount: 0 })

    const refreshedResult = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: firstResult.raceResult.id },
    })
    expect(refreshedResult.countsForParticipation).toBe(true)
    expect(refreshedResult.qualificationReason).toBe(ParticipationQualification.QUALIFIED)

    const refreshedRegAlice = await testPrisma.registration.findUniqueOrThrow({
      where: { id: regAlice.id },
    })
    expect(refreshedRegAlice.resultOutcome).toBe(RegistrationOutcome.VERIFIED)

    // Charlie clears their Customer ID -> userId becomes null (note: User still has iracingCustomerId=100103 unless cleared on User first)
    await testPrisma.user.update({
      where: { id: charlie.id },
      data: { iracingCustomerId: null },
    })
    const cleared = await reconcileDriverLinksForUser(charlie.id, null, testPrisma)
    expect(cleared).toEqual({ linkedCount: 0, unlinkedCount: 1 })

    const downgradedResult = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: firstResult.raceResult.id },
    })
    expect(downgradedResult.countsForParticipation).toBe(false)
    expect(downgradedResult.qualificationReason).toBe(
      ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
    )

    const downgradedRegAlice = await testPrisma.registration.findUniqueOrThrow({
      where: { id: regAlice.id },
    })
    expect(downgradedRegAlice.resultOutcome).toBe(RegistrationOutcome.NO_SRG_TEAMMATE)

    // Bulk reconciliation re-links Charlie when iracingCustomerId is restored
    await testPrisma.user.update({
      where: { id: charlie.id },
      data: { iracingCustomerId: 100103 },
    })
    const bulkRes = await reconcileUnlinkedDriverLinks(
      [{ id: charlie.id, iracingCustomerId: 100103 }],
      testPrisma
    )
    expect(bulkRes).toEqual({ linkedCount: 1 })

    // Re-running bulk reconciliation is a 0-write no-op
    const bulkNoop = await reconcileUnlinkedDriverLinks(
      [{ id: charlie.id, iracingCustomerId: 100103 }],
      testPrisma
    )
    expect(bulkNoop).toEqual({ linkedCount: 0 })
  })

  it('executes full two-pass discovery against PostgreSQL covering manual events, solo/insufficient/spontaneous results, all 4 active RegistrationOutcomes, and 4h SyncLog throttling (#406, #445)', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const tmAlice = await testPrisma.teamMember.create({
      data: { custId: 2001, displayName: 'Alice' },
    })
    const tmBob = await testPrisma.teamMember.create({
      data: { custId: 2002, displayName: 'Bob' },
    })

    // Official SRG team (negative ID) + Manual placeholder team (must be ignored by REAL_TEAM_WHERE)
    const officialTeam = await testPrisma.team.create({
      data: {
        name: 'SRG Blue',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
        teamMembers: { connect: [{ id: tmAlice.id }, { id: tmBob.id }] },
      },
    })
    await testPrisma.team.create({
      data: {
        name: 'Manual Reserve Squad',
        iracingTeamId: -1,
        isManualPlaceholder: true,
      },
    })

    const [alice, bob, charlie, dana, evan] = await Promise.all([
      testPrisma.user.create({
        data: { email: 'alice2@example.com', name: 'Alice', iracingCustomerId: 2001 },
      }),
      testPrisma.user.create({
        data: { email: 'bob2@example.com', name: 'Bob', iracingCustomerId: 2002 },
      }),
      testPrisma.user.create({
        data: { email: 'charlie2@example.com', name: 'Charlie', iracingCustomerId: 2003 },
      }),
      testPrisma.user.create({
        data: { email: 'dana2@example.com', name: 'Dana', iracingCustomerId: 2004 },
      }),
      testPrisma.user.create({
        data: { email: 'evan2@example.com', name: 'Evan', iracingCustomerId: 2005 },
      }),
    ])

    // Event 1: Synced event (Alice+Bob -> VERIFIED, Charlie -> SOLO_RACE, Dana -> NO_SRG_TEAMMATE, Evan -> DNS)
    const syncedStart = new Date('2026-06-20T12:00:00Z')
    const syncedEnd = new Date('2026-06-20T18:00:00Z')
    const syncedEvent = await testPrisma.event.create({
      data: {
        name: 'Watkins Glen 6h',
        track: 'Watkins Glen International',
        seriesId: 444,
        seasonId: 5100,
        durationMins: 360,
        startTime: syncedStart,
        endTime: syncedEnd,
        customCarClasses: [],
      },
    })
    const syncedRace = await testPrisma.race.create({
      data: {
        eventId: syncedEvent.id,
        startTime: syncedStart,
        endTime: syncedEnd,
      },
    })
    const [regAlice, regBob, regCharlie, regDana, regEvan] = await Promise.all([
      testPrisma.registration.create({
        data: {
          userId: alice.id,
          raceId: syncedRace.id,
          carClassId: carClass.id,
          teamId: officialTeam.id,
        },
      }),
      testPrisma.registration.create({
        data: {
          userId: bob.id,
          raceId: syncedRace.id,
          carClassId: carClass.id,
          teamId: officialTeam.id,
        },
      }),
      testPrisma.registration.create({
        data: { userId: charlie.id, raceId: syncedRace.id, carClassId: carClass.id },
      }),
      testPrisma.registration.create({
        data: { userId: dana.id, raceId: syncedRace.id, carClassId: carClass.id },
      }),
      testPrisma.registration.create({
        data: { userId: evan.id, raceId: syncedRace.id, carClassId: carClass.id },
      }),
    ])

    // Event 2: Manual event (seriesId: null) with ONLY 1 distinct user who didn't race -> DNS (collapsed from NO_TEAM_FORMED in #445)
    const lonelyStart = new Date('2026-06-20T10:00:00Z')
    const lonelyEnd = new Date('2026-06-20T14:00:00Z')
    const lonelyEvent = await testPrisma.event.create({
      data: {
        name: 'Manual Spa Club Race',
        track: 'Spa',
        seriesId: null,
        durationMins: 240,
        startTime: lonelyStart,
        endTime: lonelyEnd,
        customCarClasses: [],
      },
    })
    const lonelyRace = await testPrisma.race.create({
      data: {
        eventId: lonelyEvent.id,
        startTime: lonelyStart,
        endTime: lonelyEnd,
      },
    })
    const regLonely = await testPrisma.registration.create({
      data: { userId: evan.id, raceId: lonelyRace.id, carClassId: carClass.id },
    })

    // Mock iRacing API:
    // - teamId (-330963): returns syncedEvent (88500001) + spontaneous unregistered event (88500004)
    // - custId 2003 (Charlie): returns solo race (88500002)
    // - custId 2004 (Dana): returns ad-hoc team race with outsider 999999 (88500003)
    // - custId 2005 (Evan): returns unrelated 20m sprint at Spa (must be blocked by manual duration guard!)
    vi.mocked(searchSeriesResults).mockImplementation(async ({ teamId, custId }) => {
      if (teamId === -330963) {
        return [
          makeSummary({
            subsessionId: 88500001,
            seriesId: 444,
            seasonId: 5100,
            startTime: '2026-06-20T12:00:00.000Z',
          }),
          makeSummary({
            subsessionId: 88500004,
            seriesId: 777,
            seasonId: 5900,
            seriesName: 'Spontaneous GT3 Endurance',
            trackName: 'Monza',
            startTime: '2026-06-20T15:00:00.000Z',
          }),
        ]
      }
      if (custId === 2003) {
        return [
          makeSummary({
            subsessionId: 88500002,
            seriesId: 444,
            seasonId: 5100,
            startTime: '2026-06-20T12:05:00.000Z',
            driverChanges: false,
          }),
        ]
      }
      if (custId === 2004) {
        return [
          makeSummary({
            subsessionId: 88500003,
            seriesId: 444,
            seasonId: 5100,
            startTime: '2026-06-20T12:10:00.000Z',
          }),
        ]
      }
      if (custId === 2005) {
        return [
          makeSummary({
            subsessionId: 88500005,
            seriesId: 101,
            trackName: 'Circuit de Spa-Francorchamps',
            startTime: '2026-06-20T10:05:00.000Z',
            driverChanges: false,
          }),
        ]
      }
      return []
    })

    vi.mocked(fetchSubsessionResult).mockImplementation(async (subsessionId) => {
      if (subsessionId === 88500001) {
        return makeSubsession({
          subsessionId: 88500001,
          seriesId: 444,
          seasonId: 5100,
          startTime: '2026-06-20T12:00:00.000Z',
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -330963,
              teamName: 'SRG Blue',
              driverResults: [
                { custId: 2001, displayName: 'Alice', lapsComplete: 100, incidents: 2 },
                { custId: 2002, displayName: 'Bob', lapsComplete: 100, incidents: 4 },
              ],
            }),
          ],
        })
      }
      if (subsessionId === 88500002) {
        return makeSubsession({
          subsessionId: 88500002,
          seriesId: 444,
          seasonId: 5100,
          startTime: '2026-06-20T12:05:00.000Z',
          isTeamEvent: false,
          teamEntries: [],
          soloEntries: [
            makeTeamEntry({
              iracingTeamId: 2003,
              teamName: 'Charlie',
              driverResults: [
                { custId: 2003, displayName: 'Charlie', lapsComplete: 150, incidents: 6 },
              ],
            }),
          ],
        })
      }
      if (subsessionId === 88500003) {
        return makeSubsession({
          subsessionId: 88500003,
          seriesId: 444,
          seasonId: 5100,
          startTime: '2026-06-20T12:10:00.000Z',
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -888111,
              teamName: 'Ad-Hoc Squad',
              driverResults: [
                { custId: 2004, displayName: 'Dana', lapsComplete: 90, incidents: 2 },
                { custId: 999999, displayName: 'Outsider', lapsComplete: 90, incidents: 4 },
              ],
            }),
          ],
        })
      }
      if (subsessionId === 88500004) {
        return makeSubsession({
          subsessionId: 88500004,
          seriesId: 777,
          seasonId: 5900,
          sessionName: 'Spontaneous GT3 Endurance',
          trackName: 'Monza',
          startTime: '2026-06-20T15:00:00.000Z',
          teamEntries: [
            makeTeamEntry({
              iracingTeamId: -330963,
              teamName: 'SRG Blue',
              driverResults: [
                { custId: 2001, displayName: 'Alice', lapsComplete: 80, incidents: 2 },
                { custId: 2002, displayName: 'Bob', lapsComplete: 80, incidents: 2 },
              ],
            }),
          ],
        })
      }
      if (subsessionId === 88500005) {
        return makeSubsession({
          subsessionId: 88500005,
          seriesId: 101,
          trackName: 'Circuit de Spa-Francorchamps',
          startTime: '2026-06-20T10:05:00.000Z',
          raceDurationMins: 20, // Daily sprint -> blocked by manual guard!
          isTeamEvent: false,
          teamEntries: [],
          soloEntries: [
            makeTeamEntry({
              iracingTeamId: 2005,
              teamName: 'Evan',
              driverResults: [{ custId: 2005, displayName: 'Evan', lapsComplete: 8, incidents: 1 }],
            }),
          ],
        })
      }
      return null
    })

    // First sync at T = 2026-06-21T14:30:00Z:
    // - syncedRace ended 20h30m ago (> 90m grace -> COMPLETE)
    // - lonelyRace ended 24h30m ago (wait: 24h30m is in 24–25h expired window! Let's run at 2026-06-21T14:00:00Z -> lonelyRace is 24h00m old, in active window and hits exhaustCutoffMs -> EXHAUSTED!)
    const now = new Date('2026-06-21T14:00:00.000Z')
    const syncRes = await runRaceResultsSync({ now, db: testPrisma })

    expect(syncRes).toMatchObject({
      success: true,
      skipped: false,
      resultsCreated: 4, // 88500001, 88500002, 88500003, 88500004 (88500005 sprint rejected!)
      racesCompleted: 1, // syncedRace
      racesExhausted: 1, // lonelyRace
    })

    // Confirm all 4 RaceResults in PostgreSQL
    const allResults = await testPrisma.raceResult.findMany({
      orderBy: { subsessionId: 'asc' },
    })
    expect(
      allResults.map((r) => ({
        subsessionId: r.subsessionId,
        iracingTeamId: r.iracingTeamId,
        eventId: r.eventId,
        raceId: r.raceId,
        teamId: r.teamId,
        countsForParticipation: r.countsForParticipation,
        qualificationReason: r.qualificationReason,
      }))
    ).toEqual([
      {
        subsessionId: 88500001,
        iracingTeamId: -330963,
        eventId: syncedEvent.id,
        raceId: syncedRace.id,
        teamId: officialTeam.id,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
      },
      {
        subsessionId: 88500002,
        iracingTeamId: 2003,
        eventId: syncedEvent.id,
        raceId: syncedRace.id,
        teamId: null,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      },
      {
        subsessionId: 88500003,
        iracingTeamId: -888111,
        eventId: syncedEvent.id,
        raceId: syncedRace.id,
        teamId: null,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      },
      {
        subsessionId: 88500004,
        iracingTeamId: -330963,
        eventId: null,
        raceId: null,
        teamId: officialTeam.id,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
      },
    ])

    // Discord notifications sent ONLY for the 2 QUALIFIED results (not SOLO_ENTRY or INSUFFICIENT_SRG_DRIVERS)
    expect(sendRaceResultNotification).toHaveBeenCalledTimes(2)

    // Verify all 4 active RegistrationOutcome variants persisted in PostgreSQL (single-signup exhausted event -> DNS, #445)
    const [rAlice, rBob, rCharlie, rDana, rEvan, rLonely] = await Promise.all([
      testPrisma.registration.findUniqueOrThrow({ where: { id: regAlice.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regBob.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regCharlie.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regDana.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regEvan.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regLonely.id } }),
    ])
    expect(rAlice.resultOutcome).toBe(RegistrationOutcome.VERIFIED)
    expect(rBob.resultOutcome).toBe(RegistrationOutcome.VERIFIED)
    expect(rCharlie.resultOutcome).toBe(RegistrationOutcome.SOLO_RACE)
    expect(rDana.resultOutcome).toBe(RegistrationOutcome.NO_SRG_TEAMMATE)
    expect(rEvan.resultOutcome).toBe(RegistrationOutcome.DNS)
    expect(rLonely.resultOutcome).toBe(RegistrationOutcome.DNS)

    // SyncLog recorded RESULTS_SWEEP
    const sweepLogs = await testPrisma.syncLog.findMany({
      where: { source: SyncSource.RESULTS_SWEEP, status: SyncStatus.SUCCESS },
    })
    expect(sweepLogs).toHaveLength(1)

    // Subsequent cron tick 30 minutes later with 0 pending races exits fast with 0 API calls
    vi.mocked(searchSeriesResults).mockClear()
    vi.mocked(fetchSubsessionResult).mockClear()

    const fastTick = await runRaceResultsSync({
      now: new Date(now.getTime() + 30 * 60 * 1000),
      db: testPrisma,
    })
    expect(fastTick).toMatchObject({ success: true, skipped: true, subsessionsFetched: 0 })
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()

    // Cron tick >= 4 hours later runs periodic team_id catch-all sweep (1 search for officialTeam, 0 for manual placeholder!)
    const catchAllTick = await runRaceResultsSync({
      now: new Date(now.getTime() + 4 * 60 * 60 * 1000),
      db: testPrisma,
    })
    expect(catchAllTick).toMatchObject({ success: true, skipped: false, subsessionsFetched: 0 })
    expect(searchSeriesResults).toHaveBeenCalledTimes(1)
    expect(searchSeriesResults).toHaveBeenCalledWith(expect.objectContaining({ teamId: -330963 }))
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
  })

  it('retroactively upgrades INSUFFICIENT_SRG_DRIVERS to QUALIFIED and updates finalized Registration.resultOutcome when a non-User TeamMember joins an official SRG team (zero writes when unchanged)', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const officialTeam = await testPrisma.team.create({
      data: {
        name: 'SRG Official Endurance',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
      },
    })
    const manualPlaceholderTeam = await testPrisma.team.create({
      data: {
        name: 'Manual Placeholder Squad',
        iracingTeamId: -1,
        isManualPlaceholder: true,
      },
    })

    const alice = await testPrisma.user.create({
      data: { email: 'alice-pathb@example.com', name: 'Alice', iracingCustomerId: 100101 },
    })
    const bob = await testPrisma.user.create({
      data: { email: 'bob-pathb@example.com', name: 'Bob', iracingCustomerId: 100102 },
    })

    const event = await testPrisma.event.create({
      data: {
        name: 'Daytona 24h',
        track: 'Daytona International Speedway',
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
        customCarClasses: [],
      },
    })
    const race = await testPrisma.race.create({
      data: {
        eventId: event.id,
        startTime: new Date('2026-06-20T12:00:00Z'),
        endTime: new Date('2026-06-20T18:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })

    const [regAlice, regBob] = await Promise.all([
      testPrisma.registration.create({
        data: {
          userId: alice.id,
          raceId: race.id,
          carClassId: carClass.id,
          teamId: officialTeam.id,
          resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
        },
      }),
      testPrisma.registration.create({
        data: {
          userId: bob.id,
          raceId: race.id,
          carClassId: carClass.id,
          teamId: officialTeam.id,
          resultOutcome: RegistrationOutcome.DNS,
        },
      }),
    ])

    // Stored result: Alice (100101) + Dave (900909, NO planner User) -> INSUFFICIENT_SRG_DRIVERS
    const stored = await upsertRaceResultFromSubsession({
      subsession: makeSubsession({ subsessionId: 88900001 }),
      teamEntry: makeTeamEntry({
        iracingTeamId: -330963,
        driverResults: [
          { custId: 100101, displayName: 'Alice', lapsComplete: 120, incidents: 2 },
          { custId: 900909, displayName: 'Dave NoPlannerUser', lapsComplete: 110, incidents: 3 },
        ],
      }),
      race: { id: race.id },
      event: { id: event.id, name: event.name, durationMins: 360 },
      team: { id: officialTeam.id },
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      source: RaceResultSource.AUTO_SYNC,
      db: testPrisma,
    })

    // Connecting Dave ONLY to a manual placeholder team must NOT qualify
    const tmDave = await testPrisma.teamMember.create({
      data: {
        custId: 900909,
        displayName: 'Dave NoPlannerUser',
        teams: { connect: [{ id: manualPlaceholderTeam.id }] },
      },
    })
    const initialUpdatedAt = stored.raceResult.updatedAt.getTime()
    await new Promise((resolve) => setTimeout(resolve, 25))

    const placeholderAttempt = await reconcileInsufficientQualificationResults(testPrisma)
    expect(placeholderAttempt).toEqual({ upgradedCount: 0 })

    const afterPlaceholder = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: stored.raceResult.id },
    })
    expect(afterPlaceholder.countsForParticipation).toBe(false)
    expect(afterPlaceholder.qualificationReason).toBe(
      ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
    )
    expect(afterPlaceholder.updatedAt.getTime()).toBe(initialUpdatedAt)

    // Dave (still with NO planner User account!) joins/rejoins the official SRG team
    await testPrisma.team.update({
      where: { id: officialTeam.id },
      data: { teamMembers: { connect: [{ id: tmDave.id }] } },
    })

    // Both reconcileUnlinkedDriverLinks (with empty users list) and reconcileInsufficientQualificationResults
    // handle this cleanly with zero iRacing API calls!
    const upgradedViaBulk = await reconcileUnlinkedDriverLinks([], testPrisma)
    expect(upgradedViaBulk).toEqual({ linkedCount: 0 })

    const upgradedResult = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: stored.raceResult.id },
      include: { drivers: { orderBy: { custId: 'asc' } } },
    })
    expect(upgradedResult.countsForParticipation).toBe(true)
    expect(upgradedResult.qualificationReason).toBe(ParticipationQualification.QUALIFIED)
    // Dave still has no planner User account -> userId stays null
    expect(upgradedResult.drivers.find((d) => d.custId === 900909)?.userId).toBeNull()

    const [aliceAfter, bobAfter] = await Promise.all([
      testPrisma.registration.findUniqueOrThrow({ where: { id: regAlice.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regBob.id } }),
    ])
    expect(aliceAfter.resultOutcome).toBe(RegistrationOutcome.VERIFIED)
    expect(bobAfter.resultOutcome).toBe(RegistrationOutcome.DNS)

    // Subsequent call performs zero writes (updatedAt unchanged)
    const postUpgradeResultTs = upgradedResult.updatedAt.getTime()
    const postUpgradeAliceRegTs = aliceAfter.updatedAt.getTime()
    await new Promise((resolve) => setTimeout(resolve, 25))

    const noopRes = await reconcileInsufficientQualificationResults(testPrisma)
    expect(noopRes).toEqual({ upgradedCount: 0 })

    const [rrCheck, regCheck] = await Promise.all([
      testPrisma.raceResult.findUniqueOrThrow({ where: { id: stored.raceResult.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regAlice.id } }),
    ])
    expect(rrCheck.updatedAt.getTime()).toBe(postUpgradeResultTs)
    expect(regCheck.updatedAt.getTime()).toBe(postUpgradeAliceRegTs)
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
  })

  it('reconcileExistingRaceResultsAndOutcomes supports zero-API dryRun preview and atomically repairs links, qualification (upgrades + downgrades), and legacy null Registration outcomes', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const officialTeam = await testPrisma.team.create({
      data: {
        name: 'SRG Endurance Official',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
      },
    })

    const alice = await testPrisma.user.create({
      data: { email: 'alice-reconcile@example.com', name: 'Alice', iracingCustomerId: 100201 },
    })
    const bob = await testPrisma.user.create({
      data: { email: 'bob-reconcile@example.com', name: 'Bob', iracingCustomerId: 100202 },
    })
    const charlie = await testPrisma.user.create({
      data: { email: 'charlie-reconcile@example.com', name: 'Charlie', iracingCustomerId: 100203 },
    })
    const carol = await testPrisma.user.create({
      data: { email: 'carol-reconcile@example.com', name: 'Carol', iracingCustomerId: 100204 },
    })

    // 1. Legacy event defaulted to QUALIFIED on deploy even though only 1 SRG driver + guest drove
    const downgradeEvent = await testPrisma.event.create({
      data: {
        name: 'Legacy Imported 4h',
        track: 'Sebring International Raceway',
        startTime: new Date('2026-04-10T12:00:00Z'),
        endTime: new Date('2026-04-10T16:00:00Z'),
        customCarClasses: [],
      },
    })
    const downgradeRace = await testPrisma.race.create({
      data: {
        eventId: downgradeEvent.id,
        startTime: new Date('2026-04-10T12:00:00Z'),
        endTime: new Date('2026-04-10T16:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    const regCarolLegacy = await testPrisma.registration.create({
      data: {
        userId: carol.id,
        raceId: downgradeRace.id,
        carClassId: carClass.id,
        teamId: officialTeam.id,
        resultOutcome: null,
      },
    })
    const regBobDns = await testPrisma.registration.create({
      data: {
        userId: bob.id,
        raceId: downgradeRace.id,
        carClassId: carClass.id,
        teamId: officialTeam.id,
        resultOutcome: null,
      },
    })

    // Legacy QUALIFIED row that actually had only Carol + 1 non-SRG guest
    const rrShouldDowngrade = await testPrisma.raceResult.create({
      data: {
        subsessionId: 89100001,
        iracingTeamId: -330963,
        raceId: downgradeRace.id,
        eventId: downgradeEvent.id,
        teamId: officialTeam.id,
        carClassId: carClass.id,
        eventName: 'Legacy Imported 4h',
        seriesName: 'Special Events',
        trackName: 'Sebring International Raceway',
        carClassName: 'GT3',
        teamName: 'SRG Endurance Official',
        startTime: new Date('2026-04-10T12:00:00Z'),
        finishPosition: 8,
        finishPositionInClass: 4,
        carsInClass: 15,
        carsOverall: 30,
        strengthOfField: 2100,
        lapsComplete: 100,
        incidents: 6,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [
            // Deliberately leave userId null on Carol's RaceResultDriver to test Step A unlinked catch-up
            { custId: 100204, userId: null, displayName: 'Carol' },
            { custId: 888999, userId: null, displayName: 'Non-SRG Guest' },
          ],
        },
      },
    })

    // 2. Previously insufficient team event that now has Alice + Bob (2 SRG drivers -> should upgrade)
    const upgradeEvent = await testPrisma.event.create({
      data: {
        name: 'Spa 6h Upgrade',
        track: 'Circuit de Spa-Francorchamps',
        startTime: new Date('2026-05-01T12:00:00Z'),
        endTime: new Date('2026-05-01T18:00:00Z'),
        customCarClasses: [],
      },
    })
    const upgradeRace = await testPrisma.race.create({
      data: {
        eventId: upgradeEvent.id,
        startTime: new Date('2026-05-01T12:00:00Z'),
        endTime: new Date('2026-05-01T18:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    const regAliceUpgrade = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: upgradeRace.id,
        carClassId: carClass.id,
        teamId: officialTeam.id,
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
    })
    const rrShouldUpgrade = await testPrisma.raceResult.create({
      data: {
        subsessionId: 89100002,
        iracingTeamId: -330963,
        raceId: upgradeRace.id,
        eventId: upgradeEvent.id,
        teamId: officialTeam.id,
        carClassId: carClass.id,
        eventName: 'Spa 6h Upgrade',
        seriesName: 'Special Events',
        trackName: 'Circuit de Spa-Francorchamps',
        carClassName: 'GT3',
        teamName: 'SRG Endurance Official',
        startTime: new Date('2026-05-01T12:00:00Z'),
        finishPosition: 2,
        finishPositionInClass: 2,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 140,
        incidents: 8,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        drivers: {
          create: [
            { custId: 100201, userId: alice.id, displayName: 'Alice' },
            { custId: 100202, userId: bob.id, displayName: 'Bob' },
          ],
        },
      },
    })

    // 3. Single-signup exhausted event with legacy NO_TEAM_FORMED resultOutcome (must reconcile to DNS per #445)
    const noTeamEvent = await testPrisma.event.create({
      data: {
        name: 'Brands Lonely Event',
        track: 'Brands Hatch',
        startTime: new Date('2026-05-15T12:00:00Z'),
        endTime: new Date('2026-05-15T14:00:00Z'),
        customCarClasses: [],
      },
    })
    const noTeamRace = await testPrisma.race.create({
      data: {
        eventId: noTeamEvent.id,
        startTime: new Date('2026-05-15T12:00:00Z'),
        endTime: new Date('2026-05-15T14:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      },
    })
    const regCharlieNoTeam = await testPrisma.registration.create({
      data: {
        userId: charlie.id,
        raceId: noTeamRace.id,
        carClassId: carClass.id,
        teamId: null,
        resultOutcome: RegistrationOutcome.NO_TEAM_FORMED,
      },
    })

    // 4. 1-driver entry in a team-enabled series stored as INSUFFICIENT_SRG_DRIVERS -> must reclassify to SOLO_ENTRY / SOLO_RACE
    const pecSoloEvent = await testPrisma.event.create({
      data: {
        name: 'Production Endurance Challenge',
        track: 'Oulton Park Circuit',
        startTime: new Date('2026-05-18T12:00:00Z'),
        endTime: new Date('2026-05-18T14:00:00Z'),
        customCarClasses: [],
      },
    })
    const pecSoloRace = await testPrisma.race.create({
      data: {
        eventId: pecSoloEvent.id,
        startTime: new Date('2026-05-18T12:00:00Z'),
        endTime: new Date('2026-05-18T14:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      },
    })
    const regBobPecSolo = await testPrisma.registration.create({
      data: {
        userId: bob.id,
        raceId: pecSoloRace.id,
        carClassId: carClass.id,
        teamId: null,
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
    })
    const rrPecSoloReclassify = await testPrisma.raceResult.create({
      data: {
        subsessionId: 89100004,
        iracingTeamId: -999777,
        raceId: pecSoloRace.id,
        eventId: pecSoloEvent.id,
        teamId: null,
        carClassId: carClass.id,
        eventName: 'Production Endurance Challenge',
        seriesName: 'Production Endurance Challenge',
        trackName: 'Oulton Park Circuit',
        carClassName: 'GT3',
        teamName: 'Team Bob',
        startTime: new Date('2026-05-18T12:00:00Z'),
        finishPosition: 4,
        finishPositionInClass: 2,
        carsInClass: 15,
        carsOverall: 30,
        strengthOfField: 1400,
        lapsComplete: 75,
        incidents: 2,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        drivers: {
          create: [{ custId: 100202, userId: bob.id, displayName: 'Bob' }],
        },
      },
    })

    // 5. Stored SOLO_ENTRY row (positive custId) must remain untouched
    const rrSolo = await testPrisma.raceResult.create({
      data: {
        subsessionId: 89100003,
        iracingTeamId: 100203,
        eventName: 'GT3 Sprint Solo',
        seriesName: 'GT3 Fixed',
        trackName: 'Monza',
        carClassName: 'GT3',
        teamName: 'Charlie',
        startTime: new Date('2026-05-20T12:00:00Z'),
        finishPosition: 5,
        finishPositionInClass: 5,
        carsInClass: 25,
        carsOverall: 25,
        strengthOfField: 1900,
        lapsComplete: 22,
        incidents: 2,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
        drivers: {
          create: [{ custId: 100203, userId: charlie.id, displayName: 'Charlie' }],
        },
      },
    })

    // A. Dry-run previews exact counts without writing anything
    const dryRunRes = await reconcileExistingRaceResultsAndOutcomes({
      dryRun: true,
      db: testPrisma,
    })
    expect(dryRunRes).toMatchObject({
      success: true,
      dryRun: true,
      driverLinksUpdated: 1,
      resultsChecked: 4,
      resultsUpgraded: 1,
      resultsDowngraded: 1,
      resultsReclassified: 1,
      racesChecked: 4,
      outcomesUpdated: 5,
      outcomesByTarget: {
        [RegistrationOutcome.NO_SRG_TEAMMATE]: 1,
        [RegistrationOutcome.DNS]: 2,
        [RegistrationOutcome.VERIFIED]: 1,
        [RegistrationOutcome.SOLO_RACE]: 1,
      },
    })

    // Confirm dry-run wrote ZERO changes
    const carolDriverBefore = await testPrisma.raceResultDriver.findUniqueOrThrow({
      where: { raceResultId_custId: { raceResultId: rrShouldDowngrade.id, custId: 100204 } },
    })
    expect(carolDriverBefore.userId).toBeNull()
    expect(
      (await testPrisma.registration.findUniqueOrThrow({ where: { id: regCarolLegacy.id } }))
        .resultOutcome
    ).toBeNull()
    expect(
      (await testPrisma.registration.findUniqueOrThrow({ where: { id: regCharlieNoTeam.id } }))
        .resultOutcome
    ).toBe(RegistrationOutcome.NO_TEAM_FORMED)
    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: rrPecSoloReclassify.id } }))
        .qualificationReason
    ).toBe(ParticipationQualification.INSUFFICIENT_SRG_DRIVERS)

    // B. Live execution repairs all records cleanly
    const liveRes = await reconcileExistingRaceResultsAndOutcomes({
      dryRun: false,
      db: testPrisma,
    })
    expect(liveRes).toMatchObject({
      success: true,
      dryRun: false,
      driverLinksUpdated: 1,
      resultsChecked: 4,
      resultsUpgraded: 1,
      resultsDowngraded: 1,
      resultsReclassified: 1,
      racesChecked: 4,
      outcomesUpdated: 5,
      outcomesByTarget: {
        [RegistrationOutcome.NO_SRG_TEAMMATE]: 1,
        [RegistrationOutcome.DNS]: 2,
        [RegistrationOutcome.VERIFIED]: 1,
        [RegistrationOutcome.SOLO_RACE]: 1,
      },
    })

    const [
      carolDriverAfter,
      downgradedAfter,
      upgradedAfter,
      reclassifiedAfter,
      soloAfter,
      carolRegAfter,
      bobRegAfter,
      aliceRegAfter,
      charlieRegAfter,
      bobPecRegAfter,
    ] = await Promise.all([
      testPrisma.raceResultDriver.findUniqueOrThrow({
        where: { raceResultId_custId: { raceResultId: rrShouldDowngrade.id, custId: 100204 } },
      }),
      testPrisma.raceResult.findUniqueOrThrow({ where: { id: rrShouldDowngrade.id } }),
      testPrisma.raceResult.findUniqueOrThrow({ where: { id: rrShouldUpgrade.id } }),
      testPrisma.raceResult.findUniqueOrThrow({ where: { id: rrPecSoloReclassify.id } }),
      testPrisma.raceResult.findUniqueOrThrow({ where: { id: rrSolo.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regCarolLegacy.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regBobDns.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regAliceUpgrade.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regCharlieNoTeam.id } }),
      testPrisma.registration.findUniqueOrThrow({ where: { id: regBobPecSolo.id } }),
    ])

    expect(carolDriverAfter.userId).toBe(carol.id)
    expect(downgradedAfter.countsForParticipation).toBe(false)
    expect(downgradedAfter.qualificationReason).toBe(
      ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
    )
    expect(upgradedAfter.countsForParticipation).toBe(true)
    expect(upgradedAfter.qualificationReason).toBe(ParticipationQualification.QUALIFIED)
    expect(reclassifiedAfter.countsForParticipation).toBe(false)
    expect(reclassifiedAfter.qualificationReason).toBe(ParticipationQualification.SOLO_ENTRY)
    expect(soloAfter.countsForParticipation).toBe(false)
    expect(soloAfter.qualificationReason).toBe(ParticipationQualification.SOLO_ENTRY)

    expect(carolRegAfter.resultOutcome).toBe(RegistrationOutcome.NO_SRG_TEAMMATE)
    expect(bobRegAfter.resultOutcome).toBe(RegistrationOutcome.DNS)
    expect(aliceRegAfter.resultOutcome).toBe(RegistrationOutcome.VERIFIED)
    expect(charlieRegAfter.resultOutcome).toBe(RegistrationOutcome.DNS)
    expect(bobPecRegAfter.resultOutcome).toBe(RegistrationOutcome.SOLO_RACE)

    // C. Re-running is strictly idempotent with zero writes and zero iRacing/Discord calls
    const noopRes = await reconcileExistingRaceResultsAndOutcomes({
      dryRun: false,
      db: testPrisma,
    })
    expect(noopRes).toMatchObject({
      success: true,
      driverLinksUpdated: 0,
      resultsChecked: 4,
      resultsUpgraded: 0,
      resultsDowngraded: 0,
      resultsReclassified: 0,
      racesChecked: 4,
      outcomesUpdated: 0,
      outcomesByTarget: {},
    })
    expect(searchSeriesResults).not.toHaveBeenCalled()
    expect(fetchSubsessionResult).not.toHaveBeenCalled()
    expect(sendRaceResultNotification).not.toHaveBeenCalled()
  })

  it('reconcileExistingRaceResultsAndOutcomes bounds reconciliation to [since, until] without touching earlier or later rows (#439)', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const officialTeam = await testPrisma.team.create({
      data: {
        name: 'SRG Endurance Official',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
      },
    })

    const alice = await testPrisma.user.create({
      data: { email: 'alice-window@example.com', name: 'Alice', iracingCustomerId: 100301 },
    })
    const bob = await testPrisma.user.create({
      data: { email: 'bob-window@example.com', name: 'Bob', iracingCustomerId: 100302 },
    })

    const fixtures = [
      {
        label: 'before',
        name: 'Feb Event Before Window',
        startTime: new Date('2025-02-15T12:00:00.000Z'),
        endTime: new Date('2025-02-15T16:00:00.000Z'),
        subsessionId: 89200001,
      },
      {
        label: 'inside',
        name: 'Apr Event Inside Window',
        startTime: new Date('2025-04-15T12:00:00.000Z'),
        endTime: new Date('2025-04-15T16:00:00.000Z'),
        subsessionId: 89200002,
      },
      {
        label: 'after',
        name: 'Aug Event After Window',
        startTime: new Date('2025-08-15T12:00:00.000Z'),
        endTime: new Date('2025-08-15T16:00:00.000Z'),
        subsessionId: 89200003,
      },
    ] as const

    const created: Array<{
      label: string
      raceId: string
      regId: string
      raceResultId: string
    }> = []

    for (const f of fixtures) {
      const event = await testPrisma.event.create({
        data: {
          name: f.name,
          track: 'Spa',
          startTime: f.startTime,
          endTime: f.endTime,
          customCarClasses: [],
        },
      })
      const race = await testPrisma.race.create({
        data: {
          eventId: event.id,
          startTime: f.startTime,
          endTime: f.endTime,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      })
      const reg = await testPrisma.registration.create({
        data: {
          userId: alice.id,
          raceId: race.id,
          carClassId: carClass.id,
          teamId: officialTeam.id,
          resultOutcome: null,
        },
      })
      const rr = await testPrisma.raceResult.create({
        data: {
          subsessionId: f.subsessionId,
          iracingTeamId: -330963,
          raceId: race.id,
          eventId: event.id,
          teamId: officialTeam.id,
          carClassId: carClass.id,
          eventName: f.name,
          seriesName: 'Endurance',
          trackName: 'Spa',
          carClassName: 'GT3',
          teamName: 'SRG Endurance Official',
          startTime: f.startTime,
          finishPosition: 3,
          finishPositionInClass: 2,
          carsInClass: 20,
          carsOverall: 40,
          strengthOfField: 2200,
          lapsComplete: 100,
          incidents: 4,
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
          drivers: {
            create: [
              // Deliberately leave Alice unlinked to verify Step A scoping too
              { custId: 100301, userId: null, displayName: 'Alice' },
              { custId: 100302, userId: bob.id, displayName: 'Bob' },
            ],
          },
        },
      })
      created.push({ label: f.label, raceId: race.id, regId: reg.id, raceResultId: rr.id })
    }

    const res = await reconcileExistingRaceResultsAndOutcomes({
      since: new Date('2025-04-01T00:00:00.000Z'),
      until: new Date('2025-04-30T23:59:59.999Z'),
      db: testPrisma,
    })

    expect(res).toMatchObject({
      success: true,
      dryRun: false,
      driverLinksUpdated: 1,
      resultsChecked: 1,
      resultsUpgraded: 1,
      resultsDowngraded: 0,
      resultsReclassified: 0,
      racesChecked: 1,
      outcomesUpdated: 1,
      outcomesByTarget: {
        [RegistrationOutcome.VERIFIED]: 1,
      },
    })

    const [beforeFixture, insideFixture, afterFixture] = created

    for (const untouched of [beforeFixture, afterFixture]) {
      const rr = await testPrisma.raceResult.findUniqueOrThrow({
        where: { id: untouched.raceResultId },
        include: { drivers: true },
      })
      const reg = await testPrisma.registration.findUniqueOrThrow({
        where: { id: untouched.regId },
      })
      expect(rr.countsForParticipation).toBe(false)
      expect(rr.qualificationReason).toBe(ParticipationQualification.INSUFFICIENT_SRG_DRIVERS)
      expect(rr.drivers.find((d) => d.custId === 100301)?.userId).toBeNull()
      expect(reg.resultOutcome).toBeNull()
    }

    const rrInside = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: insideFixture.raceResultId },
      include: { drivers: true },
    })
    const regInside = await testPrisma.registration.findUniqueOrThrow({
      where: { id: insideFixture.regId },
    })
    expect(rrInside.countsForParticipation).toBe(true)
    expect(rrInside.qualificationReason).toBe(ParticipationQualification.QUALIFIED)
    expect(rrInside.drivers.find((d) => d.custId === 100301)?.userId).toBe(alice.id)
    expect(regInside.resultOutcome).toBe(RegistrationOutcome.VERIFIED)

    // Inverted range fails cleanly and writes nothing
    const invalidRes = await reconcileExistingRaceResultsAndOutcomes({
      since: new Date('2025-05-01T00:00:00.000Z'),
      until: new Date('2025-04-30T23:59:59.999Z'),
      db: testPrisma,
    })
    expect(invalidRes).toMatchObject({
      success: false,
      error: expect.stringMatching(/since.*must be on or before until/i),
    })

    const regBeforeAfterInvalid = await testPrisma.registration.findUniqueOrThrow({
      where: { id: beforeFixture.regId },
    })
    expect(regBeforeAfterInvalid.resultOutcome).toBeNull()
  })

  it('persists splitCount on upsert, preserves non-null splitCount on re-upsert, and backfills only trophy subsessions idempotently', async () => {
    const teamA = await testPrisma.team.create({
      data: { name: 'SRG Split Alpha', iracingTeamId: -880001 },
    })
    const teamB = await testPrisma.team.create({
      data: { name: 'SRG Split Beta', iracingTeamId: -880002 },
    })

    // 1. Upsert persists splitCount and preserves existing non-null value when re-upserted with splitCount: null
    const initialSub = makeSubsession({ subsessionId: 99100001, splitCount: 28 })
    const entryA = {
      iracingTeamId: -880001,
      teamName: 'SRG Split Alpha',
      carClassId: 2708,
      carClassName: 'GT3 Class',
      carClassShortName: 'GT3',
      carId: 169,
      carName: 'Porsche 911 GT3 R',
      finishPosition: 2,
      finishPositionInClass: 1,
      carsInClass: 22,
      carsOverall: 50,
      lapsComplete: 214,
      incidents: 6,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      driverResults: [
        { custId: 200101, displayName: 'Driver 1', lapsComplete: 107, incidents: 3 },
        { custId: 200102, displayName: 'Driver 2', lapsComplete: 107, incidents: 3 },
      ],
    }

    const firstUpsert = await upsertRaceResultFromSubsession({
      subsession: initialSub,
      teamEntry: entryA,
      team: { id: teamA.id },
      source: RaceResultSource.AUTO_SYNC,
      db: testPrisma,
    })
    expect(firstUpsert.raceResult.splitCount).toBe(28)

    const reUpsertWithoutSplits = await upsertRaceResultFromSubsession({
      subsession: makeSubsession({ subsessionId: 99100001, splitCount: null }),
      teamEntry: entryA,
      team: { id: teamA.id },
      source: RaceResultSource.AUTO_SYNC,
      db: testPrisma,
    })
    expect(reUpsertWithoutSplits.raceResult.splitCount).toBe(28)

    // 2. Seed historical rows with splitCount: null:
    // - Two SRG teams in same subsession (99100002): one P2 podium, one P8 non-trophy -> 1 API call updates BOTH!
    // - One boundary Dentistry row (99100003): 12x in 358m (ceils to 360m = 2.00x/hr)
    // - One non-trophy row (99100004): P10 with 40x in 180m -> skipped (0 API calls)
    const sharedPodium = await testPrisma.raceResult.create({
      data: {
        subsessionId: 99100002,
        iracingTeamId: -880001,
        teamId: teamA.id,
        eventName: 'Daytona 24h Historical',
        seriesName: 'iRacing Special Events',
        trackName: 'Daytona',
        carClassName: 'GT3',
        teamName: 'SRG Split Alpha',
        startTime: new Date('2026-01-18T13:00:00.000Z'),
        raceDurationMins: 1440,
        finishPosition: 4,
        finishPositionInClass: 2,
        carsInClass: 24,
        carsOverall: 55,
        splitCount: null,
        strengthOfField: 2800,
        lapsComplete: 750,
        incidents: 60,
        isFinished: true,
        isDisqualified: false,
        countsForParticipation: true,
      },
    })
    const sharedNonTrophySibling = await testPrisma.raceResult.create({
      data: {
        subsessionId: 99100002,
        iracingTeamId: -880002,
        teamId: teamB.id,
        eventName: 'Daytona 24h Historical',
        seriesName: 'iRacing Special Events',
        trackName: 'Daytona',
        carClassName: 'GT3',
        teamName: 'SRG Split Beta',
        startTime: new Date('2026-01-18T13:00:00.000Z'),
        raceDurationMins: 1440,
        finishPosition: 18,
        finishPositionInClass: 9,
        carsInClass: 24,
        carsOverall: 55,
        splitCount: null,
        strengthOfField: 2800,
        lapsComplete: 720,
        incidents: 140,
        isFinished: true,
        isDisqualified: false,
        countsForParticipation: true,
      },
    })
    const boundaryDentistry = await testPrisma.raceResult.create({
      data: {
        subsessionId: 99100003,
        iracingTeamId: -880001,
        teamId: teamA.id,
        eventName: 'GET 6h Boundary Clean',
        seriesName: 'Global Endurance Tour',
        trackName: 'Spa',
        carClassName: 'GT3',
        teamName: 'SRG Split Alpha',
        startTime: new Date('2026-02-15T12:00:00.000Z'),
        raceDurationMins: 358,
        finishPosition: 12,
        finishPositionInClass: 6,
        carsInClass: 20,
        carsOverall: 50,
        splitCount: null,
        strengthOfField: 2500,
        lapsComplete: 155,
        incidents: 12,
        isFinished: true,
        isDisqualified: false,
        countsForParticipation: true,
      },
    })
    const nonTrophy = await testPrisma.raceResult.create({
      data: {
        subsessionId: 99100004,
        iracingTeamId: -880001,
        teamId: teamA.id,
        eventName: 'Messy Non-Trophy Sprint',
        seriesName: 'GT Endurance',
        trackName: 'Monza',
        carClassName: 'GT3',
        teamName: 'SRG Split Alpha',
        startTime: new Date('2026-03-01T12:00:00.000Z'),
        raceDurationMins: 180,
        finishPosition: 25,
        finishPositionInClass: 10,
        carsInClass: 22,
        carsOverall: 48,
        splitCount: null,
        strengthOfField: 2100,
        lapsComplete: 95,
        incidents: 40,
        isFinished: true,
        isDisqualified: false,
        countsForParticipation: true,
      },
    })

    const fetchSubsessionFn = vi.fn(async (subId: number) => {
      if (subId === 99100002) return makeSubsession({ subsessionId: subId, splitCount: 44 })
      if (subId === 99100003) return makeSubsession({ subsessionId: subId, splitCount: 9 })
      return null
    })

    // Dry-run fetches and reports counts without writing to PostgreSQL
    const dryRes = await backfillMissingSplitCounts({
      dryRun: true,
      fetchSubsessionFn,
      skipRevalidate: true,
      db: testPrisma,
    })
    expect(dryRes).toMatchObject({
      success: true,
      dryRun: true,
      candidatesChecked: 2,
      subsessionsQueued: 2,
      subsessionsFetched: 2,
      subsessionsUpdated: 2,
      rowsUpdated: 3, // sharedPodium + sharedNonTrophySibling + boundaryDentistry
      errorsCount: 0,
    })
    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: sharedPodium.id } })).splitCount
    ).toBeNull()

    // Live run writes splitCount and updates sibling row in shared subsession for free
    fetchSubsessionFn.mockClear()
    const liveRes = await backfillMissingSplitCounts({
      dryRun: false,
      fetchSubsessionFn,
      skipRevalidate: true,
      db: testPrisma,
    })
    expect(liveRes).toMatchObject({
      success: true,
      dryRun: false,
      candidatesChecked: 2,
      subsessionsQueued: 2,
      subsessionsFetched: 2,
      subsessionsUpdated: 2,
      rowsUpdated: 3, // sharedPodium + sharedNonTrophySibling + boundaryDentistry
      errorsCount: 0,
    })
    expect(fetchSubsessionFn).toHaveBeenCalledTimes(2)
    expect(fetchSubsessionFn).not.toHaveBeenCalledWith(99100004)

    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: sharedPodium.id } })).splitCount
    ).toBe(44)
    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: sharedNonTrophySibling.id } }))
        .splitCount
    ).toBe(44)
    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: boundaryDentistry.id } }))
        .splitCount
    ).toBe(9)
    expect(
      (await testPrisma.raceResult.findUniqueOrThrow({ where: { id: nonTrophy.id } })).splitCount
    ).toBeNull()

    // Re-run is a 0-API-call no-op
    fetchSubsessionFn.mockClear()
    const rerunRes = await backfillMissingSplitCounts({
      dryRun: false,
      fetchSubsessionFn,
      skipRevalidate: true,
      db: testPrisma,
    })
    expect(rerunRes).toMatchObject({
      success: true,
      candidatesChecked: 0,
      subsessionsQueued: 0,
      subsessionsFetched: 0,
      rowsUpdated: 0,
    })
    expect(fetchSubsessionFn).not.toHaveBeenCalled()
  })
})
