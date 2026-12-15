import { describe, expect, it } from 'vitest'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import { buildCarClassAliasLookup } from '@/lib/car-class-utils'
import { LicenseLevel } from '@/lib/utils'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
  DRIVER_HUB_OVERVIEW_WINDOW_DAYS,
  SAFETY_RATING_DEMOTION_WARNING_THRESHOLD,
  buildDriverHubCompletedEntries,
  buildDriverHubHref,
  buildDriverHubIdentity,
  buildDriverHubUpcomingEntries,
  buildLegacyDriverHubRedirectUrl,
  computeDriverHubKpis,
  evaluateUpcomingReadinessWarnings,
  filterDriverHubCompletedEntries,
  formatCompletedFinishTile,
  formatIracingSeasonFullLabel,
  formatTierBreakdown,
  getDefaultDriverHubCompletedFilters,
  groupCompletedEntriesBySeason,
  groupScheduledEntriesBySeason,
  parseDriverHubSearchParams,
  partitionDriverHubOverview,
  type DriverHubRaceResultParticipationInput,
  type DriverHubUpcomingRegistrationInput,
} from '@/lib/driver-hub-utils'

const NOW = new Date('2026-12-15T12:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

function makeUpcomingRegistration(
  overrides: Partial<DriverHubUpcomingRegistrationInput> & {
    id: string
    raceId: string
    eventId?: string
    eventName?: string
    startTime: Date
    endTime: Date
    licenseGroup?: number | null
  }
): DriverHubUpcomingRegistrationInput {
  const eventId = overrides.eventId ?? `evt-${overrides.raceId}`
  const eventName = overrides.eventName ?? `Event ${overrides.id}`
  return {
    id: overrides.id,
    raceId: overrides.raceId,
    carClassId: overrides.carClassId ?? 'cc-gt3',
    teamId: overrides.teamId ?? overrides.team?.id ?? null,
    raceTeamId: overrides.raceTeamId ?? overrides.raceTeam?.id ?? null,
    resultOutcome: overrides.resultOutcome ?? null,
    carClass: overrides.carClass ?? {
      id: 'cc-gt3',
      name: 'GT3 Class',
      shortName: 'GT3',
      alias: null,
    },
    team: overrides.team ?? null,
    raceTeam: overrides.raceTeam ?? null,
    race: overrides.race ?? {
      id: overrides.raceId,
      eventId,
      startTime: overrides.startTime,
      endTime: overrides.endTime,
      teamsAssigned: Boolean(overrides.team),
      resultsSyncStatus: ResultsSyncStatus.PENDING,
      event: {
        id: eventId,
        name: eventName,
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        licenseGroup: overrides.licenseGroup ?? null,
        sportingRuleset: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        durationMins: Math.round(
          (overrides.endTime.getTime() - overrides.startTime.getTime()) / 60000
        ),
        tempValue: 75,
        tempUnits: 0,
        relHumidity: 50,
        carClasses: [
          { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null },
          { id: 'cc-gtp', name: 'GTP Class', shortName: 'GTP', alias: null },
        ],
        races: [{ id: overrides.raceId, startTime: overrides.startTime }],
      },
    },
  }
}

function makeParticipation(
  overrides: Partial<DriverHubRaceResultParticipationInput['raceResult']> & {
    id: string
    subsessionId: number
    startTime: Date
    drivers?: DriverHubRaceResultParticipationInput['raceResult']['drivers']
  }
): DriverHubRaceResultParticipationInput {
  const rr = {
    id: `rr-${overrides.id}`,
    subsessionId: overrides.subsessionId,
    raceId: overrides.raceId ?? null,
    eventId: overrides.eventId ?? null,
    teamId: overrides.teamId ?? null,
    eventName: overrides.eventName ?? `Race ${overrides.id}`,
    seriesName: overrides.seriesName ?? 'IMSA Endurance Series',
    trackName: overrides.trackName ?? 'Watkins Glen International',
    trackConfig: overrides.trackConfig ?? 'Boot',
    carClassName: overrides.carClassName ?? 'GT3',
    teamName: overrides.teamName ?? 'Apex Blue',
    startTime: overrides.startTime,
    raceDurationMins: 'raceDurationMins' in overrides ? overrides.raceDurationMins : 360,
    finishPosition: overrides.finishPosition ?? 4,
    finishPositionInClass: overrides.finishPositionInClass ?? 4,
    carsInClass: overrides.carsInClass ?? 20,
    carsOverall: overrides.carsOverall ?? 50,
    splitCount: overrides.splitCount ?? 12,
    strengthOfField: overrides.strengthOfField ?? 2450,
    lapsComplete: overrides.lapsComplete ?? 180,
    incidents: overrides.incidents ?? 10,
    reasonOut: overrides.reasonOut ?? 'Running',
    isDisqualified: overrides.isDisqualified ?? false,
    isFinished: overrides.isFinished ?? true,
    countsForParticipation: overrides.countsForParticipation ?? true,
    qualificationReason: overrides.qualificationReason ?? ParticipationQualification.QUALIFIED,
    source: overrides.source ?? RaceResultSource.AUTO_SYNC,
    team: overrides.team ?? { name: 'Apex Blue', alias: 'Blue' },
    carClass: overrides.carClass ?? {
      id: 'cc-gt3',
      shortName: 'GT3',
      name: 'GT3 Class',
      alias: null,
    },
    drivers: overrides.drivers ?? [
      {
        custId: 1001,
        userId: 'user-alice',
        displayName: 'Alice Driver',
        lapsComplete: 90,
        incidents: 4,
        user: { id: 'user-alice', name: 'Alice', image: null },
      },
      {
        custId: 1002,
        userId: 'user-bob',
        displayName: 'Bob CoDriver',
        lapsComplete: 90,
        incidents: 6,
        user: { id: 'user-bob', name: 'Bob', image: null },
      },
    ],
  }

  return {
    id: overrides.id,
    custId: 1001,
    userId: 'user-alice',
    displayName: 'Alice Driver',
    lapsComplete: 90,
    incidents: 4,
    raceResult: rr,
  }
}

describe('buildLegacyDriverHubRedirectUrl', () => {
  it('redirects cleanly to /drivers/<id> with preserved query parameters for valid IDs', () => {
    expect(buildLegacyDriverHubRedirectUrl('user_alice')).toBe('/drivers/user_alice')
    expect(buildLegacyDriverHubRedirectUrl('user-123_ABC')).toBe('/drivers/user-123_ABC')
    expect(
      buildLegacyDriverHubRedirectUrl('user_alice', {
        filter: 'upcoming',
        outcome: 'verified',
      })
    ).toBe('/drivers/user_alice?filter=upcoming&outcome=verified')
    expect(
      buildLegacyDriverHubRedirectUrl('user_alice', {
        tag: ['a', 'b'],
        empty: undefined,
      })
    ).toBe('/drivers/user_alice?tag=a&tag=b')
  })

  it('fails closed (returns null / throws) on path traversal, open-redirect, empty, and CRLF userIds', () => {
    const invalidIds = [
      '',
      '.',
      '..',
      '../admin',
      'user/special',
      '//evil.com',
      'https://evil.com',
      'user_alice\r\nSet-Cookie: evil=1',
    ]

    for (const badId of invalidIds) {
      expect(buildLegacyDriverHubRedirectUrl(badId, { filter: 'all' })).toBeNull()
      expect(() => buildDriverHubHref(badId, { tab: 'completed' })).toThrow(RangeError)
    }
  })
})

describe('parseDriverHubSearchParams & buildDriverHubHref', () => {
  it('defaults to Upcoming & Recent (overview) tab and Rolling Last 90 Days for Completed', () => {
    const state = parseDriverHubSearchParams({})
    expect(state).toEqual({
      tab: 'overview',
      timeframe: 'rolling',
      rolling: DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
      year: null,
      season: null,
      q: '',
      source: 'all',
      outcome: 'all',
      carClass: '',
      team: '',
      collapseBackups: true,
    })
    expect(buildDriverHubHref('user_alice', state)).toBe('/drivers/user_alice')
  })

  it('maps legacy ?filter=upcoming, ?filter=all, ?showCompleted=true, and ?filter=completed cleanly', () => {
    expect(parseDriverHubSearchParams({ filter: 'upcoming' }).tab).toBe('scheduled')

    const fromAll = parseDriverHubSearchParams({ filter: 'all', outcome: 'verified', q: 'Sebring' })
    expect(fromAll.tab).toBe('completed')
    expect(fromAll.timeframe).toBe('all')
    expect(fromAll.outcome).toBe('verified')
    expect(fromAll.q).toBe('Sebring')

    const fromShowCompleted = parseDriverHubSearchParams({ showCompleted: 'true' })
    expect(fromShowCompleted.tab).toBe('completed')
    expect(fromShowCompleted.timeframe).toBe('all')

    const fromCompleted = parseDriverHubSearchParams({ filter: 'completed' })
    expect(fromCompleted.tab).toBe('completed')
    expect(fromCompleted.timeframe).toBe('rolling')
    expect(fromCompleted.rolling).toBe('3m')
  })

  it('handles explicit tab, rolling=90d alias, full season labels, and backup collapse toggle', () => {
    const parsed = parseDriverHubSearchParams({
      tab: 'completed',
      filter: 'upcoming', // explicit tab wins
      timeframe: 'season',
      season: '2026 Season 4',
      source: 'spontaneous',
      outcome: 'non-qualifying',
      carClass: 'GT3',
      team: 'Apex Blue',
      backups: 'show',
    })

    expect(parsed.tab).toBe('completed')
    expect(parsed.timeframe).toBe('season')
    expect(parsed.season).toBe('2026-S4')
    expect(parsed.source).toBe('spontaneous')
    expect(parsed.outcome).toBe('non-qualifying')
    expect(parsed.carClass).toBe('GT3')
    expect(parsed.team).toBe('Apex Blue')
    expect(parsed.collapseBackups).toBe(false)

    expect(buildDriverHubHref('user_alice', parsed)).toBe(
      '/drivers/user_alice?tab=completed&timeframe=season&season=2026-S4&source=spontaneous&outcome=non-qualifying&carClass=GT3&team=Apex+Blue&backups=show'
    )

    expect(
      parseDriverHubSearchParams({ tab: 'completed', timeframe: 'rolling', rolling: '90d' }).rolling
    ).toBe('3m')
  })

  it('omits Completed-only params on Scheduled and Overview hrefs and restores defaults on Clear Filters', () => {
    expect(
      buildDriverHubHref('user_alice', {
        tab: 'scheduled',
        q: 'Sebring',
        outcome: 'verified',
      })
    ).toBe('/drivers/user_alice?tab=scheduled')

    const reset = { tab: 'completed' as const, ...getDefaultDriverHubCompletedFilters() }
    expect(buildDriverHubHref('user_alice', reset)).toBe('/drivers/user_alice?tab=completed')
  })
})

describe('computeDriverHubKpis', () => {
  it('computes Hall of Fame rolling 1y rank, Podiums breakdown + doubles, and Dentistry breakdown + tooltip', () => {
    const aliceUser = {
      id: 'user-alice',
      name: 'Alice',
      image: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class A', licenseGroup: 5, safetyRating: 3.9, irating: 2500 },
      ],
    }
    const bobUser = {
      id: 'user-bob',
      name: 'Bob',
      image: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class B', licenseGroup: 4, safetyRating: 3.1, irating: 2100 },
      ],
    }
    const carolUser = {
      id: 'user-carol',
      name: 'Carol',
      image: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class A', licenseGroup: 5, safetyRating: 4.2, irating: 2900 },
      ],
    }

    const hallOfFameParticipations = [
      // Carol: 3 races in rolling 1y -> Rank 1
      {
        userId: 'user-carol',
        raceResultId: 'r1',
        subsessionId: 101,
        startTime: new Date('2026-11-01T12:00:00Z'),
        user: carolUser,
      },
      {
        userId: 'user-carol',
        raceResultId: 'r2',
        subsessionId: 102,
        startTime: new Date('2026-10-01T12:00:00Z'),
        user: carolUser,
      },
      {
        userId: 'user-carol',
        raceResultId: 'r3',
        subsessionId: 103,
        startTime: new Date('2026-09-01T12:00:00Z'),
        user: carolUser,
      },
      // Alice: 2 races in rolling 1y + 1 race >1y old (excluded) -> Tied Rank =2 with Bob
      {
        userId: 'user-alice',
        raceResultId: 'r1',
        subsessionId: 101,
        startTime: new Date('2026-11-01T12:00:00Z'),
        user: aliceUser,
      },
      {
        userId: 'user-alice',
        raceResultId: 'r4',
        subsessionId: 104,
        startTime: new Date('2026-06-01T12:00:00Z'),
        user: aliceUser,
      },
      {
        userId: 'user-alice',
        raceResultId: 'r-old',
        subsessionId: 99,
        startTime: new Date('2025-10-01T12:00:00Z'),
        user: aliceUser,
      },
      // Bob: 2 races in rolling 1y -> Tied Rank =2
      {
        userId: 'user-bob',
        raceResultId: 'r2',
        subsessionId: 102,
        startTime: new Date('2026-10-01T12:00:00Z'),
        user: bobUser,
      },
      {
        userId: 'user-bob',
        raceResultId: 'r4',
        subsessionId: 104,
        startTime: new Date('2026-06-01T12:00:00Z'),
        user: bobUser,
      },
    ]

    const driverRaceResults = [
      // Double award: P1 (Gold Podium) + 12x in 360m = 2.00x/hr (Gold Dentistry)
      {
        id: 'res-1',
        subsessionId: 101,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 1,
        incidents: 12,
        raceDurationMins: 360,
      },
      // Duplicate subsessionId should NOT double-count
      {
        id: 'res-1-dup',
        subsessionId: 101,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 1,
        incidents: 12,
        raceDurationMins: 360,
      },
      // Double award: P2 (Silver Podium) + 18x in 360m = 3.00x/hr (Silver Dentistry)
      {
        id: 'res-2',
        subsessionId: 102,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 2,
        incidents: 18,
        raceDurationMins: 360,
      },
      // P3 only (Bronze Podium, 30x in 360m = 5.00x/hr -> no Dentistry)
      {
        id: 'res-3',
        subsessionId: 103,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 3,
        incidents: 30,
        raceDurationMins: 360,
      },
      // Dentistry only: P5 + 24x in 360m = 4.00x/hr (Bronze Dentistry)
      {
        id: 'res-4',
        subsessionId: 104,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 5,
        incidents: 24,
        raceDurationMins: 360,
      },
      // Non-qualifying solo P1 + 0x -> MUST NOT count!
      {
        id: 'res-solo',
        subsessionId: 105,
        countsForParticipation: false,
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 1,
        incidents: 0,
        raceDurationMins: 180,
      },
      // DNF P1 + 0x -> MUST NOT count!
      {
        id: 'res-dnf',
        subsessionId: 106,
        countsForParticipation: true,
        isFinished: false,
        isDisqualified: false,
        finishPositionInClass: 1,
        incidents: 0,
        raceDurationMins: 360,
      },
      // DQ P1 + 0x -> MUST NOT count!
      {
        id: 'res-dq',
        subsessionId: 107,
        countsForParticipation: true,
        isFinished: true,
        isDisqualified: true,
        finishPositionInClass: 1,
        incidents: 0,
        raceDurationMins: 360,
      },
    ]

    const ownKpis = computeDriverHubKpis({
      targetUserId: 'user-alice',
      isOwnProfile: true,
      hallOfFameParticipations,
      driverRaceResults,
      now: NOW,
    })

    expect(ownKpis.hallOfFame).toEqual({
      rank: 2,
      isTied: true,
      rankLabel: '=2',
      spotlightBadge: '=P2',
      verifiedRaceCount: 2,
      totalRankedDrivers: 3,
      href: '/hall-of-fame',
    })

    expect(ownKpis.podiums).toEqual({
      total: 3,
      gold: 1,
      silver: 1,
      bronze: 1,
      breakdownLabel: '1G·1S·1B',
      doubleAwardCount: 2,
      href: '/trophy-room?timeframe=all&mine=1&type=podium',
    })

    expect(ownKpis.dentistry).toEqual({
      total: 3,
      gold: 1,
      silver: 1,
      bronze: 1,
      breakdownLabel: '1G·1S·1B',
      tooltip: DENTISTRY_AWARD_EXPLANATION,
      href: '/trophy-room?timeframe=all&mine=1&type=dentistry',
    })
    expect(DENTISTRY_THRESHOLDS).toEqual({ GOLD: 2, SILVER: 3, BRONZE: 4 })

    // Teammate view omits `mine=1` from Trophy Room links
    const teammateKpis = computeDriverHubKpis({
      targetUserId: 'user-alice',
      isOwnProfile: false,
      hallOfFameParticipations,
      driverRaceResults,
      now: NOW,
    })
    expect(teammateKpis.podiums.href).toBe('/trophy-room?timeframe=all&type=podium')
    expect(teammateKpis.dentistry.href).toBe('/trophy-room?timeframe=all&type=dentistry')
  })

  it('returns unranked Hall of Fame KPI when driver has zero eligible races in rolling 1y window', () => {
    const kpis = computeDriverHubKpis({
      targetUserId: 'user-new',
      isOwnProfile: true,
      hallOfFameParticipations: [],
      driverRaceResults: [],
      now: NOW,
    })

    expect(kpis.hallOfFame.rank).toBeNull()
    expect(kpis.hallOfFame.verifiedRaceCount).toBe(0)
    expect(kpis.podiums.total).toBe(0)
    expect(kpis.podiums.breakdownLabel).toBe('0G·0S·0B')
    expect(kpis.dentistry.total).toBe(0)
  })
})

describe('evaluateUpcomingReadinessWarnings', () => {
  it('warns on missing iRacing team membership for real synced teams (negative iracingTeamId with synced members)', () => {
    const warnings = evaluateUpcomingReadinessWarnings({
      driverCustomerId: 1001,
      driverPrimaryStats: { licenseGroup: LicenseLevel.A, groupName: 'Class A', safetyRating: 3.5 },
      eventLicenseGroup: LicenseLevel.B,
      assignedTeam: {
        name: 'SRG Blue',
        alias: 'Blue',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
        teamMemberCustomerIds: new Set([2002, 3003]),
      },
    })

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({
      code: 'MISSING_TEAM_MEMBERSHIP',
      severity: 'warning',
      label: 'Missing iRacing team membership',
      message: 'Not a member of Blue on iRacing.',
    })

    // No warning when driver IS in synced team roster
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 2002,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.A,
          groupName: 'Class A',
          safetyRating: 3.5,
        },
        eventLicenseGroup: LicenseLevel.B,
        assignedTeam: {
          name: 'SRG Blue',
          iracingTeamId: -330963,
          isManualPlaceholder: false,
          teamMemberCustomerIds: new Set([2002, 3003]),
        },
      })
    ).toEqual([])

    // No warning for manual placeholder teams or teams with zero synced members
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.A,
          groupName: 'Class A',
          safetyRating: 3.5,
        },
        eventLicenseGroup: null,
        assignedTeam: {
          name: 'Manual Slot',
          iracingTeamId: -999999,
          isManualPlaceholder: true,
          teamMemberCustomerIds: new Set([2002]),
        },
      })
    ).toEqual([])

    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.A,
          groupName: 'Class A',
          safetyRating: 3.5,
        },
        eventLicenseGroup: null,
        assignedTeam: {
          name: 'Unsynced Placeholder',
          iracingTeamId: -999998,
          isManualPlaceholder: false,
          teamMemberCustomerIds: new Set(),
        },
      })
    ).toEqual([])
  })

  it('warns when driver license is below event minimum licenseGroup, and ignores Open to All or unsynced stats', () => {
    const warnings = evaluateUpcomingReadinessWarnings({
      driverCustomerId: 1001,
      driverPrimaryStats: { licenseGroup: LicenseLevel.C, groupName: 'Class C', safetyRating: 3.8 },
      eventLicenseGroup: LicenseLevel.B,
      assignedTeam: null,
    })

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({
      code: 'NOT_QUALIFIED_LICENSE',
      severity: 'error',
      label: 'Not qualified (license)',
      message: 'Requires Class B — current license is Class C.',
    })

    // Open to All -> no warning
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.ROOKIE,
          groupName: 'Rookie',
          safetyRating: 1.1,
        },
        eventLicenseGroup: null,
        assignedTeam: null,
      })
    ).toEqual([])

    // No synced stats -> no false warning
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: null,
        eventLicenseGroup: LicenseLevel.A,
        assignedTeam: null,
      })
    ).toEqual([])
  })

  it('warns on close to losing required license ONLY when holding exact required class (> Rookie) with SR strictly < 1.50', () => {
    expect(SAFETY_RATING_DEMOTION_WARNING_THRESHOLD).toBe(1.5)

    // Exact match + SR 1.49 -> warns
    const warn = evaluateUpcomingReadinessWarnings({
      driverCustomerId: 1001,
      driverPrimaryStats: {
        licenseGroup: LicenseLevel.B,
        groupName: 'Class B',
        safetyRating: 1.49,
      },
      eventLicenseGroup: LicenseLevel.B,
      assignedTeam: null,
    })
    expect(warn).toHaveLength(1)
    expect(warn[0]).toMatchObject({
      code: 'LOW_SAFETY_RATING',
      severity: 'warning',
      label: 'Close to losing required license',
    })
    expect(warn[0].message).toContain('1.49')

    // Exact match + SR 1.50 (at threshold, not strictly less) -> NO warning
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.B,
          groupName: 'Class B',
          safetyRating: 1.5,
        },
        eventLicenseGroup: LicenseLevel.B,
        assignedTeam: null,
      })
    ).toEqual([])

    // Higher class (Class A) + SR 1.10 on Class B event -> NO warning
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.A,
          groupName: 'Class A',
          safetyRating: 1.1,
        },
        eventLicenseGroup: LicenseLevel.B,
        assignedTeam: null,
      })
    ).toEqual([])

    // Rookie event with Rookie SR 1.10 -> NO demotion warning (cannot demote below Rookie)
    expect(
      evaluateUpcomingReadinessWarnings({
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.ROOKIE,
          groupName: 'Rookie',
          safetyRating: 1.1,
        },
        eventLicenseGroup: LicenseLevel.ROOKIE,
        assignedTeam: null,
      })
    ).toEqual([])
  })

  it('can return multiple readiness warnings simultaneously in deterministic order', () => {
    const warnings = evaluateUpcomingReadinessWarnings({
      driverCustomerId: 1001,
      driverPrimaryStats: {
        licenseGroup: LicenseLevel.B,
        groupName: 'Class B',
        safetyRating: 1.25,
      },
      eventLicenseGroup: LicenseLevel.B,
      assignedTeam: {
        name: 'SRG Gold',
        iracingTeamId: -123456,
        teamMemberCustomerIds: new Set([9999]),
      },
    })

    expect(warnings.map((w) => w.code)).toEqual(['MISSING_TEAM_MEMBERSHIP', 'LOW_SAFETY_RATING'])
  })
})

describe('buildDriverHubUpcomingEntries, partitionDriverHubOverview, & groupScheduledEntriesBySeason', () => {
  it('enriches upcoming entries with status pills, overlaps (excluding back-to-back), readiness warnings, crew, and links', () => {
    const regConfirmed = makeUpcomingRegistration({
      id: 'reg-1',
      raceId: 'race-1',
      eventId: 'evt-sebring',
      eventName: 'Sebring 12hr',
      startTime: new Date(NOW.getTime() + 2 * DAY_MS),
      endTime: new Date(NOW.getTime() + 2 * DAY_MS + 12 * HOUR_MS),
      licenseGroup: LicenseLevel.B,
      team: {
        id: 'team-blue',
        name: 'Apex Blue',
        alias: 'Blue',
        iracingTeamId: -330963,
        isManualPlaceholder: false,
        teamMembers: [{ custId: 9999 }], // Alice (1001) missing!
      },
      raceTeam: {
        id: 'rt-1',
        teamId: 'team-blue',
        discordThreadId: '1234567890',
        iracePlanUrl: 'https://iraceplan.com/plan/abc123',
        registrations: [
          { id: 'r-b', userId: 'user-bob', user: { id: 'user-bob', name: 'Bob', image: null } },
          {
            id: 'r-a',
            userId: 'user-alice',
            user: { id: 'user-alice', name: 'Alice', image: null },
          },
        ],
      },
    })

    // Overlapping race
    const regOverlap = makeUpcomingRegistration({
      id: 'reg-2',
      raceId: 'race-2',
      eventId: 'evt-atlanta',
      eventName: 'Atlanta 6hr',
      startTime: new Date(NOW.getTime() + 2 * DAY_MS + 4 * HOUR_MS),
      endTime: new Date(NOW.getTime() + 2 * DAY_MS + 10 * HOUR_MS),
    })

    // Exact back-to-back race (starts exactly when reg-1 ends) -> NOT an overlap
    const regBackToBack = makeUpcomingRegistration({
      id: 'reg-3',
      raceId: 'race-3',
      eventId: 'evt-sebring', // Same event as reg-1 -> unassigned backup slot!
      eventName: 'Sebring 12hr',
      startTime: new Date(NOW.getTime() + 2 * DAY_MS + 12 * HOUR_MS),
      endTime: new Date(NOW.getTime() + 2 * DAY_MS + 16 * HOUR_MS),
    })

    // Far future race (+30 days -> excluded from ±14d overview, included in Scheduled)
    const regFarFuture = makeUpcomingRegistration({
      id: 'reg-4',
      raceId: 'race-4',
      eventId: 'evt-daytona',
      eventName: 'Daytona 24hr',
      startTime: new Date(NOW.getTime() + 30 * DAY_MS),
      endTime: new Date(NOW.getTime() + 31 * DAY_MS),
    })

    const upcoming = buildDriverHubUpcomingEntries(
      [regFarFuture, regBackToBack, regOverlap, regConfirmed],
      {
        targetUserId: 'user-alice',
        driverCustomerId: 1001,
        driverPrimaryStats: {
          licenseGroup: LicenseLevel.B,
          groupName: 'Class B',
          safetyRating: 1.4,
        },
        discordGuildId: 'guild_123',
        now: NOW,
      }
    )

    expect(upcoming.map((e) => e.registrationId)).toEqual(['reg-1', 'reg-2', 'reg-3', 'reg-4'])
    expect(upcoming[0].status).toBe('CONFIRMED')
    expect(upcoming[0].statusLabel).toBe('Confirmed')
    expect(upcoming[0].overlaps.map((o) => o.raceId)).toEqual(['race-2'])
    expect(upcoming[0].readinessWarnings.map((w) => w.code)).toEqual([
      'MISSING_TEAM_MEMBERSHIP',
      'LOW_SAFETY_RATING',
    ])
    expect(upcoming[0].team?.crew.map((c) => c.name)).toEqual(['Alice', 'Bob'])
    expect(upcoming[0].discordThreadHref).toBe('discord://-/channels/guild_123/1234567890')
    expect(upcoming[0].iracePlanUrl).toBe('https://iraceplan.com/plan/abc123')

    const mobileUpcoming = buildDriverHubUpcomingEntries([regConfirmed], {
      targetUserId: 'user-alice',
      driverCustomerId: 1001,
      driverPrimaryStats: { licenseGroup: LicenseLevel.B, groupName: 'Class B', safetyRating: 1.4 },
      discordGuildId: 'guild_123',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      now: NOW,
    })
    expect(mobileUpcoming[0].discordThreadHref).toBe(
      'https://discord.com/channels/guild_123/1234567890'
    )

    expect(upcoming[1].status).toBe('FORMING')
    expect(upcoming[1].overlaps.map((o) => o.raceId)).toEqual(['race-1'])

    expect(upcoming[2].status).toBe('BACKUP')
    expect(upcoming[2].overlaps).toEqual([])

    // Partition overview (±14 days)
    const recentCompleted = buildDriverHubCompletedEntries(
      [],
      [
        makeParticipation({
          id: 'p-recent',
          subsessionId: 5001,
          eventName: 'Recent Monza 3hr',
          startTime: new Date(NOW.getTime() - 10 * DAY_MS),
        }),
        makeParticipation({
          id: 'p-old',
          subsessionId: 5002,
          eventName: 'Older Spa 24hr',
          startTime: new Date(NOW.getTime() - 20 * DAY_MS),
        }),
      ],
      { targetUserId: 'user-alice', driverCustomerId: 1001, now: NOW }
    ).entries

    expect(DRIVER_HUB_OVERVIEW_WINDOW_DAYS).toBe(14)
    const overview = partitionDriverHubOverview(upcoming, recentCompleted, NOW)
    expect(overview.upcomingWithinWindow.map((e) => e.registrationId)).toEqual([
      'reg-1',
      'reg-2',
      'reg-3',
    ])
    expect(overview.totalScheduledCount).toBe(4)
    expect(overview.laterScheduledCount).toBe(1)
    expect(overview.recentCompletedWithinWindow.map((e) => e.eventName)).toEqual([
      'Recent Monza 3hr',
    ])
    expect(overview.totalCompletedCount).toBe(2)

    // Scheduled season groups preserve soonest-first order
    const scheduledGroups = groupScheduledEntriesBySeason(upcoming)
    expect(scheduledGroups.length).toBeGreaterThanOrEqual(1)
    expect(scheduledGroups.flatMap((g) => g.entries.map((e) => e.registrationId))).toEqual([
      'reg-1',
      'reg-2',
      'reg-3',
      'reg-4',
    ])
  })

  it('warns when driverCustomerId is null on a synced team (including O(1) _count projection) and sanitizes malicious iracePlanUrl and unsafe Discord IDs', () => {
    const regUnsafeLinks = makeUpcomingRegistration({
      id: 'reg-unsafe',
      raceId: 'race-unsafe',
      eventId: 'evt-unsafe',
      eventName: 'Unsafe Links Endurance',
      startTime: new Date(NOW.getTime() + 1 * DAY_MS),
      endTime: new Date(NOW.getTime() + 1 * DAY_MS + 4 * HOUR_MS),
      team: {
        id: 'team-synced',
        name: 'Apex Synced',
        alias: null,
        iracingTeamId: -440001,
        isManualPlaceholder: false,
        _count: { teamMembers: 5 },
        teamMembers: [],
      },
      raceTeam: {
        id: 'rt-unsafe',
        teamId: 'team-synced',
        discordThreadId: '../bad/thread',
        iracePlanUrl: 'javascript:alert(1)',
        registrations: [],
      },
    })

    const regEvilHost = makeUpcomingRegistration({
      id: 'reg-evil-host',
      raceId: 'race-evil-host',
      eventId: 'evt-evil-host',
      eventName: 'Evil Host Race',
      startTime: new Date(NOW.getTime() + 2 * DAY_MS),
      endTime: new Date(NOW.getTime() + 2 * DAY_MS + 4 * HOUR_MS),
      team: {
        id: 'team-synced-2',
        name: 'Apex Synced 2',
        alias: null,
        iracingTeamId: -440002,
        isManualPlaceholder: false,
        _count: { teamMembers: 3 },
        teamMembers: [{ custId: 1001 }],
      },
      raceTeam: {
        id: 'rt-evil',
        teamId: 'team-synced-2',
        discordThreadId: '12345',
        iracePlanUrl: 'https://evil.com/plan/123',
        registrations: [],
      },
    })

    const entriesNullCustId = buildDriverHubUpcomingEntries([regUnsafeLinks], {
      targetUserId: 'user-alice',
      driverCustomerId: null,
      driverPrimaryStats: null,
      discordGuildId: 'guild_ok',
      now: NOW,
    })
    expect(entriesNullCustId[0].readinessWarnings.map((w) => w.code)).toEqual([
      'MISSING_TEAM_MEMBERSHIP',
    ])
    expect(entriesNullCustId[0].iracePlanUrl).toBeNull()
    expect(entriesNullCustId[0].discordThreadHref).toBeNull()

    const entriesBadGuild = buildDriverHubUpcomingEntries([regEvilHost], {
      targetUserId: 'user-alice',
      driverCustomerId: 1001,
      driverPrimaryStats: null,
      discordGuildId: 'guild/bad',
      now: NOW,
    })
    // Driver 1001 IS in teamMembers with _count=3 -> no membership warning
    expect(entriesBadGuild[0].readinessWarnings).toEqual([])
    expect(entriesBadGuild[0].iracePlanUrl).toBeNull()
    expect(entriesBadGuild[0].discordThreadHref).toBeNull()
  })

  it('enforces exact ±14-day boundaries and includes live in-progress races in partitionDriverHubOverview', () => {
    const upcomingRegs = [
      // Live in-progress race (started 1h ago, ends 3h from now) -> INCLUDED
      makeUpcomingRegistration({
        id: 'reg-live',
        raceId: 'race-live',
        startTime: new Date(NOW.getTime() - 1 * HOUR_MS),
        endTime: new Date(NOW.getTime() + 3 * HOUR_MS),
      }),
      // Exactly +14d boundary -> INCLUDED
      makeUpcomingRegistration({
        id: 'reg-exact-14d',
        raceId: 'race-exact-14d',
        startTime: new Date(NOW.getTime() + 14 * DAY_MS),
        endTime: new Date(NOW.getTime() + 14 * DAY_MS + 2 * HOUR_MS),
      }),
      // +14d + 1ms -> EXCLUDED from overview, counted in laterScheduledCount
      makeUpcomingRegistration({
        id: 'reg-over-14d',
        raceId: 'race-over-14d',
        startTime: new Date(NOW.getTime() + 14 * DAY_MS + 1),
        endTime: new Date(NOW.getTime() + 14 * DAY_MS + 2 * HOUR_MS),
      }),
    ]

    const upcoming = buildDriverHubUpcomingEntries(upcomingRegs, {
      targetUserId: 'user-alice',
      driverCustomerId: 1001,
      driverPrimaryStats: null,
      now: NOW,
    })

    const completed = buildDriverHubCompletedEntries(
      [],
      [
        // Exactly -14d boundary -> INCLUDED
        makeParticipation({
          id: 'p-exact-minus-14d',
          subsessionId: 6101,
          eventName: 'Exact -14d Race',
          startTime: new Date(NOW.getTime() - 14 * DAY_MS),
        }),
        // -14d - 1ms -> EXCLUDED
        makeParticipation({
          id: 'p-over-minus-14d',
          subsessionId: 6102,
          eventName: 'Just Over -14d Race',
          startTime: new Date(NOW.getTime() - 14 * DAY_MS - 1),
        }),
      ],
      { targetUserId: 'user-alice', driverCustomerId: 1001, now: NOW }
    ).entries

    const overview = partitionDriverHubOverview(upcoming, completed, NOW)
    expect(overview.upcomingWithinWindow.map((e) => e.registrationId)).toEqual([
      'reg-live',
      'reg-exact-14d',
    ])
    expect(overview.laterScheduledCount).toBe(1)
    expect(overview.recentCompletedWithinWindow.map((e) => e.eventName)).toEqual([
      'Exact -14d Race',
    ])
  })
})

describe('buildDriverHubCompletedEntries, formatCompletedFinishTile, & filterDriverHubCompletedEntries', () => {
  it('formats finish tiles across all states', () => {
    expect(formatCompletedFinishTile({ outcome: 'PENDING_SYNC' })).toEqual({
      label: 'Pending',
      tone: 'pending',
    })
    expect(formatCompletedFinishTile({ outcome: 'DNS' })).toEqual({ label: 'DNS', tone: 'muted' })
    expect(formatCompletedFinishTile({ outcome: 'VERIFIED', isDisqualified: true })).toEqual({
      label: 'DQ',
      tone: 'danger',
    })
    expect(formatCompletedFinishTile({ outcome: 'VERIFIED', isFinished: false })).toEqual({
      label: 'DNF',
      tone: 'warning',
    })
    expect(
      formatCompletedFinishTile({
        outcome: 'VERIFIED',
        isFinished: true,
        finishPositionInClass: 1,
        carsInClass: 24,
      })
    ).toEqual({ label: 'P1/24', tone: 'gold' })
    expect(
      formatCompletedFinishTile({
        outcome: 'VERIFIED',
        isFinished: true,
        finishPositionInClass: 2,
        carsInClass: 18,
      })
    ).toEqual({ label: 'P2/18', tone: 'silver' })
    expect(
      formatCompletedFinishTile({
        outcome: 'VERIFIED',
        isFinished: true,
        finishPositionInClass: 3,
        carsInClass: 15,
      })
    ).toEqual({ label: 'P3/15', tone: 'bronze' })
    expect(
      formatCompletedFinishTile({
        outcome: 'SOLO_RACE',
        isFinished: true,
        finishPositionInClass: 4,
        carsInClass: 18,
      })
    ).toEqual({ label: 'P4/18', tone: 'neutral' })
  })

  it('exposes full telemetry on Solo / No Club Teammate races while withholding club awards from non-qualifying runs', () => {
    const aliasLookup = buildCarClassAliasLookup([
      { name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
    ])

    // Completed multi-slot event: raced slot 1, backup slot 2 should collapse
    const racedReg = makeUpcomingRegistration({
      id: 'reg-bathurst-1',
      raceId: 'race-b1',
      eventId: 'evt-bathurst',
      eventName: 'Bathurst 12hr',
      startTime: new Date('2026-11-20T12:00:00Z'),
      endTime: new Date('2026-11-21T00:00:00Z'),
      carClass: { id: 'cc-gt3', name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
      resultOutcome: RegistrationOutcome.VERIFIED,
    })
    const backupReg = makeUpcomingRegistration({
      id: 'reg-bathurst-2',
      raceId: 'race-b2',
      eventId: 'evt-bathurst',
      eventName: 'Bathurst 12hr',
      startTime: new Date('2026-11-21T12:00:00Z'),
      endTime: new Date('2026-11-22T00:00:00Z'),
      carClass: { id: 'cc-gt3', name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
      resultOutcome: RegistrationOutcome.DNS,
    })

    const verifiedParticipation = makeParticipation({
      id: 'p-bathurst',
      subsessionId: 8001,
      raceId: 'race-b1',
      eventId: 'evt-bathurst',
      eventName: 'Bathurst 12hr',
      trackName: 'Mount Panorama',
      carClassName: 'IMSA23 GT3 Class',
      carClass: { id: 'cc-gt3', name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
      startTime: new Date('2026-11-20T12:00:00Z'),
      finishPositionInClass: 1,
      carsInClass: 24,
      incidents: 10,
      raceDurationMins: 720,
      strengthOfField: 3100,
      lapsComplete: 310,
    })

    // Spontaneous Solo P1 + 0x -> full telemetry YES, club awards NO!
    const soloParticipation = makeParticipation({
      id: 'p-solo',
      subsessionId: 8002,
      eventName: 'Solo Nurburgring Sprint',
      trackName: 'Nurburgring',
      trackConfig: 'Combined',
      carClassName: 'Porsche Cup',
      carClass: null,
      team: null,
      teamName: 'Solo Entry',
      startTime: new Date('2026-11-10T18:00:00Z'),
      finishPositionInClass: 1,
      carsInClass: 16,
      incidents: 2,
      raceDurationMins: 60,
      strengthOfField: 2200,
      lapsComplete: 8,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    // Older verified race from 2025 (outside Last 90 Days rolling default, inside All-Time / Year 2025)
    const oldParticipation = makeParticipation({
      id: 'p-old',
      subsessionId: 7001,
      eventName: 'Daytona 24hr 2025',
      trackName: 'Daytona',
      carClassName: 'GTP',
      carClass: { id: 'cc-gtp', name: 'GTP', shortName: 'GTP', alias: null },
      team: { name: 'Apex Red', alias: 'Red' },
      teamName: 'Apex Red',
      startTime: new Date('2025-01-18T14:00:00Z'),
      finishPositionInClass: 2,
      carsInClass: 20,
      incidents: 60,
      raceDurationMins: 1440,
      strengthOfField: 2800,
      lapsComplete: 750,
    })

    const built = buildDriverHubCompletedEntries(
      [racedReg, backupReg],
      [verifiedParticipation, soloParticipation, oldParticipation],
      {
        targetUserId: 'user-alice',
        driverCustomerId: 1001,
        carClassAliasLookup: aliasLookup,
        now: NOW,
      }
    )

    expect(built.totalCollapsedBackupCount).toBe(1)
    expect(built.backupSlotEntries).toHaveLength(1)
    expect(built.backupSlotEntries[0].isBackupSlot).toBe(true)

    const bathurst = built.entries.find((e) => e.subsessionId === 8001)!
    expect(bathurst.entrySource).toBe('REGISTERED')
    expect(bathurst.collapsedBackupCount).toBe(1)
    expect(bathurst.podiumTier).toBe('GOLD')
    expect(bathurst.dentistryAward?.tier).toBe('GOLD')
    expect(bathurst.trophyRoomHref).toBe('/trophy-room?trophy=rr-p-bathurst')
    expect(bathurst.strengthOfField).toBe(3100)
    expect(bathurst.incidentsPerHour).toBeCloseTo((10 * 60) / 720, 4)

    const solo = built.entries.find((e) => e.subsessionId === 8002)!
    expect(solo.entrySource).toBe('SPONTANEOUS')
    expect(solo.outcome).toBe('SOLO_RACE')
    expect(solo.finishTile).toEqual({ label: 'P1/16', tone: 'gold' })
    expect(solo.strengthOfField).toBe(2200)
    expect(solo.lapsComplete).toBe(8)
    expect(solo.incidents).toBe(2)
    expect(solo.incidentsPerHour).toBe(2)
    expect(solo.podiumTier).toBeNull()
    expect(solo.dentistryAward).toBeNull()
    expect(solo.trophyRoomHref).toBeNull()

    // Default Completed filter: Rolling · Last 90 Days excludes 2025 race
    const defaultFiltered = filterDriverHubCompletedEntries(
      built.entries,
      built.backupSlotEntries,
      getDefaultDriverHubCompletedFilters(),
      NOW
    )
    expect(defaultFiltered.resolvedTimeframe.periodLabel).toBe('Last 90 Days')
    expect(defaultFiltered.entries.map((e) => e.subsessionId)).toEqual([8001, 8002])
    expect(defaultFiltered.collapsedBackupCount).toBe(1)
    expect(defaultFiltered.hasActiveFilters).toBe(false)
    expect(defaultFiltered.seasonGroups[0].seasonLabel).toBe(formatIracingSeasonFullLabel(2026, 4))
    expect(defaultFiltered.seasonGroups[0].counts).toEqual({
      races: 2,
      verified: 1,
      podiums: 1,
      dentistry: 1,
    })

    // Toggle backup collapse OFF -> backup slot appears and collapsed chip count becomes 0
    const uncollapsed = filterDriverHubCompletedEntries(
      built.entries,
      built.backupSlotEntries,
      { ...getDefaultDriverHubCompletedFilters(), collapseBackups: false },
      NOW
    )
    expect(uncollapsed.entries).toHaveLength(3)
    expect(uncollapsed.collapsedBackupCount).toBe(0)
    expect(uncollapsed.entries.some((e) => e.isBackupSlot)).toBe(true)
    expect(uncollapsed.hasActiveFilters).toBe(true)

    // All-Time + search by original car class name ("IMSA23") + source registered
    const allTimeSearch = filterDriverHubCompletedEntries(
      built.entries,
      built.backupSlotEntries,
      {
        ...getDefaultDriverHubCompletedFilters(),
        timeframe: 'all',
        q: 'IMSA23',
        source: 'registered',
      },
      NOW
    )
    expect(allTimeSearch.totalInTimeframe).toBe(3)
    expect(allTimeSearch.matchingCount).toBe(1)
    expect(allTimeSearch.entries[0].subsessionId).toBe(8001)

    // Filter by driver name in search
    const driverSearch = filterDriverHubCompletedEntries(
      built.entries,
      built.backupSlotEntries,
      { ...getDefaultDriverHubCompletedFilters(), timeframe: 'all', q: 'Bob' },
      NOW
    )
    expect(driverSearch.matchingCount).toBe(3)

    // Filter by Year 2025
    const year2025 = filterDriverHubCompletedEntries(
      built.entries,
      built.backupSlotEntries,
      { ...getDefaultDriverHubCompletedFilters(), timeframe: 'year', year: 2025 },
      NOW
    )
    expect(year2025.entries.map((e) => e.subsessionId)).toEqual([7001])
    expect(year2025.availableTeams).toEqual(['Red'])

    // Season grouping ordering & helper sanity
    const allGroups = groupCompletedEntriesBySeason(built.entries)
    expect(allGroups.map((g) => g.seasonKey)).toEqual(['2026-S4', '2025-S1'])
    expect(formatTierBreakdown(4, 3, 2)).toBe('4G·3S·2B')
  })

  it('exposes telemetry on NO_SRG_TEAMMATE while withholding club awards, enforces countsForParticipation parity, and handles season/carClass/team/registeredTeamName/empty-history filters', () => {
    const aliasLookup = buildCarClassAliasLookup([
      { name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
    ])

    // Swapped team registration: registered on "Original Blue", raced on "Swapped Red"
    const swappedReg = makeUpcomingRegistration({
      id: 'reg-swap',
      raceId: 'race-swap',
      eventId: 'evt-swap',
      eventName: 'Spa 6hr Swap',
      startTime: new Date('2026-11-18T14:00:00Z'),
      endTime: new Date('2026-11-18T20:00:00Z'),
      teamId: 'team-orig-blue',
      team: { id: 'team-orig-blue', name: 'Original Blue', alias: 'Original Blue' },
      carClass: { id: 'cc-gt3', name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
    })

    const swappedParticipation = makeParticipation({
      id: 'p-swap',
      subsessionId: 9101,
      raceId: 'race-swap',
      eventId: 'evt-swap',
      eventName: 'Spa 6hr Swap',
      carClassName: 'IMSA23 GT3 Class',
      carClass: { id: 'cc-gt3', name: 'IMSA23 GT3 Class', shortName: 'GT3', alias: 'GT3' },
      teamId: 'team-swapped-red',
      teamName: 'Swapped Red',
      team: { name: 'Swapped Red', alias: 'Swapped Red' },
      startTime: new Date('2026-11-18T14:00:00Z'),
      finishPositionInClass: 2,
      carsInClass: 20,
      incidents: 6,
      raceDurationMins: 360,
    })

    // Non-qualifying NO_SRG_TEAMMATE P1 + 0x -> telemetry YES, club awards NO
    const noTeammateParticipation = makeParticipation({
      id: 'p-no-mate',
      subsessionId: 9102,
      eventName: 'Guest Team 4hr',
      carClassName: 'GT3',
      carClass: null,
      teamName: 'swapped red', // Different casing to test case-insensitive availableTeams dedupe
      team: { name: 'swapped red', alias: 'swapped red' },
      startTime: new Date('2026-11-12T14:00:00Z'),
      finishPositionInClass: 1,
      carsInClass: 18,
      incidents: 2,
      raceDurationMins: 240,
      strengthOfField: 2600,
      lapsComplete: 130,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    })

    // Parity guard: countsForParticipation=false even with QUALIFIED reason must NOT earn club awards
    const parityGuardParticipation = makeParticipation({
      id: 'p-parity',
      subsessionId: 9103,
      eventName: 'Parity Guard Race',
      startTime: new Date('2025-02-10T14:00:00Z'),
      finishPositionInClass: 1,
      carsInClass: 12,
      incidents: 0,
      raceDurationMins: 180,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.QUALIFIED,
    })

    const built = buildDriverHubCompletedEntries(
      [swappedReg],
      [swappedParticipation, noTeammateParticipation, parityGuardParticipation],
      {
        targetUserId: 'user-alice',
        driverCustomerId: 1001,
        carClassAliasLookup: aliasLookup,
        now: NOW,
      }
    )

    const noMate = built.entries.find((e) => e.subsessionId === 9102)!
    expect(noMate.outcome).toBe('NO_SRG_TEAMMATE')
    expect(noMate.strengthOfField).toBe(2600)
    expect(noMate.lapsComplete).toBe(130)
    expect(noMate.incidents).toBe(2)
    expect(noMate.incidentsPerHour).toBe(0.5)
    expect(noMate.podiumTier).toBeNull()
    expect(noMate.dentistryAward).toBeNull()
    expect(noMate.trophyRoomHref).toBeNull()

    const parityEntry = built.entries.find((e) => e.subsessionId === 9103)!
    expect(parityEntry.podiumTier).toBeNull()
    expect(parityEntry.dentistryAward).toBeNull()
    expect(parityEntry.trophyRoomHref).toBeNull()

    // Season timeframe preserves default rolling window ('3m') on resolvedTimeframe
    const seasonFiltered = filterDriverHubCompletedEntries(
      built.entries,
      [],
      {
        ...getDefaultDriverHubCompletedFilters(),
        timeframe: 'season',
        season: '2026-S4',
        carClass: 'IMSA23 GT3 Class', // original aliased name resolves to canonical 'GT3'
        team: 'Swapped Red',
      },
      NOW
    )
    expect(seasonFiltered.resolvedTimeframe.timeframe).toBe('season')
    expect(seasonFiltered.resolvedTimeframe.selectedRollingWindow).toBe(
      DRIVER_HUB_DEFAULT_ROLLING_WINDOW
    )
    expect(seasonFiltered.resolvedTimeframe.periodLabel).toBe('2026 Season 4')
    expect(seasonFiltered.resolvedCarClass).toBe('GT3')
    expect(seasonFiltered.carClassHoverTitleByDisplayName).toEqual({
      GT3: 'GT3 Class, IMSA23 GT3 Class',
    })
    // Case-insensitive team deduplication ("Swapped Red" and "swapped red" collapse to 1 option)
    expect(seasonFiltered.availableTeams).toEqual(['Swapped Red'])
    expect(seasonFiltered.entries.map((e) => e.subsessionId)).toEqual([9101, 9102])

    // Search matches registeredTeamName ("Original Blue") on swapped entry
    const registeredTeamSearch = filterDriverHubCompletedEntries(
      built.entries,
      [],
      { ...getDefaultDriverHubCompletedFilters(), timeframe: 'all', q: 'Original Blue' },
      NOW
    )
    expect(registeredTeamSearch.entries.map((e) => e.subsessionId)).toEqual([9101])

    // Empty history behaves cleanly with empty dropdowns & season groups
    const empty = filterDriverHubCompletedEntries(
      [],
      [],
      getDefaultDriverHubCompletedFilters(),
      NOW
    )
    expect(empty.entries).toEqual([])
    expect(empty.seasonGroups).toEqual([])
    expect(empty.availableCarClasses).toEqual([])
    expect(empty.carClassHoverTitleByDisplayName).toEqual({})
    expect(empty.availableTeams).toEqual([])
    expect(empty.totalInTimeframe).toBe(0)
    expect(empty.matchingCount).toBe(0)
    expect(empty.hasActiveFilters).toBe(false)
  })
})

describe('buildDriverHubIdentity', () => {
  it('selects Sports Car primary license, uses canonical #RRGGBB colors, and sanitizes avatar URLs', () => {
    const identity = buildDriverHubIdentity({
      id: 'user-alice',
      name: 'Alice Racer',
      image: 'https://cdn.discordapp.com/avatars/123/abc.png',
      iracingCustomerId: 1001,
      racerStats: [
        {
          categoryId: 1,
          category: 'Oval',
          groupName: 'Class C',
          licenseGroup: 3,
          safetyRating: 3.1,
          irating: 1600,
          color: 'facc15',
        },
        {
          categoryId: 5,
          category: 'Sports Car',
          groupName: 'Class A',
          licenseGroup: 5,
          safetyRating: 4.12,
          irating: 2890,
          color: '0153db',
        },
      ],
    })

    expect(identity.displayName).toBe('Alice Racer')
    expect(identity.initials).toBe('AR')
    expect(identity.image).toBe('https://cdn.discordapp.com/avatars/123/abc.png')
    expect(identity.primaryLicense?.categoryId).toBe(5)
    expect(identity.primaryLicense?.color).toBe('#3b82f6')

    const unsafeAvatar = buildDriverHubIdentity({
      id: 'user-x',
      name: null,
      iracingName: 'Fallback Driver',
      image: 'https://evil.example.com/avatar.png',
    })
    expect(unsafeAvatar.displayName).toBe('Fallback Driver')
    expect(unsafeAvatar.image).toBeNull()
  })
})
