import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { appLocale, appTimeZone, appTitle } from '@/lib/config'
import {
  type RaceTimeslotData,
  type StrategyLinkThreadNotificationData,
  buildEventThreadName,
  buildStrategyLinkThreadNotification,
  buildTeamThreadButtons,
  buildTeamThreadEmbed,
  buildTeamThreadName,
  buildTeamsAssignedEmbeds,
  buildViewEventButton,
  collectDiscordIds,
  formatSafeDiscordErrorMessage,
  isSafeDiscordId,
  parseDiscordErrorBody,
} from '@/lib/discord-utils'
import { createLogger } from '@/lib/logger'
import {
  DISCORD_API_BASE,
  type DiscordThreadActionStatus,
  type TeamThreadResult,
  discordFetch,
  extractCreatedThreadMessageId,
  getDiscordThreadParentInfo,
  isDiscordUnknownChannelResponse,
  pinThreadStarterMessage,
  upsertThreadMessage,
} from './client'
import {
  discordBotUserIdSchema,
  discordCreatedThreadSchema,
  discordMessageSchema,
  discordMessagesArraySchema,
  parseDiscordJson,
} from './schemas'

const logger = createLogger('discord')

/** Auto-archive duration for Discord threads in minutes (1 day = 1440). */
const THREAD_AUTO_ARCHIVE_DURATION = 1440

const DISCORD_SUPPRESS_NOTIFICATIONS_FLAG = 1 << 12 // 4096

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
  timeslots: RaceTimeslotData[]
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

      const thread = await parseDiscordJson(threadResponse, discordCreatedThreadSchema)
      const newId = thread?.id && thread.id.length > 0 ? thread.id : null
      if (!newId) {
        logger.error({ status: threadResponse.status }, 'Invalid Discord thread creation response')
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
    eventUrl: options.raceUrl,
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
          const existingMessage = await parseDiscordJson(messageResponse, discordMessageSchema)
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
      const botData = await parseDiscordJson(botInfo, discordBotUserIdSchema)
      const botUserId = botData?.id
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
          const starterMessage = await parseDiscordJson(starterResponse, discordMessageSchema)
          if (starterMessage?.author?.id === botUserId) {
            const fields = starterMessage.embeds?.[0]?.fields ?? []
            const createdByField = fields.find((field) => field.name === 'Created By')
            return {
              createdBy: createdByField?.value ?? null,
              discoveredMessageId:
                starterMessage.id && starterMessage.id.length > 0 ? starterMessage.id : threadId,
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

      const messages = await parseDiscordJson(messagesResponse, discordMessagesArraySchema)
      const existingMessage = messages
        ?.slice()
        .reverse()
        .find((message) => message.author?.id === botUserId)
      const fields = existingMessage?.embeds?.[0]?.fields ?? []
      const createdByField = fields.find((field) => field.name === 'Created By')
      return {
        createdBy: createdByField?.value ?? null,
        discoveredMessageId:
          existingMessage?.id && existingMessage.id.length > 0 ? existingMessage.id : null,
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

  const thread = await parseDiscordJson(threadResponse, discordCreatedThreadSchema)
  const threadId = thread?.id && thread.id.length > 0 ? thread.id : null
  if (!threadId) {
    logger.error({ status: threadResponse.status }, 'Invalid Discord thread creation response')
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
