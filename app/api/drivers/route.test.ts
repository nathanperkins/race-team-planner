import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UserRole } from '@/lib/generated/prisma/enums'

const mockAuth = vi.fn()
const mockUserFindUnique = vi.fn()
const mockUserFindMany = vi.fn()
const mockManualDriverFindMany = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
      findMany: (...args: unknown[]) => mockUserFindMany(...args),
    },
    manualDriver: { findMany: (...args: unknown[]) => mockManualDriverFindMany(...args) },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { GET } from './route'

describe('GET /api/drivers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 401 for unauthenticated requests without querying Prisma', async () => {
    mockAuth.mockResolvedValue(null)

    const res = await GET()

    expect(res.status).toBe(401)
    expect(mockUserFindMany).not.toHaveBeenCalled()
    expect(mockManualDriverFindMany).not.toHaveBeenCalled()
  })

  it('returns 403 for non-admin authenticated users', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'u1', role: UserRole.USER } })

    const res = await GET()

    expect(res.status).toBe(403)
    expect(mockUserFindMany).not.toHaveBeenCalled()
    expect(mockManualDriverFindMany).not.toHaveBeenCalled()
  })

  it('returns 403 when admin JWT is stale after DB demotion', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'a1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.USER })

    const res = await GET()

    expect(res.status).toBe(403)
    expect(mockUserFindMany).not.toHaveBeenCalled()
    expect(mockManualDriverFindMany).not.toHaveBeenCalled()
  })

  it('returns sorted drivers with URL-encoded DiceBear fallback for admins', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'a1', role: UserRole.ADMIN } })
    mockUserFindUnique.mockResolvedValue({ role: UserRole.ADMIN })
    mockUserFindMany.mockResolvedValue([
      { id: 'u1', name: 'Alice & Bob', image: null, iracingCustomerId: 12345 },
    ])
    mockManualDriverFindMany.mockResolvedValue([
      { id: 'm1', name: 'Aardvark', image: 'https://example.com/a.png' },
    ])

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual([
      {
        id: 'm1',
        name: 'Aardvark',
        image: 'https://example.com/a.png',
        iracingCustomerId: null,
        isManual: true,
      },
      {
        id: 'u1',
        name: 'Alice & Bob',
        image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Alice%20%26%20Bob',
        iracingCustomerId: 12345,
        isManual: false,
      },
    ])
  })
})
