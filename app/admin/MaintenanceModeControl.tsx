'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, Wrench, X } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import {
  activateMaintenanceMode,
  deactivateMaintenanceMode,
  updateMaintenanceMode,
} from './maintenanceActions'
import {
  formatElapsedDuration,
  formatExpectedDuration,
  getExpectedEndTime,
  isOverExpectedDuration,
  MAINTENANCE_DURATION_PRESETS,
  MAX_EXPECTED_DURATION_MINUTES,
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  type MaintenanceState,
} from '@/lib/maintenance-utils'
import styles from './MaintenanceModeControl.module.css'

interface MaintenanceModeControlProps {
  initialState: MaintenanceState
  initialNowMs?: number
}

const START_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const END_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
}

export default function MaintenanceModeControl({
  initialState,
  initialNowMs,
}: MaintenanceModeControlProps) {
  const router = useRouter()
  const [state, setState] = useState<MaintenanceState>(initialState)
  const [durationInput, setDurationInput] = useState<string>(
    initialState.expectedDurationMinutes ? String(initialState.expectedDurationMinutes) : ''
  )
  const [messageInput, setMessageInput] = useState<string>(initialState.message ?? '')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [nowMs, setNowMs] = useState<number>(() => initialNowMs ?? Date.now())
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    if (!state.enabled || !state.activatedAt) return
    const interval = setInterval(() => setNowMs(Date.now()), 15_000)
    return () => clearInterval(interval)
  }, [state.enabled, state.activatedAt])

  useEffect(() => {
    if (!confirmOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) {
        setConfirmOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmOpen, isPending])

  const parsedDuration = durationInput.trim() === '' ? null : Number(durationInput.trim())
  const durationPreview =
    parsedDuration !== null && Number.isInteger(parsedDuration) && parsedDuration > 0
      ? formatExpectedDuration(parsedDuration)
      : null

  const elapsedLabel =
    state.enabled && state.activatedAt ? formatElapsedDuration(state.activatedAt, nowMs) : null
  const activeExpectedLabel = state.expectedDurationMinutes
    ? formatExpectedDuration(state.expectedDurationMinutes)
    : null
  const activeExpectedEnd =
    state.enabled && state.activatedAt && state.expectedDurationMinutes
      ? getExpectedEndTime(state.activatedAt, state.expectedDurationMinutes)
      : null
  const isOverdue =
    state.enabled && state.activatedAt && state.expectedDurationMinutes
      ? isOverExpectedDuration(state.activatedAt, state.expectedDurationMinutes, nowMs)
      : false

  const handleActivateConfirmed = () => {
    setFeedback(null)
    startTransition(async () => {
      const result = await activateMaintenanceMode({
        expectedDurationMinutes: durationInput.trim() === '' ? null : durationInput.trim(),
        message: messageInput,
      })

      if (!result.success) {
        setConfirmOpen(false)
        setFeedback({
          type: 'error',
          text: result.error || 'Failed to activate maintenance mode.',
        })
        return
      }

      setConfirmOpen(false)
      if (result.state) {
        setState(result.state)
      }
      setFeedback({
        type: 'success',
        text: 'Maintenance mode is now active. Only you can access the site until you disable it.',
      })
      router.refresh()
    })
  }

  const handleUpdate = () => {
    setFeedback(null)
    startTransition(async () => {
      const result = await updateMaintenanceMode({
        expectedDurationMinutes: durationInput.trim() === '' ? null : durationInput.trim(),
        message: messageInput,
      })

      if (!result.success) {
        setFeedback({
          type: 'error',
          text: result.error || 'Failed to update maintenance details.',
        })
        return
      }

      if (result.state) {
        setState(result.state)
      }
      setFeedback({
        type: 'success',
        text: 'Maintenance details updated.',
      })
      router.refresh()
    })
  }

  const handleDeactivate = () => {
    setFeedback(null)
    startTransition(async () => {
      const result = await deactivateMaintenanceMode()

      if (!result.success) {
        setFeedback({
          type: 'error',
          text: result.error || 'Failed to disable maintenance mode.',
        })
        return
      }

      if (result.state) {
        setState(result.state)
      }
      setDurationInput('')
      setMessageInput('')
      setFeedback({
        type: 'success',
        text: 'Maintenance mode disabled. Normal access has been restored for all users.',
      })
      router.refresh()
    })
  }

  return (
    <div className={styles.wrapper} data-testid="maintenance-control">
      <div className={styles.statusRow}>
        <span
          className={`${styles.statusBadge} ${state.enabled ? styles.statusActive : styles.statusInactive}`}
        >
          {state.enabled ? (
            <>
              <ShieldAlert size={14} aria-hidden="true" />
              Active
            </>
          ) : (
            <>
              <CheckCircle2 size={14} aria-hidden="true" />
              Inactive (Normal Operation)
            </>
          )}
        </span>
      </div>

      {feedback && (
        <div
          className={feedback.type === 'success' ? styles.feedbackSuccess : styles.feedbackError}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      )}

      {state.enabled && (
        <div className={styles.activeSummary}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Activated By</span>
            <strong className={styles.summaryValue}>
              {state.activatedByName || 'An administrator'}
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Started At</span>
            <strong className={styles.summaryValue}>
              {state.activatedAt ? (
                <FormattedDate date={state.activatedAt} format={START_TIME_FORMAT} />
              ) : (
                'Just now'
              )}
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Elapsed Time</span>
            <strong className={styles.summaryValue}>
              <Clock size={14} aria-hidden="true" />
              {elapsedLabel || '< 1m'}
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Expected Duration</span>
            <strong className={styles.summaryValue}>
              {activeExpectedLabel ? (
                <>
                  ~{activeExpectedLabel}
                  {activeExpectedEnd && (
                    <span className={styles.summarySub}>
                      {isOverdue ? (
                        ' (past estimate)'
                      ) : (
                        <>
                          {' '}
                          (est. end{' '}
                          <FormattedDate date={activeExpectedEnd} format={END_TIME_FORMAT} />)
                        </>
                      )}
                    </span>
                  )}
                </>
              ) : (
                'Not specified'
              )}
            </strong>
          </div>
        </div>
      )}

      <div className={styles.formGrid}>
        <div className={styles.fieldGroup}>
          <label className={styles.label} htmlFor="maintenance-duration">
            Expected Duration (optional)
          </label>
          <div className={styles.presetRow}>
            {MAINTENANCE_DURATION_PRESETS.map((preset) => {
              const isSelected = durationInput.trim() === String(preset.minutes)
              return (
                <button
                  key={preset.minutes}
                  type="button"
                  className={`${styles.presetButton} ${isSelected ? styles.presetSelected : ''}`}
                  onClick={() => setDurationInput(String(preset.minutes))}
                  disabled={isPending}
                >
                  {preset.label}
                </button>
              )
            })}
            <button
              type="button"
              className={`${styles.presetButton} ${durationInput.trim() === '' ? styles.presetSelected : ''}`}
              onClick={() => setDurationInput('')}
              disabled={isPending}
            >
              Unspecified
            </button>
          </div>
          <div className={styles.customDurationRow}>
            <input
              id="maintenance-duration"
              type="number"
              min={1}
              max={MAX_EXPECTED_DURATION_MINUTES}
              step={1}
              value={durationInput}
              onChange={(e) => setDurationInput(e.target.value)}
              placeholder="Custom minutes (e.g. 45)"
              className={styles.numberInput}
              disabled={isPending}
            />
            <span className={styles.inputHint}>
              {durationPreview ? `Shown as ~${durationPreview}` : 'Leave blank if unknown'}
            </span>
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.label} htmlFor="maintenance-message">
            Status Message (optional)
          </label>
          <textarea
            id="maintenance-message"
            rows={2}
            maxLength={MAX_MAINTENANCE_MESSAGE_LENGTH}
            value={messageInput}
            onChange={(e) => setMessageInput(e.target.value)}
            placeholder="e.g., Taking a database backup and deploying v1.8.0"
            className={styles.textarea}
            disabled={isPending}
          />
          <span className={styles.inputHint}>
            {messageInput.length}/{MAX_MAINTENANCE_MESSAGE_LENGTH} characters
          </span>
        </div>
      </div>

      <div className={styles.actionsRow}>
        {state.enabled ? (
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleUpdate}
              disabled={isPending}
            >
              {isPending ? 'Saving...' : 'Update Details'}
            </button>
            <button
              type="button"
              className={styles.disableButton}
              onClick={handleDeactivate}
              disabled={isPending}
            >
              {isPending ? 'Disabling...' : 'Disable Maintenance Mode'}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={styles.activateButton}
            onClick={() => {
              const rawDuration = durationInput.trim() === '' ? null : durationInput.trim()
              const parsed = rawDuration === null ? null : Number(rawDuration)
              if (
                parsed !== null &&
                (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_EXPECTED_DURATION_MINUTES)
              ) {
                setFeedback({
                  type: 'error',
                  text: `Expected duration must be a whole number between 1 and ${MAX_EXPECTED_DURATION_MINUTES} minutes.`,
                })
                return
              }
              setFeedback(null)
              setConfirmOpen(true)
            }}
            disabled={isPending}
          >
            <Wrench size={16} aria-hidden="true" />
            <span>Activate Maintenance Mode</span>
          </button>
        )}
      </div>

      {confirmOpen && (
        <div
          className={styles.modalOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-maintenance-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) {
              setConfirmOpen(false)
            }
          }}
        >
          <div className={styles.modalCard}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleRow}>
                <AlertTriangle size={20} className={styles.warnIcon} aria-hidden="true" />
                <h3 id="confirm-maintenance-title" className={styles.modalTitle}>
                  Activate Maintenance Mode?
                </h3>
              </div>
              <button
                type="button"
                className={styles.closeButton}
                onClick={() => setConfirmOpen(false)}
                disabled={isPending}
                aria-label="Cancel"
              >
                <X size={18} />
              </button>
            </div>

            <div className={styles.modalBody}>
              <p>
                All other users — including <strong>other admins</strong> — will immediately see the
                maintenance screen and will be blocked from making changes.
              </p>
              <ul className={styles.impactList}>
                <li>Only your account will retain access to test changes.</li>
                <li>Scheduled cron syncs and Discord notifications will pause automatically.</li>
                <li>
                  Expected duration:{' '}
                  <strong>{durationPreview ? `~${durationPreview}` : 'Not specified'}</strong>
                </li>
                {messageInput.trim() && (
                  <li>
                    Note: <strong>{messageInput.trim()}</strong>
                  </li>
                )}
              </ul>
            </div>

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setConfirmOpen(false)}
                disabled={isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.activateButton}
                onClick={handleActivateConfirmed}
                disabled={isPending}
              >
                {isPending ? 'Activating...' : 'Confirm & Activate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
