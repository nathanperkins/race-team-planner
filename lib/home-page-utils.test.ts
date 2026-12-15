import { describe, expect, it } from 'vitest'
import {
  buildHomeEventHref,
  buildHomeOpenSignups,
  buildHomePinnedEvents,
  buildHomeRecentHonors,
  buildHomeScheduleItems,
  formatHomeCountdown,
  resolveHomeRulesetBadge,
  resolveViewerHallOfFameStanding,
  sanitizeIRacePlanUrl,
  selectNextUpRegistration,
  type HomeOpenEventInput,
  type HomePinnedEventInput,
  type HomeRecentHonorInput,
  type HomeRegistrationInput,
} from './home-page-utils'
import type { HallOfFameParticipationInput } from './hall-of-fame-utils'

const NOW = new Date('2026-06-01T12:00:00.000Z')
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'

function makeRegistration(overrides: Partial<HomeRegistrationInput> = {}): HomeRegistrationInput {
  return {
    id: 'reg-1',
    raceId: 'race-1',
    teamId: 'team-red',
    carClass: { name: 'GT3 Class', shortName: 'GT3' },
    team: { id: 'team-red', name: 'Sim Racing Garage Red', alias: 'SRG Red' },
    raceTeam: {
      id: 'rt-1',
      teamId: 'team-red',
      discordThreadId: '1234567890',
      iracePlanUrl: 'https://iraceplan.com/plan/sebring-red',
      registrations: [
        {
          id: 'reg-2',
          userId: 'user-bob',
          user: {
            id: 'user-bob',
            name: 'Bob',
            image: 'https://cdn.discordapp.com/avatars/2/bob.png',
          },
        },
        {
          id: 'reg-1',
          userId: 'user-alice',
          user: {
            id: 'user-alice',
            name: 'Alice',
            image: 'https://cdn.discordapp.com/avatars/1/alice.png',
          },
        },
      ],
    },
    race: {
      id: 'race-1',
      startTime: new Date('2026-06-03T15:00:00.000Z'),
      endTime: new Date('2026-06-04T03:00:00.000Z'),
      event: {
        id: 'evt-sebring',
        name: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        durationMins: 720,
        sportingRuleset: 'IMSA',
        discordTeamThreads: null,
      },
    },
    ...overrides,
  }
}

describe('formatHomeCountdown', () => {
  it('returns Live now while the race is currently underway', () => {
    expect(formatHomeCountdown('2026-06-01T10:00:00.000Z', '2026-06-01T16:00:00.000Z', NOW)).toBe(
      'Live now'
    )
  })

  it('returns Starting soon when race starts in under 1 hour', () => {
    expect(formatHomeCountdown('2026-06-01T12:45:00.000Z', '2026-06-01T18:45:00.000Z', NOW)).toBe(
      'Starting soon'
    )
    expect(formatHomeCountdown('2026-06-01T12:00:30.000Z', '2026-06-01T18:00:30.000Z', NOW)).toBe(
      'Starting soon'
    )
  })

  it('formats hours and minutes when starting between 1h and 24h from now', () => {
    expect(formatHomeCountdown('2026-06-01T15:25:00.000Z', '2026-06-01T21:25:00.000Z', NOW)).toBe(
      'In 3h 25m'
    )
    expect(formatHomeCountdown('2026-06-01T16:00:00.000Z', '2026-06-01T22:00:00.000Z', NOW)).toBe(
      'In 4h'
    )
  })

  it('formats days and hours when starting 24h or more from now', () => {
    expect(formatHomeCountdown('2026-06-03T15:00:00.000Z', '2026-06-04T03:00:00.000Z', NOW)).toBe(
      'In 2d 3h'
    )
    expect(formatHomeCountdown('2026-06-04T12:00:00.000Z', '2026-06-04T18:00:00.000Z', NOW)).toBe(
      'In 3d'
    )
  })

  it('handles finished and invalid dates gracefully', () => {
    expect(formatHomeCountdown('2026-05-31T10:00:00.000Z', '2026-05-31T16:00:00.000Z', NOW)).toBe(
      'Finished'
    )
    expect(formatHomeCountdown('invalid', '2026-06-02T00:00:00.000Z', NOW)).toBe('Upcoming')
  })
})

describe('resolveHomeRulesetBadge & URL sanitizers', () => {
  it('omits null, empty, and NONE (Global/Default) rulesets and includes known specific rulesets', () => {
    expect(resolveHomeRulesetBadge(null)).toBeNull()
    expect(resolveHomeRulesetBadge(undefined)).toBeNull()
    expect(resolveHomeRulesetBadge('NONE')).toBeNull()

    const imsa = resolveHomeRulesetBadge('IMSA')
    expect(imsa).toMatchObject({ code: 'IMSA', shortLabel: 'IMSA', tone: 'accent' })

    const nec = resolveHomeRulesetBadge('NEC')
    expect(nec).toMatchObject({ code: 'NEC', shortLabel: 'NEC', tone: 'warning' })
  })

  it('sanitizes iRacePlan URLs and event hrefs strictly', () => {
    expect(sanitizeIRacePlanUrl('https://iraceplan.com/plan/abc')).toBe(
      'https://iraceplan.com/plan/abc'
    )
    expect(sanitizeIRacePlanUrl('https://evil.example.com/phish')).toBeNull()
    expect(sanitizeIRacePlanUrl('javascript:alert(1)')).toBeNull()

    expect(buildHomeEventHref('evt_123-abc')).toBe('/events?eventId=evt_123-abc')
    expect(buildHomeEventHref('../escape')).toBe('/events')
  })
})

describe('selectNextUpRegistration', () => {
  it('picks the soonest upcoming signup with crew, ruleset, Discord thread, and iRacePlan link', () => {
    const pastReg = makeRegistration({
      id: 'reg-past',
      raceId: 'race-past',
      race: {
        ...makeRegistration().race,
        id: 'race-past',
        startTime: new Date('2026-05-01T12:00:00.000Z'),
        endTime: new Date('2026-05-01T18:00:00.000Z'),
      },
    })
    const laterReg = makeRegistration({
      id: 'reg-later',
      raceId: 'race-later',
      race: {
        ...makeRegistration().race,
        id: 'race-later',
        startTime: new Date('2026-06-10T12:00:00.000Z'),
        endTime: new Date('2026-06-10T18:00:00.000Z'),
      },
    })
    const nextReg = makeRegistration()

    const result = selectNextUpRegistration([laterReg, pastReg, nextReg], {
      viewerUserId: 'user-alice',
      discordGuildId: '987654321',
      now: NOW,
    })

    expect(result).not.toBeNull()
    expect(result?.eventName).toBe('Sebring 12hr')
    expect(result?.countdownLabel).toBe('In 2d 3h')
    expect(result?.isLive).toBe(false)
    expect(result?.ruleset?.shortLabel).toBe('IMSA')
    expect(result?.team?.name).toBe('SRG Red')
    expect(result?.team?.crew.map((m) => m.name)).toEqual(['Alice', 'Bob'])
    expect(result?.team?.crew[0]?.isViewer).toBe(true)
    expect(result?.discordThreadHref).toBe('discord://-/channels/987654321/1234567890')
    expect(result?.iracePlanUrl).toBe('https://iraceplan.com/plan/sebring-red')

    // Mobile user-agent resolves directly to https://discord.com/channels/...
    const mobileResult = selectNextUpRegistration([nextReg], {
      viewerUserId: 'user-alice',
      discordGuildId: '987654321',
      userAgent: MOBILE_UA,
      now: NOW,
    })
    expect(mobileResult?.discordThreadHref).toBe(
      'https://discord.com/channels/987654321/1234567890'
    )
  })

  it('marks currently-running races as Live now with isLive: true', () => {
    const liveReg = makeRegistration({
      race: {
        ...makeRegistration().race,
        startTime: new Date('2026-06-01T10:00:00.000Z'),
        endTime: new Date('2026-06-01T18:00:00.000Z'),
      },
    })

    const result = selectNextUpRegistration([liveReg], {
      viewerUserId: 'user-alice',
      now: NOW,
    })

    expect(result).not.toBeNull()
    expect(result?.isLive).toBe(true)
    expect(result?.countdownLabel).toBe('Live now')
  })

  it('handles unassigned Next Up registrations cleanly (team: null, discordThreadHref: null)', () => {
    const unassignedReg = makeRegistration({
      teamId: null,
      team: null,
      raceTeam: null,
    })

    const result = selectNextUpRegistration([unassignedReg], {
      viewerUserId: 'user-alice',
      discordGuildId: '987654321',
      now: NOW,
    })

    expect(result).not.toBeNull()
    expect(result?.team).toBeNull()
    expect(result?.discordThreadHref).toBeNull()
    expect(result?.iracePlanUrl).toBeNull()
  })

  it('strips unsafe avatar URLs and includes manualDriver entries in crew lists', () => {
    const reg = makeRegistration({
      raceTeam: {
        id: 'rt-1',
        teamId: 'team-red',
        discordThreadId: null,
        iracePlanUrl: null,
        registrations: [
          {
            id: 'reg-1',
            userId: 'user-alice',
            user: {
              id: 'user-alice',
              name: 'Alice',
              image: 'https://evil.example.com/tracker.png',
            },
          },
          {
            id: 'reg-guest',
            userId: null,
            manualDriverId: 'manual-1',
            manualDriver: {
              id: 'manual-1',
              name: 'Guest Racer',
              image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=guest',
            },
          },
          {
            id: 'reg-guest-bad-img',
            userId: null,
            manualDriverId: 'manual-2',
            manualDriver: {
              id: 'manual-2',
              name: 'Bad Img Guest',
              image: 'javascript:alert(1)',
            },
          },
        ],
      },
    })

    const result = selectNextUpRegistration([reg], {
      viewerUserId: 'user-alice',
      now: NOW,
    })

    expect(result?.team?.crew).toEqual([
      { id: 'user-alice', name: 'Alice', image: null, isViewer: true },
      { id: 'manual-2', name: 'Bad Img Guest', image: null, isViewer: false },
      {
        id: 'manual-1',
        name: 'Guest Racer',
        image: 'https://api.dicebear.com/9.x/avataaars/svg?seed=guest',
        isViewer: false,
      },
    ])
  })

  it('falls back to legacy Event.discordTeamThreads and rejects unsafe iRacePlan URLs and Discord IDs', () => {
    const legacyReg = makeRegistration({
      raceTeam: {
        id: 'rt-1',
        teamId: 'team-red',
        discordThreadId: null,
        iracePlanUrl: 'http://iraceplan.com/insecure',
        registrations: [],
      },
      race: {
        ...makeRegistration().race,
        event: {
          ...makeRegistration().race.event,
          sportingRuleset: 'NONE',
          discordTeamThreads: { 'race-1': { 'team-red': 'legacy_thread_99' } },
        },
      },
    })

    const legacyResult = selectNextUpRegistration([legacyReg], {
      viewerUserId: 'user-alice',
      discordGuildId: 'guild_42',
      now: NOW,
    })

    expect(legacyResult?.ruleset).toBeNull()
    expect(legacyResult?.iracePlanUrl).toBeNull()
    expect(legacyResult?.discordThreadHref).toBe('discord://-/channels/guild_42/legacy_thread_99')

    // Unsafe guildId rejected
    const badGuildResult = selectNextUpRegistration([makeRegistration()], {
      viewerUserId: 'user-alice',
      discordGuildId: '../evil',
      now: NOW,
    })
    expect(badGuildResult?.discordThreadHref).toBeNull()

    // Unsafe threadId rejected
    const badThreadReg = makeRegistration({
      raceTeam: {
        id: 'rt-1',
        teamId: 'team-red',
        discordThreadId: '123?foo=bar',
        iracePlanUrl: null,
        registrations: [],
      },
    })
    const badThreadResult = selectNextUpRegistration([badThreadReg], {
      viewerUserId: 'user-alice',
      discordGuildId: 'guild_42',
      now: NOW,
    })
    expect(badThreadResult?.discordThreadHref).toBeNull()
  })

  it('returns null when there are no upcoming registrations', () => {
    const pastReg = makeRegistration({
      race: {
        ...makeRegistration().race,
        startTime: new Date('2026-05-01T12:00:00.000Z'),
        endTime: new Date('2026-05-01T18:00:00.000Z'),
      },
    })

    expect(selectNextUpRegistration([pastReg], { viewerUserId: 'user-alice', now: NOW })).toBeNull()
  })
})

describe('buildHomeScheduleItems', () => {
  it('returns up to 3 soonest signups with Assigned team / Open status, multi-overlap summaries, and overlaps beyond top 3', () => {
    const reg1 = makeRegistration({
      id: 'reg-1',
      raceId: 'race-1',
      race: {
        id: 'race-1',
        startTime: new Date('2026-06-02T12:00:00.000Z'),
        endTime: new Date('2026-06-02T20:00:00.000Z'),
        event: { id: 'evt-1', name: 'Event 1', track: 'Track 1' },
      },
    })
    const reg2 = makeRegistration({
      id: 'reg-2',
      raceId: 'race-2',
      teamId: null,
      team: null,
      raceTeam: null,
      race: {
        id: 'race-2',
        startTime: new Date('2026-06-02T14:00:00.000Z'), // Overlaps reg1 & reg2b
        endTime: new Date('2026-06-02T18:00:00.000Z'),
        event: { id: 'evt-2', name: 'Event 2', track: 'Track 2' },
      },
    })
    const reg2b = makeRegistration({
      id: 'reg-2b',
      raceId: 'race-2b',
      teamId: null,
      team: null,
      raceTeam: null,
      race: {
        id: 'race-2b',
        startTime: new Date('2026-06-02T16:00:00.000Z'), // Also overlaps reg1 & reg2
        endTime: new Date('2026-06-02T22:00:00.000Z'),
        event: { id: 'evt-2b', name: 'Event 2B', track: 'Track 2B' },
      },
    })
    const reg3 = makeRegistration({
      id: 'reg-3',
      raceId: 'race-3',
      teamId: null,
      team: null,
      raceTeam: null,
      race: {
        id: 'race-3',
        startTime: new Date('2026-06-05T12:00:00.000Z'),
        endTime: new Date('2026-06-05T18:00:00.000Z'),
        event: { id: 'evt-3', name: 'Event 3', track: 'Track 3' },
      },
    })
    // 5th registration overlaps reg3 — verifies full-set overlap detection
    const reg4 = makeRegistration({
      id: 'reg-4',
      raceId: 'race-4',
      race: {
        id: 'race-4',
        startTime: new Date('2026-06-05T17:00:00.000Z'),
        endTime: new Date('2026-06-05T21:00:00.000Z'),
        event: { id: 'evt-4', name: 'Event 4', track: 'Track 4' },
      },
    })

    const multiOverlapItems = buildHomeScheduleItems([reg2b, reg2, reg1], { now: NOW })
    expect(multiOverlapItems[0]).toMatchObject({
      eventName: 'Event 1',
      statusLabel: 'Assigned team',
      teamName: 'SRG Red',
      hasOverlap: true,
      overlapCount: 2,
      overlapSummary: 'Overlaps with Event 2 (+1 more)',
    })

    const itemsWithBeyondTop3 = buildHomeScheduleItems([reg4, reg2, reg3, reg1], { now: NOW })
    expect(itemsWithBeyondTop3).toHaveLength(3)
    expect(itemsWithBeyondTop3[1]).toMatchObject({
      eventName: 'Event 2',
      statusLabel: 'Open',
      teamName: null,
      hasOverlap: true,
    })
    expect(itemsWithBeyondTop3[2]).toMatchObject({
      eventName: 'Event 3',
      statusLabel: 'Open',
      hasOverlap: true,
      overlapSummary: 'Overlaps with Event 4',
    })
  })
})

describe('buildHomeOpenSignups', () => {
  it('orders up to 4 upcoming community events chronologically, deduplicates drivers across timeslots, and marks Signed up', () => {
    const events: HomeOpenEventInput[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `evt-${idx + 1}`,
      name: `Community Race ${idx + 1}`,
      track: `Track ${idx + 1}`,
      startTime: new Date(NOW.getTime() + (idx + 1) * 24 * 60 * 60_000),
      endTime: new Date(NOW.getTime() + (idx + 1) * 24 * 60 * 60_000 + 6 * 60 * 60_000),
      sportingRuleset: idx === 0 ? 'NEC' : idx === 1 ? 'NONE' : null,
      races: [
        {
          id: `race-${idx + 1}-a`,
          startTime: new Date(NOW.getTime() + (idx + 1) * 24 * 60 * 60_000),
          endTime: new Date(NOW.getTime() + (idx + 1) * 24 * 60 * 60_000 + 4 * 60 * 60_000),
          registrations:
            idx === 0
              ? [
                  { id: 'r1', userId: 'user-alice' },
                  { id: 'r2', userId: 'user-bob' },
                ]
              : [{ id: `r-${idx}`, userId: 'user-charlie' }],
        },
        ...(idx === 0
          ? [
              {
                id: 'race-1-b',
                startTime: new Date(NOW.getTime() + 30 * 60 * 60_000),
                endTime: new Date(NOW.getTime() + 34 * 60 * 60_000),
                registrations: [
                  // Alice signed up in two timeslots — counted once
                  { id: 'r3', userId: 'user-alice' },
                  { id: 'r4', userId: null, manualDriverId: 'manual-1' },
                ],
              },
            ]
          : []),
      ],
    }))

    const items = buildHomeOpenSignups(events, { viewerUserId: 'user-alice', now: NOW })

    expect(items).toHaveLength(4)
    expect(items[0]).toMatchObject({
      eventId: 'evt-1',
      driverCount: 3,
      driverCountLabel: '3 drivers',
      isSignedUp: true,
      ruleset: { code: 'NEC', shortLabel: 'NEC' },
      timeslotCount: 2,
    })
    expect(items[1]).toMatchObject({
      eventId: 'evt-2',
      driverCount: 1,
      driverCountLabel: '1 driver',
      isSignedUp: false,
      ruleset: null,
    })
  })

  it('returns an empty list for empty inputs or past-only events', () => {
    expect(buildHomeOpenSignups([], { viewerUserId: 'user-alice', now: NOW })).toEqual([])

    const pastOnlyEvent: HomeOpenEventInput = {
      id: 'evt-past',
      name: 'Past Race',
      track: 'Monza',
      startTime: new Date('2026-05-01T12:00:00.000Z'),
      endTime: new Date('2026-05-01T18:00:00.000Z'),
      races: [
        {
          id: 'race-past',
          startTime: new Date('2026-05-01T12:00:00.000Z'),
          endTime: new Date('2026-05-01T18:00:00.000Z'),
          registrations: [{ id: 'r1', userId: 'user-alice' }],
        },
      ],
    }

    expect(buildHomeOpenSignups([pastOnlyEvent], { viewerUserId: 'user-alice', now: NOW })).toEqual(
      []
    )
  })
})

describe('buildHomePinnedEvents', () => {
  it('filters to active pinned events, orders chronologically by startTime, deduplicates signups, and resolves notes/rulesets/isSignedUp', () => {
    const events: HomePinnedEventInput[] = [
      // Later start time, pinned FIRST — should sort SECOND
      {
        id: 'evt-monza',
        name: 'Monza 24hr Special',
        track: 'Autodromo Nazionale Monza',
        trackConfig: 'Combined',
        startTime: new Date('2026-06-12T14:00:00.000Z'),
        endTime: new Date('2026-06-13T14:00:00.000Z'),
        pinnedAt: new Date('2026-05-25T10:00:00.000Z'),
        pinNote: '  Need 2 more GT3 drivers  ',
        sportingRuleset: 'DTM',
        races: [
          {
            id: 'r-monza-1',
            startTime: new Date('2026-06-12T14:00:00.000Z'),
            endTime: new Date('2026-06-13T14:00:00.000Z'),
            registrations: [{ id: 'reg-bob', userId: 'user-bob' }],
          },
        ],
      },
      // Earlier start time, pinned SECOND — should sort FIRST
      {
        id: 'evt-sebring',
        name: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        startTime: new Date('2026-06-03T15:00:00.000Z'),
        endTime: new Date('2026-06-04T03:00:00.000Z'),
        pinnedAt: new Date('2026-05-30T10:00:00.000Z'),
        pinNote: '   ',
        sportingRuleset: 'IMSA',
        races: [
          {
            id: 'r-seb-1',
            startTime: new Date('2026-06-03T15:00:00.000Z'),
            endTime: new Date('2026-06-04T03:00:00.000Z'),
            registrations: [
              { id: 'reg-1', userId: 'user-alice' },
              { id: 'reg-2', userId: 'user-bob' },
            ],
          },
          {
            id: 'r-seb-2',
            startTime: new Date('2026-06-04T00:00:00.000Z'),
            endTime: new Date('2026-06-04T03:00:00.000Z'),
            registrations: [
              { id: 'reg-3', userId: 'user-alice' }, // Duplicate user across timeslots
              { id: 'reg-4', userId: null, manualDriverId: 'guest-1' },
            ],
          },
        ],
      },
      // Completed pinned event — must be excluded automatically
      {
        id: 'evt-past-pinned',
        name: 'Past Daytona 24hr',
        track: 'Daytona',
        startTime: new Date('2026-05-01T12:00:00.000Z'),
        endTime: new Date('2026-05-02T12:00:00.000Z'),
        pinnedAt: new Date('2026-04-15T12:00:00.000Z'),
        pinNote: 'Old note',
        sportingRuleset: 'IMSA',
        races: [],
      },
      // Unpinned upcoming event — must be excluded
      {
        id: 'evt-unpinned',
        name: 'Spa 6hr',
        track: 'Spa',
        startTime: new Date('2026-06-02T12:00:00.000Z'),
        endTime: new Date('2026-06-02T18:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
        sportingRuleset: 'NONE',
        races: [],
      },
    ]

    const items = buildHomePinnedEvents(events, { viewerUserId: 'user-alice', now: NOW })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      eventId: 'evt-sebring',
      eventHref: '/events?eventId=evt-sebring',
      eventName: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      countdownLabel: 'In 2d 3h',
      isLive: false,
      driverCount: 3,
      driverCountLabel: '3 drivers',
      ruleset: { code: 'IMSA', shortLabel: 'IMSA' },
      pinNote: null,
      isSignedUp: true,
    })
    expect(items[1]).toMatchObject({
      eventId: 'evt-monza',
      eventHref: '/events?eventId=evt-monza',
      eventName: 'Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Combined',
      driverCount: 1,
      driverCountLabel: '1 driver',
      ruleset: { code: 'DTM', shortLabel: 'DTM' },
      pinNote: 'Need 2 more GT3 drivers',
      isSignedUp: false,
    })
  })
})

describe('buildHomeRecentHonors', () => {
  it('returns the 3 most recent paired trophy finishes with finish stat, badges, and deep link using lightweight driver fields', () => {
    const makeResult = (
      id: string,
      startTime: string,
      finishPositionInClass: number,
      incidents: number
    ): HomeRecentHonorInput => ({
      id,
      subsessionId: Number(id.replace(/\D/g, '')) || 100,
      eventName: `Race ${id}`,
      trackName: 'Spa-Francorchamps',
      carClassName: 'GT3',
      teamName: 'SRG Red',
      startTime,
      raceDurationMins: 360,
      finishPositionInClass,
      carsInClass: 22,
      strengthOfField: 2450,
      incidents,
      isFinished: true,
      isDisqualified: false,
      drivers: [{ custId: 1001, userId: 'user-alice' }],
    })

    const results: HomeRecentHonorInput[] = [
      makeResult('rr-1', '2026-05-01T12:00:00.000Z', 1, 6), // Gold Podium + Gold Dentistry (Dual)
      makeResult('rr-2', '2026-05-10T12:00:00.000Z', 2, 40), // Silver Podium only
      makeResult('rr-3', '2026-05-15T12:00:00.000Z', 8, 12), // Gold Dentistry only
      makeResult('rr-4', '2026-05-20T12:00:00.000Z', 9, 50), // Not trophy-eligible
      makeResult('rr-5', '2026-05-25T12:00:00.000Z', 3, 18), // Bronze Podium + Silver Dentistry
    ]

    const honors = buildHomeRecentHonors(results, { viewerUserId: 'user-alice' })

    expect(honors).toHaveLength(3)
    expect(honors[0]).toMatchObject({
      raceResultId: 'rr-5',
      trophyHref: '/trophy-room?trophy=rr-5',
      finishStat: 'P3/22',
      isDual: true,
      viewerDrove: true,
      awardBadges: [
        { kind: 'PODIUM', tier: 'BRONZE', label: 'Bronze Podium' },
        { kind: 'DENTISTRY', tier: 'SILVER', label: 'Silver Dentistry' },
      ],
    })
    expect(honors[1]).toMatchObject({
      raceResultId: 'rr-3',
      trophyHref: '/trophy-room?trophy=rr-3',
      finishStat: 'P8/22',
      isDual: false,
      awardBadges: [{ kind: 'DENTISTRY', tier: 'GOLD', label: 'Gold Dentistry' }],
    })
    expect(honors[2]).toMatchObject({
      raceResultId: 'rr-2',
      trophyHref: '/trophy-room?trophy=rr-2',
      finishStat: 'P2/22',
      isDual: false,
      awardBadges: [{ kind: 'PODIUM', tier: 'SILVER', label: 'Silver Podium' }],
    })
  })
})

describe('resolveViewerHallOfFameStanding', () => {
  it('computes the Rolling 1-Year rank and race count for a ranked viewer and returns null for unranked', () => {
    const participations: HallOfFameParticipationInput[] = [
      // Bob has 2 races within last 1 year
      {
        userId: 'user-bob',
        raceResultId: 'r1',
        subsessionId: 101,
        startTime: '2026-05-01T12:00:00.000Z',
        user: { id: 'user-bob', name: null, image: null },
      },
      {
        userId: 'user-bob',
        raceResultId: 'r2',
        subsessionId: 102,
        startTime: '2026-04-01T12:00:00.000Z',
        user: { id: 'user-bob', name: null, image: null },
      },
      // Alice has 1 race within last 1 year + 1 older than 1 year (excluded from Rolling 1y)
      {
        userId: 'user-alice',
        raceResultId: 'r3',
        subsessionId: 103,
        startTime: '2026-03-01T12:00:00.000Z',
        user: { id: 'user-alice', name: null, image: null },
      },
      {
        userId: 'user-alice',
        raceResultId: 'r4',
        subsessionId: 104,
        startTime: '2024-01-01T12:00:00.000Z',
        user: { id: 'user-alice', name: null, image: null },
      },
    ]

    const aliceStanding = resolveViewerHallOfFameStanding(participations, 'user-alice', NOW)
    expect(aliceStanding).toEqual({
      rank: 2,
      isTied: false,
      rankLabel: '#2',
      raceCount: 1,
      totalRankedDrivers: 2,
      periodLabel: 'Last 1 Year',
    })

    const unranked = resolveViewerHallOfFameStanding(participations, 'user-new', NOW)
    expect(unranked).toBeNull()
  })

  it('formats tied Hall of Fame standings with isTied: true and =#1 rankLabel', () => {
    const tiedParticipations: HallOfFameParticipationInput[] = [
      {
        userId: 'user-alice',
        raceResultId: 'r1',
        subsessionId: 201,
        startTime: '2026-05-10T12:00:00.000Z',
        user: { id: 'user-alice', name: null, image: null },
      },
      {
        userId: 'user-bob',
        raceResultId: 'r2',
        subsessionId: 202,
        startTime: '2026-05-12T12:00:00.000Z',
        user: { id: 'user-bob', name: null, image: null },
      },
    ]

    const standing = resolveViewerHallOfFameStanding(tiedParticipations, 'user-alice', NOW)
    expect(standing).toEqual({
      rank: 1,
      isTied: true,
      rankLabel: '=#1',
      raceCount: 1,
      totalRankedDrivers: 2,
      periodLabel: 'Last 1 Year',
    })
  })

  it('resolves car class aliases and hover titles on Next Up, Schedule, and Recent Honors (including legacy unlinked results)', () => {
    const aliasedReg = makeRegistration({
      id: 'reg-alias',
      carClass: { name: 'Dallara P217', shortName: 'P217', alias: 'LMP2' },
    })

    const nextUp = selectNextUpRegistration([aliasedReg], {
      viewerUserId: 'user-alice',
      now: NOW,
    })
    expect(nextUp?.carClassName).toBe('LMP2')
    expect(nextUp?.carClassHoverTitle).toBe('Dallara P217')

    const schedule = buildHomeScheduleItems([aliasedReg], { now: NOW })
    expect(schedule[0]?.carClassName).toBe('LMP2')
    expect(schedule[0]?.carClassHoverTitle).toBe('Dallara P217')

    const aliasLookup = new Map([['imsa23', { name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' }]])
    const honors = buildHomeRecentHonors(
      [
        {
          id: 'rr-linked',
          subsessionId: 99001,
          eventName: 'Spa 24h',
          trackName: 'Spa',
          carClassName: 'GT3 2025',
          carClass: { name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
          teamName: 'SRG Blue',
          startTime: '2026-05-10T12:00:00.000Z',
          raceDurationMins: 1440,
          finishPositionInClass: 1,
          carsInClass: 20,
          strengthOfField: 2400,
          incidents: 8,
          isFinished: true,
          isDisqualified: false,
          drivers: [{ userId: 'user-alice', custId: 1001 }],
        },
        {
          id: 'rr-legacy',
          subsessionId: 99002,
          eventName: 'Sebring 12h',
          trackName: 'Sebring',
          startTime: '2026-05-09T12:00:00.000Z',
          carClassName: 'IMSA23',
          carClass: null,
          teamName: 'SRG Red',
          raceDurationMins: 720,
          finishPositionInClass: 2,
          carsInClass: 18,
          strengthOfField: 2200,
          incidents: 6,
          isFinished: true,
          isDisqualified: false,
          drivers: [{ userId: 'user-alice', custId: 1001 }],
        },
      ],
      { carClassAliasLookup: aliasLookup }
    )

    expect(honors.map((h) => [h.raceResultId, h.carClassName, h.carClassHoverTitle])).toEqual([
      ['rr-linked', 'GT3', 'GT3 2025'],
      ['rr-legacy', 'GT3', 'IMSA23'],
    ])
  })
})
