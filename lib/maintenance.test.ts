import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockFindUnique = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    maintenanceMode: {
      findUnique: (...args: unknown[]) => mockFindUnique(...args),
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}))

import { getMaintenanceState, invalidateMaintenanceCache } from './maintenance'

describe('lib/maintenance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    invalidateMaintenanceCache()
    vi.stubEnv('MAINTENANCE_BYPASS', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns inactive state when no row exists or enabled is false', async () => {
    mockFindUnique.mockResolvedValueOnce(null)
    expect(await getMaintenanceState()).toEqual({
      enabled: false,
      activatedByUserId: null,
      activatedByName: null,
      activatedAt: null,
      expectedDurationMinutes: null,
      message: null,
    })

    invalidateMaintenanceCache()
    mockFindUnique.mockResolvedValueOnce({
      enabled: false,
      activatedByUserId: null,
      activatedByName: null,
      activatedAt: null,
      expectedDurationMinutes: null,
      message: null,
      activatedBy: null,
    })
    expect((await getMaintenanceState()).enabled).toBe(false)
  })

  it('maps active row with live activator name and caches subsequent reads until invalidated', async () => {
    const started = new Date('2026-12-06T20:00:00.000Z')
    mockFindUnique.mockResolvedValue({
      enabled: true,
      activatedByUserId: 'admin-1',
      activatedByName: 'Snapshot Name',
      activatedAt: started,
      expectedDurationMinutes: 45,
      message: 'Deploying v1.8.0',
      activatedBy: { name: 'Nathan', iracingName: 'Nathan P' },
    })

    const first = await getMaintenanceState()
    const second = await getMaintenanceState()

    expect(first).toEqual({
      enabled: true,
      activatedByUserId: 'admin-1',
      activatedByName: 'Nathan',
      activatedAt: '2026-12-06T20:00:00.000Z',
      expectedDurationMinutes: 45,
      message: 'Deploying v1.8.0',
    })
    expect(second).toEqual(first)
    expect(mockFindUnique).toHaveBeenCalledTimes(1)

    invalidateMaintenanceCache()
    await getMaintenanceState()
    expect(mockFindUnique).toHaveBeenCalledTimes(2)
  })

  it('bypasses maintenance completely when MAINTENANCE_BYPASS=true', async () => {
    vi.stubEnv('MAINTENANCE_BYPASS', 'true')
    const state = await getMaintenanceState()
    expect(state.enabled).toBe(false)
    expect(mockFindUnique).not.toHaveBeenCalled()
  })

  it('preserves last known state on transient DB read failures', async () => {
    mockFindUnique.mockResolvedValueOnce({
      enabled: true,
      activatedByUserId: 'admin-1',
      activatedByName: 'Nathan',
      activatedAt: new Date('2026-12-06T20:00:00.000Z'),
      expectedDurationMinutes: 30,
      message: null,
      activatedBy: null,
    })
    const active = await getMaintenanceState()
    expect(active.enabled).toBe(true)

    mockFindUnique.mockRejectedValueOnce(new Error('Connection reset'))
    const fallback = await getMaintenanceState({ bypassCache: true })
    expect(fallback.enabled).toBe(true)
    expect(fallback.activatedByName).toBe('Nathan')
  })
})
