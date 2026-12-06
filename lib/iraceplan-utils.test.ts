import { describe, expect, it } from 'vitest'
import {
  isSafeIRacePlanUrl,
  MAX_IRACEPLAN_URL_LENGTH,
  toSafeDiscordMarkdownUrl,
  validateIRacePlanUrl,
} from './iraceplan-utils'

describe('lib/iraceplan-utils', () => {
  describe('validateIRacePlanUrl', () => {
    it('treats null, undefined, and blank strings as a valid clear operation', () => {
      expect(validateIRacePlanUrl(null)).toEqual({ valid: true, url: null })
      expect(validateIRacePlanUrl(undefined)).toEqual({ valid: true, url: null })
      expect(validateIRacePlanUrl('')).toEqual({ valid: true, url: null })
      expect(validateIRacePlanUrl('   \t\n  ')).toEqual({ valid: true, url: null })
    })

    it('accepts valid https://iraceplan.com and https://*.iraceplan.com URLs and trims/normalizes them', () => {
      expect(validateIRacePlanUrl('  https://iraceplan.com/plan/abc-123  ')).toEqual({
        valid: true,
        url: 'https://iraceplan.com/plan/abc-123',
      })
      expect(validateIRacePlanUrl('https://WWW.IRACEPLAN.COM/stints/42?team=alpha#top')).toEqual({
        valid: true,
        url: 'https://www.iraceplan.com/stints/42?team=alpha#top',
      })
      expect(validateIRacePlanUrl('https://app.iraceplan.com/events/daytona-24')).toEqual({
        valid: true,
        url: 'https://app.iraceplan.com/events/daytona-24',
      })
      expect(validateIRacePlanUrl('https://v2.app.iraceplan.com/share/xyz')).toEqual({
        valid: true,
        url: 'https://v2.app.iraceplan.com/share/xyz',
      })
    })

    it('rejects non-HTTPS schemes including http, javascript, data, and file', () => {
      for (const bad of [
        'http://iraceplan.com/plan/1',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'ftp://iraceplan.com/plan/1',
        'file:///etc/passwd',
        'iraceplan.com/plan/1',
      ]) {
        const res = validateIRacePlanUrl(bad)
        expect(res.valid).toBe(false)
      }
    })

    it('rejects non-iraceplan hosts, lookalike domains, embedded credentials, custom ports, and control chars', () => {
      for (const bad of [
        'https://evil.com/plan/1',
        'https://evil-iraceplan.com/plan/1',
        'https://iraceplan.com.evil.com/plan/1',
        'https://user:pass@iraceplan.com/plan/1',
        'https://iraceplan.com@evil.com/plan/1',
        'https://iraceplan.com:8443/plan/1',
        'https://127.0.0.1/plan/1',
        'https://..iraceplan.com/plan/1',
        'https://-bad.iraceplan.com/plan/1',
        'https://iraceplan.com/plan/1 with space',
        'https://iraceplan.com/plan/1\nline2',
      ]) {
        const res = validateIRacePlanUrl(bad)
        expect(res.valid).toBe(false)
      }
    })

    it('rejects URLs exceeding MAX_IRACEPLAN_URL_LENGTH', () => {
      const tooLong = `https://iraceplan.com/${'a'.repeat(MAX_IRACEPLAN_URL_LENGTH)}`
      const res = validateIRacePlanUrl(tooLong)
      expect(res.valid).toBe(false)
    })
  })

  describe('isSafeIRacePlanUrl', () => {
    it('returns true only for validated non-empty iRacePlan HTTPS URLs', () => {
      expect(isSafeIRacePlanUrl('https://iraceplan.com/plan/123')).toBe(true)
      expect(isSafeIRacePlanUrl('https://app.iraceplan.com/plan/123')).toBe(true)
      expect(isSafeIRacePlanUrl(null)).toBe(false)
      expect(isSafeIRacePlanUrl('')).toBe(false)
      expect(isSafeIRacePlanUrl('http://iraceplan.com/plan/123')).toBe(false)
      expect(isSafeIRacePlanUrl('javascript:alert(1)')).toBe(false)
      expect(isSafeIRacePlanUrl('https://example.com/plan/123')).toBe(false)
    })
  })

  describe('toSafeDiscordMarkdownUrl', () => {
    it('percent-encodes parentheses and angle brackets to prevent markdown link breakout', () => {
      expect(toSafeDiscordMarkdownUrl('https://iraceplan.com/plan/(a)<b)>')).toBe(
        'https://iraceplan.com/plan/%28a%29%3Cb%29%3E'
      )
    })
  })
})
