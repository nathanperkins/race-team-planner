'use server'

import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { deduplicateCarClassNames } from '@/lib/car-class-utils'
import { sendEventSpotlightNotification } from '@/lib/discord'
import { resolveAppBaseUrl } from '@/lib/discord-utils'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  executeAnnounceEvent,
  executePinEvent,
  executeUnpinEvent,
  type AnnounceEventActionResult,
  type AnnounceEventOptions,
  type PinEventActionResult,
  type PinEventAnnouncementExecutionContext,
  type PinEventAnnouncementResult,
  type PinEventDiscordAnnouncementOptions,
  type UnpinEventActionResult,
} from '@/lib/services/pinned-events-service'
import { refreshEventDiscussionThread } from '@/lib/services/team-notification-service'

const logger = createLogger('pinEventActions')

export type {
  AnnounceEventActionResult,
  AnnounceEventOptions,
  PinEventActionResult,
  PinEventAnnouncementResult,
  PinEventDiscordAnnouncementOptions,
  UnpinEventActionResult,
}

function revalidatePinPaths(paths: readonly string[]): void {
  for (const path of paths) {
    if (path === '/drivers') {
      revalidatePath(path, 'layout')
    } else {
      revalidatePath(path)
    }
  }
}

async function runDiscordEventSpotlightAnnouncement(
  context: PinEventAnnouncementExecutionContext
): Promise<PinEventAnnouncementResult> {
  const event = await prisma.event.findUnique({
    where: { id: context.eventId },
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
      customCarClasses: true,
      carClasses: {
        select: { name: true, shortName: true, alias: true },
      },
      races: {
        orderBy: { startTime: 'asc' },
        select: {
          startTime: true,
          registrations: {
            select: {
              userId: true,
              manualDriverId: true,
            },
          },
        },
      },
    },
  })

  if (!event) {
    return { status: 'failed', error: 'Event not found.' }
  }

  let threadId =
    typeof event.discordTeamsThreadId === 'string' && event.discordTeamsThreadId.trim().length > 0
      ? event.discordTeamsThreadId.trim()
      : null
  let threadCreated = false
  let warning: string | null = null

  if (!threadId && context.createDiscussionThread) {
    try {
      const threadResult = await refreshEventDiscussionThread({
        eventId: event.id,
        eventName: event.name,
        track: event.track,
        trackConfig: event.trackConfig,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        sportingRuleset: event.sportingRuleset,
      })
      if (threadResult.threadId) {
        threadId = threadResult.threadId
        threadCreated = threadResult.createdOrReplaced
      } else {
        warning = 'Posted announcement, but failed to create the Event Discussion Thread.'
      }
    } catch (error) {
      logger.warn(
        { err: error, eventId: event.id },
        'Failed to create Event Discussion Thread during spotlight announcement'
      )
      warning = 'Posted announcement, but failed to create the Event Discussion Thread.'
    }
  }

  const carClasses = deduplicateCarClassNames([
    ...event.carClasses,
    ...event.customCarClasses.map((name) => ({ name })),
  ])

  const distinctDrivers = new Set<string>()
  for (const race of event.races) {
    for (const reg of race.registrations) {
      const driverKey = reg.userId
        ? `user:${reg.userId}`
        : reg.manualDriverId
          ? `manual:${reg.manualDriverId}`
          : null
      if (driverKey) {
        distinctDrivers.add(driverKey)
      }
    }
  }

  const baseUrl = resolveAppBaseUrl()
  const guildId = process.env.DISCORD_GUILD_ID ?? null

  const sendResult = await sendEventSpotlightNotification({
    headline: context.headline,
    message: context.message,
    eventName: event.name,
    eventUrl: `${baseUrl}/events?eventId=${event.id}`,
    track: event.track,
    trackConfig: event.trackConfig,
    durationMins: event.durationMins,
    raceTimes: event.races.map((r) => r.startTime),
    carClasses,
    tempValue: event.tempValue,
    precipChance: event.precipChance,
    sportingRuleset: event.sportingRuleset,
    registeredCount: distinctDrivers.size,
    announcedByName: context.announcedByName,
    guildId,
    threadId,
  })

  if (!sendResult.ok) {
    return {
      status: 'failed',
      error: sendResult.error ?? 'Failed to post announcement to Discord.',
    }
  }

  try {
    await prisma.event.update({
      where: { id: event.id },
      data: {
        lastDiscordAnnouncedAt: context.now,
        lastDiscordAnnouncedBy: context.announcedByName,
      },
      select: { id: true },
    })
  } catch (dbError) {
    logger.warn(
      { err: dbError, eventId: event.id },
      'Discord spotlight posted, but failed to persist announcement metadata'
    )
    warning = warning
      ? `${warning} Also failed to record announcement timestamp.`
      : 'Posted announcement, but failed to record announcement timestamp.'
  }

  return {
    status: 'sent',
    announcedAt: context.now.toISOString(),
    announcedBy: context.announcedByName,
    threadId,
    threadCreated,
    ...(warning ? { warning } : {}),
  }
}

export async function pinEventAction(
  eventId: string,
  note?: string | null,
  announcement?: PinEventDiscordAnnouncementOptions
): Promise<PinEventActionResult> {
  return executePinEvent(
    eventId,
    note,
    {
      verifyAdmin: verifyAdminSession,
      db: prisma,
      revalidate: revalidatePinPaths,
      announceToDiscord: runDiscordEventSpotlightAnnouncement,
    },
    announcement
  )
}

export async function unpinEventAction(eventId: string): Promise<UnpinEventActionResult> {
  return executeUnpinEvent(eventId, {
    verifyAdmin: verifyAdminSession,
    db: prisma,
    revalidate: revalidatePinPaths,
  })
}

export async function announceEventAction(
  eventId: string,
  options?: AnnounceEventOptions
): Promise<AnnounceEventActionResult> {
  return executeAnnounceEvent(eventId, options, {
    verifyAdmin: verifyAdminSession,
    db: prisma,
    revalidate: revalidatePinPaths,
    announceToDiscord: runDiscordEventSpotlightAnnouncement,
  })
}
