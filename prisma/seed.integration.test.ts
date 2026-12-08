/**
 * Real PostgreSQL integration tests for Milestone 1.8 dev seed data (#364).
 *
 * Verifies:
 * 1. Strict double-run idempotency of `seedDatabase(prisma)` across all core tables.
 * 2. Required onboarding teams (#349) with negative iRacing team IDs, placeholder team,
 *    compliant users, and non-compliant users via `getMissingRequiredTeamsForUser`.
 * 3. Upcoming events sorting & overlap warnings (#19, #224): distinct sort orders,
 *    missing `durationMins` sorted last, strict overlap detection, and exact boundary ignore.
 * 4. Canonical `RaceTeam` slots & `iracePlanUrl` (#118, #16): synced `Registration` fields,
 *    pre-allocated empty team slot, and valid `https://iraceplan.com/...` URLs.
 * 5. Verified `RaceResult` + `RaceResultDriver` history (#339–#344, #48): Trophy Room
 *    Podium + Dentistry tiers (including dual-award race & DNF/DQ exclusion) and Hall of Fame
 *    standings (multi-year/season, 0-lap driver, guest exclusion, and `1, =2, =2, 4` tie).
 *
 * Run against isolated test DB:
 *   DATABASE_URL_TEST="postgresql://postgres:password@127.0.0.1:5433/test_seed" npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import { sortEvents } from '@/lib/event-sort'
import { computeHallOfFameStandings, resolveHallOfFameFilter } from '@/lib/hall-of-fame-utils'
import { isSafeIRacePlanUrl } from '@/lib/iraceplan-utils'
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

describe('prisma/seed.ts Milestone 1.8 dev seed integration (#364)', () => {
  it('is strictly idempotent when run twice in a row with zero duplicate rows', async () => {
    await seedDatabase(testPrisma)
    const firstCounts = await getCoreTableCounts(testPrisma)

    await seedDatabase(testPrisma)
    const secondCounts = await getCoreTableCounts(testPrisma)

    expect(secondCounts).toEqual(firstCounts)
    expect(firstCounts.users).toBe(8)
    expect(firstCounts.teams).toBe(5)
    expect(firstCounts.teamMembers).toBe(8)
    expect(firstCounts.teamMemberRoles).toBeGreaterThan(0)
    expect(firstCounts.events).toBe(8)
    expect(firstCounts.races).toBe(10)
    expect(firstCounts.raceTeams).toBe(7)
    expect(firstCounts.registrations).toBeGreaterThanOrEqual(20)
    expect(firstCounts.raceResults).toBe(5)
    expect(firstCounts.raceResultDrivers).toBe(16)
  })

  it('seeds required onboarding teams (#349) with negative IDs, placeholder team, and compliant vs. non-compliant users', async () => {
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

    for (const realTeam of teams.filter((t) => t.id !== SEED_IDS.teams.manualPlaceholder)) {
      expect(realTeam.isManualPlaceholder).toBe(false)
    }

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

  it('seeds upcoming events for sorting (#19) and overlap vs. exact-boundary checks (#224)', async () => {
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

    expect(upcomingEvents).toHaveLength(4)

    // Duration sort places the durationMins: null event last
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

  it('seeds verified RaceResults driving Trophy Room tiers, dual-award cards, and Hall of Fame ties (#339–#344, #48)', async () => {
    await seedDatabase(testPrisma)

    // Verify completed races are marked COMPLETE with resultsSyncedAt
    const completedSyncedRaces = await testPrisma.race.findMany({
      where: { resultsSyncStatus: ResultsSyncStatus.COMPLETE },
    })
    expect(completedSyncedRaces).toHaveLength(4)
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

    // Load all RaceResults with drivers & users for Trophy Room and Hall of Fame verification
    const raceResults = await testPrisma.raceResult.findMany({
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

    // 1. Trophy Room expansion
    const cards = expandTrophyCards(raceResults)

    // Dual-award Petit Le Mans emits TWO separate Gold cards (PODIUM + DENTISTRY)
    const petitCards = cards.filter((c) => c.subsessionId === SEED_IDS.subsessions.petitDualGold)
    expect(petitCards).toHaveLength(2)
    expect(petitCards.map((c) => `${c.kind}:${c.tier}`)).toEqual(['PODIUM:GOLD', 'DENTISTRY:GOLD'])

    // All three tiers present for both Podium and Dentistry
    const podiumTiers = new Set(cards.filter((c) => c.kind === 'PODIUM').map((c) => c.tier))
    const dentistryTiers = new Set(cards.filter((c) => c.kind === 'DENTISTRY').map((c) => c.tier))
    expect(podiumTiers).toEqual(new Set(['GOLD', 'SILVER', 'BRONZE']))
    expect(dentistryTiers).toEqual(new Set(['GOLD', 'SILVER', 'BRONZE']))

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

    // 2. Hall of Fame standings
    const participations = raceResults.flatMap((rr) =>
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
      '2026-S2',
      '2026-S1',
      '2025-S4',
    ])

    const standings = computeHallOfFameStandings(participations, filter)

    // Unregistered guest driver is omitted; 0-lap registered teammate (Frank) is included
    expect(standings.some((s) => s.displayName.includes('Guest'))).toBe(false)
    expect(standings.some((s) => s.userId === SEED_IDS.users.frank && s.points === 1)).toBe(true)

    // Exact top-4 tie pattern: 1 (Alice=4), =2 (Bob=3), =2 (Charlie=3), 4 (David=2)
    expect(
      standings.slice(0, 4).map((s) => ({
        userId: s.userId,
        points: s.points,
        rankLabel: s.rankLabel,
      }))
    ).toEqual([
      { userId: SEED_IDS.users.alice, points: 4, rankLabel: '1' },
      { userId: SEED_IDS.users.bob, points: 3, rankLabel: '=2' },
      { userId: SEED_IDS.users.charlie, points: 3, rankLabel: '=2' },
      { userId: SEED_IDS.users.david, points: 2, rankLabel: '4' },
    ])
  })
})
