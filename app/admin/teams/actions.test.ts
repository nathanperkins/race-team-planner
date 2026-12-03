import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getTeams, syncTeamMembers } from './actions'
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
