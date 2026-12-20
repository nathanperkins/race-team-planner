import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockSyncAllTeamMembersForUser = vi.fn()
const mockGetUserTeamMembershipOverview = vi.fn()
const mockLoggerError = vi.fn()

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
  syncAllTeamMembersForUser: (...args: unknown[]) => mockSyncAllTeamMembersForUser(...args),
}))

vi.mock('@/lib/team-onboarding', () => ({
  getUserTeamMembershipOverview: (...args: unknown[]) => mockGetUserTeamMembershipOverview(...args),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}))

import { syncUserTeams } from './sync-user-teams'

describe('syncUserTeams server action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects unauthenticated callers', async () => {
    mockAuth.mockResolvedValue(null)

    const result = await syncUserTeams()

    expect(result).toEqual({ success: false, error: 'Not authenticated.' })
    expect(mockSyncAllTeamMembersForUser).not.toHaveBeenCalled()
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('rejects users without an iRacing Customer ID', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: null })

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Please save your iRacing Customer ID before syncing teams.',
    })
    expect(mockSyncAllTeamMembersForUser).not.toHaveBeenCalled()
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('rejects when the user record is missing from the database', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue(null)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Please save your iRacing Customer ID before syncing teams.',
    })
    expect(mockSyncAllTeamMembersForUser).not.toHaveBeenCalled()
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('syncs teams and returns the refreshed membership overview', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 123456 })
    mockSyncAllTeamMembersForUser.mockResolvedValue({
      success: true,
      skippedCooldown: false,
      syncedTeamsCount: 2,
      totalTeamsCount: 2,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
    })
    const overview = {
      requiredTeams: [{ id: 't1', name: 'Main Team', isMember: true }],
      missingRequiredTeams: [],
      otherJoinedTeams: [],
    }
    mockGetUserTeamMembershipOverview.mockResolvedValue(overview)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: true,
      skippedCooldown: false,
      syncedTeamsCount: 2,
      totalTeamsCount: 2,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
      overview,
    })
    expect(mockGetUserTeamMembershipOverview).toHaveBeenCalledWith('user-1')
  })

  it('returns cooldown response along with current DB overview', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 123456 })
    mockSyncAllTeamMembersForUser.mockResolvedValue({
      success: true,
      skippedCooldown: true,
      retryAfterSeconds: 75,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
    })
    const overview = {
      requiredTeams: [{ id: 't1', name: 'Main Team', isMember: false }],
      missingRequiredTeams: [{ id: 't1', name: 'Main Team' }],
      otherJoinedTeams: [],
    }
    mockGetUserTeamMembershipOverview.mockResolvedValue(overview)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: true,
      skippedCooldown: true,
      retryAfterSeconds: 75,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
      overview,
    })
  })

  it('propagates sync failures cleanly', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 123456 })
    mockSyncAllTeamMembersForUser.mockResolvedValue({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })
    expect(mockGetUserTeamMembershipOverview).not.toHaveBeenCalled()
  })

  it('logs and masks unexpected errors from prisma.user.findUnique', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    const dbError = new Error('DB read timeout')
    mockUserFindUnique.mockRejectedValue(dbError)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })
    expect(mockSyncAllTeamMembersForUser).not.toHaveBeenCalled()
    expect(mockLoggerError).toHaveBeenCalledWith(
      { err: dbError, userId: 'user-1' },
      'Failed to sync user teams'
    )
  })

  it('logs and masks unexpected errors from syncAllTeamMembersForUser', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 123456 })
    const syncError = new Error('Unexpected sync crash')
    mockSyncAllTeamMembersForUser.mockRejectedValue(syncError)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })
    expect(mockGetUserTeamMembershipOverview).not.toHaveBeenCalled()
    expect(mockLoggerError).toHaveBeenCalledWith(
      { err: syncError, userId: 'user-1' },
      'Failed to sync user teams'
    )
  })

  it('logs and masks unexpected errors from getUserTeamMembershipOverview', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    mockUserFindUnique.mockResolvedValue({ iracingCustomerId: 123456 })
    mockSyncAllTeamMembersForUser.mockResolvedValue({
      success: true,
      skippedCooldown: false,
      syncedTeamsCount: 1,
      totalTeamsCount: 1,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
    })
    const overviewError = new Error('Overview query failed')
    mockGetUserTeamMembershipOverview.mockRejectedValue(overviewError)

    const result = await syncUserTeams()

    expect(result).toEqual({
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    })
    expect(mockLoggerError).toHaveBeenCalledWith(
      { err: overviewError, userId: 'user-1' },
      'Failed to sync user teams'
    )
  })
})
