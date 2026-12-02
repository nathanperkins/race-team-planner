import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockEventFindMany = vi.fn()
const mockSendWeeklyNotification = vi.fn()
const mockFlushTelemetry = vi.fn().mockResolvedValue(undefined)

vi.mock('@/lib/prisma', () => ({
  default: {
    event: {
      findMany: (...args: unknown[]) => mockEventFindMany(...args),
    },
  },
}))

vi.mock('@/lib/discord', () => ({
  sendWeeklyScheduleNotification: (...args: unknown[]) => mockSendWeeklyNotification(...args),
}))

vi.mock('@/lib/telemetry', () => ({
  flushTelemetry: () => mockFlushTelemetry(),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

import { GET } from './route'

describe('GET /api/cron/weekly-notification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('CRON_OIDC_SERVICE_ACCOUNT_EMAIL', '')
    vi.stubEnv('CRON_OIDC_AUDIENCE', '')
    vi.stubEnv('CRON_SECRET', 'weekly-secret')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails closed (401) when CRON_SECRET is unset even with Bearer undefined header', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const req = new NextRequest('http://localhost/api/cron/weekly-notification', {
      headers: { authorization: 'Bearer undefined' },
    })

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockEventFindMany).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('returns 401 when bearer token does not match CRON_SECRET', async () => {
    const req = new NextRequest('http://localhost/api/cron/weekly-notification', {
      headers: { authorization: 'Bearer wrong-token' },
    })

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockEventFindMany).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('runs and flushes telemetry when authorized', async () => {
    mockEventFindMany.mockResolvedValue([])
    const req = new NextRequest('http://localhost/api/cron/weekly-notification', {
      headers: { authorization: 'Bearer weekly-secret' },
    })

    const res = await GET(req)

    expect(res.status).toBe(200)
    expect(mockEventFindMany).toHaveBeenCalledTimes(1)
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })
})
