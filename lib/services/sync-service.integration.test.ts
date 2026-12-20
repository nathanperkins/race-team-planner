/**
 * Real PostgreSQL multi-pass integration tests for the iRacing sync service (#228).
 *
 * Mocks only external boundaries (@/lib/iracing, @/lib/discord, next/cache, @/lib/config)
 * and exercises the real PrismaClient against PostgreSQL 17 to verify:
 *   1. Pass 1 (Initial Seed): CarClasses, Events (including duplicate externalId entries
 *      and multi-race/multi-class relations), Users + RacerStats (including IEEE-754 floats),
 *      negative-ID real iRacing Teams with overlapping TeamMembers + roles + enrolled Users,
 *      manual placeholder team exclusion, SyncLog, and phaseDurationsMs.
 *   2. Pass 2 (Identical Re-Sync = True No-Op): updatedAt timestamps and TeamMemberRole IDs
 *      remain strictly unchanged across every model when upstream payloads are identical.
 *   3. Pass 3 (Targeted Deltas + Error Isolation): selective updates on CarClass, Event/Race
 *      (both race-only fast path and event carClass update + new future event notification),
 *      User/RacerStats (with per-user error isolation), and Teams/TeamMembers/TeamMemberRoles
 *      (with per-team error isolation and manual placeholder preservation).
 *   4. Standalone syncUserStats and syncSingleTeamMembers multi-pass flows.
 *
 * Run with: npm run db:test && npm run test:integration
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import type * as ConfigModule from '@/lib/config'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  SyncSource,
  SyncStatus,
  UserRole,
} from '@/lib/generated/prisma/enums'
import type {
  IRacingCarClass,
  IRacingEvent,
  IRacingLicense,
  IRacingMemberInfo,
  IRacingTeamMember,
} from '@/lib/iracing'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { getDatePartsInTimeZone, wallTimeToUtcDate } from '@/lib/timezone-utils'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))
const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockSendNewEventsNotification = vi.hoisted(() => vi.fn())
const mockFetchSpecialEvents = vi.hoisted(() => vi.fn())
const mockFetchCarClasses = vi.hoisted(() => vi.fn())
const mockFetchDriverStats = vi.hoisted(() => vi.fn())
const mockFetchTeamMembers = vi.hoisted(() => vi.fn())

vi.mock('@/lib/prisma', () => ({
  get default() {
    if (!prismaHolder.client) {
      throw new Error('Test PrismaClient not initialized')
    }
    return prismaHolder.client
  },
}))

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfigModule>()
  return {
    ...actual,
    features: {
      ...actual.features,
      iracingSync: true,
    },
    getIRacePlanApiKey: () => null,
  }
})

vi.mock('@/lib/iracing', () => ({
  fetchSpecialEvents: mockFetchSpecialEvents,
  fetchCarClasses: mockFetchCarClasses,
  fetchDriverStats: mockFetchDriverStats,
  fetchTeamMembers: mockFetchTeamMembers,
}))

vi.mock('@/lib/discord', () => ({
  sendNewEventsNotification: mockSendNewEventsNotification,
}))

vi.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}))

import { runIRacingSync, syncSingleTeamMembers, syncUserStats } from './sync-service'

let testPrisma: PrismaClient

function getTodayPTTime(hour: number): Date {
  const parts = getDatePartsInTimeZone(new Date(), 'America/Los_Angeles')
  return wallTimeToUtcDate(parts.year, parts.month, parts.day, hour, 5, 0, 0, 'America/Los_Angeles')
}

/**
 * Guarantees a measurable millisecond advance so any unintended DB UPDATE in a
 * subsequent pass produces a strictly newer Prisma `@updatedAt` timestamp.
 */
function waitForTimestampTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25))
}

function makeLicense(overrides: Partial<IRacingLicense> & { categoryId: number }): IRacingLicense {
  return {
    categoryId: overrides.categoryId,
    category: overrides.category ?? 'sports_car',
    categoryName: overrides.categoryName ?? 'Sports Car',
    licenseLevel: overrides.licenseLevel ?? 18,
    safetyRating: overrides.safetyRating ?? 3.45,
    cpi: overrides.cpi ?? 41.23,
    irating: overrides.irating ?? 2450,
    ttRating: overrides.ttRating ?? 1350,
    mprNumRaces: overrides.mprNumRaces ?? 4,
    color: overrides.color ?? '0153db',
    groupName: overrides.groupName ?? 'Class A',
    groupId: overrides.groupId ?? 5,
    proPromotable: overrides.proPromotable ?? false,
    seq: overrides.seq ?? 2,
    mprNumTts: overrides.mprNumTts ?? 0,
  }
}

interface UpdatedAtSnapshot {
  carClasses: Map<number, number>
  events: Map<string, number>
  races: Map<string, number>
  users: Map<string, number>
  racerStats: Map<string, number>
  teams: Map<number, number>
  teamMembers: Map<number, number>
  teamMemberRoles: Map<string, { id: string; updatedAt: number }>
}

async function captureUpdatedAtSnapshot(prisma: PrismaClient): Promise<UpdatedAtSnapshot> {
  const [carClasses, events, races, users, racerStats, teams, teamMembers, teamMemberRoles] =
    await Promise.all([
      prisma.carClass.findMany({ select: { externalId: true, updatedAt: true } }),
      prisma.event.findMany({ select: { externalId: true, updatedAt: true } }),
      prisma.race.findMany({ select: { externalId: true, updatedAt: true } }),
      prisma.user.findMany({ select: { email: true, updatedAt: true } }),
      prisma.racerStats.findMany({
        select: { userId: true, categoryId: true, updatedAt: true },
      }),
      prisma.team.findMany({ select: { iracingTeamId: true, updatedAt: true } }),
      prisma.teamMember.findMany({ select: { custId: true, updatedAt: true } }),
      prisma.teamMemberRole.findMany({
        select: { id: true, teamId: true, teamMemberId: true, updatedAt: true },
      }),
    ])

  return {
    carClasses: new Map(carClasses.map((c) => [c.externalId, c.updatedAt.getTime()])),
    events: new Map(
      events
        .filter((e): e is { externalId: string; updatedAt: Date } => e.externalId !== null)
        .map((e) => [e.externalId, e.updatedAt.getTime()])
    ),
    races: new Map(
      races
        .filter((r): r is { externalId: string; updatedAt: Date } => r.externalId !== null)
        .map((r) => [r.externalId, r.updatedAt.getTime()])
    ),
    users: new Map(users.map((u) => [u.email, u.updatedAt.getTime()])),
    racerStats: new Map(
      racerStats.map((s) => [`${s.userId}:${s.categoryId}`, s.updatedAt.getTime()])
    ),
    teams: new Map(teams.map((t) => [t.iracingTeamId, t.updatedAt.getTime()])),
    teamMembers: new Map(teamMembers.map((tm) => [tm.custId, tm.updatedAt.getTime()])),
    teamMemberRoles: new Map(
      teamMemberRoles.map((r) => [
        `${r.teamId}:${r.teamMemberId}`,
        { id: r.id, updatedAt: r.updatedAt.getTime() },
      ])
    ),
  }
}

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('APP_TIMEZONE', '')
  vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', '')
  vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '')
  vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '')
  mockSendNewEventsNotification.mockResolvedValue(true)
  await truncateAll(testPrisma)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

describe('sync-service PostgreSQL multi-pass integration (#228)', () => {
  it('executes Pass 1 (seed), Pass 2 (true no-op), and Pass 3 (targeted deltas + error isolation) cleanly against real PostgreSQL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(getTodayPTTime(12))

    // -----------------------------------------------------------------------
    // Pre-seed Users & Teams
    // -----------------------------------------------------------------------
    const [alice, bob, charlie, unlinkedUser] = await Promise.all([
      testPrisma.user.create({
        data: {
          email: 'alice@example.com',
          name: 'Alice',
          role: UserRole.USER,
          iracingCustomerId: 1001,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 'bob@example.com',
          name: 'Bob',
          role: UserRole.USER,
          iracingCustomerId: 1002,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 'charlie@example.com',
          name: 'Charlie',
          role: UserRole.USER,
          iracingCustomerId: 1003,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 'unlinked@example.com',
          name: 'Unlinked Driver',
          role: UserRole.USER,
          iracingCustomerId: null,
        },
      }),
    ])

    // Seed official teams (isManualPlaceholder: false) while marking the manual
    // placeholder team (`iracingTeamId: -1`, `isManualPlaceholder: true`) excluded from automated syncs.
    const [seedMember1001, seedMember1002, seedMember1003] = await Promise.all([
      testPrisma.teamMember.create({ data: { custId: 1001, displayName: 'Alice Driver' } }),
      testPrisma.teamMember.create({ data: { custId: 1002, displayName: 'Bob Driver' } }),
      testPrisma.teamMember.create({ data: { custId: 1003, displayName: 'Charlie Driver' } }),
    ])

    const [teamAlpha, teamBeta, teamGamma, manualPlaceholderTeam] = await Promise.all([
      testPrisma.team.create({
        data: {
          name: 'Alpha Endurance',
          iracingTeamId: -330963,
          isManualPlaceholder: false,
          teamMembers: { connect: [{ id: seedMember1001.id }] },
        },
      }),
      testPrisma.team.create({
        data: {
          name: 'Beta Endurance',
          iracingTeamId: -330964,
          isManualPlaceholder: false,
          teamMembers: { connect: [{ id: seedMember1002.id }] },
        },
      }),
      testPrisma.team.create({
        data: {
          name: 'Gamma Endurance',
          iracingTeamId: -330965,
          isManualPlaceholder: false,
          teamMembers: { connect: [{ id: seedMember1003.id }] },
        },
      }),
      testPrisma.team.create({
        data: {
          name: 'Manual Placeholder Team',
          iracingTeamId: -1,
          isManualPlaceholder: true,
        },
      }),
    ])

    // -----------------------------------------------------------------------
    // Pass 1: Initial Seed
    // -----------------------------------------------------------------------
    const pass1CarClasses: IRacingCarClass[] = [
      { carClassId: 101, name: 'GT3 Class', shortName: 'GT3' },
      { carClassId: 102, name: 'IMSA GTP', shortName: 'GTP' },
      { carClassId: 103, name: 'LMP2 Class', shortName: 'LMP2' },
    ]

    // Includes duplicate externalId ('ir-daytona-24') with matching metadata and
    // additional/overlapping races, plus omitted optional fields (undefined vs DB null).
    const pass1Events: IRacingEvent[] = [
      {
        externalId: 'ir-daytona-24',
        name: 'Daytona 24',
        startTime: '2027-01-16T13:00:00.000Z',
        endTime: '2027-01-18T00:00:00.000Z',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
        description: 'Annual 24-hour endurance race at Daytona',
        carClassIds: [101, 102],
        licenseGroup: 4,
        tempValue: 72,
        tempUnits: 0,
        precipChance: 15,
        durationMins: 1440,
        raceWeekNum: 1,
        races: [
          {
            externalId: 'race-d1',
            startTime: '2027-01-16T13:00:00.000Z',
            endTime: '2027-01-17T13:00:00.000Z',
          },
          {
            externalId: 'race-d2',
            startTime: '2027-01-16T17:00:00.000Z',
            endTime: '2027-01-17T17:00:00.000Z',
          },
        ],
      },
      {
        externalId: 'ir-daytona-24',
        name: 'Daytona 24',
        startTime: '2027-01-16T13:00:00.000Z',
        endTime: '2027-01-18T00:00:00.000Z',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        description: 'Annual 24-hour endurance race at Daytona',
        carClassIds: [101, 102],
        licenseGroup: 4,
        tempValue: 72,
        tempUnits: 0,
        precipChance: 15,
        durationMins: 1440,
        raceWeekNum: 1,
        races: [
          {
            externalId: 'race-d2',
            startTime: '2027-01-16T17:00:00.000Z',
            endTime: '2027-01-17T17:00:00.000Z',
          },
          {
            externalId: 'race-d3',
            startTime: '2027-01-17T00:00:00.000Z',
            endTime: '2027-01-18T00:00:00.000Z',
          },
        ],
      },
      {
        externalId: 'ir-sebring-12',
        name: 'Sebring 12',
        startTime: '2027-03-20T12:00:00.000Z',
        endTime: '2027-03-21T16:00:00.000Z',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        iracingTrackId: 95,
        description: '12 hours of Sebring',
        carClassIds: [101, 103],
        licenseGroup: 4,
        tempValue: 78,
        tempUnits: 0,
        relHumidity: 55,
        skies: 1,
        precipChance: 10,
        durationMins: 720,
        raceWeekNum: 2,
        races: [
          {
            externalId: 'race-s1',
            startTime: '2027-03-20T12:00:00.000Z',
            endTime: '2027-03-21T00:00:00.000Z',
          },
          {
            externalId: 'race-s2',
            startTime: '2027-03-21T04:00:00.000Z',
            endTime: '2027-03-21T16:00:00.000Z',
          },
        ],
      },
    ]

    const pass1DriverStats: Record<number, IRacingMemberInfo> = {
      1001: {
        custId: 1001,
        displayName: 'Alice Driver',
        licenses: {
          sports_car: makeLicense({
            categoryId: 5,
            category: 'sports_car',
            irating: 2450,
            safetyRating: 3.45,
            cpi: 41.23,
          }),
          formula_car: makeLicense({
            categoryId: 6,
            category: 'formula_car',
            categoryName: 'Formula Car',
            irating: 1920,
            safetyRating: 2.89,
            cpi: 33.17,
            licenseLevel: 14,
            groupId: 4,
            groupName: 'Class B',
            color: '00c702',
          }),
        },
      },
      1002: {
        custId: 1002,
        displayName: 'Bob Driver',
        licenses: {
          sports_car: makeLicense({
            categoryId: 5,
            category: 'sports_car',
            irating: 3100,
            safetyRating: 4.12,
            cpi: 58.64,
          }),
          oval: makeLicense({
            categoryId: 1,
            category: 'oval',
            categoryName: 'Oval',
            irating: 1500,
            safetyRating: 3.01,
            cpi: 27.5,
            licenseLevel: 11,
            groupId: 3,
            groupName: 'Class C',
            color: 'feec04',
          }),
        },
      },
      1003: {
        custId: 1003,
        displayName: 'Charlie Driver',
        licenses: {
          sports_car: makeLicense({
            categoryId: 5,
            category: 'sports_car',
            irating: 1650,
            safetyRating: 2.5,
            cpi: 20.1,
          }),
        },
      },
    }

    const pass1TeamRosters: Record<number, IRacingTeamMember[]> = {
      [-330963]: [
        { custId: 1001, displayName: 'Alice Driver', owner: true, admin: true },
        { custId: 1002, displayName: 'Bob Driver', owner: false, admin: false },
        { custId: 2001, displayName: 'External Dan', owner: false, admin: true },
      ],
      [-330964]: [
        { custId: 1002, displayName: 'Bob Driver', owner: true, admin: false },
        { custId: 2001, displayName: 'External Dan', owner: false, admin: false },
      ],
      [-330965]: [{ custId: 1003, displayName: 'Charlie Driver', owner: true, admin: false }],
    }

    mockFetchCarClasses.mockImplementation(async () => pass1CarClasses)
    mockFetchSpecialEvents.mockImplementation(async () => pass1Events)
    mockFetchDriverStats.mockImplementation(async (custId: number) => pass1DriverStats[custId])
    mockFetchTeamMembers.mockImplementation(async (teamId: number) => pass1TeamRosters[teamId])

    const pass1Result = await runIRacingSync(SyncSource.CRON)

    expect(pass1Result.success).toBe(true)
    if (!pass1Result.success) return

    expect(pass1Result.carClassesCount).toBe(3)
    expect(pass1Result.eventsCount).toBe(3)
    // Initial DB bootstrap suppresses new-event notifications
    expect(pass1Result.newEventsCount).toBe(0)
    expect(pass1Result.usersCount).toBe(3)
    expect(pass1Result.teamsCount).toBe(3)
    expect(pass1Result.phaseDurationsMs).toEqual({
      fetchGlobal: expect.any(Number),
      carClasses: expect.any(Number),
      events: expect.any(Number),
      users: expect.any(Number),
      teams: expect.any(Number),
      totalMs: expect.any(Number),
    })
    expect(pass1Result.phaseDurationsMs!.totalMs).toBeGreaterThanOrEqual(0)
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()
    expect(mockFetchTeamMembers).not.toHaveBeenCalledWith(-1)

    // Verify SyncLog row in PostgreSQL
    const pass1Logs = await testPrisma.syncLog.findMany({ orderBy: { startTime: 'asc' } })
    expect(pass1Logs).toHaveLength(1)
    expect(pass1Logs[0]).toMatchObject({
      source: SyncSource.CRON,
      status: SyncStatus.SUCCESS,
      count: 3,
      error: null,
    })
    expect(pass1Logs[0].endTime).toBeInstanceOf(Date)

    // Verify CarClasses, Events, Races, Users, RacerStats, Teams, TeamMembers, Roles
    expect(await testPrisma.carClass.count()).toBe(3)

    const dbDaytona = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir-daytona-24' },
      include: {
        carClasses: { orderBy: { externalId: 'asc' } },
        races: { orderBy: { externalId: 'asc' } },
      },
    })
    expect(dbDaytona.carClasses.map((c) => c.externalId)).toEqual([101, 102])
    expect(dbDaytona.races.map((r) => r.externalId)).toEqual(['race-d1', 'race-d2', 'race-d3'])
    expect(dbDaytona.iracingTrackId).toBe(192)
    expect(dbDaytona.relHumidity).toBeNull()
    expect(dbDaytona.skies).toBeNull()

    const dbSebring = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir-sebring-12' },
      include: {
        carClasses: { orderBy: { externalId: 'asc' } },
        races: { orderBy: { externalId: 'asc' } },
      },
    })
    expect(dbSebring.carClasses.map((c) => c.externalId)).toEqual([101, 103])
    expect(dbSebring.races.map((r) => r.externalId)).toEqual(['race-s1', 'race-s2'])
    expect(dbSebring.iracingTrackId).toBe(95)

    const [dbAlice, dbBob, dbCharlie, dbUnlinked] = await Promise.all([
      testPrisma.user.findUniqueOrThrow({
        where: { id: alice.id },
        include: { racerStats: { orderBy: { categoryId: 'asc' } } },
      }),
      testPrisma.user.findUniqueOrThrow({
        where: { id: bob.id },
        include: { racerStats: { orderBy: { categoryId: 'asc' } } },
      }),
      testPrisma.user.findUniqueOrThrow({
        where: { id: charlie.id },
        include: { racerStats: { orderBy: { categoryId: 'asc' } } },
      }),
      testPrisma.user.findUniqueOrThrow({
        where: { id: unlinkedUser.id },
        include: { racerStats: true },
      }),
    ])
    expect(dbAlice.iracingName).toBe('Alice Driver')
    expect(dbAlice.racerStats).toHaveLength(2)
    expect(dbAlice.racerStats.find((s) => s.categoryId === 5)).toMatchObject({
      irating: 2450,
      safetyRating: 3.45,
      cpi: 41.23,
    })
    expect(dbBob.iracingName).toBe('Bob Driver')
    expect(dbBob.racerStats).toHaveLength(2)
    expect(dbCharlie.iracingName).toBe('Charlie Driver')
    expect(dbCharlie.racerStats).toHaveLength(1)
    expect(dbUnlinked.iracingName).toBeNull()
    expect(dbUnlinked.racerStats).toHaveLength(0)

    const [dbAlpha, dbBeta, dbGamma, dbManual] = await Promise.all([
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamAlpha.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamBeta.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamGamma.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: manualPlaceholderTeam.id },
        include: { teamMembers: true, members: true, roles: true },
      }),
    ])

    expect(dbAlpha.teamMembers.map((m) => m.custId)).toEqual([1001, 1002, 2001])
    expect(dbAlpha.members.map((u) => u.id)).toEqual([alice.id, bob.id])
    expect(
      dbAlpha.roles
        .map((r) => ({ custId: r.teamMember.custId, isOwner: r.isOwner, isAdmin: r.isAdmin }))
        .sort((a, b) => a.custId - b.custId)
    ).toEqual([
      { custId: 1001, isOwner: true, isAdmin: true },
      { custId: 1002, isOwner: false, isAdmin: false },
      { custId: 2001, isOwner: false, isAdmin: true },
    ])

    expect(dbBeta.teamMembers.map((m) => m.custId)).toEqual([1002, 2001])
    expect(dbBeta.members.map((u) => u.id)).toEqual([bob.id])
    expect(
      dbBeta.roles
        .map((r) => ({ custId: r.teamMember.custId, isOwner: r.isOwner, isAdmin: r.isAdmin }))
        .sort((a, b) => a.custId - b.custId)
    ).toEqual([
      { custId: 1002, isOwner: true, isAdmin: false },
      { custId: 2001, isOwner: false, isAdmin: false },
    ])

    expect(dbGamma.teamMembers.map((m) => m.custId)).toEqual([1003])
    expect(dbGamma.members.map((u) => u.id)).toEqual([charlie.id])

    expect(dbManual.teamMembers).toHaveLength(0)
    expect(dbManual.members).toHaveLength(0)
    expect(dbManual.roles).toHaveLength(0)

    // -----------------------------------------------------------------------
    // Pass 2: Identical Re-Sync = True No-Op
    // -----------------------------------------------------------------------
    const pass1Snapshot = await captureUpdatedAtSnapshot(testPrisma)
    await waitForTimestampTick()
    vi.clearAllMocks()

    const pass2Result = await runIRacingSync(SyncSource.CRON)
    expect(pass2Result.success).toBe(true)
    if (!pass2Result.success) return

    expect(pass2Result.newEventsCount).toBe(0)
    expect(pass2Result.teamsCount).toBe(3)
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()
    expect(mockFetchTeamMembers).not.toHaveBeenCalledWith(-1)

    const pass2Snapshot = await captureUpdatedAtSnapshot(testPrisma)

    // Zero unintended updates across every table
    expect(pass2Snapshot.carClasses).toEqual(pass1Snapshot.carClasses)
    expect(pass2Snapshot.events).toEqual(pass1Snapshot.events)
    expect(pass2Snapshot.races).toEqual(pass1Snapshot.races)
    expect(pass2Snapshot.users).toEqual(pass1Snapshot.users)
    expect(pass2Snapshot.racerStats).toEqual(pass1Snapshot.racerStats)
    expect(pass2Snapshot.teams).toEqual(pass1Snapshot.teams)
    expect(pass2Snapshot.teamMembers).toEqual(pass1Snapshot.teamMembers)
    expect(pass2Snapshot.teamMemberRoles).toEqual(pass1Snapshot.teamMemberRoles)

    const pass2Logs = await testPrisma.syncLog.findMany({ orderBy: { startTime: 'asc' } })
    expect(pass2Logs).toHaveLength(2)
    expect(pass2Logs[1].status).toBe(SyncStatus.SUCCESS)

    // -----------------------------------------------------------------------
    // Pass 3: Targeted Deltas + Per-User & Per-Team Error Isolation
    // -----------------------------------------------------------------------
    await waitForTimestampTick()
    vi.clearAllMocks()

    const pass3CarClasses: IRacingCarClass[] = [
      { carClassId: 101, name: 'GT3 Endurance Class', shortName: 'GT3' }, // renamed
      { carClassId: 102, name: 'IMSA GTP', shortName: 'GTP' }, // unchanged
      { carClassId: 103, name: 'LMP2 Class', shortName: 'LMP2' }, // unchanged
      { carClassId: 104, name: 'GT4 Class', shortName: 'GT4' }, // added
    ]

    const pass3Events: IRacingEvent[] = [
      // Daytona: metadata & carClasses unchanged; race-d1 times updated; race-d4 added;
      // race-d2 and race-d3 unchanged (exercises race-only fast path).
      {
        ...pass1Events[0],
        races: [
          {
            externalId: 'race-d1',
            startTime: '2027-01-16T14:00:00.000Z',
            endTime: '2027-01-17T14:00:00.000Z',
          },
          {
            externalId: 'race-d2',
            startTime: '2027-01-16T17:00:00.000Z',
            endTime: '2027-01-17T17:00:00.000Z',
          },
          {
            externalId: 'race-d3',
            startTime: '2027-01-17T00:00:00.000Z',
            endTime: '2027-01-18T00:00:00.000Z',
          },
          {
            externalId: 'race-d4',
            startTime: '2027-01-17T08:00:00.000Z',
            endTime: '2027-01-18T08:00:00.000Z',
          },
        ],
      },
      // Sebring: carClasses changed ([101, 103] -> [101, 104]); races unchanged.
      {
        ...pass1Events[2],
        carClassIds: [101, 104],
      },
      // Brand-new future event -> triggers new-event notification
      {
        externalId: 'ir-spa-24',
        name: 'Spa 24',
        startTime: '2027-07-10T12:00:00.000Z',
        endTime: '2027-07-11T12:00:00.000Z',
        track: 'Circuit de Spa-Francorchamps',
        trackConfig: 'Grand Prix Pits',
        iracingTrackId: 163,
        description: '24 Hours of Spa',
        carClassIds: [101],
        durationMins: 1440,
        races: [
          {
            externalId: 'race-spa-1',
            startTime: '2027-07-10T12:00:00.000Z',
            endTime: '2027-07-11T12:00:00.000Z',
          },
        ],
      },
    ]

    mockFetchCarClasses.mockImplementation(async () => pass3CarClasses)
    mockFetchSpecialEvents.mockImplementation(async () => pass3Events)

    // Users:
    // - Alice (1001): iracingName changed + sports_car changed; formula_car unchanged
    // - Bob (1002): completely unchanged
    // - Charlie (1003): throws -> per-user error isolation
    mockFetchDriverStats.mockImplementation(async (custId: number) => {
      if (custId === 1003) {
        throw new Error('iRacing 503 for Charlie')
      }
      if (custId === 1001) {
        return {
          custId: 1001,
          displayName: 'Alice Pro',
          licenses: {
            sports_car: makeLicense({
              categoryId: 5,
              category: 'sports_car',
              irating: 2600,
              safetyRating: 3.82,
              cpi: 41.23,
            }),
            formula_car: pass1DriverStats[1001].licenses.formula_car,
          },
        }
      }
      return pass1DriverStats[custId]
    })

    // Teams:
    // - teamAlpha (-330963): rename overlapping member 2001, remove Bob (1002),
    //   add External Eve (2002), flip Alice admin true->false & Dan admin true->false
    // - teamBeta (-330964): same members & roles (2001 has updated displayName)
    // - teamGamma (-330965): throws -> per-team error isolation
    mockFetchTeamMembers.mockImplementation(async (teamId: number) => {
      if (teamId === -330965) {
        throw new Error('iRacing 500 for Gamma')
      }
      if (teamId === -330963) {
        return [
          { custId: 1001, displayName: 'Alice Driver', owner: true, admin: false },
          { custId: 2001, displayName: 'Dan Updated', owner: false, admin: false },
          { custId: 2002, displayName: 'External Eve', owner: false, admin: true },
        ]
      }
      if (teamId === -330964) {
        return [
          { custId: 1002, displayName: 'Bob Driver', owner: true, admin: false },
          { custId: 2001, displayName: 'Dan Updated', owner: false, admin: false },
        ]
      }
      return []
    })

    vi.setSystemTime(getTodayPTTime(16))
    const pass3Result = await runIRacingSync(SyncSource.CRON)
    expect(pass3Result.success).toBe(true)
    if (!pass3Result.success) return

    expect(pass3Result.carClassesCount).toBe(4)
    expect(pass3Result.eventsCount).toBe(3)
    expect(pass3Result.newEventsCount).toBe(1)
    expect(pass3Result.usersCount).toBe(3)
    // Alpha & Beta succeeded; Gamma failed and was isolated
    expect(pass3Result.teamsCount).toBe(2)

    expect(mockSendNewEventsNotification).toHaveBeenCalledTimes(1)
    expect(mockSendNewEventsNotification).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'Spa 24', track: 'Circuit de Spa-Francorchamps' }),
    ])
    const [daytonaAfterPass3, spaAfterPass3] = await Promise.all([
      testPrisma.event.findUniqueOrThrow({ where: { externalId: 'ir-daytona-24' } }),
      testPrisma.event.findUniqueOrThrow({ where: { externalId: 'ir-spa-24' } }),
    ])
    expect(daytonaAfterPass3.discoveryNotifiedAt?.getTime()).toBe(0)
    expect(spaAfterPass3.discoveryNotifiedAt).not.toBeNull()
    expect(mockFetchTeamMembers).not.toHaveBeenCalledWith(-1)

    const pass3Snapshot = await captureUpdatedAtSnapshot(testPrisma)

    // --- CarClasses assertions ---
    expect(await testPrisma.carClass.count()).toBe(4)
    const renamedGt3 = await testPrisma.carClass.findUniqueOrThrow({ where: { externalId: 101 } })
    expect(renamedGt3.name).toBe('GT3 Endurance Class')
    expect(pass3Snapshot.carClasses.get(101)!).toBeGreaterThan(pass1Snapshot.carClasses.get(101)!)
    expect(pass3Snapshot.carClasses.get(102)).toBe(pass1Snapshot.carClasses.get(102))
    expect(pass3Snapshot.carClasses.get(103)).toBe(pass1Snapshot.carClasses.get(103))
    expect(pass3Snapshot.carClasses.has(104)).toBe(true)

    // --- Events & Races assertions ---
    // Daytona metadata & carClasses were unchanged -> Event row untouched!
    expect(pass3Snapshot.events.get('ir-daytona-24')).toBe(
      pass1Snapshot.events.get('ir-daytona-24')
    )
    // race-d1 updated, race-d2 & race-d3 untouched, race-d4 created
    const updatedRaceD1 = await testPrisma.race.findUniqueOrThrow({
      where: { externalId: 'race-d1' },
    })
    expect(updatedRaceD1.startTime.toISOString()).toBe('2027-01-16T14:00:00.000Z')
    expect(updatedRaceD1.endTime.toISOString()).toBe('2027-01-17T14:00:00.000Z')
    expect(pass3Snapshot.races.get('race-d1')!).toBeGreaterThan(pass1Snapshot.races.get('race-d1')!)
    expect(pass3Snapshot.races.get('race-d2')).toBe(pass1Snapshot.races.get('race-d2'))
    expect(pass3Snapshot.races.get('race-d3')).toBe(pass1Snapshot.races.get('race-d3'))
    expect(pass3Snapshot.races.has('race-d4')).toBe(true)

    // Sebring carClasses updated to [101, 104]; its races untouched
    const dbSebringPass3 = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir-sebring-12' },
      include: { carClasses: { orderBy: { externalId: 'asc' } } },
    })
    expect(dbSebringPass3.carClasses.map((c) => c.externalId)).toEqual([101, 104])
    expect(pass3Snapshot.races.get('race-s1')).toBe(pass1Snapshot.races.get('race-s1'))
    expect(pass3Snapshot.races.get('race-s2')).toBe(pass1Snapshot.races.get('race-s2'))

    // Spa 24 created
    const dbSpa = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir-spa-24' },
      include: { carClasses: true, races: true },
    })
    expect(dbSpa.iracingTrackId).toBe(163)
    expect(dbSpa.carClasses.map((c) => c.externalId)).toEqual([101])
    expect(dbSpa.races.map((r) => r.externalId)).toEqual(['race-spa-1'])

    // --- Users & RacerStats assertions ---
    const [aliceP3, bobP3, charlieP3] = await Promise.all([
      testPrisma.user.findUniqueOrThrow({
        where: { id: alice.id },
        include: { racerStats: true },
      }),
      testPrisma.user.findUniqueOrThrow({
        where: { id: bob.id },
        include: { racerStats: true },
      }),
      testPrisma.user.findUniqueOrThrow({
        where: { id: charlie.id },
        include: { racerStats: true },
      }),
    ])
    // Alice updated (iracingName + sports_car), formula_car untouched
    expect(aliceP3.iracingName).toBe('Alice Pro')
    expect(pass3Snapshot.users.get('alice@example.com')!).toBeGreaterThan(
      pass1Snapshot.users.get('alice@example.com')!
    )
    expect(aliceP3.racerStats.find((s) => s.categoryId === 5)).toMatchObject({
      irating: 2600,
      safetyRating: 3.82,
    })
    expect(pass3Snapshot.racerStats.get(`${alice.id}:5`)!).toBeGreaterThan(
      pass1Snapshot.racerStats.get(`${alice.id}:5`)!
    )
    expect(pass3Snapshot.racerStats.get(`${alice.id}:6`)).toBe(
      pass1Snapshot.racerStats.get(`${alice.id}:6`)
    )

    // Bob completely untouched
    expect(bobP3.iracingName).toBe('Bob Driver')
    expect(pass3Snapshot.users.get('bob@example.com')).toBe(
      pass1Snapshot.users.get('bob@example.com')
    )
    expect(pass3Snapshot.racerStats.get(`${bob.id}:5`)).toBe(
      pass1Snapshot.racerStats.get(`${bob.id}:5`)
    )
    expect(pass3Snapshot.racerStats.get(`${bob.id}:1`)).toBe(
      pass1Snapshot.racerStats.get(`${bob.id}:1`)
    )

    // Charlie preserved untouched despite fetchDriverStats throwing
    expect(charlieP3.iracingName).toBe('Charlie Driver')
    expect(pass3Snapshot.users.get('charlie@example.com')).toBe(
      pass1Snapshot.users.get('charlie@example.com')
    )
    expect(pass3Snapshot.racerStats.get(`${charlie.id}:5`)).toBe(
      pass1Snapshot.racerStats.get(`${charlie.id}:5`)
    )

    // Unlinked user untouched
    expect(pass3Snapshot.users.get('unlinked@example.com')).toBe(
      pass1Snapshot.users.get('unlinked@example.com')
    )

    // --- Teams, TeamMembers & TeamMemberRoles assertions ---
    const [danP3, eveP3] = await Promise.all([
      testPrisma.teamMember.findUniqueOrThrow({ where: { custId: 2001 } }),
      testPrisma.teamMember.findUniqueOrThrow({ where: { custId: 2002 } }),
    ])
    expect(danP3.displayName).toBe('Dan Updated')
    expect(eveP3.displayName).toBe('External Eve')
    expect(pass3Snapshot.teamMembers.get(2001)!).toBeGreaterThan(
      pass1Snapshot.teamMembers.get(2001)!
    )
    expect(pass3Snapshot.teamMembers.get(1001)).toBe(pass1Snapshot.teamMembers.get(1001))
    expect(pass3Snapshot.teamMembers.get(1002)).toBe(pass1Snapshot.teamMembers.get(1002))
    expect(pass3Snapshot.teamMembers.get(1003)).toBe(pass1Snapshot.teamMembers.get(1003))

    const [alphaP3, betaP3, gammaP3, manualP3] = await Promise.all([
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamAlpha.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamBeta.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: teamGamma.id },
        include: {
          teamMembers: { orderBy: { custId: 'asc' } },
          members: { orderBy: { email: 'asc' } },
          roles: { include: { teamMember: true } },
        },
      }),
      testPrisma.team.findUniqueOrThrow({
        where: { id: manualPlaceholderTeam.id },
        include: { teamMembers: true, members: true, roles: true },
      }),
    ])

    // teamAlpha: Bob removed, Eve added, roles flipped
    expect(alphaP3.teamMembers.map((m) => m.custId)).toEqual([1001, 2001, 2002])
    expect(alphaP3.members.map((u) => u.id)).toEqual([alice.id])
    expect(
      alphaP3.roles
        .map((r) => ({ custId: r.teamMember.custId, isOwner: r.isOwner, isAdmin: r.isAdmin }))
        .sort((a, b) => a.custId - b.custId)
    ).toEqual([
      { custId: 1001, isOwner: true, isAdmin: false },
      { custId: 2001, isOwner: false, isAdmin: false },
      { custId: 2002, isOwner: false, isAdmin: true },
    ])
    // Prisma implicit M:N relation-only updates do not bump Team.updatedAt, so verify
    // that teamAlpha's TeamMemberRole rows were recreated with newer timestamps.
    for (const role of alphaP3.roles) {
      const key = `${teamAlpha.id}:${role.teamMemberId}`
      const prevRole = pass1Snapshot.teamMemberRoles.get(key)
      expect(role.updatedAt.getTime()).toBeGreaterThan(pass1Snapshot.teams.get(-330963)!)
      if (prevRole) {
        expect(role.id).not.toBe(prevRole.id)
        expect(role.updatedAt.getTime()).toBeGreaterThan(prevRole.updatedAt)
      }
    }

    // teamBeta: roster & roles unchanged (even though shared member 2001 was renamed)
    expect(betaP3.teamMembers.map((m) => ({ custId: m.custId, name: m.displayName }))).toEqual([
      { custId: 1002, name: 'Bob Driver' },
      { custId: 2001, name: 'Dan Updated' },
    ])
    expect(betaP3.members.map((u) => u.id)).toEqual([bob.id])
    expect(pass3Snapshot.teams.get(-330964)).toBe(pass1Snapshot.teams.get(-330964))
    for (const role of betaP3.roles) {
      const key = `${teamBeta.id}:${role.teamMemberId}`
      expect(pass3Snapshot.teamMemberRoles.get(key)).toEqual(pass1Snapshot.teamMemberRoles.get(key))
    }

    // teamGamma: preserved untouched despite fetchTeamMembers throwing
    expect(gammaP3.teamMembers.map((m) => m.custId)).toEqual([1003])
    expect(gammaP3.members.map((u) => u.id)).toEqual([charlie.id])
    expect(pass3Snapshot.teams.get(-330965)).toBe(pass1Snapshot.teams.get(-330965))
    for (const role of gammaP3.roles) {
      const key = `${teamGamma.id}:${role.teamMemberId}`
      expect(pass3Snapshot.teamMemberRoles.get(key)).toEqual(pass1Snapshot.teamMemberRoles.get(key))
    }

    // Manual placeholder team completely untouched across all 3 passes
    expect(manualP3.teamMembers).toHaveLength(0)
    expect(manualP3.members).toHaveLength(0)
    expect(manualP3.roles).toHaveLength(0)
    expect(pass3Snapshot.teams.get(-1)).toBe(pass1Snapshot.teams.get(-1))
  })

  it('runs standalone syncUserStats through seed -> identical no-op -> targeted delta against real PostgreSQL', async () => {
    const user = await testPrisma.user.create({
      data: {
        email: 'solo-driver@example.com',
        name: 'Solo Driver',
        role: UserRole.USER,
        iracingCustomerId: 5001,
      },
    })

    const initialPayload: IRacingMemberInfo = {
      custId: 5001,
      displayName: 'Solo iRacer',
      licenses: {
        sports_car: makeLicense({
          categoryId: 5,
          category: 'sports_car',
          irating: 2200,
          safetyRating: 3.77,
          cpi: 44.55,
        }),
        formula_car: makeLicense({
          categoryId: 6,
          category: 'formula_car',
          categoryName: 'Formula Car',
          irating: 1850,
          safetyRating: 2.95,
          cpi: 31.12,
        }),
      },
    }

    // Pass 1: Seed
    mockFetchDriverStats.mockResolvedValueOnce(initialPayload)
    const seedResult = await syncUserStats(user.id)
    expect(seedResult).toEqual({ success: true, count: 2 })
    expect(mockRevalidatePath).toHaveBeenCalledWith('/roster')
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/users/${user.id}`)

    const pass1Snap = await captureUpdatedAtSnapshot(testPrisma)

    // Pass 2: Identical no-op
    await waitForTimestampTick()
    vi.clearAllMocks()
    mockFetchDriverStats.mockResolvedValueOnce(initialPayload)

    const noopResult = await syncUserStats(user.id)
    expect(noopResult).toEqual({ success: true, count: 2 })

    const pass2Snap = await captureUpdatedAtSnapshot(testPrisma)
    expect(pass2Snap.users.get('solo-driver@example.com')).toBe(
      pass1Snap.users.get('solo-driver@example.com')
    )
    expect(pass2Snap.racerStats.get(`${user.id}:5`)).toBe(pass1Snap.racerStats.get(`${user.id}:5`))
    expect(pass2Snap.racerStats.get(`${user.id}:6`)).toBe(pass1Snap.racerStats.get(`${user.id}:6`))

    // Pass 3: Targeted delta (only formula_car changes; iracingName and sports_car unchanged)
    await waitForTimestampTick()
    vi.clearAllMocks()
    mockFetchDriverStats.mockResolvedValueOnce({
      ...initialPayload,
      licenses: {
        ...initialPayload.licenses,
        formula_car: makeLicense({
          categoryId: 6,
          category: 'formula_car',
          categoryName: 'Formula Car',
          irating: 2050,
          safetyRating: 2.95,
          cpi: 35.89,
        }),
      },
    })

    const deltaResult = await syncUserStats(user.id)
    expect(deltaResult).toEqual({ success: true, count: 2 })

    const pass3Snap = await captureUpdatedAtSnapshot(testPrisma)
    expect(pass3Snap.users.get('solo-driver@example.com')).toBe(
      pass1Snap.users.get('solo-driver@example.com')
    )
    expect(pass3Snap.racerStats.get(`${user.id}:5`)).toBe(pass1Snap.racerStats.get(`${user.id}:5`))
    expect(pass3Snap.racerStats.get(`${user.id}:6`)!).toBeGreaterThan(
      pass1Snap.racerStats.get(`${user.id}:6`)!
    )

    const updatedFormula = await testPrisma.racerStats.findUniqueOrThrow({
      where: { userId_categoryId: { userId: user.id, categoryId: 6 } },
    })
    expect(updatedFormula.irating).toBe(2050)
    expect(updatedFormula.cpi).toBe(35.89)
  })

  it('runs standalone syncSingleTeamMembers through seed -> identical no-op -> targeted delta -> empty roster guard against real PostgreSQL', async () => {
    const [u1, u2] = await Promise.all([
      testPrisma.user.create({
        data: {
          email: 't1@example.com',
          name: 'Team User 1',
          role: UserRole.USER,
          iracingCustomerId: 6001,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 't2@example.com',
          name: 'Team User 2',
          role: UserRole.USER,
          iracingCustomerId: 6002,
        },
      }),
    ])

    // Brand-new negative-ID team with zero initial teamMembers (initial linking flow)
    const team = await testPrisma.team.create({
      data: {
        name: 'Standalone Sync Team',
        iracingTeamId: -440001,
      },
    })

    const initialRoster: IRacingTeamMember[] = [
      { custId: 6001, displayName: 'Driver One', owner: true, admin: false },
      { custId: 6002, displayName: 'Driver Two', owner: false, admin: true },
      { custId: 6003, displayName: 'External Three', owner: false, admin: false },
    ]

    // Pass 1: Seed
    mockFetchTeamMembers.mockResolvedValueOnce(initialRoster)
    const seedResult = await syncSingleTeamMembers(team.id, -440001)
    expect(seedResult).toEqual({ synced: true, memberCount: 3 })

    const seededTeam = await testPrisma.team.findUniqueOrThrow({
      where: { id: team.id },
      include: {
        teamMembers: { orderBy: { custId: 'asc' } },
        members: { orderBy: { email: 'asc' } },
        roles: { include: { teamMember: true } },
      },
    })
    expect(seededTeam.teamMembers.map((m) => m.custId)).toEqual([6001, 6002, 6003])
    expect(seededTeam.members.map((u) => u.id)).toEqual([u1.id, u2.id])
    expect(
      seededTeam.roles
        .map((r) => ({ custId: r.teamMember.custId, isOwner: r.isOwner, isAdmin: r.isAdmin }))
        .sort((a, b) => a.custId - b.custId)
    ).toEqual([
      { custId: 6001, isOwner: true, isAdmin: false },
      { custId: 6002, isOwner: false, isAdmin: true },
      { custId: 6003, isOwner: false, isAdmin: false },
    ])

    const pass1Snap = await captureUpdatedAtSnapshot(testPrisma)

    // Pass 2: Identical no-op
    await waitForTimestampTick()
    mockFetchTeamMembers.mockResolvedValueOnce(initialRoster)
    const noopResult = await syncSingleTeamMembers(team.id, -440001)
    expect(noopResult).toEqual({ synced: true, memberCount: 3 })

    const pass2Snap = await captureUpdatedAtSnapshot(testPrisma)
    expect(pass2Snap.teams).toEqual(pass1Snap.teams)
    expect(pass2Snap.teamMembers).toEqual(pass1Snap.teamMembers)
    expect(pass2Snap.teamMemberRoles).toEqual(pass1Snap.teamMemberRoles)

    // Pass 3: Targeted delta (remove 6002, rename 6003, add 6004, flip 6001 admin)
    await waitForTimestampTick()
    mockFetchTeamMembers.mockResolvedValueOnce([
      { custId: 6001, displayName: 'Driver One', owner: true, admin: true },
      { custId: 6003, displayName: 'External Three Renamed', owner: false, admin: false },
      { custId: 6004, displayName: 'External Four', owner: false, admin: false },
    ])
    const deltaResult = await syncSingleTeamMembers(team.id, -440001)
    expect(deltaResult).toEqual({ synced: true, memberCount: 3 })

    const pass3Snap = await captureUpdatedAtSnapshot(testPrisma)
    expect(pass3Snap.teamMembers.get(6001)).toBe(pass1Snap.teamMembers.get(6001))
    expect(pass3Snap.teamMembers.get(6003)!).toBeGreaterThan(pass1Snap.teamMembers.get(6003)!)
    expect(pass3Snap.teamMembers.has(6004)).toBe(true)

    const deltaTeam = await testPrisma.team.findUniqueOrThrow({
      where: { id: team.id },
      include: {
        teamMembers: { orderBy: { custId: 'asc' } },
        members: { orderBy: { email: 'asc' } },
        roles: { include: { teamMember: true } },
      },
    })
    for (const role of deltaTeam.roles) {
      const key = `${team.id}:${role.teamMemberId}`
      const prevRole = pass1Snap.teamMemberRoles.get(key)
      expect(role.updatedAt.getTime()).toBeGreaterThan(pass1Snap.teams.get(-440001)!)
      if (prevRole) {
        expect(role.id).not.toBe(prevRole.id)
        expect(role.updatedAt.getTime()).toBeGreaterThan(prevRole.updatedAt)
      }
    }
    expect(deltaTeam.teamMembers.map((m) => ({ custId: m.custId, name: m.displayName }))).toEqual([
      { custId: 6001, name: 'Driver One' },
      { custId: 6003, name: 'External Three Renamed' },
      { custId: 6004, name: 'External Four' },
    ])
    expect(deltaTeam.members.map((u) => u.id)).toEqual([u1.id])
    expect(
      deltaTeam.roles
        .map((r) => ({ custId: r.teamMember.custId, isOwner: r.isOwner, isAdmin: r.isAdmin }))
        .sort((a, b) => a.custId - b.custId)
    ).toEqual([
      { custId: 6001, isOwner: true, isAdmin: true },
      { custId: 6003, isOwner: false, isAdmin: false },
      { custId: 6004, isOwner: false, isAdmin: false },
    ])

    // Pass 4: Empty roster guard preserves cached memberships
    await waitForTimestampTick()
    mockFetchTeamMembers.mockResolvedValueOnce([])
    const emptyResult = await syncSingleTeamMembers(team.id, -440001)
    expect(emptyResult).toEqual({ synced: false, memberCount: 0 })

    const pass4Snap = await captureUpdatedAtSnapshot(testPrisma)
    expect(pass4Snap.teams.get(-440001)).toBe(pass3Snap.teams.get(-440001))
    expect(pass4Snap.teamMemberRoles).toEqual(pass3Snap.teamMemberRoles)
  })

  it('retroactively qualifies INSUFFICIENT_SRG_DRIVERS results and updates Registration.resultOutcome when a non-User TeamMember joins an official SRG team during runIRacingSync (#406)', async () => {
    const carClass = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const alice = await testPrisma.user.create({
      data: {
        email: 'alice-sync-pathb@example.com',
        name: 'Alice',
        role: UserRole.USER,
        iracingCustomerId: 1001,
        iracingName: 'Alice Driver',
      },
    })
    // Official SRG team starts with 0 TeamMembers (`isManualPlaceholder: false`) — must still be synced!
    const officialTeam = await testPrisma.team.create({
      data: {
        name: 'SRG Blue Sync',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
      },
    })

    const event = await testPrisma.event.create({
      data: {
        name: 'Watkins Glen 6h',
        track: 'Watkins Glen International',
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
        teamId: officialTeam.id,
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
    })

    // Stored result has Alice (1001) + Unregistered Dave (9009) -> INSUFFICIENT_SRG_DRIVERS
    const raceResult = await testPrisma.raceResult.create({
      data: {
        subsessionId: 89100001,
        iracingTeamId: -330963,
        raceId: race.id,
        eventId: event.id,
        teamId: officialTeam.id,
        carClassId: carClass.id,
        eventName: 'Watkins Glen 6h',
        seriesName: 'iRacing Endurance Series',
        trackName: 'Watkins Glen International',
        carClassName: 'GT3 Class',
        teamName: 'SRG Blue Sync',
        startTime: new Date('2026-06-20T12:00:00Z'),
        finishPosition: 4,
        finishPositionInClass: 2,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 180,
        incidents: 6,
        isDisqualified: false,
        isFinished: true,
        isOfficial: true,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        source: RaceResultSource.AUTO_SYNC,
        drivers: {
          create: [
            {
              custId: 1001,
              userId: alice.id,
              displayName: 'Alice Driver',
              lapsComplete: 100,
              incidents: 2,
            },
            {
              custId: 9009,
              userId: null,
              displayName: 'Dave Teammate',
              lapsComplete: 80,
              incidents: 4,
            },
          ],
        },
      },
    })

    mockFetchCarClasses.mockResolvedValueOnce([])
    mockFetchSpecialEvents.mockResolvedValueOnce([])
    mockFetchDriverStats.mockResolvedValueOnce({
      custId: 1001,
      displayName: 'Alice Driver',
      licenses: {},
    })
    // Dave (9009, NO planner User account) joins/rejoins SRG Blue Sync on iRacing
    mockFetchTeamMembers.mockResolvedValueOnce([
      { custId: 1001, displayName: 'Alice Driver', owner: true, admin: false },
      { custId: 9009, displayName: 'Dave Teammate', owner: false, admin: false },
    ])

    const syncRes = await runIRacingSync(SyncSource.CRON)
    expect(syncRes.success).toBe(true)

    const updatedResult = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: raceResult.id },
      include: { drivers: { orderBy: { custId: 'asc' } } },
    })
    expect(updatedResult.countsForParticipation).toBe(true)
    expect(updatedResult.qualificationReason).toBe(ParticipationQualification.QUALIFIED)
    expect(updatedResult.drivers.find((d) => d.custId === 9009)?.userId).toBeNull()

    const updatedRegAlice = await testPrisma.registration.findUniqueOrThrow({
      where: { id: regAlice.id },
    })
    expect(updatedRegAlice.resultOutcome).toBe(RegistrationOutcome.VERIFIED)
    expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
  })

  it('reconciles a replaced upcoming season (ir_573_6819_w0 -> ir_573_6820_w0) in place, preserving Event/Race IDs, registrations, RaceTeams, Discord threads, iRacePlan links, and pins without duplicate notifications', async () => {
    const baseFutureMs = Date.now() + 30 * 24 * 60 * 60 * 1000
    const slot1Start = new Date(baseFutureMs).toISOString()
    const slot1End = new Date(baseFutureMs + 4 * 60 * 60 * 1000).toISOString()
    const slot2Start = new Date(baseFutureMs + 9 * 60 * 60 * 1000).toISOString()
    const slot2End = new Date(baseFutureMs + 13 * 60 * 60 * 1000).toISOString()

    const driver = await testPrisma.user.create({
      data: {
        email: 'driver-adopt@example.com',
        name: 'Driver Adopt',
        role: UserRole.USER,
      },
    })
    const team = await testPrisma.team.create({
      data: {
        name: 'SRG Adopt Team',
        iracingTeamId: -330999,
        isManualPlaceholder: false,
      },
    })

    // Seed initial sync with season 6819
    mockFetchCarClasses.mockResolvedValue([
      { carClassId: 101, name: 'GT3 Class', shortName: 'GT3' },
    ])
    mockFetchSpecialEvents.mockResolvedValueOnce([
      {
        externalId: 'ir_573_6819_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot2End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        tempValue: 73,
        durationMins: 240,
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6819,
        carClassIds: [101],
        races: [
          { externalId: 'ir_573_6819_w0_s0', startTime: slot1Start, endTime: slot1End },
          { externalId: 'ir_573_6819_w0_s1', startTime: slot2Start, endTime: slot2End },
        ],
      },
    ])

    const seedSync = await runIRacingSync(SyncSource.CRON)
    expect(seedSync.success).toBe(true)
    mockSendNewEventsNotification.mockClear()

    const initialEvent = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir_573_6819_w0' },
      include: {
        races: { orderBy: { startTime: 'asc' } },
        carClasses: true,
      },
    })
    const [race1, race2] = initialEvent.races
    const carClass = initialEvent.carClasses[0]

    // Attach pinned state, Discord event thread, RaceTeam (+ iRacePlan URL), and Registration
    const pinnedAt = new Date(baseFutureMs - 24 * 60 * 60 * 1000)
    await testPrisma.event.update({
      where: { id: initialEvent.id },
      data: {
        pinnedAt,
        pinNote: 'VIR PCC weekend',
        discordTeamsThreadId: 'discord-evt-thread-573',
      },
    })

    const raceTeam = await testPrisma.raceTeam.create({
      data: {
        raceId: race1.id,
        teamId: team.id,
        carClassId: carClass.id,
        discordThreadId: 'discord-team-thread-573',
        iracePlanUrl: 'https://iraceplan.com/plannings/999',
      },
    })

    const registration = await testPrisma.registration.create({
      data: {
        userId: driver.id,
        raceId: race1.id,
        carClassId: carClass.id,
        teamId: team.id,
        raceTeamId: raceTeam.id,
      },
    })

    // Replacement sync: season 6819 disappears, season 6820 appears for same series/track/timeslots with tempValue 74
    mockFetchSpecialEvents.mockResolvedValueOnce([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot2End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        tempValue: 74,
        durationMins: 240,
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6820,
        carClassIds: [101],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: slot1Start, endTime: slot1End },
          { externalId: 'ir_573_6820_w0_s1', startTime: slot2Start, endTime: slot2End },
        ],
      },
    ])

    const replacementSync = await runIRacingSync(SyncSource.CRON)
    expect(replacementSync).toMatchObject({
      success: true,
      eventsCount: 1,
      newEventsCount: 0,
    })
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()

    // Event and Races adopted in place without creating duplicates
    expect(await testPrisma.event.count()).toBe(1)
    expect(await testPrisma.race.count()).toBe(2)

    const adoptedEvent = await testPrisma.event.findUniqueOrThrow({
      where: { id: initialEvent.id },
      include: {
        races: { orderBy: { startTime: 'asc' } },
      },
    })
    expect(adoptedEvent.externalId).toBe('ir_573_6820_w0')
    expect(adoptedEvent.seasonId).toBe(6820)
    expect(adoptedEvent.tempValue).toBe(74)
    expect(adoptedEvent.pinnedAt?.toISOString()).toBe(pinnedAt.toISOString())
    expect(adoptedEvent.pinNote).toBe('VIR PCC weekend')
    expect(adoptedEvent.discordTeamsThreadId).toBe('discord-evt-thread-573')

    expect(adoptedEvent.races[0].id).toBe(race1.id)
    expect(adoptedEvent.races[0].externalId).toBe('ir_573_6820_w0_s0')
    expect(adoptedEvent.races[1].id).toBe(race2.id)
    expect(adoptedEvent.races[1].externalId).toBe('ir_573_6820_w0_s1')

    const preservedRaceTeam = await testPrisma.raceTeam.findUniqueOrThrow({
      where: { id: raceTeam.id },
    })
    expect(preservedRaceTeam.raceId).toBe(race1.id)
    expect(preservedRaceTeam.discordThreadId).toBe('discord-team-thread-573')
    expect(preservedRaceTeam.iracePlanUrl).toBe('https://iraceplan.com/plannings/999')

    const preservedReg = await testPrisma.registration.findUniqueOrThrow({
      where: { id: registration.id },
    })
    expect(preservedReg.raceId).toBe(race1.id)
    expect(preservedReg.raceTeamId).toBe(raceTeam.id)

    // Subsequent identical sync with 6820 is a true no-op
    await waitForTimestampTick()
    const beforeNoopSnap = await captureUpdatedAtSnapshot(testPrisma)
    mockFetchSpecialEvents.mockResolvedValueOnce([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot2End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        tempValue: 74,
        durationMins: 240,
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6820,
        carClassIds: [101],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: slot1Start, endTime: slot1End },
          { externalId: 'ir_573_6820_w0_s1', startTime: slot2Start, endTime: slot2End },
        ],
      },
    ])

    const noopSync = await runIRacingSync(SyncSource.CRON)
    expect(noopSync).toMatchObject({ success: true, eventsCount: 1, newEventsCount: 0 })
    const afterNoopSnap = await captureUpdatedAtSnapshot(testPrisma)
    expect(afterNoopSnap.events.get('ir_573_6820_w0')).toBe(
      beforeNoopSnap.events.get('ir_573_6820_w0')
    )
    expect(afterNoopSnap.races.get('ir_573_6820_w0_s0')).toBe(
      beforeNoopSnap.races.get('ir_573_6820_w0_s0')
    )
    expect(afterNoopSnap.races.get('ir_573_6820_w0_s1')).toBe(
      beforeNoopSnap.races.get('ir_573_6820_w0_s1')
    )
  })

  it('reconciles Tier 2 majority-timeslots replacement (preserving dropped slots, restoring them later without P2002, updating carClasses, isolating anchor events, and notifying only genuinely new events)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(getTodayPTTime(16))

    const baseFutureMs = Date.now() + 40 * 24 * 60 * 60 * 1000
    const s0Start = new Date(baseFutureMs).toISOString()
    const s0End = new Date(baseFutureMs + 4 * 60 * 60 * 1000).toISOString()
    const s1Start = new Date(baseFutureMs + 6 * 60 * 60 * 1000).toISOString()
    const s1End = new Date(baseFutureMs + 10 * 60 * 60 * 1000).toISOString()
    const s1UpdatedEnd = new Date(baseFutureMs + 11 * 60 * 60 * 1000).toISOString()
    const s2Start = new Date(baseFutureMs + 12 * 60 * 60 * 1000).toISOString()
    const s2End = new Date(baseFutureMs + 16 * 60 * 60 * 1000).toISOString()
    const s3Start = new Date(baseFutureMs + 18 * 60 * 60 * 1000).toISOString()
    const s3End = new Date(baseFutureMs + 22 * 60 * 60 * 1000).toISOString()

    const driver = await testPrisma.user.create({
      data: {
        email: 'tier2-driver@example.com',
        name: 'Tier 2 Driver',
        role: UserRole.USER,
      },
    })

    // Seed car classes + initial event with 3 slots AND an unrelated anchor event
    mockFetchCarClasses.mockResolvedValue([
      { carClassId: 101, name: 'GT3 Class', shortName: 'GT3' },
      { carClassId: 102, name: 'GT4 Class', shortName: 'GT4' },
    ])
    const anchorEvent = {
      externalId: 'ir_888_9000_w0',
      name: 'Unrelated Anchor Endurance',
      startTime: s0Start,
      endTime: s0End,
      track: 'Spa-Francorchamps',
      iracingTrackId: 500,
      description: 'Anchor',
      raceWeekNum: 1,
      seriesId: 888,
      seasonId: 9000,
      carClassIds: [101],
      races: [{ externalId: 'ir_888_9000_w0_s0', startTime: s0Start, endTime: s0End }],
    }
    mockFetchSpecialEvents.mockResolvedValueOnce([
      anchorEvent,
      {
        externalId: 'ir_573_6819_w0',
        name: '2026 THE Production Car Challenge',
        startTime: s0Start,
        endTime: s2End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6819,
        carClassIds: [101],
        races: [
          { externalId: 'ir_573_6819_w0_s0', startTime: s0Start, endTime: s0End },
          { externalId: 'ir_573_6819_w0_s1', startTime: s1Start, endTime: s1End },
          { externalId: 'ir_573_6819_w0_s2', startTime: s2Start, endTime: s2End },
        ],
      },
    ])

    await runIRacingSync(SyncSource.CRON)
    mockSendNewEventsNotification.mockClear()

    // Clear seriesId on the initial event to exercise the legacy seriesId IS NULL query fallback too
    const seededEvent = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir_573_6819_w0' },
      include: { races: { orderBy: { startTime: 'asc' } }, carClasses: true },
    })
    const [race0, race1, race2] = seededEvent.races
    const gt3Class = seededEvent.carClasses[0]
    await testPrisma.event.update({
      where: { id: seededEvent.id },
      data: { seriesId: null },
    })

    // Attach registrations to temporarily dropped slot (race0) and re-indexed slot (race1)
    await testPrisma.registration.create({
      data: { userId: driver.id, raceId: race0.id, carClassId: gt3Class.id },
    })
    await testPrisma.registration.create({
      data: { userId: driver.id, raceId: race1.id, carClassId: gt3Class.id },
    })

    await waitForTimestampTick()
    const beforeAnchorSnap = await captureUpdatedAtSnapshot(testPrisma)

    // Replacement sync via Tier 2 (2 of 3 slots shared >= 50%): old s0 is temporarily dropped
    // (preserved untouched in DB), old s1 & s2 are re-indexed as s0 (updated endTime) & s1,
    // new slot s3 is added as s2, AND a genuinely new special event arrives in the same batch.
    const newSpecialStart = new Date(baseFutureMs + 72 * 60 * 60 * 1000).toISOString()
    const newSpecialEnd = new Date(baseFutureMs + 78 * 60 * 60 * 1000).toISOString()
    mockFetchSpecialEvents.mockResolvedValueOnce([
      anchorEvent,
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: s1Start,
        endTime: s3End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6820,
        carClassIds: [101],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: s1Start, endTime: s1UpdatedEnd },
          { externalId: 'ir_573_6820_w0_s1', startTime: s2Start, endTime: s2End },
          { externalId: 'ir_573_6820_w0_s2', startTime: s3Start, endTime: s3End },
        ],
      },
      {
        externalId: 'ir_999_7100_w0',
        name: 'Bathurst 12 Hour',
        startTime: newSpecialStart,
        endTime: newSpecialEnd,
        track: 'Mount Panorama Circuit',
        iracingTrackId: 215,
        description: 'Bathurst',
        raceWeekNum: 1,
        seriesId: 999,
        seasonId: 7100,
        carClassIds: [101],
        races: [
          { externalId: 'ir_999_7100_w0_s0', startTime: newSpecialStart, endTime: newSpecialEnd },
        ],
      },
    ])

    const tier2Sync = await runIRacingSync(SyncSource.CRON)
    expect(tier2Sync).toMatchObject({ success: true, eventsCount: 3, newEventsCount: 1 })
    expect(mockSendNewEventsNotification).toHaveBeenCalledTimes(1)
    expect(mockSendNewEventsNotification).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'Bathurst 12 Hour' }),
    ])

    // Unrelated anchor event must stay completely untouched
    const afterAnchorSnap = await captureUpdatedAtSnapshot(testPrisma)
    expect(afterAnchorSnap.events.get('ir_888_9000_w0')).toBe(
      beforeAnchorSnap.events.get('ir_888_9000_w0')
    )

    // Subsequent sync restores the dropped s0 slot under the new season + updates M2M carClasses
    // without triggering a P2002 unique constraint collision on (eventId, startTime)
    mockSendNewEventsNotification.mockClear()
    mockFetchSpecialEvents.mockResolvedValueOnce([
      anchorEvent,
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: s0Start,
        endTime: s3End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '4h VIR',
        raceWeekNum: 1,
        seriesId: 573,
        seasonId: 6820,
        carClassIds: [101, 102],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: s1Start, endTime: s1UpdatedEnd },
          { externalId: 'ir_573_6820_w0_s1', startTime: s2Start, endTime: s2End },
          { externalId: 'ir_573_6820_w0_s2', startTime: s3Start, endTime: s3End },
          { externalId: 'ir_573_6820_w0_s3', startTime: s0Start, endTime: s0End },
        ],
      },
    ])

    const restoreSync = await runIRacingSync(SyncSource.CRON)
    expect(restoreSync).toMatchObject({ success: true, eventsCount: 2, newEventsCount: 0 })
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()

    const finalAdopted = await testPrisma.event.findUniqueOrThrow({
      where: { id: seededEvent.id },
      include: {
        races: { orderBy: { startTime: 'asc' }, include: { registrations: true } },
        carClasses: true,
      },
    })
    expect(finalAdopted.externalId).toBe('ir_573_6820_w0')
    expect(finalAdopted.carClasses.map((c) => c.externalId).sort()).toEqual([101, 102])
    // All 4 races (restored s0, re-indexed s1, re-indexed s2, added s3) exist with preserved IDs & registrations
    expect(finalAdopted.races).toHaveLength(4)
    const preservedRestoredS0 = finalAdopted.races.find((r) => r.id === race0.id)
    const preservedS1 = finalAdopted.races.find((r) => r.id === race1.id)
    const preservedS2 = finalAdopted.races.find((r) => r.id === race2.id)
    expect(preservedRestoredS0?.externalId).toBe('ir_573_6820_w0_s3')
    expect(preservedRestoredS0?.registrations).toHaveLength(1)
    expect(preservedS1?.externalId).toBe('ir_573_6820_w0_s0')
    expect(preservedS1?.endTime.toISOString()).toBe(s1UpdatedEnd)
    expect(preservedS1?.registrations).toHaveLength(1)
    expect(preservedS2?.externalId).toBe('ir_573_6820_w0_s1')
  })

  it('queues manual sync discoveries, respects daily dispatch windows, retries failures without data loss, excludes custom events, and preserves discoveryNotifiedAt on adoption', async () => {
    const offWindowNow = getTodayPTTime(4)
    const inWindowNow = getTodayPTTime(16)
    const catchupWindowNow = new Date(inWindowNow.getTime() + 4 * 60 * 60 * 1000)

    const baseFutureMs = inWindowNow.getTime() + 35 * 24 * 60 * 60 * 1000
    const ev1Start = new Date(baseFutureMs).toISOString()
    const ev1End = new Date(baseFutureMs + 6 * 60 * 60 * 1000).toISOString()
    const ev2Start = new Date(baseFutureMs + 7 * 24 * 60 * 60 * 1000).toISOString()
    const ev2End = new Date(
      baseFutureMs + 7 * 24 * 60 * 60 * 1000 + 6 * 60 * 60 * 1000
    ).toISOString()
    const ev3Start = new Date(baseFutureMs + 14 * 24 * 60 * 60 * 1000).toISOString()
    const ev3End = new Date(
      baseFutureMs + 14 * 24 * 60 * 60 * 1000 + 6 * 60 * 60 * 1000
    ).toISOString()

    // Seed an existing notified synced event from yesterday plus a manual custom event (externalId: null)
    const gt3 = await testPrisma.carClass.create({
      data: { externalId: 101, name: 'GT3 Class', shortName: 'GT3', alias: 'GT3 Cup' },
    })
    await testPrisma.event.create({
      data: {
        externalId: 'ir_100_1000_w0',
        name: 'Already Announced Event',
        startTime: new Date(ev1Start),
        endTime: new Date(ev1End),
        track: 'Sebring International Raceway',
        seriesId: 100,
        seasonId: 1000,
        raceWeekNum: 1,
        discoveryNotifiedAt: new Date(inWindowNow.getTime() - 24 * 60 * 60 * 1000),
      },
    })
    await testPrisma.event.create({
      data: {
        externalId: null,
        name: 'League Custom Fun Run',
        startTime: new Date(ev2Start),
        endTime: new Date(ev2End),
        track: 'Lime Rock Park',
        discoveryNotifiedAt: null,
      },
    })

    // 1. MANUAL sync discovers a brand-new upcoming event -> queues (discoveryNotifiedAt = null) without posting
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(offWindowNow)
    mockFetchCarClasses.mockResolvedValue([
      { carClassId: 101, name: 'GT3 Class', shortName: 'GT3' },
    ])
    mockFetchSpecialEvents.mockResolvedValue([
      {
        externalId: 'ir_100_1000_w0',
        name: 'Already Announced Event',
        startTime: ev1Start,
        endTime: ev1End,
        track: 'Sebring International Raceway',
        seriesId: 100,
        seasonId: 1000,
        raceWeekNum: 1,
        carClassIds: [101],
        races: [{ externalId: 'ir_100_1000_w0_s0', startTime: ev1Start, endTime: ev1End }],
      },
      {
        externalId: 'ir_573_6819_w4',
        name: 'GT Endurance Series - Week 5',
        startTime: ev2Start,
        endTime: ev2End,
        track: 'Spa-Francorchamps',
        iracingTrackId: 400,
        seriesId: 573,
        seasonId: 6819,
        raceWeekNum: 5,
        durationMins: 360,
        carClassIds: [101],
        races: [{ externalId: 'ir_573_6819_w4_s0', startTime: ev2Start, endTime: ev2End }],
      },
    ])

    const manualRes = await runIRacingSync(SyncSource.MANUAL)
    expect(manualRes).toMatchObject({ success: true, newEventsCount: 1 })
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()

    const queuedSpa = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir_573_6819_w4' },
    })
    expect(queuedSpa.discoveryNotifiedAt).toBeNull()

    // 2. CRON sync outside dispatch window (04:05 PT) leaves event queued without posting
    await runIRacingSync(SyncSource.CRON)
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()
    expect(
      (await testPrisma.event.findUniqueOrThrow({ where: { externalId: 'ir_573_6819_w4' } }))
        .discoveryNotifiedAt
    ).toBeNull()

    // 3. CRON sync inside dispatch window (16:05 PT) where Discord fails -> leaves discoveryNotifiedAt null for retry
    vi.setSystemTime(inWindowNow)
    mockSendNewEventsNotification.mockResolvedValueOnce(false)
    await runIRacingSync(SyncSource.CRON)
    expect(mockSendNewEventsNotification).toHaveBeenCalledTimes(1)
    expect(
      (await testPrisma.event.findUniqueOrThrow({ where: { externalId: 'ir_573_6819_w4' } }))
        .discoveryNotifiedAt
    ).toBeNull()

    // 4. Catch-up retry (20:05 PT) succeeds -> posts ONLY synced pending event (excluding custom fun run), marks notified
    vi.setSystemTime(catchupWindowNow)
    mockSendNewEventsNotification.mockClear()
    mockSendNewEventsNotification.mockResolvedValueOnce(true)
    const retryRes = await runIRacingSync(SyncSource.CRON)
    expect(retryRes.success).toBe(true)
    expect(mockSendNewEventsNotification).toHaveBeenCalledTimes(1)
    const flushedPayload = mockSendNewEventsNotification.mock.calls[0][0]
    expect(flushedPayload).toHaveLength(1)
    expect(flushedPayload[0]).toMatchObject({
      name: 'GT Endurance Series - Week 5',
      track: 'Spa-Francorchamps',
      carClasses: ['GT3 Cup'],
    })

    const notifiedSpa = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir_573_6819_w4' },
    })
    expect(notifiedSpa.discoveryNotifiedAt?.getTime()).toBe(catchupWindowNow.getTime())

    const untouchedCustomEvent = await testPrisma.event.findFirstOrThrow({
      where: { name: 'League Custom Fun Run' },
    })
    expect(untouchedCustomEvent.discoveryNotifiedAt).toBeNull()

    // 5. Same-window follow-up CRON sync discovering another week queues it for tomorrow without double-sending today;
    //    season-replacement adoption on notifiedSpa preserves its stamped discoveryNotifiedAt.
    mockSendNewEventsNotification.mockClear()
    mockFetchSpecialEvents.mockResolvedValue([
      {
        externalId: 'ir_100_1000_w0',
        name: 'Already Announced Event',
        startTime: ev1Start,
        endTime: ev1End,
        track: 'Sebring International Raceway',
        seriesId: 100,
        seasonId: 1000,
        raceWeekNum: 1,
        carClassIds: [101],
        races: [{ externalId: 'ir_100_1000_w0_s0', startTime: ev1Start, endTime: ev1End }],
      },
      {
        externalId: 'ir_573_6820_w4',
        name: 'GT Endurance Series - Week 5',
        startTime: ev2Start,
        endTime: ev2End,
        track: 'Spa-Francorchamps',
        iracingTrackId: 400,
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 5,
        durationMins: 360,
        carClassIds: [101],
        races: [{ externalId: 'ir_573_6820_w4_s0', startTime: ev2Start, endTime: ev2End }],
      },
      {
        externalId: 'ir_573_6820_w5',
        name: 'GT Endurance Series - Week 6',
        startTime: ev3Start,
        endTime: ev3End,
        track: 'Monza',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 6,
        carClassIds: [101],
        races: [{ externalId: 'ir_573_6820_w5_s0', startTime: ev3Start, endTime: ev3End }],
      },
    ])

    const followUpRes = await runIRacingSync(SyncSource.CRON)
    expect(followUpRes).toMatchObject({ success: true, newEventsCount: 1 })
    expect(mockSendNewEventsNotification).not.toHaveBeenCalled()

    const adoptedSpa = await testPrisma.event.findUniqueOrThrow({
      where: { id: notifiedSpa.id },
    })
    expect(adoptedSpa.externalId).toBe('ir_573_6820_w4')
    expect(adoptedSpa.discoveryNotifiedAt?.getTime()).toBe(catchupWindowNow.getTime())

    const deferredMonza = await testPrisma.event.findUniqueOrThrow({
      where: { externalId: 'ir_573_6820_w5' },
    })
    expect(deferredMonza.discoveryNotifiedAt).toBeNull()
    expect(gt3.id).toBeTruthy()
  })
})
