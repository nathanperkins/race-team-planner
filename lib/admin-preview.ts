'use client'

import { useCallback, useSyncExternalStore } from 'react'
import {
  DEFAULT_DENTISTRY_THRESHOLDS,
  validateDentistryThresholds,
  type DentistryThresholds,
  type ValidateDentistryThresholdsResult,
} from './trophy-utils'

export {
  DEFAULT_DENTISTRY_THRESHOLDS,
  validateDentistryThresholds,
  type DentistryThresholds,
  type ValidateDentistryThresholdsResult,
}

export const ADMIN_PREVIEW_STORAGE_KEY = 'rtp_admin_feature_previews_v1'
export const ADMIN_PREVIEW_CHANGE_EVENT = 'rtp-admin-preview-change'

export interface AdminPreviewSettings {
  showHallOfFameAndTrophyRoom: boolean
  showDentistryAwards: boolean
  dentistryThresholds: DentistryThresholds
}

export const DISABLED_ADMIN_PREVIEW_SETTINGS: AdminPreviewSettings = Object.freeze({
  showHallOfFameAndTrophyRoom: false,
  showDentistryAwards: false,
  dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
})

export const DEFAULT_ADMIN_PREVIEW_SETTINGS: AdminPreviewSettings = Object.freeze({
  showHallOfFameAndTrophyRoom: true,
  showDentistryAwards: true,
  dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
})

let cachedRaw: string | null | undefined
let cachedSnapshot: AdminPreviewSettings = DEFAULT_ADMIN_PREVIEW_SETTINGS

/**
 * Parses a raw `localStorage` JSON string into validated `AdminPreviewSettings`,
 * falling back to admin defaults (`true` for preview toggles, `1/3/5` for Dentistry cutoffs)
 * for missing, malformed, or out-of-range fields while faithfully honoring explicit `false` values.
 */
export function parseAdminPreviewSettings(raw: string | null | undefined): AdminPreviewSettings {
  if (!raw || typeof raw !== 'string') {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  const record = parsed as Record<string, unknown>
  const showHallOfFameAndTrophyRoom =
    typeof record.showHallOfFameAndTrophyRoom === 'boolean'
      ? record.showHallOfFameAndTrophyRoom
      : DEFAULT_ADMIN_PREVIEW_SETTINGS.showHallOfFameAndTrophyRoom
  const showDentistryAwards =
    typeof record.showDentistryAwards === 'boolean'
      ? record.showDentistryAwards
      : DEFAULT_ADMIN_PREVIEW_SETTINGS.showDentistryAwards

  const rawThresholds =
    record.dentistryThresholds &&
    typeof record.dentistryThresholds === 'object' &&
    !Array.isArray(record.dentistryThresholds)
      ? (record.dentistryThresholds as Partial<DentistryThresholds>)
      : null

  const thresholdResult = validateDentistryThresholds(rawThresholds)
  const dentistryThresholds = thresholdResult.valid
    ? thresholdResult.thresholds
    : DEFAULT_DENTISTRY_THRESHOLDS

  const hasDefaultThresholds =
    dentistryThresholds.gold === DEFAULT_DENTISTRY_THRESHOLDS.gold &&
    dentistryThresholds.silver === DEFAULT_DENTISTRY_THRESHOLDS.silver &&
    dentistryThresholds.bronze === DEFAULT_DENTISTRY_THRESHOLDS.bronze

  if (
    showHallOfFameAndTrophyRoom === DEFAULT_ADMIN_PREVIEW_SETTINGS.showHallOfFameAndTrophyRoom &&
    showDentistryAwards === DEFAULT_ADMIN_PREVIEW_SETTINGS.showDentistryAwards &&
    hasDefaultThresholds
  ) {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  if (!showHallOfFameAndTrophyRoom && !showDentistryAwards && hasDefaultThresholds) {
    return DISABLED_ADMIN_PREVIEW_SETTINGS
  }

  return Object.freeze({
    showHallOfFameAndTrophyRoom,
    showDentistryAwards,
    dentistryThresholds: Object.freeze({ ...dentistryThresholds }),
  })
}

/**
 * Reads browser-local admin preview settings safely (SSR-safe and storage-error-safe).
 */
export function readAdminPreviewSettings(): AdminPreviewSettings {
  if (typeof window === 'undefined') {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(ADMIN_PREVIEW_STORAGE_KEY)
  } catch {
    return DEFAULT_ADMIN_PREVIEW_SETTINGS
  }

  if (raw === cachedRaw) {
    return cachedSnapshot
  }

  cachedRaw = raw
  cachedSnapshot = parseAdminPreviewSettings(raw)
  return cachedSnapshot
}

/**
 * Persists browser-local admin preview settings and notifies mounted components in this tab.
 */
export function writeAdminPreviewSettings(next: AdminPreviewSettings): void {
  if (typeof window === 'undefined') {
    return
  }

  const validated = validateDentistryThresholds(next.dentistryThresholds)
  const normalized: AdminPreviewSettings = {
    showHallOfFameAndTrophyRoom: Boolean(next.showHallOfFameAndTrophyRoom),
    showDentistryAwards: Boolean(next.showDentistryAwards),
    dentistryThresholds: validated.valid ? validated.thresholds : DEFAULT_DENTISTRY_THRESHOLDS,
  }

  const serialized = JSON.stringify(normalized)
  try {
    window.localStorage.setItem(ADMIN_PREVIEW_STORAGE_KEY, serialized)
  } catch {
    // Ignore private-mode / quota errors gracefully
  }

  cachedRaw = serialized
  cachedSnapshot = parseAdminPreviewSettings(serialized)
  window.dispatchEvent(new CustomEvent(ADMIN_PREVIEW_CHANGE_EVENT))
}

function getDisabledSnapshot(): AdminPreviewSettings {
  return DISABLED_ADMIN_PREVIEW_SETTINGS
}

function getDefaultAdminSnapshot(): AdminPreviewSettings {
  return DEFAULT_ADMIN_PREVIEW_SETTINGS
}

function noopSubscribe(): () => void {
  return () => {}
}

function subscribeAdminPreview(callback: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === ADMIN_PREVIEW_STORAGE_KEY) {
      callback()
    }
  }

  const handleCustomChange = () => {
    callback()
  }

  window.addEventListener('storage', handleStorage)
  window.addEventListener(ADMIN_PREVIEW_CHANGE_EVENT, handleCustomChange)

  return () => {
    window.removeEventListener('storage', handleStorage)
    window.removeEventListener(ADMIN_PREVIEW_CHANGE_EVENT, handleCustomChange)
  }
}

export interface UseAdminPreviewSettingsResult {
  settings: AdminPreviewSettings
  setShowHallOfFameAndTrophyRoom: (enabled: boolean) => void
  setShowDentistryAwards: (enabled: boolean) => void
  setDentistryThresholds: (thresholds: DentistryThresholds) => ValidateDentistryThresholdsResult
  resetDentistryThresholds: () => void
}

/**
 * React hook for browser-local v1.8 admin feature preview toggles.
 *
 * - When `isAdmin` is `false`, ALWAYS returns `DISABLED_ADMIN_PREVIEW_SETTINGS` (all disabled)
 *   for both client and SSR snapshots and never reads or writes `localStorage`.
 * - When `isAdmin` is `true`, defaults to `DEFAULT_ADMIN_PREVIEW_SETTINGS` (both previews enabled)
 *   until the admin explicitly toggles a preview off in `localStorage`.
 */
export function useAdminPreviewSettings(isAdmin: boolean): UseAdminPreviewSettingsResult {
  const settings = useSyncExternalStore(
    isAdmin ? subscribeAdminPreview : noopSubscribe,
    isAdmin ? readAdminPreviewSettings : getDisabledSnapshot,
    isAdmin ? getDefaultAdminSnapshot : getDisabledSnapshot
  )

  const setShowHallOfFameAndTrophyRoom = useCallback(
    (enabled: boolean) => {
      if (!isAdmin) return
      const current = readAdminPreviewSettings()
      writeAdminPreviewSettings({
        ...current,
        showHallOfFameAndTrophyRoom: enabled,
      })
    },
    [isAdmin]
  )

  const setShowDentistryAwards = useCallback(
    (enabled: boolean) => {
      if (!isAdmin) return
      const current = readAdminPreviewSettings()
      writeAdminPreviewSettings({
        ...current,
        showDentistryAwards: enabled,
      })
    },
    [isAdmin]
  )

  const setDentistryThresholds = useCallback(
    (thresholds: DentistryThresholds): ValidateDentistryThresholdsResult => {
      if (!isAdmin) {
        return { valid: false, error: 'Admin access required.' }
      }
      const validation = validateDentistryThresholds(thresholds)
      if (!validation.valid) {
        return validation
      }
      const current = readAdminPreviewSettings()
      writeAdminPreviewSettings({
        ...current,
        dentistryThresholds: validation.thresholds,
      })
      return validation
    },
    [isAdmin]
  )

  const resetDentistryThresholds = useCallback(() => {
    if (!isAdmin) return
    const current = readAdminPreviewSettings()
    writeAdminPreviewSettings({
      ...current,
      dentistryThresholds: DEFAULT_DENTISTRY_THRESHOLDS,
    })
  }, [isAdmin])

  return {
    settings,
    setShowHallOfFameAndTrophyRoom,
    setShowDentistryAwards,
    setDentistryThresholds,
    resetDentistryThresholds,
  }
}
