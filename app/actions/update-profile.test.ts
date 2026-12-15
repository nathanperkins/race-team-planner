import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockUserFindFirst = vi.fn()
const mockUserUpdate = vi.fn()
const mockUserUpdateMany = vi.fn()
const mockTeamFindMany = vi.fn()
const mockSyncUserStats = vi.fn()
const mockReconcileDriverLinksForUser = vi.fn()
const mockFetchDriverStats = vi.fn()
const mockRevalidatePath = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
      findFirst: (...args: unknown[]) => mockUserFindFirst(...args),
      update: (...args: unknown[]) => mockUserUpdate(...args),
      updateMany: (...args: unknown[]) => mockUserUpdateMany(...args),
    },
    team: {
      findMany: (...args: unknown[]) => mockTeamFindMany(...args),
    },
  },
}))

vi.mock('@/lib/services/sync-service', () => ({
  syncUserStats: (...args: unknown[]) => mockSyncUserStats(...args),
}))

vi.mock('@/lib/services/results-sync-service', () => ({
  reconcileDriverLinksForUser: (...args: unknown[]) => mockReconcileDriverLinksForUser(...args),
}))

vi.mock('@/lib/iracing', () => ({
  fetchDriverStats: (...args: unknown[]) => mockFetchDriverStats(...args),
}))

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { updateProfile, validateCustomerId } from './update-profile'

describe('updateProfile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockTeamFindMany.mockResolvedValue([])
  })

  it('rejects partial numeric strings, negatives, and Int4 overflow before hitting DB or iRacing', async () => {
    for (const bad of ['123abc', '0', '-5', '2147483648', '12.5']) {
      const fd = new FormData()
      fd.set('customerId', bad)
      const res = await updateProfile(fd)
      expect(res).toEqual({
        success: false,
        error: 'Invalid iRacing Customer ID. Must be a positive integer.',
      })
    }

    expect(mockUserFindUnique).not.toHaveBeenCalled()
    expect(mockFetchDriverStats).not.toHaveBeenCalled()
    expect(mockSyncUserStats).not.toHaveBeenCalled()
  })

  it('checks uniqueness BEFORE calling iRacing or mutating stats/teams', async () => {
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: null })
    mockUserFindFirst.mockResolvedValue({ id: 'other-user' })

    const fd = new FormData()
    fd.set('customerId', '123456')

    const res = await updateProfile(fd)

    expect(res).toEqual({
      success: false,
      error: 'That iRacing Customer ID is already linked to another account.',
    })
    expect(mockFetchDriverStats).not.toHaveBeenCalled()
    expect(mockSyncUserStats).not.toHaveBeenCalled()
    expect(mockUserUpdate).not.toHaveBeenCalled()
  })

  it('replaces team links with set, updates user first, and only then syncs RacerStats', async () => {
    const callOrder: string[] = []
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 111111 })
    mockUserFindFirst.mockResolvedValue(null)
    mockFetchDriverStats.mockImplementation(async () => {
      callOrder.push('fetchDriverStats')
      return { custId: 222222, displayName: 'New Driver', licenses: {} }
    })
    mockTeamFindMany
      .mockResolvedValueOnce([{ id: 'team-new' }])
      .mockResolvedValueOnce([{ id: 'team-req', name: 'Required Team', alias: 'Main Team' }])
    mockUserUpdate.mockImplementation(async () => {
      callOrder.push('user.update')
      return {
        id: 'user-1',
        name: 'Driver One',
        image: null,
        iracingCustomerId: 222222,
        iracingName: 'New Driver',
        expectationsVersion: 1,
        onboardedAnnounced: true,
        accounts: [],
      }
    })
    mockSyncUserStats.mockImplementation(async () => {
      callOrder.push('syncUserStats')
      return { success: true, count: 1 }
    })

    const fd = new FormData()
    fd.set('customerId', '222222')

    const res = await updateProfile(fd)

    expect(res).toEqual({
      success: true,
      data: {
        iracingCustomerId: 222222,
        expectationsVersion: 1,
        missingRequiredTeams: [{ id: 'team-req', name: 'Main Team' }],
      },
    })
    expect(callOrder).toEqual(['fetchDriverStats', 'user.update', 'syncUserStats'])
    expect(mockReconcileDriverLinksForUser).toHaveBeenCalledWith('user-1', 222222)
    expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers/user-1')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({
          iracingCustomerId: 222222,
          iracingName: 'New Driver',
          teams: { set: [{ id: 'team-new' }] },
        }),
      })
    )
  })

  it('clears iracingName, disconnects teams, and unlinks historical race result drivers when customerId is cleared', async () => {
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 111111 })
    mockUserUpdate.mockResolvedValue({
      id: 'user-1',
      name: 'Driver One',
      image: null,
      iracingCustomerId: null,
      iracingName: null,
      expectationsVersion: 1,
      onboardedAnnounced: true,
      accounts: [],
    })

    const fd = new FormData()
    fd.set('customerId', '')

    const res = await updateProfile(fd)

    expect(res.success).toBe(true)
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          iracingCustomerId: null,
          iracingName: null,
          teams: { set: [] },
        }),
      })
    )
    expect(mockSyncUserStats).not.toHaveBeenCalled()
    expect(mockReconcileDriverLinksForUser).toHaveBeenCalledWith('user-1', null)
    expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
  })

  it('skips reconcileDriverLinksForUser when iracingCustomerId is unchanged', async () => {
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 111111 })
    mockUserUpdate.mockResolvedValue({
      id: 'user-1',
      name: 'Driver One',
      image: null,
      iracingCustomerId: 111111,
      iracingName: 'Driver One',
      expectationsVersion: 1,
      onboardedAnnounced: true,
      accounts: [],
    })

    const fd = new FormData()
    fd.set('customerId', '111111')

    const res = await updateProfile(fd)

    expect(res.success).toBe(true)
    expect(mockReconcileDriverLinksForUser).not.toHaveBeenCalled()
  })

  it('keeps profile update successful if reconcileDriverLinksForUser throws', async () => {
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: null })
    mockUserFindFirst.mockResolvedValue(null)
    mockFetchDriverStats.mockResolvedValue({ custId: 222222, displayName: 'Racer', licenses: {} })
    mockTeamFindMany.mockResolvedValue([])
    mockUserUpdate.mockResolvedValue({
      id: 'user-1',
      name: 'Driver One',
      image: null,
      iracingCustomerId: 222222,
      iracingName: 'Racer',
      expectationsVersion: 1,
      onboardedAnnounced: true,
      accounts: [],
    })
    mockSyncUserStats.mockResolvedValue({ success: true, count: 1 })
    mockReconcileDriverLinksForUser.mockRejectedValue(new Error('transient DB error'))

    const fd = new FormData()
    fd.set('customerId', '222222')

    const res = await updateProfile(fd)

    expect(res.success).toBe(true)
    expect(mockReconcileDriverLinksForUser).toHaveBeenCalledWith('user-1', 222222)
  })

  it('handles P2002 unique-constraint race without running syncUserStats or reconcileDriverLinksForUser', async () => {
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: null })
    mockUserFindFirst.mockResolvedValue(null)
    mockFetchDriverStats.mockResolvedValue({ custId: 222222, displayName: 'Racer', licenses: {} })
    mockTeamFindMany.mockResolvedValue([])
    mockUserUpdate.mockRejectedValue(
      Object.assign(new Error('Unique constraint'), { code: 'P2002' })
    )

    const fd = new FormData()
    fd.set('customerId', '222222')

    const res = await updateProfile(fd)

    expect(res).toEqual({
      success: false,
      error: 'That iRacing Customer ID is already linked to another account.',
    })
    expect(mockSyncUserStats).not.toHaveBeenCalled()
    expect(mockReconcileDriverLinksForUser).not.toHaveBeenCalled()
  })

  it('returns generic error message without leaking raw database errors', async () => {
    mockUserFindUnique.mockRejectedValue(new Error('FATAL: password authentication failed'))

    const fd = new FormData()
    fd.set('customerId', '123456')

    const res = await updateProfile(fd)

    expect(res).toEqual({ success: false, error: 'Failed to update profile' })
  })
})

describe('validateCustomerId', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
  })

  it('rejects invalid runtime inputs before calling fetchDriverStats', async () => {
    expect(await validateCustomerId(-1)).toEqual({
      success: false,
      error: 'Invalid iRacing Customer ID. Must be a positive integer.',
    })
    expect(await validateCustomerId('123&extra=1' as unknown as number)).toEqual({
      success: false,
      error: 'Invalid iRacing Customer ID. Must be a positive integer.',
    })
    expect(mockFetchDriverStats).not.toHaveBeenCalled()
  })

  it('returns driver display name for valid customer ID', async () => {
    mockFetchDriverStats.mockResolvedValue({ custId: 54321, displayName: 'Valid Racer' })

    const res = await validateCustomerId(54321)

    expect(res).toEqual({ success: true, name: 'Valid Racer' })
    expect(mockFetchDriverStats).toHaveBeenCalledWith(54321)
  })
})
