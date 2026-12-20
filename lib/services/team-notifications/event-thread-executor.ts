import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'
import { createOrUpdateEventThread } from '@/lib/discord'
import { resolveAppBaseUrl } from '@/lib/discord-utils'
import { eventThreadRaceSelect } from './queries'
import { planEventDiscussionPersistence, planEventDiscussionThreadRefresh } from './roster-planner'
import type {
  RefreshEventDiscussionThreadOptions,
  RefreshEventDiscussionThreadResult,
} from './types'

const logger = createLogger('team-notification-service')

/**
 * Ensures an event-level discussion thread exists and reflects current registrations,
 * preserving team thread URLs and average SOF.
 */
export async function refreshEventDiscussionThread(
  options: RefreshEventDiscussionThreadOptions
): Promise<RefreshEventDiscussionThreadResult> {
  const baseUrl = resolveAppBaseUrl()
  const guildId = process.env.DISCORD_GUILD_ID
  const updateOnly = options.updateOnly === true

  let eventData = options.preloaded?.event ?? null
  let allRaces = options.preloaded?.races ?? null

  if (!eventData || !allRaces) {
    const [fetchedEvent, fetchedRaces] = await Promise.all([
      prisma.event.findUnique({
        where: { id: options.eventId },
        select: {
          id: true,
          name: true,
          track: true,
          trackConfig: true,
          durationMins: true,
          tempValue: true,
          precipChance: true,
          sportingRuleset: true,
          discordTeamsThreadId: true,
          discordMainMessageId: true,
          discordTeamThreads: true,
          carClasses: { select: { name: true, shortName: true, alias: true } },
          customCarClasses: true,
        },
      }),
      prisma.race.findMany({
        where: { eventId: options.eventId },
        select: eventThreadRaceSelect,
        orderBy: { startTime: 'asc' },
      }),
    ])
    eventData = fetchedEvent
    allRaces = fetchedRaces
  }

  if (!eventData) {
    logger.warn(
      { eventId: options.eventId },
      'Skipping event discussion thread refresh: event not found'
    )
    return updateOnly
      ? { threadId: null, createdOrReplaced: false, error: 'Event not found' }
      : { threadId: null, createdOrReplaced: false }
  }

  const plan = planEventDiscussionThreadRefresh({
    options,
    eventData,
    races: allRaces,
    baseUrl,
    guildId,
  })
  if (plan.skip) {
    return {
      threadId: null,
      createdOrReplaced: false,
      error: plan.error,
    }
  }

  const result = await createOrUpdateEventThread(plan.payload)

  if (result.ok && result.threadId) {
    const persistence = planEventDiscussionPersistence({
      previousThreadId: plan.previousThreadId,
      previousMainMessageId: plan.previousMainMessageId,
      storedThreadId: eventData.discordTeamsThreadId ?? null,
      storedMainMessageId: plan.storedMainMessageId,
      resultThreadId: result.threadId,
      resultMainMessageId: result.mainMessageId,
    })

    if (persistence.shouldPersist) {
      const persistUpdate = () =>
        prisma.event.update({
          where: { id: options.eventId },
          data: persistence.updateData,
        })

      if (updateOnly) {
        try {
          await persistUpdate()
        } catch (error) {
          logger.warn(
            { err: error, eventId: options.eventId },
            'Failed to persist updated event discussion main message ID after thread refresh'
          )
        }
      } else {
        await persistUpdate()
      }
    }
    return { threadId: result.threadId, createdOrReplaced: persistence.createdOrReplaced }
  }

  logger.error('Failed to create or update event discussion thread')
  return updateOnly
    ? {
        threadId: null,
        createdOrReplaced: false,
        error: result.error ?? 'Failed to update Discord thread',
      }
    : { threadId: null, createdOrReplaced: false }
}
