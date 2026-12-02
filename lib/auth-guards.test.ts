import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'next-auth'
import { UserRole } from '@/lib/generated/prisma/enums'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()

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

import { isVerifiedAdmin, verifyAdminSession } from './auth-guards'

describe('auth-guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('verifyAdminSession', () => {
    it('returns 401 without querying DB when unauthenticated', async () => {
      mockAuth.mockResolvedValue(null)

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: false, status: 401, error: 'Unauthorized' })
      expect(mockUserFindUnique).not.toHaveBeenCalled()
    })

    it('returns 401 without querying DB when session user id is missing', async () => {
      mockAuth.mockResolvedValue({ user: { role: UserRole.ADMIN } })

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: false, status: 401, error: 'Unauthorized' })
      expect(mockUserFindUnique).not.toHaveBeenCalled()
    })

    it('returns 403 without querying DB when session role is not ADMIN', async () => {
      mockAuth.mockResolvedValue({ user: { id: 'user-1', role: UserRole.USER } })

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: false, status: 403, error: 'Forbidden' })
      expect(mockUserFindUnique).not.toHaveBeenCalled()
    })

    it('returns 403 when JWT says ADMIN but user has been demoted in DB', async () => {
      mockAuth.mockResolvedValue({ user: { id: 'admin-1', role: UserRole.ADMIN } })
      mockUserFindUnique.mockResolvedValue({ role: UserRole.USER })

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: false, status: 403, error: 'Forbidden' })
      expect(mockUserFindUnique).toHaveBeenCalledWith({
        where: { id: 'admin-1' },
        select: { role: true },
      })
    })

    it('returns 403 when JWT says ADMIN but user has been deleted in DB', async () => {
      mockAuth.mockResolvedValue({ user: { id: 'deleted-admin', role: UserRole.ADMIN } })
      mockUserFindUnique.mockResolvedValue(null)

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: false, status: 403, error: 'Forbidden' })
    })

    it('returns authorized session when user is currently ADMIN in DB', async () => {
      const session = { user: { id: 'admin-1', role: UserRole.ADMIN } } as Session
      mockAuth.mockResolvedValue(session)
      mockUserFindUnique.mockResolvedValue({ role: UserRole.ADMIN })

      const result = await verifyAdminSession()

      expect(result).toEqual({ authorized: true, session, userId: 'admin-1' })
    })
  })

  describe('isVerifiedAdmin', () => {
    it('returns false without querying DB for null or non-admin sessions', async () => {
      expect(await isVerifiedAdmin(null)).toBe(false)
      expect(await isVerifiedAdmin({ user: { id: 'u1', role: UserRole.USER } } as Session)).toBe(
        false
      )
      expect(mockUserFindUnique).not.toHaveBeenCalled()
    })

    it('returns false when admin was demoted or deleted in DB', async () => {
      mockUserFindUnique.mockResolvedValueOnce({ role: UserRole.USER }).mockResolvedValueOnce(null)

      expect(
        await isVerifiedAdmin({
          user: { id: 'a1', role: UserRole.ADMIN },
        } as Session)
      ).toBe(false)
      expect(
        await isVerifiedAdmin({
          user: { id: 'deleted-admin', role: UserRole.ADMIN },
        } as Session)
      ).toBe(false)
    })

    it('returns true when admin role is confirmed in DB', async () => {
      mockUserFindUnique.mockResolvedValue({ role: UserRole.ADMIN })

      const result = await isVerifiedAdmin({
        user: { id: 'a1', role: UserRole.ADMIN },
      } as Session)

      expect(result).toBe(true)
    })
  })
})
