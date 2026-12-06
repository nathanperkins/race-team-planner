import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockRunRaceResultsSync = vi.fn()
const mockFlushTelemetry = vi.fn().mockResolvedValue(undefined)
const mockGetMaintenanceState = vi.fn()

vi.mock('@/lib/services/results-sync-service', () => ({
  runRaceResultsSync: (...args: unknown[]) => mockRunRaceResultsSync(...args),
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

describe('GET /api/cron/sync-results', () => {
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

  it('fails closed (401) when CRON_SECRET is unset or empty without flushing telemetry', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const req = new NextRequest('http://localhost/api/cron/sync-results')

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockRunRaceResultsSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('returns 401 without flushing telemetry when authorization header is invalid', async () => {
    const req = new NextRequest('http://localhost/api/cron/sync-results', {
      headers: { authorization: 'Bearer wrong' },
    })

    const res = await GET(req)

    expect(res.status).toBe(401)
    expect(mockRunRaceResultsSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).not.toHaveBeenCalled()
  })

  it('returns 200 fast no-op response and flushes telemetry when no races are pending', async () => {
    mockRunRaceResultsSync.mockResolvedValue({
      success: true,
      skipped: true,
      dryRun: false,
      racesChecked: 0,
      racesCompleted: 0,
      racesExhausted: 0,
      subsessionsFetched: 0,
      resultsMatched: 0,
      resultsCreated: 0,
      resultsUpdated: 0,
      errorsCount: 0,
      durationMs: 12,
      matches: [],
    })

    const req = new NextRequest('http://localhost/api/cron/sync-results', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      message: 'No pending races to sync',
      skipped: true,
      racesChecked: 0,
      racesCompleted: 0,
      racesExhausted: 0,
      subsessionsFetched: 0,
      resultsMatched: 0,
      resultsCreated: 0,
      resultsUpdated: 0,
      errorsCount: 0,
      durationMs: 12,
    })
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('returns 200 summary counts and flushes telemetry after syncing results', async () => {
    mockRunRaceResultsSync.mockResolvedValue({
      success: true,
      skipped: false,
      dryRun: false,
      racesChecked: 2,
      racesCompleted: 1,
      racesExhausted: 0,
      subsessionsFetched: 4,
      resultsMatched: 2,
      resultsCreated: 2,
      resultsUpdated: 0,
      errorsCount: 0,
      durationMs: 420,
      matches: [],
    })

    const req = new NextRequest('http://localhost/api/cron/sync-results', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      message: 'Race results synchronization successful',
      skipped: false,
      racesChecked: 2,
      racesCompleted: 1,
      racesExhausted: 0,
      subsessionsFetched: 4,
      resultsMatched: 2,
      resultsCreated: 2,
      resultsUpdated: 0,
      errorsCount: 0,
      durationMs: 420,
    })
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('flushes telemetry and returns generic 500 error without leaking raw failure details', async () => {
    mockRunRaceResultsSync.mockResolvedValue({
      success: false,
      error: 'Sensitive DB password or iRacing token error',
    })

    const req = new NextRequest('http://localhost/api/cron/sync-results', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body).toEqual({ message: 'Race results synchronization failed' })
    expect(JSON.stringify(body)).not.toContain('Sensitive')
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })

  it('skips cleanly and flushes telemetry when maintenance mode is active', async () => {
    mockGetMaintenanceState.mockResolvedValueOnce({
      enabled: true,
      activatedByName: 'Nathan',
    })

    const req = new NextRequest('http://localhost/api/cron/sync-results', {
      headers: { authorization: 'Bearer test-secret' },
    })

    const res = await GET(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ skipped: true, reason: 'maintenance_mode' })
    expect(mockRunRaceResultsSync).not.toHaveBeenCalled()
    expect(mockFlushTelemetry).toHaveBeenCalledTimes(1)
  })
})
