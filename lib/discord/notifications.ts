import { appTitle } from '@/lib/config'
import {
  type EventSpotlightNotificationData,
  type NewEventNotificationData,
  type OnboardingNotificationData,
  type RaceResultNotificationData,
  type RegistrationNotificationData,
  type RosterChange,
  type WeeklyScheduleEvent,
  buildDiscordWebLink,
  buildEventSpotlightButtons,
  buildEventSpotlightEmbed,
  buildNewEventEmbeds,
  buildOnboardingEmbed,
  buildRaceResultButtons,
  buildRaceResultEmbed,
  buildRegistrationEmbed,
  buildViewEventButton,
  formatSafeDiscordErrorMessage,
  getDiscordEmbedCharCount,
  isSafeHttpUrl,
} from '@/lib/discord-utils'
import { createLogger } from '@/lib/logger'
import { DISCORD_API_BASE, discordFetch } from './client'

const logger = createLogger('discord')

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
    const { buildWeeklyScheduleEmbeds } = await import('@/lib/discord-utils')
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
  rosterChanges: RosterChange[],
  botToken: string,
  adminName: string,
  raceStartTime: Date,
  teamThreads?: Record<string, string>,
  teamNameById?: Map<string, string>,
  suppressTeamThreadIds?: string[],
  teamMentionDiscordIdsByTeamId?: Record<string, string[]>
): Promise<void> {
  if (rosterChanges.length === 0) return

  const { buildRosterChangesEmbed } = await import('@/lib/discord-utils')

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
    const changesByTeam = new Map<string, RosterChange[]>()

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
