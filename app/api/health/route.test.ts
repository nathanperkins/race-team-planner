import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockQueryRaw = vi.fn()
const mockLoggerError = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockLoggerError(...args),
  }),
}))

import { GET } from './route'

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 200 ok when database is reachable', async () => {
    mockQueryRaw.mockResolvedValue([{ '?column?': 1 }])

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ status: 'ok', database: 'connected' })
  })

  it('logs the error internally and returns 500 without leaking raw DB error details', async () => {
    const dbError = new Error('password authentication failed for user "postgres"')
    mockQueryRaw.mockRejectedValue(dbError)

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(500)
    expect(body).toEqual({ status: 'error', database: 'disconnected' })
    expect(JSON.stringify(body)).not.toContain('password')
    expect(mockLoggerError).toHaveBeenCalledWith({ err: dbError }, 'Database connection failed')
  })
})
