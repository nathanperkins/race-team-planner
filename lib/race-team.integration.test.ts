/**
 * Real PostgreSQL integration tests for the RaceTeam model (#118).
 *
 * Verifies:
 * 1. Schema unique constraint (raceId, teamId) and FK behaviors (Cascade on Race delete,
 *    Restrict on Team/CarClass delete, SetNull on RaceTeam delete preserving Registration).
 * 2. Deterministic & idempotent migration SQL backfill (majority class selection, tie-breaking,
 *    Registration.raceTeamId + carClassId healing, Event.discordTeamThreads migration).
 * 3. End-to-end saveRaceEdits + sendTeamsAssignmentNotificationWithData against real PostgreSQL:
 *    canonical carClass enforcement, pre-allocated empty team slots, atomic class changes,
 *    unthreaded empty slot cleanup, and dual-write + 404 pruning of RaceTeam.discordThreadId.
 *
 * Run with: npm run db:test && npm run test:integration
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import {
  createCarClass,
  createEvent,
  createRace,
  createTeam,
  createUser,
} from '@/prisma/seed/factories'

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

const mockAuth = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth', () => ({
  auth: mockAuth,
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

import { saveRaceEdits, updateRaceTeamIRacePlanUrl } from '@/app/actions'
import { deleteTeam } from '@/app/admin/teams/actions'
import {
  loadRaceAssignmentData,
  sendTeamsAssignmentNotificationWithData,
} from '@/lib/services/team-notification-service'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  await truncateAll(testPrisma)
  vi.stubGlobal('fetch', vi.fn())
  vi.stubEnv('DISCORD_BOT_TOKEN', 'test-bot-token')
  vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'notifications-channel-id')
  vi.stubEnv('DISCORD_EVENTS_FORUM_ID', 'events-forum-id')
  vi.stubEnv('DISCORD_GUILD_ID', 'test-guild-id')
  vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await testPrisma.$disconnect()
})

function mockFetchSuccess(json: unknown = {}, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 404 ? 'Not Found' : 'OK',
    json: async () => json,
    text: async () => JSON.stringify(json),
  } as Response
}

async function seedBaseFixtures() {
  const [admin, alice, bob, charlie] = await Promise.all([
    createUser(testPrisma, {
      email: 'admin@test.com',
      name: 'Test Admin',
      iracingName: null,
      iracingCustomerId: null,
      role: UserRole.ADMIN,
    }),
    createUser(testPrisma, {
      email: 'alice@test.com',
      name: 'Alice',
      iracingName: null,
      iracingCustomerId: null,
      role: UserRole.USER,
    }),
    createUser(testPrisma, {
      email: 'bob@test.com',
      name: 'Bob',
      iracingName: null,
      iracingCustomerId: null,
      role: UserRole.USER,
    }),
    createUser(testPrisma, {
      email: 'charlie@test.com',
      name: 'Charlie',
      iracingName: null,
      iracingCustomerId: null,
      role: UserRole.USER,
    }),
  ])

  const [gt3, gtp] = await Promise.all([
    createCarClass(testPrisma, { externalId: 101, name: 'GT3 Class', shortName: 'GT3' }),
    createCarClass(testPrisma, { externalId: 102, name: 'IMSA GTP', shortName: 'GTP' }),
  ])

  const [teamAlpha, teamBeta] = await Promise.all([
    createTeam(testPrisma, { name: 'Team Alpha', iracingTeamId: -1001 }),
    createTeam(testPrisma, { name: 'Team Beta', iracingTeamId: -1002 }),
  ])

  const event = await createEvent(testPrisma, {
    name: 'Daytona 24',
    track: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    startTime: new Date('2027-07-11T12:00:00Z'),
    endTime: new Date('2027-07-13T00:00:00Z'),
    customCarClasses: [],
    carClassIds: [gt3.id, gtp.id],
  })

  const [race1, race2] = await Promise.all([
    createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2027-07-11T12:00:00Z'),
      endTime: new Date('2027-07-12T12:00:00Z'),
    }),
    createRace(testPrisma, {
      eventId: event.id,
      startTime: new Date('2027-07-12T00:00:00Z'),
      endTime: new Date('2027-07-13T00:00:00Z'),
    }),
  ])

  mockAuth.mockResolvedValue({
    user: { id: admin.id, name: admin.name, role: UserRole.ADMIN },
  })

  return {
    admin,
    alice,
    bob,
    charlie,
    gt3,
    gtp,
    teamAlpha,
    teamBeta,
    event,
    race1,
    race2,
  }
}

describe('RaceTeam PostgreSQL schema & backfill integration (#118)', () => {
  it('enforces @@unique([raceId, teamId]), Restrict on Team delete, SetNull on RaceTeam delete, and Cascade on Race delete', async () => {
    const { alice, gt3, gtp, teamAlpha, race1, race2 } = await seedBaseFixtures()

    const rt1 = await testPrisma.raceTeam.create({
      data: {
        raceId: race1.id,
        teamId: teamAlpha.id,
        carClassId: gt3.id,
        discordThreadId: 'thread-race1-alpha',
      },
    })

    // Same team in a DIFFERENT race timeslot can have a different class and thread
    const rt2 = await testPrisma.raceTeam.create({
      data: {
        raceId: race2.id,
        teamId: teamAlpha.id,
        carClassId: gtp.id,
        discordThreadId: 'thread-race2-alpha',
      },
    })
    expect(rt2.carClassId).toBe(gtp.id)

    // Duplicate (raceId, teamId) rejected by unique constraint
    await expect(
      testPrisma.raceTeam.create({
        data: { raceId: race1.id, teamId: teamAlpha.id, carClassId: gtp.id },
      })
    ).rejects.toThrow()

    const reg = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: race1.id,
        carClassId: gt3.id,
        teamId: teamAlpha.id,
        raceTeamId: rt1.id,
      },
    })

    // Team delete blocked while referenced by RaceTeam (and deleteTeam surfaces clean error)
    await expect(testPrisma.team.delete({ where: { id: teamAlpha.id } })).rejects.toThrow()
    await testPrisma.registration.update({ where: { id: reg.id }, data: { teamId: null } })
    await expect(deleteTeam(teamAlpha.id)).rejects.toThrow('race team slot(s)')

    // Deleting RaceTeam sets Registration.raceTeamId = null (ON DELETE SET NULL) without deleting Registration
    await testPrisma.raceTeam.delete({ where: { id: rt1.id } })
    const survivingReg = await testPrisma.registration.findUniqueOrThrow({ where: { id: reg.id } })
    expect(survivingReg.raceTeamId).toBeNull()

    // Deleting Race cascades to delete its RaceTeam rows
    await testPrisma.race.delete({ where: { id: race2.id } })
    const deletedRt2 = await testPrisma.raceTeam.findUnique({ where: { id: rt2.id } })
    expect(deletedRt2).toBeNull()
  })

  it('backfill SQL deterministically picks majority carClass, heals mismatched registrations, migrates discordThreadId, and is idempotent', async () => {
    const { alice, bob, charlie, gt3, gtp, teamAlpha, event, race1 } = await seedBaseFixtures()

    // Seed Event.discordTeamThreads as it existed prior to #118
    await testPrisma.event.update({
      where: { id: event.id },
      data: {
        discordTeamThreads: {
          [race1.id]: {
            [teamAlpha.id]: 'migrated-alpha-thread',
          },
        },
      },
    })

    // Seed historical inconsistent data: 2 drivers in GT3, 1 driver in GTP on the same Team Alpha,
    // plus an unassigned driver whose class should remain untouched.
    const reg1 = await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: race1.id,
        carClassId: gt3.id,
        teamId: teamAlpha.id,
        raceTeamId: null,
      },
    })
    const reg2 = await testPrisma.registration.create({
      data: {
        userId: bob.id,
        raceId: race1.id,
        carClassId: gt3.id,
        teamId: teamAlpha.id,
        raceTeamId: null,
      },
    })
    const reg3 = await testPrisma.registration.create({
      data: {
        userId: charlie.id,
        raceId: race1.id,
        carClassId: gtp.id, // Minority mismatch to be healed
        teamId: teamAlpha.id,
        raceTeamId: null,
      },
    })

    const migrationSqlPath = path.resolve(
      process.cwd(),
      'prisma/migrations/20261205040000_add_race_team_model/migration.sql'
    )
    const migrationSql = readFileSync(migrationSqlPath, 'utf8')
    const backfillMarker = '-- Backfill canonical RaceTeam rows'
    const markerIndex = migrationSql.indexOf(backfillMarker)
    expect(markerIndex).toBeGreaterThan(-1)
    const backfillStatements = migrationSql
      .slice(markerIndex)
      .split(/;\s*(?:\r?\n|$)/)
      .map((stmt) => stmt.trim())
      .filter((stmt) => (stmt.length > 0 && !stmt.startsWith('--')) || stmt.includes('\n'))
      .filter((stmt) => /\b(WITH|INSERT|UPDATE)\b/i.test(stmt))
    expect(backfillStatements).toHaveLength(2)

    const runBackfill = async () => {
      for (const stmt of backfillStatements) {
        await testPrisma.$executeRawUnsafe(stmt)
      }
    }

    // Run twice to verify full idempotency
    await runBackfill()
    await runBackfill()

    const raceTeams = await testPrisma.raceTeam.findMany({ where: { raceId: race1.id } })
    expect(raceTeams).toHaveLength(1)
    expect(raceTeams[0].teamId).toBe(teamAlpha.id)
    expect(raceTeams[0].carClassId).toBe(gt3.id)
    expect(raceTeams[0].discordThreadId).toBe('migrated-alpha-thread')

    const updatedRegs = await testPrisma.registration.findMany({
      where: { id: { in: [reg1.id, reg2.id, reg3.id] } },
    })
    for (const reg of updatedRegs) {
      expect(reg.raceTeamId).toBe(raceTeams[0].id)
      expect(reg.carClassId).toBe(gt3.id)
    }
  })

  it('saveRaceEdits persists empty RaceTeam slots, enforces canonical class, dual-writes RaceTeam.discordThreadId, and cleans up removed empty slots', async () => {
    const { alice, bob, gt3, gtp, teamAlpha, teamBeta, event, race1 } = await seedBaseFixtures()

    const [regAlice, regBob] = await Promise.all([
      testPrisma.registration.create({
        data: { userId: alice.id, raceId: race1.id, carClassId: gt3.id },
      }),
      testPrisma.registration.create({
        data: { userId: bob.id, raceId: race1.id, carClassId: gtp.id },
      }),
    ])

    vi.mocked(fetch).mockImplementation(async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString()
      if (urlStr.endsWith('/threads') && opts?.method === 'POST') {
        const body =
          typeof opts.body === 'string' ? (JSON.parse(opts.body) as { name?: string }) : {}
        const isTeamThread = typeof body.name === 'string' && body.name.includes('•')
        return mockFetchSuccess({
          id: isTeamThread ? 'created-alpha-thread' : 'created-event-thread',
        })
      }
      return mockFetchSuccess()
    })

    // Save 1: Assign Alice + Bob (with mismatched gtp on Bob!) to Team Alpha (GT3),
    // AND pre-allocate empty Team Beta slot in GTP!
    const fd1 = new FormData()
    fd1.set('raceId', race1.id)
    fd1.set('maxDriversPerTeam', '4')
    fd1.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd1.set('applyRebalance', 'false')
    fd1.set(
      'raceTeams',
      JSON.stringify([
        { teamId: teamAlpha.id, carClassId: gt3.id },
        { teamId: teamBeta.id, carClassId: gtp.id },
      ])
    )
    fd1.set(
      'registrationUpdates',
      JSON.stringify([
        { id: regAlice.id, carClassId: gt3.id, teamId: teamAlpha.id },
        { id: regBob.id, carClassId: gtp.id, teamId: teamAlpha.id },
      ])
    )
    fd1.set('newTeams', '[]')
    fd1.set('pendingAdditions', '[]')
    fd1.set('pendingDrops', '[]')
    fd1.set('teamNameOverrides', '{}')

    const res1 = await saveRaceEdits(fd1)
    expect(res1.message).toBe('Success')

    const raceTeamsAfterSave1 = await testPrisma.raceTeam.findMany({
      where: { raceId: race1.id },
      orderBy: { teamId: 'asc' },
    })
    expect(raceTeamsAfterSave1).toHaveLength(2)

    const alphaRt = raceTeamsAfterSave1.find((rt) => rt.teamId === teamAlpha.id)!
    const betaRt = raceTeamsAfterSave1.find((rt) => rt.teamId === teamBeta.id)!
    expect(alphaRt.carClassId).toBe(gt3.id)
    expect(alphaRt.discordThreadId).toBe('created-alpha-thread')
    // Empty pre-allocated slot persisted cleanly without spawning an empty Discord thread
    expect(betaRt.carClassId).toBe(gtp.id)
    expect(betaRt.discordThreadId).toBeNull()

    // Both registrations point to alphaRt and share canonical GT3 class
    const regsAfterSave1 = await testPrisma.registration.findMany({
      where: { raceId: race1.id },
    })
    for (const reg of regsAfterSave1) {
      expect(reg.teamId).toBe(teamAlpha.id)
      expect(reg.raceTeamId).toBe(alphaRt.id)
      expect(reg.carClassId).toBe(gt3.id)
    }

    // Legacy Event.discordTeamThreads dual-written for zero-downtime compatibility
    const eventAfterSave1 = await testPrisma.event.findUniqueOrThrow({ where: { id: event.id } })
    expect(eventAfterSave1.discordTeamThreads).toEqual({
      [race1.id]: { [teamAlpha.id]: 'created-alpha-thread' },
    })

    // Save 2: Remove empty unthreaded Team Beta slot, and unassign both drivers from threaded Team Alpha
    // Team Beta (no thread) should be deleted; Team Alpha (has thread) should remain with its canonical GT3 class
    vi.mocked(fetch).mockImplementation(async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString()
      const method = opts?.method ?? 'GET'
      if (urlStr.endsWith('/users/@me')) return mockFetchSuccess({ id: 'bot-1' })
      if (urlStr.endsWith('/channels/created-alpha-thread') && method === 'GET') {
        return mockFetchSuccess({}, 404)
      }
      if (urlStr.endsWith('/channels/created-event-thread') && method === 'GET') {
        return mockFetchSuccess({ id: 'created-event-thread', parent_id: 'events-forum-id' })
      }
      if (
        urlStr.endsWith('/channels/created-event-thread/messages/created-event-thread') &&
        method === 'GET'
      ) {
        return mockFetchSuccess({ id: 'created-event-thread', author: { id: 'bot-1' } })
      }
      return mockFetchSuccess()
    })

    const fd2 = new FormData()
    fd2.set('raceId', race1.id)
    fd2.set('maxDriversPerTeam', '4')
    fd2.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd2.set('applyRebalance', 'false')
    fd2.set('raceTeams', JSON.stringify([]))
    fd2.set(
      'registrationUpdates',
      JSON.stringify([
        { id: regAlice.id, carClassId: gt3.id, teamId: null },
        { id: regBob.id, carClassId: gt3.id, teamId: null },
      ])
    )
    fd2.set('newTeams', '[]')
    fd2.set('pendingAdditions', '[]')
    fd2.set('pendingDrops', '[]')
    fd2.set('teamNameOverrides', '{}')

    const res2 = await saveRaceEdits(fd2)
    expect(res2.message).toBe('Success')

    // Unthreaded Team Beta deleted; threaded Team Alpha retained during save, then 404 pruned its discordThreadId!
    const betaAfterSave2 = await testPrisma.raceTeam.findUnique({
      where: { raceId_teamId: { raceId: race1.id, teamId: teamBeta.id } },
    })
    expect(betaAfterSave2).toBeNull()

    const alphaAfterSave2 = await testPrisma.raceTeam.findUnique({
      where: { raceId_teamId: { raceId: race1.id, teamId: teamAlpha.id } },
    })
    expect(alphaAfterSave2?.discordThreadId).toBeNull()

    const eventAfterSave2 = await testPrisma.event.findUniqueOrThrow({ where: { id: event.id } })
    expect(eventAfterSave2.discordTeamThreads).toEqual({})

    // Verify loadRaceAssignmentData loads canonical RaceTeam records cleanly
    const loaded = await loadRaceAssignmentData(race1.id)
    expect(loaded.raceWithEvent.raceTeams).toBeDefined()
    expect(loaded.registrations.every((r) => r.raceTeamId === null)).toBe(true)

    // Verify sendTeamsAssignmentNotificationWithData remains callable with loaded data
    const notifyRes = await sendTeamsAssignmentNotificationWithData(loaded, {
      id: 'admin-1',
      name: 'Test Admin',
      role: UserRole.ADMIN,
    })
    expect(notifyRes.message).toBe('Success')
  })

  it('updateRaceTeamIRacePlanUrl enforces RBAC, persists and clears RaceTeam.iracePlanUrl, and syncs Discord thread embed & button (#16)', async () => {
    const { admin, alice, bob, gt3, teamAlpha, event, race1 } = await seedBaseFixtures()

    const raceTeam = await testPrisma.raceTeam.create({
      data: {
        raceId: race1.id,
        teamId: teamAlpha.id,
        carClassId: gt3.id,
        discordThreadId: 'existing-alpha-thread',
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: race1.id,
        carClassId: gt3.id,
        teamId: teamAlpha.id,
        raceTeamId: raceTeam.id,
      },
    })

    // 1. Outsider Bob (not admin, not on team) is denied
    mockAuth.mockResolvedValue({ user: { id: bob.id, name: bob.name, role: UserRole.USER } })
    const deniedOutsider = await updateRaceTeamIRacePlanUrl({
      raceTeamId: raceTeam.id,
      iracePlanUrl: 'https://iraceplan.com/plan/alpha',
    })
    expect(deniedOutsider).toEqual({
      success: false,
      error: 'Only admins can update the iRacePlan link.',
    })

    // 2. Assigned non-admin team member Alice is also denied
    mockAuth.mockResolvedValue({ user: { id: alice.id, name: alice.name, role: UserRole.USER } })
    const deniedMember = await updateRaceTeamIRacePlanUrl({
      raceTeamId: raceTeam.id,
      iracePlanUrl: 'https://iraceplan.com/plan/alpha',
    })
    expect(deniedMember).toEqual({
      success: false,
      error: 'Only admins can update the iRacePlan link.',
    })
    const unchanged = await testPrisma.raceTeam.findUniqueOrThrow({ where: { id: raceTeam.id } })
    expect(unchanged.iracePlanUrl).toBeNull()

    // 3. Verified admin can attach a valid subdomain URL, persisted + synced to Discord thread
    const patchPayloads: Array<Record<string, unknown>> = []
    vi.mocked(fetch).mockImplementation(async (url, opts) => {
      const urlStr = typeof url === 'string' ? url : url.toString()
      const method = opts?.method ?? 'GET'
      if (urlStr.endsWith('/users/@me')) return mockFetchSuccess({ id: 'bot-1' })
      if (urlStr.endsWith('/channels/existing-alpha-thread') && method === 'GET') {
        return mockFetchSuccess({ id: 'existing-alpha-thread', parent_id: 'events-forum-id' })
      }
      if (
        urlStr.endsWith('/channels/existing-alpha-thread/messages/existing-alpha-thread') &&
        method === 'GET'
      ) {
        return mockFetchSuccess({
          id: 'existing-alpha-thread',
          author: { id: 'bot-1' },
          embeds: [],
        })
      }
      if (
        urlStr.endsWith('/channels/existing-alpha-thread/messages/existing-alpha-thread') &&
        method === 'PATCH'
      ) {
        if (typeof opts?.body === 'string') {
          patchPayloads.push(JSON.parse(opts.body) as Record<string, unknown>)
        }
        return mockFetchSuccess({ id: 'existing-alpha-thread' })
      }
      return mockFetchSuccess()
    })

    mockAuth.mockResolvedValue({ user: { id: admin.id, name: admin.name, role: UserRole.ADMIN } })
    const attachRes = await updateRaceTeamIRacePlanUrl({
      raceTeamId: raceTeam.id,
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-alpha',
    })
    expect(attachRes).toEqual({
      success: true,
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-alpha',
    })

    const saved = await testPrisma.raceTeam.findUniqueOrThrow({ where: { id: raceTeam.id } })
    expect(saved.iracePlanUrl).toBe('https://app.iraceplan.com/plan/daytona-alpha')
    expect(saved.discordMainMessageId).toBe('existing-alpha-thread')
    expect(patchPayloads).toHaveLength(1)
    expect(patchPayloads[0].components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: `http://localhost:3000/events/${event.id}`,
          },
          {
            type: 2,
            style: 5,
            label: 'Open iRacePlan',
            url: 'https://app.iraceplan.com/plan/daytona-alpha',
          },
        ],
      },
    ])

    // 4. Verified admin can clear the link; DB stores null and Open iRacePlan button is removed via direct PATCH while View Event remains
    vi.mocked(fetch).mockClear()
    const clearRes = await updateRaceTeamIRacePlanUrl({
      raceTeamId: raceTeam.id,
      iracePlanUrl: null,
    })
    expect(clearRes).toEqual({ success: true, iracePlanUrl: null })

    const cleared = await testPrisma.raceTeam.findUniqueOrThrow({ where: { id: raceTeam.id } })
    expect(cleared.iracePlanUrl).toBeNull()
    expect(cleared.discordMainMessageId).toBe('existing-alpha-thread')
    expect(patchPayloads).toHaveLength(2)
    expect(patchPayloads[1].components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: `http://localhost:3000/events/${event.id}`,
          },
        ],
      },
    ])
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url]) => url.toString().includes('/users/@me') || url.toString().includes('/messages?')
        )
    ).toHaveLength(0)
  })
})
