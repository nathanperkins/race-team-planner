import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PIN_NOTE_LENGTH } from '@/lib/pinned-events'

const mockVerifyAdminSession = vi.hoisted(() => vi.fn())
const mockRevalidatePath = vi.hoisted(() => vi.fn())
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

import { pinEventAction, unpinEventAction } from './pinEventActions'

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
})
