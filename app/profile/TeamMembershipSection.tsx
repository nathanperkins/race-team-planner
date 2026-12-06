'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { syncUserTeams } from '@/app/actions/sync-user-teams'
import {
  buildTeamInviteRequestMessage,
  formatCooldownDuration,
  IRACING_MY_TEAMS_URL,
  type UserTeamMembershipOverview,
} from '@/lib/team-onboarding-utils'
import styles from './profile.module.css'

interface TeamMembershipSectionProps {
  initialOverview: UserTeamMembershipOverview
  customerId: number | null
  iracingName?: string | null
}

type SyncFeedback =
  | { type: 'success'; text: string }
  | { type: 'warning'; text: string }
  | { type: 'info'; text: string }
  | { type: 'error'; text: string }

export default function TeamMembershipSection({
  initialOverview,
  customerId,
  iracingName,
}: TeamMembershipSectionProps) {
  const router = useRouter()
  const [syncedOverview, setSyncedOverview] = useState<UserTeamMembershipOverview | null>(null)
  const [isPending, startTransition] = useTransition()
  const [feedback, setFeedback] = useState<SyncFeedback | null>(null)
  const [copiedMessage, setCopiedMessage] = useState(false)

  const overview = syncedOverview ?? initialOverview
  const missingCount = overview.missingRequiredTeams.length
  const hasMissingRequired = customerId !== null && missingCount > 0
  const inviteMessage = hasMissingRequired
    ? buildTeamInviteRequestMessage({
        iracingCustomerId: customerId,
        iracingName,
        missingTeams: overview.missingRequiredTeams,
      })
    : ''

  const handleCopyInviteMessage = async () => {
    if (!inviteMessage || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(inviteMessage)
      setCopiedMessage(true)
      setTimeout(() => setCopiedMessage(false), 2000)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const handleSyncTeams = () => {
    setFeedback(null)
    startTransition(async () => {
      try {
        const result = await syncUserTeams()
        if (!result.success) {
          setFeedback({ type: 'error', text: result.error })
          return
        }

        setSyncedOverview(result.overview)
        router.refresh()

        const remaining = result.overview.missingRequiredTeams
        if (result.skippedCooldown) {
          const waitText = formatCooldownDuration(result.retryAfterSeconds)
          if (remaining.length === 0 && result.overview.requiredTeams.length > 0) {
            setFeedback({
              type: 'success',
              text: `You're on all required iRacing teams! (Next manual sync available in ${waitText}.)`,
            })
          } else {
            setFeedback({
              type: 'info',
              text: `Teams were synced recently — try again in ${waitText}.`,
            })
          }
          return
        }

        if (remaining.length === 0) {
          setFeedback({
            type: 'success',
            text:
              result.overview.requiredTeams.length > 0
                ? "Synced! You're a member of all required iRacing teams."
                : 'Teams synced successfully.',
          })
        } else {
          const missingNames = remaining.map((team) => team.name).join(', ')
          setFeedback({
            type: 'warning',
            text: `Synced — still missing ${missingNames}. Accept your pending invite under Teams → My Teams in iRacing and try again, or copy the Discord message above to ask an admin for an invite.`,
          })
        }
      } catch {
        setFeedback({
          type: 'error',
          text: 'Could not sync teams right now. Please try again shortly.',
        })
      }
    })
  }

  return (
    <section
      id="teams"
      className={`${styles.teamsSection} ${hasMissingRequired ? styles.teamsSectionWarning : ''}`}
      aria-labelledby="teams-section-heading"
    >
      <div className={styles.teamsHeader}>
        <div className={styles.teamsTitleRow}>
          {hasMissingRequired ? (
            <AlertTriangle size={20} className={styles.teamsWarningIcon} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={20} className={styles.teamsOkIcon} aria-hidden="true" />
          )}
          <h2 id="teams-section-heading" className={styles.teamsHeading}>
            iRacing Teams
          </h2>
          {hasMissingRequired && (
            <span className={styles.teamsActionBadge}>{missingCount} missing</span>
          )}
        </div>

        {customerId !== null && (
          <button
            type="button"
            onClick={handleSyncTeams}
            disabled={isPending}
            className={styles.syncTeamsButton}
          >
            {isPending ? <Loader2 size={15} className={styles.spin} /> : <RefreshCw size={15} />}
            <span>{isPending ? 'Syncing...' : 'Sync Teams'}</span>
          </button>
        )}
      </div>

      {customerId === null ? (
        <p className={styles.teamsEmptyText}>
          Save your iRacing Customer ID above to check and sync your team memberships.
        </p>
      ) : (
        <>
          {hasMissingRequired && (
            <div className={styles.teamsWarningCallout} role="alert">
              <div className={styles.teamsWarningTitle}>
                Action Required: Join {missingCount === 1 ? 'Required Team' : 'Required Teams'} in
                iRacing
              </div>
              <p className={styles.teamsWarningBody}>
                You&apos;re not on{' '}
                <strong>{overview.missingRequiredTeams.map((t) => t.name).join(', ')}</strong> yet.
                Admins were notified to send you an invite — check your pending invites on your
                iRacing <strong>My Teams</strong> page (or under{' '}
                <strong>Teams &rarr; My Teams</strong> in the iRacing UI), accept{' '}
                {missingCount === 1 ? 'it' : 'them'}, and click <strong>Sync Teams</strong>.
              </p>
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
              <p className={styles.teamsWarningBody}>
                Haven&apos;t received an invite yet? Copy and paste the message below into Discord.
              </p>
              <div className={styles.inviteMessageBox}>
                <div className={styles.inviteMessageHeader}>
                  <span className={styles.inviteMessageLabel}>Message to paste in Discord</span>
                  <button
                    type="button"
                    onClick={handleCopyInviteMessage}
                    title="Copy this complete Discord message including your iRacing ID, missing team(s), and iRacing My Teams link"
                    className={styles.copyIdButton}
                  >
                    {copiedMessage ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedMessage ? 'Copied Message!' : 'Copy Discord Message'}</span>
                  </button>
                </div>
                <pre className={styles.inviteMessagePreview} data-testid="invite-message-preview">
                  {inviteMessage}
                </pre>
              </div>
            </div>
          )}

          {overview.requiredTeams.length > 0 && (
            <div className={styles.requiredTeamsList}>
              <div className={styles.subLabel}>Required Teams</div>
              {overview.requiredTeams.map((team) => (
                <div
                  key={team.id}
                  className={`${styles.requiredTeamRow} ${
                    team.isMember ? styles.requiredTeamJoined : styles.requiredTeamMissing
                  }`}
                >
                  <div className={styles.requiredTeamInfo}>
                    {team.isMember ? (
                      <CheckCircle2 size={17} className={styles.teamsOkIcon} aria-hidden="true" />
                    ) : (
                      <AlertTriangle
                        size={17}
                        className={styles.teamsWarningIcon}
                        aria-hidden="true"
                      />
                    )}
                    <span className={styles.requiredTeamName}>{team.name}</span>
                  </div>
                  <span
                    className={team.isMember ? styles.memberStatusBadge : styles.missingStatusBadge}
                  >
                    {team.isMember ? 'Member' : 'Not joined yet'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {overview.otherJoinedTeams.length > 0 && (
            <div className={styles.otherTeamsBlock}>
              <div className={styles.subLabel}>
                {overview.requiredTeams.length > 0 ? 'Other Teams' : 'Joined Teams'}
              </div>
              <div className={styles.teamsList}>
                {overview.otherJoinedTeams.map((team) => (
                  <span key={team.id} className={styles.teamBadge}>
                    {team.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {overview.requiredTeams.length === 0 && overview.otherJoinedTeams.length === 0 && (
            <p className={styles.teamsEmptyText}>
              No iRacing teams linked yet. Once you accept a team invite in iRacing, click{' '}
              <strong>Sync Teams</strong> to refresh your memberships.
            </p>
          )}

          {feedback && (
            <div
              role="status"
              className={`${styles.syncFeedback} ${
                feedback.type === 'success'
                  ? styles.syncFeedbackSuccess
                  : feedback.type === 'warning'
                    ? styles.syncFeedbackWarning
                    : feedback.type === 'error'
                      ? styles.syncFeedbackError
                      : styles.syncFeedbackInfo
              }`}
            >
              {feedback.text}
            </div>
          )}
        </>
      )}
    </section>
  )
}
