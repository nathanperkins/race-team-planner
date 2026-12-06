'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { updateProfile, validateCustomerId } from '@/app/actions/update-profile'
import { syncUserTeams } from '@/app/actions/sync-user-teams'
import { useSession } from 'next-auth/react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react'
import LoadingOverlay from '@/components/LoadingOverlay'
import { getOnboardingStatus, OnboardingStatus } from '@/lib/onboarding'
import {
  buildTeamInviteRequestMessage,
  formatCooldownDuration,
  IRACING_MY_TEAMS_URL,
  type TeamSummary,
} from '@/lib/team-onboarding-utils'
import styles from './profile.module.css'
import { createLogger } from '@/lib/logger'

const logger = createLogger('ProfileForm')

interface Props {
  userId: string
  initialCustomerId: string
  initialIracingName: string
}

interface OnboardingTeamsStepState {
  customerId: number
  iracingName?: string | null
  missingTeams: TeamSummary[]
}

export default function ProfileForm({ initialCustomerId, initialIracingName }: Props) {
  const { data: session, update } = useSession()
  const router = useRouter()
  const [customerId, setCustomerId] = useState(initialCustomerId)
  const [isPending, startTransition] = useTransition()
  const [isSyncingTeams, startSyncTransition] = useTransition()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [confirmationModal, setConfirmationModal] = useState<{
    customerId: number
    name: string
    formData: FormData
  } | null>(null)
  const [onboardingTeamsStep, setOnboardingTeamsStep] = useState<OnboardingTeamsStepState | null>(
    null
  )
  const [onboardingSyncFeedback, setOnboardingSyncFeedback] = useState<{
    type: 'success' | 'warning' | 'info' | 'error'
    text: string
  } | null>(null)
  const [copiedMessage, setCopiedMessage] = useState(false)

  // Determine if this is an onboarding flow (user doesn't have a customer ID yet)
  const isOnboarding = getOnboardingStatus(session) === OnboardingStatus.NO_CUSTOMER_ID

  const navigateToDashboard = () => {
    // Hard navigate to events - because the cookie is fresh,
    // the proxy.ts middleware will allow the request.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Intentional full navigation so proxy.ts sees the freshly updated session cookie
    window.location.href = '/events'
  }

  const performUpdate = (formData: FormData, confirmedIracingName?: string) => {
    startTransition(async () => {
      try {
        const result = await updateProfile(formData)
        if (result.success && result.data) {
          if (isOnboarding) {
            // Trigger POST /api/auth/session (trigger === 'update') so lib/auth.ts
            // reloads the newly saved onboarding fields from PostgreSQL into the cookie.
            await update({
              iracingCustomerId: result.data.iracingCustomerId,
              expectationsVersion: result.data.expectationsVersion,
            })

            const missingTeams = result.data.missingRequiredTeams ?? []
            if (result.data.iracingCustomerId && missingTeams.length > 0) {
              setOnboardingTeamsStep({
                customerId: result.data.iracingCustomerId,
                iracingName: confirmedIracingName || initialIracingName || null,
                missingTeams,
              })
              return
            }

            navigateToDashboard()
          } else {
            router.refresh()
            setMessage({ type: 'success', text: 'Profile updated successfully' })
          }
        } else if (result.success) {
          router.refresh()
          setMessage({ type: 'success', text: 'Profile updated successfully' })
        } else {
          setMessage({ type: 'error', text: result.error || 'Failed to update' })
        }
      } catch (err) {
        logger.error({ err }, 'Update profile error')
        setMessage({ type: 'error', text: 'An unexpected error occurred' })
      }
    })
  }

  const handleCopyOnboardingMessage = async () => {
    if (!onboardingTeamsStep || !navigator.clipboard) return
    try {
      const inviteMessage = buildTeamInviteRequestMessage({
        iracingCustomerId: onboardingTeamsStep.customerId,
        iracingName: onboardingTeamsStep.iracingName,
        missingTeams: onboardingTeamsStep.missingTeams,
      })
      await navigator.clipboard.writeText(inviteMessage)
      setCopiedMessage(true)
      setTimeout(() => setCopiedMessage(false), 2000)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const handleOnboardingSyncTeams = () => {
    setOnboardingSyncFeedback(null)
    startSyncTransition(async () => {
      try {
        const result = await syncUserTeams()
        if (!result.success) {
          setOnboardingSyncFeedback({ type: 'error', text: result.error })
          return
        }

        const remaining = result.overview.missingRequiredTeams
        setOnboardingTeamsStep((prev) => (prev ? { ...prev, missingTeams: remaining } : null))

        if (result.skippedCooldown) {
          const waitText = formatCooldownDuration(result.retryAfterSeconds)
          setOnboardingSyncFeedback({
            type: remaining.length === 0 ? 'success' : 'info',
            text:
              remaining.length === 0
                ? `You're on all required iRacing teams! (Next manual sync available in ${waitText}.)`
                : `Teams were synced recently — try again in ${waitText}.`,
          })
          return
        }

        if (remaining.length === 0) {
          setOnboardingSyncFeedback({
            type: 'success',
            text: "Synced! You're now a member of all required iRacing teams.",
          })
        } else {
          const missingNames = remaining.map((team) => team.name).join(', ')
          setOnboardingSyncFeedback({
            type: 'warning',
            text: `Synced — still missing ${missingNames}. Accept your pending invite under Teams → My Teams in iRacing and try again, or copy the Discord message above to ask an admin for an invite.`,
          })
        }
      } catch (err) {
        logger.error({ err }, 'Onboarding sync teams error')
        setOnboardingSyncFeedback({
          type: 'error',
          text: 'Could not sync teams right now. Please try again shortly.',
        })
      }
    })
  }

  const handleInitialSubmit = async (formData: FormData) => {
    setMessage(null)

    const customerIdStr = (formData.get('customerId') as string)?.trim() || null
    const newCustomerId = customerIdStr ? parseInt(customerIdStr, 10) : null

    // If ID hasn't changed, just submit directly
    if (customerIdStr === initialCustomerId) {
      performUpdate(formData)
      return
    }

    // If ID is cleared (set to empty/null), submit directly
    if (!newCustomerId) {
      performUpdate(formData)
      return
    }

    // If invalid number
    if (isNaN(newCustomerId)) {
      setMessage({ type: 'error', text: 'Invalid iRacing Customer ID.' })
      return
    }

    // ID changed and is valid number => Validate with API
    startTransition(async () => {
      try {
        const result = await validateCustomerId(newCustomerId)
        if (!result.success || !result.name) {
          setMessage({
            type: 'error',
            text: result.error || 'Could not validate customer ID',
          })
          return
        }

        setConfirmationModal({
          customerId: newCustomerId,
          name: result.name,
          formData,
        })
      } catch (err) {
        logger.error({ err }, 'Validation error')
        setMessage({ type: 'error', text: 'Failed to validate customer ID' })
      }
    })
  }

  const confirmUpdate = () => {
    if (confirmationModal) {
      performUpdate(confirmationModal.formData, confirmationModal.name)
      setConfirmationModal(null)
    }
  }

  if (onboardingTeamsStep) {
    const allJoined = onboardingTeamsStep.missingTeams.length === 0
    const onboardingInviteMessage = allJoined
      ? ''
      : buildTeamInviteRequestMessage({
          iracingCustomerId: onboardingTeamsStep.customerId,
          iracingName: onboardingTeamsStep.iracingName,
          missingTeams: onboardingTeamsStep.missingTeams,
        })
    return (
      <div
        className={`${styles.onboardingTeamsCard} ${allJoined ? styles.onboardingTeamsCardComplete : ''}`}
        role="region"
        aria-labelledby="onboarding-teams-title"
        data-testid="onboarding-teams-step"
      >
        <div className={styles.onboardingTeamsHeader}>
          {allJoined ? (
            <CheckCircle2 size={24} className={styles.teamsOkIcon} aria-hidden="true" />
          ) : (
            <AlertTriangle size={24} className={styles.teamsWarningIcon} aria-hidden="true" />
          )}
          <div>
            <h3
              id="onboarding-teams-title"
              className={`${styles.onboardingTeamsTitle} ${allJoined ? styles.onboardingTeamsTitleComplete : ''}`}
            >
              {allJoined
                ? "You're All Set on iRacing Teams!"
                : 'One Last Step: Join Our iRacing Teams'}
            </h3>
            <p className={styles.onboardingTeamsSubtitle}>
              {allJoined ? (
                <>
                  Your iRacing Customer ID is saved and you&apos;re confirmed on all required
                  iRacing teams.
                </>
              ) : (
                <>
                  Your iRacing Customer ID is saved, and admins have been notified in Discord to
                  send you an iRacing team invite for{' '}
                  <strong>{onboardingTeamsStep.missingTeams.map((t) => t.name).join(', ')}</strong>.
                  Check your pending invites on your iRacing <strong>My Teams</strong> page (or
                  under <strong>Teams &rarr; My Teams</strong> in the iRacing UI), accept{' '}
                  {onboardingTeamsStep.missingTeams.length === 1 ? 'it' : 'them'}, and click{' '}
                  <strong>Sync Teams</strong>.
                </>
              )}
            </p>
          </div>
        </div>

        {!allJoined && (
          <>
            <div className={styles.inviteActionRow}>
              <a
                href={IRACING_MY_TEAMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.iracingInvitesLink}
              >
                <span>Check iRacing Team Invites</span>
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </div>

            <p className={styles.onboardingTeamsSubtitle}>
              Haven&apos;t received an invite yet? Copy and paste the message below into Discord.
            </p>

            <div className={styles.inviteMessageBox}>
              <div className={styles.inviteMessageHeader}>
                <span className={styles.inviteMessageLabel}>Message to paste in Discord</span>
                <button
                  type="button"
                  onClick={handleCopyOnboardingMessage}
                  title="Copy this complete Discord message including your iRacing ID, missing team(s), and iRacing My Teams link"
                  className={styles.copyIdButton}
                >
                  {copiedMessage ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedMessage ? 'Copied Message!' : 'Copy Discord Message'}</span>
                </button>
              </div>
              <pre className={styles.inviteMessagePreview} data-testid="invite-message-preview">
                {onboardingInviteMessage}
              </pre>
            </div>

            <div className={styles.requiredTeamsList}>
              {onboardingTeamsStep.missingTeams.map((team) => (
                <div
                  key={team.id}
                  className={`${styles.requiredTeamRow} ${styles.requiredTeamMissing}`}
                >
                  <div className={styles.requiredTeamInfo}>
                    <AlertTriangle
                      size={17}
                      className={styles.teamsWarningIcon}
                      aria-hidden="true"
                    />
                    <span className={styles.requiredTeamName}>{team.name}</span>
                  </div>
                  <span className={styles.missingStatusBadge}>Not joined yet</span>
                </div>
              ))}
            </div>
          </>
        )}

        {onboardingSyncFeedback && (
          <div
            role="status"
            className={`${styles.syncFeedback} ${
              onboardingSyncFeedback.type === 'success'
                ? styles.syncFeedbackSuccess
                : onboardingSyncFeedback.type === 'warning'
                  ? styles.syncFeedbackWarning
                  : onboardingSyncFeedback.type === 'error'
                    ? styles.syncFeedbackError
                    : styles.syncFeedbackInfo
            }`}
          >
            {onboardingSyncFeedback.text}
          </div>
        )}

        <div className={styles.onboardingTeamsActions}>
          {!allJoined && (
            <button
              type="button"
              onClick={handleOnboardingSyncTeams}
              disabled={isSyncingTeams}
              className={styles.syncTeamsButton}
            >
              {isSyncingTeams ? (
                <Loader2 size={15} className={styles.spin} />
              ) : (
                <RefreshCw size={15} />
              )}
              <span>{isSyncingTeams ? 'Syncing...' : 'Sync Teams'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={navigateToDashboard}
            className={styles.continueDashboardButton}
          >
            <span>Continue to Dashboard</span>
            <ArrowRight size={16} />
          </button>
        </div>

        {!allJoined && (
          <p className={styles.onboardingTeamsHint}>
            You can continue now — a reminder banner will stay at the top of the app until
            you&apos;ve joined and synced all required teams.
          </p>
        )}
      </div>
    )
  }

  return (
    <>
      {isPending && <LoadingOverlay message="Saving profile..." />}
      <form action={handleInitialSubmit}>
        <div className={styles.field}>
          <label htmlFor="customerId" className={styles.label}>
            iRacing Customer ID
            {!initialCustomerId && <span className={styles.requiredBadge}>REQUIRED</span>}
          </label>
          <input
            id="customerId"
            name="customerId"
            type="text"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            placeholder="123456"
            className={styles.input}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label}>iRacing Name</label>
          <div className={styles.readOnlyField}>
            <span>
              {customerId === initialCustomerId
                ? initialIracingName || 'Not synced yet'
                : 'ID changed - save to verify'}
            </span>
            <Lock size={14} style={{ opacity: 0.5 }} />
          </div>
        </div>

        <button type="submit" className={styles.button} disabled={isPending}>
          Save Changes
        </button>

        {message && !isPending && (
          <div
            className={`${styles.message} ${message.type === 'success' ? styles.success : styles.error}`}
          >
            {message.text}
          </div>
        )}
      </form>

      {confirmationModal && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <div className={styles.modalTitle}>Confirm iRacing Identity</div>
            <div className={styles.modalText}>
              We found the following iRacing account for ID{' '}
              <strong>{confirmationModal.customerId}</strong>:
              <span className={styles.modalHighlight}>{confirmationModal.name}</span>
            </div>
            <div className={styles.modalText} style={{ fontSize: '0.875rem' }}>
              Is this you? Incorrect IDs will prevent you from being assigned to races correctly.
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.modalCancelButton}
                onClick={() => setConfirmationModal(null)}
              >
                Cancel
              </button>
              <button type="button" className={styles.confirmButton} onClick={confirmUpdate}>
                Yes, That&apos;s Me
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
