const TELEMETRY_FLUSHER_KEY = Symbol.for('race-team-planner.telemetryFlusher')

type TelemetryFlusher = () => Promise<void>

type GlobalWithTelemetry = typeof globalThis & {
  [TELEMETRY_FLUSHER_KEY]?: TelemetryFlusher
}

/**
 * Registers the active OpenTelemetry span flusher on globalThis so Next.js
 * route handlers share the same instance initialized in instrumentation.node.ts.
 */
export function registerTelemetryFlusher(flusher: TelemetryFlusher | undefined): void {
  const g = globalThis as GlobalWithTelemetry
  if (flusher) {
    g[TELEMETRY_FLUSHER_KEY] = flusher
  } else {
    delete g[TELEMETRY_FLUSHER_KEY]
  }
}

/**
 * Flushes buffered OpenTelemetry spans before an HTTP response completes.
 * Intended for non-interactive endpoints (such as Cloud Scheduler cron routes)
 * on Cloud Run with cpu_idle = true so traces export before CPU throttling.
 * Never throws and always resolves within timeoutMs.
 */
export async function flushTelemetry(timeoutMs = 3_000): Promise<void> {
  const flusher = (globalThis as GlobalWithTelemetry)[TELEMETRY_FLUSHER_KEY]
  if (!flusher) return

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      flusher().catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
