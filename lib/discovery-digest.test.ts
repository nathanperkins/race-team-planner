import { describe, expect, it } from 'vitest'
import type { NewEventsDigestConfig } from './config'
import {
  DAILY_DIGEST_CATCHUP_WINDOW_MS,
  shouldFlushDiscoveryDigest,
  WEEKLY_DIGEST_CATCHUP_WINDOW_MS,
} from './discovery-digest'

const DAILY_PT_CONFIG: NewEventsDigestConfig = {
  cadence: 'daily',
  hour: 16,
  dayOfWeek: 1,
  timeZone: 'America/Los_Angeles',
}

const WEEKLY_PT_CONFIG: NewEventsDigestConfig = {
  cadence: 'weekly',
  hour: 16,
  dayOfWeek: 1,
  timeZone: 'America/Los_Angeles',
}

describe('shouldFlushDiscoveryDigest', () => {
  describe('daily cadence in PST (UTC-8)', () => {
    it('flushes at 00:00:15 UTC (16:00:15 PST) when nothing has been sent in the current window', () => {
      const decision = shouldFlushDiscoveryDigest(
        new Date('2026-12-16T00:00:15Z'),
        null,
        DAILY_PT_CONFIG
      )

      expect(decision.shouldFlush).toBe(true)
      expect(decision.inDispatchWindow).toBe(true)
      expect(decision.alreadySentThisWindow).toBe(false)
      expect(decision.currentWindowStart.toISOString()).toBe('2026-12-16T00:00:00.000Z')
    })

    it('retries at 04:00:15 UTC (20:00:15 PST) if primary run missed/failed, but skips if already sent', () => {
      const retryTime = new Date('2026-12-16T04:00:15Z')

      const missed = shouldFlushDiscoveryDigest(retryTime, null, DAILY_PT_CONFIG)
      expect(missed.shouldFlush).toBe(true)
      expect(missed.inDispatchWindow).toBe(true)

      const yesterdaySent = shouldFlushDiscoveryDigest(
        retryTime,
        new Date('2026-12-15T00:00:15Z'),
        DAILY_PT_CONFIG
      )
      expect(yesterdaySent.shouldFlush).toBe(true)
      expect(yesterdaySent.alreadySentThisWindow).toBe(false)

      const alreadySent = shouldFlushDiscoveryDigest(
        retryTime,
        new Date('2026-12-16T00:00:15Z'),
        DAILY_PT_CONFIG
      )
      expect(alreadySent.shouldFlush).toBe(false)
      expect(alreadySent.alreadySentThisWindow).toBe(true)
    })

    it('stays closed across morning and midday cron slots (08:00, 12:00, 16:00, 20:00 UTC)', () => {
      for (const hour of ['08', '12', '16', '20']) {
        const decision = shouldFlushDiscoveryDigest(
          new Date(`2026-12-16T${hour}:00:15Z`),
          null,
          DAILY_PT_CONFIG
        )
        expect(decision.inDispatchWindow).toBe(false)
        expect(decision.shouldFlush).toBe(false)
      }
    })
  })

  describe('daily cadence in PDT (UTC-7) and DST transitions', () => {
    it('aligns 16:00 PDT to 23:00 UTC and permits 00:00 and 04:00 UTC runs while closing before 08:00 UTC', () => {
      const firstRun = shouldFlushDiscoveryDigest(
        new Date('2026-07-15T00:00:15Z'),
        null,
        DAILY_PT_CONFIG
      )
      expect(firstRun.shouldFlush).toBe(true)
      expect(firstRun.currentWindowStart.toISOString()).toBe('2026-07-14T23:00:00.000Z')

      const catchupRun = shouldFlushDiscoveryDigest(
        new Date('2026-07-15T04:00:15Z'),
        new Date('2026-07-14T23:00:15Z'),
        DAILY_PT_CONFIG
      )
      expect(catchupRun.shouldFlush).toBe(false)
      expect(catchupRun.alreadySentThisWindow).toBe(true)

      const closedMorning = shouldFlushDiscoveryDigest(
        new Date('2026-07-15T08:00:15Z'),
        null,
        DAILY_PT_CONFIG
      )
      expect(closedMorning.inDispatchWindow).toBe(false)
      expect(closedMorning.shouldFlush).toBe(false)
    })

    it('handles spring-forward, fall-back 16:00 PT, and repeated 1 AM fall-back hour without double-sending', () => {
      // Spring forward in US Pacific: 2026-03-08 (23h day -> 16:00 PDT is 23:00Z)
      const springForward = shouldFlushDiscoveryDigest(
        new Date('2026-03-09T00:00:15Z'),
        null,
        DAILY_PT_CONFIG
      )
      expect(springForward.shouldFlush).toBe(true)
      expect(springForward.currentWindowStart.toISOString()).toBe('2026-03-08T23:00:00.000Z')

      // Skipped 2 AM hour on spring-forward day still yields valid Date
      const skippedHour = shouldFlushDiscoveryDigest(new Date('2026-03-08T10:30:00Z'), null, {
        ...DAILY_PT_CONFIG,
        hour: 2,
      })
      expect(Number.isNaN(skippedHour.currentWindowStart.getTime())).toBe(false)

      // Fall back in US Pacific: 2026-11-01 (25h day -> 16:00 PST is 00:00Z Nov 2)
      const fallBack = shouldFlushDiscoveryDigest(
        new Date('2026-11-02T00:00:15Z'),
        null,
        DAILY_PT_CONFIG
      )
      expect(fallBack.shouldFlush).toBe(true)
      expect(fallBack.currentWindowStart.toISOString()).toBe('2026-11-02T00:00:00.000Z')

      // Repeated 1 AM fall-back hour (01:05 PDT = 08:05Z -> 01:05 PST = 09:05Z)
      const fallBack1AmFirst = shouldFlushDiscoveryDigest(new Date('2026-11-01T08:05:00Z'), null, {
        ...DAILY_PT_CONFIG,
        hour: 1,
      })
      expect(fallBack1AmFirst.shouldFlush).toBe(true)

      const fallBack1AmRepeated = shouldFlushDiscoveryDigest(
        new Date('2026-11-01T09:05:00Z'),
        new Date('2026-11-01T08:05:00Z'),
        { ...DAILY_PT_CONFIG, hour: 1 }
      )
      expect(fallBack1AmRepeated.shouldFlush).toBe(false)
      expect(fallBack1AmRepeated.alreadySentThisWindow).toBe(true)
    })
  })

  describe('weekly cadence and exact boundaries', () => {
    it('flushes inside Monday 16:00 PT + 24h retry window, rolls back pre-target Monday to prior week, and defers Wed-Sun', () => {
      // Monday Dec 14, 2026 at 15:59:59 PST -> rolls back to prior Monday Dec 7 (16:00 PST = Dec 8 00:00Z)
      const preTargetMonday = shouldFlushDiscoveryDigest(
        new Date('2026-12-14T23:59:59.999Z'),
        null,
        WEEKLY_PT_CONFIG
      )
      expect(preTargetMonday.inDispatchWindow).toBe(false)
      expect(preTargetMonday.shouldFlush).toBe(false)
      expect(preTargetMonday.currentWindowStart.toISOString()).toBe('2026-12-08T00:00:00.000Z')

      // Monday Dec 14, 2026 at 16:05 PST = 2026-12-15T00:05:00Z
      const mondayRun = shouldFlushDiscoveryDigest(
        new Date('2026-12-15T00:05:00Z'),
        null,
        WEEKLY_PT_CONFIG
      )
      expect(mondayRun.shouldFlush).toBe(true)
      expect(mondayRun.currentWindowStart.toISOString()).toBe('2026-12-15T00:00:00.000Z')

      // Tuesday morning retry (16h elapsed < 24h)
      const tuesdayRetry = shouldFlushDiscoveryDigest(
        new Date('2026-12-15T16:00:00Z'),
        null,
        WEEKLY_PT_CONFIG
      )
      expect(tuesdayRetry.shouldFlush).toBe(true)

      const tuesdayAlreadySent = shouldFlushDiscoveryDigest(
        new Date('2026-12-15T16:00:00Z'),
        new Date('2026-12-15T00:05:00Z'),
        WEEKLY_PT_CONFIG
      )
      expect(tuesdayAlreadySent.shouldFlush).toBe(false)
      expect(tuesdayAlreadySent.alreadySentThisWindow).toBe(true)

      // Exact weekly catchup boundary: elapsedMs === WEEKLY_DIGEST_CATCHUP_WINDOW_MS (24h exclusive)
      const exactWeeklyEnd = shouldFlushDiscoveryDigest(
        new Date(new Date('2026-12-15T00:00:00.000Z').getTime() + WEEKLY_DIGEST_CATCHUP_WINDOW_MS),
        null,
        WEEKLY_PT_CONFIG
      )
      expect(exactWeeklyEnd.inDispatchWindow).toBe(false)
      expect(exactWeeklyEnd.shouldFlush).toBe(false)

      const thursdayClosed = shouldFlushDiscoveryDigest(
        new Date('2026-12-18T00:05:00Z'),
        null,
        WEEKLY_PT_CONFIG
      )
      expect(thursdayClosed.inDispatchWindow).toBe(false)
      expect(thursdayClosed.shouldFlush).toBe(false)
    })

    it('handles weekly cadence spanning DST transitions (Sunday spring-forward day)', () => {
      const sundayWeekly: NewEventsDigestConfig = {
        ...WEEKLY_PT_CONFIG,
        dayOfWeek: 0,
      }
      // Sunday 2026-03-08 16:00 PDT = 2026-03-08T23:00:00Z (spring-forward day)
      const dstSunday = shouldFlushDiscoveryDigest(
        new Date('2026-03-08T23:00:00.000Z'),
        null,
        sundayWeekly
      )
      expect(dstSunday.shouldFlush).toBe(true)
      expect(dstSunday.currentWindowStart.toISOString()).toBe('2026-03-08T23:00:00.000Z')
    })

    it('respects exact inclusive start and exclusive end equality boundaries for daily dispatch windows and dedup', () => {
      const windowStart = new Date('2026-12-16T00:00:00.000Z')

      // elapsedMs === 0 -> in window
      const exactStart = shouldFlushDiscoveryDigest(windowStart, null, DAILY_PT_CONFIG)
      expect(exactStart.shouldFlush).toBe(true)

      // lastNotifiedAt === windowStart - 1ms -> still allowed to flush in current window
      const sentBeforeStart = shouldFlushDiscoveryDigest(
        windowStart,
        new Date(windowStart.getTime() - 1),
        DAILY_PT_CONFIG
      )
      expect(sentBeforeStart.alreadySentThisWindow).toBe(false)
      expect(sentBeforeStart.shouldFlush).toBe(true)

      // lastNotifiedAt === windowStart -> already sent this window
      const sentAtExactStart = shouldFlushDiscoveryDigest(
        windowStart,
        new Date(windowStart.getTime()),
        DAILY_PT_CONFIG
      )
      expect(sentAtExactStart.alreadySentThisWindow).toBe(true)
      expect(sentAtExactStart.shouldFlush).toBe(false)

      // elapsedMs === DAILY_DIGEST_CATCHUP_WINDOW_MS -> exclusive boundary, closed
      const exactEnd = shouldFlushDiscoveryDigest(
        new Date(windowStart.getTime() + DAILY_DIGEST_CATCHUP_WINDOW_MS),
        null,
        DAILY_PT_CONFIG
      )
      expect(exactEnd.inDispatchWindow).toBe(false)
      expect(exactEnd.shouldFlush).toBe(false)
    })
  })

  describe('defensive fallbacks', () => {
    it('handles invalid Date inputs, invalid timezones, and out-of-range hour/dayOfWeek values', () => {
      const invalidNow = shouldFlushDiscoveryDigest(new Date('invalid'), null, DAILY_PT_CONFIG)
      expect(invalidNow.shouldFlush).toBe(false)

      const invalidTz = shouldFlushDiscoveryDigest(
        new Date('2026-12-16T00:05:00Z'),
        new Date('invalid'),
        { cadence: 'daily', hour: 99, dayOfWeek: 9, timeZone: 'Invalid/Timezone' }
      )
      expect(invalidTz.shouldFlush).toBe(true)
      expect(invalidTz.alreadySentThisWindow).toBe(false)
      expect(invalidTz.currentWindowStart.toISOString()).toBe('2026-12-16T00:00:00.000Z')
    })
  })
})
