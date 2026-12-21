import type { CarClass, ManualDriver, TeamMember, User } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import {
  type SeedDb,
  type SeedDriverRef,
  fromSeedUser,
  guestDriver,
  upsertCarClass,
  upsertManualDriver,
  upsertRacerStats,
  upsertTeam,
  upsertTeamMember,
  upsertTeamMemberRole,
  upsertUser,
} from './factories'
import { SEED_IDS } from './ids'

const logger = createLogger('seed')

export interface SeedUserSpec {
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

export const USER_SPECS: readonly SeedUserSpec[] = [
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

export interface SeedTeamRosterEntry {
  userId: string
  custId: number
  isOwner?: boolean
  isAdmin?: boolean
}

export interface SeedTeamSpec {
  id: string
  iracingTeamId: number
  name: string
  alias: string | null
  requiredForOnboarding: boolean
  isManualPlaceholder?: boolean
  roster: readonly SeedTeamRosterEntry[]
}

export const TEAM_SPECS: readonly SeedTeamSpec[] = [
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

export const GUEST_DRIVERS = {
  ringersmith: guestDriver(SEED_IDS.iracingCustIds.unregisteredGuest, 'Guest Ringersmith'),
  velociracer: guestDriver(SEED_IDS.iracingCustIds.unregisteredGuest2, 'Guest Velociracer'),
} as const

export interface SeedClubContext {
  carClasses: {
    gt3: CarClass
    lmp2: CarClass
    gtp: CarClass
  }
  allCarClassIds: readonly string[]
  usersById: Map<string, User>
  teamMembersByCustId: Map<number, TeamMember>
  manualDriver: ManualDriver
  driverRefs: {
    alice: SeedDriverRef
    bob: SeedDriverRef
    charlie: SeedDriverRef
    david: SeedDriverRef
    emma: SeedDriverRef
    frank: SeedDriverRef
    grace: SeedDriverRef
    henry: SeedDriverRef
    ringersmith: SeedDriverRef
    velociracer: SeedDriverRef
  }
}

function requireDriverRef(usersById: Map<string, User>, userId: string): SeedDriverRef {
  const user = usersById.get(userId)
  if (!user) {
    throw new Error(`Missing seeded user for id ${userId}`)
  }
  return fromSeedUser(user)
}

export async function seedClub(prisma: SeedDb): Promise<SeedClubContext> {
  // 1. Car Classes
  const gt3 = await upsertCarClass(prisma, {
    externalId: 1001,
    name: '[MOCK] GT3 Class',
    shortName: 'GT3',
  })
  const lmp2 = await upsertCarClass(prisma, {
    externalId: 1002,
    name: '[MOCK] LMP2 Class',
    shortName: 'LMP2',
  })
  const gtp = await upsertCarClass(prisma, {
    externalId: 1003,
    name: '[MOCK] GTP Class',
    shortName: 'GTP',
  })

  const allCarClassIds = [gt3.id, lmp2.id, gtp.id]

  // 2. Users, RacerStats, and TeamMember profiles
  const usersById = new Map<string, User>()
  const teamMembersByCustId = new Map<number, TeamMember>()

  for (const spec of USER_SPECS) {
    const user = await upsertUser(prisma, {
      id: spec.id,
      email: spec.email,
      name: spec.name,
      iracingName: spec.iracingName,
      iracingCustomerId: spec.iracingCustomerId,
      image: spec.image,
      role: spec.role,
    })
    usersById.set(user.id, user)

    await upsertRacerStats(prisma, { userId: spec.id, ...spec.stats })

    const teamMember = await upsertTeamMember(prisma, {
      custId: spec.iracingCustomerId,
      displayName: spec.iracingName,
    })
    teamMembersByCustId.set(spec.iracingCustomerId, teamMember)
  }

  const manualDriver = await upsertManualDriver(prisma, {
    id: SEED_IDS.manualDrivers.racer1,
    name: 'Mock Manual Racer',
    irating: 1600,
    image: 'https://api.dicebear.com/9.x/avataaars/png?seed=Mock%20Manual%20Racer',
  })

  // 3. Teams, TeamMember rosters, UserTeams memberships, and TeamMemberRoles (#349)
  for (const teamSpec of TEAM_SPECS) {
    const memberUserIds = teamSpec.roster.map((entry) => entry.userId)
    const teamMemberIds = teamSpec.roster.map((entry) => {
      const tm = teamMembersByCustId.get(entry.custId)
      if (!tm) {
        throw new Error(`Missing seeded TeamMember for custId ${entry.custId}`)
      }
      return tm.id
    })

    await upsertTeam(prisma, {
      id: teamSpec.id,
      iracingTeamId: teamSpec.iracingTeamId,
      name: teamSpec.name,
      alias: teamSpec.alias,
      requiredForOnboarding: teamSpec.requiredForOnboarding,
      isManualPlaceholder: teamSpec.isManualPlaceholder,
      memberUserIds,
      teamMemberIds,
    })

    for (const entry of teamSpec.roster) {
      const tm = teamMembersByCustId.get(entry.custId)
      if (!tm) {
        throw new Error(`Expected seeded teamMember for custId ${entry.custId}`)
      }
      await upsertTeamMemberRole(prisma, {
        teamMemberId: tm.id,
        teamId: teamSpec.id,
        isOwner: entry.isOwner,
        isAdmin: entry.isAdmin,
      })
    }
  }

  logger.info({ teamCount: TEAM_SPECS.length }, 'Mock teams and rosters seeded')

  return {
    carClasses: { gt3, lmp2, gtp },
    allCarClassIds,
    usersById,
    teamMembersByCustId,
    manualDriver,
    driverRefs: {
      alice: requireDriverRef(usersById, SEED_IDS.users.alice),
      bob: requireDriverRef(usersById, SEED_IDS.users.bob),
      charlie: requireDriverRef(usersById, SEED_IDS.users.charlie),
      david: requireDriverRef(usersById, SEED_IDS.users.david),
      emma: requireDriverRef(usersById, SEED_IDS.users.emma),
      frank: requireDriverRef(usersById, SEED_IDS.users.frank),
      grace: requireDriverRef(usersById, SEED_IDS.users.grace),
      henry: requireDriverRef(usersById, SEED_IDS.users.henry),
      ringersmith: GUEST_DRIVERS.ringersmith,
      velociracer: GUEST_DRIVERS.velociracer,
    },
  }
}
