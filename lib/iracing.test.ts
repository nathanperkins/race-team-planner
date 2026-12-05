import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transformSeasonsToEvents, validateIRacingDataLink } from './iracing'

// Helper to build a minimal season that matches the "team endurance" criteria
function makeSeason(overrides: Record<string, unknown> = {}) {
  return {
    series_id: 1,
    season_id: 100,
    season_name: 'Endurance Series',
    driver_changes: true,
    max_team_drivers: 4,
    car_class_ids: [42],
    license_group: 4,
    schedule_description: 'Test endurance series',
    schedules: [],
    ...overrides,
  }
}

// Helper to build a schedule week with session_times
function makeWeek(overrides: Record<string, unknown> = {}) {
  return {
    race_week_num: 1,
    start_date: '2099-01-01T00:00:00Z',
    week_end_time: '2099-01-08T00:00:00Z',
    race_time_limit: 120,
    practice_length: 3,
    qualify_length: 8,
    warmup_length: 0,
    track: { track_name: 'Daytona', config_name: 'Oval' },
    race_time_descriptors: [
      {
        session_minutes: 134,
        session_times: ['2099-01-05T14:00:00Z', '2099-01-05T18:00:00Z'],
      },
    ],
    ...overrides,
  }
}

// A fixed "now" that falls between start_date and week_end_time
const NOW = new Date('2099-01-03T00:00:00Z')

describe('transformSeasonsToEvents', () => {
  describe('race end time', () => {
    it('uses session_minutes for race end time, not race_time_limit', () => {
      // session_minutes=134 (full session), race_time_limit=120 (race only)
      const season = makeSeason({ schedules: [makeWeek()] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(1)
      const race = events[0].races[0]
      const start = new Date(race.startTime)
      const end = new Date(race.endTime)
      const durationMs = end.getTime() - start.getTime()
      const durationMins = durationMs / 60000

      // Should be 134 (session_minutes), not 120 (race_time_limit)
      expect(durationMins).toBe(134)
    })

    it('falls back to race_time_limit for end time when session_minutes is missing', () => {
      const week = makeWeek({
        race_time_descriptors: [
          {
            // No session_minutes
            session_times: ['2099-01-05T14:00:00Z'],
          },
        ],
      })
      const season = makeSeason({ schedules: [week] })
      const events = transformSeasonsToEvents([season], NOW)

      const race = events[0].races[0]
      const durationMins =
        (new Date(race.endTime).getTime() - new Date(race.startTime).getTime()) / 60000

      // Falls back to race_time_limit=120
      expect(durationMins).toBe(120)
    })

    it('falls back to 60 min when neither session_minutes nor race_time_limit is set', () => {
      const week = makeWeek({
        race_time_limit: null,
        race_time_descriptors: [
          {
            session_times: ['2099-01-05T14:00:00Z'],
          },
        ],
      })
      const season = makeSeason({ schedules: [week] })
      const events = transformSeasonsToEvents([season], NOW)

      const race = events[0].races[0]
      const durationMins =
        (new Date(race.endTime).getTime() - new Date(race.startTime).getTime()) / 60000

      expect(durationMins).toBe(60)
    })
  })

  describe('durationMins (race duration for display)', () => {
    it('uses race_time_limit for durationMins, not session_minutes', () => {
      const season = makeSeason({ schedules: [makeWeek()] })
      const events = transformSeasonsToEvents([season], NOW)

      // durationMins should reflect the race length only (120), not the full session (134)
      expect(events[0].durationMins).toBe(120)
    })

    it('falls back to session_minutes for durationMins when race_time_limit is missing', () => {
      const week = makeWeek({ race_time_limit: null })
      const season = makeSeason({ schedules: [week] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events[0].durationMins).toBe(134)
    })
  })

  describe('fallback path (no session_times)', () => {
    it('uses session_minutes for end time when there are no session_times', () => {
      const week = makeWeek({
        race_time_descriptors: [
          {
            session_minutes: 134,
            // No session_times — triggers the fallback path
          },
        ],
      })
      const season = makeSeason({ schedules: [week] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(1)
      const race = events[0].races[0]
      const durationMins =
        (new Date(race.endTime).getTime() - new Date(race.startTime).getTime()) / 60000

      expect(durationMins).toBe(134)
    })
  })

  describe('event end time', () => {
    it('event endTime is the end of the last race (which uses session_minutes)', () => {
      const season = makeSeason({ schedules: [makeWeek()] })
      const events = transformSeasonsToEvents([season], NOW)

      // The last race starts at 18:00 and should end 134 min later = 20:14
      const expectedEnd = new Date('2099-01-05T18:00:00Z')
      expectedEnd.setMinutes(expectedEnd.getMinutes() + 134)

      expect(new Date(events[0].endTime).getTime()).toBe(expectedEnd.getTime())
    })
  })

  describe('raceWeekNum (1-based series week number)', () => {
    it('maps 0-based iRacing race_week_num to 1-based raceWeekNum (e.g., biweekly Week 3)', () => {
      const week0 = makeWeek({ race_week_num: 0 })
      const week2 = makeWeek({ race_week_num: 2 })
      const season = makeSeason({ schedules: [week0, week2] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].raceWeekNum).toBe(1)
      expect(events[1].raceWeekNum).toBe(3)
    })

    it('leaves raceWeekNum undefined when race_week_num is missing or invalid', () => {
      const missingWeek = makeWeek({ race_week_num: undefined })
      const negativeWeek = makeWeek({ race_week_num: -1 })
      const season = makeSeason({ schedules: [missingWeek, negativeWeek] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].raceWeekNum).toBeUndefined()
      expect(events[1].raceWeekNum).toBeUndefined()
    })
  })

  describe('seriesId and seasonId', () => {
    it('extracts positive integer series_id and season_id onto IRacingEvent up to 32-bit int max', () => {
      const seasons = [
        makeSeason({ series_id: 444, season_id: 5123, schedules: [makeWeek()] }),
        makeSeason({ series_id: 2_147_483_647, season_id: 1, schedules: [makeWeek()] }),
      ]
      const events = transformSeasonsToEvents(seasons, NOW)

      expect(events).toHaveLength(2)
      expect(events[0].seriesId).toBe(444)
      expect(events[0].seasonId).toBe(5123)
      expect(events[1].seriesId).toBe(2_147_483_647)
      expect(events[1].seasonId).toBe(1)
    })

    it('leaves seriesId and seasonId undefined when missing, non-positive, non-integer, or exceeding 32-bit int max', () => {
      const invalidSeasons = [
        makeSeason({ series_id: undefined, season_id: null, schedules: [makeWeek()] }),
        makeSeason({ series_id: 0, season_id: -5, schedules: [makeWeek()] }),
        makeSeason({ series_id: 12.5, season_id: 2_147_483_648, schedules: [makeWeek()] }),
      ]
      const events = transformSeasonsToEvents(invalidSeasons, NOW)

      expect(events).toHaveLength(3)
      for (const event of events) {
        expect(event.seriesId).toBeUndefined()
        expect(event.seasonId).toBeUndefined()
      }
    })
  })
})

describe('validateIRacingDataLink', () => {
  it('accepts HTTPS links hosted on iracing.com or AWS S3 amazonaws.com domains', () => {
    expect(
      validateIRacingDataLink('https://members-ng.iracing.com/data/chunk?sig=abc').hostname
    ).toBe('members-ng.iracing.com')
    expect(validateIRacingDataLink('https://iracing.com/data').hostname).toBe('iracing.com')
    expect(
      validateIRacingDataLink('https://members-data-chunks.s3.us-east-1.amazonaws.com/file.json')
        .hostname
    ).toBe('members-data-chunks.s3.us-east-1.amazonaws.com')
  })

  it('rejects non-HTTPS schemes, embedded credentials, metadata IPs, and untrusted hosts', () => {
    const disallowed = [
      'http://members-ng.iracing.com/data/chunk',
      'https://members-ng.iracing.com:8443/data/chunk',
      'https://.iracing.com/data',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1/admin',
      'https://[::1]/admin',
      'https://localhost/internal',
      'https://ec2-1-2-3-4.compute-1.amazonaws.com/evil',
      'https://evil.example.com/iracing.com',
      'https://notiracing.com/data',
      'https://user:pass@members-ng.iracing.com/data',
      'not-a-url',
    ]

    for (const url of disallowed) {
      expect(() => validateIRacingDataLink(url)).toThrow()
    }
  })
})

describe('getAccessToken coalescing', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('IRACING_CLIENT_ID', 'test-client')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'test-secret')
    vi.stubEnv('IRACING_USERNAME', 'test-user')
    vi.stubEnv('IRACING_PASSWORD', 'test-pass')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.unstubAllEnvs()
  })

  it('coalesces concurrent cold-start OAuth token requests into a single token POST', async () => {
    let oauthCalls = 0
    let resolveOAuth!: (res: Response) => void
    const oauthDeferred = new Promise<Response>((resolve) => {
      resolveOAuth = resolve
    })

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        oauthCalls += 1
        return oauthDeferred
      }
      if (url.includes('/data/carclass/get')) {
        return new Response(JSON.stringify([{ car_class_id: 1, name: 'GT3', short_name: 'GT3' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/data/member/get')) {
        return new Response(
          JSON.stringify({
            members: [{ cust_id: 101, display_name: 'Driver', licenses: [] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as typeof fetch

    const iracing = await import('./iracing')

    const pending = Promise.all([
      iracing.fetchCarClasses(),
      iracing.fetchDriverStats(101),
      iracing.fetchDriverStats(102),
    ])

    // Flush microtasks so all three callers reach getAccessToken before resolving OAuth
    await new Promise((r) => setTimeout(r, 10))
    expect(oauthCalls).toBe(1)

    resolveOAuth(
      new Response(JSON.stringify({ access_token: 'shared-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const [carClasses, driver1, driver2] = await pending
    expect(oauthCalls).toBe(1)
    expect(carClasses).toEqual([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    expect(driver1?.displayName).toBe('Driver')
    expect(driver2?.displayName).toBe('Driver')
  })

  it('clears in-flight token promise after an OAuth failure so subsequent calls can retry', async () => {
    let oauthCalls = 0
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        oauthCalls += 1
        if (oauthCalls === 1) {
          return new Response(JSON.stringify({ error: 'server_error' }), { status: 503 })
        }
        return new Response(JSON.stringify({ access_token: 'recovered-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/data/carclass/get')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as typeof fetch

    const iracing = await import('./iracing')

    await expect(iracing.fetchCarClasses()).rejects.toThrow('Authentication failed')
    expect(oauthCalls).toBe(1)

    const classes = await iracing.fetchCarClasses()
    expect(classes).toEqual([])
    expect(oauthCalls).toBe(2)
  })
})
