import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, UserRole } from '@/lib/generated/prisma/enums'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockRunIRacingSync = vi.fn()
const mockSyncUserStats = vi.fn()
const mockSyncUpcomingIRacePlanLinks = vi.fn()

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

vi.mock('@/lib/services/iraceplan-sync-service', () => ({
  syncUpcomingIRacePlanLinks: (...args: unknown[]) => mockSyncUpcomingIRacePlanLinks(...args),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { syncCurrentUserAction, syncGlobalDataAction, syncIRacePlanLinksAction } from './sync'
import { UserFacingError } from '@/lib/errors'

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
      newEventsCount: 1,
      carClassesCount: 2,
      usersCount: 3,
      teamsCount: 1,
    })

    const result = await syncGlobalDataAction()

    expect(mockRunIRacingSync).toHaveBeenCalledWith(SyncSource.MANUAL)
    expect(result).toMatchObject({ success: true })
  })
})

describe('syncIRacePlanLinksAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects unauthenticated callers without running iRacePlan sync', async () => {
    mockAuth.mockResolvedValue(null)

    const result = await syncIRacePlanLinksAction()

    expect(result).toEqual({
      status: 'failed',
      success: false,
      error: 'Unauthorized: Admin role required',
    })
    expect(mockSyncUpcomingIRacePlanLinks).not.toHaveBeenCalled()
  })

  it('rejects callers whose admin role was revoked in DB', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.USER })

    const result = await syncIRacePlanLinksAction()

    expect(result).toEqual({
      status: 'failed',
      success: false,
      error: 'Unauthorized: Admin role required',
    })
    expect(mockSyncUpcomingIRacePlanLinks).not.toHaveBeenCalled()
  })

  it('delegates to syncUpcomingIRacePlanLinks with manual trigger for verified admins', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.ADMIN })
    mockSyncUpcomingIRacePlanLinks.mockResolvedValue({
      status: 'linked',
      success: true,
      linkedCount: 2,
      candidatesChecked: 5,
      skippedAlreadyLinked: 1,
      skippedAmbiguous: 0,
      notificationsSent: 2,
    })

    const result = await syncIRacePlanLinksAction()

    expect(mockSyncUpcomingIRacePlanLinks).toHaveBeenCalledWith({ trigger: 'manual' })
    expect(result).toMatchObject({ status: 'linked', success: true, linkedCount: 2 })
  })
})

describe('syncCurrentUserAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.mockResolvedValue({ user: { id: 'user-1', role: UserRole.USER } })
  })

  it('surfaces explicit UserFacingError messages to the caller', async () => {
    mockSyncUserStats.mockRejectedValue(
      new UserFacingError('User does not have an iRacing Customer ID set.')
    )

    const result = await syncCurrentUserAction()

    expect(result).toEqual({
      success: false,
      error: 'User does not have an iRacing Customer ID set.',
    })
  })

  it('redacts raw unexpected errors to a generic failure message', async () => {
    mockSyncUserStats.mockRejectedValue(new Error('FATAL: password authentication failed'))

    const result = await syncCurrentUserAction()

    expect(result).toEqual({
      success: false,
      error: 'Failed to sync iRacing stats.',
    })
  })
})
