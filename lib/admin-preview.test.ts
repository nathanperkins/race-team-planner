// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_PREVIEW_STORAGE_KEY,
  DEFAULT_ADMIN_PREVIEW_SETTINGS,
  DEFAULT_DENTISTRY_THRESHOLDS,
  parseAdminPreviewSettings,
  readAdminPreviewSettings,
  useAdminPreviewSettings,
  validateDentistryThresholds,
  writeAdminPreviewSettings,
} from './admin-preview'

describe('lib/admin-preview', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  describe('parseAdminPreviewSettings', () => {
    it('returns defaults for null, empty, malformed JSON, or non-object values', () => {
      expect(parseAdminPreviewSettings(null)).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('')).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('{not-json')).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('[]')).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(parseAdminPreviewSettings('"hello"')).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
    })

    it('parses valid booleans and thresholds, ignoring non-boolean flags and invalid thresholds', () => {
      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showHallOfFameAndTrophyRoom: true,
            showDentistryAwards: true,
            dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
          })
        )
      ).toEqual({
        showHallOfFameAndTrophyRoom: true,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 0.75, silver: 2.5, bronze: 4.5 },
      })

      expect(
        parseAdminPreviewSettings(
          JSON.stringify({
            showHallOfFameAndTrophyRoom: 'true', // not boolean -> false
            showDentistryAwards: true,
            dentistryThresholds: { gold: 5, silver: 3, bronze: 1 }, // invalid -> defaults
          })
        )
      ).toEqual({
        showHallOfFameAndTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
      })
    })
  })

  describe('validateDentistryThresholds re-export', () => {
    it('enforces 0 < gold < silver < bronze <= 100', () => {
      expect(validateDentistryThresholds({ gold: 1, silver: 3, bronze: 5 }).valid).toBe(true)
      expect(validateDentistryThresholds({ gold: 0, silver: 3, bronze: 5 }).valid).toBe(false)
      expect(validateDentistryThresholds({ gold: 3, silver: 3, bronze: 5 }).valid).toBe(false)
      expect(validateDentistryThresholds({ gold: 1, silver: 3, bronze: 101 }).valid).toBe(false)
    })
  })

  describe('useAdminPreviewSettings', () => {
    it('returns defaults and never reads or writes localStorage when isAdmin is false', () => {
      window.localStorage.setItem(
        ADMIN_PREVIEW_STORAGE_KEY,
        JSON.stringify({
          showHallOfFameAndTrophyRoom: true,
          showDentistryAwards: true,
          dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
        })
      )

      const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

      const { result } = renderHook(() => useAdminPreviewSettings(false))

      expect(result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(getItemSpy).not.toHaveBeenCalled()

      act(() => {
        result.current.setShowHallOfFameAndTrophyRoom(true)
        result.current.setShowDentistryAwards(true)
        const validation = result.current.setDentistryThresholds({ gold: 2, silver: 4, bronze: 6 })
        expect(validation.valid).toBe(false)
        result.current.resetDentistryThresholds()
      })

      expect(setItemSpy).not.toHaveBeenCalled()
      expect(result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
    })

    it('reads, persists, validates, resets, and syncs across mounted admin hooks', () => {
      const hookA = renderHook(() => useAdminPreviewSettings(true))
      const hookB = renderHook(() => useAdminPreviewSettings(true))

      expect(hookA.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)
      expect(hookB.result.current.settings).toEqual(DEFAULT_ADMIN_PREVIEW_SETTINGS)

      act(() => {
        hookA.result.current.setShowHallOfFameAndTrophyRoom(true)
      })
      expect(hookA.result.current.settings.showHallOfFameAndTrophyRoom).toBe(true)
      expect(hookB.result.current.settings.showHallOfFameAndTrophyRoom).toBe(true)

      act(() => {
        hookB.result.current.setShowDentistryAwards(true)
      })
      expect(hookA.result.current.settings.showDentistryAwards).toBe(true)

      act(() => {
        const bad = hookA.result.current.setDentistryThresholds({ gold: 4, silver: 3, bronze: 5 })
        expect(bad.valid).toBe(false)
      })
      // Last valid thresholds remain unchanged
      expect(hookA.result.current.settings.dentistryThresholds).toEqual({
        gold: 1,
        silver: 3,
        bronze: 5,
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
        gold: 1,
        silver: 3,
        bronze: 5,
      })
    })

    it('syncs across tabs via window storage events', () => {
      const { result } = renderHook(() => useAdminPreviewSettings(true))
      expect(result.current.settings.showDentistryAwards).toBe(false)

      act(() => {
        window.localStorage.setItem(
          ADMIN_PREVIEW_STORAGE_KEY,
          JSON.stringify({
            showHallOfFameAndTrophyRoom: false,
            showDentistryAwards: true,
            dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
          })
        )
        window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_PREVIEW_STORAGE_KEY }))
      })

      expect(result.current.settings.showDentistryAwards).toBe(true)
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
          showHallOfFameAndTrophyRoom: true,
          showDentistryAwards: true,
          dentistryThresholds: { gold: 1, silver: 3, bronze: 5 },
        })
      ).not.toThrow()
    })
  })
})
