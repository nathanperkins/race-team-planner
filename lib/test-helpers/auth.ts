import type { Session } from 'next-auth'
import { vi, type Mock } from 'vitest'
import type { auth } from '@/lib/auth'
import { SESSION_VERSION } from '@/lib/config'
import { UserRole } from '@/lib/generated/prisma/enums'

export type SessionOverrides = Partial<Omit<Session, 'user'>> & {
  user?: Partial<Session['user']>
}

/**
 * Builds a complete, valid NextAuth `Session` matching `types/next-auth.d.ts`.
 */
export function makeSession(overrides: SessionOverrides = {}): Session {
  const { user, ...rest } = overrides
  return {
    expires: '2027-01-01T00:00:00.000Z',
    version: SESSION_VERSION,
    ...rest,
    user: {
      id: 'user-1',
      name: 'Test User',
      email: null,
      image: null,
      iracingCustomerId: null,
      role: UserRole.USER,
      expectationsVersion: 1,
      ...user,
    },
  }
}

/**
 * Narrows NextAuth v5's overloaded `auth` export (whose final overload is middleware)
 * to its zero-arg server-component/action signature `() => Promise<Session | null>`.
 */
export function asAuthMock(authFn: typeof auth): Mock<() => Promise<Session | null>> {
  const fn: () => Promise<Session | null> = authFn
  return vi.mocked(fn)
}
