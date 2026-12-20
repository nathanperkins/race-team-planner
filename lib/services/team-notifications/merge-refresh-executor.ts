import prisma from '@/lib/prisma'
import type { Prisma } from '@/lib/generated/prisma/client'
import { appLocale, appTimeZone } from '@/lib/config'
import { createLogger } from '@/lib/logger'
import {
  archiveAndLockDiscordThread,
  createOrUpdateTeamThread,
  postSilentThreadMessage,
  renameDiscordThread,
} from '@/lib/discord'
import { buildDiscordWebLink } from '@/lib/discord-utils'
import { refreshEventDiscussionThread } from './event-thread-executor'
import {
  buildMergeCrossLinkMessage,
  classifyMergeTeamRefreshOutcome,
  computeMergeEventThreadName,
  discoverMergeRefreshTargets,
  mergeCasEventTeamThreads,
  patchMergeEventRaces,
  planMergeRaceTeamRefreshes,
  resolveMergeDroppedRedirect,
} from './merge-refresh-planner'
import { eventWithRacesRefreshSelect } from './queries'
import type {
  MainMessageIdPersistenceItem,
  RefreshMergedEventDiscordThreadsOptions,
  ThreadChangeEntry,
} from './types'

const logger = createLogger('team-notification-service')

/**
 * Best-effort post-merge Discord refresh for a synced target event.
 * 1. Refreshes & renames kept team threads and the kept event discussion thread so any
 *    404-deleted kept threads are recreated before redirects are posted.
 * 2. Posts a silent redirect notice to each dropped thread pointing to the live kept
 *    thread, then archives and locks it (treating 404 as a clean no-op).
 * 3. Posts a silent cross-link in each kept thread referencing its archived dropped
 *    thread(s) so participants can easily find older discussion history.
 */
export async function refreshMergedEventDiscordThreads(
  targetEventId: string,
  actorName?: string,
  options?: RefreshMergedEventDiscordThreadsOptions
): Promise<boolean> {
  const event = await prisma.event.findUnique({
    where: { id: targetEventId },
    select: eventWithRacesRefreshSelect,
  })

  if (!event) {
    return true
  }

  const droppedThreads = options?.droppedThreads ?? []
  const { combinedEventTeamThreads, raceTeamThreadEntries, hasWork, referencedTeamIds } =
    discoverMergeRefreshTargets(event, droppedThreads)

  if (!hasWork) {
    return true
  }

  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) {
    logger.warn(
      { targetEventId },
      'Skipping merged event Discord thread refresh: DISCORD_BOT_TOKEN not configured'
    )
    return false
  }

  let allSucceeded = true
  const existingEventThreadId = event.discordTeamsThreadId ?? null
  const guildId = process.env.DISCORD_GUILD_ID
  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const raceUrl = `${baseUrl}/events?eventId=${event.id}`
  const formatting = { locale: appLocale, timeZone: appTimeZone }

  let effectiveEventTeamThreads: Prisma.JsonValue | Record<string, Record<string, string>> =
    combinedEventTeamThreads
  const effectiveTeamThreadIdByKey = new Map<string, string>()
  let effectiveEventThreadId: string | null = existingEventThreadId

  // Preload team display names for kept and dropped team threads in one query
  const teamRecords =
    referencedTeamIds.length > 0
      ? await prisma.team.findMany({
          where: { id: { in: referencedTeamIds } },
          select: { id: true, name: true, alias: true },
        })
      : []
  const teamRecordById = new Map(teamRecords.map((team) => [team.id, team]))

  const changedThreadsByRaceId = new Map<string, Record<string, ThreadChangeEntry>>()
  const updatedMainMessageIdsToPersist: MainMessageIdPersistenceItem[] = []

  // 1. Refresh (and rename only if reused) every race-scoped team thread FIRST so any
  //    404 replacements or emptied-thread prunings are persisted before updating the event thread.
  if (raceTeamThreadEntries.length > 0) {
    const raceById = new Map(event.races.map((race) => [race.id, race]))
    const mainEventThreadUrl =
      guildId && existingEventThreadId
        ? buildDiscordWebLink({ guildId, threadId: existingEventThreadId })
        : undefined

    for (const { raceId, teamThreads } of raceTeamThreadEntries) {
      const race = raceById.get(raceId)
      if (!race) continue

      const teamPlans = planMergeRaceTeamRefreshes({
        event,
        race,
        teamThreads,
        teamRecordById,
        mainEventThreadUrl,
        raceUrl,
        guildId,
        actorName,
        formatting,
      })
      const raceChanges: Record<string, ThreadChangeEntry> = {}

      await Promise.all(
        teamPlans.map(async (plan) => {
          try {
            const teamThreadResult = await createOrUpdateTeamThread(plan.payload)
            const outcome = classifyMergeTeamRefreshOutcome({
              raceId,
              teamId: plan.teamId,
              threadId: plan.threadId,
              memberCount: plan.memberCount,
              canonicalRaceTeam: plan.canonicalRaceTeam,
              updatedThreadId: teamThreadResult?.threadId ?? null,
              updatedMainMessageId: teamThreadResult ? teamThreadResult.mainMessageId : null,
            })

            if (outcome.kind === 'reused') {
              effectiveTeamThreadIdByKey.set(`${raceId}:${plan.teamId}`, outcome.effectiveThreadId)
              if (outcome.mainMessageIdUpdate) {
                updatedMainMessageIdsToPersist.push(outcome.mainMessageIdUpdate)
              }
              const renamed = await renameDiscordThread(
                plan.threadId,
                plan.teamThreadName,
                botToken
              )
              if (!renamed) {
                allSucceeded = false
              }
            } else if (outcome.kind === 'replaced') {
              effectiveTeamThreadIdByKey.set(`${raceId}:${plan.teamId}`, outcome.effectiveThreadId)
              raceChanges[plan.teamId] = outcome.change
            } else if (outcome.kind === 'pruned') {
              raceChanges[plan.teamId] = outcome.change
            } else {
              allSucceeded = false
            }
          } catch (error) {
            logger.error(
              {
                err: error,
                targetEventId,
                raceId,
                teamId: plan.teamId,
                threadId: plan.threadId,
              },
              'Failed to refresh merged team thread'
            )
            allSucceeded = false
          }
        })
      )

      if (Object.keys(raceChanges).length > 0) {
        changedThreadsByRaceId.set(raceId, raceChanges)
      }
    }

    // 2. Persist any changed team thread mappings under a row lock so concurrent updates
    //    to other timeslots/teams on this event are never overwritten.
    if (changedThreadsByRaceId.size > 0) {
      try {
        effectiveEventTeamThreads = await prisma.$transaction(async (tx) => {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${event.id} FOR UPDATE`
          }
          const latestEvent = await tx.event.findUnique({
            where: { id: event.id },
            select: { discordTeamThreads: true },
          })
          const { persistedTeamThreads, raceTeamOps } = mergeCasEventTeamThreads({
            persistedTeamThreads: latestEvent
              ? latestEvent.discordTeamThreads
              : event.discordTeamThreads,
            changedThreadsByRaceId,
          })

          if (typeof tx.raceTeam?.updateMany === 'function') {
            for (const op of raceTeamOps) {
              if (op.kind === 'clear') {
                await tx.raceTeam.updateMany({
                  where: { raceId: op.raceId, teamId: op.teamId, discordThreadId: op.prevThreadId },
                  data: { discordThreadId: null, discordMainMessageId: null },
                })
              } else {
                await tx.raceTeam.updateMany({
                  where: {
                    raceId: op.raceId,
                    teamId: op.teamId,
                    OR: [{ discordThreadId: null }, { discordThreadId: op.prevThreadId }],
                  },
                  data: {
                    discordThreadId: op.nextThreadId,
                    discordMainMessageId: op.nextMainMessageId,
                  },
                })
              }
            }
          }

          await tx.event.update({
            where: { id: event.id },
            data: {
              discordTeamThreads: persistedTeamThreads,
            },
          })

          return persistedTeamThreads
        })
      } catch (error) {
        logger.error({ err: error, targetEventId }, 'Failed to persist updated merged team threads')
        allSucceeded = false
      }
    }

    if (
      updatedMainMessageIdsToPersist.length > 0 &&
      typeof prisma.raceTeam?.updateMany === 'function'
    ) {
      try {
        await Promise.all(
          updatedMainMessageIdsToPersist.map(({ raceId, teamId, threadId, mainMessageId }) =>
            prisma.raceTeam.updateMany({
              where: { raceId, teamId, discordThreadId: threadId },
              data: { discordMainMessageId: mainMessageId },
            })
          )
        )
      } catch (error) {
        logger.warn(
          { err: error, targetEventId },
          'Failed to persist updated RaceTeam main message IDs after merge refresh'
        )
      }
    }
  }

  // 3. Refresh the event-level discussion thread AFTER team threads so its embed
  //    immediately includes any recreated or pruned team thread URLs. Rename only when
  //    reusing an existing thread (new 404 replacements already have the target name).
  if (event.discordTeamsThreadId) {
    try {
      const updatedRaces = patchMergeEventRaces(event.races, changedThreadsByRaceId)
      const refreshResult = await refreshEventDiscussionThread({
        eventId: event.id,
        preloaded: {
          event: {
            ...event,
            discordTeamThreads: effectiveEventTeamThreads,
          },
          races: updatedRaces,
        },
      })

      if (!refreshResult.threadId) {
        allSucceeded = false
      } else {
        effectiveEventThreadId = refreshResult.threadId
        if (!refreshResult.createdOrReplaced) {
          const eventThreadName = computeMergeEventThreadName(event, formatting)
          const renamed = await renameDiscordThread(
            refreshResult.threadId,
            eventThreadName,
            botToken
          )
          if (!renamed) {
            allSucceeded = false
          }
        }
      }
    } catch (error) {
      logger.error({ err: error, targetEventId }, 'Failed to refresh merged event thread')
      allSucceeded = false
    }
  }

  // 4. Redirect & archive+lock each dropped thread, then post a silent cross-link in
  //    the corresponding live kept thread so participants can reference archived history.
  if (droppedThreads.length > 0) {
    const archivedDroppedByKeptThreadId = new Map<string, string[]>()

    for (const dropped of droppedThreads) {
      const redirect = resolveMergeDroppedRedirect({
        dropped,
        eventName: event.name,
        effectiveEventThreadId,
        effectiveTeamThreadIdByKey,
        teamRecordById,
      })
      if (!redirect) continue

      const postStatus = await postSilentThreadMessage(
        dropped.droppedThreadId,
        redirect.redirectMessage,
        botToken
      )
      if (postStatus === 'not_found') {
        continue
      }

      const archiveStatus = await archiveAndLockDiscordThread(dropped.droppedThreadId, botToken)
      if (postStatus === 'error' || archiveStatus === 'error') {
        allSucceeded = false
      }

      if (postStatus === 'ok' || archiveStatus === 'ok') {
        const list = archivedDroppedByKeptThreadId.get(redirect.liveKeptThreadId) ?? []
        if (!list.includes(dropped.droppedThreadId)) {
          list.push(dropped.droppedThreadId)
        }
        archivedDroppedByKeptThreadId.set(redirect.liveKeptThreadId, list)
      }
    }

    for (const [keptThreadId, droppedIds] of archivedDroppedByKeptThreadId.entries()) {
      const crossLinkMessage = buildMergeCrossLinkMessage({
        sourceEventName: options?.sourceEventName,
        droppedIds,
      })
      const crossLinkStatus = await postSilentThreadMessage(
        keptThreadId,
        crossLinkMessage,
        botToken
      )
      if (crossLinkStatus === 'error') {
        allSucceeded = false
      }
    }
  }

  return allSucceeded
}
