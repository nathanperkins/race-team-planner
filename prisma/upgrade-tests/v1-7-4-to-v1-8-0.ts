import { expect } from 'vitest'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import type { MigrationUpgradeSpec } from './types'

/**
 * Upgrade-path integration test spec for `v1.7.4 -> v1.8.0`.
 *
 * Covers all Milestone 1.8 migrations applied in production order over a
 * populated `v1.7.4` database (`20261203080000_add_event_race_week_num`):
 *   - `20261205033500_add_race_results_schema` (Event.seriesId/seasonId backfill, Race sync defaults, RaceResult/RaceResultDriver)
 *   - `20261205040000_add_race_team_model` (RaceTeam canonical class majority/tie-break backfill, discordThreadId migration, Registration healing)
 *   - `20261205050000_add_race_team_iraceplan_url` (RaceTeam.iracePlanUrl)
 *   - `20261205183500_add_team_required_for_onboarding` (Team.requiredForOnboarding default)
 */
export const v174ToV180UpgradeSpec: MigrationUpgradeSpec = {
  name: 'v1.7.4 -> v1.8.0',
  fromMigration: '20261203080000_add_event_race_week_num',

  async seedBeforeUpgrade(client) {
    const now = '2026-12-01T00:00:00.000Z'

    // 1. Users (both with and without iracingCustomerId)
    await client.query(
      `INSERT INTO "User" ("id", "name", "email", "role", "iracingCustomerId", "iracingName", "expectationsVersion", "onboardedAnnounced", "createdAt", "updatedAt")
       VALUES
         ('user-alice', 'Alice Racer', 'alice@example.com', 'ADMIN', 100001, 'Alice Racer', 1, true, $1, $1),
         ('user-bob', 'Bob Racer', 'bob@example.com', 'USER', 100002, 'Bob Racer', 1, true, $1, $1),
         ('user-charlie', 'Charlie Racer', 'charlie@example.com', 'USER', 100003, 'Charlie Racer', 1, true, $1, $1),
         ('user-dana', 'Dana NoID', 'dana@example.com', 'USER', NULL, NULL, 0, false, $1, $1),
         ('user-evan', 'Evan Racer', 'evan@example.com', 'USER', 100005, 'Evan Racer', 1, true, $1, $1)`,
      [now]
    )

    // 2. CarClasses
    await client.query(
      `INSERT INTO "CarClass" ("id", "externalId", "name", "shortName", "createdAt", "updatedAt")
       VALUES
         ('cc-gt3', 2708, 'GT3 Class', 'GT3', $1, $1),
         ('cc-gtp', 4029, 'IMSA GTP', 'GTP', $1, $1),
         ('cc-lmp2', 2523, 'LMP2 Class', 'LMP2', $1, $1)`,
      [now]
    )

    // 3. Teams (real negative iRacing team IDs with TeamMembers + manual placeholder team -1)
    await client.query(
      `INSERT INTO "Team" ("id", "name", "alias", "iracingTeamId", "createdAt", "updatedAt")
       VALUES
         ('team-blue', 'APEX Racing Blue', 'Blue', -330963, $1, $1),
         ('team-red', 'APEX Racing Red', 'Red', -330964, $1, $1),
         ('team-manual', 'Manual Placeholder Squad', NULL, -1, $1, $1)`,
      [now]
    )

    await client.query(
      `INSERT INTO "TeamMember" ("id", "custId", "displayName", "createdAt", "updatedAt")
       VALUES
         ('tm-alice', 100001, 'Alice Racer', $1, $1),
         ('tm-bob', 100002, 'Bob Racer', $1, $1),
         ('tm-evan', 100005, 'Evan Racer', $1, $1)`,
      [now]
    )

    await client.query(
      `INSERT INTO "_TeamToTeamMember" ("A", "B")
       VALUES
         ('team-blue', 'tm-alice'),
         ('team-blue', 'tm-bob'),
         ('team-red', 'tm-evan')`
    )

    // 4. Events covering synced, custom, malformed/boundary externalIds, and both
    //    race-scoped and flat Event.discordTeamThreads JSONB formats (including an
    //    orphan thread entry whose (raceId, teamId) has 0 assigned registrations)
    const daytonaThreads = JSON.stringify({
      'race-daytona-1': {
        'team-blue': 'thread-daytona-blue',
        'team-red': 'thread-daytona-red',
      },
      'race-daytona-2': {
        'team-blue': '',
        // Orphan legacy thread: team-red has 0 assigned registrations on race-daytona-2
        'team-red': 'orphan-thread-daytona2-red',
      },
    })
    const spaFlatThreads = JSON.stringify({
      'team-blue': 'flat-thread-spa-blue',
    })

    await client.query(
      `INSERT INTO "Event" ("id", "name", "track", "trackConfig", "externalId", "raceWeekNum", "startTime", "endTime", "customCarClasses", "discordTeamsThreadId", "discordTeamThreads", "createdAt", "updatedAt")
       VALUES
         ('event-daytona', 'Daytona 24', 'Daytona International Speedway', 'Road Course', 'ir_447_5101_w3', 3, '2026-01-17T13:00:00.000Z', '2026-01-18T17:00:00.000Z', ARRAY[]::TEXT[], 'forum-thread-daytona', $2::jsonb, $1, $1),
         ('event-spa', 'Spa 24', 'Circuit de Spa-Francorchamps', 'Grand Prix Pits', 'ir_999_6000_w12', 12, '2026-07-18T12:00:00.000Z', '2026-07-19T12:00:00.000Z', ARRAY[]::TEXT[], 'forum-thread-spa', $3::jsonb, $1, $1),
         ('event-custom', 'Club Fun Run', 'Lime Rock Park', 'Classic', NULL, NULL, '2026-03-01T18:00:00.000Z', '2026-03-01T20:00:00.000Z', ARRAY['MX-5']::TEXT[], NULL, NULL, $1, $1),
         ('event-malformed', 'Legacy Custom External ID', 'Sebring International Raceway', NULL, 'custom_1', NULL, '2026-03-15T12:00:00.000Z', '2026-03-16T00:00:00.000Z', ARRAY[]::TEXT[], NULL, NULL, $1, $1),
         ('event-zero-series', 'Zero Series Boundary', 'Watkins Glen International', NULL, 'ir_0_500_w1', 1, '2026-04-01T12:00:00.000Z', '2026-04-01T18:00:00.000Z', ARRAY[]::TEXT[], NULL, NULL, $1, $1),
         ('event-overflow', 'Overflow Series Boundary', 'Road Atlanta', NULL, 'ir_99999999999_1_w1', 1, '2026-05-01T12:00:00.000Z', '2026-05-01T22:00:00.000Z', ARRAY[]::TEXT[], NULL, NULL, $1, $1)`,
      [now, daytonaThreads, spaFlatThreads]
    )

    // 5. Races
    await client.query(
      `INSERT INTO "Race" ("id", "externalId", "eventId", "startTime", "endTime", "teamsAssigned", "maxDriversPerTeam", "teamAssignmentStrategy", "createdAt", "updatedAt")
       VALUES
         ('race-daytona-1', 'ir_447_5101_w3_s0', 'event-daytona', '2026-01-17T13:00:00.000Z', '2026-01-18T13:00:00.000Z', true, 4, 'BALANCED_IRATING', $1, $1),
         ('race-daytona-2', 'ir_447_5101_w3_s1', 'event-daytona', '2026-01-17T17:00:00.000Z', '2026-01-18T17:00:00.000Z', true, 4, 'BALANCED_IRATING', $1, $1),
         ('race-spa-1', 'ir_999_6000_w12_s0', 'event-spa', '2026-07-18T12:00:00.000Z', '2026-07-19T12:00:00.000Z', true, 4, 'BALANCED_IRATING', $1, $1)`,
      [now]
    )

    // 6. ManualDriver
    await client.query(
      `INSERT INTO "ManualDriver" ("id", "name", "image", "irating", "createdAt", "updatedAt")
       VALUES ('md-guest', 'Guest Driver', 'https://example.com/guest.png', 2100, $1, $1)`,
      [now]
    )

    // 7. Registrations:
    //    - (race-daytona-1, team-blue): majority vote conflict (2 GT3 vs 1 GTP -> canonical GT3)
    //    - (race-daytona-1, team-red): 1-vs-1 tie (LMP2 created earlier vs GT3 created later -> earliest createdAt wins LMP2)
    //    - (race-daytona-1, unassigned): ManualDriver with teamId = NULL keeps original GTP class
    //    - (race-daytona-2, team-blue): normal single-class team including a ManualDriver + empty-string thread ID
    //    - (race-spa-1, team-blue): normal single-class team on event with flat discordTeamThreads JSONB
    await client.query(
      `INSERT INTO "Registration" ("id", "userId", "manualDriverId", "raceId", "carClassId", "teamId", "notes", "createdAt", "updatedAt")
       VALUES
         ('reg-d1-alice',   'user-alice',   NULL,       'race-daytona-1', 'cc-gt3',  'team-blue', 'GT3 majority #1',    '2026-12-01T09:00:00.000Z', $1),
         ('reg-d1-bob',     'user-bob',     NULL,       'race-daytona-1', 'cc-gt3',  'team-blue', 'GT3 majority #2',    '2026-12-01T09:05:00.000Z', $1),
         ('reg-d1-charlie', 'user-charlie', NULL,       'race-daytona-1', 'cc-gtp',  'team-blue', 'GTP minority',       '2026-12-01T08:00:00.000Z', $1),
         ('reg-d1-dana',    'user-dana',    NULL,       'race-daytona-1', 'cc-lmp2', 'team-red',  'Tie winner earliest','2026-12-01T10:00:00.000Z', $1),
         ('reg-d1-evan',    'user-evan',    NULL,       'race-daytona-1', 'cc-gt3',  'team-red',  'Tie loser later',    '2026-12-01T11:00:00.000Z', $1),
         ('reg-d1-guest',   NULL,           'md-guest', 'race-daytona-1', 'cc-gtp',  NULL,        'Unassigned manual',  '2026-12-01T12:00:00.000Z', $1),
         ('reg-d2-alice',   'user-alice',   NULL,       'race-daytona-2', 'cc-gt3',  'team-blue', 'Slot 2 user',        '2026-12-01T13:00:00.000Z', $1),
         ('reg-d2-guest',   NULL,           'md-guest', 'race-daytona-2', 'cc-gt3',  'team-blue', 'Slot 2 manual',      '2026-12-01T13:05:00.000Z', $1),
         ('reg-spa-bob',    'user-bob',     NULL,       'race-spa-1',     'cc-gt3',  'team-blue', 'Spa flat JSONB',     '2026-12-01T14:00:00.000Z', $1)`,
      [now]
    )
  },

  async verifyAfterUpgrade({ prisma }) {
    // 1. Zero data loss on pre-existing tables
    const [userCount, carClassCount, teamCount, teamMemberCount, eventCount, raceCount, regCount] =
      await Promise.all([
        prisma.user.count(),
        prisma.carClass.count(),
        prisma.team.count(),
        prisma.teamMember.count(),
        prisma.event.count(),
        prisma.race.count(),
        prisma.registration.count(),
      ])
    expect(userCount).toBe(5)
    expect(carClassCount).toBe(3)
    expect(teamCount).toBe(3)
    expect(teamMemberCount).toBe(3)
    expect(eventCount).toBe(6)
    expect(raceCount).toBe(3)
    expect(regCount).toBe(9)

    // 2. Event.seriesId & Event.seasonId backfill accuracy + safe NULLs for custom/malformed/boundary rows
    const events = await prisma.event.findMany({
      select: { id: true, seriesId: true, seasonId: true, discordTeamThreads: true },
    })
    const eventById = new Map(events.map((e) => [e.id, e]))

    expect(eventById.get('event-daytona')).toMatchObject({ seriesId: 447, seasonId: 5101 })
    expect(eventById.get('event-spa')).toMatchObject({
      seriesId: 999,
      seasonId: 6000,
      discordTeamThreads: { 'team-blue': 'flat-thread-spa-blue' },
    })
    expect(eventById.get('event-custom')).toMatchObject({ seriesId: null, seasonId: null })
    expect(eventById.get('event-malformed')).toMatchObject({ seriesId: null, seasonId: null })
    expect(eventById.get('event-zero-series')).toMatchObject({ seriesId: null, seasonId: null })
    expect(eventById.get('event-overflow')).toMatchObject({ seriesId: null, seasonId: null })

    // 3. Race sync tracking defaults on all pre-existing races
    const races = await prisma.race.findMany({
      select: {
        id: true,
        resultsSyncStatus: true,
        resultsSyncedAt: true,
        resultsLastCheckedAt: true,
      },
    })
    expect(races).toHaveLength(3)
    for (const race of races) {
      expect(race.resultsSyncStatus).toBe(ResultsSyncStatus.PENDING)
      expect(race.resultsSyncedAt).toBeNull()
      expect(race.resultsLastCheckedAt).toBeNull()
    }

    // 4. Team.requiredForOnboarding defaults to false on all pre-existing teams, preserving TeamMembers
    const teams = await prisma.team.findMany({
      include: { teamMembers: true },
    })
    const teamById = new Map(teams.map((t) => [t.id, t]))
    for (const team of teams) {
      expect(team.requiredForOnboarding).toBe(false)
    }
    expect(teamById.get('team-blue')?.teamMembers).toHaveLength(2)
    expect(teamById.get('team-red')?.teamMembers).toHaveLength(1)
    expect(teamById.get('team-manual')?.teamMembers).toHaveLength(0)

    // 5. RaceTeam backfill: canonical carClassId (majority + earliest-createdAt tie-break),
    //    discordThreadId migration, and iracePlanUrl default NULL
    const raceTeams = await prisma.raceTeam.findMany()
    expect(raceTeams).toHaveLength(4)
    const rtByKey = new Map(raceTeams.map((rt) => [`${rt.raceId}:${rt.teamId}`, rt]))

    const daytona1Blue = rtByKey.get('race-daytona-1:team-blue')
    expect(daytona1Blue).toBeDefined()
    expect(daytona1Blue?.carClassId).toBe('cc-gt3')
    expect(daytona1Blue?.discordThreadId).toBe('thread-daytona-blue')
    expect(daytona1Blue?.iracePlanUrl).toBeNull()

    const daytona1Red = rtByKey.get('race-daytona-1:team-red')
    expect(daytona1Red).toBeDefined()
    expect(daytona1Red?.carClassId).toBe('cc-lmp2')
    expect(daytona1Red?.discordThreadId).toBe('thread-daytona-red')
    expect(daytona1Red?.iracePlanUrl).toBeNull()

    const daytona2Blue = rtByKey.get('race-daytona-2:team-blue')
    expect(daytona2Blue).toBeDefined()
    expect(daytona2Blue?.carClassId).toBe('cc-gt3')
    expect(daytona2Blue?.discordThreadId).toBeNull() // empty string normalized to NULL
    expect(daytona2Blue?.iracePlanUrl).toBeNull()

    const spa1Blue = rtByKey.get('race-spa-1:team-blue')
    expect(spa1Blue).toBeDefined()
    expect(spa1Blue?.carClassId).toBe('cc-gt3')
    expect(spa1Blue?.discordThreadId).toBeNull() // flat JSONB safely ignored without error
    expect(spa1Blue?.iracePlanUrl).toBeNull()

    // Orphan Event.discordTeamThreads entry (0 assigned registrations) must not create a bogus RaceTeam
    expect(rtByKey.get('race-daytona-2:team-red')).toBeUndefined()

    // Dual-read helper must resolve both canonical RaceTeam.discordThreadId rows and
    // preserve orphan legacy Event.discordTeamThreads entries (while omitting empty strings)
    const daytonaEvent = eventById.get('event-daytona')
    const daytona1RaceTeams = raceTeams.filter((rt) => rt.raceId === 'race-daytona-1')
    const daytona2RaceTeams = raceTeams.filter((rt) => rt.raceId === 'race-daytona-2')

    expect(
      resolveRaceTeamThreads(daytona1RaceTeams, daytonaEvent?.discordTeamThreads, 'race-daytona-1')
    ).toEqual({
      'team-blue': 'thread-daytona-blue',
      'team-red': 'thread-daytona-red',
    })
    expect(
      resolveRaceTeamThreads(daytona2RaceTeams, daytonaEvent?.discordTeamThreads, 'race-daytona-2')
    ).toEqual({
      'team-red': 'orphan-thread-daytona2-red',
    })

    // 6. Registration healing: assigned rows linked to RaceTeam + aligned carClassId;
    //    unassigned rows untouched
    const regs = await prisma.registration.findMany()
    const regById = new Map(regs.map((r) => [r.id, r]))

    for (const id of ['reg-d1-alice', 'reg-d1-bob', 'reg-d1-charlie']) {
      expect(regById.get(id)).toMatchObject({
        raceTeamId: daytona1Blue?.id,
        carClassId: 'cc-gt3',
        teamId: 'team-blue',
      })
    }

    for (const id of ['reg-d1-dana', 'reg-d1-evan']) {
      expect(regById.get(id)).toMatchObject({
        raceTeamId: daytona1Red?.id,
        carClassId: 'cc-lmp2',
        teamId: 'team-red',
      })
    }

    for (const id of ['reg-d2-alice', 'reg-d2-guest']) {
      expect(regById.get(id)).toMatchObject({
        raceTeamId: daytona2Blue?.id,
        carClassId: 'cc-gt3',
        teamId: 'team-blue',
      })
    }

    expect(regById.get('reg-spa-bob')).toMatchObject({
      raceTeamId: spa1Blue?.id,
      carClassId: 'cc-gt3',
      teamId: 'team-blue',
    })

    // Unassigned ManualDriver registration must stay unassigned with its original carClassId
    expect(regById.get('reg-d1-guest')).toMatchObject({
      raceTeamId: null,
      teamId: null,
      carClassId: 'cc-gtp',
      manualDriverId: 'md-guest',
    })

    // 7. Post-upgrade typed PrismaClient CRUD across all new 1.8 models and fields
    const createdResult = await prisma.raceResult.create({
      data: {
        subsessionId: 88123456,
        iracingTeamId: -330963,
        eventId: 'event-daytona',
        raceId: 'race-daytona-1',
        teamId: 'team-blue',
        carClassId: 'cc-gt3',
        eventName: 'Daytona 24',
        seriesName: 'iRacing Special Events',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GT3 Class',
        teamName: 'APEX Racing Blue',
        startTime: new Date('2026-01-17T13:00:00.000Z'),
        raceDurationMins: 1440,
        finishPosition: 4,
        finishPositionInClass: 1,
        carsInClass: 22,
        carsOverall: 54,
        strengthOfField: 3100,
        lapsComplete: 790,
        incidents: 28,
        reasonOut: 'Running',
        reasonOutId: 0,
        drivers: {
          create: [
            {
              custId: 100001,
              userId: 'user-alice',
              displayName: 'Alice Racer',
              lapsComplete: 400,
              incidents: 12,
            },
            {
              custId: 999888,
              userId: null,
              displayName: 'Guest Stint Driver',
              lapsComplete: 390,
              incidents: 16,
            },
          ],
        },
      },
      include: { drivers: { orderBy: { custId: 'asc' } } },
    })

    expect(createdResult.iracingTeamId).toBe(-330963)
    expect(createdResult.source).toBe(RaceResultSource.AUTO_SYNC)
    expect(createdResult.isDisqualified).toBe(false)
    expect(createdResult.isFinished).toBe(true)
    expect(createdResult.isOfficial).toBe(true)
    expect(createdResult.drivers).toHaveLength(2)
    expect(createdResult.drivers[0].userId).toBe('user-alice')
    expect(createdResult.drivers[1].userId).toBeNull()

    const updatedTeam = await prisma.team.update({
      where: { id: 'team-blue' },
      data: { requiredForOnboarding: true },
    })
    expect(updatedTeam.requiredForOnboarding).toBe(true)

    if (!daytona1Blue) {
      throw new Error('Expected daytona1Blue raceTeam to exist')
    }
    const updatedRaceTeam = await prisma.raceTeam.update({
      where: { id: daytona1Blue.id },
      data: { iracePlanUrl: 'https://iraceplan.com/plan/123' },
    })
    expect(updatedRaceTeam.iracePlanUrl).toBe('https://iraceplan.com/plan/123')

    // MaintenanceMode singleton CRUD (#376)
    const maintenanceRow = await prisma.maintenanceMode.create({
      data: {
        id: 'singleton',
        enabled: true,
        activatedByUserId: 'user-alice',
        activatedByName: 'Alice Racer',
        activatedAt: new Date('2026-12-06T20:00:00.000Z'),
        expectedDurationMinutes: 30,
        message: 'Upgrade verification window',
      },
    })
    expect(maintenanceRow.enabled).toBe(true)
    expect(maintenanceRow.activatedByUserId).toBe('user-alice')
    expect(maintenanceRow.expectedDurationMinutes).toBe(30)
  },
}
