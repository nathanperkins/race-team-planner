// @vitest-environment jsdom
import { createElement } from 'react'
import { act, renderHook } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_PREVIEW_STORAGE_KEY,
  DEFAULT_ADMIN_PREVIEW_SETTINGS,
  DEFAULT_DENTISTRY_THRESHOLDS,
  DISABLED_ADMIN_PREVIEW_SETTINGS,
  parseAdminPreviewSettings,
  readAdminPreviewSettings,
  useAdminPreviewSettings,
  validateDentistryThresholds,
  writeAdminPreviewSettings,
} from './admin-preview'

function PreviewProbe({ isAdmin }: { isAdmin: boolean }) {
  const { settings } = useAdminPreviewSettings(isAdmin)
  return createElement('div', {
    'data-dentistry': String(settings.showDentistryAwards),
    'data-gold': String(settings.dentistryThresholds.gold),
  })
}

describe('lib/admin-preview', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  describe('default constants', () => {
    it('enables Dentistry preview by default for admins and disables it for non-admins', () => {
      expect(DEFAULT_ADMIN_PREVIEW_SETTINGS).toEqual({
        showDentistryAwards: true,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })
      expect(DISABLED_ADMIN_PREVIEW_SETTINGS).toEqual({
        showDentistryAwards: false,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })
    })
  })

  describe('parseAdminPreviewSettings', () => {
    it('returns admin defaults (true) for null, empty, malformed JSON, or non-object values', () => {
      expect(parseAdminPreviewSettings(null)).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('')).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('{not-json')).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('[]')).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('"hello"')).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
    })

    it('faithfully preserves explicit false booleans and custom thresholds', () => {
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showDentistryAwards: false,
            dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
          })
        )
      ).toBe(DISABLED_ADMIN_PREVIEW_SETTINGS)

      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showDentistryAwards: true,
            dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
          })
        )
      ).toEqual({
        showDentistryAwards: true,
        dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
      })
    })

    it('falls back to true for missing or non-boolean flags and to default cutoffs for invalid thresholds', () => {
      // Partial payload with only thresholds saved -> showDentistryAwards defaults to true
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            dentistryThresholds: { gold: 1.5, silver: 3.5, bronze: 6 },
          })
        )
      ).toEqual({
        showDentistryAwards: true,
        dentistryThresholds: { gold: 1.5, silver: 3.5, bronze: 6 },
      })

      // Corrupt non-boolean flag & invalid thresholds -> fallback to true + default thresholds
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showDentistryAwards: null, // not boolean -> defaults to true
            dentistryThresholds: { gold: 5, silver: 3, bronze: 1 }, // invalid -> defaults
          })
        )
      ).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
    })
  })

  describe('validateDentistryThresholds re-export', () => {
    it('enforces 0 < gold < silver < bronze <= 100', () => {
      expect(validateDentistryThresholds({ gold: 2, silver: 3, bronze: 4 }).valid).toBe(true)
      expect(validateDentistryThresholds({ gold: 0, silver: 3, bronze: 4 }).valid).toBe(false)
      expect(validateDentistryThresholds({ gold: 3, silver: 3, bronze: 4 }).valid).toBe(false)
      expect(validateDentistryThresholds({ gold: 2, silver: 3, bronze: 101 }).valid).toBe(false)
    })
  })

  describe('useAdminPreviewSettings', () => {
    it('always returns disabled settings and never reads or writes localStorage when isAdmin is false (empty or populated storage)', () => {
      // First verify with completely empty localStorage
      const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

      const emptyHook = renderHook(() => useAdminPreviewSettings(false))
      expect(emptyHook.result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
      expect(getItemSpy).not.toHaveBeenCalled()
      emptyHook.unmount()

      // Now populate localStorage with true flags and verify non-admin STILL gets false
      window.localStorage.setItem(
        ADMIN_PREVIEW_STORAGE_KEY,
        JSON.stringify({
          showDentistryAwards: true,
          dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
        })
      )
      getItemSpy.mockClear()
      setItemSpy.mockClear()

      const { result } = renderHook(() => useAdminPreviewSettings(false))

      expect(result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
      expect(getItemSpy).not.toHaveBeenCalled()

      act(() => {
        result.current.setShowDentistryAwards(true)
        const validation = result.current.setDentistryThresholds({ gold: 2, silver: 4, bronze: 6 })
        expect(validation.valid).toBe(false)
        result.current.resetDentistryThresholds()
      })

      expect(setItemSpy).not.toHaveBeenCalled()
      expect(result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
    })

    it('defaults to Dentistry preview enabled for admins, supports toggling off/on with persistence, validates/resets thresholds, and syncs across hooks', () => {
      const hookA = renderHook(() => useAdminPreviewSettings(true))
      const hookB = renderHook(() => useAdminPreviewSettings(true))

      expect(hookA.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(hookB.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(hookA.result.current.settings.showDentistryAwards).toBe(true)

      // Toggle Dentistry Awards OFF and verify sync + persistence
      act(() => {
        hookB.result.current.setShowDentistryAwards(false)
      })
      expect(hookA.result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
      expect(hookB.result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
      expect(readAdminPreviewSettings()).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)

      // Toggle back ON
      act(() => {
        hookB.result.current.setShowDentistryAwards(true)
      })
      expect(hookA.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)

      // Threshold validation rejects invalid ordering and preserves last valid
      act(() => {
        const bad = hookA.result.current.setDentistryThresholds({ gold: 4, silver: 3, bronze: 5 })
        expect(bad.valid).toBe(false)
      })
      expect(hookA.result.current.settings.dentistryThresholds).toEqual({
        gold: 2,
        silver: 3,
        bronze: 4,
      })

      act(() => {
        const ok = hookA.result.current.setDentistryThresholds({
          gold: 1.5,
          silver: 3.5,
          bronze: 6,
        })
        expect(ok).toEqual({ valid: true, thresholds: { gold: 1.5, silver: 3.5, bronze: 6 } })
      })
      expect(hookB.result.current.settings.dentistryThresholds).toEqual({
        gold: 1.5,
        silver: 3.5,
        bronze: 6,
      })

      act(() => {
        hookB.result.current.resetDentistryThresholds()
      })
      expect(hookA.result.current.settings.dentistryThresholds).toEqual({
        gold: 2,
        silver: 3,
        bronze: 4,
      })
    })

    it('returns matching SSR server snapshots (true for admins, false for non-admins)', () => {
      const adminHtml = renderToString(createElement(PreviewProbe, { isAdmin: true }))
      expect(adminHtml).toContain('data-dentistry="true"')
      expect(adminHtml).toContain('data-gold="2"')

      const nonAdminHtml = renderToString(createElement(PreviewProbe, { isAdmin: false }))
      expect(nonAdminHtml).toContain('data-dentistry="false"')
      expect(nonAdminHtml).toContain('data-gold="2"')
    })

    it('syncs across tabs via window storage events', () => {
      const { result } = renderHook(() => useAdminPreviewSettings(true))
      expect(result.current.settings.showDentistryAwards).toBe(true)

      act(() => {
        window.localStorage.setItem(
          ADMIN_PREVIEW_STORAGE_KEY,
          JSON.stringify({
            showDentistryAwards: false,
            dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
          })
        )
        window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_PREVIEW_STORAGE_KEY }))
      })

      expect(result.current.settings.showDentistryAwards).toBe(false)
      expect(result.current.settings.dentistryThresholds).toEqual({ gold: 2, silver: 4, bronze: 6 })
    })

    it('degrades gracefully when localStorage throws', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })

      expect(readAdminPreviewSettings()).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(() =>
        writeAdminPreviewSettings({
          showDentistryAwards: false,
          dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
        })
      ).not.toThrow()
    })
  })
})
