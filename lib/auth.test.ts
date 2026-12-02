import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import {
  verifyGuildMembership,
  syncDiscordProfile,
  shouldRevalidateAccess,
  revalidateDiscordAccess,
  shouldRefreshUser,
  refreshUserData,
} from './services/auth-service'
import { UserRole } from '@/lib/generated/prisma/enums'

let capturedConfig: any

vi.mock('next-auth', () => ({
  default: vi.fn((config: any) => {
    capturedConfig = config
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }
  }),
}))

const mockLinkAccount = vi.fn()

vi.mock('@auth/prisma-adapter', () => ({
  PrismaAdapter: vi.fn(() => ({
    linkAccount: mockLinkAccount,
  })),
}))

vi.mock('@/lib/prisma', () => ({ default: {} }))

const mockFeatures = { mockAuth: false, discordAuth: true }

vi.mock('@/lib/config', () => ({
  get features() {
    return mockFeatures
  },
  SESSION_VERSION: 1,
}))

const mockAuthConfigJwt = vi.fn(({ token }: any) => token)

vi.mock('./auth.config', () => ({
  authConfig: {
    providers: [],
    callbacks: {
      jwt: (params: any) => mockAuthConfigJwt(params),
    },
  },
}))

vi.mock('next-auth/providers/credentials', () => ({
  default: vi.fn(() => ({ id: 'credentials' })),
}))

vi.mock('./services/auth-service', () => ({
  verifyGuildMembership: vi.fn(),
  shouldRevalidateAccess: vi.fn(() => false),
  revalidateDiscordAccess: vi.fn(),
  shouldRefreshUser: vi.fn(() => false),
  refreshUserData: vi.fn(),
  syncDiscordProfile: vi.fn(),
}))

beforeAll(async () => {
  await import('./auth')
})

describe('auth', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    mockFeatures.mockAuth = false
  })

  describe('session configuration', () => {
    it('configures JWT session strategy with 7-day maxAge', () => {
      expect(capturedConfig.session).toEqual({
        strategy: 'jwt',
        maxAge: 7 * 24 * 60 * 60,
      })
    })
  })

  describe('adapter.linkAccount OAuth token stripping (#237)', () => {
    it('strips all unused OAuth token and metadata fields while preserving required Account fields', async () => {
      mockLinkAccount.mockResolvedValue({ id: 'account-1' })

      const inputAccount = {
        userId: 'user-123',
        type: 'oauth',
        provider: 'discord',
        providerAccountId: 'discord-456',
        access_token: 'secret-access-token',
        refresh_token: 'secret-refresh-token',
        id_token: 'secret-id-token',
        expires_at: 1_800_000_000,
        token_type: 'Bearer',
        scope: 'identify email',
        session_state: 'some-state',
      }

      const result = await capturedConfig.adapter.linkAccount(inputAccount)

      expect(result).toEqual({ id: 'account-1' })
      expect(mockLinkAccount).toHaveBeenCalledTimes(1)
      const persisted = mockLinkAccount.mock.calls[0][0]
      expect(persisted).toEqual({
        userId: 'user-123',
        type: 'oauth',
        provider: 'discord',
        providerAccountId: 'discord-456',
      })
      for (const strippedField of [
        'access_token',
        'refresh_token',
        'id_token',
        'expires_at',
        'token_type',
        'scope',
        'session_state',
      ]) {
        expect(persisted).not.toHaveProperty(strippedField)
      }
      // Does not mutate caller input
      expect(inputAccount.access_token).toBe('secret-access-token')
    })
  })

  describe('signIn callback', () => {
    it('blocks credentials provider when mockAuth is disabled', async () => {
      mockFeatures.mockAuth = false
      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'credentials' },
        profile: null,
      })
      expect(result).toBe(false)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('allows credentials provider when mockAuth is enabled', async () => {
      mockFeatures.mockAuth = true
      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'credentials' },
        profile: null,
      })
      expect(result).toBe(true)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('fails closed for unexpected or missing providers', async () => {
      const unknownResult = await capturedConfig.callbacks.signIn({
        account: { provider: 'github' },
        profile: { id: 'gh-1' },
      })
      const missingResult = await capturedConfig.callbacks.signIn({
        account: null,
        profile: null,
      })
      expect(unknownResult).toBe(false)
      expect(missingResult).toBe(false)
    })

    it('blocks discord sign-in when profile ID is missing', async () => {
      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: null,
      })
      expect(result).toBe(false)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('redirects with email_required when Discord account has no email (phone-only account)', async () => {
      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-phone-only', email: null, verified: false },
      })
      expect(result).toBe('/not-found?error=email_required')
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('redirects with email_required when Discord email is missing, blank, or unverified', async () => {
      const cases = [
        { id: 'discord-null-verified', email: null, verified: true },
        { id: 'discord-undefined-verified', email: undefined, verified: true },
        { id: 'discord-empty', email: '', verified: true },
        { id: 'discord-blank', email: '   ', verified: true },
        { id: 'discord-unverified', email: 'driver@example.com', verified: false },
        { id: 'discord-no-flag', email: 'driver@example.com' },
        { id: 'discord-truthy-string', email: 'driver@example.com', verified: 'true' as any },
      ]

      for (const profile of cases) {
        const result = await capturedConfig.callbacks.signIn({
          account: { provider: 'discord' },
          profile,
        })
        expect(result).toBe('/not-found?error=email_required')
      }

      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('returns redirect URL when membership check denies access', async () => {
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: false,
        redirectUrl: '/not-found?error=access_denied_guild_membership',
      })

      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-denied', email: 'driver@example.com', verified: true },
      })

      expect(result).toBe('/not-found?error=access_denied_guild_membership')
    })

    it('returns true when membership check grants access', async () => {
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: true,
        data: { status: 'member', roles: [], nick: 'Nick' } as any,
      })

      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-granted', email: 'driver@example.com', verified: true },
      })

      expect(result).toBe(true)
    })

    it('returns redirect URL for CONFIG_ERROR', async () => {
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: false,
        redirectUrl: '/not-found?error=config_error',
      })

      const result = await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-config-error', email: 'driver@example.com', verified: true },
      })

      expect(result).toBe('/not-found?error=config_error')
    })
  })

  describe('events.signIn', () => {
    it('does not sync profile for non-discord providers', async () => {
      await capturedConfig.events.signIn({
        user: { id: 'user-123', email: 'a@b.com' },
        account: { provider: 'credentials' },
        profile: {},
      })
      expect(syncDiscordProfile).not.toHaveBeenCalled()
    })

    it('passes membership data from signIn callback to syncDiscordProfile', async () => {
      const membershipData = { status: 'member', roles: [], nick: 'Nick' }
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: true,
        data: membershipData as any,
      })

      await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-with-pending', email: 'a@b.com', verified: true },
      })
      await capturedConfig.events.signIn({
        user: { id: 'user-123', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-with-pending', email: 'a@b.com', verified: true },
      })

      expect(syncDiscordProfile).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({ id: 'discord-with-pending' }),
        membershipData
      )
    })

    it('passes undefined to syncDiscordProfile when no pending membership exists', async () => {
      await capturedConfig.events.signIn({
        user: { id: 'user-123', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-no-pending' },
      })

      expect(syncDiscordProfile).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({ id: 'discord-no-pending' }),
        undefined
      )
    })

    it('does not sync profile when user.id is missing', async () => {
      await capturedConfig.events.signIn({
        user: { id: undefined, email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-no-user-id' },
      })
      expect(syncDiscordProfile).not.toHaveBeenCalled()
    })

    it('swallows errors from syncDiscordProfile so sign-in still succeeds', async () => {
      vi.mocked(syncDiscordProfile).mockRejectedValue(new Error('Discord API down'))

      await expect(
        capturedConfig.events.signIn({
          user: { id: 'user-123', email: 'a@b.com' },
          account: { provider: 'discord' },
          profile: { id: 'discord-error' },
        })
      ).resolves.toBeUndefined()
    })

    it('passes undefined to syncDiscordProfile when pending membership has expired', async () => {
      vi.useFakeTimers()
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: true,
        data: { status: 'member', roles: [], nick: 'Nick' } as any,
      })

      await capturedConfig.callbacks.signIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-expired', email: 'a@b.com', verified: true },
      })
      vi.advanceTimersByTime(61_000)
      await capturedConfig.events.signIn({
        user: { id: 'user-123', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-expired', email: 'a@b.com', verified: true },
      })

      expect(syncDiscordProfile).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({ id: 'discord-expired' }),
        undefined
      )
    })

    it('bounds pendingMemberships map size by evicting oldest entries beyond cap', async () => {
      vi.mocked(verifyGuildMembership).mockImplementation(async (discordId) => ({
        granted: true,
        data: { status: 'member', roles: [], nick: `Nick-${discordId}` } as any,
      }))

      // Push 101 entries; the oldest (discord-cap-0) should be evicted
      for (let i = 0; i <= 100; i++) {
        await capturedConfig.callbacks.signIn({
          account: { provider: 'discord' },
          profile: { id: `discord-cap-${i}`, email: 'a@b.com', verified: true },
        })
      }

      await capturedConfig.events.signIn({
        user: { id: 'user-0', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-cap-0' },
      })
      expect(syncDiscordProfile).toHaveBeenCalledWith(
        'user-0',
        expect.objectContaining({ id: 'discord-cap-0' }),
        undefined
      )

      await capturedConfig.events.signIn({
        user: { id: 'user-100', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-cap-100' },
      })
      expect(syncDiscordProfile).toHaveBeenLastCalledWith(
        'user-100',
        expect.objectContaining({ id: 'discord-cap-100' }),
        expect.objectContaining({ nick: 'Nick-discord-cap-100' })
      )
    })
  })

  describe('jwt callback access revalidation (#156)', () => {
    it('forwards account and profile to authConfig.callbacks.jwt and resets needsCookieRefresh when not revalidating', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(false)
      vi.mocked(shouldRefreshUser).mockReturnValue(false)

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'user-1', role: UserRole.USER, needsCookieRefresh: true },
        account: { provider: 'discord', providerAccountId: 'discord-99' },
        profile: { id: 'discord-99' },
      })

      expect(mockAuthConfigJwt).toHaveBeenCalledWith(
        expect.objectContaining({
          account: { provider: 'discord', providerAccountId: 'discord-99' },
          profile: { id: 'discord-99' },
        })
      )
      expect(result?.needsCookieRefresh).toBe(false)
    })

    it('invalidates session by returning null when Discord access is revoked after 1 hour', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(true)
      vi.mocked(revalidateDiscordAccess).mockResolvedValue({
        status: 'revoked',
        reason: 'access_denied_guild_membership' as any,
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'user-1', discordId: 'discord-1', role: UserRole.USER },
      })

      expect(revalidateDiscordAccess).toHaveBeenCalledWith('user-1', 'discord-1')
      expect(result).toBeNull()
      expect(refreshUserData).not.toHaveBeenCalled()
    })

    it('falls back to token.sub when token.id is absent so revalidation cannot be bypassed', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(true)
      vi.mocked(revalidateDiscordAccess).mockResolvedValue({
        status: 'revoked',
        reason: 'access_denied_guild_membership' as any,
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { sub: 'sub-user-1', role: UserRole.USER },
      })

      expect(revalidateDiscordAccess).toHaveBeenCalledWith('sub-user-1', undefined)
      expect(result).toBeNull()
    })

    it('updates role, name, and marks needsCookieRefresh on non-update revalidation', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(true)
      vi.mocked(revalidateDiscordAccess).mockResolvedValue({
        status: 'valid',
        discordId: 'discord-1',
        verifiedAt: 1_700_000_000_000,
        user: {
          role: UserRole.ADMIN,
          name: 'UpdatedNick',
          iracingCustomerId: 54321,
          expectationsVersion: 1,
        },
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'user-1', discordId: 'discord-1', role: UserRole.USER, name: 'OldNick' },
      })

      expect(result).toMatchObject({
        id: 'user-1',
        role: UserRole.ADMIN,
        name: 'UpdatedNick',
        iracingCustomerId: 54321,
        discordId: 'discord-1',
        provider: 'discord',
        accessVerifiedAt: 1_700_000_000_000,
        needsCookieRefresh: true,
      })
      expect(shouldRefreshUser).not.toHaveBeenCalled()
    })

    it('clears needsCookieRefresh and uses authoritative DB onboarding fields (ignoring spoofed client session data) on update trigger', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(true)
      vi.mocked(revalidateDiscordAccess).mockResolvedValue({
        status: 'valid',
        discordId: 'discord-1',
        verifiedAt: 1_700_000_000_000,
        user: {
          role: UserRole.USER,
          name: 'DriverOne',
          iracingCustomerId: null,
          expectationsVersion: 0,
        },
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'user-1', discordId: 'discord-1', role: UserRole.USER },
        trigger: 'update',
        session: { iracingCustomerId: 999999, expectationsVersion: 2 },
      })

      expect(result).toMatchObject({
        role: UserRole.USER,
        iracingCustomerId: null,
        expectationsVersion: 0,
        needsCookieRefresh: false,
      })
    })

    it('skips Discord revalidation and marks credentials provider when user has no Discord account', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(true)
      vi.mocked(revalidateDiscordAccess).mockResolvedValue({
        status: 'skipped',
        verifiedAt: 1_700_000_000_000,
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'mock-1', role: UserRole.ADMIN },
      })

      expect(result).toMatchObject({
        id: 'mock-1',
        provider: 'credentials',
        accessVerifiedAt: 1_700_000_000_000,
        needsCookieRefresh: true,
      })
    })

    it('reloads onboarding and role fields from DB on update trigger when not revalidating Discord', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(false)
      vi.mocked(shouldRefreshUser).mockReturnValue(true)
      vi.mocked(refreshUserData).mockResolvedValue({
        role: UserRole.USER,
        iracingCustomerId: 123456,
        expectationsVersion: 1,
      })

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'user-1', role: UserRole.ADMIN, iracingCustomerId: null },
        trigger: 'update',
        session: { iracingCustomerId: 999999, expectationsVersion: 99 },
      })

      expect(refreshUserData).toHaveBeenCalledWith('user-1')
      expect(result).toMatchObject({
        id: 'user-1',
        role: UserRole.USER,
        iracingCustomerId: 123456,
        expectationsVersion: 1,
      })
    })

    it('revokes session when DB user is deleted during refresh', async () => {
      vi.mocked(shouldRevalidateAccess).mockReturnValue(false)
      vi.mocked(shouldRefreshUser).mockReturnValue(true)
      vi.mocked(refreshUserData).mockResolvedValue(null)

      const result = await capturedConfig.callbacks.jwt({
        token: { id: 'deleted-user', role: UserRole.ADMIN },
        trigger: 'update',
      })

      expect(result).toBeNull()
    })
  })
})
