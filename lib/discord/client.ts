import pRetry, { AbortError } from 'p-retry'
import { isSafeDiscordId } from '@/lib/discord-utils'
import { createLogger } from '@/lib/logger'
import {
  type DiscordCreatedThread,
  discordBotUserIdSchema,
  discordChannelInfoSchema,
  discordErrorBodySchema,
  discordMessageSchema,
  discordMessagesArraySchema,
  parseDiscordJson,
} from './schemas'

const logger = createLogger('discord')

export const DISCORD_API_BASE = 'https://discord.com/api/v10'

const DISCORD_FETCH_TIMEOUT_MS = 10_000

const DISCORD_RETRY_CONFIG = { retries: 3, minTimeout: 100, maxTimeout: 2000, factor: 2 }

const DISCORD_ERROR_UNKNOWN_CHANNEL = 10003

export type DiscordThreadActionStatus = 'ok' | 'not_found' | 'error'

export interface UpsertThreadMessageResult {
  response: Response
  messageId: string | null
}

export interface TeamThreadResult {
  threadId: string
  mainMessageId: string | null
}

export function discordFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
  return fetch(url, {
    ...init,
    signal,
  })
}

export async function getDiscordThreadParentInfo(options: { threadId: string; botToken: string }) {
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

    const body = await parseDiscordJson(response, discordChannelInfoSchema)
    if (!body) {
      throw new Error(`Invalid Discord channel payload for thread ${options.threadId}`)
    }
    return { exists: true as const, parentId: body.parent_id ?? null }
  }, DISCORD_RETRY_CONFIG)
}

export async function isDiscordUnknownChannelResponse(response: Response): Promise<boolean> {
  if (response.status !== 404) return false
  const body = await parseDiscordJson(response, discordErrorBodySchema)
  return body?.code === DISCORD_ERROR_UNKNOWN_CHANNEL
}

export async function extractDiscordMessageId(
  response: Response,
  fallbackId: string | null = null
): Promise<string | null> {
  const data = await parseDiscordJson(response, discordMessageSchema)
  if (data?.id && data.id.length > 0) {
    return data.id
  }
  return fallbackId
}

export function extractCreatedThreadMessageId(
  thread: DiscordCreatedThread | null | undefined,
  fallbackThreadId: string | null
): string | null {
  if (typeof thread?.message?.id === 'string' && thread.message.id.length > 0) {
    return thread.message.id
  }
  return fallbackThreadId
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

    const botData = await parseDiscordJson(botInfo, discordBotUserIdSchema)
    const botUserId = botData?.id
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
      const starterMessage = await parseDiscordJson(starterResponse, discordMessageSchema)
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

    const messages = await parseDiscordJson(messagesResponse, discordMessagesArraySchema)
    if (!messages) {
      throw new Error('Invalid Discord messages payload')
    }

    // Find the first message authored by this bot.
    // No reversal needed — after=0 already returns messages oldest-first.
    const existingMessage = messages.find((message) => message.author?.id === botUserId) ?? null

    return existingMessage?.id ?? null
  }, DISCORD_RETRY_CONFIG)
}

export async function patchThreadMessage(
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
    return discordFetch(`${DISCORD_API_BASE}/channels/${encodedThreadId}/messages`, {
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

export async function pinThreadStarterMessage(threadId: string, botToken: string): Promise<void> {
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
