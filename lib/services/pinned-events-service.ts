import { validateAnnouncementHeadline, validateAnnouncementMessage } from '../event-announcement'
import { createLogger } from '../logger'
import { validatePinNote } from '../pinned-events'
import { isValidRouteId } from '../validation'

const logger = createLogger('pinned-events-service')

const inFlightEventAnnouncements = new Set<string>()

export interface PinnedEventsAdminGuardResult {
  authorized: boolean
  session?: {
    user?: {
      name?: string | null
    }
  } | null
}

export interface PinEventDiscordAnnouncementOptions {
  announceOnDiscord?: boolean
  headline?: string | null
  message?: string | null
  createDiscussionThread?: boolean
}

export type PinEventAnnouncementResult =
  | {
      status: 'sent'
      announcedAt: string
      announcedBy: string | null
      threadId: string | null
      threadCreated: boolean
      warning?: string | null
    }
  | {
      status: 'failed'
      error: string
    }

export interface PinEventAnnouncementExecutionContext {
  eventId: string
  headline: string
  message: string | null
  createDiscussionThread: boolean
  announcedByName: string | null
  now: Date
}

export interface PinnedEventRecord {
  id: string
  endTime: Date
  pinnedAt: Date | null
  pinNote: string | null
}

export interface PinnedEventMutationRecord {
  id: string
  pinnedAt: Date | null
  pinNote: string | null
}

export interface PinnedEventsDb {
  event: {
    findUnique: (args: {
      where: { id: string }
      select: { id: true; endTime: true; pinnedAt: true; pinNote: true }
    }) => Promise<PinnedEventRecord | null>
    update: (args: {
      where: { id: string }
      data: { pinnedAt?: Date | null; pinNote?: string | null }
      select: { id: true; pinnedAt: true; pinNote: true }
    }) => Promise<PinnedEventMutationRecord>
  }
}

export interface PinnedEventsActionDeps {
  verifyAdmin: () => Promise<PinnedEventsAdminGuardResult>
  db: PinnedEventsDb
  revalidate?: (paths: readonly string[]) => void
  now?: Date
  announceToDiscord?: (
    context: PinEventAnnouncementExecutionContext
  ) => Promise<PinEventAnnouncementResult>
}

export type PinEventActionResult =
  | {
      success: true
      pinnedAt: string
      pinNote: string | null
      announcement?: PinEventAnnouncementResult
    }
  | { success: false; error: string }

export type UnpinEventActionResult = { success: true } | { success: false; error: string }

export interface AnnounceEventOptions {
  headline?: string | null
  message?: string | null
  createDiscussionThread?: boolean
}

export type AnnounceEventActionResult =
  | {
      success: true
      announcement: Extract<PinEventAnnouncementResult, { status: 'sent' }>
    }
  | {
      success: false
      error: string
    }

function getPinRevalidationPaths(eventId: string): string[] {
  return ['/', '/events', `/events/${eventId}`, '/admin', '/drivers']
}

/**
 * Pins an upcoming event (or updates the pin note of an already-pinned upcoming event)
 * without triggering any Discord notifications unless `announcement.announceOnDiscord`
 * is explicitly enabled.
 */
export async function executePinEvent(
  eventId: string,
  note: string | null | undefined,
  deps: PinnedEventsActionDeps,
  announcement?: PinEventDiscordAnnouncementOptions
): Promise<PinEventActionResult> {
  const wantsAnnouncement = announcement?.announceOnDiscord === true
  let lockedEventId: string | null = null

  try {
    const guard = await deps.verifyAdmin()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    if (!isValidRouteId(eventId)) {
      return { success: false, error: 'Invalid event ID.' }
    }

    const noteValidation = validatePinNote(note)
    if (!noteValidation.valid) {
      return { success: false, error: noteValidation.error }
    }

    let resolvedHeadline = ''
    let resolvedMessage: string | null = null
    if (wantsAnnouncement) {
      const headlineValidation = validateAnnouncementHeadline(announcement?.headline)
      if (!headlineValidation.valid) {
        return { success: false, error: headlineValidation.error }
      }
      const messageValidation = validateAnnouncementMessage(announcement?.message)
      if (!messageValidation.valid) {
        return { success: false, error: messageValidation.error }
      }
      if (!deps.announceToDiscord) {
        return { success: false, error: 'Discord announcements are not configured.' }
      }
      if (inFlightEventAnnouncements.has(eventId)) {
        return {
          success: false,
          error: 'A Discord announcement is already being sent for this event.',
        }
      }
      inFlightEventAnnouncements.add(eventId)
      lockedEventId = eventId
      resolvedHeadline = headlineValidation.headline
      resolvedMessage = messageValidation.message
    }

    const existing = await deps.db.event.findUnique({
      where: { id: eventId },
      select: { id: true, endTime: true, pinnedAt: true, pinNote: true },
    })

    if (!existing) {
      return { success: false, error: 'Event not found.' }
    }

    const now = deps.now ?? new Date()
    if (existing.endTime.getTime() <= now.getTime()) {
      return {
        success: false,
        error: wantsAnnouncement
          ? 'Completed events cannot be pinned or announced.'
          : 'Completed events cannot be pinned.',
      }
    }

    // Preserve the original pinnedAt timestamp when editing an already-pinned event's note
    const targetPinnedAt = existing.pinnedAt ?? now

    const updated = await deps.db.event.update({
      where: { id: eventId },
      data: {
        pinnedAt: targetPinnedAt,
        pinNote: noteValidation.note,
      },
      select: {
        id: true,
        pinnedAt: true,
        pinNote: true,
      },
    })

    let announcementResult: PinEventAnnouncementResult | undefined
    if (wantsAnnouncement && deps.announceToDiscord) {
      const actorName = guard.session?.user?.name?.trim() || null
      try {
        announcementResult = await deps.announceToDiscord({
          eventId,
          headline: resolvedHeadline,
          message: resolvedMessage,
          createDiscussionThread: announcement?.createDiscussionThread === true,
          announcedByName: actorName,
          now,
        })
      } catch (announceError) {
        logger.error({ err: announceError, eventId }, 'Failed to announce event on Discord')
        announcementResult = {
          status: 'failed',
          error: 'Failed to send Discord announcement. Please try again.',
        }
      }
    }

    deps.revalidate?.(getPinRevalidationPaths(eventId))

    return {
      success: true,
      pinnedAt: (updated.pinnedAt ?? targetPinnedAt).toISOString(),
      pinNote: updated.pinNote,
      ...(announcementResult ? { announcement: announcementResult } : {}),
    }
  } catch (error) {
    logger.error({ err: error, eventId }, 'Failed to pin event')
    return { success: false, error: 'Failed to pin event. Please try again.' }
  } finally {
    if (lockedEventId !== null) {
      inFlightEventAnnouncements.delete(lockedEventId)
    }
  }
}

/**
 * Unpins an event by clearing `pinnedAt` and `pinNote` without triggering any Discord notifications.
 */
export async function executeUnpinEvent(
  eventId: string,
  deps: PinnedEventsActionDeps
): Promise<UnpinEventActionResult> {
  try {
    const guard = await deps.verifyAdmin()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    if (!isValidRouteId(eventId)) {
      return { success: false, error: 'Invalid event ID.' }
    }

    const existing = await deps.db.event.findUnique({
      where: { id: eventId },
      select: { id: true, endTime: true, pinnedAt: true, pinNote: true },
    })

    if (!existing) {
      return { success: false, error: 'Event not found.' }
    }

    await deps.db.event.update({
      where: { id: eventId },
      data: {
        pinnedAt: null,
        pinNote: null,
      },
      select: {
        id: true,
        pinnedAt: true,
        pinNote: true,
      },
    })

    deps.revalidate?.(getPinRevalidationPaths(eventId))

    return { success: true }
  } catch (error) {
    logger.error({ err: error, eventId }, 'Failed to unpin event')
    return { success: false, error: 'Failed to unpin event. Please try again.' }
  }
}

/**
 * Announces an upcoming event on Discord as a standalone Spotlight post
 * without pinning the event or modifying `pinnedAt` / `pinNote`.
 */
export async function executeAnnounceEvent(
  eventId: string,
  options: AnnounceEventOptions | undefined,
  deps: PinnedEventsActionDeps
): Promise<AnnounceEventActionResult> {
  let lockedEventId: string | null = null

  try {
    const guard = await deps.verifyAdmin()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    if (!isValidRouteId(eventId)) {
      return { success: false, error: 'Invalid event ID.' }
    }

    const headlineValidation = validateAnnouncementHeadline(options?.headline)
    if (!headlineValidation.valid) {
      return { success: false, error: headlineValidation.error }
    }

    const messageValidation = validateAnnouncementMessage(options?.message)
    if (!messageValidation.valid) {
      return { success: false, error: messageValidation.error }
    }

    if (!deps.announceToDiscord) {
      return { success: false, error: 'Discord announcements are not configured.' }
    }

    if (inFlightEventAnnouncements.has(eventId)) {
      return {
        success: false,
        error: 'A Discord announcement is already being sent for this event.',
      }
    }
    inFlightEventAnnouncements.add(eventId)
    lockedEventId = eventId

    const existing = await deps.db.event.findUnique({
      where: { id: eventId },
      select: { id: true, endTime: true, pinnedAt: true, pinNote: true },
    })

    if (!existing) {
      return { success: false, error: 'Event not found.' }
    }

    const now = deps.now ?? new Date()
    if (
      !Number.isFinite(existing.endTime.getTime()) ||
      existing.endTime.getTime() <= now.getTime()
    ) {
      return {
        success: false,
        error: 'Completed events cannot be announced.',
      }
    }

    const actorName = guard.session?.user?.name?.trim() || null
    const announcementResult = await deps.announceToDiscord({
      eventId,
      headline: headlineValidation.headline,
      message: messageValidation.message,
      createDiscussionThread: options?.createDiscussionThread === true,
      announcedByName: actorName,
      now,
    })

    if (announcementResult.status === 'failed') {
      return { success: false, error: announcementResult.error }
    }

    deps.revalidate?.(getPinRevalidationPaths(eventId))

    return {
      success: true,
      announcement: announcementResult,
    }
  } catch (error) {
    logger.error({ err: error, eventId }, 'Failed to announce event on Discord')
    return { success: false, error: 'Failed to send Discord announcement. Please try again.' }
  } finally {
    if (lockedEventId !== null) {
      inFlightEventAnnouncements.delete(lockedEventId)
    }
  }
}
