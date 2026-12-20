import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'
import {
  addUsersToThread,
  createOrUpdateEventThread,
  createOrUpdateTeamThread,
  postRosterChangeNotifications,
} from '@/lib/discord'
import { setRaceTeamThreads } from '@/lib/discord-thread-map'
import {
  buildStillRegisteredCountByRegId,
  collectDroppedUserIds,
  computeEffectiveDrops,
  planAssignmentEventAndNotifications,
  planAssignmentEventThreadResult,
  planAssignmentRaceTeamUpdates,
  planAssignmentTeamThreads,
  shouldPersistAssignmentSnapshot,
} from './assignment-planner'
import type { DroppedRegistrationSnapshot, RaceAssignmentData } from './types'

const logger = createLogger('team-notification-service')

/**
 * Sends team assignment notifications with preloaded database data.
 * Kept outside 'use server' files so callers must go through the authenticated
 * sendTeamsAssignmentNotification Server Action.
 */
export async function sendTeamsAssignmentNotificationWithData(
  data: RaceAssignmentData,
  user: { id: string; name?: string; role: string },
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
): Promise<{ message: string }> {
  const { raceWithEvent: race, registrations, siblingRaces } = data
  const { event } = race
  const raceId = race.id
  try {
    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
    const guildId = process.env.DISCORD_GUILD_ID
    const actorName = user.name || 'Admin'

    const {
      currentSnapshot,
      raceUrl,
      raceTeamByTeamId,
      teamThreads,
      existingEventThreadId,
      existingEventMainMessageId,
      normalizedPreviousSnapshot,
      activeTeams,
      activeTeamPlans,
      emptiedTeamPlans,
    } = planAssignmentTeamThreads({
      data,
      actorName,
      baseUrl,
      guildId,
    })

    const teamMainMessageIds: Record<string, string | null> = {}
    const newlyCreatedOrReplacedTeamThreadIds = new Set<string>()
    const clearedThreadTeamIds = new Set<string>()

    await Promise.all([
      ...activeTeamPlans.map(async (plan) => {
        try {
          const teamThreadResult = await createOrUpdateTeamThread(plan.payload)
          if (teamThreadResult?.threadId) {
            if (teamThreadResult.threadId !== plan.existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(teamThreadResult.threadId)
            }
            teamThreads[plan.teamId] = teamThreadResult.threadId
            teamMainMessageIds[plan.teamId] = teamThreadResult.mainMessageId
          }
        } catch (error) {
          logger.error({ err: error }, 'Failed to create team thread')
        }
      }),
      ...emptiedTeamPlans.map(async (plan) => {
        try {
          const teamThreadResult = await createOrUpdateTeamThread(plan.payload)
          if (teamThreadResult?.threadId) {
            if (teamThreadResult.threadId !== plan.existingThreadId) {
              newlyCreatedOrReplacedTeamThreadIds.add(teamThreadResult.threadId)
            }
            teamThreads[plan.teamId] = teamThreadResult.threadId
            teamMainMessageIds[plan.teamId] = teamThreadResult.mainMessageId
          } else if (teamThreadResult === null) {
            delete teamThreads[plan.teamId]
            delete teamMainMessageIds[plan.teamId]
            clearedThreadTeamIds.add(plan.teamId)
          }
        } catch (error) {
          logger.error({ err: error, teamId: plan.teamId }, 'Failed to update emptied team thread')
        }
      }),
    ])

    await Promise.all(
      activeTeams.map(async ([teamId, team]) => {
        const threadId = teamThreads[teamId]
        if (!threadId) return
        const memberDiscordIds = team.members
          .map((member) => member.discordId)
          .filter((id): id is string => Boolean(id))
        if (memberDiscordIds.length === 0) return
        await addUsersToThread(threadId, memberDiscordIds)
      })
    )

    const effectiveDrops = computeEffectiveDrops(registrations, options?.droppedRegistrations)

    // Count remaining sibling registrations across other timeslots in the same event (#147 parity)
    const droppedUserIds = collectDroppedUserIds(effectiveDrops)
    const siblingRegsForDropped =
      droppedUserIds.length > 0 && siblingRaces.length > 0
        ? await prisma.registration.findMany({
            where: {
              raceId: { in: siblingRaces.map((s) => s.id) },
              userId: { in: droppedUserIds },
            },
            select: { userId: true },
          })
        : []
    const stillRegisteredCountByRegId = buildStillRegisteredCountByRegId(
      effectiveDrops,
      siblingRegsForDropped
    )

    const {
      teamNameById,
      teamMentionDiscordIdsRecord,
      isFirstAssignment,
      rosterChangesForNotification,
      eventThreadPayload,
    } = planAssignmentEventAndNotifications({
      data,
      currentSnapshot,
      normalizedPreviousSnapshot,
      effectiveDrops,
      stillRegisteredCountByRegId,
      teamThreads,
      teamMainMessageIds,
      clearedThreadTeamIds,
      raceUrl,
      guildId,
    })

    // 1. Create or update the event thread with team composition
    const threadResult = await createOrUpdateEventThread(eventThreadPayload)

    if (!threadResult.ok || !threadResult.threadId) {
      logger.error('Failed to create/update event thread')
      return { message: 'Failed to create event thread' }
    }

    const threadId = threadResult.threadId
    const { nextEventMainMessageId, eventMainMessageIdChanged } = planAssignmentEventThreadResult({
      existingEventThreadId,
      existingEventMainMessageId,
      resultThreadId: threadId,
      resultMainMessageId: threadResult.mainMessageId,
    })

    // 2. Post roster change notifications to the event thread and affected team threads
    if (rosterChangesForNotification && rosterChangesForNotification.length > 0) {
      await postRosterChangeNotifications(
        threadId,
        rosterChangesForNotification,
        process.env.DISCORD_BOT_TOKEN || '',
        actorName,
        race.startTime,
        teamThreads,
        teamNameById,
        Array.from(newlyCreatedOrReplacedTeamThreadIds),
        teamMentionDiscordIdsRecord
      )
    }

    // 3. Update database with canonical RaceTeam.discordThreadId + discordMainMessageId,
    //    dual-written Event.discordTeamThreads (expand-and-contract safety), and roster snapshot on Race.
    // Lock the Event row inside a transaction so concurrent saves of different
    // timeslots on the same event cannot overwrite each other's discordTeamThreads slice.
    // Keep discordTeamsSnapshot unset when the first save left zero registrations.
    const raceTeamUpdates = planAssignmentRaceTeamUpdates({
      raceTeamByTeamId,
      teamThreads,
      teamMainMessageIds,
      clearedThreadTeamIds,
    })

    await prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${event.id} FOR UPDATE`
      }
      const latestEvent = await tx.event.findUnique({
        where: { id: event.id },
        select: { discordTeamThreads: true },
      })
      const mergedEventTeamThreads = setRaceTeamThreads(
        latestEvent ? latestEvent.discordTeamThreads : event.discordTeamThreads,
        raceId,
        teamThreads
      )

      if (typeof tx.raceTeam?.updateMany === 'function') {
        for (const upsert of raceTeamUpdates.upserts) {
          await tx.raceTeam.updateMany({
            where: { raceId, teamId: upsert.teamId },
            data: upsert.data,
          })
        }
        for (const clearedTeamId of raceTeamUpdates.clears) {
          await tx.raceTeam.updateMany({
            where: { raceId, teamId: clearedTeamId },
            data: { discordThreadId: null, discordMainMessageId: null },
          })
        }
      }

      await tx.event.update({
        where: { id: event.id },
        data: {
          discordTeamsThreadId: threadId,
          ...(eventMainMessageIdChanged ? { discordMainMessageId: nextEventMainMessageId } : {}),
          discordTeamThreads: mergedEventTeamThreads,
        },
      })

      if (shouldPersistAssignmentSnapshot(isFirstAssignment, registrations.length)) {
        await tx.race.update({
          where: { id: raceId },
          data: { discordTeamsSnapshot: currentSnapshot },
        })
      }
    })

    return { message: 'Success' }
  } catch (error) {
    logger.error({ err: error }, 'Failed to send teams assigned notification')
    return { message: 'Failed to send notification' }
  }
}
