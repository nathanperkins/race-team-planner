import { GuildMembershipStatus } from '@/lib/auth-errors'
import { createLogger } from '@/lib/logger'
import { DISCORD_API_BASE, discordFetch } from './client'
import {
  discordBotUserSchema,
  discordChannelInfoSchema,
  discordGuildMemberSchema,
  discordGuildSchema,
  discordRolesArraySchema,
  parseDiscordJson,
} from './schemas'

const logger = createLogger('discord')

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
      const data = await parseDiscordJson(response, discordGuildMemberSchema)
      if (!data) {
        logger.error({ userId }, 'Invalid Discord API payload checking guild membership')
        return { status: GuildMembershipStatus.API_ERROR }
      }
      const user = data.user
        ? {
            id: data.user.id,
            username: data.user.username,
            ...(data.user.discriminator !== undefined
              ? { discriminator: data.user.discriminator }
              : {}),
            ...(data.user.avatar != null ? { avatar: data.user.avatar } : {}),
            ...(data.user.global_name != null ? { global_name: data.user.global_name } : {}),
          }
        : null
      return {
        status: GuildMembershipStatus.MEMBER,
        roles: data.roles ?? [],
        nick: data.nick || user?.global_name || user?.username || null,
        user,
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
      const data = await parseDiscordJson(response, discordBotUserSchema)
      if (!data) {
        logger.error('❌ Invalid Discord bot user payload during token verification')
        return null
      }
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
      const data = await parseDiscordJson(response, discordGuildSchema)
      if (!data) {
        logger.error('❌ Invalid Discord guild payload during guild verification')
        return null
      }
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
      const roles = await parseDiscordJson(response, discordRolesArraySchema)
      if (!roles) {
        logger.error('❌ Invalid Discord roles payload during role verification')
        return []
      }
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
      const data = await parseDiscordJson(response, discordChannelInfoSchema)
      if (data?.name === undefined) {
        logger.error('❌ Invalid Discord channel payload during channel verification')
        return null
      }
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
      const data = await parseDiscordJson(response, discordChannelInfoSchema)
      if (data?.name === undefined) {
        logger.error('❌ Invalid Discord forum payload during forum verification')
        return null
      }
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
