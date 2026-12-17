import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_ANNOUNCEMENT_HEADLINE_LENGTH,
  MAX_ANNOUNCEMENT_MESSAGE_LENGTH,
} from '@/lib/event-announcement'
import { MAX_PIN_NOTE_LENGTH } from '@/lib/pinned-events'

const mockVerifyAdminSession = vi.hoisted(() => vi.fn())
const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockSendEventSpotlightNotification = vi.hoisted(() => vi.fn())
const mockRefreshEventDiscussionThread = vi.hoisted(() => vi.fn())
const mockPrisma = vi.hoisted(() => ({
  event: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: mockVerifyAdminSession,
}))

vi.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}))

vi.mock('@/lib/prisma', () => ({
  default: mockPrisma,
}))

vi.mock('@/lib/discord', () => ({
  sendEventSpotlightNotification: mockSendEventSpotlightNotification,
}))

vi.mock('@/lib/services/team-notification-service', () => ({
  refreshEventDiscussionThread: mockRefreshEventDiscussionThread,
}))

import { announceEventAction, pinEventAction, unpinEventAction } from './pinEventActions'

describe('pinEventActions', () => {
  const fixedNow = new Date('2026-07-15T12:00:00.000Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(fixedNow)
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', name: 'Alice', role: 'ADMIN' } },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('pinEventAction', () => {
    it('rejects non-admin (403) and unauthenticated (401) callers without touching the database', async () => {
      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })

      const forbiddenResult = await pinEventAction('evt_upcoming', 'Need GT3 drivers')

      expect(forbiddenResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })

      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 401,
        error: 'Unauthorized',
      })

      const unauthResult = await pinEventAction('evt_upcoming', 'Need GT3 drivers')

      expect(unauthResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('rejects invalid event IDs', async () => {
      const result = await pinEventAction('../bad-id', 'Note')

      expect(result).toEqual({ success: false, error: 'Invalid event ID.' })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
    })

    it('rejects notes exceeding MAX_PIN_NOTE_LENGTH characters', async () => {
      const tooLong = 'x'.repeat(MAX_PIN_NOTE_LENGTH + 1)

      const result = await pinEventAction('evt_upcoming', tooLong)

      expect(result).toEqual({
        success: false,
        error: `Pin note must be ${MAX_PIN_NOTE_LENGTH} characters or fewer.`,
      })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
    })

    it('returns an error when the event does not exist', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce(null)

      const result = await pinEventAction('evt_missing', 'Note')

      expect(result).toEqual({ success: false, error: 'Event not found.' })
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
    })

    it('rejects pinning already-completed events', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_past',
        endTime: new Date('2026-07-15T12:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
      })

      const result = await pinEventAction('evt_past', 'Too late')

      expect(result).toEqual({ success: false, error: 'Completed events cannot be pinned.' })
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('pins an upcoming unpinned event with a normalized note and revalidates pages', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_upcoming',
        endTime: new Date('2026-07-20T12:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
      })
      mockPrisma.event.update.mockResolvedValueOnce({
        id: 'evt_upcoming',
        pinnedAt: fixedNow,
        pinNote: 'Signups close Jan 12 — need 2 more GT3 drivers',
      })

      const result = await pinEventAction(
        'evt_upcoming',
        '  Signups close Jan 12\n— need 2 more GT3 drivers  '
      )

      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_upcoming' },
        data: {
          pinnedAt: fixedNow,
          pinNote: 'Signups close Jan 12 — need 2 more GT3 drivers',
        },
        select: { id: true, pinnedAt: true, pinNote: true },
      })
      expect(result).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: 'Signups close Jan 12 — need 2 more GT3 drivers',
      })
      expect(mockRevalidatePath).toHaveBeenCalledWith('/')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events/evt_upcoming')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/admin')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
    })

    it('pins an upcoming event without a note (blank note collapses to null)', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_upcoming',
        endTime: new Date('2026-07-20T12:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
      })
      mockPrisma.event.update.mockResolvedValueOnce({
        id: 'evt_upcoming',
        pinnedAt: fixedNow,
        pinNote: null,
      })

      const result = await pinEventAction('evt_upcoming', '   \n  ')

      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_upcoming' },
        data: { pinnedAt: fixedNow, pinNote: null },
        select: { id: true, pinnedAt: true, pinNote: true },
      })
      expect(result).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: null,
      })
    })

    it('preserves existing pinnedAt when updating the note on an already-pinned upcoming event', async () => {
      const originalPinnedAt = new Date('2026-07-01T08:30:00.000Z')
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_pinned',
        endTime: new Date('2026-07-20T12:00:00.000Z'),
        pinnedAt: originalPinnedAt,
        pinNote: 'Old note',
      })
      mockPrisma.event.update.mockResolvedValueOnce({
        id: 'evt_pinned',
        pinnedAt: originalPinnedAt,
        pinNote: 'Final stint spots open',
      })

      const result = await pinEventAction('evt_pinned', 'Final stint spots open')

      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_pinned' },
        data: {
          pinnedAt: originalPinnedAt,
          pinNote: 'Final stint spots open',
        },
        select: { id: true, pinnedAt: true, pinNote: true },
      })
      expect(result).toEqual({
        success: true,
        pinnedAt: originalPinnedAt.toISOString(),
        pinNote: 'Final stint spots open',
      })
      expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
    })

    it('handles unexpected database failures gracefully without leaking internals', async () => {
      mockPrisma.event.findUnique.mockRejectedValueOnce(new Error('DB connection lost'))

      const result = await pinEventAction('evt_upcoming', 'Note')

      expect(result).toEqual({
        success: false,
        error: 'Failed to pin event. Please try again.',
      })
    })
  })

  describe('unpinEventAction', () => {
    it('rejects non-admin (403) and unauthenticated (401) callers without touching the database', async () => {
      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })

      const forbiddenResult = await unpinEventAction('evt_pinned')
      expect(forbiddenResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })

      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 401,
        error: 'Unauthorized',
      })

      const unauthResult = await unpinEventAction('evt_pinned')
      expect(unauthResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
    })

    it('rejects invalid event IDs', async () => {
      const result = await unpinEventAction('bad id!')

      expect(result).toEqual({ success: false, error: 'Invalid event ID.' })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
    })

    it('returns an error when the event does not exist', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce(null)

      const result = await unpinEventAction('evt_missing')

      expect(result).toEqual({ success: false, error: 'Event not found.' })
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
    })

    it('clears pinnedAt and pinNote and revalidates /, /events, /events/[id], /admin, and /drivers layout', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_pinned',
        endTime: new Date('2026-07-20T12:00:00.000Z'),
        pinnedAt: new Date('2026-07-01T08:30:00.000Z'),
        pinNote: 'Old note',
      })
      mockPrisma.event.update.mockResolvedValueOnce({
        id: 'evt_pinned',
        pinnedAt: null,
        pinNote: null,
      })

      const result = await unpinEventAction('evt_pinned')

      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_pinned' },
        data: { pinnedAt: null, pinNote: null },
        select: { id: true, pinnedAt: true, pinNote: true },
      })
      expect(result).toEqual({ success: true })
      expect(mockRevalidatePath).toHaveBeenCalledWith('/')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events/evt_pinned')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/admin')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
    })

    it('handles unexpected database failures gracefully', async () => {
      mockPrisma.event.findUnique.mockRejectedValueOnce(new Error('Timeout'))

      const result = await unpinEventAction('evt_pinned')

      expect(result).toEqual({
        success: false,
        error: 'Failed to unpin event. Please try again.',
      })
    })
  })

  describe('opt-in Discord Event Spotlight announcements (#554)', () => {
    it('validates headline and message limits before mutating the database or contacting Discord', async () => {
      const badHeadline = await pinEventAction('evt_upcoming', 'Pin note', {
        announceOnDiscord: true,
        headline: '📣'.repeat(81),
      })
      expect(badHeadline).toEqual({
        success: false,
        error: 'Announcement headline must be 80 characters or fewer.',
      })

      const badMessage = await pinEventAction('evt_upcoming', 'Pin note', {
        announceOnDiscord: true,
        headline: '📣 Event Spotlight',
        message: '🔥'.repeat(501),
      })
      expect(badMessage).toEqual({
        success: false,
        error: 'Announcement message must be 500 characters or fewer.',
      })

      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockSendEventSpotlightNotification).not.toHaveBeenCalled()
    })

    it('pins event, creates discussion thread when requested, sends Spotlight, and persists announcement metadata', async () => {
      const t1 = new Date('2026-08-10T14:00:00.000Z')
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_spotlight',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_spotlight',
          name: 'Unofficial Enduro 12hr',
          track: 'Spa',
          trackConfig: 'GP',
          durationMins: 720,
          tempValue: 72,
          precipChance: 15,
          sportingRuleset: 'IMSA',
          discordTeamsThreadId: null,
          customCarClasses: ['Cup'],
          carClasses: [{ name: 'GT3 Class', shortName: 'GT3', alias: 'GT3' }],
          races: [
            {
              startTime: t1,
              registrations: [
                { userId: 'u1', manualDriverId: null },
                { userId: 'u1', manualDriverId: null },
                { userId: null, manualDriverId: 'm1' },
              ],
            },
          ],
        })

      mockPrisma.event.update
        .mockResolvedValueOnce({
          id: 'evt_spotlight',
          pinnedAt: fixedNow,
          pinNote: 'Need GT3 drivers',
        })
        .mockResolvedValueOnce({ id: 'evt_spotlight' })

      mockRefreshEventDiscussionThread.mockResolvedValueOnce({
        threadId: 'thread-new-1',
        createdOrReplaced: true,
      })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })

      const result = await pinEventAction('evt_spotlight', 'Need GT3 drivers', {
        announceOnDiscord: true,
        headline: '🏁 Unofficial Special',
        message: 'Join Saturday night!',
        createDiscussionThread: true,
      })

      expect(mockRefreshEventDiscussionThread).toHaveBeenCalledWith({
        eventId: 'evt_spotlight',
        eventName: 'Unofficial Enduro 12hr',
        track: 'Spa',
        trackConfig: 'GP',
        tempValue: 72,
        precipChance: 15,
        sportingRuleset: 'IMSA',
      })
      expect(mockSendEventSpotlightNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          headline: '🏁 Unofficial Special',
          message: 'Join Saturday night!',
          eventName: 'Unofficial Enduro 12hr',
          carClasses: ['GT3', 'Cup'],
          registeredCount: 2,
          announcedByName: 'Alice',
          threadId: 'thread-new-1',
        })
      )
      expect(mockPrisma.event.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'evt_spotlight' },
        data: {
          lastDiscordAnnouncedAt: fixedNow,
          lastDiscordAnnouncedBy: 'Alice',
        },
        select: { id: true },
      })
      expect(result).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: 'Need GT3 drivers',
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: 'thread-new-1',
          threadCreated: true,
        },
      })
    })

    it('still posts Spotlight with a warning if thread creation fails and preserves pin if Spotlight send fails', async () => {
      // 1. Thread creation fails -> still sends Spotlight and persists announcement timestamp with warning
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_thread_warn',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_thread_warn',
          name: 'Custom Enduro',
          track: 'Monza',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [{ name: 'GT3 Class', shortName: 'GT3', alias: null }],
          races: [{ startTime: new Date('2026-08-10T14:00:00.000Z'), registrations: [] }],
        })
      mockPrisma.event.update
        .mockResolvedValueOnce({
          id: 'evt_thread_warn',
          pinnedAt: fixedNow,
          pinNote: null,
        })
        .mockResolvedValueOnce({ id: 'evt_thread_warn' })
      mockRefreshEventDiscussionThread.mockRejectedValueOnce(new Error('Forum locked'))
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })

      const warnRes = await pinEventAction('evt_thread_warn', null, {
        announceOnDiscord: true,
        createDiscussionThread: true,
      })

      expect(warnRes).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: null,
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: null,
          threadCreated: false,
          warning: 'Posted announcement, but failed to create the Event Discussion Thread.',
        },
      })

      // 2. Spotlight send fails -> pin stays saved without writing lastDiscordAnnouncedAt/By
      vi.clearAllMocks()
      mockVerifyAdminSession.mockResolvedValue({
        authorized: true,
        userId: 'admin-1',
        session: { user: { id: 'admin-1', name: 'Alice', role: 'ADMIN' } },
      })
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_send_fail',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_send_fail',
          name: 'Custom Enduro',
          track: 'Monza',
          trackConfig: null,
          durationMins: null,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: 'existing-thread-1',
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update.mockResolvedValueOnce({
        id: 'evt_send_fail',
        pinnedAt: fixedNow,
        pinNote: 'Saved note',
      })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({
        ok: false,
        error: 'Discord rate limit exceeded',
      })

      const failRes = await pinEventAction('evt_send_fail', 'Saved note', {
        announceOnDiscord: true,
      })

      expect(failRes).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: 'Saved note',
        announcement: {
          status: 'failed',
          error: 'Discord rate limit exceeded',
        },
      })
      expect(mockPrisma.event.update).toHaveBeenCalledTimes(1)
    })

    it('blocks concurrent duplicate Spotlight sends for the same event', async () => {
      let releaseSend!: () => void
      const sendGate = new Promise<{ ok: boolean }>((resolve) => {
        releaseSend = () => resolve({ ok: true })
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_concurrent',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_concurrent',
          name: 'Custom Enduro',
          track: 'Daytona',
          trackConfig: null,
          durationMins: null,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update
        .mockResolvedValueOnce({ id: 'evt_concurrent', pinnedAt: fixedNow, pinNote: null })
        .mockResolvedValueOnce({ id: 'evt_concurrent' })
      mockSendEventSpotlightNotification.mockReturnValueOnce(sendGate)

      const firstPromise = pinEventAction('evt_concurrent', null, { announceOnDiscord: true })
      const secondResult = await pinEventAction('evt_concurrent', null, { announceOnDiscord: true })

      expect(secondResult).toEqual({
        success: false,
        error: 'A Discord announcement is already being sent for this event.',
      })

      releaseSend()
      const firstResult = await firstPromise
      expect(firstResult.success).toBe(true)
    })

    it('reuses existing discussion thread, warns on metadata failure, releases lock after exception, and rejects completed events', async () => {
      // 1. Existing thread present + null thread fallback / metadata update failure + lock release on throw
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_existing_thread',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_existing_thread',
          name: 'Enduro',
          track: 'Spa',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: 'existing-thread-999',
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update
        .mockResolvedValueOnce({ id: 'evt_existing_thread', pinnedAt: fixedNow, pinNote: null })
        .mockRejectedValueOnce(new Error('DB write transient'))
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })

      const reusedRes = await pinEventAction('evt_existing_thread', null, {
        announceOnDiscord: true,
        createDiscussionThread: true,
      })

      expect(mockRefreshEventDiscussionThread).not.toHaveBeenCalled()
      expect(mockSendEventSpotlightNotification).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 'existing-thread-999' })
      )
      expect(reusedRes).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: null,
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: 'existing-thread-999',
          threadCreated: false,
          warning: 'Posted announcement, but failed to record announcement timestamp.',
        },
      })

      // 2. Thread helper returning null threadId + completed event rejection + lock release check
      vi.clearAllMocks()
      mockVerifyAdminSession.mockResolvedValue({
        authorized: true,
        userId: 'admin-1',
        session: { user: { id: 'admin-1', name: 'Alice', role: 'ADMIN' } },
      })
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_null_thread',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_null_thread',
          name: 'Enduro',
          track: 'Spa',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update
        .mockResolvedValueOnce({ id: 'evt_null_thread', pinnedAt: fixedNow, pinNote: null })
        .mockResolvedValueOnce({ id: 'evt_null_thread' })
      mockRefreshEventDiscussionThread.mockResolvedValueOnce({
        threadId: null,
        createdOrReplaced: false,
      })
      mockSendEventSpotlightNotification.mockRejectedValueOnce(new Error('Unexpected crash'))

      const recoveredRes = await pinEventAction('evt_null_thread', null, {
        announceOnDiscord: true,
        createDiscussionThread: true,
      })
      expect(recoveredRes).toEqual({
        success: true,
        pinnedAt: fixedNow.toISOString(),
        pinNote: null,
        announcement: {
          status: 'failed',
          error: 'Failed to send Discord announcement. Please try again.',
        },
      })

      // Retry on same event ID confirms finally released inFlightEventAnnouncements lock
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_null_thread',
        endTime: new Date('2026-07-01T00:00:00.000Z'), // already completed
        pinnedAt: null,
        pinNote: null,
      })
      const completedRes = await pinEventAction('evt_null_thread', null, {
        announceOnDiscord: true,
      })
      expect(completedRes).toEqual({
        success: false,
        error: 'Completed events cannot be pinned or announced.',
      })
    })
  })

  describe('announceEventAction (#556)', () => {
    it('rejects unauthenticated (401) and non-admin (403) callers without touching the database', async () => {
      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 401,
        error: 'Unauthorized',
      })

      const unauthRes = await announceEventAction('evt_upcoming', {
        headline: 'Enduro Spotlight',
      })
      expect(unauthRes).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })

      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })

      const forbiddenRes = await announceEventAction('evt_upcoming', {
        headline: 'Enduro Spotlight',
      })
      expect(forbiddenRes).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })

      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockSendEventSpotlightNotification).not.toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('rejects invalid event IDs, oversized headlines (>80), and oversized messages (>500)', async () => {
      const invalidIdRes = await announceEventAction('../bad-id', {
        headline: 'Valid headline',
      })
      expect(invalidIdRes).toEqual({ success: false, error: 'Invalid event ID.' })

      const longHeadlineRes = await announceEventAction('evt_upcoming', {
        headline: 'h'.repeat(MAX_ANNOUNCEMENT_HEADLINE_LENGTH + 1),
      })
      expect(longHeadlineRes.success).toBe(false)
      if (!longHeadlineRes.success) {
        expect(longHeadlineRes.error).toMatch(
          new RegExp(`${MAX_ANNOUNCEMENT_HEADLINE_LENGTH} characters`, 'i')
        )
      }

      const longMessageRes = await announceEventAction('evt_upcoming', {
        headline: 'Valid headline',
        message: 'm'.repeat(MAX_ANNOUNCEMENT_MESSAGE_LENGTH + 1),
      })
      expect(longMessageRes.success).toBe(false)
      if (!longMessageRes.success) {
        expect(longMessageRes.error).toMatch(
          new RegExp(`${MAX_ANNOUNCEMENT_MESSAGE_LENGTH} characters`, 'i')
        )
      }

      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
    })

    it('rejects missing and completed events without announcing or mutating database', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce(null)
      const missingRes = await announceEventAction('evt_missing', {
        headline: 'Spotlight',
      })
      expect(missingRes).toEqual({ success: false, error: 'Event not found.' })

      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_completed',
        endTime: new Date('2026-07-01T00:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
      })
      const completedRes = await announceEventAction('evt_completed', {
        headline: 'Spotlight',
      })
      expect(completedRes).toEqual({
        success: false,
        error: 'Completed events cannot be announced.',
      })

      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockSendEventSpotlightNotification).not.toHaveBeenCalled()
    })

    it('posts standalone Spotlight, creates discussion thread, and records announcement metadata without touching pinnedAt or pinNote', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_standalone',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_standalone',
          name: 'Community Endurance 6hr',
          track: 'Watkins Glen',
          trackConfig: 'Boot',
          durationMins: 360,
          tempValue: 74,
          precipChance: 10,
          sportingRuleset: 'IMSA',
          discordTeamsThreadId: null,
          customCarClasses: ['GT3'],
          carClasses: [],
          races: [{ startTime: new Date('2026-08-10T14:00:00.000Z'), registrations: [] }],
        })
      mockRefreshEventDiscussionThread.mockResolvedValueOnce({
        threadId: 'thread-standalone-1',
        createdOrReplaced: true,
      })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })
      mockPrisma.event.update.mockResolvedValueOnce({ id: 'evt_standalone' })

      const res = await announceEventAction('evt_standalone', {
        headline: '📣 Unofficial 6hr Special',
        message: 'Looking for GT3 drivers!',
        createDiscussionThread: true,
      })

      expect(mockRefreshEventDiscussionThread).toHaveBeenCalledWith({
        eventId: 'evt_standalone',
        eventName: 'Community Endurance 6hr',
        track: 'Watkins Glen',
        trackConfig: 'Boot',
        tempValue: 74,
        precipChance: 10,
        sportingRuleset: 'IMSA',
      })
      expect(mockSendEventSpotlightNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          eventName: 'Community Endurance 6hr',
          eventUrl: 'http://localhost:3000/events?eventId=evt_standalone',
          headline: '📣 Unofficial 6hr Special',
          message: 'Looking for GT3 drivers!',
          announcedByName: 'Alice',
          threadId: 'thread-standalone-1',
        })
      )
      expect(mockPrisma.event.update).toHaveBeenCalledTimes(1)
      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_standalone' },
        data: {
          lastDiscordAnnouncedAt: fixedNow,
          lastDiscordAnnouncedBy: 'Alice',
        },
        select: { id: true },
      })
      const updatePayload = mockPrisma.event.update.mock.calls[0]?.[0]?.data ?? {}
      expect(updatePayload).not.toHaveProperty('pinnedAt')
      expect(updatePayload).not.toHaveProperty('pinNote')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events/evt_standalone')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/admin')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
      expect(res).toEqual({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: 'thread-standalone-1',
          threadCreated: true,
        },
      })
    })

    it('warns on thread creation failure, and returns failure without revalidation when Discord send fails or throws', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_thread_warn',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_thread_warn',
          name: 'Community Enduro',
          track: 'Monza',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [{ startTime: new Date('2026-08-10T14:00:00.000Z'), registrations: [] }],
        })
      mockRefreshEventDiscussionThread.mockRejectedValueOnce(new Error('Forum locked'))
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })
      mockPrisma.event.update.mockResolvedValueOnce({ id: 'evt_thread_warn' })

      const warnRes = await announceEventAction('evt_thread_warn', {
        headline: 'Spotlight',
        createDiscussionThread: true,
      })
      expect(warnRes).toEqual({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: null,
          threadCreated: false,
          warning: 'Posted announcement, but failed to create the Event Discussion Thread.',
        },
      })

      // Delivery failure -> error returned, no announcement timestamp written, no revalidation
      vi.clearAllMocks()
      mockVerifyAdminSession.mockResolvedValue({
        authorized: true,
        userId: 'admin-1',
        session: { user: { id: 'admin-1', name: 'Alice', role: 'ADMIN' } },
      })
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_fail_send',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_fail_send',
          name: 'Community Enduro',
          track: 'Monza',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({
        ok: false,
        error: 'Discord rate limit exceeded',
      })

      const failRes = await announceEventAction('evt_fail_send', { headline: 'Spotlight' })
      expect(failRes).toEqual({
        success: false,
        error: 'Discord rate limit exceeded',
      })
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()

      // Exception during send -> generic error & releases concurrency lock
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_fail_throw',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_fail_throw',
          name: 'Community Enduro',
          track: 'Monza',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockSendEventSpotlightNotification.mockRejectedValueOnce(new Error('Network crash'))

      const throwRes = await announceEventAction('evt_fail_throw', { headline: 'Spotlight' })
      expect(throwRes).toEqual({
        success: false,
        error: 'Failed to send Discord announcement. Please try again.',
      })

      // Lock released -> subsequent call on evt_fail_throw runs normally
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_fail_throw',
        endTime: new Date('2026-07-01T00:00:00.000Z'),
        pinnedAt: null,
        pinNote: null,
      })
      const postCrashRes = await announceEventAction('evt_fail_throw', { headline: 'Spotlight' })
      expect(postCrashRes).toEqual({
        success: false,
        error: 'Completed events cannot be announced.',
      })
    })

    it('shares per-event concurrency lock with pinEventAction Spotlight sends in both directions', async () => {
      // 1. pinEventAction in flight blocks concurrent announceEventAction
      let markPinSendStarted!: () => void
      const pinSendStarted = new Promise<void>((resolve) => {
        markPinSendStarted = resolve
      })
      let releasePinSend!: () => void
      const pinGate = new Promise<{ ok: boolean }>((resolve) => {
        releasePinSend = () => resolve({ ok: true })
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_shared_lock_1',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_shared_lock_1',
          name: 'Enduro',
          track: 'Spa',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update
        .mockResolvedValueOnce({ id: 'evt_shared_lock_1', pinnedAt: fixedNow, pinNote: null })
        .mockResolvedValueOnce({ id: 'evt_shared_lock_1' })
      mockSendEventSpotlightNotification.mockImplementationOnce(async () => {
        markPinSendStarted()
        return pinGate
      })

      const pinPromise = pinEventAction('evt_shared_lock_1', null, { announceOnDiscord: true })
      try {
        await pinSendStarted
        const concurrentAnnounce = await announceEventAction('evt_shared_lock_1', {
          headline: 'Spotlight',
        })
        expect(concurrentAnnounce).toEqual({
          success: false,
          error: 'A Discord announcement is already being sent for this event.',
        })
      } finally {
        releasePinSend()
      }
      expect((await pinPromise).success).toBe(true)

      // 2. announceEventAction in flight blocks concurrent pinEventAction with announceOnDiscord
      let markStandaloneStarted!: () => void
      const standaloneStarted = new Promise<void>((resolve) => {
        markStandaloneStarted = resolve
      })
      let releaseStandaloneSend!: () => void
      const standaloneGate = new Promise<{ ok: boolean }>((resolve) => {
        releaseStandaloneSend = () => resolve({ ok: true })
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_shared_lock_2',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: null,
          pinNote: null,
        })
        .mockResolvedValueOnce({
          id: 'evt_shared_lock_2',
          name: 'Enduro',
          track: 'Spa',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: null,
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockPrisma.event.update.mockResolvedValueOnce({ id: 'evt_shared_lock_2' })
      mockSendEventSpotlightNotification.mockImplementationOnce(async () => {
        markStandaloneStarted()
        return standaloneGate
      })

      const announcePromise = announceEventAction('evt_shared_lock_2', {
        headline: 'Spotlight',
      })
      try {
        await standaloneStarted
        const concurrentPin = await pinEventAction('evt_shared_lock_2', null, {
          announceOnDiscord: true,
        })
        expect(concurrentPin).toEqual({
          success: false,
          error: 'A Discord announcement is already being sent for this event.',
        })
      } finally {
        releaseStandaloneSend()
      }
      expect((await announcePromise).success).toBe(true)
    })

    it('rejects exact endTime boundary, preserves existing pinned state, applies default options, and releases lock after failure', async () => {
      // 1. Exact endTime === fixedNow boundary rejects
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_exact_boundary',
        endTime: fixedNow,
        pinnedAt: null,
        pinNote: null,
      })
      const boundaryRes = await announceEventAction('evt_exact_boundary')
      expect(boundaryRes).toEqual({
        success: false,
        error: 'Completed events cannot be announced.',
      })

      // 2. Already-pinned event with omitted options falls back to default headline/null message and leaves pin untouched
      const priorPinnedAt = new Date('2026-07-10T08:00:00.000Z')
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_already_pinned',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: priorPinnedAt,
          pinNote: 'Need 1 LMP2 driver',
        })
        .mockResolvedValueOnce({
          id: 'evt_already_pinned',
          name: 'Enduro Already Pinned',
          track: 'Le Mans',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: 'existing-thread-1',
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: false, error: 'HTTP 502' })

      const firstFail = await announceEventAction('evt_already_pinned')
      expect(firstFail).toEqual({ success: false, error: 'HTTP 502' })
      expect(mockSendEventSpotlightNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          headline: '📣 Event Spotlight',
          message: null,
          threadId: 'existing-thread-1',
        })
      )
      expect(mockPrisma.event.update).not.toHaveBeenCalled()

      // 3. Subsequent retry confirms lock released after { ok: false } and only announcement metadata updates
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_already_pinned',
          endTime: new Date('2026-08-11T14:00:00.000Z'),
          pinnedAt: priorPinnedAt,
          pinNote: 'Need 1 LMP2 driver',
        })
        .mockResolvedValueOnce({
          id: 'evt_already_pinned',
          name: 'Enduro Already Pinned',
          track: 'Le Mans',
          trackConfig: null,
          durationMins: 360,
          tempValue: null,
          precipChance: null,
          sportingRuleset: null,
          discordTeamsThreadId: 'existing-thread-1',
          customCarClasses: [],
          carClasses: [],
          races: [],
        })
      mockSendEventSpotlightNotification.mockResolvedValueOnce({ ok: true })
      mockPrisma.event.update.mockResolvedValueOnce({ id: 'evt_already_pinned' })

      const retryRes = await announceEventAction('evt_already_pinned')
      expect(retryRes).toEqual({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: fixedNow.toISOString(),
          announcedBy: 'Alice',
          threadId: 'existing-thread-1',
          threadCreated: false,
        },
      })
      const updateData = mockPrisma.event.update.mock.calls[0]?.[0]?.data ?? {}
      expect(updateData).not.toHaveProperty('pinnedAt')
      expect(updateData).not.toHaveProperty('pinNote')
    })
  })
})
