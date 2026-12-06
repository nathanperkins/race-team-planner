import { UserRole } from '@/lib/generated/prisma/enums'

export interface MaintenanceState {
  enabled: boolean
  activatedByUserId: string | null
  activatedByName: string | null
  activatedAt: string | null
  expectedDurationMinutes: number | null
  message: string | null
}

export const INACTIVE_MAINTENANCE_STATE: MaintenanceState = {
  enabled: false,
  activatedByUserId: null,
  activatedByName: null,
  activatedAt: null,
  expectedDurationMinutes: null,
  message: null,
}

export const MAINTENANCE_DURATION_PRESETS = [
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: 120 },
] as const

export const MAX_EXPECTED_DURATION_MINUTES = 24 * 60 // 24 hours
export const MAX_MAINTENANCE_MESSAGE_LENGTH = 500

/**
 * Returns `true` when maintenance mode is active and the caller is NOT the
 * specific admin who activated it. Unauthenticated visitors, regular users,
 * and all other admins are blocked.
 */
export function isMaintenanceBlockingUser(
  state: MaintenanceState,
  userId?: string | null,
  role?: UserRole | string | null
): boolean {
  if (!state.enabled) {
    return false
  }

  if (!userId || !state.activatedByUserId || userId !== state.activatedByUserId) {
    return true
  }

  if (role !== undefined && role !== UserRole.ADMIN) {
    return true
  }

  return false
}

/**
 * Formats how long maintenance has been active (e.g., `< 1m`, `12m`, `1h 15m`, `1d 2h`).
 */
export function formatElapsedDuration(activatedAtIso: string, nowMs: number = Date.now()): string {
  const startedMs = Date.parse(activatedAtIso)
  if (Number.isNaN(startedMs)) {
    return '< 1m'
  }

  const diffMs = Math.max(0, nowMs - startedMs)
  const totalMinutes = Math.floor(diffMs / 60_000)

  if (totalMinutes < 1) {
    return '< 1m'
  }

  if (totalMinutes < 60) {
    return `${totalMinutes}m`
  }

  const totalHours = Math.floor(totalMinutes / 60)
  const remainingMinutes = totalMinutes % 60

  if (totalHours < 24) {
    return remainingMinutes > 0 ? `${totalHours}h ${remainingMinutes}m` : `${totalHours}h`
  }

  const days = Math.floor(totalHours / 24)
  const remainingHours = totalHours % 24
  return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`
}

/**
 * Formats an expected maintenance duration in minutes (e.g., `15 min`, `1 hour`, `1h 30m`, `2 hours`).
 */
export function formatExpectedDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return ''
  }

  const rounded = Math.round(minutes)
  if (rounded < 60) {
    return `${rounded} min`
  }

  const hours = Math.floor(rounded / 60)
  const remainingMinutes = rounded % 60

  if (remainingMinutes === 0) {
    return hours === 1 ? '1 hour' : `${hours} hours`
  }

  return `${hours}h ${remainingMinutes}m`
}

/**
 * Computes the expected completion timestamp from `activatedAt` + `expectedDurationMinutes`.
 */
export function getExpectedEndTime(
  activatedAtIso: string,
  expectedDurationMinutes: number
): Date | null {
  const startedMs = Date.parse(activatedAtIso)
  if (Number.isNaN(startedMs) || !Number.isFinite(expectedDurationMinutes)) {
    return null
  }
  if (expectedDurationMinutes <= 0) {
    return null
  }
  return new Date(startedMs + Math.round(expectedDurationMinutes) * 60_000)
}

/**
 * Returns `true` once `nowMs` has passed the expected maintenance completion time.
 */
export function isOverExpectedDuration(
  activatedAtIso: string,
  expectedDurationMinutes: number,
  nowMs: number = Date.now()
): boolean {
  const expectedEnd = getExpectedEndTime(activatedAtIso, expectedDurationMinutes)
  if (!expectedEnd) {
    return false
  }
  return nowMs > expectedEnd.getTime()
}

export function validateExpectedDurationMinutes(
  raw: unknown
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: null }
  }

  const parsed = typeof raw === 'string' ? Number(raw.trim()) : raw
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return { ok: false, error: 'Expected duration must be a whole number of minutes.' }
  }

  if (parsed < 1 || parsed > MAX_EXPECTED_DURATION_MINUTES) {
    return {
      ok: false,
      error: `Expected duration must be between 1 and ${MAX_EXPECTED_DURATION_MINUTES} minutes (24 hours).`,
    }
  }

  return { ok: true, value: parsed }
}

export function validateMaintenanceMessage(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null }
  }

  if (typeof raw !== 'string') {
    return { ok: false, error: 'Maintenance message must be text.' }
  }

  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { ok: true, value: null }
  }

  if (trimmed.length > MAX_MAINTENANCE_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Maintenance message must be ${MAX_MAINTENANCE_MESSAGE_LENGTH} characters or fewer.`,
    }
  }

  return { ok: true, value: trimmed }
}
