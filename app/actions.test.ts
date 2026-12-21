import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  adminRegisterDriver,
  deleteRegistration,
  refreshEventDiscordThreads,
  registerForRace,
  saveRaceEdits,
  sendTeamsAssignmentNotification,
  updateRaceTeamIRacePlanUrl,
  updateRaceTeamSettings,
  updateRegistrationCarClass,
  updateRegistrationRaceTime,
} from './actions'
import type { Prisma } from '@/lib/generated/prisma/client'
import { TeamAssignmentStrategy, UserRole } from '@/lib/generated/prisma/enums'
import { revalidatePath } from 'next/cache'
import type * as DiscordModule from '@/lib/discord'
import { loadRaceAssignmentData } from '@/lib/services/team-notification-service'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import {
  type DeepPartial,
  mockResolvedPartial,
  mockResolvedPartialOnce,
  mockResolvedPayload,
  mockResolvedPayloadOnce,
} from '@/lib/test-helpers/prisma-mock'
import {
  createOrUpdateEventThread,
  createOrUpdateTeamThread,
  postRosterChangeNotifications,
  refreshAllTeamThreads,
  sendRegistrationNotification,
  sendTeamThreadStrategyLinkNotification,
} from '@/lib/discord'
import { buildRegistrationEmbed } from '@/lib/discord-utils'

type RaceWithEventPayload = Prisma.RaceGetPayload<{
  include: {
    raceTeams: {
      include: {
        team: true
        carClass: true
      }
    }
    event: {
      include: {
        carClasses: true
      }
    }
  }
}>

type RaceWithNullableEventPayload = Omit<RaceWithEventPayload, 'event'> & {
  event: RaceWithEventPayload['event'] | null
}

type RaceListItemPayload = Prisma.RaceGetPayload<{
  include: {
    raceTeams: {
      include: {
        team: true
        carClass: true
      }
    }
    registrations: {
      include: {
        team: true
        carClass: true
        user: {
          include: {
            accounts: true
            racerStats: true
          }
        }
        manualDriver: true
      }
    }
    event: {
      include: {
        carClasses: true
      }
    }
  }
}>

type RegistrationPayload = Prisma.RegistrationGetPayload<{
  include: {
    team: true
    carClass: true
    manualDriver: true
    user: {
      include: {
        accounts: true
        racerStats: true
      }
    }
    race: {
      include: {
        raceTeams: true
        event: {
          include: {
            carClasses: true
            races: {
              include: {
                registrations: true
              }
            }
          }
        }
      }
    }
  }
}>

type UserWithAccountsPayload = Prisma.UserGetPayload<{
  include: {
    accounts: true
  }
}>

type EventWithRacesPayload = Prisma.EventGetPayload<{
  include: {
    carClasses: true
    races: {
      include: {
        raceTeams: {
          include: {
            team: true
            carClass: true
          }
        }
        registrations: {
          include: {
            team: true
            carClass: true
            user: {
              include: {
                accounts: true
                racerStats: true
              }
            }
            manualDriver: true
          }
        }
      }
    }
  }
}>

type RaceTeamDetailPayload = Prisma.RaceTeamGetPayload<{
  include: {
    team: true
    carClass: true
    race: {
      include: {
        event: true
        registrations: {
          include: {
            user: {
              include: {
                accounts: true
              }
            }
            manualDriver: true
          }
        }
      }
    }
  }
}>

function mockPrismaImplementation<TArgs, TResult>(
  mockFn: (args: TArgs) => Promise<unknown>,
  impl: (args: TArgs) => Promise<DeepPartial<TResult>>
) {
  const fn: (args: TArgs) => Promise<unknown> = mockFn
  return vi.mocked(fn).mockImplementation(impl)
}

// Mock prisma
vi.mock('@/lib/prisma', () => {
  const mockPrisma = {
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function' ? arg(mockPrisma) : Promise.all(arg as Promise<unknown>[])
    ),
    race: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    registration: {
      create: vi.fn(),
      createMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    raceTeam: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(async (args: { create: { raceId: string; teamId: string } }) => ({
        id: `rt-${args.create.raceId}-${args.create.teamId}`,
      })),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    manualDriver: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn(),
    },
    event: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    carClass: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
  }
  return { default: mockPrisma }
})

// Mock auth
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

// Mock discord
vi.mock('@/lib/discord', async (importOriginal) => ({
  ...(await importOriginal<typeof DiscordModule>()),
  createOrUpdateEventThread: vi.fn(),
  createOrUpdateTeamThread: vi.fn(),
  addUsersToThread: vi.fn(),
  sendRegistrationNotification: vi.fn(),
  sendTeamThreadStrategyLinkNotification: vi.fn(),
  postRosterChangeNotifications: vi.fn(),
  refreshAllTeamThreads: vi.fn(),
}))

describe('sendTeamsAssignmentNotification', () => {
  const raceId = 'race-123'
  const mockSession = makeSession({
    user: { id: 'admin-1', role: UserRole.ADMIN, name: null },
  })
  const raceStartTime = new Date('2024-05-01T20:00:00Z')

  const setupMockRace = (
    overrides: DeepPartial<RaceWithEventPayload> = {}
  ): DeepPartial<RaceWithEventPayload> => {
    const { event: eventOverrides, ...raceOverrides } = overrides
    return {
      id: raceId,
      startTime: raceStartTime,
      discordTeamsSnapshot: null,
      ...raceOverrides,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
        ...(eventOverrides ?? {}),
      },
    }
  }

  const setupMockRegistration = (
    id: string,
    teamId: string | null,
    teamName?: string
  ): DeepPartial<RegistrationPayload> => {
    return {
      id: `reg-${id}`,
      userId: `user-${id}`,
      teamId,
      team: teamId ? { id: teamId, name: teamName || `Team ${id}` } : null,
      carClass: { name: 'GT3', shortName: 'GT3' },
      user: {
        name: `User ${id}`,
        accounts: [{ providerAccountId: `discord-${id}` }],
        racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2000 }],
      },
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(mockSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(prisma.race.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.event.update, {})
    vi.mocked(prisma.race.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    mockResolvedPartial(prisma.team.findMany, [
      { id: 'team-1', name: 'Team One' },
      { id: 'team-2', name: 'Team Two' },
    ])
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'guild-123'
    // CRITICAL: Mock fetch to prevent real API calls to Discord
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
    vi.unstubAllGlobals()
  })

  it('creates event and team threads for a single team', async () => {
    const mockRace = setupMockRace()
    const mockRegistrations = [setupMockRegistration('1', 'team-1', 'Team One')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateTeamThread).toHaveBeenCalledTimes(1)
    expect(createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        teamName: 'Team One',
        actorName: 'Admin',
      })
    )

    // Check that createOrUpdateEventThread was called with correct data
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        timeslots: expect.arrayContaining([
          expect.objectContaining({
            raceStartTime,
            teams: expect.arrayContaining([
              expect.objectContaining({
                name: 'Team One',
                threadUrl: 'https://discord.com/channels/guild-123/team-thread-1',
              }),
            ]),
          }),
        ]),
      })
    )

    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-123' },
      data: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: { [raceId]: { 'team-1': 'team-thread-1' } },
      },
    })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: raceId },
      data: expect.objectContaining({
        discordTeamsSnapshot: expect.any(Object),
      }),
    })
  })

  it('creates event thread and two team threads when two teams are assigned', async () => {
    const mockRace = setupMockRace()
    const mockRegistrations = [
      setupMockRegistration('1', 'team-1', 'Team One'),
      setupMockRegistration('2', 'team-2', 'Team Two'),
    ]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)

    vi.mocked(createOrUpdateTeamThread)
      .mockResolvedValueOnce({ threadId: 'team-thread-1', mainMessageId: 'team-thread-1' })
      .mockResolvedValueOnce({ threadId: 'team-thread-2', mainMessageId: 'team-thread-2' })

    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    // Verify both team threads were created
    expect(createOrUpdateTeamThread).toHaveBeenCalledTimes(2)
    expect(createOrUpdateTeamThread).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ teamName: 'Team One' })
    )
    expect(createOrUpdateTeamThread).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ teamName: 'Team Two' })
    )

    // Verify event notification includes timeslots with both thread links
    const call = vi.mocked(createOrUpdateEventThread).mock.calls[0][0]
    expect(call.timeslots).toHaveLength(1)
    expect(call.timeslots[0].teams).toHaveLength(2)
    expect(call.timeslots[0].teams[0]).toMatchObject({
      name: 'Team One',
      threadUrl: 'https://discord.com/channels/guild-123/team-thread-1',
    })
    expect(call.timeslots[0].teams[1]).toMatchObject({
      name: 'Team Two',
      threadUrl: 'https://discord.com/channels/guild-123/team-thread-2',
    })

    // Verify DB update persists all thread IDs on Event
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-123' },
      data: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: {
          [raceId]: {
            'team-1': 'team-thread-1',
            'team-2': 'team-thread-2',
          },
        },
      },
    })
  })

  it('recreates missing linked team thread and persists the replacement link', async () => {
    const mockRace = setupMockRace({
      event: {
        discordTeamThreads: {
          [raceId]: {
            'team-1': 'deleted-thread-id',
          },
        },
      },
    })
    const mockRegistrations = [setupMockRegistration('1', 'team-1', 'Team One')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'replacement-thread-id',
      mainMessageId: 'replacement-thread-id',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        teamName: 'Team One',
        existingThreadId: 'deleted-thread-id',
      })
    )

    const call = vi.mocked(createOrUpdateEventThread).mock.calls[0][0]
    expect(call.timeslots).toHaveLength(1)
    expect(call.timeslots[0].teams).toHaveLength(1)
    expect(call.timeslots[0].teams[0]).toMatchObject({
      name: 'Team One',
      threadUrl: 'https://discord.com/channels/guild-123/replacement-thread-id',
    })

    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-123' },
      data: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: { [raceId]: { 'team-1': 'replacement-thread-id' } },
      },
    })
  })

  it('uses event-level discussion thread stored directly on Event', async () => {
    const mockRace = setupMockRace({
      event: { discordTeamsThreadId: 'shared-event-thread' },
    })
    const mockRegistrations = [setupMockRegistration('1', 'team-1', 'Team One')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'shared-event-thread',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'shared-event-thread',
      })
    )
    expect(prisma.race.findFirst).not.toHaveBeenCalled()
  })

  it('sends roster change notification when reassigning teams', async () => {
    // First assignment: User 1 on Team One (stored in snapshot)
    const mockRace = setupMockRace({
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1' },
      },
      teamsAssigned: true,
      event: { discordTeamsThreadId: 'event-thread-id' },
    })

    // Second assignment: User 1 moved to Team Two
    const mockRegistrations = [setupMockRegistration('1', 'team-2', 'Team Two')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])

    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-2',
      mainMessageId: 'team-thread-2',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    // Verify event thread was updated
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'event-thread-id',
      })
    )

    // Verify roster change notification was posted directly to threads
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-id',
      expect.arrayContaining([
        expect.objectContaining({
          type: 'moved',
          driverName: 'User 1',
          fromTeam: 'Team One',
          toTeam: 'Team Two',
        }),
      ]),
      expect.any(String),
      'Admin',
      raceStartTime,
      { 'team-2': 'team-thread-2' },
      expect.any(Map),
      ['team-thread-2'],
      { 'team-2': ['discord-1'] }
    )
  })

  it('detects team car class changes in roster notifications', async () => {
    // First assignment: Team One with Alice and Bob in GT3 class
    const mockRace = setupMockRace({
      teamsAssigned: true,
      event: { discordTeamsThreadId: 'event-thread-id' },
      discordTeamsSnapshot: {
        'reg-1': {
          teamId: 'team-1',
          driverName: 'Alice',
          carClassId: 'class-gt3',
          carClassName: 'GT3',
        },
        'reg-2': {
          teamId: 'team-1',
          driverName: 'Bob',
          carClassId: 'class-gt3',
          carClassName: 'GT3',
        },
      },
    })

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)

    // Current state: Same team, but both changed to GTE class
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        teamId: 'team-1',
        team: { id: 'team-1', name: 'Team One' },
        carClass: { id: 'class-gte', name: 'GTE', shortName: 'GTE' },
        user: { name: 'Alice', accounts: [], racerStats: [] },
        manualDriver: null,
      },
      {
        id: 'reg-2',
        teamId: 'team-1',
        team: { id: 'team-1', name: 'Team One' },
        carClass: { id: 'class-gte', name: 'GTE', shortName: 'GTE' },
        user: { name: 'Bob', accounts: [], racerStats: [] },
        manualDriver: null,
      },
    ])

    mockResolvedPartial(prisma.team.findMany, [{ id: 'team-1', name: 'Team One' }])

    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    // Verify roster change notification was sent with team class change
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-id',
      expect.arrayContaining([
        expect.objectContaining({
          type: 'teamClassChanged',
          teamName: 'Team One',
          fromClass: 'GT3',
          toClass: 'GTE',
          drivers: expect.arrayContaining(['Alice', 'Bob']),
        }),
      ]),
      expect.any(String),
      'Admin',
      raceStartTime,
      expect.any(Object),
      expect.any(Map),
      expect.any(Array),
      expect.any(Object)
    )
  })

  it('updates event and team threads on first assignment without posting roster changes when there are no drops (issue #148)', async () => {
    // First assignment: no previous snapshot
    const mockRace = setupMockRace({
      discordTeamsSnapshot: null, // No previous snapshot
      teamsAssigned: false, // Not yet marked as assigned
    })

    const mockRegistrations = [setupMockRegistration('1', 'team-1', 'Team One')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateEventThread).toHaveBeenCalled()
    expect(createOrUpdateTeamThread).toHaveBeenCalled()
    expect(postRosterChangeNotifications).not.toHaveBeenCalled()
  })

  it('includes unassigned drivers in the event thread notification', async () => {
    const mockRace = setupMockRace({ teamsAssigned: true })
    const unassignedDriver = setupMockRegistration('unassigned', null)
    const assignedDriver = setupMockRegistration('assigned', 'team-1', 'Team One')

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    // Simulate DB filter: return nothing when teamId filter is applied, full list otherwise.
    // This makes the test fail when the bug is present and pass when it is fixed.
    mockPrismaImplementation<Prisma.RegistrationFindManyArgs | undefined, RegistrationPayload[]>(
      prisma.registration.findMany,
      async (query) => {
        if (query?.where?.teamId) return []
        return [assignedDriver, unassignedDriver]
      }
    )
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        timeslots: expect.arrayContaining([
          expect.objectContaining({
            unassigned: expect.arrayContaining([
              expect.objectContaining({ name: 'User unassigned' }),
            ]),
          }),
        ]),
      })
    )
  })

  it('includes sibling race timeslots with assigned teams and unassigned drivers (regression for #129)', async () => {
    // Regression test for GitHub issue #129:
    // "When event thread is updated with teams in one timeslot, all other timeslots get cleared"
    const race10AMId = 'race-10am'
    const race6AMId = 'race-6am'
    const race11PMStartTime = new Date('2026-02-12T23:00:00Z')
    const race10AMStartTime = new Date('2026-02-12T10:00:00Z')
    const race6AMStartTime = new Date('2026-02-12T06:00:00Z')

    // Current race (11PM) - first time assigning teams
    const mockRace = setupMockRace({
      startTime: race11PMStartTime,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      event: {
        discordTeamThreads: {
          [race10AMId]: { 'team-alpha': 'thread-alpha' },
          [race6AMId]: { 'team-beta': 'thread-beta' },
        },
      },
    })

    // Sibling races (10AM and 6AM) already have teams assigned with actual drivers
    const sibling10AM = {
      id: race10AMId,
      startTime: race10AMStartTime,
      teamsAssigned: true,
    }
    const sibling6AM = {
      id: race6AMId,
      startTime: race6AMStartTime,
      teamsAssigned: true,
    }

    // 11PM: Cobalt team with Alice
    const reg11PM: DeepPartial<RegistrationPayload> = {
      id: 'reg-11pm-1',
      raceId: raceId,
      teamId: 'team-cobalt',
      team: { id: 'team-cobalt', name: 'Cobalt', alias: null },
      carClassId: 'class-gt3',
      carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
      userId: 'user-alice',
      manualDriverId: null,
      user: { name: 'Alice', accounts: [], racerStats: [] },
      manualDriver: null,
    }

    // 10AM: Alpha team with Bob (GT3, assigned) + Carol (LMP2, UNASSIGNED)
    const reg10AMAssigned: DeepPartial<RegistrationPayload> = {
      id: 'reg-10am-1',
      raceId: race10AMId,
      teamId: 'team-alpha',
      team: { id: 'team-alpha', name: 'Alpha', alias: null },
      carClassId: 'class-gt3',
      carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
      userId: 'user-bob',
      manualDriverId: null,
      user: { name: 'Bob', accounts: [], racerStats: [] },
      manualDriver: null,
    }
    const reg10AMUnassigned: DeepPartial<RegistrationPayload> = {
      id: 'reg-10am-2',
      raceId: race10AMId,
      teamId: null, // unassigned driver
      team: null,
      carClassId: 'class-lmp2',
      carClass: { id: 'class-lmp2', name: 'LMP2', shortName: 'LMP2' },
      userId: 'user-carol',
      manualDriverId: null,
      user: { name: 'Carol', accounts: [], racerStats: [] },
      manualDriver: null,
    }

    // 6AM: Beta team with Dave
    const reg6AM: DeepPartial<RegistrationPayload> = {
      id: 'reg-6am-1',
      raceId: race6AMId,
      teamId: 'team-beta',
      team: { id: 'team-beta', name: 'Beta', alias: null },
      carClassId: 'class-gt3',
      carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
      userId: 'user-dave',
      manualDriverId: null,
      user: { name: 'Dave', accounts: [], racerStats: [] },
      manualDriver: null,
    }

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [sibling10AM, sibling6AM])
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [reg11PM])
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      reg10AMAssigned,
      reg10AMUnassigned,
      reg6AM,
    ])

    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'cobalt-thread',
      mainMessageId: 'cobalt-thread',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    const call = vi.mocked(createOrUpdateEventThread).mock.calls[0]![0]!

    // All 3 timeslots must be present
    expect(call.timeslots).toHaveLength(3)

    const timeslot10AM = call.timeslots.find(
      (t) => t.raceStartTime.getTime() === race10AMStartTime.getTime()
    )
    const timeslot6AM = call.timeslots.find(
      (t) => t.raceStartTime.getTime() === race6AMStartTime.getTime()
    )

    // 10AM: assigned team must be present with its thread URL preserved
    expect(timeslot10AM).toBeDefined()
    expect(timeslot10AM?.teams).toHaveLength(1)
    expect(timeslot10AM?.teams[0]).toMatchObject({
      name: 'Alpha',
      threadUrl: 'https://discord.com/channels/guild-123/thread-alpha',
    })
    // 10AM: unassigned driver Carol must also appear
    expect(timeslot10AM?.unassigned).toHaveLength(1)
    expect(timeslot10AM?.unassigned?.[0]).toMatchObject({ name: 'Carol' })

    // 6AM: assigned team must be present with its thread URL preserved
    expect(timeslot6AM).toBeDefined()
    expect(timeslot6AM?.teams).toHaveLength(1)
    expect(timeslot6AM?.teams[0]).toMatchObject({
      name: 'Beta',
      threadUrl: 'https://discord.com/channels/guild-123/thread-beta',
    })
  })

  it('includes an empty timeslot for sibling races that have not yet had teams assigned', async () => {
    const siblingStartTime = new Date('2026-02-12T20:00:00Z') // a second timeslot
    const mockRace = setupMockRace({ teamsAssigned: true })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      setupMockRegistration('1', 'team-1', 'Team One'),
    ])
    mockPrismaImplementation<Prisma.RaceFindManyArgs | undefined, RaceListItemPayload[]>(
      prisma.race.findMany,
      async (query) => {
        if (query?.where?.teamsAssigned === true) return []
        return [
          {
            id: 'sibling-race-1',
            startTime: siblingStartTime,
            teamsAssigned: false,
          },
        ]
      }
    )
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        timeslots: expect.arrayContaining([
          expect.objectContaining({
            raceStartTime: siblingStartTime,
            teams: [],
          }),
        ]),
      })
    )
  })

  it('updates event thread and saves snapshot on first save when all drivers are unassigned without posting roster changes', async () => {
    const mockRace = setupMockRace() // discordTeamsSnapshot: null → isFirstAssignment=true
    const mockRegistrations = [setupMockRegistration('1', null)] // Unassigned

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateEventThread).toHaveBeenCalled()
    expect(postRosterChangeNotifications).not.toHaveBeenCalled()
    expect(prisma.race.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: raceId },
        data: expect.objectContaining({ discordTeamsSnapshot: expect.any(Object) }),
      })
    )
  })

  it('does not send roster change notification when re-saving with no roster changes (scenario 3)', async () => {
    // Previous state: User 1 on Team One — same as current state (no changes)
    const mockRace = setupMockRace({
      teamsAssigned: true,
      event: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: { [raceId]: { 'team-1': 'team-thread-1' } },
      },
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1', carClassName: 'GT3' },
      },
    })

    // Current state: identical to snapshot — no changes
    const mockRegistrations = [setupMockRegistration('1', 'team-1', 'Team One')]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(postRosterChangeNotifications).not.toHaveBeenCalled()
  })

  // Regression test for GitHub issue #132:
  // Drop/unassigned notifications must be sent when all members are removed from teams.
  it('sends unassigned notifications when all members are removed from teams (issue #132)', async () => {
    // Previous state: User 1 was on Team One
    const mockRace = setupMockRace({
      teamsAssigned: true,
      event: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: { [raceId]: { 'team-1': 'team-thread-1' } },
      },
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1', carClassName: 'GT3' },
      },
    })

    // Current state: User 1 is now unassigned (no teams have any members)
    const mockRegistrations = [setupMockRegistration('1', null)]

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, mockRegistrations)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    // Unassigned notifications must be sent even when teamsList is empty after the update
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-id',
      expect.arrayContaining([
        expect.objectContaining({
          type: 'unassigned',
          driverName: 'User 1',
          fromTeam: 'Team One',
        }),
      ]),
      expect.any(String),
      'Admin',
      raceStartTime,
      { 'team-1': 'team-thread-1' },
      expect.any(Map),
      [],
      {}
    )
  })

  it('passes edited race.startTime to postRosterChangeNotifications even when an earlier sibling race exists (issue #175)', async () => {
    const tenAm = new Date('2026-06-14T10:00:00Z')
    const fivePm = new Date('2026-06-14T17:00:00Z')
    const mockRace = setupMockRace({
      id: 'race-5pm',
      startTime: fivePm,
      teamsAssigned: true,
      event: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: {
          'race-10am': { 'team-1': 'team-thread-10am' },
          'race-5pm': { 'team-1': 'team-thread-5pm' },
        },
      },
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1', carClassName: 'GT3' },
      },
    })

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    // User 1 dropped from the 5 PM race
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-10am',
        startTime: tenAm,
        teamsAssigned: false,
      },
    ])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-5pm',
      mainMessageId: 'team-thread-5pm',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification('race-5pm')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-id',
      expect.arrayContaining([
        expect.objectContaining({
          type: 'dropped',
          driverName: 'User 1',
          fromTeam: 'Team One',
        }),
      ]),
      expect.any(String),
      'Admin',
      fivePm,
      { 'team-1': 'team-thread-5pm' },
      expect.any(Map),
      [],
      {}
    )
  })

  it('updates existing team thread with empty members list when all members of a team drop (issue #174)', async () => {
    const fivePm = new Date('2026-06-14T17:00:00Z')
    const mockRace = setupMockRace({
      startTime: fivePm,
      teamsAssigned: true,
      event: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: { [raceId]: { 'team-1': 'team-thread-5pm' } },
      },
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1', carClassName: 'GT3' },
      },
    })

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-5pm',
      mainMessageId: 'team-thread-5pm',
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        teamName: 'Team One',
        existingThreadId: 'team-thread-5pm',
        raceStartTime: fivePm,
        carClassName: 'GT3',
        members: [],
        memberDiscordIds: [],
      })
    )
  })

  it('prunes deleted empty team thread ID from Event.discordTeamThreads while preserving sibling timeslots when createOrUpdateTeamThread returns null', async () => {
    const fivePm = new Date('2026-06-14T17:00:00Z')
    const mockRace = setupMockRace({
      startTime: fivePm,
      teamsAssigned: true,
      event: {
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: {
          'sibling-race-10am': { 'team-1': 'team-thread-10am' },
          [raceId]: { 'team-1': 'deleted-team-thread-5pm' },
        },
      },
      discordTeamsSnapshot: {
        'reg-1': { teamId: 'team-1', driverName: 'User 1', carClassName: 'GT3' },
      },
    })

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue(null)
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })

    await sendTeamsAssignmentNotification(raceId)

    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'event-123' },
        data: {
          discordTeamsThreadId: 'event-thread-id',
          discordTeamThreads: {
            'sibling-race-10am': { 'team-1': 'team-thread-10am' },
          },
        },
      })
    )
  })
})

describe('loadRaceAssignmentData', () => {
  const raceId = 'race-123'

  const mockRace: DeepPartial<RaceWithEventPayload> = {
    id: raceId,
    startTime: new Date('2024-05-01T20:00:00Z'),
    teamsAssigned: false,
    discordTeamsSnapshot: null,
    event: {
      id: 'event-123',
      name: 'GT3 Challenge',
      track: 'Spa',
      trackConfig: 'Endurance',
      tempValue: 75,
      precipChance: 10,
      discordTeamsThreadId: null,
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    },
  }

  const makeSibling = (
    id: string,
    teamsAssigned: boolean,
    startTime = new Date()
  ): DeepPartial<RaceListItemPayload> => ({
    id,
    startTime,
    teamsAssigned,
  })

  const makeReg = (id: string, siblingRaceId: string): DeepPartial<RegistrationPayload> => ({
    id: `reg-${id}`,
    raceId: siblingRaceId,
    teamId: null,
    carClassId: 'class-1',
    userId: `user-${id}`,
    manualDriverId: null,
    team: null,
    carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
    user: { name: `User ${id}`, accounts: [], racerStats: [] },
    manualDriver: null,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
  })

  it('throws when race is not found', async () => {
    vi.mocked(prisma.race.findUnique).mockResolvedValue(null)
    await expect(loadRaceAssignmentData(raceId)).rejects.toThrow('Race not found')
  })

  it('throws when race has no event', async () => {
    mockResolvedPayload<RaceWithNullableEventPayload | null>(prisma.race.findUnique, {
      ...mockRace,
      event: null,
    })
    await expect(loadRaceAssignmentData(raceId)).rejects.toThrow('Race not found')
  })

  it('returns correctly structured data when no siblings exist', async () => {
    const result = await loadRaceAssignmentData(raceId)
    expect(result.raceWithEvent.id).toBe(raceId)
    expect(result.raceWithEvent.event.id).toBe('event-123')
    expect(result.registrations).toEqual([])
    expect(result.allTeams).toEqual([])
    expect(result.siblingRaces).toEqual([])
    expect(result.siblingRaceRegistrations).toEqual([])
  })

  it('only queries registrations for sibling races that have teams assigned', async () => {
    const assigned = makeSibling('sibling-assigned', true)
    const unassigned = makeSibling('sibling-unassigned', false)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [assigned, unassigned])

    await loadRaceAssignmentData(raceId)

    // First findMany is for current race registrations (inside Promise.all),
    // second is for sibling registrations
    expect(prisma.registration.findMany).toHaveBeenCalledTimes(2)
    expect(prisma.registration.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { raceId: { in: ['sibling-assigned'] } },
      })
    )
  })

  it('groups sibling registrations by raceId matching siblingRaces order', async () => {
    const sibling1 = makeSibling('sibling-1', true, new Date('2024-05-01'))
    const sibling2 = makeSibling('sibling-2', true, new Date('2024-06-01'))
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [sibling1, sibling2])

    const siblingRegs = [
      makeReg('a', 'sibling-1'),
      makeReg('b', 'sibling-2'),
      makeReg('c', 'sibling-1'),
    ]
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, []) // current race registrations
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, siblingRegs) // sibling registrations

    const result = await loadRaceAssignmentData(raceId)

    expect(result.siblingRaceRegistrations).toHaveLength(2)
    expect(result.siblingRaceRegistrations[0].raceId).toBe('sibling-1')
    expect(result.siblingRaceRegistrations[0].registrations).toHaveLength(2)
    expect(result.siblingRaceRegistrations[1].raceId).toBe('sibling-2')
    expect(result.siblingRaceRegistrations[1].registrations).toHaveLength(1)
  })

  it('excludes unassigned sibling races from siblingRaceRegistrations', async () => {
    const assigned = makeSibling('sibling-assigned', true)
    const unassigned = makeSibling('sibling-unassigned', false)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [assigned, unassigned])

    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, []) // current race
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      makeReg('a', 'sibling-assigned'),
    ]) // siblings

    const result = await loadRaceAssignmentData(raceId)

    // Only the assigned sibling appears in siblingRaceRegistrations
    expect(result.siblingRaceRegistrations).toHaveLength(1)
    expect(result.siblingRaceRegistrations[0].raceId).toBe('sibling-assigned')
    // The unassigned sibling is still present in siblingRaces (for empty timeslot rendering)
    expect(result.siblingRaces).toHaveLength(2)
  })

  it('returns event-level discordTeamsThreadId directly without querying sibling races', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      ...mockRace,
      event: {
        ...mockRace.event,
        discordTeamsThreadId: 'existing-thread-999',
      },
    })

    const result = await loadRaceAssignmentData(raceId)

    expect(result.raceWithEvent.event.discordTeamsThreadId).toBe('existing-thread-999')
    expect(prisma.race.findFirst).not.toHaveBeenCalled()
  })

  it('includes teams referenced in Event.discordTeamThreads for this race or discordTeamsSnapshot in allTeams query even when emptied', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      ...mockRace,
      event: {
        ...mockRace.event,
        discordTeamThreads: {
          [raceId]: { 'team-thread-ref': 'thread-1' },
          'other-race': { 'team-other-slot': 'thread-other' },
        },
      },
      discordTeamsSnapshot: {
        'reg-old': { teamId: 'team-snap-ref', driverName: 'Old Driver', carClassName: 'GT3' },
      },
    })

    await loadRaceAssignmentData(raceId)

    expect(prisma.team.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { registrations: { some: { raceId } } },
            { id: { in: ['team-thread-ref', 'team-snap-ref'] } },
          ],
        },
      })
    )
  })
})

describe('deleteRegistration notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'user-1', role: UserRole.USER, name: 'User One' } })
    )
    mockResolvedPartial(prisma.team.findMany, [
      { id: 'team-1', name: 'Team One' },
      { id: 'team-2', name: 'Team Two' },
    ])
  })

  it('sends notification to shared event thread without inheriting sibling race team threads when the dropped race has no threads (issue #174)', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-cross',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One' },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-2',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-from-race-1',
          discordTeamThreads: {
            'race-1': { 'team-1': 'team-thread-from-race-1' },
          },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-cross')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-from-race-1',
      [{ type: 'dropped', driverName: 'User One', fromTeam: 'Team One', stillRegisteredCount: 0 }],
      expect.any(String),
      'User One',
      expect.any(Date),
      {},
      expect.any(Map)
    )
    expect(prisma.race.findFirst).not.toHaveBeenCalled()
  })

  it('posts drop notification to event and team thread when user drops from team', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One' },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-1')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [{ type: 'dropped', driverName: 'User One', fromTeam: 'Team One', stillRegisteredCount: 0 }],
      expect.any(String),
      'User One',
      expect.any(Date),
      { 'team-1': 'team-thread-1' },
      expect.any(Map)
    )
  })

  it('includes carClassName in drop notification when carClass is present on registration', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One' },
      user: { name: 'User One' },
      manualDriver: null,
      carClass: { name: 'GT3 Class', shortName: 'GT3' },
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-1')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'User One',
          fromTeam: 'Team One',
          carClassName: 'GT3',
          stillRegisteredCount: 0,
        },
      ],
      expect.any(String),
      'User One',
      expect.any(Date),
      { 'team-1': 'team-thread-1' },
      expect.any(Map)
    )
  })

  it('falls back to carClass.name in drop notification when shortName is blank', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: null,
      team: null,
      user: { name: 'User One' },
      manualDriver: null,
      carClass: { name: 'Grand Touring', shortName: '   ' },
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {},
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-1')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'User One',
          fromTeam: 'Unassigned',
          carClassName: 'Grand Touring',
          stillRegisteredCount: 0,
        },
      ],
      expect.any(String),
      'User One',
      expect.any(Date),
      {},
      expect.any(Map)
    )
  })

  it('includes stillRegisteredCount in drop notification when user has other registrations in the event', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One' },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [
            {
              // The race being dropped — this registration will be excluded by id
              registrations: [
                { id: 'reg-1', userId: 'user-1' },
                { id: 'reg-other-user', userId: 'user-2' },
              ],
            },
            {
              // A second timeslot — user-1 is still registered here
              registrations: [
                { id: 'reg-3', userId: 'user-1' },
                { id: 'reg-4', userId: 'user-2' },
              ],
            },
            {
              // A third timeslot — user-1 is also registered here
              registrations: [{ id: 'reg-5', userId: 'user-1' }],
            },
          ],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-1')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [{ type: 'dropped', driverName: 'User One', fromTeam: 'Team One', stillRegisteredCount: 2 }],
      expect.any(String),
      'User One',
      expect.any(Date),
      { 'team-1': 'team-thread-1' },
      expect.any(Map)
    )
  })

  it('posts drop notification only to event thread payload with Unassigned source', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-2',
      userId: 'user-1',
      teamId: null,
      team: null,
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {},
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    await deleteRegistration('reg-2')

    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'User One',
          fromTeam: 'Unassigned',
          stillRegisteredCount: 0,
        },
      ],
      expect.any(String),
      'User One',
      expect.any(Date),
      {},
      expect.any(Map)
    )
  })

  it('updates the main event discussion post when user drops from event', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-3',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One', alias: null },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T12:00:00Z'),
        eventId: 'event-1',
        registrations: [],
        event: {
          id: 'event-1',
          name: 'Test Event',
          track: 'Test Track',
          trackConfig: null,
          tempValue: null,
          precipChance: null,
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          carClasses: [{ name: 'GT3' }],
          customCarClasses: [],
        },
      },
    ])
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    process.env.NEXTAUTH_URL = 'http://localhost:3000'

    await deleteRegistration('reg-3')

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'Test Event',
        threadId: 'event-thread-1',
      })
    )

    delete process.env.NEXTAUTH_URL
  })

  it('updates team discussion posts and preserves team thread URLs and avgSof in event thread when user drops', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-4',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One', alias: null },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {
            'race-1': { 'team-1': 'team-thread-1', 'team-2': 'team-thread-2' },
          },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T12:00:00Z'),
        eventId: 'event-1',
        registrations: [
          {
            id: 'reg-other',
            teamId: 'team-1',
            user: {
              name: 'Other Driver',
              image: null,
              accounts: [{ provider: 'discord', providerAccountId: 'discord-2' }],
              racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2400 }],
            },
            manualDriver: null,
            team: {
              id: 'team-1',
              name: 'Team One',
              alias: null,
            },
            carClass: { name: 'GT3' },
          },
        ],
        event: {
          id: 'event-1',
          name: 'Test Event',
          track: 'Test Track',
          trackConfig: null,
          tempValue: null,
          precipChance: null,
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {
            'race-1': { 'team-1': 'team-thread-1', 'team-2': 'team-thread-2' },
          },
          carClasses: [{ name: 'GT3' }],
          customCarClasses: [],
        },
      },
    ])
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    vi.mocked(refreshAllTeamThreads).mockResolvedValue({})
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'guild-123'

    await deleteRegistration('reg-4')

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        timeslots: [
          expect.objectContaining({
            teams: [
              expect.objectContaining({
                name: 'Team One',
                avgSof: 2400,
                threadUrl: 'https://discord.com/channels/guild-123/team-thread-1',
              }),
            ],
          }),
        ],
      })
    )

    expect(refreshAllTeamThreads).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'race-1',
          startTime: new Date('2099-01-01T10:00:00Z'),
          event: expect.objectContaining({
            id: 'event-1',
            name: 'Test Event',
          }),
          teams: expect.arrayContaining([
            expect.objectContaining({
              id: 'team-1',
              name: 'Team One',
            }),
          ]),
        }),
      ]),
      { 'team-1': 'team-thread-1', 'team-2': 'team-thread-2' },
      expect.any(String),
      'http://localhost:3000',
      expect.objectContaining({
        raceId: 'race-1',
        allTeams: expect.any(Array),
      })
    )

    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
  })

  it('includes unassigned drivers when updating event thread after drop', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-5',
      userId: 'user-1',
      teamId: null,
      team: null,
      user: { name: 'Alice' },
      manualDriver: null,
      race: {
        id: 'race-1',
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {},
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T12:00:00Z'),
        eventId: 'event-1',
        registrations: [
          {
            id: 'reg-unassigned-1',
            teamId: null,
            user: {
              name: 'Bob',
              image: null,
              accounts: [{ provider: 'discord', providerAccountId: 'discord-3' }],
            },
            manualDriver: null,
            team: null,
            carClass: { name: 'GT3' },
          },
          {
            id: 'reg-unassigned-2',
            teamId: null,
            user: {
              name: 'Charlie',
              image: null,
              accounts: [],
            },
            manualDriver: null,
            team: null,
            carClass: { name: 'GTE' },
          },
        ],
        event: {
          id: 'event-1',
          name: 'Test Event',
          track: 'Test Track',
          trackConfig: null,
          tempValue: null,
          precipChance: null,
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {},
          carClasses: [{ name: 'GT3' }, { name: 'GTE' }],
          customCarClasses: [],
        },
      },
    ])
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    process.env.NEXTAUTH_URL = 'http://localhost:3000'

    await deleteRegistration('reg-5')

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        timeslots: expect.arrayContaining([
          expect.objectContaining({
            unassigned: expect.arrayContaining([
              expect.objectContaining({
                name: 'Bob',
                carClass: 'GT3',
                discordId: 'discord-3',
              }),
              expect.objectContaining({
                name: 'Charlie',
                carClass: 'GTE',
              }),
            ]),
          }),
        ]),
      })
    )

    delete process.env.NEXTAUTH_URL
  })

  it('passes only the dropped race to refreshAllTeamThreads so sibling timeslots with the same global team ID never overwrite threads (issue #174)', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-6',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One', alias: null },
      carClass: { name: 'GT3 Class', shortName: 'GT3' },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T14:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-10am' } },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)

    const sharedEvent = {
      id: 'event-1',
      name: 'Test Event',
      track: 'Test Track',
      trackConfig: null,
      tempValue: null,
      precipChance: null,
      discordTeamsThreadId: 'event-thread-1',
      discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-10am' } },
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    }

    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T14:00:00Z'),
        eventId: 'event-1',
        registrations: [
          {
            id: 'reg-other-1',
            teamId: 'team-1',
            user: { name: 'Driver A', image: null, accounts: [] },
            manualDriver: null,
            team: { id: 'team-1', name: 'Team One', alias: null },
            carClass: { name: 'GT3' },
          },
        ],
        event: sharedEvent,
      },
      {
        id: 'race-2',
        startTime: new Date('2099-01-01T17:00:00Z'),
        endTime: new Date('2099-01-01T21:00:00Z'),
        eventId: 'event-1',
        registrations: [
          {
            id: 'reg-other-2',
            teamId: 'team-1', // Same global Team ID in a later timeslot!
            user: { name: 'Driver B', image: null, accounts: [] },
            manualDriver: null,
            team: { id: 'team-1', name: 'Team One', alias: null },
            carClass: { name: 'GT3' },
          },
        ],
        event: sharedEvent,
      },
    ])
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    vi.mocked(refreshAllTeamThreads).mockResolvedValue({})
    process.env.NEXTAUTH_URL = 'http://localhost:3000'

    await deleteRegistration('reg-6')

    const callArgs = vi.mocked(refreshAllTeamThreads).mock.calls[0][0]
    expect(callArgs).toHaveLength(1)
    expect(callArgs[0].id).toBe('race-1')
    expect(callArgs[0].teams).toHaveLength(1)
    expect(callArgs[0].teams[0].registrations[0].user?.name).toBe('Driver A')

    delete process.env.NEXTAUTH_URL
  })

  it('removes dropped registrationId from race.discordTeamsSnapshot so subsequent modal saves do not emit duplicate drop notifications (issue #174)', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-dropped-1',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One', alias: null },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T10:00:00Z'),
        endTime: new Date('2099-01-01T14:00:00Z'),
        eventId: 'event-1',
        discordTeamsSnapshot: {
          'reg-dropped-1': { teamId: 'team-1', driverName: 'User One', carClassName: 'GT3' },
          'reg-staying-2': { teamId: 'team-1', driverName: 'User Two', carClassName: 'GT3' },
        },
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])

    await deleteRegistration('reg-dropped-1')

    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-1' },
      data: {
        discordTeamsSnapshot: {
          'reg-staying-2': { teamId: 'team-1', driverName: 'User Two', carClassName: 'GT3' },
        },
      },
    })
  })

  it('skips prisma.team.findMany when the dropped race has no discordTeamThreads', async () => {
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-no-team-threads',
      userId: 'user-1',
      teamId: null,
      team: null,
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        startTime: new Date('2099-01-01T18:00:00Z'),
        endTime: new Date('2099-01-01T22:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: {},
          races: [],
        },
      },
    })
    mockResolvedPartial(prisma.registration.delete, {})
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])

    await deleteRegistration('reg-no-team-threads')

    expect(prisma.team.findMany).not.toHaveBeenCalled()
    expect(refreshAllTeamThreads).not.toHaveBeenCalled()
  })

  it('only fetches races for thread update after the registration is deleted', async () => {
    let deleteCompleted = false
    let findManyCalledBeforeDelete = false

    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-7',
      userId: 'user-1',
      teamId: 'team-1',
      team: { id: 'team-1', name: 'Team One', alias: null },
      user: { name: 'User One' },
      manualDriver: null,
      race: {
        id: 'race-1',
        endTime: new Date('2099-01-01T00:00:00Z'),
        eventId: 'event-1',
        event: {
          discordTeamsThreadId: 'event-thread-1',
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          races: [],
        },
      },
    })
    mockPrismaImplementation<
      Prisma.RegistrationDeleteArgs,
      Prisma.RegistrationGetPayload<Record<string, never>>
    >(prisma.registration.delete, async () => {
      // Simulate async delete that takes a moment
      await new Promise((resolve) => setTimeout(resolve, 10))
      deleteCompleted = true
      return {}
    })
    vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
    mockPrismaImplementation<Prisma.RaceFindManyArgs | undefined, RaceListItemPayload[]>(
      prisma.race.findMany,
      () => {
        if (!deleteCompleted) findManyCalledBeforeDelete = true
        return Promise.resolve([
          {
            id: 'race-1',
            startTime: new Date('2099-01-01T10:00:00Z'),
            endTime: new Date('2099-01-01T12:00:00Z'),
            eventId: 'event-1',
            registrations: [],
            event: {
              id: 'event-1',
              name: 'Test Event',
              track: 'Test Track',
              trackConfig: null,
              tempValue: null,
              precipChance: null,
              discordTeamsThreadId: 'event-thread-1',
              discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
              carClasses: [],
              customCarClasses: [],
            },
          },
        ])
      }
    )
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    vi.mocked(refreshAllTeamThreads).mockResolvedValue({})

    await deleteRegistration('reg-7')

    expect(findManyCalledBeforeDelete).toBe(false)
  })

  it('forwards teamMainMessageIds, persists recovered/replaced RaceTeam message IDs, clears only emptied teams on null, preserves non-empty teams on null, and skips unchanged writes (#435)', async () => {
    const prevBotToken = process.env.DISCORD_BOT_TOKEN
    process.env.DISCORD_BOT_TOKEN = 'bot-token-435'
    try {
      mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
        id: 'reg-drop-435',
        userId: 'user-1',
        teamId: 'team-emptied',
        team: { id: 'team-emptied', name: 'Team Emptied', alias: null },
        user: { name: 'User One' },
        manualDriver: null,
        race: {
          id: 'race-1',
          startTime: new Date('2099-01-01T10:00:00Z'),
          endTime: new Date('2099-01-01T12:00:00Z'),
          eventId: 'event-1',
          raceTeams: [
            { id: 'rt-1', teamId: 'team-recovered', carClassId: 'cc-1', discordThreadId: 'th-rec' },
            { id: 'rt-2', teamId: 'team-emptied', carClassId: 'cc-1', discordThreadId: 'th-emp' },
            { id: 'rt-3', teamId: 'team-nonempty', carClassId: 'cc-1', discordThreadId: 'th-non' },
            { id: 'rt-4', teamId: 'team-unchanged', carClassId: 'cc-1', discordThreadId: 'th-unc' },
          ],
          event: {
            discordTeamsThreadId: 'event-thread-1',
            discordTeamThreads: null,
            races: [],
          },
        },
      })
      mockResolvedPartial(prisma.registration.delete, {})
      vi.mocked(postRosterChangeNotifications).mockResolvedValue(undefined)
      mockResolvedPartial(prisma.team.findMany, [
        { id: 'team-recovered', name: 'Team Recovered', alias: null },
        { id: 'team-emptied', name: 'Team Emptied', alias: null },
        { id: 'team-nonempty', name: 'Team NonEmpty', alias: null },
        { id: 'team-unchanged', name: 'Team Unchanged', alias: null },
      ])
      mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
        {
          id: 'race-1',
          startTime: new Date('2099-01-01T10:00:00Z'),
          endTime: new Date('2099-01-01T12:00:00Z'),
          eventId: 'event-1',
          raceTeams: [
            {
              id: 'rt-1',
              teamId: 'team-recovered',
              carClassId: 'cc-1',
              discordThreadId: 'th-rec',
              discordMainMessageId: 'stale-msg-rec',
              iracePlanUrl: null,
              team: { id: 'team-recovered', name: 'Team Recovered', alias: null },
              carClass: { id: 'cc-1', name: 'GT3', shortName: 'GT3' },
            },
            {
              id: 'rt-2',
              teamId: 'team-emptied',
              carClassId: 'cc-1',
              discordThreadId: 'th-emp',
              discordMainMessageId: 'msg-emp',
              iracePlanUrl: null,
              team: { id: 'team-emptied', name: 'Team Emptied', alias: null },
              carClass: { id: 'cc-1', name: 'GT3', shortName: 'GT3' },
            },
            {
              id: 'rt-3',
              teamId: 'team-nonempty',
              carClassId: 'cc-1',
              discordThreadId: 'th-non',
              discordMainMessageId: 'msg-non',
              iracePlanUrl: null,
              team: { id: 'team-nonempty', name: 'Team NonEmpty', alias: null },
              carClass: { id: 'cc-1', name: 'GT3', shortName: 'GT3' },
            },
            {
              id: 'rt-4',
              teamId: 'team-unchanged',
              carClassId: 'cc-1',
              discordThreadId: 'th-unc',
              discordMainMessageId: 'msg-unc',
              iracePlanUrl: null,
              team: { id: 'team-unchanged', name: 'Team Unchanged', alias: null },
              carClass: { id: 'cc-1', name: 'GT3', shortName: 'GT3' },
            },
          ],
          registrations: [
            // team-nonempty still has a remaining driver!
            {
              id: 'reg-stay-1',
              teamId: 'team-nonempty',
              user: { name: 'Bob', image: null, accounts: [], racerStats: [] },
              manualDriver: null,
              team: { id: 'team-nonempty', name: 'Team NonEmpty', alias: null },
              carClass: { name: 'GT3', shortName: 'GT3' },
            },
          ],
          event: {
            id: 'event-1',
            name: 'Test Event',
            track: 'Test Track',
            trackConfig: null,
            durationMins: 240,
            tempValue: null,
            precipChance: null,
            discordTeamsThreadId: 'event-thread-1',
            discordMainMessageId: 'event-msg-1',
            discordTeamThreads: null,
            carClasses: [],
            customCarClasses: [],
          },
        },
      ])
      vi.mocked(createOrUpdateEventThread).mockResolvedValue({
        ok: true,
        threadId: 'event-thread-1',
        mainMessageId: 'event-msg-1',
      })
      vi.mocked(refreshAllTeamThreads).mockResolvedValue({
        'team-recovered': { threadId: 'th-rec', mainMessageId: 'new-msg-rec' },
        'team-emptied': null,
        'team-nonempty': null,
        'team-unchanged': { threadId: 'th-unc', mainMessageId: 'msg-unc' },
      })

      await deleteRegistration('reg-drop-435')

      expect(createOrUpdateEventThread).toHaveBeenCalledWith(
        expect.objectContaining({
          eventName: 'Test Event',
          durationMins: 240,
        })
      )

      expect(refreshAllTeamThreads).toHaveBeenCalledWith(
        expect.any(Array),
        {
          'team-recovered': 'th-rec',
          'team-emptied': 'th-emp',
          'team-nonempty': 'th-non',
          'team-unchanged': 'th-unc',
        },
        'bot-token-435',
        expect.any(String),
        expect.objectContaining({
          teamMainMessageIds: {
            'team-recovered': 'stale-msg-rec',
            'team-emptied': 'msg-emp',
            'team-nonempty': 'msg-non',
            'team-unchanged': 'msg-unc',
          },
        })
      )

      // Exactly 2 updateMany calls: recovered + emptied (NOT non-empty, NOT unchanged)
      expect(prisma.raceTeam.updateMany).toHaveBeenCalledTimes(2)
      expect(prisma.raceTeam.updateMany).toHaveBeenCalledWith({
        where: { raceId: 'race-1', teamId: 'team-recovered', discordThreadId: 'th-rec' },
        data: { discordThreadId: 'th-rec', discordMainMessageId: 'new-msg-rec' },
      })
      expect(prisma.raceTeam.updateMany).toHaveBeenCalledWith({
        where: { raceId: 'race-1', teamId: 'team-emptied', discordThreadId: 'th-emp' },
        data: { discordThreadId: null, discordMainMessageId: null },
      })
    } finally {
      if (prevBotToken === undefined) {
        delete process.env.DISCORD_BOT_TOKEN
      } else {
        process.env.DISCORD_BOT_TOKEN = prevBotToken
      }
    }
  })
})

describe('registerForRace', () => {
  const mockSession = makeSession({ user: { id: 'user-1', role: UserRole.USER } })
  const FIXED_TIME = new Date('2026-02-10T12:00:00Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(FIXED_TIME)
    asAuthMock(auth).mockResolvedValue(mockSession)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-created' })
    mockResolvedPayload<UserWithAccountsPayload | null>(prisma.user.findUnique, {
      expectationsVersion: 1,
      iracingCustomerId: 123456,
      name: 'User 1',
      email: 'user1@discord.test',
      image: null,
      accounts: [{ provider: 'discord', providerAccountId: 'discord-1' }],
    })
    mockResolvedPartial(prisma.carClass.findUniqueOrThrow, { name: 'GT3' })
    vi.mocked(prisma.race.findFirst).mockResolvedValue(null)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      { id: 'race-123', startTime: new Date('2026-02-11T20:00:00Z'), registrations: [] },
    ])
    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      discordTeamsThreadId: null,
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })
    mockResolvedPartial(prisma.event.update, {})
    vi.mocked(sendRegistrationNotification).mockResolvedValue(true)
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-id',
    })
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'test-guild-id'
    // CRITICAL: Mock fetch to prevent real API calls to Discord
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
    vi.unstubAllGlobals()
  })

  it('creates a new event discussion thread when self-registering for first time', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)

    expect(result).toEqual({ message: 'Success' })
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        threadId: undefined, // No existing thread
      })
    )
    // Should persist new thread ID on Event
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-123' },
      data: { discordTeamsThreadId: 'event-thread-id' },
    })
    // Should send registration notification for first registration (fixes #94)
    expect(sendRegistrationNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'event-thread-id',
        guildId: 'test-guild-id',
      })
    )
  })

  it('reuses existing event discussion thread when self-registering', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    })

    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })

    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'existing-thread-id',
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)

    expect(result).toEqual({ message: 'Success' })
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        threadId: 'existing-thread-id',
      })
    )
    expect(sendRegistrationNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'existing-thread-id',
        guildId: 'test-guild-id',
      })
    )
  })

  it('includes newly registered driver in event thread as unassigned and preserves existing team thread links + avgSof', async () => {
    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: { 'race-123': { 'team-1': 'team-thread-1' } },
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })

    // Mock race with existing registrations plus the new one
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-123',
        startTime: new Date('2026-02-11T20:00:00Z'),
        registrations: [
          {
            id: 'reg-assigned',
            teamId: 'team-1',
            team: { id: 'team-1', name: 'Team Alpha', alias: null },
            carClass: { name: 'GT3', shortName: 'GT3' },
            user: {
              name: 'Team Driver',
              accounts: [{ providerAccountId: 'discord-team' }],
              racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2500 }],
            },
            manualDriver: null,
          },
          {
            id: 'reg-existing',
            team: null,
            carClass: { name: 'GT3' },
            user: {
              name: 'Existing Driver',
              accounts: [{ providerAccountId: 'discord-existing' }],
            },
            manualDriver: null,
          },
          {
            id: 'reg-new',
            team: null,
            carClass: { name: 'GT3' },
            user: {
              name: 'User 1',
              accounts: [{ providerAccountId: 'discord-1' }],
            },
            manualDriver: null,
          },
        ],
      },
    ])

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)

    expect(result).toEqual({ message: 'Success' })
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        timeslots: [
          expect.objectContaining({
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              expect.objectContaining({
                name: 'Team Alpha',
                avgSof: 2500,
                threadUrl: 'https://discord.com/channels/test-guild-id/team-thread-1',
              }),
            ],
            unassigned: [
              expect.objectContaining({
                name: 'Existing Driver',
                carClass: 'GT3',
                discordId: 'discord-existing',
                registrationId: 'reg-existing',
              }),
              expect.objectContaining({
                name: 'User 1',
                carClass: 'GT3',
                discordId: 'discord-1',
                registrationId: 'reg-new',
              }),
            ],
          }),
        ],
      })
    )
  })

  it('includes team-assigned and unassigned racers in Racers in Class when shortName differs from name', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: true,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        durationMins: 360,
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3 Class' }],
        customCarClasses: [],
      },
    })

    mockResolvedPartial(prisma.carClass.findUniqueOrThrow, {
      name: 'GT3 Class',
      shortName: 'GT3',
    })

    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-team-driver',
        carClassId: 'class-1',
        teamId: 'team-alpha',
        carClass: { name: 'GT3 Class', shortName: 'GT3' },
        user: {
          name: 'Team Driver',
          image: null,
          accounts: [{ providerAccountId: 'discord-team' }],
        },
        manualDriver: null,
      },
      {
        id: 'reg-unassigned-driver',
        carClassId: 'class-1',
        teamId: null,
        carClass: { name: 'GT3 Class', shortName: 'GT3' },
        user: null,
        manualDriver: { name: 'Manual Unassigned', irating: 2000 },
      },
      {
        id: 'reg-other-class',
        carClassId: 'class-2',
        teamId: 'team-beta',
        carClass: { name: 'LMP2 Class', shortName: 'LMP2' },
        user: {
          name: 'LMP2 Driver',
          image: null,
          accounts: [{ providerAccountId: 'discord-lmp2' }],
        },
        manualDriver: null,
      },
    ])

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)
    expect(result).toEqual({ message: 'Success' })

    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        durationMins: 360,
      })
    )
    const notificationData = vi.mocked(sendRegistrationNotification).mock.calls[0]?.[0]
    expect(notificationData).toBeDefined()
    expect(notificationData.durationMins).toBe(360)
    expect(notificationData.carClassName).toBe('GT3')
    expect(notificationData.carClassId).toBe('class-1')

    const embed = buildRegistrationEmbed(notificationData, 'Test App', {
      includeRegisteredDrivers: true,
    })
    expect(embed.description).toContain('⏱️ 6h')
    expect(embed.description).toContain('<@discord-1>')
    expect(embed.description).toContain('<@discord-team>')
    expect(embed.description).toContain('Manual Unassigned')
    expect(embed.description).not.toContain('LMP2 Driver')
    expect(embed.description).not.toContain('<@discord-lmp2>')
    expect(embed.description).toContain('📝 **How to Sign Up**')
    expect(embed.description).toContain(
      '[event page](http://localhost:3000/events?eventId=event-123)'
    )
  })

  it('uses normalized NEXTAUTH_URL in registration notification How to Sign Up link when set', async () => {
    process.env.NEXTAUTH_URL = 'https://planner.example.com/'
    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'existing-thread-id',
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)
    expect(result).toEqual({ message: 'Success' })

    const notificationData = vi.mocked(sendRegistrationNotification).mock.calls[0]?.[0]
    expect(notificationData?.eventUrl).toBe('https://planner.example.com/events?eventId=event-123')

    const embed = buildRegistrationEmbed(notificationData, 'Test App', {
      includeRegisteredDrivers: true,
    })
    expect(embed.description).toContain('📝 **How to Sign Up**')
    expect(embed.description).toContain(
      '[event page](https://planner.example.com/events?eventId=event-123)'
    )
  })

  it('falls back to localhost event URL in registration notification when NEXTAUTH_URL is unset', async () => {
    delete process.env.NEXTAUTH_URL
    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })
    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'existing-thread-id',
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, formData)
    expect(result).toEqual({ message: 'Success' })

    const notificationData = vi.mocked(sendRegistrationNotification).mock.calls[0]?.[0]
    expect(notificationData?.eventUrl).toBe('http://localhost:3000/events?eventId=event-123')

    const embed = buildRegistrationEmbed(notificationData, 'Test App', {
      includeRegisteredDrivers: true,
    })
    expect(embed.description).toContain('📝 **How to Sign Up**')
    expect(embed.description).toContain(
      '[event page](http://localhost:3000/events?eventId=event-123)'
    )
  })
})

describe('adminRegisterDriver', () => {
  const FIXED_TIME = new Date('2026-02-10T12:00:00Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(FIXED_TIME)
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(prisma.race.findFirst).mockResolvedValue(null)
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      { id: 'race-123', startTime: new Date('2026-02-11T20:00:00Z'), registrations: [] },
    ])
    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      discordTeamsThreadId: null,
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })
    mockResolvedPartial(prisma.event.update, {})
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'new-event-thread-id',
    })
    vi.mocked(sendRegistrationNotification).mockResolvedValue(true)
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'test-guild-id'
    // CRITICAL: Mock fetch to prevent real API calls to Discord
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
    vi.unstubAllGlobals()
  })

  it('refreshes team notification when adding a driver after teams are assigned', async () => {
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: true,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    })
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-123',
      startTime: new Date('2026-02-11T20:00:00Z'),
      discordTeamsSnapshot: {},
      event: {
        id: 'event-123',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: 'Endurance',
        tempValue: 75,
        precipChance: 10,
        discordTeamsThreadId: 'event-thread-id',
        discordTeamThreads: {},
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    })

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartialOnce(prisma.user.findUnique, { id: 'user-2' })
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-created' })
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findFirst, {
      id: 'reg-created',
      user: {
        name: 'New Driver',
        image: null,
        accounts: [{ providerAccountId: 'discord-2' }],
        racerStats: [],
      },
      carClass: { name: 'GT3', shortName: 'GT3' },
      team: null,
      manualDriver: null,
      race: {
        startTime: new Date('2026-02-11T20:00:00Z'),
        event: {
          id: 'event-123',
          name: 'GT3 Challenge',
          track: 'Spa',
          trackConfig: 'Endurance',
          tempValue: 75,
          precipChance: 10,
        },
      },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-created',
        teamId: null,
        team: null,
        user: {
          name: 'New Driver',
          accounts: [{ providerAccountId: 'discord-2' }],
          racerStats: [],
        },
        manualDriver: null,
        carClass: { name: 'GT3', shortName: 'GT3' },
      },
    ])

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('userId', 'user-2')
    formData.set('carClassId', 'class-1')

    const result = await adminRegisterDriver({ message: '' }, formData)

    expect(result.message).toBe('Success')
    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { raceId: 'race-123' },
      })
    )
    expect(createOrUpdateEventThread).toHaveBeenCalled()
  })

  it('creates a new event discussion thread when admin registers first driver', async () => {
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    })

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartialOnce(prisma.user.findUnique, { id: 'user-2' })
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-created' })
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findFirst, {
      id: 'reg-created',
      user: {
        name: 'New Driver',
        image: 'https://example.com/avatar.jpg',
        accounts: [{ providerAccountId: 'discord-123' }],
        racerStats: [],
      },
      race: {
        startTime: new Date('2026-02-11T20:00:00Z'),
        event: {
          id: 'event-123',
          name: 'GT3 Challenge',
          track: 'Spa',
          trackConfig: 'Endurance',
          tempValue: 75,
          precipChance: 10,
        },
      },
      carClass: { name: 'GT3', shortName: 'GT3' },
      team: null,
      manualDriver: null,
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('userId', 'user-2')
    formData.set('carClassId', 'class-1')

    const result = await adminRegisterDriver({ message: '' }, formData)

    expect(result.message).toBe('Success')
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        threadId: undefined,
      })
    )
    // Should persist new thread ID on Event
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-123' },
      data: { discordTeamsThreadId: 'new-event-thread-id' },
    })
    // Should send registration notification for first registration (fixes #94)
    expect(sendRegistrationNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'new-event-thread-id',
        guildId: 'test-guild-id',
      })
    )
  })

  it('reuses existing event discussion thread when admin registers driver', async () => {
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    })

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartialOnce(prisma.user.findUnique, { id: 'user-2' })
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-created' })
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findFirst, {
      id: 'reg-created',
      user: {
        name: 'New Driver',
        image: 'https://example.com/avatar.jpg',
        accounts: [{ providerAccountId: 'discord-123' }],
        racerStats: [],
      },
      race: {
        startTime: new Date('2026-02-11T20:00:00Z'),
        event: {
          id: 'event-123',
          name: 'GT3 Challenge',
          track: 'Spa',
          trackConfig: 'Endurance',
          durationMins: 160,
          tempValue: 75,
          precipChance: 10,
        },
      },
      carClass: { name: 'GT3', shortName: 'GT3' },
      team: null,
      manualDriver: null,
    })

    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
    })

    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'existing-thread-id',
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('userId', 'user-2')
    formData.set('carClassId', 'class-1')

    const result = await adminRegisterDriver({ message: '' }, formData)

    expect(result.message).toBe('Success')
    expect(createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'GT3 Challenge',
        durationMins: 160,
        threadId: 'existing-thread-id',
      })
    )
    expect(sendRegistrationNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userName: 'New Driver',
        eventName: 'GT3 Challenge',
        durationMins: 160,
        threadId: 'existing-thread-id',
        guildId: 'test-guild-id',
      })
    )
  })

  it('includes existing team-assigned drivers in Racers in Class when admin registers driver and shortName differs from name', async () => {
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    })

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartialOnce(prisma.user.findUnique, { id: 'user-2' })
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-created' })
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findFirst, {
      id: 'reg-created',
      carClassId: 'class-1',
      user: {
        name: 'New Driver',
        image: null,
        accounts: [{ providerAccountId: 'discord-new' }],
        racerStats: [],
      },
      race: {
        startTime: new Date('2026-02-11T20:00:00Z'),
        event: {
          id: 'event-123',
          name: 'GT3 Challenge',
          track: 'Spa',
          trackConfig: 'Endurance',
          tempValue: 75,
          precipChance: 10,
        },
      },
      carClass: { id: 'class-1', name: 'GT3 Class', shortName: 'GT3' },
      team: null,
      manualDriver: null,
    })

    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-team-driver',
        carClassId: 'class-1',
        teamId: 'team-alpha',
        carClass: { name: 'GT3 Class', shortName: 'GT3' },
        user: {
          name: 'Team Driver',
          image: null,
          accounts: [{ providerAccountId: 'discord-team' }],
        },
        manualDriver: null,
      },
    ])

    mockResolvedPayload<EventWithRacesPayload | null>(prisma.event.findUnique, {
      id: 'event-123',
      name: 'GT3 Challenge',
      discordTeamsThreadId: 'existing-thread-id',
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3 Class' }],
      customCarClasses: [],
    })

    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'existing-thread-id',
    })

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('userId', 'user-2')
    formData.set('carClassId', 'class-1')

    const result = await adminRegisterDriver({ message: '' }, formData)
    expect(result.message).toBe('Success')

    const notificationData = vi.mocked(sendRegistrationNotification).mock.calls[0]?.[0]
    expect(notificationData).toBeDefined()
    expect(notificationData.carClassName).toBe('GT3')
    expect(notificationData.carClassId).toBe('class-1')

    const embed = buildRegistrationEmbed(notificationData, 'Test App', {
      includeRegisteredDrivers: true,
    })
    expect(embed.description).toContain('<@discord-new>')
    expect(embed.description).toContain('<@discord-team>')
    expect(embed.description).toContain('📝 **How to Sign Up**')
    expect(embed.description).toContain(
      '[event page](http://localhost:3000/events?eventId=event-123)'
    )
    expect(prisma.registration.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-2',
        raceId: 'race-123',
        carClassId: 'class-1',
        teamId: null,
      },
    })
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('registers a manual driver with teamId: null without issuing a redundant registration.update', async () => {
    mockResolvedPayloadOnce<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T20:00:00Z'),
      endTime: new Date('2026-02-12T20:00:00Z'),
      eventId: 'event-123',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        carClasses: [{ id: 'class-1' }],
      },
    })

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null)
    mockResolvedPartial(prisma.manualDriver.findUnique, { id: 'manual-1' })
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.create, { id: 'reg-manual-1' })
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findFirst, {
      id: 'reg-manual-1',
      user: null,
      manualDriver: { name: 'Guest Driver', image: '', irating: 1800 },
      carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
      team: null,
      race: {
        startTime: new Date('2026-02-11T20:00:00Z'),
        event: {
          id: 'event-123',
          name: 'GT3 Challenge',
          track: 'Spa',
          trackConfig: 'Endurance',
          tempValue: 75,
          precipChance: 10,
        },
      },
    })
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const formData = new FormData()
    formData.set('raceId', 'race-123')
    formData.set('userId', 'manual-1')
    formData.set('carClassId', 'class-1')

    const result = await adminRegisterDriver({ message: '' }, formData)

    expect(result.message).toBe('Success')
    expect(prisma.registration.create).toHaveBeenCalledWith({
      data: {
        manualDriverId: 'manual-1',
        raceId: 'race-123',
        carClassId: 'class-1',
        teamId: null,
      },
    })
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })
})

describe('updateRegistrationCarClass', () => {
  it('allows non-admin unassigned users to swap class after teams are assigned and notifies event thread', async () => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'user-1', role: UserRole.USER, name: 'Driver One' } })
    )
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: null,
      raceId: 'race-1',
      user: { name: 'Driver One' },
      race: {
        teamsAssigned: true,
        endTime: new Date('2027-01-01T12:00:00Z'),
        startTime: new Date('2027-01-01T10:00:00Z'),
        eventId: 'event-1',
        maxDriversPerTeam: null,
        teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
        event: {
          discordTeamsThreadId: 'thread-1',
          carClasses: [{ id: 'class-1' }, { id: 'class-2' }],
        },
      },
      carClass: {
        id: 'class-1',
        name: 'Old Class',
      },
    })
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPartial(prisma.carClass.findUnique, {
      id: 'class-2',
      name: 'New Class',
    })

    const formData = new FormData()
    formData.set('registrationId', 'reg-1')
    formData.set('carClassId', 'class-2')

    const result = await updateRegistrationCarClass({ message: '', timestamp: 0 }, formData)

    expect(result.message).toBe('Success')
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: { carClassId: 'class-2', teamId: null, raceTeamId: null },
    })
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'thread-1',
      [
        {
          type: 'teamClassChanged',
          teamName: 'Unassigned',
          fromClass: 'Old Class',
          toClass: 'New Class',
          drivers: ['Driver One'],
        },
      ],
      expect.any(String),
      'Driver One',
      new Date('2027-01-01T10:00:00Z')
    )
  })
})

describe('saveRaceEdits - Discord thread validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') })
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.event.update, {})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('prevents renaming team when Discord thread exists for this race', async () => {
    const mockSession = makeSession({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      expires: '2026-12-31T23:59:59.999Z',
    })

    asAuthMock(auth).mockResolvedValue(mockSession)

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2026-03-01T20:00:00Z'),
      endTime: new Date('2026-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 3,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: {
        discordTeamThreads: { 'race-1': { 'team-1': 'thread-123' } },
      },
    })

    // Mock existing teams
    mockResolvedPartial(prisma.team.findMany, [
      {
        id: 'team-1',
        name: 'Original Team Name',
        iracingTeamId: 1001,
      },
    ])

    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.registration.findFirst).mockResolvedValue(null)

    const formData = new FormData()
    formData.set('raceId', 'race-1')
    formData.set('maxDriversPerTeam', '3')
    formData.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    formData.set('applyRebalance', 'false')
    formData.set('registrationUpdates', '[]')
    formData.set('newTeams', '[]')
    formData.set('pendingAdditions', '[]')
    formData.set('pendingDrops', '[]')
    formData.set('teamNameOverrides', JSON.stringify({ 'team-1': 'New Team Name' }))

    const result = await saveRaceEdits(formData)

    expect(result.message).toBe(
      'Cannot rename team: Discord thread already exists for this team. Team names are immutable after thread creation to prevent confusion.'
    )
    expect(prisma.team.update).not.toHaveBeenCalled()
  })

  it('allows moving drivers between teams even when source team has Discord thread', async () => {
    const mockSession = makeSession({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      expires: '2026-12-31T23:59:59.999Z',
    })

    asAuthMock(auth).mockResolvedValue(mockSession)

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2026-03-01T20:00:00Z'),
      endTime: new Date('2026-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 3,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: {
        discordTeamThreads: { 'race-1': { 'team-1': 'thread-123' } },
      },
    })

    // Mock existing registration with team-1 assigned
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        userId: 'user-1',
        raceId: 'race-1',
        teamId: 'team-1', // Current team (has thread)
      },
    ])

    vi.mocked(prisma.registration.findFirst).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPartial(prisma.race.update, {})

    const formData = new FormData()
    formData.set('raceId', 'race-1')
    formData.set('maxDriversPerTeam', '3')
    formData.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    formData.set('applyRebalance', 'false')
    formData.set(
      'registrationUpdates',
      JSON.stringify([
        {
          id: 'reg-1',
          carClassId: 'class-1',
          teamId: 'team-2', // Moving to team-2 (allowed - drivers can move between teams)
        },
      ])
    )
    formData.set('newTeams', '[]')
    formData.set('pendingAdditions', '[]')
    formData.set('pendingDrops', '[]')
    formData.set('teamNameOverrides', '{}')

    await saveRaceEdits(formData)

    // Should allow the update - drivers can move between teams
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        carClassId: 'class-1',
        teamId: 'team-2',
        raceTeamId: 'rt-race-1-team-2',
      },
    })
  })

  it('allows keeping the same team assignment when thread exists', async () => {
    const mockSession = makeSession({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      expires: '2026-12-31T23:59:59.999Z',
    })

    asAuthMock(auth).mockResolvedValue(mockSession)

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2026-03-01T20:00:00Z'),
      endTime: new Date('2026-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 3,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: {
        discordTeamThreads: { 'race-1': { 'team-1': 'thread-123' } },
      },
    })

    // Mock existing registration with team-1 assigned
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        userId: 'user-1',
        raceId: 'race-1',
        teamId: 'team-1', // Current team
      },
    ])

    vi.mocked(prisma.registration.findFirst).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPartial(prisma.race.update, {})

    const formData = new FormData()
    formData.set('raceId', 'race-1')
    formData.set('maxDriversPerTeam', '3')
    formData.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    formData.set('applyRebalance', 'false')
    formData.set(
      'registrationUpdates',
      JSON.stringify([
        {
          id: 'reg-1',
          carClassId: 'class-1',
          teamId: 'team-1', // Keeping same team (allowed)
        },
      ])
    )
    formData.set('newTeams', '[]')
    formData.set('pendingAdditions', '[]')
    formData.set('pendingDrops', '[]')
    formData.set('teamNameOverrides', '{}')

    await saveRaceEdits(formData)

    // Should allow the update
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        carClassId: 'class-1',
        teamId: 'team-1',
        raceTeamId: 'rt-race-1-team-1',
      },
    })
  })

  it('allows removing driver from team (to unassigned) even when thread exists', async () => {
    const mockSession = makeSession({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      expires: '2026-12-31T23:59:59.999Z',
    })

    asAuthMock(auth).mockResolvedValue(mockSession)

    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2026-03-01T20:00:00Z'),
      endTime: new Date('2026-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 3,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: {
        discordTeamThreads: { 'race-1': { 'team-1': 'thread-123' } },
      },
    })

    // Mock existing registration with team-1 assigned
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        userId: 'user-1',
        raceId: 'race-1',
        teamId: 'team-1', // Current team (has thread)
      },
    ])

    vi.mocked(prisma.registration.findFirst).mockResolvedValue(null)
    mockResolvedPartial(prisma.registration.update, {})
    mockResolvedPartial(prisma.race.update, {})

    const formData = new FormData()
    formData.set('raceId', 'race-1')
    formData.set('maxDriversPerTeam', '3')
    formData.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    formData.set('applyRebalance', 'false')
    formData.set(
      'registrationUpdates',
      JSON.stringify([
        {
          id: 'reg-1',
          carClassId: 'class-1',
          teamId: null, // Removing from team (should be allowed)
        },
      ])
    )
    formData.set('newTeams', '[]')
    formData.set('pendingAdditions', '[]')
    formData.set('pendingDrops', '[]')
    formData.set('teamNameOverrides', '{}')

    const result = await saveRaceEdits(formData)

    // Should allow the update (removing from team is always allowed)
    expect(result.message).not.toBe(
      'Cannot change team assignment: Discord thread already exists for this team'
    )
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        carClassId: 'class-1',
        teamId: null,
        raceTeamId: null,
      },
    })
  })
})

// Regression test for df3 investigation:
// The teamsAssigned gate in updateRaceSettings blocked createOrUpdateEventThread
// from being called when a race had only unassigned drivers (teamsAssigned=false).
// The gate was removed so the event thread is always created/updated on team picker save.
describe('saveRaceEdits - event thread for unassigned-only races', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.event.update, {})
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'guild-123'
  })

  afterEach(() => {
    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
  })

  it('creates event thread even when all drivers are unassigned (teamsAssigned=false)', async () => {
    const adminSession = makeSession({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      expires: '2099-12-31T23:59:59.999Z',
    })
    asAuthMock(auth).mockResolvedValue(adminSession)

    const raceWithEvent: DeepPartial<RaceWithEventPayload> = {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      event: {
        id: 'event-1',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: null,
        tempValue: null,
        precipChance: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
      },
    }

    // Both saveRaceEdits and loadRaceAssignmentData call race.findUnique
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, raceWithEvent)
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        userId: 'user-1',
        teamId: null,
        team: null,
        carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
        user: {
          name: 'User 1',
          accounts: [{ providerAccountId: 'discord-1' }],
          racerStats: [],
        },
        manualDriver: null,
        manualDriverId: null,
      },
    ])
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('maxDriversPerTeam', '')
    fd.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd.set('applyRebalance', 'false')
    fd.set('registrationUpdates', '[]')
    fd.set('newTeams', '[]')
    fd.set('pendingAdditions', '[]')
    fd.set('pendingDrops', '[]')
    fd.set('teamNameOverrides', '{}')

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    // Event thread must be created even when no teams are assigned
    expect(createOrUpdateEventThread).toHaveBeenCalled()
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: {
        discordTeamsThreadId: 'event-thread-1',
        discordTeamThreads: {},
      },
    })
    expect(postRosterChangeNotifications).not.toHaveBeenCalled()
  })
})

describe('saveRaceEdits - registration operations', () => {
  const adminSession = makeSession({
    user: { id: 'admin-1', role: UserRole.ADMIN },
    expires: '2099-12-31T23:59:59.999Z',
  })

  const mockRace: DeepPartial<RaceWithEventPayload> = {
    id: 'race-1',
    startTime: new Date('2099-03-01T20:00:00Z'),
    endTime: new Date('2099-03-01T22:00:00Z'),
    eventId: 'event-1',
    maxDriversPerTeam: null,
    teamsAssigned: false,
    discordTeamsSnapshot: null,
    event: {
      discordTeamThreads: null,
    },
  }

  const baseFormData = () => {
    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('maxDriversPerTeam', '')
    fd.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd.set('applyRebalance', 'false')
    fd.set('registrationUpdates', '[]')
    fd.set('newTeams', '[]')
    fd.set('pendingAdditions', '[]')
    fd.set('pendingDrops', '[]')
    fd.set('teamNameOverrides', '{}')
    return fd
  }

  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, mockRace)
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.registration.deleteMany).mockResolvedValue({ count: 0 })
    vi.mocked(prisma.registration.createMany).mockResolvedValue({ count: 0 })
    mockResolvedPartial(prisma.registration.update, {})
    vi.mocked(prisma.user.findMany).mockResolvedValue([])
    vi.mocked(prisma.manualDriver.findMany).mockResolvedValue([])
  })

  it('uses deleteMany with raceId filter for pending drops instead of individual deletes', async () => {
    const fd = baseFormData()
    fd.set('pendingDrops', JSON.stringify(['reg-1', 'reg-2']))

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.registration.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['reg-1', 'reg-2'] }, raceId: 'race-1' },
    })
    expect(prisma.registration.delete).not.toHaveBeenCalled()
  })

  it('uses createMany for new user additions instead of individual creates', async () => {
    mockResolvedPartial(prisma.user.findMany, [{ id: 'user-1' }])

    const fd = baseFormData()
    fd.set(
      'pendingAdditions',
      JSON.stringify([{ userId: 'user-1', carClassId: 'class-1', teamId: 'team-1' }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.registration.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'user-1',
          raceId: 'race-1',
          carClassId: 'class-1',
          teamId: 'team-1',
          raceTeamId: 'rt-race-1-team-1',
        },
      ],
    })
    expect(prisma.registration.create).not.toHaveBeenCalled()
  })

  it('batches multiple new additions into a single createMany call', async () => {
    mockResolvedPartial(prisma.user.findMany, [{ id: 'user-1' }, { id: 'user-2' }])

    const fd = baseFormData()
    fd.set(
      'pendingAdditions',
      JSON.stringify([
        { userId: 'user-1', carClassId: 'class-1', teamId: 'team-1' },
        { userId: 'user-2', carClassId: 'class-1', teamId: 'team-1' },
      ])
    )

    await saveRaceEdits(fd)

    expect(prisma.registration.createMany).toHaveBeenCalledTimes(1)
    expect(prisma.registration.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'user-1',
          raceId: 'race-1',
          carClassId: 'class-1',
          teamId: 'team-1',
          raceTeamId: 'rt-race-1-team-1',
        },
        {
          userId: 'user-2',
          raceId: 'race-1',
          carClassId: 'class-1',
          teamId: 'team-1',
          raceTeamId: 'rt-race-1-team-1',
        },
      ],
    })
  })

  it('updates existing registration when adding a driver already registered for the race', async () => {
    mockResolvedPartial(prisma.user.findMany, [{ id: 'user-1' }])
    // user-1 already has 'reg-existing' in this race
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-existing', userId: 'user-1', raceId: 'race-1' },
    ])

    const fd = baseFormData()
    fd.set(
      'pendingAdditions',
      JSON.stringify([{ userId: 'user-1', carClassId: 'class-2', teamId: 'team-1' }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-existing' },
      data: { carClassId: 'class-2', teamId: 'team-1', raceTeamId: 'rt-race-1-team-1' },
    })
    expect(prisma.registration.createMany).not.toHaveBeenCalled()
  })

  it('skips race settings update and rebalancing for non-admin users', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-1', userId: 'user-1', raceId: 'race-1', teamId: null },
    ])

    const fd = baseFormData()
    fd.set('maxDriversPerTeam', '3')
    fd.set('applyRebalance', 'true')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-1', teamId: null }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.race.update).not.toHaveBeenCalled()
  })

  it('preserves teamsAssigned=true in DB when admin saves with no team assignments in this request', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      ...mockRace,
      teamsAssigned: true,
    })

    const fd = baseFormData()
    fd.set('maxDriversPerTeam', '3')

    await saveRaceEdits(fd)

    expect(prisma.race.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ teamsAssigned: true }),
      })
    )
  })

  it('runs rebalancing before updating race settings when applyRebalance is true', async () => {
    const calls: string[] = []

    mockPrismaImplementation<Prisma.RegistrationFindManyArgs | undefined, RegistrationPayload[]>(
      prisma.registration.findMany,
      async (query) => {
        if (query?.distinct) {
          calls.push('loadCarClassIds')
        }
        return []
      }
    )
    mockPrismaImplementation<Prisma.RaceUpdateArgs, Prisma.RaceGetPayload<Record<string, never>>>(
      prisma.race.update,
      async () => {
        calls.push('race.update')
        return {}
      }
    )

    const fd = baseFormData()
    fd.set('maxDriversPerTeam', '3')
    fd.set('applyRebalance', 'true')

    await saveRaceEdits(fd)

    expect(calls).toContain('loadCarClassIds')
    expect(calls).toContain('race.update')
    expect(calls.indexOf('loadCarClassIds')).toBeLessThan(calls.indexOf('race.update'))
  })

  it('pre-generates UUIDs for new teams in a single createMany without a follow-up team.findMany', async () => {
    mockResolvedPartial(prisma.team.findMany, [
      { id: 'existing-team-1', name: 'New Squad', iracingTeamId: -100 },
    ])
    vi.mocked(prisma.team.createMany).mockResolvedValue({ count: 1 })
    mockResolvedPartial(prisma.user.findMany, [{ id: 'user-1' }])

    const fd = baseFormData()
    fd.set('newTeams', JSON.stringify([{ id: 'temp-team-1', name: 'New Squad' }]))
    fd.set(
      'pendingAdditions',
      JSON.stringify([{ userId: 'user-1', carClassId: 'class-1', teamId: 'temp-team-1' }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.team.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ iracingTeamId: expect.anything() }),
      })
    )
    expect(prisma.team.createMany).toHaveBeenCalledTimes(1)

    const createManyArg = vi.mocked(prisma.team.createMany).mock.calls[0]?.[0]
    const createdTeams = Array.isArray(createManyArg?.data) ? createManyArg.data : []
    expect(createdTeams).toHaveLength(1)
    const createdTeam = createdTeams[0]
    expect(createdTeam.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    )
    expect(createdTeam.name).toBe('New Squad 2')
    expect(createdTeam.iracingTeamId).toBeLessThan(0)
    expect(createdTeam.isManualPlaceholder).toBe(true)

    expect(prisma.registration.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'user-1',
          raceId: 'race-1',
          carClassId: 'class-1',
          teamId: createdTeam.id,
          raceTeamId: `rt-race-1-${createdTeam.id}`,
        },
      ],
    })
  })
})

describe('saveRaceEdits - drop notifications for unassigned racers (issue #160)', () => {
  const adminSession = makeSession({
    user: { id: 'admin-1', name: 'Admin One', role: UserRole.ADMIN },
    expires: '2099-12-31T23:59:59.999Z',
  })

  const raceStartTime = new Date('2099-03-01T20:00:00Z')
  const raceEndTime = new Date('2099-03-01T22:00:00Z')

  const makeRaceWithEvent = (
    overrides: DeepPartial<RaceWithEventPayload> = {}
  ): DeepPartial<RaceWithEventPayload> => {
    const { event: eventOverrides, ...raceOverrides } = overrides
    return {
      id: 'race-1',
      startTime: raceStartTime,
      endTime: raceEndTime,
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      ...raceOverrides,
      event: {
        id: 'event-1',
        name: 'GT3 Challenge',
        track: 'Spa',
        trackConfig: null,
        tempValue: null,
        precipChance: null,
        discordTeamsThreadId: 'event-thread-1',
        discordTeamThreads: null,
        carClasses: [{ name: 'GT3' }, { name: 'LMP2' }],
        customCarClasses: [],
        ...(eventOverrides ?? {}),
      },
    }
  }

  const makeFormData = (overrides: Record<string, string> = {}) => {
    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('maxDriversPerTeam', '')
    fd.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd.set('applyRebalance', 'false')
    fd.set('registrationUpdates', '[]')
    fd.set('newTeams', '[]')
    fd.set('pendingAdditions', '[]')
    fd.set('pendingDrops', '[]')
    fd.set('teamNameOverrides', '{}')
    for (const [k, v] of Object.entries(overrides)) {
      fd.set(k, v)
    }
    return fd
  }

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXTAUTH_URL = 'http://localhost:3000'
    process.env.DISCORD_GUILD_ID = 'guild-123'
    process.env.DISCORD_BOT_TOKEN = 'bot-token-123'
    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.event.update, {})
    vi.mocked(prisma.registration.deleteMany).mockResolvedValue({ count: 1 })
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
  })

  afterEach(() => {
    delete process.env.NEXTAUTH_URL
    delete process.env.DISCORD_GUILD_ID
    delete process.env.DISCORD_BOT_TOKEN
  })

  it('posts drop notification to event thread and keeps discordTeamsSnapshot unset when dropping sole unassigned racer on first save', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, makeRaceWithEvent())
    // 1st call: pre-drop lookup in processRegistrationEdits
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-unassigned-1',
        userId: 'user-1',
        manualDriverId: null,
        teamId: null,
        team: null,
        user: { name: 'User 1' },
        manualDriver: null,
        carClass: { id: 'class-gt3', name: 'Grand Touring 3', shortName: 'GT3' },
      },
    ])
    // 2nd call: post-drop registrations in loadRaceAssignmentData (now empty)
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [])

    const fd = makeFormData({
      pendingDrops: JSON.stringify(['reg-unassigned-1']),
    })

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(createOrUpdateEventThread).toHaveBeenCalled()
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'User 1',
          fromTeam: 'Unassigned',
          carClassName: 'GT3',
          stillRegisteredCount: 0,
        },
      ],
      'bot-token-123',
      'Admin One',
      raceStartTime,
      {},
      expect.any(Map),
      [],
      {}
    )

    // Snapshot remains unset (not {}) when first save leaves zero registrations
    const snapshotUpdateCall = vi
      .mocked(prisma.race.update)
      .mock.calls.find((call) => 'discordTeamsSnapshot' in (call[0]?.data ?? {}))
    expect(snapshotUpdateCall).toBeUndefined()
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: {
        discordTeamsThreadId: 'event-thread-1',
        discordTeamThreads: {},
      },
    })
  })

  it('posts drop notification for dropped unassigned racer when other drivers remain on first save', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, makeRaceWithEvent())
    mockResolvedPartial(prisma.team.findMany, [{ id: 'team-1', name: 'Team One', alias: null }])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    mockResolvedPartial(prisma.registration.update, {})

    // 1st call: pre-drop lookup in processRegistrationEdits
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-drop',
        userId: 'user-drop',
        manualDriverId: null,
        teamId: null,
        team: null,
        user: { name: 'Dropped Driver' },
        manualDriver: null,
        carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
      },
    ])
    // 2nd call: loadRegistrationsByIds for updates in processRegistrationEdits
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-keep', userId: 'user-keep', raceId: 'race-1', teamId: null },
    ])
    // 3rd call: post-edit registrations in loadRaceAssignmentData
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-keep',
        userId: 'user-keep',
        manualDriverId: null,
        carClassId: 'class-gt3',
        teamId: 'team-1',
        team: { id: 'team-1', name: 'Team One', alias: null },
        carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
        user: {
          name: 'Kept Driver',
          accounts: [{ providerAccountId: 'discord-keep' }],
          racerStats: [],
        },
        manualDriver: null,
      },
    ])

    const fd = makeFormData({
      pendingDrops: JSON.stringify(['reg-drop']),
      registrationUpdates: JSON.stringify([
        { id: 'reg-keep', carClassId: 'class-gt3', teamId: 'team-1' },
      ]),
    })

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'Dropped Driver',
          fromTeam: 'Unassigned',
          carClassName: 'GT3',
          stillRegisteredCount: 0,
        },
      ],
      'bot-token-123',
      'Admin One',
      raceStartTime,
      { 'team-1': 'team-thread-1' },
      expect.any(Map),
      ['team-thread-1'],
      { 'team-1': ['discord-keep'] }
    )
  })

  it('emits dropped roster change when dropping an unassigned racer who signed up after discordTeamsSnapshot was saved', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(
      prisma.race.findUnique,
      makeRaceWithEvent({
        teamsAssigned: true,
        event: {
          discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
        },
        discordTeamsSnapshot: {
          'reg-existing': {
            teamId: 'team-1',
            driverName: 'Existing Driver',
            carClassId: 'class-gt3',
            carClassName: 'GT3',
          },
        },
      })
    )
    mockResolvedPartial(prisma.team.findMany, [{ id: 'team-1', name: 'Team One', alias: null }])
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })

    // 1st call: pre-drop lookup in processRegistrationEdits (new signup not in snapshot)
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-late-signup',
        userId: 'user-late',
        manualDriverId: null,
        teamId: null,
        team: null,
        user: { name: 'Late Signup' },
        manualDriver: null,
        carClass: { id: 'class-lmp2', name: 'LMP2', shortName: 'LMP2' },
      },
    ])
    // 2nd call: post-drop registrations in loadRaceAssignmentData
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-existing',
        userId: 'user-existing',
        manualDriverId: null,
        carClassId: 'class-gt3',
        teamId: 'team-1',
        team: { id: 'team-1', name: 'Team One', alias: null },
        carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
        user: {
          name: 'Existing Driver',
          accounts: [{ providerAccountId: 'discord-existing' }],
          racerStats: [],
        },
        manualDriver: null,
      },
    ])

    const fd = makeFormData({
      pendingDrops: JSON.stringify(['reg-late-signup']),
    })

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'Late Signup',
          fromTeam: 'Unassigned',
          carClassName: 'LMP2',
          stillRegisteredCount: 0,
        },
      ],
      'bot-token-123',
      'Admin One',
      raceStartTime,
      { 'team-1': 'team-thread-1' },
      expect.any(Map),
      [],
      {}
    )
  })

  it('populates stillRegisteredCount across sibling timeslots when dropping a racer in Team Picker (#147 parity)', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(
      prisma.race.findUnique,
      makeRaceWithEvent({
        teamsAssigned: true,
        discordTeamsSnapshot: {
          'reg-unassigned-1': {
            teamId: null,
            driverName: 'Multi-Slot Driver',
            carClassId: 'class-gt3',
            carClassName: 'GT3',
          },
        },
      })
    )
    mockResolvedPayload<RaceListItemPayload[]>(prisma.race.findMany, [
      {
        id: 'race-2',
        startTime: new Date('2099-03-02T02:00:00Z'),
        teamsAssigned: false,
      },
      {
        id: 'race-3',
        startTime: new Date('2099-03-02T08:00:00Z'),
        teamsAssigned: false,
      },
    ])

    // 1st call: pre-drop lookup in processRegistrationEdits
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-unassigned-1',
        userId: 'user-multi',
        manualDriverId: null,
        teamId: null,
        team: null,
        user: { name: 'Multi-Slot Driver' },
        manualDriver: null,
        carClass: { id: 'class-gt3', name: 'GT3', shortName: 'GT3' },
      },
    ])
    // 2nd call: post-drop registrations in loadRaceAssignmentData
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [])
    // 3rd call: sibling registrations count for dropped userId
    mockResolvedPayloadOnce<RegistrationPayload[]>(prisma.registration.findMany, [
      { userId: 'user-multi' },
      { userId: 'user-multi' },
    ])

    const fd = makeFormData({
      pendingDrops: JSON.stringify(['reg-unassigned-1']),
    })

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(postRosterChangeNotifications).toHaveBeenCalledWith(
      'event-thread-1',
      [
        {
          type: 'dropped',
          driverName: 'Multi-Slot Driver',
          fromTeam: 'Unassigned',
          carClassName: 'GT3',
          stillRegisteredCount: 2,
        },
      ],
      'bot-token-123',
      'Admin One',
      raceStartTime,
      {},
      expect.any(Map),
      [],
      {}
    )
  })
})

describe('authorization hardening (saveRaceEdits & updateRegistrationRaceTime)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('blocks non-admin from changing teamId in saveRaceEdits', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      event: { carClasses: [{ id: 'class-1' }] },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-1', userId: 'user-1', raceId: 'race-1', teamId: null },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-1', teamId: 'team-secret' }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Only admins can modify team assignments')
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('blocks non-admin from editing a race where teamsAssigned is true in saveRaceEdits', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: { carClasses: [{ id: 'class-1' }] },
    })

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-1', teamId: null }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Teams are already assigned for this race')
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('blocks non-admin from assigning an out-of-event carClassId in saveRaceEdits', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      event: { carClasses: [{ id: 'class-1' }] },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-1', userId: 'user-1', raceId: 'race-1', teamId: null },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-other-event', teamId: null }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Invalid car class for this event')
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('blocks moving a registration to a race in a different event in updateRegistrationRaceTime', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      carClassId: 'class-1',
      race: {
        id: 'race-1',
        eventId: 'event-1',
        teamsAssigned: false,
        endTime: new Date('2099-03-01T22:00:00Z'),
      },
    })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2099-03-02T20:00:00Z'),
      endTime: new Date('2099-03-02T22:00:00Z'),
      eventId: 'event-OTHER',
      teamsAssigned: false,
      maxDriversPerTeam: null,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    })

    const fd = new FormData()
    fd.set('registrationId', 'reg-1')
    fd.set('raceId', 'race-other-event')

    const result = await updateRegistrationRaceTime({ message: '' }, fd)

    expect(result.message).toBe('Target race must belong to the same event')
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('blocks non-admin from moving into a target race with teamsAssigned = true', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      carClassId: 'class-1',
      race: {
        id: 'race-1',
        eventId: 'event-1',
        teamsAssigned: false,
        endTime: new Date('2099-03-01T22:00:00Z'),
      },
    })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2099-03-01T23:00:00Z'),
      endTime: new Date('2099-03-02T01:00:00Z'),
      eventId: 'event-1',
      teamsAssigned: true,
      maxDriversPerTeam: null,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    })

    const fd = new FormData()
    fd.set('registrationId', 'reg-1')
    fd.set('raceId', 'race-locked')

    const result = await updateRegistrationRaceTime({ message: '' }, fd)

    expect(result.message).toBe('Teams are already assigned for the target race')
    expect(prisma.registration.update).not.toHaveBeenCalled()
  })

  it('rejects stale ADMIN JWT in saveRaceEdits when admin role was revoked in DB', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'demoted-admin', role: UserRole.ADMIN },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      event: { carClasses: [{ id: 'class-1' }] },
    })

    const fd = new FormData()
    fd.set('raceId', 'race-1')

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Teams are already assigned for this race')
    expect(prisma.race.update).not.toHaveBeenCalled()
  })

  it('blocks registerForRace when user has not linked an iRacing Customer ID', async () => {
    asAuthMock(auth).mockResolvedValue(makeSession({ user: { id: 'user-1', role: UserRole.USER } }))
    mockResolvedPayload<UserWithAccountsPayload | null>(prisma.user.findUnique, {
      expectationsVersion: 1,
      iracingCustomerId: null,
      name: 'No Cust ID',
      email: 'real@discord.test',
      image: null,
      accounts: [],
    })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-1',
        name: 'Event',
        discordTeamsThreadId: null,
        carClasses: [{ id: 'class-1' }],
      },
    })

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('carClassId', 'class-1')

    const result = await registerForRace({ message: '' }, fd)

    expect(result.message).toContain('iRacing Customer ID')
    expect(prisma.registration.create).not.toHaveBeenCalled()
  })

  it('rejects carClassId that does not belong to the event in registerForRace, updateRegistrationCarClass, and adminRegisterDriver', async () => {
    // 1. registerForRace
    asAuthMock(auth).mockResolvedValue(makeSession({ user: { id: 'user-1', role: UserRole.USER } }))
    mockResolvedPayload<UserWithAccountsPayload | null>(prisma.user.findUnique, {
      expectationsVersion: 1,
      iracingCustomerId: 123456,
      name: 'User 1',
      email: 'u1@discord.test',
      image: null,
      accounts: [],
    })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'event-1',
        name: 'Event',
        discordTeamsThreadId: null,
        carClasses: [{ id: 'class-gt3' }],
      },
    })

    const regFd = new FormData()
    regFd.set('raceId', 'race-1')
    regFd.set('carClassId', 'class-foreign')
    expect(await registerForRace({ message: '' }, regFd)).toEqual({
      message: 'Invalid car class for this event',
    })

    // 2. updateRegistrationCarClass
    mockResolvedPayload<RegistrationPayload | null>(prisma.registration.findUnique, {
      id: 'reg-1',
      userId: 'user-1',
      teamId: null,
      raceId: 'race-1',
      race: {
        teamsAssigned: false,
        startTime: new Date('2099-03-01T20:00:00Z'),
        endTime: new Date('2099-03-01T22:00:00Z'),
        eventId: 'event-1',
        event: { carClasses: [{ id: 'class-gt3' }] },
      },
    })
    const updateFd = new FormData()
    updateFd.set('registrationId', 'reg-1')
    updateFd.set('carClassId', 'class-foreign')
    const updateRes = await updateRegistrationCarClass({ message: '', timestamp: 0 }, updateFd)
    expect(updateRes.message).toBe('Invalid car class for this event')

    // 3. adminRegisterDriver
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      event: { carClasses: [{ id: 'class-gt3' }] },
    })
    const adminFd = new FormData()
    adminFd.set('raceId', 'race-1')
    adminFd.set('userId', 'user-2')
    adminFd.set('carClassId', 'class-foreign')
    const adminRes = await adminRegisterDriver({ message: '' }, adminFd)
    expect(adminRes.message).toBe('Invalid car class for this event')
  })

  it('rejects malformed Zod payloads in saveRaceEdits', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      event: { carClasses: [{ id: 'class-1' }] },
    })

    const badUpdatesFd = new FormData()
    badUpdatesFd.set('raceId', 'race-1')
    badUpdatesFd.set('registrationUpdates', JSON.stringify([{ id: 123, carClassId: '' }]))
    expect(await saveRaceEdits(badUpdatesFd)).toEqual({ message: 'Invalid registration updates' })

    const badDropsFd = new FormData()
    badDropsFd.set('raceId', 'race-1')
    badDropsFd.set('pendingDrops', JSON.stringify({ notAnArray: true }))
    expect(await saveRaceEdits(badDropsFd)).toEqual({ message: 'Invalid pending drops' })
  })

  it('redacts raw internal errors in saveRaceEdits instead of leaking them to callers', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    vi.mocked(prisma.race.findUnique).mockRejectedValue(
      new Error('Invalid prisma.race.findUnique() invocation: internal detail')
    )

    const fd = new FormData()
    fd.set('raceId', 'race-1')

    expect(await saveRaceEdits(fd)).toEqual({ message: 'Failed to save changes' })
  })
})

describe('registerForRace overlapping registration detection', () => {
  const FIXED_TIME = new Date('2026-02-10T12:00:00Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(FIXED_TIME)
    vi.stubGlobal('fetch', vi.fn())
    asAuthMock(auth).mockResolvedValue(makeSession({ user: { id: 'user-1', role: UserRole.USER } }))
    mockResolvedPayload<UserWithAccountsPayload | null>(prisma.user.findUnique, {
      expectationsVersion: 1,
      iracingCustomerId: 123456,
      name: 'User 1',
      email: 'user1@discord.test',
      image: null,
      accounts: [],
    })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      startTime: new Date('2026-02-11T12:00:00Z'),
      endTime: new Date('2026-02-11T18:00:00Z'),
      eventId: 'evt-spa',
      maxDriversPerTeam: null,
      teamsAssigned: false,
      teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      event: {
        id: 'evt-spa',
        name: 'Spa 6hr Endurance',
        track: 'Spa-Francorchamps',
        trackConfig: null,
        tempValue: null,
        precipChance: null,
        carClasses: [{ id: 'class-gt3' }],
      },
    })
    mockResolvedPartial(prisma.registration.create, { id: 'reg-spa-1' })
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.race.findMany).mockResolvedValue([])
    vi.mocked(createOrUpdateEventThread).mockResolvedValue({ ok: true, threadId: 't-1' })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('allows registration (non-blocking) and returns overlappingRaces when user has conflicting registrations', async () => {
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        raceId: 'race-sebring-1',
        race: {
          startTime: new Date('2026-02-11T10:00:00Z'),
          endTime: new Date('2026-02-11T22:00:00Z'),
          eventId: 'evt-sebring',
          event: { name: 'Sebring 12hr', track: 'Sebring' },
        },
      },
      {
        raceId: 'race-boundary',
        race: {
          startTime: new Date('2026-02-11T18:00:00Z'),
          endTime: new Date('2026-02-11T20:00:00Z'),
          eventId: 'evt-after',
          event: { name: 'Boundary Sprint', track: 'Monza' },
        },
      },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-spa-1')
    fd.set('carClassId', 'class-gt3')

    const result = await registerForRace({ message: '' }, fd)

    expect(prisma.registration.create).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      message: 'Success',
      overlappingRaces: [
        {
          raceId: 'race-sebring-1',
          eventId: 'evt-sebring',
          eventName: 'Sebring 12hr',
          track: 'Sebring',
          startTime: '2026-02-11T10:00:00.000Z',
          endTime: '2026-02-11T22:00:00.000Z',
        },
      ],
    })
    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          raceId: { not: 'race-spa-1' },
          race: {
            startTime: { lt: new Date('2026-02-11T18:00:00Z') },
            endTime: { gt: new Date('2026-02-11T12:00:00Z') },
          },
        },
      })
    )
  })

  it('omits overlappingRaces when no other registrations overlap the target race', async () => {
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const fd = new FormData()
    fd.set('raceId', 'race-spa-1')
    fd.set('carClassId', 'class-gt3')

    const result = await registerForRace({ message: '' }, fd)

    expect(result).toEqual({ message: 'Success' })
  })

  it('still succeeds when the advisory overlap query rejects after creating the registration', async () => {
    vi.mocked(prisma.registration.findMany).mockRejectedValue(new Error('DB connection timeout'))

    const fd = new FormData()
    fd.set('raceId', 'race-spa-1')
    fd.set('carClassId', 'class-gt3')

    const result = await registerForRace({ message: '' }, fd)

    expect(prisma.registration.create).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ message: 'Success' })
  })
})

describe('saveRaceEdits - canonical RaceTeam model (#118)', () => {
  const adminSession = makeSession({
    user: { id: 'admin-1', role: UserRole.ADMIN },
    expires: '2099-12-31T23:59:59.999Z',
  })

  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartial(prisma.race.update, {})
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    mockResolvedPartial(prisma.registration.update, {})
    vi.mocked(prisma.registration.updateMany).mockResolvedValue({ count: 0 })
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)
    mockResolvedPartial(prisma.event.update, {})
  })

  it('persists empty pre-allocated RaceTeam slots and enforces canonical carClass across mixed driver updates', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 4,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      raceTeams: [],
      event: {
        discordTeamThreads: null,
        carClasses: [{ id: 'class-gt3' }, { id: 'class-gtp' }],
      },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-1', userId: 'user-1', raceId: 'race-1', teamId: null, raceTeamId: null },
      { id: 'reg-2', userId: 'user-2', raceId: 'race-1', teamId: null, raceTeamId: null },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('maxDriversPerTeam', '4')
    fd.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd.set('applyRebalance', 'false')
    fd.set(
      'raceTeams',
      JSON.stringify([
        { teamId: 'team-alpha', carClassId: 'class-gt3' },
        { teamId: 'team-empty', carClassId: 'class-gtp' },
      ])
    )
    // Intentionally submit mismatched class-gtp for reg-2 on team-alpha; canonical class-gt3 must win
    fd.set(
      'registrationUpdates',
      JSON.stringify([
        { id: 'reg-1', carClassId: 'class-gt3', teamId: 'team-alpha' },
        { id: 'reg-2', carClassId: 'class-gtp', teamId: 'team-alpha' },
      ])
    )
    fd.set('newTeams', '[]')
    fd.set('pendingAdditions', '[]')
    fd.set('pendingDrops', '[]')
    fd.set('teamNameOverrides', '{}')

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.raceTeam.upsert).toHaveBeenCalledWith({
      where: { raceId_teamId: { raceId: 'race-1', teamId: 'team-alpha' } },
      create: { raceId: 'race-1', teamId: 'team-alpha', carClassId: 'class-gt3' },
      update: { carClassId: 'class-gt3' },
      select: { id: true },
    })
    expect(prisma.raceTeam.upsert).toHaveBeenCalledWith({
      where: { raceId_teamId: { raceId: 'race-1', teamId: 'team-empty' } },
      create: { raceId: 'race-1', teamId: 'team-empty', carClassId: 'class-gtp' },
      update: { carClassId: 'class-gtp' },
      select: { id: true },
    })
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-2' },
      data: {
        carClassId: 'class-gt3',
        teamId: 'team-alpha',
        raceTeamId: 'rt-race-1-team-alpha',
      },
    })
  })

  it('rejects renaming a team when RaceTeam.discordThreadId exists even if legacy Event.discordTeamThreads is null', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 4,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      raceTeams: [{ teamId: 'team-1', discordThreadId: 'canonical-thread-1' }],
      event: {
        discordTeamThreads: null,
        carClasses: [{ id: 'class-gt3' }],
      },
    })
    mockResolvedPartial(prisma.team.findMany, [
      { id: 'team-1', name: 'Original Team', iracingTeamId: -100 },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('teamNameOverrides', JSON.stringify({ 'team-1': 'Renamed Team' }))

    const result = await saveRaceEdits(fd)

    expect(result.message).toContain('Cannot rename team: Discord thread already exists')
    expect(prisma.team.update).not.toHaveBeenCalled()
  })

  it('rejects invalid raceTeams JSON or foreign carClassId in saveRaceEdits', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 4,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      raceTeams: [],
      event: {
        discordTeamThreads: null,
        carClasses: [{ id: 'class-gt3' }],
      },
    })

    const badJsonFd = new FormData()
    badJsonFd.set('raceId', 'race-1')
    badJsonFd.set('raceTeams', JSON.stringify([{ teamId: 123 }]))
    expect(await saveRaceEdits(badJsonFd)).toEqual({ message: 'Invalid race team slots' })

    const foreignClassFd = new FormData()
    foreignClassFd.set('raceId', 'race-1')
    foreignClassFd.set(
      'raceTeams',
      JSON.stringify([{ teamId: 'team-1', carClassId: 'class-foreign' }])
    )
    expect(await saveRaceEdits(foreignClassFd)).toEqual({
      message: 'Invalid car class for this event',
    })
  })

  it('does not delete pre-allocated empty RaceTeam slots when legacy/partial caller omits raceTeams FormData', async () => {
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 4,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      raceTeams: [],
      event: {
        discordTeamThreads: null,
        carClasses: [{ id: 'class-gt3' }],
      },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      { id: 'reg-1', userId: 'user-1', raceId: 'race-1', teamId: null, raceTeamId: null },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set('maxDriversPerTeam', '4')
    fd.set('teamAssignmentStrategy', 'BALANCED_IRATING')
    fd.set('applyRebalance', 'false')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-gt3', teamId: 'team-alpha' }])
    )
    fd.set('newTeams', '[]')
    fd.set('pendingAdditions', '[]')
    fd.set('pendingDrops', '[]')
    fd.set('teamNameOverrides', '{}')
    // Intentionally omit `raceTeams` (simulating an older client tab during rolling deploy)

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.raceTeam.deleteMany).not.toHaveBeenCalled()
  })

  it('preserves existing raceTeamId on non-admin registration updates', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-12-31T23:59:59.999Z',
      })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })
    mockResolvedPayload<RaceWithEventPayload | null>(prisma.race.findUnique, {
      id: 'race-1',
      startTime: new Date('2099-03-01T20:00:00Z'),
      endTime: new Date('2099-03-01T22:00:00Z'),
      eventId: 'event-1',
      maxDriversPerTeam: 4,
      teamsAssigned: false,
      discordTeamsSnapshot: null,
      raceTeams: [],
      event: {
        discordTeamThreads: null,
        carClasses: [{ id: 'class-gt3' }, { id: 'class-gtp' }],
      },
    })
    mockResolvedPayload<RegistrationPayload[]>(prisma.registration.findMany, [
      {
        id: 'reg-1',
        userId: 'user-1',
        raceId: 'race-1',
        teamId: 'team-alpha',
        raceTeamId: 'rt-existing-1',
      },
    ])

    const fd = new FormData()
    fd.set('raceId', 'race-1')
    fd.set(
      'registrationUpdates',
      JSON.stringify([{ id: 'reg-1', carClassId: 'class-gtp', teamId: 'team-alpha' }])
    )

    const result = await saveRaceEdits(fd)

    expect(result.message).toBe('Success')
    expect(prisma.registration.update).toHaveBeenCalledWith({
      where: { id: 'reg-1' },
      data: {
        carClassId: 'class-gtp',
        teamId: 'team-alpha',
        raceTeamId: 'rt-existing-1',
      },
    })
  })
})

describe('updateRaceTeamIRacePlanUrl (#16)', () => {
  const futureStart = new Date('2099-07-11T12:00:00Z')
  const futureEnd = new Date('2099-07-12T12:00:00Z')

  const makeRaceTeamRecord = (
    overrides?: Partial<{
      endTime: Date
      discordThreadId: string | null
      discordMainMessageId: string | null
    }>
  ): DeepPartial<RaceTeamDetailPayload> => ({
    id: 'rt-alpha-1',
    raceId: 'race-1',
    teamId: 'team-alpha',
    discordThreadId: overrides?.discordThreadId ?? 'team-thread-123',
    discordMainMessageId:
      overrides?.discordMainMessageId !== undefined
        ? overrides.discordMainMessageId
        : 'team-msg-123',
    team: { id: 'team-alpha', name: 'Team Alpha', alias: 'Alpha' },
    carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
    race: {
      id: 'race-1',
      startTime: futureStart,
      endTime: overrides?.endTime ?? futureEnd,
      eventId: 'evt-1',
      event: {
        id: 'evt-1',
        name: 'Daytona 24',
        track: 'Daytona',
        trackConfig: 'Road Course',
        tempValue: 74,
        precipChance: 10,
        discordTeamsThreadId: 'evt-thread-1',
        discordTeamThreads: null,
      },
      registrations: [
        {
          id: 'reg-member',
          userId: 'member-1',
          teamId: 'team-alpha',
          raceTeamId: 'rt-alpha-1',
          user: {
            name: 'Alice',
            accounts: [{ providerAccountId: 'disc-alice' }],
          },
          manualDriver: null,
        },
      ],
    },
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('DISCORD_GUILD_ID', 'guild-1')
    vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
    mockResolvedPayload<RaceTeamDetailPayload | null>(
      prisma.raceTeam.findUnique,
      makeRaceTeamRecord()
    )
    mockResolvedPartial(prisma.raceTeam.update, {})
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-123',
      mainMessageId: 'team-msg-123',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects unauthenticated callers, non-admins (including assigned team members), invalid IDs, invalid URLs, and completed races', async () => {
    asAuthMock(auth).mockResolvedValue(null)
    expect(
      await updateRaceTeamIRacePlanUrl({
        raceTeamId: 'rt-alpha-1',
        iracePlanUrl: 'https://iraceplan.com/plan/1',
      })
    ).toEqual({ success: false, error: 'Unauthorized' })

    // Non-member, non-admin denied
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'outsider-1', role: UserRole.USER } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })
    expect(
      await updateRaceTeamIRacePlanUrl({
        raceTeamId: 'rt-alpha-1',
        iracePlanUrl: 'https://iraceplan.com/plan/1',
      })
    ).toEqual({
      success: false,
      error: 'Only admins can update the iRacePlan link.',
    })

    // Assigned non-admin team member (member-1 on rt-alpha-1) is also denied
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'member-1', name: 'Alice', role: UserRole.USER } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })
    expect(
      await updateRaceTeamIRacePlanUrl({
        raceTeamId: 'rt-alpha-1',
        iracePlanUrl: 'https://iraceplan.com/plan/1',
      })
    ).toEqual({
      success: false,
      error: 'Only admins can update the iRacePlan link.',
    })
    expect(prisma.raceTeam.findUnique).not.toHaveBeenCalled()
    expect(prisma.raceTeam.update).not.toHaveBeenCalled()

    // Verified admin validation checks
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })

    expect(
      await updateRaceTeamIRacePlanUrl({
        raceTeamId: '../bad',
        iracePlanUrl: 'https://iraceplan.com/plan/1',
      })
    ).toEqual({ success: false, error: 'Invalid race team ID.' })

    const badUrlRes = await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: 'http://evil.com/plan/1',
    })
    expect(badUrlRes.success).toBe(false)
    expect(prisma.raceTeam.update).not.toHaveBeenCalled()

    // Completed race denied even for admin
    mockResolvedPayload<RaceTeamDetailPayload | null>(
      prisma.raceTeam.findUnique,
      makeRaceTeamRecord({ endTime: new Date('2020-01-01T00:00:00Z') })
    )
    expect(
      await updateRaceTeamIRacePlanUrl({
        raceTeamId: 'rt-alpha-1',
        iracePlanUrl: 'https://iraceplan.com/plan/1',
      })
    ).toEqual({
      success: false,
      error: 'Cannot update iRacePlan link for a completed race.',
    })
  })

  it('allows a verified admin to attach a subdomain iRacePlan URL and syncs the Discord team thread', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })

    const result = await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: '  https://app.iraceplan.com/plan/daytona-24  ',
    })

    expect(result).toEqual({
      success: true,
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-24',
    })
    expect(prisma.raceTeam.update).toHaveBeenCalledWith({
      where: { id: 'rt-alpha-1' },
      data: { iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-24' },
    })
    expect(createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'team-thread-123',
        existingMainMessageId: 'team-msg-123',
        iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-24',
        mainEventThreadUrl: 'https://discord.com/channels/guild-1/evt-thread-1',
        actorName: 'Race Admin',
      })
    )
    // No redundant second prisma.raceTeam.update when threadId and mainMessageId are unchanged
    expect(prisma.raceTeam.update).toHaveBeenCalledTimes(1)
  })

  it('persists newly discovered discordMainMessageId when RaceTeam.discordMainMessageId was previously null', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayload<RaceTeamDetailPayload | null>(
      prisma.raceTeam.findUnique,
      makeRaceTeamRecord({ discordMainMessageId: null })
    )
    vi.mocked(createOrUpdateTeamThread).mockResolvedValue({
      threadId: 'team-thread-123',
      mainMessageId: 'discovered-msg-456',
    })

    const result = await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-24',
    })

    expect(result).toEqual({
      success: true,
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-24',
    })
    expect(prisma.raceTeam.update).toHaveBeenCalledWith({
      where: { id: 'rt-alpha-1' },
      data: { discordMainMessageId: 'discovered-msg-456' },
    })
  })

  it('allows a verified admin to clear the URL and still succeeds if Discord sync throws', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    vi.mocked(createOrUpdateTeamThread).mockRejectedValue(new Error('Discord 503'))

    const result = await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: '   ',
    })

    expect(result).toEqual({ success: true, iracePlanUrl: null })
    expect(prisma.raceTeam.update).toHaveBeenCalledWith({
      where: { id: 'rt-alpha-1' },
      data: { iracePlanUrl: null },
    })
    expect(createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'team-thread-123',
        iracePlanUrl: null,
      })
    )
  })

  it('posts silent team thread notifications for added, updated, and cleared links but skips unchanged saves (#417)', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })

    // Added (null -> URL)
    mockResolvedPayloadOnce<RaceTeamDetailPayload | null>(prisma.raceTeam.findUnique, {
      ...makeRaceTeamRecord(),
      iracePlanUrl: null,
    })
    await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: 'https://iraceplan.com/plannings/100',
    })
    expect(sendTeamThreadStrategyLinkNotification).toHaveBeenLastCalledWith('team-thread-123', {
      action: 'added',
      url: 'https://iraceplan.com/plannings/100',
      source: 'admin',
      teamName: 'Alpha',
      actorName: 'Race Admin',
    })

    // Updated (URL1 -> URL2)
    mockResolvedPayloadOnce<RaceTeamDetailPayload | null>(prisma.raceTeam.findUnique, {
      ...makeRaceTeamRecord(),
      iracePlanUrl: 'https://iraceplan.com/plannings/100',
    })
    await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: 'https://iraceplan.com/plannings/200',
    })
    expect(sendTeamThreadStrategyLinkNotification).toHaveBeenLastCalledWith('team-thread-123', {
      action: 'updated',
      url: 'https://iraceplan.com/plannings/200',
      source: 'admin',
      teamName: 'Alpha',
      actorName: 'Race Admin',
    })

    // Cleared (URL2 -> null)
    mockResolvedPayloadOnce<RaceTeamDetailPayload | null>(prisma.raceTeam.findUnique, {
      ...makeRaceTeamRecord(),
      iracePlanUrl: 'https://iraceplan.com/plannings/200',
    })
    await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: null,
    })
    expect(sendTeamThreadStrategyLinkNotification).toHaveBeenLastCalledWith('team-thread-123', {
      action: 'cleared',
      url: null,
      source: 'admin',
      teamName: 'Alpha',
      actorName: 'Race Admin',
    })

    // Unchanged (URL2 -> URL2) -> no notification
    vi.mocked(sendTeamThreadStrategyLinkNotification).mockClear()
    mockResolvedPayloadOnce<RaceTeamDetailPayload | null>(prisma.raceTeam.findUnique, {
      ...makeRaceTeamRecord(),
      iracePlanUrl: 'https://iraceplan.com/plannings/200',
    })
    await updateRaceTeamIRacePlanUrl({
      raceTeamId: 'rt-alpha-1',
      iracePlanUrl: 'https://iraceplan.com/plannings/200',
    })
    expect(sendTeamThreadStrategyLinkNotification).not.toHaveBeenCalled()
  })
})

describe('refreshEventDiscordThreads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token-123')
    vi.stubEnv('DISCORD_GUILD_ID', 'guild-1')
    vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const makeMockEvent = (): DeepPartial<EventWithRacesPayload> => ({
    id: 'evt-123',
    name: 'Daytona 24',
    startTime: new Date('2026-07-11T12:00:00Z'),
    endTime: new Date('2026-07-12T12:00:00Z'),
    track: 'Daytona',
    trackConfig: 'Road Course',
    tempValue: 74,
    precipChance: 10,
    discordTeamsThreadId: 'evt-thread-1',
    discordMainMessageId: 'evt-msg-1',
    discordTeamThreads: null,
    carClasses: [{ name: 'GT3' }],
    customCarClasses: [],
    races: [
      {
        id: 'race-1',
        startTime: new Date('2026-07-11T12:00:00Z'),
        discordTeamsSnapshot: null,
        raceTeams: [
          {
            id: 'rt-1',
            teamId: 'team-1',
            carClassId: 'cc-gt3',
            discordThreadId: 'team-thread-1',
            discordMainMessageId: 'team-msg-1',
            iracePlanUrl: null,
            team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
            carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
          },
        ],
        registrations: [],
      },
    ],
  })

  it('rejects unauthenticated callers without touching the database or Discord', async () => {
    asAuthMock(auth).mockResolvedValue(null)

    const result = await refreshEventDiscordThreads('evt-123')

    expect(result).toMatchObject({
      success: false,
      refreshedCount: 0,
      failedCount: 0,
      totalAttempted: 0,
      error: 'Unauthorized',
    })
    expect(prisma.event.findUnique).not.toHaveBeenCalled()
    expect(createOrUpdateEventThread).not.toHaveBeenCalled()
    expect(createOrUpdateTeamThread).not.toHaveBeenCalled()
  })

  it('rejects non-ADMIN users and stale JWT admins whose DB role is no longer ADMIN', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'driver-1', name: 'Driver', role: UserRole.USER } })
    )

    const nonAdminResult = await refreshEventDiscordThreads('evt-123')
    expect(nonAdminResult).toMatchObject({
      success: false,
      error: 'Only admins can refresh Discord threads.',
    })
    expect(prisma.event.findUnique).not.toHaveBeenCalled()

    // Stale ADMIN JWT cookie after role demotion in DB
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'demoted-1', name: 'Former Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })

    const demotedResult = await refreshEventDiscordThreads('evt-123')
    expect(demotedResult).toMatchObject({
      success: false,
      error: 'Only admins can refresh Discord threads.',
    })
    expect(prisma.event.findUnique).not.toHaveBeenCalled()
  })

  it('rejects empty, non-string, or invalid event IDs before querying Prisma', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })

    const emptyResult = await refreshEventDiscordThreads('   ')
    expect(emptyResult).toMatchObject({ success: false, error: 'Invalid event ID.' })

    const traversalResult = await refreshEventDiscordThreads('../bad/id')
    expect(traversalResult).toMatchObject({ success: false, error: 'Invalid event ID.' })

    const nonStringResult = await refreshEventDiscordThreads(null as unknown as string)
    expect(nonStringResult).toMatchObject({ success: false, error: 'Invalid event ID.' })

    expect(prisma.event.findUnique).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('trims padded eventId, refreshes all linked Discord threads for a verified ADMIN, and revalidates /events', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayloadOnce<EventWithRacesPayload | null>(prisma.event.findUnique, makeMockEvent())
    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })
    vi.mocked(createOrUpdateTeamThread).mockResolvedValueOnce({
      threadId: 'team-thread-1',
      mainMessageId: 'team-msg-1',
    })

    const result = await refreshEventDiscordThreads('  evt-123  ')

    expect(prisma.event.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'evt-123' } })
    )
    expect(result).toEqual({
      success: true,
      eventFound: true,
      refreshedCount: 2,
      failedCount: 0,
      totalAttempted: 2,
      discussionThreadRefreshed: true,
      teamThreadsRefreshed: 1,
      failures: [],
    })
    expect(revalidatePath).toHaveBeenCalledWith('/events')
  })

  it('propagates partial failures cleanly (still revalidating), skips revalidatePath when refreshedCount is 0, and returns safe generic error on unexpected Prisma failure', async () => {
    asAuthMock(auth).mockResolvedValue(
      makeSession({ user: { id: 'admin-1', name: 'Race Admin', role: UserRole.ADMIN } })
    )
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPayloadOnce<EventWithRacesPayload | null>(prisma.event.findUnique, makeMockEvent())
    vi.mocked(createOrUpdateEventThread).mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })
    vi.mocked(createOrUpdateTeamThread).mockRejectedValueOnce(
      new Error('Thread not found or deleted in Discord')
    )

    const partialResult = await refreshEventDiscordThreads('evt-123')
    expect(partialResult).toEqual({
      success: false,
      eventFound: true,
      refreshedCount: 1,
      failedCount: 1,
      totalAttempted: 2,
      discussionThreadRefreshed: true,
      teamThreadsRefreshed: 0,
      failures: [
        {
          kind: 'team',
          label: 'Alpha',
          threadId: 'team-thread-1',
          error: 'Thread not found or deleted in Discord',
        },
      ],
    })
    expect(revalidatePath).toHaveBeenCalledWith('/events')

    // When refreshedCount === 0 (e.g., event not found), revalidatePath must NOT be called
    vi.mocked(revalidatePath).mockClear()
    vi.mocked(prisma.event.findUnique).mockResolvedValueOnce(null)
    const missingResult = await refreshEventDiscordThreads('evt-missing')
    expect(missingResult).toMatchObject({ success: false, eventFound: false, refreshedCount: 0 })
    expect(revalidatePath).not.toHaveBeenCalled()

    // Unexpected DB error must not leak internal details
    vi.mocked(prisma.event.findUnique).mockRejectedValueOnce(
      new Error('postgres://user:supersecret@db/prod connection reset')
    )
    const errorResult = await refreshEventDiscordThreads('evt-123')
    expect(errorResult).toMatchObject({
      success: false,
      error: 'Failed to refresh Discord threads.',
    })
    expect(errorResult.error).not.toContain('supersecret')
    expect(revalidatePath).not.toHaveBeenCalled()
  })
})

describe('updateRaceTeamSettings', () => {
  const adminSession = makeSession({
    user: { id: 'admin-1', role: UserRole.ADMIN },
    expires: '2099-01-01T00:00:00.000Z',
  })

  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    mockResolvedPartial(prisma.race.update, { eventId: 'evt-1' })
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
  })

  it('returns Unauthorized when unauthenticated without updating the race', async () => {
    asAuthMock(auth).mockResolvedValueOnce(null)
    const formData = new FormData()
    formData.set('raceId', 'race-1')

    await expect(updateRaceTeamSettings(formData)).resolves.toEqual({ message: 'Unauthorized' })
    expect(prisma.race.update).not.toHaveBeenCalled()
  })

  it('rejects non-admin JWT and stale ADMIN JWT whose DB role is USER', async () => {
    const formData = new FormData()
    formData.set('raceId', 'race-1')

    asAuthMock(auth).mockResolvedValueOnce(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2099-01-01T00:00:00.000Z',
      })
    )
    await expect(updateRaceTeamSettings(formData)).resolves.toEqual({
      message: 'Only admins can update max drivers',
    })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(prisma.race.update).not.toHaveBeenCalled()

    mockResolvedPartialOnce(prisma.user.findUnique, { role: UserRole.USER })
    await expect(updateRaceTeamSettings(formData)).resolves.toEqual({
      message: 'Only admins can update max drivers',
    })
    expect(prisma.race.update).not.toHaveBeenCalled()
  })

  it('rejects missing, whitespace-only, and File raceId values', async () => {
    const missing = new FormData()
    await expect(updateRaceTeamSettings(missing)).resolves.toEqual({
      message: 'Race ID required',
    })

    const whitespace = new FormData()
    whitespace.set('raceId', '   ')
    await expect(updateRaceTeamSettings(whitespace)).resolves.toEqual({
      message: 'Race ID required',
    })

    const fileRaceId = new FormData()
    fileRaceId.set('raceId', new File(['race-1'], 'race.txt', { type: 'text/plain' }))
    await expect(updateRaceTeamSettings(fileRaceId)).resolves.toEqual({
      message: 'Race ID required',
    })

    expect(prisma.race.update).not.toHaveBeenCalled()
  })

  it.each(['0', '-1', '101', 'abc'])(
    'rejects invalid maxDriversPerTeam value %s',
    async (rawValue) => {
      const formData = new FormData()
      formData.set('raceId', 'race-1')
      formData.set('maxDriversPerTeam', rawValue)

      await expect(updateRaceTeamSettings(formData)).resolves.toEqual({
        message: 'Max drivers must be a positive number',
      })
      expect(prisma.race.update).not.toHaveBeenCalled()
    }
  )

  it('floors valid decimal maxDriversPerTeam and rebalances each distinct car class', async () => {
    mockResolvedPartialOnce(prisma.registration.findMany, [
      { carClassId: 'class-gt3' },
      { carClassId: 'class-gtp' },
    ])
    mockResolvedPartialOnce(prisma.registration.findMany, [])
    mockResolvedPartialOnce(prisma.registration.findMany, [])

    const formData = new FormData()
    formData.set('raceId', '  race-1  ')
    formData.set('maxDriversPerTeam', '2.9')

    await expect(updateRaceTeamSettings(formData)).resolves.toEqual({ message: 'Success' })
    expect(prisma.race.update).toHaveBeenCalledWith({
      where: { id: 'race-1' },
      data: {
        maxDriversPerTeam: 2,
        teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      },
      select: { eventId: true },
    })
    expect(prisma.registration.findMany).toHaveBeenNthCalledWith(1, {
      where: { raceId: 'race-1' },
      select: { carClassId: true },
      distinct: ['carClassId'],
    })
    expect(prisma.registration.findMany).toHaveBeenCalledTimes(3)
    expect(revalidatePath).toHaveBeenCalledWith('/events')
    expect(revalidatePath).toHaveBeenCalledWith('/events/evt-1')
  })

  it('stores null and skips rebalancing for empty or File maxDriversPerTeam values', async () => {
    const empty = new FormData()
    empty.set('raceId', 'race-1')
    empty.set('maxDriversPerTeam', '   ')

    await expect(updateRaceTeamSettings(empty)).resolves.toEqual({ message: 'Success' })
    expect(prisma.race.update).toHaveBeenLastCalledWith({
      where: { id: 'race-1' },
      data: {
        maxDriversPerTeam: null,
        teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      },
      select: { eventId: true },
    })

    const fileValue = new FormData()
    fileValue.set('raceId', 'race-1')
    fileValue.set('maxDriversPerTeam', new File(['4'], 'max.txt', { type: 'text/plain' }))

    await expect(updateRaceTeamSettings(fileValue)).resolves.toEqual({ message: 'Success' })
    expect(prisma.race.update).toHaveBeenLastCalledWith({
      where: { id: 'race-1' },
      data: {
        maxDriversPerTeam: null,
        teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
      },
      select: { eventId: true },
    })
    expect(prisma.registration.findMany).not.toHaveBeenCalled()
  })
})
