/**
 * Real PostgreSQL integration tests for race results upsert idempotency
 * and retroactive driver link reconciliation (#341).
 *
 * Run against isolated test DB:
 *   DATABASE_URL_TEST="postgresql://postgres:password@127.0.0.1:5433/test_results_sync" npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import { RaceResultSource } from '@/lib/generated/prisma/enums'
import type { IRacingSubsessionResult, IRacingTeamResultEntry } from '@/lib/iracing'
import {
  reconcileDriverLinksForUser,
  reconcileUnlinkedDriverLinks,
  upsertRaceResultFromSubsession,
} from '@/lib/services/results-sync-service'
import { createTestPrisma, truncateAll } from '@/lib/test-db'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
})

beforeEach(async () => {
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
    carsByClass: { 2708: 22 },
    teamEntries: [],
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

describe('results-sync-service real PostgreSQL integration (#341)', () => {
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

  it('reconcileDriverLinksForUser retroactively links, swaps, and clears RaceResultDriver links in PostgreSQL', async () => {
    const firstResult = await upsertRaceResultFromSubsession({
      subsession: makeSubsession({ subsessionId: 88200001 }),
      teamEntry: makeTeamEntry(),
      source: RaceResultSource.BACKFILL,
      db: testPrisma,
    })

    // Charlie joins later and sets iracingCustomerId = 100103
    const charlie = await testPrisma.user.create({
      data: { email: 'charlie@example.com', name: 'Charlie', iracingCustomerId: 100103 },
    })

    const linked = await reconcileDriverLinksForUser(charlie.id, 100103, testPrisma)
    expect(linked).toEqual({ linkedCount: 1, unlinkedCount: 0 })

    const charlieDriver = await testPrisma.raceResultDriver.findUniqueOrThrow({
      where: {
        raceResultId_custId: { raceResultId: firstResult.raceResult.id, custId: 100103 },
      },
    })
    expect(charlieDriver.userId).toBe(charlie.id)

    // Charlie corrects their Customer ID from 100103 -> 100102
    const swapped = await reconcileDriverLinksForUser(charlie.id, 100102, testPrisma)
    expect(swapped).toEqual({ linkedCount: 1, unlinkedCount: 1 })

    const oldRow = await testPrisma.raceResultDriver.findUniqueOrThrow({
      where: {
        raceResultId_custId: { raceResultId: firstResult.raceResult.id, custId: 100103 },
      },
    })
    const newRow = await testPrisma.raceResultDriver.findUniqueOrThrow({
      where: {
        raceResultId_custId: { raceResultId: firstResult.raceResult.id, custId: 100102 },
      },
    })
    expect(oldRow.userId).toBeNull()
    expect(newRow.userId).toBe(charlie.id)

    // Charlie clears their Customer ID -> userId becomes null
    const cleared = await reconcileDriverLinksForUser(charlie.id, null, testPrisma)
    expect(cleared).toEqual({ linkedCount: 0, unlinkedCount: 1 })

    const clearedRow = await testPrisma.raceResultDriver.findUniqueOrThrow({
      where: {
        raceResultId_custId: { raceResultId: firstResult.raceResult.id, custId: 100102 },
      },
    })
    expect(clearedRow.userId).toBeNull()

    // Bulk reconciliation links any remaining unlinked rows matching registered users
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
})
