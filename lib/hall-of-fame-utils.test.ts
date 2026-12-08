import { describe, expect, it } from 'vitest'
import { RaceResultSource, RegistrationOutcome } from '@/lib/generated/prisma/enums'
import {
  buildIRacingResultUrl,
  computeHallOfFameStandings,
  countCompletedEvents,
  getDriverInitials,
  getIracingSeasonOption,
  mergeRegistrationsWithVerifiedResults,
  normalizeSeasonParam,
  resolveHallOfFameFilter,
  type HallOfFameParticipationInput,
  type VerifiedParticipationRecord,
} from './hall-of-fame-utils'

function makeUser(id: string, name: string | null, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    image: null,
    iracingName: null,
    racerStats: [],
    ...overrides,
  }
}

describe('buildIRacingResultUrl', () => {
  it('builds the official iRacing subsession results URL', () => {
    expect(buildIRacingResultUrl(81492031)).toBe(
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031'
    )
  })
})

describe('getIracingSeasonOption', () => {
  it('maps post-anchor dates via lib/season-utils', () => {
    expect(getIracingSeasonOption(new Date('2025-01-18T12:00:00Z'))).toEqual({
      key: '2025-S1',
      label: '2025 S1',
      year: 2025,
      quarter: 1,
    })
    expect(getIracingSeasonOption(new Date('2026-03-17T00:00:00Z'))).toEqual({
      key: '2026-S2',
      label: '2026 S2',
      year: 2026,
      quarter: 2,
    })
    expect(getIracingSeasonOption(new Date('2026-11-22T18:00:00Z'))).toEqual({
      key: '2026-S4',
      label: '2026 S4',
      year: 2026,
      quarter: 4,
    })
  })

  it('extrapolates backwards safely for pre-anchor historical imported races without throwing', () => {
    // 1 day before 2025 S1 anchor (2024-12-17) -> 2024 S4
    expect(getIracingSeasonOption(new Date('2024-12-16T23:59:59Z'))).toEqual({
      key: '2024-S4',
      label: '2024 S4',
      year: 2024,
      quarter: 4,
    })
    // 13 weeks before anchor (2024-09-17) -> start of 2024 S4
    expect(getIracingSeasonOption(new Date('2024-09-17T00:00:00Z'))).toEqual({
      key: '2024-S4',
      label: '2024 S4',
      year: 2024,
      quarter: 4,
    })
    // 14 weeks before anchor -> 2024 S3
    expect(getIracingSeasonOption(new Date('2024-09-16T23:59:59Z'))).toEqual({
      key: '2024-S3',
      label: '2024 S3',
      year: 2024,
      quarter: 3,
    })
    // 52 weeks before anchor -> 2024 S1
    expect(getIracingSeasonOption(new Date('2023-12-19T00:00:00Z'))).toEqual({
      key: '2024-S1',
      label: '2024 S1',
      year: 2024,
      quarter: 1,
    })
  })
})

describe('normalizeSeasonParam & getDriverInitials', () => {
  it('normalizes season query params with space or hyphen and rejects invalid values', () => {
    expect(normalizeSeasonParam('2026-S4')).toBe('2026-S4')
    expect(normalizeSeasonParam('2026 S4')).toBe('2026-S4')
    expect(normalizeSeasonParam(' 2025-s1 ')).toBe('2025-S1')
    expect(normalizeSeasonParam('2026-S5')).toBeNull()
    expect(normalizeSeasonParam('bogus')).toBeNull()
    expect(normalizeSeasonParam(undefined)).toBeNull()
  })

  it('derives crisp driver initials', () => {
    expect(getDriverInitials('Nathan Perkins')).toBe('NP')
    expect(getDriverInitials('Maya Lin Chen')).toBe('MC')
    expect(getDriverInitials('Max')).toBe('MA')
    expect(getDriverInitials('   ')).toBe('?')
  })
})

describe('resolveHallOfFameFilter and computeHallOfFameStandings', () => {
  const alice = makeUser('u-alice', 'Alice Driver', {
    racerStats: [
      { categoryId: 6, groupName: 'Class B', safetyRating: 3.1, irating: 1800 },
      { categoryId: 5, groupName: 'Class A', safetyRating: 4.12, irating: 2890 },
    ],
  })
  const bob = makeUser('u-bob', 'Bob Racer')
  const charlie = makeUser('u-charlie', 'Charlie Apex')
  const diana = makeUser('u-diana', 'Diana Clean')

  const sampleParticipations: HallOfFameParticipationInput[] = [
    // 2026 S4: Alice runs TWO timeslots of the same event weekend -> 2 points!
    {
      userId: alice.id,
      raceResultId: 'rr-1',
      subsessionId: 81001,
      startTime: new Date('2026-11-22T12:00:00Z'),
      user: alice,
    },
    {
      userId: alice.id,
      raceResultId: 'rr-2',
      subsessionId: 81002,
      startTime: new Date('2026-11-22T18:00:00Z'),
      user: alice,
    },
    // 2026 S4: Bob runs 1 race
    {
      userId: bob.id,
      raceResultId: 'rr-1',
      subsessionId: 81001,
      startTime: new Date('2026-11-22T12:00:00Z'),
      user: bob,
    },
    // 2026 S4: Unregistered guest driver (userId = null) -> MUST be excluded!
    {
      userId: null,
      raceResultId: 'rr-1',
      subsessionId: 81001,
      startTime: new Date('2026-11-22T12:00:00Z'),
      user: null,
    },
    // 2026 S3: Alice (3rd race), Bob (2nd race), Charlie (1st race)
    {
      userId: alice.id,
      raceResultId: 'rr-3',
      subsessionId: 79001,
      startTime: new Date('2026-07-19T12:00:00Z'),
      user: alice,
    },
    {
      userId: bob.id,
      raceResultId: 'rr-3',
      subsessionId: 79001,
      startTime: new Date('2026-07-19T12:00:00Z'),
      user: bob,
    },
    {
      userId: charlie.id,
      raceResultId: 'rr-3',
      subsessionId: 79001,
      startTime: new Date('2026-07-19T12:00:00Z'),
      user: charlie,
    },
    // 2025 S1: Charlie (2nd race), Diana (1st race)
    {
      userId: charlie.id,
      raceResultId: 'rr-4',
      subsessionId: 71001,
      startTime: new Date('2025-01-18T12:00:00Z'),
      user: charlie,
    },
    {
      userId: diana.id,
      raceResultId: 'rr-4',
      subsessionId: 71001,
      startTime: new Date('2025-01-18T12:00:00Z'),
      user: diana,
    },
    // 2024 historical race with ONLY an unregistered guest -> 2024 must NOT appear in available years
    {
      userId: null,
      raceResultId: 'rr-guest-2024',
      subsessionId: 60001,
      startTime: new Date('2024-01-20T12:00:00Z'),
      user: null,
    },
  ]

  it('defaults to Rolling (Last 1 Year) when no timeframe param is provided and filters deterministically via injected now', () => {
    const fixedNow = new Date('2026-12-06T12:00:00Z')
    const defaultFilter = resolveHallOfFameFilter(sampleParticipations, {}, fixedNow)
    expect(defaultFilter.timeframe).toBe('rolling')
    expect(defaultFilter.selectedRollingWindow).toBe('1y')
    expect(defaultFilter.periodLabel).toBe('Last 1 Year')
    expect(defaultFilter.availableYears).toEqual([2026, 2025])
    expect(defaultFilter.availableSeasons.map((s) => s.label)).toEqual([
      '2026 S4',
      '2026 S3',
      '2025 S1',
    ])

    // Only 2026 races fall within Last 1 Year of 2026-12-06 (2025-01-18 is excluded)
    const standings = computeHallOfFameStandings(sampleParticipations, defaultFilter, fixedNow)
    expect(standings.map((s) => [s.userId, s.points, s.rankLabel])).toEqual([
      ['u-alice', 3, '1'],
      ['u-bob', 2, '2'],
      ['u-charlie', 1, '3'],
    ])

    // Rolling 3m only includes 2026-11-22 (excludes 2026-07-19 and 2025-01-18)
    const rolling3m = resolveHallOfFameFilter(
      sampleParticipations,
      { timeframe: 'rolling', rolling: '3m' },
      fixedNow
    )
    expect(rolling3m.periodLabel).toBe('Last 3 Months')
    expect(
      computeHallOfFameStandings(sampleParticipations, rolling3m, fixedNow).map((s) => [
        s.userId,
        s.points,
      ])
    ).toEqual([
      ['u-alice', 2],
      ['u-bob', 1],
    ])
  })

  it('computes All-Time standings with motorsport timing-tower ranking (1, =2, =2, 4) and last race time / safety rating tie-breakers', () => {
    const filter = resolveHallOfFameFilter(sampleParticipations, { timeframe: 'all' })
    expect(filter.timeframe).toBe('all')
    expect(filter.periodLabel).toBe('All-Time')
    expect(filter.availableYears).toEqual([2026, 2025])
    expect(filter.availableSeasons.map((s) => s.label)).toEqual(['2026 S4', '2026 S3', '2025 S1'])

    const standings = computeHallOfFameStandings(sampleParticipations, filter)
    expect(standings).toHaveLength(4)

    // Alice: 3 pts (P1)
    expect(standings[0]).toMatchObject({
      userId: 'u-alice',
      displayName: 'Alice Driver',
      points: 3,
      rank: 1,
      isTied: false,
      rankLabel: '1',
      spotlightBadge: 'P1',
    })
    // Sports Car stats prioritized over Formula Car
    expect(standings[0].primaryStats?.categoryId).toBe(5)
    expect(standings[0].lastRaceDate.toISOString()).toBe('2026-11-22T18:00:00.000Z')

    // Bob & Charlie: 2 pts each (=2, Bob before Charlie by more recent lastRaceDate)
    expect(standings[1]).toMatchObject({
      userId: 'u-bob',
      points: 2,
      rank: 2,
      isTied: true,
      rankLabel: '=2',
      spotlightBadge: '=P2',
    })
    expect(standings[2]).toMatchObject({
      userId: 'u-charlie',
      points: 2,
      rank: 2,
      isTied: true,
      rankLabel: '=2',
      spotlightBadge: '=P2',
    })

    // Diana: 1 pt (rank 4, NOT 3!)
    expect(standings[3]).toMatchObject({
      userId: 'u-diana',
      points: 1,
      rank: 4,
      isTied: false,
      rankLabel: '4',
      spotlightBadge: 'P4',
    })
  })

  it('filters by Calendar Year (UTC) and defaults to the latest available year on missing/invalid param', () => {
    const defaultYearFilter = resolveHallOfFameFilter(sampleParticipations, { timeframe: 'year' })
    expect(defaultYearFilter.selectedYear).toBe(2026)
    expect(defaultYearFilter.periodLabel).toBe('2026')

    const standings2026 = computeHallOfFameStandings(sampleParticipations, defaultYearFilter)
    expect(standings2026.map((s) => [s.userId, s.points, s.rankLabel])).toEqual([
      ['u-alice', 3, '1'],
      ['u-bob', 2, '2'],
      ['u-charlie', 1, '3'],
    ])

    const filter2025 = resolveHallOfFameFilter(sampleParticipations, {
      timeframe: 'year',
      year: '2025',
    })
    expect(filter2025.selectedYear).toBe(2025)
    const standings2025 = computeHallOfFameStandings(sampleParticipations, filter2025)
    expect(standings2025.map((s) => [s.userId, s.points, s.rankLabel, s.spotlightBadge])).toEqual([
      ['u-charlie', 1, '=1', '=P1'],
      ['u-diana', 1, '=1', '=P1'],
    ])

    // Invalid year falls back to latest available year (2026)
    const invalidYearFilter = resolveHallOfFameFilter(sampleParticipations, {
      timeframe: 'year',
      year: 'not-a-year',
    })
    expect(invalidYearFilter.selectedYear).toBe(2026)
  })

  it('filters by iRacing Season (2026-S4 / 2026 S4) and counts 1 point per distinct race subsession', () => {
    const seasonFilter = resolveHallOfFameFilter(sampleParticipations, {
      timeframe: 'season',
      season: '2026-S4',
    })
    expect(seasonFilter.selectedSeason?.label).toBe('2026 S4')
    expect(seasonFilter.periodLabel).toBe('2026 S4')

    const standingsS4 = computeHallOfFameStandings(sampleParticipations, seasonFilter)
    // Alice ran two timeslots of the same weekend -> 2 points; Bob -> 1 point; guest excluded
    expect(standingsS4.map((s) => [s.userId, s.points])).toEqual([
      ['u-alice', 2],
      ['u-bob', 1],
    ])

    // Also supports space-separated season label in query param
    const s3Filter = resolveHallOfFameFilter(sampleParticipations, {
      timeframe: 'season',
      season: '2026 S3',
    })
    expect(s3Filter.selectedSeason?.key).toBe('2026-S3')
    expect(computeHallOfFameStandings(sampleParticipations, s3Filter)).toHaveLength(3)
  })

  it('breaks identical displayName ties deterministically by userId and falls back to iracingName / Unknown Driver', () => {
    const userZ = makeUser('u-z', 'Alex Driver')
    const userA = makeUser('u-a', 'alex driver')
    const userIr = makeUser('u-ir', null, { iracingName: 'iRacing Alias' })
    const userAnon = makeUser('u-anon', '   ')

    const rows: HallOfFameParticipationInput[] = [
      {
        userId: userZ.id,
        raceResultId: 'r1',
        subsessionId: 1,
        startTime: '2026-05-01T12:00:00Z',
        user: userZ,
      },
      {
        userId: userA.id,
        raceResultId: 'r2',
        subsessionId: 2,
        startTime: '2026-05-01T12:00:00Z',
        user: userA,
      },
      {
        userId: userIr.id,
        raceResultId: 'r3',
        subsessionId: 3,
        startTime: '2026-05-01T12:00:00Z',
        user: userIr,
      },
      {
        userId: userAnon.id,
        raceResultId: 'r4',
        subsessionId: 4,
        startTime: '2026-05-01T12:00:00Z',
        user: userAnon,
      },
    ]

    const standings = computeHallOfFameStandings(rows, {
      timeframe: 'all',
      selectedYear: null,
      selectedSeason: null,
    })

    // Case-insensitive "alex driver" tie breaks cleanly; iRacing Alias & Unknown Driver work
    expect(standings.map((s) => s.displayName)).toEqual([
      'alex driver',
      'Alex Driver',
      'iRacing Alias',
      'Unknown Driver',
    ])
    expect(standings.every((s) => s.rank === 1 && s.isTied)).toBe(true)
  })

  it('deduplicates accidental duplicate rows for the same user and subsessionId while counting DNF/DQ/0-lap races', () => {
    const driver = makeUser('u-1', 'Persistent Driver')
    const rows: HallOfFameParticipationInput[] = [
      // Same subsession twice -> 1 pt
      {
        userId: driver.id,
        raceResultId: 'r1',
        subsessionId: 50001,
        startTime: '2026-05-01T12:00:00Z',
        user: driver,
      },
      {
        userId: driver.id,
        raceResultId: 'r1b',
        subsessionId: 50001,
        startTime: '2026-05-01T12:00:00Z',
        user: driver,
      },
      // Second subsession (e.g., DNF / DQ / 0 laps — no fields restrict it) -> +1 pt
      {
        userId: driver.id,
        raceResultId: 'r2',
        subsessionId: 50002,
        startTime: '2026-05-02T12:00:00Z',
        user: driver,
      },
    ]

    const standings = computeHallOfFameStandings(rows, {
      timeframe: 'all',
      selectedYear: null,
      selectedSeason: null,
    })
    expect(standings).toHaveLength(1)
    expect(standings[0].points).toBe(2)
  })

  it('handles empty participations gracefully across all timeframes', () => {
    for (const timeframe of ['rolling', 'all', 'year', 'season'] as const) {
      const filter = resolveHallOfFameFilter([], { timeframe })
      expect(filter.availableYears).toEqual([])
      expect(filter.availableSeasons).toEqual([])
      expect(computeHallOfFameStandings([], filter)).toEqual([])
    }
  })

  it('breaks ties by last race time (most recent first), then iRacing Safety Rating (license class then SR), before name fallback', () => {
    const zetaLatestLowSr = makeUser('u-zeta', 'Zeta Recent', {
      racerStats: [
        { categoryId: 5, groupName: 'Class D', licenseGroup: 2, safetyRating: 1.5, irating: 1100 },
      ],
    })
    const alphaOldHighSr = makeUser('u-alpha', 'Alpha Older', {
      racerStats: [
        { categoryId: 5, groupName: 'Class A', licenseGroup: 5, safetyRating: 4.99, irating: 4000 },
      ],
    })
    const sameDateProLowSr = makeUser('u-pro', 'Zed Pro', {
      racerStats: [
        { categoryId: 5, groupName: 'Pro', licenseGroup: 6, safetyRating: 2.05, irating: 5000 },
      ],
    })
    const sameDateClassAHighSr = makeUser('u-a-high', 'Yara A High', {
      racerStats: [
        { categoryId: 5, groupName: 'Class A', licenseGroup: 5, safetyRating: 4.5, irating: 2400 },
      ],
    })
    const sameDateClassALowSr = makeUser('u-a-low', 'Beth A Low', {
      racerStats: [{ categoryId: 5, groupName: 'Class A', safetyRating: 3.1, irating: 3200 }],
    })
    const sameDateClassBMaxSr = makeUser('u-b-max', 'Aaron B Max', {
      racerStats: [
        { categoryId: 5, groupName: 'Class B', licenseGroup: 4, safetyRating: 4.99, irating: 2900 },
      ],
    })
    const sameDateClassDHighSr = makeUser('u-d-high', 'Carl D High', {
      racerStats: [{ categoryId: 5, groupName: 'Class D', safetyRating: 4.8, irating: 1400 }],
    })
    const sameDateNoStatsA = makeUser('u-none-a', 'Adam NoStats')
    const sameDateNoStatsB = makeUser('u-none-b', 'Brad NoStats')

    const rows: HallOfFameParticipationInput[] = [
      // Tied at 2 points, latest lastRaceDate wins regardless of alphabetical order or SR
      {
        userId: zetaLatestLowSr.id,
        raceResultId: 'r-z1',
        subsessionId: 9101,
        startTime: '2026-11-10T12:00:00Z',
        user: zetaLatestLowSr,
      },
      {
        userId: zetaLatestLowSr.id,
        raceResultId: 'r-z2',
        subsessionId: 9102,
        startTime: '2026-11-25T18:00:00Z',
        user: zetaLatestLowSr,
      },
      {
        userId: alphaOldHighSr.id,
        raceResultId: 'r-a1',
        subsessionId: 9103,
        startTime: '2026-10-01T12:00:00Z',
        user: alphaOldHighSr,
      },
      {
        userId: alphaOldHighSr.id,
        raceResultId: 'r-a2',
        subsessionId: 9104,
        startTime: '2026-11-25T12:00:00Z',
        user: alphaOldHighSr,
      },
      // Tied at 1 point on the exact same startTime -> license class desc, then numeric SR desc, then no stats (alphabetical)
      ...[
        sameDateNoStatsB,
        sameDateClassBMaxSr,
        sameDateClassDHighSr,
        sameDateClassALowSr,
        sameDateNoStatsA,
        sameDateProLowSr,
        sameDateClassAHighSr,
      ].map((driver, idx) => ({
        userId: driver.id,
        raceResultId: `r-same-${idx}`,
        subsessionId: 9200 + idx,
        startTime: '2026-11-01T12:00:00Z',
        user: driver,
      })),
    ]

    const standings = computeHallOfFameStandings(rows, {
      timeframe: 'all',
      selectedYear: null,
      selectedSeason: null,
    })

    expect(standings.map((s) => [s.userId, s.points, s.rankLabel])).toEqual([
      ['u-zeta', 2, '=1'],
      ['u-alpha', 2, '=1'],
      ['u-pro', 1, '=3'],
      ['u-a-high', 1, '=3'],
      ['u-a-low', 1, '=3'],
      ['u-b-max', 1, '=3'],
      ['u-d-high', 1, '=3'],
      ['u-none-a', 1, '=3'],
      ['u-none-b', 1, '=3'],
    ])
  })
})

describe('mergeRegistrationsWithVerifiedResults', () => {
  const regNormal = {
    id: 'reg-1',
    raceId: 'race-1',
    teamId: 'team-blue',
    race: { startTime: new Date('2026-10-18T12:00:00Z') },
  }
  const regSwappedTeam = {
    id: 'reg-2',
    raceId: 'race-2',
    teamId: 'team-blue',
    race: { startTime: new Date('2026-11-22T18:00:00Z') },
  }
  const regUnverified = {
    id: 'reg-3',
    raceId: 'race-3',
    teamId: null,
    race: { startTime: new Date('2026-09-06T12:00:00Z') },
  }

  const verifiedNormal: VerifiedParticipationRecord = {
    id: 'vrd-1',
    raceResult: {
      id: 'rr-1',
      subsessionId: 80915220,
      raceId: 'race-1',
      eventId: 'evt-1',
      teamId: 'team-blue',
      eventName: 'Petit Le Mans',
      trackName: 'Road Atlanta',
      trackConfig: 'Full Course',
      carClassName: 'LMP2',
      teamName: 'APEX Blue',
      startTime: new Date('2026-10-18T12:00:00Z'),
      source: RaceResultSource.AUTO_SYNC,
      team: { name: 'APEX Blue', alias: 'Blue' },
      carClass: { shortName: 'LMP2', name: 'LMP2 Class' },
    },
  }

  const verifiedTeamSwap: VerifiedParticipationRecord = {
    id: 'vrd-2',
    raceResult: {
      id: 'rr-2',
      subsessionId: 81492031,
      raceId: 'race-2',
      eventId: 'evt-2',
      teamId: 'team-red',
      eventName: 'Watkins Glen 6h',
      trackName: 'Watkins Glen',
      trackConfig: 'Boot',
      carClassName: 'GT3',
      teamName: 'APEX Red',
      startTime: new Date('2026-11-22T18:00:00Z'),
      source: RaceResultSource.AUTO_SYNC,
      team: { name: 'APEX Red', alias: 'Red' },
      carClass: { shortName: 'GT3', name: 'GT3 Class' },
    },
  }

  const verifiedAdminImport: VerifiedParticipationRecord = {
    id: 'vrd-3',
    raceResult: {
      id: 'rr-3',
      subsessionId: 71122004,
      raceId: null,
      eventId: null,
      teamId: null,
      eventName: 'Daytona 24h 2025 (Imported)',
      trackName: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      carClassName: 'GTP',
      teamName: 'APEX Gold',
      startTime: new Date('2025-01-18T12:00:00Z'),
      source: RaceResultSource.ADMIN_IMPORT,
      team: null,
      carClass: null,
    },
  }

  it('merges matching raceId without duplicates, surfaces team swaps, includes standalone verified races, and orders newest-first', () => {
    const merged = mergeRegistrationsWithVerifiedResults(
      [regNormal, regSwappedTeam, regUnverified],
      [verifiedNormal, verifiedTeamSwap, verifiedAdminImport],
      'desc'
    )

    expect(merged).toHaveLength(4)

    // 1. 2026-11-22 Watkins Glen (merged with swapped team!)
    expect(merged[0]).toMatchObject({
      kind: 'registration',
      key: 'reg-reg-2',
      verifiedResult: {
        subsessionId: 81492031,
        verifiedTeamName: 'Red',
        teamSwapped: true,
        iRacingResultUrl:
          'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031',
      },
    })

    // 2. 2026-10-18 Petit Le Mans (merged, same team)
    expect(merged[1]).toMatchObject({
      kind: 'registration',
      key: 'reg-reg-1',
      verifiedResult: {
        subsessionId: 80915220,
        verifiedTeamName: 'Blue',
        teamSwapped: false,
      },
    })

    // 3. 2026-09-06 Unverified registration
    expect(merged[2]).toMatchObject({
      kind: 'registration',
      key: 'reg-reg-3',
      verifiedResult: null,
    })

    // 4. 2025-01-18 Standalone Admin-Imported verified race
    expect(merged[3]).toMatchObject({
      kind: 'verified-only',
      key: 'verified-vrd-3',
      eventName: 'Daytona 24h 2025 (Imported)',
      carClassName: 'GTP',
      teamName: 'APEX Gold',
      subsessionId: 71122004,
      source: RaceResultSource.ADMIN_IMPORT,
    })

    // countCompletedEvents strictly counts qualifying finishes (2 matched + 1 standalone = 3),
    // excluding unverified regUnverified
    expect(
      countCompletedEvents(
        [
          { ...regNormal, resultOutcome: RegistrationOutcome.VERIFIED },
          { ...regSwappedTeam, resultOutcome: RegistrationOutcome.VERIFIED },
          { ...regUnverified, resultOutcome: RegistrationOutcome.DNS },
        ],
        [verifiedNormal, verifiedTeamSwap, verifiedAdminImport]
      )
    ).toBe(3)
  })
})

describe('countCompletedEvents', () => {
  it('returns 0 when both lists are empty', () => {
    expect(countCompletedEvents([], [])).toBe(0)
  })

  it('deduplicates matched raceIds and backup timeslots while counting standalone and unregistered qualifying finishes', () => {
    const completedRegs = [
      { raceId: 'race-1', eventId: 'evt-1', resultOutcome: RegistrationOutcome.VERIFIED },
      // Unused backup timeslot for evt-1 must be collapsed (not double-counted!)
      { raceId: 'race-1-backup', eventId: 'evt-1', resultOutcome: RegistrationOutcome.VERIFIED },
      // Non-qualifying & non-race outcomes must be excluded
      { raceId: 'race-dns', eventId: 'evt-dns', resultOutcome: RegistrationOutcome.DNS },
      {
        raceId: 'race-noteam',
        eventId: 'evt-noteam',
        resultOutcome: RegistrationOutcome.NO_TEAM_FORMED,
      },
      { raceId: 'race-solo', eventId: 'evt-solo', resultOutcome: RegistrationOutcome.SOLO_RACE },
      {
        raceId: 'race-nomate',
        eventId: 'evt-nomate',
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
      { raceId: 'race-pending', eventId: 'evt-pending', resultOutcome: null },
    ]
    const verified = [
      // Matched 1-to-1 with race-1 -> counted once
      { raceResult: { id: 'rr-1', subsessionId: 1001, raceId: 'race-1', eventId: 'evt-1' } },
      // Second qualifying subsession in same race -> +1
      { raceResult: { id: 'rr-2', subsessionId: 1002, raceId: 'race-1', eventId: 'evt-1' } },
      // Standalone admin-imported race (raceId: null) -> +1
      { raceResult: { id: 'rr-3', subsessionId: 1003, raceId: null, eventId: null } },
      // Substitute driver who raced without registering for race-3 -> +1
      { raceResult: { id: 'rr-4', subsessionId: 1004, raceId: 'race-3', eventId: 'evt-3' } },
      // Non-qualifying result if ever passed -> excluded (0)
      {
        raceResult: {
          id: 'rr-solo',
          subsessionId: 1005,
          raceId: 'race-solo',
          eventId: 'evt-solo',
          countsForParticipation: false,
        },
      },
    ]

    expect(countCompletedEvents(completedRegs, verified)).toBe(4)
  })

  it('handles timeslot swaps without double-counting and falls back to VERIFIED outcome per unique event', () => {
    // Registered for slot 1 of evt-swap, actually drove qualifying result in slot 2
    expect(
      countCompletedEvents(
        [{ raceId: 'slot-1', eventId: 'evt-swap', resultOutcome: RegistrationOutcome.VERIFIED }],
        [
          {
            raceResult: {
              id: 'rr-swap',
              subsessionId: 2001,
              raceId: 'slot-2',
              eventId: 'evt-swap',
            },
          },
        ]
      )
    ).toBe(1)

    // Mocked VERIFIED registrations with no RaceResultDriver rows still collapse per eventId
    expect(
      countCompletedEvents(
        [
          { raceId: 's1', eventId: 'evt-a', resultOutcome: RegistrationOutcome.VERIFIED },
          { raceId: 's2', eventId: 'evt-a', resultOutcome: RegistrationOutcome.VERIFIED },
          { raceId: 's3', eventId: 'evt-b', resultOutcome: RegistrationOutcome.VERIFIED },
        ],
        []
      )
    ).toBe(2)
  })

  it('counts verified-only results when a driver has zero registrations', () => {
    expect(
      countCompletedEvents([], [{ raceResult: { raceId: null } }, { raceResult: { raceId: 'r9' } }])
    ).toBe(2)
  })
})
