export const MAX_ANNOUNCEMENT_HEADLINE_LENGTH = 80
export const MAX_ANNOUNCEMENT_MESSAGE_LENGTH = 500
export const DEFAULT_ANNOUNCEMENT_HEADLINE = '📣 Event Spotlight'

export const ANNOUNCEMENT_HEADLINE_PRESETS = [
  '📣 Event Spotlight',
  '✨ Featured Event',
  '🏁 Unofficial Special Event',
  '⏰ Last Call — Sign Up!',
] as const

export type AnnouncementHeadlineValidationResult =
  { valid: true; headline: string } | { valid: false; error: string }

export type AnnouncementMessageValidationResult =
  { valid: true; message: string | null } | { valid: false; error: string }

export interface EventDiscordAnnouncementState {
  lastDiscordAnnouncedAt: Date | null
  lastDiscordAnnouncedBy: string | null
}

/**
 * Strips ASCII control characters (`0x00-0x1f`, `0x7f`), collapsing newlines/tabs
 * into single spaces and collapsing consecutive spaces while preserving Unicode.
 */
function sanitizeSingleLineText(value: string): string {
  const parts: string[] = []
  let pendingSpace = false

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code === 0x0a || code === 0x0d || code === 0x09 || code === 0x20) {
      if (parts.length > 0) {
        pendingSpace = true
      }
      continue
    }
    if (code <= 0x1f || code === 0x7f) {
      continue
    }
    if (pendingSpace) {
      parts.push(' ')
      pendingSpace = false
    }
    parts.push(value[i])
  }

  return parts.join('').trim()
}

/**
 * Normalizes multi-line announcement text by converting CRLF/CR to LF, stripping
 * unsafe ASCII control chars (keeping newlines and tabs converted to spaces),
 * trimming trailing spaces per line, and collapsing 3+ consecutive newlines to 2.
 */
function sanitizeMultiLineText(value: string): string {
  const normalizedNewlines = value.replace(/\r\n?/g, '\n')
  const cleanedLines = normalizedNewlines.split('\n').map((line) => {
    const chars: string[] = []
    for (let i = 0; i < line.length; i++) {
      const code = line.charCodeAt(i)
      if (code === 0x09) {
        chars.push(' ')
        continue
      }
      if (code <= 0x1f || code === 0x7f) {
        continue
      }
      chars.push(line[i])
    }
    return chars.join('').replace(/[ ]+$/, '')
  })

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Validates and normalizes an announcement headline, falling back to
 * `DEFAULT_ANNOUNCEMENT_HEADLINE` when blank/null/undefined and counting by Unicode
 * code points so surrogate-pair emojis count as 1 character.
 */
export function validateAnnouncementHeadline(input: unknown): AnnouncementHeadlineValidationResult {
  if (input === null || input === undefined) {
    return { valid: true, headline: DEFAULT_ANNOUNCEMENT_HEADLINE }
  }
  if (typeof input !== 'string') {
    return { valid: false, error: 'Announcement headline must be a string.' }
  }

  const sanitized = sanitizeSingleLineText(input)
  if (!sanitized) {
    return { valid: true, headline: DEFAULT_ANNOUNCEMENT_HEADLINE }
  }

  if (Array.from(sanitized).length > MAX_ANNOUNCEMENT_HEADLINE_LENGTH) {
    return {
      valid: false,
      error: `Announcement headline must be ${MAX_ANNOUNCEMENT_HEADLINE_LENGTH} characters or fewer.`,
    }
  }

  return { valid: true, headline: sanitized }
}

/**
 * Validates and normalizes an optional multi-line announcement message without
 * silently truncating over-limit drafts.
 */
export function validateAnnouncementMessage(input: unknown): AnnouncementMessageValidationResult {
  if (input === null || input === undefined) {
    return { valid: true, message: null }
  }
  if (typeof input !== 'string') {
    return { valid: false, error: 'Announcement message must be a string.' }
  }

  const sanitized = sanitizeMultiLineText(input)
  if (!sanitized) {
    return { valid: true, message: null }
  }

  if (Array.from(sanitized).length > MAX_ANNOUNCEMENT_MESSAGE_LENGTH) {
    return {
      valid: false,
      error: `Announcement message must be ${MAX_ANNOUNCEMENT_MESSAGE_LENGTH} characters or fewer.`,
    }
  }

  return { valid: true, message: sanitized }
}

/**
 * Breaks `@everyone`, `@here`, `<@&id>`, `<@id>`, and `<@!id>` tokens using a
 * zero-width space after `@` as defense-in-depth alongside `allowed_mentions: { parse: [] }`.
 */
export function neutralizeDiscordMentions(text: string): string {
  return text.replace(/@(everyone|here)/gi, '@\u200b$1').replace(/<@([!&]?\d+)>/g, '<@\u200b$1>')
}

/**
 * Formats an event announcement timestamp as a clean human-readable relative label
 * (`just now`, `5 minutes ago`, `2 hours ago`, `3 days ago`, or short date at 14+ days).
 */
export function formatRelativeAnnouncedTime(
  announcedAt: Date | string,
  now: Date = new Date()
): string {
  const date = announcedAt instanceof Date ? announcedAt : new Date(announcedAt)
  const announcedMs = date.getTime()
  const nowMs = now.getTime()
  if (!Number.isFinite(announcedMs) || !Number.isFinite(nowMs)) {
    return 'recently'
  }

  const diffMs = Math.max(0, nowMs - announcedMs)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'just now'
  if (mins === 1) return '1 minute ago'
  if (mins < 60) return `${mins} minutes ago`

  const hours = Math.floor(mins / 60)
  if (hours === 1) return '1 hour ago'
  if (hours < 24) return `${hours} hours ago`

  const days = Math.floor(hours / 24)
  if (days === 1) return '1 day ago'
  if (days < 14) return `${days} days ago`

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getUTCFullYear() !== now.getUTCFullYear() ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
}

/**
 * Carries over the more recent Discord announcement metadata when merging a
 * manual custom event into a synced target event.
 */
export function resolveMergedDiscordAnnouncementState(
  source: EventDiscordAnnouncementState,
  target: EventDiscordAnnouncementState
): EventDiscordAnnouncementState {
  const sourceMs = source.lastDiscordAnnouncedAt ? source.lastDiscordAnnouncedAt.getTime() : NaN
  const targetMs = target.lastDiscordAnnouncedAt ? target.lastDiscordAnnouncedAt.getTime() : NaN
  const sourceValid = Number.isFinite(sourceMs)
  const targetValid = Number.isFinite(targetMs)

  if (sourceValid && (!targetValid || sourceMs > targetMs)) {
    return {
      lastDiscordAnnouncedAt: source.lastDiscordAnnouncedAt,
      lastDiscordAnnouncedBy: source.lastDiscordAnnouncedBy ?? null,
    }
  }

  if (targetValid) {
    return {
      lastDiscordAnnouncedAt: target.lastDiscordAnnouncedAt,
      lastDiscordAnnouncedBy: target.lastDiscordAnnouncedBy ?? null,
    }
  }

  return {
    lastDiscordAnnouncedAt: null,
    lastDiscordAnnouncedBy: null,
  }
}
