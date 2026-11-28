import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifyCronAuthorization } from './cron-auth'

describe('verifyCronAuthorization', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails closed when CRON_SECRET is unset or blank', () => {
    vi.stubEnv('CRON_SECRET', '')
    expect(verifyCronAuthorization(null)).toEqual({ authorized: false, reason: 'missing_secret' })
    expect(verifyCronAuthorization('Bearer ')).toEqual({
      authorized: false,
      reason: 'missing_secret',
    })
    expect(verifyCronAuthorization('Bearer undefined')).toEqual({
      authorized: false,
      reason: 'missing_secret',
    })

    vi.stubEnv('CRON_SECRET', '   ')
    expect(verifyCronAuthorization('Bearer    ')).toEqual({
      authorized: false,
      reason: 'missing_secret',
    })
  })

  it('rejects missing, malformed, or empty Bearer headers', () => {
    vi.stubEnv('CRON_SECRET', 'super-secret-value')
    expect(verifyCronAuthorization(null)).toEqual({ authorized: false, reason: 'invalid_header' })
    expect(verifyCronAuthorization('')).toEqual({ authorized: false, reason: 'invalid_header' })
    expect(verifyCronAuthorization('Basic abc')).toEqual({
      authorized: false,
      reason: 'invalid_header',
    })
    expect(verifyCronAuthorization('Bearer ')).toEqual({
      authorized: false,
      reason: 'invalid_header',
    })
  })

  it('rejects mismatched tokens and accepts exact matches', () => {
    vi.stubEnv('CRON_SECRET', 'super-secret-value')
    expect(verifyCronAuthorization('Bearer wrong-secret')).toEqual({
      authorized: false,
      reason: 'mismatch',
    })
    expect(verifyCronAuthorization('Bearer super-secret-value-extra')).toEqual({
      authorized: false,
      reason: 'mismatch',
    })
    expect(verifyCronAuthorization('Bearer super-secret-value')).toEqual({ authorized: true })
  })
})
