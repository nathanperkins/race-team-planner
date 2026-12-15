export const CURRENT_EXPECTATIONS_VERSION = 1
export const SESSION_VERSION = 1
export const ACCESS_TOKEN_MAX_AGE_MS = 60 * 60 * 1000 // 1 hour

export const features = {
  discordAuth: !!process.env.AUTH_DISCORD_ID,
  mockAuth: process.env.NODE_ENV === 'development' && !process.env.K_SERVICE,
  iracingSync: !!process.env.IRACING_CLIENT_ID,
  iraceplanSync: !!process.env.IRACEPLAN_API_KEY?.trim(),
  discordMembership: !!process.env.DISCORD_GUILD_ID && !!process.env.DISCORD_BOT_TOKEN,
  feedback: !!process.env.FEEDBACK_URL,
  userGuide: !!process.env.USER_GUIDE_URL,
} as const

export const E2E_IRACEPLAN_SYNC_COOKIE = '__e2e_iraceplan_sync'

export function normalizeClubName(value?: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export const appTitle = process.env.APP_TITLE || 'Race Team Planner (dev)'
export const appLocale = process.env.APP_LOCALE || 'en-US'
export const appTimeZone = process.env.APP_TIMEZONE || 'America/Los_Angeles'
export const feedbackUrl = process.env.FEEDBACK_URL
export const userGuideUrl = process.env.USER_GUIDE_URL

/** Reads `CLUB_NAME` dynamically at request time (trimmed, or `null` when unset). */
export function getClubName(): string | null {
  return normalizeClubName(process.env.CLUB_NAME)
}

/** Reads `IRACEPLAN_API_KEY` dynamically at runtime (trimmed, or `null` when unset). */
export function getIRacePlanApiKey(): string | null {
  const trimmed = process.env.IRACEPLAN_API_KEY?.trim()
  return trimmed ? trimmed : null
}

/** Returns true when `IRACEPLAN_API_KEY` is configured at runtime. */
export function isIRacePlanSyncEnabled(): boolean {
  return getIRacePlanApiKey() !== null
}

/**
 * Resolves whether iRacePlan auto-sync UI state is enabled for an incoming request.
 * In production, strictly reflects `isIRacePlanSyncEnabled()`.
 * Only in local development (`features.mockAuth`), allows an E2E cookie override
 * (`__e2e_iraceplan_sync=1|0`) so Playwright BDD can verify both UI states against
 * a single dev server without restarting.
 */
export function isIRacePlanSyncEnabledForRequest(e2eCookieValue?: string | null): boolean {
  if (features.mockAuth) {
    if (e2eCookieValue === '1') return true
    if (e2eCookieValue === '0') return false
  }
  return isIRacePlanSyncEnabled()
}
