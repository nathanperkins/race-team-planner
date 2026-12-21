import { getNewEventsDigestConfig } from '@/lib/config'
import { sendNewEventsNotification } from '@/lib/discord'
import { shouldFlushDiscoveryDigest } from '@/lib/discovery-digest'
import type { SyncSource } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { buildNewEventsDigestPayload } from './event-planner'
import type { FlushDiscoveryDigestResult } from './types'

const logger = createLogger('sync-service')

export async function flushDiscoveryDigestSafely(source: SyncSource): Promise<void> {
  try {
    const digestResult = await flushPendingNewEventsDigest(new Date())
    if (digestResult.sent) {
      logger.info(
        { source, count: digestResult.flushedCount },
        `[${source}] Sent new events Discord digest (${digestResult.flushedCount} event(s))`
      )
    }
  } catch (notifyError) {
    logger.error({ err: notifyError, source }, 'Failed to send new events Discord notification')
  }
}

/**
 * Checks for pending synced upcoming events (`externalId != null`, `discoveryNotifiedAt == null`,
 * `endTime > now`) and sends a single batched Discord digest when inside the configured schedule
 * window without having already flushed in the current window.
 */
export async function flushPendingNewEventsDigest(
  now: Date = new Date()
): Promise<FlushDiscoveryDigestResult> {
  const pendingEvents = await prisma.event.findMany({
    where: {
      externalId: { not: null },
      discoveryNotifiedAt: null,
      endTime: { gt: now },
    },
    select: {
      id: true,
      externalId: true,
      name: true,
      track: true,
      trackConfig: true,
      startTime: true,
      endTime: true,
      durationMins: true,
      tempValue: true,
      precipChance: true,
      seriesId: true,
      seasonId: true,
      raceWeekNum: true,
      carClasses: { select: { name: true, shortName: true, alias: true } },
      races: { select: { startTime: true }, orderBy: { startTime: 'asc' } },
    },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
  })

  if (pendingEvents.length === 0) {
    return { flushedCount: 0, sent: false, reason: 'no_pending_events' }
  }

  const latestAggregate = await prisma.event.aggregate({
    where: {
      externalId: { not: null },
      discoveryNotifiedAt: { not: null },
    },
    _max: {
      discoveryNotifiedAt: true,
    },
  })
  const lastNotifiedAt = latestAggregate?._max?.discoveryNotifiedAt ?? null

  const decision = shouldFlushDiscoveryDigest(now, lastNotifiedAt, getNewEventsDigestConfig())
  if (!decision.shouldFlush) {
    logger.info(
      {
        pendingCount: pendingEvents.length,
        inDispatchWindow: decision.inDispatchWindow,
        alreadySentThisWindow: decision.alreadySentThisWindow,
        currentWindowStart: Number.isNaN(decision.currentWindowStart.getTime())
          ? null
          : decision.currentWindowStart.toISOString(),
      },
      'Deferring new events discovery digest outside dispatch window or after already-sent window'
    )
    return {
      flushedCount: 0,
      sent: false,
      reason: decision.alreadySentThisWindow ? 'already_sent_window' : 'outside_window',
    }
  }

  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const payload = buildNewEventsDigestPayload(pendingEvents, baseUrl)

  const sent = await sendNewEventsNotification(payload)
  if (sent !== true) {
    logger.warn(
      { pendingCount: pendingEvents.length },
      'New events discovery digest send did not succeed; leaving events queued for next window'
    )
    return { flushedCount: 0, sent: false, reason: 'send_failed' }
  }

  await prisma.event.updateMany({
    where: {
      id: { in: pendingEvents.map((e) => e.id) },
      discoveryNotifiedAt: null,
    },
    data: {
      discoveryNotifiedAt: now,
    },
  })

  return { flushedCount: pendingEvents.length, sent: true, reason: 'sent' }
}
