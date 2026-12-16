import {
  DEFAULT_NEW_EVENTS_DIGEST_DAY,
  DEFAULT_NEW_EVENTS_DIGEST_HOUR,
  type NewEventsDigestConfig,
} from '@/lib/config'
import { getDatePartsInTimeZone, resolveTimeZone, wallTimeToUtcDate } from '@/lib/timezone-utils'

export const DAILY_DIGEST_CATCHUP_WINDOW_MS = 8 * 60 * 60 * 1000
export const WEEKLY_DIGEST_CATCHUP_WINDOW_MS = 24 * 60 * 60 * 1000

export interface DiscoveryDigestDecision {
  shouldFlush: boolean
  currentWindowStart: Date
  inDispatchWindow: boolean
  alreadySentThisWindow: boolean
}

function shiftCalendarDay(
  year: number,
  month: number,
  day: number,
  deltaDays: number
): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

/**
 * Evaluates whether pending synced event discoveries should flush in a single scheduled
 * Discord digest at `now`, respecting configurable daily/weekly cadence, DST transitions,
 * a bounded catch-up window when an earlier cron run is missed or fails, and at-most-once
 * dispatch per window via `lastNotifiedAt`.
 */
export function shouldFlushDiscoveryDigest(
  now: Date,
  lastNotifiedAt: Date | null,
  config: NewEventsDigestConfig
): DiscoveryDigestDecision {
  if (Number.isNaN(now.getTime())) {
    return {
      shouldFlush: false,
      currentWindowStart: new Date(Number.NaN),
      inDispatchWindow: false,
      alreadySentThisWindow: false,
    }
  }

  const timeZone = resolveTimeZone(config.timeZone, 'America/Los_Angeles')
  const parts = getDatePartsInTimeZone(now, timeZone)
  const safeHour =
    Number.isInteger(config.hour) && config.hour >= 0 && config.hour <= 23
      ? config.hour
      : DEFAULT_NEW_EVENTS_DIGEST_HOUR
  const safeDayOfWeek =
    Number.isInteger(config.dayOfWeek) && config.dayOfWeek >= 0 && config.dayOfWeek <= 6
      ? config.dayOfWeek
      : DEFAULT_NEW_EVENTS_DIGEST_DAY

  let currentWindowStart: Date
  let catchupWindowMs: number

  if (config.cadence === 'weekly') {
    const localDow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
    const daysSinceTarget = (localDow - safeDayOfWeek + 7) % 7
    const candidateDay = shiftCalendarDay(parts.year, parts.month, parts.day, -daysSinceTarget)
    const candidateTarget = wallTimeToUtcDate(
      candidateDay.year,
      candidateDay.month,
      candidateDay.day,
      safeHour,
      0,
      0,
      0,
      timeZone
    )
    if (now.getTime() >= candidateTarget.getTime()) {
      currentWindowStart = candidateTarget
    } else {
      const prevDay = shiftCalendarDay(parts.year, parts.month, parts.day, -daysSinceTarget - 7)
      currentWindowStart = wallTimeToUtcDate(
        prevDay.year,
        prevDay.month,
        prevDay.day,
        safeHour,
        0,
        0,
        0,
        timeZone
      )
    }
    catchupWindowMs = WEEKLY_DIGEST_CATCHUP_WINDOW_MS
  } else {
    const todayTarget = wallTimeToUtcDate(
      parts.year,
      parts.month,
      parts.day,
      safeHour,
      0,
      0,
      0,
      timeZone
    )
    if (now.getTime() >= todayTarget.getTime()) {
      currentWindowStart = todayTarget
    } else {
      const prevDay = shiftCalendarDay(parts.year, parts.month, parts.day, -1)
      currentWindowStart = wallTimeToUtcDate(
        prevDay.year,
        prevDay.month,
        prevDay.day,
        safeHour,
        0,
        0,
        0,
        timeZone
      )
    }
    catchupWindowMs = DAILY_DIGEST_CATCHUP_WINDOW_MS
  }

  const elapsedMs = now.getTime() - currentWindowStart.getTime()
  const inDispatchWindow = elapsedMs >= 0 && elapsedMs < catchupWindowMs
  const alreadySentThisWindow =
    lastNotifiedAt !== null &&
    !Number.isNaN(lastNotifiedAt.getTime()) &&
    lastNotifiedAt.getTime() >= currentWindowStart.getTime()

  return {
    shouldFlush: inDispatchWindow && !alreadySentThisWindow,
    currentWindowStart,
    inDispatchWindow,
    alreadySentThisWindow,
  }
}
