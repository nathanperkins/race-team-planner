import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  MAX_ANNOUNCEMENT_HEADLINE_LENGTH,
  MAX_ANNOUNCEMENT_MESSAGE_LENGTH,
  formatRelativeAnnouncedTime,
  neutralizeDiscordMentions,
  resolveMergedDiscordAnnouncementState,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from './event-announcement'

describe('event-announcement', () => {
  describe('validateAnnouncementHeadline', () => {
    it('defaults null, undefined, or whitespace-only headlines to DEFAULT_ANNOUNCEMENT_HEADLINE', () => {
      expect(validateAnnouncementHeadline(null)).toEqual({
        valid: true,
        headline: DEFAULT_ANNOUNCEMENT_HEADLINE,
      })
      expect(validateAnnouncementHeadline(undefined)).toEqual({
        valid: true,
        headline: DEFAULT_ANNOUNCEMENT_HEADLINE,
      })
      expect(validateAnnouncementHeadline('   \n\t  ')).toEqual({
        valid: true,
        headline: DEFAULT_ANNOUNCEMENT_HEADLINE,
      })
    })

    it('rejects non-string inputs', () => {
      expect(validateAnnouncementHeadline(123)).toEqual({
        valid: false,
        error: 'Announcement headline must be a string.',
      })
    })

    it('sanitizes control characters and collapses whitespace into single spaces', () => {
      expect(validateAnnouncementHeadline('  📣\tEnduro\r\n   Spotlight\u0007  ')).toEqual({
        valid: true,
        headline: '📣 Enduro Spotlight',
      })
    })

    it('counts Unicode code points accurately at the 80-character boundary', () => {
      const exact80 = '🏁'.repeat(MAX_ANNOUNCEMENT_HEADLINE_LENGTH)
      expect(exact80.length).toBe(160) // UTF-16 length > 80, code points === 80
      expect(validateAnnouncementHeadline(exact80)).toEqual({
        valid: true,
        headline: exact80,
      })

      const over81 = '🏁'.repeat(MAX_ANNOUNCEMENT_HEADLINE_LENGTH + 1)
      expect(validateAnnouncementHeadline(over81)).toEqual({
        valid: false,
        error: `Announcement headline must be ${MAX_ANNOUNCEMENT_HEADLINE_LENGTH} characters or fewer.`,
      })
    })
  })

  describe('validateAnnouncementMessage', () => {
    it('returns null for blank, null, or undefined messages', () => {
      expect(validateAnnouncementMessage(null)).toEqual({ valid: true, message: null })
      expect(validateAnnouncementMessage(undefined)).toEqual({ valid: true, message: null })
      expect(validateAnnouncementMessage('  \r\n\t ')).toEqual({ valid: true, message: null })
    })

    it('rejects non-string inputs', () => {
      expect(validateAnnouncementMessage({ text: 'hi' })).toEqual({
        valid: false,
        error: 'Announcement message must be a string.',
      })
    })

    it('normalizes line breaks, collapses 3+ blank lines, and strips unsafe control characters', () => {
      const input = '  Line 1  \r\n\r\n\r\nLine\t2\u0008!  \n'
      expect(validateAnnouncementMessage(input)).toEqual({
        valid: true,
        message: 'Line 1\n\nLine 2!',
      })
    })

    it('counts Unicode code points without silent truncation past 500 characters', () => {
      const exact500 = '🔥'.repeat(MAX_ANNOUNCEMENT_MESSAGE_LENGTH)
      expect(validateAnnouncementMessage(exact500)).toEqual({
        valid: true,
        message: exact500,
      })

      const over501 = '🔥'.repeat(MAX_ANNOUNCEMENT_MESSAGE_LENGTH + 1)
      expect(validateAnnouncementMessage(over501)).toEqual({
        valid: false,
        error: `Announcement message must be ${MAX_ANNOUNCEMENT_MESSAGE_LENGTH} characters or fewer.`,
      })
    })
  })

  describe('neutralizeDiscordMentions', () => {
    it('inserts zero-width spaces into @everyone, @here, user mentions, and role mentions', () => {
      const raw = 'Hey @everyone and @HERE! Ping <@12345>, <@!67890>, and <@&55555>!'
      expect(neutralizeDiscordMentions(raw)).toBe(
        'Hey @\u200beveryone and @\u200bHERE! Ping <@\u200b12345>, <@\u200b!67890>, and <@\u200b&55555>!'
      )
    })
  })

  describe('formatRelativeAnnouncedTime', () => {
    const now = new Date('2026-12-16T18:00:00.000Z')

    it('formats minutes, hours, days, and short dates cleanly', () => {
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T17:59:30.000Z'), now)).toBe(
        'just now'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T17:59:00.000Z'), now)).toBe(
        '1 minute ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T17:42:00.000Z'), now)).toBe(
        '18 minutes ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T17:00:00.000Z'), now)).toBe(
        '1 hour ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T12:00:00.000Z'), now)).toBe(
        '6 hours ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-15T18:00:00.000Z'), now)).toBe(
        '1 day ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-12-11T18:00:00.000Z'), now)).toBe(
        '5 days ago'
      )
      expect(formatRelativeAnnouncedTime(new Date('2026-11-05T12:00:00.000Z'), now)).toBe('Nov 5')
      expect(formatRelativeAnnouncedTime(new Date('2025-03-08T12:00:00.000Z'), now)).toBe(
        'Mar 8, 2025'
      )
    })

    it('falls back safely on invalid dates and clamps future clock skew', () => {
      expect(formatRelativeAnnouncedTime('not-a-date', now)).toBe('recently')
      expect(formatRelativeAnnouncedTime(new Date('2026-12-16T18:05:00.000Z'), now)).toBe(
        'just now'
      )
    })
  })

  describe('resolveMergedDiscordAnnouncementState', () => {
    const older = new Date('2026-12-10T10:00:00.000Z')
    const newer = new Date('2026-12-12T10:00:00.000Z')

    it('carries over source announcement state when target is unannounced or older', () => {
      expect(
        resolveMergedDiscordAnnouncementState(
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Alice' },
          { lastDiscordAnnouncedAt: null, lastDiscordAnnouncedBy: null }
        )
      ).toEqual({
        lastDiscordAnnouncedAt: older,
        lastDiscordAnnouncedBy: 'Alice',
      })

      expect(
        resolveMergedDiscordAnnouncementState(
          { lastDiscordAnnouncedAt: newer, lastDiscordAnnouncedBy: 'Bob' },
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Alice' }
        )
      ).toEqual({
        lastDiscordAnnouncedAt: newer,
        lastDiscordAnnouncedBy: 'Bob',
      })
    })

    it('preserves target state when target is newer, equal, or source is unannounced/invalid', () => {
      expect(
        resolveMergedDiscordAnnouncementState(
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Bob' },
          { lastDiscordAnnouncedAt: newer, lastDiscordAnnouncedBy: 'Alice' }
        )
      ).toEqual({
        lastDiscordAnnouncedAt: newer,
        lastDiscordAnnouncedBy: 'Alice',
      })

      expect(
        resolveMergedDiscordAnnouncementState(
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Bob' },
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Alice' }
        )
      ).toEqual({
        lastDiscordAnnouncedAt: older,
        lastDiscordAnnouncedBy: 'Alice',
      })

      expect(
        resolveMergedDiscordAnnouncementState(
          { lastDiscordAnnouncedAt: new Date('invalid'), lastDiscordAnnouncedBy: 'Bob' },
          { lastDiscordAnnouncedAt: older, lastDiscordAnnouncedBy: 'Alice' }
        )
      ).toEqual({
        lastDiscordAnnouncedAt: older,
        lastDiscordAnnouncedBy: 'Alice',
      })
    })
  })
})
