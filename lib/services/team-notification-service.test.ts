import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockPrisma = vi.hoisted(() => ({
  event: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  race: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
  raceTeam: {
    updateMany: vi.fn(),
  },
  team: {
    findMany: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}))

const mockDiscord = vi.hoisted(() => ({
  addUsersToThread: vi.fn(),
  archiveAndLockDiscordThread: vi.fn(),
  buildDiscordWebLink: vi.fn(
    ({ guildId, threadId }: { guildId: string; threadId: string }) =>
      `https://discord.com/channels/${guildId}/${threadId}`
  ),
  createOrUpdateEventThread: vi.fn(),
  createOrUpdateTeamThread: vi.fn(),
  postRosterChangeNotifications: vi.fn(),
  postSilentThreadMessage: vi.fn(),
  renameDiscordThread: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: mockPrisma,
}))

vi.mock('@/lib/discord', () => mockDiscord)

import {
  refreshEventDiscussionThread,
  refreshMergedEventDiscordThreads,
  sendTeamsAssignmentNotificationWithData,
} from './team-notification-service'

describe('refreshMergedEventDiscordThreads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token-123')
    vi.stubEnv('DISCORD_GUILD_ID', 'guild-123')
    vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
    mockDiscord.renameDiscordThread.mockResolvedValue(true)
    mockDiscord.postSilentThreadMessage.mockResolvedValue('ok')
    mockDiscord.archiveAndLockDiscordThread.mockResolvedValue('ok')
    mockDiscord.createOrUpdateEventThread.mockResolvedValue({
      ok: true,
      threadId: 'event-thread-1',
    })
    mockDiscord.createOrUpdateTeamThread.mockResolvedValue({
      threadId: 'team-thread-1',
      mainMessageId: 'team-msg-1',
    })
    mockPrisma.$queryRaw.mockResolvedValue([])
    mockPrisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mockPrisma) => unknown) => callback(mockPrisma)
    )
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns true immediately without Discord calls when target event has no threads', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'Daytona 24',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona',
      trackConfig: null,
      tempValue: 75,
      precipChance: 10,
      discordTeamsThreadId: null,
      discordTeamThreads: null,
      carClasses: [{ name: 'GT3' }],
      customCarClasses: [],
      races: [],
    })

    expect(await refreshMergedEventDiscordThreads('evt-1', 'Admin')).toBe(true)
    expect(mockDiscord.renameDiscordThread).not.toHaveBeenCalled()
    expect(mockDiscord.createOrUpdateEventThread).not.toHaveBeenCalled()
    expect(mockDiscord.createOrUpdateTeamThread).not.toHaveBeenCalled()
  })

  it('processes team threads before the event thread, renames reused threads, and silently refreshes embeds', async () => {
    const callOrder: string[] = []
    mockDiscord.createOrUpdateTeamThread.mockImplementation(async () => {
      callOrder.push('team-upsert')
      return { threadId: 'team-thread-1', mainMessageId: 'team-msg-1' }
    })
    mockDiscord.renameDiscordThread.mockImplementation(async (threadId: string) => {
      callOrder.push(`rename:${threadId}`)
      return true
    })
    mockDiscord.createOrUpdateEventThread.mockImplementation(async () => {
      callOrder.push('event-upsert')
      return { ok: true, threadId: 'event-thread-1', mainMessageId: 'event-msg-1' }
    })

    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'iRacing Daytona 24 - 2026',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      tempValue: 72,
      precipChance: 15,
      sportingRuleset: 'IMSA',
      discordTeamsThreadId: 'event-thread-1',
      discordMainMessageId: 'event-msg-1',
      discordTeamThreads: {
        'race-1': { 'team-1': 'team-thread-1' },
      },
      carClasses: [{ name: 'GT3 Class' }],
      customCarClasses: [],
      races: [
        {
          id: 'race-1',
          startTime: new Date('2026-07-11T12:00:00Z'),
          discordTeamsSnapshot: null,
          registrations: [
            {
              id: 'reg-1',
              teamId: 'team-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              carClass: { name: 'GT3 Class', shortName: 'GT3' },
              user: {
                name: 'Alice',
                accounts: [{ providerAccountId: 'disc-alice' }],
                racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2500 }],
              },
              manualDriver: null,
            },
          ],
        },
      ],
    })
    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
    ])

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin User')
    expect(ok).toBe(true)

    expect(callOrder).toEqual([
      'team-upsert',
      'rename:team-thread-1',
      'event-upsert',
      'rename:event-thread-1',
    ])
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledWith(
      'event-thread-1',
      expect.stringContaining('iRacing Daytona 24'),
      'bot-token-123'
    )
    expect(mockDiscord.createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'iRacing Daytona 24 - 2026',
        threadId: 'event-thread-1',
        mainMessageId: 'event-msg-1',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
      })
    )
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledWith(
      'team-thread-1',
      expect.stringContaining('Alpha • iRacing Daytona 24'),
      'bot-token-123'
    )
    expect(mockDiscord.createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'team-thread-1',
        eventName: 'iRacing Daytona 24 - 2026',
        sportingRuleset: 'IMSA',
        members: ['Alice'],
        memberDiscordIds: ['disc-alice'],
        carClassName: 'GT3',
        mainEventThreadUrl: 'https://discord.com/channels/guild-123/event-thread-1',
      })
    )
    expect(mockDiscord.postRosterChangeNotifications).not.toHaveBeenCalled()
  })

  it('handles 404 recreation for both team and event threads with row-locked persistence, fresh team URL in event embed, and no false failure', async () => {
    mockPrisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        name: 'iRacing Daytona 24',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        track: 'Daytona',
        trackConfig: null,
        tempValue: 72,
        precipChance: 10,
        discordTeamsThreadId: 'old-event-thread',
        discordMainMessageId: 'old-event-msg',
        discordTeamThreads: {
          'race-1': { 'team-1': 'old-team-thread' },
        },
        carClasses: [{ name: 'GT3' }],
        customCarClasses: [],
        races: [
          {
            id: 'race-1',
            startTime: new Date('2026-07-11T12:00:00Z'),
            discordTeamsSnapshot: null,
            registrations: [
              {
                id: 'reg-1',
                teamId: 'team-1',
                team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
                carClass: { name: 'GT3', shortName: 'GT3' },
                user: {
                  name: 'Alice',
                  accounts: [{ providerAccountId: 'disc-alice' }],
                  racerStats: [],
                },
                manualDriver: null,
              },
            ],
          },
        ],
      })
      // Inside FOR UPDATE transaction: another concurrent write added race-2 thread
      .mockResolvedValueOnce({
        discordTeamThreads: {
          'race-1': { 'team-1': 'old-team-thread' },
          'race-2': { 'team-99': 'concurrent-thread-99' },
        },
      })

    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
    ])
    mockDiscord.createOrUpdateTeamThread.mockResolvedValueOnce({
      threadId: 'recreated-team-thread',
      mainMessageId: 'recreated-team-msg',
    })
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'recreated-event-thread',
      mainMessageId: 'recreated-event-msg',
    })

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin')
    expect(ok).toBe(true)

    // Neither recreated thread should trigger renameDiscordThread (avoiding 404 false failure)
    expect(mockDiscord.renameDiscordThread).not.toHaveBeenCalled()

    // Team thread replacement persisted under FOR UPDATE lock preserving concurrent race-2 slice
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockPrisma.raceTeam.updateMany).toHaveBeenCalledWith({
      where: {
        raceId: 'race-1',
        teamId: 'team-1',
        OR: [{ discordThreadId: null }, { discordThreadId: 'old-team-thread' }],
      },
      data: {
        discordThreadId: 'recreated-team-thread',
        discordMainMessageId: 'recreated-team-msg',
      },
    })
    expect(mockPrisma.event.update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: {
        discordTeamThreads: {
          'race-1': { 'team-1': 'recreated-team-thread' },
          'race-2': { 'team-99': 'concurrent-thread-99' },
        },
      },
    })

    // Event thread embed received the newly recreated team thread URL
    expect(mockDiscord.createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'old-event-thread',
        mainMessageId: 'old-event-msg',
        timeslots: [
          expect.objectContaining({
            teams: [
              expect.objectContaining({
                threadUrl: 'https://discord.com/channels/guild-123/recreated-team-thread',
              }),
            ],
          }),
        ],
      })
    )

    // Recreated event thread ID + replacement main message ID persisted to Event
    expect(mockPrisma.event.update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: {
        discordTeamsThreadId: 'recreated-event-thread',
        discordMainMessageId: 'recreated-event-msg',
      },
    })
  })

  it('prunes emptied 404 team threads from DB cleanly without returning false or calling renameDiscordThread', async () => {
    mockPrisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        name: 'iRacing Daytona 24',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        track: 'Daytona',
        trackConfig: null,
        tempValue: null,
        precipChance: null,
        discordTeamsThreadId: 'event-thread-1',
        discordTeamThreads: {
          'race-1': { 'team-empty': 'deleted-empty-thread' },
        },
        carClasses: [],
        customCarClasses: [],
        races: [
          {
            id: 'race-1',
            startTime: new Date('2026-07-11T12:00:00Z'),
            discordTeamsSnapshot: null,
            registrations: [],
          },
        ],
      })
      .mockResolvedValueOnce({
        discordTeamThreads: {
          'race-1': { 'team-empty': 'deleted-empty-thread' },
        },
      })

    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-empty', name: 'Empty Team', alias: null },
    ])
    mockDiscord.createOrUpdateTeamThread.mockResolvedValueOnce(null)

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin')
    expect(ok).toBe(true)

    expect(mockPrisma.raceTeam.updateMany).toHaveBeenCalledWith({
      where: { raceId: 'race-1', teamId: 'team-empty', discordThreadId: 'deleted-empty-thread' },
      data: { discordThreadId: null, discordMainMessageId: null },
    })
    expect(mockPrisma.event.update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: { discordTeamThreads: {} },
    })
    // Only the reused event thread should be renamed, never the pruned team thread
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledTimes(1)
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledWith(
      'event-thread-1',
      expect.any(String),
      'bot-token-123'
    )
  })

  it('returns false on partial failure while still continuing remaining team threads and the event thread', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'iRacing Daytona 24',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona',
      trackConfig: null,
      tempValue: null,
      precipChance: null,
      discordTeamsThreadId: 'event-thread-1',
      discordTeamThreads: {
        'race-1': {
          'team-fail': 'thread-fail',
          'team-ok': 'thread-ok',
        },
      },
      carClasses: [],
      customCarClasses: [],
      races: [
        {
          id: 'race-1',
          startTime: new Date('2026-07-11T12:00:00Z'),
          discordTeamsSnapshot: null,
          registrations: [
            {
              id: 'reg-1',
              teamId: 'team-fail',
              team: { id: 'team-fail', name: 'Team Fail', alias: null },
              carClass: { name: 'GT3', shortName: 'GT3' },
              user: { name: 'Alice', accounts: [], racerStats: [] },
              manualDriver: null,
            },
            {
              id: 'reg-2',
              teamId: 'team-ok',
              team: { id: 'team-ok', name: 'Team OK', alias: null },
              carClass: { name: 'GT3', shortName: 'GT3' },
              user: { name: 'Bob', accounts: [], racerStats: [] },
              manualDriver: null,
            },
          ],
        },
      ],
    })
    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-fail', name: 'Team Fail', alias: null },
      { id: 'team-ok', name: 'Team OK', alias: null },
    ])
    mockDiscord.createOrUpdateTeamThread.mockImplementation(
      async ({ existingThreadId }: { existingThreadId?: string }) => {
        if (existingThreadId === 'thread-fail') {
          throw new Error('Discord 503')
        }
        return { threadId: 'thread-ok', mainMessageId: 'msg-ok' }
      }
    )

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin')
    expect(ok).toBe(false)

    // Remaining team thread and event thread were still refreshed and renamed
    expect(mockDiscord.createOrUpdateTeamThread).toHaveBeenCalledTimes(2)
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledWith(
      'thread-ok',
      expect.any(String),
      'bot-token-123'
    )
    expect(mockDiscord.createOrUpdateEventThread).toHaveBeenCalledTimes(1)
    expect(mockDiscord.renameDiscordThread).toHaveBeenCalledWith(
      'event-thread-1',
      expect.any(String),
      'bot-token-123'
    )
  })

  it('returns false when threads exist but DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'Daytona 24',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona',
      trackConfig: null,
      tempValue: null,
      precipChance: null,
      discordTeamsThreadId: 'event-thread-1',
      discordTeamThreads: null,
      carClasses: [],
      customCarClasses: [],
      races: [],
    })

    expect(await refreshMergedEventDiscordThreads('evt-1')).toBe(false)
    expect(mockDiscord.renameDiscordThread).not.toHaveBeenCalled()
  })

  it('redirects, archives+locks dropped threads pointing to live (including 404-recreated) kept threads, and posts one grouped silent cross-link per kept thread', async () => {
    mockPrisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        name: 'iRacing Daytona 24',
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        track: 'Daytona',
        trackConfig: null,
        tempValue: null,
        precipChance: null,
        discordTeamsThreadId: 'kept-event-thread',
        discordTeamThreads: {
          'race-1': { 'team-1': 'old-kept-team-thread' },
        },
        carClasses: [],
        customCarClasses: [],
        races: [
          {
            id: 'race-1',
            startTime: new Date('2026-07-11T12:00:00Z'),
            discordTeamsSnapshot: null,
            registrations: [
              {
                id: 'reg-1',
                teamId: 'team-1',
                team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
                carClass: { name: 'GT3', shortName: 'GT3' },
                user: { name: 'Alice', accounts: [], racerStats: [] },
                manualDriver: null,
              },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        discordTeamThreads: {
          'race-1': { 'team-1': 'old-kept-team-thread' },
        },
      })

    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
    ])
    // Kept team thread was 404-recreated to a brand-new thread ID!
    mockDiscord.createOrUpdateTeamThread.mockResolvedValueOnce({
      threadId: 'recreated-team-thread',
      mainMessageId: 'recreated-team-msg',
    })
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'kept-event-thread',
    })

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin', {
      sourceEventName: 'Manual Daytona',
      droppedThreads: [
        {
          kind: 'event',
          droppedThreadId: 'dropped-event-thread',
          keptThreadId: 'kept-event-thread',
        },
        {
          kind: 'team',
          droppedThreadId: 'dropped-team-1',
          keptThreadId: 'old-kept-team-thread',
          raceId: 'race-1',
          teamId: 'team-1',
        },
        {
          kind: 'team',
          droppedThreadId: 'dropped-team-2',
          keptThreadId: 'old-kept-team-thread',
          raceId: 'race-1',
          teamId: 'team-1',
        },
      ],
    })

    expect(ok).toBe(true)

    // Redirect posted to dropped event thread
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledWith(
      'dropped-event-thread',
      expect.stringContaining('<#kept-event-thread>'),
      'bot-token-123'
    )
    // Redirects posted to both dropped team threads pointing to LIVE recreated-team-thread!
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledWith(
      'dropped-team-1',
      expect.stringContaining('<#recreated-team-thread>'),
      'bot-token-123'
    )
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledWith(
      'dropped-team-2',
      expect.stringContaining('<#recreated-team-thread>'),
      'bot-token-123'
    )

    // All three dropped threads archived & locked
    expect(mockDiscord.archiveAndLockDiscordThread).toHaveBeenCalledWith(
      'dropped-event-thread',
      'bot-token-123'
    )
    expect(mockDiscord.archiveAndLockDiscordThread).toHaveBeenCalledWith(
      'dropped-team-1',
      'bot-token-123'
    )
    expect(mockDiscord.archiveAndLockDiscordThread).toHaveBeenCalledWith(
      'dropped-team-2',
      'bot-token-123'
    )

    // One grouped cross-link posted in kept event thread and one in recreated team thread
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledWith(
      'kept-event-thread',
      'Merged from **Manual Daytona** — archived discussion from the previous thread is available in <#dropped-event-thread>.',
      'bot-token-123'
    )
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledWith(
      'recreated-team-thread',
      'Merged from **Manual Daytona** — archived discussion from previous threads is available in <#dropped-team-1>, <#dropped-team-2>.',
      'bot-token-123'
    )
  })

  it('treats 404 dropped threads as clean no-ops without archiving or cross-linking, and returns false on real Discord errors', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'iRacing Daytona 24',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona',
      trackConfig: null,
      tempValue: null,
      precipChance: null,
      discordTeamsThreadId: 'kept-event-thread',
      discordTeamThreads: null,
      carClasses: [],
      customCarClasses: [],
      races: [],
    })
    mockDiscord.createOrUpdateEventThread.mockResolvedValue({
      ok: true,
      threadId: 'kept-event-thread',
    })

    // 1. 404 on dropped thread -> clean no-op, returns true
    mockDiscord.postSilentThreadMessage.mockResolvedValueOnce('not_found')
    const ok404 = await refreshMergedEventDiscordThreads('evt-1', 'Admin', {
      sourceEventName: 'Manual Daytona',
      droppedThreads: [
        {
          kind: 'event',
          droppedThreadId: 'already-deleted-thread',
          keptThreadId: 'kept-event-thread',
        },
      ],
    })
    expect(ok404).toBe(true)
    expect(mockDiscord.archiveAndLockDiscordThread).not.toHaveBeenCalled()
    expect(mockDiscord.postSilentThreadMessage).toHaveBeenCalledTimes(1)

    // 2. 500 error on archive -> still succeeds best-effort but returns false
    vi.clearAllMocks()
    mockDiscord.renameDiscordThread.mockResolvedValue(true)
    mockDiscord.createOrUpdateEventThread.mockResolvedValue({
      ok: true,
      threadId: 'kept-event-thread',
    })
    mockDiscord.postSilentThreadMessage.mockResolvedValue('ok')
    mockDiscord.archiveAndLockDiscordThread.mockResolvedValueOnce('error')

    const okErr = await refreshMergedEventDiscordThreads('evt-1', 'Admin', {
      sourceEventName: 'Manual Daytona',
      droppedThreads: [
        {
          kind: 'event',
          droppedThreadId: 'errored-thread',
          keptThreadId: 'kept-event-thread',
        },
      ],
    })
    expect(okErr).toBe(false)
  })
})

describe('buildEventTimeslots canonical RaceTeam behavior (#118)', () => {
  it('uses canonical RaceTeam.carClass and discordThreadId over registration carClass and renders empty team slots', async () => {
    const { buildEventTimeslots } = await import('./team-notification-service')
    const startTime = new Date('2026-07-11T12:00:00Z')

    const timeslots = buildEventTimeslots(
      [
        {
          id: 'race-1',
          startTime,
          raceTeams: [
            {
              id: 'rt-1',
              teamId: 'team-1',
              carClassId: 'cc-gt3',
              discordThreadId: 'canonical-thread-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
            },
            {
              id: 'rt-2',
              teamId: 'team-2',
              carClassId: 'cc-gtp',
              discordThreadId: null,
              team: { id: 'team-2', name: 'Team Beta', alias: 'Beta' },
              carClass: { id: 'cc-gtp', name: 'IMSA GTP', shortName: 'GTP' },
            },
          ],
          registrations: [
            {
              id: 'reg-1',
              teamId: 'team-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              // Stale mismatched registration class should be overridden by canonical RaceTeam.carClass
              carClass: { id: 'cc-lmp2', name: 'LMP2 Class', shortName: 'LMP2' },
              user: {
                name: 'Alice',
                accounts: [{ providerAccountId: 'disc-1' }],
                racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2400 }],
              },
              manualDriver: null,
            },
          ],
        },
      ],
      { 'race-1': { 'team-1': 'stale-legacy-thread-1' } },
      'guild-123'
    )

    expect(timeslots).toHaveLength(1)
    expect(timeslots[0].teams).toEqual([
      expect.objectContaining({
        name: 'Alpha',
        carClassName: 'GT3',
        avgSof: 2400,
        threadUrl: 'https://discord.com/channels/guild-123/canonical-thread-1',
      }),
      expect.objectContaining({
        name: 'Beta',
        carClassName: 'GTP',
        avgSof: undefined,
        members: [],
        threadUrl: undefined,
      }),
    ])
  })
})

describe('discordMainMessageId persistence (#435)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token-123')
    vi.stubEnv('DISCORD_GUILD_ID', 'guild-123')
    vi.stubEnv('NEXTAUTH_URL', 'https://planner.example.com')
    mockPrisma.$queryRaw.mockResolvedValue([])
    mockPrisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mockPrisma) => unknown) => callback(mockPrisma)
    )
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('skips redundant Event DB write when refreshEventDiscussionThread reuses unchanged threadId and mainMessageId', async () => {
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })

    const res = await refreshEventDiscussionThread({
      eventId: 'evt-1',
      preloaded: {
        event: {
          id: 'evt-1',
          name: 'Daytona 24',
          track: 'Daytona',
          trackConfig: null,
          tempValue: null,
          precipChance: null,
          discordTeamsThreadId: 'evt-thread-1',
          discordMainMessageId: 'evt-msg-1',
          discordTeamThreads: null,
          carClasses: [{ name: 'GT3' }],
          customCarClasses: [],
        },
        races: [],
      },
    })

    expect(res).toEqual({ threadId: 'evt-thread-1', createdOrReplaced: false })
    expect(mockDiscord.createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'evt-thread-1',
        mainMessageId: 'evt-msg-1',
      })
    )
    expect(mockPrisma.event.update).not.toHaveBeenCalled()
  })

  it('persists fallback-discovered Event.discordMainMessageId when previously null', async () => {
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'discovered-evt-msg-9',
    })

    const res = await refreshEventDiscussionThread({
      eventId: 'evt-1',
      preloaded: {
        event: {
          id: 'evt-1',
          name: 'Daytona 24',
          track: 'Daytona',
          trackConfig: null,
          tempValue: null,
          precipChance: null,
          discordTeamsThreadId: 'evt-thread-1',
          discordMainMessageId: null,
          discordTeamThreads: null,
          carClasses: [{ name: 'GT3' }],
          customCarClasses: [],
        },
        races: [],
      },
    })

    expect(res).toEqual({ threadId: 'evt-thread-1', createdOrReplaced: false })
    expect(mockPrisma.event.update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: { discordMainMessageId: 'discovered-evt-msg-9' },
    })
  })

  it('passes stored RaceTeam and Event discordMainMessageId and persists updated message IDs on sendTeamsAssignmentNotificationWithData', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({ discordTeamThreads: {} })
    mockDiscord.createOrUpdateTeamThread.mockResolvedValueOnce({
      threadId: 'team-thread-1',
      mainMessageId: 'recovered-team-msg-2',
    })
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })

    const startTime = new Date('2026-07-11T12:00:00Z')
    const result = await sendTeamsAssignmentNotificationWithData(
      {
        raceWithEvent: {
          id: 'race-1',
          startTime,
          teamsAssigned: true,
          discordTeamsSnapshot: null,
          raceTeams: [
            {
              id: 'rt-1',
              teamId: 'team-1',
              carClassId: 'cc-gt3',
              discordThreadId: 'team-thread-1',
              discordMainMessageId: 'stale-team-msg-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            },
          ],
          event: {
            id: 'evt-1',
            name: 'Daytona 24',
            track: 'Daytona',
            trackConfig: null,
            tempValue: null,
            precipChance: null,
            discordTeamsThreadId: 'evt-thread-1',
            discordMainMessageId: 'evt-msg-1',
            discordTeamThreads: null,
            carClasses: [{ name: 'GT3' }],
            customCarClasses: [],
          },
        },
        registrations: [
          {
            id: 'reg-1',
            teamId: 'team-1',
            raceTeamId: 'rt-1',
            carClassId: 'cc-gt3',
            userId: 'u-1',
            manualDriverId: null,
            team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
            carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            user: { name: 'Alice', accounts: [], racerStats: [] },
            manualDriver: null,
          },
        ],
        allTeams: [{ id: 'team-1', name: 'Team Alpha', alias: 'Alpha' }],
        siblingRaces: [],
        siblingRaceRegistrations: [],
      },
      { id: 'admin-1', name: 'Admin', role: 'ADMIN' }
    )

    expect(result).toEqual({ message: 'Success' })
    expect(mockDiscord.createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'team-thread-1',
        existingMainMessageId: 'stale-team-msg-1',
      })
    )
    expect(mockDiscord.createOrUpdateEventThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'evt-thread-1',
        mainMessageId: 'evt-msg-1',
      })
    )
    expect(mockPrisma.raceTeam.updateMany).toHaveBeenCalledWith({
      where: { raceId: 'race-1', teamId: 'team-1' },
      data: {
        discordThreadId: 'team-thread-1',
        discordMainMessageId: 'recovered-team-msg-2',
      },
    })
    // Event mainMessageId did not change, so discordMainMessageId is not rewritten redundantly
    expect(mockPrisma.event.update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: {
        discordTeamsThreadId: 'evt-thread-1',
        discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
      },
    })
  })

  it('skips redundant RaceTeam.updateMany when threadId and discordMainMessageId are unchanged', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({ discordTeamThreads: {} })
    mockDiscord.createOrUpdateTeamThread.mockResolvedValueOnce({
      threadId: 'team-thread-1',
      mainMessageId: 'team-msg-1',
    })
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })

    const result = await sendTeamsAssignmentNotificationWithData(
      {
        raceWithEvent: {
          id: 'race-1',
          startTime: new Date('2026-07-11T12:00:00Z'),
          teamsAssigned: true,
          discordTeamsSnapshot: null,
          raceTeams: [
            {
              id: 'rt-1',
              teamId: 'team-1',
              carClassId: 'cc-gt3',
              discordThreadId: 'team-thread-1',
              discordMainMessageId: 'team-msg-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            },
          ],
          event: {
            id: 'evt-1',
            name: 'Daytona 24',
            track: 'Daytona',
            trackConfig: null,
            tempValue: null,
            precipChance: null,
            discordTeamsThreadId: 'evt-thread-1',
            discordMainMessageId: 'evt-msg-1',
            discordTeamThreads: null,
            carClasses: [{ name: 'GT3' }],
            customCarClasses: [],
          },
        },
        registrations: [
          {
            id: 'reg-1',
            teamId: 'team-1',
            raceTeamId: 'rt-1',
            carClassId: 'cc-gt3',
            userId: 'u-1',
            manualDriverId: null,
            team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
            carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            user: { name: 'Alice', accounts: [], racerStats: [] },
            manualDriver: null,
          },
        ],
        allTeams: [{ id: 'team-1', name: 'Team Alpha', alias: 'Alpha' }],
        siblingRaces: [],
        siblingRaceRegistrations: [],
      },
      { id: 'admin-1', name: 'Admin', role: 'ADMIN' }
    )

    expect(result).toEqual({ message: 'Success' })
    expect(mockPrisma.raceTeam.updateMany).not.toHaveBeenCalled()
  })

  it('passes RaceTeam.discordMainMessageId in refreshMergedEventDiscordThreads, persists recovered IDs on reused threads, and skips mismatched legacy rows', async () => {
    mockDiscord.renameDiscordThread.mockResolvedValue(true)
    mockDiscord.createOrUpdateTeamThread.mockImplementation(
      async ({ existingThreadId }: { existingThreadId?: string }) => {
        if (existingThreadId === 'team-thread-1') {
          return { threadId: 'team-thread-1', mainMessageId: 'recovered-msg-1' }
        }
        return { threadId: 'legacy-thread-2', mainMessageId: 'legacy-msg-2' }
      }
    )
    mockDiscord.createOrUpdateEventThread.mockResolvedValueOnce({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })

    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      name: 'Daytona 24',
      startTime: new Date('2026-07-11T12:00:00Z'),
      endTime: new Date('2026-07-12T12:00:00Z'),
      track: 'Daytona',
      trackConfig: null,
      tempValue: null,
      precipChance: null,
      discordTeamsThreadId: 'evt-thread-1',
      discordMainMessageId: 'evt-msg-1',
      discordTeamThreads: {
        'race-1': { 'team-2': 'legacy-thread-2' },
      },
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
              discordMainMessageId: 'stale-msg-1',
              team: { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
              carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            },
            {
              id: 'rt-2',
              teamId: 'team-2',
              carClassId: 'cc-gt3',
              // Legacy mismatch: canonical row has discordThreadId: null while legacy JSON has legacy-thread-2
              discordThreadId: null,
              discordMainMessageId: null,
              team: { id: 'team-2', name: 'Team Beta', alias: 'Beta' },
              carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
            },
          ],
          registrations: [],
        },
      ],
    })
    mockPrisma.team.findMany.mockResolvedValue([
      { id: 'team-1', name: 'Team Alpha', alias: 'Alpha' },
      { id: 'team-2', name: 'Team Beta', alias: 'Beta' },
    ])

    const ok = await refreshMergedEventDiscordThreads('evt-1', 'Admin')
    expect(ok).toBe(true)

    expect(mockDiscord.createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'team-thread-1',
        existingMainMessageId: 'stale-msg-1',
      })
    )
    expect(mockDiscord.createOrUpdateTeamThread).toHaveBeenCalledWith(
      expect.objectContaining({
        existingThreadId: 'legacy-thread-2',
        existingMainMessageId: null,
      })
    )
    // Only team-1 (canonical discordThreadId === threadId) receives updateMany; team-2 (discordThreadId: null) is skipped
    expect(mockPrisma.raceTeam.updateMany).toHaveBeenCalledTimes(1)
    expect(mockPrisma.raceTeam.updateMany).toHaveBeenCalledWith({
      where: { raceId: 'race-1', teamId: 'team-1', discordThreadId: 'team-thread-1' },
      data: { discordMainMessageId: 'recovered-msg-1' },
    })
  })
})
