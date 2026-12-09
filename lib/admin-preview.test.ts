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
    'data-trophy-room': String(settings.showTrophyRoom),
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
    it('enables both previews by default for admins and disables both for non-admins', () => {
      expect(DEFAULT_ADMIN_PREVIEW_SETTINGS).toEqual({
        showTrophyRoom: true,
        showDentistryAwards: true,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })
      expect(DISABLED_ADMIN_PREVIEW_SETTINGS).toEqual({
        showTrophyRoom: false,
        showDentistryAwards: false,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })
    })
  })

  describe('parseAdminPreviewSettings', () => {
    it('returns admin defaults (both true) for null, empty, malformed JSON, or non-object values', () => {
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
            showTrophyRoom: false,
            showDentistryAwards: false,
            dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
          })
        )
      ).toBe(DISABLED_ADMIN_PREVIEW_SETTINGS)

      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showTrophyRoom: false,
            showDentistryAwards: true,
            dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
          })
        )
      ).toEqual({
        showTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
      })
    })

    it('migrates legacy v1.8 showHallOfFameAndTrophyRoom flag when showTrophyRoom is absent, preferring explicit showTrophyRoom', () => {
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showHallOfFameAndTrophyRoom: false,
            showDentistryAwards: true,
          })
        )
      ).toEqual({
        showTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })

      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showHallOfFameAndTrophyRoom: false,
            showTrophyRoom: true,
            showDentistryAwards: true,
          })
        )
      ).toBe(DEFAULT_ADMIN_PREVIEW_SETTINGS)
    })

    it('falls back to true for missing or non-boolean flags and to default cutoffs for invalid thresholds', () => {
      // Partial payload with only thresholds saved -> both booleans default to true
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            dentistryThresholds: { gold: 1.5, silver: 3.5, bronze: 6 },
          })
        )
      ).toEqual({
        showTrophyRoom: true,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 1.5, silver: 3.5, bronze: 6 },
      })

      // Partial payload with one explicit false -> other flag still defaults to true
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showTrophyRoom: false,
          })
        )
      ).toEqual({
        showTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })

      // Corrupt non-boolean flag & invalid thresholds -> fallback to true + default thresholds
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showTrophyRoom: 'false', // not boolean -> defaults to true
            showHallOfFameAndTrophyRoom: 'false', // not boolean -> defaults to true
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

      // Now populate localStorage with true flags and verify non-admin STILL gets all false
      window.localStorage.setItem(
        ADMIN_PREVIEW_STORAGE_KEY,
        JSON.stringify({
          showTrophyRoom: true,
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
        result.current.setShowTrophyRoom(true)
        result.current.setShowDentistryAwards(true)
        const validation = result.current.setDentistryThresholds({ gold: 2, silver: 4, bronze: 6 })
        expect(validation.valid).toBe(false)
        result.current.resetDentistryThresholds()
      })

      expect(setItemSpy).not.toHaveBeenCalled()
      expect(result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
    })

    it('defaults to both previews enabled for admins, supports toggling off/on with persistence, validates/resets thresholds, and syncs across hooks', () => {
      const hookA = renderHook(() => useAdminPreviewSettings(true))
      const hookB = renderHook(() => useAdminPreviewSettings(true))

      expect(hookA.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(hookB.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(hookA.result.current.settings.showTrophyRoom).toBe(true)
      expect(hookA.result.current.settings.showDentistryAwards).toBe(true)

      // Toggle Trophy Room OFF and verify sync + persistence
      act(() => {
        hookA.result.current.setShowTrophyRoom(false)
      })
      expect(hookA.result.current.settings.showTrophyRoom).toBe(false)
      expect(hookB.result.current.settings.showTrophyRoom).toBe(false)
      expect(hookA.result.current.settings.showDentistryAwards).toBe(true)
      expect(readAdminPreviewSettings().showTrophyRoom).toBe(false)

      // Toggle Dentistry Awards OFF and verify sync + persistence
      act(() => {
        hookB.result.current.setShowDentistryAwards(false)
      })
      expect(hookA.result.current.settings).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)
      expect(readAdminPreviewSettings()).toEqual(DISABLED_ADMIN_PREVIEW_SETTINGS)

      // Toggle back ON
      act(() => {
        hookA.result.current.setShowTrophyRoom(true)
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

    it('returns matching SSR server snapshots (true/true for admins, false/false for non-admins)', () => {
      const adminHtml = renderToString(createElement(PreviewProbe, { isAdmin: true }))
      expect(adminHtml).toContain('data-trophy-room="true"')
      expect(adminHtml).toContain('data-dentistry="true"')
      expect(adminHtml).toContain('data-gold="2"')

      const nonAdminHtml = renderToString(createElement(PreviewProbe, { isAdmin: false }))
      expect(nonAdminHtml).toContain('data-trophy-room="false"')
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
            showTrophyRoom: false,
            showDentistryAwards: false,
            dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
          })
        )
        window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_PREVIEW_STORAGE_KEY }))
      })

      expect(result.current.settings.showTrophyRoom).toBe(false)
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
          showTrophyRoom: false,
          showDentistryAwards: false,
          dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
        })
      ).not.toThrow()
    })
  })
})
