import { describe, expect, it } from 'vitest'
import { getIracingSeasonInfo } from '@/lib/season-utils'
import {
  computeEventHorizonCutoff,
  DEFAULT_EVENT_HORIZON_DAYS,
  MAX_EVENT_HORIZON_DAYS,
  parseEventHorizonParam,
  resolveEventHorizonAnchor,
} from './event-horizon'

describe('lib/event-horizon', () => {
  describe('parseEventHorizonParam', () => {
    it('defaults to 30 days when missing, blank, non-numeric, zero, or negative', () => {
      for (const raw of [undefined, null, '', '   ', 'abc', '0', '-30', '45.5', '30days']) {
        expect(parseEventHorizonParam(raw)).toEqual({
          mode: 'days',
          days: DEFAULT_EVENT_HORIZON_DAYS,
        })
      }
    })

    it('accepts "all" case-insensitively with whitespace', () => {
      expect(parseEventHorizonParam('all')).toEqual({ mode: 'all' })
      expect(parseEventHorizonParam('  ALL  ')).toEqual({ mode: 'all' })
    })

    it('clamps numeric day horizons to [30, 365]', () => {
      expect(parseEventHorizonParam('14')).toEqual({ mode: 'days', days: 30 })
      expect(parseEventHorizonParam('60')).toEqual({ mode: 'days', days: 60 })
      expect(parseEventHorizonParam('90')).toEqual({ mode: 'days', days: 90 })
      expect(parseEventHorizonParam('999')).toEqual({ mode: 'days', days: MAX_EVENT_HORIZON_DAYS })
      expect(parseEventHorizonParam('9'.repeat(400))).toEqual({
        mode: 'days',
        days: MAX_EVENT_HORIZON_DAYS,
      })
    })
  })

  describe('computeEventHorizonCutoff', () => {
    it('snaps the horizon cutoff to the end of the iRacing week containing anchor + days', () => {
      const anchor = new Date('2026-12-15T12:00:00Z')
      const rawPlus30 = new Date(anchor.getTime() + 30 * 24 * 60 * 60 * 1000)
      const expectedWeekEnd = getIracingSeasonInfo(rawPlus30).weekEnd

      const cutoff = computeEventHorizonCutoff(anchor, 30)
      expect(cutoff.getTime()).toBe(expectedWeekEnd.getTime())
      expect(cutoff.getTime()).toBeGreaterThanOrEqual(rawPlus30.getTime())
    })

    it('clamps below-minimum, above-maximum, and non-finite day counts safely', () => {
      const anchor = new Date('2026-12-15T12:00:00Z')
      expect(computeEventHorizonCutoff(anchor, 5).getTime()).toBe(
        computeEventHorizonCutoff(anchor, DEFAULT_EVENT_HORIZON_DAYS).getTime()
      )
      expect(computeEventHorizonCutoff(anchor, Number.NaN).getTime()).toBe(
        computeEventHorizonCutoff(anchor, DEFAULT_EVENT_HORIZON_DAYS).getTime()
      )
      expect(computeEventHorizonCutoff(anchor, 9999).getTime()).toBe(
        computeEventHorizonCutoff(anchor, MAX_EVENT_HORIZON_DAYS).getTime()
      )
    })
  })

  describe('resolveEventHorizonAnchor', () => {
    it('uses fromDate only when valid and strictly after now', () => {
      const now = new Date('2026-12-15T12:00:00Z')
      const pastFrom = new Date('2026-12-01T00:00:00Z')
      const futureFrom = new Date('2027-02-01T00:00:00Z')

      expect(resolveEventHorizonAnchor(now, undefined)).toBe(now)
      expect(resolveEventHorizonAnchor(now, new Date('invalid'))).toBe(now)
      expect(resolveEventHorizonAnchor(now, pastFrom)).toBe(now)
      expect(resolveEventHorizonAnchor(now, futureFrom)).toBe(futureFrom)
    })
  })
})
