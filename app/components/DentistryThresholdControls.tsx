'use client'

import { RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import {
  DEFAULT_DENTISTRY_THRESHOLDS,
  validateDentistryThresholds,
  type DentistryThresholds,
} from '@/lib/admin-preview'
import styles from './DentistryThresholdControls.module.css'

interface DentistryThresholdControlsProps {
  thresholds: DentistryThresholds
  onChange: (next: DentistryThresholds) => void
  onReset: () => void
  compact?: boolean
  statusSummary?: string
}

interface DraftState {
  baseKey: string
  gold: string
  silver: string
  bronze: string
  error: string | null
}

function getThresholdsKey(t: DentistryThresholds): string {
  return `${t.gold}|${t.silver}|${t.bronze}`
}

function parseNumericInput(raw: string): number {
  const trimmed = raw.trim()
  if (trimmed === '') return Number.NaN
  return Number(trimmed)
}

export default function DentistryThresholdControls({
  thresholds,
  onChange,
  onReset,
  compact = false,
  statusSummary,
}: DentistryThresholdControlsProps) {
  const idPrefix = useId()
  const [draft, setDraft] = useState<DraftState | null>(null)

  const baseKey = getThresholdsKey(thresholds)
  const activeDraft: DraftState =
    draft && draft.baseKey === baseKey
      ? draft
      : {
          baseKey,
          gold: String(thresholds.gold),
          silver: String(thresholds.silver),
          bronze: String(thresholds.bronze),
          error: null,
        }

  const isDefault =
    thresholds.gold === DEFAULT_DENTISTRY_THRESHOLDS.gold &&
    thresholds.silver === DEFAULT_DENTISTRY_THRESHOLDS.silver &&
    thresholds.bronze === DEFAULT_DENTISTRY_THRESHOLDS.bronze &&
    !activeDraft.error

  const handleFieldChange = (field: 'gold' | 'silver' | 'bronze', rawValue: string) => {
    const nextValues = {
      gold: field === 'gold' ? rawValue : activeDraft.gold,
      silver: field === 'silver' ? rawValue : activeDraft.silver,
      bronze: field === 'bronze' ? rawValue : activeDraft.bronze,
    }

    const parsed = {
      gold: parseNumericInput(nextValues.gold),
      silver: parseNumericInput(nextValues.silver),
      bronze: parseNumericInput(nextValues.bronze),
    }

    const validation = validateDentistryThresholds(parsed)
    if (validation.valid) {
      const nextKey = getThresholdsKey(validation.thresholds)
      setDraft({
        baseKey: nextKey,
        ...nextValues,
        error: null,
      })
      onChange(validation.thresholds)
    } else {
      setDraft({
        baseKey,
        ...nextValues,
        error: validation.error,
      })
    }
  }

  const handleReset = () => {
    setDraft(null)
    onReset()
  }

  return (
    <div className={`${styles.wrapper} ${compact ? styles.compact : ''}`}>
      <div className={styles.controlsRow}>
        <div className={styles.inputsGroup}>
          <label htmlFor={`${idPrefix}-gold`} className={`${styles.field} ${styles.fieldGold}`}>
            <span className={styles.tierLabel}>Gold &lt;</span>
            <input
              id={`${idPrefix}-gold`}
              type="number"
              step="0.25"
              min="0.1"
              max="100"
              inputMode="decimal"
              className={styles.input}
              value={activeDraft.gold}
              onChange={(e) => handleFieldChange('gold', e.target.value)}
              aria-label="Gold Dentistry cutoff (incidents per hour)"
            />
            <span className={styles.unit}>x/hr</span>
          </label>

          <label htmlFor={`${idPrefix}-silver`} className={`${styles.field} ${styles.fieldSilver}`}>
            <span className={styles.tierLabel}>Silver &lt;</span>
            <input
              id={`${idPrefix}-silver`}
              type="number"
              step="0.25"
              min="0.1"
              max="100"
              inputMode="decimal"
              className={styles.input}
              value={activeDraft.silver}
              onChange={(e) => handleFieldChange('silver', e.target.value)}
              aria-label="Silver Dentistry cutoff (incidents per hour)"
            />
            <span className={styles.unit}>x/hr</span>
          </label>

          <label htmlFor={`${idPrefix}-bronze`} className={`${styles.field} ${styles.fieldBronze}`}>
            <span className={styles.tierLabel}>Bronze &lt;</span>
            <input
              id={`${idPrefix}-bronze`}
              type="number"
              step="0.25"
              min="0.1"
              max="100"
              inputMode="decimal"
              className={styles.input}
              value={activeDraft.bronze}
              onChange={(e) => handleFieldChange('bronze', e.target.value)}
              aria-label="Bronze Dentistry cutoff (incidents per hour)"
            />
            <span className={styles.unit}>x/hr</span>
          </label>
        </div>

        <div className={styles.actionsGroup}>
          {statusSummary && <span className={styles.statusPill}>{statusSummary}</span>}
          <button
            type="button"
            className={styles.resetButton}
            onClick={handleReset}
            disabled={isDefault}
            title={`Reset Dentistry Award cutoffs to default (Gold < ${DEFAULT_DENTISTRY_THRESHOLDS.gold}x/hr, Silver < ${DEFAULT_DENTISTRY_THRESHOLDS.silver}x/hr, Bronze < ${DEFAULT_DENTISTRY_THRESHOLDS.bronze}x/hr)`}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>
              Reset ({DEFAULT_DENTISTRY_THRESHOLDS.gold}x / {DEFAULT_DENTISTRY_THRESHOLDS.silver}x /{' '}
              {DEFAULT_DENTISTRY_THRESHOLDS.bronze}x)
            </span>
          </button>
        </div>
      </div>

      {activeDraft.error && (
        <p className={styles.errorText} role="alert">
          {activeDraft.error} Keeping last valid cutoffs ({thresholds.gold}x / {thresholds.silver}x
          / {thresholds.bronze}x).
        </p>
      )}
    </div>
  )
}
