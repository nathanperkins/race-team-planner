export type DiscordMessageComponent = Record<string, unknown>

export const DEFAULT_APP_BASE_URL = 'http://localhost:3000'

export const DISCORD_MAX_EMBED_TITLE_LENGTH = 256
export const DISCORD_MAX_EMBED_DESCRIPTION_LENGTH = 4096
export const DISCORD_MAX_EMBED_FIELD_NAME_LENGTH = 256
export const DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH = 1024
export const DISCORD_MAX_EMBED_FOOTER_LENGTH = 2048
export const DISCORD_MAX_EMBED_TOTAL_LENGTH = 6000

const ALLOWED_EXTERNAL_HREF_PROTOCOLS = new Set(['https:', 'http:', 'discord:'])
const DISCORD_PATH_SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/

const SAFE_DISCORD_ERROR_MESSAGES = new Set([
  'Discord is not configured',
  'Discord bot is not configured',
  'Thread not found or deleted in Discord',
  'Thread or starter message not found in Discord',
  'Missing Discord permissions',
  'Discord authentication failed',
  'Discord rate limit exceeded',
  'Discord service temporarily unavailable',
  'Discord request timed out',
  'No linked event thread found',
  'No linked team thread ID',
  'Invalid Discord thread ID',
  'A Discord thread refresh is already in progress for this event.',
])

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) {
      return true
    }
  }
  return /\s/.test(value)
}

/**
 * Resolve the application's base URL from `NEXTAUTH_URL` (or an explicit value),
 * trimming whitespace, validating an HTTP(S) URL, stripping trailing slashes,
 * and falling back to `http://localhost:3000`.
 */
export function resolveAppBaseUrl(rawUrl: string | undefined = process.env.NEXTAUTH_URL): string {
  const trimmed = rawUrl?.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) {
    return DEFAULT_APP_BASE_URL
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_APP_BASE_URL
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.origin}${cleanPath}`
  } catch {
    return DEFAULT_APP_BASE_URL
  }
}

/**
 * Returns true only for valid `https://` or `http://` URLs.
 * Used to guard Discord embed URLs and link button targets against invalid or dangerous schemes.
 */
export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Validates that a Discord thread/message ID contains only path-safe characters
 * (blocking `/`, `..`, `?`, `#`, and whitespace while allowing synthetic IDs in tests).
 */
export function isSafeDiscordId(value: unknown): value is string {
  return typeof value === 'string' && DISCORD_PATH_SAFE_ID_PATTERN.test(value)
}

/** Build a `discord://-/channels/...` deep link that opens the Discord
 * desktop/mobile app.  Use this for links displayed on web pages (e.g.
 * RaceDetails) so that they open the app instead of the browser. */
export function buildDiscordAppLink(options: { guildId: string; threadId: string }) {
  return `discord://-/channels/${options.guildId}/${options.threadId}`
}

/** Build an `https://discord.com/channels/...` link that works well within any
 * Discord client.  Use this for links embedded in Discord notifications so they
 * render as clickable links appropriately within the same platform. */
export function buildDiscordWebLink(options: { guildId: string; threadId: string }) {
  return `https://discord.com/channels/${options.guildId}/${options.threadId}`
}

/** Returns true when the given user-agent string belongs to a mobile browser
 * (iOS or Android) that is unlikely to have the discord:// URI scheme
 * registered at the OS level. On these platforms, web links should be used
 * instead of app deep links. */
export function isMobileUserAgent(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod/i.test(userAgent)
}

/** Build the appropriate Discord channel link for the given user agent.
 * Returns a `discord://` deep link on desktop (opens the native app) and an
 * `https://discord.com` link on mobile (where the deep link scheme is not
 * reliably registered). */
export function buildDiscordLink(options: {
  guildId: string
  threadId: string
  userAgent: string
}) {
  if (isMobileUserAgent(options.userAgent)) {
    return buildDiscordWebLink({ guildId: options.guildId, threadId: options.threadId })
  }
  return buildDiscordAppLink({ guildId: options.guildId, threadId: options.threadId })
}

/** Convert a `discord://` deep link to an `https://discord.com` URL on mobile,
 * leaving it unchanged on desktop. Handles both `discord://-/...` and
 * `discord://discord.com/...` formats. Rejects disallowed URI schemes (e.g.
 * `javascript:`, `data:`) by falling back to `#`. */
export function resolveDiscordHref(href: string, userAgent: string): string {
  const trimmed = href.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return '#'
  }

  if (!ALLOWED_EXTERNAL_HREF_PROTOCOLS.has(parsed.protocol)) {
    return '#'
  }

  if (parsed.protocol === 'discord:' && isMobileUserAgent(userAgent)) {
    return trimmed.replace(/^discord:\/\/(?:-\/|discord\.com\/)/i, 'https://discord.com/')
  }
  return trimmed
}

/** Build a "View Event" link button component for Discord action rows. */
export function buildViewEventButton(url: string) {
  return { type: 2 as const, style: 5 as const, label: 'View Event', url }
}

/** Build a "View Main Event Thread" link button component for Discord action rows. */
export function buildMainEventThreadButton(url: string) {
  return { type: 2, style: 5, label: 'View Main Event Thread', url }
}

/** Build an "Open iRacePlan" link button component for Discord team thread action rows. */
export function buildIRacePlanButton(url: string) {
  return { type: 2, style: 5, label: 'Open iRacePlan', url }
}

/**
 * Parse a failed Discord API response body.
 * Returns parsed JSON if the body is valid JSON, otherwise returns `{ raw: text }`.
 */
export async function parseDiscordErrorBody(response: Response): Promise<Record<string, unknown>> {
  const errorText = await response.text()
  try {
    return JSON.parse(errorText) as Record<string, unknown>
  } catch {
    return { raw: errorText }
  }
}

/**
 * Maps Discord API HTTP status codes and runtime errors to concise, user-safe
 * messages without exposing raw API responses, tokens, or stack traces.
 */
export function formatSafeDiscordErrorMessage(error: unknown, status?: number): string {
  if (typeof status === 'number') {
    if (status === 404) return 'Thread or starter message not found in Discord'
    if (status === 403) return 'Missing Discord permissions'
    if (status === 401) return 'Discord authentication failed'
    if (status === 429) return 'Discord rate limit exceeded'
    if (status >= 500 && status <= 599) return 'Discord service temporarily unavailable'
    return `Discord API error (${status})`
  }

  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return 'Discord request timed out'
    }
    const msg = error.message
    if (SAFE_DISCORD_ERROR_MESSAGES.has(msg) || /^Discord API error \(\d{3}\)$/.test(msg)) {
      return msg
    }
    const statusMatch = msg.match(/:\s*(\d{3})\b/)
    if (statusMatch) {
      return formatSafeDiscordErrorMessage(undefined, Number(statusMatch[1]))
    }
    if (/\b404\b/i.test(msg)) return 'Thread or starter message not found in Discord'
    if (/\b403\b/i.test(msg)) return 'Missing Discord permissions'
    if (/\b401\b/i.test(msg)) return 'Discord authentication failed'
    if (/\b429\b/i.test(msg)) return 'Discord rate limit exceeded'
    if (/\b5\d\d\b/.test(msg)) return 'Discord service temporarily unavailable'
    if (/timeout|timed out/i.test(msg)) return 'Discord request timed out'
  }

  return 'Failed to update Discord thread'
}

function toSafeDiscordHttpUrl(rawUrl?: string): string | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    return trimmed
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/</g, '%3C')
      .replace(/>/g, '%3E')
  } catch {
    return null
  }
}

/**
 * Build concise, Discord-formatted "How to Sign Up" instructions for race
 * registration notifications, linking directly to the event page (when a valid
 * HTTP(S) URL is available) and optionally to the User Guide video.
 */
export function buildHowToSignUpInstructions(options?: {
  eventUrl?: string
  userGuideUrl?: string
  includeViewButtonHint?: boolean
}): string {
  const safeEventUrl = toSafeDiscordHttpUrl(options?.eventUrl)
  const safeUserGuideUrl = toSafeDiscordHttpUrl(options?.userGuideUrl)
  const includeViewButtonHint = options?.includeViewButtonHint ?? true

  let stepOne: string
  if (includeViewButtonHint && safeEventUrl) {
    stepOne = `1. Click **View Event** below (or open the [event page](${safeEventUrl})) and sign in with Discord.`
  } else if (includeViewButtonHint) {
    stepOne = '1. Click **View Event** below and sign in with Discord.'
  } else if (safeEventUrl) {
    stepOne = `1. Open the [event page](${safeEventUrl}) and sign in with Discord.`
  } else {
    stepOne = '1. Open the planner app and sign in with Discord.'
  }

  const lines = [
    stepOne,
    '2. First time? Link your iRacing Customer ID and agree to Team Expectations.',
    '3. Click **Register** on a timeslot and choose your car class.',
  ]

  if (safeUserGuideUrl) {
    lines.push(`📖 Need a walkthrough? Watch the [User Guide](${safeUserGuideUrl}).`)
  }

  return lines.join('\n')
}

/** Format a date in ISO format (YYYY-MM-DD) for Discord thread names. */
export function formatISODate(
  date: Date,
  options?: { locale?: string; timeZone?: string }
): string {
  const timeZone = options?.timeZone ?? 'America/Los_Angeles'

  // en-CA locale naturally uses YYYY-MM-DD format
  const formatter = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  })
  return formatter.format(date)
}

/** Format date as M/D (no year) using locale/timezone. */
export function formatMonthDay(
  date: Date,
  options?: { locale?: string; timeZone?: string }
): string {
  const locale = options?.locale ?? 'en-US'
  const timeZone = options?.timeZone ?? 'America/Los_Angeles'
  const formatter = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    day: 'numeric',
    timeZone,
  })
  return formatter.format(date)
}

export function chunkLines(lines: string[], maxLength = 1800) {
  const chunks: string[] = []
  let current = ''

  for (let line of lines) {
    // If the single line itself is longer than maxLength, it must be split
    if (line.length > maxLength) {
      // First push current if it has content
      if (current.length) {
        chunks.push(current)
        current = ''
      }

      // Split the long line into multiple chunks
      while (line.length > maxLength) {
        chunks.push(line.slice(0, maxLength))
        line = line.slice(maxLength)
      }
      current = line
      continue
    }

    const next = current.length ? `${current}\n${line}` : line
    if (next.length > maxLength) {
      chunks.push(current)
      current = line
    } else {
      current = next
    }
  }

  if (current.length) {
    chunks.push(current)
  }
  return chunks
}

export function normalizeSeriesName(name: string) {
  return name
    .replace(/\s[-–—]\s\d{4}.*$/i, '')
    .replace(/\s[-–—]\sSeason\s?\d+.*$/i, '')
    .replace(/\s[-–—]\sWeek\s?\d+.*$/i, '')
    .trim()
}

export interface DiscordEmbedLike {
  title?: string
  description?: string
  footer?: { text?: string }
  author?: { name?: string }
  fields?: Array<{ name?: string; value?: string }>
}

/**
 * Computes Discord's counted character length for a single embed
 * (title, description, footer text, author name, and field names/values).
 */
export function getDiscordEmbedCharCount(embed: DiscordEmbedLike): number {
  let total = 0
  if (embed.title) total += embed.title.length
  if (embed.description) total += embed.description.length
  if (embed.footer?.text) total += embed.footer.text.length
  if (embed.author?.name) total += embed.author.name.length
  if (embed.fields) {
    for (const field of embed.fields) {
      if (field.name) total += field.name.length
      if (field.value) total += field.value.length
    }
  }
  return total
}

export function clampDiscordText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  if (maxLength <= 3) return text.slice(0, Math.max(0, maxLength))
  return `${text.slice(0, maxLength - 3)}...`
}

export function formatEventDuration(minutes: number): string {
  const rounded = Math.round(minutes)
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`
  if (hours > 0) return `${hours}h`
  return `${mins}m`
}

export function formatOptionalEventDuration(durationMins?: number | null): string | null {
  if (typeof durationMins !== 'number' || !Number.isFinite(durationMins)) {
    return null
  }
  const rounded = Math.round(durationMins)
  if (rounded <= 0) {
    return null
  }
  return formatEventDuration(rounded)
}
