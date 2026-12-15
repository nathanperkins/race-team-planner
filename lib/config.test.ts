import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  features,
  getClubName,
  isIRacePlanSyncEnabledForRequest,
  normalizeClubName,
} from './config'

describe('lib/config CLUB_NAME helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('normalizes empty, whitespace-only, and nullish values to null', () => {
    expect(normalizeClubName(undefined)).toBeNull()
    expect(normalizeClubName(null)).toBeNull()
    expect(normalizeClubName('')).toBeNull()
    expect(normalizeClubName('   \t\n  ')).toBeNull()
  })

  it('trims non-empty club names', () => {
    expect(normalizeClubName('  SRG  ')).toBe('SRG')
    expect(normalizeClubName('Apex Motorsport')).toBe('Apex Motorsport')
  })

  it('reads CLUB_NAME dynamically from process.env', () => {
    vi.stubEnv('CLUB_NAME', '')
    expect(getClubName()).toBeNull()

    vi.stubEnv('CLUB_NAME', '   ')
    expect(getClubName()).toBeNull()

    vi.stubEnv('CLUB_NAME', ' Apex ')
    expect(getClubName()).toBe('Apex')
  })
})

describe('lib/config iRacePlan sync request helper', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('ignores the dev E2E cookie override when features.mockAuth is false', () => {
    expect(features.mockAuth).toBe(false)

    vi.stubEnv('IRACEPLAN_API_KEY', '')
    expect(isIRacePlanSyncEnabledForRequest('1')).toBe(false)

    vi.stubEnv('IRACEPLAN_API_KEY', 'irp_prod_key')
    expect(isIRacePlanSyncEnabledForRequest('0')).toBe(true)
  })
})
