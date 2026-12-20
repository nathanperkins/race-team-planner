import 'dotenv/config'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaPg } from '@prisma/adapter-pg'
import { CURRENT_EXPECTATIONS_VERSION } from '../lib/config'
import { dateWithTime } from '../lib/date-utils'
import { PrismaClient } from '../lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  UserRole,
} from '../lib/generated/prisma/enums'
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
    emptyOfficial: 'team_empty_official',
  },
  events: {
    sebringUpcoming: 'cmk4taiyi0000kko837utrgwg',
    atlantaUpcoming: 'seed_event_atlanta_6hr',
    watkinsSprintUpcoming: 'seed_event_watkins_sprint',
    monzaUpcoming: 'seed_event_monza_24hr',
    manualMergeSource: 'seed_event_manual_merge_source',
    syncedMergeInWindow: 'seed_event_synced_merge_in_window',
    syncedMergeOutOfWindow: 'seed_event_synced_merge_out_of_window',
    petitCompleted: 'seed_event_petit_2026',
    spaCompleted: 'seed_event_spa_2026',
    daytonaCompleted: 'cmk4taiyo0001kko8vmdko9av',
    pastSebringCompleted: 'past_sebring_2025',
    bathurstCompleted: 'seed_event_bathurst_2026',
    watkinsCompleted: 'seed_event_watkins_2026',
    imolaCompleted: 'seed_event_imola_2026',
    lagunaCompleted: 'seed_event_laguna_2026',
    nurbSoloCompleted: 'seed_event_nurb_solo',
    zolderInsufficientCompleted: 'seed_event_zolder_insufficient',
    silverstoneDnsCompleted: 'seed_event_silverstone_dns',
    brandsNoTeamCompleted: 'seed_event_brands_no_team',
    suzukaPendingSync: 'seed_event_suzuka_pending',
  },
  races: {
    sebring1: 'seed_race_sebring_1',
    sebring2: 'seed_race_sebring_2',
    atlanta1: 'seed_race_atlanta_1',
    watkinsSprint1: 'seed_race_watkins_sprint_1',
    monza1: 'seed_race_monza_1',
    manualMerge1: 'seed_race_manual_merge_1',
    syncedMergeInWindow1: 'seed_race_synced_merge_in_window_1',
    syncedMergeOutOfWindow1: 'seed_race_synced_merge_out_of_window_1',
    petit1: 'seed_race_petit_2026_1',
    spa1: 'seed_race_spa_2026_1',
    daytona1: 'seed_race_daytona_2026_1',
    daytona2: 'seed_race_daytona_2026_2',
    pastSebring1: 'seed_race_past_sebring_2025_1',
    bathurst1: 'seed_race_bathurst_2026_1',
    bathurst2: 'seed_race_bathurst_2026_2',
    watkinsCompleted1: 'seed_race_watkins_2026_1',
    imolaCompleted1: 'seed_race_imola_2026_1',
    lagunaCompleted1: 'seed_race_laguna_2026_1',
    nurbSolo1: 'seed_race_nurb_solo_1',
    zolderInsufficient1: 'seed_race_zolder_insufficient_1',
    silverstoneDns1: 'seed_race_silverstone_dns_1',
    brandsNoTeam1: 'seed_race_brands_no_team_1',
    suzukaPending1: 'seed_race_suzuka_pending_1',
  },
  subsessions: {
    petitDualGold: 91000001,
    daytonaSilver: 91000002,
    spaBronzeWithGuest: 91000003,
    fujiAdminImportGoldDentistry: 91000004,
    pastSebringDnfDq: 91000005,
    bathurstBackup: 91000006,
    watkinsNoAlice: 91000007,
    imolaNoAlice: 91000008,
    lagunaNoAlice: 91000009,
    nurbSoloNonQualifying: 91000010,
    zolderInsufficientNonQualifying: 91000011,
    nurbNecGoldPodiumOnly: 91000012,
    roadAmericaSilverPodiumGoldDentistry: 91000013,
    monzaBronzePodiumOnly: 91000014,
    leMansGoldPodiumBronzeDentistry: 91000015,
    sebringBronzePodiumGoldDentistry: 91000016,
    silverstoneSilverDentistryOnly: 91000017,
    suzukaSilverPodiumOnly: 91000018,
    spa24hBronzeDentistryOnly: 91000019,
    interlagosBronzePodiumSilverDentistry: 91000020,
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
    unregisteredGuest2: 999889,
  },
  iracingTeamIds: {
    red: -330961,
    blue: -330962,
    green: -330963,
    yellow: -330964,
    manualPlaceholder: -1,
    emptyOfficial: -330965,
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
  {
    // Empty official SRG team: negative official iRacing team ID with zero TeamMembers (#406).
    id: SEED_IDS.teams.emptyOfficial,
    iracingTeamId: SEED_IDS.iracingTeamIds.emptyOfficial,
    name: '[MOCK] Team Silver Official (Empty)',
    alias: 'Silver Official',
    requiredForOnboarding: false,
    isManualPlaceholder: false,
    roster: [],
  },
]

/**
 * Seeds deterministic, idempotent development data showcasing Milestone 1.8 & 1.9 features:
 * - Required onboarding teams (#349), empty official SRG team vs manual placeholder team (#406)
 * - Upcoming events sorting & overlap warnings (#19, #224) including missing duration,
 *   overlapping races, and an exact back-to-back boundary touch
 * - Manual merge candidate event with in-window (±3 days) and out-of-window synced targets (#410)
 * - Canonical RaceTeam slots & iRacePlan strategy URLs (#118, #16), including a pre-allocated
 *   empty team slot
 * - All 4 active Registration.resultOutcome states + Pending Sync (#406, #407, #445) plus backup timeslot collapse
 * - Non-qualifying RaceResults (SOLO_ENTRY and INSUFFICIENT_SRG_DRIVERS) excluded from HoF/Trophy/Roster
 * - Multi-class / multi-tier Trophy Room (#414) across GT3/GTP/LMP2, 2025 S2–2026 S4,
 *   all Podium-only, Dentistry-only, and same-tier doubles plus mixed-tier double combinations
 *   both WITH and WITHOUT the signed-in dev user, plus Hall of Fame ties (#384)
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
      const tm = teamMemberByCustId.get(entry.custId)
      if (!tm) {
        throw new Error(`Expected seeded teamMember for custId ${entry.custId}`)
      }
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
      iracingTrackId: 95,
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
      sportingRuleset: 'IMSA',
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.sebringUpcoming,
      name: '[MOCK] Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      iracingTrackId: 95,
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
      sportingRuleset: 'IMSA',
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
      iracingTrackId: 127,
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
      sportingRuleset: 'IMSA',
      carClasses: { set: [{ id: gt3.id }, { id: gtp.id }] },
    },
    create: {
      id: SEED_IDS.events.atlantaUpcoming,
      name: '[MOCK] Atlanta 6hr Endurance',
      track: 'Road Atlanta',
      trackConfig: 'Full Course',
      iracingTrackId: 127,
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
      sportingRuleset: 'IMSA',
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
      iracingTrackId: 433,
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
      sportingRuleset: 'NONE',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.watkinsSprintUpcoming,
      name: '[MOCK] Watkins Glen Sprint',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
      iracingTrackId: 433,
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
      sportingRuleset: 'NONE',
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
      iracingTrackId: 239,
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
      sportingRuleset: 'DTM',
      carClasses: { set: allCarClassIds },
    },
    create: {
      id: SEED_IDS.events.monzaUpcoming,
      name: '[MOCK] Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      iracingTrackId: 239,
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
      sportingRuleset: 'DTM',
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

  // 4b. Merge Event window fixtures (#410): manual placeholder event with 1 in-window (±3 days)
  //     and 1 out-of-window (> 3 days) synced iRacing target candidates
  const manualMergeStart = dateWithTime(18, 13, 0)
  const manualMergeEnd = new Date(manualMergeStart.getTime() + 6 * HOUR_MS)

  const manualMergeEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.manualMergeSource },
    update: {
      name: '[MOCK] Manual Interlagos 6hr (Merge Candidate)',
      track: 'Autódromo José Carlos Pace',
      trackConfig: 'Grand Prix',
      startTime: manualMergeStart,
      endTime: manualMergeEnd,
      durationMins: 360,
      externalId: null,
      description:
        'THIS IS MOCK DATA. Manual placeholder event with an in-window (±3 days) and out-of-window synced target.',
      licenseGroup: 3,
      sportingRuleset: 'IMSA',
      carClasses: { set: [{ id: gt3.id }, { id: gtp.id }] },
    },
    create: {
      id: SEED_IDS.events.manualMergeSource,
      name: '[MOCK] Manual Interlagos 6hr (Merge Candidate)',
      track: 'Autódromo José Carlos Pace',
      trackConfig: 'Grand Prix',
      startTime: manualMergeStart,
      endTime: manualMergeEnd,
      durationMins: 360,
      externalId: null,
      description:
        'THIS IS MOCK DATA. Manual placeholder event with an in-window (±3 days) and out-of-window synced target.',
      licenseGroup: 3,
      sportingRuleset: 'IMSA',
      carClasses: { connect: [{ id: gt3.id }, { id: gtp.id }] },
    },
  })

  const manualMergeRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.manualMerge1 },
    update: {
      eventId: manualMergeEvent.id,
      startTime: manualMergeStart,
      endTime: manualMergeEnd,
    },
    create: {
      id: SEED_IDS.races.manualMerge1,
      eventId: manualMergeEvent.id,
      startTime: manualMergeStart,
      endTime: manualMergeEnd,
    },
  })

  const syncedInWindowStart = dateWithTime(19, 13, 0)
  const syncedInWindowEnd = new Date(syncedInWindowStart.getTime() + 6 * HOUR_MS)
  const seededDiscoveryNotifiedAt = new Date(syncedInWindowStart.getTime() - 21 * 24 * HOUR_MS)

  const syncedInWindowEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.syncedMergeInWindow },
    update: {
      externalId: 'ir_seed_interlagos_6hr',
      name: '[MOCK] Official Interlagos 6hr (Synced)',
      track: 'Autódromo José Carlos Pace',
      trackConfig: 'Grand Prix',
      iracingTrackId: 178,
      startTime: syncedInWindowStart,
      endTime: syncedInWindowEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 2,
      description:
        'THIS IS MOCK DATA. Synced iRacing event within ±3 days of Manual Interlagos 6hr.',
      licenseGroup: 3,
      sportingRuleset: 'NEC',
      discoveryNotifiedAt: seededDiscoveryNotifiedAt,
      carClasses: { set: [{ id: gt3.id }, { id: gtp.id }] },
    },
    create: {
      id: SEED_IDS.events.syncedMergeInWindow,
      externalId: 'ir_seed_interlagos_6hr',
      name: '[MOCK] Official Interlagos 6hr (Synced)',
      track: 'Autódromo José Carlos Pace',
      trackConfig: 'Grand Prix',
      iracingTrackId: 178,
      startTime: syncedInWindowStart,
      endTime: syncedInWindowEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 2,
      description:
        'THIS IS MOCK DATA. Synced iRacing event within ±3 days of Manual Interlagos 6hr.',
      licenseGroup: 3,
      sportingRuleset: 'NEC',
      discoveryNotifiedAt: seededDiscoveryNotifiedAt,
      carClasses: { connect: [{ id: gt3.id }, { id: gtp.id }] },
    },
  })

  await prisma.race.upsert({
    where: { id: SEED_IDS.races.syncedMergeInWindow1 },
    update: {
      externalId: 'ir_seed_interlagos_6hr_r1',
      eventId: syncedInWindowEvent.id,
      startTime: syncedInWindowStart,
      endTime: syncedInWindowEnd,
    },
    create: {
      id: SEED_IDS.races.syncedMergeInWindow1,
      externalId: 'ir_seed_interlagos_6hr_r1',
      eventId: syncedInWindowEvent.id,
      startTime: syncedInWindowStart,
      endTime: syncedInWindowEnd,
    },
  })

  const syncedOutOfWindowStart = dateWithTime(24, 13, 0)
  const syncedOutOfWindowEnd = new Date(syncedOutOfWindowStart.getTime() + 4 * HOUR_MS)

  const syncedOutOfWindowEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.syncedMergeOutOfWindow },
    update: {
      externalId: 'ir_seed_okayama_4hr',
      name: '[MOCK] Official Okayama 4hr (Synced)',
      track: 'Okayama International Circuit',
      trackConfig: 'Full Course',
      iracingTrackId: 166,
      startTime: syncedOutOfWindowStart,
      endTime: syncedOutOfWindowEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 3,
      description:
        'THIS IS MOCK DATA. Synced iRacing event outside ±3 days of Manual Interlagos 6hr (visible via Show All).',
      licenseGroup: 3,
      sportingRuleset: 'NONE',
      discoveryNotifiedAt: seededDiscoveryNotifiedAt,
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.syncedMergeOutOfWindow,
      externalId: 'ir_seed_okayama_4hr',
      name: '[MOCK] Official Okayama 4hr (Synced)',
      track: 'Okayama International Circuit',
      trackConfig: 'Full Course',
      iracingTrackId: 166,
      startTime: syncedOutOfWindowStart,
      endTime: syncedOutOfWindowEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5201,
      raceWeekNum: 3,
      description:
        'THIS IS MOCK DATA. Synced iRacing event outside ±3 days of Manual Interlagos 6hr (visible via Show All).',
      licenseGroup: 3,
      sportingRuleset: 'NONE',
      discoveryNotifiedAt: seededDiscoveryNotifiedAt,
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  await prisma.race.upsert({
    where: { id: SEED_IDS.races.syncedMergeOutOfWindow1 },
    update: {
      externalId: 'ir_seed_okayama_4hr_r1',
      eventId: syncedOutOfWindowEvent.id,
      startTime: syncedOutOfWindowStart,
      endTime: syncedOutOfWindowEnd,
    },
    create: {
      id: SEED_IDS.races.syncedMergeOutOfWindow1,
      externalId: 'ir_seed_okayama_4hr_r1',
      eventId: syncedOutOfWindowEvent.id,
      startTime: syncedOutOfWindowStart,
      endTime: syncedOutOfWindowEnd,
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
    // Manual Interlagos 6hr merge candidate (2 registrations ready to migrate on merge)
    {
      userId: SEED_IDS.users.bob,
      raceId: manualMergeRace1.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      notes: 'Registered on manual event before iRacing schedule sync.',
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: manualMergeRace1.id,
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
  // Fixed deterministic UTC timestamps spanning 2025 S4–2026 S4 (with additional backfill RaceResults in Section 6 extending back to 2025 S2).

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
      sportingRuleset: 'IMSA',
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
      sportingRuleset: 'IMSA',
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
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: petitRace.id,
        carClassId: gt3.id,
        teamId: petitRedTeamSlot.teamId,
        raceTeamId: petitRedTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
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
      sportingRuleset: 'NONE',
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
      sportingRuleset: 'NONE',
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
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: spaRace.id,
        carClassId: lmp2.id,
        teamId: spaGreenTeamSlot.teamId,
        raceTeamId: spaGreenTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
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
      sportingRuleset: 'IMSA',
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
      sportingRuleset: 'IMSA',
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
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'GTP opener.',
    },
    {
      userId: SEED_IDS.users.bob,
      raceId: daytonaRace1.id,
      carClassId: gtp.id,
      teamId: daytonaBlueTeamSlot.teamId,
      raceTeamId: daytonaBlueTeamSlot.id,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Any prototype works.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: daytonaRace1.id,
      carClassId: gtp.id,
      teamId: daytonaBlueTeamSlot.teamId,
      raceTeamId: daytonaBlueTeamSlot.id,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Attack mode enabled.',
    },
    {
      userId: SEED_IDS.users.charlie,
      raceId: daytonaRace2.id,
      carClassId: gtp.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.DNS,
      notes: 'Double duty!',
    },
    {
      userId: SEED_IDS.users.emma,
      raceId: daytonaRace2.id,
      carClassId: lmp2.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.DNS,
      notes: 'Prefer the night stint.',
    },
  ]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId: reg.userId, raceId: reg.raceId } },
      update: {
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        resultOutcome: reg.resultOutcome,
        notes: reg.notes,
      },
      create: {
        userId: reg.userId,
        raceId: reg.raceId,
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        resultOutcome: reg.resultOutcome,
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
      sportingRuleset: 'IMSA',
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
      sportingRuleset: 'IMSA',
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
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: pastSebringRace.id,
        carClassId: gt3.id,
        teamId: pastSebringYellowTeamSlot.teamId,
        raceTeamId: pastSebringYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
    })
  }

  // 5e. Bathurst 12hr (2026 S3) — Backup timeslot collapse scenario (#407)
  //     Alice registered for 2 slots, raced VERIFIED in Slot 1, left Slot 2 as unused backup.
  const bathurstStart = new Date('2026-08-15T12:00:00.000Z')
  const bathurstRace1End = new Date(bathurstStart.getTime() + 12 * HOUR_MS)
  const bathurstRace2Start = new Date('2026-08-15T22:00:00.000Z')
  const bathurstRace2End = new Date(bathurstRace2Start.getTime() + 12 * HOUR_MS)

  const bathurstEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.bathurstCompleted },
    update: {
      externalId: 'ir_seed_bathurst_2026',
      name: '[MOCK] Bathurst 12hr',
      track: 'Mount Panorama Circuit',
      trackConfig: 'Full Course',
      startTime: bathurstStart,
      endTime: bathurstRace2End,
      durationMins: 720,
      seriesId: 400,
      seasonId: 5103,
      raceWeekNum: 9,
      description:
        'THIS IS MOCK DATA. Multi-timeslot completed race showcasing backup slot collapsing.',
      sportingRuleset: 'NOABS',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.bathurstCompleted,
      externalId: 'ir_seed_bathurst_2026',
      name: '[MOCK] Bathurst 12hr',
      track: 'Mount Panorama Circuit',
      trackConfig: 'Full Course',
      startTime: bathurstStart,
      endTime: bathurstRace2End,
      durationMins: 720,
      seriesId: 400,
      seasonId: 5103,
      raceWeekNum: 9,
      description:
        'THIS IS MOCK DATA. Multi-timeslot completed race showcasing backup slot collapsing.',
      sportingRuleset: 'NOABS',
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const bathurstRace1 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.bathurst1 },
    update: {
      externalId: 'ir_seed_bathurst_2026_r1',
      eventId: bathurstEvent.id,
      startTime: bathurstStart,
      endTime: bathurstRace1End,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-08-16T01:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.bathurst1,
      externalId: 'ir_seed_bathurst_2026_r1',
      eventId: bathurstEvent.id,
      startTime: bathurstStart,
      endTime: bathurstRace1End,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-08-16T01:00:00.000Z'),
    },
  })

  const bathurstRace2 = await prisma.race.upsert({
    where: { id: SEED_IDS.races.bathurst2 },
    update: {
      externalId: 'ir_seed_bathurst_2026_r2',
      eventId: bathurstEvent.id,
      startTime: bathurstRace2Start,
      endTime: bathurstRace2End,
      teamsAssigned: false,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-08-16T11:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.bathurst2,
      externalId: 'ir_seed_bathurst_2026_r2',
      eventId: bathurstEvent.id,
      startTime: bathurstRace2Start,
      endTime: bathurstRace2End,
      teamsAssigned: false,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-08-16T11:00:00.000Z'),
    },
  })

  const bathurstRedTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: bathurstRace1.id, teamId: SEED_IDS.teams.red } },
    update: { carClassId: gt3.id },
    create: { raceId: bathurstRace1.id, teamId: SEED_IDS.teams.red, carClassId: gt3.id },
  })

  for (const reg of [
    {
      userId: SEED_IDS.users.alice,
      raceId: bathurstRace1.id,
      carClassId: gt3.id,
      teamId: bathurstRedTeamSlot.teamId,
      raceTeamId: bathurstRedTeamSlot.id,
      resultOutcome: RegistrationOutcome.VERIFIED,
      notes: 'Primary timeslot stint.',
    },
    {
      userId: SEED_IDS.users.grace,
      raceId: bathurstRace1.id,
      carClassId: gt3.id,
      teamId: bathurstRedTeamSlot.teamId,
      raceTeamId: bathurstRedTeamSlot.id,
      resultOutcome: RegistrationOutcome.VERIFIED,
    },
    {
      userId: SEED_IDS.users.alice,
      raceId: bathurstRace2.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.VERIFIED, // Backup slot collapsed in My Registrations (#407)
      notes: 'Backup availability timeslot.',
    },
  ]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId: reg.userId, raceId: reg.raceId } },
      update: {
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        resultOutcome: reg.resultOutcome,
        notes: reg.notes ?? null,
      },
      create: {
        userId: reg.userId,
        raceId: reg.raceId,
        carClassId: reg.carClassId,
        teamId: reg.teamId,
        raceTeamId: reg.raceTeamId,
        resultOutcome: reg.resultOutcome,
        notes: reg.notes ?? null,
      },
    })
  }

  // 5f–5h. Multi-class / multi-tier Trophy Room races WITHOUT signed-in dev user Alice (#414)
  // 5f. Watkins Glen 6hr Classic (2026 S3, GTP) — Gold Podium + Silver Dentistry (Bob, Emma)
  const watkinsCompletedStart = new Date('2026-09-05T14:00:00.000Z')
  const watkinsCompletedEnd = new Date(watkinsCompletedStart.getTime() + 6 * HOUR_MS)

  const watkinsCompletedEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.watkinsCompleted },
    update: {
      externalId: 'ir_seed_watkins_2026',
      name: '[MOCK] Watkins Glen 6hr Classic',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
      startTime: watkinsCompletedStart,
      endTime: watkinsCompletedEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5103,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. GTP Gold Podium + Silver Dentistry without Alice.',
      sportingRuleset: 'WSC2017',
      carClasses: { set: [{ id: gtp.id }] },
    },
    create: {
      id: SEED_IDS.events.watkinsCompleted,
      externalId: 'ir_seed_watkins_2026',
      name: '[MOCK] Watkins Glen 6hr Classic',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
      startTime: watkinsCompletedStart,
      endTime: watkinsCompletedEnd,
      durationMins: 360,
      seriesId: 444,
      seasonId: 5103,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. GTP Gold Podium + Silver Dentistry without Alice.',
      sportingRuleset: 'WSC2017',
      carClasses: { connect: [{ id: gtp.id }] },
    },
  })

  const watkinsCompletedRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.watkinsCompleted1 },
    update: {
      externalId: 'ir_seed_watkins_2026_r1',
      eventId: watkinsCompletedEvent.id,
      startTime: watkinsCompletedStart,
      endTime: watkinsCompletedEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-09-05T21:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.watkinsCompleted1,
      externalId: 'ir_seed_watkins_2026_r1',
      eventId: watkinsCompletedEvent.id,
      startTime: watkinsCompletedStart,
      endTime: watkinsCompletedEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-09-05T21:00:00.000Z'),
    },
  })

  const watkinsYellowTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: watkinsCompletedRace.id, teamId: SEED_IDS.teams.yellow } },
    update: { carClassId: gtp.id },
    create: { raceId: watkinsCompletedRace.id, teamId: SEED_IDS.teams.yellow, carClassId: gtp.id },
  })

  for (const userId of [SEED_IDS.users.bob, SEED_IDS.users.emma]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: watkinsCompletedRace.id } },
      update: {
        carClassId: gtp.id,
        teamId: watkinsYellowTeamSlot.teamId,
        raceTeamId: watkinsYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: watkinsCompletedRace.id,
        carClassId: gtp.id,
        teamId: watkinsYellowTeamSlot.teamId,
        raceTeamId: watkinsYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
    })
  }

  // 5g. Imola 4hr Endurance (2026 S3, LMP2) — Silver Podium + Gold Dentistry (Emma, Henry)
  const imolaStart = new Date('2026-07-11T14:00:00.000Z')
  const imolaEnd = new Date(imolaStart.getTime() + 4 * HOUR_MS)

  const imolaEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.imolaCompleted },
    update: {
      externalId: 'ir_seed_imola_2026',
      name: '[MOCK] Imola 4hr Endurance',
      track: 'Autodromo Internazionale Enzo e Dino Ferrari',
      trackConfig: 'Grand Prix',
      startTime: imolaStart,
      endTime: imolaEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5103,
      raceWeekNum: 4,
      description: 'THIS IS MOCK DATA. LMP2 Silver Podium + Gold Dentistry without Alice.',
      sportingRuleset: 'DTM',
      carClasses: { set: [{ id: lmp2.id }] },
    },
    create: {
      id: SEED_IDS.events.imolaCompleted,
      externalId: 'ir_seed_imola_2026',
      name: '[MOCK] Imola 4hr Endurance',
      track: 'Autodromo Internazionale Enzo e Dino Ferrari',
      trackConfig: 'Grand Prix',
      startTime: imolaStart,
      endTime: imolaEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5103,
      raceWeekNum: 4,
      description: 'THIS IS MOCK DATA. LMP2 Silver Podium + Gold Dentistry without Alice.',
      sportingRuleset: 'DTM',
      carClasses: { connect: [{ id: lmp2.id }] },
    },
  })

  const imolaRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.imolaCompleted1 },
    update: {
      externalId: 'ir_seed_imola_2026_r1',
      eventId: imolaEvent.id,
      startTime: imolaStart,
      endTime: imolaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-07-11T19:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.imolaCompleted1,
      externalId: 'ir_seed_imola_2026_r1',
      eventId: imolaEvent.id,
      startTime: imolaStart,
      endTime: imolaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-07-11T19:00:00.000Z'),
    },
  })

  const imolaYellowTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: imolaRace.id, teamId: SEED_IDS.teams.yellow } },
    update: { carClassId: lmp2.id },
    create: { raceId: imolaRace.id, teamId: SEED_IDS.teams.yellow, carClassId: lmp2.id },
  })

  for (const userId of [SEED_IDS.users.emma, SEED_IDS.users.henry]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: imolaRace.id } },
      update: {
        carClassId: lmp2.id,
        teamId: imolaYellowTeamSlot.teamId,
        raceTeamId: imolaYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: imolaRace.id,
        carClassId: lmp2.id,
        teamId: imolaYellowTeamSlot.teamId,
        raceTeamId: imolaYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
    })
  }

  // 5h. Laguna Seca 3hr Sprint (2026 S2, GT3) — Bronze Podium + Bronze Dentistry (Emma, Henry)
  const lagunaStart = new Date('2026-05-30T14:00:00.000Z')
  const lagunaEnd = new Date(lagunaStart.getTime() + 3 * HOUR_MS)

  const lagunaEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.lagunaCompleted },
    update: {
      externalId: 'ir_seed_laguna_2026',
      name: '[MOCK] Laguna Seca 3hr Sprint',
      track: 'WeatherTech Raceway Laguna Seca',
      trackConfig: 'Full Course',
      startTime: lagunaStart,
      endTime: lagunaEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5102,
      raceWeekNum: 11,
      description: 'THIS IS MOCK DATA. GT3 Bronze Podium + Bronze Dentistry without Alice.',
      sportingRuleset: 'NONE',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.lagunaCompleted,
      externalId: 'ir_seed_laguna_2026',
      name: '[MOCK] Laguna Seca 3hr Sprint',
      track: 'WeatherTech Raceway Laguna Seca',
      trackConfig: 'Full Course',
      startTime: lagunaStart,
      endTime: lagunaEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5102,
      raceWeekNum: 11,
      description: 'THIS IS MOCK DATA. GT3 Bronze Podium + Bronze Dentistry without Alice.',
      sportingRuleset: 'NONE',
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const lagunaRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.lagunaCompleted1 },
    update: {
      externalId: 'ir_seed_laguna_2026_r1',
      eventId: lagunaEvent.id,
      startTime: lagunaStart,
      endTime: lagunaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-05-30T18:00:00.000Z'),
    },
    create: {
      id: SEED_IDS.races.lagunaCompleted1,
      externalId: 'ir_seed_laguna_2026_r1',
      eventId: lagunaEvent.id,
      startTime: lagunaStart,
      endTime: lagunaEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date('2026-05-30T18:00:00.000Z'),
    },
  })

  const lagunaYellowTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: lagunaRace.id, teamId: SEED_IDS.teams.yellow } },
    update: { carClassId: gt3.id },
    create: { raceId: lagunaRace.id, teamId: SEED_IDS.teams.yellow, carClassId: gt3.id },
  })

  for (const userId of [SEED_IDS.users.emma, SEED_IDS.users.henry]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: lagunaRace.id } },
      update: {
        carClassId: gt3.id,
        teamId: lagunaYellowTeamSlot.teamId,
        raceTeamId: lagunaYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
      create: {
        userId,
        raceId: lagunaRace.id,
        carClassId: gt3.id,
        teamId: lagunaYellowTeamSlot.teamId,
        raceTeamId: lagunaYellowTeamSlot.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
    })
  }

  // 5i–5m. Recent completed races covering all remaining outcome states (#406, #407, #445):
  //        SOLO_RACE, NO_SRG_TEAMMATE, DNS (including single-signup exhausted), and Pending Sync (null).

  // 5i. Nürburgring 4hr Solo (SOLO_RACE / SOLO_ENTRY — countsForParticipation: false)
  const nurbSoloStart = dateWithTime(-5, 14, 0)
  const nurbSoloEnd = new Date(nurbSoloStart.getTime() + 4 * HOUR_MS)

  const nurbSoloEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.nurbSoloCompleted },
    update: {
      externalId: 'ir_seed_nurb_solo',
      name: '[MOCK] Nürburgring 4hr Solo',
      track: 'Nürburgring Combined',
      trackConfig: '24h',
      startTime: nurbSoloStart,
      endTime: nurbSoloEnd,
      durationMins: 240,
      seriesId: 512,
      seasonId: 5204,
      raceWeekNum: 12,
      description:
        'THIS IS MOCK DATA. Solo entry (countsForParticipation: false) visible in My Registrations only.',
      sportingRuleset: 'NEC',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.nurbSoloCompleted,
      externalId: 'ir_seed_nurb_solo',
      name: '[MOCK] Nürburgring 4hr Solo',
      track: 'Nürburgring Combined',
      trackConfig: '24h',
      startTime: nurbSoloStart,
      endTime: nurbSoloEnd,
      durationMins: 240,
      seriesId: 512,
      seasonId: 5204,
      raceWeekNum: 12,
      description:
        'THIS IS MOCK DATA. Solo entry (countsForParticipation: false) visible in My Registrations only.',
      sportingRuleset: 'NEC',
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const nurbSoloRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.nurbSolo1 },
    update: {
      externalId: 'ir_seed_nurb_solo_r1',
      eventId: nurbSoloEvent.id,
      startTime: nurbSoloStart,
      endTime: nurbSoloEnd,
      teamsAssigned: false,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(nurbSoloEnd.getTime() + HOUR_MS),
    },
    create: {
      id: SEED_IDS.races.nurbSolo1,
      externalId: 'ir_seed_nurb_solo_r1',
      eventId: nurbSoloEvent.id,
      startTime: nurbSoloStart,
      endTime: nurbSoloEnd,
      teamsAssigned: false,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(nurbSoloEnd.getTime() + HOUR_MS),
    },
  })

  await prisma.registration.upsert({
    where: { userId_raceId: { userId: SEED_IDS.users.alice, raceId: nurbSoloRace.id } },
    update: {
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      notes: 'Solo endurance stint (non-qualifying).',
    },
    create: {
      userId: SEED_IDS.users.alice,
      raceId: nurbSoloRace.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      notes: 'Solo endurance stint (non-qualifying).',
    },
  })

  // 5j. Zolder 4hr Cup (NO_SRG_TEAMMATE / INSUFFICIENT_SRG_DRIVERS — 1 SRG member + guest)
  const zolderStart = dateWithTime(-4, 14, 0)
  const zolderEnd = new Date(zolderStart.getTime() + 4 * HOUR_MS)

  const zolderEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.zolderInsufficientCompleted },
    update: {
      externalId: 'ir_seed_zolder_insufficient',
      name: '[MOCK] Zolder 4hr Cup',
      track: 'Circuit Zolder',
      trackConfig: 'Grand Prix',
      startTime: zolderStart,
      endTime: zolderEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 12,
      description:
        'THIS IS MOCK DATA. Team race with only 1 SRG driver + guest (countsForParticipation: false).',
      sportingRuleset: 'PMNA',
      carClasses: { set: [{ id: lmp2.id }] },
    },
    create: {
      id: SEED_IDS.events.zolderInsufficientCompleted,
      externalId: 'ir_seed_zolder_insufficient',
      name: '[MOCK] Zolder 4hr Cup',
      track: 'Circuit Zolder',
      trackConfig: 'Grand Prix',
      startTime: zolderStart,
      endTime: zolderEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 12,
      description:
        'THIS IS MOCK DATA. Team race with only 1 SRG driver + guest (countsForParticipation: false).',
      sportingRuleset: 'PMNA',
      carClasses: { connect: [{ id: lmp2.id }] },
    },
  })

  const zolderRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.zolderInsufficient1 },
    update: {
      externalId: 'ir_seed_zolder_insufficient_r1',
      eventId: zolderEvent.id,
      startTime: zolderStart,
      endTime: zolderEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(zolderEnd.getTime() + HOUR_MS),
    },
    create: {
      id: SEED_IDS.races.zolderInsufficient1,
      externalId: 'ir_seed_zolder_insufficient_r1',
      eventId: zolderEvent.id,
      startTime: zolderStart,
      endTime: zolderEnd,
      teamsAssigned: true,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(zolderEnd.getTime() + HOUR_MS),
    },
  })

  const zolderGreenTeamSlot = await prisma.raceTeam.upsert({
    where: { raceId_teamId: { raceId: zolderRace.id, teamId: SEED_IDS.teams.green } },
    update: { carClassId: lmp2.id },
    create: { raceId: zolderRace.id, teamId: SEED_IDS.teams.green, carClassId: lmp2.id },
  })

  await prisma.registration.upsert({
    where: { userId_raceId: { userId: SEED_IDS.users.alice, raceId: zolderRace.id } },
    update: {
      carClassId: lmp2.id,
      teamId: zolderGreenTeamSlot.teamId,
      raceTeamId: zolderGreenTeamSlot.id,
      resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      notes: 'Paired with non-SRG guest driver.',
    },
    create: {
      userId: SEED_IDS.users.alice,
      raceId: zolderRace.id,
      carClassId: lmp2.id,
      teamId: zolderGreenTeamSlot.teamId,
      raceTeamId: zolderGreenTeamSlot.id,
      resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      notes: 'Paired with non-SRG guest driver.',
    },
  })

  // 5k. Silverstone 3hr (DNS — >=2 signups, did not start; sportingRuleset: null showcases Unknown synced state)
  const silverstoneStart = dateWithTime(-3, 14, 0)
  const silverstoneEnd = new Date(silverstoneStart.getTime() + 3 * HOUR_MS)

  const silverstoneEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.silverstoneDnsCompleted },
    update: {
      externalId: 'ir_seed_silverstone_dns',
      name: '[MOCK] Silverstone 3hr',
      track: 'Silverstone Circuit',
      trackConfig: 'Grand Prix',
      startTime: silverstoneStart,
      endTime: silverstoneEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. Completed event where registered drivers did not start.',
      sportingRuleset: null,
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.silverstoneDnsCompleted,
      externalId: 'ir_seed_silverstone_dns',
      name: '[MOCK] Silverstone 3hr',
      track: 'Silverstone Circuit',
      trackConfig: 'Grand Prix',
      startTime: silverstoneStart,
      endTime: silverstoneEnd,
      durationMins: 180,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. Completed event where registered drivers did not start.',
      sportingRuleset: null,
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const silverstoneRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.silverstoneDns1 },
    update: {
      externalId: 'ir_seed_silverstone_dns_r1',
      eventId: silverstoneEvent.id,
      startTime: silverstoneStart,
      endTime: silverstoneEnd,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(silverstoneEnd.getTime() + HOUR_MS),
    },
    create: {
      id: SEED_IDS.races.silverstoneDns1,
      externalId: 'ir_seed_silverstone_dns_r1',
      eventId: silverstoneEvent.id,
      startTime: silverstoneStart,
      endTime: silverstoneEnd,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      resultsSyncedAt: new Date(silverstoneEnd.getTime() + HOUR_MS),
    },
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: silverstoneRace.id } },
      update: {
        carClassId: gt3.id,
        teamId: null,
        raceTeamId: null,
        resultOutcome: RegistrationOutcome.DNS,
      },
      create: {
        userId,
        raceId: silverstoneRace.id,
        carClassId: gt3.id,
        teamId: null,
        raceTeamId: null,
        resultOutcome: RegistrationOutcome.DNS,
      },
    })
  }

  // 5l. Brands Hatch 2hr (DNS — single signup, sync exhausted)
  const brandsStart = dateWithTime(-2, 14, 0)
  const brandsEnd = new Date(brandsStart.getTime() + 2 * HOUR_MS)

  const brandsEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.brandsNoTeamCompleted },
    update: {
      externalId: 'ir_seed_brands_no_team',
      name: '[MOCK] Brands Hatch 2hr',
      track: 'Brands Hatch Circuit',
      trackConfig: 'Grand Prix',
      startTime: brandsStart,
      endTime: brandsEnd,
      durationMins: 120,
      seriesId: 512,
      seasonId: 5204,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. Single signup where no SRG team formed.',
      sportingRuleset: 'ROOKIE',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.brandsNoTeamCompleted,
      externalId: 'ir_seed_brands_no_team',
      name: '[MOCK] Brands Hatch 2hr',
      track: 'Brands Hatch Circuit',
      trackConfig: 'Grand Prix',
      startTime: brandsStart,
      endTime: brandsEnd,
      durationMins: 120,
      seriesId: 512,
      seasonId: 5204,
      raceWeekNum: 12,
      description: 'THIS IS MOCK DATA. Single signup where no SRG team formed.',
      sportingRuleset: 'ROOKIE',
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const brandsRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.brandsNoTeam1 },
    update: {
      externalId: 'ir_seed_brands_no_team_r1',
      eventId: brandsEvent.id,
      startTime: brandsStart,
      endTime: brandsEnd,
      resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      resultsLastCheckedAt: dateWithTime(-1, 16, 0),
    },
    create: {
      id: SEED_IDS.races.brandsNoTeam1,
      externalId: 'ir_seed_brands_no_team_r1',
      eventId: brandsEvent.id,
      startTime: brandsStart,
      endTime: brandsEnd,
      resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      resultsLastCheckedAt: dateWithTime(-1, 16, 0),
    },
  })

  await prisma.registration.upsert({
    where: { userId_raceId: { userId: SEED_IDS.users.alice, raceId: brandsRace.id } },
    update: {
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.DNS,
    },
    create: {
      userId: SEED_IDS.users.alice,
      raceId: brandsRace.id,
      carClassId: gt3.id,
      teamId: null,
      raceTeamId: null,
      resultOutcome: RegistrationOutcome.DNS,
    },
  })

  // 5m. Suzuka 4hr (Pending Sync — recently completed within the 24h sync window, resultOutcome: null)
  const currentHourStartMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS
  const suzukaPendingStart = new Date(currentHourStartMs - 6 * HOUR_MS)
  const suzukaPendingEnd = new Date(currentHourStartMs - 2 * HOUR_MS)

  const suzukaPendingEvent = await prisma.event.upsert({
    where: { id: SEED_IDS.events.suzukaPendingSync },
    update: {
      externalId: 'ir_seed_suzuka_pending',
      name: '[MOCK] Suzuka 4hr',
      track: 'Suzuka International Racing Course',
      trackConfig: 'Grand Prix',
      startTime: suzukaPendingStart,
      endTime: suzukaPendingEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 13,
      description: 'THIS IS MOCK DATA. Recently completed race awaiting iRacing results sync.',
      sportingRuleset: 'NOTC',
      carClasses: { set: [{ id: gt3.id }] },
    },
    create: {
      id: SEED_IDS.events.suzukaPendingSync,
      externalId: 'ir_seed_suzuka_pending',
      name: '[MOCK] Suzuka 4hr',
      track: 'Suzuka International Racing Course',
      trackConfig: 'Grand Prix',
      startTime: suzukaPendingStart,
      endTime: suzukaPendingEnd,
      durationMins: 240,
      seriesId: 444,
      seasonId: 5204,
      raceWeekNum: 13,
      description: 'THIS IS MOCK DATA. Recently completed race awaiting iRacing results sync.',
      sportingRuleset: 'NOTC',
      carClasses: { connect: [{ id: gt3.id }] },
    },
  })

  const suzukaPendingRace = await prisma.race.upsert({
    where: { id: SEED_IDS.races.suzukaPending1 },
    update: {
      externalId: 'ir_seed_suzuka_pending_r1',
      eventId: suzukaPendingEvent.id,
      startTime: suzukaPendingStart,
      endTime: suzukaPendingEnd,
      resultsSyncStatus: ResultsSyncStatus.PENDING,
      resultsSyncedAt: null,
      resultsLastCheckedAt: null,
    },
    create: {
      id: SEED_IDS.races.suzukaPending1,
      externalId: 'ir_seed_suzuka_pending_r1',
      eventId: suzukaPendingEvent.id,
      startTime: suzukaPendingStart,
      endTime: suzukaPendingEnd,
      resultsSyncStatus: ResultsSyncStatus.PENDING,
      resultsSyncedAt: null,
      resultsLastCheckedAt: null,
    },
  })

  for (const userId of [SEED_IDS.users.alice, SEED_IDS.users.bob]) {
    await prisma.registration.upsert({
      where: { userId_raceId: { userId, raceId: suzukaPendingRace.id } },
      update: {
        carClassId: gt3.id,
        teamId: null,
        raceTeamId: null,
        resultOutcome: null,
      },
      create: {
        userId,
        raceId: suzukaPendingRace.id,
        carClassId: gt3.id,
        teamId: null,
        raceTeamId: null,
        resultOutcome: null,
      },
    })
  }

  // 6. RaceResult + RaceResultDriver records (both qualifying SRG finishes & non-qualifying rows)
  interface SeedRaceResultSpec {
    subsessionId: number
    iracingTeamId: number
    raceId: string | null
    eventId: string | null
    teamId: string | null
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
    splitCount?: number | null
    strengthOfField: number
    lapsComplete: number
    incidents: number
    reasonOut: string
    reasonOutId: number
    isDisqualified: boolean
    isFinished: boolean
    countsForParticipation: boolean
    qualificationReason: ParticipationQualification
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
    // 1. Gold Podium (1st of 18 in GT3) + Gold Dentistry (4x in 360m = 0.67x/hr < 2x/hr) -> 2 Gold cards!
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
      splitCount: 8,
      strengthOfField: 3120,
      lapsComplete: 415,
      incidents: 4,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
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
      splitCount: 42,
      strengthOfField: 2890,
      lapsComplete: 157,
      incidents: 6,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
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
    // 3. Bronze Podium (3rd of 10 in LMP2) + Bronze Dentistry (11x in 180m = 3.67x/hr < 4x/hr)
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
      splitCount: 4,
      strengthOfField: 2450,
      lapsComplete: 125,
      incidents: 11,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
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
          incidents: 3,
        },
      ],
    },
    // 4. Standalone ADMIN_IMPORT (eventId: null, raceId: null, 2025 S4)
    //    Non-podium clean finish (P7 of 22 in GT3) + Gold Dentistry (3x in 240m = 0.75x/hr < 2x/hr)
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
      splitCount: 1,
      strengthOfField: 2710,
      lapsComplete: 205,
      incidents: 3,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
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
      splitCount: 28,
      strengthOfField: 2300,
      lapsComplete: 230,
      incidents: 4,
      reasonOut: 'Disqualified',
      reasonOutId: 32,
      isDisqualified: true,
      isFinished: false,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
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
    // 6. Bathurst 12hr (2026 S3) — Qualifying non-podium / non-dentistry race with Slot 2 backup collapse (#407)
    {
      subsessionId: SEED_IDS.subsessions.bathurstBackup,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: bathurstRace1.id,
      eventId: bathurstEvent.id,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      eventName: '[MOCK] Bathurst 12hr',
      seriesName: 'iRacing Special Events',
      trackName: 'Mount Panorama Circuit',
      trackConfig: 'Full Course',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: bathurstStart,
      raceDurationMins: 720,
      finishPosition: 4,
      finishPositionInClass: 4,
      carsInClass: 18,
      carsOverall: 50,
      splitCount: 26,
      strengthOfField: 2780,
      lapsComplete: 312,
      incidents: 72, // 6.00x/hr -> no Dentistry card, non-podium -> no Podium card
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 162,
          incidents: 34,
        },
        {
          custId: SEED_IDS.iracingCustIds.grace,
          userId: SEED_IDS.users.grace,
          displayName: 'Grace GT',
          lapsComplete: 150,
          incidents: 38,
        },
      ],
    },
    // 7. Watkins Glen 6hr Classic (2026 S3, GTP, WITHOUT Alice) — Gold Podium + Silver Dentistry (#414)
    {
      subsessionId: SEED_IDS.subsessions.watkinsNoAlice,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: watkinsCompletedRace.id,
      eventId: watkinsCompletedEvent.id,
      teamId: SEED_IDS.teams.yellow,
      carClassId: gtp.id,
      eventName: '[MOCK] Watkins Glen 6hr Classic',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Watkins Glen International',
      trackConfig: 'Boot',
      carClassName: 'GTP',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: watkinsCompletedStart,
      raceDurationMins: 360,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 16,
      carsOverall: 46,
      splitCount: 16,
      strengthOfField: 2950,
      lapsComplete: 198,
      incidents: 14, // 2.33x/hr -> Silver Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 102,
          incidents: 7,
        },
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 96,
          incidents: 7,
        },
      ],
    },
    // 8. Imola 4hr Endurance (2026 S3, LMP2, WITHOUT Alice) — Silver Podium + Gold Dentistry (#414)
    {
      subsessionId: SEED_IDS.subsessions.imolaNoAlice,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: imolaRace.id,
      eventId: imolaEvent.id,
      teamId: SEED_IDS.teams.yellow,
      carClassId: lmp2.id,
      eventName: '[MOCK] Imola 4hr Endurance',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Autodromo Internazionale Enzo e Dino Ferrari',
      trackConfig: 'Grand Prix',
      carClassName: 'LMP2',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: imolaStart,
      raceDurationMins: 240,
      finishPosition: 4,
      finishPositionInClass: 2,
      carsInClass: 12,
      carsOverall: 38,
      splitCount: 2,
      strengthOfField: 2620,
      lapsComplete: 138,
      incidents: 3, // 0.75x/hr -> Gold Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 72,
          incidents: 1,
        },
        {
          custId: SEED_IDS.iracingCustIds.henry,
          userId: SEED_IDS.users.henry,
          displayName: 'Henry Highway',
          lapsComplete: 66,
          incidents: 2,
        },
      ],
    },
    // 9. Laguna Seca 3hr Sprint (2026 S2, GT3, WITHOUT Alice) — Bronze Podium + Bronze Dentistry (#414)
    {
      subsessionId: SEED_IDS.subsessions.lagunaNoAlice,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: lagunaRace.id,
      eventId: lagunaEvent.id,
      teamId: SEED_IDS.teams.yellow,
      carClassId: gt3.id,
      eventName: '[MOCK] Laguna Seca 3hr Sprint',
      seriesName: 'iRacing Endurance Series',
      trackName: 'WeatherTech Raceway Laguna Seca',
      trackConfig: 'Full Course',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: lagunaStart,
      raceDurationMins: 180,
      finishPosition: 3,
      finishPositionInClass: 3,
      carsInClass: 20,
      carsOverall: 40,
      splitCount: 1,
      strengthOfField: 2410,
      lapsComplete: 124,
      incidents: 11, // 3.67x/hr -> Bronze Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 65,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.henry,
          userId: SEED_IDS.users.henry,
          displayName: 'Henry Highway',
          lapsComplete: 59,
          incidents: 6,
        },
      ],
    },
    // 10. Non-qualifying SOLO_ENTRY (#406) — positive custId key, teamId: null, countsForParticipation: false
    //     Shown in Alice's My Registrations (Solo Race), strictly excluded from HoF/Trophy/Roster/Event Results.
    {
      subsessionId: SEED_IDS.subsessions.nurbSoloNonQualifying,
      iracingTeamId: SEED_IDS.iracingCustIds.alice,
      raceId: nurbSoloRace.id,
      eventId: nurbSoloEvent.id,
      teamId: null,
      carClassId: gt3.id,
      eventName: '[MOCK] Nürburgring 4hr Solo',
      seriesName: 'Nürburgring Endurance Championship',
      trackName: 'Nürburgring Combined',
      trackConfig: '24h',
      carClassName: 'GT3',
      teamName: 'Alice Anderson',
      startTime: nurbSoloStart,
      raceDurationMins: 240,
      finishPosition: 2,
      finishPositionInClass: 1, // Deliberate P1 + 0.5x/hr to prove countsForParticipation: false isolation
      carsInClass: 16,
      carsOverall: 38,
      splitCount: 5,
      strengthOfField: 2420,
      lapsComplete: 29,
      incidents: 2,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 29,
          incidents: 2,
        },
      ],
    },
    // 11. Non-qualifying INSUFFICIENT_SRG_DRIVERS (#406) — 1 SRG member + guest driver, countsForParticipation: false
    //     Shown in Alice's My Registrations (No SRG Teammate), strictly excluded from HoF/Trophy/Roster/Event Results.
    {
      subsessionId: SEED_IDS.subsessions.zolderInsufficientNonQualifying,
      iracingTeamId: SEED_IDS.iracingTeamIds.green,
      raceId: zolderRace.id,
      eventId: zolderEvent.id,
      teamId: SEED_IDS.teams.green,
      carClassId: lmp2.id,
      eventName: '[MOCK] Zolder 4hr Cup',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Circuit Zolder',
      trackConfig: 'Grand Prix',
      carClassName: 'LMP2',
      teamName: '[MOCK] Team Green Performance',
      startTime: zolderStart,
      raceDurationMins: 240,
      finishPosition: 4,
      finishPositionInClass: 2, // Deliberate P2 + 1.0x/hr to prove countsForParticipation: false isolation
      carsInClass: 12,
      carsOverall: 32,
      splitCount: 1,
      strengthOfField: 2350,
      lapsComplete: 148,
      incidents: 4,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      source: RaceResultSource.AUTO_SYNC,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 76,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.unregisteredGuest,
          userId: null,
          displayName: 'Guest Ringersmith',
          lapsComplete: 72,
          incidents: 2,
        },
      ],
    },
    // 12. Gold Podium ONLY (2026 S4, GT3, WITH Alice) — P1 of 24, 20x in 240m = 5.00x/hr (no Dentistry)
    {
      subsessionId: SEED_IDS.subsessions.nurbNecGoldPodiumOnly,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      eventName: '[MOCK] Nürburgring Endurance Championship 4hr',
      seriesName: 'Nürburgring Endurance Championship',
      trackName: 'Nürburgring Combined',
      trackConfig: '24h',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: new Date('2026-11-14T13:00:00.000Z'),
      raceDurationMins: 240,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 24,
      carsOverall: 56,
      splitCount: 18,
      strengthOfField: 3280,
      lapsComplete: 30,
      incidents: 20, // 5.00x/hr >= 4x/hr -> Gold Podium ONLY
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 10,
          incidents: 6,
        },
        {
          custId: SEED_IDS.iracingCustIds.david,
          userId: SEED_IDS.users.david,
          displayName: 'David Driver',
          lapsComplete: 10,
          incidents: 7,
        },
        {
          custId: SEED_IDS.iracingCustIds.grace,
          userId: SEED_IDS.users.grace,
          displayName: 'Grace GT',
          lapsComplete: 10,
          incidents: 7,
        },
      ],
    },
    // 13. Silver Podium + Gold Dentistry (2026 S4, LMP2, WITH Alice) — P2 of 15, 5x in 240m = 1.25x/hr (< 2x/hr)
    {
      subsessionId: SEED_IDS.subsessions.roadAmericaSilverPodiumGoldDentistry,
      iracingTeamId: SEED_IDS.iracingTeamIds.blue,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.blue,
      carClassId: lmp2.id,
      eventName: '[MOCK] Road America 4hr Endurance',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Road America',
      trackConfig: 'Full Course',
      carClassName: 'LMP2',
      teamName: '[MOCK] Team Blue Motorsports',
      startTime: new Date('2026-10-03T14:00:00.000Z'),
      raceDurationMins: 240,
      finishPosition: 5,
      finishPositionInClass: 2,
      carsInClass: 15,
      carsOverall: 46,
      splitCount: 6,
      strengthOfField: 2740,
      lapsComplete: 124,
      incidents: 5, // 1.25x/hr < 2x/hr -> Silver Podium + Gold Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 64,
          incidents: 2,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 60,
          incidents: 3,
        },
      ],
    },
    // 14. Bronze Podium ONLY (2026 S3, GT3, WITHOUT Alice) — P3 of 26, 15x in 180m = 5.00x/hr (no Dentistry)
    {
      subsessionId: SEED_IDS.subsessions.monzaBronzePodiumOnly,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.yellow,
      carClassId: gt3.id,
      eventName: '[MOCK] Monza 3hr Endurance',
      seriesName: 'GT Endurance Series',
      trackName: 'Autodromo Nazionale Monza',
      trackConfig: 'Grand Prix',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: new Date('2026-06-27T14:00:00.000Z'),
      raceDurationMins: 180,
      finishPosition: 3,
      finishPositionInClass: 3,
      carsInClass: 26,
      carsOverall: 44,
      splitCount: 3,
      strengthOfField: 2590,
      lapsComplete: 104,
      incidents: 15, // 5.00x/hr >= 4x/hr -> Bronze Podium ONLY
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 36,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 35,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 33,
          incidents: 5,
        },
      ],
    },
    // 15. Gold Podium + Bronze Dentistry (2026 S2, GTP, WITHOUT Alice, 4 drivers w/ guest)
    //     P1 of 18, 21x in 360m = 3.50x/hr (3.0 <= x/hr < 4.0)
    {
      subsessionId: SEED_IDS.subsessions.leMansGoldPodiumBronzeDentistry,
      iracingTeamId: SEED_IDS.iracingTeamIds.green,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.green,
      carClassId: gtp.id,
      eventName: '[MOCK] Le Mans 6hr Global Endurance',
      seriesName: 'Global Endurance Tour',
      trackName: 'Circuit des 24 Heures du Mans',
      trackConfig: '24 Heures du Mans',
      carClassName: 'GTP',
      teamName: '[MOCK] Team Green Performance',
      startTime: new Date('2026-05-09T12:00:00.000Z'),
      raceDurationMins: 360,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 18,
      carsOverall: 54,
      splitCount: 9,
      strengthOfField: 3410,
      lapsComplete: 106,
      incidents: 21, // 3.50x/hr -> Gold Podium + Bronze Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.david,
          userId: SEED_IDS.users.david,
          displayName: 'David Driver',
          lapsComplete: 28,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 27,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.grace,
          userId: SEED_IDS.users.grace,
          displayName: 'Grace GT',
          lapsComplete: 26,
          incidents: 6,
        },
        {
          custId: SEED_IDS.iracingCustIds.unregisteredGuest,
          userId: null,
          displayName: 'Guest Ringersmith',
          lapsComplete: 25,
          incidents: 5,
        },
      ],
    },
    // 16. Bronze Podium + Gold Dentistry (2026 S1, GTP, WITH Alice, 4 drivers)
    //     P3 of 20, 18x in 720m (12h) = 1.50x/hr (< 2x/hr)
    {
      subsessionId: SEED_IDS.subsessions.sebringBronzePodiumGoldDentistry,
      iracingTeamId: SEED_IDS.iracingTeamIds.blue,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.blue,
      carClassId: gtp.id,
      eventName: '[MOCK] Sebring 12hr Special',
      seriesName: 'iRacing Special Events',
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      carClassName: 'GTP',
      teamName: '[MOCK] Team Blue Motorsports',
      startTime: new Date('2026-03-07T13:00:00.000Z'),
      raceDurationMins: 720,
      finishPosition: 3,
      finishPositionInClass: 3,
      carsInClass: 20,
      carsOverall: 60,
      splitCount: 32,
      strengthOfField: 3190,
      lapsComplete: 368,
      incidents: 18, // 1.50x/hr < 2x/hr -> Bronze Podium + Gold Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 96,
          incidents: 4,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 94,
          incidents: 4,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 90,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.henry,
          userId: SEED_IDS.users.henry,
          displayName: 'Henry Highway',
          lapsComplete: 88,
          incidents: 5,
        },
      ],
    },
    // 17. Silver Dentistry ONLY (2026 S1, LMP2, WITHOUT Alice) — P5 of 16, 10x in 240m = 2.50x/hr (2.0 <= x/hr < 3.0)
    {
      subsessionId: SEED_IDS.subsessions.silverstoneSilverDentistryOnly,
      iracingTeamId: SEED_IDS.iracingTeamIds.yellow,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.yellow,
      carClassId: lmp2.id,
      eventName: '[MOCK] Silverstone 4hr Endurance',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Silverstone Circuit',
      trackConfig: 'Grand Prix',
      carClassName: 'LMP2',
      teamName: '[MOCK] Team Yellow Squad',
      startTime: new Date('2026-02-07T14:00:00.000Z'),
      raceDurationMins: 240,
      finishPosition: 11,
      finishPositionInClass: 5,
      carsInClass: 16,
      carsOverall: 48,
      splitCount: 4,
      strengthOfField: 2680,
      lapsComplete: 132,
      incidents: 10, // 2.50x/hr -> Silver Dentistry ONLY
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 46,
          incidents: 3,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 44,
          incidents: 3,
        },
        {
          custId: SEED_IDS.iracingCustIds.henry,
          userId: SEED_IDS.users.henry,
          displayName: 'Henry Highway',
          lapsComplete: 42,
          incidents: 4,
        },
      ],
    },
    // 18. Silver Podium ONLY (2025 S4, GT3, WITH Alice, 4 drivers w/ guest)
    //     P2 of 28, 44x in 600m (10h) = 4.40x/hr (>= 4x/hr -> no Dentistry)
    {
      subsessionId: SEED_IDS.subsessions.suzukaSilverPodiumOnly,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.red,
      carClassId: gt3.id,
      eventName: '[MOCK] Suzuka 10hr Special',
      seriesName: 'iRacing Special Events',
      trackName: 'Suzuka International Racing Course',
      trackConfig: 'Grand Prix',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: new Date('2025-11-29T12:00:00.000Z'),
      raceDurationMins: 600,
      finishPosition: 2,
      finishPositionInClass: 2,
      carsInClass: 28,
      carsOverall: 56,
      splitCount: 22,
      strengthOfField: 3050,
      lapsComplete: 298,
      incidents: 44, // 4.40x/hr >= 4x/hr -> Silver Podium ONLY
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 80,
          incidents: 10,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 76,
          incidents: 11,
        },
        {
          custId: SEED_IDS.iracingCustIds.charlie,
          userId: SEED_IDS.users.charlie,
          displayName: 'Charlie Chase',
          lapsComplete: 72,
          incidents: 12,
        },
        {
          custId: SEED_IDS.iracingCustIds.unregisteredGuest,
          userId: null,
          displayName: 'Guest Ringersmith',
          lapsComplete: 70,
          incidents: 11,
        },
      ],
    },
    // 19. Bronze Dentistry ONLY (2025 S3, GT3, WITH Alice, 5-driver 24h crew w/ 2nd guest)
    //     P7 of 34, 84x in 1440m (24h) = 3.50x/hr (3.0 <= x/hr < 4.0)
    {
      subsessionId: SEED_IDS.subsessions.spa24hBronzeDentistryOnly,
      iracingTeamId: SEED_IDS.iracingTeamIds.blue,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.blue,
      carClassId: gt3.id,
      eventName: '[MOCK] Spa 24hr Special',
      seriesName: 'iRacing Special Events',
      trackName: 'Circuit de Spa-Francorchamps',
      trackConfig: 'Endurance Pits',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Blue Motorsports',
      startTime: new Date('2025-07-19T12:00:00.000Z'),
      raceDurationMins: 1440,
      finishPosition: 7,
      finishPositionInClass: 7,
      carsInClass: 34,
      carsOverall: 60,
      splitCount: 38,
      strengthOfField: 3340,
      lapsComplete: 562,
      incidents: 84, // 3.50x/hr -> Bronze Dentistry ONLY
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.alice,
          userId: SEED_IDS.users.alice,
          displayName: 'Alice Anderson',
          lapsComplete: 120,
          incidents: 16,
        },
        {
          custId: SEED_IDS.iracingCustIds.bob,
          userId: SEED_IDS.users.bob,
          displayName: 'Bob Builder',
          lapsComplete: 115,
          incidents: 17,
        },
        {
          custId: SEED_IDS.iracingCustIds.david,
          userId: SEED_IDS.users.david,
          displayName: 'David Driver',
          lapsComplete: 112,
          incidents: 16,
        },
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 110,
          incidents: 17,
        },
        {
          custId: SEED_IDS.iracingCustIds.unregisteredGuest2,
          userId: null,
          displayName: 'Guest Velociracer',
          lapsComplete: 105,
          incidents: 18,
        },
      ],
    },
    // 20. Bronze Podium + Silver Dentistry (2025 S2, GTP, WITHOUT Alice, 3 drivers)
    //     P3 of 18, 15x in 360m (6h) = 2.50x/hr (2.0 <= x/hr < 3.0)
    {
      subsessionId: SEED_IDS.subsessions.interlagosBronzePodiumSilverDentistry,
      iracingTeamId: SEED_IDS.iracingTeamIds.green,
      raceId: null,
      eventId: null,
      teamId: SEED_IDS.teams.green,
      carClassId: gtp.id,
      eventName: '[MOCK] Interlagos 6hr Endurance',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Autódromo José Carlos Pace',
      trackConfig: 'Grand Prix',
      carClassName: 'GTP',
      teamName: '[MOCK] Team Green Performance',
      startTime: new Date('2025-05-17T14:00:00.000Z'),
      raceDurationMins: 360,
      finishPosition: 3,
      finishPositionInClass: 3,
      carsInClass: 18,
      carsOverall: 48,
      splitCount: null,
      strengthOfField: 2820,
      lapsComplete: 249,
      incidents: 15, // 2.50x/hr -> Bronze Podium + Silver Dentistry
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.BACKFILL,
      drivers: [
        {
          custId: SEED_IDS.iracingCustIds.emma,
          userId: SEED_IDS.users.emma,
          displayName: 'Emma Endurance',
          lapsComplete: 85,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.grace,
          userId: SEED_IDS.users.grace,
          displayName: 'Grace GT',
          lapsComplete: 83,
          incidents: 5,
        },
        {
          custId: SEED_IDS.iracingCustIds.henry,
          userId: SEED_IDS.users.henry,
          displayName: 'Henry Highway',
          lapsComplete: 81,
          incidents: 5,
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
    'Milestone 1.9 mock dev seed complete'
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
