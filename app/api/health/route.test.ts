import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

import { resetHealthCheckCache } from '@/lib/health-check'
import { GET } from './route'

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetHealthCheckCache()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns 200 ok when database is reachable', async () => {
    mockQueryRaw.mockResolvedValue([{ '?column?': 1 }])

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ status: 'ok', database: 'connected' })
  })

  it('caches healthy DB checks for 5 seconds and deduplicates concurrent requests', async () => {
    vi.useFakeTimers()
    let resolveQuery!: (value: unknown) => void
    mockQueryRaw.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve
        })
    )

    // 3 concurrent requests should share a single SELECT 1
    const p1 = GET()
    const p2 = GET()
    const p3 = GET()
    resolveQuery([{ '?column?': 1 }])
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(r3.status).toBe(200)
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)

    // Within 5s TTL, returns cached result without another query
    vi.advanceTimersByTime(4_000)
    const r4 = await GET()
    expect(r4.status).toBe(200)
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)

    // After 5s TTL expires, queries again
    vi.advanceTimersByTime(1_500)
    mockQueryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const r5 = await GET()
    expect(r5.status).toBe(200)
    expect(mockQueryRaw).toHaveBeenCalledTimes(2)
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

  it('caches database errors for 2 seconds and recovers once TTL expires', async () => {
    vi.useFakeTimers()
    mockQueryRaw.mockRejectedValueOnce(new Error('DB temporarily down'))

    const r1 = await GET()
    expect(r1.status).toBe(500)
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)

    // Within 2s error TTL, serves cached 500 without hitting DB
    vi.advanceTimersByTime(1_000)
    const r2 = await GET()
    expect(r2.status).toBe(500)
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)

    // After 2s error TTL expires, retries DB and recovers
    vi.advanceTimersByTime(1_500)
    mockQueryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const r3 = await GET()
    expect(r3.status).toBe(200)
    expect(mockQueryRaw).toHaveBeenCalledTimes(2)
  })
})
