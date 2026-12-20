import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockLogger, resetMockLogger } from '@/lib/test-helpers/mock-logger'

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

import {
  extractSeasonRulesetMap,
  extractTrackCatalog,
  fetchIRacingChunks,
  type IRacingRawScheduleWeek,
  type IRacingRawSeason,
  IRACING_RETRY_MAX_RETRY_AFTER_MS,
  IRACING_RETRY_OPTIONS,
  IRACING_SEARCH_SERIES_MAX_RANGE_DAYS,
  IRacingApiError,
  parseRetryAfterMs,
  parseSubsessionResult,
  splitDateRangeChunks,
  transformSeasonsToEvents,
  validateIRacingChunkUrl,
  validateIRacingDataLink,
} from './iracing'

// Helper to build a minimal team-enabled season
function makeSeason(overrides: Partial<IRacingRawSeason> = {}): IRacingRawSeason {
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
function makeWeek(overrides: Partial<IRacingRawScheduleWeek> = {}): IRacingRawScheduleWeek {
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
      const season = makeSeason({ series_id: 1, season_id: 100, schedules: [week0, week2] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].raceWeekNum).toBe(1)
      expect(events[0].externalId).toBe('ir_1_100_w0')
      expect(events[1].raceWeekNum).toBe(3)
      expect(events[1].externalId).toBe('ir_1_100_w2')
    })

    it('leaves raceWeekNum undefined when race_week_num is missing or invalid', () => {
      const missingWeek = makeWeek({ race_week_num: undefined })
      const negativeWeek = makeWeek({ race_week_num: -1 })
      const season = makeSeason({ schedules: [missingWeek, negativeWeek] })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].name).toBe('Endurance Series')
      expect(events[0].raceWeekNum).toBeUndefined()
      expect(events[1].raceWeekNum).toBeUndefined()
    })

    it('normalizes null, undefined, and negative race_week_num to w0 in event and race externalIds', () => {
      const nullWeek = makeWeek({ race_week_num: null })
      const undefinedWeek = makeWeek({ race_week_num: undefined })
      const negativeWeek = makeWeek({ race_week_num: -1 })
      const season = makeSeason({
        series_id: 573,
        season_id: 6819,
        schedules: [nullWeek, undefinedWeek, negativeWeek],
      })
      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(3)
      for (const event of events) {
        expect(event.externalId).toBe('ir_573_6819_w0')
        expect(event.races.map((r) => r.externalId)).toEqual([
          'ir_573_6819_w0_s0',
          'ir_573_6819_w0_s1',
        ])
      }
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

  describe('iracingTrackId (schedule.track.track_id)', () => {
    it('extracts positive 32-bit integer track_id onto IRacingEvent', () => {
      const seasons = [
        makeSeason({
          series_id: 444,
          season_id: 5123,
          schedules: [
            makeWeek({
              track: {
                track_id: 192,
                track_name: 'Daytona International Speedway',
                config_name: 'Road Course',
              },
            }),
          ],
        }),
        makeSeason({
          series_id: 445,
          season_id: 5124,
          schedules: [
            makeWeek({
              track: {
                track_id: 2_147_483_647,
                track_name: 'Boundary Track',
                config_name: 'GP',
              },
            }),
          ],
        }),
      ]

      const events = transformSeasonsToEvents(seasons, NOW)
      expect(events).toHaveLength(2)
      expect(events[0].iracingTrackId).toBe(192)
      expect(events[1].iracingTrackId).toBe(2_147_483_647)
    })

    it('sets iracingTrackId to null when track_id is missing, non-positive, fractional, or exceeds 32-bit int max', () => {
      const invalidTrackIds = [undefined, null, 0, -42, 192.5, 2_147_483_648, Number.NaN]
      const seasons = invalidTrackIds.map((track_id, idx) =>
        makeSeason({
          series_id: 900 + idx,
          season_id: 9000 + idx,
          schedules: [
            makeWeek({
              track: { track_id, track_name: 'Daytona', config_name: 'Oval' },
            }),
          ],
        })
      )
      seasons.push(
        makeSeason({
          series_id: 999,
          season_id: 9999,
          schedules: [makeWeek({ track: null })],
        })
      )

      const events = transformSeasonsToEvents(seasons, NOW)
      expect(events).toHaveLength(invalidTrackIds.length + 1)
      for (const event of events) {
        expect(event.iracingTrackId).toBeNull()
      }
    })
  })

  describe('sportingRuleset (season.car_ruleset)', () => {
    it('extracts car_ruleset when present on a team season (e.g. NEC, IMSA)', () => {
      const necSeason = makeSeason({
        series_id: 275,
        season_id: 6236,
        car_ruleset: 'NEC',
        schedules: [makeWeek()],
      })
      const imsaSeason = makeSeason({
        series_id: 447,
        season_id: 6237,
        car_ruleset: 'imsa',
        schedules: [makeWeek()],
      })
      const events = transformSeasonsToEvents([necSeason, imsaSeason], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].sportingRuleset).toBe('NEC')
      expect(events[1].sportingRuleset).toBe('IMSA')
    })

    it('defaults to NONE (Global / Default) when car_ruleset is omitted or empty', () => {
      const omittedSeason = makeSeason({ schedules: [makeWeek()] })
      const nullSeason = makeSeason({
        series_id: 451,
        season_id: 6434,
        car_ruleset: null,
        schedules: [makeWeek()],
      })
      const events = transformSeasonsToEvents([omittedSeason, nullSeason], NOW)

      expect(events).toHaveLength(2)
      expect(events[0].sportingRuleset).toBe('NONE')
      expect(events[1].sportingRuleset).toBe('NONE')
    })

    it('preserves future safe car_ruleset tokens verbatim in uppercase', () => {
      const futureSeason = makeSeason({
        car_ruleset: 'wec_2027',
        schedules: [makeWeek()],
      })
      const events = transformSeasonsToEvents([futureSeason], NOW)

      expect(events).toHaveLength(1)
      expect(events[0].sportingRuleset).toBe('WEC_2027')
    })
  })

  describe('team season filtering', () => {
    it('matches all team-enabled special events and series regardless of naming format', () => {
      const seasonNames = [
        '2026 12 Hours of Sebring',
        '2026 Nurburgring 24 Hours',
        '2027 24 Hours of Daytona',
        '2026 24 Hours of Spa',
        '2026 6 Hours of the Glen',
        '2026 6 Hours of Road America',
        'GT3 Club Cup',
      ]

      const seasons = seasonNames.map((season_name, index) =>
        makeSeason({
          series_id: 500 + index,
          season_id: 6000 + index,
          season_name,
          driver_changes: true,
          max_team_drivers: 16,
          schedules: [makeWeek({ race_week_num: 0 })],
        })
      )

      const events = transformSeasonsToEvents(seasons, NOW)

      expect(events).toHaveLength(seasonNames.length)
      expect(events.map((e) => e.name)).toEqual(seasonNames)
    })

    it('matches seasons enabled via either driver_changes or max_team_drivers > 1', () => {
      const seasons = [
        makeSeason({
          series_id: 601,
          season_id: 7001,
          season_name: 'Driver Changes Only (Explicit 1)',
          driver_changes: true,
          max_team_drivers: 1,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 602,
          season_id: 7002,
          season_name: 'Driver Changes Only (Omitted Max)',
          driver_changes: true,
          max_team_drivers: undefined,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 603,
          season_id: 7003,
          season_name: 'Max Team Drivers Boundary (2)',
          driver_changes: false,
          max_team_drivers: 2,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 604,
          season_id: 7004,
          season_name: 'Max Team Drivers Without Flag',
          driver_changes: undefined,
          max_team_drivers: 4,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
      ]

      const events = transformSeasonsToEvents(seasons, NOW)

      expect(events.map((e) => e.name)).toEqual([
        'Driver Changes Only (Explicit 1)',
        'Driver Changes Only (Omitted Max)',
        'Max Team Drivers Boundary (2)',
        'Max Team Drivers Without Flag',
      ])
    })

    it('excludes solo-only seasons even when named like a special event', () => {
      const soloSeasons = [
        makeSeason({
          series_id: 701,
          season_id: 8001,
          season_name: '2026 Roar Before the 24',
          driver_changes: false,
          max_team_drivers: 1,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 702,
          season_id: 8002,
          season_name: 'iRacing Special Event - Solo Challenge',
          driver_changes: false,
          max_team_drivers: undefined,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 703,
          season_id: 8003,
          season_name: '2026 24 Hours of Daytona Solo',
          driver_changes: false,
          max_team_drivers: null,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 704,
          season_id: 8004,
          season_name: 'Solo Endurance Series',
          driver_changes: false,
          max_team_drivers: 0,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
        makeSeason({
          series_id: 705,
          season_id: 8005,
          season_name: 'Standard Solo Cup',
          driver_changes: undefined,
          max_team_drivers: 1,
          schedules: [makeWeek({ race_week_num: 0 })],
        }),
      ]

      const events = transformSeasonsToEvents(soloSeasons, NOW)

      expect(events).toEqual([])
    })
  })

  describe('full-season schedule horizon', () => {
    it('keeps upcoming weeks more than 30 days in the future while still excluding ended weeks', () => {
      const season = makeSeason({
        series_id: 573,
        season_id: 6820,
        season_name: 'GT Endurance Series',
        schedules: [
          makeWeek({
            race_week_num: 0,
            start_date: '2098-12-20T00:00:00Z',
            week_end_time: '2099-01-02T23:59:59Z', // ended 1s before NOW
            race_time_descriptors: [
              { session_minutes: 180, session_times: ['2098-12-26T14:00:00Z'] },
            ],
          }),
          makeWeek({
            race_week_num: 1,
            start_date: '2099-01-05T00:00:00Z', // +2d
            week_end_time: '2099-01-12T00:00:00Z',
            race_time_descriptors: [
              { session_minutes: 180, session_times: ['2099-01-09T14:00:00Z'] },
            ],
          }),
          makeWeek({
            race_week_num: 5,
            start_date: '2099-02-17T00:00:00Z', // +45d (> 30 days ahead)
            week_end_time: '2099-02-24T00:00:00Z',
            race_time_descriptors: [
              { session_minutes: 180, session_times: ['2099-02-21T14:00:00Z'] },
            ],
          }),
          makeWeek({
            race_week_num: 10,
            start_date: '2099-03-25T00:00:00Z', // +81d (end of 12-week season)
            week_end_time: '2099-04-01T00:00:00Z',
            race_time_descriptors: [
              { session_minutes: 180, session_times: ['2099-03-29T14:00:00Z'] },
            ],
          }),
        ],
      })

      const events = transformSeasonsToEvents([season], NOW)

      expect(events).toHaveLength(3)
      expect(events.map((e) => e.externalId)).toEqual([
        'ir_573_6820_w1',
        'ir_573_6820_w5',
        'ir_573_6820_w10',
      ])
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
    let resolveOAuthStarted!: () => void
    const oauthStarted = new Promise<void>((resolve) => {
      resolveOAuthStarted = resolve
    })

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        oauthCalls += 1
        resolveOAuthStarted()
        return oauthDeferred
      }
      if (url.includes('/data/carclass/get')) {
        return new Response(JSON.stringify([{ car_class_id: 1, name: 'GT3', short_name: 'GT3' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/data/member/get')) {
        const parsed = new URL(url)
        const custId = Number(parsed.searchParams.get('cust_ids'))
        return new Response(
          JSON.stringify({
            members: [{ cust_id: custId, display_name: `Driver ${custId}`, licenses: [] }],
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

    await oauthStarted
    await Promise.resolve()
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
    expect(driver1?.displayName).toBe('Driver 101')
    expect(driver2?.displayName).toBe('Driver 102')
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

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeRawSubsessionPayload(overrides: Record<string, unknown> = {}) {
  return {
    subsession_id: 70123456,
    session_id: 234567890,
    series_id: 444,
    season_id: 5100,
    series_name: 'Daytona 24',
    season_name: 'Daytona 24',
    start_time: '2026-01-17T12:00:00Z',
    end_time: '2026-01-18T12:00:00Z',
    official_session: true,
    driver_changes: true,
    event_strength_of_field: 2450,
    event_laps_complete: 811,
    event_average_lap: 1_065_000,
    track: {
      track_id: 192,
      track_name: 'Daytona International Speedway',
      config_name: 'Road Course',
    },
    car_classes: [
      { car_class_id: 4029, name: 'GTP Class', short_name: 'GTP' },
      { car_class_id: 2708, name: 'GT3 Class', short_name: 'GT3' },
    ],
    session_results: [
      {
        simsession_number: -2,
        simsession_type: 3,
        simsession_type_name: 'Open Practice',
        results: [
          {
            team_id: -330963,
            display_name: 'Practice Entry Should Be Ignored',
            finish_position: 0,
            finish_position_in_class: 0,
            car_class_id: 2708,
            laps_complete: 10,
            incidents: 0,
            reason_out_id: 0,
            reason_out: 'Running',
            driver_results: [],
          },
        ],
      },
      {
        simsession_number: -1,
        simsession_type: 4,
        simsession_type_name: 'Lone Qualifying',
        results: [],
      },
      {
        simsession_number: 0,
        simsession_type: 6,
        simsession_type_name: 'Race',
        results: [
          {
            team_id: -990001,
            display_name: 'GTP Leaders',
            finish_position: 0,
            finish_position_in_class: 0,
            car_class_id: 4029,
            car_id: 159,
            car_name: 'BMW M Hybrid V8',
            laps_complete: 811,
            incidents: 30,
            reason_out_id: 0,
            reason_out: 'Running',
            driver_results: [
              { cust_id: 1001, display_name: 'GTP Driver', laps_complete: 811, incidents: 30 },
            ],
          },
          {
            team_id: -990002,
            display_name: 'GTP Second',
            finish_position: 1,
            finish_position_in_class: 1,
            car_class_id: 4029,
            car_id: 159,
            car_name: 'BMW M Hybrid V8',
            laps_complete: 808,
            incidents: 45,
            reason_out_id: 0,
            reason_out: 'Running',
            driver_results: [
              { cust_id: 1002, display_name: 'GTP Driver 2', laps_complete: 808, incidents: 45 },
            ],
          },
          {
            team_id: -330963,
            display_name: 'Apex Racing Blue',
            finish_position: 2,
            finish_position_in_class: 0,
            car_class_id: 2708,
            car_class_name: 'GT3 Class',
            car_class_short_name: 'GT3',
            car_id: 169,
            car_name: 'Porsche 911 GT3 R (992)',
            laps_complete: 760,
            incidents: 22,
            reason_out_id: 0,
            reason_out: 'Running',
            driver_results: [
              { cust_id: 123456, display_name: 'Driver One', laps_complete: 400, incidents: 10 },
              { cust_id: 234567, display_name: 'Driver Two', laps_complete: 360, incidents: 12 },
              {
                cust_id: 345678,
                display_name: 'Registered Zero Lap Driver',
                laps_complete: 0,
                incidents: 0,
              },
            ],
          },
          {
            team_id: -330964,
            display_name: 'Apex Racing Red',
            finish_position: 3,
            finish_position_in_class: 1,
            car_class_id: 2708,
            car_id: 169,
            car_name: 'Porsche 911 GT3 R (992)',
            laps_complete: 200,
            incidents: 18,
            reason_out_id: 32,
            reason_out: 'Disconnected',
            driver_results: [
              { cust_id: 456789, display_name: 'Driver Four', laps_complete: 200, incidents: 18 },
            ],
          },
          {
            team_id: -330965,
            display_name: 'Apex Racing DQ',
            finish_position: 4,
            finish_position_in_class: 2,
            car_class_id: 2708,
            car_id: 169,
            car_name: 'Porsche 911 GT3 R (992)',
            laps_complete: 500,
            incidents: 120,
            reason_out_id: 14,
            reason_out: 'Disqualified',
            driver_results: [
              { cust_id: 567890, display_name: 'Driver Five', laps_complete: 500, incidents: 120 },
            ],
          },
        ],
      },
    ],
    ...overrides,
  }
}

describe('validateIRacingChunkUrl', () => {
  it('constructs and validates chunk URLs for trusted S3 and iRacing base URLs, including presigned S3 query strings', () => {
    const withSlash = validateIRacingChunkUrl(
      'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/search_series/',
      'a1b2c3d4_0.json'
    )
    expect(withSlash.toString()).toBe(
      'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/search_series/a1b2c3d4_0.json'
    )

    const withoutSlash = validateIRacingChunkUrl(
      'https://scorpio-assets.s3.amazonaws.com/cache/search_series',
      'chunk-1.json'
    )
    expect(withoutSlash.toString()).toBe(
      'https://scorpio-assets.s3.amazonaws.com/cache/search_series/chunk-1.json'
    )

    const presignedFile =
      '21ca52a30adc14.json?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20261204%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20261204T200000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=deadbeef'
    const presigned = validateIRacingChunkUrl(
      'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/search_series/',
      presignedFile
    )
    expect(presigned.origin).toBe('https://scorpio-assets.s3.us-east-1.amazonaws.com')
    expect(presigned.pathname).toBe('/cache/search_series/21ca52a30adc14.json')
    expect(presigned.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(presigned.searchParams.get('X-Amz-Signature')).toBe('deadbeef')
  })

  it('rejects untrusted base URLs, query/fragment bases, and malicious chunk filenames', () => {
    expect(() => validateIRacingChunkUrl('', '0.json')).toThrow()
    expect(() =>
      validateIRacingChunkUrl('http://scorpio-assets.s3.amazonaws.com/cache/', '0.json')
    ).toThrow()
    expect(() =>
      validateIRacingChunkUrl('https://169.254.169.254/latest/meta-data/', '0.json')
    ).toThrow()
    expect(() => validateIRacingChunkUrl('https://evil.example.com/cache/', '0.json')).toThrow()
    expect(() =>
      validateIRacingChunkUrl('https://scorpio-assets.s3.amazonaws.com/cache/?sig=abc', '0.json')
    ).toThrow()
    expect(() =>
      validateIRacingChunkUrl('https://scorpio-assets.s3.amazonaws.com/cache/#frag', '0.json')
    ).toThrow()

    const validBase = 'https://scorpio-assets.s3.amazonaws.com/cache/chunks/'
    const badFilenames = [
      '',
      '.',
      '..',
      '../secret.json',
      '../secret.json?X-Amz-Signature=abc',
      'foo..bar.json',
      'nested/chunk.json',
      'nested/chunk.json?X-Amz-Signature=abc',
      '/etc/passwd',
      '\\windows\\chunk.json',
      '//evil.example.com/chunk.json',
      'https://evil.example.com/chunk.json',
      'http://169.254.169.254/latest/meta-data/',
      '@evil.example.com',
      '@evil.example.com?X-Amz-Signature=abc',
      '?X-Amz-Signature=abc',
      'chunk.json?',
      'chunk.json?a=1?b=2',
      'chunk.json?a=1#frag',
      'chunk.json#frag',
      'chunk.json?a=1\nb=2',
      'chunk.json?a=1\\b=2',
      '%2e%2e%2fsecret.json',
      'chunk 0.json',
    ]

    for (const fileName of badFilenames) {
      expect(() => validateIRacingChunkUrl(validBase, fileName)).toThrow()
    }
  })
})

describe('fetchIRacingChunks', () => {
  beforeEach(() => {
    resetMockLogger()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns an empty array without calling fetch when chunk_info is missing or empty', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchIRacingChunks(null)).toEqual([])
    expect(await fetchIRacingChunks(undefined)).toEqual([])
    expect(
      await fetchIRacingChunks({
        base_download_url: '',
        chunk_file_names: [],
        num_chunks: 0,
        rows: 0,
      })
    ).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('merges multiple chunks in manifest order with bounded concurrency, redirect error, timeout signal, and no auth header', async () => {
    const base = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/results/'
    const files = ['c0.json', 'c1.json', 'c2.json', 'c3.json', 'c4.json', 'c5.json']
    let activeFetches = 0
    let maxActiveFetches = 0
    const seenHeaders: Array<HeadersInit | undefined> = []

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      expect(init?.redirect).toBe('error')
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      seenHeaders.push(init?.headers)

      activeFetches += 1
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches)

      const chunkIdx = Number(url.match(/c(\d+)\.json$/)?.[1])
      // Earlier chunks resolve slower to verify output ordering is preserved by index
      await new Promise((resolve) => setTimeout(resolve, (files.length - chunkIdx) * 5))
      activeFetches -= 1

      return jsonResponse([{ id: chunkIdx * 10 }, { id: chunkIdx * 10 + 1 }])
    })
    vi.stubGlobal('fetch', fetchMock)

    const rows = await fetchIRacingChunks<{ id: number }>(
      {
        base_download_url: base,
        chunk_file_names: files,
        num_chunks: files.length,
        rows: files.length * 2,
      },
      { concurrency: 3 }
    )

    expect(fetchMock).toHaveBeenCalledTimes(files.length)
    expect(maxActiveFetches).toBe(3)
    expect(seenHeaders.every((h) => h === undefined)).toBe(true)
    expect(rows.map((r) => r.id)).toEqual([0, 1, 10, 11, 20, 21, 30, 31, 40, 41, 50, 51])
  })

  it('rejects bad chunk URLs or excess chunk counts before making any network requests', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['valid.json', '../traversal.json'],
        num_chunks: 2,
      })
    ).rejects.toThrow('Disallowed iRacing chunk filename')

    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://169.254.169.254/latest/meta-data/',
        chunk_file_names: ['0.json'],
        num_chunks: 1,
      })
    ).rejects.toThrow('Disallowed iRacing data link host')

    await expect(
      fetchIRacingChunks(
        {
          base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
          chunk_file_names: ['0.json', '1.json', '2.json'],
          num_chunks: 3,
        },
        { maxChunks: 2 }
      )
    ).rejects.toThrow('exceeds maximum allowed (2)')

    await expect(
      fetchIRacingChunks(
        {
          base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
          chunk_file_names: ['0.json'],
          num_chunks: 1,
          rows: 500,
        },
        { maxRows: 100 }
      )
    ).rejects.toThrow('exceeds maximum allowed (100)')

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects oversized chunk payloads exceeding maxRows during fetch', async () => {
    const fetchMock = vi.fn(async () => jsonResponse([{ id: 1 }, { id: 2 }, { id: 3 }]))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      fetchIRacingChunks(
        {
          base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
          chunk_file_names: ['0.json', '1.json'],
        },
        { maxRows: 5, concurrency: 1 }
      )
    ).rejects.toThrow('iRacing chunk row count (6) exceeds maximum allowed (5)')
  })

  it('rejects inconsistent chunk manifests and invalid options', async () => {
    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['0.json'],
        num_chunks: 2,
      })
    ).rejects.toThrow('Inconsistent iRacing chunk manifest')

    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: [],
        rows: 10,
      })
    ).rejects.toThrow('rows > 0 with no chunk files')

    await expect(
      fetchIRacingChunks({
        base_download_url: '',
        chunk_file_names: ['0.json'],
      })
    ).rejects.toThrow('Missing base_download_url')

    await expect(fetchIRacingChunks(null, { concurrency: 0 })).rejects.toThrow(
      'Invalid chunk concurrency'
    )
    await expect(fetchIRacingChunks(null, { maxChunks: 0 })).rejects.toThrow('Invalid maxChunks')
    await expect(fetchIRacingChunks(null, { maxRows: 0 })).rejects.toThrow('Invalid maxRows')
  })

  it('throws IRacingApiError on HTTP failure, aborts sibling fetches, and rejects non-array chunks', async () => {
    let siblingSignalAborted = false
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('c0.json')) {
        return jsonResponse({ error: 'forbidden' }, 403, 'Forbidden')
      }
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          siblingSignalAborted = true
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const chunkError = await fetchIRacingChunks(
      {
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['c0.json', 'c1.json'],
      },
      { concurrency: 2 }
    ).catch((err: unknown) => err)

    expect(chunkError).toBeInstanceOf(IRacingApiError)
    expect((chunkError as IRacingApiError).status).toBe(403)
    expect(siblingSignalAborted).toBe(true)

    const nonArrayFetch = vi.fn(async () => jsonResponse({ not: 'an array' }))
    vi.stubGlobal('fetch', nonArrayFetch)

    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['c0.json'],
      })
    ).rejects.toThrow('expected array')

    const timeoutFetch = vi.fn(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    vi.stubGlobal('fetch', timeoutFetch)

    await expect(
      fetchIRacingChunks({
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['c0.json'],
      })
    ).rejects.toThrow('timed out')
  })
})

describe('parseSubsessionResult', () => {
  it('parses a multi-class team Race simsession with 1-based positions, negative team IDs, class field sizes, and 0-lap drivers', () => {
    const result = parseSubsessionResult(makeRawSubsessionPayload())
    expect(result).not.toBeNull()
    if (!result) return

    expect(result.subsessionId).toBe(70123456)
    expect(result.sessionId).toBe(234567890)
    expect(result.seriesId).toBe(444)
    expect(result.seasonId).toBe(5100)
    expect(result.seriesName).toBe('Daytona 24')
    expect(result.trackName).toBe('Daytona International Speedway')
    expect(result.trackConfig).toBe('Road Course')
    expect(result.startTime).toBe('2026-01-17T12:00:00.000Z')
    expect(result.endTime).toBe('2026-01-18T12:00:00.000Z')
    expect(result.officialSession).toBe(true)
    expect(result.isTeamEvent).toBe(true)
    expect(result.eventStrengthOfField).toBe(2450)
    expect(result.eventLapsComplete).toBe(811)
    expect(result.raceDurationMins).toBe(1440) // 811 * 1,065,000 / 600,000 = 1439.525 -> 1440
    expect(result.carsOverall).toBe(5)
    expect(result.carsByClass).toEqual({ 4029: 2, 2708: 3 })
    expect(result.teamEntries).toHaveLength(5)

    // Verify 1st overall GTP team (0-based -> 1-based, class name resolved from top-level car_classes)
    const gtpWinner = result.teamEntries[0]
    expect(gtpWinner.iracingTeamId).toBe(-990001)
    expect(gtpWinner.carClassName).toBe('GTP Class')
    expect(gtpWinner.carClassShortName).toBe('GTP')
    expect(gtpWinner.finishPosition).toBe(1)
    expect(gtpWinner.finishPositionInClass).toBe(1)
    expect(gtpWinner.carsInClass).toBe(2)
    expect(gtpWinner.carsOverall).toBe(5)
    expect(gtpWinner.isFinished).toBe(true)
    expect(gtpWinner.isDisqualified).toBe(false)

    // Verify GT3 class winner with negative team_id and 0-lap registered driver preserved
    const gt3Winner = result.teamEntries[2]
    expect(gt3Winner.iracingTeamId).toBe(-330963)
    expect(gt3Winner.teamName).toBe('Apex Racing Blue')
    expect(gt3Winner.finishPosition).toBe(3) // 2 + 1
    expect(gt3Winner.finishPositionInClass).toBe(1) // 0 + 1
    expect(gt3Winner.carsInClass).toBe(3) // Includes DNF + DQ cars in class
    expect(gt3Winner.carsOverall).toBe(5)
    expect(gt3Winner.incidents).toBe(22)
    expect(gt3Winner.lapsComplete).toBe(760)
    expect(gt3Winner.reasonOut).toBe('Running')
    expect(gt3Winner.reasonOutId).toBe(0)
    expect(gt3Winner.isFinished).toBe(true)
    expect(gt3Winner.isDisqualified).toBe(false)
    expect(gt3Winner.driverResults).toEqual([
      { custId: 123456, displayName: 'Driver One', lapsComplete: 400, incidents: 10 },
      { custId: 234567, displayName: 'Driver Two', lapsComplete: 360, incidents: 12 },
      {
        custId: 345678,
        displayName: 'Registered Zero Lap Driver',
        lapsComplete: 0,
        incidents: 0,
      },
    ])

    // Verify Disconnected DNF entry (real iRacing reason_out_id: 32 is "Disconnected")
    const dnfEntry = result.teamEntries[3]
    expect(dnfEntry.iracingTeamId).toBe(-330964)
    expect(dnfEntry.finishPosition).toBe(4)
    expect(dnfEntry.finishPositionInClass).toBe(2)
    expect(dnfEntry.reasonOut).toBe('Disconnected')
    expect(dnfEntry.reasonOutId).toBe(32)
    expect(dnfEntry.isFinished).toBe(false)
    expect(dnfEntry.isDisqualified).toBe(false)

    // Verify Disqualified entry
    const dqEntry = result.teamEntries[4]
    expect(dqEntry.iracingTeamId).toBe(-330965)
    expect(dqEntry.finishPosition).toBe(5)
    expect(dqEntry.finishPositionInClass).toBe(3)
    expect(dqEntry.reasonOut).toBe('Disqualified')
    expect(dqEntry.reasonOutId).toBe(14)
    expect(dqEntry.isFinished).toBe(false)
    expect(dqEntry.isDisqualified).toBe(true)
  })

  it('handles finish/DQ status edge cases including 0-lap DNS, Fair Share DQ, sparse fields, and duplicate drivers', () => {
    const raw = makeRawSubsessionPayload({
      session_results: [
        {
          simsession_number: 0,
          simsession_type: 6,
          results: [
            {
              team_id: -101,
              display_name: 'Code Only Running',
              finish_position: 0,
              finish_position_in_class: 0,
              car_class_id: 2708,
              laps_complete: 50,
              incidents: 4,
              reason_out_id: 0,
              driver_results: [
                { cust_id: 500, display_name: 'Dup Driver', laps_complete: 20, incidents: 1 },
                { cust_id: 500, display_name: 'Dup Driver', laps_complete: 30, incidents: 3 },
              ],
            },
            {
              team_id: -102,
              display_name: 'Text Only Running',
              finish_position: 1,
              finish_position_in_class: 1,
              car_class_id: 2708,
              laps_complete: 50,
              incidents: 2,
              reason_out: 'Running',
              driver_results: [],
            },
            {
              team_id: -103,
              display_name: 'Zero Lap Parked DNS',
              finish_position: 2,
              finish_position_in_class: 2,
              car_class_id: 2708,
              laps_complete: 0,
              incidents: 0,
              reason_out_id: 0,
              reason_out: 'Running',
              driver_results: [
                { cust_id: 501, display_name: 'DNS Driver', laps_complete: 0, incidents: 0 },
              ],
            },
            {
              team_id: -104,
              display_name: 'Fair Share DQ',
              finish_position: 3,
              finish_position_in_class: 3,
              car_class_id: 2708,
              laps_complete: 120,
              incidents: 6,
              reason_out_id: 35,
              reason_out: 'Disqualified - Fair Share',
              driver_results: [],
            },
            {
              team_id: -105,
              display_name: 'Short DQ Label',
              finish_position: 4,
              finish_position_in_class: 4,
              car_class_id: 2708,
              laps_complete: 10,
              incidents: 17,
              reason_out: 'DQ',
              driver_results: [],
            },
            {
              team_id: -106,
              display_name: 'Code 32 Disconnected (Not DQ)',
              finish_position: 5,
              finish_position_in_class: 5,
              car_class_id: 2708,
              laps_complete: 10,
              incidents: 4,
              reason_out_id: 32,
              reason_out: 'Disconnected',
              driver_results: [],
            },
            {
              team_id: -107,
              display_name: 'Missing Status',
              finish_position: 6,
              finish_position_in_class: 6,
              car_class_id: 2708,
              laps_complete: 10,
              incidents: 0,
              driver_results: [],
            },
            {
              team_id: -108,
              display_name: 'Contradictory Status',
              finish_position: 7,
              finish_position_in_class: 7,
              car_class_id: 2708,
              laps_complete: 10,
              incidents: 25,
              reason_out_id: 0,
              reason_out: 'Disqualified',
              driver_results: [],
            },
            {
              team_id: -109,
              display_name: 'Code 32 Without Text',
              finish_position: 8,
              finish_position_in_class: 8,
              car_class_id: 2708,
              laps_complete: 10,
              incidents: 4,
              reason_out_id: 32,
              driver_results: [],
            },
          ],
        },
      ],
    })

    const result = parseSubsessionResult(raw)
    expect(result).not.toBeNull()
    if (!result) return

    const byTeam = new Map(result.teamEntries.map((e) => [e.iracingTeamId, e]))

    expect(byTeam.get(-101)).toMatchObject({
      isFinished: true,
      isDisqualified: false,
      driverResults: [{ custId: 500, displayName: 'Dup Driver', lapsComplete: 50, incidents: 4 }],
    })
    expect(byTeam.get(-102)).toMatchObject({ isFinished: true, isDisqualified: false })
    // 0-lap car marked not finished for trophies/Dentistry, but driver preserved for Hall of Fame
    expect(byTeam.get(-103)).toMatchObject({
      isFinished: false,
      isDisqualified: false,
      driverResults: [{ custId: 501, displayName: 'DNS Driver', lapsComplete: 0, incidents: 0 }],
    })
    expect(byTeam.get(-104)).toMatchObject({ isFinished: false, isDisqualified: true })
    expect(byTeam.get(-105)).toMatchObject({ isFinished: false, isDisqualified: true })
    expect(byTeam.get(-106)).toMatchObject({ isFinished: false, isDisqualified: false })
    expect(byTeam.get(-107)).toMatchObject({ isFinished: false, isDisqualified: false })
    expect(byTeam.get(-108)).toMatchObject({ isFinished: false, isDisqualified: true })
    expect(byTeam.get(-109)).toMatchObject({ isFinished: false, isDisqualified: false })
  })

  it('derives raceDurationMins from lap stats, race_summary fallback, session_minutes fallback, or null', () => {
    // 6-hour race: 195 laps * 110.7692s = 360 mins
    const sixHour = parseSubsessionResult(
      makeRawSubsessionPayload({
        event_laps_complete: 195,
        event_average_lap: 1_107_692,
      })
    )
    expect(sixHour?.raceDurationMins).toBe(360)

    // Falls through -1 sentinel to race_summary values
    const fromSummary = parseSubsessionResult(
      makeRawSubsessionPayload({
        event_laps_complete: -1,
        event_average_lap: -1,
        race_summary: {
          laps_complete: 45,
          average_lap: 950_000,
          field_strength: 1900,
        },
        event_strength_of_field: -1,
      })
    )
    expect(fromSummary?.raceDurationMins).toBe(71)
    expect(fromSummary?.eventLapsComplete).toBe(45)
    expect(fromSummary?.eventStrengthOfField).toBe(1900)

    // Falls back to session_minutes when lap times unavailable
    const fromSessionMinutes = parseSubsessionResult(
      makeRawSubsessionPayload({
        event_laps_complete: 0,
        event_average_lap: -1,
        session_minutes: 180,
      })
    )
    expect(fromSessionMinutes?.raceDurationMins).toBe(180)

    // Returns null when no duration source is valid
    const noDuration = parseSubsessionResult(
      makeRawSubsessionPayload({
        event_laps_complete: 0,
        event_average_lap: 0,
        session_minutes: 0,
      })
    )
    expect(noDuration?.raceDurationMins).toBeNull()
  })

  it('handles solo race sessions, hosted sessions, heat races, and missing Race simsessions', () => {
    // Solo race: driver_changes=false, entries have cust_id and no team_id
    const solo = parseSubsessionResult(
      makeRawSubsessionPayload({
        driver_changes: false,
        session_results: [
          {
            simsession_number: 0,
            simsession_type: 6,
            results: [
              {
                cust_id: 11111,
                display_name: 'Solo Winner',
                finish_position: 0,
                finish_position_in_class: 0,
                car_class_id: 2708,
                laps_complete: 30,
                incidents: 2,
                reason_out_id: 0,
                reason_out: 'Running',
              },
              {
                cust_id: 22222,
                team_id: 22222,
                display_name: 'Solo Second',
                finish_position: 1,
                finish_position_in_class: 1,
                car_class_id: 2708,
                laps_complete: 30,
                incidents: 4,
                reason_out_id: 0,
                reason_out: 'Running',
              },
            ],
          },
        ],
      })
    )
    expect(solo?.isTeamEvent).toBe(false)
    expect(solo?.teamEntries).toEqual([])
    expect(solo?.soloEntries).toEqual([
      expect.objectContaining({
        iracingTeamId: 11111,
        teamName: 'Solo Winner',
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 2,
        carsOverall: 2,
        lapsComplete: 30,
        incidents: 2,
        isFinished: true,
        isDisqualified: false,
        driverResults: [
          { custId: 11111, displayName: 'Solo Winner', lapsComplete: 30, incidents: 2 },
        ],
      }),
      expect.objectContaining({
        iracingTeamId: 22222,
        teamName: 'Solo Second',
        finishPosition: 2,
        finishPositionInClass: 2,
        driverResults: [
          { custId: 22222, displayName: 'Solo Second', lapsComplete: 30, incidents: 4 },
        ],
      }),
    ])
    expect(solo?.carsOverall).toBe(2)
    expect(solo?.carsByClass).toEqual({ 2708: 2 })

    // Hosted session with series_id=0 and session_name
    const hosted = parseSubsessionResult(
      makeRawSubsessionPayload({
        series_id: 0,
        season_id: 0,
        series_name: '',
        season_name: '',
        session_name: 'Community 6h of Spa',
        official_session: false,
        event_strength_of_field: -1,
      })
    )
    expect(hosted?.seriesId).toBeNull()
    expect(hosted?.seasonId).toBeNull()
    expect(hosted?.sessionName).toBe('Community 6h of Spa')
    expect(hosted?.seriesName).toBe('Community 6h of Spa')
    expect(hosted?.officialSession).toBe(false)
    expect(hosted?.eventStrengthOfField).toBe(0)

    // Multiple Race simsessions (Heat + Main Feature): prefers simsession_number === 0
    const heats = parseSubsessionResult(
      makeRawSubsessionPayload({
        session_results: [
          {
            simsession_number: -1,
            simsession_type: 6,
            results: [
              {
                team_id: -777,
                display_name: 'Heat Entry',
                finish_position: 0,
                finish_position_in_class: 0,
                car_class_id: 2708,
                laps_complete: 10,
                incidents: 0,
                reason_out_id: 0,
                reason_out: 'Running',
                driver_results: [],
              },
            ],
          },
          {
            simsession_number: 0,
            simsession_type: 6,
            results: [
              {
                team_id: -888,
                display_name: 'Feature Winner',
                finish_position: 0,
                finish_position_in_class: 0,
                car_class_id: 2708,
                laps_complete: 50,
                incidents: 2,
                reason_out_id: 0,
                reason_out: 'Running',
                driver_results: [],
              },
            ],
          },
        ],
      })
    )
    expect(heats?.teamEntries.map((t) => t.iracingTeamId)).toEqual([-888])

    // Practice-only subsession (no simsession_type === 6) returns null
    expect(
      parseSubsessionResult(
        makeRawSubsessionPayload({
          session_results: [{ simsession_number: 0, simsession_type: 3, results: [] }],
        })
      )
    ).toBeNull()

    // Malformed payloads return null
    expect(parseSubsessionResult(null)).toBeNull()
    expect(parseSubsessionResult({ subsession_id: -5 })).toBeNull()
    expect(parseSubsessionResult(makeRawSubsessionPayload({ start_time: 'not-a-date' }))).toBeNull()
  })

  it('extracts deduplicated splitCount from associated_subsession_ids and returns null when missing or empty', () => {
    const multiSplit = parseSubsessionResult(
      makeRawSubsessionPayload({
        associated_subsession_ids: [
          80123456,
          80123457,
          80123458,
          80123457,
          80123459.5,
          -1,
          0,
          'bad',
        ],
      })
    )
    expect(multiSplit?.splitCount).toBe(3)

    const singleSplit = parseSubsessionResult(
      makeRawSubsessionPayload({
        associated_subsession_ids: [80123456],
      })
    )
    expect(singleSplit?.splitCount).toBe(1)

    const emptySplits = parseSubsessionResult(
      makeRawSubsessionPayload({
        associated_subsession_ids: [],
      })
    )
    expect(emptySplits?.splitCount).toBeNull()

    const allInvalidSplits = parseSubsessionResult(
      makeRawSubsessionPayload({
        associated_subsession_ids: [0, -1, 1.5, 'bad'],
      })
    )
    expect(allInvalidSplits?.splitCount).toBeNull()

    const nonArraySplits = parseSubsessionResult(
      makeRawSubsessionPayload({
        associated_subsession_ids: 'not-an-array',
      })
    )
    expect(nonArraySplits?.splitCount).toBeNull()

    const missingSplits = parseSubsessionResult(makeRawSubsessionPayload())
    expect(missingSplits?.splitCount).toBeNull()
  })
})

describe('searchSeriesResults and fetchSubsessionResult (network, auth, and dev mock mode)', () => {
  beforeEach(() => {
    vi.resetModules()
    resetMockLogger()
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('IRACING_CLIENT_ID', 'test-client-id')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'test-client-secret')
    vi.stubEnv('IRACING_USERNAME', 'driver@example.com')
    vi.stubEnv('IRACING_PASSWORD', 'secret-pass')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('searchSeriesResults queries /data/results/search_series and merges multi-chunk S3 rows', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      requestedUrls.push(url)

      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-123', expires_in: 3600 })
      }
      if (url.startsWith('https://members-ng.iracing.com/data/results/search_series?')) {
        expect(init?.headers).toEqual({ Authorization: 'Bearer tok-123' })
        expect(init?.redirect).toBe('error')
        return jsonResponse({
          type: 'search_series_results',
          data: {
            success: true,
            chunk_info: {
              base_download_url:
                'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/search_series/',
              chunk_file_names: [
                'chunk0.json?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=sig0',
                'chunk1.json',
              ],
              num_chunks: 2,
              rows: 2,
            },
          },
        })
      }
      if (url.includes('/chunk0.json?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=sig0')) {
        expect(init?.headers).toBeUndefined()
        expect(init?.redirect).toBe('error')
        return jsonResponse([
          {
            subsession_id: 70000001,
            session_id: 1001,
            series_id: 444,
            season_id: 5100,
            series_name: 'Daytona 24',
            track: { track_name: 'Daytona International Speedway', config_name: 'Road Course' },
            start_time: '2026-01-17T12:00:00Z',
            end_time: '2026-01-18T12:00:00Z',
            event_strength_of_field: 2600,
            official_session: true,
            driver_changes: true,
            event_type: 5,
            race_week_num: 0,
            num_drivers: 50,
            event_laps_complete: 820,
          },
        ])
      }
      if (url.endsWith('/chunk1.json')) {
        expect(init?.headers).toBeUndefined()
        return jsonResponse([
          {
            subsession_id: 70000002,
            series_id: 444,
            season_id: 5100,
            series_name: 'Daytona 24',
            track: { track_name: 'Daytona International Speedway' },
            start_time: '2026-01-17T16:00:00Z',
            event_strength_of_field: -1,
            official_session: true,
            driver_changes: true,
            race_week_num: 2,
          },
          { invalid_row: true },
        ])
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { searchSeriesResults } = await import('./iracing')
    const results = await searchSeriesResults({
      seriesId: 444,
      startRangeBegin: new Date('2026-01-17T11:30:00.500Z'),
      startRangeEnd: '2026-01-17T17:00:00.000Z',
      teamId: -330963,
    })

    const searchUrl = new URL(requestedUrls[1])
    expect(searchUrl.pathname).toBe('/data/results/search_series')
    expect(searchUrl.searchParams.get('series_id')).toBe('444')
    expect(searchUrl.searchParams.get('start_range_begin')).toBe('2026-01-17T11:30:00Z')
    expect(searchUrl.searchParams.get('start_range_end')).toBe('2026-01-17T17:00:00Z')
    expect(searchUrl.searchParams.get('event_types')).toBe('5')
    expect(searchUrl.searchParams.get('official_only')).toBe('true')
    expect(searchUrl.searchParams.get('team_id')).toBe('-330963')

    expect(results).toEqual([
      {
        subsessionId: 70000001,
        sessionId: 1001,
        seriesId: 444,
        seasonId: 5100,
        seriesName: 'Daytona 24',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        startTime: '2026-01-17T12:00:00.000Z',
        endTime: '2026-01-18T12:00:00.000Z',
        eventStrengthOfField: 2600,
        officialSession: true,
        driverChanges: true,
        eventType: 5,
        raceWeekNum: 1,
        numDrivers: 50,
        eventLapsComplete: 820,
      },
      {
        subsessionId: 70000002,
        sessionId: null,
        seriesId: 444,
        seasonId: 5100,
        seriesName: 'Daytona 24',
        trackName: 'Daytona International Speedway',
        trackConfig: null,
        startTime: '2026-01-17T16:00:00.000Z',
        endTime: null,
        eventStrengthOfField: 0,
        officialSession: true,
        driverChanges: true,
        eventType: null,
        raceWeekNum: 3,
        numDrivers: null,
        eventLapsComplete: null,
      },
    ])
  })

  it('searchSeriesResults validates inputs, handles empty chunks, and rejects unsuccessful envelopes', async () => {
    const { searchSeriesResults } = await import('./iracing')

    await expect(
      searchSeriesResults({
        startRangeBegin: '2026-01-17T12:00:00Z',
        startRangeEnd: '2026-01-17T13:00:00Z',
      })
    ).rejects.toThrow('At least one of seriesId, teamId, or custId must be provided')

    await expect(
      searchSeriesResults({
        seriesId: 0,
        startRangeBegin: '2026-01-17T12:00:00Z',
        startRangeEnd: '2026-01-17T13:00:00Z',
      })
    ).rejects.toThrow('Invalid seriesId')

    await expect(
      searchSeriesResults({
        seriesId: 444,
        startRangeBegin: 'not-a-date',
        startRangeEnd: '2026-01-17T13:00:00Z',
      })
    ).rejects.toThrow('Invalid startRangeBegin')

    await expect(
      searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-01-18T12:00:00Z',
        startRangeEnd: '2026-01-17T12:00:00Z',
      })
    ).rejects.toThrow('startRangeBegin must be before or equal to startRangeEnd')

    await expect(
      searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-01-17T12:00:00Z',
        startRangeEnd: '2026-01-17T13:00:00Z',
        teamId: 0,
      })
    ).rejects.toThrow('Invalid teamId')

    for (const badCustId of [0, -10, 1.5]) {
      await expect(
        searchSeriesResults({
          custId: badCustId,
          startRangeBegin: '2026-01-17T12:00:00Z',
          startRangeEnd: '2026-01-17T13:00:00Z',
        })
      ).rejects.toThrow('Invalid custId')
    }

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-123', expires_in: 3600 })
      }
      if (url.includes('official_only=false')) {
        return jsonResponse({
          type: 'search_series_results',
          data: {
            success: true,
            chunk_info: {
              base_download_url: '',
              chunk_file_names: [],
              num_chunks: 0,
              rows: 0,
            },
          },
        })
      }
      return jsonResponse({
        type: 'search_series_results',
        data: { success: false },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    expect(
      await searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-01-17T12:00:00Z',
        startRangeEnd: '2026-01-17T13:00:00Z',
        officialOnly: false,
      })
    ).toEqual([])

    await expect(
      searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-01-17T12:00:00Z',
        startRangeEnd: '2026-01-17T13:00:00Z',
      })
    ).rejects.toThrow('unsuccessful response')
  })

  it('searchSeriesResults supports custId-only and teamId-only queries and splits >89-day ranges with subsessionId deduplication', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      requestedUrls.push(url)

      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-multi', expires_in: 3600 })
      }

      if (url.startsWith('https://members-ng.iracing.com/data/results/search_series?')) {
        const parsed = new URL(url)
        const begin = parsed.searchParams.get('start_range_begin') ?? ''
        const chunkIndex = begin.startsWith('2026-01-01')
          ? 0
          : begin.startsWith('2026-03-31')
            ? 1
            : 2
        return jsonResponse({
          type: 'search_series_results',
          data: {
            success: true,
            chunk_info: {
              base_download_url: 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/multi/',
              chunk_file_names: [`chunk_${chunkIndex}.json`],
              num_chunks: 1,
              rows: 1,
            },
          },
        })
      }

      if (url.endsWith('/chunk_0.json')) {
        return jsonResponse([
          {
            subsession_id: 71000001,
            series_id: 444,
            season_id: 5100,
            series_name: 'Endurance Series',
            track: { track_name: 'Daytona International Speedway' },
            start_time: '2026-02-01T12:00:00Z',
            official_session: true,
            driver_changes: true,
          },
          {
            subsession_id: 71000002,
            series_id: 445,
            season_id: 5101,
            series_name: 'Boundary Race',
            track: { track_name: 'Sebring International Raceway' },
            start_time: '2026-03-31T00:00:00Z',
            official_session: true,
            driver_changes: true,
          },
        ])
      }

      if (url.endsWith('/chunk_1.json')) {
        return jsonResponse([
          // Duplicate subsessionId at chunk boundary must be deduplicated
          {
            subsession_id: 71000002,
            series_id: 445,
            season_id: 5101,
            series_name: 'Boundary Race',
            track: { track_name: 'Sebring International Raceway' },
            start_time: '2026-03-31T00:00:00Z',
            official_session: true,
            driver_changes: true,
          },
        ])
      }

      if (url.endsWith('/chunk_2.json')) {
        return jsonResponse([
          {
            subsession_id: 71000003,
            series_id: 0,
            season_id: 0,
            series_name: '',
            track: { track_name: 'Watkins Glen International' },
            start_time: '2026-07-10T12:00:00Z',
            official_session: true,
            driver_changes: false,
          },
        ])
      }

      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { searchSeriesResults } = await import('./iracing')

    // 200 days = 89d + 89d + 22d = 3 chunked search_series calls
    const results = await searchSeriesResults({
      custId: 555777,
      startRangeBegin: '2026-01-01T00:00:00Z',
      startRangeEnd: '2026-07-20T00:00:00Z',
    })

    const searchUrls = requestedUrls
      .filter((u) => u.includes('/data/results/search_series?'))
      .map((u) => new URL(u))

    expect(searchUrls).toHaveLength(3)
    for (const u of searchUrls) {
      expect(u.searchParams.has('series_id')).toBe(false)
      expect(u.searchParams.get('cust_id')).toBe('555777')
    }

    expect(results.map((r) => r.subsessionId)).toEqual([71000001, 71000002, 71000003])
    expect(results[2].seriesId).toBe(0)
    expect(results[2].seriesName).toBe('Unknown Series')

    // Direct splitDateRangeChunks checks
    const singleChunk = splitDateRangeChunks(
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-03-01T00:00:00Z')
    )
    expect(singleChunk).toHaveLength(1)
    expect(IRACING_SEARCH_SERIES_MAX_RANGE_DAYS).toBe(89)
  })

  it('fetchSubsessionResult follows validated S3 link, handles 404 as null, rejects SSRF links, and throws on 500 or link failures', async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-sub', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=70123456') {
        expect(init?.headers).toEqual({ Authorization: 'Bearer tok-sub' })
        return jsonResponse({
          link: 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/subsession_70123456.json?sig=abc',
        })
      }
      if (url.startsWith('https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/subsession_')) {
        expect(init?.headers).toBeUndefined()
        expect(init?.redirect).toBe('error')
        return jsonResponse(makeRawSubsessionPayload())
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=99999999') {
        return jsonResponse({ error: 'Not Found' }, 404, 'Not Found')
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=88888888') {
        return jsonResponse({ link: 'https://169.254.169.254/latest/meta-data/' })
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=77777777') {
        return jsonResponse({ error: 'Internal Error' }, 500, 'Internal Server Error')
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=66666666') {
        return jsonResponse({
          link: 'https://scorpio-assets.s3.amazonaws.com/cache/expired.json',
        })
      }
      if (url === 'https://scorpio-assets.s3.amazonaws.com/cache/expired.json') {
        return jsonResponse({ error: 'Expired' }, 404, 'Not Found')
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchSubsessionResult, IRacingApiError: FreshIRacingApiError } =
      await import('./iracing')

    // Invalid subsessionId rejected before any fetch
    for (const badId of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(fetchSubsessionResult(badId)).rejects.toThrow('Invalid subsessionId')
    }

    // Happy path
    const parsed = await fetchSubsessionResult(70123456)
    expect(parsed?.subsessionId).toBe(70123456)
    expect(parsed?.teamEntries).toHaveLength(5)

    // 404 on primary API endpoint returns null
    expect(await fetchSubsessionResult(99999999)).toBeNull()

    // SSRF link rejected
    await expect(fetchSubsessionResult(88888888)).rejects.toThrow(
      'Disallowed iRacing data link host'
    )

    // 500 on primary endpoint throws IRacingApiError
    await expect(fetchSubsessionResult(77777777)).rejects.toBeInstanceOf(FreshIRacingApiError)

    // 404 on signed S3 link throws IRacingApiError (not treated as missing subsession)
    await expect(fetchSubsessionResult(66666666)).rejects.toBeInstanceOf(FreshIRacingApiError)
  })

  it('returns deterministic mock fixtures in development when credentials are absent, and throws outside development', async () => {
    vi.stubEnv('IRACING_CLIENT_ID', '')
    vi.stubEnv('IRACING_CLIENT_SECRET', '')
    vi.stubEnv('IRACING_USERNAME', '')
    vi.stubEnv('IRACING_PASSWORD', '')

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    // Outside development: must throw missing credentials
    vi.stubEnv('NODE_ENV', 'production')
    const prodClient = await import('./iracing')
    await expect(
      prodClient.searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-02-07T12:00:00Z',
        startRangeEnd: '2026-02-08T00:00:00Z',
      })
    ).rejects.toThrow('Missing iRacing credentials.')
    await expect(prodClient.fetchSubsessionResult(70123456)).rejects.toThrow(
      'Missing iRacing credentials.'
    )

    // In development: deterministic mocks without calling fetch (including teamId/custId-only queries)
    vi.resetModules()
    vi.stubEnv('NODE_ENV', 'development')
    const devClient = await import('./iracing')

    const searchA = await devClient.searchSeriesResults({
      seriesId: 444,
      startRangeBegin: '2026-02-07T12:00:00Z',
      startRangeEnd: '2026-02-08T00:00:00Z',
    })
    const searchB = await devClient.searchSeriesResults({
      seriesId: 444,
      startRangeBegin: '2026-02-07T12:00:00Z',
      startRangeEnd: '2026-02-08T00:00:00Z',
    })
    expect(searchA).toEqual(searchB)
    expect(searchA).toHaveLength(1)
    expect(searchA[0].seriesId).toBe(444)

    const teamOnlyMock = await devClient.searchSeriesResults({
      teamId: -330963,
      startRangeBegin: '2026-02-07T12:00:00Z',
      startRangeEnd: '2026-02-08T00:00:00Z',
    })
    expect(teamOnlyMock).toHaveLength(1)
    expect(Number.isNaN(teamOnlyMock[0].subsessionId)).toBe(false)

    const custOnlyMock = await devClient.searchSeriesResults({
      custId: 123456,
      startRangeBegin: '2026-02-07T12:00:00Z',
      startRangeEnd: '2026-02-08T00:00:00Z',
    })
    expect(custOnlyMock).toHaveLength(1)
    expect(Number.isNaN(custOnlyMock[0].subsessionId)).toBe(false)

    const subA = await devClient.fetchSubsessionResult(70123456)
    const subB = await devClient.fetchSubsessionResult(70123456)
    expect(subA).toEqual(subB)
    expect(subA?.subsessionId).toBe(70123456)
    expect(subA?.isTeamEvent).toBe(true)
    expect(subA?.teamEntries.some((t) => t.iracingTeamId < 0)).toBe(true)
    expect(subA?.teamEntries.some((t) => t.driverResults.some((d) => d.lapsComplete === 0))).toBe(
      true
    )

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws authentication error in development when credentials are present but OAuth fails', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: 'invalid_client' }, 401, 'Unauthorized')
    )
    vi.stubGlobal('fetch', fetchMock)

    const { searchSeriesResults, fetchSubsessionResult } = await import('./iracing')
    await expect(
      searchSeriesResults({
        seriesId: 444,
        startRangeBegin: '2026-02-07T12:00:00Z',
        startRangeEnd: '2026-02-08T00:00:00Z',
      })
    ).rejects.toThrow('Authentication failed')
    await expect(fetchSubsessionResult(70123456)).rejects.toThrow('Authentication failed')
  })
})

describe('parseRetryAfterMs', () => {
  it('parses delay-seconds values and caps them at maxMs', () => {
    expect(parseRetryAfterMs('0')).toBe(0)
    expect(parseRetryAfterMs('2')).toBe(2_000)
    expect(parseRetryAfterMs('1.5')).toBe(1_500)
    expect(parseRetryAfterMs(' 3 ')).toBe(3_000)
    expect(parseRetryAfterMs('120')).toBe(IRACING_RETRY_MAX_RETRY_AFTER_MS)
    expect(parseRetryAfterMs('10', 4_000)).toBe(4_000)
  })

  it('parses future HTTP-date values, caps distant dates, and ignores past or invalid headers', () => {
    const nowMs = Date.parse('2026-05-01T12:00:00.000Z')
    expect(parseRetryAfterMs('Fri, 01 May 2026 12:00:03 GMT', 5_000, nowMs)).toBe(3_000)
    expect(parseRetryAfterMs('Fri, 01 May 2026 12:05:00 GMT', 5_000, nowMs)).toBe(5_000)
    expect(parseRetryAfterMs('Fri, 01 May 2026 11:59:55 GMT', 5_000, nowMs)).toBeNull()

    for (const invalid of [null, undefined, '', '   ', '-5', '+9999', 'NaN', 'Infinity', 'bogus']) {
      expect(parseRetryAfterMs(invalid, 5_000, nowMs)).toBeNull()
    }
  })
})

describe('transient iRacing API retry behavior', () => {
  beforeEach(() => {
    vi.resetModules()
    resetMockLogger()
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('IRACING_CLIENT_ID', 'test-client-id')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'test-client-secret')
    vi.stubEnv('IRACING_USERNAME', 'driver@example.com')
    vi.stubEnv('IRACING_PASSWORD', 'secret-pass')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each([
    [502, 'Bad Gateway'],
    [503, 'Service Unavailable'],
    [504, 'Gateway Timeout'],
    [429, 'Too Many Requests'],
  ])(
    'recovers after transient HTTP %i responses on the main iRacing API endpoint without leaking tokens',
    async (status, statusText) => {
      let apiCalls = 0
      const secretToken = 'super-secret-bearer-token'

      const fetchMock = vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: secretToken, expires_in: 3600 })
        }
        if (url === 'https://members-ng.iracing.com/data/carclass/get') {
          apiCalls += 1
          if (apiCalls <= 2) {
            return jsonResponse({ error: statusText }, status, statusText)
          }
          return jsonResponse([{ car_class_id: 42, name: 'GT3 Class', short_name: 'GT3' }])
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)

      const { fetchCarClasses } = await import('./iracing')
      const classes = await fetchCarClasses()

      expect(apiCalls).toBe(3)
      expect(classes).toEqual([{ carClassId: 42, name: 'GT3 Class', shortName: 'GT3' }])
      expect(mockLogger.warn).toHaveBeenCalledTimes(2)
      expect(mockLogger.warn).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          target: '/data/carclass/get',
          attempt: 1,
          retriesLeft: IRACING_RETRY_OPTIONS.retries,
          status,
        }),
        'Transient iRacing API error; retrying'
      )
      expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(secretToken)
    }
  )

  it('recovers after transient 502/503/504/429 failures on S3 signed data links without re-fetching primary API or logging presigned queries', async () => {
    let primaryCalls = 0
    let linkCalls = 0
    const secretSig = 'super-secret-s3-signature'
    const signedLink = `https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/subsession_70123456.json?X-Amz-Signature=${secretSig}`

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-link-retry', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=70123456') {
        primaryCalls += 1
        return jsonResponse({ link: signedLink })
      }
      if (url === signedLink) {
        expect(init?.headers).toBeUndefined()
        expect(init?.redirect).toBe('error')
        linkCalls += 1
        if (linkCalls === 1) return jsonResponse({ error: 'Bad Gateway' }, 502, 'Bad Gateway')
        if (linkCalls === 2)
          return jsonResponse({ error: 'Rate Limited' }, 429, 'Too Many Requests')
        if (linkCalls === 3) {
          return jsonResponse({ error: 'Gateway Timeout' }, 504, 'Gateway Timeout')
        }
        return jsonResponse(makeRawSubsessionPayload())
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchSubsessionResult } = await import('./iracing')
    const result = await fetchSubsessionResult(70123456)

    expect(primaryCalls).toBe(1)
    expect(linkCalls).toBe(4)
    expect(result?.subsessionId).toBe(70123456)
    expect(mockLogger.warn).toHaveBeenCalledTimes(3)

    const serializedWarnings = JSON.stringify(mockLogger.warn.mock.calls)
    expect(serializedWarnings).toContain(
      'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/subsession_70123456.json'
    )
    expect(serializedWarnings).not.toContain(secretSig)
    expect(serializedWarnings).not.toContain('tok-link-retry')
  })

  it('recovers after transient HTTP and timeout errors on S3 chunk fetches while preserving row order and counts', async () => {
    const chunkAttempts = new Map<string, number>()
    const secretSig = 'chunk-secret-sig'

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      expect(init?.headers).toBeUndefined()
      expect(init?.redirect).toBe('error')

      const count = (chunkAttempts.get(url) ?? 0) + 1
      chunkAttempts.set(url, count)

      if (url.includes('/c0.json')) {
        if (count === 1) return jsonResponse({ error: 'Bad Gateway' }, 502, 'Bad Gateway')
        if (count === 2)
          return jsonResponse({ error: 'Too Many Requests' }, 429, 'Too Many Requests')
        return jsonResponse([{ id: 1 }, { id: 2 }])
      }
      if (url.includes('/c1.json')) {
        if (count === 1) throw new DOMException('The operation timed out.', 'TimeoutError')
        if (count === 2)
          return jsonResponse({ error: 'Service Unavailable' }, 503, 'Service Unavailable')
        return jsonResponse([{ id: 3 }])
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const rows = await fetchIRacingChunks<{ id: number }>(
      {
        base_download_url: 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/results/',
        chunk_file_names: [`c0.json?X-Amz-Signature=${secretSig}`, 'c1.json'],
        num_chunks: 2,
        rows: 3,
      },
      { concurrency: 2, maxRows: 3 }
    )

    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(fetchMock).toHaveBeenCalledTimes(6)
    expect(mockLogger.warn).toHaveBeenCalledTimes(4)
    expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(secretSig)
  })

  it('recovers after transient network TypeError, TimeoutError, and AbortError, but fails fast on redirect errors', async () => {
    let transientCalls = 0
    let redirectCalls = 0

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-net', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/carclass/get') {
        transientCalls += 1
        if (transientCalls === 1) throw new TypeError('fetch failed')
        if (transientCalls === 2) throw new DOMException('The operation timed out.', 'TimeoutError')
        if (transientCalls === 3) throw new DOMException('This operation was aborted', 'AbortError')
        return jsonResponse([{ car_class_id: 1, name: 'GTP', short_name: 'GTP' }])
      }
      if (url.includes('/data/results/get?subsession_id=12345')) {
        redirectCalls += 1
        throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchCarClasses, fetchSubsessionResult } = await import('./iracing')

    const classes = await fetchCarClasses()
    expect(transientCalls).toBe(4)
    expect(classes).toEqual([{ carClassId: 1, name: 'GTP', shortName: 'GTP' }])
    expect(mockLogger.warn).toHaveBeenCalledTimes(3)

    resetMockLogger()
    await expect(fetchSubsessionResult(12345)).rejects.toThrow('fetch failed')
    expect(redirectCalls).toBe(1)
    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('honors Retry-After header on 429 and caps runaway Retry-After headers on 503', async () => {
    vi.useFakeTimers()

    let rateLimitedCalls = 0
    let overloadedCalls = 0

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-retry-after', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/carclass/get') {
        rateLimitedCalls += 1
        if (rateLimitedCalls === 1) {
          return new Response(JSON.stringify({ error: 'rate_limited' }), {
            status: 429,
            statusText: 'Too Many Requests',
            headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
          })
        }
        return jsonResponse([{ car_class_id: 7, name: 'LMP2', short_name: 'LMP2' }])
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=70123456') {
        overloadedCalls += 1
        if (overloadedCalls === 1) {
          return new Response(JSON.stringify({ error: 'overloaded' }), {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'application/json', 'Retry-After': '120' },
          })
        }
        return jsonResponse(makeRawSubsessionPayload())
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchCarClasses, fetchSubsessionResult } = await import('./iracing')

    // 429 with Retry-After: 2 -> waits 2,000ms
    const classesPromise = fetchCarClasses()
    await vi.advanceTimersByTimeAsync(1_999)
    expect(rateLimitedCalls).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await classesPromise).toEqual([{ carClassId: 7, name: 'LMP2', shortName: 'LMP2' }])
    expect(rateLimitedCalls).toBe(2)

    // 503 with Retry-After: 120 -> capped at IRACING_RETRY_MAX_RETRY_AFTER_MS (5,000ms)
    const subsessionPromise = fetchSubsessionResult(70123456)
    await vi.advanceTimersByTimeAsync(IRACING_RETRY_MAX_RETRY_AFTER_MS - 1)
    expect(overloadedCalls).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    const subsession = await subsessionPromise
    expect(subsession?.subsessionId).toBe(70123456)
    expect(overloadedCalls).toBe(2)
  })

  it('aborts an in-progress Retry-After sleep when a sibling chunk fails', async () => {
    vi.useFakeTimers()
    let c0Calls = 0
    let c1Calls = 0

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.endsWith('c0.json')) {
        c0Calls += 1
        return new Response(JSON.stringify({ error: 'rate_limited' }), {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
        })
      }
      if (url.endsWith('c1.json')) {
        c1Calls += 1
        return jsonResponse({ error: 'forbidden' }, 403, 'Forbidden')
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await fetchIRacingChunks(
      {
        base_download_url: 'https://scorpio-assets.s3.amazonaws.com/cache/',
        chunk_file_names: ['c0.json', 'c1.json'],
      },
      { concurrency: 2 }
    ).catch((err: unknown) => err)

    expect(error).toBeInstanceOf(IRacingApiError)
    expect((error as IRacingApiError).status).toBe(403)
    expect(c0Calls).toBe(1)
    expect(c1Calls).toBe(1)
  })

  it.each([
    [400, 'Bad Request'],
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [404, 'Not Found'],
  ])(
    'fails fast with 1 attempt (no retries) on non-retryable HTTP %i',
    async (status, statusText) => {
      let apiCalls = 0
      const fetchMock = vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: 'tok-failfast', expires_in: 3600 })
        }
        if (url === 'https://members-ng.iracing.com/data/carclass/get') {
          apiCalls += 1
          return jsonResponse({ error: statusText }, status, statusText)
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)

      const { fetchCarClasses, IRacingApiError: FreshIRacingApiError } = await import('./iracing')
      const err = await fetchCarClasses().catch((e: unknown) => e)

      expect(apiCalls).toBe(1)
      expect(mockLogger.warn).not.toHaveBeenCalled()
      expect(err).toBeInstanceOf(FreshIRacingApiError)
      expect((err as IRacingApiError).status).toBe(status)
      expect((err as IRacingApiError).statusText).toBe(statusText)
    }
  )

  it('fails fast with 1 attempt on SSRF-blocked signed link URLs without retrying or fetching the blocked host', async () => {
    let primaryCalls = 0
    let blockedCalls = 0

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-ssrf', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=88888888') {
        primaryCalls += 1
        return jsonResponse({ link: 'https://169.254.169.254/latest/meta-data/' })
      }
      blockedCalls += 1
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchSubsessionResult } = await import('./iracing')
    await expect(fetchSubsessionResult(88888888)).rejects.toThrow(
      'Disallowed iRacing data link host'
    )

    expect(primaryCalls).toBe(1)
    expect(blockedCalls).toBe(0)
    expect(mockLogger.warn).not.toHaveBeenCalled()
  })

  it('rethrows IRacingApiError with exact status and statusText after exhausting max retries', async () => {
    let apiCalls = 0
    let linkCalls = 0
    const signedLink = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/subsession_502.json'

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-exhaust', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/carclass/get') {
        apiCalls += 1
        return jsonResponse({ error: 'Bad Gateway' }, 502, 'Bad Gateway')
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=502502') {
        return jsonResponse({ link: signedLink })
      }
      if (url === signedLink) {
        linkCalls += 1
        return jsonResponse({ error: 'Bad Gateway' }, 502, 'Bad Gateway')
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const {
      fetchCarClasses,
      fetchSubsessionResult,
      IRacingApiError: FreshIRacingApiError,
    } = await import('./iracing')

    const apiError = await fetchCarClasses().catch((e: unknown) => e)
    expect(apiCalls).toBe(IRACING_RETRY_OPTIONS.retries + 1)
    expect(mockLogger.warn).toHaveBeenCalledTimes(IRACING_RETRY_OPTIONS.retries)
    expect(apiError).toBeInstanceOf(FreshIRacingApiError)
    expect((apiError as IRacingApiError).status).toBe(502)
    expect((apiError as IRacingApiError).statusText).toBe('Bad Gateway')

    resetMockLogger()
    const linkError = await fetchSubsessionResult(502502).catch((e: unknown) => e)
    expect(linkCalls).toBe(IRACING_RETRY_OPTIONS.retries + 1)
    expect(mockLogger.warn).toHaveBeenCalledTimes(IRACING_RETRY_OPTIONS.retries)
    expect(linkError).toBeInstanceOf(FreshIRacingApiError)
    expect((linkError as IRacingApiError).status).toBe(502)
    expect((linkError as IRacingApiError).statusText).toBe('Bad Gateway')
  })

  it('applies bounded exponential backoff in production mode and fails fast on S3 link 404', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.useFakeTimers()
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)

    let apiCalls = 0
    let link404Calls = 0
    const missingLink = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/missing.json'

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-prod-backoff', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/carclass/get') {
        apiCalls += 1
        if (apiCalls <= 2) {
          return jsonResponse({ error: 'Bad Gateway' }, 502, 'Bad Gateway')
        }
        return jsonResponse([{ car_class_id: 99, name: 'GT4', short_name: 'GT4' }])
      }
      if (url === 'https://members-ng.iracing.com/data/results/get?subsession_id=404404') {
        return jsonResponse({ link: missingLink })
      }
      if (url === missingLink) {
        link404Calls += 1
        return jsonResponse({ error: 'Not Found' }, 404, 'Not Found')
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      const {
        fetchCarClasses,
        fetchSubsessionResult,
        IRacingApiError: FreshIRacingApiError,
      } = await import('./iracing')

      // With Math.random() === 0, retry delays are 500ms then 1,000ms
      const classesPromise = fetchCarClasses()
      await vi.advanceTimersByTimeAsync(499)
      expect(apiCalls).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(apiCalls).toBe(2)
      await vi.advanceTimersByTimeAsync(999)
      expect(apiCalls).toBe(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(await classesPromise).toEqual([{ carClassId: 99, name: 'GT4', shortName: 'GT4' }])
      expect(apiCalls).toBe(3)

      // 404 on signed S3 link fails fast in 1 attempt
      resetMockLogger()
      const linkErr = await fetchSubsessionResult(404404).catch((e: unknown) => e)
      expect(link404Calls).toBe(1)
      expect(mockLogger.warn).not.toHaveBeenCalled()
      expect(linkErr).toBeInstanceOf(FreshIRacingApiError)
      expect((linkErr as IRacingApiError).status).toBe(404)
    } finally {
      randomSpy.mockRestore()
    }
  })
})

describe('extractSeasonRulesetMap & fetchSeasonsSportingRulesets', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    resetMockLogger()
    vi.stubEnv('IRACING_CLIENT_ID', 'cid')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'csecret')
    vi.stubEnv('IRACING_USERNAME', 'driver@example.com')
    vi.stubEnv('IRACING_PASSWORD', 'pw')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('extracts seasonId -> ruleset maps, defaulting omitted/blank car_ruleset to NONE and failing closed on invalid values', () => {
    const map = extractSeasonRulesetMap([
      { season_id: 6289, car_ruleset: 'IMSA' },
      { season_id: 6236, car_ruleset: 'nec' },
      { season_id: 6400 },
      { season_id: 6401, car_ruleset: null },
      { season_id: 6402, car_ruleset: '   ' },
      { season_id: 6403, car_ruleset: 'Bad Ruleset!' },
      { season_id: 6404, car_ruleset: 12345 },
      { season_id: 0, car_ruleset: 'IMSA' },
      { season_id: -5, car_ruleset: 'IMSA' },
      null,
      'invalid-entry',
    ])

    expect(Array.from(map.entries())).toEqual([
      [6289, 'IMSA'],
      [6236, 'NEC'],
      [6400, 'NONE'],
      [6401, 'NONE'],
      [6402, 'NONE'],
      [6403, null],
      [6404, null],
    ])
    expect(extractSeasonRulesetMap(null).size).toBe(0)
  })

  it('fetches active and historical /data/series/seasons payloads via signed links', async () => {
    const activeLink = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/seasons-active.json'
    const q3Link = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/seasons-2026-q3.json'

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-seasons', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/series/seasons') {
        return jsonResponse({ link: activeLink })
      }
      if (url === activeLink) {
        return jsonResponse([{ season_id: 6236, car_ruleset: 'NEC' }, { season_id: 6500 }])
      }
      if (
        url ===
        'https://members-ng.iracing.com/data/series/seasons?season_year=2026&season_quarter=3'
      ) {
        return jsonResponse({ link: q3Link })
      }
      if (url === q3Link) {
        return jsonResponse([
          { season_id: 6436, car_ruleset: 'IMSA' },
          { season_id: 6442, car_ruleset: 'IMSA' },
        ])
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchSeasonsSportingRulesets } = await import('./iracing')

    const active = await fetchSeasonsSportingRulesets()
    expect(active.get(6236)).toBe('NEC')
    expect(active.get(6500)).toBe('NONE')

    const q3 = await fetchSeasonsSportingRulesets({ seasonYear: 2026, seasonQuarter: 3 })
    expect(q3.get(6436)).toBe('IMSA')
    expect(q3.get(6442)).toBe('IMSA')
  })

  it('validates year/quarter options, requires credentials, and rejects non-array responses', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-bad-payload', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/series/seasons') {
        return jsonResponse({ unexpected: true })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchSeasonsSportingRulesets } = await import('./iracing')

    await expect(fetchSeasonsSportingRulesets({ seasonYear: 2026 })).rejects.toThrow(
      /requires both seasonYear and seasonQuarter/i
    )
    await expect(
      fetchSeasonsSportingRulesets({ seasonYear: 2005, seasonQuarter: 1 })
    ).rejects.toThrow(/Invalid seasonYear/i)
    await expect(
      fetchSeasonsSportingRulesets({ seasonYear: 2026, seasonQuarter: 5 })
    ).rejects.toThrow(/Invalid seasonQuarter/i)

    await expect(fetchSeasonsSportingRulesets()).rejects.toThrow(/expected an array of seasons/i)

    vi.stubEnv('IRACING_PASSWORD', '')
    await expect(fetchSeasonsSportingRulesets()).rejects.toThrow(/Missing iRacing credentials/i)
  })
})

describe('extractTrackCatalog & fetchTrackCatalog', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    resetMockLogger()
    vi.stubEnv('IRACING_CLIENT_ID', 'cid')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'csecret')
    vi.stubEnv('IRACING_USERNAME', 'driver@example.com')
    vi.stubEnv('IRACING_PASSWORD', 'pw')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('extracts valid track entries, normalizes blank configs to null, preserves retired flag, deduplicates track_id, and skips invalid entries', () => {
    const entries = extractTrackCatalog([
      {
        track_id: 192,
        track_name: 'Daytona International Speedway',
        config_name: 'Road Course',
        retired: false,
      },
      { track_id: 192, track_name: 'Daytona Duplicate', config_name: 'Other', retired: true },
      { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: '   ' },
      {
        track_id: 252,
        track_name: 'Nürburgring Combined',
        track_config_name: '24h',
        retired: true,
      },
      { track_id: 0, track_name: 'Zero ID', config_name: 'GP' },
      { track_id: -5, track_name: 'Negative ID', config_name: 'GP' },
      { track_id: 2_147_483_648, track_name: 'Overflow ID', config_name: 'GP' },
      { track_id: 500, track_name: '   ', config_name: 'GP' },
      null,
      'not-a-track',
    ])

    expect(entries).toEqual([
      {
        track_id: 192,
        track_name: 'Daytona International Speedway',
        config_name: 'Road Course',
        retired: false,
      },
      {
        track_id: 219,
        track_name: 'Mount Panorama Circuit',
        config_name: null,
        retired: false,
      },
      {
        track_id: 252,
        track_name: 'Nürburgring Combined',
        config_name: '24h',
        retired: true,
      },
    ])
    expect(extractTrackCatalog(null)).toEqual([])
  })

  it('fetches /data/track/get via signed S3 link and rejects non-array responses or missing credentials', async () => {
    const tracksLink = 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/tracks.json'
    let returnBadPayload = false

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://oauth.iracing.com/oauth2/token') {
        return jsonResponse({ access_token: 'tok-tracks', expires_in: 3600 })
      }
      if (url === 'https://members-ng.iracing.com/data/track/get') {
        return returnBadPayload
          ? jsonResponse({ unexpected: true })
          : jsonResponse({ link: tracksLink })
      }
      if (url === tracksLink) {
        return jsonResponse([
          {
            track_id: 95,
            track_name: 'Sebring International Raceway',
            config_name: 'International',
            retired: false,
          },
          { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: '', retired: true },
        ])
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { fetchTrackCatalog } = await import('./iracing')

    const tracks = await fetchTrackCatalog()
    expect(tracks).toEqual([
      {
        track_id: 95,
        track_name: 'Sebring International Raceway',
        config_name: 'International',
        retired: false,
      },
      { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: null, retired: true },
    ])

    returnBadPayload = true
    await expect(fetchTrackCatalog()).rejects.toThrow(/expected an array of tracks/i)

    vi.stubEnv('IRACING_PASSWORD', '')
    await expect(fetchTrackCatalog()).rejects.toThrow(/Missing iRacing credentials/i)
  })
})

describe('runtime validation seams', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    resetMockLogger()
    vi.stubEnv('IRACING_CLIENT_ID', 'cid')
    vi.stubEnv('IRACING_CLIENT_SECRET', 'csecret')
    vi.stubEnv('IRACING_USERNAME', 'driver@example.com')
    vi.stubEnv('IRACING_PASSWORD', 'pw')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('validates OAuth responses, does not cache expires_in=0 tokens, sanitizes error logs, and parses rate limits', async () => {
    let oauthCalls = 0
    const modeQueue: Array<'empty' | 'whitespace' | 'zero-expiry' | 'rate-limit' | 'bad-json'> = [
      'empty',
      'whitespace',
      'zero-expiry',
      'zero-expiry',
      'rate-limit',
      'bad-json',
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL, init?: RequestInit) => {
        expect(init?.redirect).toBe('error')
        const mode = modeQueue[oauthCalls]
        oauthCalls += 1
        if (mode === 'empty') return jsonResponse({ access_token: '' })
        if (mode === 'whitespace') return jsonResponse({ access_token: '   ' })
        if (mode === 'zero-expiry')
          return jsonResponse({ access_token: 'tok-ephemeral', expires_in: 0 })
        if (mode === 'rate-limit') {
          return new Response(
            JSON.stringify({
              error: 'unauthorized_client',
              error_description: 'rate limit hit\nplease retry after 45 seconds',
            }),
            { status: 400, statusText: 'Bad Request' }
          )
        }
        return new Response('line1\nline2\u0007' + 'x'.repeat(250), {
          status: 500,
          statusText: 'Internal Server Error',
        })
      })
    )

    const { fetchAccessToken, getAccessToken } = await import('./iracing/client')

    expect(await fetchAccessToken('cid', 'csecret', 'u', 'p')).toBeNull()
    expect(await fetchAccessToken('cid', 'csecret', 'u', 'p')).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issuePaths: ['access_token'] }),
      'iRacing OAuth response failed schema validation'
    )

    // expires_in: 0 returns token without caching for 3600s
    expect(await getAccessToken()).toBe('tok-ephemeral')
    expect(await getAccessToken()).toBe('tok-ephemeral')
    expect(oauthCalls).toBe(4)

    // Rate limit parsed from non-OK OAuth JSON
    resetMockLogger()
    expect(await fetchAccessToken('cid', 'csecret', 'u', 'p')).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith({ retryAfterSeconds: '45' }, 'RATE LIMITED')

    // Malformed non-OK body truncated & stripped of control chars
    resetMockLogger()
    expect(await fetchAccessToken('cid', 'csecret', 'u', 'p')).toBeNull()
    const logCall = mockLogger.error.mock.calls.find((c) => c[1] === 'iRacing OAuth failed')
    expect(logCall).toBeDefined()
    const loggedText = (logCall?.[0] as { errorText: string }).errorText
    expect(loggedText.length).toBeLessThanOrEqual(200)
    expect(loggedText).not.toMatch(/[\n\u0007]/)
  })

  it('rejects non-/data/ endpoints and malformed/falsy link values in fetchFromIRacing', async () => {
    const responses: unknown[] = [
      { link: 123 },
      { link: '' },
      { link: false },
      { link: 0 },
      { link: '   ' },
      { link: null, payload: 'direct' },
    ]
    let idx = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(responses[idx++]))
    )

    const { fetchFromIRacing } = await import('./iracing/client')

    await expect(fetchFromIRacing('/oauth2/token', 'tok')).rejects.toThrow('must start with /data/')
    await expect(fetchFromIRacing('https://evil.example/data/x', 'tok')).rejects.toThrow(
      'must start with /data/'
    )
    await expect(fetchFromIRacing('/data/../secret', 'tok')).rejects.toThrow(
      'must start with /data/'
    )

    for (let i = 0; i < 5; i += 1) {
      await expect(fetchFromIRacing('/data/carclass/get', 'tok')).rejects.toThrow(
        'Invalid iRacing data link URL'
      )
    }

    // Explicit null link is treated as absent link and returned directly
    await expect(fetchFromIRacing('/data/carclass/get', 'tok')).resolves.toEqual({
      link: null,
      payload: 'direct',
    })
  })

  it('validates car classes, team info, team members, and driver stats per-item with safe warnings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: 'tok-catalog', expires_in: 3600 })
        }
        if (url === 'https://members-ng.iracing.com/data/carclass/get') {
          return jsonResponse([
            { car_class_id: 1, name: 'GT3', short_name: 'GT3' },
            { car_class_id: 'bad', name: 'Broken' },
          ])
        }
        if (url.includes('/data/team/get?team_id=-330963&include_licenses=true')) {
          return jsonResponse({
            team_name: 'Apex',
            owner_display_name: 'Owner',
            roster: [
              { cust_id: 10, display_name: 'Alice', owner: true },
              { cust_id: 11, display_name: null, name: 'Bob' },
              { cust_id: 12 },
              { cust_id: 0, display_name: 'Bad' },
            ],
          })
        }
        if (url.includes('/data/team/get?team_id=-404000&include_licenses=true')) {
          return jsonResponse({ roster: null })
        }
        if (url.includes('/data/team/get?team_id=-330963')) {
          return jsonResponse({ team_id: -330963, team_name: 'Apex' })
        }
        if (url.includes('/data/team/get?team_id=-999999')) {
          return jsonResponse({ team_id: 0, team_name: 'Invalid Zero' })
        }
        if (url.includes('/data/member/get?cust_ids=101')) {
          return jsonResponse({
            members: [
              {
                cust_id: 101,
                display_name: 'Driver',
                licenses: [
                  {
                    category_id: 5,
                    category_name: 'Sports Car',
                    license_level: 19,
                    safety_rating: 3.5,
                    cpi: null,
                    irating: null,
                    color: '0153db',
                    group_name: 'Class A',
                    group_id: 5,
                  },
                ],
              },
            ],
          })
        }
        if (url.includes('/data/member/get?cust_ids=999')) {
          return jsonResponse({ members: [{ cust_id: 0, display_name: 'Bad' }] })
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      })
    )

    const { fetchCarClasses, fetchDriverStats, fetchTeamInfo, fetchTeamMembers } =
      await import('./iracing')

    // Car classes mixed valid/invalid
    expect(await fetchCarClasses()).toEqual([{ carClassId: 1, name: 'GT3', shortName: 'GT3' }])
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ skippedCount: 1 }),
      'Skipped malformed iRacing car class entries'
    )

    // Team info negative ID accepted, team_id=0 rejected
    expect(await fetchTeamInfo(-330963)).toEqual({ teamId: -330963, teamName: 'Apex' })
    resetMockLogger()
    expect(await fetchTeamInfo(-999999)).toBeNull()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: -999999, issuePaths: ['team_id'] }),
      'Invalid iRacing team info payload'
    )

    // Team members roster: null and mixed valid/invalid
    expect(await fetchTeamMembers(-404000)).toEqual([])
    resetMockLogger()
    expect(await fetchTeamMembers(-330963)).toEqual([
      {
        custId: 10,
        displayName: 'Alice',
        teamName: 'Apex',
        ownerName: 'Owner',
        owner: true,
        admin: false,
      },
      {
        custId: 11,
        displayName: 'Bob',
        teamName: 'Apex',
        ownerName: 'Owner',
        owner: false,
        admin: false,
      },
      {
        custId: 12,
        displayName: 'Member 12',
        teamName: 'Apex',
        ownerName: 'Owner',
        owner: false,
        admin: false,
      },
    ])
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: -330963, skippedCount: 1, issuePaths: ['cust_id'] }),
      'Skipped malformed iRacing team member entries'
    )

    // Driver stats nullish non-essential license fields accepted, invalid member warns
    const stats = await fetchDriverStats(101)
    expect(stats?.licenses.sports_car.irating).toBe(0)
    expect(stats?.licenses.sports_car.proPromotable).toBe(false)
    resetMockLogger()
    expect(await fetchDriverStats(999)).toBeNull()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ custId: 999, issuePaths: ['members.0.cust_id'] }),
      'Invalid iRacing member payload'
    )
  })

  it('validates car classes non-array returns empty array with warning', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (String(input) === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: 'tok-cc', expires_in: 3600 })
        }
        return jsonResponse({ unexpected: true })
      })
    )

    const { fetchCarClasses } = await import('./iracing')
    expect(await fetchCarClasses()).toEqual([])
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Unexpected iRacing car classes response: expected array'
    )
  })

  it('validates seasons and individual schedule weeks in fetchSpecialEvents and preserves null ruleset on non-string car_ruleset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: 'tok-ev', expires_in: 3600 })
        }
        return jsonResponse([
          {}, // malformed empty season
          {
            series_id: 444,
            season_id: 5100,
            season_name: 'Endurance Series',
            driver_changes: true,
            car_ruleset: 12345,
            schedules: [
              { race_week_num: 0 }, // malformed week (missing start_date)
              {
                race_week_num: 1,
                start_date: '2099-01-01T00:00:00Z',
                week_end_time: '2099-01-08T00:00:00Z',
                race_time_limit: 120,
                track: { track_id: 192, track_name: 'Daytona' },
              },
            ],
          },
        ])
      })
    )

    const { fetchSpecialEvents } = await import('./iracing')
    const events = await fetchSpecialEvents()
    expect(events).toHaveLength(1)
    expect(events[0].track).toBe('Daytona')
    expect(events[0].sportingRuleset).toBeNull()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ skippedCount: 1 }),
      'Skipped malformed iRacing season entries'
    )
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ skippedCount: 1, issuePaths: ['start_date'] }),
      'Skipped malformed iRacing season schedule weeks'
    )
  })

  it('accepts unwrapped searchSeriesResults envelopes and rejects empty/null/invalid chunk_info envelopes', async () => {
    const payloads: unknown[] = [
      { success: true, chunk_info: { num_chunks: 0, rows: 0, chunk_file_names: [] } },
      { success: true, chunk_info: {} },
      {},
      { data: null },
    ]
    let idx = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (String(input) === 'https://oauth.iracing.com/oauth2/token') {
          return jsonResponse({ access_token: 'tok-search', expires_in: 3600 })
        }
        return jsonResponse(payloads[idx++])
      })
    )

    const { searchSeriesResults } = await import('./iracing')
    const params = {
      seriesId: 444,
      startRangeBegin: '2026-01-01T00:00:00Z',
      startRangeEnd: '2026-01-02T00:00:00Z',
    }

    await expect(searchSeriesResults(params)).resolves.toEqual([])
    await expect(searchSeriesResults(params)).rejects.toThrow(
      'Invalid iRacing series results search response'
    )
    await expect(searchSeriesResults(params)).rejects.toThrow(
      'Invalid iRacing series results search response'
    )
    await expect(searchSeriesResults(params)).rejects.toThrow(
      'Invalid iRacing series results search response'
    )
  })
})
