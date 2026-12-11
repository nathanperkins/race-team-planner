/**
 * Real PostgreSQL integration tests for Milestone 1.8 & 1.9 dev seed data (#364, #419).
 *
 * Verifies:
 * 1. Strict double-run idempotency of `seedDatabase(prisma)` across all core tables.
 * 2. Required onboarding teams (#349), empty official SRG team vs manual placeholder team (#406),
 *    and `getTeams()` admin payload on real PostgreSQL.
 * 3. Upcoming events sorting & overlap warnings (#19, #224): distinct sort orders,
 *    missing `durationMins` sorted last, strict overlap detection, and exact boundary ignore.
 * 4. Merge Event window fixtures (#410): `getMergeTargetEvents` default `±3 days` overlap
 *    filtering vs `showAll: true` fallback against seeded events.
 * 5. Canonical `RaceTeam` slots & `iracePlanUrl` (#118, #16): synced `Registration` fields,
 *    pre-allocated empty team slot, and valid `https://iraceplan.com/...` URLs.
 * 6. Milestone 1.9 outcomes & `countsForParticipation` isolation (#406, #407, #414, #384):
 *    - All 4 active `RegistrationOutcome` states + `null` (`Pending Sync`)
 *    - Backup timeslot collapse on `bathurstCompleted`
 *    - Non-qualifying `SOLO_ENTRY` & `INSUFFICIENT_SRG_DRIVERS` exclusion from Trophy Room,
 *      Hall of Fame, and Event Verified Results (`getEvent`)
 *    - Multi-class / multi-tier Trophy Room (`GT3`/`GTP`/`LMP2`, `GOLD`/`SILVER`/`BRONZE`,
 *      with & without Alice) and Hall of Fame ties (`1, =2, =2, 4`)
 *
 * Run against isolated test DB:
 *   DATABASE_URL_TEST="postgresql://postgres:password@127.0.0.1:5433/test_seed" npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  UserRole,
} from '@/lib/generated/prisma/enums'
import { sortEvents } from '@/lib/event-sort'
import { computeHallOfFameStandings, resolveHallOfFameFilter } from '@/lib/hall-of-fame-utils'
import { isSafeIRacePlanUrl } from '@/lib/iraceplan-utils'
import { mergeAndCollapseRegistrations } from '@/lib/registration-filters'
import { findOverlappingRegistrations } from '@/lib/registration-utils'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { expandTrophyCards } from '@/lib/trophy-utils'
import { SEED_IDS, seedDatabase } from './seed'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))

vi.mock('@/lib/prisma', () => ({
  get default() {
    if (!prismaHolder.client) {
      throw new Error('Test PrismaClient not initialized')
    }
    return prismaHolder.client
  },
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: vi.fn(async () => ({
    authorized: true,
    userId: SEED_IDS.users.alice,
    session: {
      user: {
        id: SEED_IDS.users.alice,
        name: 'Mock Alice (AI)',
        role: UserRole.ADMIN,
        iracingCustomerId: SEED_IDS.iracingCustIds.alice,
      },
      expires: '2027-01-01T00:00:00.000Z',
    },
  })),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

import { getMergeTargetEvents } from '@/app/admin/mergeEventActions'
import { getTeams } from '@/app/admin/teams/actions'
import { getEvent } from '@/lib/queries'
import {
  getMissingRequiredTeamsForUser,
  getUserTeamMembershipOverview,
} from '@/lib/team-onboarding'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  await truncateAll(testPrisma)
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

async function getCoreTableCounts(prisma: PrismaClient) {
  const [
    users,
    teams,
    teamMembers,
    teamMemberRoles,
    events,
    races,
    raceTeams,
    registrations,
    raceResults,
    raceResultDrivers,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.team.count(),
    prisma.teamMember.count(),
    prisma.teamMemberRole.count(),
    prisma.event.count(),
    prisma.race.count(),
    prisma.raceTeam.count(),
    prisma.registration.count(),
    prisma.raceResult.count(),
    prisma.raceResultDriver.count(),
  ])

  return {
    users,
    teams,
    teamMembers,
    teamMemberRoles,
    events,
    races,
    raceTeams,
    registrations,
    raceResults,
    raceResultDrivers,
  }
}

describe('prisma/seed.ts Milestone 1.8 & 1.9 dev seed integration (#364, #419)', () => {
  it('is strictly idempotent when run twice in a row with zero duplicate rows', async () => {
    await seedDatabase(testPrisma)
    const firstCounts = await getCoreTableCounts(testPrisma)

    await seedDatabase(testPrisma)
    const secondCounts = await getCoreTableCounts(testPrisma)

    expect(secondCounts).toEqual(firstCounts)
    expect(firstCounts.users).toBe(8)
    expect(firstCounts.teams).toBe(6)
    expect(firstCounts.teamMembers).toBe(8)
    expect(firstCounts.teamMemberRoles).toBe(21)
    expect(firstCounts.events).toBe(20)
    expect(firstCounts.races).toBe(23)
    expect(firstCounts.raceTeams).toBe(12)
    expect(firstCounts.registrations).toBe(48)
    expect(firstCounts.raceResults).toBe(20)
    expect(firstCounts.raceResultDrivers).toBe(58)
  })

  it('seeds required onboarding teams (#349), empty official SRG team vs manual placeholder team (#406), and compliant vs. non-compliant users', async () => {
    await seedDatabase(testPrisma)

    const teams = await testPrisma.team.findMany({
      include: { teamMembers: true, roles: true },
    })

    // All seeded teams use negative iRacing team IDs (real iRacing IDs and -1 placeholder)
    for (const team of teams) {
      expect(team.iracingTeamId).toBeLessThan(0)
    }

    const requiredTeams = teams.filter((t) => t.requiredForOnboarding)
    expect(requiredTeams).toHaveLength(2)
    expect(requiredTeams.map((t) => t.id).sort()).toEqual(
      [SEED_IDS.teams.blue, SEED_IDS.teams.red].sort()
    )

    const placeholder = teams.find((t) => t.id === SEED_IDS.teams.manualPlaceholder)
    expect(placeholder).toBeDefined()
    expect(placeholder?.iracingTeamId).toBe(-1)
    expect(placeholder?.requiredForOnboarding).toBe(false)
    expect(placeholder?.isManualPlaceholder).toBe(true)
    expect(placeholder?.teamMembers).toHaveLength(0)

    const emptyOfficial = teams.find((t) => t.id === SEED_IDS.teams.emptyOfficial)
    expect(emptyOfficial).toBeDefined()
    expect(emptyOfficial?.iracingTeamId).toBe(SEED_IDS.iracingTeamIds.emptyOfficial)
    expect(emptyOfficial?.requiredForOnboarding).toBe(false)
    expect(emptyOfficial?.isManualPlaceholder).toBe(false)
    expect(emptyOfficial?.teamMembers).toHaveLength(0)

    for (const realTeam of teams.filter((t) => t.id !== SEED_IDS.teams.manualPlaceholder)) {
      expect(realTeam.isManualPlaceholder).toBe(false)
    }

    // Admin getTeams() cleanly distinguishes empty official team from manual placeholder team
    const adminTeams = await getTeams()
    const adminEmptyOfficial = adminTeams.find((t) => t.id === SEED_IDS.teams.emptyOfficial)
    const adminPlaceholder = adminTeams.find((t) => t.id === SEED_IDS.teams.manualPlaceholder)
    expect(adminEmptyOfficial).toMatchObject({
      isManualPlaceholder: false,
      memberCount: 0,
      iracingTeamId: SEED_IDS.iracingTeamIds.emptyOfficial,
    })
    expect(adminPlaceholder).toMatchObject({
      isManualPlaceholder: true,
      memberCount: 0,
      iracingTeamId: -1,
    })

    // Compliant users: Alice & Bob belong to all required teams
    expect(await getMissingRequiredTeamsForUser(SEED_IDS.users.alice)).toEqual([])
    expect(await getMissingRequiredTeamsForUser(SEED_IDS.users.bob)).toEqual([])

    // Non-compliant users: Charlie missing 1 required team, Frank missing 2 required teams
    const charlieMissing = await getMissingRequiredTeamsForUser(SEED_IDS.users.charlie)
    expect(charlieMissing.map((t) => t.id)).toEqual([SEED_IDS.teams.blue])

    const frankMissing = await getMissingRequiredTeamsForUser(SEED_IDS.users.frank)
    expect(frankMissing.map((t) => t.id).sort()).toEqual(
      [SEED_IDS.teams.blue, SEED_IDS.teams.red].sort()
    )

    const charlieOverview = await getUserTeamMembershipOverview(SEED_IDS.users.charlie)
    expect(charlieOverview.requiredTeams).toHaveLength(2)
    expect(charlieOverview.missingRequiredTeams).toHaveLength(1)
    expect(charlieOverview.otherJoinedTeams.length).toBeGreaterThanOrEqual(1)
  })

  it('seeds upcoming events for sorting (#19), overlap vs. exact-boundary checks (#224), and ±3 day merge window candidates (#410)', async () => {
    await seedDatabase(testPrisma)

    const now = new Date()
    const upcomingEvents = await testPrisma.event.findMany({
      where: { endTime: { gt: now } },
      include: {
        races: {
          include: { registrations: true },
        },
      },
    })

    expect(upcomingEvents).toHaveLength(7)

    // Duration sort places the durationMins: null event last and 24h Monza first
    const byDuration = sortEvents(upcomingEvents, 'durationDesc')
    expect(byDuration[0].id).toBe(SEED_IDS.events.monzaUpcoming)
    expect(byDuration[byDuration.length - 1].id).toBe(SEED_IDS.events.watkinsSprintUpcoming)
    expect(byDuration[byDuration.length - 1].durationMins).toBeNull()

    // Name sort puts Atlanta first
    const byName = sortEvents(upcomingEvents, 'name')
    expect(byName[0].id).toBe(SEED_IDS.events.atlantaUpcoming)

    // Registration sort puts Sebring first
    const byRegistrations = sortEvents(upcomingEvents, 'registrations')
    expect(byRegistrations[0].id).toBe(SEED_IDS.events.sebringUpcoming)

    // Overlap check for Alice: Sebring Race 1 overlaps Atlanta 6hr, NOT back-to-back Watkins Sprint
    const aliceUpcomingRegs = await testPrisma.registration.findMany({
      where: {
        userId: SEED_IDS.users.alice,
        race: { endTime: { gt: now } },
      },
      include: {
        race: {
          include: { event: true },
        },
      },
    })

    const windows = aliceUpcomingRegs.map((reg) => ({
      raceId: reg.raceId,
      eventId: reg.race.eventId,
      eventName: reg.race.event.name,
      track: reg.race.event.track,
      startTime: reg.race.startTime,
      endTime: reg.race.endTime,
    }))

    const sebringWindow = windows.find((w) => w.raceId === SEED_IDS.races.sebring1)
    const watkinsWindow = windows.find((w) => w.raceId === SEED_IDS.races.watkinsSprint1)
    expect(sebringWindow).toBeDefined()
    expect(watkinsWindow).toBeDefined()

    // Exact boundary check: end(Sebring Race 1) === start(Watkins Glen Sprint)
    expect(sebringWindow!.endTime.getTime()).toBe(watkinsWindow!.startTime.getTime())

    const sebringOverlaps = findOverlappingRegistrations(sebringWindow!, windows)
    expect(sebringOverlaps.map((o) => o.raceId)).toEqual([SEED_IDS.races.atlanta1])

    const watkinsOverlaps = findOverlappingRegistrations(watkinsWindow!, windows)
    expect(watkinsOverlaps).toEqual([])

    // Merge Event window fixtures (#410): default ±3 days returns only in-window candidate; showAll returns out-of-window too
    const defaultMergeTargets = await getMergeTargetEvents(SEED_IDS.events.manualMergeSource)
    expect(defaultMergeTargets.success).toBe(true)
    if (defaultMergeTargets.success) {
      expect(defaultMergeTargets.targets.map((t) => t.id)).toEqual([
        SEED_IDS.events.syncedMergeInWindow,
      ])
    }

    const allMergeTargets = await getMergeTargetEvents(SEED_IDS.events.manualMergeSource, {
      showAll: true,
    })
    expect(allMergeTargets.success).toBe(true)
    if (allMergeTargets.success) {
      expect(allMergeTargets.targets[0].id).toBe(SEED_IDS.events.syncedMergeInWindow)
      expect(allMergeTargets.targets.map((t) => t.id)).toContain(
        SEED_IDS.events.syncedMergeOutOfWindow
      )
    }
  })

  it('seeds canonical RaceTeam slots, pre-allocated empty slot, and valid iRacePlan URLs (#118, #16)', async () => {
    await seedDatabase(testPrisma)

    // Every assigned registration keeps raceTeamId, teamId, and carClassId strictly in sync
    const assignedRegistrations = await testPrisma.registration.findMany({
      where: { OR: [{ raceTeamId: { not: null } }, { teamId: { not: null } }] },
      include: { raceTeam: true },
    })
    expect(assignedRegistrations.length).toBeGreaterThan(0)
    for (const reg of assignedRegistrations) {
      expect(reg.raceTeamId).not.toBeNull()
      expect(reg.raceTeam).not.toBeNull()
      expect(reg.teamId).toBe(reg.raceTeam!.teamId)
      expect(reg.carClassId).toBe(reg.raceTeam!.carClassId)
    }

    // Pre-allocated empty RaceTeam slot exists on upcoming Sebring Race 1
    const emptySlot = await testPrisma.raceTeam.findUnique({
      where: {
        raceId_teamId: {
          raceId: SEED_IDS.races.sebring1,
          teamId: SEED_IDS.teams.green,
        },
      },
      include: { registrations: true },
    })
    expect(emptySlot).not.toBeNull()
    expect(emptySlot!.registrations).toHaveLength(0)

    // Two RaceTeam rows carry safe iRacePlan URLs (1 upcoming, 1 completed)
    const raceTeamsWithPlan = await testPrisma.raceTeam.findMany({
      where: { iracePlanUrl: { not: null } },
      include: { race: true },
    })
    expect(raceTeamsWithPlan).toHaveLength(2)
    for (const rt of raceTeamsWithPlan) {
      expect(isSafeIRacePlanUrl(rt.iracePlanUrl)).toBe(true)
    }
    const now = Date.now()
    expect(raceTeamsWithPlan.some((rt) => rt.race.endTime.getTime() > now)).toBe(true)
    expect(raceTeamsWithPlan.some((rt) => rt.race.endTime.getTime() < now)).toBe(true)
  })

  it('seeds all 4 active RegistrationOutcome states + Pending Sync, backup timeslot collapse, and non-qualifying countsForParticipation isolation (#406, #407, #445)', async () => {
    await seedDatabase(testPrisma)

    const now = new Date()
    const aliceCompletedRegs = await testPrisma.registration.findMany({
      where: {
        userId: SEED_IDS.users.alice,
        race: { endTime: { lte: now } },
      },
      include: {
        carClass: { select: { id: true, name: true, shortName: true } },
        team: { select: { id: true, name: true, alias: true } },
        race: {
          include: {
            event: {
              include: {
                carClasses: { select: { id: true, name: true, shortName: true } },
                races: { select: { id: true, startTime: true }, orderBy: { startTime: 'asc' } },
              },
            },
          },
        },
      },
      orderBy: { race: { startTime: 'desc' } },
    })

    // Alice has all 4 active finalized outcome states plus null (Pending Sync) on completed races (NO_TEAM_FORMED collapsed into DNS in #445)
    const outcomeValues = new Set(aliceCompletedRegs.map((r) => r.resultOutcome))
    expect(outcomeValues).toEqual(
      new Set([
        RegistrationOutcome.VERIFIED,
        RegistrationOutcome.SOLO_RACE,
        RegistrationOutcome.NO_SRG_TEAMMATE,
        RegistrationOutcome.DNS,
        null,
      ])
    )

    // Non-qualifying RaceResult rows exist with expected keys & countsForParticipation: false
    const nonQualifyingResults = await testPrisma.raceResult.findMany({
      where: { countsForParticipation: false },
      include: { drivers: true },
      orderBy: { subsessionId: 'asc' },
    })
    expect(nonQualifyingResults).toHaveLength(2)

    const soloResult = nonQualifyingResults.find(
      (rr) => rr.qualificationReason === ParticipationQualification.SOLO_ENTRY
    )
    const insufficientResult = nonQualifyingResults.find(
      (rr) => rr.qualificationReason === ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
    )
    expect(soloResult).toBeDefined()
    expect(soloResult!.iracingTeamId).toBe(SEED_IDS.iracingCustIds.alice)
    expect(soloResult!.iracingTeamId).toBeGreaterThan(0)
    expect(soloResult!.teamId).toBeNull()
    expect(soloResult!.drivers).toHaveLength(1)

    expect(insufficientResult).toBeDefined()
    expect(insufficientResult!.teamId).toBe(SEED_IDS.teams.green)
    expect(insufficientResult!.drivers).toHaveLength(2)
    expect(insufficientResult!.drivers.filter((d) => d.userId !== null)).toHaveLength(1)
    expect(insufficientResult!.drivers.filter((d) => d.userId === null)).toHaveLength(1)

    // Event Verified Results (getEvent) strictly excludes non-qualifying RaceResults
    const nurbEvent = await getEvent(SEED_IDS.events.nurbSoloCompleted)
    const zolderEvent = await getEvent(SEED_IDS.events.zolderInsufficientCompleted)
    const petitEvent = await getEvent(SEED_IDS.events.petitCompleted)
    expect(nurbEvent?.raceResults).toEqual([])
    expect(zolderEvent?.raceResults).toEqual([])
    expect(petitEvent?.raceResults).toHaveLength(1)

    // Backup timeslot collapse (#407): Alice's Bathurst Slot 2 collapses cleanly
    const aliceParticipations = await testPrisma.raceResultDriver.findMany({
      where: { userId: SEED_IDS.users.alice },
      include: {
        raceResult: {
          include: {
            team: { select: { name: true, alias: true } },
            carClass: { select: { shortName: true, name: true } },
          },
        },
      },
    })

    const collapsed = mergeAndCollapseRegistrations(
      aliceCompletedRegs,
      aliceParticipations,
      'desc',
      now
    )
    expect(collapsed.collapsedBackupCount).toBe(1)
    const bathurstItems = collapsed.items.filter(
      (item) => item.eventId === SEED_IDS.events.bathurstCompleted
    )
    expect(bathurstItems).toHaveLength(1)
    expect(bathurstItems[0].outcome).toBe('VERIFIED')
    expect(bathurstItems[0].collapsedBackupCount).toBe(1)
  })

  it('drives multi-class / multi-tier Trophy Room (with & without Alice) and Hall of Fame ties while excluding non-qualifying results (#339–#344, #384, #414)', async () => {
    await seedDatabase(testPrisma)

    // Verify completed races are marked COMPLETE with resultsSyncedAt
    const completedSyncedRaces = await testPrisma.race.findMany({
      where: { resultsSyncStatus: ResultsSyncStatus.COMPLETE },
    })
    expect(completedSyncedRaces).toHaveLength(12)
    for (const race of completedSyncedRaces) {
      expect(race.resultsSyncedAt).not.toBeNull()
    }

    // Verify standalone ADMIN_IMPORT result exists with null eventId & raceId
    const adminImportResult = await testPrisma.raceResult.findFirst({
      where: { source: RaceResultSource.ADMIN_IMPORT },
    })
    expect(adminImportResult).not.toBeNull()
    expect(adminImportResult!.eventId).toBeNull()
    expect(adminImportResult!.raceId).toBeNull()

    // Query strictly with countsForParticipation: true (matching Trophy Room & Hall of Fame queries)
    const qualifyingResults = await testPrisma.raceResult.findMany({
      where: { countsForParticipation: true },
      include: {
        drivers: {
          include: {
            user: {
              include: { racerStats: true },
            },
          },
        },
      },
    })
    expect(qualifyingResults).toHaveLength(18)

    // 1. Trophy Room expansion
    const cards = expandTrophyCards(qualifyingResults, {
      viewerUserId: SEED_IDS.users.alice,
      viewerCustomerId: SEED_IDS.iracingCustIds.alice,
    })

    // Non-qualifying races must never appear in Trophy Room
    expect(
      cards.some(
        (c) =>
          c.subsessionId === SEED_IDS.subsessions.nurbSoloNonQualifying ||
          c.subsessionId === SEED_IDS.subsessions.zolderInsufficientNonQualifying
      )
    ).toBe(false)

    // Dual-award Petit Le Mans emits TWO separate Gold cards (PODIUM + DENTISTRY)
    const petitCards = cards.filter((c) => c.subsessionId === SEED_IDS.subsessions.petitDualGold)
    expect(petitCards).toHaveLength(2)
    expect(petitCards.map((c) => `${c.kind}:${c.tier}`)).toEqual(['PODIUM:GOLD', 'DENTISTRY:GOLD'])

    // All three classes, all three tiers for both Podium and Dentistry, and all 7 seasons (2025 S2–2026 S4)
    const carClasses = new Set(cards.map((c) => c.carClassName))
    const podiumTiers = new Set(cards.filter((c) => c.kind === 'PODIUM').map((c) => c.tier))
    const dentistryTiers = new Set(cards.filter((c) => c.kind === 'DENTISTRY').map((c) => c.tier))
    const trophySeasons = new Set(cards.map((c) => c.seasonLabel))
    expect(carClasses).toEqual(new Set(['GT3', 'GTP', 'LMP2']))
    expect(podiumTiers).toEqual(new Set(['GOLD', 'SILVER', 'BRONZE']))
    expect(dentistryTiers).toEqual(new Set(['GOLD', 'SILVER', 'BRONZE']))
    expect(trophySeasons).toEqual(
      new Set(['2025 S2', '2025 S3', '2025 S4', '2026 S1', '2026 S2', '2026 S3', '2026 S4'])
    )

    // Verify all Podium-only, Dentistry-only, and mixed-tier double award combinations
    const cardsBySubsession = (subsessionId: number) =>
      cards.filter((c) => c.subsessionId === subsessionId)

    expect(
      cardsBySubsession(SEED_IDS.subsessions.nurbNecGoldPodiumOnly).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:GOLD:2026 S4:true'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.suzukaSilverPodiumOnly).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:SILVER:2025 S4:true'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.monzaBronzePodiumOnly).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:BRONZE:2026 S3:false'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.silverstoneSilverDentistryOnly).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['DENTISTRY:SILVER:2026 S1:false'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.spa24hBronzeDentistryOnly).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}:${c.drivers.length}`
      )
    ).toEqual(['DENTISTRY:BRONZE:2025 S3:true:5'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.roadAmericaSilverPodiumGoldDentistry).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:SILVER:2026 S4:true', 'DENTISTRY:GOLD:2026 S4:true'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.sebringBronzePodiumGoldDentistry).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:BRONZE:2026 S1:true', 'DENTISTRY:GOLD:2026 S1:true'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.leMansGoldPodiumBronzeDentistry).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:GOLD:2026 S2:false', 'DENTISTRY:BRONZE:2026 S2:false'])
    expect(
      cardsBySubsession(SEED_IDS.subsessions.interlagosBronzePodiumSilverDentistry).map(
        (c) => `${c.kind}:${c.tier}:${c.seasonLabel}:${c.viewerDrove}`
      )
    ).toEqual(['PODIUM:BRONZE:2025 S2:false', 'DENTISTRY:SILVER:2025 S2:false'])

    // Both WITH Alice and WITHOUT Alice trophy cards exist across all 3 classes
    const aliceCards = cards.filter((c) => c.viewerDrove)
    const otherCards = cards.filter((c) => !c.viewerDrove)
    expect(aliceCards).toHaveLength(14)
    expect(otherCards).toHaveLength(12)
    expect(new Set(aliceCards.map((c) => c.carClassName))).toEqual(new Set(['GT3', 'GTP', 'LMP2']))
    expect(new Set(otherCards.map((c) => c.carClassName))).toEqual(new Set(['GT3', 'GTP', 'LMP2']))

    // Non-podium clean Fuji ADMIN_IMPORT emits Dentistry-only card
    const fujiCards = cards.filter(
      (c) => c.subsessionId === SEED_IDS.subsessions.fujiAdminImportGoldDentistry
    )
    expect(fujiCards).toHaveLength(1)
    expect(fujiCards[0].kind).toBe('DENTISTRY')
    expect(fujiCards[0].tier).toBe('GOLD')

    // DNF/DQ Sebring 2025 is excluded from Trophy Room
    const dqCards = cards.filter((c) => c.subsessionId === SEED_IDS.subsessions.pastSebringDnfDq)
    expect(dqCards).toHaveLength(0)

    // 2. Hall of Fame standings (strictly from countsForParticipation: true results)
    const participations = qualifyingResults.flatMap((rr) =>
      rr.drivers.map((driver) => ({
        userId: driver.userId,
        raceResultId: rr.id,
        subsessionId: rr.subsessionId,
        startTime: rr.startTime,
        user: driver.user,
      }))
    )

    const filter = resolveHallOfFameFilter(participations, { timeframe: 'all' })
    expect(filter.availableYears).toEqual([2026, 2025])
    expect(filter.availableSeasons.map((s) => s.key)).toEqual([
      '2026-S4',
      '2026-S3',
      '2026-S2',
      '2026-S1',
      '2025-S4',
      '2025-S3',
      '2025-S2',
    ])

    const standings = computeHallOfFameStandings(participations, filter)

    // Unregistered guest drivers are omitted; 0-lap registered teammate (Frank) is included
    expect(standings.some((s) => s.displayName.includes('Guest'))).toBe(false)
    expect(standings.some((s) => s.userId === SEED_IDS.users.frank && s.points === 1)).toBe(true)

    // Exact top-4 tie pattern: 1 (Alice=10), =2 (Bob=9), =2 (Emma=9), 4 (Charlie=7)
    expect(
      standings.slice(0, 4).map((s) => ({
        userId: s.userId,
        points: s.points,
        rankLabel: s.rankLabel,
      }))
    ).toEqual([
      { userId: SEED_IDS.users.alice, points: 10, rankLabel: '1' },
      { userId: SEED_IDS.users.bob, points: 9, rankLabel: '=2' },
      { userId: SEED_IDS.users.emma, points: 9, rankLabel: '=2' },
      { userId: SEED_IDS.users.charlie, points: 7, rankLabel: '4' },
    ])
  })
})
