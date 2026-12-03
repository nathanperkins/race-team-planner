import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import {
  fetchCarClasses,
  fetchDriverStats,
  fetchSpecialEvents,
  fetchTeamMembers,
} from '@/lib/iracing'
import { sendNewEventsNotification } from '@/lib/discord'
import {
  handleCronSyncFailureAlert,
  handleCronSyncRecoveryAlert,
} from '@/lib/services/sync-alerting'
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

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(),
    syncLog: {
      create: vi.fn(),
      update: vi.fn(),
    },
    carClass: {
      upsert: vi.fn(),
    },
    event: {
      count: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    race: {
      upsert: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    racerStats: {
      upsert: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    teamMember: {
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

import { runIRacingSync, syncSingleTeamMembers } from './sync-service'

describe('syncSingleTeamMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockLogger()
    vi.mocked(prisma.$transaction).mockImplementation(async (arg: unknown) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg)
      }
      if (typeof arg === 'function') {
        return arg(prisma as never)
      }
      return []
    })
  })

  it('upserts team members and atomically updates roles and enrolled user connections', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([
      { custId: 1001, displayName: 'Alice Owner', owner: true, admin: true },
      { custId: 1002, displayName: 'Bob Driver', owner: false, admin: false },
    ])
    vi.mocked(prisma.teamMember.upsert)
      .mockResolvedValueOnce({ id: 'tm-1', custId: 1001, displayName: 'Alice Owner' } as never)
      .mockResolvedValueOnce({ id: 'tm-2', custId: 1002, displayName: 'Bob Driver' } as never)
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
    expect(prisma.teamMember.upsert).toHaveBeenCalledTimes(2)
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
  })

  it('preserves cached team memberships when fetchTeamMembers returns an empty array', async () => {
    vi.mocked(fetchTeamMembers).mockResolvedValue([])

    const result = await syncSingleTeamMembers('team-db-1', 55555)

    expect(result).toEqual({ synced: false, memberCount: 0 })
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
    vi.mocked(prisma.$transaction).mockImplementation(async (arg: unknown) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg)
      }
      if (typeof arg === 'function') {
        return arg(prisma as never)
      }
      return []
    })
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-1' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    vi.mocked(prisma.event.count).mockResolvedValue(5)
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(fetchSpecialEvents).mockResolvedValue([])
    vi.mocked(fetchCarClasses).mockResolvedValue([])
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-1', iracingCustomerId: 1001 },
    ] as never)
    vi.mocked(fetchDriverStats).mockResolvedValue({
      custId: 1001,
      displayName: 'Driver One',
      licenses: {},
    } as never)
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    vi.mocked(sendNewEventsNotification).mockResolvedValue(true)
    vi.mocked(handleCronSyncFailureAlert).mockResolvedValue(undefined)
    vi.mocked(handleCronSyncRecoveryAlert).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('syncs real iRacing teams (including negative team IDs) during scheduled sync and continues past individual team failures', async () => {
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-1', iracingTeamId: -330963 },
      { id: 'team-2', iracingTeamId: -330964 },
    ] as never)

    vi.mocked(fetchTeamMembers)
      .mockRejectedValueOnce(new Error('Transient timeout'))
      .mockResolvedValueOnce([
        { custId: 1001, displayName: 'Driver One', owner: true, admin: false },
      ])

    vi.mocked(prisma.teamMember.upsert).mockResolvedValue({
      id: 'tm-1',
      custId: 1001,
      displayName: 'Driver One',
    } as never)
    vi.mocked(prisma.teamMemberRole.deleteMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.teamMemberRole.createMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.team.update).mockResolvedValue({} as never)

    const result = await runIRacingSync(SyncSource.CRON)

    expect(prisma.team.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ iracingTeamId: { gt: 0 } }, { teamMembers: { some: {} } }],
      },
      select: { id: true, iracingTeamId: true },
    })
    expect(fetchTeamMembers).toHaveBeenCalledTimes(2)
    expect(fetchTeamMembers).toHaveBeenNthCalledWith(1, -330963)
    expect(fetchTeamMembers).toHaveBeenNthCalledWith(2, -330964)
    expect(result).toEqual({
      success: true,
      eventsCount: 0,
      newEventsCount: 0,
      carClassesCount: 0,
      usersCount: 1,
      teamsCount: 1,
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

    vi.mocked(prisma.$transaction).mockImplementation(async (arg: unknown) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg)
      }
      if (typeof arg === 'function') {
        return arg(prisma as never)
      }
      return []
    })
    vi.mocked(prisma.syncLog.create).mockResolvedValue({ id: 'sync-log-42' } as never)
    vi.mocked(prisma.syncLog.update).mockResolvedValue({} as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([])
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.upsert).mockResolvedValue({} as never)
    vi.mocked(sendNewEventsNotification).mockResolvedValue(true)
    vi.mocked(handleCronSyncFailureAlert).mockResolvedValue(undefined)
    vi.mocked(handleCronSyncRecoveryAlert).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('notifies Discord for newly discovered upcoming events, skips existing/past/duplicate events, and works for both CRON and MANUAL syncs', async () => {
    vi.mocked(fetchCarClasses).mockResolvedValue([
      { carClassId: 2, name: 'LMP2', shortName: 'LMP2' },
      { carClassId: 1, name: 'GT3', shortName: 'GT3' },
    ])
    vi.mocked(prisma.carClass.upsert)
      .mockResolvedValueOnce({ id: 'cc-lmp2' } as never)
      .mockResolvedValueOnce({ id: 'cc-gt3' } as never)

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
        tempValue: 74,
        precipChance: 15,
      },
      // Duplicate externalId in the same sync batch -> should only notify once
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
      },
      // New but already ended -> should NOT notify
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
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ externalId: 'existing-ev' }] as never)
    vi.mocked(prisma.event.upsert)
      .mockResolvedValueOnce({ id: 'db-existing' } as never)
      .mockResolvedValueOnce({ id: 'db-daytona' } as never)
      .mockResolvedValueOnce({ id: 'db-daytona' } as never)
      .mockResolvedValueOnce({ id: 'db-past' } as never)

    const result = await runIRacingSync(SyncSource.MANUAL)

    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { externalId: 'new-upcoming' },
        create: expect.objectContaining({ raceWeekNum: 3 }),
        update: expect.objectContaining({ raceWeekNum: 3 }),
      })
    )
    expect(prisma.event.count).toHaveBeenCalledWith({
      where: { externalId: { not: null } },
    })
    expect(result).toEqual({
      success: true,
      eventsCount: 4,
      newEventsCount: 1,
      carClassesCount: 2,
      usersCount: 0,
      teamsCount: 0,
    })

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
        carClasses: ['GT3', 'LMP2'],
        eventUrl: 'https://planner.example.com/events?eventId=db-daytona',
      },
    ])
    // Manual syncs do not emit cron recovery alerts
    expect(handleCronSyncRecoveryAlert).not.toHaveBeenCalled()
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
    expect(sendNewEventsNotification).not.toHaveBeenCalled()
  })

  it('keeps sync successful if sendNewEventsNotification throws', async () => {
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
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'db-wg' } as never)
    vi.mocked(sendNewEventsNotification).mockRejectedValueOnce(new Error('Discord 500'))

    const result = await runIRacingSync(SyncSource.CRON)

    expect(result).toMatchObject({ success: true, newEventsCount: 1 })
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), count: 1 }),
      'Failed to send new events Discord notification'
    )
    expect(handleCronSyncRecoveryAlert).toHaveBeenCalledTimes(1)
  })

  it('logs CRON failure at warn and calls handleCronSyncFailureAlert, while MANUAL failure logs at error and skips alerting', async () => {
    const boom = new Error('iRacing API 503')
    vi.mocked(fetchSpecialEvents).mockRejectedValueOnce(boom)

    const cronResult = await runIRacingSync(SyncSource.CRON)
    expect(cronResult).toEqual({ success: false, error: 'iRacing API 503' })
    expect(mockLogger.warn).toHaveBeenCalledWith(
      { err: boom, source: SyncSource.CRON },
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
      { err: manualBoom, source: SyncSource.MANUAL },
      'Failed to sync iRacing data'
    )
    expect(handleCronSyncFailureAlert).not.toHaveBeenCalled()
  })
})
