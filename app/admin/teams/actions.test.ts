import { describe, it, expect, vi, beforeEach } from 'vitest'
import { deleteTeam, getTeams, setTeamRequiredForOnboarding, syncTeamMembers } from './actions'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { syncSingleTeamMembers } from '@/lib/services/sync-service'
import { revalidatePath } from 'next/cache'

// Mock dependencies
vi.mock('@/lib/prisma', () => ({
  default: {
    team: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    registration: {
      count: vi.fn(),
    },
    raceTeam: {
      count: vi.fn(),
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

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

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

  it('returns teams with member counts and isManualPlaceholder flag for admins', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    const now = new Date('2026-01-01T00:00:00Z')
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      {
        id: 'team-1',
        name: 'SRG GT3',
        alias: null,
        iracingTeamId: -12345,
        requiredForOnboarding: true,
        isManualPlaceholder: false,
        createdAt: now,
        updatedAt: now,
        teamMembers: [{ id: 'm1' }, { id: 'm2' }],
      },
      {
        id: 'team-empty-official',
        name: 'SRG Retired',
        alias: null,
        iracingTeamId: -54321,
        requiredForOnboarding: false,
        isManualPlaceholder: false,
        createdAt: now,
        updatedAt: now,
        teamMembers: [],
      },
      {
        id: 'team-manual',
        name: 'Manual Reserve',
        alias: null,
        iracingTeamId: -1,
        requiredForOnboarding: false,
        isManualPlaceholder: true,
        createdAt: now,
        updatedAt: now,
        teamMembers: [],
      },
    ] as any)

    const result = await getTeams()

    expect(result).toEqual([
      {
        id: 'team-1',
        name: 'SRG GT3',
        alias: null,
        iracingTeamId: -12345,
        requiredForOnboarding: true,
        isManualPlaceholder: false,
        createdAt: now,
        updatedAt: now,
        memberCount: 2,
      },
      {
        id: 'team-empty-official',
        name: 'SRG Retired',
        alias: null,
        iracingTeamId: -54321,
        requiredForOnboarding: false,
        isManualPlaceholder: false,
        createdAt: now,
        updatedAt: now,
        memberCount: 0,
      },
      {
        id: 'team-manual',
        name: 'Manual Reserve',
        alias: null,
        iracingTeamId: -1,
        requiredForOnboarding: false,
        isManualPlaceholder: true,
        createdAt: now,
        updatedAt: now,
        memberCount: 0,
      },
    ])
  })
})

describe('setTeamRequiredForOnboarding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects non-admin callers', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'user-1', role: 'USER' } } as any)

    await expect(setTeamRequiredForOnboarding('team-1', true)).rejects.toThrow('Unauthorized')
    expect(prisma.team.update).not.toHaveBeenCalled()
  })

  it('rejects marking manual placeholder teams as required', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-manual',
      isManualPlaceholder: true,
    } as any)

    await expect(setTeamRequiredForOnboarding('team-manual', true)).rejects.toThrow(
      'Manual placeholder teams cannot be marked required for onboarding.'
    )
    expect(prisma.team.update).not.toHaveBeenCalled()
  })

  it('updates requiredForOnboarding and revalidates layout, admin, and profile for official iRacing teams (even with 0 members)', async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.team.findUnique).mockResolvedValue({
      id: 'team-1',
      isManualPlaceholder: false,
    } as any)
    vi.mocked(prisma.team.update).mockResolvedValue({
      id: 'team-1',
      requiredForOnboarding: true,
    } as any)

    const result = await setTeamRequiredForOnboarding('team-1', true)

    expect(result).toEqual({ id: 'team-1', requiredForOnboarding: true })
    expect(prisma.team.update).toHaveBeenCalledWith({
      where: { id: 'team-1' },
      data: { requiredForOnboarding: true },
      select: { id: true, requiredForOnboarding: true },
    })
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout')
    expect(revalidatePath).toHaveBeenCalledWith('/admin')
    expect(revalidatePath).toHaveBeenCalledWith('/profile')
  })

  it('rejects invalid teamId format in setTeamRequiredForOnboarding', async () => {
    await expect(setTeamRequiredForOnboarding('../invalid', true)).rejects.toThrow(
      'Invalid team ID'
    )
    expect(prisma.team.findUnique).not.toHaveBeenCalled()
  })
})

describe('deleteTeam', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin-1', role: 'ADMIN' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.registration.count).mockResolvedValue(0)
    vi.mocked(prisma.raceTeam.count).mockResolvedValue(0)
    vi.mocked(prisma.team.delete).mockResolvedValue({} as any)
  })

  it('blocks deletion when team is referenced by a canonical RaceTeam slot', async () => {
    vi.mocked(prisma.raceTeam.count).mockResolvedValue(2)

    await expect(deleteTeam('team-1')).rejects.toThrow(
      'Cannot delete team: It is currently assigned to 2 race team slot(s).'
    )
    expect(prisma.team.delete).not.toHaveBeenCalled()
  })

  it('deletes team when unused by registrations and RaceTeam slots', async () => {
    await deleteTeam('team-1')

    expect(prisma.team.delete).toHaveBeenCalledWith({ where: { id: 'team-1' } })
    expect(revalidatePath).toHaveBeenCalledWith('/admin')
  })
})
