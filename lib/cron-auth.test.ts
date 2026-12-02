import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockVerifyIdToken = vi.fn()
const mockLoggerWarn = vi.fn()

vi.mock('google-auth-library', () => ({
  OAuth2Client: class MockOAuth2Client {
    verifyIdToken = (...args: unknown[]) => mockVerifyIdToken(...args)
  },
}))

vi.mock('./logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
    error: vi.fn(),
  }),
}))

import { verifyCronAuthorization } from './cron-auth'

describe('verifyCronAuthorization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('CRON_OIDC_SERVICE_ACCOUNT_EMAIL', '')
    vi.stubEnv('CRON_OIDC_AUDIENCE', '')
    vi.stubEnv('CRON_SECRET', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('CRON_SECRET fallback mode (local dev / pre-OIDC)', () => {
    it('fails closed when CRON_SECRET is unset or blank', async () => {
      vi.stubEnv('CRON_SECRET', '')
      expect(await verifyCronAuthorization(null)).toEqual({
        authorized: false,
        reason: 'missing_secret',
      })
      expect(await verifyCronAuthorization('Bearer ')).toEqual({
        authorized: false,
        reason: 'missing_secret',
      })
      expect(await verifyCronAuthorization('Bearer undefined')).toEqual({
        authorized: false,
        reason: 'missing_secret',
      })

      vi.stubEnv('CRON_SECRET', '   ')
      expect(await verifyCronAuthorization('Bearer    ')).toEqual({
        authorized: false,
        reason: 'missing_secret',
      })
    })

    it('rejects missing, malformed, or empty Bearer headers', async () => {
      vi.stubEnv('CRON_SECRET', 'super-secret-value')
      expect(await verifyCronAuthorization(null)).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Basic abc')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Bearer ')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
    })

    it('rejects mismatched tokens and accepts exact matches', async () => {
      vi.stubEnv('CRON_SECRET', 'super-secret-value')
      expect(await verifyCronAuthorization('Bearer wrong-secret')).toEqual({
        authorized: false,
        reason: 'mismatch',
      })
      expect(await verifyCronAuthorization('Bearer super-secret-value-extra')).toEqual({
        authorized: false,
        reason: 'mismatch',
      })
      expect(await verifyCronAuthorization('Bearer super-secret-value')).toEqual({
        authorized: true,
        method: 'secret',
      })
    })
  })

  describe('Google OIDC mode (Cloud Scheduler)', () => {
    const expectedEmail = 'iracing-team-planner-sched@my-project.iam.gserviceaccount.com'
    const expectedAudience = 'https://iracing-team-planner-123456.us-west1.run.app'

    beforeEach(() => {
      vi.stubEnv('CRON_OIDC_SERVICE_ACCOUNT_EMAIL', expectedEmail)
      vi.stubEnv('CRON_OIDC_AUDIENCE', expectedAudience)
      // Also set CRON_SECRET to prove static secret is NEVER accepted when OIDC is enabled
      vi.stubEnv('CRON_SECRET', 'legacy-static-secret')
    })

    it('fails closed when OIDC configuration is partial without falling back to CRON_SECRET', async () => {
      vi.stubEnv('CRON_OIDC_AUDIENCE', '')
      expect(await verifyCronAuthorization('Bearer legacy-static-secret')).toEqual({
        authorized: false,
        reason: 'missing_oidc_config',
      })

      vi.stubEnv('CRON_OIDC_SERVICE_ACCOUNT_EMAIL', '')
      vi.stubEnv('CRON_OIDC_AUDIENCE', expectedAudience)
      expect(await verifyCronAuthorization('Bearer legacy-static-secret')).toEqual({
        authorized: false,
        reason: 'missing_oidc_config',
      })
      expect(mockVerifyIdToken).not.toHaveBeenCalled()
    })

    it('rejects missing, malformed, oversized, or non-JWT Bearer tokens before hitting Google certs', async () => {
      expect(await verifyCronAuthorization(null)).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Basic abc')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Bearer ')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Bearer legacy-static-secret')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization('Bearer token with spaces')).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(await verifyCronAuthorization(`Bearer a.${'b'.repeat(9000)}.c`)).toEqual({
        authorized: false,
        reason: 'invalid_header',
      })
      expect(mockVerifyIdToken).not.toHaveBeenCalled()
    })

    it('accepts valid Google OIDC JWTs from either allowed Google issuer', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          aud: expectedAudience,
          email: expectedEmail.toUpperCase(),
          email_verified: true,
        }),
      })

      expect(await verifyCronAuthorization('Bearer header.payload.signature')).toEqual({
        authorized: true,
        method: 'oidc',
      })
      expect(mockVerifyIdToken).toHaveBeenCalledWith({
        idToken: 'header.payload.signature',
        audience: expectedAudience,
      })

      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          iss: 'accounts.google.com',
          aud: expectedAudience,
          email: expectedEmail,
          email_verified: true,
        }),
      })

      expect(await verifyCronAuthorization('Bearer header2.payload2.signature2')).toEqual({
        authorized: true,
        method: 'oidc',
      })
    })

    it('sanitizes verification errors and never logs raw JWT material', async () => {
      const rawToken = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJzZWNyZXQifQ.RAW_SIGNATURE_SECRET'
      mockVerifyIdToken.mockRejectedValue(new Error(`Invalid token signature: ${rawToken}`))

      expect(await verifyCronAuthorization(`Bearer ${rawToken}`)).toEqual({
        authorized: false,
        reason: 'invalid_oidc_token',
      })
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        { errorName: 'Error', errorCategory: 'invalid_signature' },
        'Failed to verify cron OIDC token'
      )
      expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain('RAW_SIGNATURE_SECRET')
      expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain(rawToken)
    })

    it('rejects tokens with missing payload, unverified email, wrong email, or unexpected issuer', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => undefined,
      })
      expect(await verifyCronAuthorization('Bearer hdr.empty.sig')).toEqual({
        authorized: false,
        reason: 'invalid_oidc_token',
      })

      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          email: expectedEmail,
          email_verified: false,
        }),
      })
      expect(await verifyCronAuthorization('Bearer hdr.unverified.sig')).toEqual({
        authorized: false,
        reason: 'invalid_oidc_token',
      })

      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          email: 'other-sa@other-project.iam.gserviceaccount.com',
          email_verified: true,
        }),
      })
      expect(await verifyCronAuthorization('Bearer hdr.wrongemail.sig')).toEqual({
        authorized: false,
        reason: 'invalid_oidc_token',
      })

      mockVerifyIdToken.mockResolvedValueOnce({
        getPayload: () => ({
          iss: 'https://evil.example.com',
          email: expectedEmail,
          email_verified: true,
        }),
      })
      expect(await verifyCronAuthorization('Bearer hdr.wrongiss.sig')).toEqual({
        authorized: false,
        reason: 'invalid_oidc_token',
      })
    })
  })
})
