import { createLogger } from '../logger'
import { validatePinNote } from '../pinned-events'
import { isValidRouteId } from '../validation'

const logger = createLogger('pinned-events-service')

export interface PinnedEventsAdminGuardResult {
  authorized: boolean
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
}

export type PinEventActionResult =
  { success: true; pinnedAt: string; pinNote: string | null } | { success: false; error: string }

export type UnpinEventActionResult = { success: true } | { success: false; error: string }

function getPinRevalidationPaths(eventId: string): string[] {
  return ['/', '/events', `/events/${eventId}`, '/admin', '/drivers']
}

/**
 * Pins an upcoming event (or updates the pin note of an already-pinned upcoming event)
 * without triggering any Discord notifications.
 */
export async function executePinEvent(
  eventId: string,
  note: string | null | undefined,
  deps: PinnedEventsActionDeps
): Promise<PinEventActionResult> {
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

    const existing = await deps.db.event.findUnique({
      where: { id: eventId },
      select: { id: true, endTime: true, pinnedAt: true, pinNote: true },
    })

    if (!existing) {
      return { success: false, error: 'Event not found.' }
    }

    const now = deps.now ?? new Date()
    if (existing.endTime.getTime() <= now.getTime()) {
      return { success: false, error: 'Completed events cannot be pinned.' }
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

    deps.revalidate?.(getPinRevalidationPaths(eventId))

    return {
      success: true,
      pinnedAt: (updated.pinnedAt ?? targetPinnedAt).toISOString(),
      pinNote: updated.pinNote,
    }
  } catch (error) {
    logger.error({ err: error, eventId }, 'Failed to pin event')
    return { success: false, error: 'Failed to pin event. Please try again.' }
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
