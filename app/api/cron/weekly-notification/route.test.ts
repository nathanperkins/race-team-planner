import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockEventFindMany = vi.fn()
const mockSendWeeklyNotification = vi.fn()
const mockFlushTelemetry = vi.fn().mockResolvedValue(undefined)
const mockGetMaintenanceState = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    event: {
      findMany: (...args: unknown[]) => mockEventFindMany(...args),
    },
  },
}))

vi.mock('@/lib/maintenance', () => ({
  getMaintenanceState: (...args: unknown[]) => mockGetMaintenanceState(...args),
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
    mockGetMaintenanceState.mockResolvedValue({ enabled: false })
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

  it('skips cleanly when maintenance mode is active', async () => {
    mockGetMaintenanceState.mockResolvedValueOnce({
      enabled: true,
      activatedByName: 'Nathan',
    })
    const req = new NextRequest('http://localhost/api/cron/weekly-notification', {
      headers: { authorization: 'Bearer weekly-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ skipped: true, reason: 'maintenance_mode' })
    expect(mockEventFindMany).not.toHaveBeenCalled()
    expect(mockSendWeeklyNotification).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('forwards event durationMins and formatted schedule fields to sendWeeklyScheduleNotification', async () => {
    mockEventFindMany.mockResolvedValueOnce([
      {
        id: 'evt-imsa',
        name: 'IMSA Endurance Series',
        track: 'Sebring International Raceway',
        durationMins: 160,
        startTime: new Date('2026-04-11T12:00:00Z'),
        endTime: new Date('2026-04-11T18:00:00Z'),
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3 Class', shortName: 'GT3', alias: null }],
        races: [
          {
            startTime: new Date('2026-04-11T12:00:00Z'),
            registrations: [],
          },
        ],
      },
      {
        id: 'evt-open',
        name: 'Club Endurance',
        track: 'Daytona',
        durationMins: null,
        startTime: new Date('2026-04-12T12:00:00Z'),
        endTime: new Date('2026-04-12T14:00:00Z'),
        tempValue: null,
        precipChance: null,
        carClasses: [],
        races: [],
      },
    ])
    mockSendWeeklyNotification.mockResolvedValueOnce(true)
    const req = new NextRequest('http://localhost/api/cron/weekly-notification', {
      headers: { authorization: 'Bearer weekly-secret' },
    })

    const res = await GET(req)

    expect(res.status).toBe(200)
    expect(mockSendWeeklyNotification).toHaveBeenCalledWith([
      expect.objectContaining({
        name: 'IMSA Endurance Series',
        track: 'Sebring International Raceway',
        durationMins: 160,
      }),
      expect.objectContaining({
        name: 'Club Endurance',
        track: 'Daytona',
        durationMins: null,
      }),
    ])
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })
})
