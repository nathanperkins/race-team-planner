import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockCarClassFindMany = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    carClass: {
      findMany: (...args: unknown[]) => mockCarClassFindMany(...args),
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

import { GET } from './route'

describe('GET /api/car-classes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 401 when unauthenticated', async () => {
    mockAuth.mockResolvedValue(null)

    const res = await GET(new Request('http://localhost/api/car-classes'))
    expect(res.status).toBe(401)
    expect(mockCarClassFindMany).not.toHaveBeenCalled()
  })

  it('returns car classes including externalId by default', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'u1' } })
    mockCarClassFindMany.mockResolvedValue([
      { id: 'cc-1', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 },
      { id: 'cc-2', name: 'Custom', shortName: 'Custom', externalId: -1 },
    ])

    const res = await GET(new Request('http://localhost/api/car-classes'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockCarClassFindMany).toHaveBeenCalledWith({
      where: undefined,
      select: { id: true, name: true, shortName: true, alias: true, externalId: true },
      orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
    })
    expect(body).toHaveLength(2)
    expect(body[0].externalId).toBe(4011)
  })

  it('filters to synced car classes (externalId >= 0) when syncedOnly=true', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'u1' } })
    mockCarClassFindMany.mockResolvedValue([
      { id: 'cc-1', name: 'GT3 Class', shortName: 'GT3', alias: null, externalId: 4011 },
    ])

    const res = await GET(new Request('http://localhost/api/car-classes?syncedOnly=true'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockCarClassFindMany).toHaveBeenCalledWith({
      where: { externalId: { gte: 0 } },
      select: { id: true, name: true, shortName: true, alias: true, externalId: true },
      orderBy: [{ shortName: 'asc' }, { name: 'asc' }],
    })
    expect(body).toEqual([
      { id: 'cc-1', name: 'GT3 Class', shortName: 'GT3', alias: null, externalId: 4011 },
    ])
  })
})
