import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockVerifyAdminSession = vi.fn()
const mockRevalidatePath = vi.fn()
const mockInvalidateMaintenanceCache = vi.fn()

const mockTxMaintenanceFindUnique = vi.fn()
const mockTxMaintenanceUpsert = vi.fn()
const mockTxMaintenanceUpdate = vi.fn()
const mockTxUserFindUnique = vi.fn()

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...args),
}))

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}))

vi.mock('@/lib/maintenance', () => ({
  MAINTENANCE_SINGLETON_ID: 'singleton',
  invalidateMaintenanceCache: () => mockInvalidateMaintenanceCache(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        maintenanceMode: {
          findUnique: (...args: unknown[]) => mockTxMaintenanceFindUnique(...args),
          upsert: (...args: unknown[]) => mockTxMaintenanceUpsert(...args),
          update: (...args: unknown[]) => mockTxMaintenanceUpdate(...args),
        },
        user: {
          findUnique: (...args: unknown[]) => mockTxUserFindUnique(...args),
        },
      }),
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

import {
  activateMaintenanceMode,
  deactivateMaintenanceMode,
  updateMaintenanceMode,
} from './maintenanceActions'

describe('maintenanceActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', name: 'Nathan', role: 'ADMIN' } },
    })
  })

  describe('activateMaintenanceMode', () => {
    it('rejects unauthorized or non-admin callers', async () => {
      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })

      const result = await activateMaintenanceMode({ expectedDurationMinutes: 30 })
      expect(result).toEqual({ success: false, error: 'Forbidden' })
      expect(mockTxMaintenanceUpsert).not.toHaveBeenCalled()
    })

    it('validates expectedDurationMinutes and message before writing', async () => {
      const badDuration = await activateMaintenanceMode({ expectedDurationMinutes: -5 })
      expect(badDuration.success).toBe(false)
      expect(mockTxMaintenanceFindUnique).not.toHaveBeenCalled()

      const badMessage = await activateMaintenanceMode({ message: 'a'.repeat(501) })
      expect(badMessage.success).toBe(false)
      expect(mockTxMaintenanceFindUnique).not.toHaveBeenCalled()
    })

    it('rejects activation when another admin already owns an active maintenance window', async () => {
      mockTxMaintenanceFindUnique.mockResolvedValueOnce({
        enabled: true,
        activatedByUserId: 'admin-2',
        activatedByName: 'Steven',
        activatedAt: new Date('2026-12-06T20:00:00.000Z'),
      })

      const result = await activateMaintenanceMode({ expectedDurationMinutes: 30 })
      expect(result.success).toBe(false)
      expect(result.error).toContain('Steven')
      expect(mockTxMaintenanceUpsert).not.toHaveBeenCalled()
    })

    it('activates maintenance mode, invalidates cache, and revalidates root layout', async () => {
      const startedAt = new Date('2026-12-06T20:00:00.000Z')
      mockTxMaintenanceFindUnique.mockResolvedValueOnce(null)
      mockTxUserFindUnique.mockResolvedValueOnce({ name: 'Nathan', iracingName: 'Nathan P' })
      mockTxMaintenanceUpsert.mockResolvedValueOnce({
        id: 'singleton',
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
        activatedAt: startedAt,
        expectedDurationMinutes: 30,
        message: 'Running backup',
      })

      const result = await activateMaintenanceMode({
        expectedDurationMinutes: '30',
        message: '  Running backup  ',
      })

      expect(result).toEqual({
        success: true,
        state: {
          enabled: true,
          activatedByUserId: 'admin-1',
          activatedByName: 'Nathan',
          activatedAt: '2026-12-06T20:00:00.000Z',
          expectedDurationMinutes: 30,
          message: 'Running backup',
        },
      })
      expect(mockInvalidateMaintenanceCache).toHaveBeenCalledTimes(1)
      expect(mockRevalidatePath).toHaveBeenCalledWith('/', 'layout')
    })
  })

  describe('updateMaintenanceMode', () => {
    it('blocks another admin from updating an active maintenance window', async () => {
      mockTxMaintenanceFindUnique.mockResolvedValueOnce({
        enabled: true,
        activatedByUserId: 'admin-2',
        activatedByName: 'Steven',
      })

      const result = await updateMaintenanceMode({ expectedDurationMinutes: 60 })
      expect(result.success).toBe(false)
      expect(result.error).toContain('Steven')
      expect(mockTxMaintenanceUpdate).not.toHaveBeenCalled()
    })

    it('allows the activating admin to update expected duration and message', async () => {
      mockTxMaintenanceFindUnique.mockResolvedValueOnce({
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
      })
      mockTxMaintenanceUpdate.mockResolvedValueOnce({
        id: 'singleton',
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
        activatedAt: new Date('2026-12-06T20:00:00.000Z'),
        expectedDurationMinutes: 60,
        message: 'Backup running slightly long',
      })

      const result = await updateMaintenanceMode({
        expectedDurationMinutes: 60,
        message: 'Backup running slightly long',
      })

      expect(result.success).toBe(true)
      expect(result.state?.expectedDurationMinutes).toBe(60)
      expect(mockInvalidateMaintenanceCache).toHaveBeenCalledTimes(1)
      expect(mockRevalidatePath).toHaveBeenCalledWith('/', 'layout')
    })
  })

  describe('deactivateMaintenanceMode', () => {
    it('forbids another admin from disabling maintenance mode', async () => {
      mockTxMaintenanceFindUnique.mockResolvedValueOnce({
        enabled: true,
        activatedByUserId: 'admin-2',
        activatedByName: 'Steven',
        activatedAt: new Date('2026-12-06T20:00:00.000Z'),
      })

      const result = await deactivateMaintenanceMode()
      expect(result.success).toBe(false)
      expect(result.error).toContain('Steven')
      expect(mockTxMaintenanceUpdate).not.toHaveBeenCalled()
    })

    it('allows the activating admin to disable maintenance mode cleanly', async () => {
      mockTxMaintenanceFindUnique.mockResolvedValueOnce({
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
        activatedAt: new Date('2026-12-06T20:00:00.000Z'),
      })
      mockTxMaintenanceUpdate.mockResolvedValueOnce({})

      const result = await deactivateMaintenanceMode()
      expect(result).toEqual({
        success: true,
        state: {
          enabled: false,
          activatedByUserId: null,
          activatedByName: null,
          activatedAt: null,
          expectedDurationMinutes: null,
          message: null,
        },
      })
      expect(mockInvalidateMaintenanceCache).toHaveBeenCalledTimes(1)
      expect(mockRevalidatePath).toHaveBeenCalledWith('/', 'layout')
    })
  })
})
