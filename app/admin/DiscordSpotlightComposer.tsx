'use client'

import { useId, useMemo } from 'react'
import { AlertTriangle, Megaphone } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import {
  ANNOUNCEMENT_HEADLINE_PRESETS,
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  MAX_ANNOUNCEMENT_HEADLINE_LENGTH,
  MAX_ANNOUNCEMENT_MESSAGE_LENGTH,
  neutralizeDiscordMentions,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from '@/lib/event-announcement'
import { formatDiscordPitRules } from '@/lib/sporting-ruleset'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import styles from './PinEventButton.module.css'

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

export function formatPreviewDuration(durationMins?: number | null): string | null {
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

export function getAnnouncementSuccessFeedback(announcement: {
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

interface DiscordSpotlightComposerProps {
  eventName: string
  announcementContext?: PinEventAnnouncementContext
  headlineDraft: string
  onHeadlineChange: (value: string) => void
  messageDraft: string
  onMessageChange: (value: string) => void
  createThreadDraft: boolean
  onCreateThreadChange: (checked: boolean) => void
  disabled?: boolean
  autoFocusHeadline?: boolean
  lastAnnouncedSummary?: string | null
  wrappedInFieldset?: boolean
  onClearError?: () => void
}

export default function DiscordSpotlightComposer({
  eventName,
  announcementContext,
  headlineDraft,
  onHeadlineChange,
  messageDraft,
  onMessageChange,
  createThreadDraft,
  onCreateThreadChange,
  disabled = false,
  autoFocusHeadline = false,
  lastAnnouncedSummary = null,
  wrappedInFieldset = true,
  onClearError,
}: DiscordSpotlightComposerProps) {
  const { timeZone } = useTimeZone()
  const headlineInputId = useId()
  const headlineCounterId = useId()
  const messageInputId = useId()
  const messageCounterId = useId()
  const threadCheckboxId = useId()

  const headlineCharCount = Array.from(headlineDraft).length
  const isHeadlineOverLimit = headlineCharCount > MAX_ANNOUNCEMENT_HEADLINE_LENGTH
  const messageCharCount = Array.from(messageDraft).length
  const isMessageOverLimit = messageCharCount > MAX_ANNOUNCEMENT_MESSAGE_LENGTH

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

  const showThreadButtonInPreview = Boolean(
    announcementContext?.hasDiscussionThread || createThreadDraft
  )

  const innerContent = (
    <>
      {lastAnnouncedSummary && (
        <div className={styles.reannounceBanner} suppressHydrationWarning>
          <AlertTriangle size={15} className={styles.reannounceIcon} aria-hidden="true" />
          <span>
            Already announced {lastAnnouncedSummary} — submitting will post a new message to
            Discord.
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
            onHeadlineChange(e.target.value)
            onClearError?.()
          }}
          aria-describedby={headlineCounterId}
          aria-invalid={isHeadlineOverLimit}
          placeholder={DEFAULT_ANNOUNCEMENT_HEADLINE}
          disabled={disabled}
          autoFocus={autoFocusHeadline}
        />
        <div className={styles.presetList} role="group" aria-label="Headline presets">
          {ANNOUNCEMENT_HEADLINE_PRESETS.map((preset) => {
            const isActive = headlineDraft.trim() === preset
            return (
              <button
                key={preset}
                type="button"
                className={`${styles.presetChip} ${isActive ? styles.presetChipActive : ''}`}
                aria-pressed={isActive}
                onClick={() => {
                  onHeadlineChange(preset)
                  onClearError?.()
                }}
                disabled={disabled}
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
            onMessageChange(e.target.value)
            onClearError?.()
          }}
          aria-describedby={messageCounterId}
          aria-invalid={isMessageOverLimit}
          placeholder="Add a short pitch or details (unofficial special event, car/team plans, deadline...)"
          disabled={disabled}
        />
      </div>

      {announcementContext?.hasDiscussionThread ? (
        <p className={styles.threadExistsNote}>
          Event Discussion Thread already exists — a &ldquo;View Thread&rdquo; button will be
          included automatically.
        </p>
      ) : (
        <label htmlFor={threadCheckboxId} className={styles.checkboxLabel}>
          <input
            id={threadCheckboxId}
            type="checkbox"
            className={styles.checkbox}
            checked={createThreadDraft}
            onChange={(e) => onCreateThreadChange(e.target.checked)}
            disabled={disabled}
          />
          <span>Create Event Discussion Thread &amp; add &lsquo;View Thread&rsquo; button</span>
        </label>
      )}

      <div role="region" className={styles.previewSection} aria-label="Discord Spotlight Preview">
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
                ⛽ <strong>Pit Rules:</strong> {previewMeta.pitRulesText.replace(/\*\*/g, '')}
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
                  <li key={`${dt.toISOString()}-${idx}`}>• {formatRaceDateTime(dt, timeZone)}</li>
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

          <div className={styles.discordEmbedFooter}>Highlighted by Admin • Preview</div>
        </div>
      </div>
    </>
  )

  if (wrappedInFieldset) {
    return (
      <fieldset className={styles.discordFieldset}>
        <legend className={styles.discordLegend}>
          <Megaphone size={14} aria-hidden="true" />
          Discord Spotlight Options
        </legend>
        {innerContent}
      </fieldset>
    )
  }

  return <div className={styles.standaloneComposerBody}>{innerContent}</div>
}
