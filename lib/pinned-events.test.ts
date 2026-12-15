import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  compareActivePinnedEvents,
  dismissPinnedEventId,
  filterAndSortActivePinnedEvents,
  getDismissedPinnedEventIdsServerSnapshot,
  getDismissedPinnedEventIdsSnapshot,
  isEventPinActive,
  isPinnedEventDismissed,
  MAX_DISMISSED_PINNED_EVENTS,
  MAX_PIN_NOTE_LENGTH,
  normalizePinNote,
  parseDismissedPinnedEventIds,
  PINNED_EVENTS_DISMISSED_STORAGE_KEY,
  readDismissedPinnedEventIds,
  resetDismissedPinnedEventsCacheForTests,
  resolveMergedEventPinState,
  subscribeDismissedPinnedEvents,
  validatePinNote,
} from './pinned-events'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
  }
}

describe('lib/pinned-events', () => {
  beforeEach(() => {
    resetDismissedPinnedEventsCacheForTests()
  })

  describe('normalizePinNote & validatePinNote', () => {
    it('trims whitespace, collapses newlines/tabs to single spaces, and strips control characters', () => {
      expect(normalizePinNote('  Signups close Jan 12 — need 2 more GT3 drivers  ')).toBe(
        'Signups close Jan 12 — need 2 more GT3 drivers'
      )
      expect(normalizePinNote('Line 1\n\nLine 2\r\n  Line 3\tLine 4')).toBe(
        'Line 1 Line 2 Line 3 Line 4'
      )
      expect(normalizePinNote('Line 1  \n  Line 2')).toBe('Line 1 Line 2')
      expect(normalizePinNote('Hello\u0000\u0007World\u007f!')).toBe('HelloWorld!')
    })

    it('collapses null, undefined, empty, and whitespace-only values to null', () => {
      expect(normalizePinNote(null)).toBeNull()
      expect(normalizePinNote(undefined)).toBeNull()
      expect(normalizePinNote('')).toBeNull()
      expect(normalizePinNote('   \n\t\r  ')).toBeNull()
      expect(normalizePinNote('\u0000\u0001\u007f')).toBeNull()

      expect(validatePinNote(null)).toEqual({ valid: true, note: null })
      expect(validatePinNote(undefined)).toEqual({ valid: true, note: null })
      expect(validatePinNote('   \n\t  ')).toEqual({ valid: true, note: null })
    })

    it('clamps over-length notes in normalizePinNote while rejecting them in validatePinNote', () => {
      const exact = 'a'.repeat(MAX_PIN_NOTE_LENGTH)
      expect(normalizePinNote(`  ${exact}  `)).toBe(exact)
      expect(validatePinNote(`  ${exact}  `)).toEqual({ valid: true, note: exact })

      const tooLong = 'b'.repeat(MAX_PIN_NOTE_LENGTH + 1)
      expect(normalizePinNote(tooLong)).toBe('b'.repeat(MAX_PIN_NOTE_LENGTH))
      expect(validatePinNote(tooLong)).toEqual({
        valid: false,
        error: `Pin note must be ${MAX_PIN_NOTE_LENGTH} characters or fewer.`,
      })

      const emojiAtBoundary = `${'a'.repeat(MAX_PIN_NOTE_LENGTH - 1)}🏁extra`
      const normalizedEmoji = normalizePinNote(emojiAtBoundary)
      expect(normalizedEmoji).toBe(`${'a'.repeat(MAX_PIN_NOTE_LENGTH - 1)}🏁`)
      expect(Array.from(normalizedEmoji!)).toHaveLength(MAX_PIN_NOTE_LENGTH)
      expect(validatePinNote(`${'a'.repeat(MAX_PIN_NOTE_LENGTH - 1)}🏁`)).toEqual({
        valid: true,
        note: `${'a'.repeat(MAX_PIN_NOTE_LENGTH - 1)}🏁`,
      })
    })

    it('rejects non-string values in validatePinNote', () => {
      expect(validatePinNote(123)).toEqual({
        valid: false,
        error: 'Pin note must be a string.',
      })
      expect(validatePinNote({})).toEqual({
        valid: false,
        error: 'Pin note must be a string.',
      })
    })
  })

  describe('isEventPinActive', () => {
    const now = new Date('2026-07-15T12:00:00Z')

    it('returns true only when pinnedAt is set and endTime is strictly in the future', () => {
      expect(
        isEventPinActive(
          {
            pinnedAt: new Date('2026-07-01T00:00:00Z'),
            endTime: new Date('2026-07-15T12:00:01Z'),
          },
          now
        )
      ).toBe(true)

      expect(
        isEventPinActive(
          {
            pinnedAt: '2026-07-01T00:00:00Z',
            endTime: '2026-07-20T00:00:00Z',
          },
          now
        )
      ).toBe(true)
    })

    it('returns false when unpinned, completed, exactly at endTime, or invalid dates', () => {
      expect(
        isEventPinActive({ pinnedAt: null, endTime: new Date('2026-07-20T00:00:00Z') }, now)
      ).toBe(false)
      expect(
        isEventPinActive({ pinnedAt: undefined, endTime: new Date('2026-07-20T00:00:00Z') }, now)
      ).toBe(false)
      expect(
        isEventPinActive(
          {
            pinnedAt: new Date('2026-07-01T00:00:00Z'),
            endTime: new Date('2026-07-15T12:00:00Z'),
          },
          now
        )
      ).toBe(false)
      expect(
        isEventPinActive(
          {
            pinnedAt: new Date('2026-07-01T00:00:00Z'),
            endTime: new Date('2026-07-14T23:59:59Z'),
          },
          now
        )
      ).toBe(false)
      expect(
        isEventPinActive({ pinnedAt: 'not-a-date', endTime: '2026-07-20T00:00:00Z' }, now)
      ).toBe(false)
      expect(isEventPinActive({ pinnedAt: '2026-07-01T00:00:00Z', endTime: 'invalid' }, now)).toBe(
        false
      )
    })
  })

  describe('compareActivePinnedEvents & filterAndSortActivePinnedEvents', () => {
    it('sorts by startTime ASC, tie-breaking by pinnedAt ASC, then id ASC', () => {
      const events = [
        {
          id: 'evt-later',
          startTime: '2026-08-10T12:00:00Z',
          endTime: '2026-08-11T12:00:00Z',
          pinnedAt: '2026-07-01T00:00:00Z',
        },
        {
          id: 'evt-tie-b',
          startTime: '2026-08-01T12:00:00Z',
          endTime: '2026-08-02T12:00:00Z',
          pinnedAt: '2026-07-05T00:00:00Z',
        },
        {
          id: 'evt-tie-a',
          startTime: '2026-08-01T12:00:00Z',
          endTime: '2026-08-02T12:00:00Z',
          pinnedAt: '2026-07-05T00:00:00Z',
        },
        {
          id: 'evt-earlier-pin',
          startTime: '2026-08-01T12:00:00Z',
          endTime: '2026-08-02T12:00:00Z',
          pinnedAt: '2026-07-02T00:00:00Z',
        },
      ]

      const sorted = [...events].sort(compareActivePinnedEvents)
      expect(sorted.map((e) => e.id)).toEqual([
        'evt-earlier-pin',
        'evt-tie-a',
        'evt-tie-b',
        'evt-later',
      ])
    })

    it('filters out completed and unpinned events before sorting', () => {
      const now = new Date('2026-07-15T00:00:00Z')
      const result = filterAndSortActivePinnedEvents(
        [
          {
            id: 'evt-completed',
            startTime: '2026-07-10T00:00:00Z',
            endTime: '2026-07-11T00:00:00Z',
            pinnedAt: '2026-07-01T00:00:00Z',
          },
          {
            id: 'evt-unpinned',
            startTime: '2026-07-20T00:00:00Z',
            endTime: '2026-07-21T00:00:00Z',
            pinnedAt: null,
          },
          {
            id: 'evt-second',
            startTime: '2026-08-01T00:00:00Z',
            endTime: '2026-08-02T00:00:00Z',
            pinnedAt: '2026-07-01T00:00:00Z',
          },
          {
            id: 'evt-first',
            startTime: '2026-07-25T00:00:00Z',
            endTime: '2026-07-26T00:00:00Z',
            pinnedAt: '2026-07-10T00:00:00Z',
          },
        ],
        now
      )

      expect(result.map((e) => e.id)).toEqual(['evt-first', 'evt-second'])
    })
  })

  describe('resolveMergedEventPinState', () => {
    it('carries over source pin state and note when target is unpinned', () => {
      const sourcePinnedAt = new Date('2026-07-01T10:00:00Z')
      expect(
        resolveMergedEventPinState(
          { pinnedAt: sourcePinnedAt, pinNote: 'Need 2 GT3 drivers' },
          { pinnedAt: null, pinNote: null }
        )
      ).toEqual({
        pinnedAt: sourcePinnedAt,
        pinNote: 'Need 2 GT3 drivers',
      })
    })

    it('preserves target pin state and note when target is already pinned', () => {
      const sourcePinnedAt = new Date('2026-07-01T10:00:00Z')
      const targetPinnedAt = new Date('2026-07-05T15:00:00Z')
      expect(
        resolveMergedEventPinState(
          { pinnedAt: sourcePinnedAt, pinNote: 'Manual note' },
          { pinnedAt: targetPinnedAt, pinNote: 'Official synced note' }
        )
      ).toEqual({
        pinnedAt: targetPinnedAt,
        pinNote: 'Official synced note',
      })
    })

    it('preserves target pin even when target has a null note and source has a note', () => {
      const targetPinnedAt = new Date('2026-07-05T15:00:00Z')
      expect(
        resolveMergedEventPinState(
          { pinnedAt: new Date('2026-07-01T10:00:00Z'), pinNote: 'Manual note' },
          { pinnedAt: targetPinnedAt, pinNote: null }
        )
      ).toEqual({
        pinnedAt: targetPinnedAt,
        pinNote: null,
      })
    })

    it('returns unpinned state when neither source nor target is pinned', () => {
      expect(
        resolveMergedEventPinState(
          { pinnedAt: null, pinNote: null },
          { pinnedAt: null, pinNote: null }
        )
      ).toEqual({
        pinnedAt: null,
        pinNote: null,
      })
    })
  })

  describe('localStorage dismissal helpers (SSR & storage resilience)', () => {
    it('parses valid JSON string arrays, deduplicates, strips non-strings, and enforces cap', () => {
      expect(parseDismissedPinnedEventIds(null)).toEqual([])
      expect(parseDismissedPinnedEventIds('not-json')).toEqual([])
      expect(parseDismissedPinnedEventIds('{"evt":true}')).toEqual([])
      expect(
        parseDismissedPinnedEventIds(JSON.stringify(['evt-1', 42, '', 'evt-1', 'evt-2']))
      ).toEqual(['evt-1', 'evt-2'])

      const overCap = Array.from({ length: MAX_DISMISSED_PINNED_EVENTS + 15 }, (_, i) => `evt-${i}`)
      const parsed = parseDismissedPinnedEventIds(JSON.stringify(overCap))
      expect(parsed).toHaveLength(MAX_DISMISSED_PINNED_EVENTS)
      expect(parsed[0]).toBe('evt-15')
      expect(parsed[parsed.length - 1]).toBe(`evt-${MAX_DISMISSED_PINNED_EVENTS + 14}`)
    })

    it('reads and writes dismissals keyed strictly by eventId using provided storage', () => {
      const storage = createMemoryStorage()
      expect(readDismissedPinnedEventIds(storage)).toEqual([])

      expect(dismissPinnedEventId('evt-1', storage)).toEqual(['evt-1'])
      expect(dismissPinnedEventId('evt-2', storage)).toEqual(['evt-1', 'evt-2'])
      expect(dismissPinnedEventId('evt-1', storage)).toEqual(['evt-2', 'evt-1'])

      expect(storage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)).toBe(
        JSON.stringify(['evt-2', 'evt-1'])
      )
      expect(readDismissedPinnedEventIds(storage)).toEqual(['evt-2', 'evt-1'])
      expect(isPinnedEventDismissed('evt-1', new Set(['evt-1']))).toBe(true)
      expect(isPinnedEventDismissed('evt-3', ['evt-1', 'evt-2'])).toBe(false)
    })

    it('handles storage read/write errors and SSR safely without throwing', () => {
      const throwingStorage = {
        getItem: vi.fn(() => {
          throw new Error('SecurityError')
        }),
        setItem: vi.fn(() => {
          throw new Error('QuotaExceededError')
        }),
      }

      expect(readDismissedPinnedEventIds(throwingStorage)).toEqual([])
      expect(dismissPinnedEventId('evt-1', throwingStorage)).toEqual(['evt-1'])

      // In node environment (typeof window === 'undefined'), SSR snapshots are safely empty
      expect(getDismissedPinnedEventIdsServerSnapshot()).toEqual([])
      expect(getDismissedPinnedEventIdsSnapshot()).toEqual([])

      const listener = vi.fn()
      const unsubscribe = subscribeDismissedPinnedEvents(listener)
      dismissPinnedEventId('evt-ssr')
      expect(listener).toHaveBeenCalledTimes(1)
      unsubscribe()
    })
  })
})
