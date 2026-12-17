'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Megaphone, X } from 'lucide-react'
import {
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  formatRelativeAnnouncedTime,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from '@/lib/event-announcement'
import DiscordSpotlightComposer, {
  getAnnouncementSuccessFeedback,
  type PinEventAnnouncementContext,
  type PinEventAnnouncementFeedback,
} from './DiscordSpotlightComposer'
import { announceEventAction } from './pinEventActions'
import styles from './PinEventButton.module.css'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

export interface AnnounceEventStateUpdate {
  lastDiscordAnnouncedAt: Date
  lastDiscordAnnouncedBy: string | null
  discordTeamsThreadId?: string | null
}

interface AnnounceEventButtonProps {
  eventId: string
  eventName: string
  announcementContext?: PinEventAnnouncementContext
  onAnnounced?: (next: AnnounceEventStateUpdate) => void
  onAnnouncementSent?: (feedback: PinEventAnnouncementFeedback) => void
}

export default function AnnounceEventButton({
  eventId,
  eventName,
  announcementContext,
  onAnnounced,
  onAnnouncementSent,
}: AnnounceEventButtonProps) {
  const router = useRouter()
  const titleId = useId()
  const helperId = useId()

  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  const [isOpen, setIsOpen] = useState(false)
  const [headlineDraft, setHeadlineDraft] = useState(DEFAULT_ANNOUNCEMENT_HEADLINE)
  const [messageDraft, setMessageDraft] = useState('')
  const [createThreadDraft, setCreateThreadDraft] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lastAnnouncedAt = announcementContext?.lastDiscordAnnouncedAt ?? null
  const lastAnnouncedBy = announcementContext?.lastDiscordAnnouncedBy?.trim() || null
  const lastAnnouncedRelative = lastAnnouncedAt
    ? formatRelativeAnnouncedTime(lastAnnouncedAt)
    : null
  const lastAnnouncedSummary = lastAnnouncedRelative
    ? `${lastAnnouncedRelative}${lastAnnouncedBy ? ` by ${lastAnnouncedBy}` : ''}`
    : null

  const handleClose = useCallback(() => {
    if (isSubmitting) return
    setIsOpen(false)
  }, [isSubmitting])

  // Restore focus to the Announce trigger button whenever the dialog closes.
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      triggerRef.current?.focus()
    }
    wasOpenRef.current = isOpen
  }, [isOpen])

  // Capture-phase Escape (guarded against IME composition) + Tab focus trap inside dialog.
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !isSubmitting) {
        e.preventDefault()
        e.stopPropagation()
        setIsOpen(false)
        return
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement)
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault()
            last.focus()
          }
        } else if (
          document.activeElement === last ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [isOpen, isSubmitting])

  const handleOpen = () => {
    setHeadlineDraft(DEFAULT_ANNOUNCEMENT_HEADLINE)
    setMessageDraft('')
    setCreateThreadDraft(false)
    setError(null)
    setIsOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return

    const headlineValidation = validateAnnouncementHeadline(headlineDraft)
    if (!headlineValidation.valid) {
      setError(headlineValidation.error)
      return
    }

    const messageValidation = validateAnnouncementMessage(messageDraft)
    if (!messageValidation.valid) {
      setError(messageValidation.error)
      return
    }

    setIsSubmitting(true)
    setError(null)

    try {
      const result = await announceEventAction(eventId, {
        headline: headlineDraft,
        message: messageDraft,
        createDiscussionThread: !announcementContext?.hasDiscussionThread && createThreadDraft,
      })

      if (!result.success) {
        setError(result.error)
        return
      }

      onAnnounced?.({
        lastDiscordAnnouncedAt: new Date(result.announcement.announcedAt),
        lastDiscordAnnouncedBy: result.announcement.announcedBy,
        ...(result.announcement.threadId
          ? { discordTeamsThreadId: result.announcement.threadId }
          : {}),
      })
      onAnnouncementSent?.(getAnnouncementSuccessFeedback(result.announcement))
      setIsOpen(false)
      router.refresh()
    } catch {
      setError('Failed to send Discord announcement. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const submitLabel = isSubmitting
    ? 'Posting Spotlight...'
    : lastAnnouncedAt
      ? 'Post Another Spotlight'
      : 'Post Spotlight'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={styles.announceButton}
        onClick={handleOpen}
        aria-haspopup="dialog"
        suppressHydrationWarning
        title={
          lastAnnouncedSummary
            ? `Announce event on Discord (last announced ${lastAnnouncedSummary})`
            : 'Announce event on Discord without pinning'
        }
      >
        <Megaphone size={14} aria-hidden="true" />
        Announce
      </button>

      {isOpen && (
        <div
          className={styles.backdrop}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleClose()
            }
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={helperId}
            className={`${styles.dialog} ${styles.announceDialog}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleGroup}>
                <h2 id={titleId} className={styles.dialogTitle}>
                  <Megaphone size={16} className={styles.announceTitleIcon} aria-hidden="true" />
                  Announce Event on Discord
                </h2>
                <p className={styles.dialogSubtitle}>{eventName}</p>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={handleClose}
                disabled={isSubmitting}
                aria-label="Close announce dialog"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className={styles.form}>
              <p id={helperId} className={styles.helperText}>
                Posts an Event Spotlight to the Discord notifications channel without pinning this
                event.
              </p>

              <DiscordSpotlightComposer
                eventName={eventName}
                announcementContext={announcementContext}
                headlineDraft={headlineDraft}
                onHeadlineChange={setHeadlineDraft}
                messageDraft={messageDraft}
                onMessageChange={setMessageDraft}
                createThreadDraft={createThreadDraft}
                onCreateThreadChange={setCreateThreadDraft}
                disabled={isSubmitting}
                autoFocusHeadline={true}
                lastAnnouncedSummary={lastAnnouncedSummary}
                wrappedInFieldset={false}
                onClearError={() => {
                  if (error) setError(null)
                }}
              />

              {error && (
                <div role="alert" className={styles.errorBanner}>
                  {error}
                </div>
              )}

              <div className={styles.dialogFooter}>
                <div className={styles.footerRight}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={handleClose}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={`${styles.primaryBtn} ${styles.announcePrimaryBtn}`}
                    disabled={isSubmitting}
                  >
                    {submitLabel}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
