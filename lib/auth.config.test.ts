import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Account, NextAuthConfig, Profile, Session, User } from 'next-auth'
import type { AdapterUser } from '@auth/core/adapters'
import type { JWT } from 'next-auth/jwt'
import { authConfig } from './auth.config'
import { SESSION_VERSION } from '@/lib/config'
import { UserRole } from '@/lib/generated/prisma/enums'
import { makeSession } from '@/lib/test-helpers/auth'

type JwtParams = Parameters<NonNullable<NonNullable<NextAuthConfig['callbacks']>['jwt']>>[0]
type SessionParams = Parameters<NonNullable<NonNullable<NextAuthConfig['callbacks']>['session']>>[0]

interface PartialJwtInput {
  token?: Partial<JWT>
  user?: User | AdapterUser
  account?: Partial<Account> | null
  profile?: Profile
  trigger?: 'signIn' | 'signUp' | 'update'
  session?: Record<string, unknown>
}

function callJwt(params: PartialJwtInput) {
  return authConfig.callbacks.jwt(params as unknown as JwtParams)
}

function callSession(params: { session: { user: Partial<Session['user']> }; token: Partial<JWT> }) {
  return authConfig.callbacks.session(params as unknown as SessionParams)
}

describe('auth.config', () => {
  describe('callbacks', () => {
    describe('authorized', () => {
      it('returns true for public routes even if not logged in', () => {
        const result = authConfig.callbacks.authorized({
          auth: null,
          request: new NextRequest('http://localhost/login'),
        })
        expect(result).toBe(true)
      })

      it('returns true for api routes', () => {
        const result = authConfig.callbacks.authorized({
          auth: null,
          request: new NextRequest('http://localhost/api/something'),
        })
        expect(result).toBe(true)
      })

      it('returns true for explicit public static assets', () => {
        const result = authConfig.callbacks.authorized({
          auth: null,
          request: new NextRequest('http://localhost/favicon.ico'),
        })
        expect(result).toBe(true)
      })

      it('returns false for protected routes containing a dot when not logged in', () => {
        const result = authConfig.callbacks.authorized({
          auth: null,
          request: new NextRequest('http://localhost/events/foo.bar'),
        })
        expect(result).toBe(false)
      })

      it('returns false for protected route if not logged in', () => {
        const result = authConfig.callbacks.authorized({
          auth: null,
          request: new NextRequest('http://localhost/admin'),
        })
        expect(result).toBe(false)
      })

      it('returns true for protected route if logged in', () => {
        const result = authConfig.callbacks.authorized({
          auth: makeSession({ user: { id: '1' } }),
          request: new NextRequest('http://localhost/admin'),
        })
        expect(result).toBe(true)
      })
    })

    describe('jwt', () => {
      it('copies user fields to token on initial login', async () => {
        const user: User = {
          id: 'user-123',
          role: UserRole.ADMIN,
          iracingCustomerId: 456,
          expectationsVersion: 1,
        }
        const token: Partial<JWT> = {}
        const account: Partial<Account> = {
          provider: 'discord',
          providerAccountId: 'discord-789',
        }
        const result = await callJwt({ token, user, account })

        expect(result?.id).toBe(user.id)
        expect(result?.role).toBe(user.role)
        expect(result?.iracingCustomerId).toBe(user.iracingCustomerId)
        expect(result?.expectationsVersion).toBe(user.expectationsVersion)
        expect(result?.version).toBe(SESSION_VERSION)
        expect(result?.provider).toBe('discord')
        expect(result?.discordId).toBe('discord-789')
        expect(typeof result?.accessVerifiedAt).toBe('number')
      })

      it('falls back to profile.id when account.providerAccountId is absent', async () => {
        const result = await callJwt({
          token: {},
          user: { id: 'user-123', role: UserRole.USER, expectationsVersion: 1 },
          account: { provider: 'discord' },
          profile: { id: 'discord-from-profile' },
        })

        expect(result?.provider).toBe('discord')
        expect(result?.discordId).toBe('discord-from-profile')
      })

      it('does not set discordId for credentials provider', async () => {
        const result = await callJwt({
          token: {},
          user: { id: 'mock-1', role: UserRole.ADMIN, expectationsVersion: 1 },
          account: { provider: 'credentials', providerAccountId: 'mock-1' },
        })

        expect(result?.provider).toBe('credentials')
        expect(result?.discordId).toBeUndefined()
      })

      it('ignores client-supplied session payload on update trigger (relies on DB refresh in lib/auth.ts)', async () => {
        const token: Partial<JWT> = {
          id: 'user-123',
          iracingCustomerId: 1,
          expectationsVersion: 0,
        }
        const session = { iracingCustomerId: 999, expectationsVersion: 2, role: UserRole.ADMIN }
        const result = await callJwt({
          token,
          trigger: 'update',
          session,
        })

        expect(result?.iracingCustomerId).toBe(1)
        expect(result?.expectationsVersion).toBe(0)
        expect(result?.role).toBeUndefined()
      })
    })

    describe('session', () => {
      it('transfers fields from token to session and omits needsCookieRefresh when falsy', async () => {
        const token: Partial<JWT> = {
          id: 'user-123',
          role: UserRole.ADMIN,
          iracingCustomerId: 456,
          expectationsVersion: 1,
          version: SESSION_VERSION,
          needsCookieRefresh: false,
        }
        const result = (await callSession({ session: { user: {} }, token })) as Session

        expect(result.user.id).toBe(token.id)
        expect(result.user.role).toBe(token.role)
        expect(result.user.iracingCustomerId).toBe(token.iracingCustomerId)
        expect(result.user.expectationsVersion).toBe(token.expectationsVersion)
        expect(result.version).toBe(token.version)
        expect(result.needsCookieRefresh).toBeUndefined()
      })

      it('propagates needsCookieRefresh when set on token', async () => {
        const token: Partial<JWT> = {
          id: 'user-123',
          role: UserRole.USER,
          expectationsVersion: 1,
          version: SESSION_VERSION,
          needsCookieRefresh: true,
        }
        const result = (await callSession({ session: { user: {} }, token })) as Session

        expect(result.needsCookieRefresh).toBe(true)
      })
    })
  })

  describe('providers', () => {
    it('configures Discord provider with expected issuer for RFC 9207', async () => {
      vi.resetModules()
      const originalEnv = process.env.AUTH_DISCORD_ID
      process.env.AUTH_DISCORD_ID = 'test-discord-id'
      try {
        const { authConfig: freshConfig } = await import('./auth.config')
        const discordProvider = freshConfig.providers.find((p) => p.id === 'discord')
        expect(discordProvider).toBeDefined()
        const issuer = discordProvider?.issuer ?? discordProvider?.options?.issuer
        expect(issuer).toBe('https://discord.com')
      } finally {
        if (originalEnv !== undefined) {
          process.env.AUTH_DISCORD_ID = originalEnv
        } else {
          delete process.env.AUTH_DISCORD_ID
        }
        vi.resetModules()
      }
    })

    it('strips OAuth token fields via Discord provider account callback (#237)', async () => {
      vi.resetModules()
      const originalEnv = process.env.AUTH_DISCORD_ID
      process.env.AUTH_DISCORD_ID = 'test-discord-id'
      try {
        const { authConfig: freshConfig } = await import('./auth.config')
        const discordProvider = freshConfig.providers.find((p) => p.id === 'discord')
        const accountFn = discordProvider?.account ?? discordProvider?.options?.account
        expect(typeof accountFn).toBe('function')
        expect(
          accountFn?.({
            access_token: 'secret-access-token',
            refresh_token: 'secret-refresh-token',
            id_token: 'secret-id-token',
            expires_at: 1_800_000_000,
            token_type: 'bearer',
            scope: 'identify email',
            session_state: 'some-state',
          })
        ).toEqual({})
      } finally {
        if (originalEnv !== undefined) {
          process.env.AUTH_DISCORD_ID = originalEnv
        } else {
          delete process.env.AUTH_DISCORD_ID
        }
        vi.resetModules()
      }
    })
  })
})
