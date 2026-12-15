import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getDismissedPinnedEventIdsSnapshot,
  PINNED_EVENTS_DISMISSED_STORAGE_KEY,
  resetDismissedPinnedEventsCacheForTests,
} from './pinned-events'
import { useDismissedPinnedEvents } from './use-dismissed-pinned-events'

describe('useDismissedPinnedEvents', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetDismissedPinnedEventsCacheForTests()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetDismissedPinnedEventsCacheForTests()
  })

  it('persists dismissals to localStorage, syncs across consumers, and keeps snapshot reference stability', () => {
    const addListenerSpy = vi.spyOn(window, 'addEventListener')
    const first = renderHook(() => useDismissedPinnedEvents())
    const second = renderHook(() => useDismissedPinnedEvents())

    // Only one shared window storage listener should be registered regardless of consumer count
    const storageListenerCalls = addListenerSpy.mock.calls.filter(([type]) => type === 'storage')
    expect(storageListenerCalls).toHaveLength(1)

    const initialSnapshot = getDismissedPinnedEventIdsSnapshot()
    expect(getDismissedPinnedEventIdsSnapshot()).toBe(initialSnapshot)
    expect(first.result.current.dismissedIds).toBe(initialSnapshot)

    first.rerender()
    expect(first.result.current.dismissedIds).toBe(initialSnapshot)
    expect(first.result.current.isDismissed('evt-1')).toBe(false)

    act(() => {
      first.result.current.dismiss('evt-1')
    })

    const afterDismissSnapshot = getDismissedPinnedEventIdsSnapshot()
    expect(getDismissedPinnedEventIdsSnapshot()).toBe(afterDismissSnapshot)
    expect(first.result.current.dismissedIds).toBe(afterDismissSnapshot)
    expect(second.result.current.dismissedIds).toBe(afterDismissSnapshot)
    expect(first.result.current.isDismissed('evt-1')).toBe(true)
    expect(second.result.current.isDismissed('evt-1')).toBe(true)
    expect(window.localStorage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)).toBe(
      JSON.stringify(['evt-1'])
    )

    first.rerender()
    expect(first.result.current.dismissedIds).toBe(afterDismissSnapshot)

    first.unmount()
    second.unmount()
  })

  it('reacts to matching and null-key storage events while ignoring unrelated storage keys', () => {
    const { result } = renderHook(() => useDismissedPinnedEvents())
    expect(result.current.isDismissed('evt-cross-tab')).toBe(false)

    // Unrelated storage key should be ignored without altering snapshot reference
    const beforeUnrelated = result.current.dismissedIds
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'unrelated-key',
          newValue: 'something',
        })
      )
    })
    expect(result.current.dismissedIds).toBe(beforeUnrelated)

    // Matching key updates dismissal state
    window.localStorage.setItem(
      PINNED_EVENTS_DISMISSED_STORAGE_KEY,
      JSON.stringify(['evt-cross-tab'])
    )
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: PINNED_EVENTS_DISMISSED_STORAGE_KEY,
          newValue: JSON.stringify(['evt-cross-tab']),
        })
      )
    })
    expect(result.current.isDismissed('evt-cross-tab')).toBe(true)

    // StorageEvent with key === null (e.g., localStorage.clear() from another tab) clears dismissals
    window.localStorage.clear()
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }))
    })
    expect(result.current.dismissedIds).toEqual([])
    expect(result.current.isDismissed('evt-cross-tab')).toBe(false)
  })

  it('handles corrupted JSON and SecurityError on localStorage.getItem gracefully', () => {
    window.localStorage.setItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY, '{corrupt-json')
    const { result, unmount } = renderHook(() => useDismissedPinnedEvents())
    expect(result.current.dismissedIds).toEqual([])
    expect(result.current.isDismissed('evt-1')).toBe(false)
    unmount()

    resetDismissedPinnedEventsCacheForTests()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError')
    })

    const secHook = renderHook(() => useDismissedPinnedEvents())
    expect(secHook.result.current.dismissedIds).toEqual([])
    expect(secHook.result.current.isDismissed('evt-1')).toBe(false)
    secHook.unmount()
  })

  it('falls back to in-memory dismissal state when localStorage.setItem throws QuotaExceededError', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    const { result } = renderHook(() => useDismissedPinnedEvents())

    act(() => {
      result.current.dismiss('evt-quota')
    })

    expect(result.current.isDismissed('evt-quota')).toBe(true)
  })
})
