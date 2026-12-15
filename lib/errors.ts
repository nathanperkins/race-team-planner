/**
 * Explicit error class for safe, user-facing domain validation or business-rule
 * messages that are intentionally surfaced to callers in Server Actions.
 * Any other thrown error is treated as internal and redacted to a generic message.
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingError'
  }
}

/**
 * Error emitted to structured logs when scheduled iRacing cron syncs fail
 * consecutively past the configured alert threshold. Intentionally NOT a
 * UserFacingError; its distinct name and stack trace create a dedicated
 * Cloud Error Reporting group.
 */
export class ConsecutiveSyncFailureError extends Error {
  readonly consecutiveFailures: number
  readonly latestError: string

  constructor(
    consecutiveFailures: number,
    latestError: string,
    options?: { cause?: unknown; syncLabel?: string }
  ) {
    const label = options?.syncLabel ?? 'iRacing cron sync'
    super(
      `${label} failed ${consecutiveFailures} consecutive times: ${latestError}`,
      options?.cause !== undefined ? { cause: options.cause } : undefined
    )
    this.name = 'ConsecutiveSyncFailureError'
    this.consecutiveFailures = consecutiveFailures
    this.latestError = latestError
  }
}
