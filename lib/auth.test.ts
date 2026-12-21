import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import type { Account, NextAuthConfig, Profile, User } from 'next-auth'
import type { AdapterAccount } from '@auth/core/adapters'
import type { JWT } from 'next-auth/jwt'
import {
  verifyGuildMembership,
  syncDiscordProfile,
  shouldRevalidateAccess,
  revalidateDiscordAccess,
  shouldRefreshUser,
  refreshUserData,
} from './services/auth-service'
import { GuildMembershipStatus } from '@/lib/auth-errors'
import { UserRole } from '@/lib/generated/prisma/enums'

type Callbacks = NonNullable<NextAuthConfig['callbacks']>
type JwtParams = Parameters<NonNullable<Callbacks['jwt']>>[0]
type SignInParams = Parameters<NonNullable<Callbacks['signIn']>>[0]
type SignInEventParams = Parameters<NonNullable<NonNullable<NextAuthConfig['events']>['signIn']>>[0]

let capturedConfig: NextAuthConfig | undefined

vi.mock('next-auth', () => ({
  default: vi.fn((config: NextAuthConfig) => {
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

const mockAuthConfigJwt = vi.fn(({ token }: JwtParams) => token)

vi.mock('./auth.config', () => ({
  authConfig: {
    providers: [],
    callbacks: {
      jwt: (params: JwtParams) => mockAuthConfigJwt(params),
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

function getConfig(): NextAuthConfig {
  if (!capturedConfig) {
    throw new Error('NextAuth config was not captured')
  }
  return capturedConfig
}

function callLinkAccount(account: AdapterAccount) {
  const linkAccount = getConfig().adapter?.linkAccount
  if (!linkAccount) {
    throw new Error('adapter.linkAccount is not defined')
  }
  return linkAccount(account)
}

function callSignIn(params: {
  user?: Partial<User>
  account?: Partial<Account> | null
  profile?: Profile | null
}) {
  const signIn = getConfig().callbacks?.signIn
  if (!signIn) {
    throw new Error('callbacks.signIn is not defined')
  }
  return signIn(params as unknown as SignInParams)
}

function callSignInEvent(params: {
  user: Partial<User>
  account?: Partial<Account> | null
  profile?: Profile
}) {
  const signInEvent = getConfig().events?.signIn
  if (!signInEvent) {
    throw new Error('events.signIn is not defined')
  }
  return signInEvent(params as unknown as SignInEventParams)
}

function callJwt(params: {
  token: Partial<JWT>
  user?: User
  account?: Partial<Account> | null
  profile?: Profile
  trigger?: 'signIn' | 'signUp' | 'update'
  session?: Record<string, unknown>
}) {
  const jwt = getConfig().callbacks?.jwt
  if (!jwt) {
    throw new Error('callbacks.jwt is not defined')
  }
  return jwt(params as unknown as JwtParams)
}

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
      expect(getConfig().session).toEqual({
        strategy: 'jwt',
        maxAge: 7 * 24 * 60 * 60,
      })
    })
  })

  describe('adapter.linkAccount OAuth token stripping (#237)', () => {
    it('strips all unused OAuth token and metadata fields while preserving required Account fields', async () => {
      mockLinkAccount.mockResolvedValue({ id: 'account-1' })

      const inputAccount: AdapterAccount & { session_state: string } = {
        userId: 'user-123',
        type: 'oauth',
        provider: 'discord',
        providerAccountId: 'discord-456',
        access_token: 'secret-access-token',
        refresh_token: 'secret-refresh-token',
        id_token: 'secret-id-token',
        expires_at: 1_800_000_000,
        token_type: 'bearer',
        scope: 'identify email',
        session_state: 'some-state',
      }

      const result = await callLinkAccount(inputAccount)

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
      const result = await callSignIn({
        account: { provider: 'credentials' },
        profile: null,
      })
      expect(result).toBe(false)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('allows credentials provider when mockAuth is enabled', async () => {
      mockFeatures.mockAuth = true
      const result = await callSignIn({
        account: { provider: 'credentials' },
        profile: null,
      })
      expect(result).toBe(true)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('fails closed for unexpected or missing providers', async () => {
      const unknownResult = await callSignIn({
        account: { provider: 'github' },
        profile: { id: 'gh-1' },
      })
      const missingResult = await callSignIn({
        account: null,
        profile: null,
      })
      expect(unknownResult).toBe(false)
      expect(missingResult).toBe(false)
    })

    it('blocks discord sign-in when profile ID is missing', async () => {
      const result = await callSignIn({
        account: { provider: 'discord' },
        profile: null,
      })
      expect(result).toBe(false)
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('redirects with email_required when Discord account has no email (phone-only account)', async () => {
      const result = await callSignIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-phone-only', email: null, verified: false },
      })
      expect(result).toBe('/not-found?error=email_required')
      expect(verifyGuildMembership).not.toHaveBeenCalled()
    })

    it('redirects with email_required when Discord email is missing, blank, or unverified', async () => {
      const cases: Profile[] = [
        { id: 'discord-null-verified', email: null, verified: true },
        { id: 'discord-undefined-verified', email: undefined, verified: true },
        { id: 'discord-empty', email: '', verified: true },
        { id: 'discord-blank', email: '   ', verified: true },
        { id: 'discord-unverified', email: 'driver@example.com', verified: false },
        { id: 'discord-no-flag', email: 'driver@example.com' },
        { id: 'discord-truthy-string', email: 'driver@example.com', verified: 'true' },
      ]

      for (const profile of cases) {
        const result = await callSignIn({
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

      const result = await callSignIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-denied', email: 'driver@example.com', verified: true },
      })

      expect(result).toBe('/not-found?error=access_denied_guild_membership')
    })

    it('returns true when membership check grants access', async () => {
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: true,
        data: { status: GuildMembershipStatus.MEMBER, roles: [], nick: 'Nick' },
      })

      const result = await callSignIn({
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

      const result = await callSignIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-config-error', email: 'driver@example.com', verified: true },
      })

      expect(result).toBe('/not-found?error=config_error')
    })
  })

  describe('events.signIn', () => {
    it('does not sync profile for non-discord providers', async () => {
      await callSignInEvent({
        user: { id: 'user-123', email: 'a@b.com' },
        account: { provider: 'credentials' },
        profile: {},
      })
      expect(syncDiscordProfile).not.toHaveBeenCalled()
    })

    it('passes membership data from signIn callback to syncDiscordProfile', async () => {
      const membershipData = { status: GuildMembershipStatus.MEMBER, roles: [], nick: 'Nick' }
      vi.mocked(verifyGuildMembership).mockResolvedValue({
        granted: true,
        data: membershipData,
      })

      await callSignIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-with-pending', email: 'a@b.com', verified: true },
      })
      await callSignInEvent({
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
      await callSignInEvent({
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
      await callSignInEvent({
        user: { id: undefined, email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-no-user-id' },
      })
      expect(syncDiscordProfile).not.toHaveBeenCalled()
    })

    it('swallows errors from syncDiscordProfile so sign-in still succeeds', async () => {
      vi.mocked(syncDiscordProfile).mockRejectedValue(new Error('Discord API down'))

      await expect(
        callSignInEvent({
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
        data: { status: GuildMembershipStatus.MEMBER, roles: [], nick: 'Nick' },
      })

      await callSignIn({
        account: { provider: 'discord' },
        profile: { id: 'discord-expired', email: 'a@b.com', verified: true },
      })
      vi.advanceTimersByTime(61_000)
      await callSignInEvent({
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
        data: { status: GuildMembershipStatus.MEMBER, roles: [], nick: `Nick-${discordId}` },
      }))

      // Push 101 entries; the oldest (discord-cap-0) should be evicted
      for (let i = 0; i <= 100; i++) {
        await callSignIn({
          account: { provider: 'discord' },
          profile: { id: `discord-cap-${i}`, email: 'a@b.com', verified: true },
        })
      }

      await callSignInEvent({
        user: { id: 'user-0', email: 'a@b.com' },
        account: { provider: 'discord' },
        profile: { id: 'discord-cap-0' },
      })
      expect(syncDiscordProfile).toHaveBeenCalledWith(
        'user-0',
        expect.objectContaining({ id: 'discord-cap-0' }),
        undefined
      )

      await callSignInEvent({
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

      const result = await callJwt({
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
        reason: GuildMembershipStatus.NOT_MEMBER,
      })

      const result = await callJwt({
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
        reason: GuildMembershipStatus.NOT_MEMBER,
      })

      const result = await callJwt({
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

      const result = await callJwt({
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

      const result = await callJwt({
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

      const result = await callJwt({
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

      const result = await callJwt({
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

      const result = await callJwt({
        token: { id: 'deleted-user', role: UserRole.ADMIN },
        trigger: 'update',
      })

      expect(result).toBeNull()
    })
  })
})
