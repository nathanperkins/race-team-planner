import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { postRosterChangeNotifications } from '@/lib/discord'
import type { Prisma } from '@/lib/generated/prisma/client'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  loadRaceAssignmentData,
  refreshAllEventDiscordThreads,
  sendTeamsAssignmentNotificationWithData,
  type DroppedRegistrationSnapshot,
  type RefreshAllEventDiscordThreadsResult,
} from '@/lib/services/team-notification-service'
import { isValidRouteId } from '@/lib/validation'

const logger = createLogger('actions/discord-threads')

/**
 * Posts a car class change notification to the event's Discord discussion thread.
 */
export async function postCarClassChangeNotification(
  registration: Prisma.RegistrationGetPayload<{
    include: {
      carClass: true
      team: true
      user: true
      manualDriver: true
      race: {
        include: {
          event: {
            select: {
              discordTeamsThreadId: true
            }
          }
        }
      }
    }
  }>,
  carClassId: string,
  userName: string | null | undefined
) {
  const oldCarClass = registration.carClass
  // Get the new car class name
  const newCarClass = await prisma.carClass.findUnique({
    where: { id: carClassId },
  })

  // Get team information
  const teamName = registration.team?.alias || registration.team?.name || 'Unassigned'

  // Get driver name
  const driverName = registration.user?.name || registration.manualDriver?.name || 'Unknown Driver'

  const eventThreadId = registration.race.event?.discordTeamsThreadId
  if (eventThreadId && oldCarClass?.name && newCarClass?.name) {
    await postRosterChangeNotifications(
      eventThreadId,
      [
        {
          type: 'teamClassChanged',
          teamName,
          fromClass: getCarClassDisplayName(oldCarClass),
          toClass: getCarClassDisplayName(newCarClass),
          drivers: [driverName],
        },
      ],
      process.env.DISCORD_BOT_TOKEN || '',
      userName || driverName,
      registration.race.startTime
    )
  }
}

/**
 * Orchestration layer for team assignment notifications.
 * This function handles the "Business Logic":
 * 1. Fetches raw data from Prisma (Registrations, Users, RacerStats).
 * 2. Processes logic like calculating average SOF and mapping team compositions.
 * 3. Identifies which users have changed teams (Snapshots) to determine who to mention.
 * 4. Coordinates calls to lib/discord.ts to perform the actual API actions.
 * 5. Persists the resulting Discord IDs (Thread IDs) and Snapshots back to the database.
 */
export async function sendTeamsAssignmentNotificationImpl(
  raceId: string,
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return {
      message: guard.status === 401 ? 'Unauthorized' : 'Only admins can send notifications',
    }
  }
  const { session, userId } = guard

  if (!raceId) {
    return { message: 'Race ID required' }
  }

  try {
    // Load all necessary data from database
    const data = await loadRaceAssignmentData(raceId)

    // Execute the notification logic with preloaded data
    return await sendTeamsAssignmentNotificationWithData(
      data,
      {
        id: userId,
        name: session.user.name || undefined,
        role: session.user.role,
      },
      options
    )
  } catch (error) {
    logger.error({ err: error }, 'Failed to send teams assigned notification')
    return { message: 'Failed to send notification' }
  }
}

/**
 * Refreshes the main event discussion thread and all associated team threads for an event.
 */
export async function refreshEventDiscordThreadsImpl(
  eventId: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  const emptyFailure = (error: string): RefreshAllEventDiscordThreadsResult => ({
    success: false,
    eventFound: false,
    refreshedCount: 0,
    failedCount: 0,
    totalAttempted: 0,
    discussionThreadRefreshed: false,
    teamThreadsRefreshed: 0,
    failures: [],
    error,
  })

  const normalizedEventId = typeof eventId === 'string' ? eventId.trim() : ''
  const safeEventId = isValidRouteId(normalizedEventId) ? normalizedEventId : undefined

  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return emptyFailure(
        guard.status === 401 ? 'Unauthorized' : 'Only admins can refresh Discord threads.'
      )
    }

    if (!safeEventId) {
      return emptyFailure('Invalid event ID.')
    }

    const result = await refreshAllEventDiscordThreads(
      safeEventId,
      guard.session.user.name || undefined
    )

    if (result.refreshedCount > 0) {
      revalidatePath('/events')
    }

    return result
  } catch (error) {
    logger.error(
      { err: error, ...(safeEventId ? { eventId: safeEventId } : {}) },
      'Failed to refresh event Discord threads'
    )
    return emptyFailure('Failed to refresh Discord threads.')
  }
}
