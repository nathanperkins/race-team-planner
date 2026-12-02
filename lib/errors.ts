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
