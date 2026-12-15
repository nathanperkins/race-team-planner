export const MAX_PIN_NOTE_LENGTH = 140
export const PINNED_EVENTS_DISMISSED_STORAGE_KEY = 'rtp:pinned-events:dismissed:v1'
export const MAX_DISMISSED_PINNED_EVENTS = 200

export type PinNoteValidationResult =
  { valid: true; note: string | null } | { valid: false; error: string }

export interface EventPinState {
  pinnedAt: Date | null
  pinNote: string | null
}

export interface SortablePinnedEvent {
  id: string
  startTime: Date | string
  pinnedAt: Date | string | null
}

function toTimestampMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

/**
 * Strips ASCII control characters (`0x00-0x1f`, `0x7f`), collapses line breaks and tabs
 * into single spaces, trims leading/trailing whitespace, and returns `null` when empty.
 */
function sanitizePinNoteText(value: string): string | null {
  const parts: string[] = []
  let pendingSpaces = 0
  let pendingCollapsedSpace = false

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      pendingSpaces = 0
      if (parts.length > 0) {
        pendingCollapsedSpace = true
      }
      continue
    }
    if (code <= 0x1f || code === 0x7f) {
      continue
    }
    const ch = value[i]
    if (ch === ' ') {
      if (pendingCollapsedSpace) {
        continue
      }
      if (parts.length > 0) {
        pendingSpaces += 1
      }
      continue
    }
    if (pendingCollapsedSpace) {
      parts.push(' ')
      pendingCollapsedSpace = false
    } else if (pendingSpaces > 0) {
      parts.push(' '.repeat(pendingSpaces))
      pendingSpaces = 0
    }
    parts.push(ch)
  }

  const trimmed = parts.join('').trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Normalizes a pin callout note by trimming, stripping control chars, collapsing newlines
 * to a single space, collapsing blank strings to `null`, and clamping to `MAX_PIN_NOTE_LENGTH`
 * without splitting UTF-16 surrogate pairs.
 */
export function normalizePinNote(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null
  const sanitized = sanitizePinNoteText(input)
  if (!sanitized) return null
  const clamped = Array.from(sanitized).slice(0, MAX_PIN_NOTE_LENGTH).join('').trim()
  return clamped.length > 0 ? clamped : null
}

/**
 * Validates and normalizes an admin-supplied pin note without silently truncating notes
 * longer than `MAX_PIN_NOTE_LENGTH`.
 */
export function validatePinNote(input: unknown): PinNoteValidationResult {
  if (input === null || input === undefined) {
    return { valid: true, note: null }
  }
  if (typeof input !== 'string') {
    return { valid: false, error: 'Pin note must be a string.' }
  }
  const sanitized = sanitizePinNoteText(input)
  if (sanitized !== null && Array.from(sanitized).length > MAX_PIN_NOTE_LENGTH) {
    return {
      valid: false,
      error: `Pin note must be ${MAX_PIN_NOTE_LENGTH} characters or fewer.`,
    }
  }
  return { valid: true, note: sanitized }
}

/**
 * Returns true when an event is pinned and its final race end time has not yet passed.
 */
export function isEventPinActive(
  event: { pinnedAt: Date | string | null | undefined; endTime: Date | string },
  now: Date = new Date()
): boolean {
  if (event.pinnedAt == null) return false
  const pinnedMs = toTimestampMs(event.pinnedAt)
  const endMs = toTimestampMs(event.endTime)
  const nowMs = now.getTime()
  if (!Number.isFinite(pinnedMs) || !Number.isFinite(endMs) || !Number.isFinite(nowMs)) {
    return false
  }
  return endMs > nowMs
}

/**
 * Sorts active pinned events chronologically by `startTime ASC`,
 * tie-breaking by `pinnedAt ASC`, then `id ASC`.
 */
export function compareActivePinnedEvents(a: SortablePinnedEvent, b: SortablePinnedEvent): number {
  const startDiff = toTimestampMs(a.startTime) - toTimestampMs(b.startTime)
  if (Number.isFinite(startDiff) && startDiff !== 0) {
    return startDiff
  }

  const aPinnedMs = a.pinnedAt != null ? toTimestampMs(a.pinnedAt) : Number.POSITIVE_INFINITY
  const bPinnedMs = b.pinnedAt != null ? toTimestampMs(b.pinnedAt) : Number.POSITIVE_INFINITY
  const pinDiff = aPinnedMs - bPinnedMs
  if (Number.isFinite(pinDiff) && pinDiff !== 0) {
    return pinDiff
  }

  return a.id.localeCompare(b.id)
}

/**
 * Filters to active (upcoming) pinned events and orders them deterministically for display.
 */
export function filterAndSortActivePinnedEvents<
  T extends SortablePinnedEvent & { endTime: Date | string },
>(events: readonly T[], now: Date = new Date()): T[] {
  return events.filter((event) => isEventPinActive(event, now)).sort(compareActivePinnedEvents)
}

/**
 * Resolves the merged pin state when merging a manual source event into a synced target event.
 * Preserves the target's existing pin state/note if already pinned; otherwise carries over
 * the source's pin state and note when pinned.
 */
export function resolveMergedEventPinState(
  source: EventPinState,
  target: EventPinState
): EventPinState {
  if (target.pinnedAt !== null) {
    return {
      pinnedAt: target.pinnedAt,
      pinNote: target.pinNote,
    }
  }

  if (source.pinnedAt !== null) {
    return {
      pinnedAt: source.pinnedAt,
      pinNote: source.pinNote,
    }
  }

  return {
    pinnedAt: null,
    pinNote: null,
  }
}

const EMPTY_DISMISSED_IDS: readonly string[] = Object.freeze([])

const inTabDismissalListeners = new Set<() => void>()
let cachedStorageRaw: string | null | undefined = undefined
let cachedStorageIds: readonly string[] = EMPTY_DISMISSED_IDS
let memoryFallbackIds: readonly string[] = EMPTY_DISMISSED_IDS
let storageWriteFailed = false

function normalizeDismissedIdsList(values: readonly unknown[]): string[] {
  const deduped: string[] = []
  const seen = new Set<string>()
  for (let i = values.length - 1; i >= 0; i--) {
    const item = values[i]
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    deduped.push(trimmed)
    if (deduped.length >= MAX_DISMISSED_PINNED_EVENTS) {
      break
    }
  }
  deduped.reverse()
  return deduped
}

/**
 * Safely parses a JSON-serialized array of dismissed pinned event IDs.
 */
export function parseDismissedPinnedEventIds(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return normalizeDismissedIdsList(parsed)
  } catch {
    return []
  }
}

function getDefaultBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function notifyInTabDismissalListeners(): void {
  for (const listener of inTabDismissalListeners) {
    listener()
  }
}

/**
 * Reads the locally dismissed pinned event IDs from browser `localStorage` (or a provided storage).
 * Returns `[]` safely during SSR or when storage access is unavailable/corrupted.
 */
export function readDismissedPinnedEventIds(storage?: Pick<Storage, 'getItem'> | null): string[] {
  const targetStorage = storage === undefined ? getDefaultBrowserStorage() : storage
  if (!targetStorage) return []
  try {
    return parseDismissedPinnedEventIds(targetStorage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY))
  } catch {
    return []
  }
}

/**
 * Dismisses a pinned event locally by `eventId` (keyed strictly to the event ID).
 * Persists a deduplicated, capped JSON string array to `localStorage` and notifies subscribers.
 */
export function dismissPinnedEventId(
  eventId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): string[] {
  const normalizedId = typeof eventId === 'string' ? eventId.trim() : ''
  const useDefaultStorage = storage === undefined

  if (!normalizedId) {
    return useDefaultStorage
      ? [...getDismissedPinnedEventIdsSnapshot()]
      : readDismissedPinnedEventIds(storage)
  }

  const targetStorage = useDefaultStorage ? getDefaultBrowserStorage() : storage
  let currentIds: string[] = []

  if (useDefaultStorage && storageWriteFailed) {
    currentIds = [...memoryFallbackIds]
  } else if (targetStorage) {
    try {
      currentIds = parseDismissedPinnedEventIds(
        targetStorage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)
      )
    } catch {
      currentIds = useDefaultStorage ? [...memoryFallbackIds] : []
    }
  } else if (useDefaultStorage) {
    currentIds = [...memoryFallbackIds]
  }

  const nextIds = normalizeDismissedIdsList([...currentIds, normalizedId])
  const serialized = JSON.stringify(nextIds)

  if (targetStorage) {
    try {
      targetStorage.setItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY, serialized)
      if (useDefaultStorage) {
        storageWriteFailed = false
        cachedStorageRaw = serialized
        cachedStorageIds = Object.freeze([...nextIds])
        memoryFallbackIds = cachedStorageIds
      }
    } catch {
      if (useDefaultStorage) {
        storageWriteFailed = true
        memoryFallbackIds = Object.freeze([...nextIds])
      }
    }
  } else if (useDefaultStorage) {
    memoryFallbackIds = Object.freeze([...nextIds])
  }

  if (useDefaultStorage) {
    notifyInTabDismissalListeners()
  }

  return nextIds
}

/**
 * Checks whether an event ID has been dismissed.
 */
export function isPinnedEventDismissed(
  eventId: string,
  dismissedIds: ReadonlySet<string> | readonly string[]
): boolean {
  if (dismissedIds instanceof Set) {
    return dismissedIds.has(eventId)
  }
  return (dismissedIds as readonly string[]).includes(eventId)
}

/**
 * Stable server snapshot for `useSyncExternalStore` (always empty during SSR/hydration).
 */
export function getDismissedPinnedEventIdsServerSnapshot(): readonly string[] {
  return EMPTY_DISMISSED_IDS
}

/**
 * Referentially stable client snapshot for `useSyncExternalStore`, backed by `localStorage`
 * with graceful fallback when `localStorage` is unavailable or throws.
 */
export function getDismissedPinnedEventIdsSnapshot(): readonly string[] {
  if (storageWriteFailed) {
    return memoryFallbackIds
  }
  const storage = getDefaultBrowserStorage()
  if (!storage) {
    return typeof window === 'undefined' ? EMPTY_DISMISSED_IDS : memoryFallbackIds
  }

  try {
    const raw = storage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)
    if (raw === cachedStorageRaw) {
      return cachedStorageIds
    }
    const parsed = parseDismissedPinnedEventIds(raw)
    cachedStorageRaw = raw
    cachedStorageIds = parsed.length === 0 ? EMPTY_DISMISSED_IDS : Object.freeze(parsed)
    return cachedStorageIds
  } catch {
    return memoryFallbackIds
  }
}

let sharedStorageHandler: ((event: StorageEvent) => void) | null = null

function ensureSharedStorageListener(): void {
  if (sharedStorageHandler || typeof window === 'undefined') {
    return
  }

  sharedStorageHandler = (event: StorageEvent) => {
    if (event.key !== null && event.key !== PINNED_EVENTS_DISMISSED_STORAGE_KEY) {
      return
    }
    storageWriteFailed = false
    notifyInTabDismissalListeners()
  }

  window.addEventListener('storage', sharedStorageHandler)
}

function maybeRemoveSharedStorageListener(): void {
  if (!sharedStorageHandler || inTabDismissalListeners.size > 0 || typeof window === 'undefined') {
    return
  }
  window.removeEventListener('storage', sharedStorageHandler)
  sharedStorageHandler = null
}

/**
 * Subscribes to both in-tab dismissals and cross-tab `localStorage` updates for pinned events.
 */
export function subscribeDismissedPinnedEvents(listener: () => void): () => void {
  inTabDismissalListeners.add(listener)
  ensureSharedStorageListener()

  return () => {
    inTabDismissalListeners.delete(listener)
    maybeRemoveSharedStorageListener()
  }
}

/**
 * Resets module-level snapshot caches between unit tests.
 */
export function resetDismissedPinnedEventsCacheForTests(): void {
  cachedStorageRaw = undefined
  cachedStorageIds = EMPTY_DISMISSED_IDS
  memoryFallbackIds = EMPTY_DISMISSED_IDS
  storageWriteFailed = false
}
