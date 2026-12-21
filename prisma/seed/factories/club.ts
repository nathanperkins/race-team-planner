import { CURRENT_EXPECTATIONS_VERSION } from '@/lib/config'
import type {
  Account,
  CarClass,
  ManualDriver,
  Prisma,
  PrismaClient,
  RacerStats,
  Team,
  TeamMember,
  TeamMemberRole,
  User,
} from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'

export type SeedDb = PrismaClient | Prisma.TransactionClient

let factorySeq = 0

/**
 * Monotonic sequence generator for collision-free unique defaults across parallel
 * `Promise.all` factory calls in integration tests.
 */
export function nextFactorySeq(): number {
  factorySeq += 1
  return factorySeq
}

/**
 * Resets the monotonic factory sequence counter (for deterministic unit tests).
 */
export function resetFactorySequenceForTesting(): void {
  factorySeq = 0
}

// ---------------------------------------------------------------------------
// CarClass
// ---------------------------------------------------------------------------

export interface CarClassFactoryInput {
  id?: string
  externalId?: number
  name?: string
  shortName?: string
  alias?: string | null
}

export interface CarClassUpsertSpec {
  externalId: number
  name: string
  shortName: string
  alias?: string | null
}

export function buildCarClassCreateInput(
  overrides: CarClassFactoryInput = {}
): Prisma.CarClassCreateInput {
  const seq = nextFactorySeq()
  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    externalId: overrides.externalId ?? 80000 + seq,
    name: overrides.name ?? `Factory Car Class ${seq}`,
    shortName: overrides.shortName ?? `FC${seq}`,
    ...(overrides.alias !== undefined ? { alias: overrides.alias } : {}),
  }
}

export function buildCarClassUpsertArgs(spec: CarClassUpsertSpec): Prisma.CarClassUpsertArgs {
  const aliasField = spec.alias !== undefined ? { alias: spec.alias } : {}
  return {
    where: { externalId: spec.externalId },
    update: { name: spec.name, shortName: spec.shortName, ...aliasField },
    create: {
      externalId: spec.externalId,
      name: spec.name,
      shortName: spec.shortName,
      ...aliasField,
    },
  }
}

export function upsertCarClass(db: SeedDb, spec: CarClassUpsertSpec): Promise<CarClass> {
  return db.carClass.upsert(buildCarClassUpsertArgs(spec))
}

export function createCarClass(
  db: SeedDb,
  overrides: CarClassFactoryInput = {}
): Promise<CarClass> {
  return db.carClass.create({ data: buildCarClassCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// RacerStats
// ---------------------------------------------------------------------------

export interface RacerStatsFields {
  categoryId?: number
  category?: string
  irating?: number
  licenseLevel?: number
  licenseGroup?: number
  safetyRating?: number
  cpi?: number
  ttRating?: number
  mprNumRaces?: number
  color?: string
  groupName?: string
}

export interface RacerStatsUpsertSpec {
  userId: string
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

function resolveRacerStatsFields(
  overrides: RacerStatsFields = {}
): Omit<RacerStatsUpsertSpec, 'userId'> {
  return {
    categoryId: overrides.categoryId ?? 5,
    category: overrides.category ?? 'sports_car',
    irating: overrides.irating ?? 2000,
    licenseLevel: overrides.licenseLevel ?? 16,
    licenseGroup: overrides.licenseGroup ?? 4,
    safetyRating: overrides.safetyRating ?? 3.5,
    cpi: overrides.cpi ?? 65.0,
    ttRating: overrides.ttRating ?? 1500,
    mprNumRaces: overrides.mprNumRaces ?? 10,
    color: overrides.color ?? '0153db',
    groupName: overrides.groupName ?? 'Class B',
  }
}

export function buildRacerStatsCreateInput(
  userId: string,
  overrides: RacerStatsFields = {}
): Prisma.RacerStatsUncheckedCreateInput {
  return {
    userId,
    ...resolveRacerStatsFields(overrides),
  }
}

export function buildRacerStatsUpsertArgs(spec: RacerStatsUpsertSpec): Prisma.RacerStatsUpsertArgs {
  const { userId, ...fields } = spec
  return {
    where: { userId_categoryId: { userId, categoryId: fields.categoryId } },
    update: { ...fields },
    create: { userId, ...fields },
  }
}

export function upsertRacerStats(db: SeedDb, spec: RacerStatsUpsertSpec): Promise<RacerStats> {
  return db.racerStats.upsert(buildRacerStatsUpsertArgs(spec))
}

export function createRacerStats(
  db: SeedDb,
  userId: string,
  overrides: RacerStatsFields = {}
): Promise<RacerStats> {
  return db.racerStats.create({ data: buildRacerStatsCreateInput(userId, overrides) })
}

// ---------------------------------------------------------------------------
// Account (OAuth tokens are never stored per project security policy)
// ---------------------------------------------------------------------------

export interface AccountFields {
  type?: string
  provider?: string
  providerAccountId?: string
}

export function buildAccountCreateInput(
  userId: string,
  overrides: AccountFields = {}
): Prisma.AccountUncheckedCreateInput {
  const seq = nextFactorySeq()
  return {
    userId,
    type: overrides.type ?? 'oauth',
    provider: overrides.provider ?? 'discord',
    providerAccountId: overrides.providerAccountId ?? `discord_factory_${seq}`,
  }
}

export function createAccount(
  db: SeedDb,
  userId: string,
  overrides: AccountFields = {}
): Promise<Account> {
  return db.account.create({ data: buildAccountCreateInput(userId, overrides) })
}

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------

export interface UserFactoryInput {
  id?: string
  email?: string
  name?: string | null
  iracingName?: string | null
  iracingCustomerId?: number | null
  image?: string | null
  role?: UserRole
  expectationsVersion?: number
  onboardedAnnounced?: boolean
  stats?: RacerStatsFields | true
  account?: AccountFields | true
}

export interface UserUpsertSpec {
  id: string
  email: string
  name: string | null
  iracingName: string | null
  iracingCustomerId: number | null
  image: string | null
  role: UserRole
  expectationsVersion?: number
  onboardedAnnounced?: boolean
}

export function buildUserCreateInput(overrides: UserFactoryInput = {}): Prisma.UserCreateInput {
  const seq = nextFactorySeq()
  const statsInput =
    overrides.stats !== undefined
      ? resolveRacerStatsFields(overrides.stats === true ? {} : overrides.stats)
      : undefined
  const accountInput =
    overrides.account !== undefined
      ? overrides.account === true
        ? {}
        : overrides.account
      : undefined

  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    email: overrides.email ?? `driver-${seq}@example.com`,
    name: overrides.name !== undefined ? overrides.name : `Factory Driver ${seq}`,
    iracingName:
      overrides.iracingName !== undefined ? overrides.iracingName : `Factory Driver ${seq}`,
    iracingCustomerId:
      overrides.iracingCustomerId !== undefined ? overrides.iracingCustomerId : 800000 + seq,
    image:
      overrides.image !== undefined
        ? overrides.image
        : `https://api.dicebear.com/9.x/avataaars/png?seed=FactoryDriver${seq}`,
    role: overrides.role ?? UserRole.USER,
    expectationsVersion: overrides.expectationsVersion ?? CURRENT_EXPECTATIONS_VERSION,
    onboardedAnnounced: overrides.onboardedAnnounced ?? true,
    ...(statsInput !== undefined ? { racerStats: { create: statsInput } } : {}),
    ...(accountInput !== undefined
      ? {
          accounts: {
            create: {
              type: accountInput.type ?? 'oauth',
              provider: accountInput.provider ?? 'discord',
              providerAccountId: accountInput.providerAccountId ?? `discord_factory_${seq}`,
            },
          },
        }
      : {}),
  }
}

export function buildUserUpsertArgs(spec: UserUpsertSpec): Prisma.UserUpsertArgs {
  const fields = {
    email: spec.email,
    name: spec.name,
    iracingName: spec.iracingName,
    iracingCustomerId: spec.iracingCustomerId,
    image: spec.image,
    role: spec.role,
    expectationsVersion: spec.expectationsVersion ?? CURRENT_EXPECTATIONS_VERSION,
    onboardedAnnounced: spec.onboardedAnnounced ?? true,
  }
  return {
    where: { id: spec.id },
    update: fields,
    create: { id: spec.id, ...fields },
  }
}

export function upsertUser(db: SeedDb, spec: UserUpsertSpec): Promise<User> {
  return db.user.upsert(buildUserUpsertArgs(spec))
}

export function createUser(db: SeedDb, overrides: UserFactoryInput = {}): Promise<User> {
  return db.user.create({ data: buildUserCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// ManualDriver
// ---------------------------------------------------------------------------

export interface ManualDriverFactoryInput {
  id?: string
  name?: string
  irating?: number
  image?: string
}

export interface ManualDriverUpsertSpec {
  id: string
  name: string
  irating: number
  image: string
}

export function buildManualDriverCreateInput(
  overrides: ManualDriverFactoryInput = {}
): Prisma.ManualDriverCreateInput {
  const seq = nextFactorySeq()
  const name = overrides.name ?? `Factory Manual Driver ${seq}`
  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    name,
    irating: overrides.irating ?? 1600,
    image:
      overrides.image ??
      `https://api.dicebear.com/9.x/avataaars/png?seed=${encodeURIComponent(name)}`,
  }
}

export function buildManualDriverUpsertArgs(
  spec: ManualDriverUpsertSpec
): Prisma.ManualDriverUpsertArgs {
  const fields = {
    name: spec.name,
    irating: spec.irating,
    image: spec.image,
  }
  return {
    where: { id: spec.id },
    update: fields,
    create: { id: spec.id, ...fields },
  }
}

export function upsertManualDriver(
  db: SeedDb,
  spec: ManualDriverUpsertSpec
): Promise<ManualDriver> {
  return db.manualDriver.upsert(buildManualDriverUpsertArgs(spec))
}

export function createManualDriver(
  db: SeedDb,
  overrides: ManualDriverFactoryInput = {}
): Promise<ManualDriver> {
  return db.manualDriver.create({ data: buildManualDriverCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// TeamMember
// ---------------------------------------------------------------------------

export interface TeamMemberFactoryInput {
  id?: string
  custId?: number
  displayName?: string
}

export interface TeamMemberUpsertSpec {
  custId: number
  displayName: string
}

export function buildTeamMemberCreateInput(
  overrides: TeamMemberFactoryInput = {}
): Prisma.TeamMemberCreateInput {
  const seq = nextFactorySeq()
  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    custId: overrides.custId ?? 800000 + seq,
    displayName: overrides.displayName ?? `Factory Member ${seq}`,
  }
}

export function buildTeamMemberUpsertArgs(spec: TeamMemberUpsertSpec): Prisma.TeamMemberUpsertArgs {
  return {
    where: { custId: spec.custId },
    update: { displayName: spec.displayName },
    create: { custId: spec.custId, displayName: spec.displayName },
  }
}

export function upsertTeamMember(db: SeedDb, spec: TeamMemberUpsertSpec): Promise<TeamMember> {
  return db.teamMember.upsert(buildTeamMemberUpsertArgs(spec))
}

export function createTeamMember(
  db: SeedDb,
  overrides: TeamMemberFactoryInput = {}
): Promise<TeamMember> {
  return db.teamMember.create({ data: buildTeamMemberCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// Team (real iRacing team IDs are negative integers; M2M uses set on update)
// ---------------------------------------------------------------------------

export interface TeamFactoryInput {
  id?: string
  iracingTeamId?: number
  name?: string
  alias?: string | null
  requiredForOnboarding?: boolean
  isManualPlaceholder?: boolean
  memberUserIds?: readonly string[]
  teamMemberIds?: readonly string[]
}

export interface TeamUpsertSpec {
  id: string
  iracingTeamId: number
  name: string
  alias: string | null
  requiredForOnboarding: boolean
  isManualPlaceholder?: boolean
  memberUserIds: readonly string[]
  teamMemberIds: readonly string[]
}

export function buildTeamCreateInput(overrides: TeamFactoryInput = {}): Prisma.TeamCreateInput {
  const seq = nextFactorySeq()
  const memberConnect = overrides.memberUserIds?.map((id) => ({ id }))
  const teamMemberConnect = overrides.teamMemberIds?.map((id) => ({ id }))
  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    // Real iRacing team IDs are negative integers; default below seeded IDs.
    iracingTeamId: overrides.iracingTeamId ?? -900000 - seq,
    name: overrides.name ?? `Factory Team ${seq}`,
    alias: overrides.alias !== undefined ? overrides.alias : null,
    requiredForOnboarding: overrides.requiredForOnboarding ?? false,
    isManualPlaceholder: Boolean(overrides.isManualPlaceholder),
    ...(memberConnect !== undefined && memberConnect.length > 0
      ? { members: { connect: memberConnect } }
      : {}),
    ...(teamMemberConnect !== undefined && teamMemberConnect.length > 0
      ? { teamMembers: { connect: teamMemberConnect } }
      : {}),
  }
}

export function buildTeamUpsertArgs(spec: TeamUpsertSpec): Prisma.TeamUpsertArgs {
  const memberIds = spec.memberUserIds.map((id) => ({ id }))
  const teamMemberIds = spec.teamMemberIds.map((id) => ({ id }))
  const baseFields = {
    iracingTeamId: spec.iracingTeamId,
    name: spec.name,
    alias: spec.alias,
    requiredForOnboarding: spec.requiredForOnboarding,
    isManualPlaceholder: Boolean(spec.isManualPlaceholder),
  }
  return {
    where: { id: spec.id },
    update: {
      ...baseFields,
      members: { set: memberIds },
      teamMembers: { set: teamMemberIds },
    },
    create: {
      id: spec.id,
      ...baseFields,
      members: { connect: memberIds },
      teamMembers: { connect: teamMemberIds },
    },
  }
}

export function upsertTeam(db: SeedDb, spec: TeamUpsertSpec): Promise<Team> {
  return db.team.upsert(buildTeamUpsertArgs(spec))
}

export function createTeam(db: SeedDb, overrides: TeamFactoryInput = {}): Promise<Team> {
  return db.team.create({ data: buildTeamCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// TeamMemberRole
// ---------------------------------------------------------------------------

export interface TeamMemberRoleSpec {
  teamMemberId: string
  teamId: string
  isOwner?: boolean
  isAdmin?: boolean
}

export function buildTeamMemberRoleCreateInput(
  spec: TeamMemberRoleSpec
): Prisma.TeamMemberRoleUncheckedCreateInput {
  return {
    teamMemberId: spec.teamMemberId,
    teamId: spec.teamId,
    isOwner: Boolean(spec.isOwner),
    isAdmin: Boolean(spec.isAdmin),
  }
}

export function buildTeamMemberRoleUpsertArgs(
  spec: TeamMemberRoleSpec
): Prisma.TeamMemberRoleUpsertArgs {
  const roleFlags = {
    isOwner: Boolean(spec.isOwner),
    isAdmin: Boolean(spec.isAdmin),
  }
  return {
    where: {
      teamMemberId_teamId: { teamMemberId: spec.teamMemberId, teamId: spec.teamId },
    },
    update: roleFlags,
    create: {
      teamMemberId: spec.teamMemberId,
      teamId: spec.teamId,
      ...roleFlags,
    },
  }
}

export function upsertTeamMemberRole(
  db: SeedDb,
  spec: TeamMemberRoleSpec
): Promise<TeamMemberRole> {
  return db.teamMemberRole.upsert(buildTeamMemberRoleUpsertArgs(spec))
}

export function createTeamMemberRole(
  db: SeedDb,
  spec: TeamMemberRoleSpec
): Promise<TeamMemberRole> {
  return db.teamMemberRole.create({ data: buildTeamMemberRoleCreateInput(spec) })
}
