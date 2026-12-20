/**
 * Real PostgreSQL integration tests for merging a manual custom event into a synced
 * iRacing event (#285). Verifies real unique constraints, many-to-one duplicate
 * handling, team/notes preservation, Event-level race-scoped Discord thread merging,
 * orphan custom negative-externalId CarClass cleanup, and atomic rollback on failure.
 *
 * Run with: npm run db:test && npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import type * as ConfigModule from '@/lib/config'
import {
  RaceResultSource,
  ResultsSyncStatus,
  TeamAssignmentStrategy,
  UserRole,
} from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { SEED_IDS, seedDatabase } from '@/prisma/seed'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))
const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRefreshMergedEventDiscordThreads = vi.hoisted(() => vi.fn())
const mockRunRaceResultsSync = vi.hoisted(() => vi.fn())
const mockFeatures = vi.hoisted(() => ({
  iracingSync: true,
}))

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfigModule>()
  return {
    ...actual,
    get features() {
      return mockFeatures
    },
  }
})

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
    userId: 'admin-user',
    session: { user: { id: 'admin-user', name: 'Admin Tester', role: UserRole.ADMIN } },
  })),
}))

vi.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}))

vi.mock('@/lib/services/team-notification-service', () => ({
  refreshMergedEventDiscordThreads: mockRefreshMergedEventDiscordThreads,
}))

vi.mock('@/lib/services/results-sync-service', () => ({
  runRaceResultsSync: mockRunRaceResultsSync,
}))

import {
  getMergeTargetEvents,
  getSyncedEventsForDuplicateMerge,
  mergeCustomEventIntoSyncedEvent,
} from './mergeEventActions'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  mockFeatures.iracingSync = true
  mockRefreshMergedEventDiscordThreads.mockResolvedValue(true)
  mockRunRaceResultsSync.mockResolvedValue({
    success: true,
    skipped: true,
    dryRun: false,
    racesChecked: 0,
    racesCompleted: 0,
    racesExhausted: 0,
    subsessionsFetched: 0,
    resultsMatched: 0,
    resultsCreated: 0,
    resultsUpdated: 0,
    errorsCount: 0,
    durationMs: 10,
    matches: [],
  })
  await truncateAll(testPrisma)
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

describe('mergeCustomEventIntoSyncedEvent PostgreSQL integration (#285)', () => {
  it('merges many-to-one races with overlapping userId and manualDriverId registrations, preserves team/notes, merges Event Discord threads, and cleans up only truly orphaned negative CarClasses', async () => {
    const [alice, bob, charlie] = await Promise.all([
      testPrisma.user.create({
        data: { email: 'alice@example.com', name: 'Alice', role: UserRole.USER },
      }),
      testPrisma.user.create({
        data: { email: 'bob@example.com', name: 'Bob', role: UserRole.USER },
      }),
      testPrisma.user.create({
        data: { email: 'charlie@example.com', name: 'Charlie', role: UserRole.USER },
      }),
    ])

    const manualDriver = await testPrisma.manualDriver.create({
      data: { name: 'Manual Mike', image: '/default.png', irating: 2100 },
    })

    const [teamAlpha, teamBeta, teamGamma] = await Promise.all([
      testPrisma.team.create({ data: { name: 'Team Alpha', iracingTeamId: -1001 } }),
      testPrisma.team.create({ data: { name: 'Team Beta', iracingTeamId: -1002 } }),
      testPrisma.team.create({ data: { name: 'Team Gamma', iracingTeamId: -1003 } }),
    ])

    // Car classes:
    // - orphanCustomClass (externalId: -1): only on sourceEvent -> MUST be deleted
    // - sharedCustomClass (externalId: -2): on sourceEvent AND anotherManualEvent -> MUST be preserved
    // - syncedGt3 (externalId: 100): synced class -> MUST be preserved
    // - syncedGtp (externalId: 200): synced class -> MUST be preserved
    const [orphanCustomClass, sharedCustomClass, syncedGt3, syncedGtp] = await Promise.all([
      testPrisma.carClass.create({
        data: { externalId: -1, name: 'Custom GT3', shortName: 'GT3' },
      }),
      testPrisma.carClass.create({
        data: { externalId: -2, name: 'Custom GTP', shortName: 'GTP' },
      }),
      testPrisma.carClass.create({
        data: { externalId: 100, name: 'GT3 Class', shortName: 'GT3' },
      }),
      testPrisma.carClass.create({
        data: { externalId: 200, name: 'IMSA GTP', shortName: 'GTP' },
      }),
    ])

    // Another manual event referencing sharedCustomClass so it is NOT orphaned
    await testPrisma.event.create({
      data: {
        name: 'Other Manual Event',
        track: 'Sebring',
        startTime: new Date('2026-08-01T12:00:00Z'),
        endTime: new Date('2026-08-02T12:00:00Z'),
        customCarClasses: [],
        carClasses: { connect: [{ id: sharedCustomClass.id }] },
      },
    })

    // Source manual event with 2 timeslots mapping many-to-one into targetRace1
    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Manual Daytona Placeholder',
        track: 'Daytona',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T14:00:00Z'),
        customCarClasses: ['GT3', 'GTP'],
        discordTeamsThreadId: 'src-event-thread-1',
        carClasses: {
          connect: [{ id: orphanCustomClass.id }, { id: sharedCustomClass.id }],
        },
        races: {
          create: [
            {
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-12T12:00:00Z'),
              teamsAssigned: true,
              maxDriversPerTeam: 4,
              teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
            },
            {
              startTime: new Date('2026-07-11T13:00:00Z'),
              endTime: new Date('2026-07-12T13:00:00Z'),
              teamsAssigned: false,
            },
          ],
        },
      },
      include: { races: { orderBy: { startTime: 'asc' } } },
    })

    const [srcRace1, srcRace2] = sourceEvent.races

    // Target synced event with 2 timeslots (tgtRace2 is untouched and has its own Discord thread)
    const targetEvent = await testPrisma.event.create({
      data: {
        externalId: 'iracing-daytona-24-2026',
        name: 'iRacing Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-13T00:00:00Z'),
        customCarClasses: [],
        discordTeamsThreadId: null,
        carClasses: {
          connect: [{ id: syncedGt3.id }, { id: syncedGtp.id }],
        },
        races: {
          create: [
            {
              externalId: 'ir-race-1',
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-12T12:00:00Z'),
              teamsAssigned: false,
            },
            {
              externalId: 'ir-race-2',
              startTime: new Date('2026-07-12T00:00:00Z'),
              endTime: new Date('2026-07-13T00:00:00Z'),
              teamsAssigned: true,
            },
          ],
        },
      },
      include: { races: { orderBy: { startTime: 'asc' } } },
    })

    const [tgtRace1, tgtRace2] = targetEvent.races

    // Attach race-scoped discordTeamThreads to both source and target
    await testPrisma.event.update({
      where: { id: sourceEvent.id },
      data: {
        discordTeamThreads: {
          [srcRace1.id]: {
            [teamAlpha.id]: 'src-alpha-thread',
            [teamBeta.id]: 'src-beta-thread',
          },
          [srcRace2.id]: {
            [teamGamma.id]: 'src-gamma-thread',
          },
        },
      },
    })

    await testPrisma.event.update({
      where: { id: targetEvent.id },
      data: {
        discordTeamThreads: {
          [tgtRace1.id]: {
            [teamAlpha.id]: 'tgt-alpha-thread', // target must win on collision!
          },
          [tgtRace2.id]: {
            [teamBeta.id]: 'tgt-untouched-race2-thread', // untouched race must be preserved!
          },
        },
      },
    })

    // Seed registrations:
    // 1. Alice already registered on tgtRace1 (no team, syncedGtp, note "Target Alice")
    //    AND on srcRace1 (teamAlpha, orphanCustomClass -> syncedGt3, note "Source Alice")
    //    -> Conflict (source-target): Alice inherits teamAlpha, switches carClassId to syncedGt3 (since team came from source), merges notes!
    const tgtAliceReg = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: tgtRace1.id,
        carClassId: syncedGtp.id,
        teamId: null,
        notes: 'Target Alice',
      },
    })
    const srcAliceReg = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: srcRace1.id,
        carClassId: orphanCustomClass.id,
        teamId: teamAlpha.id,
        notes: 'Source Alice',
      },
    })

    // 2. Bob registered on BOTH srcRace1 (teamBeta, note "Bob Slot 1") AND srcRace2 (teamGamma, note "Bob Slot 2")
    //    -> Many-to-one source-source conflict: srcRace1 moves first, srcRace2 merges into it cleanly without violating @@unique([userId, raceId])!
    const srcBobReg1 = await testPrisma.registration.create({
      data: {
        userId: bob.id,
        raceId: srcRace1.id,
        carClassId: orphanCustomClass.id,
        teamId: teamBeta.id,
        notes: 'Bob Slot 1',
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: bob.id,
        raceId: srcRace2.id,
        carClassId: sharedCustomClass.id,
        teamId: teamGamma.id,
        notes: 'Bob Slot 2',
      },
    })

    // 3. Charlie only on srcRace2 (no conflict)
    const srcCharlieReg = await testPrisma.registration.create({
      data: {
        userId: charlie.id,
        raceId: srcRace2.id,
        carClassId: sharedCustomClass.id,
        teamId: teamGamma.id,
        notes: 'Charlie note',
      },
    })

    // 4. ManualDriver on BOTH srcRace1 AND srcRace2 -> tests @@unique([manualDriverId, raceId]) deduplication!
    const srcManualReg1 = await testPrisma.registration.create({
      data: {
        manualDriverId: manualDriver.id,
        raceId: srcRace1.id,
        carClassId: orphanCustomClass.id,
        teamId: null,
        notes: 'Manual 1',
      },
    })
    await testPrisma.registration.create({
      data: {
        manualDriverId: manualDriver.id,
        raceId: srcRace2.id,
        carClassId: sharedCustomClass.id,
        teamId: teamGamma.id,
        notes: 'Manual 2',
      },
    })

    // Seed discordTeamsSnapshot on srcRace1 to verify key + carClass remapping
    await testPrisma.race.update({
      where: { id: srcRace1.id },
      data: {
        discordTeamsSnapshot: {
          [srcAliceReg.id]: {
            teamId: teamAlpha.id,
            driverName: 'Alice',
            carClassId: orphanCustomClass.id,
            carClassName: 'GT3',
          },
          [srcBobReg1.id]: {
            teamId: teamBeta.id,
            driverName: 'Bob',
            carClassId: orphanCustomClass.id,
            carClassName: 'GT3',
          },
        },
      },
    })

    // Verify getMergeTargetEvents finds our target event
    const targetsResult = await getMergeTargetEvents(sourceEvent.id, { includePast: true })
    expect(targetsResult.success).toBe(true)
    if (targetsResult.success) {
      expect(targetsResult.targets.map((t) => t.id)).toContain(targetEvent.id)
    }

    // Execute the merge!
    const mergeResult = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      raceMapping: {
        [srcRace1.id]: tgtRace1.id,
        [srcRace2.id]: tgtRace1.id,
      },
      carClassMapping: {
        [orphanCustomClass.id]: syncedGt3.id,
        [sharedCustomClass.id]: syncedGtp.id,
      },
    })

    expect(mergeResult).toEqual({
      success: true,
      targetEventId: targetEvent.id,
      targetEventName: 'iRacing Daytona 24',
      movedRegistrations: 3, // Bob (srcRace1), Charlie (srcRace2), Manual Mike (srcRace1)
      deduplicatedRegistrations: 3, // Alice (srcRace1 -> tgtAliceReg), Bob (srcRace2 -> srcBobReg1), Manual Mike (srcRace2 -> srcManualReg1)
      deletedOrphanClasses: 1, // orphanCustomClass deleted, sharedCustomClass preserved
      discordRefreshed: true,
      sportingRulesetChange: {
        status: 'both-unknown',
        sourceRuleset: null,
        targetRuleset: null,
        effectiveRuleset: null,
        shouldUpdateTarget: false,
        sourceLabel: 'Unknown',
        targetLabel: 'Unknown',
        effectiveLabel: 'Unknown',
        summary: 'Unknown on both events (stays Unknown)',
      },
    })

    // Source event and its races must be deleted
    expect(await testPrisma.event.findUnique({ where: { id: sourceEvent.id } })).toBeNull()
    expect(await testPrisma.race.findMany({ where: { eventId: sourceEvent.id } })).toHaveLength(0)

    // Verify registrations on tgtRace1
    const mergedRegs = await testPrisma.registration.findMany({
      where: { raceId: tgtRace1.id },
    })
    expect(mergedRegs).toHaveLength(4) // Alice, Bob, Charlie, Manual Mike

    const aliceFinal = mergedRegs.find((r) => r.userId === alice.id)!
    expect(aliceFinal.id).toBe(tgtAliceReg.id)
    expect(aliceFinal.teamId).toBe(teamAlpha.id)
    expect(aliceFinal.carClassId).toBe(syncedGt3.id) // Adopted source's mapped class because team came from source
    expect(aliceFinal.notes).toBe('Target Alice\nSource Alice')

    const bobFinal = mergedRegs.find((r) => r.userId === bob.id)!
    expect(bobFinal.id).toBe(srcBobReg1.id)
    expect(bobFinal.teamId).toBe(teamBeta.id) // Earlier srcRace1 team kept
    expect(bobFinal.carClassId).toBe(syncedGt3.id)
    expect(bobFinal.notes).toBe('Bob Slot 1\nBob Slot 2')

    const charlieFinal = mergedRegs.find((r) => r.userId === charlie.id)!
    expect(charlieFinal.id).toBe(srcCharlieReg.id)
    expect(charlieFinal.teamId).toBe(teamGamma.id)
    expect(charlieFinal.carClassId).toBe(syncedGtp.id)

    const manualFinal = mergedRegs.find((r) => r.manualDriverId === manualDriver.id)!
    expect(manualFinal.id).toBe(srcManualReg1.id)
    expect(manualFinal.teamId).toBe(teamGamma.id) // Inherited team from srcRace2 since srcRace1 had null teamId
    expect(manualFinal.carClassId).toBe(syncedGtp.id) // Adopted mapped class from srcRace2 alongside team
    expect(manualFinal.notes).toBe('Manual 1\nManual 2')

    // Verify Race-level carry-over and remapped snapshot
    const updatedTgtRace1 = await testPrisma.race.findUniqueOrThrow({ where: { id: tgtRace1.id } })
    expect(updatedTgtRace1.teamsAssigned).toBe(true)
    expect(updatedTgtRace1.maxDriversPerTeam).toBe(4)
    expect(updatedTgtRace1.discordTeamsSnapshot).toEqual({
      [tgtAliceReg.id]: {
        teamId: teamAlpha.id,
        driverName: 'Alice',
        carClassId: syncedGt3.id,
        carClassName: 'GT3',
      },
      [srcBobReg1.id]: {
        teamId: teamBeta.id,
        driverName: 'Bob',
        carClassId: syncedGt3.id,
        carClassName: 'GT3',
      },
    })

    // Verify Event-level Discord threads carry-over and raceId remapping
    const updatedTargetEvent = await testPrisma.event.findUniqueOrThrow({
      where: { id: targetEvent.id },
    })
    expect(updatedTargetEvent.discordTeamsThreadId).toBe('src-event-thread-1')
    expect(updatedTargetEvent.discordTeamThreads).toEqual({
      [tgtRace1.id]: {
        [teamAlpha.id]: 'src-alpha-thread', // manual event thread wins by default on collision
        [teamBeta.id]: 'src-beta-thread',
        [teamGamma.id]: 'src-gamma-thread',
      },
      [tgtRace2.id]: {
        [teamBeta.id]: 'tgt-untouched-race2-thread', // untouched target race preserved
      },
    })

    // Verify orphan custom class cleanup
    expect(await testPrisma.carClass.findUnique({ where: { id: orphanCustomClass.id } })).toBeNull()
    expect(
      await testPrisma.carClass.findUnique({ where: { id: sharedCustomClass.id } })
    ).not.toBeNull()
    expect(await testPrisma.carClass.findUnique({ where: { id: syncedGt3.id } })).not.toBeNull()
    expect(await testPrisma.carClass.findUnique({ where: { id: syncedGtp.id } })).not.toBeNull()

    expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledWith(
      targetEvent.id,
      'Admin Tester',
      {
        sourceEventName: 'Manual Daytona Placeholder',
        droppedThreads: [
          {
            kind: 'team',
            droppedThreadId: 'tgt-alpha-thread',
            keptThreadId: 'src-alpha-thread',
            raceId: tgtRace1.id,
            teamId: teamAlpha.id,
          },
        ],
      }
    )
  })

  it('persists explicitly selected synced event and team Discord threads and reports dropped manual threads', async () => {
    const teamAlpha = await testPrisma.team.create({
      data: { name: 'Team Alpha Sync Choice', iracingTeamId: -2001 },
    })
    const customClass = await testPrisma.carClass.create({
      data: { externalId: -20, name: 'Custom GT3', shortName: 'GT3' },
    })
    const syncedClass = await testPrisma.carClass.create({
      data: { externalId: 600, name: 'Synced GT3', shortName: 'GT3' },
    })

    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Manual Sebring',
        track: 'Sebring',
        startTime: new Date('2026-08-11T12:00:00Z'),
        endTime: new Date('2026-08-12T00:00:00Z'),
        customCarClasses: ['GT3'],
        discordTeamsThreadId: 'src-sebring-evt-thread',
        carClasses: { connect: [{ id: customClass.id }] },
        races: {
          create: [
            {
              startTime: new Date('2026-08-11T12:00:00Z'),
              endTime: new Date('2026-08-12T00:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const targetEvent = await testPrisma.event.create({
      data: {
        externalId: 'ir-sebring-2026',
        name: 'iRacing Sebring 12',
        track: 'Sebring',
        startTime: new Date('2026-08-11T12:00:00Z'),
        endTime: new Date('2026-08-12T00:00:00Z'),
        customCarClasses: [],
        discordTeamsThreadId: 'tgt-sebring-evt-thread',
        carClasses: { connect: [{ id: syncedClass.id }] },
        races: {
          create: [
            {
              externalId: 'ir-sebring-r1',
              startTime: new Date('2026-08-11T12:00:00Z'),
              endTime: new Date('2026-08-12T00:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const srcRace = sourceEvent.races[0]
    const tgtRace = targetEvent.races[0]

    await testPrisma.event.update({
      where: { id: sourceEvent.id },
      data: { discordTeamThreads: { [srcRace.id]: { [teamAlpha.id]: 'src-sebring-alpha' } } },
    })
    await testPrisma.event.update({
      where: { id: targetEvent.id },
      data: { discordTeamThreads: { [tgtRace.id]: { [teamAlpha.id]: 'tgt-sebring-alpha' } } },
    })

    const mergeResult = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      raceMapping: { [srcRace.id]: tgtRace.id },
      carClassMapping: { [customClass.id]: syncedClass.id },
      keptEventThreadId: 'tgt-sebring-evt-thread',
      keptTeamThreadIds: { [`${tgtRace.id}:${teamAlpha.id}`]: 'tgt-sebring-alpha' },
    })

    expect(mergeResult.success).toBe(true)

    const updatedTarget = await testPrisma.event.findUniqueOrThrow({
      where: { id: targetEvent.id },
    })
    expect(updatedTarget.discordTeamsThreadId).toBe('tgt-sebring-evt-thread')
    expect(updatedTarget.discordTeamThreads).toEqual({
      [tgtRace.id]: { [teamAlpha.id]: 'tgt-sebring-alpha' },
    })

    expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledWith(
      targetEvent.id,
      'Admin Tester',
      {
        sourceEventName: 'Manual Sebring',
        droppedThreads: [
          {
            kind: 'event',
            droppedThreadId: 'src-sebring-evt-thread',
            keptThreadId: 'tgt-sebring-evt-thread',
          },
          {
            kind: 'team',
            droppedThreadId: 'src-sebring-alpha',
            keptThreadId: 'tgt-sebring-alpha',
            raceId: tgtRace.id,
            teamId: teamAlpha.id,
          },
        ],
      }
    )
  })

  it('rolls back atomically on invariant failure leaving source event, registrations, and custom classes untouched', async () => {
    const user = await testPrisma.user.create({
      data: { email: 'rollback@example.com', name: 'Rollback Driver', role: UserRole.USER },
    })
    const customClass = await testPrisma.carClass.create({
      data: { externalId: -10, name: 'Custom Rollback', shortName: 'CRB' },
    })
    const syncedClass = await testPrisma.carClass.create({
      data: { externalId: 500, name: 'GT3', shortName: 'GT3' },
    })

    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Manual Event',
        track: 'Monza',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-11T18:00:00Z'),
        customCarClasses: ['CRB'],
        carClasses: { connect: [{ id: customClass.id }] },
        races: {
          create: [
            {
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-11T18:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const targetEvent = await testPrisma.event.create({
      data: {
        externalId: 'sync-monza',
        name: 'Synced Monza',
        track: 'Monza',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-11T18:00:00Z'),
        customCarClasses: [],
        carClasses: { connect: [{ id: syncedClass.id }] },
        races: {
          create: [
            {
              externalId: 'sync-monza-r1',
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-11T18:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const reg = await testPrisma.registration.create({
      data: {
        userId: user.id,
        raceId: sourceEvent.races[0].id,
        carClassId: customClass.id,
      },
    })

    // Missing carClassMapping entry should fail inside transaction and roll back completely
    const result = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      raceMapping: { [sourceEvent.races[0].id]: targetEvent.races[0].id },
      carClassMapping: {},
    })

    expect(result.success).toBe(false)
    expect(await testPrisma.event.findUnique({ where: { id: sourceEvent.id } })).not.toBeNull()
    expect(await testPrisma.carClass.findUnique({ where: { id: customClass.id } })).not.toBeNull()
    const untouchedReg = await testPrisma.registration.findUniqueOrThrow({ where: { id: reg.id } })
    expect(untouchedReg.raceId).toBe(sourceEvent.races[0].id)
    expect(untouchedReg.carClassId).toBe(customClass.id)
    expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()
  })

  it('migrates populated and empty RaceTeam slots, re-links Registration.raceTeamId to target RaceTeams, carries chosen discordThreadId, and cleans up source custom CarClass (#118)', async () => {
    const alice = await testPrisma.user.create({
      data: { email: 'rt-alice@example.com', name: 'Alice', role: UserRole.USER },
    })
    const [teamAlpha, teamBeta] = await Promise.all([
      testPrisma.team.create({ data: { name: 'Merge Team Alpha', iracingTeamId: -4001 } }),
      testPrisma.team.create({ data: { name: 'Merge Team Beta', iracingTeamId: -4002 } }),
    ])
    const [customGt3, syncedGt3] = await Promise.all([
      testPrisma.carClass.create({
        data: { externalId: -401, name: 'Custom GT3', shortName: 'GT3' },
      }),
      testPrisma.carClass.create({
        data: { externalId: 401, name: 'Synced GT3', shortName: 'GT3' },
      }),
    ])

    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Manual RaceTeam Event',
        track: 'Spa',
        startTime: new Date('2026-09-01T12:00:00Z'),
        endTime: new Date('2026-09-01T18:00:00Z'),
        customCarClasses: ['GT3'],
        carClasses: { connect: [{ id: customGt3.id }] },
        races: {
          create: [
            {
              startTime: new Date('2026-09-01T12:00:00Z'),
              endTime: new Date('2026-09-01T18:00:00Z'),
              teamsAssigned: true,
            },
          ],
        },
      },
      include: { races: true },
    })

    const targetEvent = await testPrisma.event.create({
      data: {
        externalId: 'sync-spa-rt',
        name: 'Synced Spa',
        track: 'Spa-Francorchamps',
        startTime: new Date('2026-09-01T12:00:00Z'),
        endTime: new Date('2026-09-01T18:00:00Z'),
        customCarClasses: [],
        carClasses: { connect: [{ id: syncedGt3.id }] },
        races: {
          create: [
            {
              externalId: 'sync-spa-rt-r1',
              startTime: new Date('2026-09-01T12:00:00Z'),
              endTime: new Date('2026-09-01T18:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const srcRace = sourceEvent.races[0]
    const tgtRace = targetEvent.races[0]

    // Populated RaceTeam on source + empty pre-allocated RaceTeam on source
    const srcAlphaRt = await testPrisma.raceTeam.create({
      data: {
        raceId: srcRace.id,
        teamId: teamAlpha.id,
        carClassId: customGt3.id,
        discordThreadId: 'src-canonical-alpha-thread',
        iracePlanUrl: 'https://app.iraceplan.com/plan/spa-alpha',
      },
    })
    await testPrisma.raceTeam.create({
      data: {
        raceId: srcRace.id,
        teamId: teamBeta.id,
        carClassId: customGt3.id,
        discordThreadId: null,
      },
    })
    const aliceReg = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: srcRace.id,
        carClassId: customGt3.id,
        teamId: teamAlpha.id,
        raceTeamId: srcAlphaRt.id,
      },
    })

    const result = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      raceMapping: { [srcRace.id]: tgtRace.id },
      carClassMapping: { [customGt3.id]: syncedGt3.id },
    })

    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.deletedOrphanClasses).toBe(1)

    // Both RaceTeam slots exist on targetRace with mapped syncedGt3 class, migrated discordThreadId, and preserved iracePlanUrl
    const targetRaceTeams = await testPrisma.raceTeam.findMany({
      where: { raceId: tgtRace.id },
      orderBy: { teamId: 'asc' },
    })
    expect(targetRaceTeams).toHaveLength(2)

    const tgtAlphaRt = targetRaceTeams.find((rt) => rt.teamId === teamAlpha.id)!
    const tgtBetaRt = targetRaceTeams.find((rt) => rt.teamId === teamBeta.id)!
    expect(tgtAlphaRt.carClassId).toBe(syncedGt3.id)
    expect(tgtAlphaRt.discordThreadId).toBe('src-canonical-alpha-thread')
    expect(tgtAlphaRt.iracePlanUrl).toBe('https://app.iraceplan.com/plan/spa-alpha')
    expect(tgtBetaRt.carClassId).toBe(syncedGt3.id)
    expect(tgtBetaRt.iracePlanUrl).toBeNull()

    // Alice's moved registration points to the TARGET RaceTeam (NOT null after sourceEvent cascade delete!)
    const movedAlice = await testPrisma.registration.findUniqueOrThrow({
      where: { id: aliceReg.id },
    })
    expect(movedAlice.raceId).toBe(tgtRace.id)
    expect(movedAlice.carClassId).toBe(syncedGt3.id)
    expect(movedAlice.teamId).toBe(teamAlpha.id)
    expect(movedAlice.raceTeamId).toBe(tgtAlphaRt.id)

    // Orphan custom negative CarClass was deleted cleanly
    expect(await testPrisma.carClass.findUnique({ where: { id: customGt3.id } })).toBeNull()
  })

  it('re-parents RaceResult rows from sourceEvent and source races onto targetEvent and mapped targetRace without SetNull detachment, and triggers BACKFILL results sync for past synced events (#405)', async () => {
    const alice = await testPrisma.user.create({
      data: {
        email: 'results-alice@example.com',
        name: 'Alice Results',
        role: UserRole.USER,
        iracingCustomerId: 551001,
      },
    })
    const [teamAlpha, teamBeta] = await Promise.all([
      testPrisma.team.create({ data: { name: 'Results Team Alpha', iracingTeamId: -5001 } }),
      testPrisma.team.create({ data: { name: 'Results Team Beta', iracingTeamId: -5002 } }),
    ])
    const [customGt3, syncedGt3] = await Promise.all([
      testPrisma.carClass.create({
        data: { externalId: -501, name: 'Custom GT3 Results', shortName: 'GT3' },
      }),
      testPrisma.carClass.create({
        data: { externalId: 501, name: 'Synced GT3 Results', shortName: 'GT3' },
      }),
    ])

    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Manual Sebring 12h',
        track: 'Sebring',
        startTime: new Date('2025-03-15T12:00:00Z'),
        endTime: new Date('2025-03-16T00:00:00Z'),
        customCarClasses: ['GT3'],
        carClasses: { connect: [{ id: customGt3.id }] },
        races: {
          create: [
            {
              startTime: new Date('2025-03-15T12:00:00Z'),
              endTime: new Date('2025-03-16T00:00:00Z'),
            },
            {
              startTime: new Date('2025-03-15T13:00:00Z'),
              endTime: new Date('2025-03-16T01:00:00Z'),
            },
          ],
        },
      },
      include: { races: { orderBy: { startTime: 'asc' } } },
    })

    const targetEvent = await testPrisma.event.create({
      data: {
        externalId: 'sync-sebring-2025',
        seriesId: 444,
        seasonId: 5100,
        name: 'iRacing Sebring 12 Hours',
        track: 'Sebring International Raceway',
        startTime: new Date('2025-03-15T12:00:00Z'),
        endTime: new Date('2025-03-16T00:00:00Z'),
        customCarClasses: [],
        carClasses: { connect: [{ id: syncedGt3.id }] },
        races: {
          create: [
            {
              externalId: 'sync-sebring-2025-r1',
              startTime: new Date('2025-03-15T12:00:00Z'),
              endTime: new Date('2025-03-16T00:00:00Z'),
            },
          ],
        },
      },
      include: { races: true },
    })

    const [srcRace1, srcRace2] = sourceEvent.races
    const tgtRace = targetEvent.races[0]

    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: srcRace1.id,
        carClassId: customGt3.id,
        teamId: teamAlpha.id,
      },
    })

    // 1. Race-linked result on srcRace1 + sourceEvent (with driver child row)
    const raceLinkedResult = await testPrisma.raceResult.create({
      data: {
        subsessionId: 91000001,
        iracingTeamId: teamAlpha.iracingTeamId,
        eventId: sourceEvent.id,
        raceId: srcRace1.id,
        teamId: teamAlpha.id,
        carClassId: syncedGt3.id,
        eventName: 'Custom Imported Sebring 12h',
        seriesName: 'iRacing Special Events',
        trackName: 'Sebring International Raceway',
        carClassName: 'GT3',
        teamName: 'Results Team Alpha',
        startTime: new Date('2025-03-15T12:00:00Z'),
        raceDurationMins: 720,
        finishPosition: 3,
        finishPositionInClass: 2,
        carsInClass: 25,
        carsOverall: 50,
        strengthOfField: 2500,
        lapsComplete: 350,
        incidents: 14,
        source: RaceResultSource.ADMIN_IMPORT,
        drivers: {
          create: [
            {
              custId: 551001,
              userId: alice.id,
              displayName: 'Alice Results',
              lapsComplete: 180,
              incidents: 6,
            },
          ],
        },
      },
    })

    // 2. Event-only result on sourceEvent (raceId: null)
    const eventOnlyResult = await testPrisma.raceResult.create({
      data: {
        subsessionId: 91000002,
        iracingTeamId: teamBeta.iracingTeamId,
        eventId: sourceEvent.id,
        raceId: null,
        teamId: teamBeta.id,
        carClassId: syncedGt3.id,
        eventName: 'Manual Sebring 12h',
        seriesName: 'iRacing Special Events',
        trackName: 'Sebring International Raceway',
        carClassName: 'GT3',
        teamName: 'Results Team Beta',
        startTime: new Date('2025-03-15T12:00:00Z'),
        raceDurationMins: 720,
        finishPosition: 8,
        finishPositionInClass: 5,
        carsInClass: 25,
        carsOverall: 50,
        strengthOfField: 2100,
        lapsComplete: 344,
        incidents: 22,
        source: RaceResultSource.ADMIN_IMPORT,
      },
    })

    // 3. Race-only result referencing srcRace2 with eventId: null
    const raceOnlyResult = await testPrisma.raceResult.create({
      data: {
        subsessionId: 91000003,
        iracingTeamId: teamBeta.iracingTeamId,
        eventId: null,
        raceId: srcRace2.id,
        teamId: teamBeta.id,
        carClassId: syncedGt3.id,
        eventName: 'Sebring Split 2',
        seriesName: 'iRacing Special Events',
        trackName: 'Sebring International Raceway',
        carClassName: 'GT3',
        teamName: 'Results Team Beta',
        startTime: new Date('2025-03-15T13:00:00Z'),
        raceDurationMins: 720,
        finishPosition: 10,
        finishPositionInClass: 7,
        carsInClass: 25,
        carsOverall: 50,
        strengthOfField: 2050,
        lapsComplete: 340,
        incidents: 18,
        source: RaceResultSource.ADMIN_IMPORT,
      },
    })

    const result = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      raceMapping: {
        [srcRace1.id]: tgtRace.id,
        [srcRace2.id]: tgtRace.id,
      },
      carClassMapping: {
        [customGt3.id]: syncedGt3.id,
      },
    })

    expect(result).toMatchObject({
      success: true,
      targetEventId: targetEvent.id,
      reparentedResults: 3,
    })

    // Source event and races are deleted
    expect(await testPrisma.event.findUnique({ where: { id: sourceEvent.id } })).toBeNull()

    // All three RaceResult rows survived and were re-parented (NOT detached by onDelete: SetNull)
    const persistedRaceLinked = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: raceLinkedResult.id },
      include: { drivers: true },
    })
    expect(persistedRaceLinked.eventId).toBe(targetEvent.id)
    expect(persistedRaceLinked.raceId).toBe(tgtRace.id)
    expect(persistedRaceLinked.eventName).toBe('Custom Imported Sebring 12h')
    expect(persistedRaceLinked.drivers).toHaveLength(1)
    expect(persistedRaceLinked.drivers[0].userId).toBe(alice.id)

    const persistedEventOnly = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: eventOnlyResult.id },
    })
    expect(persistedEventOnly.eventId).toBe(targetEvent.id)
    expect(persistedEventOnly.raceId).toBeNull()

    const persistedRaceOnly = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: raceOnlyResult.id },
    })
    expect(persistedRaceOnly.eventId).toBe(targetEvent.id)
    expect(persistedRaceOnly.raceId).toBe(tgtRace.id)

    // Post-merge BACKFILL results sync was triggered for the past synced target event
    expect(mockRunRaceResultsSync).toHaveBeenCalledTimes(1)
    expect(mockRunRaceResultsSync).toHaveBeenCalledWith({
      eventId: targetEvent.id,
      source: RaceResultSource.BACKFILL,
      lookbackHours: null,
      includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED],
      skipRevalidate: true,
    })

    expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
  })

  it('filters getMergeTargetEvents to ±3 days overlap around source event by default and returns >50 targets sorted by proximity when showAll is true (#410)', async () => {
    const sourceEvent = await testPrisma.event.create({
      data: {
        name: 'Historical Manual Event',
        track: 'Daytona',
        startTime: new Date('2025-07-11T12:00:00.000Z'),
        endTime: new Date('2025-07-12T12:00:00.000Z'),
        customCarClasses: [],
      },
    })

    const createdTargets = [
      // Exact lower boundary: ends at sourceStart - 3d -> INCLUDED
      {
        id: 'sync_lower_inclusive',
        externalId: 'ir-lower-inc',
        name: 'Lower Boundary Inclusive',
        track: 'Daytona',
        startTime: new Date('2025-07-07T12:00:00.000Z'),
        endTime: new Date('2025-07-08T12:00:00.000Z'),
      },
      // 1ms before lower boundary -> EXCLUDED by default
      {
        id: 'sync_lower_exclusive',
        externalId: 'ir-lower-exc',
        name: 'Lower Boundary Exclusive',
        track: 'Daytona',
        startTime: new Date('2025-07-07T12:00:00.000Z'),
        endTime: new Date('2025-07-08T11:59:59.999Z'),
      },
      // Exact upper boundary: starts at sourceEnd + 3d -> INCLUDED
      {
        id: 'sync_upper_inclusive',
        externalId: 'ir-upper-inc',
        name: 'Upper Boundary Inclusive',
        track: 'Daytona',
        startTime: new Date('2025-07-15T12:00:00.000Z'),
        endTime: new Date('2025-07-16T12:00:00.000Z'),
      },
      // 1ms after upper boundary -> EXCLUDED by default
      {
        id: 'sync_upper_exclusive',
        externalId: 'ir-upper-exc',
        name: 'Upper Boundary Exclusive',
        track: 'Daytona',
        startTime: new Date('2025-07-15T12:00:00.001Z'),
        endTime: new Date('2025-07-16T12:00:00.000Z'),
      },
      // Multi-day event spanning across the entire ±3 day window -> INCLUDED
      {
        id: 'sync_spanning',
        externalId: 'ir-spanning',
        name: 'Weeklong Festival',
        track: 'Daytona',
        startTime: new Date('2025-07-05T00:00:00.000Z'),
        endTime: new Date('2025-07-20T00:00:00.000Z'),
      },
      // Closest exact match -> INCLUDED and sorted first
      {
        id: 'sync_closest',
        externalId: 'ir-closest',
        name: 'Exact Match Daytona',
        track: 'Daytona',
        startTime: new Date('2025-07-11T13:00:00.000Z'),
        endTime: new Date('2025-07-12T13:00:00.000Z'),
      },
      // 52 newer unrelated synced events to prove showAll > 50 cap
      ...Array.from({ length: 52 }, (_, idx) => ({
        id: `sync_newer_${idx}`,
        externalId: `ir-newer-${idx}`,
        name: `Newer Event ${idx}`,
        track: 'Spa',
        startTime: new Date(Date.UTC(2026, 0, 1 + idx)),
        endTime: new Date(Date.UTC(2026, 0, 2 + idx)),
      })),
    ]

    await testPrisma.event.createMany({ data: createdTargets })

    // Default (!showAll): historical ±3 day overlap works regardless of current date
    const defaultResult = await getMergeTargetEvents(sourceEvent.id)
    expect(defaultResult.success).toBe(true)
    if (!defaultResult.success) return
    expect(defaultResult.targets.map((t) => t.id)).toEqual([
      'sync_closest',
      'sync_lower_inclusive',
      'sync_upper_inclusive',
      'sync_spanning',
    ])

    // showAll: true returns all 58 synced events (>50), sorted closest to sourceEvent.startTime first
    const showAllResult = await getMergeTargetEvents(sourceEvent.id, { showAll: true })
    expect(showAllResult.success).toBe(true)
    if (!showAllResult.success) return
    expect(showAllResult.targets).toHaveLength(58)
    expect(showAllResult.targets[0].id).toBe('sync_closest')

    // Backwards compatibility with { includePast: true }
    const legacyResult = await getMergeTargetEvents(sourceEvent.id, { includePast: true })
    expect(legacyResult.success).toBe(true)
    if (!legacyResult.success) return
    expect(legacyResult.targets).toHaveLength(58)
  })

  it('filters Milestone 1.9 seeded manual merge event to ±3 day synced candidate by default and exposes out-of-window candidate via showAll (#410, #419)', async () => {
    await seedDatabase(testPrisma)

    const defaultResult = await getMergeTargetEvents(SEED_IDS.events.manualMergeSource)
    expect(defaultResult.success).toBe(true)
    if (!defaultResult.success) return

    expect(defaultResult.sourceEvent.races[0].registrations.map((r) => r.userId).sort()).toEqual(
      [SEED_IDS.users.bob, SEED_IDS.users.emma].sort()
    )
    expect(defaultResult.targets.map((t) => t.id)).toEqual([SEED_IDS.events.syncedMergeInWindow])

    const showAllResult = await getMergeTargetEvents(SEED_IDS.events.manualMergeSource, {
      showAll: true,
    })
    expect(showAllResult.success).toBe(true)
    if (!showAllResult.success) return

    expect(showAllResult.targets[0].id).toBe(SEED_IDS.events.syncedMergeInWindow)
    expect(showAllResult.targets.map((t) => t.id)).toContain(SEED_IDS.events.syncedMergeOutOfWindow)
    expect(defaultResult.sourceEvent.sportingRuleset).toBe('IMSA')
    expect(defaultResult.targets[0].sportingRuleset).toBe('NEC')
  })

  it('carries over manual sportingRuleset to a null synced target and preserves known synced sportingRuleset in PostgreSQL (#374)', async () => {
    const gt3 = await testPrisma.carClass.create({
      data: { externalId: 7701, name: 'GT3 Class', shortName: 'GT3' },
    })

    // Case 1: Target has null sportingRuleset, manual has 'IMSA' -> persists 'IMSA' onto target
    const manual1 = await testPrisma.event.create({
      data: {
        name: 'Manual Sebring',
        track: 'Sebring',
        startTime: new Date('2026-08-01T13:00:00Z'),
        endTime: new Date('2026-08-02T01:00:00Z'),
        externalId: null,
        sportingRuleset: 'IMSA',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            startTime: new Date('2026-08-01T13:00:00Z'),
            endTime: new Date('2026-08-02T01:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const syncedNullTarget = await testPrisma.event.create({
      data: {
        name: 'Synced Sebring (Legacy)',
        track: 'Sebring',
        startTime: new Date('2026-08-01T13:00:00Z'),
        endTime: new Date('2026-08-02T01:00:00Z'),
        externalId: 'ir-sebring-legacy-374',
        sportingRuleset: null,
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir-sebring-legacy-r1',
            startTime: new Date('2026-08-01T13:00:00Z'),
            endTime: new Date('2026-08-02T01:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const addedMerge = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: manual1.id,
      targetEventId: syncedNullTarget.id,
      raceMapping: { [manual1.races[0].id]: syncedNullTarget.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })
    expect(addedMerge).toMatchObject({
      success: true,
      sportingRulesetChange: expect.objectContaining({
        status: 'added',
        effectiveRuleset: 'IMSA',
        shouldUpdateTarget: true,
      }),
    })
    const updatedLegacyTarget = await testPrisma.event.findUniqueOrThrow({
      where: { id: syncedNullTarget.id },
    })
    expect(updatedLegacyTarget.sportingRuleset).toBe('IMSA')

    // Case 2: Target has 'NEC', manual has 'IMSA' + Discord thread -> target keeps 'NEC' in PostgreSQL
    const manual2 = await testPrisma.event.create({
      data: {
        name: 'Manual NEC',
        track: 'Nürburgring',
        startTime: new Date('2026-08-08T13:00:00Z'),
        endTime: new Date('2026-08-08T17:00:00Z'),
        externalId: null,
        sportingRuleset: 'IMSA',
        discordTeamsThreadId: 'manual-nec-thread',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            startTime: new Date('2026-08-08T13:00:00Z'),
            endTime: new Date('2026-08-08T17:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const syncedNecTarget = await testPrisma.event.create({
      data: {
        name: 'Official NEC',
        track: 'Nürburgring',
        startTime: new Date('2026-08-08T13:00:00Z'),
        endTime: new Date('2026-08-08T17:00:00Z'),
        externalId: 'ir-nec-official-374',
        sportingRuleset: 'NEC',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir-nec-official-r1',
            startTime: new Date('2026-08-08T13:00:00Z'),
            endTime: new Date('2026-08-08T17:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const changedMerge = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: manual2.id,
      targetEventId: syncedNecTarget.id,
      raceMapping: { [manual2.races[0].id]: syncedNecTarget.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })
    expect(changedMerge).toMatchObject({
      success: true,
      sportingRulesetChange: expect.objectContaining({
        status: 'changed',
        effectiveRuleset: 'NEC',
        shouldUpdateTarget: false,
      }),
    })
    const updatedNecTarget = await testPrisma.event.findUniqueOrThrow({
      where: { id: syncedNecTarget.id },
    })
    expect(updatedNecTarget.sportingRuleset).toBe('NEC')
    expect(updatedNecTarget.discordTeamsThreadId).toBe('manual-nec-thread')
  })

  it('carries over pin state and note to an unpinned synced target and preserves an already-pinned target in PostgreSQL (#521)', async () => {
    const gt3 = await testPrisma.carClass.create({
      data: { externalId: 7801, name: 'GT3 Class', shortName: 'GT3' },
    })

    const sourcePinnedAt1 = new Date('2026-07-01T10:00:00.000Z')
    const manualPinned1 = await testPrisma.event.create({
      data: {
        name: 'Manual Watkins Glen',
        track: 'Watkins Glen',
        startTime: new Date('2026-09-05T13:00:00Z'),
        endTime: new Date('2026-09-05T19:00:00Z'),
        externalId: null,
        pinnedAt: sourcePinnedAt1,
        pinNote: 'Signups close Aug 30 — need 2 GT3 drivers',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            startTime: new Date('2026-09-05T13:00:00Z'),
            endTime: new Date('2026-09-05T19:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const syncedUnpinnedTarget = await testPrisma.event.create({
      data: {
        name: 'Watkins Glen 6h',
        track: 'Watkins Glen International',
        startTime: new Date('2026-09-05T13:00:00Z'),
        endTime: new Date('2026-09-05T19:00:00Z'),
        externalId: 'ir-watkins-6h-521',
        pinnedAt: null,
        pinNote: null,
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir-watkins-6h-r1-521',
            startTime: new Date('2026-09-05T13:00:00Z'),
            endTime: new Date('2026-09-05T19:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const carryOverResult = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: manualPinned1.id,
      targetEventId: syncedUnpinnedTarget.id,
      raceMapping: { [manualPinned1.races[0].id]: syncedUnpinnedTarget.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })

    expect(carryOverResult).toMatchObject({ success: true })
    expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()

    const carriedTarget = await testPrisma.event.findUniqueOrThrow({
      where: { id: syncedUnpinnedTarget.id },
    })
    expect(carriedTarget.pinnedAt).toEqual(sourcePinnedAt1)
    expect(carriedTarget.pinNote).toBe('Signups close Aug 30 — need 2 GT3 drivers')

    // Case 2: Target is already pinned with its own note -> target pin & note are preserved untouched
    const sourcePinnedAt2 = new Date('2026-07-02T10:00:00.000Z')
    const targetPinnedAt2 = new Date('2026-07-06T16:30:00.000Z')
    const manualPinned2 = await testPrisma.event.create({
      data: {
        name: 'Manual Petit Le Mans',
        track: 'Road Atlanta',
        startTime: new Date('2026-10-10T13:00:00Z'),
        endTime: new Date('2026-10-10T23:00:00Z'),
        externalId: null,
        pinnedAt: sourcePinnedAt2,
        pinNote: 'Manual placeholder note',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            startTime: new Date('2026-10-10T13:00:00Z'),
            endTime: new Date('2026-10-10T23:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const syncedPinnedTarget = await testPrisma.event.create({
      data: {
        name: 'Petit Le Mans 10h',
        track: 'Michelin Raceway Road Atlanta',
        startTime: new Date('2026-10-10T13:00:00Z'),
        endTime: new Date('2026-10-10T23:00:00Z'),
        externalId: 'ir-petit-le-mans-521',
        pinnedAt: targetPinnedAt2,
        pinNote: 'Official target pin note',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir-petit-le-mans-r1-521',
            startTime: new Date('2026-10-10T13:00:00Z'),
            endTime: new Date('2026-10-10T23:00:00Z'),
          },
        },
      },
      include: { races: true },
    })

    const preserveResult = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: manualPinned2.id,
      targetEventId: syncedPinnedTarget.id,
      raceMapping: { [manualPinned2.races[0].id]: syncedPinnedTarget.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })

    expect(preserveResult).toMatchObject({ success: true })
    expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()

    const preservedTarget = await testPrisma.event.findUniqueOrThrow({
      where: { id: syncedPinnedTarget.id },
    })
    expect(preservedTarget.pinnedAt).toEqual(targetPinnedAt2)
    expect(preservedTarget.pinNote).toBe('Official target pin note')
  })

  it('lists and flags duplicate synced events via getSyncedEventsForDuplicateMerge and merges ir_573_6819_w0 into ir_573_6820_w0 when allowSyncedSource is true while preserving positive CarClasses', async () => {
    const gt3 = await testPrisma.carClass.upsert({
      where: { externalId: 101 },
      update: {},
      create: { externalId: 101, name: 'GT3 Class', shortName: 'GT3' },
    })
    const userAlice = await testPrisma.user.upsert({
      where: { email: 'alice-dup-merge@example.com' },
      update: {},
      create: {
        email: 'alice-dup-merge@example.com',
        name: 'Alice SyncMerge',
        role: UserRole.USER,
      },
    })
    const team = await testPrisma.team.create({
      data: {
        name: 'SRG Sync Merge Team',
        iracingTeamId: -331500,
        isManualPlaceholder: false,
      },
    })

    const futureStart = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000)
    const slotEnd = new Date(futureStart.getTime() + 4 * 60 * 60 * 1000)
    const pinnedAtOld = new Date(futureStart.getTime() - 48 * 60 * 60 * 1000)

    const staleEvent = await testPrisma.event.create({
      data: {
        name: '2026 THE Production Car Challenge',
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        seriesId: 573,
        seasonId: 6819,
        raceWeekNum: 1,
        startTime: futureStart,
        endTime: slotEnd,
        externalId: 'ir_573_6819_w0',
        pinnedAt: pinnedAtOld,
        pinNote: 'Older season note',
        discordTeamsThreadId: 'discord-old-evt-thread',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir_573_6819_w0_s0',
            startTime: futureStart,
            endTime: slotEnd,
            teamsAssigned: true,
            teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
          },
        },
      },
      include: { races: true },
    })

    const activeEvent = await testPrisma.event.create({
      data: {
        name: '2026 THE Production Car Challenge',
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        iracingTrackId: 400,
        seriesId: 573,
        seasonId: 6820,
        raceWeekNum: 1,
        startTime: futureStart,
        endTime: slotEnd,
        externalId: 'ir_573_6820_w0',
        carClasses: { connect: [{ id: gt3.id }] },
        races: {
          create: {
            externalId: 'ir_573_6820_w0_s0',
            startTime: futureStart,
            endTime: slotEnd,
          },
        },
      },
      include: { races: true },
    })

    const raceTeam = await testPrisma.raceTeam.create({
      data: {
        raceId: staleEvent.races[0].id,
        teamId: team.id,
        carClassId: gt3.id,
        discordThreadId: 'discord-old-team-thread',
        iracePlanUrl: 'https://iraceplan.com/plannings/6819',
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: userAlice.id,
        raceId: staleEvent.races[0].id,
        carClassId: gt3.id,
        teamId: team.id,
        raceTeamId: raceTeam.id,
        notes: 'Double stint',
      },
    })
    const staleResult = await testPrisma.raceResult.create({
      data: {
        subsessionId: 777001,
        iracingTeamId: -331500,
        eventId: staleEvent.id,
        raceId: staleEvent.races[0].id,
        teamId: team.id,
        carClassId: gt3.id,
        eventName: '2026 THE Production Car Challenge',
        seriesName: 'THE Production Car Challenge',
        trackName: 'Virginia International Raceway',
        carClassName: 'GT3 Class',
        teamName: 'SRG Sync Merge Team',
        source: RaceResultSource.ADMIN_IMPORT,
        finishPosition: 2,
        finishPositionInClass: 1,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        incidents: 4,
        lapsComplete: 90,
        splitCount: 1,
        startTime: futureStart,
      },
    })

    const listed = await getSyncedEventsForDuplicateMerge({ showAll: false })
    expect(listed.success).toBe(true)
    if (listed.success) {
      const flaggedIds = listed.events.filter((e) => e.isLikelyDuplicate).map((e) => e.id)
      expect(flaggedIds).toEqual([staleEvent.id, activeEvent.id])
    }

    const targetsRes = await getMergeTargetEvents(staleEvent.id, { allowSyncedSource: true })
    expect(targetsRes.success).toBe(true)
    if (targetsRes.success) {
      expect(targetsRes.sourceEvent.seasonId).toBe(6819)
      expect(targetsRes.targets.map((t) => t.id)).toContain(activeEvent.id)
      expect(targetsRes.targets[0].id).toBe(activeEvent.id)
    }

    // Without allowSyncedSource, synced source is blocked
    const blocked = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: staleEvent.id,
      targetEventId: activeEvent.id,
      raceMapping: { [staleEvent.races[0].id]: activeEvent.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })
    expect(blocked).toEqual({
      success: false,
      error: 'Source event must be a manual custom event.',
    })

    // With allowSyncedSource: true, everything consolidates cleanly onto activeEvent
    const merged = await mergeCustomEventIntoSyncedEvent({
      sourceEventId: staleEvent.id,
      targetEventId: activeEvent.id,
      allowSyncedSource: true,
      raceMapping: { [staleEvent.races[0].id]: activeEvent.races[0].id },
      carClassMapping: { [gt3.id]: gt3.id },
    })
    expect(merged).toMatchObject({
      success: true,
      targetEventId: activeEvent.id,
      movedRegistrations: 1,
      deletedOrphanClasses: 0,
      reparentedResults: 1,
    })

    expect(await testPrisma.event.findUnique({ where: { id: staleEvent.id } })).toBeNull()
    expect(await testPrisma.carClass.findUnique({ where: { id: gt3.id } })).not.toBeNull()
    expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledTimes(1)

    const surviving = await testPrisma.event.findUniqueOrThrow({
      where: { id: activeEvent.id },
      include: {
        races: {
          include: {
            registrations: true,
            raceTeams: true,
          },
        },
      },
    })
    expect(surviving.externalId).toBe('ir_573_6820_w0')
    expect(surviving.pinnedAt).toEqual(pinnedAtOld)
    expect(surviving.pinNote).toBe('Older season note')
    expect(surviving.discordTeamsThreadId).toBe('discord-old-evt-thread')
    expect(surviving.discordTeamThreads).toEqual({
      [activeEvent.races[0].id]: { [team.id]: 'discord-old-team-thread' },
    })
    expect(surviving.races[0].registrations).toHaveLength(1)
    expect(surviving.races[0].registrations[0].notes).toBe('Double stint')
    expect(surviving.races[0].raceTeams).toHaveLength(1)
    expect(surviving.races[0].raceTeams[0].discordThreadId).toBe('discord-old-team-thread')
    expect(surviving.races[0].raceTeams[0].iracePlanUrl).toBe(
      'https://iraceplan.com/plannings/6819'
    )

    const reparented = await testPrisma.raceResult.findUniqueOrThrow({
      where: { id: staleResult.id },
    })
    expect(reparented.eventId).toBe(activeEvent.id)
    expect(reparented.raceId).toBe(activeEvent.races[0].id)
  })
})
