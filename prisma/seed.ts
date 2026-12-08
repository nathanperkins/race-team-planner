import 'dotenv/config'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaPg } from '@prisma/adapter-pg'
import { CURRENT_EXPECTATIONS_VERSION } from '../lib/config'
import { dateWithTime } from '../lib/date-utils'
import { PrismaClient } from '../lib/generated/prisma/client'
import { RaceResultSource, ResultsSyncStatus, UserRole } from '../lib/generated/prisma/enums'
import { createLogger } from '../lib/logger'

const logger = createLogger('seed')

const HOUR_MS = 60 * 60 * 1000

/**
 * Deterministic IDs for seeded entities so re-running `seedDatabase` is strictly idempotent
 * and integration tests / local development can reference known records reliably.
 */
export const SEED_IDS = {
  users: {
    alice: 'user_alice',
    bob: 'user_bob',
    charlie: 'user_charlie',
    david: 'user_david',
    emma: 'user_emma',
    frank: 'user_frank',
    grace: 'user_grace',
    henry: 'user_henry',
  },
  manualDrivers: {
    racer1: 'manual_driver_1',
  },
  teams: {
    red: 'team_red',
    blue: 'team_blue',
    green: 'team_green',
    yellow: 'team_yellow',
    manualPlaceholder: 'team_manual_placeholder',
  },
  events: {
    sebringUpcoming: 'cmk4taiyi0000kko837utrgwg',
    atlantaUpcoming: 'seed_event_atlanta_6hr',
    watkinsSprintUpcoming: 'seed_event_watkins_sprint',
    monzaUpcoming: 'seed_event_monza_24hr',
    petitCompleted: 'seed_event_petit_2026',
    spaCompleted: 'seed_event_spa_2026',
    daytonaCompleted: 'cmk4taiyo0001kko8vmdko9av',
    pastSebringCompleted: 'past_sebring_2025',
  },
  races: {
    sebring1: 'seed_race_sebring_1',
    sebring2: 'seed_race_sebring_2',
    atlanta1: 'seed_race_atlanta_1',
    watkinsSprint1: 'seed_race_watkins_sprint_1',
    monza1: 'seed_race_monza_1',
    petit1: 'seed_race_petit_2026_1',
    spa1: 'seed_race_spa_2026_1',
    daytona1: 'seed_race_daytona_2026_1',
    daytona2: 'seed_race_daytona_2026_2',
    pastSebring1: 'seed_race_past_sebring_2025_1',
  },
  subsessions: {
    petitDualGold: 91000001,
    daytonaSilver: 91000002,
    spaBronzeWithGuest: 91000003,
    fujiAdminImportGoldDentistry: 91000004,
    pastSebringDnfDq: 91000005,
  },
  iracingCustIds: {
    alice: 100001,
    bob: 100002,
    charlie: 100003,
    david: 100004,
    emma: 100005,
    frank: 100006,
    grace: 100007,
    henry: 100008,
    unregisteredGuest: 999888,
  },
  iracingTeamIds: {
    red: -330961,
    blue: -330962,
    green: -330963,
    yellow: -330964,
    manualPlaceholder: -1,
  },
} as const

interface SeedUserSpec {
  id: string
  email: string
  name: string
  iracingName: string
  iracingCustomerId: number
  image: string
  role: UserRole
  stats: {
    categoryId: number
    category: string
    irating: number
    licenseLevel: number
    licenseGroup: number
    safetyRating: number
    cpi: number
    ttRating: number
    mprNumRaces: number
    color: string
    groupName: string
  }
}

const USER_SPECS: readonly SeedUserSpec[] = [
  {
    id: SEED_IDS.users.alice,
    email: 'alice@example.com',
    name: 'Mock Alice (AI)',
    iracingName: 'Alice Anderson',
    iracingCustomerId: SEED_IDS.iracingCustIds.alice,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Alice',
    role: UserRole.ADMIN,
    stats: {
      categoryId: 5,
      category: 'sports_car',
      irating: 3450,
      licenseLevel: 24,
      licenseGroup: 5,
      safetyRating: 4.12,
      cpi: 86.0,
      ttRating: 1920,
      mprNumRaces: 28,
      color: '0153db',
      groupName: 'Class A',
    },
  },
  {
    id: SEED_IDS.users.bob,
    email: 'bob@example.com',
    name: 'Mock Bob (Builder)',
    iracingName: 'Bob Builder',
    iracingCustomerId: SEED_IDS.iracingCustIds.bob,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Bob',
    role: UserRole.USER,
    stats: {
      categoryId: 5,
      category: 'sports_car',
      irating: 2850,
      licenseLevel: 18,
      licenseGroup: 5,
      safetyRating: 3.42,
      cpi: 75.0,
      ttRating: 1350,
      mprNumRaces: 4,
      color: '0153db',
      groupName: 'Class A',
    },
  },
  {
    id: SEED_IDS.users.charlie,
    email: 'charlie@example.com',
    name: 'Mock Charlie (Tester)',
    iracingName: 'Charlie Chase',
    iracingCustomerId: SEED_IDS.iracingCustIds.charlie,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Charlie',
    role: UserRole.USER,
    stats: {
      categoryId: 6,
      category: 'formula_car',
      irating: 1450,
      licenseLevel: 10,
      licenseGroup: 3,
      safetyRating: 2.15,
      cpi: 45.0,
      ttRating: 1300,
      mprNumRaces: 2,
      color: 'feec04',
      groupName: 'Class C',
    },
  },
  {
    id: SEED_IDS.users.david,
    email: 'david@example.com',
    name: 'Mock David (Expert)',
    iracingName: 'David Driver',
    iracingCustomerId: SEED_IDS.iracingCustIds.david,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=David',
    role: UserRole.USER,
    stats: {
      categoryId: 5,
      category: 'sports_car',
      irating: 4200,
      licenseLevel: 30,
      licenseGroup: 5,
      safetyRating: 4.85,
      cpi: 95.0,
      ttRating: 2100,
      mprNumRaces: 47,
      color: '00ff00',
      groupName: 'Class A',
    },
  },
  {
    id: SEED_IDS.users.emma,
    email: 'emma@example.com',
    name: 'Mock Emma (Steady)',
    iracingName: 'Emma Endurance',
    iracingCustomerId: SEED_IDS.iracingCustIds.emma,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Emma',
    role: UserRole.USER,
    stats: {
      categoryId: 5,
      category: 'sports_car',
      irating: 2100,
      licenseLevel: 16,
      licenseGroup: 4,
      safetyRating: 3.85,
      cpi: 65.0,
      ttRating: 1600,
      mprNumRaces: 22,
      color: 'ff6b00',
      groupName: 'Class B',
    },
  },
  {
    id: SEED_IDS.users.frank,
    email: 'frank@example.com',
    name: 'Mock Frank (Rookie)',
    iracingName: 'Frank Fast',
    iracingCustomerId: SEED_IDS.iracingCustIds.frank,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Frank',
    role: UserRole.USER,
    stats: {
      categoryId: 1,
      category: 'road_touring',
      irating: 1050,
      licenseLevel: 6,
      licenseGroup: 2,
      safetyRating: 1.95,
      cpi: 35.0,
      ttRating: 1200,
      mprNumRaces: 3,
      color: 'ff0000',
      groupName: 'Class D',
    },
  },
  {
    id: SEED_IDS.users.grace,
    email: 'grace@example.com',
    name: 'Mock Grace (Racer)',
    iracingName: 'Grace GT',
    iracingCustomerId: SEED_IDS.iracingCustIds.grace,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Grace',
    role: UserRole.USER,
    stats: {
      categoryId: 6,
      category: 'formula_car',
      irating: 3200,
      licenseLevel: 22,
      licenseGroup: 5,
      safetyRating: 3.15,
      cpi: 80.0,
      ttRating: 1850,
      mprNumRaces: 35,
      color: 'ff00ff',
      groupName: 'Class A',
    },
  },
  {
    id: SEED_IDS.users.henry,
    email: 'henry@example.com',
    name: 'Mock Henry (Casual)',
    iracingName: 'Henry Highway',
    iracingCustomerId: SEED_IDS.iracingCustIds.henry,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Henry',
    role: UserRole.USER,
    stats: {
      categoryId: 2,
      category: 'oval_touring',
      irating: 1300,
      licenseLevel: 8,
      licenseGroup: 2,
      safetyRating: 2.45,
      cpi: 40.0,
      ttRating: 1250,
      mprNumRaces: 8,
      color: '00ccff',
      groupName: 'Class D',
    },
  },
]

interface SeedTeamRosterEntry {
  userId: string
  custId: number
  isOwner?: boolean
  isAdmin?: boolean
}

interface SeedTeamSpec {
  id: string
  iracingTeamId: number
  name: string
  alias: string | null
  requiredForOnboarding: boolean
  isManualPlaceholder?: boolean
  roster: readonly SeedTeamRosterEntry[]
}

const TEAM_SPECS: readonly SeedTeamSpec[] = [
  {
    id: SEED_IDS.teams.red,
    iracingTeamId: SEED_IDS.iracingTeamIds.red,
    name: '[MOCK] Team Red Racing',
    alias: 'Red Racing',
    requiredForOnboarding: true,
    // Frank is intentionally omitted to showcase missing required teams.
    roster: [
      {
        userId: SEED_IDS.users.alice,
        custId: SEED_IDS.iracingCustIds.alice,
        isOwner: true,
        isAdmin: true,
      },
      { userId: SEED_IDS.users.bob, custId: SEED_IDS.iracingCustIds.bob, isAdmin: true },
      { userId: SEED_IDS.users.charlie, custId: SEED_IDS.iracingCustIds.charlie },
      { userId: SEED_IDS.users.david, custId: SEED_IDS.iracingCustIds.david },
      { userId: SEED_IDS.users.emma, custId: SEED_IDS.iracingCustIds.emma },
      { userId: SEED_IDS.users.grace, custId: SEED_IDS.iracingCustIds.grace },
      { userId: SEED_IDS.users.henry, custId: SEED_IDS.iracingCustIds.henry },
    ],
  },
  {
    id: SEED_IDS.teams.blue,
    iracingTeamId: SEED_IDS.iracingTeamIds.blue,
    name: '[MOCK] Team Blue Motorsports',
    alias: 'Blue Motorsports',
    requiredForOnboarding: true,
    // Charlie and Frank are intentionally omitted (Charlie misses 1 required team, Frank misses 2).
    roster: [
      {
        userId: SEED_IDS.users.alice,
        custId: SEED_IDS.iracingCustIds.alice,
        isOwner: true,
        isAdmin: true,
      },
      { userId: SEED_IDS.users.bob, custId: SEED_IDS.iracingCustIds.bob },
      { userId: SEED_IDS.users.david, custId: SEED_IDS.iracingCustIds.david },
      { userId: SEED_IDS.users.emma, custId: SEED_IDS.iracingCustIds.emma },
      { userId: SEED_IDS.users.grace, custId: SEED_IDS.iracingCustIds.grace },
      { userId: SEED_IDS.users.henry, custId: SEED_IDS.iracingCustIds.henry },
    ],
  },
  {
    id: SEED_IDS.teams.green,
    iracingTeamId: SEED_IDS.iracingTeamIds.green,
    name: '[MOCK] Team Green Performance',
    alias: 'Green Performance',
    requiredForOnboarding: false,
    roster: [
      {
        userId: SEED_IDS.users.alice,
        custId: SEED_IDS.iracingCustIds.alice,
        isAdmin: true,
      },
      { userId: SEED_IDS.users.charlie, custId: SEED_IDS.iracingCustIds.charlie },
      { userId: SEED_IDS.users.david, custId: SEED_IDS.iracingCustIds.david },
      { userId: SEED_IDS.users.grace, custId: SEED_IDS.iracingCustIds.grace },
    ],
  },
  {
    id: SEED_IDS.teams.yellow,
    iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
    name: '[MOCK] Team Yellow Squad',
    alias: 'Yellow Squad',
    requiredForOnboarding: false,
    roster: [
      { userId: SEED_IDS.users.bob, custId: SEED_IDS.iracingCustIds.bob, isAdmin: true },
      { userId: SEED_IDS.users.emma, custId: SEED_IDS.iracingCustIds.emma },
      { userId: SEED_IDS.users.frank, custId: SEED_IDS.iracingCustIds.frank },
      { userId: SEED_IDS.users.henry, custId: SEED_IDS.iracingCustIds.henry },
    ],
  },
  {
    // Manual placeholder team: negative ID with zero TeamMembers and not required for onboarding.
    id: SEED_IDS.teams.manualPlaceholder,
    iracingTeamId: SEED_IDS.iracingTeamIds.manualPlaceholder,
    name: '[MOCK] Unlinked Reserve Team',
    alias: null,
    requiredForOnboarding: false,
    isManualPlaceholder: true,
    roster: [],
  },
]

/**
 * Seeds deterministic, idempotent development data showcasing all Milestone 1.8 features:
 * - Required onboarding teams (#349) with negative iRacing team IDs, TeamMember rosters,
 *   and both compliant and non-compliant drivers
 * - Upcoming events sorting & overlap warnings (#19, #224) including missing duration,
 *   overlapping races, and an exact back-to-back boundary touch
 * - Canonical RaceTeam slots & iRacePlan strategy URLs (#118, #16), including a pre-allocated
 *   empty team slot
 * - Verified RaceResult & RaceResultDriver history (#339, #341, #342, #343, #344, #48) across
 *   multiple years & iRacing seasons with Gold/Silver/Bronze Podium & Dentistry awards,
 *   dual-award race, clean non-podium finish, DNF/DQ race, 0-lap registered teammate,
 *   unregistered guest driver, standalone ADMIN_IMPORT result, and Hall of Fame ties
 */
export async function seedDatabase(prisma: PrismaClient): Promise<void> {
  // 1. Car Classes
  const gt3 = await prisma.carClass.upsert({
    where: { externalId: 1001 },
    update: { name: '[MOCK] GT3 Class', shortName: 'GT3' },
    create: { externalId: 1001, name: '[MOCK] GT3 Class', shortName: 'GT3' },
  })

  const lmp2 = await prisma.carClass.upsert({
    where: { externalId: 1002 },
    update: { name: '[MOCK] LMP2 Class', shortName: 'LMP2' },
    create: { externalId: 1002, name: '[MOCK] LMP2 Class', shortName: 'LMP2' },
  })

  const gtp = await prisma.carClass.upsert({
    where: { externalId: 1003 },
    update: { name: '[MOCK] GTP Class', shortName: 'GTP' },
    create: { externalId: 1003, name: '[MOCK] GTP Class', shortName: 'GTP' },
  })

  const allCarClassIds = [{ id: gt3.id }, { id: lmp2.id }, { id: gtp.id }]

  // 2. Users, RacerStats, and TeamMember profiles
  const teamMemberByCustId = new Map<number, { id: string; custId: number }>()

  for (const spec of USER_SPECS) {
    await prisma.user.upsert({
      where: { id: spec.id },
      update: {
        email: spec.email,
        name: spec.name,
        iracingName: spec.iracingName,
        iracingCustomerId: spec.iracingCustomerId,
        image: spec.image,
        role: spec.role,
        expectationsVersion: CURRENT_EXPECTATIONS_VERSION,
        onboardedAnnounced: true,
      },
      create: {
        id: spec.id,
        email: spec.email,
        name: spec.name,
        iracingName: spec.iracingName,
        iracingCustomerId: spec.iracingCustomerId,
        image: spec.image,
        role: spec.role,
        expectationsVersion: CURRENT_EXPECTATIONS_VERSION,
        onboardedAnnounced: true,
      },
    })

    await prisma.racerStats.upsert({
      where: { userId_categoryId: { userId: spec.id, categoryId: spec.stats.categoryId } },
      update: { ...spec.stats },
      create: { userId: spec.id, ...spec.stats },
    })

    const teamMember = await prisma.teamMember.upsert({
      where: { custId: spec.iracingCustomerId },
      update: { displayName: spec.iracingName },
      create: { custId: spec.iracingCustomerId, displayName: spec.iracingName },
    })
    teamMemberByCustId.set(spec.iracingCustomerId, teamMember)
  }

  const manualDriver = await prisma.manualDriver.upsert({
    where: { id: SEED_IDS.manualDrivers.racer1 },
    update: {
      name: 'Mock Manual Racer',
      irating: 1600,
      image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Mock%20Manual%20Racer',
    },
    create: {
      id: SEED_IDS.manualDrivers.racer1,
      name: 'Mock Manual Racer',
      irating: 1600,
      image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Mock%20Manual%20Racer',
    },
  })

  // 3. Teams, TeamMember rosters, UserTeams memberships, and TeamMemberRoles (#349)
  for (const teamSpec of TEAM_SPECS) {
    const memberUserIds = teamSpec.roster.map((entry) => ({ id: entry.userId }))
    const teamMemberIds = teamSpec.roster.map((entry) => {
      const tm = teamMemberByCustId.get(entry.custId)
      if (!tm) {
        throw new Error(`Missing seeded TeamMember for custId ${entry.custId}`)
      }
      return { id: tm.id }
    })

    await prisma.team.upsert({
      where: { id: teamSpec.id },
      update: {
        iracingTeamId: teamSpec.iracingTeamId,
        name: teamSpec.name,
        alias: teamSpec.alias,
        requiredForOnboarding: teamSpec.requiredForOnboarding,
        isManualPlaceholder: Boolean(teamSpec.isManualPlaceholder),
        members: { set: memberUserIds },
        teamMembers: { set: teamMemberIds },
      },
      create: {
        id: teamSpec.id,
        iracingTeamId: teamSpec.iracingTeamId,
        name: teamSpec.name,
        alias: teamSpec.alias,
        requiredForOnboarding: teamSpec.requiredForOnboarding,
        isManualPlaceholder: Boolean(teamSpec.isManualPlaceholder),
        members: { connect: memberUserIds },
        teamMembers: { connect: teamMemberIds },
      },
    })

    for (const entry of teamSpec.roster) {
      const tm = teamMemberByCustId.get(entry.custId)!
      await prisma.teamMemberRole.upsert({
        where: { teamMemberId_teamId: { teamMemberId: tm.id, teamId: teamSpec.id } },
        update: {
          isOwner: Boolean(entry.isOwner),
          isAdmin: Boolean(entry.isAdmin),
        },
        create: {
          teamMemberId: tm.id,
          teamId: teamSpec.id,
          isOwner: Boolean(entry.isOwner),
          isAdmin: Boolean(entry.isAdmin),
        },
      })
    }
  }

  logger.info({ teamCount: TEAM_SPECS.length }, 'Mock teams and rosters seeded')

  // 4. Upcoming Events & Races (#19 sorting, #224 overlap warnings, #118 RaceTeam, #16 iRacePlan)
  const sebringStart = dateWithTime(30, 14, 0)
  const sebringRace1End = new Date(sebringStart.getTime() + 12 * HOUR_MS)
  const sebringRace2Start = dateWithTime(31, 6, 0)
  const sebringRace2End = new Date(sebringRace2Start.getTime() + 12 * HOUR_MS)

  const sebring = await prisma.event.upsert({
    where: { id: SEED_IDS.events.sebringUpcoming },
    update: {
      name: '[MOCK] Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      startTime: sebringStart,
      endTime: sebringRace2End,
      durationMins: 720,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 4,
      description:
        'THIS IS MOCK DATA. The classic 12 hour endurance race around the bumps of Sebring.',
      tempValue: 78,
      tempUnits: 0,
      relHumidity: 65,
      skies: 1,
      precipChance: 15,
      licenseGroup: 3,
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.sebringUpcoming,
      name: '[MOCK] Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      startTime: sebringStart,
      endTime: sebringRace2End,
      durationMins: 720,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 4,
      description:
        'THIS IS MOCK DATA. The classic 12 hour endurance race around the bumps of Sebring.',
      tempValue: 78,
      tempUnits: 0,
      relHumidity: 65,
      skies: 1,
      precipChance: 15,
      licenseGroup: 3,
      carClasses: { connect: allCarClassIds },
    },
  })

  const sebringRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.sebring1 },
    update: {
      eventId: sebring.id,
      startTime: sebringStart,
      endTime: sebringRace1End,
      teamsAssigned: true,
      maxDriversPerTeam: 4,
    },
    create: {
      id: SEED_IDS.races.sebring1,
      eventId: sebring.id,
      startTime: sebringStart,
      endTime: sebringRace1End,
      teamsAssigned: true,
      maxDriversPerTeam: 4,
    },
  })

  const sebringRace2 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.sebring2 },
    update: {
      eventId: sebring.id,
      startTime: sebringRace2Start,
      endTime: sebringRace2End,
      teamsAssigned: false,
    },
    create: {
      id: SEED_IDS.races.sebring2,
      eventId: sebring.id,
      startTime: sebringRace2Start,
      endTime: sebringRace2End,
      teamsAssigned: false,
    },
  })

  // Overlapping upcoming event: strictly overlaps sebringRace1 (starts 4h into Sebring Race 1)
  const atlantaStart = new Date(sebringStart.getTime() + 4 * HOUR_MS)
  const atlantaEnd = new Date(atlantaStart.getTime() + 6 * HOUR_MS)

  const atlanta = await prisma.event.upsert({
    where: { id: SEED_IDS.events.atlantaUpcoming },
    update: {
      name: '[MOCK] Atlanta 6hr Endurance',
      track: 'Road Atlanta',
      trackConfig: 'Full Course',
      startTime: atlantaStart,
      endTime: atlantaEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 4,
      description: 'THIS IS MOCK DATA. Overlaps with Sebring 12hr Race 1 to showcase warnings.',
      tempValue: 74,
      tempUnits: 0,
      relHumidity: 55,
      skies: 0,
      precipChance: 10,
      licenseGroup: 3,
      carClasses: { set: [{ id: gt3.id }, { id: gtp.id }] },
    },
    create: {
      id: SEED_IDS.events.atlantaUpcoming,
      name: '[MOCK] Atlanta 6hr Endurance',
      track: 'Road Atlanta',
      trackConfig: 'Full Course',
      startTime: atlantaStart,
      endTime: atlantaEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 4,
      description: 'THIS IS MOCK DATA. Overlaps with Sebring 12hr Race 1 to showcase warnings.',
      tempValue: 74,
      tempUnits: 0,
      relHumidity: 55,
      skies: 0,
      precipChance: 10,
      licenseGroup: 3,
      carClasses: { connect: [{ id: gt3.id }, { id: gtp.id }] },
    },
  })

  const atlantaRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.atlanta1 },
    update: {
      eventId: atlanta.id,
      startTime: atlantaStart,
      endTime: atlantaEnd,
    },
    create: {
      id: SEED_IDS.races.atlanta1,
      eventId: atlanta.id,
      startTime: atlantaStart,
      endTime: atlantaEnd,
    },
  })

  // Exact back-to-back boundary touch with sebringRace1 (endA === startB) AND durationMins: null
  const watkinsSprintStart = new Date(sebringRace1End.getTime())
  const watkinsSprintEnd = new Date(watkinsSprintStart.getTime() + 2 * HOUR_MS)

  const watkinsSprint = await prisma.event.upsert({
    where: { id: SEED_IDS.events.watkinsSprintUpcoming },
    update: {
      name: '[MOCK] Watkins Glen Sprint',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
      startTime: watkinsSprintStart,
      endTime: watkinsSprintEnd,
      durationMins: null, // Exercises "missing duration sorted last" in durationDesc sort
      seriesId: 512,
      seasonId: 5201,
      raceWeekNum: 4,
      description:
        'THIS IS MOCK DATA. Starts at the exact end of Sebring Race 1 (back-to-back, no overlap) and omits durationMins.',
      tempValue: 66,
      tempUnits: 0,
      relHumidity: 50,
      skies: 1,
      precipChance: 20,
      licenseGroup: 4,
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.watkinsSprintUpcoming,
      name: '[MOCK] Watkins Glen Sprint',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
      startTime: watkinsSprintStart,
      endTime: watkinsSprintEnd,
      durationMins: null,
      seriesId: 512,
      seasonId: 5201,
      raceWeekNum: 4,
      description:
        'THIS IS MOCK DATA. Starts at the exact end of Sebring Race 1 (back-to-back, no overlap) and omits durationMins.',
      tempValue: 66,
      tempUnits: 0,
      relHumidity: 50,
      skies: 1,
      precipChance: 20,
      licenseGroup: 4,
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const watkinsSprintRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.watkinsSprint1 },
    update: {
      eventId: watkinsSprint.id,
      startTime: watkinsSprintStart,
      endTime: watkinsSprintEnd,
    },
    create: {
      id: SEED_IDS.races.watkinsSprint1,
      eventId: watkinsSprint.id,
      startTime: watkinsSprintStart,
      endTime: watkinsSprintEnd,
    },
  })

  // Longest upcoming event (24h) to produce a distinct durationDesc sort order
  const monzaStart = dateWithTime(45, 12, 0)
  const monzaEnd = new Date(monzaStart.getTime() + 24 * HOUR_MS)

  const monza = await prisma.event.upsert({
    where: { id: SEED_IDS.events.monzaUpcoming },
    update: {
      name: '[MOCK] Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      startTime: monzaStart,
      endTime: monzaEnd,
      durationMins: 1440,
      seriesId: 400,
      seasonId: 5201,
      raceWeekNum: 6,
      description: 'THIS IS MOCK DATA. Full 24-hour endurance special at Monza.',
      tempValue: 72,
      tempUnits: 0,
      relHumidity: 48,
      skies: 0,
      precipChance: 5,
      licenseGroup: 3,
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.monzaUpcoming,
      name: '[MOCK] Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      startTime: monzaStart,
      endTime: monzaEnd,
      durationMins: 1440,
      seriesId: 400,
      seasonId: 5201,
      raceWeekNum: 6,
      description: 'THIS IS MOCK DATA. Full 24-hour endurance special at Monza.',
      tempValue: 72,
      tempUnits: 0,
      relHumidity: 48,
      skies: 0,
      precipChance: 5,
      licenseGroup: 3,
      carClasses: { connect: allCarClassIds },
    },
  })

  const monzaRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.monza1 },
    update: {
      eventId: monza.id,
      startTime: monzaStart,
      endTime: monzaEnd,
    },
    create: {
      id: SEED_IDS.races.monza1,
      eventId: monza.id,
      startTime: monzaStart,
      endTime: monzaEnd,
    },
  })

  // Canonical RaceTeam slots for upcoming Sebring Race 1 (#118 & #16)
  const sebringRedTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: sebringRace1.id, teamId: SEED_IDS.teams.red } },
    update: {
      carClassId: gt3.id,
      iracePlanUrl: 'https://iraceplan.com/plan/mock-sebring-12hr-red-gt3',
    },
    create: {
      raceId: sebringRace1.id,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      iracePlanUrl: 'https://iraceplan.com/plan/mock-sebring-12hr-red-gt3',
    },
  })

  const sebringBlueTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: sebringRace1.id, teamId: SEED_IDS.teams.blue } },
    update: {
      carClassId: gtp.id,
      iracePlanUrl: null,
    },
    create: {
      raceId: sebringRace1.id,
      teamId: SEED_IDS.teams.blue,
      carClassId: gtp.id,
      iracePlanUrl: null,
    },
  })

  // Pre-allocated empty RaceTeam slot (zero assigned drivers) on upcoming Sebring Race 1
  await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: sebringRace1.id, teamId: SEED_IDS.teams.green } },
    update: {
      carClassId: lmp2.id,
      iracePlanUrl: null,
    },
    create: {
      raceId: sebringRace1.id,
      teamId: SEED_IDS.teams.green,
      carClassId: lmp2.id,
      iracePlanUrl: null,
    },
  })

  // Upcoming registrations (keeping raceTeamId, teamId, and carClassId strictly in sync)
  const upcomingUserRegistrations: ReadonlyArray<{
    userId: string
    raceId: string
    carClassId: string
    teamId?: string | null
    raceTeamId?: string | null
    notes?: string
  }> = [
    // Sebring Race 1 (6 registrations: 3 on Red GT3, 2 on Blue GTP, 1 unassigned LMP2)
    {
      userId: SEED_IDS.users.alice,
      raceId: sebringRace1.id,
      carClassId: gt3.id,
      teamId: sebringRedTeamSlot.teamId,
      raceTeamId: sebringRedTeamSlot.id,
      notes: 'Lead stint & strategy coordination.',
    },
    {
      userId: SEED_IDS.users.bob,
      raceId: sebringRace1.id,
      carClassId: gt3.id,
      teamId: sebringRedTeamSlot.teamId,
      raceTeamId: sebringRedTeamSlot.id,
      notes: 'Looking forward to this one!',
    },
    {
      userId: SEED_IDS.users.david,
      raceId: sebringRace1.id,
      carClassId: gt3.id,
      teamId: sebringRedTeamSlot.teamId,
      raceTeamId: sebringRedTeamSlot.id,
      notes: 'Consistent pace wins races.',
    },
    {
      userId: SEED_IDS.users.charlie,
      raceId: sebringRace1.id,
      carClassId: gtp.id,
      teamId: sebringBlueTeamSlot.teamId,
      raceTeamId: sebringBlueTeamSlot.id,
      notes: 'Hunting for the win.',
    },
    {
      userId: SEED_IDS.users.henry,
      raceId: sebringRace1.id,
      carClassId: gtp.id,
      teamId: sebringBlueTeamSlot.teamId,
      raceTeamId: sebringBlueTeamSlot.id,
      notes: 'Just here for fun!',
    },
    {
      userId: SEED_IDS.users.frank,
      raceId: sebringRace1.id,
      carClassId: lmp2.id,
      teamId: null,
      raceTeamId: null,
      notes: 'First endurance race!',
    },
    // Sebring Race 2 (3 registrations, unassigned)
    {
      userId: SEED_IDS.users.david,
      raceId: sebringRace2.id,
      carClassId: lmp2.id,
      teamId: null,
      raceTeamId: null,
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: sebringRace2.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
    },
    {
      userId: SEED_IDS.users.frank,
      raceId: sebringRace2.id,
      carClassId: gtp.id,
      teamId: null,
      raceTeamId: null,
    },
    // Atlanta 6hr (2 registrations — Alice strictly overlaps Sebring Race 1!)
    {
      userId: SEED_IDS.users.alice,
      raceId: atlantaRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Overlaps Sebring Race 1 for overlap warning showcase.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: atlantaRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Ready for Road Atlanta.',
    },
    // Watkins Glen Sprint (1 registration — Alice exact back-to-back after Sebring Race 1!)
    {
      userId: SEED_IDS.users.alice,
      raceId: watkinsSprintRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Exact back-to-back boundary touch after Sebring Race 1.',
    },
    // Monza 24hr (3 registrations)
    {
      userId: SEED_IDS.users.bob,
      raceId: monzaRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: monzaRace1.id,
      carClassId: lmp2.id,
      teamId: null,
      raceTeamId: null,
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: monzaRace1.id,
      carClassId: gtp.id,
      teamId: null,
      raceTeamId: null,
    },
  ]

  for (const reg of upcomingUserRegistrations) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId: reg.userId, raceId: reg.raceId } },
      update: {
        carClassId: reg.carClassId,
        teamId: reg.teamId ?? null,
        raceTeamId: reg.raceTeamId ?? null,
        notes: reg.notes ?? null,
      },
      create: {
        userId: reg.userId,
        raceId: reg.raceId,
        carClassId: reg.carClassId,
        teamId: reg.teamId ?? null,
        raceTeamId: reg.raceTeamId ?? null,
        notes: reg.notes ?? null,
      },
    })
  }

  // 5. Completed Events, Races, Canonical RaceTeams & Verified RaceResults
  // Fixed deterministic UTC timestamps spanning 2025 S4, 2026 S1, 2026 S2, and 2026 S4.

  // 5a. Petit Le Mans 6hr (2026 S4) — Dual Gold (Gold Podium + Gold Dentistry) + completed iRacePlan URL
  const petitStart = new Date('2026-10-24T14:00:00.000Z')
  const petitEnd = new Date(petitStart.getTime() + 6 * HOUR_MS)

  const petitEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.petitCompleted },
    update: {
      name: '[MOCK] Petit Le Mans 6hr',
      track: 'Road Atlanta',
      trackConfig: 'Full Course',
      startTime: petitStart,
      endTime: petitEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 6,
      description: 'THIS IS MOCK DATA. Completed 6-hour endurance victory with Gold Dentistry.',
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.petitCompleted,
      name: '[MOCK] Petit Le Mans 6hr',
      track: 'Road Atlanta',
      trackConfig: 'Full Course',
      startTime: petitStart,
      endTime: petitEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 6,
      description: 'THIS IS MOCK DATA. Completed 6-hour endurance victory with Gold Dentistry.',
      carClasses: { connect: allCarClassIds },
    },
  })

  const petitRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.petit1 },
    update: {
      eventId: petitEvent.id,
      startTime: petitStart,
      endTime: petitEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-10-24T21:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.petit1,
      eventId: petitEvent.id,
      startTime: petitStart,
      endTime: petitEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-10-24T21:00:00.000Z'),
    },
  })

  const petitRedTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: petitRace.id, teamId: SEED_IDS.teams.red } },
    update: {
      carClassId: gt3.id,
      iracePlanUrl: 'https://iraceplan.com/plan/mock-petit-le-mans-red-gt3',
    },
    create: {
      raceId: petitRace.id,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      iracePlanUrl: 'https://iraceplan.com/plan/mock-petit-le-mans-red-gt3',
    },
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob, SEED_IDS.users.david]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: petitRace.id } },
      update: {
        carClassId: gt3.id,
        teamId: petitRedTeamSlot.teamId,
        raceTeamId: petitRedTeamSlot.id,
      },
      create: {
        userId,
        raceId: petitRace.id,
        carClassId: gt3.id,
        teamId: petitRedTeamSlot.teamId,
        raceTeamId: petitRedTeamSlot.id,
      },
    })
  }

  // 5b. Spa 3hr Endurance (2026 S2) — Bronze Podium + Bronze Dentistry + 0-lap driver + guest driver
  const spaStart = new Date('2026-04-18T14:00:00.000Z')
  const spaEnd = new Date(spaStart.getTime() + 3 * HOUR_MS)

  const spaEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.spaCompleted },
    update: {
      name: '[MOCK] Spa 3hr Endurance',
      track: 'Circuit de Spa-Francorchamps',
      trackConfig: 'Grand Prix Pits',
      startTime: spaStart,
      endTime: spaEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5102,
      raceWeekNum: 5,
      description: 'THIS IS MOCK DATA. Completed 3-hour endurance race at Spa.',
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.spaCompleted,
      name: '[MOCK] Spa 3hr Endurance',
      track: 'Circuit de Spa-Francorchamps',
      trackConfig: 'Grand Prix Pits',
      startTime: spaStart,
      endTime: spaEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5102,
      raceWeekNum: 5,
      description: 'THIS IS MOCK DATA. Completed 3-hour endurance race at Spa.',
      carClasses: { connect: allCarClassIds },
    },
  })

  const spaRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.spa1 },
    update: {
      eventId: spaEvent.id,
      startTime: spaStart,
      endTime: spaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-04-18T18:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.spa1,
      eventId: spaEvent.id,
      startTime: spaStart,
      endTime: spaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-04-18T18:00:00.000Z'),
    },
  })

  const spaGreenTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: spaRace.id, teamId: SEED_IDS.teams.green } },
    update: { carClassId: lmp2.id },
    create: { raceId: spaRace.id, teamId: SEED_IDS.teams.green, carClassId: lmp2.id },
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.charlie, SEED_IDS.users.frank]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: spaRace.id } },
      update: {
        carClassId: lmp2.id,
        teamId: spaGreenTeamSlot.teamId,
        raceTeamId: spaGreenTeamSlot.id,
      },
      create: {
        userId,
        raceId: spaRace.id,
        carClassId: lmp2.id,
        teamId: spaGreenTeamSlot.teamId,
        raceTeamId: spaGreenTeamSlot.id,
      },
    })
  }

  // 5c. Daytona 24hr (2026 S1) — Silver Podium + Silver Dentistry
  const daytonaStart = new Date('2026-01-17T13:00:00.000Z')
  const daytonaRace1End = new Date(daytonaStart.getTime() + 3 * HOUR_MS)
  const daytonaRace2Start = new Date(daytonaStart.getTime() + 6 * HOUR_MS)
  const daytonaRace2End = new Date(daytonaRace2Start.getTime() + 18 * HOUR_MS)

  const daytona = await prisma.event.upsert({
    where: { id: SEED_IDS.events.daytonaCompleted },
    update: {
      name: '[MOCK] Daytona 24hr',
      track: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      startTime: daytonaStart,
      endTime: daytonaRace2End,
      durationMins: 180,
      seriesId: 400,
      seasonId: 5101,
      raceWeekNum: 5,
      description: 'THIS IS MOCK DATA. The start of the IMSA season, twice around the clock.',
      tempValue: 68,
      tempUnits: 0,
      relHumidity: 45,
      skies: 0,
      precipChance: 0,
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.daytonaCompleted,
      name: '[MOCK] Daytona 24hr',
      track: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      startTime: daytonaStart,
      endTime: daytonaRace2End,
      durationMins: 180,
      seriesId: 400,
      seasonId: 5101,
      raceWeekNum: 5,
      description: 'THIS IS MOCK DATA. The start of the IMSA season, twice around the clock.',
      tempValue: 68,
      tempUnits: 0,
      relHumidity: 45,
      skies: 0,
      precipChance: 0,
      carClasses: { connect: allCarClassIds },
    },
  })

  const daytonaRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.daytona1 },
    update: {
      eventId: daytona.id,
      startTime: daytonaStart,
      endTime: daytonaRace1End,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-01-17T17:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.daytona1,
      eventId: daytona.id,
      startTime: daytonaStart,
      endTime: daytonaRace1End,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-01-17T17:00:00.000Z'),
    },
  })

  const daytonaRace2 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.daytona2 },
    update: {
      eventId: daytona.id,
      startTime: daytonaRace2Start,
      endTime: daytonaRace2End,
      resultsSyncStatus: ResultsSyncStatus.SKIPPED,
    },
    create: {
      id: SEED_IDS.races.daytona2,
      eventId: daytona.id,
      startTime: daytonaRace2Start,
      endTime: daytonaRace2End,
      resultsSyncStatus: ResultsSyncStatus.SKIPPED,
    },
  })

  const daytonaBlueTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: daytonaRace1.id, teamId: SEED_IDS.teams.blue } },
    update: { carClassId: gtp.id },
    create: { raceId: daytonaRace1.id, teamId: SEED_IDS.teams.blue, carClassId: gtp.id },
  })

  for (const reg of [
    {
      userId: SEED_IDS.users.alice,
      raceId: daytonaRace1.id,
      carClassId: gtp.id,
      teamId: daytonaBlueTeamSlot.teamId,
      raceTeamId: daytonaBlueTeamSlot.id,
      notes: 'GTP opener.',
    },
    {
      userId: SEED_IDS.users.bob,
      raceId: daytonaRace1.id,
      carClassId: gtp.id,
      teamId: daytonaBlueTeamSlot.teamId,
      raceTeamId: daytonaBlueTeamSlot.id,
      notes: 'Any prototype works.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: daytonaRace1.id,
      carClassId: gtp.id,
      teamId: daytonaBlueTeamSlot.teamId,
      raceTeamId: daytonaBlueTeamSlot.id,
      notes: 'Attack mode enabled.',
    },
    {
      userId: SEED_IDS.users.charlie,
      raceId: daytonaRace2.id,
      carClassId: gtp.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Double duty!',
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: daytonaRace2.id,
      carClassId: lmp2.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Prefer the night stint.',
    },
  ]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId: reg.userId, raceId: reg.raceId } },
      update: {
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        notes: reg.notes,
      },
      create: {
        userId: reg.userId,
        raceId: reg.raceId,
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        notes: reg.notes,
      },
    })
  }

  await prisma.registration.upsert({
    where: {
      manualDriverId_raceId: { manualDriverId: manualDriver.id, raceId: daytonaRace1.id },
    },
    update: { carClassId: gt3.id, teamId: null, raceTeamId: null },
    create: {
      manualDriverId: manualDriver.id,
      raceId: daytonaRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
    },
  })

  // 5d. Sebring 12hr (2025) (2025 S4) — DNF / Disqualified race (HoF points only, no Trophy)
  const pastSebringStart = new Date('2025-11-15T14:00:00.000Z')
  const pastSebringEnd = new Date(pastSebringStart.getTime() + 6 * HOUR_MS)

  const pastSebring = await prisma.event.upsert({
    where: { id: SEED_IDS.events.pastSebringCompleted },
    update: {
      name: '[MOCK] Sebring 12hr (2025)',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      startTime: pastSebringStart,
      endTime: pastSebringEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5004,
      raceWeekNum: 9,
      description: "THIS IS MOCK DATA. Last year's classic (disqualified result).",
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.pastSebringCompleted,
      name: '[MOCK] Sebring 12hr (2025)',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      startTime: pastSebringStart,
      endTime: pastSebringEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5004,
      raceWeekNum: 9,
      description: "THIS IS MOCK DATA. Last year's classic (disqualified result).",
      carClasses: { connect: allCarClassIds },
    },
  })

  const pastSebringRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.pastSebring1 },
    update: {
      eventId: pastSebring.id,
      startTime: pastSebringStart,
      endTime: pastSebringEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2025-11-15T21:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.pastSebring1,
      eventId: pastSebring.id,
      startTime: pastSebringStart,
      endTime: pastSebringEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2025-11-15T21:00:00.000Z'),
    },
  })

  const pastSebringYellowTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: pastSebringRace.id, teamId: SEED_IDS.teams.yellow } },
    update: { carClassId: gt3.id },
    create: { raceId: pastSebringRace.id, teamId: SEED_IDS.teams.yellow, carClassId: gt3.id },
  })

  for (const userId of [SEED_IDS.users.bob, SEED_IDS.users.charlie, SEED_IDS.users.david]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: pastSebringRace.id } },
      update: {
        carClassId: gt3.id,
        teamId: pastSebringYellowTeamSlot.teamId,
        raceTeamId: pastSebringYellowTeamSlot.id,
      },
      create: {
        userId,
        raceId: pastSebringRace.id,
        carClassId: gt3.id,
        teamId: pastSebringYellowTeamSlot.teamId,
        raceTeamId: pastSebringYellowTeamSlot.id,
      },
    })
  }

  // 6. Verified RaceResult + RaceResultDriver records
  interface SeedRaceResultSpec {
    subsessionId: number
    iracingTeamId: number
    raceId: string | null
    eventId: string | null
    teamId: string
    carClassId: string
    eventName: string
    seriesName: string
    trackName: string
    trackConfig: string | null
    carClassName: string
    teamName: string
    startTime: Date
    raceDurationMins: number
    finishPosition: number
    finishPositionInClass: number
    carsInClass: number
    carsOverall: number
    strengthOfField: number
    lapsComplete: number
    incidents: number
    reasonOut: string
    reasonOutId: number
    isDisqualified: boolean
    isFinished: boolean
    source: RaceResultSource
    drivers: ReadonlyArray<{
      custId: number
      userId: string | null
      displayName: string
      lapsComplete: number
      incidents: number
    }>
  }

  const raceResultSpecs: readonly SeedRaceResultSpec[] = [
    // 1. Gold Podium (1st of 18 in GT3) + Gold Dentistry (4x in 360m = 0.67x/hr < 1x/hr) -> 2 Gold cards!
    {
      subsessionId: SEED_IDS.subsessions.petitDualGold,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: petitRace.id,
      eventId: petitEvent.id,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      eventName: '[MOCK] Petit Le Mans 6hr',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Road Atlanta',
      trackConfig: 'Full Course',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: petitStart,
      raceDurationMins: 360,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 18,
      carsOverall: 48,
      strengthOfField: 3120,
      lapsComplete: 415,
      incidents: 4,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 142,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 138,
          incidents: 1,
        },
        {
          custId: SEED_IDS.iracingCustIds.david,
          userId: SEED_IDS.users.david,
          displayName: 'David Driver',
          lapsComplete: 135,
          incidents: 1,
        },
      ],
    },
    // 2. Silver Podium (2nd of 14 in GTP) + Silver Dentistry (6x in 180m = 2.00x/hr < 3x/hr)
    {
      subsessionId: SEED_IDS.subsessions.daytonaSilver,
      iracingTeamId: SEED_IDS.iracingTeamIds.blue,
      raceId: daytonaRace1.id,
      eventId: daytona.id,
      teamId: SEED_IDS.teams.blue,
      carClassId: gtp.id,
      eventName: '[MOCK] Daytona 24hr',
      seriesName: 'iRacing Special Events',
      trackName: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      carClassName: 'GTP',
      teamName: '[MOCK] Team Blue Motorsports',
      startTime: daytonaStart,
      raceDurationMins: 180,
      finishPosition: 2,
      finishPositionInClass: 2,
      carsInClass: 14,
      carsOverall: 52,
      strengthOfField: 2890,
      lapsComplete: 157,
      incidents: 6,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 56,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 52,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.grace,
          userId: SEED_IDS.users.grace,
          displayName: 'Grace GT',
          lapsComplete: 49,
          incidents: 2,
        },
      ],
    },
    // 3. Bronze Podium (3rd of 10 in LMP2) + Bronze Dentistry (12x in 180m = 4.00x/hr < 5x/hr)
    //    Includes 0-lap registered teammate (Frank) + unregistered iRacing guest driver
    {
      subsessionId: SEED_IDS.subsessions.spaBronzeWithGuest,
      iracingTeamId: SEED_IDS.iracingTeamIds.green,
      raceId: spaRace.id,
      eventId: spaEvent.id,
      teamId: SEED_IDS.teams.green,
      carClassId: lmp2.id,
      eventName: '[MOCK] Spa 3hr Endurance',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Circuit de Spa-Francorchamps',
      trackConfig: 'Grand Prix Pits',
      carClassName: 'LMP2',
      teamName: '[MOCK] Team Green Performance',
      startTime: spaStart,
      raceDurationMins: 180,
      finishPosition: 5,
      finishPositionInClass: 3,
      carsInClass: 10,
      carsOverall: 40,
      strengthOfField: 2450,
      lapsComplete: 125,
      incidents: 12,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 45,
          incidents: 4,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 42,
          incidents: 4,
        },
        {
          custId: SEED_IDS.iracingCustIds.frank,
          userId: SEED_IDS.users.frank,
          displayName: 'Frank Fast',
          lapsComplete: 0, // 0-lap registered teammate: still earns 1 Hall of Fame point
          incidents: 0,
        },
        {
          custId: SEED_IDS.iracingCustIds.unregisteredGuest,
          userId: null, // Unregistered guest: stored in DB, omitted from Hall of Fame
          displayName: 'Guest Ringersmith',
          lapsComplete: 38,
          incidents: 4,
        },
      ],
    },
    // 4. Standalone ADMIN_IMPORT (eventId: null, raceId: null, 2025 S4)
    //    Non-podium clean finish (P7 of 22 in GT3) + Gold Dentistry (3x in 240m = 0.75x/hr < 1x/hr)
    {
      subsessionId: SEED_IDS.subsessions.fujiAdminImportGoldDentistry,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      eventName: '[MOCK] Fuji 4hr Hosted Invitational',
      seriesName: 'Hosted Endurance Invitational',
      trackName: 'Fuji International Speedway',
      trackConfig: 'Grand Prix',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: new Date('2025-10-18T14:00:00.000Z'),
      raceDurationMins: 240,
      finishPosition: 7,
      finishPositionInClass: 7,
      carsInClass: 22,
      carsOverall: 44,
      strengthOfField: 2710,
      lapsComplete: 205,
      incidents: 3,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      source: RaceResultSource.ADMIN_IMPORT,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 72,
          incidents: 1,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 68,
          incidents: 1,
        },
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 65,
          incidents: 1,
        },
      ],
    },
    // 5. DNF / Disqualified race (2025 S4) — earns 1 Hall of Fame point, excluded from Trophy Room
    {
      subsessionId: SEED_IDS.subsessions.pastSebringDnfDq,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: pastSebringRace.id,
      eventId: pastSebring.id,
      teamId: SEED_IDS.teams.yellow,
      carClassId: gt3.id,
      eventName: '[MOCK] Sebring 12hr (2025)',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: pastSebringStart,
      raceDurationMins: 360,
      finishPosition: 19,
      finishPositionInClass: 12,
      carsInClass: 18,
      carsOverall: 42,
      strengthOfField: 2300,
      lapsComplete: 230,
      incidents: 4,
      reasonOut: 'Disqualified',
      reasonOutId: 32,
      isDisqualified: true,
      isFinished: false,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 88,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 80,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.david,
          userId: SEED_IDS.users.david,
          displayName: 'David Driver',
          lapsComplete: 62,
          incidents: 0,
        },
      ],
    },
  ]

  for (const spec of raceResultSpecs) {
    const { drivers, ...resultFields } = spec
    const raceResult = await prisma.raceResult.upsert({
      where: {
        subsessionId_iracingTeamId: {
          subsessionId: spec.subsessionId,
          iracingTeamId: spec.iracingTeamId,
        },
      },
      update: resultFields,
      create: resultFields,
    })

    for (const driver of drivers) {
      await prisma.raceResultDriver.upsert({
        where: {
          raceResultId_custId: {
            raceResultId: raceResult.id,
            custId: driver.custId,
          },
        },
        update: {
          userId: driver.userId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
        create: {
          raceResultId: raceResult.id,
          custId: driver.custId,
          userId: driver.userId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
      })
    }
  }

  logger.info(
    {
      users: USER_SPECS.length,
      teams: TEAM_SPECS.length,
      raceResults: raceResultSpecs.length,
    },
    'Milestone 1.8 mock dev seed complete'
  )
}

async function runSeedCli(): Promise<void> {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL })
  const prisma = new PrismaClient({ adapter })

  try {
    await seedDatabase(prisma)
  } finally {
    await prisma.$disconnect()
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectExecution) {
  runSeedCli().catch((err) => {
    logger.error({ err }, 'Failed to seed database')
    process.exit(1)
  })
}
