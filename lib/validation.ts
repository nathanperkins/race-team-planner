const MAX_POSTGRES_INT4 = 2_147_483_647
const POSITIVE_INT_STRING_PATTERN = /^\d{1,10}$/

export const ROUTE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/

/**
 * Validates that a dynamic route ID segment contains only safe identifier
 * characters (no path traversal, query separators, or whitespace).
 */
export function isValidRouteId(value: unknown): value is string {
  return typeof value === 'string' && ROUTE_ID_PATTERN.test(value)
}

/**
 * Strictly parses an iRacing Customer ID as a positive 32-bit signed integer.
 * Rejects partial numeric strings (e.g. "123abc"), negatives, zero, floats,
 * and PostgreSQL Int4 overflows.
 */
export function parseValidIRacingCustomerId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_POSTGRES_INT4) {
      return null
    }
    return raw
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!POSITIVE_INT_STRING_PATTERN.test(trimmed)) {
      return null
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_POSTGRES_INT4) {
      return null
    }
    return parsed
  }

  return null
}
