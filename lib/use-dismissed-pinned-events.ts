'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import {
  dismissPinnedEventId,
  getDismissedPinnedEventIdsServerSnapshot,
  getDismissedPinnedEventIdsSnapshot,
  subscribeDismissedPinnedEvents,
} from './pinned-events'

export interface UseDismissedPinnedEventsResult {
  dismissedIds: readonly string[]
  dismissedIdSet: ReadonlySet<string>
  isDismissed: (eventId: string) => boolean
  dismiss: (eventId: string) => void
}

/**
 * Client hook backed by `useSyncExternalStore` so SSR and initial hydration stay mismatch-free
 * while immediately reflecting per-browser pinned-event dismissals across Pit Wall, `/events`,
 * and Driver Hub.
 */
export function useDismissedPinnedEvents(): UseDismissedPinnedEventsResult {
  const dismissedIds = useSyncExternalStore(
    subscribeDismissedPinnedEvents,
    getDismissedPinnedEventIdsSnapshot,
    getDismissedPinnedEventIdsServerSnapshot
  )

  const dismissedIdSet = useMemo(() => new Set(dismissedIds), [dismissedIds])

  const isDismissed = useCallback(
    (eventId: string) => dismissedIdSet.has(eventId),
    [dismissedIdSet]
  )

  const dismiss = useCallback((eventId: string) => {
    dismissPinnedEventId(eventId)
  }, [])

  return {
    dismissedIds,
    dismissedIdSet,
    isDismissed,
    dismiss,
  }
}
