import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from './concurrency'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('mapWithConcurrency', () => {
  it('returns an empty array for empty inputs without invoking the callback', async () => {
    let called = false
    const result = await mapWithConcurrency([], 4, async () => {
      called = true
      return 1
    })

    expect(result).toEqual([])
    expect(called).toBe(false)
  })

  it('rejects invalid concurrency limits', async () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(mapWithConcurrency([1], invalid, async (x) => x)).rejects.toThrow(RangeError)
    }
  })

  it('enforces the max in-flight concurrency cap while running work in parallel', async () => {
    const items = Array.from({ length: 12 }, (_, i) => i)
    let inFlight = 0
    let maxInFlight = 0

    const results = await mapWithConcurrency(items, 3, async (item) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await delay(5)
      inFlight -= 1
      return item * 2
    })

    expect(maxInFlight).toBe(3)
    expect(inFlight).toBe(0)
    expect(results).toEqual(items.map((x) => x * 2))
  })

  it('preserves input ordering even when later items resolve before earlier ones', async () => {
    const items = ['slow', 'medium', 'fast']
    const delays = [25, 10, 1]

    const results = await mapWithConcurrency(items, 3, async (item, index) => {
      await delay(delays[index])
      return `${index}:${item}`
    })

    expect(results).toEqual(['0:slow', '1:medium', '2:fast'])
  })

  it('runs strictly sequentially when concurrency is 1', async () => {
    const events: string[] = []
    await mapWithConcurrency([1, 2, 3], 1, async (n) => {
      events.push(`start-${n}`)
      await delay(2)
      events.push(`end-${n}`)
      return n
    })

    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3'])
  })

  it('stops starting new items on error and waits for already-started items to settle', async () => {
    const started: number[] = []
    let slowSettled = false
    let releaseSlow!: () => void
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })

    const runPromise = mapWithConcurrency([0, 1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item)
      if (item === 0) {
        await slowGate
        slowSettled = true
        return item
      }
      if (item === 1) {
        throw new Error('boom on item 1')
      }
      return item
    })

    // Allow items 0 and 1 to start and item 1 to fail
    await delay(10)
    expect(started).toEqual([0, 1])

    // Release item 0 so mapWithConcurrency can settle and reject
    releaseSlow()
    await expect(runPromise).rejects.toThrow('boom on item 1')
    expect(slowSettled).toBe(true)
    expect(started).toEqual([0, 1])
  })

  it('allows per-item error isolation when errors are caught inside the callback', async () => {
    const results = await mapWithConcurrency([1, 2, 3, 4], 2, async (item) => {
      try {
        if (item === 2) throw new Error('bad item')
        return { ok: true, value: item }
      } catch {
        return { ok: false, value: item }
      }
    })

    expect(results).toEqual([
      { ok: true, value: 1 },
      { ok: false, value: 2 },
      { ok: true, value: 3 },
      { ok: true, value: 4 },
    ])
  })
})
