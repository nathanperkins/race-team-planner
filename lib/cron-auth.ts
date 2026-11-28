import { createHash, timingSafeEqual } from 'crypto'

export type CronAuthResult =
  | { authorized: true }
  | { authorized: false; reason: 'missing_secret' | 'invalid_header' | 'mismatch' }

/**
 * Verifies a Bearer token against process.env.CRON_SECRET using a fail-closed,
 * constant-time SHA-256 digest comparison.
 */
export function verifyCronAuthorization(authHeader: string | null): CronAuthResult {
  const cronSecret = process.env.CRON_SECRET?.trim()
  if (!cronSecret) {
    return { authorized: false, reason: 'missing_secret' }
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { authorized: false, reason: 'invalid_header' }
  }

  const providedToken = authHeader.slice('Bearer '.length)
  if (!providedToken) {
    return { authorized: false, reason: 'invalid_header' }
  }

  const expectedDigest = createHash('sha256').update(cronSecret, 'utf8').digest()
  const providedDigest = createHash('sha256').update(providedToken, 'utf8').digest()

  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return { authorized: false, reason: 'mismatch' }
  }

  return { authorized: true }
}
