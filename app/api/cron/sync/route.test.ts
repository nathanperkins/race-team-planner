import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockRunIRacingSync = vi.fn()
const mockFlushTelemetry = vi.fn().mockResolvedValue(undefined)
const mockGetMaintenanceState = vi.fn()

vi.mock('@/lib/services/sync-service', () => ({
  runIRacingSync: (...args: unknown[]) => mockRunIRacingSync(...args),
}))

vi.mock('@/lib/maintenance', () => ({
  getMaintenanceState: (...args: unknown[]) => mockGetMaintenanceState(...args),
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

describe('GET /api/cron/sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMaintenanceState.mockResolvedValue({ enabled: false })
    vi.stubEnv('CRON_OIDC_SERVICE_ACCOUNT_EMAIL', '')
    vi.stubEnv('CRON_OIDC_AUDIENCE', '')
    vi.stubEnv('CRON_SECRET', 'test-secret')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails closed (401) when CRON_SECRET is unset or empty', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const req = new NextRequest('http://localhost/api/cron/sync')

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockRunIRacingSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('returns 401 without flushing telemetry when authorization fails', async () => {
    const req = new NextRequest('http://localhost/api/cron/sync', {
      headers: { authorization: 'Bearer wrong' },
    })

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockRunIRacingSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('returns newEventsCount and flushes telemetry after a successful sync', async () => {
    mockRunIRacingSync.mockResolvedValue({
      success: true,
      eventsCount: 3,
      newEventsCount: 1,
      carClassesCount: 2,
      usersCount: 10,
      teamsCount: 4,
    })

    const req = new NextRequest('http://localhost/api/cron/sync', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      message: 'Synchronization successful',
      eventsCount: 3,
      newEventsCount: 1,
      carClassesCount: 2,
      usersCount: 10,
      teamsCount: 4,
    })
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('includes phaseDurationsMs in the response when returned by runIRacingSync', async () => {
    const phaseDurationsMs = {
      fetchGlobal: 120,
      carClasses: 15,
      events: 40,
      users: 350,
      teams: 200,
      totalMs: 740,
    }
    mockRunIRacingSync.mockResolvedValue({
      success: true,
      eventsCount: 3,
      newEventsCount: 0,
      carClassesCount: 2,
      usersCount: 10,
      teamsCount: 4,
      phaseDurationsMs,
    })

    const req = new NextRequest('http://localhost/api/cron/sync', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.phaseDurationsMs).toEqual(phaseDurationsMs)
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('flushes telemetry and returns generic 500 error without leaking raw failure details when sync fails', async () => {
    mockRunIRacingSync.mockResolvedValue({
      success: false,
      error: 'Sensitive upstream token or DB detail',
    })

    const req = new NextRequest('http://localhost/api/cron/sync', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body).toEqual({ message: 'Synchronization failed' })
    expect(JSON.stringify(body)).not.toContain('Sensitive')
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('skips cleanly and flushes telemetry when maintenance mode is active', async () => {
    mockGetMaintenanceState.mockResolvedValueOnce({
      enabled: true,
      activatedByName: 'Nathan',
    })

    const req = new NextRequest('http://localhost/api/cron/sync', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ skipped: true, reason: 'maintenance_mode' })
    expect(mockRunIRacingSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })
})
