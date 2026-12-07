import { describe, expect, it } from 'vitest'
import { UserRole } from '@/lib/generated/prisma/enums'
import {
  formatElapsedDuration,
  formatExpectedDuration,
  getExpectedEndTime,
  INACTIVE_MAINTENANCE_STATE,
  isMaintenanceBlockingUser,
  isOverExpectedDuration,
  MAX_EXPECTED_DURATION_MINUTES,
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  validateExpectedDurationMinutes,
  validateMaintenanceMessage,
  type MaintenanceState,
} from './maintenance-utils'

describe('maintenance-utils', () => {
  const activeState: MaintenanceState = {
    enabled: true,
    activatedByUserId: 'admin-1',
    activatedByName: 'Nathan',
    activatedAt: '2026-12-06T20:00:00.000Z',
    expectedDurationMinutes: 30,
    message: 'Taking a backup and deploying v1.8.0',
  }

  describe('isMaintenanceBlockingUser', () => {
    it('never blocks when maintenance mode is inactive', () => {
      expect(isMaintenanceBlockingUser(INACTIVE_MAINTENANCE_STATE, null, null)).toBe(false)
      expect(isMaintenanceBlockingUser(INACTIVE_MAINTENANCE_STATE, 'user-1', UserRole.USER)).toBe(
        false
      )
    })

    it('allows only the specific activating admin when maintenance mode is active', () => {
      expect(isMaintenanceBlockingUser(activeState, 'admin-1', UserRole.ADMIN)).toBe(false)
      // When role is omitted, matching activator ID is allowed
      expect(isMaintenanceBlockingUser(activeState, 'admin-1')).toBe(false)
    })

    it('blocks other admins, regular users, demoted activators, and unauthenticated visitors', () => {
      expect(isMaintenanceBlockingUser(activeState, 'admin-2', UserRole.ADMIN)).toBe(true)
      expect(isMaintenanceBlockingUser(activeState, 'user-1', UserRole.USER)).toBe(true)
      expect(isMaintenanceBlockingUser(activeState, 'admin-1', UserRole.USER)).toBe(true)
      expect(isMaintenanceBlockingUser(activeState, null, null)).toBe(true)
      expect(isMaintenanceBlockingUser(activeState, undefined, undefined)).toBe(true)
    })

    it('blocks everyone if enabled state has no activatedByUserId', () => {
      const orphanedState: MaintenanceState = { ...activeState, activatedByUserId: null }
      expect(isMaintenanceBlockingUser(orphanedState, 'admin-1', UserRole.ADMIN)).toBe(true)
    })
  })

  describe('formatElapsedDuration', () => {
    const start = '2026-12-06T20:00:00.000Z'
    const startMs = Date.parse(start)

    it('formats sub-minute, minute, hour, and day durations cleanly', () => {
      expect(formatElapsedDuration(start, startMs)).toBe('< 1m')
      expect(formatElapsedDuration(start, startMs + 59_000)).toBe('< 1m')
      expect(formatElapsedDuration(start, startMs + 60_000)).toBe('1m')
      expect(formatElapsedDuration(start, startMs + 14 * 60_000)).toBe('14m')
      expect(formatElapsedDuration(start, startMs + 60 * 60_000)).toBe('1h')
      expect(formatElapsedDuration(start, startMs + 75 * 60_000)).toBe('1h 15m')
      expect(formatElapsedDuration(start, startMs + 24 * 60 * 60_000)).toBe('1d')
      expect(formatElapsedDuration(start, startMs + 27 * 60 * 60_000)).toBe('1d 3h')
    })

    it('handles negative clock skew and invalid timestamps gracefully', () => {
      expect(formatElapsedDuration(start, startMs - 30_000)).toBe('< 1m')
      expect(formatElapsedDuration('not-a-date', startMs)).toBe('< 1m')
    })
  })

  describe('formatExpectedDuration', () => {
    it('formats minutes, exact hours, and mixed durations', () => {
      expect(formatExpectedDuration(15)).toBe('15 min')
      expect(formatExpectedDuration(45)).toBe('45 min')
      expect(formatExpectedDuration(60)).toBe('1 hour')
      expect(formatExpectedDuration(90)).toBe('1h 30m')
      expect(formatExpectedDuration(120)).toBe('2 hours')
      expect(formatExpectedDuration(0)).toBe('')
      expect(formatExpectedDuration(-10)).toBe('')
    })
  })

  describe('getExpectedEndTime and isOverExpectedDuration', () => {
    const start = '2026-12-06T20:00:00.000Z'
    const startMs = Date.parse(start)

    it('computes expected end timestamp accurately', () => {
      expect(getExpectedEndTime(start, 30)?.toISOString()).toBe('2026-12-06T20:30:00.000Z')
      expect(getExpectedEndTime('invalid', 30)).toBeNull()
      expect(getExpectedEndTime(start, 0)).toBeNull()
    })

    it('detects when elapsed time exceeds expected duration', () => {
      expect(isOverExpectedDuration(start, 30, startMs + 29 * 60_000)).toBe(false)
      expect(isOverExpectedDuration(start, 30, startMs + 30 * 60_000)).toBe(false)
      expect(isOverExpectedDuration(start, 30, startMs + 30 * 60_000 + 1)).toBe(true)
    })
  })

  describe('validateExpectedDurationMinutes', () => {
    it('accepts empty values as null and valid integers within bounds', () => {
      expect(validateExpectedDurationMinutes(null)).toEqual({ ok: true, value: null })
      expect(validateExpectedDurationMinutes(undefined)).toEqual({ ok: true, value: null })
      expect(validateExpectedDurationMinutes('')).toEqual({ ok: true, value: null })
      expect(validateExpectedDurationMinutes(1)).toEqual({ ok: true, value: 1 })
      expect(validateExpectedDurationMinutes('45')).toEqual({ ok: true, value: 45 })
      expect(validateExpectedDurationMinutes(MAX_EXPECTED_DURATION_MINUTES)).toEqual({
        ok: true,
        value: MAX_EXPECTED_DURATION_MINUTES,
      })
    })

    it('rejects non-integers, zero/negative values, and durations over 24 hours', () => {
      expect(validateExpectedDurationMinutes(0).ok).toBe(false)
      expect(validateExpectedDurationMinutes(-15).ok).toBe(false)
      expect(validateExpectedDurationMinutes(12.5).ok).toBe(false)
      expect(validateExpectedDurationMinutes('abc').ok).toBe(false)
      expect(validateExpectedDurationMinutes(MAX_EXPECTED_DURATION_MINUTES + 1).ok).toBe(false)
    })
  })

  describe('validateMaintenanceMessage', () => {
    it('trims valid messages and normalizes blanks to null', () => {
      expect(validateMaintenanceMessage(null)).toEqual({ ok: true, value: null })
      expect(validateMaintenanceMessage('   ')).toEqual({ ok: true, value: null })
      expect(validateMaintenanceMessage('  Upgrading DB  ')).toEqual({
        ok: true,
        value: 'Upgrading DB',
      })
    })

    it('rejects non-strings and messages exceeding the maximum length', () => {
      expect(validateMaintenanceMessage(123).ok).toBe(false)
      expect(validateMaintenanceMessage('x'.repeat(MAX_MAINTENANCE_MESSAGE_LENGTH + 1)).ok).toBe(
        false
      )
    })
  })
})
