import prisma from '@/lib/prisma'
import { mapWithConcurrency } from '@/lib/concurrency'
import { createLogger } from '@/lib/logger'
import { createOrUpdateTeamThread } from '@/lib/discord'
import {
  formatSafeDiscordErrorMessage,
  isSafeDiscordId,
  resolveAppBaseUrl,
} from '@/lib/discord-utils'
import {
  aggregateBulkRefreshResult,
  buildBulkMainEventThreadUrl,
  buildBulkTeamNameCounts,
  discoverBulkRefreshTargets,
  evaluateBulkTeamRefreshOutcome,
  planBulkTeamThreadRefresh,
} from './bulk-refresh-planner'
import { refreshEventDiscussionThread } from './event-thread-executor'
import { eventWithRacesRefreshSelect } from './queries'
import type {
  MainMessageIdPersistenceItem,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
} from './types'

const logger = createLogger('team-notification-service')

const DISCORD_THREAD_REFRESH_CONCURRENCY = 3
const inFlightEventThreadRefreshes = new Set<string>()

/**
 * Refreshes the starter/main message of every Discord thread linked to an event
 * (its event discussion thread plus all linked team threads across every race)
 * strictly in-place: never creates replacement/duplicate threads and never posts
 * driver pings or reply messages. Isolates per-thread errors so one failure does
 * not abort refreshing remaining threads.
 */
export async function refreshAllEventDiscordThreads(
  eventId: string,
  actorName?: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  if (inFlightEventThreadRefreshes.has(eventId)) {
    return {
      success: false,
      eventFound: true,
      refreshedCount: 0,
      failedCount: 0,
      totalAttempted: 0,
      discussionThreadRefreshed: false,
      teamThreadsRefreshed: 0,
      failures: [],
      error: 'A Discord thread refresh is already in progress for this event.',
    }
  }

  inFlightEventThreadRefreshes.add(eventId)
  try {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: eventWithRacesRefreshSelect,
    })

    if (!event) {
      return {
        success: false,
        eventFound: false,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
        error: 'Event not found',
      }
    }

    const guildId = process.env.DISCORD_GUILD_ID
    const { discussionThreadId, teamTargets, missingTeamIds } = discoverBulkRefreshTargets(
      event,
      guildId
    )

    if (!discussionThreadId && teamTargets.length === 0) {
      return {
        success: true,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
      }
    }

    if (!process.env.DISCORD_BOT_TOKEN) {
      logger.warn(
        { eventId },
        'Skipping event Discord thread refresh: DISCORD_BOT_TOKEN not configured'
      )
      return {
        success: false,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
        error: 'Discord bot is not configured',
      }
    }

    const baseUrl = resolveAppBaseUrl()
    const raceUrl = `${baseUrl}/events?eventId=${event.id}`
    const mainEventThreadUrl = buildBulkMainEventThreadUrl(guildId, discussionThreadId)

    const failures: RefreshDiscordThreadFailure[] = []
    let discussionThreadRefreshed = false
    let teamThreadsRefreshed = 0

    // 1. Refresh the event-level discussion thread in-place (if linked)
    if (discussionThreadId) {
      if (!isSafeDiscordId(discussionThreadId)) {
        failures.push({
          kind: 'event',
          label: 'Event Discussion Thread',
          threadId: discussionThreadId,
          error: 'Invalid Discord thread ID',
        })
      } else {
        try {
          const refreshResult = await refreshEventDiscussionThread({
            eventId: event.id,
            updateOnly: true,
            preloaded: {
              event,
              races: event.races,
            },
          })
          if (refreshResult.threadId) {
            discussionThreadRefreshed = true
          } else {
            failures.push({
              kind: 'event',
              label: 'Event Discussion Thread',
              threadId: discussionThreadId,
              error: refreshResult.error ?? 'Failed to update Discord thread',
            })
          }
        } catch (error) {
          logger.error(
            { err: error, eventId, threadId: discussionThreadId },
            'Failed to refresh event discussion thread'
          )
          failures.push({
            kind: 'event',
            label: 'Event Discussion Thread',
            threadId: discussionThreadId,
            error: formatSafeDiscordErrorMessage(error),
          })
        }
      }
    }

    // 2. Refresh every linked team thread across all races in-place with bounded concurrency
    if (teamTargets.length > 0) {
      const fallbackTeams =
        missingTeamIds.length > 0
          ? await prisma.team.findMany({
              where: { id: { in: missingTeamIds } },
              select: { id: true, name: true, alias: true },
            })
          : []
      const fallbackTeamById = new Map(fallbackTeams.map((t) => [t.id, t]))
      const teamNameCounts = buildBulkTeamNameCounts(teamTargets, fallbackTeamById)
      const updatedMainMessageIdsToPersist: MainMessageIdPersistenceItem[] = []

      const teamOutcomes = await mapWithConcurrency(
        teamTargets,
        DISCORD_THREAD_REFRESH_CONCURRENCY,
        async (
          target
        ): Promise<{ ok: true } | { ok: false; failure: RefreshDiscordThreadFailure }> => {
          const plan = planBulkTeamThreadRefresh({
            target,
            event,
            fallbackTeamById,
            teamNameCounts,
            mainEventThreadUrl,
            raceUrl,
            actorName,
          })
          if (plan.skip) {
            return { ok: false, failure: plan.failure }
          }

          try {
            const teamThreadResult = await createOrUpdateTeamThread(plan.payload)
            const outcome = evaluateBulkTeamRefreshOutcome({
              target,
              label: plan.label,
              rawCanonicalThreadId: plan.rawCanonicalThreadId,
              canonicalThreadId: plan.canonicalThreadId,
              resultThreadId: teamThreadResult?.threadId,
              resultMainMessageId: teamThreadResult ? teamThreadResult.mainMessageId : null,
            })

            if (outcome.ok) {
              if (outcome.mainMessageIdUpdate) {
                updatedMainMessageIdsToPersist.push(outcome.mainMessageIdUpdate)
              }
              return { ok: true }
            }
            return outcome
          } catch (error) {
            logger.error(
              {
                err: error,
                eventId,
                raceId: target.race.id,
                teamId: target.teamId,
                threadId: target.threadId,
              },
              'Failed to refresh linked team Discord thread'
            )
            return {
              ok: false,
              failure: {
                kind: 'team',
                label: plan.label,
                threadId: target.threadId,
                error: formatSafeDiscordErrorMessage(error),
              },
            }
          }
        }
      )

      for (const outcome of teamOutcomes) {
        if (outcome.ok) {
          teamThreadsRefreshed += 1
        } else {
          failures.push(outcome.failure)
        }
      }

      if (
        updatedMainMessageIdsToPersist.length > 0 &&
        typeof prisma.raceTeam?.updateMany === 'function'
      ) {
        try {
          await mapWithConcurrency(
            updatedMainMessageIdsToPersist,
            DISCORD_THREAD_REFRESH_CONCURRENCY,
            ({ raceId, teamId, threadId, mainMessageId }) =>
              prisma.raceTeam.updateMany({
                where: { raceId, teamId, discordThreadId: threadId },
                data: { discordMainMessageId: mainMessageId },
              })
          )
        } catch (error) {
          logger.warn(
            { err: error, eventId },
            'Failed to persist updated RaceTeam main message IDs after thread refresh'
          )
        }
      }
    }

    return aggregateBulkRefreshResult({
      discussionThreadRefreshed,
      teamThreadsRefreshed,
      failures,
    })
  } finally {
    inFlightEventThreadRefreshes.delete(eventId)
  }
}
