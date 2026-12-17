'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pin, X } from 'lucide-react'
import {
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  formatRelativeAnnouncedTime,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from '@/lib/event-announcement'
import { MAX_PIN_NOTE_LENGTH, validatePinNote } from '@/lib/pinned-events'
import DiscordSpotlightComposer, {
  getAnnouncementSuccessFeedback,
  type PinEventAnnouncementContext,
  type PinEventAnnouncementFeedback,
} from './DiscordSpotlightComposer'
import { pinEventAction, unpinEventAction } from './pinEventActions'
import styles from './PinEventButton.module.css'

export type { PinEventAnnouncementContext, PinEventAnnouncementFeedback }

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

export interface PinEventStateUpdate {
  pinnedAt: Date | null
  pinNote: string | null
  lastDiscordAnnouncedAt?: Date | null
  lastDiscordAnnouncedBy?: string | null
  discordTeamsThreadId?: string | null
}

interface PinEventButtonProps {
  eventId: string
  eventName: string
  isPinned: boolean
  pinNote: string | null
  announcementContext?: PinEventAnnouncementContext
  onPinChange?: (next: PinEventStateUpdate) => void
  onAnnouncementSent?: (feedback: PinEventAnnouncementFeedback) => void
}

export default function PinEventButton({
  eventId,
  eventName,
  isPinned,
  pinNote,
  announcementContext,
  onPinChange,
  onAnnouncementSent,
}: PinEventButtonProps) {
  const router = useRouter()
  const titleId = useId()
  const noteInputId = useId()
  const counterId = useId()
  const helperId = useId()
  const announceCheckboxId = useId()

  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  const [isOpen, setIsOpen] = useState(false)
  const [noteDraft, setNoteDraft] = useState(pinNote ?? '')
  const [announceOnDiscord, setAnnounceOnDiscord] = useState(false)
  const [headlineDraft, setHeadlineDraft] = useState(DEFAULT_ANNOUNCEMENT_HEADLINE)
  const [messageDraft, setMessageDraft] = useState('')
  const [hasEditedMessageDraft, setHasEditedMessageDraft] = useState(false)
  const [createThreadDraft, setCreateThreadDraft] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const noteCharCount = Array.from(noteDraft).length
  const isOverLimit = noteCharCount > MAX_PIN_NOTE_LENGTH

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

  // Restore focus to the Pin/Pinned trigger button whenever the dialog closes.
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      triggerRef.current?.focus()
    }
    wasOpenRef.current = isOpen
  }, [isOpen])

  // Escape to close (guarded against IME composition) + Tab focus trap inside dialog.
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
    setNoteDraft(pinNote ?? '')
    setAnnounceOnDiscord(false)
    setHeadlineDraft(DEFAULT_ANNOUNCEMENT_HEADLINE)
    setMessageDraft('')
    setHasEditedMessageDraft(false)
    setCreateThreadDraft(false)
    setError(null)
    setIsOpen(true)
  }

  const handleToggleAnnounce = (checked: boolean) => {
    setAnnounceOnDiscord(checked)
    if (error) setError(null)
    if (checked && !hasEditedMessageDraft && messageDraft.trim().length === 0) {
      const trimmedNote = noteDraft.trim()
      if (trimmedNote.length > 0) {
        setMessageDraft(trimmedNote)
      }
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return

    const validation = validatePinNote(noteDraft)
    if (!validation.valid) {
      setError(validation.error)
      return
    }

    if (announceOnDiscord) {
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
    }

    setIsSubmitting(true)
    setError(null)

    try {
      const result = announceOnDiscord
        ? await pinEventAction(eventId, noteDraft, {
            announceOnDiscord: true,
            headline: headlineDraft,
            message: messageDraft,
            createDiscussionThread: !announcementContext?.hasDiscussionThread && createThreadDraft,
          })
        : await pinEventAction(eventId, noteDraft)

      if (!result.success) {
        setError(result.error)
        return
      }

      if (result.announcement?.status === 'failed') {
        onPinChange?.({
          pinnedAt: new Date(result.pinnedAt),
          pinNote: result.pinNote,
        })
        setError(
          `Event was pinned, but the Discord announcement failed: ${result.announcement.error}`
        )
        router.refresh()
        return
      }

      const announcementUpdate =
        result.announcement?.status === 'sent'
          ? {
              lastDiscordAnnouncedAt: new Date(result.announcement.announcedAt),
              lastDiscordAnnouncedBy: result.announcement.announcedBy,
              ...(result.announcement.threadId
                ? { discordTeamsThreadId: result.announcement.threadId }
                : {}),
            }
          : {}

      onPinChange?.({
        pinnedAt: new Date(result.pinnedAt),
        pinNote: result.pinNote,
        ...announcementUpdate,
      })

      if (result.announcement?.status === 'sent') {
        onAnnouncementSent?.(getAnnouncementSuccessFeedback(result.announcement))
      }

      setIsOpen(false)
      router.refresh()
    } catch {
      setError('Failed to save pin state. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleUnpin = async () => {
    if (isSubmitting) return

    setIsSubmitting(true)
    setError(null)

    try {
      const result = await unpinEventAction(eventId)
      if (!result.success) {
        setError(result.error)
        return
      }

      onPinChange?.({
        pinnedAt: null,
        pinNote: null,
      })
      setIsOpen(false)
      router.refresh()
    } catch {
      setError('Failed to unpin event. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const submitLabel = announceOnDiscord
    ? isSubmitting
      ? isPinned
        ? 'Saving & Announcing...'
        : 'Pinning & Announcing...'
      : isPinned
        ? 'Save & Announce'
        : 'Pin & Announce'
    : isSubmitting
      ? 'Saving...'
      : isPinned
        ? 'Save Note'
        : 'Pin Event'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={isPinned ? styles.buttonPinned : styles.button}
        onClick={handleOpen}
        title={isPinned ? 'Edit pin note or unpin event' : 'Pin event to Pit Wall and Events'}
        aria-pressed={isPinned}
      >
        <Pin size={14} aria-hidden="true" />
        {isPinned ? 'Pinned' : 'Pin'}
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
            className={`${styles.dialog} ${announceOnDiscord ? styles.dialogExpanded : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleGroup}>
                <h2 id={titleId} className={styles.dialogTitle}>
                  <Pin size={16} className={styles.dialogTitleIcon} aria-hidden="true" />
                  {isPinned ? 'Manage Pinned Event' : 'Pin Event'}
                </h2>
                <p className={styles.dialogSubtitle}>{eventName}</p>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={handleClose}
                disabled={isSubmitting}
                aria-label="Close pin dialog"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className={styles.form}>
              <div className={styles.fieldGroup}>
                <div className={styles.labelRow}>
                  <label htmlFor={noteInputId} className={styles.label}>
                    Pin Note (optional)
                  </label>
                  <span
                    id={counterId}
                    className={`${styles.charCounter} ${
                      isOverLimit
                        ? styles.charCounterOver
                        : noteCharCount === MAX_PIN_NOTE_LENGTH
                          ? styles.charCounterLimit
                          : ''
                    }`}
                  >
                    {noteCharCount} / {MAX_PIN_NOTE_LENGTH}
                  </span>
                </div>
                <textarea
                  id={noteInputId}
                  className={styles.textarea}
                  value={noteDraft}
                  onChange={(e) => {
                    setNoteDraft(e.target.value)
                    if (error) setError(null)
                  }}
                  aria-describedby={`${counterId} ${helperId}`}
                  aria-invalid={isOverLimit}
                  placeholder="e.g. Signups close Jan 12 — need 2 more GT3 drivers"
                  disabled={isSubmitting}
                  autoFocus
                />
                <p id={helperId} className={styles.helperText}>
                  Pinned events appear on Pit Wall and above the Events schedule until the event
                  ends. No Discord notifications are sent unless you choose to announce below.
                </p>
              </div>

              <div className={styles.discordToggleSection}>
                {lastAnnouncedSummary && (
                  <p className={styles.announcedMeta} suppressHydrationWarning>
                    Last announced {lastAnnouncedSummary}
                  </p>
                )}

                <label htmlFor={announceCheckboxId} className={styles.checkboxLabel}>
                  <input
                    id={announceCheckboxId}
                    type="checkbox"
                    className={styles.checkbox}
                    checked={announceOnDiscord}
                    onChange={(e) => handleToggleAnnounce(e.target.checked)}
                    disabled={isSubmitting}
                  />
                  <span>
                    {lastAnnouncedAt
                      ? 'Post another spotlight announcement to Discord'
                      : 'Post spotlight announcement to Discord'}
                  </span>
                </label>
              </div>

              {announceOnDiscord && (
                <DiscordSpotlightComposer
                  eventName={eventName}
                  announcementContext={announcementContext}
                  headlineDraft={headlineDraft}
                  onHeadlineChange={setHeadlineDraft}
                  messageDraft={messageDraft}
                  onMessageChange={(val) => {
                    setMessageDraft(val)
                    setHasEditedMessageDraft(true)
                  }}
                  createThreadDraft={createThreadDraft}
                  onCreateThreadChange={setCreateThreadDraft}
                  disabled={isSubmitting}
                  lastAnnouncedSummary={lastAnnouncedSummary}
                  wrappedInFieldset={true}
                  onClearError={() => {
                    if (error) setError(null)
                  }}
                />
              )}

              {error && (
                <div role="alert" className={styles.errorBanner}>
                  {error}
                </div>
              )}

              <div className={styles.dialogFooter}>
                {isPinned && (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={handleUnpin}
                    disabled={isSubmitting}
                  >
                    Unpin Event
                  </button>
                )}
                <div className={styles.footerRight}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={handleClose}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryBtn} disabled={isSubmitting}>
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
