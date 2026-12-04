import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UserRole } from '@/lib/generated/prisma/enums'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockManualDriverFindUnique = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: { findUnique: (...args: unknown[]) => mockUserFindUnique(...args) },
    manualDriver: { findUnique: (...args: unknown[]) => mockManualDriverFindUnique(...args) },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { GET } from './route'

describe('GET /api/drivers/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 401 for unauthenticated requests', async () => {
    mockAuth.mockResolvedValue(null)

    const res = await GET(new Request('http://localhost/api/drivers/u1'), {
      params: Promise.resolve({ id: 'u1' }),
    })

    expect(res.status).toBe(401)
    expect(mockUserFindUnique).not.toHaveBeenCalled()
  })

  it('returns 403 for non-admin authenticated users', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'u1', role: UserRole.USER } })

    const res = await GET(new Request('http://localhost/api/drivers/u2'), {
      params: Promise.resolve({ id: 'u2' }),
    })

    expect(res.status).toBe(403)
    expect(mockUserFindUnique).not.toHaveBeenCalled()
  })

  it('returns 403 when admin JWT is stale after DB demotion', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'a1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValueOnce({ role: UserRole.USER })

    const res = await GET(new Request('http://localhost/api/drivers/u2'), {
      params: Promise.resolve({ id: 'u2' }),
    })

    expect(res.status).toBe(403)
    expect(mockUserFindUnique).toHaveBeenCalledTimes(1)
  })

  it('returns 400 for malformed driver id', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'a1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValueOnce({ role: UserRole.ADMIN })

    const res = await GET(new Request('http://localhost/api/drivers/bad'), {
      params: Promise.resolve({ id: '../invalid?id' }),
    })

    expect(res.status).toBe(400)
    // Only called once for verifyAdminSession, never with the malformed ID
    expect(mockUserFindUnique).toHaveBeenCalledTimes(1)
  })

  it('returns driver details with encoded DiceBear URL for admins', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'a1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValueOnce({ role: UserRole.ADMIN }).mockResolvedValueOnce({
      id: 'u1',
      name: 'Driver #1',
      image: null,
      iracingCustomerId: 54321,
      racerStats: [
        {
          category: 'Sports Car',
          categoryId: 5,
          irating: 2500,
          safetyRating: 3.5,
          groupName: 'A',
        },
      ],
    })

    const res = await GET(new Request('http://localhost/api/drivers/u1'), {
      params: Promise.resolve({ id: 'u1' }),
    })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.image).toBe('https://api.dicebear.com/9.x/avataaars/png?seed=Driver%20%231')
    expect(body.type).toBe('user')
    expect(body.iracingCustomerId).toBe(54321)
  })
})
