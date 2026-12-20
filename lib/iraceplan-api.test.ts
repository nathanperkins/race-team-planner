import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  IRACEPLAN_API_BASE_URL,
  IRacePlanApiError,
  MAX_RETRY_AFTER_MS,
  buildIRacePlanPlanningUrl,
  fetchIRacePlanPlanningDetail,
  fetchIRacePlanPlannings,
  parseRetryAfterMs,
  sanitizeIRacePlanError,
} from './iraceplan-api'

function makeJsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

describe('buildIRacePlanPlanningUrl', () => {
  it('builds canonical https://iraceplan.com/plannings/<id> URLs for positive safe integers', () => {
    expect(buildIRacePlanPlanningUrl(9412)).toBe('https://iraceplan.com/plannings/9412')
    expect(buildIRacePlanPlanningUrl(1)).toBe('https://iraceplan.com/plannings/1')
  })

  it('rejects zero, negative, non-integer, NaN, Infinity, and unsafe integer IDs', () => {
    expect(buildIRacePlanPlanningUrl(0)).toBeNull()
    expect(buildIRacePlanPlanningUrl(-42)).toBeNull()
    expect(buildIRacePlanPlanningUrl(12.5)).toBeNull()
    expect(buildIRacePlanPlanningUrl(Number.NaN)).toBeNull()
    expect(buildIRacePlanPlanningUrl(Number.POSITIVE_INFINITY)).toBeNull()
    expect(buildIRacePlanPlanningUrl(Number.MAX_SAFE_INTEGER + 1)).toBeNull()
  })
})

describe('sanitizeIRacePlanError', () => {
  it('redacts Bearer tokens and the configured API key from error strings', () => {
    const secret = 'irp_live_super_secret_token_999'
    const err = new Error(`Failed request with Authorization: Bearer ${secret} and raw ${secret}`)
    const sanitized = sanitizeIRacePlanError(err, secret)

    expect(sanitized).not.toContain(secret)
    expect(sanitized).toContain('[REDACTED]')
  })

  it('normalizes timeout errors cleanly', () => {
    const err = new Error('The operation was aborted due to timeout')
    err.name = 'TimeoutError'
    expect(sanitizeIRacePlanError(err)).toBe('iRacePlan API request timed out')
  })
})

describe('parseRetryAfterMs', () => {
  const nowMs = Date.parse('2026-12-20T12:00:00Z')

  it('parses integer delay-seconds values into milliseconds', () => {
    expect(parseRetryAfterMs('60', nowMs)).toBe(60_000)
    expect(parseRetryAfterMs('  5  ', nowMs)).toBe(5_000)
    expect(parseRetryAfterMs('0', nowMs)).toBe(0)
  })

  it('parses future HTTP-dates into relative milliseconds and clamps past and far-future dates', () => {
    expect(parseRetryAfterMs('Sun, 20 Dec 2026 12:00:15 GMT', nowMs)).toBe(15_000)
    expect(parseRetryAfterMs('Sun, 20 Dec 2026 11:59:30 GMT', nowMs)).toBe(0)
    expect(parseRetryAfterMs('Sun, 20 Dec 2030 12:00:00 GMT', nowMs)).toBe(MAX_RETRY_AFTER_MS)
  })

  it('returns undefined for empty, missing, negative, overflowing, or invalid values', () => {
    for (const value of [
      null,
      undefined,
      '',
      '   ',
      'not-a-date',
      '-10',
      '10.',
      '.5',
      '10 20',
      '1-2',
      '1, 2',
      '2147484',
      '9'.repeat(400),
    ]) {
      expect(parseRetryAfterMs(value, nowMs)).toBeUndefined()
    }
  })
})

describe('fetchIRacePlanPlannings', () => {
  beforeEach(() => {
    resetMockLogger()
  })

  it('sends Bearer authorization to /headquarter/plannings with default upcoming period and parses valid payloads', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        plannings: [
          {
            id: 9412,
            type: 'team',
            session: {
              start_at: '2026-03-21T12:00:00Z',
              end_at: '2026-03-22T00:00:00Z',
              name: '12 Hours of Sebring',
            },
            registrable: {
              iracing_id: 330966,
              name: 'SRG Blue',
            },
            track: {
              iracing_id: 95,
              name: 'Sebring International Raceway - International',
            },
            roster_size: 4,
          },
        ],
        meta: { count: 1, total: 1 },
      })
    )

    const plannings = await fetchIRacePlanPlannings('secret-token-abc', mockFetch)

    expect(mockFetch).toHaveBeenCalledWith(
      `${IRACEPLAN_API_BASE_URL}/headquarter/plannings?period=upcoming&limit=100`,
      expect.objectContaining({
        method: 'GET',
        headers: {
          Authorization: 'Bearer secret-token-abc',
          Accept: 'application/json',
        },
      })
    )
    expect(plannings).toHaveLength(1)
    expect(plannings[0].id).toBe(9412)
    expect(plannings[0].registrable?.iracing_id).toBe(330966)
    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('supports period, limit, and optional teamId query parameters including positive boundaries', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        makeJsonResponse({ plannings: [], meta: { count: 0, total: 0 } })
      )

    await fetchIRacePlanPlannings('secret-token', mockFetch, {
      period: 'past',
      limit: 50,
      teamId: 330966,
    })

    expect(mockFetch).toHaveBeenCalledWith(
      `${IRACEPLAN_API_BASE_URL}/headquarter/plannings?period=past&limit=50&team_id=330966`,
      expect.objectContaining({ method: 'GET' })
    )

    await fetchIRacePlanPlannings('secret-token', mockFetch, { period: 'all' })
    expect(mockFetch).toHaveBeenLastCalledWith(
      `${IRACEPLAN_API_BASE_URL}/headquarter/plannings?period=all&limit=100`,
      expect.objectContaining({ method: 'GET' })
    )

    await fetchIRacePlanPlannings('secret-token', mockFetch, { limit: 1, teamId: 1 })
    expect(mockFetch).toHaveBeenLastCalledWith(
      `${IRACEPLAN_API_BASE_URL}/headquarter/plannings?period=upcoming&limit=1&team_id=1`,
      expect.objectContaining({ method: 'GET' })
    )

    await fetchIRacePlanPlannings('secret-token', mockFetch, { limit: 100 })
    expect(mockFetch).toHaveBeenLastCalledWith(
      `${IRACEPLAN_API_BASE_URL}/headquarter/plannings?period=upcoming&limit=100`,
      expect.objectContaining({ method: 'GET' })
    )

    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('rejects invalid period, limit, and teamId before calling fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>()

    await expect(
      fetchIRacePlanPlannings('secret-token', mockFetch, {
        period: 'invalid' as 'upcoming',
      })
    ).rejects.toThrow('Invalid iRacePlan plannings period')

    for (const limit of [
      0,
      101,
      -5,
      12.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      Number.MIN_SAFE_INTEGER - 1,
    ]) {
      await expect(fetchIRacePlanPlannings('secret-token', mockFetch, { limit })).rejects.toThrow(
        'Invalid iRacePlan plannings limit'
      )
    }

    for (const teamId of [
      0,
      -330966,
      12.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      Number.MIN_SAFE_INTEGER - 1,
    ]) {
      await expect(fetchIRacePlanPlannings('secret-token', mockFetch, { teamId })).rejects.toThrow(
        'Invalid iRacePlan team ID'
      )
    }

    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('logs a warning without leaking the API key when meta.total exceeds meta.count', async () => {
    const secret = 'irp_secret_do_not_log'
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(makeJsonResponse({ plannings: [], meta: { count: 100, total: 142 } }))

    await fetchIRacePlanPlannings(secret, mockFetch, {
      period: 'past',
      limit: 100,
      teamId: 330966,
    })

    expect(mockLogger.warn).toHaveBeenCalledTimes(1)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      {
        period: 'past',
        limit: 100,
        count: 100,
        total: 142,
        teamId: 330966,
      },
      'iRacePlan headquarter plannings response was truncated by the API limit'
    )
    expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(secret)
  })

  it('logs truncation warning without teamId when omitted and preserves returned plannings', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        plannings: [
          {
            id: 9500,
            type: 'team',
            session: {
              start_at: '2026-04-12T12:00:00Z',
              end_at: '2026-04-12T18:00:00Z',
              name: '6 Hours of Spa',
            },
            registrable: {
              iracing_id: 330966,
              name: 'SRG Blue',
            },
            track: {
              iracing_id: 163,
              name: 'Circuit de Spa-Francorchamps - Grand Prix Pits',
            },
            car: {
              iracing_id: 173,
              name: 'Ferrari 296 GT3',
            },
            roster_size: 3,
            created_at: '2026-04-01T10:00:00Z',
            updated_at: '2026-04-02T15:30:00Z',
          },
        ],
        meta: { count: 100, total: 120 },
      })
    )

    const plannings = await fetchIRacePlanPlannings('secret-token', mockFetch)

    expect(plannings).toHaveLength(1)
    expect(plannings[0]).toMatchObject({
      id: 9500,
      type: 'team',
      session: {
        start_at: '2026-04-12T12:00:00Z',
        end_at: '2026-04-12T18:00:00Z',
        name: '6 Hours of Spa',
      },
      registrable: {
        iracing_id: 330966,
        name: 'SRG Blue',
      },
      track: {
        iracing_id: 163,
        name: 'Circuit de Spa-Francorchamps - Grand Prix Pits',
      },
      roster_size: 3,
      created_at: '2026-04-01T10:00:00Z',
      updated_at: '2026-04-02T15:30:00Z',
    })
    expect(mockLogger.warn).toHaveBeenCalledTimes(1)
    const [warnPayload, warnMessage] = mockLogger.warn.mock.calls[0]
    expect(warnPayload).toEqual({
      period: 'upcoming',
      limit: 100,
      count: 100,
      total: 120,
    })
    expect(warnPayload).not.toHaveProperty('teamId')
    expect(warnMessage).toBe(
      'iRacePlan headquarter plannings response was truncated by the API limit'
    )
  })

  it('does not throw or log a warning when meta is omitted', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        plannings: [],
      })
    )

    const plannings = await fetchIRacePlanPlannings('secret-token', mockFetch)

    expect(plannings).toEqual([])
    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('throws clear IRacePlanApiError without leaking the API key on 401, 403, 404, 429, 500, and invalid schema', async () => {
    const secret = 'irp_secret_do_not_leak'

    const fetch401 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(`Unauthorized ${secret}`, { status: 401 }))
    await expect(fetchIRacePlanPlannings(secret, fetch401)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 401,
      isRateLimited: false,
      message: 'iRacePlan API authentication failed (HTTP 401)',
    })

    const fetch403 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(`Forbidden ${secret}`, { status: 403 }))
    await expect(fetchIRacePlanPlannings(secret, fetch403)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 403,
      isRateLimited: false,
      message: 'iRacePlan API authentication failed (HTTP 403)',
    })

    const fetch404 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(`Not Found ${secret}`, { status: 404 }))
    await expect(fetchIRacePlanPlannings(secret, fetch404)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 404,
      isRateLimited: false,
      message: 'iRacePlan API request failed (HTTP 404)',
    })

    const fetch429 = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(`Too Many Requests ${secret}`, {
        status: 429,
        headers: { 'retry-after': '60' },
      })
    )
    await expect(fetchIRacePlanPlannings(secret, fetch429)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 429,
      retryAfterMs: 60_000,
      isRateLimited: true,
      message: 'iRacePlan API rate-limited (HTTP 429) (retry after 60s)',
    })

    const fetch500 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(`Server error ${secret}`, { status: 500 }))
    await expect(fetchIRacePlanPlannings(secret, fetch500)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 500,
      isRateLimited: false,
      message: 'iRacePlan API request failed (HTTP 500)',
    })

    const fetchBadSchema = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeJsonResponse({ plannings: 'nope' }))
    await expect(fetchIRacePlanPlannings(secret, fetchBadSchema)).rejects.toBeInstanceOf(
      IRacePlanApiError
    )

    const fetchNetErr = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error(`connect ECONNREFUSED using Bearer ${secret}`))
    try {
      await fetchIRacePlanPlannings(secret, fetchNetErr)
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(IRacePlanApiError)
      expect((error as Error).message).not.toContain(secret)
      expect((error as Error).cause).toBeUndefined()
    }
  })

  it('cancels unread response bodies on non-OK HTTP responses', async () => {
    const cancelSpy = vi.fn(async () => {})
    const mockResponse = {
      ok: false,
      status: 503,
      headers: new Headers(),
      body: { cancel: cancelSpy },
    } as unknown as Response
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(mockResponse)

    await expect(fetchIRacePlanPlannings('secret-token', mockFetch)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 503,
    })
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it('drops raw cause when response.json() fails on invalid JSON', async () => {
    const secret = 'irp_secret_json_leak'
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(`invalid-json ${secret}`, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )

    try {
      await fetchIRacePlanPlannings(secret, mockFetch)
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(IRacePlanApiError)
      expect((error as IRacePlanApiError).status).toBe(200)
      expect((error as Error).message).toBe('iRacePlan API returned invalid JSON')
      expect((error as Error).cause).toBeUndefined()
    }
  })
})

describe('fetchIRacePlanPlanningDetail', () => {
  it('fetches and validates planning detail including strategies', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        planning: {
          id: 5001,
          type: 'team',
          session: {
            start_at: '2026-01-18T12:00:00Z',
            end_at: '2026-01-19T12:00:00Z',
            name: 'Daytona 24',
          },
          registrable: { iracing_id: 330966, name: 'SRG Blue' },
          track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
          strategies: [{ id: 10, name: 'Main Strategy', stints: [{ driver: 'Alice' }] }],
        },
      })
    )

    const detail = await fetchIRacePlanPlanningDetail(5001, 'secret-token', mockFetch)
    expect(mockFetch).toHaveBeenCalledWith(
      `${IRACEPLAN_API_BASE_URL}/plannings/5001`,
      expect.any(Object)
    )
    expect(detail.strategies).toHaveLength(1)
  })

  it('rejects non-positive planning IDs before calling fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>()
    await expect(fetchIRacePlanPlanningDetail(0, 'secret-token', mockFetch)).rejects.toThrow(
      'Invalid iRacePlan planning ID'
    )
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
