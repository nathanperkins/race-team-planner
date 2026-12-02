import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { batchAssignTeams, getTeams, syncTeamMembers } from './actions'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { sendTeamsAssignmentNotification } from '@/app/actions'
import { syncSingleTeamMembers } from '@/lib/services/sync-service'
import { revalidatePath } from 'next/cache'

// Mock dependencies
vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(),
    race: {
      findUnique: vi.fn(),
    },
    team: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}))

vi.mock('@/lib/services/sync-service', () => ({
  syncSingleTeamMembers: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/app/actions', () => ({
  sendTeamsAssignmentNotification: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

describe('batchAssignTeams', () => {
  const mockSession = {
    user: { id: 'admin-1', role: 'ADMIN' },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue(mockSession as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends Discord notification after batch assigning teams', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock the race with existing snapshot and no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      teamsAssigned: true,
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'Alice' },
      },
      discordTeamThreads: null,
    } as any)

    // Mock the transaction to execute successfully
    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    // Mock the update to succeed
    vi.mocked(prisma as any).registration = {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ teamId: null, raceId }),
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    const assignments = [
      { registrationId: 'reg-1', teamId: 'team-2' }, // Moving Alice from team-1 to team-2
    ]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify that sendTeamsAssignmentNotification was called
    expect(sendTeamsAssignmentNotification).toHaveBeenCalledWith(raceId)
  })

  it('preserves car class when updating existing registrations', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock race with no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)

    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    const mockUpdate = vi.fn().mockResolvedValue({})
    const mockFindUnique = vi.fn().mockResolvedValue({ teamId: null, raceId })
    vi.mocked(prisma as any).registration = {
      update: mockUpdate,
      findUnique: mockFindUnique,
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    const assignments = [
      { registrationId: 'reg-1', teamId: 'team-2' }, // Existing registration
    ]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify that update was called with ONLY teamId (not raceId or carClassId)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        teamId: 'team-2',
      },
    })
  })

  it('inherits car class from team when creating new manual driver', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock race with no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)

    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    const mockCreate = vi.fn().mockResolvedValue({})
    const mockFindFirst = vi
      .fn()
      // First call: find manual driver (returns null, will create new)
      .mockResolvedValueOnce(null)
      // Second call: find team's existing registration to get car class
      .mockResolvedValueOnce({ carClassId: 'class-lmp2' })

    vi.mocked(prisma as any).manualDriver = {
      findFirst: mockFindFirst,
      create: vi.fn().mockResolvedValue({ id: 'manual-1' }),
    }
    vi.mocked(prisma as any).registration = {
      findFirst: mockFindFirst,
      create: mockCreate,
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    const assignments = [
      {
        manualName: 'New Driver',
        manualIR: 1500,
        teamId: 'team-1',
      },
    ]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify that the new registration uses the team's car class (LMP2), not the provided GT3
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        manualDriverId: 'manual-1',
        teamId: 'team-1',
        raceId: 'race-123',
        carClassId: 'class-lmp2', // Inherited from team, not the provided GT3
      },
    })
  })

  it('falls back to provided car class when team has no existing members', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock race with no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)

    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    const mockCreate = vi.fn().mockResolvedValue({})
    const mockFindFirst = vi
      .fn()
      // First call: find manual driver (returns null)
      .mockResolvedValueOnce(null)
      // Second call: find team's registration (no existing members)
      .mockResolvedValueOnce(null)

    vi.mocked(prisma as any).manualDriver = {
      findFirst: mockFindFirst,
      create: vi.fn().mockResolvedValue({ id: 'manual-1' }),
    }
    vi.mocked(prisma as any).registration = {
      findFirst: mockFindFirst,
      create: mockCreate,
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    const assignments = [
      {
        manualName: 'New Driver',
        manualIR: 1500,
        teamId: 'team-1',
      },
    ]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify that the new registration uses the provided car class (GT3) as fallback
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        manualDriverId: 'manual-1',
        teamId: 'team-1',
        raceId: 'race-123',
        carClassId: 'class-gt3', // Falls back to provided carClassId
      },
    })
  })

  it('handles mixed assignment of existing and new drivers correctly', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock race with no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)

    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    const mockUpdate = vi.fn().mockResolvedValue({})
    const mockCreate = vi.fn().mockResolvedValue({})
    const mockFindUnique = vi.fn().mockResolvedValue({ teamId: null, raceId })
    const mockFindFirst = vi
      .fn()
      // First call: find manual driver (returns null, will create)
      .mockResolvedValueOnce(null)
      // Second call: find team's existing registration for car class
      .mockResolvedValueOnce({ carClassId: 'class-lmp2' })

    vi.mocked(prisma as any).manualDriver = {
      findFirst: mockFindFirst,
      create: vi.fn().mockResolvedValue({ id: 'manual-1' }),
    }
    vi.mocked(prisma as any).registration = {
      update: mockUpdate,
      findUnique: mockFindUnique,
      findFirst: mockFindFirst,
      create: mockCreate,
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    const assignments = [
      // Existing user being moved to a different team
      { registrationId: 'reg-1', teamId: 'team-2' },
      // New manual driver being added to team with existing members
      {
        manualName: 'New Driver',
        manualIR: 1500,
        teamId: 'team-2',
      },
    ]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify existing registration only had teamId updated
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        teamId: 'team-2',
      },
    })

    // Verify new manual driver inherited car class from team
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        manualDriverId: 'manual-1',
        teamId: 'team-2',
        raceId: 'race-123',
        carClassId: 'class-lmp2', // Inherited from team
      },
    })

    // Verify notification was sent
    expect(sendTeamsAssignmentNotification).toHaveBeenCalledWith(raceId)
  })

  it('sets teamsAssigned flag to true after batch assignment', async () => {
    const raceId = 'race-123'
    const carClassId = 'class-gt3'

    // Mock race with no Discord threads
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)

    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      return callback(prisma as any)
    })

    const mockUpdate = vi.fn().mockResolvedValue({})
    const mockRaceUpdate = vi.fn().mockResolvedValue({})

    vi.mocked(prisma as any).registration = {
      update: mockUpdate,
      findUnique: vi.fn().mockResolvedValue({ teamId: null, raceId }),
    }
    vi.mocked(prisma.race as any).update = mockRaceUpdate

    const assignments = [{ registrationId: 'reg-1', teamId: 'team-2' }]

    await batchAssignTeams(assignments, raceId, carClassId)

    // Verify that the race's teamsAssigned flag was set to true
    expect(mockRaceUpdate).toHaveBeenCalledWith({
      where: { id: raceId },
      data: { teamsAssigned: true },
    })
  })

  it('rejects cross-race registration IDs without updating them', async () => {
    const raceId = 'race-123'
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(prisma as any))

    const mockUpdate = vi.fn()
    vi.mocked(prisma as any).registration = {
      update: mockUpdate,
      findUnique: vi.fn().mockResolvedValue({ teamId: null, raceId: 'other-race' }),
    }

    await expect(
      batchAssignTeams([{ registrationId: 'reg-other', teamId: 'team-1' }], raceId, 'class-gt3')
    ).rejects.toThrow('Registration does not belong to this race')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('URL-encodes manual driver names in DiceBear avatar URLs', async () => {
    const raceId = 'race-123'
    vi.mocked(prisma.race.findUnique).mockResolvedValue({
      id: raceId,
      discordTeamThreads: null,
    } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(prisma as any))

    const mockManualCreate = vi.fn().mockResolvedValue({ id: 'manual-1' })
    vi.mocked(prisma as any).manualDriver = {
      findFirst: vi.fn().mockResolvedValue(null),
      create: mockManualCreate,
    }
    vi.mocked(prisma as any).registration = {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    }
    vi.mocked(prisma.race as any).update = vi.fn().mockResolvedValue({})

    await batchAssignTeams(
      [{ manualName: 'Alice & Bob#1', manualIR: 1600, teamId: 'team-1' }],
      raceId,
      'class-gt3'
    )

    expect(mockManualCreate).toHaveBeenCalledWith({
      data: {
        name: 'Alice & Bob#1',
        irating: 1600,
        image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Alice%20%26%20Bob%231',
      },
    })
  })
})

describe('syncTeamMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects non-admin users', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'user-1', role: 'USER' } } as any)

    await expect(syncTeamMembers('team-1')).rejects.toThrow('Unauthorized')
    expect(syncSingleTeamMembers).not.toHaveBeenCalled()
  })

  it('delegates to syncSingleTeamMembers and revalidates admin, roster, and events paths', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-1',
      iracingTeamId: 77777,
    } as any)
    vi.mocked(syncSingleTeamMembers).mockResolvedValue({ synced: true, memberCount: 12 })

    const result = await syncTeamMembers('team-1')

    expect(syncSingleTeamMembers).toHaveBeenCalledWith('team-1', 77777)
    expect(result).toEqual({ success: true, memberCount: 12 })
    expect(revalidatePath).toHaveBeenCalledWith('/admin')
    expect(revalidatePath).toHaveBeenCalledWith('/roster')
    expect(revalidatePath).toHaveBeenCalledWith('/events')
  })

  it('throws a descriptive error when syncSingleTeamMembers skips wiping on an empty/failed response', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-1',
      iracingTeamId: 77777,
    } as any)
    vi.mocked(syncSingleTeamMembers).mockResolvedValue({ synced: false, memberCount: 0 })

    await expect(syncTeamMembers('team-1')).rejects.toThrow(
      'Could not fetch team members from iRacing'
    )
  })
})

describe('getTeams', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects unauthenticated callers', async () => {
    vi.mocked(auth).mockResolvedValue(null as any)

    await expect(getTeams()).rejects.toThrow('Unauthorized')
    expect(prisma.team.findMany).not.toHaveBeenCalled()
  })

  it('rejects non-admin callers', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'user-1', role: 'USER' } } as any)

    await expect(getTeams()).rejects.toThrow('Unauthorized')
    expect(prisma.team.findMany).not.toHaveBeenCalled()
  })

  it('rejects callers whose admin role was revoked in DB', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'USER' } as any)

    await expect(getTeams()).rejects.toThrow('Unauthorized')
    expect(prisma.team.findMany).not.toHaveBeenCalled()
  })

  it('returns teams with member counts for admins', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    const now = new Date('2026-01-01T00:00:00Z')
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      {
        id: 'team-1',
        name: 'SRG GT3',
        alias: null,
        iracingTeamId: -12345,
        createdAt: now,
        updatedAt: now,
        teamMembers: [{ id: 'm1' }, { id: 'm2' }],
      },
    ] as any)

    const result = await getTeams()

    expect(result).toEqual([
      {
        id: 'team-1',
        name: 'SRG GT3',
        alias: null,
        iracingTeamId: -12345,
        createdAt: now,
        updatedAt: now,
        memberCount: 2,
      },
    ])
  })
})
