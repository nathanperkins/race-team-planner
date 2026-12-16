import { getIracingSeasonInfo } from '@/lib/season-utils'

export const DEFAULT_EVENT_HORIZON_DAYS = 30
export const EVENT_HORIZON_STEP_DAYS = 30
export const MAX_EVENT_HORIZON_DAYS = 365

const DAY_MS = 24 * 60 * 60 * 1000

export type EventHorizonSelection =
  | {
      mode: 'days'
      days: number
    }
  | {
      mode: 'all'
    }

export interface EventHorizonState {
  mode: 'days' | 'all' | 'custom'
  days: number | null
  nextDays: number | null
  nextChunkCount: number
  hiddenEventCount: number
  isExpanded: boolean
}

/**
 * Parses the `?days=` query parameter on `/events`, accepting `'all'` or positive
 * integer day counts clamped between `[DEFAULT_EVENT_HORIZON_DAYS, MAX_EVENT_HORIZON_DAYS]`.
 */
export function parseEventHorizonParam(value?: string | null): EventHorizonSelection {
  if (typeof value !== 'string') {
    return { mode: 'days', days: DEFAULT_EVENT_HORIZON_DAYS }
  }
  const trimmed = value.trim().toLowerCase()
  if (trimmed === 'all') {
    return { mode: 'all' }
  }
  if (!/^\d+$/.test(trimmed)) {
    return { mode: 'days', days: DEFAULT_EVENT_HORIZON_DAYS }
  }
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed)) {
    return { mode: 'days', days: MAX_EVENT_HORIZON_DAYS }
  }
  if (parsed <= 0) {
    return { mode: 'days', days: DEFAULT_EVENT_HORIZON_DAYS }
  }
  return {
    mode: 'days',
    days: Math.min(MAX_EVENT_HORIZON_DAYS, Math.max(DEFAULT_EVENT_HORIZON_DAYS, parsed)),
  }
}

/**
 * Computes the inclusive cutoff timestamp for `days` ahead of `anchorDate`,
 * snapped to the end of that iRacing race week so weekly tiles never split mid-week.
 */
export function computeEventHorizonCutoff(anchorDate: Date, days: number): Date {
  const finiteDays = Number.isFinite(days) ? days : DEFAULT_EVENT_HORIZON_DAYS
  const safeDays = Math.min(
    MAX_EVENT_HORIZON_DAYS,
    Math.max(DEFAULT_EVENT_HORIZON_DAYS, Math.trunc(finiteDays))
  )
  const rawCutoff = new Date(anchorDate.getTime() + safeDays * DAY_MS)
  return getIracingSeasonInfo(rawCutoff).weekEnd
}

/**
 * Anchors the horizon window at `fromDate` when the viewer selected a future start date,
 * otherwise anchors at `now`.
 */
export function resolveEventHorizonAnchor(now: Date, fromDate?: Date): Date {
  return fromDate && !Number.isNaN(fromDate.getTime()) && fromDate > now ? fromDate : now
}
