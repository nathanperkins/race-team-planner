'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Megaphone, Pin, X } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import {
  ANNOUNCEMENT_HEADLINE_PRESETS,
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  formatRelativeAnnouncedTime,
  MAX_ANNOUNCEMENT_HEADLINE_LENGTH,
  MAX_ANNOUNCEMENT_MESSAGE_LENGTH,
  neutralizeDiscordMentions,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from '@/lib/event-announcement'
import { MAX_PIN_NOTE_LENGTH, validatePinNote } from '@/lib/pinned-events'
import { formatDiscordPitRules } from '@/lib/sporting-ruleset'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import { pinEventAction, unpinEventAction } from './pinEventActions'
import styles from './PinEventButton.module.css'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

export interface PinEventStateUpdate {
  pinnedAt: Date | null
  pinNote: string | null
  lastDiscordAnnouncedAt?: Date | null
  lastDiscordAnnouncedBy?: string | null
  discordTeamsThreadId?: string | null
}

export interface PinEventAnnouncementContext {
  fullEventName?: string
  track?: string | null
  trackConfig?: string | null
  durationMins?: number | null
  raceTimes?: Array<Date | string>
  carClasses?: string[]
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  registeredCount?: number
  hasDiscussionThread?: boolean
  lastDiscordAnnouncedAt?: Date | string | null
  lastDiscordAnnouncedBy?: string | null
}

export interface PinEventAnnouncementFeedback {
  variant: 'success' | 'warning'
  message: string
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

function formatPreviewDuration(durationMins?: number | null): string | null {
  if (typeof durationMins !== 'number' || !Number.isFinite(durationMins)) {
    return null
  }
  const rounded = Math.round(durationMins)
  if (rounded <= 0) return null
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`
  if (hours > 0) return `${hours}h`
  return `${mins}m`
}

function getAnnouncementSuccessFeedback(announcement: {
  threadCreated: boolean
  warning?: string | null
}): PinEventAnnouncementFeedback {
  if (announcement.warning) {
    return { variant: 'warning', message: announcement.warning }
  }
  if (announcement.threadCreated) {
    return {
      variant: 'success',
      message: 'Event Spotlight posted to Discord and Event Discussion Thread created.',
    }
  }
  return {
    variant: 'success',
    message: 'Event Spotlight posted to Discord.',
  }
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
  const { timeZone } = useTimeZone()
  const titleId = useId()
  const noteInputId = useId()
  const counterId = useId()
  const helperId = useId()
  const announceCheckboxId = useId()
  const headlineInputId = useId()
  const headlineCounterId = useId()
  const messageInputId = useId()
  const messageCounterId = useId()
  const threadCheckboxId = useId()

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
  const headlineCharCount = Array.from(headlineDraft).length
  const isHeadlineOverLimit = headlineCharCount > MAX_ANNOUNCEMENT_HEADLINE_LENGTH
  const messageCharCount = Array.from(messageDraft).length
  const isMessageOverLimit = messageCharCount > MAX_ANNOUNCEMENT_MESSAGE_LENGTH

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

  const previewMeta = useMemo(() => {
    const validHeadline = validateAnnouncementHeadline(headlineDraft)
    const previewHeadline = neutralizeDiscordMentions(
      validHeadline.valid ? validHeadline.headline : DEFAULT_ANNOUNCEMENT_HEADLINE
    )

    const validMessage = validateAnnouncementMessage(messageDraft)
    const previewMessage =
      validMessage.valid && validMessage.message
        ? neutralizeDiscordMentions(validMessage.message)
        : null

    const cleanTrack = announcementContext?.track?.trim() || null
    const cleanConfig = announcementContext?.trackConfig?.trim() || null
    const trackText = cleanTrack
      ? cleanConfig
        ? `${cleanTrack} (${cleanConfig})`
        : cleanTrack
      : null
    const durationText = formatPreviewDuration(announcementContext?.durationMins)
    const weatherText =
      typeof announcementContext?.tempValue === 'number' &&
      Number.isFinite(announcementContext.tempValue)
        ? `${announcementContext.tempValue}°F${
            typeof announcementContext.precipChance === 'number' &&
            Number.isFinite(announcementContext.precipChance)
              ? `, ${announcementContext.precipChance}% Rain`
              : ''
          }`
        : null
    const pitRulesText = formatDiscordPitRules(announcementContext?.sportingRuleset)
    const registeredCount =
      typeof announcementContext?.registeredCount === 'number' &&
      announcementContext.registeredCount > 0
        ? announcementContext.registeredCount
        : 0

    const validTimes = (announcementContext?.raceTimes ?? [])
      .map((value) => (value instanceof Date ? value : new Date(value)))
      .filter((date) => Number.isFinite(date.getTime()))
      .sort((a, b) => a.getTime() - b.getTime())

    const classMap = new Map<string, string>()
    for (const rawClass of announcementContext?.carClasses ?? []) {
      const cleaned = neutralizeDiscordMentions(rawClass.trim())
      if (!cleaned) continue
      const key = cleaned.toLowerCase()
      if (!classMap.has(key)) {
        classMap.set(key, cleaned)
      }
    }
    const classes = Array.from(classMap.values()).sort((a, b) => a.localeCompare(b))

    return {
      previewHeadline,
      previewMessage,
      trackText,
      durationText,
      weatherText,
      pitRulesText,
      registeredCount,
      validTimes,
      classes,
    }
  }, [announcementContext, headlineDraft, messageDraft])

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

  const showThreadButtonInPreview = Boolean(
    announcementContext?.hasDiscussionThread || createThreadDraft
  )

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
                <fieldset className={styles.discordFieldset}>
                  <legend className={styles.discordLegend}>
                    <Megaphone size={14} aria-hidden="true" />
                    Discord Spotlight Options
                  </legend>

                  {lastAnnouncedSummary && (
                    <div className={styles.reannounceBanner} suppressHydrationWarning>
                      <AlertTriangle
                        size={15}
                        className={styles.reannounceIcon}
                        aria-hidden="true"
                      />
                      <span>
                        Already announced {lastAnnouncedSummary} — submitting will post a new
                        message to Discord.
                      </span>
                    </div>
                  )}

                  <div className={styles.fieldGroup}>
                    <div className={styles.labelRow}>
                      <label htmlFor={headlineInputId} className={styles.label}>
                        Announcement Headline
                      </label>
                      <span
                        id={headlineCounterId}
                        className={`${styles.charCounter} ${
                          isHeadlineOverLimit
                            ? styles.charCounterOver
                            : headlineCharCount === MAX_ANNOUNCEMENT_HEADLINE_LENGTH
                              ? styles.charCounterLimit
                              : ''
                        }`}
                      >
                        {headlineCharCount} / {MAX_ANNOUNCEMENT_HEADLINE_LENGTH}
                      </span>
                    </div>
                    <input
                      id={headlineInputId}
                      type="text"
                      className={styles.textInput}
                      value={headlineDraft}
                      onChange={(e) => {
                        setHeadlineDraft(e.target.value)
                        if (error) setError(null)
                      }}
                      aria-describedby={headlineCounterId}
                      aria-invalid={isHeadlineOverLimit}
                      placeholder={DEFAULT_ANNOUNCEMENT_HEADLINE}
                      disabled={isSubmitting}
                    />
                    <div className={styles.presetList} role="group" aria-label="Headline presets">
                      {ANNOUNCEMENT_HEADLINE_PRESETS.map((preset) => {
                        const isActive = headlineDraft.trim() === preset
                        return (
                          <button
                            key={preset}
                            type="button"
                            className={`${styles.presetChip} ${
                              isActive ? styles.presetChipActive : ''
                            }`}
                            aria-pressed={isActive}
                            onClick={() => {
                              setHeadlineDraft(preset)
                              if (error) setError(null)
                            }}
                            disabled={isSubmitting}
                          >
                            {preset}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className={styles.fieldGroup}>
                    <div className={styles.labelRow}>
                      <label htmlFor={messageInputId} className={styles.label}>
                        Discord Message (optional)
                      </label>
                      <span
                        id={messageCounterId}
                        className={`${styles.charCounter} ${
                          isMessageOverLimit
                            ? styles.charCounterOver
                            : messageCharCount === MAX_ANNOUNCEMENT_MESSAGE_LENGTH
                              ? styles.charCounterLimit
                              : ''
                        }`}
                      >
                        {messageCharCount} / {MAX_ANNOUNCEMENT_MESSAGE_LENGTH}
                      </span>
                    </div>
                    <textarea
                      id={messageInputId}
                      className={`${styles.textarea} ${styles.discordTextarea}`}
                      value={messageDraft}
                      onChange={(e) => {
                        setMessageDraft(e.target.value)
                        setHasEditedMessageDraft(true)
                        if (error) setError(null)
                      }}
                      aria-describedby={messageCounterId}
                      aria-invalid={isMessageOverLimit}
                      placeholder="Add a short pitch or details (unofficial special event, car/team plans, deadline...)"
                      disabled={isSubmitting}
                    />
                  </div>

                  {announcementContext?.hasDiscussionThread ? (
                    <p className={styles.threadExistsNote}>
                      Event Discussion Thread already exists — a &ldquo;View Thread&rdquo; button
                      will be included automatically.
                    </p>
                  ) : (
                    <label htmlFor={threadCheckboxId} className={styles.checkboxLabel}>
                      <input
                        id={threadCheckboxId}
                        type="checkbox"
                        className={styles.checkbox}
                        checked={createThreadDraft}
                        onChange={(e) => setCreateThreadDraft(e.target.checked)}
                        disabled={isSubmitting}
                      />
                      <span>
                        Create Event Discussion Thread &amp; add &lsquo;View Thread&rsquo; button
                      </span>
                    </label>
                  )}

                  <div className={styles.previewSection} aria-label="Discord Spotlight Preview">
                    <div className={styles.previewHeaderRow}>
                      <span className={styles.previewLabel}>Discord Preview</span>
                      <span className={styles.previewSubtleNote}>
                        Posts as a normal channel message (no @ mentions)
                      </span>
                    </div>

                    <div className={styles.discordEmbedCard}>
                      <div className={styles.discordEmbedAuthor}>{previewMeta.previewHeadline}</div>
                      <div className={styles.discordEmbedTitle}>
                        🏁 {announcementContext?.fullEventName ?? eventName}
                      </div>

                      {previewMeta.previewMessage && (
                        <blockquote className={styles.discordEmbedQuote}>
                          {previewMeta.previewMessage}
                        </blockquote>
                      )}

                      <div className={styles.discordEmbedMeta}>
                        {previewMeta.trackText && (
                          <span>
                            🏟️ <strong>Track:</strong> {previewMeta.trackText}
                          </span>
                        )}
                        {previewMeta.durationText && (
                          <span>
                            ⏱️ <strong>Duration:</strong> {previewMeta.durationText}
                          </span>
                        )}
                        {previewMeta.weatherText && (
                          <span>
                            🌤️ <strong>Weather:</strong> {previewMeta.weatherText}
                          </span>
                        )}
                        {previewMeta.pitRulesText && (
                          <span>
                            ⛽ <strong>Pit Rules:</strong>{' '}
                            {previewMeta.pitRulesText.replace(/\*\*/g, '')}
                          </span>
                        )}
                        {previewMeta.registeredCount > 0 && (
                          <span>
                            👥 <strong>Signed Up:</strong> {previewMeta.registeredCount}{' '}
                            {previewMeta.registeredCount === 1 ? 'driver' : 'drivers'}
                          </span>
                        )}
                      </div>

                      {previewMeta.validTimes.length > 0 && (
                        <div>
                          <div className={styles.discordEmbedBlockTitle}>🕐 Race Times:</div>
                          <ul className={styles.discordEmbedList} suppressHydrationWarning>
                            {previewMeta.validTimes.slice(0, 10).map((dt, idx) => (
                              <li key={`${dt.toISOString()}-${idx}`}>
                                • {formatRaceDateTime(dt, timeZone)}
                              </li>
                            ))}
                            {previewMeta.validTimes.length > 10 && (
                              <li>• ...and {previewMeta.validTimes.length - 10} more timeslots</li>
                            )}
                          </ul>
                        </div>
                      )}

                      {previewMeta.classes.length > 0 && (
                        <div>
                          <div className={styles.discordEmbedBlockTitle}>🏎️ Classes:</div>
                          <ul className={styles.discordEmbedList}>
                            {previewMeta.classes.map((c) => (
                              <li key={c}>• {c}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div>
                        <div className={styles.discordEmbedBlockTitle}>📝 How to Sign Up</div>
                        <div>1. Click View Event below and sign in with Discord.</div>
                        <div>2. Link your iRacing Customer ID and agree to Team Expectations.</div>
                        <div>3. Click Register on a timeslot and choose your car class.</div>
                      </div>

                      <div className={styles.discordEmbedButtons}>
                        <span className={styles.discordMockButton}>View Event</span>
                        {showThreadButtonInPreview && (
                          <span className={styles.discordMockButton}>View Thread</span>
                        )}
                      </div>

                      <div className={styles.discordEmbedFooter}>
                        Highlighted by Admin • Preview
                      </div>
                    </div>
                  </div>
                </fieldset>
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
