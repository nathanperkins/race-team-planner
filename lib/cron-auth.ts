import { createHash, timingSafeEqual } from 'crypto'
import { OAuth2Client } from 'google-auth-library'
import { createLogger } from './logger'

const logger = createLogger('cron-auth')

const ALLOWED_OIDC_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])
const MAX_OIDC_TOKEN_LENGTH = 8192
const JWT_FORMAT_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

let cachedOAuth2Client: OAuth2Client | null = null

function getOAuth2Client(): OAuth2Client {
  if (!cachedOAuth2Client) {
    cachedOAuth2Client = new OAuth2Client()
  }
  return cachedOAuth2Client
}

export type CronAuthResult =
  | { authorized: true; method: 'oidc' | 'secret' }
  | {
      authorized: false
      reason:
        | 'missing_secret'
        | 'missing_oidc_config'
        | 'invalid_header'
        | 'mismatch'
        | 'invalid_oidc_token'
    }

function extractRawBearerToken(authHeader: string | null): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null
  }
  const providedToken = authHeader.slice('Bearer '.length)
  return providedToken.length > 0 ? providedToken : null
}

/**
 * Classifies google-auth-library verification failures into safe fixed labels
 * without echoing Error.message, which may embed raw JWT segments or payloads.
 */
function classifyOidcVerificationError(err: unknown): string {
  const message = err instanceof Error ? err.message.toLowerCase() : ''
  if (message.includes('token used too late') || message.includes('expired')) {
    return 'token_expired'
  }
  if (message.includes('token used too early')) {
    return 'token_not_yet_valid'
  }
  if (message.includes('recipient') || message.includes('audience')) {
    return 'invalid_audience'
  }
  if (message.includes('signature') || message.includes('pem') || message.includes('envelope')) {
    return 'invalid_signature'
  }
  if (message.includes('cert') || message.includes('fetch') || message.includes('network')) {
    return 'cert_fetch_failed'
  }
  return 'verification_failed'
}

/**
 * Verifies cron endpoint authorization.
 *
 * - When OIDC env vars (`CRON_OIDC_SERVICE_ACCOUNT_EMAIL` or `CRON_OIDC_AUDIENCE`) are configured
 *   (Cloud Run environments), exclusively verifies a Google-signed OIDC ID token and fails closed
 *   if OIDC config is incomplete or verification fails (static `CRON_SECRET` is not accepted).
 * - Otherwise (local development or pre-OIDC rollout), falls back to a fail-closed,
 *   constant-time SHA-256 comparison against `CRON_SECRET`.
 */
export async function verifyCronAuthorization(authHeader: string | null): Promise<CronAuthResult> {
  const expectedEmail = process.env.CRON_OIDC_SERVICE_ACCOUNT_EMAIL?.trim()
  const expectedAudience = process.env.CRON_OIDC_AUDIENCE?.trim()

  if (expectedEmail || expectedAudience) {
    if (!expectedEmail || !expectedAudience) {
      return { authorized: false, reason: 'missing_oidc_config' }
    }

    const idToken = extractRawBearerToken(authHeader)
    if (!idToken || idToken.length > MAX_OIDC_TOKEN_LENGTH || !JWT_FORMAT_REGEX.test(idToken)) {
      return { authorized: false, reason: 'invalid_header' }
    }

    try {
      const ticket = await getOAuth2Client().verifyIdToken({
        idToken,
        audience: expectedAudience,
      })
      const payload = ticket.getPayload()
      const emailMatches =
        typeof payload?.email === 'string' &&
        payload.email.toLowerCase() === expectedEmail.toLowerCase()

      if (
        !payload ||
        !payload.iss ||
        !ALLOWED_OIDC_ISSUERS.has(payload.iss) ||
        payload.email_verified !== true ||
        !emailMatches
      ) {
        logger.warn(
          {
            hasPayload: !!payload,
            hasValidIssuer: !!payload?.iss && ALLOWED_OIDC_ISSUERS.has(payload.iss),
            emailVerified: payload?.email_verified === true,
            emailMatches,
          },
          'Rejected cron OIDC token due to invalid claims'
        )
        return { authorized: false, reason: 'invalid_oidc_token' }
      }

      return { authorized: true, method: 'oidc' }
    } catch (err) {
      logger.warn(
        {
          errorName: err instanceof Error ? err.name : 'UnknownError',
          errorCategory: classifyOidcVerificationError(err),
        },
        'Failed to verify cron OIDC token'
      )
      return { authorized: false, reason: 'invalid_oidc_token' }
    }
  }

  const cronSecret = process.env.CRON_SECRET?.trim()
  if (!cronSecret) {
    return { authorized: false, reason: 'missing_secret' }
  }

  const providedToken = extractRawBearerToken(authHeader)
  if (!providedToken) {
    return { authorized: false, reason: 'invalid_header' }
  }

  const expectedDigest = createHash('sha256').update(cronSecret, 'utf8').digest()
  const providedDigest = createHash('sha256').update(providedToken, 'utf8').digest()

  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return { authorized: false, reason: 'mismatch' }
  }

  return { authorized: true, method: 'secret' }
}
