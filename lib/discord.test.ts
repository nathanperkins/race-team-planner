import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  checkGuildMembership,
  GuildMembershipStatus,
  verifyBotToken,
  verifyGuildAccess,
  verifyAdminRoles,
  verifyNotificationsChannel,
  verifyEventsForum,
  sendRegistrationNotification,
  sendOnboardingNotification,
  findBotMessageInThread,
  upsertThreadMessage,
  postRosterChangeNotifications,
  sendWeeklyScheduleNotification,
  sendNewEventsNotification,
  sendRaceResultNotification,
  sendEventSpotlightNotification,
  createOrUpdateEventThread,
  createOrUpdateTeamThread,
  refreshAllTeamThreads,
  addUsersToThread,
  renameDiscordThread,
  postSilentThreadMessage,
  archiveAndLockDiscordThread,
} from './discord'
import { getDiscordThreadParentInfo } from './discord/client'
import {
  getDiscordEmbedCharCount,
  type NewEventNotificationData,
  type RaceResultNotificationData,
  type WeeklyScheduleEvent,
} from './discord-utils'

// Create mock logger singleton using vi.hoisted to avoid hoisting issues
const mockLogger = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
}))

// Mock the logger module
vi.mock('./logger', () => ({
  createLogger: () => mockLogger,
  logger: mockLogger,
}))

describe('checkGuildMembership', () => {
  const userId = '123456789'
  const botToken = 'fake-bot-token'
  const guildId = 'fake-guild-id'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    // Save original env
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_GUILD_ID', guildId)
    // Clear all mocks
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns CONFIG_ERROR if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await checkGuildMembership(userId)
    expect(result.status).toBe(GuildMembershipStatus.CONFIG_ERROR)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('DISCORD_BOT_TOKEN or DISCORD_GUILD_ID missing')
    )
  })

  it('returns CONFIG_ERROR if DISCORD_GUILD_ID is missing', async () => {
    vi.stubEnv('DISCORD_GUILD_ID', '')
    const result = await checkGuildMembership(userId)
    expect(result.status).toBe(GuildMembershipStatus.CONFIG_ERROR)
  })

  it('returns MEMBER and user data when API returns 200 OK using server nick', async () => {
    const mockUserData = {
      roles: ['role1', 'role2'],
      nick: 'ServerNick',
      user: { id: userId, username: 'testuser', global_name: 'GlobalNick' },
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockUserData,
    } as Response)

    const result = await checkGuildMembership(userId)

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/guilds/${guildId}/members/${userId}`),
      expect.objectContaining({
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
    )
    expect(result).toEqual({
      status: GuildMembershipStatus.MEMBER,
      roles: mockUserData.roles,
      nick: 'ServerNick',
      user: mockUserData.user,
    })
  })

  it('falls back to global_name if server nick is missing', async () => {
    const mockUserData = {
      roles: [],
      user: { id: userId, username: 'testuser', global_name: 'GlobalNick' },
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockUserData,
    } as Response)

    const result = await checkGuildMembership(userId)

    expect(result.nick).toBe('GlobalNick')
  })

  it('falls back to username if both server nick and global_name are missing', async () => {
    const mockUserData = {
      roles: [],
      user: { id: userId, username: 'testuser' },
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockUserData,
    } as Response)

    const result = await checkGuildMembership(userId)

    expect(result.nick).toBe('testuser')
  })

  it('returns NOT_MEMBER when API returns 404', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
    } as Response)

    const result = await checkGuildMembership(userId)
    expect(result.status).toBe(GuildMembershipStatus.NOT_MEMBER)
  })

  it('returns API_ERROR when API returns other error codes', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    } as Response)

    const result = await checkGuildMembership(userId)
    expect(result.status).toBe(GuildMembershipStatus.API_ERROR)
    expect(mockLogger.error).toHaveBeenCalled()
  })

  it('returns API_ERROR when fetch throws an error', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network failure'))

    const result = await checkGuildMembership(userId)
    expect(result.status).toBe(GuildMembershipStatus.API_ERROR)
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      'Failed to check Discord guild membership'
    )
  })
})

describe('verifyBotToken', () => {
  const botToken = 'fake-bot-token'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns null if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await verifyBotToken()
    expect(result).toBeNull()
  })

  it('returns bot info when API returns 200 OK', async () => {
    const mockBotData = {
      id: 'bot123',
      username: 'TestBot',
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockBotData,
    } as Response)

    const result = await verifyBotToken()

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/users/@me'),
      expect.objectContaining({
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
    )
    expect(result).toEqual({
      id: mockBotData.id,
      name: mockBotData.username,
    })
  })

  it('returns null and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Invalid Token',
    } as Response)

    const result = await verifyBotToken()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { status: 401, statusText: 'Unauthorized', text: 'Invalid Token' },
      '❌ Discord Token Verification Failed'
    )
  })

  it('returns null and logs error when fetch throws', async () => {
    const error = new Error('Network failure')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await verifyBotToken()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      '❌ Failed to connect to Discord API during verification'
    )
  })
})

describe('verifyGuildAccess', () => {
  const botToken = 'fake-bot-token'
  const guildId = 'fake-guild-id'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_GUILD_ID', guildId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns null if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await verifyGuildAccess()
    expect(result).toBeNull()
  })

  it('returns null if DISCORD_GUILD_ID is missing', async () => {
    vi.stubEnv('DISCORD_GUILD_ID', '')
    const result = await verifyGuildAccess()
    expect(result).toBeNull()
  })

  it('returns guild info when API returns 200 OK', async () => {
    const mockGuildData = {
      name: 'Test Guild',
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockGuildData,
    } as Response)

    const result = await verifyGuildAccess()

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/guilds/${guildId}`),
      expect.objectContaining({
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
    )
    expect(result).toEqual({
      name: mockGuildData.name,
    })
  })

  it('returns null and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'Missing Access',
    } as Response)

    const result = await verifyGuildAccess()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { status: 403, statusText: 'Forbidden', text: 'Missing Access' },
      '❌ Discord Guild Access Failed'
    )
  })

  it('returns null and logs error when fetch throws', async () => {
    const error = new Error('Network failure')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await verifyGuildAccess()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      '❌ Failed to connect to Discord API during guild verification'
    )
  })
})

describe('verifyAdminRoles', () => {
  const botToken = 'fake-bot-token'
  const guildId = 'fake-guild-id'
  const adminRoleIds = 'role1,role2'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_GUILD_ID', guildId)
    vi.stubEnv('DISCORD_ADMIN_ROLE_IDS', adminRoleIds)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns empty array if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await verifyAdminRoles()
    expect(result).toEqual([])
  })

  it('returns found role names when API returns 200 OK', async () => {
    const mockRoles = [
      { id: 'role1', name: 'Admin' },
      { id: 'role2', name: 'Moderator' },
      { id: 'role3', name: 'User' },
    ]

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockRoles,
    } as Response)

    const result = await verifyAdminRoles()

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/guilds/${guildId}/roles`),
      expect.objectContaining({
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
    )
    expect(result).toEqual(['Admin', 'Moderator'])
  })

  it('returns empty array when no roles match', async () => {
    const mockRoles = [{ id: 'role3', name: 'User' }]

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockRoles,
    } as Response)

    const result = await verifyAdminRoles()
    expect(result).toEqual([])
  })

  it('returns empty array and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
    } as Response)

    const result = await verifyAdminRoles()
    expect(result).toEqual([])
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('❌ Discord Admin Role Verification Failed: 401')
    )
  })

  it('returns empty array and logs error when fetch throws', async () => {
    const error = new Error('Network failure')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await verifyAdminRoles()
    expect(result).toEqual([])
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      '❌ Failed to connect to Discord API during role verification'
    )
  })
})

describe('verifyNotificationsChannel', () => {
  const botToken = 'fake-bot-token'
  const channelId = 'fake-channel-id'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', channelId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns null if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await verifyNotificationsChannel()
    expect(result).toBeNull()
  })

  it('returns null if DISCORD_NOTIFICATIONS_CHANNEL_ID is missing', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')
    const result = await verifyNotificationsChannel()
    expect(result).toBeNull()
  })

  it('returns channel info when API returns 200 OK', async () => {
    const mockChannelData = {
      name: 'notifications-channel',
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockChannelData,
    } as Response)

    const result = await verifyNotificationsChannel()

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${channelId}`),
      expect.objectContaining({
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
    )
    expect(result).toEqual({
      name: mockChannelData.name,
    })
  })

  it('returns null and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'Missing Permissions',
    } as Response)

    const result = await verifyNotificationsChannel()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { status: 403, statusText: 'Forbidden', text: 'Missing Permissions' },
      '❌ Discord Notifications Channel Access Failed'
    )
  })

  it('returns null and logs error when fetch throws', async () => {
    const error = new Error('Network failure')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await verifyNotificationsChannel()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      '❌ Failed to connect to Discord API during channel verification'
    )
  })
})

describe('verifyEventsForum', () => {
  const botToken = 'fake-bot-token'
  const forumId = 'fake-forum-id'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', forumId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns null if DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await verifyEventsForum()
    expect(result).toBeNull()
  })

  it('returns null if DISCORD_EVENTS_FORUM_ID is missing', async () => {
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', '')
    const result = await verifyEventsForum()
    expect(result).toBeNull()
  })

  it('returns forum info when API returns 200 OK', async () => {
    const mockForumData = {
      name: 'events-forum',
    }

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockForumData,
    } as Response)

    const result = await verifyEventsForum()

    expect(result).toEqual({
      name: mockForumData.name,
    })
  })

  it('returns null and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => 'Channel not found',
    } as Response)

    const result = await verifyEventsForum()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { status: 404, statusText: 'Not Found', text: 'Channel not found' },
      '❌ Discord Events Forum Access Failed'
    )
  })

  it('returns null and logs error when fetch throws', async () => {
    const error = new Error('Network failure')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await verifyEventsForum()
    expect(result).toBeNull()
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      '❌ Failed to connect to Discord API during forum verification'
    )
  })
})

describe('sendRegistrationNotification', () => {
  const botToken = 'fake-bot-token'
  const channelId = 'fake-channel-id'
  const guildId = 'fake-guild-id'
  const data = {
    userName: 'Alice',
    eventName: 'GT3 Challenge',
    raceStartTime: new Date('2024-05-01T20:00:00Z'),
    carClassName: 'GT3',
    eventUrl: 'http://example.com',
    discordUser: { id: '123', name: 'alice' },
    threadId: 'event-thread-123',
    guildId,
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', channelId)
    vi.stubEnv('USER_GUIDE_URL', '')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns false and warns if config is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await sendRegistrationNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('skipped'))
  })

  it('returns true when API returns 200 OK', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await sendRegistrationNotification(data)

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${channelId}/messages`),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bot ${botToken}`,
        }),
      })
    )
  })

  it('posts to both notification channel and event thread', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await sendRegistrationNotification(data)

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(`/channels/${channelId}/messages`),
      expect.any(Object)
    )
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/channels/event-thread-123/messages'),
      expect.any(Object)
    )
  })

  it('adds buttons, roster list, and How to Sign Up only on the notifications channel message', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await sendRegistrationNotification({
      ...data,
      otherRegisteredDrivers: [
        { name: 'Driver One', carClassName: 'GT3', discordId: '555' },
        { name: 'Driver Two', carClassName: 'LMP2' },
      ],
    })

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)

    const firstPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body as string
    )
    expect(firstPayload.flags).toBe(4096)
    expect(firstPayload.embeds).toBeDefined()
    expect(firstPayload.components?.[0]?.type).toBe(1)
    expect(firstPayload.components?.[0]?.components).toEqual([
      {
        type: 2,
        style: 5,
        label: 'View Event',
        url: 'http://example.com',
      },
      {
        type: 2,
        style: 5,
        label: 'View Thread',
        url: 'https://discord.com/channels/fake-guild-id/event-thread-123',
      },
    ])
    // Notification channel uses simplified format - racers and How to Sign Up in description, not fields
    const firstDescription = firstPayload.embeds?.[0]?.description ?? ''
    expect(firstDescription).toContain('🧑‍🚀 Racers in Class')
    expect(firstDescription).toContain('📝 **How to Sign Up**')
    expect(firstDescription).toContain('Click **View Event** below')
    expect(firstDescription).not.toContain('Join Event')
    expect(firstDescription).toContain('[event page](http://example.com)')
    expect(firstDescription).not.toContain('User Guide')
    expect(firstPayload.embeds?.[0]?.fields).toEqual([])

    const secondPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[1]?.[1] as RequestInit).body as string
    )
    const secondFields = secondPayload.embeds?.[0]?.fields ?? []
    expect(secondPayload.components).toBeUndefined()
    expect(
      secondFields.some((field: { name: string }) => field.name === '👥 Already Registered')
    ).toBe(false)
    expect(
      secondFields.some((field: { name: string }) => field.name.includes('How to Sign Up'))
    ).toBe(false)
  })

  it('includes race duration in both channel and thread embeds when durationMins is provided and omits when null', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    await sendRegistrationNotification({
      ...data,
      durationMins: 160,
    })

    const channelPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body as string
    )
    const channelDesc = channelPayload.embeds?.[0]?.description ?? ''
    expect(channelDesc).toContain('⏱️ 2h 40m')
    expect(channelDesc.indexOf('📅')).toBeLessThan(channelDesc.indexOf('⏱️ 2h 40m'))
    expect(channelDesc.indexOf('⏱️ 2h 40m')).toBeLessThan(channelDesc.indexOf('🏎️ GT3'))

    const threadPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[1]?.[1] as RequestInit).body as string
    )
    expect(threadPayload.embeds?.[0]?.fields).toContainEqual({
      name: '⏱️ Duration',
      value: '2h 40m',
      inline: true,
    })

    vi.mocked(fetch).mockClear()
    await sendRegistrationNotification({
      ...data,
      durationMins: null,
    })

    const unsetChannelPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body as string
    )
    expect(unsetChannelPayload.embeds?.[0]?.description).not.toContain('⏱️')
    const unsetThreadPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[1]?.[1] as RequestInit).body as string
    )
    expect(
      (unsetThreadPayload.embeds?.[0]?.fields ?? []).some(
        (field: { name: string }) => field.name === '⏱️ Duration'
      )
    ).toBe(false)
  })

  it('includes User Guide link in How to Sign Up when USER_GUIDE_URL is configured', async () => {
    vi.stubEnv('USER_GUIDE_URL', 'https://youtu.be/team-planner-guide')
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await sendRegistrationNotification(data)

    expect(result).toBe(true)
    const firstPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body as string
    )
    const firstDescription = firstPayload.embeds?.[0]?.description ?? ''
    expect(firstDescription).toContain('📝 **How to Sign Up**')
    expect(firstDescription).toContain('[User Guide](https://youtu.be/team-planner-guide)')
  })

  it('omits User Guide link when USER_GUIDE_URL has an unsupported scheme', async () => {
    vi.stubEnv('USER_GUIDE_URL', 'javascript:alert(1)')
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await sendRegistrationNotification(data)

    expect(result).toBe(true)
    const firstPayload = JSON.parse(
      (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).body as string
    )
    const firstDescription = firstPayload.embeds?.[0]?.description ?? ''
    expect(firstDescription).toContain('📝 **How to Sign Up**')
    expect(firstDescription).not.toContain('User Guide')
    expect(firstDescription).not.toContain('javascript:')
  })

  it('returns true but logs error when thread post fails', async () => {
    vi.mocked(fetch)
      // Notification channel succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      // Event thread fails
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        text: async () => 'Thread not found',
      } as Response)

    const result = await sendRegistrationNotification(data)

    expect(result).toBe(true) // Still returns true since notification channel succeeded
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(mockLogger.error).toHaveBeenCalledWith(
      'Failed to send Discord registration notification to thread %s: %d %s: %s',
      'event-thread-123',
      404,
      'Not Found',
      'Thread not found'
    )
  })

  it('returns false and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: async () => 'Error message',
    } as Response)

    const result = await sendRegistrationNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.error).toHaveBeenCalledWith(
      'Failed to send Discord registration notification: %d %s: %s',
      400,
      'Bad Request',
      'Error message'
    )
  })

  it('returns false and logs error when fetch throws', async () => {
    const error = new Error('Network fail')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await sendRegistrationNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      'Error sending Discord registration notification'
    )
  })
})

describe('sendOnboardingNotification', () => {
  const botToken = 'fake-bot-token'
  const channelId = 'fake-channel-id'
  const data = {
    userName: 'Bob',
    iracingCustomerId: '789',
    profileUrl: 'http://profile.com',
    discordUser: { id: '456', name: 'bob' },
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', channelId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns false and warns if config is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    const result = await sendOnboardingNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('skipped'))
  })

  it('returns true when API returns 200 OK', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
    } as Response)

    const result = await sendOnboardingNotification(data)

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${channelId}/messages`),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bot ${botToken}`,
        }),
      })
    )
  })

  it('returns false and logs error when API returns error code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'Missing Permissions',
    } as Response)

    const result = await sendOnboardingNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.error).toHaveBeenCalledWith(
      { status: 403, statusText: 'Forbidden', errorText: 'Missing Permissions' },
      'Failed to send Discord onboarding notification'
    )
  })

  it('returns false and logs error when fetch throws', async () => {
    const error = new Error('Network timeout')
    vi.mocked(fetch).mockRejectedValueOnce(error)

    const result = await sendOnboardingNotification(data)
    expect(result).toBe(false)
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: error },
      'Error sending Discord onboarding notification'
    )
  })
})

describe('findBotMessageInThread', () => {
  const botToken = 'fake-bot-token'
  const threadId = 'thread-123'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns threadId when forum thread starter message is authored by bot', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message fetch (message ID === thread ID for forum threads)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId, author: { id: 'bot-user-123' } }),
      } as Response)

    const result = await findBotMessageInThread(threadId, botToken)

    expect(result).toBe(threadId)
    // Only 2 calls needed — no fallback to after=0 search
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('returns message ID when bot message is found via after=0 fallback (non-forum thread)', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message fetch returns 404 (not a forum thread or message deleted)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          { id: 'msg-3', author: { id: 'user-456' } },
          { id: 'msg-2', author: { id: 'user-789' } },
          { id: 'msg-1', author: { id: 'bot-user-123' } },
        ],
      } as Response)

    const result = await findBotMessageInThread(threadId, botToken)

    expect(result).toBe('msg-1')
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/users/@me'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bot fake-bot-token',
        }),
      })
    )
  })

  it('returns null when no bot message is found', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message not authored by bot
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId, author: { id: 'user-other' } }),
      } as Response)
      // after=0 fallback — no bot messages
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          { id: 'msg-2', author: { id: 'user-456' } },
          { id: 'msg-1', author: { id: 'user-789' } },
        ],
      } as Response)

    const result = await findBotMessageInThread(threadId, botToken)

    expect(result).toBeNull()
  })

  it('fails fast without retrying when bot user ID fetch returns 4xx, and retries on 5xx', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Invalid token',
    } as Response)

    await expect(findBotMessageInThread(threadId, botToken)).rejects.toThrow(
      'Failed to get bot user ID: 401 Unauthorized - Invalid token'
    )
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: async () => 'Upstream down',
    } as Response)

    await expect(findBotMessageInThread(threadId, botToken)).rejects.toThrow(
      'Failed to get bot user ID: 503 Service Unavailable - Upstream down'
    )
    // Verify 5xx retried (initial + 3 retries = 4 total attempts)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('fails fast without retrying when messages fetch returns 4xx, and retries on 5xx', async () => {
    const botIdResponse = {
      ok: true,
      status: 200,
      json: async () => ({ id: 'bot-user-123' }),
    } as Response
    // Starter message returns a different author (not the bot), so it falls through
    const starterNotBotResponse = {
      ok: true,
      status: 200,
      json: async () => ({ id: threadId, author: { id: 'other-user' } }),
    } as Response
    const notFoundResponse = {
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => 'Thread not found',
    } as Response

    vi.mocked(fetch)
      .mockResolvedValueOnce(botIdResponse)
      .mockResolvedValueOnce(starterNotBotResponse)
      .mockResolvedValueOnce(notFoundResponse)

    await expect(findBotMessageInThread(threadId, botToken)).rejects.toThrow(
      'Failed to fetch messages from thread thread-123: 404 Not Found - Thread not found'
    )
    // 1 attempt only (3 fetches: bot ID + starter + messages), no 4xx retry amplification
    expect(fetch).toHaveBeenCalledTimes(3)

    const serverErrorResponse = {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'Discord error',
    } as Response
    vi.mocked(fetch).mockReset()
    for (let i = 0; i < 4; i++) {
      vi.mocked(fetch)
        .mockResolvedValueOnce(botIdResponse)
        .mockResolvedValueOnce(starterNotBotResponse)
        .mockResolvedValueOnce(serverErrorResponse)
    }

    await expect(findBotMessageInThread(threadId, botToken)).rejects.toThrow(
      'Failed to fetch messages from thread thread-123: 500 Internal Server Error - Discord error'
    )
    // 4 attempts total (initial + 3 retries), each with 3 fetches (bot ID + starter + messages)
    expect(fetch).toHaveBeenCalledTimes(12)
  })

  it('throws error when network fails after retries', async () => {
    const error = new Error('Network error')
    vi.mocked(fetch).mockRejectedValue(error)

    await expect(findBotMessageInThread(threadId, botToken)).rejects.toThrow('Network error')

    // Verify it retried (initial + 3 retries = 4 total attempts)
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})

describe('upsertThreadMessage', () => {
  const botToken = 'fake-bot-token'
  const threadId = 'thread-123'
  const payload = {
    content: 'Test message',
    embeds: [{ title: 'Test Embed' }],
    allowed_mentions: { users: ['user-1'], parse: [] },
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('edits existing message directly via PATCH when existingMessageId is provided without searching thread', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: 'stored-msg-1' }),
    } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken, 'stored-msg-1')

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('stored-msg-1')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/channels/thread-123/messages/stored-msg-1'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
    )
    const searchCalls = vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url, opts]) =>
          url.toString().includes('/users/@me') ||
          (url.toString().includes('/messages') && (!opts?.method || opts.method === 'GET'))
      )
    expect(searchCalls).toHaveLength(0)
  })

  it('falls back to findBotMessageInThread when stored existingMessageId returns 404 (10008 Unknown Message) and edits discovered message', async () => {
    vi.mocked(fetch)
      // Direct PATCH with stale stored ID returns 404 Unknown Message
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Fallback findBotMessageInThread: bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check (found bot starter message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId, author: { id: 'bot-user-123' } }),
      } as Response)
      // PATCH discovered message succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId }),
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken, 'stale-msg-999')

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe(threadId)
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/channels/thread-123/messages/stale-msg-999'),
      expect.objectContaining({ method: 'PATCH' })
    )
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining(`/channels/thread-123/messages/${threadId}`),
      expect.objectContaining({ method: 'PATCH' })
    )
  })

  it('short-circuits immediately on 404 (10003 Unknown Channel) without searching thread or posting', async () => {
    const unknownChannelResp = {
      ok: false,
      status: 404,
      statusText: 'Not Found',
      clone: () =>
        ({
          json: async () => ({ code: 10003, message: 'Unknown Channel' }),
        }) as Response,
      json: async () => ({ code: 10003, message: 'Unknown Channel' }),
    } as Response

    vi.mocked(fetch).mockResolvedValueOnce(unknownChannelResp)

    const result = await upsertThreadMessage(threadId, payload, botToken, 'stored-msg-1')

    expect(result.response.ok).toBe(false)
    expect(result.response.status).toBe(404)
    expect(result.messageId).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/channels/thread-123/messages/stored-msg-1'),
      expect.objectContaining({ method: 'PATCH' })
    )
  })

  it('falls back to POST new message and returns created messageId when stored ID 404s (10008) and no bot message is found', async () => {
    vi.mocked(fetch)
      // Direct PATCH with stale stored ID returns 404 Unknown Message
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Fallback findBotMessageInThread: bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check returns 404
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // after=0 returns no bot messages
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // POST new message returns newly created message ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'newly-created-msg-42' }),
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken, 'deleted-msg-1')

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('newly-created-msg-42')
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(fetch).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('/channels/thread-123/messages'),
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('edits existing message when bot message is found via fallback (no stored messageId)', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check — 404 (not a forum thread), falls through to after=0
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 'msg-1', author: { id: 'bot-user-123' } }],
      } as Response)
      // Edit message
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken, null)

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('msg-1')
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('/channels/thread-123/messages/msg-1'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
    )
  })

  it('posts new message when no existing message found', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check — 404 (not a forum thread), falls through to after=0
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0 (empty — no bot message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // Post new message
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'created-msg-1' }),
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken)

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('created-msg-1')
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('/channels/thread-123/messages'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
      })
    )
  })

  it('posts new message when edit fails with non-404 error after retries', async () => {
    const editErrorResponse = {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'Error details',
    } as Response

    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check — 404 (not a forum thread), falls through to after=0
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 'msg-1', author: { id: 'bot-user-123' } }],
      } as Response)
      // Edit fails 4 times (initial + 3 retries)
      .mockResolvedValueOnce(editErrorResponse)
      .mockResolvedValueOnce(editErrorResponse)
      .mockResolvedValueOnce(editErrorResponse)
      .mockResolvedValueOnce(editErrorResponse)
      // Post new message succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'posted-after-500' }),
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken)

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('posted-after-500')
    // Get bot ID + starter(404) + Get messages + 4 edit attempts + 1 post = 8 total
    expect(fetch).toHaveBeenCalledTimes(8)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error), existingMessageId: 'msg-1', threadId: 'thread-123' },
      'Failed to edit existing message after retries'
    )
  })

  it('creates new message when existing message was deleted (404)', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check — 404 (not a forum thread), falls through to after=0
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 'msg-1', author: { id: 'bot-user-123' } }],
      } as Response)
      // Edit fails with 404 (message deleted)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
      } as Response)
      // Post new message succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'recreated-msg-2' }),
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken)

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('recreated-msg-2')
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(fetch).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('/channels/thread-123/messages'),
      expect.objectContaining({
        method: 'POST',
      })
    )
  })

  it('returns 404 when thread itself is deleted', async () => {
    vi.mocked(fetch)
      // Get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check — 404 (not a forum thread or already deleted)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // Get messages via after=0 (empty — no bot message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // Post fails with 404 (thread deleted)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)

    const result = await upsertThreadMessage(threadId, payload, botToken)

    expect(result.response.ok).toBe(false)
    expect(result.response.status).toBe(404)
    expect(result.messageId).toBeNull()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to create message in thread thread-123')
    )
  })
})

describe('postRosterChangeNotifications', () => {
  const botToken = 'fake-bot-token'
  const eventThreadId = 'event-thread-123'
  const raceStartTime = new Date('2027-06-14T18:00:00Z')

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does nothing when roster changes are empty', async () => {
    await postRosterChangeNotifications(eventThreadId, [], botToken, 'Admin User', raceStartTime)

    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts changes to event thread only when no team threads provided', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const rosterChanges = [
      { type: 'added' as const, driverName: 'Alice', teamName: 'Team One' },
      { type: 'dropped' as const, driverName: 'Bob', stillRegisteredCount: 0 },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime
    )

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${eventThreadId}/messages`),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bot fake-bot-token',
        }),
        body: expect.stringContaining('Alice'),
      })
    )
  })

  it('posts changes to both event and affected team threads', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
      'team-2': 'team-thread-2',
    }
    const teamNameById = new Map([
      ['team-1', 'Team One'],
      ['team-2', 'Team Two'],
    ])

    const rosterChanges = [
      { type: 'added' as const, driverName: 'Alice', teamName: 'Team One' },
      { type: 'moved' as const, driverName: 'Bob', fromTeam: 'Team One', toTeam: 'Team Two' },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById
    )

    // Should post to: event thread + team-thread-1 + team-thread-2
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('includes mentions in the same team-thread roster-change post', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
    }
    const teamNameById = new Map([['team-1', 'Team One']])
    const rosterChanges = [{ type: 'added' as const, driverName: 'Alice', teamName: 'Team One' }]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById,
      undefined,
      { 'team-1': ['12345'] }
    )

    const teamPostCall = vi
      .mocked(fetch)
      .mock.calls.find((call) => call[0]?.toString().includes('/channels/team-thread-1/messages'))
    expect(teamPostCall).toBeDefined()
    const body = JSON.parse((teamPostCall?.[1] as RequestInit).body as string)
    expect(body.content).toContain('<@12345>')
    expect(body.allowed_mentions).toEqual({ users: ['12345'], parse: [] })
    expect(body.embeds).toBeDefined()
  })

  it('skips team-thread roster change post for newly created team thread IDs', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
      'team-2': 'team-thread-2',
    }
    const teamNameById = new Map([
      ['team-1', 'Team One'],
      ['team-2', 'Team Two'],
    ])

    const rosterChanges = [
      { type: 'moved' as const, driverName: 'Bob', fromTeam: 'Team One', toTeam: 'Team Two' },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById,
      ['team-thread-2']
    )

    // Event + Team One only (Team Two suppressed)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${eventThreadId}/messages`),
      expect.anything()
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/team-thread-1/messages'),
      expect.anything()
    )
  })

  it('logs error when posting to thread fails', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'Error details',
    } as Response)

    const rosterChanges = [{ type: 'added' as const, driverName: 'Alice', teamName: 'Team One' }]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime
    )

    expect(mockLogger.error).toHaveBeenCalledWith(
      'Failed to post roster changes to %s: %d %s: %s',
      'event thread',
      500,
      'Internal Server Error',
      'Error details'
    )
  })

  it('posts team class change to both event thread and affected team thread', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
    }
    const teamNameById = new Map([['team-1', 'Team One']])

    const rosterChanges = [
      {
        type: 'teamClassChanged' as const,
        teamName: 'Team One',
        fromClass: 'GT3',
        toClass: 'GTE',
        drivers: ['Alice', 'Bob'],
      },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById
    )

    // Should post to: event thread + team-thread-1
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${eventThreadId}/messages`),
      expect.anything()
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/team-thread-1/messages`),
      expect.anything()
    )
  })

  it('posts dropped drivers to event thread and the originating team thread', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
    }
    const teamNameById = new Map([['team-1', 'Team One']])

    const rosterChanges = [
      {
        type: 'dropped' as const,
        driverName: 'Bob',
        fromTeam: 'Team One',
        stillRegisteredCount: 0,
      },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById
    )

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${eventThreadId}/messages`),
      expect.anything()
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/team-thread-1/messages'),
      expect.anything()
    )
  })

  it('posts dropped unassigned drivers only to event thread', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
    }
    const teamNameById = new Map([['team-1', 'Team One']])

    const rosterChanges = [
      {
        type: 'dropped' as const,
        driverName: 'Bob',
        fromTeam: 'Unassigned',
        stillRegisteredCount: 0,
      },
    ]

    await postRosterChangeNotifications(
      eventThreadId,
      rosterChanges,
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById
    )

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${eventThreadId}/messages`),
      expect.anything()
    )
  })

  it('includes car class in dropped embed payloads sent to event and team threads', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const teamThreads = {
      'team-1': 'team-thread-1',
    }
    const teamNameById = new Map([['team-1', 'Team One']])

    await postRosterChangeNotifications(
      eventThreadId,
      [
        {
          type: 'dropped',
          driverName: 'Bob',
          fromTeam: 'Team One',
          carClassName: 'GT3',
          stillRegisteredCount: 0,
        },
      ],
      botToken,
      'Admin User',
      raceStartTime,
      teamThreads,
      teamNameById
    )

    expect(fetch).toHaveBeenCalledTimes(2)
    for (const [, requestInit] of vi.mocked(fetch).mock.calls) {
      const payload = JSON.parse((requestInit as RequestInit).body as string)
      expect(payload.embeds[0].fields).toContainEqual({
        name: '🚫 Dropped from Race',
        value: '**Bob** (GT3, was on Team One)',
        inline: false,
      })
    }
  })
})

describe('sendWeeklyScheduleNotification', () => {
  const createMockEvent = (name: string): WeeklyScheduleEvent => ({
    name,
    track: 'Spa-Francorchamps',
    startTime: new Date('2026-02-15T10:00:00Z'),
    endTime: new Date('2026-02-15T12:00:00Z'),
    raceTimes: [new Date('2026-02-15T11:00:00Z')],
    carClasses: ['GT3'],
    registeredUsers: [{ name: 'Test User', discordId: '123456' }],
    eventUrl: 'https://example.com/event',
  })

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'fake-bot-token')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'fake-channel-id')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns false and logs warning when DISCORD_BOT_TOKEN is missing', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')

    const events = [createMockEvent('GT3 Challenge')]

    const result = await sendWeeklyScheduleNotification(events)

    expect(result).toBe(false)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
      )
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns false and logs warning when DISCORD_NOTIFICATIONS_CHANNEL_ID is missing', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')

    const events = [createMockEvent('GT3 Challenge')]

    const result = await sendWeeklyScheduleNotification(events)

    expect(result).toBe(false)
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
      )
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns false when events array is empty', async () => {
    const result = await sendWeeklyScheduleNotification([])

    expect(result).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends a single chunk notification when events produce less than 10 embeds', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    const events = [createMockEvent('GT3 Challenge'), createMockEvent('LMP2 Endurance')]

    const result = await sendWeeklyScheduleNotification(events)

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/fake-channel-id/messages'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bot fake-bot-token',
        }),
        body: expect.stringContaining('Upcoming Races for this Weekend'),
      })
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      { chunkIndex: 1, totalChunks: 1 },
      '✅ Weekly schedule chunk sent'
    )
  })

  it('sends multiple chunks when events produce more than 10 embeds', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
    } as Response)

    // Create 11 events to ensure we get more than 10 embeds (triggers chunking)
    const events = Array.from({ length: 11 }, (_, i) => createMockEvent(`Event ${i + 1}`))

    const result = await sendWeeklyScheduleNotification(events)

    expect(result).toBe(true)
    // Should send 2 chunks (10 embeds in first, 1 in second)
    expect(fetch).toHaveBeenCalledTimes(2)

    // First chunk should have content with "Upcoming Races"
    const firstCall = vi.mocked(fetch).mock.calls[0]
    const firstBody = JSON.parse(firstCall[1]?.body as string)
    expect(firstBody.content).toBe('**Upcoming Races for this Weekend** 🏁')
    expect(firstBody.embeds).toHaveLength(10)

    // Second chunk should not have the "Upcoming Races" content
    const secondCall = vi.mocked(fetch).mock.calls[1]
    const secondBody = JSON.parse(secondCall[1]?.body as string)
    expect(secondBody.content).toBeUndefined()
    expect(secondBody.embeds).toHaveLength(1)

    expect(mockLogger.info).toHaveBeenCalledWith(
      { chunkIndex: 1, totalChunks: 2 },
      '✅ Weekly schedule chunk sent'
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      { chunkIndex: 2, totalChunks: 2 },
      '✅ Weekly schedule chunk sent'
    )
  })

  it('returns false and logs error when any chunk fails', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: async () => 'Server error details',
      } as Response)

    // Create 11 events to force multiple chunks
    const events = Array.from({ length: 11 }, (_, i) => createMockEvent(`Event ${i + 1}`))

    const result = await sendWeeklyScheduleNotification(events)

    // Returns false if ANY chunk fails (all-or-nothing)
    expect(result).toBe(false)
    expect(mockLogger.info).toHaveBeenCalledWith(
      { chunkIndex: 1, totalChunks: 2 },
      '✅ Weekly schedule chunk sent'
    )
    expect(mockLogger.error).toHaveBeenCalledWith(
      {
        chunkIndex: 2,
        totalChunks: 2,
        status: 500,
        statusText: 'Internal Server Error',
        errorText: 'Server error details',
      },
      '❌ Failed to send weekly schedule chunk'
    )
  })

  it('returns false and logs error when an exception is thrown', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('Network error'))

    const events = [createMockEvent('GT3 Challenge')]

    const result = await sendWeeklyScheduleNotification(events)

    expect(result).toBe(false)
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      'Error sending Discord weekly schedule notification'
    )
  })
})

describe('addUsersToThread', () => {
  const botToken = 'fake-bot-token'
  const threadId = 'thread-123'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('should add multiple users to a thread', async () => {
    const discordUserIds = ['user-1', 'user-2', 'user-3']

    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 204,
    } as Response)

    await addUsersToThread(threadId, discordUserIds)

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenCalledWith(
      `https://discord.com/api/v10/channels/${threadId}/thread-members/user-1`,
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: `Bot ${botToken}`,
        },
        signal: expect.any(AbortSignal),
      })
    )
    expect(fetch).toHaveBeenCalledWith(
      `https://discord.com/api/v10/channels/${threadId}/thread-members/user-2`,
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: `Bot ${botToken}`,
        },
        signal: expect.any(AbortSignal),
      })
    )
    expect(fetch).toHaveBeenCalledWith(
      `https://discord.com/api/v10/channels/${threadId}/thread-members/user-3`,
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: `Bot ${botToken}`,
        },
        signal: expect.any(AbortSignal),
      })
    )
  })

  it('should skip empty or duplicate user IDs', async () => {
    const discordUserIds = ['user-1', '', 'user-1', 'user-2', '']

    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 204,
    } as Response)

    await addUsersToThread(threadId, discordUserIds)

    // Should only call for unique non-empty IDs
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('should handle 409 conflict errors (user already in thread) gracefully', async () => {
    const discordUserIds = ['user-1']

    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 409,
      text: async () => 'User is already a member',
    } as Response)

    await addUsersToThread(threadId, discordUserIds)

    expect(mockLogger.error).not.toHaveBeenCalled()
  })

  it('should log errors for non-409 failures', async () => {
    const discordUserIds = ['user-1']

    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'Something went wrong',
    } as Response)

    await addUsersToThread(threadId, discordUserIds)

    expect(mockLogger.error).toHaveBeenCalledWith(
      {
        status: 500,
        statusText: 'Internal Server Error',
        errorText: 'Something went wrong',
        userId: 'user-1',
        threadId: 'thread-123',
      },
      'Failed to add user to thread'
    )
  })

  it('should return early if no bot token is configured', async () => {
    vi.stubEnv('DISCORD_BOT_TOKEN', '')

    await addUsersToThread(threadId, ['user-1'])

    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('createOrUpdateTeamThread', () => {
  const botToken = 'fake-bot-token'
  const channelId = 'channel-123'
  const forumId = 'forum-456'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', channelId)
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', forumId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sets auto_archive_duration to 1440 minutes (1 day) when creating a team thread', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-id' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      members: [],
    })

    const threadCreateCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) => url?.toString().endsWith('/threads') && opts?.method === 'POST'
      )
    expect(threadCreateCall).toBeDefined()
    const body = JSON.parse(threadCreateCall![1]!.body as string)
    expect(body.auto_archive_duration).toBe(1440)
  })

  it('pins the starter message when creating a team thread', async () => {
    const mockThreadId = 'new-team-thread-pin'

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockThreadId }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      members: [],
    })

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${mockThreadId}/pins/${mockThreadId}`),
      expect.objectContaining({ method: 'PUT' })
    )
  })

  it('should add all users to a newly created team thread', async () => {
    const mockThreadId = 'new-team-thread-123'

    // Mock thread creation response
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockThreadId }),
      } as Response)
      // Mock addUsersToThread calls
      .mockResolvedValue({
        ok: true,
        status: 204,
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      memberDiscordIds: ['discord-alice', 'discord-bob'],
      members: ['Alice', 'Bob'],
    })

    expect(result).toEqual({ threadId: mockThreadId, mainMessageId: mockThreadId })

    // Verify addUsersToThread was called for all members
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls).toHaveLength(2)
  })

  it('includes creator name in team thread embed on create', async () => {
    const mockThreadId = 'new-team-thread-actor'

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: mockThreadId }),
    } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      actorName: 'Steven Case1',
    })

    const createCallBody = JSON.parse(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string
    )
    const fields = createCallBody.message.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Created By',
          value: 'Steven Case1',
        }),
        expect.objectContaining({
          name: 'Edited By',
          value: 'Steven Case1',
        }),
      ])
    )
  })

  it('adds a main event thread button on team thread create when URL is provided', async () => {
    const mockThreadId = 'new-team-thread-with-main-link'

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: mockThreadId }),
    } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      mainEventThreadUrl: 'https://discord.com/channels/guild-123/main-event-thread-123',
    })

    const createCallBody = JSON.parse(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string
    )
    expect(createCallBody.message.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: 'https://discord.com/channels/guild-123/main-event-thread-123',
          },
        ],
      },
    ])
  })

  it('preserves original creator and sets editor on thread updates', async () => {
    const existingThreadId = 'existing-team-thread-actor'
    const mockBotUserId = 'bot-user-id'

    vi.mocked(fetch)
      // Existing thread parent lookup
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: forumId }),
      } as Response)
      // Single fallback search: bot identity
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockBotUserId }),
      } as Response)
      // Starter message check (404 -> falls through to messages list)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Thread messages list finds bot message + Created By
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'message-1',
            author: { id: mockBotUserId },
            embeds: [{ fields: [{ name: 'Created By', value: 'Nathan' }] }],
          },
        ],
      } as Response)
      // upsertThreadMessage reuses discovered message-1 for direct PATCH (no second search)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'message-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      existingThreadId,
      actorName: 'Steven Case1',
    })

    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(
        (call) =>
          call[0]?.toString().includes(`/messages/message-1`) &&
          (call[1] as RequestInit | undefined)?.method === 'PATCH'
      )
    const patchBody = JSON.parse((patchCall?.[1] as RequestInit).body as string)
    const fields = patchBody.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Created By', value: 'Nathan' }),
        expect.objectContaining({ name: 'Edited By', value: 'Steven Case1' }),
      ])
    )
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url.toString().includes('/users/@me'))
    ).toHaveLength(1)
  })

  it('should add all users when updating an existing team thread', async () => {
    const existingThreadId = 'existing-team-thread-123'
    const mockBotUserId = 'bot-user-id'

    // Mock existing thread lookup + single fallback search + direct PATCH
    vi.mocked(fetch)
      // Existing thread parent lookup
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: forumId }),
      } as Response)
      // Bot identity
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockBotUserId }),
      } as Response)
      // Starter message check (404 -> falls through to messages list)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Thread messages list finds bot message + Created By
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'message-1',
            author: { id: mockBotUserId },
            embeds: [{ fields: [{ name: 'Created By', value: 'Nathan' }] }],
          },
        ],
      } as Response)
      // upsertThreadMessage directly PATCHes discovered message-1
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'message-1' }),
      } as Response)
      // Mock pin + addUsersToThread calls
      .mockResolvedValue({
        ok: true,
        status: 204,
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      existingThreadId,
      memberDiscordIds: ['discord-alice', 'discord-bob', 'discord-charlie'],
      members: ['Alice', 'Bob', 'Charlie'],
    })

    expect(result).toEqual({ threadId: existingThreadId, mainMessageId: 'message-1' })

    // Verify addUsersToThread was called for all current members
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls.length).toBeGreaterThanOrEqual(3)
  })

  it('recreates missing team thread when linked thread no longer exists', async () => {
    const existingThreadId = 'deleted-team-thread-123'
    const replacementThreadId = 'replacement-team-thread-123'

    vi.mocked(fetch)
      // Existing thread lookup: missing
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({}),
      } as Response)
      // Create replacement thread
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: replacementThreadId }),
      } as Response)
      // Add users to replacement thread
      .mockResolvedValue({
        ok: true,
        status: 204,
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      existingThreadId,
      memberDiscordIds: ['discord-alice', 'discord-bob'],
      members: ['Alice', 'Bob'],
    })

    expect(result).toEqual({
      threadId: replacementThreadId,
      mainMessageId: replacementThreadId,
    })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${forumId}/threads`),
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('should handle empty discord IDs gracefully', async () => {
    const mockThreadId = 'new-team-thread-123'

    // Mock thread creation response
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: mockThreadId }),
    } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      members: ['Alice', 'Bob'], // No discordIds
    })

    expect(result).toEqual({ threadId: mockThreadId, mainMessageId: mockThreadId })

    // Verify no addUsersToThread calls were made
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls).toHaveLength(0)
  })

  it('shows "*No drivers registered*" in Members field when members is an empty array', async () => {
    const mockThreadId = 'empty-team-thread-123'

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockThreadId }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      members: [],
    })

    const createCallBody = JSON.parse(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string
    )
    const fields = createCallBody.message.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: '👥 Members',
          value: '*No drivers registered*',
        }),
      ])
    )
  })

  it('returns null instead of creating a replacement thread when existing thread returns 404 and members is empty', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => 'Unknown Channel',
    } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-15T18:00:00Z'),
      existingThreadId: 'deleted-empty-thread-123',
      members: [],
    })

    expect(result).toBeNull()

    const createCalls = vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url, opts]) => url?.toString().endsWith('/threads') && opts?.method === 'POST'
      )
    expect(createCalls).toHaveLength(0)
  })

  it('includes Strategy Plan embed field and Open iRacePlan link button when valid iracePlanUrl is provided (#16)', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-plan-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      mainEventThreadUrl: 'https://discord.com/channels/guild/evt-1',
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-alpha',
      members: ['Alice'],
    })

    expect(result).toEqual({ threadId: 'thread-plan-1', mainMessageId: 'thread-plan-1' })
    const createCallBody = JSON.parse(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string
    )
    const fields = createCallBody.message.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: '📋 Strategy Plan',
          value: '[Open in iRacePlan](https://app.iraceplan.com/plan/daytona-alpha)',
        }),
      ])
    )
    expect(createCallBody.message.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: 'https://discord.com/channels/guild/evt-1',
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
  })

  it('omits unsafe iracePlanUrl and clears message components when iracePlanUrl is explicitly cleared to null (#16)', async () => {
    // 1. Unsafe URL ignored defense-in-depth on new thread
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-safe-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      iracePlanUrl: 'https://evil.com/phish',
      members: ['Alice'],
    })

    const createBody = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string)
    expect(
      createBody.message.embeds[0].fields.some(
        (f: { name: string }) => f.name === '📋 Strategy Plan'
      )
    ).toBe(false)
    expect(createBody.message.components).toBeUndefined()

    // 2. Explicitly clearing iracePlanUrl: null on existing thread sends components: [] to remove button
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'existing-thread-1', parent_id: forumId }),
      } as Response)
      // botInfo
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-1' }),
      } as Response)
      // starter message lookup (reused by upsertThreadMessage — no duplicate search!)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'existing-thread-1', author: { id: 'bot-1' }, embeds: [] }),
      } as Response)
      // PATCH starter message directly
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'existing-thread-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const updated = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'existing-thread-1',
      iracePlanUrl: null,
      members: ['Alice'],
    })

    expect(updated).toEqual({
      threadId: 'existing-thread-1',
      mainMessageId: 'existing-thread-1',
    })
    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeDefined()
    const patchBody = JSON.parse((patchCall![1] as RequestInit).body as string)
    expect(patchBody.components).toEqual([])
    expect(
      patchBody.embeds[0].fields.some((f: { name: string }) => f.name === '📋 Strategy Plan')
    ).toBe(false)
  })

  it('captures message.id from thread creation response and uses stored existingMainMessageId to PATCH directly without searching', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-new', message: { id: 'starter-msg-777' } }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const created = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      actorName: 'Nathan',
      members: ['Alice'],
    })

    expect(created).toEqual({
      threadId: 'team-thread-new',
      mainMessageId: 'starter-msg-777',
    })

    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      // Parent check
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-new', parent_id: forumId }),
      } as Response)
      // Direct GET of stored message to preserve Created By
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'starter-msg-777',
          embeds: [{ fields: [{ name: 'Created By', value: 'Nathan' }] }],
        }),
      } as Response)
      // Direct PATCH of stored message
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'starter-msg-777' }),
      } as Response)
      // Pin starter message
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const updated = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'team-thread-new',
      existingMainMessageId: 'starter-msg-777',
      actorName: 'Editor Admin',
      members: ['Alice', 'Bob'],
    })

    expect(updated).toEqual({
      threadId: 'team-thread-new',
      mainMessageId: 'starter-msg-777',
    })
    const calls = vi.mocked(fetch).mock.calls
    // Zero GET /users/@me or GET /messages?limit=... thread search calls
    expect(
      calls.filter(
        ([url]) => url.toString().includes('/users/@me') || url.toString().includes('/messages?')
      )
    ).toHaveLength(0)
    const patchCall = calls.find(
      ([url, init]) =>
        url.toString().endsWith('/channels/team-thread-new/messages/starter-msg-777') &&
        (init as RequestInit | undefined)?.method === 'PATCH'
    )
    expect(patchCall).toBeDefined()
    const patchBody = JSON.parse((patchCall![1] as RequestInit).body as string)
    expect(patchBody.embeds[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Created By', value: 'Nathan' }),
        expect.objectContaining({ name: 'Edited By', value: 'Editor Admin' }),
      ])
    )
  })

  it('recovers from 404 (10008 Unknown Message) on stored team message ID with a single search, preserving Created By and avoiding duplicate PATCH/search', async () => {
    vi.mocked(fetch)
      // Parent check
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-1', parent_id: forumId }),
      } as Response)
      // Direct GET of stale stored ID returns 404 10008 Unknown Message
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Single fallback search: GET /users/@me
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-1' }),
      } as Response)
      // Starter message check finds bot starter message with Created By
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'team-thread-1',
          author: { id: 'bot-1' },
          embeds: [{ fields: [{ name: 'Created By', value: 'Original Admin' }] }],
        }),
      } as Response)
      // Direct PATCH on discovered starter message (no doomed PATCH on stale ID, no 2nd /users/@me!)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'team-thread-1',
      existingMainMessageId: 'stale-deleted-msg',
      actorName: 'New Editor',
      members: ['Alice'],
    })

    expect(result).toEqual({
      threadId: 'team-thread-1',
      mainMessageId: 'team-thread-1',
    })
    const calls = vi.mocked(fetch).mock.calls
    // Exactly 1 /users/@me lookup, zero PATCHes to stale-deleted-msg
    expect(calls.filter(([url]) => url.toString().includes('/users/@me'))).toHaveLength(1)
    expect(
      calls.filter(
        ([url, init]) =>
          url.toString().includes('/messages/stale-deleted-msg') &&
          (init as RequestInit | undefined)?.method === 'PATCH'
      )
    ).toHaveLength(0)
    const patchCall = calls.find(
      ([url, init]) =>
        url.toString().endsWith('/channels/team-thread-1/messages/team-thread-1') &&
        (init as RequestInit | undefined)?.method === 'PATCH'
    )
    expect(patchCall).toBeDefined()
    const patchBody = JSON.parse((patchCall![1] as RequestInit).body as string)
    expect(patchBody.embeds[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Created By', value: 'Original Admin' }),
        expect.objectContaining({ name: 'Edited By', value: 'New Editor' }),
      ])
    )
  })

  it('recreates team thread cleanly when direct message GET hits 404 (10003 Unknown Channel) after parent check', async () => {
    vi.mocked(fetch)
      // Parent check succeeds just before thread is deleted
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'raced-deleted-thread', parent_id: forumId }),
      } as Response)
      // Direct GET of stored message returns 404 10003 Unknown Channel
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10003, message: 'Unknown Channel' }),
      } as Response)
      // Creates replacement thread directly without calling /users/@me or upsertThreadMessage
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'replacement-team-thread',
          message: { id: 'replacement-team-starter' },
        }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'raced-deleted-thread',
      existingMainMessageId: 'stored-msg-1',
      members: ['Alice'],
    })

    expect(result).toEqual({
      threadId: 'replacement-team-thread',
      mainMessageId: 'replacement-team-starter',
    })
    const calls = vi.mocked(fetch).mock.calls
    expect(calls.filter(([url]) => url.toString().includes('/users/@me'))).toHaveLength(0)
    expect(
      calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    ).toHaveLength(0)
  })

  it('recreates event thread in forum when existing thread has wrong parent', async () => {
    const existingThreadId = 'legacy-channel-thread'
    const replacementThreadId = 'forum-thread-123'

    vi.mocked(fetch)
      // Existing thread lookup shows old notifications channel parent.
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: channelId }),
      } as Response)
      // Create replacement thread in forum.
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: replacementThreadId, message: { id: 'forum-starter-123' } }),
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      threadId: existingThreadId,
      mainMessageId: 'stale-legacy-msg',
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [{ name: 'Team Alpha', members: [] }],
        },
      ],
    })

    expect(result.ok).toBe(true)
    expect(result.threadId).toBe(replacementThreadId)
    expect(result.mainMessageId).toBe('forum-starter-123')
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`/channels/${forumId}/threads`),
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('includes Pit Rules embed field when sportingRuleset is known and omits it when null', async () => {
    const getLastThreadCreateEmbed = () => {
      const postCalls = vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url, opts]) => url?.toString().endsWith('/threads') && opts?.method === 'POST'
        )
      const lastCall = postCalls[postCalls.length - 1]
      expect(lastCall).toBeDefined()
      return JSON.parse(lastCall![1]!.body as string).message.embeds[0]
    }

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-nec', message: { id: 'msg-nec' } }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Red',
      eventName: 'Nürburgring Endurance Championship',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      sportingRuleset: 'NEC',
      members: ['Alice'],
    })

    const necPitField = getLastThreadCreateEmbed().fields.find(
      (f: { name: string; value: string }) => f.name === '⛽ Pit Rules'
    )
    expect(necPitField).toEqual({
      name: '⛽ Pit Rules',
      value: '**NEC** — Simultaneous fuel & tires • Slow Nürburgring fuel pumps',
      inline: false,
    })

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-unknown', message: { id: 'msg-unknown' } }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Red',
      eventName: 'Custom League Race',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      sportingRuleset: null,
      members: ['Alice'],
    })

    const unknownPitField = getLastThreadCreateEmbed().fields.find(
      (f: { name: string }) => f.name === '⛽ Pit Rules'
    )
    expect(unknownPitField).toBeUndefined()

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-default', message: { id: 'msg-default' } }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Red',
      eventName: 'Creventic Endurance Series',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      sportingRuleset: 'NONE',
      members: ['Alice'],
    })

    const defaultPitField = getLastThreadCreateEmbed().fields.find(
      (f: { name: string; value: string }) => f.name === '⛽ Pit Rules'
    )
    expect(defaultPitField).toEqual({
      name: '⛽ Pit Rules',
      value: '**Global / Default** — Fuel before tires • Standard fuel rate',
      inline: false,
    })
  })

  it('includes View Event button in order on create and PATCH refresh without duplication, and omits unsafe raceUrl', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-evt-btn', message: { id: 'msg-evt-btn' } }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      raceUrl: 'https://planner.example.com/events/evt-daytona',
      mainEventThreadUrl: 'https://discord.com/channels/guild/evt-1',
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-alpha',
      members: ['Alice'],
    })

    const createBody = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string)
    expect(createBody.message.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: 'https://planner.example.com/events/evt-daytona',
          },
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: 'https://discord.com/channels/guild/evt-1',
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

    // PATCH refresh on existing thread sends deduplicated refreshed button row
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-evt-btn', parent_id: forumId }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'msg-evt-btn',
          embeds: [{ fields: [{ name: 'Created By', value: 'Nathan' }] }],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg-evt-btn' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'thread-evt-btn',
      existingMainMessageId: 'msg-evt-btn',
      raceUrl: 'https://planner.example.com/events/evt-daytona',
      mainEventThreadUrl: 'https://discord.com/channels/guild/evt-1',
      iracePlanUrl: 'https://app.iraceplan.com/plan/daytona-alpha-v2',
      members: ['Alice', 'Bob'],
    })

    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeDefined()
    const patchBody = JSON.parse((patchCall![1] as RequestInit).body as string)
    expect(patchBody.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: 'https://planner.example.com/events/evt-daytona',
          },
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: 'https://discord.com/channels/guild/evt-1',
          },
          {
            type: 2,
            style: 5,
            label: 'Open iRacePlan',
            url: 'https://app.iraceplan.com/plan/daytona-alpha-v2',
          },
        ],
      },
    ])

    // Unsafe raceUrl is omitted while valid mainEventThreadUrl remains
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-unsafe-race-url' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateTeamThread({
      teamName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      raceUrl: 'javascript:alert(1)',
      mainEventThreadUrl: 'https://discord.com/channels/guild/evt-1',
      members: ['Alice'],
    })

    const unsafeBody = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string)
    expect(unsafeBody.message.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: 'https://discord.com/channels/guild/evt-1',
          },
        ],
      },
    ])
  })
})

describe('createOrUpdateEventThread', () => {
  const botToken = 'fake-bot-token'
  const channelId = 'channel-123'
  const forumId = 'forum-456'
  const guildId = 'guild-789'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', channelId)
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', forumId)
    vi.stubEnv('DISCORD_GUILD_ID', guildId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sets auto_archive_duration to 1440 minutes (1 day) when creating an event thread', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-id' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      timeslots: [{ raceStartTime: new Date('2026-02-15T18:00:00Z'), teams: [], unassigned: [] }],
    })

    const threadCreateCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) => url?.toString().endsWith('/threads') && opts?.method === 'POST'
      )
    expect(threadCreateCall).toBeDefined()
    const body = JSON.parse(threadCreateCall![1]!.body as string)
    expect(body.auto_archive_duration).toBe(1440)
  })

  it('pins the starter message when creating an event thread', async () => {
    const mockThreadId = 'new-event-thread-pin'

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockThreadId }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)

    await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      timeslots: [{ raceStartTime: new Date('2026-02-15T18:00:00Z'), teams: [], unassigned: [] }],
    })

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(`/channels/${mockThreadId}/pins/${mockThreadId}`),
      expect.objectContaining({ method: 'PUT' })
    )
  })

  it('includes race duration in created event thread starter embed when provided', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-duration-1' }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await createOrUpdateEventThread({
      eventName: 'Watkins Glen 6 Hours',
      raceUrl: 'https://example.com/race',
      track: 'Watkins Glen International',
      durationMins: 360,
      tempValue: 74,
      precipChance: 0,
      carClasses: ['GT3'],
      timeslots: [{ raceStartTime: new Date('2026-06-20T12:00:00Z'), teams: [], unassigned: [] }],
    })

    const threadCreateCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) => url?.toString().endsWith('/threads') && opts?.method === 'POST'
      )
    expect(threadCreateCall).toBeDefined()
    const body = JSON.parse(threadCreateCall![1]!.body as string)
    const description = body.message?.embeds?.[0]?.description ?? ''
    expect(description).toContain('**⏱️ Duration:** 6h')
    expect(description.indexOf('**🏟️ Track:**')).toBeLessThan(
      description.indexOf('**⏱️ Duration:**')
    )
    expect(description.indexOf('**⏱️ Duration:**')).toBeLessThan(
      description.indexOf('**🌤️ Weather:**')
    )
  })

  it('should add all users to a newly created event thread', async () => {
    const mockThreadId = 'new-thread-123'

    // Mock thread creation response
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockThreadId }),
      } as Response)
      // Mock addUsersToThread calls (3 users)
      .mockResolvedValue({
        ok: true,
        status: 204,
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [
            {
              name: 'Team Alpha',
              members: [
                {
                  name: 'Alice',
                  carClass: 'GT3',
                  discordId: 'discord-alice',
                  registrationId: 'reg-1',
                },
                {
                  name: 'Bob',
                  carClass: 'GT3',
                  discordId: 'discord-bob',
                  registrationId: 'reg-2',
                },
              ],
            },
            {
              name: 'Team Beta',
              members: [
                {
                  name: 'Charlie',
                  carClass: 'GT3',
                  discordId: 'discord-charlie',
                  registrationId: 'reg-3',
                },
              ],
            },
          ],
        },
      ],
    })

    expect(result.ok).toBe(true)
    expect(result.threadId).toBe(mockThreadId)

    // Verify addUsersToThread was called with all Discord IDs
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls).toHaveLength(3)
  })

  it('should add all users when updating an existing event thread', async () => {
    const existingThreadId = 'existing-thread-123'
    const mockBotUserId = 'bot-user-id'

    // Mock existing thread lookup (must be under configured forum)
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: forumId }),
      } as Response)
      // Mock bot user ID fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockBotUserId }),
      } as Response)
      // Mock forum starter message fetch (id === threadId for forum threads)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, author: { id: mockBotUserId } }),
      } as Response)
      // Mock message edit (upsert — edits the starter message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response)
      // Mock addUsersToThread calls (3 users)
      .mockResolvedValue({
        ok: true,
        status: 204,
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      threadId: existingThreadId,
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [
            {
              name: 'Team Alpha',
              members: [
                {
                  name: 'Alice',
                  carClass: 'GT3',
                  discordId: 'discord-alice',
                  registrationId: 'reg-1',
                },
                {
                  name: 'Bob',
                  carClass: 'GT3',
                  discordId: 'discord-bob',
                  registrationId: 'reg-2',
                },
                {
                  name: 'Dave',
                  carClass: 'GT3',
                  discordId: 'discord-dave',
                  registrationId: 'reg-3',
                },
              ],
            },
          ],
        },
      ],
    })

    expect(result.ok).toBe(true)
    expect(result.threadId).toBe(existingThreadId)

    // Verify addUsersToThread was called for all current members
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls.length).toBeGreaterThanOrEqual(3)
  })

  it('should handle empty discord IDs gracefully', async () => {
    const mockThreadId = 'new-thread-123'

    // Mock thread creation response
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: mockThreadId }),
    } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [
            {
              name: 'Team Alpha',
              members: [
                { name: 'Alice', carClass: 'GT3' }, // No discordId
              ],
            },
          ],
        },
      ],
    })

    expect(result.ok).toBe(true)

    // Verify no addUsersToThread calls were made
    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls).toHaveLength(0)
  })

  it('should include a View Event button in new event threads', async () => {
    const mockThreadId = 'new-thread-123'
    const raceUrl = 'https://example.com/race'

    // Mock thread creation response
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: mockThreadId }),
    } as Response)

    await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl,
      carClasses: ['GT3'],
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [{ name: 'Team Alpha', members: [] }],
        },
      ],
    })

    // Verify the thread creation call included a View Event button
    const threadCreationCall = vi
      .mocked(fetch)
      .mock.calls.find((call) => call[0]?.toString().includes('/threads'))
    expect(threadCreationCall).toBeDefined()

    const body = JSON.parse(threadCreationCall![1]?.body as string)
    expect(body.message.components).toBeDefined()
    expect(body.message.components).toHaveLength(1)
    expect(body.message.components[0].type).toBe(1) // Action row
    expect(body.message.components[0].components).toHaveLength(1)
    expect(body.message.components[0].components[0]).toMatchObject({
      type: 2, // Button
      style: 5, // Link button
      label: 'View Event',
      url: raceUrl,
    })
  })

  it('should include a View Event button when updating event threads', async () => {
    const existingThreadId = 'existing-thread-123'
    const mockBotUserId = 'bot-user-id'
    const raceUrl = 'https://example.com/race'

    // Mock existing thread lookup
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ parent_id: forumId }),
      } as Response)
      // Mock bot user lookup
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: mockBotUserId }),
      } as Response)
      // Mock forum starter message fetch (id === threadId for forum threads)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, author: { id: mockBotUserId } }),
      } as Response)
      // Mock message edit (edits the starter message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
      } as Response)

    await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl,
      carClasses: ['GT3'],
      threadId: existingThreadId,
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [{ name: 'Team Alpha', members: [] }],
        },
      ],
    })

    // Verify the message edit call included a View Event button
    const editCall = vi
      .mocked(fetch)
      .mock.calls.find(
        (call) => call[1]?.method === 'PATCH' && call[0]?.toString().includes('/messages/')
      )
    expect(editCall).toBeDefined()

    const body = JSON.parse(editCall![1]?.body as string)
    expect(body.components).toBeDefined()
    expect(body.components).toHaveLength(1)
    expect(body.components[0].type).toBe(1) // Action row
    expect(body.components[0].components).toHaveLength(1)
    expect(body.components[0].components[0]).toMatchObject({
      type: 2, // Button
      style: 5, // Link button
      label: 'View Event',
      url: raceUrl,
    })
  })

  it('directly PATCHes stored mainMessageId on event thread update without searching messages', async () => {
    const existingThreadId = 'existing-event-thread-direct'
    const storedMessageId = 'stored-event-msg-123'

    vi.mocked(fetch)
      // Parent check
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: forumId }),
      } as Response)
      // Direct PATCH of stored mainMessageId
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: storedMessageId }),
      } as Response)
      // Pin starter message
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      threadId: existingThreadId,
      mainMessageId: storedMessageId,
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [{ name: 'Team Alpha', members: [] }],
        },
      ],
    })

    expect(result).toEqual({
      ok: true,
      threadId: existingThreadId,
      mainMessageId: storedMessageId,
    })
    const calls = vi.mocked(fetch).mock.calls
    const searchCalls = calls.filter(
      ([url, init]) =>
        url.toString().includes('/users/@me') ||
        (url.toString().includes('/messages') &&
          (!(init as RequestInit | undefined)?.method ||
            (init as RequestInit | undefined)?.method === 'GET'))
    )
    expect(searchCalls).toHaveLength(0)
    expect(calls).toEqual(
      expect.arrayContaining([
        [
          expect.stringContaining(`/channels/${existingThreadId}/messages/${storedMessageId}`),
          expect.objectContaining({ method: 'PATCH' }),
        ],
      ])
    )
  })

  it('recreates event thread and returns replacement mainMessageId when direct PATCH hits 404 (10003 Unknown Channel) after parent check', async () => {
    const existingThreadId = 'event-thread-deleted-midflight'

    vi.mocked(fetch)
      // Parent check succeeds before thread is deleted
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: existingThreadId, parent_id: forumId }),
      } as Response)
      // Direct PATCH returns 404 10003 Unknown Channel
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10003, message: 'Unknown Channel' }),
      } as Response)
      // Recreate event thread in forum
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'replacement-event-thread',
          message: { id: 'replacement-event-starter' },
        }),
      } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'https://example.com/race',
      carClasses: ['GT3'],
      threadId: existingThreadId,
      mainMessageId: 'stored-event-msg',
      timeslots: [
        {
          raceStartTime: new Date('2026-02-15T18:00:00Z'),
          teams: [{ name: 'Team Alpha', members: [] }],
        },
      ],
    })

    expect(result).toEqual({
      ok: true,
      threadId: 'replacement-event-thread',
      mainMessageId: 'replacement-event-starter',
    })
    // Zero findBotMessageInThread searches
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url.toString().includes('/users/@me'))
    ).toHaveLength(0)
  })
})

describe('refreshAllTeamThreads', () => {
  const botToken = 'fake-bot-token'
  const forumId = 'forum-456'
  const mockBotUserId = 'bot-user-999'

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', botToken)
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', forumId)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('forwards teamMainMessageIds for direct PATCH without thread search and returns TeamThreadResult map (#435)', async () => {
    const existingThreadId = 'team-1-direct-thread'
    const storedMsgId = 'team-1-stored-msg'

    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = input.toString()
      const method = init?.method ?? 'GET'
      if (url.endsWith(`/channels/${existingThreadId}`) && method === 'GET') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: existingThreadId, parent_id: forumId }),
        } as Response
      }
      if (
        url.endsWith(`/channels/${existingThreadId}/messages/${storedMsgId}`) &&
        method === 'GET'
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: storedMsgId,
            embeds: [{ fields: [{ name: 'Created By', value: 'Creator' }] }],
          }),
        } as Response
      }
      if (
        url.endsWith(`/channels/${existingThreadId}/messages/${storedMsgId}`) &&
        method === 'PATCH'
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: storedMsgId }),
        } as Response
      }
      return { ok: true, status: 204, json: async () => ({}) } as Response
    })

    const results = await refreshAllTeamThreads(
      [
        {
          id: 'race-1',
          startTime: new Date('2026-06-14T18:00:00Z'),
          event: {
            id: 'event-1',
            name: 'IMSA Endurance',
            track: 'Watkins Glen',
            trackConfig: null,
            tempValue: null,
            precipChance: null,
          },
          teams: [
            {
              id: 'team-1',
              name: 'Team One',
              alias: null,
              carClass: { name: 'GT3', shortName: 'GT3' },
              registrations: [
                {
                  id: 'reg-1',
                  user: { name: 'Alice', image: null, accounts: [] },
                  manualDriver: null,
                },
              ],
            },
          ],
        },
      ],
      { 'team-1': existingThreadId },
      botToken,
      'http://localhost:3000',
      {
        raceId: 'race-1',
        teamMainMessageIds: { 'team-1': storedMsgId },
        actorName: 'Admin',
      }
    )

    expect(results).toEqual({
      'team-1': { threadId: existingThreadId, mainMessageId: storedMsgId },
    })
    const calls = vi.mocked(fetch).mock.calls
    expect(
      calls.filter(
        ([url]) => url.toString().includes('/users/@me') || url.toString().includes('/messages?')
      )
    ).toHaveLength(0)
    expect(
      calls.some(
        ([url, init]) =>
          url.toString().endsWith(`/channels/${existingThreadId}/messages/${storedMsgId}`) &&
          init?.method === 'PATCH'
      )
    ).toBe(true)
  })

  it('updates emptied team thread to show no drivers registered when all members dropped (issue #174)', async () => {
    const existingThreadId = 'team-1-10am-thread'
    const tenAm = new Date('2026-06-14T10:00:00Z')
    const expectedUnix = Math.floor(tenAm.getTime() / 1000)

    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = input.toString()
      if (
        url.endsWith(`/channels/${existingThreadId}`) &&
        (!init?.method || init.method === 'GET')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: existingThreadId, parent_id: forumId }),
        } as Response
      }
      if (url.endsWith('/users/@me')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: mockBotUserId }),
        } as Response
      }
      if (url.includes(`/channels/${existingThreadId}/messages`)) {
        if (init?.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({}) } as Response
        }
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 'msg-1', author: { id: mockBotUserId }, embeds: [] }],
        } as Response
      }
      return { ok: true, status: 204, json: async () => ({}) } as Response
    })

    await refreshAllTeamThreads(
      [
        {
          id: 'race-10am',
          startTime: tenAm,
          event: {
            id: 'event-1',
            name: 'Watkins Glen 6H',
            track: 'Watkins Glen',
            trackConfig: 'Boot',
            tempValue: 70,
            precipChance: 0,
          },
          teams: [], // All members dropped from team-1!
        },
      ],
      { 'team-1': existingThreadId },
      botToken,
      'http://localhost:3000',
      {
        allTeams: [{ id: 'team-1', name: 'Team One', alias: 'Alpha' }],
        fallbackCarClassByTeamId: { 'team-1': 'GT3' },
      }
    )

    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) =>
          url?.toString().includes(`/channels/${existingThreadId}/messages/`) &&
          opts?.method === 'PATCH'
      )
    expect(patchCall).toBeDefined()
    const body = JSON.parse(patchCall![1]!.body as string)
    const fields = body.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '🏁 Class', value: 'GT3' }),
        expect.objectContaining({ name: '🕐 Race Start', value: `<t:${expectedUnix}:F>` }),
        expect.objectContaining({ name: '👥 Members', value: '*No drivers registered*' }),
      ])
    )

    const addUsersCalls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
    expect(addUsersCalls).toHaveLength(0)
  })

  it('scopes team lookup to options.raceId so sibling timeslot with same team ID does not overwrite thread or add sibling members (issue #174)', async () => {
    const tenAmThreadId = 'team-1-10am-thread'
    const tenAm = new Date('2026-06-14T10:00:00Z')
    const fivePm = new Date('2026-06-14T17:00:00Z')
    const expectedTenAmUnix = Math.floor(tenAm.getTime() / 1000)

    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = input.toString()
      if (url.endsWith(`/channels/${tenAmThreadId}`) && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: tenAmThreadId, parent_id: forumId }),
        } as Response
      }
      if (url.endsWith('/users/@me')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: mockBotUserId }),
        } as Response
      }
      if (url.includes(`/channels/${tenAmThreadId}/messages`)) {
        if (init?.method === 'PATCH') {
          return { ok: true, status: 200, json: async () => ({}) } as Response
        }
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 'msg-1', author: { id: mockBotUserId }, embeds: [] }],
        } as Response
      }
      return { ok: true, status: 204, json: async () => ({}) } as Response
    })

    const sharedEvent = {
      id: 'event-1',
      name: 'Watkins Glen 6H',
      track: 'Watkins Glen',
      trackConfig: 'Boot',
      tempValue: 70,
      precipChance: 0,
    }

    await refreshAllTeamThreads(
      [
        {
          id: 'race-10am',
          startTime: tenAm,
          event: sharedEvent,
          teams: [
            {
              id: 'team-1',
              name: 'Team One',
              alias: 'Alpha',
              carClass: { name: 'GT3' },
              registrations: [
                {
                  id: 'reg-10am-remaining',
                  user: {
                    name: 'Morning Driver',
                    image: null,
                    accounts: [{ provider: 'discord', providerAccountId: 'discord-morning' }],
                  },
                  manualDriver: null,
                },
              ],
            },
          ],
        },
        {
          id: 'race-5pm',
          startTime: fivePm,
          event: sharedEvent,
          teams: [
            {
              id: 'team-1',
              name: 'Team One',
              alias: 'Alpha',
              carClass: { name: 'GT3' },
              registrations: [
                {
                  id: 'reg-5pm-driver',
                  user: {
                    name: 'Evening Driver',
                    image: null,
                    accounts: [{ provider: 'discord', providerAccountId: 'discord-evening' }],
                  },
                  manualDriver: null,
                },
              ],
            },
          ],
        },
      ],
      { 'team-1': tenAmThreadId },
      botToken,
      'http://localhost:3000',
      { raceId: 'race-10am' }
    )

    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) =>
          url?.toString().includes(`/channels/${tenAmThreadId}/messages/`) &&
          opts?.method === 'PATCH'
      )
    expect(patchCall).toBeDefined()
    const body = JSON.parse(patchCall![1]!.body as string)
    const fields = body.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '🕐 Race Start', value: `<t:${expectedTenAmUnix}:F>` }),
        expect.objectContaining({ name: '👥 Members', value: 'Morning Driver' }),
      ])
    )

    const addedUserUrls = vi
      .mocked(fetch)
      .mock.calls.filter((call) => call[0]?.toString().includes('/thread-members/'))
      .map((call) => call[0].toString())
    expect(addedUserUrls).toEqual([
      expect.stringContaining(`/channels/${tenAmThreadId}/thread-members/discord-morning`),
    ])
  })

  it('prefers carClass.shortName over carClass.name and forwards actorName and mainEventThreadUrl', async () => {
    const threadId = 'team-thread-short-name'
    const mainEventThreadUrl = 'https://discord.com/channels/guild-1/event-thread-1'

    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId, parent_id: forumId }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ embeds: [{ fields: [{ name: 'Created By', value: 'Creator' }] }] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-id' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: threadId, author: { id: 'bot-user-id' } }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response)
      .mockResolvedValue({ ok: true, status: 204 } as Response)

    await refreshAllTeamThreads(
      [
        {
          id: 'race-1',
          startTime: new Date('2026-06-14T18:00:00Z'),
          event: {
            id: 'event-1',
            name: 'IMSA Endurance',
            track: 'Watkins Glen',
            trackConfig: null,
            tempValue: null,
            precipChance: null,
          },
          teams: [
            {
              id: 'team-1',
              name: 'Team One',
              alias: null,
              carClass: { name: 'Grand Touring Prototype', shortName: 'GTP' },
              registrations: [
                {
                  id: 'reg-1',
                  user: { name: 'Alice', image: null, accounts: [] },
                  manualDriver: null,
                },
              ],
            },
          ],
        },
      ],
      { 'team-1': threadId },
      botToken,
      'http://localhost:3000',
      {
        raceId: 'race-1',
        actorName: 'Dropping Driver',
        mainEventThreadUrl,
      }
    )

    const patchCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, opts]) =>
          url?.toString().includes(`/channels/${threadId}/messages/`) && opts?.method === 'PATCH'
      )
    expect(patchCall).toBeDefined()
    const body = JSON.parse(patchCall![1]!.body as string)
    const fields = body.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '🏁 Class', value: 'GTP' }),
        expect.objectContaining({ name: 'Edited By', value: 'Dropping Driver' }),
      ])
    )
    expect(body.components).toEqual([
      {
        type: 1,
        components: [
          expect.objectContaining({
            label: 'View Event',
            url: 'http://localhost:3000/events?eventId=event-1',
          }),
          expect.objectContaining({
            label: 'View Main Event Thread',
            url: mainEventThreadUrl,
          }),
        ],
      },
    ])
  })
})

describe('renameDiscordThread', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sends PATCH /channels/:threadId with trimmed name capped at 100 chars and returns true on success', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
    } as Response)

    const longName = `  ${'A'.repeat(120)}  `
    const result = await renameDiscordThread('thread-123', longName, 'bot-token')

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledWith(
      'https://discord.com/api/v10/channels/thread-123',
      expect.objectContaining({
        method: 'PATCH',
        headers: {
          Authorization: 'Bot bot-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'A'.repeat(100) }),
      })
    )
  })

  it('returns false without throwing on HTTP errors or network failures', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'Missing Permissions',
    } as Response)

    expect(await renameDiscordThread('thread-123', 'New Name', 'bot-token')).toBe(false)

    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network timeout'))
    expect(await renameDiscordThread('thread-123', 'New Name', 'bot-token')).toBe(false)
  })

  it('truncates by Unicode code points without splitting surrogate pairs and trims trailing whitespace', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
    } as Response)

    // 98 'A's + space + emoji (surrogate pair = 2 UTF-16 code units, 1 code point) + trailing chars
    const emojiName = `${'A'.repeat(98)} 🏁 extra`
    const result = await renameDiscordThread('thread-123', emojiName, 'bot-token')

    expect(result).toBe(true)
    const sentBody = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)) as {
      name: string
    }
    expect(sentBody.name).toBe(`${'A'.repeat(98)} 🏁`)
    expect(Array.from(sentBody.name)).toHaveLength(100)
  })

  it('returns false immediately when inputs are missing or blank', async () => {
    expect(await renameDiscordThread('', 'New Name', 'bot-token')).toBe(false)
    expect(await renameDiscordThread('thread-123', '   ', 'bot-token')).toBe(false)
    expect(await renameDiscordThread('thread-123', 'New Name', '')).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('sendNewEventsNotification', () => {
  const sampleEvent = (idx = 1): NewEventNotificationData => ({
    name: `Special Event ${idx}`,
    track: 'Spa',
    trackConfig: 'GP',
    startTime: new Date('2027-06-01T12:00:00Z'),
    endTime: new Date('2027-06-02T12:00:00Z'),
    raceTimes: [new Date('2027-06-01T12:00:00Z')],
    durationMins: 360,
    tempValue: 70,
    precipChance: 20,
    carClasses: ['GT3'],
    eventUrl: `https://planner.example.com/events?eventId=ev-${idx}`,
  })

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'notif-chan-1')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('skips when config is missing or event list is empty', async () => {
    expect(await sendNewEventsNotification([])).toBe(false)
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')
    expect(await sendNewEventsNotification([sampleEvent()])).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends silent notification with singular header and View Event button for a single new event', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const result = await sendNewEventsNotification([sampleEvent(1)])

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toContain('/channels/notif-chan-1/messages')
    const body = JSON.parse(init!.body as string)
    expect(body.content).toBe('**New iRacing Event Discovered** 🏁')
    expect(body.flags).toBe(4096)
    expect(body.embeds).toHaveLength(1)
    expect(body.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: 'https://planner.example.com/events?eventId=ev-1',
          },
        ],
      },
    ])
  })

  it('sends plural header without single-event button for multiple events and returns false non-fatally on HTTP/network error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const ok = await sendNewEventsNotification([sampleEvent(1), sampleEvent(2)])
    expect(ok).toBe(true)
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)
    expect(body.content).toBe('**2 New iRacing Events Discovered** 🏁')
    expect(body.flags).toBe(4096)
    expect(body.embeds).toHaveLength(1)
    expect(body.components).toBeUndefined()

    // Unsafe single-event URL omits the View Event button
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)
    await sendNewEventsNotification([{ ...sampleEvent(1), eventUrl: 'javascript:alert(1)' }])
    const unsafeBody = JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string)
    expect(unsafeBody.components).toBeUndefined()

    // Over-512-char single-event URL omits the View Event button
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)
    await sendNewEventsNotification([
      { ...sampleEvent(1), eventUrl: `https://example.com/${'x'.repeat(500)}` },
    ])
    const oversizedUrlBody = JSON.parse(vi.mocked(fetch).mock.calls[2][1]!.body as string)
    expect(oversizedUrlBody.components).toBeUndefined()

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'err',
    } as Response)
    expect(await sendNewEventsNotification([sampleEvent(1)])).toBe(false)

    vi.mocked(fetch).mockRejectedValueOnce(new Error('timeout'))
    expect(await sendNewEventsNotification([sampleEvent(1)])).toBe(false)
  })

  it('respects Discord 10-embed and 6000-char per message limits when a huge rollout produces many digest embeds', async () => {
    const hugeRollout = Array.from({ length: 400 }, (_, i) => sampleEvent(i + 1)).map((ev, i) => ({
      ...ev,
      name: `Long Season Special Endurance Event Title Number ${i + 1}`,
      track: 'Circuit de Spa-Francorchamps Grand Prix Endurance Layout',
    }))

    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200 } as Response)

    const result = await sendNewEventsNotification(hugeRollout)
    expect(result).toBe(true)
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(1)

    vi.mocked(fetch).mock.calls.forEach(([, init], idx) => {
      const body = JSON.parse(init!.body as string)
      expect(body.embeds.length).toBeGreaterThanOrEqual(1)
      expect(body.embeds.length).toBeLessThanOrEqual(10)
      const combinedChars = (
        body.embeds as Parameters<typeof getDiscordEmbedCharCount>[0][]
      ).reduce((sum, embed) => sum + getDiscordEmbedCharCount(embed), 0)
      expect(combinedChars).toBeLessThanOrEqual(6000)
      expect(body.flags).toBe(4096)
      if (idx === 0) {
        expect(body.content).toBe('**400 New iRacing Events Discovered** 🏁')
      } else {
        expect(body.content).toBeUndefined()
      }
    })
  })

  it('batches multi-series rollouts across multiple messages when combined embed characters exceed 5800', async () => {
    const largeMultiSeries = Array.from({ length: 60 }, (_, i) => ({
      ...sampleEvent(i + 1),
      name: `Championship Series Number ${String(i + 1).padStart(2, '0')} Endurance Cup - 2027 Season 1 - Week 1`,
      track: `Circuit de Spa-Francorchamps Grand Prix Endurance Layout Edition ${'Z'.repeat(30)}`,
      carClasses: ['GTP', 'LMP2', 'GT3'],
    }))

    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200 } as Response)

    const result = await sendNewEventsNotification(largeMultiSeries)
    expect(result).toBe(true)
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(1)

    vi.mocked(fetch).mock.calls.forEach(([, init]) => {
      const body = JSON.parse(init!.body as string)
      expect(body.embeds.length).toBeGreaterThanOrEqual(1)
      expect(body.embeds.length).toBeLessThanOrEqual(10)
      const combinedChars = (
        body.embeds as Parameters<typeof getDiscordEmbedCharCount>[0][]
      ).reduce((sum, embed) => sum + getDiscordEmbedCharCount(embed), 0)
      expect(combinedChars).toBeLessThanOrEqual(6000)
    })
  })
})

describe('postSilentThreadMessage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('posts a silent message with flags 4096 and empty allowed_mentions and returns ok', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const status = await postSilentThreadMessage('thread-99', 'Moved to <#thread-100>', 'bot-tok')
    expect(status).toBe('ok')
    expect(fetch).toHaveBeenCalledWith(
      'https://discord.com/api/v10/channels/thread-99/messages',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bot bot-tok',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          content: 'Moved to <#thread-100>',
          flags: 4096,
          allowed_mentions: { parse: [] },
        }),
      })
    )
  })

  it('returns not_found on 404 without retrying and error on 500 or thrown network error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404 } as Response)
    expect(await postSilentThreadMessage('thread-missing', 'Hi', 'bot-tok')).toBe('not_found')
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'err',
    } as Response)
    expect(await postSilentThreadMessage('thread-err', 'Hi', 'bot-tok')).toBe('error')

    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network fail'))
    expect(await postSilentThreadMessage('thread-net', 'Hi', 'bot-tok')).toBe('error')
  })
})

describe('archiveAndLockDiscordThread', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('patches thread with archived: true and locked: true and returns ok', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const status = await archiveAndLockDiscordThread('thread-99', 'bot-tok')
    expect(status).toBe('ok')
    expect(fetch).toHaveBeenCalledWith(
      'https://discord.com/api/v10/channels/thread-99',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({
          Authorization: 'Bot bot-tok',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ archived: true, locked: true }),
      })
    )
  })

  it('returns not_found on 404 and error on 403 or thrown network error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404 } as Response)
    expect(await archiveAndLockDiscordThread('thread-missing', 'bot-tok')).toBe('not_found')

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => 'Missing permissions',
    } as Response)
    expect(await archiveAndLockDiscordThread('thread-403', 'bot-tok')).toBe('error')

    vi.mocked(fetch).mockRejectedValueOnce(new Error('timeout'))
    expect(await archiveAndLockDiscordThread('thread-net', 'bot-tok')).toBe('error')
  })
})

describe('sendRaceResultNotification', () => {
  const sampleResult = (
    overrides: Partial<RaceResultNotificationData> = {}
  ): RaceResultNotificationData => ({
    eventName: 'Watkins Glen 6 Hours',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    teamName: 'APEX Blue',
    subsessionId: 80123456,
    startTime: new Date('2026-06-20T12:00:00Z'),
    raceDurationMins: 360,
    finishPosition: 2,
    finishPositionInClass: 1,
    carsInClass: 18,
    carsOverall: 45,
    strengthOfField: 2450,
    lapsComplete: 210,
    incidents: 8,
    isFinished: true,
    isDisqualified: false,
    reasonOut: 'Running',
    drivers: [{ custId: 1001, displayName: 'Alice', plannerName: 'Alice Planner' }],
    eventUrl: 'https://planner.example.com/events?eventId=ev-1',
    trophyRoomUrl: 'https://planner.example.com/trophy-room',
    ...overrides,
  })

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'main-notif-chan')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('skips gracefully when bot token or main notifications channel is missing', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')
    expect(await sendRaceResultNotification(sampleResult())).toBe(false)
    expect(fetch).not.toHaveBeenCalled()

    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'main-notif-chan')
    vi.stubEnv('DISCORD_BOT_TOKEN', '')
    expect(await sendRaceResultNotification(sampleResult())).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts strictly to the main notifications channel with embed, link buttons, and silent flag', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const ok = await sendRaceResultNotification(sampleResult())

    expect(ok).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://discord.com/api/v10/channels/main-notif-chan/messages')
    const body = JSON.parse(init!.body as string)
    expect(body.flags).toBe(4096)
    expect(body.embeds).toHaveLength(1)
    expect(body.embeds[0].title).toContain('🥇 APEX Blue')
    expect(body.embeds[0].description).toContain('Dentistry Award:')
    expect(body.embeds[0].description).toContain('Gold Dentistry')
    expect(body.components).toHaveLength(1)
    const labels = (body.components[0].components as Array<{ label: string }>).map((b) => b.label)
    expect(labels).toEqual(['iRacing Result', 'View Event', 'View Trophy Room'])
  })

  it('celebrates Dentistry-only non-podium finishes with tooth emoji title, emerald color, and View Trophy Room button', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200 } as Response)

    const ok = await sendRaceResultNotification(
      sampleResult({
        finishPosition: 10,
        finishPositionInClass: 5,
        incidents: 14, // 2.33x/hr -> Silver Dentistry (no Podium)
      })
    )

    expect(ok).toBe(true)
    const [, init] = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse(init!.body as string)
    expect(body.embeds[0].title).toBe('🦷✨ APEX Blue — Watkins Glen 6 Hours')
    expect(body.embeds[0].color).toBe(0x10b981)
    expect(body.embeds[0].description).not.toContain('Podium Trophy:')
    expect(body.embeds[0].description).toContain('Silver Dentistry · 2.33x/hr (14x in 6h)')
    const labels = (body.components[0].components as Array<{ label: string }>).map((b) => b.label)
    expect(labels).toEqual(['iRacing Result', 'View Event', 'View Trophy Room'])
  })

  it('returns false non-fatally on Discord HTTP or network errors', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: async () => 'err',
    } as Response)
    expect(await sendRaceResultNotification(sampleResult())).toBe(false)

    vi.mocked(fetch).mockRejectedValueOnce(new Error('network timeout'))
    expect(await sendRaceResultNotification(sampleResult())).toBe(false)
  })
})

describe('updateOnly in-place thread refresh mode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'bot-token-123')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'notif-chan-1')
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', 'forum-chan-1')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('upsertThreadMessage with updateOnly never posts a new message when no bot message exists', async () => {
    // findBotMessageInThread: /users/@me -> starter 404 -> messages []
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-1' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)

    const result = await upsertThreadMessage(
      'thread-1',
      { embeds: [{ title: 'Updated' }] },
      'bot-token-123',
      null,
      { updateOnly: true }
    )

    expect(result.response.ok).toBe(false)
    expect(result.response.status).toBe(404)
    expect(result.messageId).toBeNull()
    const postCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'POST')
    expect(postCalls).toHaveLength(0)
  })

  it('createOrUpdateEventThread with updateOnly patches starter message in-place without pinging, pinning, adding members, or recreating', async () => {
    // 1. GET /channels/evt-thread-1 (even if parent_id differs from forum, updateOnly stays in-place)
    // 2. PATCH /channels/evt-thread-1/messages/evt-msg-1
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'evt-thread-1', parent_id: 'legacy-chan-99' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'evt-msg-1' }),
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'Daytona 24',
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      carClasses: ['GT3'],
      timeslots: [
        {
          raceStartTime: new Date('2026-07-11T12:00:00Z'),
          teams: [
            {
              name: 'Alpha',
              members: [
                {
                  name: 'Alice',
                  carClass: 'GT3',
                  discordId: 'discord-alice',
                  registrationId: 'reg-1',
                },
              ],
            },
          ],
        },
      ],
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
      mentionRegistrationIds: ['reg-1'],
      updateOnly: true,
    })

    expect(result).toEqual({
      ok: true,
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    const [patchUrl, patchInit] = vi.mocked(fetch).mock.calls[1]
    expect(patchUrl).toBe('https://discord.com/api/v10/channels/evt-thread-1/messages/evt-msg-1')
    expect(patchInit?.method).toBe('PATCH')
    const patchBody = JSON.parse(patchInit?.body as string)
    expect(patchBody.content).toBeUndefined()
    expect(patchBody.allowed_mentions).toEqual({ users: [], parse: [] })
  })

  it('createOrUpdateEventThread with updateOnly returns safe error and never recreates a deleted 404 thread', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'Daytona 24',
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      carClasses: ['GT3'],
      timeslots: [],
      threadId: 'deleted-evt-thread',
      updateOnly: true,
    })

    expect(result).toEqual({
      ok: false,
      threadId: 'deleted-evt-thread',
      error: 'Thread not found or deleted in Discord',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('createOrUpdateTeamThread with updateOnly patches starter message in-place without pinning, adding members, or recreating', async () => {
    // 1. GET /channels/team-thread-1
    // 2. GET /channels/team-thread-1/messages/team-msg-1 (extractCreatedBy)
    // 3. PATCH /channels/team-thread-1/messages/team-msg-1
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-1', parent_id: 'forum-chan-1' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'team-msg-1',
          embeds: [{ fields: [{ name: 'Created By', value: 'Original Admin' }] }],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-msg-1' }),
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Alpha',
      teamOfficialName: 'Team Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'team-thread-1',
      existingMainMessageId: 'team-msg-1',
      memberDiscordIds: ['discord-alice'],
      members: ['Alice'],
      carClassName: 'GT3',
      actorName: 'Refresh Admin',
      updateOnly: true,
    })

    expect(result).toEqual({
      threadId: 'team-thread-1',
      mainMessageId: 'team-msg-1',
    })
    expect(fetch).toHaveBeenCalledTimes(3)
    const [patchUrl, patchInit] = vi.mocked(fetch).mock.calls[2]
    expect(patchUrl).toBe('https://discord.com/api/v10/channels/team-thread-1/messages/team-msg-1')
    expect(patchInit?.method).toBe('PATCH')
    const patchBody = JSON.parse(patchInit?.body as string)
    const fields = patchBody.embeds[0].fields as Array<{ name: string; value: string }>
    expect(fields).toContainEqual({ name: 'Created By', value: 'Original Admin', inline: true })
    expect(fields).toContainEqual({ name: 'Edited By', value: 'Refresh Admin', inline: true })
  })

  it('createOrUpdateTeamThread with updateOnly throws safe error and NEVER creates a replacement thread on 404', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    } as Response)

    await expect(
      createOrUpdateTeamThread({
        teamName: 'Alpha',
        teamOfficialName: 'Team Alpha',
        eventName: 'Daytona 24',
        raceStartTime: new Date('2026-07-11T12:00:00Z'),
        existingThreadId: 'deleted-team-thread',
        members: ['Alice'],
        updateOnly: true,
      })
    ).rejects.toThrow('Thread not found or deleted in Discord')

    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('upsertThreadMessage with updateOnly fails fast on 403/429 without retrying and never posts a reply message', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      text: async () => '{"message":"rate limited"}',
    } as Response)

    await expect(
      upsertThreadMessage(
        'thread-1',
        { embeds: [{ title: 'Updated' }] },
        'bot-token-123',
        'msg-1',
        { updateOnly: true }
      )
    ).rejects.toThrow(/429/)

    // Single PATCH attempt only: no retry amplification and no fallback POST /messages
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PATCH')
  })

  it('upsertThreadMessage with updateOnly recovers from a stale existingMessageId 404 by discovering and patching the bot message', async () => {
    vi.mocked(fetch)
      // 1. Direct PATCH with stale message ID -> 404 (Unknown Message, not 10003)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008 }),
      } as Response)
      // 2. findBotMessageInThread -> GET /users/@me
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-1' }),
      } as Response)
      // 3. findBotMessageInThread -> GET starter message (matches bot)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-1', author: { id: 'bot-1' } }),
      } as Response)
      // 4. PATCH discovered message -> 200 OK
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'thread-1' }),
      } as Response)

    const result = await upsertThreadMessage(
      'thread-1',
      { embeds: [{ title: 'Recovered' }] },
      'bot-token-123',
      'stale-msg-99',
      { updateOnly: true }
    )

    expect(result.response.ok).toBe(true)
    expect(result.messageId).toBe('thread-1')
    const postCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'POST')
    expect(postCalls).toHaveLength(0)
  })

  it('createOrUpdateEventThread with updateOnly never calls POST /threads when post-GET upsert returns 404 or throws 403/429/500, and works with only DISCORD_BOT_TOKEN set', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', '')

    // Post-GET upsert 404 (thread channel deleted between GET and PATCH -> 404/10003)
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'evt-thread-1', parent_id: 'chan-1' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10003 }),
      } as Response)

    const notFoundResult = await createOrUpdateEventThread({
      eventName: 'Daytona 24',
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      carClasses: ['GT3'],
      timeslots: [],
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
      updateOnly: true,
    })

    expect(notFoundResult).toEqual({
      ok: false,
      threadId: 'evt-thread-1',
      error: 'Thread or starter message not found in Discord',
    })

    // Post-GET upsert 403 Forbidden (fails fast without retries or POST /threads)
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'evt-thread-1', parent_id: 'chan-1' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        text: async () => 'Missing Access',
      } as Response)

    const forbiddenResult = await createOrUpdateEventThread({
      eventName: 'Daytona 24',
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      carClasses: ['GT3'],
      timeslots: [],
      threadId: 'evt-thread-1',
      mainMessageId: 'evt-msg-1',
      updateOnly: true,
    })

    expect(forbiddenResult).toEqual({
      ok: false,
      threadId: 'evt-thread-1',
      error: 'Missing Discord permissions',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    const postCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'POST')
    expect(postCalls).toHaveLength(0)
  })

  it('createOrUpdateTeamThread with updateOnly updates a legacy non-forum thread in-place and never creates replacement threads on post-GET 404/429/500', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')

    // 1. Legacy non-forum parent_id -> still updated in-place without recreation
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'legacy-team-thread', parent_id: 'old-notif-channel' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'legacy-msg-1', embeds: [{ fields: [] }] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'legacy-msg-1' }),
      } as Response)

    const okResult = await createOrUpdateTeamThread({
      teamName: 'Alpha',
      eventName: 'Daytona 24',
      raceStartTime: new Date('2026-07-11T12:00:00Z'),
      existingThreadId: 'legacy-team-thread',
      existingMainMessageId: 'legacy-msg-1',
      members: ['Alice'],
      updateOnly: true,
    })
    expect(okResult).toEqual({ threadId: 'legacy-team-thread', mainMessageId: 'legacy-msg-1' })

    // 2. Post-GET 429 during PATCH -> fails fast without retries or POST /threads
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-thread-1', parent_id: 'forum-chan-1' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'team-msg-1', embeds: [{ fields: [] }] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        text: async () => '{"retry_after":5}',
      } as Response)

    await expect(
      createOrUpdateTeamThread({
        teamName: 'Alpha',
        eventName: 'Daytona 24',
        raceStartTime: new Date('2026-07-11T12:00:00Z'),
        existingThreadId: 'team-thread-1',
        existingMainMessageId: 'team-msg-1',
        members: ['Alice'],
        updateOnly: true,
      })
    ).rejects.toThrow('Discord rate limit exceeded')

    expect(fetch).toHaveBeenCalledTimes(3)
    const postCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'POST')
    expect(postCalls).toHaveLength(0)
  })

  it('rejects path-traversal Discord thread IDs in updateOnly mode before issuing any fetch', async () => {
    const eventResult = await createOrUpdateEventThread({
      eventName: 'Daytona 24',
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      carClasses: ['GT3'],
      timeslots: [],
      threadId: '../channels/evil',
      updateOnly: true,
    })
    expect(eventResult).toEqual({
      ok: false,
      threadId: '../channels/evil',
      error: 'Invalid Discord thread ID',
    })

    await expect(
      createOrUpdateTeamThread({
        teamName: 'Alpha',
        eventName: 'Daytona 24',
        raceStartTime: new Date('2026-07-11T12:00:00Z'),
        existingThreadId: '12345/messages/999',
        members: ['Alice'],
        updateOnly: true,
      })
    ).rejects.toThrow('Invalid Discord thread ID')

    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('sendEventSpotlightNotification', () => {
  beforeEach(() => {
    vi.stubEnv('DISCORD_BOT_TOKEN', 'fake-bot-token')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '555444333222111000')
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('returns configured error without fetching when bot token or channel ID is missing', async () => {
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', '')

    const result = await sendEventSpotlightNotification({
      eventName: 'Unofficial Enduro',
      eventUrl: 'https://planner.example.com/events?eventId=evt-1',
      raceTimes: [new Date('2026-08-22T12:00:00.000Z')],
      carClasses: ['GT3'],
    })

    expect(result).toEqual({
      ok: false,
      error: 'Discord notifications are not configured.',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts a non-silent spotlight message with empty allowed_mentions and View Thread button when linked', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
    } as Response)

    const result = await sendEventSpotlightNotification({
      headline: '📣 Custom @everyone Event',
      message: 'Sign up @here!',
      eventName: 'Unofficial Le Mans 12hr',
      eventUrl: 'https://planner.example.com/events?eventId=evt-lm',
      track: 'Le Mans',
      durationMins: 720,
      raceTimes: [new Date('2026-08-22T12:00:00.000Z')],
      carClasses: ['GT3', 'GTP'],
      sportingRuleset: 'IMSA',
      registeredCount: 3,
      announcedByName: 'Alice',
      guildId: '111222333444555666',
      threadId: '999888777666555444',
    })

    expect(result).toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe('https://discord.com/api/v10/channels/555444333222111000/messages')
    expect(init?.method).toBe('POST')

    const body = JSON.parse(init!.body as string) as Record<string, unknown>
    expect(body.flags).toBeUndefined()
    expect(body.allowed_mentions).toEqual({ parse: [] })
    expect(body.embeds).toHaveLength(1)
    expect(body.components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: 'View Event',
            url: 'https://planner.example.com/events?eventId=evt-lm',
          },
          {
            type: 2,
            style: 5,
            label: 'View Thread',
            url: 'https://discord.com/channels/111222333444555666/999888777666555444',
          },
        ],
      },
    ])
  })

  it('returns safe formatted error messages on Discord HTTP errors and network failures', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () => '{"message":"Missing Permissions"}',
    } as Response)

    const httpErrResult = await sendEventSpotlightNotification({
      eventName: 'Unofficial Enduro',
      eventUrl: 'https://planner.example.com/events?eventId=evt-1',
      raceTimes: [new Date('2026-08-22T12:00:00.000Z')],
      carClasses: ['GT3'],
    })

    expect(httpErrResult.ok).toBe(false)
    expect(httpErrResult.error).toBe('Missing Discord permissions')

    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network down'))
    const networkErrResult = await sendEventSpotlightNotification({
      eventName: 'Unofficial Enduro',
      eventUrl: 'https://planner.example.com/events?eventId=evt-1',
      raceTimes: [new Date('2026-08-22T12:00:00.000Z')],
      carClasses: ['GT3'],
    })

    expect(networkErrResult).toEqual({
      ok: false,
      error: 'Failed to update Discord thread',
    })
  })
})

describe('malformed 200 OK Discord API payloads', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'fake-bot-token')
    vi.stubEnv('DISCORD_GUILD_ID', 'fake-guild-id')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'fake-channel-id')
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', 'fake-forum-id')
    vi.stubEnv('DISCORD_ADMIN_ROLE_IDS', 'role1, , role2,')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('checkGuildMembership returns API_ERROR for empty {} 200 OK payload', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response)

    const result = await checkGuildMembership('123456789')
    expect(result.status).toBe(GuildMembershipStatus.API_ERROR)
    expect(mockLogger.error).toHaveBeenCalled()
  })

  it('verifyBotToken returns null for malformed 200 OK payload', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ id: 'bot-1' }),
    } as Response)

    await expect(verifyBotToken()).resolves.toBeNull()
    expect(mockLogger.error).toHaveBeenCalled()
  })

  it('verifyGuildAccess returns null for empty name 200 OK payload', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ name: '' }),
    } as Response)

    await expect(verifyGuildAccess()).resolves.toBeNull()
    expect(mockLogger.error).toHaveBeenCalled()
  })

  it('verifyAdminRoles returns [] for malformed 200 OK payload and ignores trailing/empty commas', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ roles: [] }),
    } as Response)

    await expect(verifyAdminRoles()).resolves.toEqual([])
    expect(mockLogger.error).toHaveBeenCalled()

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [
        { id: 'role1', name: 'Admin' },
        { id: 'role2', name: 'Moderator' },
        { id: 'role3', name: 'Driver' },
      ],
    } as Response)

    await expect(verifyAdminRoles()).resolves.toEqual(['Admin', 'Moderator'])
  })

  it('verifyNotificationsChannel and verifyEventsForum return null for missing or empty name', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ name: '' }),
    } as Response)
    await expect(verifyNotificationsChannel()).resolves.toBeNull()

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response)
    await expect(verifyEventsForum()).resolves.toBeNull()
    expect(mockLogger.error).toHaveBeenCalledTimes(2)
  })

  it('getDiscordThreadParentInfo throws on invalid 200 OK payload instead of returning parentId null', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ parent_id: 12345 }),
    } as Response)

    await expect(
      getDiscordThreadParentInfo({ threadId: 'thread-123', botToken: 'fake-bot-token' })
    ).rejects.toThrow('Invalid Discord channel payload for thread thread-123')
  })

  it('findBotMessageInThread throws on invalid 200 OK messages payload', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/users/@me')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'bot-user-123' }),
        } as Response
      }
      if (url.includes('/messages/thread-123')) {
        return {
          ok: false,
          status: 404,
          statusText: 'Not Found',
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [] }),
      } as Response
    })

    await expect(findBotMessageInThread('thread-123', 'fake-bot-token')).rejects.toThrow(
      'Invalid Discord messages payload'
    )
  })
})
