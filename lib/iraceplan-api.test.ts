import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockLoggerWarn } = vi.hoisted(() => ({
  mockLoggerWarn: vi.fn(),
}))

vi.mock('./logger', () => ({
  createLogger: () => ({
    warn: mockLoggerWarn,
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}))

import {
  IRACEPLAN_API_BASE_URL,
  IRacePlanApiError,
  buildIRacePlanPlanningUrl,
  fetchIRacePlanPlanningDetail,
  fetchIRacePlanPlannings,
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

describe('fetchIRacePlanPlannings', () => {
  beforeEach(() => {
    mockLoggerWarn.mockClear()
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
    expect(mockLoggerWarn).not.toHaveBeenCalled()
  })

  it('supports period, limit, and optional teamId query parameters', async () => {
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
  })

  it('rejects invalid period, limit, and teamId before calling fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>()

    await expect(
      fetchIRacePlanPlannings('secret-token', mockFetch, {
        period: 'invalid' as 'upcoming',
      })
    ).rejects.toThrow('Invalid iRacePlan plannings period')

    for (const limit of [0, 101, -5, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(fetchIRacePlanPlannings('secret-token', mockFetch, { limit })).rejects.toThrow(
        'Invalid iRacePlan plannings limit'
      )
    }

    for (const teamId of [0, -330966, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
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

    expect(mockLoggerWarn).toHaveBeenCalledTimes(1)
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      {
        period: 'past',
        limit: 100,
        count: 100,
        total: 142,
        teamId: 330966,
      },
      'iRacePlan headquarter plannings response was truncated by the API limit'
    )
    expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain(secret)
  })

  it('throws clear IRacePlanApiError without leaking the API key on 401, 429, 500, and invalid schema', async () => {
    const secret = 'irp_secret_do_not_leak'

    const fetch401 = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }))
    await expect(fetchIRacePlanPlannings(secret, fetch401)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 401,
      isRateLimited: false,
      message: 'iRacePlan API authentication failed (HTTP 401)',
    })

    const fetch429 = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '60' } })
      )
    await expect(fetchIRacePlanPlannings(secret, fetch429)).rejects.toMatchObject({
      name: 'IRacePlanApiError',
      status: 429,
      isRateLimited: true,
      message: 'iRacePlan API rate-limited (HTTP 429) (retry after 60s)',
    })

    const fetchBadSchema = vi
      .fn<typeof fetch>()
      .mockResolvedValue(makeJsonResponse({ plannings: 'nope' }))
    await expect(fetchIRacePlanPlannings(secret, fetchBadSchema)).rejects.toBeInstanceOf(
      IRacePlanApiError
    )

    const fetchNetErr = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error(`connect ECONNREFUSED using Bearer ${secret}`))
    try {
      await fetchIRacePlanPlannings(secret, fetchNetErr)
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(IRacePlanApiError)
      expect((error as Error).message).not.toContain(secret)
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
