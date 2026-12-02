import { describe, expect, it } from 'vitest'
import { isValidRouteId, parseValidIRacingCustomerId } from './validation'

describe('isValidRouteId', () => {
  it('accepts alphanumeric, dash, and underscore IDs up to 64 chars', () => {
    expect(isValidRouteId('user_123-abc')).toBe(true)
    expect(isValidRouteId('a'.repeat(64))).toBe(true)
  })

  it('rejects empty, oversized, traversal, query, and non-string values', () => {
    expect(isValidRouteId('')).toBe(false)
    expect(isValidRouteId('a'.repeat(65))).toBe(false)
    expect(isValidRouteId('../admin')).toBe(false)
    expect(isValidRouteId('evt-1&foo=bar')).toBe(false)
    expect(isValidRouteId('user/123')).toBe(false)
    expect(isValidRouteId('user 123')).toBe(false)
    expect(isValidRouteId(null)).toBe(false)
    expect(isValidRouteId(12345)).toBe(false)
  })
})

describe('parseValidIRacingCustomerId', () => {
  it('parses valid positive Int4 customer IDs from strings and numbers', () => {
    expect(parseValidIRacingCustomerId('1')).toBe(1)
    expect(parseValidIRacingCustomerId(' 123456 ')).toBe(123456)
    expect(parseValidIRacingCustomerId(2_147_483_647)).toBe(2_147_483_647)
    expect(parseValidIRacingCustomerId('2147483647')).toBe(2_147_483_647)
  })

  it('rejects malformed strings, zero, negatives, floats, and Int4 overflows', () => {
    expect(parseValidIRacingCustomerId('123abc')).toBeNull()
    expect(parseValidIRacingCustomerId('0')).toBeNull()
    expect(parseValidIRacingCustomerId(0)).toBeNull()
    expect(parseValidIRacingCustomerId('-42')).toBeNull()
    expect(parseValidIRacingCustomerId(-42)).toBeNull()
    expect(parseValidIRacingCustomerId(12.34)).toBeNull()
    expect(parseValidIRacingCustomerId('12.34')).toBeNull()
    expect(parseValidIRacingCustomerId('2147483648')).toBeNull()
    expect(parseValidIRacingCustomerId(2_147_483_648)).toBeNull()
    expect(parseValidIRacingCustomerId(NaN)).toBeNull()
    expect(parseValidIRacingCustomerId(Infinity)).toBeNull()
    expect(parseValidIRacingCustomerId('')).toBeNull()
    expect(parseValidIRacingCustomerId(null)).toBeNull()
  })
})
