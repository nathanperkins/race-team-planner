import pRetry, { AbortError } from 'p-retry'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { appTitle, appLocale, appTimeZone } from './config'
import {
  EventSpotlightNotificationData,
  NewEventNotificationData,
  OnboardingNotificationData,
  RaceResultNotificationData,
  RegistrationNotificationData,
  StrategyLinkThreadNotificationData,
  WeeklyScheduleEvent,
  buildDiscordWebLink,
  buildEventSpotlightButtons,
  buildEventSpotlightEmbed,
  buildEventThreadName,
  buildNewEventEmbeds,
  buildOnboardingEmbed,
  buildRaceResultButtons,
  buildRaceResultEmbed,
  buildRegistrationEmbed,
  buildStrategyLinkThreadNotification,
  buildTeamThreadButtons,
  buildTeamThreadEmbed,
  buildTeamThreadName,
  buildTeamsAssignedEmbeds,
  buildViewEventButton,
  collectDiscordIds,
  formatSafeDiscordErrorMessage,
  getDiscordEmbedCharCount,
  isSafeDiscordId,
  isSafeHttpUrl,
  parseDiscordErrorBody,
} from './discord-utils'
import { createLogger } from './logger'

const logger = createLogger('discord')

const DISCORD_API_BASE = 'https://discord.com/api/v10'

const DISCORD_FETCH_TIMEOUT_MS = 10_000

function discordFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
  return fetch(url, {
    ...init,
    signal,
  })
}

const DISCORD_RETRY_CONFIG = { retries: 3, minTimeout: 100, maxTimeout: 2000, factor: 2 }

/** Auto-archive duration for Discord threads in minutes (1 day = 1440). */
const THREAD_AUTO_ARCHIVE_DURATION = 1440

async function getDiscordThreadParentInfo(options: { threadId: string; botToken: string }) {
  if (!isSafeDiscordId(options.threadId)) {
    throw new Error('Invalid Discord thread ID')
  }
  const encodedThreadId = encodeURIComponent(options.threadId)
  return pRetry(async () => {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${encodedThreadId}`, {
      headers: {
        Authorization: `Bot ${options.botToken}`,
      },
    })

    if (response.status === 404) {
      return { exists: false as const, parentId: null as string | null }
    }

    if (!response.ok) {
      const errorText = await response.text()
      const message = `Unable to verify thread parent ${options.threadId}: ${response.status} ${response.statusText} - ${errorText}`
      if (response.status >= 400 && response.status < 500) {
        throw new AbortError(message)
      }
      throw new Error(message)
    }

    const body = (await response.json()) as { parent_id?: string | null }
    return { exists: true as const, parentId: body.parent_id ?? null }
  }, DISCORD_RETRY_CONFIG)
}

import { GuildMembershipStatus } from './auth-errors'
export { GuildMembershipStatus }

export interface GuildMembershipResult {
  status: GuildMembershipStatus
  roles?: string[]
  nick?: string | null
  user?: {
    id: string
    username: string
    discriminator?: string
    avatar?: string
    global_name?: string
  } | null
}

/**
 * Checks if a user is a member of the configured Discord guild.
 * Requires DISCORD_BOT_TOKEN and DISCORD_GUILD_ID to be set.
 *
 * @param userId The Discord User ID to check
 * @returns Object with status and user roles
 */
export async function checkGuildMembership(userId: string): Promise<GuildMembershipResult> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const guildId = process.env.DISCORD_GUILD_ID

  if (!botToken || !guildId) {
    logger.warn(
      '⚠️ Discord membership check skipped: DISCORD_BOT_TOKEN or DISCORD_GUILD_ID missing'
    )
    return { status: GuildMembershipStatus.CONFIG_ERROR }
  }

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/guilds/${guildId}/members/${userId}`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
      signal: AbortSignal.timeout(10_000),
    })

    if (response.ok) {
      const data = await response.json()
      return {
        status: GuildMembershipStatus.MEMBER,
        roles: data.roles || [],
        nick: data.nick || data.user?.global_name || data.user?.username || null,
        user: data.user || null,
      }
    } else if (response.status === 404) {
      return { status: GuildMembershipStatus.NOT_MEMBER }
    } else {
      logger.error(
        `Discord API error checking membership for ${userId}: ${response.status} ${response.statusText}`
      )
      return { status: GuildMembershipStatus.API_ERROR }
    }
  } catch (error) {
    logger.error({ err: error }, 'Failed to check Discord guild membership')
    return { status: GuildMembershipStatus.API_ERROR }
  }
}

/**
 * Diagnostic function to check if the Bot Token is valid and what bot it belongs to.
 */
export async function verifyBotToken(): Promise<{ name: string; id: string } | null> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) return null

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/users/@me`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (response.ok) {
      const data = await response.json()
      return { name: data.username, id: data.id }
    } else {
      const text = await response.text()
      logger.error(
        { status: response.status, statusText: response.statusText, text },
        '❌ Discord Token Verification Failed'
      )
      return null
    }
  } catch (error) {
    logger.error({ err: error }, '❌ Failed to connect to Discord API during verification')
    return null
  }
}

/**
 * Diagnostic function to check if the bot can access the configured guild.
 */
export async function verifyGuildAccess(): Promise<{ name: string } | null> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const guildId = process.env.DISCORD_GUILD_ID

  if (!botToken || !guildId) return null

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/guilds/${guildId}`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (response.ok) {
      const data = await response.json()
      return { name: data.name }
    } else {
      const text = await response.text()
      logger.error(
        { status: response.status, statusText: response.statusText, text },
        '❌ Discord Guild Access Failed'
      )
      return null
    }
  } catch (error) {
    logger.error({ err: error }, '❌ Failed to connect to Discord API during guild verification')
    return null
  }
}

interface DiscordRole {
  id: string
  name: string
}

/**
 * Find the first message in a thread authored by the bot.
 * Returns the message ID if found, or null if not found.
 */
export async function findBotMessageInThread(
  threadId: string,
  botToken: string
): Promise<string | null> {
  if (!isSafeDiscordId(threadId)) {
    throw new Error('Invalid Discord thread ID')
  }
  const encodedThreadId = encodeURIComponent(threadId)

  return pRetry(async () => {
    // Get bot's own user ID
    const botInfo = await discordFetch(`${DISCORD_API_BASE}/users/@me`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (!botInfo.ok) {
      const errorText = await botInfo.text()
      const message = `Failed to get bot user ID: ${botInfo.status} ${botInfo.statusText} - ${errorText}`
      if (botInfo.status >= 400 && botInfo.status < 500) {
        throw new AbortError(message)
      }
      throw new Error(message)
    }

    const botUserId = (await botInfo.json()).id
    if (!botUserId) {
      throw new Error('Bot user ID is missing from API response')
    }

    // In Discord forum threads, the starter message has ID === threadId.
    // Discord's GET /messages endpoint does NOT include the thread starter message
    // in its results (forum thread limitation), so we must check for it directly first.
    const starterResponse = await discordFetch(
      `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages/${encodedThreadId}`,
      {
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
      }
    )

    if (starterResponse.ok) {
      const starterMessage = await starterResponse.json()
      if (starterMessage?.author?.id === botUserId) {
        return threadId
      }
    }

    // Fallback: fetch the oldest messages in the thread using after=0.
    // The Discord API returns messages in ascending (oldest-first) order when
    // the `after` parameter is used, unlike the default descending order.
    // Snowflake 0 predates all Discord messages, so after=0 returns the very
    // first messages posted in the thread.
    //
    // The bot's roster message is always one of the first messages posted, so
    // fetching from the beginning is more reliable than fetching recent messages,
    // which may no longer contain the roster message once the thread is active.
    const messagesResponse = await discordFetch(
      `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages?limit=5&after=0`,
      {
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
      }
    )

    if (!messagesResponse.ok) {
      const errorText = await messagesResponse.text()
      const message = `Failed to fetch messages from thread ${threadId}: ${messagesResponse.status} ${messagesResponse.statusText} - ${errorText}`
      if (messagesResponse.status >= 400 && messagesResponse.status < 500) {
        throw new AbortError(message)
      }
      throw new Error(message)
    }

    const messages = await messagesResponse.json()

    // Find the first message authored by this bot.
    // No reversal needed — after=0 already returns messages oldest-first.
    const existingMessage = Array.isArray(messages)
      ? messages.find(
          (message: { author?: { id?: string } }) => botUserId && message?.author?.id === botUserId
        )
      : null

    return existingMessage?.id ?? null
  }, DISCORD_RETRY_CONFIG)
}

export interface UpsertThreadMessageResult {
  response: Response
  messageId: string | null
}

export interface TeamThreadResult {
  threadId: string
  mainMessageId: string | null
}

const DISCORD_ERROR_UNKNOWN_CHANNEL = 10003

async function isDiscordUnknownChannelResponse(response: Response): Promise<boolean> {
  if (response.status !== 404) return false
  try {
    const readable = typeof response.clone === 'function' ? response.clone() : response
    if (typeof readable.json === 'function') {
      const body = (await readable.json()) as { code?: unknown } | null
      return body?.code === DISCORD_ERROR_UNKNOWN_CHANNEL
    }
  } catch {
    // Ignore empty or non-JSON responses (e.g., partial test mocks)
  }
  return false
}

async function extractDiscordMessageId(
  response: Response,
  fallbackId: string | null = null
): Promise<string | null> {
  try {
    const readable = typeof response.clone === 'function' ? response.clone() : response
    if (typeof readable.json === 'function') {
      const data = (await readable.json()) as { id?: unknown } | null
      if (typeof data?.id === 'string' && data.id.length > 0) {
        return data.id
      }
    }
  } catch {
    // Ignore empty or non-JSON responses (e.g., partial test mocks)
  }
  return fallbackId
}

function extractCreatedThreadMessageId(
  thread: { id?: unknown; message?: { id?: unknown } | null } | null | undefined,
  fallbackThreadId: string | null
): string | null {
  if (typeof thread?.message?.id === 'string' && thread.message.id.length > 0) {
    return thread.message.id
  }
  return fallbackThreadId
}

async function patchThreadMessage(
  threadId: string,
  messageId: string,
  payload: {
    content?: string
    embeds?: unknown[]
    allowed_mentions?: { users?: string[]; parse?: string[] }
    components?: unknown[]
  },
  botToken: string
): Promise<Response> {
  if (!isSafeDiscordId(threadId) || !isSafeDiscordId(messageId)) {
    throw new Error('Invalid Discord thread ID')
  }
  const encodedThreadId = encodeURIComponent(threadId)
  const encodedMessageId = encodeURIComponent(messageId)

  return pRetry(async () => {
    const response = await discordFetch(
      `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages/${encodedMessageId}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    )
    // Don't retry 404 - message was deleted or ID is stale
    if (response.status === 404) {
      return response
    }
    // Fail fast on non-retryable 4xx statuses (400/401/403/429) without retry amplification
    if (!response.ok) {
      const errorText = await response.text()
      const message = `Failed to edit message ${messageId}: ${response.status} ${response.statusText} - ${errorText}`
      if (response.status >= 400 && response.status < 500) {
        throw new AbortError(message)
      }
      throw new Error(message)
    }
    return response
  }, DISCORD_RETRY_CONFIG)
}

/**
 * Upserts a message in a Discord thread.
 * When `existingMessageId` is provided, attempts a direct `PATCH` without searching
 * the thread. If `existingMessageId` is omitted or returns `404` (Unknown Message),
 * falls back to `findBotMessageInThread` and edits the discovered message or posts
 * a new one (unless `options.updateOnly` is `true`, in which case it never posts a
 * new reply message). If Discord reports `404` with code `10003` (Unknown Channel),
 * returns immediately so callers can execute thread replacement without burning retries.
 *
 * @param threadId - The Discord thread/channel ID
 * @param payload - The message payload (content, embeds, etc.)
 * @param botToken - The Discord bot token
 * @param existingMessageId - Optional stored Discord message ID for direct PATCH
 * @param options - Optional flags (e.g. `updateOnly` to prevent posting a new message)
 * @returns The Discord API Response and resolved main message ID (when available)
 */
export async function upsertThreadMessage(
  threadId: string,
  payload: {
    content?: string
    embeds?: unknown[]
    allowed_mentions?: { users?: string[]; parse?: string[] }
    components?: unknown[]
  },
  botToken: string,
  existingMessageId?: string | null,
  options?: { updateOnly?: boolean }
): Promise<UpsertThreadMessageResult> {
  if (!isSafeDiscordId(threadId)) {
    throw new Error('Invalid Discord thread ID')
  }
  const encodedThreadId = encodeURIComponent(threadId)
  const updateOnly = options?.updateOnly === true
  const storedMessageId = isSafeDiscordId(existingMessageId) ? existingMessageId : null
  let storedMessageNotFound = false

  if (storedMessageId) {
    try {
      const editResponse = await patchThreadMessage(threadId, storedMessageId, payload, botToken)
      if (editResponse.ok) {
        logger.info(`✏️ Updated existing message in thread ${threadId}`)
        return { response: editResponse, messageId: storedMessageId }
      }
      if (editResponse.status === 404) {
        if (await isDiscordUnknownChannelResponse(editResponse)) {
          logger.warn(
            { existingMessageId: storedMessageId, threadId },
            'Thread channel not found (404/10003), skipping fallback search'
          )
          return { response: editResponse, messageId: null }
        }
        storedMessageNotFound = true
        logger.info(
          { existingMessageId: storedMessageId, threadId },
          'Stored message not found (404), falling back to thread search'
        )
      }
    } catch (error) {
      // Edit failed after retries - log and fall through to create new message (unless updateOnly)
      logger.warn(
        { err: error, existingMessageId: storedMessageId, threadId },
        'Failed to edit existing message after retries'
      )
      if (updateOnly) {
        throw error
      }
      // Fall through to create new message
    }
  }

  if (!storedMessageId || storedMessageNotFound) {
    const discoveredMessageId = await findBotMessageInThread(threadId, botToken)

    if (discoveredMessageId && discoveredMessageId !== storedMessageId) {
      // Try to edit discovered message, with retry for network errors and transient HTTP errors
      try {
        const editResponse = await patchThreadMessage(
          threadId,
          discoveredMessageId,
          payload,
          botToken
        )

        if (editResponse.ok) {
          logger.info(`✏️ Updated existing message in thread ${threadId}`)
          return { response: editResponse, messageId: discoveredMessageId }
        }
        if (editResponse.status === 404) {
          if (await isDiscordUnknownChannelResponse(editResponse)) {
            logger.warn(
              { existingMessageId: discoveredMessageId, threadId },
              'Thread channel not found (404/10003), skipping fallback create'
            )
            return { response: editResponse, messageId: null }
          }
          if (updateOnly) {
            return { response: editResponse, messageId: null }
          }
          logger.info(
            { existingMessageId: discoveredMessageId },
            'Message not found, will create new message'
          )
          // Fall through to create new message
        }
      } catch (error) {
        // Edit failed after retries - log and fall through to create new message (unless updateOnly)
        logger.warn(
          { err: error, existingMessageId: discoveredMessageId, threadId },
          'Failed to edit existing message after retries'
        )
        if (updateOnly) {
          throw error
        }
        // Fall through to create new message
      }
    }
  }

  if (updateOnly) {
    logger.warn(
      { threadId, existingMessageId: storedMessageId },
      'Skipping new message creation in updateOnly mode: starter/bot message not found'
    )
    return {
      response: new Response('Starter message not found', {
        status: 404,
        statusText: 'Not Found',
      }),
      messageId: null,
    }
  }

  // Post new message if no existing message or edit failed
  // pRetry will only retry network errors (fetch throws) not HTTP errors (response.ok = false)
  const resp = await pRetry(async () => {
    return await discordFetch(`${DISCORD_API_BASE}/channels/${encodedThreadId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
  }, DISCORD_RETRY_CONFIG)

  if (resp.ok) {
    const createdMessageId = await extractDiscordMessageId(resp)
    logger.info(`✅ Created new message in thread ${threadId}`)
    return { response: resp, messageId: createdMessageId }
  }

  logger.warn(
    `❌ Failed to create message in thread ${threadId}: ${resp.status} ${resp.statusText}`
  )
  return { response: resp, messageId: null }
}

/**
 * Diagnostic function to verify configured admin roles.
 */
export async function verifyAdminRoles(): Promise<string[]> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const guildId = process.env.DISCORD_GUILD_ID
  const adminRoleIdsStr = process.env.DISCORD_ADMIN_ROLE_IDS

  if (!botToken || !guildId || !adminRoleIdsStr) return []

  const adminRoleIds = adminRoleIdsStr.split(',').map((id) => id.trim())

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/guilds/${guildId}/roles`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (response.ok) {
      const roles: DiscordRole[] = await response.json()
      const foundRoles = roles.filter((r) => adminRoleIds.includes(r.id)).map((r) => r.name)
      return foundRoles
    } else {
      logger.error(`❌ Discord Admin Role Verification Failed: ${response.status}`)
      return []
    }
  } catch (error) {
    logger.error({ err: error }, '❌ Failed to connect to Discord API during role verification')
    return []
  }
}

/**
 * Diagnostic function to verify the notifications channel is accessible.
 */
export async function verifyNotificationsChannel(): Promise<{ name: string } | null> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) return null

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (response.ok) {
      const data = await response.json()
      return { name: data.name }
    } else {
      const text = await response.text()
      logger.error(
        { status: response.status, statusText: response.statusText, text },
        '❌ Discord Notifications Channel Access Failed'
      )
      return null
    }
  } catch (error) {
    logger.error({ err: error }, '❌ Failed to connect to Discord API during channel verification')
    return null
  }
}

/**
 * Diagnostic function to verify the events forum is accessible if configured.
 */
export async function verifyEventsForum(): Promise<{ name: string } | null> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const forumId = process.env.DISCORD_EVENTS_FORUM_ID

  if (!botToken || !forumId) return null

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${forumId}`, {
      headers: {
        Authorization: `Bot ${botToken}`,
      },
    })

    if (response.ok) {
      const data = await response.json()
      return { name: data.name }
    } else {
      const text = await response.text()
      logger.error(
        { status: response.status, statusText: response.statusText, text },
        '❌ Discord Events Forum Access Failed'
      )
      return null
    }
  } catch (error) {
    logger.error({ err: error }, '❌ Failed to connect to Discord API during forum verification')
    return null
  }
}

/**
 * Sends a Discord notification when a user registers for a race.
 * Uses the bot token to send messages to a configured channel.
 * Requires DISCORD_BOT_TOKEN and DISCORD_NOTIFICATIONS_CHANNEL_ID to be set.
 */
export async function sendRegistrationNotification(
  data: RegistrationNotificationData
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      'Discord registration notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return false
  }

  try {
    const resolvedData: RegistrationNotificationData = {
      ...data,
      userGuideUrl: data.userGuideUrl ?? process.env.USER_GUIDE_URL,
    }
    const notificationEmbed = buildRegistrationEmbed(resolvedData, appTitle, {
      includeRegisteredDrivers: true,
      includeDiscussionLink: false,
      includeHowToSignUp: true,
    })
    const threadEmbed = buildRegistrationEmbed(data, appTitle, {
      includeDiscussionLink: false,
    })

    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        embeds: [notificationEmbed],
        components: [
          {
            type: 1,
            components: [
              buildViewEventButton(data.eventUrl),
              {
                type: 2,
                style: 5,
                label: 'View Thread',
                url: buildDiscordWebLink({ guildId: data.guildId, threadId: data.threadId }),
              },
            ],
          },
        ],
        flags: 4096, // Suppress notifications (silent)
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error(
        'Failed to send Discord registration notification: %d %s: %s',
        response.status,
        response.statusText,
        errorText
      )
      return false
    }

    if (data.threadId && data.threadId !== channelId) {
      const threadResponse = await discordFetch(
        `${DISCORD_API_BASE}/channels/${data.threadId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bot ${botToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            embeds: [threadEmbed],
            flags: 4096, // Suppress notifications (silent)
          }),
        }
      )

      if (!threadResponse.ok) {
        const threadErrorText = await threadResponse.text()
        logger.error(
          'Failed to send Discord registration notification to thread %s: %d %s: %s',
          data.threadId,
          threadResponse.status,
          threadResponse.statusText,
          threadErrorText
        )
      }
    }

    logger.info(
      { userName: data.userName, eventName: data.eventName },
      'Registration notification sent'
    )
    return true
  } catch (error) {
    logger.error({ err: error }, 'Error sending Discord registration notification')
    return false
  }
}

/**
 * Sends a Discord notification when a user completes onboarding.
 * Requires DISCORD_BOT_TOKEN and DISCORD_NOTIFICATIONS_CHANNEL_ID to be set.
 */
export async function sendOnboardingNotification(
  data: OnboardingNotificationData
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      '⚠️ Discord onboarding notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return false
  }

  try {
    const embed = buildOnboardingEmbed(data, appTitle)

    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        embeds: [embed],
        flags: 4096, // Suppress notifications (silent)
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error(
        { status: response.status, statusText: response.statusText, errorText },
        'Failed to send Discord onboarding notification'
      )
      return false
    }

    logger.info({ userName: data.userName }, '✅ Onboarding notification sent')
    return true
  } catch (error) {
    logger.error({ err: error }, 'Error sending Discord onboarding notification')
    return false
  }
}

/**
 * Sends a weekly schedule notification with upcoming events for the weekend.
 */
export async function sendWeeklyScheduleNotification(
  events: WeeklyScheduleEvent[]
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      '⚠️ Discord weekly schedule notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return false
  }

  if (events.length === 0) {
    return false
  }

  try {
    const { buildWeeklyScheduleEmbeds } = await import('./discord-utils')
    const embeds = buildWeeklyScheduleEmbeds(events)

    // Discord allows up to 10 embeds per message.
    const chunks = []
    for (let i = 0; i < embeds.length; i += 10) {
      chunks.push(embeds.slice(i, i + 10))
    }

    let allSucceeded = true
    for (const chunk of chunks) {
      const chunkIndex = chunks.indexOf(chunk) + 1
      const resp = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: chunk === chunks[0] ? '**Upcoming Races for this Weekend** 🏁' : undefined,
          embeds: chunk,
          flags: 4096, // Suppress notifications (silent)
        }),
      })
      if (resp.ok) {
        logger.info({ chunkIndex, totalChunks: chunks.length }, '✅ Weekly schedule chunk sent')
      } else {
        const errorText = await resp.text()
        logger.error(
          {
            chunkIndex,
            totalChunks: chunks.length,
            status: resp.status,
            statusText: resp.statusText,
            errorText,
          },
          '❌ Failed to send weekly schedule chunk'
        )
        allSucceeded = false
      }
    }

    return allSucceeded
  } catch (error) {
    logger.error({ err: error }, 'Error sending Discord weekly schedule notification')
    return false
  }
}

/**
 * Sends a silent Discord notification announcing newly discovered iRacing events.
 * Requires DISCORD_BOT_TOKEN and DISCORD_NOTIFICATIONS_CHANNEL_ID to be set.
 */
export async function sendNewEventsNotification(
  events: NewEventNotificationData[]
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      '⚠️ Discord new events notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return false
  }

  if (events.length === 0) {
    return false
  }

  try {
    const embeds = buildNewEventEmbeds(events, appTitle)
    if (embeds.length === 0) {
      return false
    }

    const headerContent =
      events.length === 1
        ? '**New iRacing Event Discovered** 🏁'
        : `**${events.length} New iRacing Events Discovered** 🏁`

    const singleEventUrl = events.length === 1 ? events[0].eventUrl?.trim() : ''
    const singleEventComponents =
      singleEventUrl && isSafeHttpUrl(singleEventUrl) && singleEventUrl.length <= 512
        ? [
            {
              type: 1,
              components: [buildViewEventButton(singleEventUrl)],
            },
          ]
        : undefined

    // Discord enforces BOTH <= 10 embeds per message AND <= 6,000 combined
    // characters across all embeds in a single message (use 5,800 safety margin).
    const maxEmbedsPerMessage = 10
    const maxEmbedCharsPerMessage = 5800
    const chunks: (typeof embeds)[] = []
    let currentBatch: typeof embeds = []
    let currentBatchChars = 0

    for (const embed of embeds) {
      const embedChars = getDiscordEmbedCharCount(embed)
      if (
        currentBatch.length > 0 &&
        (currentBatch.length >= maxEmbedsPerMessage ||
          currentBatchChars + embedChars > maxEmbedCharsPerMessage)
      ) {
        chunks.push(currentBatch)
        currentBatch = [embed]
        currentBatchChars = embedChars
      } else {
        currentBatch.push(embed)
        currentBatchChars += embedChars
      }
    }
    if (currentBatch.length > 0) {
      chunks.push(currentBatch)
    }

    let allSucceeded = true
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]
      const isFirst = i === 0
      const resp = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: isFirst ? headerContent : undefined,
          embeds: chunk,
          components: isFirst ? singleEventComponents : undefined,
          flags: 4096, // Suppress notifications (silent)
        }),
      })

      if (resp.ok) {
        logger.info(
          { chunkIndex: i + 1, totalChunks: chunks.length, eventCount: events.length },
          '✅ New events notification chunk sent'
        )
      } else {
        const errorText = await resp.text()
        logger.error(
          {
            chunkIndex: i + 1,
            totalChunks: chunks.length,
            status: resp.status,
            statusText: resp.statusText,
            errorText,
          },
          '❌ Failed to send new events notification chunk'
        )
        allSucceeded = false
      }
    }

    return allSucceeded
  } catch (error) {
    logger.error({ err: error }, 'Error sending Discord new events notification')
    return false
  }
}

/**
 * Manually announces or highlights an event as an Event Spotlight in the main
 * Discord notifications channel (`DISCORD_NOTIFICATIONS_CHANNEL_ID`).
 * Posts as a normal (non-silent) channel message without mention pings.
 */
export async function sendEventSpotlightNotification(
  data: EventSpotlightNotificationData & {
    guildId?: string | null
    threadId?: string | null
  }
): Promise<{ ok: boolean; error?: string }> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      'Discord event spotlight notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return { ok: false, error: 'Discord notifications are not configured.' }
  }

  try {
    const resolvedData: EventSpotlightNotificationData = {
      ...data,
      userGuideUrl: data.userGuideUrl ?? process.env.USER_GUIDE_URL,
    }
    const embed = buildEventSpotlightEmbed(resolvedData, appTitle)
    const components = buildEventSpotlightButtons({
      eventUrl: resolvedData.eventUrl,
      guildId: data.guildId,
      threadId: data.threadId,
    })

    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        embeds: [embed],
        ...(components ? { components } : {}),
        allowed_mentions: { parse: [] },
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error(
        {
          status: response.status,
          statusText: response.statusText,
          errorText,
        },
        'Failed to send Discord event spotlight notification'
      )
      return {
        ok: false,
        error: formatSafeDiscordErrorMessage(errorText, response.status),
      }
    }

    return { ok: true }
  } catch (error) {
    logger.error({ err: error }, 'Error sending Discord event spotlight notification')
    return { ok: false, error: formatSafeDiscordErrorMessage(error) }
  }
}

/**
 * Sends a post-race results notification strictly to the main Discord notifications channel
 * (`DISCORD_NOTIFICATIONS_CHANNEL_ID`). Never posts to event or team threads.
 * Returns `false` non-fatally if Discord is unconfigured or the API call fails.
 */
export async function sendRaceResultNotification(
  data: RaceResultNotificationData
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID

  if (!botToken || !channelId) {
    logger.warn(
      'Discord race result notification skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return false
  }

  try {
    const embed = buildRaceResultEmbed(data, appTitle)
    const components = buildRaceResultButtons(data)

    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        embeds: [embed],
        ...(components ? { components } : {}),
        flags: 4096, // Suppress notifications (silent)
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error(
        {
          status: response.status,
          statusText: response.statusText,
          errorText,
          subsessionId: data.subsessionId,
          teamName: data.teamName,
        },
        'Failed to send Discord race result notification'
      )
      return false
    }

    logger.info(
      {
        eventName: data.eventName,
        teamName: data.teamName,
        subsessionId: data.subsessionId,
        finishPositionInClass: data.finishPositionInClass,
      },
      'Race result notification sent to main notifications channel'
    )
    return true
  } catch (error) {
    logger.error(
      { err: error, subsessionId: data.subsessionId, teamName: data.teamName },
      'Error sending Discord race result notification'
    )
    return false
  }
}

/**
 * Posts roster change notifications as separate messages in the thread.
 * These are smaller, specific notifications like "Added X to Team Y" or "X Dropped".
 * Posts to both the event thread and affected team threads.
 *
 * Intentionally fire-and-forget: resolves to `void` and catches/logs Discord API
 * errors internally per thread so notification failures never abort or roll back
 * database roster mutations in calling server actions.
 */
export async function postRosterChangeNotifications(
  eventThreadId: string,
  rosterChanges: import('./discord-utils').RosterChange[],
  botToken: string,
  adminName: string,
  raceStartTime: Date,
  teamThreads?: Record<string, string>,
  teamNameById?: Map<string, string>,
  suppressTeamThreadIds?: string[],
  teamMentionDiscordIdsByTeamId?: Record<string, string[]>
): Promise<void> {
  if (rosterChanges.length === 0) return

  const { buildRosterChangesEmbed } = await import('./discord-utils')

  // Helper to post an embed to a thread
  const postEmbedToThread = async (
    threadId: string,
    embed: Record<string, unknown>,
    label: string,
    mentionDiscordIds?: string[]
  ) => {
    try {
      const users = Array.from(new Set(mentionDiscordIds ?? [])).filter(Boolean)
      const response = await discordFetch(`${DISCORD_API_BASE}/channels/${threadId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: users.length > 0 ? users.map((id) => `<@${id}>`).join(' ') : undefined,
          allowed_mentions: users.length > 0 ? { users, parse: [] as string[] } : undefined,
          embeds: [embed],
          flags: 4096, // Suppress notifications (silent)
        }),
      })

      if (!response.ok) {
        const errorText = await response.text()
        logger.error(
          'Failed to post roster changes to %s: %d %s: %s',
          label,
          response.status,
          response.statusText,
          errorText
        )
      } else {
        logger.info('✅ Posted roster changes to %s', label)
      }
    } catch (error) {
      logger.error({ err: error, label }, 'Error posting roster changes')
    }
  }

  // Post all changes to the event thread as a fancy embed
  const embed = buildRosterChangesEmbed(rosterChanges, appTitle, adminName, raceStartTime)
  const discordWork = [postEmbedToThread(eventThreadId, embed, 'event thread')]

  // Post relevant changes to team threads
  if (teamThreads && teamNameById) {
    const suppressedTeamThreadIdSet = new Set(suppressTeamThreadIds ?? [])
    // Build reverse map: team name -> team ID
    const teamIdByName = new Map<string, string>()
    for (const [id, name] of teamNameById.entries()) {
      teamIdByName.set(name, id)
    }

    // Group changes by affected teams
    const changesByTeam = new Map<string, import('./discord-utils').RosterChange[]>()

    for (const change of rosterChanges) {
      const affectedTeams: string[] = []

      switch (change.type) {
        case 'added':
          affectedTeams.push(change.teamName)
          break
        case 'moved':
          affectedTeams.push(change.fromTeam, change.toTeam)
          break
        case 'unassigned':
          affectedTeams.push(change.fromTeam)
          break
        case 'teamClassChanged':
          affectedTeams.push(change.teamName)
          break
        case 'dropped':
          // Dropped drivers should notify the originating team thread when available.
          if (change.fromTeam && change.fromTeam !== 'Unassigned') {
            affectedTeams.push(change.fromTeam)
          }
          break
      }

      for (const teamName of affectedTeams) {
        const teamId = teamIdByName.get(teamName)
        if (teamId && teamThreads[teamId]) {
          const existing = changesByTeam.get(teamId) || []
          existing.push(change)
          changesByTeam.set(teamId, existing)
        }
      }
    }

    discordWork.push(
      ...Array.from(changesByTeam.entries()).map(async ([teamId, changes]) => {
        const teamName = teamNameById.get(teamId) || 'Team'
        const threadId = teamThreads[teamId]
        if (threadId && suppressedTeamThreadIdSet.has(threadId)) {
          return
        }
        if (changes.length > 0 && threadId) {
          const teamEmbed = buildRosterChangesEmbed(changes, appTitle, adminName, raceStartTime)
          await postEmbedToThread(
            threadId,
            teamEmbed,
            `${teamName} thread`,
            teamMentionDiscordIdsByTeamId?.[teamId]
          )
        }
      })
    )
  }

  await Promise.all(discordWork)
}

export async function addUsersToThread(threadId: string, discordUserIds: string[]) {
  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) {
    return
  }

  const uniqueIds = Array.from(new Set(discordUserIds)).filter(Boolean)

  // Add all users concurrently for better performance
  await Promise.all(
    uniqueIds.map(async (userId) => {
      try {
        const response = await discordFetch(
          `${DISCORD_API_BASE}/channels/${threadId}/thread-members/${userId}`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bot ${botToken}`,
            },
          }
        )

        if (!response.ok && response.status !== 409) {
          const errorText = await response.text()
          logger.error(
            {
              userId,
              threadId,
              status: response.status,
              statusText: response.statusText,
              errorText,
            },
            'Failed to add user to thread'
          )
        }
      } catch (error) {
        logger.error({ err: error, userId, threadId }, 'Failed to add user to thread')
      }
    })
  )
}

async function pinThreadStarterMessage(threadId: string, botToken: string): Promise<void> {
  try {
    await pRetry(
      async () => {
        const starterPinResponse = await discordFetch(
          `${DISCORD_API_BASE}/channels/${threadId}/pins/${threadId}`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bot ${botToken}`,
            },
          }
        )
        if (starterPinResponse.ok) return

        const starterErrorText = await starterPinResponse.text()
        if (starterPinResponse.status === 401 || starterPinResponse.status === 403) {
          throw new AbortError(
            `Pin permission/config error: ${starterPinResponse.status} ${starterPinResponse.statusText}`
          )
        }

        throw new Error(
          `Failed to pin thread starter for thread ${threadId}: ` +
            `${starterPinResponse.status} ${starterPinResponse.statusText} (${starterErrorText})`
        )
      },
      {
        retries: 4,
        minTimeout: 250,
        maxTimeout: 1200,
        factor: 2,
      }
    )
  } catch (error) {
    logger.warn({ err: error, threadId }, 'Failed to pin thread starter message')
  }
}

export {
  buildDiscordAppLink,
  buildDiscordWebLink,
  buildMainEventThreadButton,
  buildViewEventButton,
  parseDiscordErrorBody,
} from './discord-utils'

/**
 * Creates or updates an event thread with team composition data.
 * This is the unified thread management function that handles both initial creation
 * and subsequent updates as teams are assigned.
 *
 * @returns Object with ok status, threadId, and resolved mainMessageId if successful
 */
export async function createOrUpdateEventThread(data: {
  eventName: string
  raceUrl: string
  track?: string
  trackConfig?: string
  durationMins?: number | null
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  carClasses: string[]
  timeslots: import('./discord-utils').RaceTimeslotData[]
  threadId?: string | null
  mainMessageId?: string | null
  mentionRegistrationIds?: string[]
  updateOnly?: boolean
}): Promise<{ ok: boolean; threadId?: string; mainMessageId?: string | null; error?: string }> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID
  const forumId = process.env.DISCORD_EVENTS_FORUM_ID
  const updateOnly = data.updateOnly === true

  if (!botToken || (!updateOnly && !channelId)) {
    logger.warn(
      '⚠️ Discord event thread creation skipped: DISCORD_BOT_TOKEN or DISCORD_NOTIFICATIONS_CHANNEL_ID not configured'
    )
    return updateOnly ? { ok: false, error: 'Discord is not configured' } : { ok: false }
  }

  if (updateOnly && !data.threadId) {
    return { ok: false, error: 'No linked event thread found' }
  }

  const threadParentId = forumId || channelId

  try {
    const raceStartTimes = data.timeslots
      .map((slot) => slot.raceStartTime)
      .filter((value): value is Date => value instanceof Date)
    const firstStartTime =
      raceStartTimes.length > 0
        ? new Date(Math.min(...raceStartTimes.map((value) => value.getTime())))
        : new Date()
    const lastStartTime =
      raceStartTimes.length > 0
        ? new Date(Math.max(...raceStartTimes.map((value) => value.getTime())))
        : firstStartTime

    const threadName = buildEventThreadName(data.eventName, firstStartTime, {
      locale: appLocale,
      timeZone: appTimeZone,
      lastStartTime,
    })
    const allDiscordIds = collectDiscordIds(data.timeslots)
    const embeds = buildTeamsAssignedEmbeds(data, appTitle)

    let threadId = data.threadId ?? null
    if (threadId && !isSafeDiscordId(threadId)) {
      logger.warn({ threadId }, 'Skipping event thread lookup: invalid Discord thread ID')
      return updateOnly
        ? { ok: false, threadId, error: 'Invalid Discord thread ID' }
        : { ok: false }
    }
    if (threadId) {
      const threadInfo = await getDiscordThreadParentInfo({ threadId, botToken })
      if (!threadInfo.exists) {
        if (updateOnly) {
          logger.warn(`⚠️ Event thread ${threadId} missing; skipping recreation in updateOnly mode`)
          return { ok: false, threadId, error: 'Thread not found or deleted in Discord' }
        }
        logger.warn(`⚠️ Event thread ${threadId} missing; creating a new one`)
        threadId = null
      } else if (!updateOnly && forumId && threadInfo.parentId !== forumId) {
        logger.warn(
          `⚠️ Event thread ${threadId} is not in forum ${forumId}; creating a replacement in forum`
        )
        threadId = null
      }
    }

    const upsertThreadMessageWithMentions = async (
      id: string,
      embeds: ReturnType<typeof buildTeamsAssignedEmbeds>,
      mentionSet: Set<string>,
      existingMessageId?: string | null
    ) => {
      const mentionList = Array.from(mentionSet)
        .map((regId) => allDiscordIds.get(regId))
        .filter((did): did is string => Boolean(did))
        .map((did) => `<@${did}>`)
      const allowedIds = Array.from(mentionSet)
        .map((regId) => allDiscordIds.get(regId))
        .filter((did): did is string => Boolean(did))
      const content = mentionList.length ? mentionList.join(' ') : undefined
      const payload = {
        content,
        embeds,
        allowed_mentions: { users: allowedIds, parse: [] as string[] },
        components: [{ type: 1, components: [buildViewEventButton(data.raceUrl)] }],
      }

      return updateOnly
        ? upsertThreadMessage(id, payload, botToken, existingMessageId, { updateOnly: true })
        : upsertThreadMessage(id, payload, botToken, existingMessageId)
    }

    /** Creates a new thread and returns its ID + starter message ID, or null on failure. */
    const createNewThread = async (): Promise<TeamThreadResult | null> => {
      const threadResponse = await discordFetch(
        `${DISCORD_API_BASE}/channels/${threadParentId}/threads`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bot ${botToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: threadName,
            auto_archive_duration: THREAD_AUTO_ARCHIVE_DURATION,
            message: {
              content: undefined,
              embeds,
              allowed_mentions: { users: [], parse: [] },
              components: [{ type: 1, components: [buildViewEventButton(data.raceUrl)] }],
            },
          }),
        }
      )

      if (!threadResponse.ok) {
        const errorBody = await parseDiscordErrorBody(threadResponse)
        logger.error(
          '❌ Failed to create event thread in %s: %d %s: %o',
          threadParentId,
          threadResponse.status,
          threadResponse.statusText,
          errorBody
        )
        return null
      }

      const thread = (await threadResponse.json()) as {
        id?: unknown
        message?: { id?: unknown } | null
      }
      const newId = typeof thread?.id === 'string' && thread.id.length > 0 ? thread.id : null
      if (!newId) {
        return null
      }

      const mainMessageId = extractCreatedThreadMessageId(thread, newId)
      logger.info(`✅ Created event thread: ${newId} in ${threadParentId}`)
      await pinThreadStarterMessage(newId, botToken)
      const allMemberDiscordIds = Array.from(allDiscordIds.values())
      if (allMemberDiscordIds.length > 0) {
        await addUsersToThread(newId, allMemberDiscordIds)
      }
      return { threadId: newId, mainMessageId }
    }

    if (!threadId) {
      // Create new thread
      const created = await createNewThread()
      if (!created) return { ok: false }
      return { ok: true, threadId: created.threadId, mainMessageId: created.mainMessageId }
    }

    // Update existing thread
    const mentionSet = updateOnly ? new Set<string>() : new Set(data.mentionRegistrationIds ?? [])
    const allMemberDiscordIds = Array.from(allDiscordIds.values())
    const { response: postResponse, messageId: resolvedMessageId } =
      await upsertThreadMessageWithMentions(threadId, embeds, mentionSet, data.mainMessageId)

    if (!postResponse.ok && postResponse.status === 404) {
      if (updateOnly) {
        return {
          ok: false,
          threadId,
          error: formatSafeDiscordErrorMessage(undefined, 404),
        }
      }
      // Thread deleted or inaccessible; create a new one.
      const created = await createNewThread()
      if (!created) return { ok: false }
      return { ok: true, threadId: created.threadId, mainMessageId: created.mainMessageId }
    } else if (!postResponse.ok) {
      const errorText = await postResponse.text()
      logger.error(
        'Failed to update event thread: %d %s: %s',
        postResponse.status,
        postResponse.statusText,
        errorText
      )
      return updateOnly
        ? {
            ok: false,
            threadId: threadId ?? undefined,
            error: formatSafeDiscordErrorMessage(undefined, postResponse.status),
          }
        : { ok: false, threadId: threadId ?? undefined }
    }

    if (!updateOnly) {
      // Add all current members to the thread (ensures new drivers are added)
      await pinThreadStarterMessage(threadId, botToken)
      if (allMemberDiscordIds.length > 0) {
        await addUsersToThread(threadId, allMemberDiscordIds)
      }
    }

    return { ok: true, threadId: threadId ?? undefined, mainMessageId: resolvedMessageId }
  } catch (error) {
    logger.error({ err: error }, 'Error creating or updating event thread')
    return updateOnly
      ? {
          ok: false,
          threadId: data.threadId ?? undefined,
          error: formatSafeDiscordErrorMessage(error),
        }
      : { ok: false }
  }
}

export async function createOrUpdateTeamThread(options: {
  teamName: string
  teamAlias?: string | null
  teamOfficialName?: string | null
  eventName: string
  raceStartTime: Date
  existingThreadId?: string | null
  existingMainMessageId?: string | null
  mainEventThreadUrl?: string
  iracePlanUrl?: string | null
  memberDiscordIds?: string[]
  raceUrl?: string
  track?: string
  trackConfig?: string
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  carClassName?: string
  members?: string[]
  actorName?: string
  updateOnly?: boolean
}): Promise<TeamThreadResult | null> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  const channelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID
  const forumId = process.env.DISCORD_EVENTS_FORUM_ID
  const updateOnly = options.updateOnly === true

  if (!botToken || (!updateOnly && !channelId && !forumId)) {
    logger.warn(
      '⚠️ Discord team thread creation skipped: DISCORD_BOT_TOKEN and either DISCORD_NOTIFICATIONS_CHANNEL_ID or DISCORD_EVENTS_FORUM_ID must be configured'
    )
    if (updateOnly) {
      throw new Error('Discord is not configured')
    }
    return null
  }

  if (updateOnly && !options.existingThreadId) {
    throw new Error('No linked team thread ID')
  }

  if (options.existingThreadId && !isSafeDiscordId(options.existingThreadId)) {
    logger.warn(
      { threadId: options.existingThreadId },
      'Skipping team thread lookup: invalid Discord thread ID'
    )
    if (updateOnly) {
      throw new Error('Invalid Discord thread ID')
    }
    return null
  }

  const threadParentId = forumId || channelId
  const actionButtons = buildTeamThreadButtons({
    mainEventThreadUrl: options.mainEventThreadUrl,
    iracePlanUrl: options.iracePlanUrl,
  })
  const messageComponents =
    actionButtons.length > 0
      ? [{ type: 1, components: actionButtons }]
      : options.iracePlanUrl === null
        ? []
        : undefined
  let createdByName = options.actorName
  const editedByName = options.actorName

  const extractCreatedByFromExistingTeamThread = async (
    threadId: string,
    messageId?: string | null
  ): Promise<{
    createdBy: string | null
    discoveredMessageId: string | null
    storedMessageNotFound: boolean
    channelNotFound: boolean
  }> => {
    if (!isSafeDiscordId(threadId)) {
      return {
        createdBy: null,
        discoveredMessageId: null,
        storedMessageNotFound: false,
        channelNotFound: false,
      }
    }
    const encodedThreadId = encodeURIComponent(threadId)
    const storedId = isSafeDiscordId(messageId) ? messageId : null
    let storedMessageNotFound = false

    try {
      if (storedId) {
        const messageResponse = await discordFetch(
          `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages/${encodeURIComponent(storedId)}`,
          {
            headers: {
              Authorization: `Bot ${botToken}`,
              'Content-Type': 'application/json',
            },
          }
        )
        if (messageResponse.ok) {
          const existingMessage = (await messageResponse.json()) as {
            embeds?: Array<{ fields?: Array<{ name?: string; value?: string }> }>
          }
          const fields = existingMessage?.embeds?.[0]?.fields ?? []
          const createdByField = fields.find((field) => field.name === 'Created By')
          return {
            createdBy: createdByField?.value ?? null,
            discoveredMessageId: storedId,
            storedMessageNotFound: false,
            channelNotFound: false,
          }
        }
        if (messageResponse.status === 404) {
          if (await isDiscordUnknownChannelResponse(messageResponse)) {
            return {
              createdBy: null,
              discoveredMessageId: null,
              storedMessageNotFound: false,
              channelNotFound: true,
            }
          }
          storedMessageNotFound = true
        } else {
          return {
            createdBy: null,
            discoveredMessageId: null,
            storedMessageNotFound: false,
            channelNotFound: false,
          }
        }
      }

      const botInfo = await discordFetch(`${DISCORD_API_BASE}/users/@me`, {
        headers: {
          Authorization: `Bot ${botToken}`,
        },
      })
      if (!botInfo.ok) {
        return {
          createdBy: null,
          discoveredMessageId: null,
          storedMessageNotFound,
          channelNotFound: false,
        }
      }
      const botUserId = (await botInfo.json()).id as string | undefined
      if (!botUserId) {
        return {
          createdBy: null,
          discoveredMessageId: null,
          storedMessageNotFound,
          channelNotFound: false,
        }
      }

      if (storedId !== threadId) {
        const starterResponse = await discordFetch(
          `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages/${encodedThreadId}`,
          {
            headers: {
              Authorization: `Bot ${botToken}`,
              'Content-Type': 'application/json',
            },
          }
        )
        if (starterResponse.ok) {
          const starterMessage = (await starterResponse.json()) as {
            id?: string
            author?: { id?: string }
            embeds?: Array<{ fields?: Array<{ name?: string; value?: string }> }>
          }
          if (starterMessage?.author?.id === botUserId) {
            const fields = starterMessage?.embeds?.[0]?.fields ?? []
            const createdByField = fields.find((field) => field.name === 'Created By')
            return {
              createdBy: createdByField?.value ?? null,
              discoveredMessageId:
                typeof starterMessage.id === 'string' && starterMessage.id.length > 0
                  ? starterMessage.id
                  : threadId,
              storedMessageNotFound,
              channelNotFound: false,
            }
          }
        } else if (await isDiscordUnknownChannelResponse(starterResponse)) {
          return {
            createdBy: null,
            discoveredMessageId: null,
            storedMessageNotFound,
            channelNotFound: true,
          }
        }
      }

      const messagesResponse = await discordFetch(
        `${DISCORD_API_BASE}/channels/${encodedThreadId}/messages?limit=25`,
        {
          headers: {
            Authorization: `Bot ${botToken}`,
            'Content-Type': 'application/json',
          },
        }
      )
      if (!messagesResponse.ok) {
        if (await isDiscordUnknownChannelResponse(messagesResponse)) {
          return {
            createdBy: null,
            discoveredMessageId: null,
            storedMessageNotFound,
            channelNotFound: true,
          }
        }
        return {
          createdBy: null,
          discoveredMessageId: null,
          storedMessageNotFound,
          channelNotFound: false,
        }
      }

      const messages = (await messagesResponse.json()) as Array<{
        id?: string
        author?: { id?: string }
        embeds?: Array<{ fields?: Array<{ name?: string; value?: string }> }>
      }>
      const existingMessage = Array.isArray(messages)
        ? messages
            .slice()
            .reverse()
            .find((message) => message?.author?.id === botUserId)
        : undefined
      const fields = existingMessage?.embeds?.[0]?.fields ?? []
      const createdByField = fields.find((field) => field.name === 'Created By')
      return {
        createdBy: createdByField?.value ?? null,
        discoveredMessageId:
          typeof existingMessage?.id === 'string' && existingMessage.id.length > 0
            ? existingMessage.id
            : null,
        storedMessageNotFound,
        channelNotFound: false,
      }
    } catch {
      return {
        createdBy: null,
        discoveredMessageId: null,
        storedMessageNotFound,
        channelNotFound: false,
      }
    }
  }

  // Build the team thread embed
  const buildTeamEmbed = () =>
    buildTeamThreadEmbed(
      {
        teamName: options.teamName,
        teamAlias: options.teamAlias,
        teamOfficialName: options.teamOfficialName,
        eventName: options.eventName,
        raceStartTime: options.raceStartTime,
        iracePlanUrl: options.iracePlanUrl,
        raceUrl: options.raceUrl,
        track: options.track,
        trackConfig: options.trackConfig,
        tempValue: options.tempValue,
        precipChance: options.precipChance,
        sportingRuleset: options.sportingRuleset,
        carClassName: options.carClassName,
        members: options.members,
        createdByName,
        editedByName,
      },
      appTitle
    )
  // If thread exists, upsert the message to keep it current
  if (options.existingThreadId) {
    let existingInfo: { exists: boolean; parentId: string | null }
    try {
      existingInfo = await getDiscordThreadParentInfo({
        threadId: options.existingThreadId,
        botToken,
      })
    } catch (error) {
      if (updateOnly) {
        logger.warn(
          { err: error, threadId: options.existingThreadId },
          'Failed to verify team thread during in-place refresh'
        )
        throw new Error(formatSafeDiscordErrorMessage(error))
      }
      throw error
    }

    if (!existingInfo.exists) {
      if (updateOnly) {
        logger.warn(
          `⚠️ Team thread ${options.existingThreadId} missing; skipping recreation in updateOnly mode`
        )
        throw new Error('Thread not found or deleted in Discord')
      }
      logger.warn(`⚠️ Team thread ${options.existingThreadId} missing; creating a replacement`)
    } else if (!updateOnly && forumId && existingInfo.parentId !== forumId) {
      logger.warn(
        `⚠️ Team thread ${options.existingThreadId} is not in forum ${forumId}; creating a replacement in forum`
      )
    } else {
      let updateOnlyError: Error | null = null
      try {
        const existingMessageInfo = await extractCreatedByFromExistingTeamThread(
          options.existingThreadId,
          options.existingMainMessageId
        )

        if (existingMessageInfo.channelNotFound) {
          if (updateOnly) {
            logger.warn(
              `⚠️ Team thread ${options.existingThreadId} missing; skipping recreation in updateOnly mode`
            )
            updateOnlyError = new Error('Thread not found or deleted in Discord')
          } else {
            logger.warn(
              `⚠️ Team thread ${options.existingThreadId} missing; creating a replacement`
            )
          }
        } else {
          if (existingMessageInfo.createdBy) {
            createdByName = existingMessageInfo.createdBy
          }
          const resolvedExistingMessageId =
            existingMessageInfo.discoveredMessageId ??
            (existingMessageInfo.storedMessageNotFound ? null : options.existingMainMessageId)
          const upsertPayload = {
            embeds: [buildTeamEmbed()],
            ...(messageComponents !== undefined ? { components: messageComponents } : {}),
          }
          const { response: upsertResponse, messageId: resolvedMessageId } = updateOnly
            ? await upsertThreadMessage(
                options.existingThreadId,
                upsertPayload,
                botToken,
                resolvedExistingMessageId,
                { updateOnly: true }
              )
            : await upsertThreadMessage(
                options.existingThreadId,
                upsertPayload,
                botToken,
                resolvedExistingMessageId
              )

          // If upsert succeeded, the thread exists and was updated
          if (upsertResponse.ok) {
            logger.info(`✅ Reused existing team thread: ${options.existingThreadId}`)
            if (!updateOnly) {
              await pinThreadStarterMessage(options.existingThreadId, botToken)

              // Add all current members to the thread (ensures new drivers are added)
              if (options.memberDiscordIds?.length) {
                await addUsersToThread(options.existingThreadId, options.memberDiscordIds)
              }
            }

            return { threadId: options.existingThreadId, mainMessageId: resolvedMessageId }
          }

          if (updateOnly) {
            const errorText = await upsertResponse.text()
            logger.warn(
              '⚠️ Failed to refresh team thread %s in updateOnly mode: %d %s: %s',
              options.existingThreadId,
              upsertResponse.status,
              upsertResponse.statusText,
              errorText
            )
            updateOnlyError = new Error(
              formatSafeDiscordErrorMessage(undefined, upsertResponse.status)
            )
          } else if (upsertResponse.status === 404) {
            // If 404, thread was deleted - fall through to create a new one
            logger.warn(
              `⚠️ Team thread ${options.existingThreadId} missing; creating a replacement`
            )
          } else {
            // Other error - log it but continue to create new thread
            const errorText = await upsertResponse.text()
            logger.warn(
              '⚠️ Failed to update team thread %s: %d %s: %s',
              options.existingThreadId,
              upsertResponse.status,
              upsertResponse.statusText,
              errorText
            )
          }
        }
      } catch (error) {
        if (updateOnly) {
          logger.warn(
            { err: error, threadId: options.existingThreadId },
            'Failed to refresh team thread in updateOnly mode'
          )
          updateOnlyError = new Error(formatSafeDiscordErrorMessage(error))
        } else {
          logger.warn(
            { err: error },
            '⚠️ Failed to update team thread %s; creating a replacement',
            options.existingThreadId
          )
        }
      }

      if (updateOnlyError) {
        throw updateOnlyError
      }
    }

    if (options.members !== undefined && options.members.length === 0) {
      logger.info(
        `ℹ️ Skipping replacement thread creation for emptied team thread ${options.existingThreadId}`
      )
      return null
    }
  }

  const threadName = buildTeamThreadName({
    teamName: options.teamName,
    teamAlias: options.teamAlias,
    teamOfficialName: options.teamOfficialName,
    eventName: options.eventName,
    raceStartTime: options.raceStartTime,
    locale: appLocale,
    timeZone: appTimeZone,
  })

  const threadResponse = await discordFetch(
    `${DISCORD_API_BASE}/channels/${threadParentId}/threads`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: threadName,
        auto_archive_duration: THREAD_AUTO_ARCHIVE_DURATION,
        message: {
          embeds: [buildTeamEmbed()],
          ...(actionButtons.length > 0
            ? {
                components: [
                  {
                    type: 1,
                    components: actionButtons,
                  },
                ],
              }
            : {}),
        },
      }),
    }
  )

  if (!threadResponse.ok) {
    const errorBody = await parseDiscordErrorBody(threadResponse)
    logger.error(
      '❌ Failed to create team thread: %d %s: %o',
      threadResponse.status,
      threadResponse.statusText,
      errorBody
    )
    return null
  }

  const thread = (await threadResponse.json()) as {
    id?: unknown
    message?: { id?: unknown } | null
  }
  const threadId = typeof thread?.id === 'string' && thread.id.length > 0 ? thread.id : null
  if (!threadId) {
    return null
  }

  const mainMessageId = extractCreatedThreadMessageId(thread, threadId)
  logger.info(`✅ Created team thread: ${threadId} in ${threadParentId}`)
  await pinThreadStarterMessage(threadId, botToken)
  if (options.memberDiscordIds?.length) {
    await addUsersToThread(threadId, options.memberDiscordIds)
  }
  return { threadId, mainMessageId }
}

/**
 * Refreshes all team thread discussion posts for the given races.
 * This updates the team rosters shown in each team's discussion post.
 */
export async function refreshAllTeamThreads(
  races: Array<{
    id: string
    startTime: Date
    event: {
      id: string
      name: string
      track: string | null
      trackConfig: string | null
      tempValue: number | null
      precipChance: number | null
      sportingRuleset?: string | null
    }
    teams: Array<{
      id: string
      name: string
      alias: string | null
      iracePlanUrl?: string | null
      carClass: { name: string; shortName?: string | null; alias?: string | null } | null
      registrations: Array<{
        id: string
        user: {
          name: string | null
          image: string | null
          accounts: Array<{ provider: string; providerAccountId: string }>
        } | null
        manualDriver: { name: string } | null
      }>
    }>
  }>,
  teamThreads: Record<string, string>,
  botToken: string,
  baseUrl: string,
  options?: {
    raceId?: string
    allTeams?: Array<{ id: string; name: string; alias: string | null }>
    fallbackCarClassByTeamId?: Record<string, string>
    teamMainMessageIds?: Record<string, string | null>
    actorName?: string
    mainEventThreadUrl?: string
  }
): Promise<Record<string, TeamThreadResult | null>> {
  const results: Record<string, TeamThreadResult | null> = {}
  const scopedRaces = options?.raceId ? races.filter((race) => race.id === options.raceId) : races
  const primaryRace = scopedRaces[0]
  if (!primaryRace?.event) return results

  // Build a map of team ID to team data across scoped races
  const teamsById = new Map<string, (typeof races)[0]['teams'][0] & { raceStartTime: Date }>()
  for (const race of scopedRaces) {
    for (const team of race.teams) {
      teamsById.set(team.id, { ...team, raceStartTime: race.startTime })
    }
  }

  const fallbackTeamById = new Map((options?.allTeams ?? []).map((team) => [team.id, team]))

  // Update each team thread in parallel
  const teamThreadUpdates = Object.entries(teamThreads).map(async ([teamId, threadId]) => {
    const team = teamsById.get(teamId)
    const fallbackTeam = fallbackTeamById.get(teamId)
    const resolvedTeam = team ? { name: team.name, alias: team.alias } : fallbackTeam
    if (!resolvedTeam) return

    const event = primaryRace.event
    const teamOfficialName = resolvedTeam.name
    const teamAlias = resolvedTeam.alias
    const raceStartTime = team?.raceStartTime ?? primaryRace.startTime
    const carClassName =
      getCarClassDisplayName(team?.carClass) || options?.fallbackCarClassByTeamId?.[teamId]
    const memberNames = team
      ? team.registrations.map((reg) => reg.user?.name || reg.manualDriver?.name || 'Unknown')
      : []
    const memberDiscordIds = team
      ? team.registrations
          .map(
            (reg) => reg.user?.accounts.find((acc) => acc.provider === 'discord')?.providerAccountId
          )
          .filter((id): id is string => Boolean(id))
      : []

    try {
      const result = await createOrUpdateTeamThread({
        teamName: teamAlias || teamOfficialName,
        teamAlias,
        teamOfficialName,
        eventName: event.name,
        raceStartTime,
        existingThreadId: threadId,
        existingMainMessageId: options?.teamMainMessageIds?.[teamId] ?? null,
        mainEventThreadUrl: options?.mainEventThreadUrl,
        ...(team?.iracePlanUrl !== undefined ? { iracePlanUrl: team.iracePlanUrl } : {}),
        raceUrl: `${baseUrl}/events?eventId=${event.id}`,
        track: event.track ?? undefined,
        trackConfig: event.trackConfig ?? undefined,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
        carClassName,
        members: memberNames,
        memberDiscordIds,
        actorName: options?.actorName,
      })
      results[teamId] = result
    } catch (error) {
      logger.error({ err: error, teamId, threadId }, 'Failed to refresh team thread')
      // Continue with other threads even if one fails
    }
  })

  // Execute all updates in parallel with error handling
  await Promise.all(teamThreadUpdates)
  return results
}

/**
 * Best-effort rename for an existing Discord thread (e.g., after merging a manual
 * event into a synced iRacing event). Never throws; returns `true` on success.
 */
export async function renameDiscordThread(
  threadId: string,
  name: string,
  botToken: string
): Promise<boolean> {
  const trimmedName = Array.from(name.trim()).slice(0, 100).join('').trim()
  if (!threadId || !trimmedName || !botToken) {
    return false
  }

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${threadId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: trimmedName }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.warn(
        {
          threadId,
          status: response.status,
          statusText: response.statusText,
          errorText,
        },
        'Failed to rename Discord thread'
      )
      return false
    }

    return true
  } catch (error) {
    logger.warn({ err: error, threadId }, 'Error renaming Discord thread')
    return false
  }
}

export type DiscordThreadActionStatus = 'ok' | 'not_found' | 'error'

const DISCORD_SUPPRESS_NOTIFICATIONS_FLAG = 1 << 12 // 4096

/**
 * Posts a silent plain-text message to an existing Discord thread (no push/badge notifications
 * and no user/role pings). Returns `'not_found'` if the thread was already deleted (404).
 */
export async function postSilentThreadMessage(
  threadId: string,
  content: string,
  botToken: string
): Promise<DiscordThreadActionStatus> {
  const trimmedContent = content.trim()
  if (!threadId || !trimmedContent || !botToken) {
    return 'error'
  }

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${threadId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: trimmedContent,
        flags: DISCORD_SUPPRESS_NOTIFICATIONS_FLAG,
        allowed_mentions: { parse: [] as string[] },
      }),
    })

    if (response.status === 404) {
      return 'not_found'
    }

    if (!response.ok) {
      const errorText = await response.text()
      logger.warn(
        {
          threadId,
          status: response.status,
          statusText: response.statusText,
          errorText,
        },
        'Failed to post silent Discord thread message'
      )
      return 'error'
    }

    return 'ok'
  } catch (error) {
    logger.warn({ err: error, threadId }, 'Error posting silent Discord thread message')
    return 'error'
  }
}

/**
 * Archives and locks an existing Discord thread (`archived: true, locked: true`) so members
 * cannot accidentally reply in a superseded thread. Returns `'not_found'` on 404.
 */
export async function archiveAndLockDiscordThread(
  threadId: string,
  botToken: string
): Promise<DiscordThreadActionStatus> {
  if (!threadId || !botToken) {
    return 'error'
  }

  try {
    const response = await discordFetch(`${DISCORD_API_BASE}/channels/${threadId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ archived: true, locked: true }),
    })

    if (response.status === 404) {
      return 'not_found'
    }

    if (!response.ok) {
      const errorText = await response.text()
      logger.warn(
        {
          threadId,
          status: response.status,
          statusText: response.statusText,
          errorText,
        },
        'Failed to archive and lock Discord thread'
      )
      return 'error'
    }

    return 'ok'
  } catch (error) {
    logger.warn({ err: error, threadId }, 'Error archiving and locking Discord thread')
    return 'error'
  }
}

/**
 * Posts a silent strategy-link change notification (added, updated, or cleared)
 * to an existing Discord team thread without `@everyone` / `@here` pings.
 * Returns `false` non-fatally when Discord is unconfigured, the thread ID is invalid,
 * the URL fails validation, or the Discord API call fails.
 */
export async function sendTeamThreadStrategyLinkNotification(
  threadId: string,
  data: StrategyLinkThreadNotificationData
): Promise<boolean> {
  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) {
    logger.warn(
      'Discord strategy link thread notification skipped: DISCORD_BOT_TOKEN not configured'
    )
    return false
  }

  if (!isSafeDiscordId(threadId)) {
    logger.warn(
      { threadId },
      'Skipping strategy link thread notification: invalid Discord thread ID'
    )
    return false
  }

  const payload = buildStrategyLinkThreadNotification(data)
  if (!payload) {
    logger.warn(
      { threadId, action: data.action },
      'Skipping strategy link thread notification: invalid strategy URL'
    )
    return false
  }

  const status = await postSilentThreadMessage(
    encodeURIComponent(threadId),
    payload.content,
    botToken
  )
  return status === 'ok'
}
