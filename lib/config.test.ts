import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NEW_EVENTS_DIGEST_CADENCE,
  DEFAULT_NEW_EVENTS_DIGEST_DAY,
  DEFAULT_NEW_EVENTS_DIGEST_HOUR,
  features,
  getClubName,
  getNewEventsDigestConfig,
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

describe('lib/config getNewEventsDigestConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns default daily 16:00 PT config when env vars are unset', () => {
    vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '')
    vi.stubEnv('APP_TIMEZONE', '')

    expect(getNewEventsDigestConfig()).toEqual({
      cadence: DEFAULT_NEW_EVENTS_DIGEST_CADENCE,
      hour: DEFAULT_NEW_EVENTS_DIGEST_HOUR,
      dayOfWeek: DEFAULT_NEW_EVENTS_DIGEST_DAY,
      timeZone: 'America/Los_Angeles',
    })
  })

  it('parses valid weekly overrides, boundary hours/days, whitespace, and case-insensitive cadence', () => {
    vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', '  WeEkLy ')
    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', ' 0 ')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', ' 6 ')
    vi.stubEnv('APP_TIMEZONE', ' America/New_York ')

    expect(getNewEventsDigestConfig()).toEqual({
      cadence: 'weekly',
      hour: 0,
      dayOfWeek: 6,
      timeZone: 'America/New_York',
    })

    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '23')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '0')
    expect(getNewEventsDigestConfig()).toMatchObject({ hour: 23, dayOfWeek: 0 })
  })

  it('falls back safely on invalid cadence, out-of-range numbers, floats, or non-numeric strings', () => {
    vi.stubEnv('NEW_EVENTS_DIGEST_CADENCE', 'hourly')
    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '24')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '-1')

    expect(getNewEventsDigestConfig()).toMatchObject({
      cadence: 'daily',
      hour: 16,
      dayOfWeek: 1,
    })

    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '12.5')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '7')
    expect(getNewEventsDigestConfig()).toMatchObject({ hour: 16, dayOfWeek: 1 })

    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', 'not-a-number')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', 'Monday')
    expect(getNewEventsDigestConfig()).toMatchObject({ hour: 16, dayOfWeek: 1 })

    vi.stubEnv('NEW_EVENTS_DIGEST_HOUR', '-0')
    vi.stubEnv('NEW_EVENTS_DIGEST_DAY', '-0')
    vi.stubEnv('APP_TIMEZONE', 'Not/A_Real_Zone')
    const normalized = getNewEventsDigestConfig()
    expect(Object.is(normalized.hour, 0)).toBe(true)
    expect(Object.is(normalized.dayOfWeek, 0)).toBe(true)
    expect(normalized.timeZone).toBe('America/Los_Angeles')
  })
})
