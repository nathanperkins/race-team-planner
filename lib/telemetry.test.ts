import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushTelemetry, registerTelemetryFlusher } from './telemetry'

describe('lib/telemetry', () => {
  afterEach(() => {
    registerTelemetryFlusher(undefined)
    vi.useRealTimers()
  })

  it('resolves immediately when no flusher is registered', async () => {
    await expect(flushTelemetry()).resolves.toBeUndefined()
  })

  it('invokes the registered flusher', async () => {
    const flusher = vi.fn().mockResolvedValue(undefined)
    registerTelemetryFlusher(flusher)

    await flushTelemetry()

    expect(flusher).toHaveBeenCalledTimes(1)
  })

  it('swallows flusher errors without throwing', async () => {
    const flusher = vi.fn().mockRejectedValue(new Error('export failed'))
    registerTelemetryFlusher(flusher)

    await expect(flushTelemetry()).resolves.toBeUndefined()
    expect(flusher).toHaveBeenCalledTimes(1)
  })

  it('resolves within timeoutMs if flusher hangs', async () => {
    vi.useFakeTimers()
    const hangingFlusher = vi.fn(() => new Promise<void>(() => {}))
    registerTelemetryFlusher(hangingFlusher)

    let resolved = false
    const promise = flushTelemetry(500).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(499)
    expect(resolved).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await promise
    expect(resolved).toBe(true)
  })
})
