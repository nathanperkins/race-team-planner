import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import {
  fetchCarClasses,
  fetchDriverStats,
  fetchSpecialEvents,
  fetchTeamMembers,
  type IRacingLicense,
  type IRacingMemberInfo,
} from '@/lib/iracing'
import { sendNewEventsNotification } from '@/lib/discord'
import {
  handleCronSyncFailureAlert,
  handleCronSyncRecoveryAlert,
} from '@/lib/services/sync-alerting'
import {
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
} from '@/lib/services/results-sync-service'
import { revalidatePath } from 'next/cache'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'
import { getDatePartsInTimeZone, wallTimeToUtcDate } from '@/lib/timezone-utils'

import type * as ConfigModule from '@/lib/config'

const mockFeatures = {
  iracingSync: true,
}

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfigModule>()
  return {
    ...actual,
    get features() {
      return mockFeatures
    },
    getIRacePlanApiKey: () => process.env.IRACEPLAN_API_KEY?.trim() || null,
  }
})

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

vi.mock('@/lib/iracing', () => ({
  fetchSpecialEvents: vi.fn(),
  fetchCarClasses: vi.fn(),
  fetchDriverStats: vi.fn(),
  fetchTeamMembers: vi.fn(),
}))

vi.mock('@/lib/discord', () => ({
  sendNewEventsNotification: vi.fn(),
}))

vi.mock('@/lib/services/sync-alerting', () => ({
  handleCronSyncFailureAlert: vi.fn(),
  handleCronSyncRecoveryAlert: vi.fn(),
}))

vi.mock('@/lib/services/results-sync-service', () => ({
  REAL_TEAM_WHERE: { isManualPlaceholder: false },
  reconcileUnlinkedDriverLinks: vi.fn().mockResolvedValue({ linkedCount: 0 }),
  reconcileInsufficientQualificationResults: vi.fn().mockResolvedValue({ upgradedCount: 0 }),
}))

const mockSyncUpcomingIRacePlanLinks = vi.fn().mockResolvedValue({
  status: 'unconfigured',
  success: true,
  linkedCount: 0,
  candidatesChecked: 0,
  skippedAlreadyLinked: 0,
  skippedAmbiguous: 0,
  notificationsSent: 0,
})

vi.mock('@/lib/services/iraceplan-sync-service', () => ({
  syncUpcomingIRacePlanLinks: (...args: unknown[]) => mockSyncUpcomingIRacePlanLinks(...args),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(),
    syncLog: {
      create: vi.fn(),
      update: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      upsert: vi.fn(),
    },
    event: {
      count: vi.fn(),
      aggregate: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    race: {
      upsert: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    racerStats: {
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    teamMember: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      upsert: vi.fn(),
    },
    teamMemberRole: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

import {
  _resetTeamSyncStateForTesting,
  flushPendingNewEventsDigest,
  runIRacingSync,
  SYNC_API_CONCURRENCY,
  SYNC_DB_CONCURRENCY,
  syncAllTeamMembersForUser,
  syncSingleTeamMembers,
  syncUserStats,
  TEAM_SYNC_COOLDOWN_MS,
} from './sync-service'

function getTodayPTTime(hour: number): Date {
  const parts = getDatePartsInTimeZone(new Date(), 'America/Los_Angeles')
  return wallTimeToUtcDate(parts.year, parts.month, parts.day, hour, 5, 0, 0, 'America/Los_Angeles')
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function makeLicense(overrides: Partial<IRacingLicense> = {}): IRacingLicense {
  return {
    categoryId: 5,
    category: 'Sports Car',
    categoryName: 'Sports Car',
    licenseLevel: 19,
    safetyRating: 3.55,
    cpi: 80.5,
    irating: 2500,
    ttRating: 1350,
    mprNumRaces: 4,
    color: '0153db',
    groupName: 'Class A',
    groupId: 5,
    proPromotable: false,
    seq: 2,
    mprNumTts: 0,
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

describe('syncSingleTeamMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    setupDefaultTransactionMock()
    vi.mocked(prisma.team.findUnique).mockResolvedValue(null as never)
  })

  it('batch-syncs team members and atomically updates roles and enrolled user connections', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 1001, displayName: 'Alice Owner', owner: true, admin: true },
      { custId: 1002, displayName: 'Bob Driver', owner: false, admin: false },
    ])
    vi.mocked(prisma.teamMember.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { id: 'tm-1', custId: 1001, displayName: 'Alice Owner' },
        { id: 'tm-2', custId: 1002, displayName: 'Bob Driver' },
      ] as never)
    vi.mocked(prisma.teamMember.createMany).mockResolvedValue({ count: 2 } as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 2 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const preloadedUsers = [
      { id: 'user-alice', iracingCustomerId: 1001 },
      { id: 'user-other', iracingCustomerId: 9999 },
    ]

    const result = await syncSingleTeamMembers('team-db-1', -330963, preloadedUsers)

    expect(result).toEqual({ synced: true, memberCount: 2 })
    expect(fetchTeamMembers).toHaveBeenCalledWith(-330963)
    expect(prisma.user.findMany).not.toHaveBeenCalled()
    expect(prisma.teamMember.createMany).toHaveBeenCalledWith({
      data: [
        { custId: 1001, displayName: 'Alice Owner' },
        { custId: 1002, displayName: 'Bob Driver' },
      ],
      skipDuplicates: true,
    })
    expect(prisma.teamMember.upsert).not.toHaveBeenCalled()
    expect(prisma.teamMemberRole.deleteMany).toHaveBeenCalledWith({
      where: { teamId: 'team-db-1' },
    })
    expect(prisma.teamMemberRole.createMany).toHaveBeenCalledWith({
      data: [
        { teamMemberId: 'tm-1', teamId: 'team-db-1', isOwner: true, isAdmin: true },
        { teamMemberId: 'tm-2', teamId: 'team-db-1', isOwner: false, isAdmin: false },
      ],
    })
    expect(prisma.team.update).toHaveBeenCalledWith({
      where: { id: 'team-db-1' },
      data: {
        teamMembers: {
          set: [{ id: 'tm-1' }, { id: 'tm-2' }],
        },
        members: {
          set: [{ id: 'user-alice' }],
        },
      },
    })
    expect(reconcileInsufficientQualificationResults).toHaveBeenCalledTimes(1)
  })

  it('skips DB writes when TeamMember displayNames, roles, and relations are unchanged', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 1001, displayName: 'Alice Owner', owner: true, admin: false },
      { custId: 1002, displayName: 'Bob Driver', owner: false, admin: true },
    ])
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { id: 'tm-1', custId: 1001, displayName: 'Alice Owner' },
      { id: 'tm-2', custId: 1002, displayName: 'Bob Driver' },
    ] as never)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-db-1',
      iracingTeamId: -330963,
      teamMembers: [{ id: 'tm-1' }, { id: 'tm-2' }],
      members: [{ id: 'user-alice' }],
      roles: [
        { teamMemberId: 'tm-1', isOwner: true, isAdmin: false },
        { teamMemberId: 'tm-2', isOwner: false, isAdmin: true },
      ],
    } as never)

    const result = await syncSingleTeamMembers('team-db-1', -330963, [
      { id: 'user-alice', iracingCustomerId: 1001 },
    ])

    expect(result).toEqual({ synced: true, memberCount: 2 })
    expect(prisma.teamMember.createMany).not.toHaveBeenCalled()
    expect(prisma.teamMember.upsert).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.teamMemberRole.deleteMany).not.toHaveBeenCalled()
    expect(prisma.teamMemberRole.createMany).not.toHaveBeenCalled()
    expect(prisma.team.update).not.toHaveBeenCalled()
    expect(reconcileInsufficientQualificationResults).not.toHaveBeenCalled()
  })

  it('updates only renamed members and changed roles without touching unchanged team relations', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 1001, displayName: 'Alice Renamed', owner: true, admin: true },
    ])
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { id: 'tm-1', custId: 1001, displayName: 'Alice Old' },
    ] as never)
    vi.mocked(prisma.teamMember.upsert).mockResolvedValue({
      id: 'tm-1',
      custId: 1001,
      displayName: 'Alice Renamed',
    } as never)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-db-1',
      iracingTeamId: -330963,
      teamMembers: [{ id: 'tm-1' }],
      members: [{ id: 'user-alice' }],
      roles: [{ teamMemberId: 'tm-1', isOwner: true, isAdmin: false }],
    } as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)

    const result = await syncSingleTeamMembers('team-db-1', -330963, [
      { id: 'user-alice', iracingCustomerId: 1001 },
    ])

    expect(result).toEqual({ synced: true, memberCount: 1 })
    expect(prisma.teamMember.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.teamMemberRole.deleteMany).toHaveBeenCalledWith({
      where: { teamId: 'team-db-1' },
    })
    expect(prisma.teamMemberRole.createMany).toHaveBeenCalledWith({
      data: [{ teamMemberId: 'tm-1', teamId: 'team-db-1', isOwner: true, isAdmin: true }],
    })
    expect(prisma.team.update).not.toHaveBeenCalled()
  })

  it('preserves cached team memberships when fetchTeamMembers returns an empty array', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([])

    const result = await syncSingleTeamMembers('team-db-1', 55555)

    expect(result).toEqual({ synced: false, memberCount: 0 })
    expect(prisma.teamMember.findMany).not.toHaveBeenCalled()
    expect(prisma.teamMember.upsert).not.toHaveBeenCalled()
    expect(prisma.teamMemberRole.deleteMany).not.toHaveBeenCalled()
    expect(prisma.team.update).not.toHaveBeenCalled()
    expect(mockLogger.warn).toHaveBeenCalled()
  })

  it('skips teams with invalid zero or non-integer iracingTeamId', async () => {
    const result = await syncSingleTeamMembers('invalid-team', 0)

    expect(result).toEqual({ synced: false, memberCount: 0 })
    expect(fetchTeamMembers).not.toHaveBeenCalled()
    expect(prisma.team.update).not.toHaveBeenCalled()
  })
})

describe('runIRacingSync team membership refresh (issues #172, #243)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    mockFeatures.iracingSync = true
    setupDefaultTransactionMock()
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-1' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.event.count).mockResolvedValue(5)
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([])
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-1', iracingCustomerId: 1001, iracingName: null },
    ] as never)
    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([] as never)
    vi.mocked(fetchDriverStats).mockResolvedValue({
      custId: 1001,
      displayName: 'Driver One',
      licenses: {},
    } as never)
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    vi.mocked(sendNewEventsNotification).mockResolvedValue(true)
    vi.mocked(handleCronSyncFailureAlert).mockResolvedValue(undefined)
    vi.mocked(handleCronSyncRecoveryAlert).mockResolvedValue(undefined)
    vi.mocked(reconcileUnlinkedDriverLinks).mockResolvedValue({ linkedCount: 0 })
    vi.mocked(reconcileInsufficientQualificationResults).mockResolvedValue({ upgradedCount: 0 })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('syncs real iRacing teams (including negative team IDs) during scheduled sync and continues past individual team failures', async () => {
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -330963, teamMembers: [], members: [], roles: [] },
      { id: 'team-2', iracingTeamId: -330964, teamMembers: [], members: [], roles: [] },
    ] as never)

    vi.mocked(fetchTeamMembers)
      .mockRejectedValueOnce(new Error('Transient timeout'))
      .mockResolvedValueOnce([
        { custId: 1001, displayName: 'Driver One', owner: true, admin: false },
      ])

    vi.mocked(prisma.teamMember.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ id: 'tm-1', custId: 1001, displayName: 'Driver One' }] as never)
    vi.mocked(prisma.teamMember.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(reconcileUnlinkedDriverLinks).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'user-1', iracingCustomerId: 1001 }),
    ])
    expect(reconcileInsufficientQualificationResults).toHaveBeenCalledTimes(1)
    expect(prisma.team.findMany).toHaveBeenCalledWith({
      where: { isManualPlaceholder: false },
      select: {
        id: true,
        iracingTeamId: true,
        teamMembers: { select: { id: true } },
        members: { select: { id: true } },
        roles: { select: { teamMemberId: true, isOwner: true, isAdmin: true } },
      },
    })
    expect(fetchTeamMembers).toHaveBeenCalledTimes(2)
    expect(fetchTeamMembers).toHaveBeenCalledWith(-330963)
    expect(fetchTeamMembers).toHaveBeenCalledWith(-330964)
    expect(result).toEqual({
      success: true,
      eventsCount: 0,
      newEventsCount: 0,
      carClassesCount: 0,
      usersCount: 1,
      teamsCount: 1,
      phaseDurationsMs: {
        fetchGlobal: expect.any(Number),
        carClasses: expect.any(Number),
        events: expect.any(Number),
        users: expect.any(Number),
        teams: expect.any(Number),
        totalMs: expect.any(Number),
      },
    })
    expect(prisma.syncLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sync-log-1' },
        data: expect.objectContaining({ status: SyncStatus.SUCCESS }),
      })
    )
    expect(handleCronSyncRecoveryAlert).toHaveBeenCalledWith('sync-log-1', {
      eventsCount: 0,
      carClassesCount: 0,
      usersCount: 1,
      teamsCount: 1,
    })
    expect(revalidatePath).toHaveBeenCalledWith('/events')
    expect(revalidatePath).toHaveBeenCalledWith('/roster')
    expect(revalidatePath).toHaveBeenCalledWith('/admin')
  })

  it('coalesces overlapping runIRacingSync calls and releases the lock once finished', async () => {
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    let resolveEvents!: (value: unknown[]) => void
    const eventsDeferred = new Promise<unknown[]>((resolve) => {
      resolveEvents = resolve
    })
    vi.mocked(fetchSpecialEvents).mockImplementationOnce(() => eventsDeferred as never)

    const p1 = runIRacingSync(SyncSource.CRON)
    const p2 = runIRacingSync(SyncSource.MANUAL)

    resolveEvents([])
    const [r1, r2] = await Promise.all([p1, p2])

    expect(r1).toEqual(r2)
    expect(r1.success).toBe(true)
    expect(prisma.syncLog.create).toHaveBeenCalledTimes(1)
    expect(fetchSpecialEvents).toHaveBeenCalledTimes(1)

    // Subsequent call after completion starts a fresh sync
    vi.mocked(fetchSpecialEvents).mockResolvedValueOnce([])
    const r3 = await runIRacingSync(SyncSource.MANUAL)
    expect(r3.success).toBe(true)
    expect(prisma.syncLog.create).toHaveBeenCalledTimes(2)
  })

  it('releases the in-flight sync lock if syncLog.create rejects', async () => {
    vi.mocked(prisma.syncLog.create).mockRejectedValueOnce(new Error('DB write error'))

    await expect(runIRacingSync(SyncSource.CRON)).rejects.toThrow('DB write error')

    // Subsequent sync proceeds cleanly instead of hanging on the failed promise
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValueOnce([])
    const recovery = await runIRacingSync(SyncSource.MANUAL)
    expect(recovery.success).toBe(true)
  })
})

describe('runIRacingSync new event notifications and failure alerting (issues #225, #226)', () => {
  const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const futureEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString()
  const pastStart = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
  const pastEnd = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    mockFeatures.iracingSync = true
    vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
    vi.stubEnv('APP_TIMEZONE', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '')

    setupDefaultTransactionMock()
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-42' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.carClass.createMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([])
    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([])
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)
    vi.mocked(prisma.race.update).mockResolvedValue({} as never)
    vi.mocked(prisma.race.create).mockResolvedValue({} as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'db-updated' } as never)
    vi.mocked(prisma.event.aggregate).mockResolvedValue({
      _max: { discoveryNotifiedAt: null },
    } as never)
    vi.mocked(prisma.event.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(sendNewEventsNotification).mockResolvedValue(true)
    vi.mocked(handleCronSyncFailureAlert).mockResolvedValue(undefined)
    vi.mocked(handleCronSyncRecoveryAlert).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('queues newly discovered upcoming events for scheduled digest during MANUAL sync without immediate Discord posting', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 2, name: 'LMP2', shortName: 'LMP2' },
      { carClassId: 1, name: 'GT3', shortName: 'GT3' },
    ])
    vi.mocked(prisma.carClass.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { id: 'cc-lmp2', externalId: 2, name: 'LMP2', shortName: 'LMP2' },
        { id: 'cc-gt3', externalId: 1, name: 'GT3', shortName: 'GT3' },
      ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'existing-ev',
        name: 'Existing Event',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Sebring',
        description: '',
        races: [{ externalId: 'r-0', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [1],
      },
      {
        externalId: 'new-upcoming',
        name: '24 Hours of Daytona',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        description: 'Endurance classic',
        races: [{ externalId: 'r-1', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [2, 1],
        durationMins: 1440,
        raceWeekNum: 3,
        seriesId: 444,
        seasonId: 5123,
        tempValue: 74,
        precipChance: 15,
      },
      // Duplicate externalId in the same sync batch -> should only count once
      {
        externalId: 'new-upcoming',
        name: '24 Hours of Daytona',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        description: 'Endurance classic',
        races: [{ externalId: 'r-1', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [2, 1],
        durationMins: 1440,
        raceWeekNum: 3,
        seriesId: 444,
        seasonId: 5123,
      },
      // New but already ended -> suppressed with epoch so it never queues or sends
      {
        externalId: 'new-past',
        name: 'Past Special Event',
        startTime: pastStart,
        endTime: pastEnd,
        track: 'Monza',
        description: '',
        races: [{ externalId: 'r-2', startTime: pastStart, endTime: pastEnd }],
        carClassIds: [1],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(3)
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-existing',
        externalId: 'existing-ev',
        name: 'Existing Event',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Sebring',
        trackConfig: null,
        description: '',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-0',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-existing',
          },
        ],
      },
    ] as never)

    const idByExternalId: Record<string, string> = {
      'existing-ev': 'db-existing',
      'new-upcoming': 'db-daytona',
      'new-past': 'db-past',
    }
    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      where: { externalId: string }
    }) => ({
      id: idByExternalId[args.where.externalId],
    })) as never)

    const result = await runIRacingSync(SyncSource.MANUAL)

    // Unchanged existing-ev and duplicate new-upcoming entry are skipped (only 2 event upserts)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(2)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'new-upcoming' },
        create: expect.objectContaining({
          raceWeekNum: 3,
          seriesId: 444,
          seasonId: 5123,
          discoveryNotifiedAt: null,
        }),
        update: expect.objectContaining({ raceWeekNum: 3, seriesId: 444, seasonId: 5123 }),
      })
    )
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'new-past' },
        create: expect.objectContaining({
          discoveryNotifiedAt: new Date(0),
        }),
      })
    )
    expect(prisma.event.count).toHaveBeenCalledWith({
      where: { externalId: { not: null } },
    })
    expect(result).toMatchObject({
      success: true,
      eventsCount: 4,
      newEventsCount: 1,
      carClassesCount: 2,
      usersCount: 0,
      teamsCount: 0,
    })

    // Manual syncs queue discoveries for the scheduled digest without sending immediately
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
    expect(mockLogger.info).toHaveBeenCalledWith(
      { source: SyncSource.MANUAL, count: 1 },
      '[MANUAL] Queued 1 new event(s) for the next scheduled discovery digest'
    )
    // Manual syncs do not emit cron recovery alerts
    expect(handleCronSyncRecoveryAlert).not.toHaveBeenCalled()
  })

  it('flushes batched pending events via scheduled CRON digest inside the 16:00 PT dispatch window and stamps discoveryNotifiedAt', async () => {
    const inWindowNow = getTodayPTTime(16)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(inWindowNow)

    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_444_5123_w2',
        name: '24 Hours of Daytona',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        description: 'Endurance classic',
        races: [{ externalId: 'ir_444_5123_w2_s0', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [],
        durationMins: 1440,
        raceWeekNum: 3,
        seriesId: 444,
        seasonId: 5123,
        tempValue: 74,
        precipChance: 15,
      },
    ])
    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-daytona' } as never)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'db-daytona',
          externalId: 'ir_444_5123_w2',
          name: '24 Hours of Daytona',
          track: 'Daytona International Speedway',
          trackConfig: 'Road Course',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          durationMins: 1440,
          tempValue: 74,
          precipChance: 15,
          seriesId: 444,
          seasonId: 5123,
          raceWeekNum: 3,
          carClasses: [
            { name: '[MOCK] GT3 Class', shortName: 'GT3', alias: 'GT3' },
            { name: 'LMP2', shortName: 'LMP2', alias: null },
            { name: 'gt3-dup', shortName: 'gt3', alias: null },
          ],
          races: [{ startTime: new Date(futureStart) }],
        },
      ] as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, newEventsCount: 1 })
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        where: {
          externalId: { not: null },
          discoveryNotifiedAt: null,
          endTime: { gt: inWindowNow },
        },
      })
    )
    expect(sendNewEventsNotification).toHaveBeenCalledTimes(1)
    expect(sendNewEventsNotification).toHaveBeenCalledWith([
      {
        name: '24 Hours of Daytona',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        raceTimes: [new Date(futureStart)],
        durationMins: 1440,
        tempValue: 74,
        precipChance: 15,
        seriesId: 444,
        seasonId: 5123,
        raceWeekNum: 3,
        carClasses: ['GT3', 'LMP2'],
        eventUrl: 'https://planner.example.com/events?eventId=db-daytona',
      },
    ])
    expect(prisma.event.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['db-daytona'] }, discoveryNotifiedAt: null },
      data: { discoveryNotifiedAt: inWindowNow },
    })
  })

  it('defers CRON discovery digest outside the dispatch window or when already sent in the current window', async () => {
    const offWindowNow = getTodayPTTime(4)
    const pendingRow = {
      id: 'db-pending-1',
      externalId: 'ir_444_5123_w2',
      name: 'Deferred Endurance',
      track: 'Sebring',
      trackConfig: null,
      startTime: new Date(futureStart),
      endTime: new Date(futureEnd),
      durationMins: 360,
      tempValue: null,
      precipChance: null,
      seriesId: 444,
      seasonId: 5123,
      raceWeekNum: 3,
      carClasses: [],
      races: [{ startTime: new Date(futureStart) }],
    }

    vi.mocked(prisma.event.findMany).mockResolvedValue([pendingRow] as never)
    const outsideResult = await flushPendingNewEventsDigest(offWindowNow)
    expect(outsideResult).toEqual({ flushedCount: 0, sent: false, reason: 'outside_window' })
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
    expect(prisma.event.updateMany).not.toHaveBeenCalled()

    const inWindowNow = getTodayPTTime(16)
    vi.mocked(prisma.event.aggregate).mockResolvedValueOnce({
      _max: { discoveryNotifiedAt: new Date(inWindowNow.getTime() - 2 * 60 * 1000) },
    } as never)
    const alreadySentResult = await flushPendingNewEventsDigest(inWindowNow)
    expect(alreadySentResult).toEqual({
      flushedCount: 0,
      sent: false,
      reason: 'already_sent_window',
    })
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
    expect(prisma.event.updateMany).not.toHaveBeenCalled()
  })

  it('leaves pending events queued when sendNewEventsNotification returns false and handles empty queues', async () => {
    const inWindowNow = getTodayPTTime(16)

    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([] as never)
    const emptyResult = await flushPendingNewEventsDigest(inWindowNow)
    expect(emptyResult).toEqual({ flushedCount: 0, sent: false, reason: 'no_pending_events' })
    expect(prisma.event.aggregate).not.toHaveBeenCalled()

    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
      {
        id: 'db-retry-1',
        externalId: 'ir_444_5123_w3',
        name: 'Retry Endurance',
        track: 'Watkins Glen',
        trackConfig: null,
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        durationMins: 360,
        tempValue: null,
        precipChance: null,
        seriesId: 444,
        seasonId: 5123,
        raceWeekNum: 4,
        carClasses: [],
        races: [{ startTime: new Date(futureStart) }],
      },
    ] as never)
    vi.mocked(sendNewEventsNotification).mockResolvedValueOnce(false)

    const failedResult = await flushPendingNewEventsDigest(inWindowNow)
    expect(failedResult).toEqual({ flushedCount: 0, sent: false, reason: 'send_failed' })
    expect(prisma.event.updateMany).not.toHaveBeenCalled()
  })

  it('suppresses new event notifications on initial DB bootstrap (0 existing synced events)', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'seed-1',
        name: 'Bootstrap Event',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: '',
        races: [{ externalId: 'r-seed', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [],
      },
    ])
    vi.mocked(prisma.event.count).mockResolvedValue(0)
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-seed-1' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 1, newEventsCount: 0 })
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ discoveryNotifiedAt: new Date(0) }),
      })
    )
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
  })

  it('keeps sync successful if sendNewEventsNotification throws', async () => {
    const inWindowNow = getTodayPTTime(16)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(inWindowNow)

    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'new-1',
        name: 'Watkins Glen 6h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Watkins Glen',
        description: '',
        races: [{ externalId: 'r-wg', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [],
      },
    ])
    vi.mocked(prisma.event.count).mockResolvedValue(2)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'db-wg',
          externalId: 'new-1',
          name: 'Watkins Glen 6h',
          track: 'Watkins Glen',
          trackConfig: null,
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          durationMins: null,
          tempValue: null,
          precipChance: null,
          seriesId: null,
          seasonId: null,
          raceWeekNum: null,
          carClasses: [],
          races: [{ startTime: new Date(futureStart) }],
        },
      ] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-wg' } as never)
    vi.mocked(sendNewEventsNotification).mockRejectedValueOnce(new Error('Discord 500'))

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, newEventsCount: 1 })
    expect(prisma.event.updateMany).not.toHaveBeenCalled()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: expect.any(Error), source: SyncSource.CRON },
      'Failed to send new events Discord notification'
    )
    expect(handleCronSyncRecoveryAlert).toHaveBeenCalledTimes(1)
  })

  it('still flushes scheduled discovery digest when CRON coalesces onto an in-flight MANUAL sync', async () => {
    const inWindowNow = getTodayPTTime(16)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(inWindowNow)

    let releaseManualFetch!: (events: never) => void
    const manualFetchPromise = new Promise<never>((resolve) => {
      releaseManualFetch = resolve
    })

    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockImplementationOnce(() => manualFetchPromise as never)
    vi.mocked(prisma.event.count).mockResolvedValue(2)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-coalesced' } as never)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'db-coalesced',
          externalId: 'ir_444_5123_w4',
          name: 'Coalesced Endurance',
          track: 'Spa',
          trackConfig: null,
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          seriesId: 444,
          seasonId: 5123,
          raceWeekNum: 5,
          carClasses: [],
          races: [{ startTime: new Date(futureStart) }],
        },
      ] as never)

    const manualPromise = runIRacingSync(SyncSource.MANUAL)
    await delay(0)
    const cronCoalescedPromise = runIRacingSync(SyncSource.CRON)

    releaseManualFetch([
      {
        externalId: 'ir_444_5123_w4',
        name: 'Coalesced Endurance',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: '',
        races: [{ externalId: 'ir_444_5123_w4_s0', startTime: futureStart, endTime: futureEnd }],
        carClassIds: [],
      },
    ] as never)

    const [manualResult, cronResult] = await Promise.all([manualPromise, cronCoalescedPromise])
    expect(manualResult).toMatchObject({ success: true, newEventsCount: 1 })
    expect(cronResult).toMatchObject({ success: true, newEventsCount: 1 })
    expect(sendNewEventsNotification).toHaveBeenCalledTimes(1)
    expect(prisma.event.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['db-coalesced'] }, discoveryNotifiedAt: null },
      data: { discoveryNotifiedAt: inWindowNow },
    })
  })

  it('logs CRON failure at warn with phaseDurationsMs and calls handleCronSyncFailureAlert, while MANUAL failure logs at error and skips alerting', async () => {
    const boom = new Error('iRacing API 503')
    vi.mocked(fetchSpecialEvents).mockRejectedValueOnce(boom)

    const cronResult = await runIRacingSync(SyncSource.CRON)
    expect(cronResult).toEqual({ success: false, error: 'iRacing API 503' })
    expect(mockLogger.warn).toHaveBeenCalledWith(
      {
        err: boom,
        source: SyncSource.CRON,
        phaseDurationsMs: expect.objectContaining({
          fetchGlobal: expect.any(Number),
          totalMs: expect.any(Number),
        }),
      },
      'Failed to sync iRacing data'
    )
    expect(mockLogger.error).not.toHaveBeenCalled()
    expect(handleCronSyncFailureAlert).toHaveBeenCalledTimes(1)
    expect(handleCronSyncFailureAlert).toHaveBeenCalledWith('iRacing API 503', boom)

    vi.clearAllMocks()
    resetMockLogger()
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-43' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    const manualBoom = new Error('Manual error')
    vi.mocked(fetchSpecialEvents).mockRejectedValueOnce(manualBoom)

    const manualResult = await runIRacingSync(SyncSource.MANUAL)
    expect(manualResult).toEqual({ success: false, error: 'Manual error' })
    expect(mockLogger.error).toHaveBeenCalledWith(
      {
        err: manualBoom,
        source: SyncSource.MANUAL,
        phaseDurationsMs: expect.objectContaining({
          fetchGlobal: expect.any(Number),
          totalMs: expect.any(Number),
        }),
      },
      'Failed to sync iRacing data'
    )
    expect(handleCronSyncFailureAlert).not.toHaveBeenCalled()
  })
})

describe('runIRacingSync performance optimizations (issue #228)', () => {
  const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const futureEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString()

  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    mockFeatures.iracingSync = true
    vi.stubEnv('APP_TIMEZONE', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '')
    setupDefaultTransactionMock()
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-perf' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.carClass.createMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.event.count).mockResolvedValue(5)
    vi.mocked(prisma.event.aggregate).mockResolvedValue({
      _max: { discoveryNotifiedAt: null },
    } as never)
    vi.mocked(prisma.event.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'db-updated' } as never)
    vi.mocked(prisma.event.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)
    vi.mocked(prisma.race.update).mockResolvedValue({} as never)
    vi.mocked(prisma.race.create).mockResolvedValue({} as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([] as never)
    vi.mocked(fetchSpecialEvents).mockResolvedValue([])
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(sendNewEventsNotification).mockResolvedValue(true)
    vi.mocked(handleCronSyncFailureAlert).mockResolvedValue(undefined)
    vi.mocked(handleCronSyncRecoveryAlert).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('skips unchanged car classes, batch-creates new ones, and updates only modified ones', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 1, name: 'GT3', shortName: 'GT3' }, // unchanged
      { carClassId: 2, name: 'LMP2 Updated', shortName: 'LMP2' }, // modified
      { carClassId: 3, name: 'GTP', shortName: 'GTP' }, // new
      { carClassId: 4, name: 'GT4', shortName: 'GT4' }, // new
    ])

    vi.mocked(prisma.carClass.findMany)
      .mockResolvedValueOnce([
        { id: 'cc-1', externalId: 1, name: 'GT3', shortName: 'GT3' },
        { id: 'cc-2', externalId: 2, name: 'LMP2 Old', shortName: 'LMP2' },
      ] as never)
      .mockResolvedValueOnce([
        { id: 'cc-3', externalId: 3, name: 'GTP', shortName: 'GTP' },
        { id: 'cc-4', externalId: 4, name: 'GT4', shortName: 'GT4' },
      ] as never)

    vi.mocked(prisma.carClass.createMany).mockResolvedValue({ count: 2 } as never)
    vi.mocked(prisma.carClass.upsert).mockResolvedValue({
      id: 'cc-2',
      externalId: 2,
    } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(prisma.carClass.createMany).toHaveBeenCalledTimes(1)
    expect(prisma.carClass.createMany).toHaveBeenCalledWith({
      data: [
        { externalId: 3, name: 'GTP', shortName: 'GTP' },
        { externalId: 4, name: 'GT4', shortName: 'GT4' },
      ],
      skipDuplicates: true,
    })
    expect(prisma.carClass.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.carClass.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 2 },
        update: { name: 'LMP2 Updated', shortName: 'LMP2' },
      })
    )
  })

  it('performs zero car class writes when all car classes are unchanged', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 1, name: 'GT3', shortName: 'GT3' },
      { carClassId: 2, name: 'LMP2', shortName: 'LMP2' },
    ])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-1', externalId: 1, name: 'GT3', shortName: 'GT3' },
      { id: 'cc-2', externalId: 2, name: 'LMP2', shortName: 'LMP2' },
    ] as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, carClassesCount: 2 })
    expect(prisma.carClass.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.carClass.createMany).not.toHaveBeenCalled()
    expect(prisma.carClass.upsert).not.toHaveBeenCalled()
  })

  it('skips unchanged events, updates only changed races on unchanged events, and omits redundant carClasses M2M set', async () => {
    const shiftedRaceEnd = new Date(Date.now() + 9 * 24 * 60 * 60 * 1000).toISOString()

    vi.mocked(fetchCarClasses).mockResolvedValue([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3', shortName: 'GT3' },
    ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      // Event 1: completely unchanged
      {
        externalId: 'ev-unchanged',
        name: 'Spa 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: 'Endurance',
        seriesId: 444,
        seasonId: 5123,
        carClassIds: [1],
        races: [{ externalId: 'r-unchanged', startTime: futureStart, endTime: futureEnd }],
      },
      // Event 2: event metadata + car classes unchanged, only 1 race added
      {
        externalId: 'ev-race-only',
        name: 'Sebring 12h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Sebring',
        description: 'Endurance',
        carClassIds: [1],
        races: [
          { externalId: 'r-existing', startTime: futureStart, endTime: futureEnd },
          { externalId: 'r-added', startTime: futureStart, endTime: shiftedRaceEnd },
        ],
      },
      // Event 3: metadata changed (tempValue), carClasses unchanged, races unchanged
      {
        externalId: 'ev-meta-only',
        name: 'Daytona 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona',
        description: 'Endurance',
        tempValue: 79,
        carClassIds: [1],
        races: [{ externalId: 'r-meta', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-ev-1',
        externalId: 'ev-unchanged',
        name: 'Spa 24h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Spa',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: 444,
        seasonId: 5123,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-unchanged',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-ev-1',
          },
        ],
      },
      {
        id: 'db-ev-2',
        externalId: 'ev-race-only',
        name: 'Sebring 12h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Sebring',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-existing',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-ev-2',
          },
        ],
      },
      {
        id: 'db-ev-3',
        externalId: 'ev-meta-only',
        name: 'Daytona 24h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Daytona',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: 72,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-meta',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-ev-3',
          },
        ],
      },
    ] as never)

    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-ev-3' } as never)
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    // Only ev-meta-only triggers event.upsert (ev-unchanged and ev-race-only skip it)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(1)
    const eventUpsertArg = vi.mocked(prisma.event.upsert).mock.calls[0][0]
    expect(eventUpsertArg.where).toEqual({ externalId: 'ev-meta-only' })
    expect(eventUpsertArg.update).not.toHaveProperty('carClasses')

    // Only r-added triggers race.upsert (r-unchanged, r-existing, and r-meta are skipped)
    expect(prisma.race.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.race.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'r-added' },
        create: expect.objectContaining({ eventId: 'db-ev-2' }),
      })
    )
  })

  it('upserts existing event when seriesId or seasonId changes from null to populated', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3', shortName: 'GT3' },
    ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_444_5123_w1',
        name: 'Spa 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: 'Endurance',
        seriesId: 444,
        seasonId: 5123,
        carClassIds: [1],
        races: [{ externalId: 'r-1', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-ev-backfill',
        externalId: 'ir_444_5123_w1',
        name: 'Spa 24h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Spa',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-1',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-ev-backfill',
          },
        ],
      },
    ] as never)

    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-ev-backfill' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_444_5123_w1' },
        update: expect.objectContaining({ seriesId: 444, seasonId: 5123 }),
        create: expect.objectContaining({ seriesId: 444, seasonId: 5123 }),
      })
    )
    expect(prisma.race.upsert).not.toHaveBeenCalled()
  })

  it('persists iracingTrackId on create/update and triggers metadata change when backfilled from null (skipping when unchanged)', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3', shortName: 'GT3' },
    ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      // New event with valid iracingTrackId
      {
        externalId: 'ir_444_5123_w1',
        name: 'Daytona 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
        description: 'Endurance',
        carClassIds: [1],
        races: [{ externalId: 'r-daytona', startTime: futureStart, endTime: futureEnd }],
      },
      // Existing event missing iracingTrackId -> should trigger upsert
      {
        externalId: 'ir_444_5123_w2',
        name: 'Sebring 12h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        iracingTrackId: 95,
        description: 'Endurance',
        carClassIds: [1],
        races: [{ externalId: 'r-sebring', startTime: futureStart, endTime: futureEnd }],
      },
      // Existing event already matching iracingTrackId -> should skip DB write
      {
        externalId: 'ir_444_5123_w3',
        name: 'Spa 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Circuit de Spa-Francorchamps',
        trackConfig: 'Grand Prix Pits',
        iracingTrackId: 163,
        description: 'Endurance',
        carClassIds: [1],
        races: [{ externalId: 'r-spa', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-sebring',
        externalId: 'ir_444_5123_w2',
        name: 'Sebring 12h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        iracingTrackId: null,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        sportingRuleset: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-sebring',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-sebring',
          },
        ],
      },
      {
        id: 'db-spa',
        externalId: 'ir_444_5123_w3',
        name: 'Spa 24h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Circuit de Spa-Francorchamps',
        trackConfig: 'Grand Prix Pits',
        iracingTrackId: 163,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        sportingRuleset: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            externalId: 'r-spa',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-spa',
          },
        ],
      },
    ] as never)

    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      where: { externalId: string }
    }) => ({ id: `db-${args.where.externalId}` })) as never)
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(2)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_444_5123_w1' },
        create: expect.objectContaining({ iracingTrackId: 192 }),
        update: expect.objectContaining({ iracingTrackId: 192 }),
      })
    )
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_444_5123_w2' },
        create: expect.objectContaining({ iracingTrackId: 95 }),
        update: expect.objectContaining({ iracingTrackId: 95 }),
      })
    )
  })

  it('preserves existing iracingTrackId when incoming schedule omits it and rejects invalid/non-positive track_id safely', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      // Existing event where incoming schedule omits iracingTrackId, while tempValue changes
      {
        externalId: 'ir_444_5123_w10',
        name: 'Monza 6h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Autodromo Nazionale Monza',
        trackConfig: 'Grand Prix',
        iracingTrackId: null,
        tempValue: 76,
        description: 'Endurance',
        carClassIds: [],
        races: [{ externalId: 'r-monza', startTime: futureStart, endTime: futureEnd }],
      },
      // Existing event where only invalid track_id is provided -> should NOT overwrite or trigger update
      {
        externalId: 'ir_444_5123_w11',
        name: 'Watkins 6h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Watkins Glen International',
        trackConfig: 'Boot',
        iracingTrackId: -99,
        description: 'Endurance',
        carClassIds: [],
        races: [{ externalId: 'r-wg', startTime: futureStart, endTime: futureEnd }],
      },
      // New event with invalid zero/overflowing track_id -> should omit iracingTrackId on create/update
      {
        externalId: 'ir_444_5123_w12',
        name: 'Invalid Track Event',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Mystery Track',
        iracingTrackId: 2_147_483_648,
        description: 'Endurance',
        carClassIds: [],
        races: [],
      },
    ])

    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-monza',
        externalId: 'ir_444_5123_w10',
        name: 'Monza 6h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Autodromo Nazionale Monza',
        trackConfig: 'Grand Prix',
        iracingTrackId: 239,
        tempValue: 70,
        description: 'Endurance',
        licenseGroup: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        sportingRuleset: null,
        carClasses: [],
        races: [
          {
            externalId: 'r-monza',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-monza',
          },
        ],
      },
      {
        id: 'db-wg',
        externalId: 'ir_444_5123_w11',
        name: 'Watkins 6h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Watkins Glen International',
        trackConfig: 'Boot',
        iracingTrackId: 433,
        tempValue: null,
        description: 'Endurance',
        licenseGroup: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        sportingRuleset: null,
        carClasses: [],
        races: [
          {
            externalId: 'r-wg',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-wg',
          },
        ],
      },
    ] as never)

    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      where: { externalId: string }
    }) => ({ id: `db-${args.where.externalId}` })) as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    // Watkins (unchanged except invalid -99 track_id) is skipped completely!
    expect(prisma.event.upsert).toHaveBeenCalledTimes(2)

    const monzaCall = vi
      .mocked(prisma.event.upsert)
      .mock.calls.find((call) => call[0].where.externalId === 'ir_444_5123_w10')
    expect(monzaCall).toBeDefined()
    expect(monzaCall?.[0].update).not.toHaveProperty('iracingTrackId')
    expect(monzaCall?.[0].create).not.toHaveProperty('iracingTrackId')

    const invalidCall = vi
      .mocked(prisma.event.upsert)
      .mock.calls.find((call) => call[0].where.externalId === 'ir_444_5123_w12')
    expect(invalidCall).toBeDefined()
    expect(invalidCall?.[0].update).not.toHaveProperty('iracingTrackId')
    expect(invalidCall?.[0].create).not.toHaveProperty('iracingTrackId')
  })

  it('updates an already-populated iracingTrackId when changed (191 -> 192) and preserves it across duplicate externalId entries in the same batch', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      // Existing event whose track_id changed from Oval (191) to Road Course (192)
      {
        externalId: 'ir_444_5123_w20',
        name: 'Daytona 24h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
        description: 'Endurance',
        carClassIds: [],
        races: [{ externalId: 'r-daytona-20', startTime: futureStart, endTime: futureEnd }],
      },
      // Duplicate externalId in same batch: 1st sets iracingTrackId=192, 2nd omits it (same metadata & race)
      {
        externalId: 'ir_444_5123_w21',
        name: 'Daytona Duplicate Batch',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
        description: 'Endurance',
        carClassIds: [],
        races: [{ externalId: 'r-dup-1', startTime: futureStart, endTime: futureEnd }],
      },
      {
        externalId: 'ir_444_5123_w21',
        name: 'Daytona Duplicate Batch',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: null,
        description: 'Endurance',
        carClassIds: [],
        races: [{ externalId: 'r-dup-1', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-daytona-20',
        externalId: 'ir_444_5123_w20',
        name: 'Daytona 24h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 191,
        description: 'Endurance',
        licenseGroup: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        sportingRuleset: null,
        carClasses: [],
        races: [
          {
            externalId: 'r-daytona-20',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
            eventId: 'db-daytona-20',
          },
        ],
      },
    ] as never)

    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      where: { externalId: string }
    }) => ({ id: `db-${args.where.externalId}` })) as never)
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    // w20 updated once (191 -> 192); w21 upserted once on 1st entry, skipped as unchanged on 2nd entry
    expect(prisma.event.upsert).toHaveBeenCalledTimes(2)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_444_5123_w20' },
        update: expect.objectContaining({ iracingTrackId: 192 }),
      })
    )
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_444_5123_w21' },
        create: expect.objectContaining({ iracingTrackId: 192 }),
        update: expect.objectContaining({ iracingTrackId: 192 }),
      })
    )
  })

  it('bounds concurrent event upserts to SYNC_DB_CONCURRENCY while serializing duplicate externalIds', async () => {
    const events = Array.from({ length: 10 }, (_, i) => ({
      externalId: `ev-${i}`,
      name: `Event ${i}`,
      startTime: futureStart,
      endTime: futureEnd,
      track: 'Spa',
      description: '',
      carClassIds: [],
      races: [],
    }))
    vi.mocked(fetchSpecialEvents).mockResolvedValue(events)

    let inFlight = 0
    let maxInFlight = 0
    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      where: { externalId: string }
    }) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await delay(10)
      inFlight -= 1
      return { id: `db-${args.where.externalId}` }
    }) as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(10)
    expect(maxInFlight).toBe(SYNC_DB_CONCURRENCY)
  })

  it('serializes duplicate externalIds within the same batch even when the second entry modifies fields', async () => {
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'dup-ev',
        name: 'Dup Event',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: '',
        tempValue: 70,
        carClassIds: [],
        races: [],
      },
      {
        externalId: 'dup-ev',
        name: 'Dup Event',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: '',
        tempValue: 75,
        carClassIds: [],
        races: [],
      },
    ])

    let activeForDup = 0
    let maxConcurrentForDup = 0
    const tempsWritten: Array<number | undefined> = []

    vi.mocked(prisma.event.upsert).mockImplementation((async (args: {
      update: { tempValue?: number }
    }) => {
      activeForDup += 1
      maxConcurrentForDup = Math.max(maxConcurrentForDup, activeForDup)
      tempsWritten.push(args.update.tempValue)
      await delay(10)
      activeForDup -= 1
      return { id: 'db-dup-ev' }
    }) as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 2, newEventsCount: 1 })
    expect(maxConcurrentForDup).toBe(1)
    expect(tempsWritten).toEqual([70, 75])
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ discoveryNotifiedAt: null }),
      })
    )
  })

  it('reconciles car classes if post-createMany lookup finds a concurrently inserted stale row', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 99, name: 'Fresh Name', shortName: 'FN' },
    ])
    vi.mocked(prisma.carClass.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { id: 'cc-99', externalId: 99, name: 'Stale Name', shortName: 'FN' },
      ] as never)
    vi.mocked(prisma.carClass.createMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.carClass.upsert).mockResolvedValue({
      id: 'cc-99',
      externalId: 99,
    } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, carClassesCount: 1 })
    expect(prisma.carClass.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.carClass.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 99 },
        update: { name: 'Fresh Name', shortName: 'FN' },
      })
    )
  })

  it('caps concurrent user stats fetches to SYNC_API_CONCURRENCY, avoids N+1 user lookups, and isolates per-user failures', async () => {
    const users = Array.from({ length: 10 }, (_, i) => ({
      id: `user-${i}`,
      iracingCustomerId: 2000 + i,
      iracingName: `Driver ${i}`,
    }))
    vi.mocked(prisma.user.findMany).mockResolvedValue(users as never)
    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([] as never)

    let inFlight = 0
    let maxInFlight = 0
    const succeededCustIds: number[] = []

    vi.mocked(fetchDriverStats).mockImplementation(async (custId: number) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await delay(10)
      inFlight -= 1

      if (custId === 2002 || custId === 2007) {
        throw new Error(`iRacing error for ${custId}`)
      }
      succeededCustIds.push(custId)
      return {
        custId,
        displayName: `Driver ${custId - 2000}`,
        licenses: { sports_car: makeLicense() },
      }
    })
    vi.mocked(prisma.racerStats.upsert).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, usersCount: 10 })
    expect(maxInFlight).toBe(SYNC_API_CONCURRENCY)
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled() // displayNames already matched
    expect(succeededCustIds).toHaveLength(8)
    expect(prisma.racerStats.upsert).toHaveBeenCalledTimes(8)
    expect(mockLogger.error).toHaveBeenCalledTimes(2)
  })

  it('skips unchanged user stats writes and writes only changed license categories', async () => {
    const sportsCar = makeLicense({ categoryId: 5, irating: 2500 })
    const formulaCar = makeLicense({
      categoryId: 6,
      category: 'Formula Car',
      categoryName: 'Formula Car',
      irating: 1800,
    })

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-unchanged', iracingCustomerId: 3001, iracingName: 'Steady Driver' },
      { id: 'user-one-change', iracingCustomerId: 3002, iracingName: 'Improving Driver' },
      { id: 'user-multi-change', iracingCustomerId: 3003, iracingName: 'Old Name' },
    ] as never)

    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([
      {
        userId: 'user-unchanged',
        categoryId: 5,
        category: sportsCar.category,
        irating: 2500,
        licenseLevel: sportsCar.licenseLevel,
        licenseGroup: sportsCar.groupId,
        safetyRating: sportsCar.safetyRating,
        cpi: sportsCar.cpi,
        ttRating: sportsCar.ttRating,
        mprNumRaces: sportsCar.mprNumRaces,
        color: sportsCar.color,
        groupName: sportsCar.groupName,
      },
      {
        userId: 'user-one-change',
        categoryId: 5,
        category: sportsCar.category,
        irating: 2500,
        licenseLevel: sportsCar.licenseLevel,
        licenseGroup: sportsCar.groupId,
        safetyRating: sportsCar.safetyRating,
        cpi: sportsCar.cpi,
        ttRating: sportsCar.ttRating,
        mprNumRaces: sportsCar.mprNumRaces,
        color: sportsCar.color,
        groupName: sportsCar.groupName,
      },
      {
        userId: 'user-one-change',
        categoryId: 6,
        category: formulaCar.category,
        irating: 1800,
        licenseLevel: formulaCar.licenseLevel,
        licenseGroup: formulaCar.groupId,
        safetyRating: formulaCar.safetyRating,
        cpi: formulaCar.cpi,
        ttRating: formulaCar.ttRating,
        mprNumRaces: formulaCar.mprNumRaces,
        color: formulaCar.color,
        groupName: formulaCar.groupName,
      },
    ] as never)

    vi.mocked(fetchDriverStats).mockImplementation(
      async (custId: number): Promise<IRacingMemberInfo> => {
        if (custId === 3001) {
          return {
            custId,
            displayName: 'Steady Driver',
            licenses: { sports_car: sportsCar },
          }
        }
        if (custId === 3002) {
          return {
            custId,
            displayName: 'Improving Driver',
            licenses: {
              sports_car: sportsCar, // unchanged
              formula_car: { ...formulaCar, irating: 1950 }, // changed!
            },
          }
        }
        return {
          custId,
          displayName: 'New Name', // name changed + 1 new license
          licenses: { sports_car: sportsCar },
        }
      }
    )
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    vi.mocked(prisma.racerStats.upsert).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    // Batch preload happened once for all users
    expect(prisma.racerStats.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.racerStats.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['user-unchanged', 'user-one-change', 'user-multi-change'] } },
      })
    )
    // Only user-multi-change updated iracingName
    expect(prisma.user.update).toHaveBeenCalledTimes(1)
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-multi-change' },
      data: { iracingName: 'New Name' },
    })
    // Only formula_car for user-one-change + sports_car for user-multi-change upserted (2 total, not 4)
    expect(prisma.racerStats.upsert).toHaveBeenCalledTimes(2)
    // Only user-multi-change had >1 op so only 1 $transaction ran
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    // Unchanged user did not trigger per-user revalidatePath; /roster only revalidated once at end
    expect(revalidatePath).not.toHaveBeenCalledWith('/users/user-unchanged')
    expect(revalidatePath).not.toHaveBeenCalledWith('/drivers/user-unchanged')
    expect(revalidatePath).toHaveBeenCalledWith('/users/user-one-change')
    expect(revalidatePath).toHaveBeenCalledWith('/drivers/user-one-change')
    expect(revalidatePath).toHaveBeenCalledWith('/users/user-multi-change')
    expect(revalidatePath).toHaveBeenCalledWith('/drivers/user-multi-change')
    expect(
      vi.mocked(revalidatePath).mock.calls.filter(([path]) => path === '/roster')
    ).toHaveLength(1)
  })

  it('caps concurrent team fetches, deduplicates overlapping TeamMembers in one batch, and skips unchanged teams', async () => {
    const teams = Array.from({ length: 8 }, (_, i) => ({
      id: `team-${i}`,
      iracingTeamId: -400000 - i,
      // Teams 0..5 are already up to date; teams 6..7 have new membership
      teamMembers: i < 6 ? [{ id: 'tm-shared' }] : [],
      members: i < 6 ? [{ id: 'user-shared' }] : [],
      roles: i < 6 ? [{ teamMemberId: 'tm-shared', isOwner: true, isAdmin: false }] : [],
    }))

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-shared', iracingCustomerId: 5001, iracingName: 'Shared Driver' },
    ] as never)
    vi.mocked(fetchDriverStats).mockResolvedValue({
      custId: 5001,
      displayName: 'Shared Driver',
      licenses: {},
    })
    vi.mocked(prisma.team.findMany).mockResolvedValue(teams as never)

    let inFlight = 0
    let maxInFlight = 0
    vi.mocked(fetchTeamMembers).mockImplementation(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await delay(10)
      inFlight -= 1
      return [{ custId: 5001, displayName: 'Shared Driver', owner: true, admin: false }]
    })

    // Shared member already exists with same displayName
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { id: 'tm-shared', custId: 5001, displayName: 'Shared Driver' },
    ] as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, teamsCount: 8 })
    expect(maxInFlight).toBe(SYNC_API_CONCURRENCY)
    // Single deduplicated lookup across all 8 overlapping teams; 0 creates, 0 upserts
    expect(prisma.teamMember.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.teamMember.findMany).toHaveBeenCalledWith({
      where: { custId: { in: [5001] } },
      select: { id: true, custId: true, displayName: true },
    })
    expect(prisma.teamMember.createMany).not.toHaveBeenCalled()
    expect(prisma.teamMember.upsert).not.toHaveBeenCalled()
    // Only teams 6 and 7 needed DB updates (teams 0..5 were unchanged and skipped)
    expect(prisma.team.update).toHaveBeenCalledTimes(2)
    expect(prisma.teamMemberRole.deleteMany).toHaveBeenCalledTimes(2)
  })

  it('isolates per-team DB write errors without aborting remaining teams', async () => {
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-fail', iracingTeamId: -500001, teamMembers: [], members: [], roles: [] },
      { id: 'team-ok', iracingTeamId: -500002, teamMembers: [], members: [], roles: [] },
    ] as never)
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 6001, displayName: 'Driver Six', owner: true, admin: false },
    ])
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { id: 'tm-6001', custId: 6001, displayName: 'Driver Six' },
    ] as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockImplementation((async (args: {
      where: { teamId: string }
    }) => {
      if (args.where.teamId === 'team-fail') {
        throw new Error('Deadlock on team-fail')
      }
      return { count: 0 }
    }) as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, teamsCount: 1 })
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'team-fail', iracingTeamId: -500001 }),
      'Failed to sync memberships for team'
    )
  })

  it('keeps overall sync successful if batch TeamMember sync fails', async () => {
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -600001, teamMembers: [], members: [], roles: [] },
    ] as never)
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 7001, displayName: 'Driver Seven', owner: true, admin: false },
    ])
    vi.mocked(prisma.teamMember.findMany).mockRejectedValueOnce(new Error('DB transient error'))

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, teamsCount: 0 })
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ source: SyncSource.CRON, teamsAffected: 1 }),
      'Failed to sync team member records'
    )
  })

  it('logs structured phaseDurationsMs, counts, skipped, and failures on sync completion', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-1', externalId: 1, name: 'GT3', shortName: 'GT3' },
    ] as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    if (!result.success) return

    expect(result.phaseDurationsMs).toEqual({
      fetchGlobal: expect.any(Number),
      carClasses: expect.any(Number),
      events: expect.any(Number),
      users: expect.any(Number),
      teams: expect.any(Number),
      totalMs: expect.any(Number),
    })

    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        source: SyncSource.CRON,
        phaseDurationsMs: expect.objectContaining({
          fetchGlobal: expect.any(Number),
          carClasses: expect.any(Number),
          events: expect.any(Number),
          users: expect.any(Number),
          teams: expect.any(Number),
          totalMs: expect.any(Number),
        }),
        counts: expect.objectContaining({
          carClasses: 1,
          events: 0,
          users: 0,
          teams: 0,
        }),
        skipped: expect.objectContaining({
          carClassesUnchanged: 1,
          eventsUnchanged: 0,
          usersUnchanged: 0,
          teamsUnchanged: 0,
        }),
        failures: {
          usersFailed: 0,
          teamsFailed: 0,
        },
      }),
      expect.stringContaining('[CRON] Completed iRacing sync in ')
    )
  })

  it('persists sportingRuleset on event upsert and updates existing events when sportingRuleset changes', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3', shortName: 'GT3' },
    ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ev-nec',
        name: 'NEC 4h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Nürburgring Combined',
        description: 'Endurance',
        sportingRuleset: 'NEC',
        carClassIds: [1],
        races: [{ externalId: 'r-nec-1', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    // Existing legacy event has sportingRuleset: null -> should trigger update to 'NEC'
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-ev-nec',
        externalId: 'ev-nec',
        name: 'NEC 4h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Nürburgring Combined',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        sportingRuleset: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            id: 'db-r-nec-1',
            externalId: 'r-nec-1',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
          },
        ],
      },
    ] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-ev-nec' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ev-nec' },
        update: expect.objectContaining({ sportingRuleset: 'NEC' }),
        create: expect.objectContaining({ sportingRuleset: 'NEC' }),
      })
    )

    // Unchanged sportingRuleset ('NEC' === 'NEC') skips upsert; legacy null -> 'NONE' triggers upsert
    vi.mocked(prisma.event.upsert).mockClear()
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ev-nec',
        name: 'NEC 4h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Nürburgring Combined',
        description: 'Endurance',
        sportingRuleset: 'NEC',
        carClassIds: [1],
        races: [{ externalId: 'r-nec-1', startTime: futureStart, endTime: futureEnd }],
      },
      {
        externalId: 'ev-creventic',
        name: 'Creventic 12h',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Spa',
        description: 'Endurance',
        sportingRuleset: 'NONE',
        carClassIds: [1],
        races: [{ externalId: 'r-crev-1', startTime: futureStart, endTime: futureEnd }],
      },
    ])
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'db-ev-nec',
        externalId: 'ev-nec',
        name: 'NEC 4h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Nürburgring Combined',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        sportingRuleset: 'NEC',
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            id: 'db-r-nec-1',
            externalId: 'r-nec-1',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
          },
        ],
      },
      {
        id: 'db-ev-crev',
        externalId: 'ev-creventic',
        name: 'Creventic 12h',
        startTime: new Date(futureStart),
        endTime: new Date(futureEnd),
        track: 'Spa',
        trackConfig: null,
        description: 'Endurance',
        licenseGroup: null,
        sportingRuleset: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
        skies: null,
        precipChance: null,
        durationMins: null,
        raceWeekNum: null,
        seriesId: null,
        seasonId: null,
        carClasses: [{ id: 'cc-gt3' }],
        races: [
          {
            id: 'db-r-crev-1',
            externalId: 'r-crev-1',
            startTime: new Date(futureStart),
            endTime: new Date(futureEnd),
          },
        ],
      },
    ] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-ev-crev' } as never)

    const secondResult = await runIRacingSync(SyncSource.CRON)
    expect(secondResult.success).toBe(true)
    expect(prisma.event.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ev-creventic' },
        update: expect.objectContaining({ sportingRuleset: 'NONE' }),
      })
    )
  })

  it('omits iraceplanSync from result when iRacePlan integration is unconfigured', async () => {
    mockSyncUpcomingIRacePlanLinks.mockResolvedValueOnce({
      status: 'unconfigured',
      success: true,
      linkedCount: 0,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    })

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    expect(mockSyncUpcomingIRacePlanLinks).toHaveBeenCalledWith({ trigger: 'cron' })
    if (result.success) {
      expect(result.iraceplanSync).toBeUndefined()
    }
  })

  it('isolates iRacePlan status=failed without aborting runIRacingSync', async () => {
    mockSyncUpcomingIRacePlanLinks.mockResolvedValueOnce({
      status: 'failed',
      success: false,
      error: 'iRacePlan API rate-limited (HTTP 429)',
      linkedCount: 0,
      candidatesChecked: 3,
      skippedAlreadyLinked: 0,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    })

    const result = await runIRacingSync(SyncSource.MANUAL)

    expect(result.success).toBe(true)
    expect(mockSyncUpcomingIRacePlanLinks).toHaveBeenCalledWith({ trigger: 'manual' })
    if (result.success) {
      expect(result.iraceplanSync).toEqual({
        status: 'failed',
        linkedCount: 0,
        error: 'iRacePlan API rate-limited (HTTP 429)',
      })
    }
  })

  it('isolates an unexpected throw from syncUpcomingIRacePlanLinks without aborting runIRacingSync', async () => {
    mockSyncUpcomingIRacePlanLinks.mockRejectedValueOnce(new Error('Unexpected socket reset'))

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.iraceplanSync).toEqual({
        status: 'failed',
        linkedCount: 0,
        error: 'iRacePlan sync failed unexpectedly',
      })
    }
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), source: SyncSource.CRON }),
      'Unexpected error running iRacePlan strategy link sync'
    )
  })

  it('reconciles a disappeared upcoming season in place via event.update + race.update without firing duplicate Discord notifications', async () => {
    const slot1Start = futureStart
    const slot1End = new Date(Date.parse(futureStart) + 4 * 60 * 60 * 1000).toISOString()
    const slot2Start = new Date(Date.parse(futureStart) + 9 * 60 * 60 * 1000).toISOString()
    const slot2End = new Date(Date.parse(slot2Start) + 4 * 60 * 60 * 1000).toISOString()

    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 1, name: 'GT3 Class', shortName: 'GT3' },
    ])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3 Class', shortName: 'GT3', alias: null },
    ] as never)

    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot2End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: 'Endurance',
        tempValue: 74,
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [1],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: slot1Start, endTime: slot1End },
          { externalId: 'ir_573_6820_w0_s1', startTime: slot2Start, endTime: slot2End },
        ],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(2)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_old_6819',
          externalId: 'ir_573_6819_w0',
          name: '2026 THE Production Car Challenge',
          startTime: new Date(slot1Start),
          endTime: new Date(slot2End),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          description: 'Endurance',
          licenseGroup: null,
          tempValue: 73,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          durationMins: null,
          raceWeekNum: 1,
          seriesId: 573,
          seasonId: 6819,
          sportingRuleset: null,
          carClasses: [{ id: 'cc-gt3', externalId: 1 }],
          races: [
            {
              id: 'race_old_s0',
              externalId: 'ir_573_6819_w0_s0',
              startTime: new Date(slot1Start),
              endTime: new Date(slot1End),
              eventId: 'evt_old_6819',
            },
            {
              id: 'race_old_s1',
              externalId: 'ir_573_6819_w0_s1',
              startTime: new Date(slot2Start),
              endTime: new Date(slot2End),
              eventId: 'evt_old_6819',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'evt_old_6819' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 1, newEventsCount: 0 })
    expect(prisma.event.upsert).not.toHaveBeenCalled()
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'evt_old_6819' },
        data: expect.objectContaining({
          externalId: 'ir_573_6820_w0',
          seasonId: 6820,
          tempValue: 74,
        }),
      })
    )
    expect(prisma.race.update).toHaveBeenCalledTimes(2)
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race_old_s0' },
      data: { externalId: 'ir_573_6820_w0_s0', endTime: new Date(slot1End) },
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race_old_s1' },
      data: { externalId: 'ir_573_6820_w0_s1', endTime: new Date(slot2End) },
    })
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
  })

  it('does not overwrite existing event when both old and new seasonIds are simultaneously active in payload', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6819_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6819,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6819_w0_s0', startTime: futureStart, endTime: futureEnd }],
      },
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s0', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    const existing6819 = {
      id: 'evt_old_6819',
      externalId: 'ir_573_6819_w0',
      name: '2026 THE Production Car Challenge',
      startTime: new Date(futureStart),
      endTime: new Date(futureEnd),
      track: 'Virginia International Raceway',
      trackConfig: 'Grand Course',
      iracingTrackId: 400,
      description: '',
      licenseGroup: null,
      tempValue: null,
      tempUnits: null,
      relHumidity: null,
      skies: null,
      precipChance: null,
      durationMins: null,
      raceWeekNum: 1,
      seriesId: 573,
      seasonId: 6819,
      sportingRuleset: null,
      carClasses: [],
      races: [
        {
          id: 'race_6819_s0',
          externalId: 'ir_573_6819_w0_s0',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          eventId: 'evt_old_6819',
        },
      ],
    }

    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany).mockResolvedValue([existing6819] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'evt_new_6820' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 2, newEventsCount: 1 })
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_573_6820_w0' },
        create: expect.objectContaining({ discoveryNotifiedAt: null }),
      })
    )
  })

  it('excludes past disappeared events from season replacement matching', async () => {
    const pastStart = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
    const pastEnd = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s0', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_past_6000',
          externalId: 'ir_573_6000_w0',
          name: '2025 THE Production Car Challenge',
          startTime: new Date(pastStart),
          endTime: new Date(pastEnd),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          seriesId: 573,
          seasonId: 6000,
          raceWeekNum: 1,
          carClasses: [],
          races: [
            {
              id: 'race_past_s0',
              externalId: 'ir_573_6000_w0_s0',
              startTime: new Date(futureStart),
              endTime: new Date(futureEnd),
              eventId: 'evt_past_6000',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'evt_new_6820' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(prisma.event.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          externalId: { not: null },
          OR: [{ seriesId: { in: [573] } }, { seriesId: null }],
          endTime: { gt: expect.any(Date) },
        },
      })
    )
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(result).toMatchObject({ success: true, newEventsCount: 1 })
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_573_6820_w0' },
        create: expect.objectContaining({ discoveryNotifiedAt: null }),
      })
    )
  })

  it('logs warning and falls back to normal upsert when season replacement matching is ambiguous', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s0', startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(2)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_old_a',
          externalId: 'ir_573_6818_w0',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          seriesId: 573,
          seasonId: 6818,
          raceWeekNum: 1,
          carClasses: [],
          races: [
            {
              id: 'race_a',
              externalId: 'ir_573_6818_w0_s0',
              startTime: new Date(futureStart),
              endTime: new Date(futureEnd),
              eventId: 'evt_old_a',
            },
          ],
        },
        {
          id: 'evt_old_b',
          externalId: 'ir_573_6819_w0',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          seriesId: 573,
          seasonId: 6819,
          raceWeekNum: 1,
          carClasses: [],
          races: [
            {
              id: 'race_b',
              externalId: 'ir_573_6819_w0_s0',
              startTime: new Date(futureStart),
              endTime: new Date(futureEnd),
              eventId: 'evt_old_b',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'evt_new_6820' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(mockLogger.warn).toHaveBeenCalledWith(
      { ambiguousExternalIds: ['ir_573_6820_w0'] },
      'Skipped automatic season replacement reconciliation due to ambiguous candidate matches'
    )
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_573_6820_w0' },
      })
    )
    expect(result).toMatchObject({ success: true, newEventsCount: 1 })
  })

  it('skips disappeared-event lookup query when all incoming events already exist by externalId', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s0', startTime: futureStart, endTime: futureEnd }],
      },
    ])
    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([
        {
          id: 'evt_6820',
          externalId: 'ir_573_6820_w0',
          name: '2026 THE Production Car Challenge',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          description: '',
          licenseGroup: null,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          durationMins: null,
          raceWeekNum: 1,
          seriesId: 573,
          seasonId: 6820,
          sportingRuleset: null,
          carClasses: [],
          races: [
            {
              id: 'race_6820_s0',
              externalId: 'ir_573_6820_w0_s0',
              startTime: new Date(futureStart),
              endTime: new Date(futureEnd),
              eventId: 'evt_6820',
            },
          ],
        },
      ] as never)
      .mockResolvedValueOnce([] as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 1, newEventsCount: 0 })
    // 1st query: batch preload; 2nd query: pending discovery digest queue (zero disappeared-event OR lookup)
    expect(prisma.event.findMany).toHaveBeenCalledTimes(2)
    expect(prisma.event.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ OR: expect.anything() }),
      })
    )
  })

  it('still adopts new externalId when metadata and car classes are identical, omitting carClasses.set', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 1, name: 'GT3 Class', shortName: 'GT3' },
    ])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3 Class', shortName: 'GT3', alias: null },
    ] as never)
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: futureStart,
        endTime: futureEnd,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: 'Endurance',
        tempValue: 73,
        raceWeekNum: 1,
        seriesId: undefined,
        seasonId: 6819,
        carClassIds: [1],
        races: [{ startTime: futureStart, endTime: futureEnd }],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_old_6819',
          externalId: 'ir_573_6819_w0',
          name: '2026 THE Production Car Challenge',
          startTime: new Date(futureStart),
          endTime: new Date(futureEnd),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          description: 'Endurance',
          licenseGroup: null,
          tempValue: 73,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          durationMins: null,
          raceWeekNum: 1,
          seriesId: null,
          seasonId: 6819,
          sportingRuleset: null,
          carClasses: [{ id: 'cc-gt3', externalId: 1 }],
          races: [
            {
              id: 'race_old_s0',
              externalId: 'ir_573_6819_w0_s0',
              startTime: new Date(futureStart),
              endTime: new Date(futureEnd),
              eventId: 'evt_old_6819',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'evt_old_6819' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 1, newEventsCount: 0 })
    const updateCall = vi.mocked(prisma.event.update).mock.calls[0]?.[0]
    expect(updateCall?.data).not.toHaveProperty('carClasses')
    expect(prisma.race.update).not.toHaveBeenCalled()
    expect(prisma.race.upsert).not.toHaveBeenCalled()
    expect(prisma.race.create).not.toHaveBeenCalled()
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
  })

  it('handles multi-entry eventGroup split slots during adoption without colliding on second entry', async () => {
    const slot1Start = futureStart
    const slot1End = new Date(Date.parse(futureStart) + 4 * 60 * 60 * 1000).toISOString()
    const slot2Start = new Date(Date.parse(futureStart) + 9 * 60 * 60 * 1000).toISOString()
    const slot2End = new Date(Date.parse(slot2Start) + 4 * 60 * 60 * 1000).toISOString()

    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot1End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s0', startTime: slot1Start, endTime: slot1End }],
      },
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot1End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [],
        races: [{ externalId: 'ir_573_6820_w0_s1', startTime: slot2Start, endTime: slot2End }],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_old_6819',
          externalId: 'ir_573_6819_w0',
          name: '2026 THE Production Car Challenge',
          startTime: new Date(slot1Start),
          endTime: new Date(slot1End),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          description: '',
          licenseGroup: null,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          durationMins: null,
          raceWeekNum: 1,
          seriesId: 573,
          seasonId: 6819,
          sportingRuleset: null,
          carClasses: [],
          races: [
            {
              id: 'race_old_s0',
              externalId: 'ir_573_6819_w0_s0',
              startTime: new Date(slot1Start),
              endTime: new Date(slot1End),
              eventId: 'evt_old_6819',
            },
            {
              id: 'race_old_s1',
              externalId: 'ir_573_6819_w0_s1',
              startTime: new Date(slot2Start),
              endTime: new Date(slot2End),
              eventId: 'evt_old_6819',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'evt_old_6819' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 2, newEventsCount: 0 })
    expect(prisma.race.update).toHaveBeenCalledTimes(2)
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race_old_s0' },
      data: { externalId: 'ir_573_6820_w0_s0', endTime: new Date(slot1End) },
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race_old_s1' },
      data: { externalId: 'ir_573_6820_w0_s1', endTime: new Date(slot2End) },
    })
    expect(prisma.race.upsert).not.toHaveBeenCalled()
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
  })

  it('handles Tier 2 adoption with carClasses update, new slot upsert, fallback create, and mixed new event notifications', async () => {
    const slot1Start = futureStart
    const slot1End = new Date(Date.parse(futureStart) + 4 * 60 * 60 * 1000).toISOString()
    const slot2Start = new Date(Date.parse(futureStart) + 9 * 60 * 60 * 1000).toISOString()
    const slot2End = new Date(Date.parse(slot2Start) + 4 * 60 * 60 * 1000).toISOString()
    const slot3Start = new Date(Date.parse(futureStart) + 18 * 60 * 60 * 1000).toISOString()
    const slot3End = new Date(Date.parse(slot3Start) + 4 * 60 * 60 * 1000).toISOString()
    const brandNewStart = new Date(Date.parse(futureStart) + 48 * 60 * 60 * 1000).toISOString()
    const brandNewEnd = new Date(Date.parse(brandNewStart) + 6 * 60 * 60 * 1000).toISOString()

    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 1, name: 'GT3 Class', shortName: 'GT3' },
    ])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 1, name: 'GT3 Class', shortName: 'GT3', alias: null },
    ] as never)
    vi.mocked(fetchSpecialEvents).mockResolvedValue([
      {
        externalId: 'ir_573_6820_w0',
        name: '2026 THE Production Car Challenge',
        startTime: slot1Start,
        endTime: slot3End,
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        description: '',
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        carClassIds: [1],
        races: [
          { externalId: 'ir_573_6820_w0_s0', startTime: slot1Start, endTime: slot1End },
          { externalId: 'ir_573_6820_w0_s1', startTime: slot3Start, endTime: slot3End },
          { startTime: slot3Start.replace(':00.000Z', ':01.000Z'), endTime: slot3End },
        ],
      },
      {
        externalId: 'ir_999_7000_w0',
        name: 'Brand New Special',
        startTime: brandNewStart,
        endTime: brandNewEnd,
        track: 'Daytona International Speedway',
        description: '',
        seriesId: 999,
        seasonId: 7000,
        raceWeekNum: 1,
        carClassIds: [1],
        races: [
          { externalId: 'ir_999_7000_w0_s0', startTime: brandNewStart, endTime: brandNewEnd },
        ],
      },
    ])

    vi.mocked(prisma.event.count).mockResolvedValue(1)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt_old_6819',
          externalId: 'ir_573_6819_w0',
          name: '2026 THE Production Car Challenge',
          startTime: new Date(slot1Start),
          endTime: new Date(slot2End),
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          iracingTrackId: 400,
          description: '',
          licenseGroup: null,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          durationMins: null,
          raceWeekNum: 1,
          seriesId: 573,
          seasonId: 6819,
          sportingRuleset: null,
          carClasses: [{ id: 'cc-stale', externalId: 1 }],
          races: [
            {
              id: 'race_old_s0',
              externalId: 'ir_573_6819_w0_s0',
              startTime: new Date(slot1Start),
              endTime: new Date(slot1End),
              eventId: 'evt_old_6819',
            },
            {
              id: 'race_old_s1',
              externalId: 'ir_573_6819_w0_s1',
              startTime: new Date(slot2Start),
              endTime: new Date(slot2End),
              eventId: 'evt_old_6819',
            },
          ],
        },
      ] as never)
    vi.mocked(prisma.event.update).mockResolvedValue({ id: 'evt_old_6819' } as never)
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'evt_brand_new' } as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, eventsCount: 2, newEventsCount: 1 })
    const adoptedUpdateCall = vi.mocked(prisma.event.update).mock.calls[0]?.[0]
    expect(adoptedUpdateCall).toMatchObject({
      where: { id: 'evt_old_6819' },
      data: {
        carClasses: { set: [{ id: 'cc-gt3' }] },
      },
    })
    expect(adoptedUpdateCall?.data).not.toHaveProperty('discoveryNotifiedAt')
    expect(prisma.race.create).toHaveBeenCalledTimes(1)
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'ir_999_7000_w0' },
        create: expect.objectContaining({
          name: 'Brand New Special',
          discoveryNotifiedAt: null,
        }),
      })
    )
  })
})

describe('syncUserStats standalone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    setupDefaultTransactionMock()
  })

  it('skips unchanged writes while still revalidating /roster and /users/:id', async () => {
    const lic = makeLicense()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      iracingCustomerId: 7777,
      iracingName: 'Solo Driver',
    } as never)
    vi.mocked(prisma.racerStats.findMany).mockResolvedValue([
      {
        categoryId: lic.categoryId,
        category: lic.category,
        irating: lic.irating,
        licenseLevel: lic.licenseLevel,
        licenseGroup: lic.groupId,
        safetyRating: lic.safetyRating,
        cpi: lic.cpi,
        ttRating: lic.ttRating,
        mprNumRaces: lic.mprNumRaces,
        color: lic.color,
        groupName: lic.groupName,
      },
    ] as never)
    vi.mocked(fetchDriverStats).mockResolvedValue({
      custId: 7777,
      displayName: 'Solo Driver',
      licenses: { sports_car: lic },
    })

    const result = await syncUserStats('user-solo')

    expect(result).toEqual({ success: true, count: 1 })
    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(prisma.racerStats.upsert).not.toHaveBeenCalled()
    expect(revalidatePath).toHaveBeenCalledWith('/roster')
    expect(revalidatePath).toHaveBeenCalledWith('/users/user-solo')
    expect(revalidatePath).toHaveBeenCalledWith('/drivers/user-solo')
  })

  it('throws UserFacingError when user has no iracingCustomerId', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      iracingCustomerId: null,
      iracingName: null,
    } as never)

    await expect(syncUserStats('user-no-id')).rejects.toThrow(
      'User does not have an iRacing Customer ID set.'
    )
    expect(fetchDriverStats).not.toHaveBeenCalled()
  })
})

describe('syncAllTeamMembersForUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    _resetTeamSyncStateForTesting()
    mockFeatures.iracingSync = true
    setupDefaultTransactionMock()
    vi.mocked(prisma.team.findUnique).mockResolvedValue(null as never)
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { id: 'tm-1', custId: 1001, displayName: 'Alice' },
    ] as never)
    vi.mocked(prisma.teamMember.createMany).mockResolvedValue({ count: 0 } as never)
  })

  it('returns an error when iRacing sync feature flag is disabled', async () => {
    mockFeatures.iracingSync = false

    const result = await syncAllTeamMembersForUser()

    expect(result).toEqual({ success: false, error: 'iRacing integration is not enabled.' })
    expect(prisma.team.findMany).not.toHaveBeenCalled()
  })

  it('syncs all iRacing-linked teams and enforces global cooldown on immediate repeat calls', async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-1', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -330963 },
    ] as never)
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 1001, displayName: 'Alice', owner: true, admin: true },
    ])
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const first = await syncAllTeamMembersForUser(1_000_000)
    expect(first.success).toBe(true)
    if (first.success) {
      expect(first.skippedCooldown).toBe(false)
      if (!first.skippedCooldown) {
        expect(first.syncedTeamsCount).toBe(1)
        expect(first.totalTeamsCount).toBe(1)
      }
    }
    expect(prisma.team.findMany).toHaveBeenCalledWith({
      where: { isManualPlaceholder: false },
      select: { id: true, iracingTeamId: true },
    })
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout')
    expect(revalidatePath).toHaveBeenCalledWith('/profile')

    // Immediate second call within cooldown skips iRacing calls
    const second = await syncAllTeamMembersForUser(Date.now() + 1_000)
    expect(second.success).toBe(true)
    if (second.success && second.skippedCooldown) {
      expect(second.retryAfterSeconds).toBeGreaterThan(0)
      expect(second.retryAfterSeconds).toBeLessThanOrEqual(TEAM_SYNC_COOLDOWN_MS / 1000)
    } else {
      throw new Error('Expected cooldown response')
    }
    expect(fetchTeamMembers).toHaveBeenCalledTimes(1)
  })

  it('coalesces concurrent calls into a single iRacing sync pass', async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-1', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -330963 },
    ] as never)
    vi.mocked(fetchTeamMembers).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve([{ custId: 1001, displayName: 'Alice', owner: true, admin: true }]),
            20
          )
        )
    )
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const [a, b] = await Promise.all([syncAllTeamMembersForUser(), syncAllTeamMembersForUser()])

    expect(a).toEqual(b)
    expect(fetchTeamMembers).toHaveBeenCalledTimes(1)
  })

  it('returns failure and does not set cooldown when all teams fail to fetch', async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-1', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -330963 },
    ] as never)
    vi.mocked(fetchTeamMembers).mockResolvedValue([])

    const first = await syncAllTeamMembersForUser()
    expect(first).toEqual({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })

    // Retrying immediately should not be blocked by cooldown
    const second = await syncAllTeamMembersForUser()
    expect(second.success).toBe(false)
    expect(fetchTeamMembers).toHaveBeenCalledTimes(2)
  })
})
