import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import { getRollingCutoffDate } from '@/lib/results-timeframe-utils'
import { mockResolvedPayload, mockResolvedPayloadOnce } from '@/lib/test-helpers/prisma-mock'
import { LicenseLevel } from '@/lib/utils'
import { loadDriverHubData } from '@/lib/driver-hub-data'

type DriverHubUserPayload = Prisma.UserGetPayload<{ include: { racerStats: true } }>
type DriverHubUpcomingRegPayload = Prisma.RegistrationGetPayload<{
  include: {
    carClass: true
    team: {
      include: {
        _count: { select: { teamMembers: true } }
        teamMembers: true
      }
    }
    raceTeam: {
      include: {
        registrations: { include: { user: true; manualDriver: true } }
      }
    }
    race: {
      include: {
        event: { include: { carClasses: true; races: true } }
      }
    }
  }
}>
type DriverHubRaceResultDriverPayload = Prisma.RaceResultDriverGetPayload<{
  include: {
    raceResult: {
      include: {
        team: true
        carClass: true
        drivers: { include: { user: true } }
      }
    }
  }
}>
type DriverHubEventPayload = Prisma.EventGetPayload<{
  include: { races: { include: { registrations: true } } }
}>

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: vi.fn(),
    },
    registration: {
      findMany: vi.fn(),
    },
    raceResultDriver: {
      findMany: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
    },
    event: {
      findMany: vi.fn(),
    },
  },
}))

const NOW = new Date('2026-12-15T12:00:00Z')

describe('loadDriverHubData', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns null without running secondary queries when targetUserId does not exist', async () => {
    const prisma = (await import('@/lib/prisma')).default
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null)

    const result = await loadDriverHubData({
      targetUserId: 'missing-user',
      viewerUserId: 'viewer-1',
      now: NOW,
    })

    expect(result).toBeNull()
    expect(prisma.registration.findMany).not.toHaveBeenCalled()
    expect(prisma.raceResultDriver.findMany).not.toHaveBeenCalled()
    expect(prisma.event.findMany).not.toHaveBeenCalled()
  })

  it('splits upcoming/completed queries with O(1) teamMembers, slims HoF query without User/RacerStats joins, enforces non-PII selects and strict own-profile editability', async () => {
    const prisma = (await import('@/lib/prisma')).default

    mockResolvedPayload<DriverHubUserPayload | null>(prisma.user.findUnique, {
      id: 'user-alice',
      name: 'Alice',
      image: 'https://cdn.discordapp.com/avatars/123/alice.png',
      iracingName: 'Alice Racer',
      iracingCustomerId: 1001,
      racerStats: [
        {
          categoryId: 5,
          category: 'Sports Car',
          groupName: 'Class B',
          licenseGroup: LicenseLevel.B,
          safetyRating: 1.35,
          irating: 2450,
        },
      ],
    })

    // 1st registration.findMany = upcoming (gt: now); 2nd = completed (lte: now)
    mockResolvedPayloadOnce<DriverHubUpcomingRegPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-upcoming',
        raceId: 'race-up-1',
        teamId: 'team-blue',
        raceTeamId: 'rt-1',
        carClassId: 'cc-gt3',
        resultOutcome: null,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null },
        team: {
          id: 'team-blue',
          name: 'Apex Blue',
          alias: 'Blue',
          iracingTeamId: -330963,
          isManualPlaceholder: false,
          _count: { teamMembers: 8 },
          teamMembers: [], // O(1) filtered lookup returned 0 -> Alice (1001) missing!
        },
        raceTeam: {
          id: 'rt-1',
          teamId: 'team-blue',
          discordThreadId: 'thread_42',
          iracePlanUrl: 'https://iraceplan.com/plan/xyz',
          registrations: [
            {
              id: 'r-alice',
              userId: 'user-alice',
              manualDriverId: null,
              user: { id: 'user-alice', name: 'Alice', iracingName: null, image: null },
              manualDriver: null,
            },
          ],
        },
        race: {
          id: 'race-up-1',
          eventId: 'evt-sebring',
          startTime: new Date('2026-12-20T14:00:00Z'),
          endTime: new Date('2026-12-21T02:00:00Z'),
          teamsAssigned: true,
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'evt-sebring',
            name: 'Sebring 12hr',
            track: 'Sebring',
            trackConfig: null,
            licenseGroup: LicenseLevel.B,
            sportingRuleset: null,
            discordTeamsThreadId: null,
            discordTeamThreads: null,
            durationMins: 720,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
            carClasses: [{ id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null }],
            races: [{ id: 'race-up-1', startTime: new Date('2026-12-20T14:00:00Z') }],
          },
        },
      },
    ])
    vi.mocked(prisma.registration.findMany).mockResolvedValueOnce([])

    // 1st raceResultDriver.findMany = target driver participations; 2nd = slim rolling 1y HoF
    mockResolvedPayloadOnce<DriverHubRaceResultDriverPayload[]>(prisma.raceResultDriver.findMany, [
      {
        id: 'rrd-1',
        custId: 1001,
        userId: 'user-alice',
        displayName: 'Alice Racer',
        lapsComplete: 95,
        incidents: 3,
        raceResult: {
          id: 'rr-1',
          subsessionId: 88001,
          raceId: null,
          eventId: null,
          teamId: 'team-blue',
          eventName: 'Watkins Glen 6hr',
          seriesName: 'IMSA Endurance',
          trackName: 'Watkins Glen',
          trackConfig: 'Boot',
          carClassName: 'GT3',
          teamName: 'Apex Blue',
          startTime: new Date('2026-11-15T14:00:00Z'),
          raceDurationMins: 360,
          finishPosition: 2,
          finishPositionInClass: 1,
          carsInClass: 22,
          carsOverall: 50,
          splitCount: 10,
          strengthOfField: 2800,
          lapsComplete: 190,
          incidents: 8,
          reasonOut: 'Running',
          isDisqualified: false,
          isFinished: true,
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
          source: RaceResultSource.AUTO_SYNC,
          team: { name: 'Apex Blue', alias: 'Blue' },
          carClass: { id: 'cc-gt3', shortName: 'GT3', name: 'GT3 Class', alias: null },
          drivers: [
            {
              custId: 1001,
              userId: 'user-alice',
              displayName: 'Alice Racer',
              lapsComplete: 95,
              incidents: 3,
              user: { id: 'user-alice', name: 'Alice', image: null },
            },
            {
              custId: 1002,
              userId: 'user-bob',
              displayName: 'Bob Driver',
              lapsComplete: 95,
              incidents: 5,
              user: { id: 'user-bob', name: 'Bob', image: null },
            },
          ],
        },
      },
    ])
    mockResolvedPayloadOnce<DriverHubRaceResultDriverPayload[]>(prisma.raceResultDriver.findMany, [
      {
        userId: 'user-alice',
        raceResultId: 'rr-1',
        raceResult: { subsessionId: 88001, startTime: new Date('2026-11-15T14:00:00Z') },
      },
    ])

    vi.mocked(prisma.carClass.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    const ownData = await loadDriverHubData({
      targetUserId: 'user-alice',
      viewerUserId: 'user-alice',
      discordGuildId: 'guild_99',
      now: NOW,
    })

    expect(ownData).not.toBeNull()
    expect(ownData!.isOwnProfile).toBe(true)
    expect(ownData!.canEdit).toBe(true)
    expect(ownData!.pinnedEvents).toEqual([])
    expect(ownData!.kpis.hallOfFame.rank).toBe(1)
    expect(ownData!.kpis.hallOfFame.verifiedRaceCount).toBe(1)
    expect(ownData!.kpis.podiums.total).toBe(1)
    expect(ownData!.kpis.podiums.doubleAwardCount).toBe(1)
    expect(ownData!.kpis.dentistry.total).toBe(1)
    expect(ownData!.upcomingEntries).toHaveLength(1)
    expect(ownData!.upcomingEntries[0].readinessWarnings.map((w) => w.code)).toEqual([
      'MISSING_TEAM_MEMBERSHIP',
      'LOW_SAFETY_RATING',
    ])
    expect(ownData!.upcomingEntries[0].discordThreadHref).toBe(
      'discord://-/channels/guild_99/thread_42'
    )
    expect(ownData!.upcomingEntries[0].iracePlanUrl).toBe('https://iraceplan.com/plan/xyz')
    expect(ownData!.completedEntries).toHaveLength(1)
    expect(ownData!.completedEntries[0].podiumTier).toBe('GOLD')
    expect(ownData!.completedEntries[0].dentistryAward?.tier).toBe('GOLD')

    // Verify user query never selects PII (email, accounts)
    const userQueryArg = vi.mocked(prisma.user.findUnique).mock.calls[0]?.[0]
    expect(userQueryArg?.select).toBeDefined()
    expect(userQueryArg?.select).not.toHaveProperty('email')
    expect(userQueryArg?.select).not.toHaveProperty('accounts')

    // Verify split upcoming vs completed registration queries and O(1) teamMembers select
    expect(prisma.registration.findMany).toHaveBeenCalledTimes(2)
    const upcomingRegQuery = vi.mocked(prisma.registration.findMany).mock.calls[0]?.[0]
    const completedRegQuery = vi.mocked(prisma.registration.findMany).mock.calls[1]?.[0]
    expect(upcomingRegQuery?.where).toEqual({
      userId: 'user-alice',
      race: { endTime: { gt: NOW } },
    })
    const upcomingTeamSelect =
      upcomingRegQuery?.select?.team &&
      typeof upcomingRegQuery.select.team === 'object' &&
      'select' in upcomingRegQuery.select.team
        ? upcomingRegQuery.select.team.select
        : undefined
    expect(upcomingTeamSelect?._count).toEqual({ select: { teamMembers: true } })
    expect(upcomingTeamSelect?.teamMembers).toEqual({
      where: { custId: 1001 },
      select: { custId: true },
      take: 1,
    })
    expect(completedRegQuery?.where).toEqual({
      userId: 'user-alice',
      race: { endTime: { lte: NOW } },
    })
    expect(completedRegQuery?.select).toBeDefined()
    expect(completedRegQuery?.select).not.toHaveProperty('raceTeam')

    // Verify slim HoF query filters countsForParticipation + rolling 1y cutoff without User/RacerStats joins
    const hofQuery = vi.mocked(prisma.raceResultDriver.findMany).mock.calls[1]?.[0]
    expect(hofQuery?.where).toEqual({
      userId: { not: null },
      raceResult: {
        countsForParticipation: true,
        startTime: { gte: getRollingCutoffDate('1y', NOW) },
      },
    })
    expect(hofQuery?.select).toEqual({
      userId: true,
      raceResultId: true,
      raceResult: {
        select: {
          subsessionId: true,
          startTime: true,
        },
      },
    })
    expect(hofQuery?.select).not.toHaveProperty('user')

    // Verify teammate (even an admin) receives strictly read-only canEdit: false and skips pinned events query
    vi.mocked(prisma.event.findMany).mockClear()
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])
    const teammateData = await loadDriverHubData({
      targetUserId: 'user-alice',
      viewerUserId: 'admin-viewer',
      now: NOW,
    })
    expect(teammateData!.isOwnProfile).toBe(false)
    expect(teammateData!.canEdit).toBe(false)
    expect(teammateData!.pinnedEvents).toEqual([])
    expect(prisma.event.findMany).not.toHaveBeenCalled()
  })

  it('fetches and formats active pinned events in chronological order on own Driver Hub while skipping the query on teammate hubs', async () => {
    const prisma = (await import('@/lib/prisma')).default

    mockResolvedPayload<DriverHubUserPayload | null>(prisma.user.findUnique, {
      id: 'user-alice',
      name: 'Alice',
      image: null,
      iracingName: 'Alice Racer',
      iracingCustomerId: 1001,
      racerStats: [],
    })
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([])

    const monzaLater = {
      id: 'evt-monza',
      name: 'Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      startTime: new Date('2026-12-28T13:00:00Z'),
      endTime: new Date('2026-12-29T13:00:00Z'),
      pinnedAt: new Date('2026-12-01T10:00:00Z'),
      pinNote: 'Need 2 more GT3 drivers',
      sportingRuleset: 'IMSA',
      races: [
        {
          id: 'race-monza-1',
          startTime: new Date('2026-12-28T13:00:00Z'),
          endTime: new Date('2026-12-29T13:00:00Z'),
          registrations: [{ id: 'reg-b1', userId: 'user-bob', manualDriverId: null }],
        },
      ],
    }

    const sebringSooner = {
      id: 'evt-sebring',
      name: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: null,
      startTime: new Date('2026-12-20T14:00:00Z'),
      endTime: new Date('2026-12-21T02:00:00Z'),
      pinnedAt: new Date('2026-12-10T10:00:00Z'),
      pinNote: 'Practice server opens Wednesday',
      sportingRuleset: null,
      races: [
        {
          id: 'race-seb-1',
          startTime: new Date('2026-12-20T14:00:00Z'),
          endTime: new Date('2026-12-21T02:00:00Z'),
          registrations: [
            { id: 'reg-a1', userId: 'user-alice', manualDriverId: null },
            { id: 'reg-b2', userId: 'user-bob', manualDriverId: null },
          ],
        },
      ],
    }

    mockResolvedPayloadOnce<DriverHubEventPayload[]>(prisma.event.findMany, [
      monzaLater,
      sebringSooner,
    ])

    const ownData = await loadDriverHubData({
      targetUserId: 'user-alice',
      viewerUserId: 'user-alice',
      now: NOW,
    })

    expect(prisma.event.findMany).toHaveBeenCalledTimes(1)
    const eventQueryArg = vi.mocked(prisma.event.findMany).mock.calls[0]?.[0]
    expect(eventQueryArg?.where).toEqual({
      pinnedAt: { not: null },
      endTime: { gt: NOW },
    })
    expect(eventQueryArg?.orderBy).toEqual([
      { startTime: 'asc' },
      { pinnedAt: 'asc' },
      { id: 'asc' },
    ])
    // Ensure strictly non-PII selects (no user joins on registrations)
    const racesSelectArg =
      eventQueryArg?.select?.races &&
      typeof eventQueryArg.select.races === 'object' &&
      'select' in eventQueryArg.select.races
        ? eventQueryArg.select.races.select
        : undefined
    const regSelectArg =
      racesSelectArg?.registrations &&
      typeof racesSelectArg.registrations === 'object' &&
      'select' in racesSelectArg.registrations
        ? racesSelectArg.registrations.select
        : undefined
    expect(regSelectArg).toEqual({
      id: true,
      userId: true,
      manualDriverId: true,
    })

    // Chronological order: Sebring first (Dec 20) even though Monza was pinned earlier (Dec 1)
    expect(ownData!.pinnedEvents).toHaveLength(2)
    expect(ownData!.pinnedEvents[0]).toMatchObject({
      eventId: 'evt-sebring',
      eventHref: '/events?eventId=evt-sebring',
      eventName: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      driverCount: 2,
      driverCountLabel: '2 drivers',
      pinNote: 'Practice server opens Wednesday',
      isSignedUp: true,
      ruleset: null,
    })
    expect(ownData!.pinnedEvents[1]).toMatchObject({
      eventId: 'evt-monza',
      eventHref: '/events?eventId=evt-monza',
      eventName: 'Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      driverCount: 1,
      driverCountLabel: '1 driver',
      pinNote: 'Need 2 more GT3 drivers',
      isSignedUp: false,
      ruleset: expect.objectContaining({ code: 'IMSA', shortLabel: 'IMSA' }),
    })

    // Teammate view must NOT query pinned events and must return []
    vi.mocked(prisma.event.findMany).mockClear()
    const teammateData = await loadDriverHubData({
      targetUserId: 'user-alice',
      viewerUserId: 'user-bob',
      now: NOW,
    })
    expect(prisma.event.findMany).not.toHaveBeenCalled()
    expect(teammateData!.pinnedEvents).toEqual([])
  })

  it('handles iracingCustomerId: null cleanly without custId: null filter on race results or upcoming teamMembers', async () => {
    const prisma = (await import('@/lib/prisma')).default

    mockResolvedPayload<DriverHubUserPayload | null>(prisma.user.findUnique, {
      id: 'user-no-cid',
      name: 'No CustId Driver',
      image: null,
      iracingName: null,
      iracingCustomerId: null,
      racerStats: [],
    })
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    const data = await loadDriverHubData({
      targetUserId: 'user-no-cid',
      viewerUserId: 'user-no-cid',
      now: NOW,
    })

    expect(data).not.toBeNull()
    const driverResultsQuery = vi.mocked(prisma.raceResultDriver.findMany).mock.calls[0]?.[0]
    expect(driverResultsQuery?.where).toEqual({ userId: 'user-no-cid' })

    const upcomingRegQuery = vi.mocked(prisma.registration.findMany).mock.calls[0]?.[0]
    const teamSelectArg =
      upcomingRegQuery?.select?.team &&
      typeof upcomingRegQuery.select.team === 'object' &&
      'select' in upcomingRegQuery.select.team
        ? upcomingRegQuery.select.team.select
        : undefined
    expect(teamSelectArg).not.toHaveProperty('teamMembers')
    expect(teamSelectArg?._count).toEqual({ select: { teamMembers: true } })
  })
})
