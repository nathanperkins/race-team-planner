/**
 * Real PostgreSQL integration tests for automated race results schema (#339).
 * Verifies unique constraints (including negative iRacing team IDs), onDelete SetNull/Cascade
 * referential integrity, enum/default values, query indexes, and the Event.seriesId/seasonId
 * SQL backfill from prisma/migrations/20261205033500_add_race_results_schema/migration.sql.
 *
 * Run with: npm run db:test && npm run test:integration
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Prisma, type PrismaClient } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  SyncSource,
  SyncStatus,
  UserRole,
} from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import {
  type RaceResultFactoryInput,
  buildRaceResultCreateInput,
  createCarClass,
  createEvent,
  createRace,
  createRaceResultDriver,
  createRegistration,
  createTeam,
  createTeamMember,
  createUser,
} from '@/prisma/seed/factories'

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

function makeRaceResultData(
  overrides: RaceResultFactoryInput & Pick<Prisma.RaceResultUncheckedCreateInput, 'drivers'> = {}
): Prisma.RaceResultUncheckedCreateInput {
  const { drivers, ...factoryOverrides } = overrides
  return {
    ...buildRaceResultCreateInput({
      subsessionId: 80123456,
      iracingTeamId: -330963,
      eventName: '24 Hours of Daytona',
      seriesName: 'iRacing Special Events',
      trackName: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      carClassName: 'GT3 Class',
      teamName: 'APEX Racing Blue',
      startTime: new Date('2026-01-17T13:00:00Z'),
      raceDurationMins: 1440,
      finishPosition: 5,
      finishPositionInClass: 2,
      carsInClass: 24,
      carsOverall: 55,
      strengthOfField: 2850,
      lapsComplete: 782,
      incidents: 42,
      reasonOut: 'Running',
      reasonOutId: 0,
      ...factoryOverrides,
    }),
    ...(drivers !== undefined ? { drivers } : {}),
  }
}

describe('RaceResult and RaceResultDriver PostgreSQL schema integration (#339)', () => {
  it('creates expected indexes, enum defaults, and Race sync tracking columns', async () => {
    const indexes = await testPrisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename IN ('Race', 'RaceResult', 'RaceResultDriver')
    `
    const indexNames = indexes.map((idx) => idx.indexname)

    expect(indexNames).toEqual(
      expect.arrayContaining([
        'Race_resultsSyncStatus_endTime_idx',
        'RaceResult_startTime_idx',
        'RaceResult_isDisqualified_isFinished_startTime_idx',
        'RaceResult_eventId_idx',
        'RaceResult_raceId_idx',
        'RaceResult_teamId_idx',
        'RaceResult_carClassId_idx',
        'RaceResult_subsessionId_iracingTeamId_key',
        'RaceResultDriver_userId_idx',
        'RaceResultDriver_custId_idx',
        'RaceResultDriver_raceResultId_custId_key',
      ])
    )

    const event = await createEvent(testPrisma, {
      name: 'Watkins Glen 6h',
      track: 'Watkins Glen International',
      startTime: new Date('2026-06-20T12:00:00Z'),
      endTime: new Date('2026-06-20T18:00:00Z'),
      customCarClasses: [],
      seriesId: 444,
      seasonId: 5123,
    })

    const race = await createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2026-06-20T12:00:00Z'),
      endTime: new Date('2026-06-20T18:00:00Z'),
    })

    expect(race.resultsSyncStatus).toBe(ResultsSyncStatus.PENDING)
    expect(race.resultsSyncedAt).toBeNull()
    expect(race.resultsLastCheckedAt).toBeNull()

    // Confirm all ResultsSyncStatus enum variants are accepted by PostgreSQL
    for (const status of [
      ResultsSyncStatus.COMPLETE,
      ResultsSyncStatus.EXHAUSTED,
      ResultsSyncStatus.SKIPPED,
      ResultsSyncStatus.PENDING,
    ]) {
      const updated = await testPrisma.race.update({
        where: { id: race.id },
        data: { resultsSyncStatus: status },
      })
      expect(updated.resultsSyncStatus).toBe(status)
    }

    // Confirm RaceResult and RaceResultDriver defaults and RaceResultSource enum variants
    const defaultResultData = makeRaceResultData({
      eventId: event.id,
      raceId: race.id,
      drivers: {
        create: [{ custId: 123456, displayName: 'Unlinked Driver' }],
      },
    })
    delete defaultResultData.isDisqualified
    delete defaultResultData.isFinished
    delete defaultResultData.countsForParticipation
    delete defaultResultData.qualificationReason
    delete defaultResultData.source

    const result = await testPrisma.raceResult.create({
      data: defaultResultData,
      include: { drivers: true },
    })

    expect(result.isDisqualified).toBe(false)
    expect(result.isFinished).toBe(true)
    expect(result.isOfficial).toBe(true)
    expect(result.source).toBe(RaceResultSource.AUTO_SYNC)
    expect(result.drivers).toHaveLength(1)
    expect(result.drivers[0].lapsComplete).toBe(0)
    expect(result.drivers[0].incidents).toBe(0)
    expect(result.drivers[0].userId).toBeNull()

    for (const source of [
      RaceResultSource.BACKFILL,
      RaceResultSource.ADMIN_IMPORT,
      RaceResultSource.AUTO_SYNC,
    ]) {
      const updated = await testPrisma.raceResult.update({
        where: { id: result.id },
        data: { source },
      })
      expect(updated.source).toBe(source)
    }
  })

  it('enforces @@unique([subsessionId, iracingTeamId]) with negative team IDs and @@unique([raceResultId, custId])', async () => {
    // Two distinct negative iRacing team IDs in the same subsession are allowed
    const firstTeamResult = await testPrisma.raceResult.create({
      data: makeRaceResultData({ subsessionId: 900001, iracingTeamId: -330963 }),
    })
    const secondTeamResult = await testPrisma.raceResult.create({
      data: makeRaceResultData({
        subsessionId: 900001,
        iracingTeamId: -330964,
        teamName: 'APEX Racing Red',
      }),
    })
    // Same negative iRacing team ID in a different timeslot subsession is allowed
    const secondTimeslotResult = await testPrisma.raceResult.create({
      data: makeRaceResultData({ subsessionId: 900002, iracingTeamId: -330963 }),
    })

    expect(firstTeamResult.iracingTeamId).toBe(-330963)
    expect(secondTeamResult.iracingTeamId).toBe(-330964)
    expect(secondTimeslotResult.subsessionId).toBe(900002)

    // Duplicate (subsessionId, iracingTeamId) must fail with P2002
    let duplicateResultError: unknown
    try {
      await testPrisma.raceResult.create({
        data: makeRaceResultData({ subsessionId: 900001, iracingTeamId: -330963 }),
      })
    } catch (err) {
      duplicateResultError = err
    }

    expect(duplicateResultError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((duplicateResultError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')

    // Same custId across two different RaceResults is allowed (multi-timeslot participation)
    await createRaceResultDriver(testPrisma, {
      raceResultId: firstTeamResult.id,
      custId: 555111,
      displayName: 'Driver One',
      lapsComplete: 120,
      incidents: 4,
    })
    await createRaceResultDriver(testPrisma, {
      raceResultId: secondTimeslotResult.id,
      custId: 555111,
      displayName: 'Driver One',
    })

    // Duplicate (raceResultId, custId) must fail with P2002
    let duplicateDriverError: unknown
    try {
      await createRaceResultDriver(testPrisma, {
        raceResultId: firstTeamResult.id,
        custId: 555111,
        displayName: 'Driver One Duplicate',
      })
    } catch (err) {
      duplicateDriverError = err
    }

    expect(duplicateDriverError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((duplicateDriverError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')
  })

  it('preserves historical RaceResult and RaceResultDriver rows via onDelete: SetNull when Event, Race, Team, CarClass, or User are deleted', async () => {
    const user = await createUser(testPrisma, {
      email: 'driver@example.com',
      name: 'Linked Driver',
      role: UserRole.USER,
      iracingCustomerId: 777001,
    })
    const team = await createTeam(testPrisma, {
      name: 'APEX Racing Blue',
      iracingTeamId: -330963,
    })
    const carClass = await createCarClass(testPrisma, {
      externalId: 2708,
      name: 'GT3 Class',
      shortName: 'GT3',
    })
    const event = await createEvent(testPrisma, {
      externalId: 'ir_444_5123_w1',
      seriesId: 444,
      seasonId: 5123,
      name: '24 Hours of Daytona',
      track: 'Daytona International Speedway',
      startTime: new Date('2026-01-17T13:00:00Z'),
      endTime: new Date('2026-01-18T13:00:00Z'),
      customCarClasses: [],
      carClassIds: [carClass.id],
    })
    const race = await createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2026-01-17T13:00:00Z'),
      endTime: new Date('2026-01-18T13:00:00Z'),
    })

    const result = await testPrisma.raceResult.create({
      data: makeRaceResultData({
        subsessionId: 910001,
        iracingTeamId: team.iracingTeamId,
        eventId: event.id,
        raceId: race.id,
        teamId: team.id,
        carClassId: carClass.id,
        drivers: {
          create: [
            {
              custId: 777001,
              userId: user.id,
              displayName: 'Linked Driver',
              lapsComplete: 200,
              incidents: 6,
            },
            {
              custId: 777002,
              userId: null,
              displayName: 'Guest Driver',
              lapsComplete: 0,
              incidents: 0,
            },
          ],
        },
      }),
      include: { drivers: { orderBy: { custId: 'asc' } } },
    })

    // 1. Delete User -> RaceResultDriver survives with userId set to null
    await testPrisma.user.delete({ where: { id: user.id } })
    const driverAfterUserDelete = await testPrisma.raceResultDriver.findUnique({
      where: { id: result.drivers[0].id },
    })
    expect(driverAfterUserDelete).not.toBeNull()
    expect(driverAfterUserDelete?.userId).toBeNull()
    expect(driverAfterUserDelete?.custId).toBe(777001)
    expect(driverAfterUserDelete?.displayName).toBe('Linked Driver')

    // 2. Delete Team -> RaceResult survives with teamId set to null
    await testPrisma.team.delete({ where: { id: team.id } })
    const afterTeamDelete = await testPrisma.raceResult.findUnique({ where: { id: result.id } })
    expect(afterTeamDelete).not.toBeNull()
    expect(afterTeamDelete?.teamId).toBeNull()
    expect(afterTeamDelete?.teamName).toBe('APEX Racing Blue')
    expect(afterTeamDelete?.iracingTeamId).toBe(-330963)

    // 3. Delete CarClass -> RaceResult survives with carClassId set to null
    await testPrisma.carClass.delete({ where: { id: carClass.id } })
    const afterCarClassDelete = await testPrisma.raceResult.findUnique({ where: { id: result.id } })
    expect(afterCarClassDelete).not.toBeNull()
    expect(afterCarClassDelete?.carClassId).toBeNull()
    expect(afterCarClassDelete?.carClassName).toBe('GT3 Class')

    // 4. Delete Race -> RaceResult survives with raceId set to null, eventId still intact
    await testPrisma.race.delete({ where: { id: race.id } })
    const afterRaceDelete = await testPrisma.raceResult.findUnique({ where: { id: result.id } })
    expect(afterRaceDelete).not.toBeNull()
    expect(afterRaceDelete?.raceId).toBeNull()
    expect(afterRaceDelete?.eventId).toBe(event.id)

    // 5. Delete Event (also create a second RaceResult still tied to a child Race so
    //    we verify Event->Race cascade does NOT delete RaceResult)
    const secondRace = await createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2026-01-17T17:00:00Z'),
      endTime: new Date('2026-01-18T17:00:00Z'),
    })
    const secondResult = await testPrisma.raceResult.create({
      data: makeRaceResultData({
        subsessionId: 910002,
        iracingTeamId: -330963,
        eventId: event.id,
        raceId: secondRace.id,
      }),
    })

    await testPrisma.event.delete({ where: { id: event.id } })

    const [firstAfterEventDelete, secondAfterEventDelete, remainingDrivers] = await Promise.all([
      testPrisma.raceResult.findUnique({ where: { id: result.id } }),
      testPrisma.raceResult.findUnique({ where: { id: secondResult.id } }),
      testPrisma.raceResultDriver.findMany({ where: { raceResultId: result.id } }),
    ])

    expect(firstAfterEventDelete).not.toBeNull()
    expect(firstAfterEventDelete?.eventId).toBeNull()
    expect(firstAfterEventDelete?.eventName).toBe('24 Hours of Daytona')
    expect(secondAfterEventDelete).not.toBeNull()
    expect(secondAfterEventDelete?.eventId).toBeNull()
    expect(secondAfterEventDelete?.raceId).toBeNull()
    expect(remainingDrivers).toHaveLength(2)
  })

  it('cascades deletion from RaceResult to RaceResultDriver without affecting other results', async () => {
    const [resultToDelete, resultToKeep] = await Promise.all([
      testPrisma.raceResult.create({
        data: makeRaceResultData({
          subsessionId: 920001,
          iracingTeamId: -330963,
          drivers: {
            create: [
              { custId: 10001, displayName: 'Driver A' },
              { custId: 10002, displayName: 'Driver B' },
            ],
          },
        }),
      }),
      testPrisma.raceResult.create({
        data: makeRaceResultData({
          subsessionId: 920002,
          iracingTeamId: -330963,
          drivers: {
            create: [{ custId: 10001, displayName: 'Driver A' }],
          },
        }),
      }),
    ])

    await testPrisma.raceResult.delete({ where: { id: resultToDelete.id } })

    const [deletedDrivers, keptDrivers] = await Promise.all([
      testPrisma.raceResultDriver.findMany({ where: { raceResultId: resultToDelete.id } }),
      testPrisma.raceResultDriver.findMany({ where: { raceResultId: resultToKeep.id } }),
    ])

    expect(deletedDrivers).toHaveLength(0)
    expect(keptDrivers).toHaveLength(1)
    expect(keptDrivers[0].custId).toBe(10001)
  })

  it('backfills Event.seriesId and Event.seasonId safely from externalId using the migration SQL', async () => {
    const migrationPath = path.resolve(
      process.cwd(),
      'prisma/migrations/20261205033500_add_race_results_schema/migration.sql'
    )
    const migrationSql = readFileSync(migrationPath, 'utf8')
    const backfillSql = migrationSql.match(/WITH matched AS[\s\S]*?;/i)?.[0]
    expect(backfillSql).toBeDefined()

    const baseDates = {
      startTime: new Date('2026-05-01T12:00:00Z'),
      endTime: new Date('2026-05-02T12:00:00Z'),
      track: 'Spa-Francorchamps',
      customCarClasses: [] as string[],
    }

    const cases = [
      {
        label: 'standard-synced',
        externalId: 'ir_123_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: 123,
        expectedSeasonId: 4567,
      },
      {
        label: 'week-zero',
        externalId: 'ir_444_5123_w0',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: 444,
        expectedSeasonId: 5123,
      },
      {
        label: 'max-int32-boundary',
        externalId: 'ir_2147483647_1_w12',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: 2147483647,
        expectedSeasonId: 1,
      },
      {
        label: 'null-external-id',
        externalId: null,
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'custom-external-id',
        externalId: 'custom-daytona-2026',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'non-numeric-segment',
        externalId: 'ir_abc_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'race-session-suffix',
        externalId: 'ir_123_4567_w2_s0',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'unexpected-prefix',
        externalId: 'prefix_ir_123_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'zero-series-id',
        externalId: 'ir_0_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'zero-season-id',
        externalId: 'ir_123_0_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'int32-overflow-10-digits',
        externalId: 'ir_2147483648_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'season-int32-overflow-10-digits',
        externalId: 'ir_123_2147483648_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'bigint-overflow-20-digits',
        externalId: 'ir_99999999999999999999_4567_w2',
        initialSeriesId: null,
        initialSeasonId: null,
        expectedSeriesId: null,
        expectedSeasonId: null,
      },
      {
        label: 'partial-prepopulated-preserved',
        externalId: 'ir_123_4567_w9',
        initialSeriesId: 999,
        initialSeasonId: null,
        expectedSeriesId: 999,
        expectedSeasonId: 4567,
      },
      {
        label: 'fully-prepopulated-preserved',
        externalId: 'ir_123_4567_w10',
        initialSeriesId: 888,
        initialSeasonId: 777,
        expectedSeriesId: 888,
        expectedSeasonId: 777,
      },
    ]

    const createdByLabel = new Map<string, string>()
    for (const c of cases) {
      const created = await createEvent(testPrisma, {
        ...baseDates,
        name: c.label,
        externalId: c.externalId,
        seriesId: c.initialSeriesId,
        seasonId: c.initialSeasonId,
      })
      createdByLabel.set(c.label, created.id)
    }

    // Run the backfill SQL twice to confirm idempotency and zero cast errors on bad rows
    await testPrisma.$executeRawUnsafe(backfillSql!)
    await testPrisma.$executeRawUnsafe(backfillSql!)

    const updatedEvents = await testPrisma.event.findMany({
      select: { id: true, name: true, seriesId: true, seasonId: true },
    })
    const byId = new Map(updatedEvents.map((e) => [e.id, e]))

    for (const c of cases) {
      const id = createdByLabel.get(c.label)!
      const row = byId.get(id)
      expect(row, `Case ${c.label}`).toBeDefined()
      expect(row?.seriesId, `Case ${c.label} seriesId`).toBe(c.expectedSeriesId)
      expect(row?.seasonId, `Case ${c.label} seasonId`).toBe(c.expectedSeasonId)
    }
  })

  it('persists ParticipationQualification, RegistrationOutcome, SyncSource.RESULTS_SWEEP, indexes, and isManualPlaceholder migration backfill (#406)', async () => {
    const indexes = await testPrisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename IN ('RaceResult', 'SyncLog')
    `
    const indexNames = indexes.map((idx) => idx.indexname)
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'RaceResult_countsForParticipation_startTime_idx',
        'SyncLog_source_status_endTime_idx',
      ])
    )

    const enumLabels = await testPrisma.$queryRaw<{ enumlabel: string }[]>`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'ParticipationQualification'
      ORDER BY e.enumsortorder ASC
    `
    expect(enumLabels.map((row) => row.enumlabel)).toEqual([
      'QUALIFIED',
      'SOLO_ENTRY',
      'INSUFFICIENT_SRG_DRIVERS',
    ])

    // Verify default RaceResult qualification fields and all enum variants
    const qualificationDefaultData = makeRaceResultData({
      subsessionId: 950001,
      iracingTeamId: 123456,
    })
    delete qualificationDefaultData.isDisqualified
    delete qualificationDefaultData.isFinished
    delete qualificationDefaultData.countsForParticipation
    delete qualificationDefaultData.qualificationReason
    delete qualificationDefaultData.source

    const rr = await testPrisma.raceResult.create({
      data: qualificationDefaultData,
    })
    expect(rr.countsForParticipation).toBe(true)
    expect(rr.qualificationReason).toBe(ParticipationQualification.QUALIFIED)

    for (const reason of [
      ParticipationQualification.SOLO_ENTRY,
      ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      ParticipationQualification.QUALIFIED,
    ]) {
      const updated = await testPrisma.raceResult.update({
        where: { id: rr.id },
        data: {
          qualificationReason: reason,
          countsForParticipation: reason === ParticipationQualification.QUALIFIED,
        },
      })
      expect(updated.qualificationReason).toBe(reason)
    }

    // Verify SyncLog accepts RESULTS_SWEEP
    const sweepLog = await testPrisma.syncLog.create({
      data: {
        source: SyncSource.RESULTS_SWEEP,
        status: SyncStatus.SUCCESS,
        count: 4,
      },
    })
    expect(sweepLog.source).toBe(SyncSource.RESULTS_SWEEP)

    // Verify Registration.resultOutcome defaults to null and accepts all 4 enum variants
    const user = await createUser(testPrisma, {
      email: 'outcome@example.com',
      name: 'Outcome Driver',
      iracingCustomerId: 881001,
    })
    const carClass = await createCarClass(testPrisma, {
      externalId: 2708,
      name: 'GT3 Class',
      shortName: 'GT3',
    })
    const event = await createEvent(testPrisma, {
      name: 'Outcome Event',
      track: 'Sebring International Raceway',
      startTime: new Date('2026-06-20T12:00:00Z'),
      endTime: new Date('2026-06-20T18:00:00Z'),
      customCarClasses: [],
    })
    const race = await createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2026-06-20T12:00:00Z'),
      endTime: new Date('2026-06-20T18:00:00Z'),
    })
    const reg = await createRegistration(testPrisma, {
      userId: user.id,
      raceId: race.id,
      carClassId: carClass.id,
    })
    expect(reg.resultOutcome).toBeNull()

    for (const outcome of [
      RegistrationOutcome.VERIFIED,
      RegistrationOutcome.DNS,
      RegistrationOutcome.SOLO_RACE,
      RegistrationOutcome.NO_SRG_TEAMMATE,
    ]) {
      const updatedReg = await testPrisma.registration.update({
        where: { id: reg.id },
        data: { resultOutcome: outcome },
      })
      expect(updatedReg.resultOutcome).toBe(outcome)
    }

    // Verify PostgreSQL RegistrationOutcome enum has exactly the 4 active values
    const pgEnumRows = await testPrisma.$queryRaw<Array<{ enumlabel: string }>>`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = current_schema()
        AND t.typname = 'RegistrationOutcome'
      ORDER BY e.enumsortorder
    `
    expect(pgEnumRows.map((row) => row.enumlabel)).toEqual([
      'VERIFIED',
      'DNS',
      'SOLO_RACE',
      'NO_SRG_TEAMMATE',
    ])

    // Verify enum-removal migration SQL is safely idempotent if re-executed
    const removeOutcomeMigrationPath = path.resolve(
      process.cwd(),
      'prisma/migrations/20261215010000_remove_no_team_formed_outcome/migration.sql'
    )
    const removeOutcomeMigrationSql = readFileSync(removeOutcomeMigrationPath, 'utf8')
    await expect(testPrisma.$executeRawUnsafe(removeOutcomeMigrationSql)).resolves.toBeDefined()

    // Verify migration SQL backfills Team.isManualPlaceholder safely & idempotently
    const migrationPath = path.resolve(
      process.cwd(),
      'prisma/migrations/20261208091500_add_participation_qualification_and_outcomes/migration.sql'
    )
    const migrationSql = readFileSync(migrationPath, 'utf8')
    const teamBackfillSql = migrationSql.match(/UPDATE "Team" t[\s\S]*?;/i)?.[0]
    expect(teamBackfillSql).toBeDefined()

    const tm = await createTeamMember(testPrisma, {
      custId: 881001,
      displayName: 'Outcome Driver',
    })
    const officialTeam = await createTeam(testPrisma, {
      name: 'Official Neg Team',
      iracingTeamId: -330963,
      isManualPlaceholder: false,
      teamMemberIds: [tm.id],
    })
    const manualTeam = await createTeam(testPrisma, {
      name: 'Manual Placeholder Team',
      iracingTeamId: -1,
      isManualPlaceholder: false, // simulate pre-migration default before backfill runs
    })
    const legacyPosTeam = await createTeam(testPrisma, {
      name: 'Legacy Positive Team',
      iracingTeamId: 12345,
      isManualPlaceholder: false,
    })

    await testPrisma.$executeRawUnsafe(teamBackfillSql!)
    await testPrisma.$executeRawUnsafe(teamBackfillSql!)

    const [officialAfter, manualAfter, posAfter] = await Promise.all([
      testPrisma.team.findUniqueOrThrow({ where: { id: officialTeam.id } }),
      testPrisma.team.findUniqueOrThrow({ where: { id: manualTeam.id } }),
      testPrisma.team.findUniqueOrThrow({ where: { id: legacyPosTeam.id } }),
    ])
    expect(officialAfter.isManualPlaceholder).toBe(false)
    expect(manualAfter.isManualPlaceholder).toBe(true)
    expect(posAfter.isManualPlaceholder).toBe(false)
  })

  it('backfills populated NO_TEAM_FORMED rows to DNS and swaps RegistrationOutcome enum idempotently in an isolated schema (#447)', async () => {
    const removeOutcomeMigrationPath = path.resolve(
      process.cwd(),
      'prisma/migrations/20261215010000_remove_no_team_formed_outcome/migration.sql'
    )
    const removeOutcomeMigrationSql = readFileSync(removeOutcomeMigrationPath, 'utf8')
    const tmpSchema = `test_issue_447_${randomUUID().replace(/-/g, '')}`

    await testPrisma.$executeRawUnsafe(`CREATE SCHEMA "${tmpSchema}"`)
    try {
      await testPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${tmpSchema}"`)

        await tx.$executeRawUnsafe(`
          CREATE TYPE "RegistrationOutcome" AS ENUM (
            'VERIFIED',
            'DNS',
            'NO_TEAM_FORMED',
            'SOLO_RACE',
            'NO_SRG_TEAMMATE'
          )
        `)
        await tx.$executeRawUnsafe(`
          CREATE TABLE "Registration" (
            "id" TEXT PRIMARY KEY,
            "resultOutcome" "RegistrationOutcome"
          )
        `)
        await tx.$executeRawUnsafe(`
          INSERT INTO "Registration" ("id", "resultOutcome") VALUES
            ('reg-no-team', 'NO_TEAM_FORMED'),
            ('reg-verified', 'VERIFIED'),
            ('reg-dns', 'DNS'),
            ('reg-solo', 'SOLO_RACE'),
            ('reg-no-mate', 'NO_SRG_TEAMMATE'),
            ('reg-null', NULL)
        `)

        // 1st execution: backfills NO_TEAM_FORMED -> DNS and drops the deprecated enum value
        await tx.$executeRawUnsafe(removeOutcomeMigrationSql)

        const rowsAfter = await tx.$queryRawUnsafe<
          Array<{ id: string; resultOutcome: string | null }>
        >(`SELECT "id", "resultOutcome"::text AS "resultOutcome" FROM "Registration"`)
        expect(Object.fromEntries(rowsAfter.map((r) => [r.id, r.resultOutcome]))).toEqual({
          'reg-no-team': 'DNS',
          'reg-verified': 'VERIFIED',
          'reg-dns': 'DNS',
          'reg-solo': 'SOLO_RACE',
          'reg-no-mate': 'NO_SRG_TEAMMATE',
          'reg-null': null,
        })

        const enumRows = await tx.$queryRaw<Array<{ enumlabel: string }>>`
          SELECT e.enumlabel
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = ${tmpSchema}
            AND t.typname = 'RegistrationOutcome'
          ORDER BY e.enumsortorder
        `
        expect(enumRows.map((row) => row.enumlabel)).toEqual([
          'VERIFIED',
          'DNS',
          'SOLO_RACE',
          'NO_SRG_TEAMMATE',
        ])

        // 2nd execution: safely idempotent no-op once NO_TEAM_FORMED has been removed
        await expect(tx.$executeRawUnsafe(removeOutcomeMigrationSql)).resolves.toBeDefined()

        const rowsAfterRerun = await tx.$queryRawUnsafe<
          Array<{ id: string; resultOutcome: string | null }>
        >(`SELECT "id", "resultOutcome"::text AS "resultOutcome" FROM "Registration"`)
        expect(Object.fromEntries(rowsAfterRerun.map((r) => [r.id, r.resultOutcome]))).toEqual({
          'reg-no-team': 'DNS',
          'reg-verified': 'VERIFIED',
          'reg-dns': 'DNS',
          'reg-solo': 'SOLO_RACE',
          'reg-no-mate': 'NO_SRG_TEAMMATE',
          'reg-null': null,
        })
      })
    } finally {
      await testPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${tmpSchema}" CASCADE`)
    }
  })
})
