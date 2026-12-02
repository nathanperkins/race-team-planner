import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, UserRole } from '@/lib/generated/prisma/enums'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockRunIRacingSync = vi.fn()
const mockSyncUserStats = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
    },
  },
}))

vi.mock('@/lib/services/sync-service', () => ({
  runIRacingSync: (...args: unknown[]) => mockRunIRacingSync(...args),
  syncUserStats: (...args: unknown[]) => mockSyncUserStats(...args),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { syncGlobalDataAction } from './sync'

describe('syncGlobalDataAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects unauthenticated callers', async () => {
    mockAuth.mockResolvedValue(null)

    const result = await syncGlobalDataAction()

    expect(result).toEqual({ success: false, error: 'Unauthorized: Admin role required' })
    expect(mockRunIRacingSync).not.toHaveBeenCalled()
  })

  it('rejects callers whose admin role was revoked in DB', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.USER })

    const result = await syncGlobalDataAction()

    expect(result).toEqual({ success: false, error: 'Unauthorized: Admin role required' })
    expect(mockRunIRacingSync).not.toHaveBeenCalled()
  })

  it('runs manual sync for verified admins', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.ADMIN })
    mockRunIRacingSync.mockResolvedValue({
      success: true,
      eventsCount: 1,
      carClassesCount: 2,
      usersCount: 3,
      teamsCount: 1,
    })

    const result = await syncGlobalDataAction()

    expect(mockRunIRacingSync).toHaveBeenCalledWith(SyncSource.MANUAL)
    expect(result).toMatchObject({ success: true })
  })
})
