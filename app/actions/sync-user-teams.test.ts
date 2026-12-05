import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockSyncAllTeamMembersForUser = vi.fn()
const mockGetUserTeamMembershipOverview = vi.fn()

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
})
