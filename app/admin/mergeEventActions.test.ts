import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockVerifyAdminSession = vi.hoisted(() => vi.fn())
const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRefreshMergedEventDiscordThreads = vi.hoisted(() => vi.fn())
const mockPrisma = vi.hoisted(() => ({
  event: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  registration: {
    count: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  race: {
    update: vi.fn(),
  },
  carClass: {
    deleteMany: vi.fn(),
  },
  team: {
    findMany: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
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

vi.mock('@/lib/services/team-notification-service', () => ({
  refreshMergedEventDiscordThreads: mockRefreshMergedEventDiscordThreads,
}))

import { getMergeTargetEvents, mergeCustomEventIntoSyncedEvent } from './mergeEventActions'

describe('mergeEventActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', name: 'Admin User', role: 'ADMIN' } },
    })
    mockRefreshMergedEventDiscordThreads.mockResolvedValue(true)
    mockPrisma.registration.count.mockResolvedValue(0)
    mockPrisma.$queryRaw.mockResolvedValue([])
    mockPrisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mockPrisma) => unknown) => callback(mockPrisma)
    )
  })

  describe('getMergeTargetEvents', () => {
    it('rejects unauthorized callers', async () => {
      mockVerifyAdminSession.mockResolvedValue({ authorized: false, status: 403 })
      const result = await getMergeTargetEvents('evt_src')
      expect(result).toEqual({ success: false, error: 'Unauthorized. Admin access required.' })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
    })

    it('rejects malformed sourceEventId', async () => {
      const result = await getMergeTargetEvents('../bad')
      expect(result).toEqual({ success: false, error: 'Invalid event ID.' })
      expect(mockPrisma.event.findUnique).not.toHaveBeenCalled()
    })

    it('rejects when source event is synced (externalId !== null)', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_synced',
        name: 'Synced Event',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        externalId: 'iracing-123',
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      })

      const result = await getMergeTargetEvents('evt_synced')
      expect(result).toEqual({
        success: false,
        error: 'Only manual custom events can be merged into synced events.',
      })
    })

    it('sorts target synced events by proximity to sourceEvent.startTime and includes registration-only car classes', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_src',
        name: 'Manual Daytona',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        externalId: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ id: 'cls-1', externalId: -1, name: 'GT3', shortName: 'GT3' }],
        races: [
          {
            id: 'src-r1',
            startTime: new Date('2026-07-11T12:00:00Z'),
            endTime: new Date('2026-07-12T12:00:00Z'),
            teamsAssigned: false,
            maxDriversPerTeam: null,
            teamAssignmentStrategy: 'BALANCED_IRATING',
            registrations: [
              {
                id: 'reg-1',
                userId: 'u-1',
                manualDriverId: null,
                teamId: null,
                carClassId: 'cls-extra',
                notes: null,
                user: { name: 'Alice' },
                manualDriver: null,
                carClass: { id: 'cls-extra', externalId: -2, name: 'LMP2', shortName: 'LMP2' },
              },
            ],
          },
        ],
      })

      mockPrisma.event.findMany.mockResolvedValue([
        {
          id: 'tgt-far',
          name: 'Far Event',
          track: 'Spa',
          trackConfig: null,
          startTime: new Date('2026-07-25T12:00:00Z'),
          endTime: new Date('2026-07-26T12:00:00Z'),
          externalId: 'sync-far',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'tcls-1', externalId: 100, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
        {
          id: 'tgt-near',
          name: 'Daytona 24',
          track: 'Daytona',
          trackConfig: 'Road Course',
          startTime: new Date('2026-07-11T13:00:00Z'),
          endTime: new Date('2026-07-12T13:00:00Z'),
          externalId: 'sync-near',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'tcls-1', externalId: 100, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
      ])

      const result = await getMergeTargetEvents('evt_src')
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.targets.map((t) => t.id)).toEqual(['tgt-near', 'tgt-far'])
        expect(result.sourceEvent.carClasses.map((c) => c.id)).toEqual(['cls-1', 'cls-extra'])
      }
    })

    it('caps past target queries at 50 most recent synced events when includePast is true', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_src',
        name: 'Manual Daytona',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        externalId: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      })
      mockPrisma.event.findMany.mockResolvedValue([])

      const result = await getMergeTargetEvents('evt_src', { includePast: true })
      expect(result.success).toBe(true)
      expect(mockPrisma.event.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: { startTime: 'desc' },
          take: 50,
        })
      )
    })

    it('limits default target synced events lookback to 7 days (1 week) when includePast is false', async () => {
      const fixedNow = new Date('2026-07-15T12:00:00.000Z')
      vi.useFakeTimers()
      vi.setSystemTime(fixedNow)

      try {
        mockPrisma.event.findUnique.mockResolvedValue({
          id: 'evt_src',
          name: 'Manual Daytona',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2026-07-11T12:00:00Z'),
          endTime: new Date('2026-07-12T12:00:00Z'),
          externalId: null,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [],
          races: [],
        })
        mockPrisma.event.findMany.mockResolvedValue([])

        const result = await getMergeTargetEvents('evt_src')
        expect(result.success).toBe(true)
        expect(mockPrisma.event.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              externalId: { not: null },
              id: { not: 'evt_src' },
              endTime: { gte: new Date('2026-07-08T12:00:00.000Z') },
            }),
          })
        )
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('mergeCustomEventIntoSyncedEvent', () => {
    const baseSourceEvent = {
      id: 'evt_src',
      name: 'Manual Daytona',
      externalId: null,
      discordTeamsThreadId: 'thread-src-event',
      discordTeamThreads: { 'src-r1': { 'team-1': 'thread-team-1' } },
      carClasses: [{ id: 'cls_src_gt3', externalId: -1, name: 'GT3', shortName: 'GT3' }],
      races: [
        {
          id: 'src-r1',
          startTime: new Date('2026-07-11T12:00:00Z'),
          endTime: new Date('2026-07-12T12:00:00Z'),
          teamsAssigned: true,
          maxDriversPerTeam: 4,
          teamAssignmentStrategy: 'BALANCED_IRATING',
          discordTeamsSnapshot: null,
          registrations: [
            {
              id: 'sreg-1',
              userId: 'u-1',
              manualDriverId: null,
              teamId: 'team-1',
              carClassId: 'cls_src_gt3',
              notes: 'Night stint',
              carClass: { id: 'cls_src_gt3', externalId: -1 },
            },
          ],
        },
      ],
    }

    const baseTargetEvent = {
      id: 'evt_tgt',
      name: 'iRacing Daytona 24',
      externalId: 'ir-daytona-24',
      discordTeamsThreadId: null,
      discordTeamThreads: null,
      carClasses: [{ id: 'cls_tgt_gt3', externalId: 100, name: 'GT3 Class', shortName: 'GT3' }],
      races: [
        {
          id: 'tgt-r1',
          startTime: new Date('2026-07-11T12:00:00Z'),
          endTime: new Date('2026-07-12T12:00:00Z'),
          teamsAssigned: false,
          maxDriversPerTeam: null,
          teamAssignmentStrategy: 'BALANCED_IRATING',
          discordTeamsSnapshot: null,
          registrations: [],
        },
      ],
    }

    it('rejects non-admin users', async () => {
      mockVerifyAdminSession.mockResolvedValue({ authorized: false, status: 403 })
      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(result).toEqual({ success: false, error: 'Unauthorized. Admin access required.' })
    })

    it('rejects self-merge when sourceEventId equals targetEventId', async () => {
      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_same',
        targetEventId: 'evt_same',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(result).toEqual({
        success: false,
        error: 'Source and target events must be different.',
      })
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    })

    it('rejects when source event is synced or target event is manual', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({ ...baseSourceEvent, externalId: 'ir-already-synced' })
        .mockResolvedValueOnce(baseTargetEvent)

      const syncedSourceResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(syncedSourceResult).toEqual({
        success: false,
        error: 'Source event must be a manual custom event.',
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce({ ...baseTargetEvent, externalId: null })

      const manualTargetResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(manualTargetResult).toEqual({
        success: false,
        error: 'Target event must be a synced iRacing event.',
      })
    })

    it('rejects target events missing races or car classes', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce({ ...baseTargetEvent, races: [] })

      const noRacesResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(noRacesResult).toEqual({
        success: false,
        error: 'Target synced event has no race timeslots.',
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce({ ...baseTargetEvent, carClasses: [] })

      const noClassesResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })
      expect(noClassesResult).toEqual({
        success: false,
        error: 'Target synced event has no car classes.',
      })
    })

    it('rejects cross-event IDOR race mapping outside target event', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'race-from-other-event' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: false,
        error: 'One or more race mappings reference a timeslot outside the selected target event.',
      })
      expect(mockPrisma.registration.update).not.toHaveBeenCalled()
    })

    it('rejects extra unvalidated raceMapping keys outside source manual event', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1', 'extra-foreign-race': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: false,
        error: 'One or more race mappings reference a timeslot outside the source manual event.',
      })
      expect(mockPrisma.registration.update).not.toHaveBeenCalled()
    })

    it('rejects cross-event IDOR carClass mapping outside target event', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'class-from-other-event' },
      })

      expect(result).toEqual({
        success: false,
        error:
          'One or more car class mappings reference a class outside the selected target event.',
      })
      expect(mockPrisma.registration.update).not.toHaveBeenCalled()
    })

    it('rejects extra unvalidated carClassMapping keys outside source manual event', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3', extra_foreign_cls: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: false,
        error: 'One or more car class mappings reference a class outside the source manual event.',
      })
      expect(mockPrisma.registration.update).not.toHaveBeenCalled()
    })

    it('aborts before deleting source event when remaining source registrations are detected', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)
      mockPrisma.registration.count.mockResolvedValueOnce(1)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: false,
        error: 'New registrations were added to the manual event during the merge. Please retry.',
      })
      expect(mockPrisma.registration.count).toHaveBeenCalledWith({
        where: { race: { eventId: 'evt_src' } },
      })
      expect(mockPrisma.event.delete).not.toHaveBeenCalled()
    })

    it('locks both Event rows in deterministic sorted ID order inside the transaction', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({ ...baseSourceEvent, id: 'evt_z_src' })
        .mockResolvedValueOnce({ ...baseTargetEvent, id: 'evt_a_tgt' })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_z_src',
        targetEventId: 'evt_a_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result.success).toBe(true)
      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1)
      const [strings, firstId, secondId] = mockPrisma.$queryRaw.mock.calls[0]
      expect(strings.join('')).toContain('FOR UPDATE')
      expect(firstId).toBe('evt_a_tgt')
      expect(secondId).toBe('evt_z_src')
    })

    it('redacts unexpected internal database errors instead of leaking raw Prisma errors', async () => {
      mockPrisma.$transaction.mockRejectedValueOnce(new Error('ECONNREFUSED postgres:5432 secret'))

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: false,
        error: 'Failed to merge event. Please try again.',
      })
    })

    it('succeeds with soft warning when post-merge Discord refresh throws, and revalidates all paths', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 1 })
      mockRefreshMergedEventDiscordThreads.mockRejectedValueOnce(new Error('Discord 503'))

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toEqual({
        success: true,
        targetEventId: 'evt_tgt',
        targetEventName: 'iRacing Daytona 24',
        movedRegistrations: 1,
        deduplicatedRegistrations: 0,
        deletedOrphanClasses: 1,
        discordRefreshed: false,
        warning: 'Event merged, but Discord threads could not be refreshed automatically.',
      })
      expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledWith('evt_tgt', 'Admin User', {
        sourceEventName: 'Manual Daytona',
        droppedThreads: [],
      })
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events/evt_src')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/events/evt_tgt')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/admin')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/roster')
    })

    it('defaults to keeping manual Discord threads on collision and passes dropped target threads to refresh helper', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
        ...baseTargetEvent,
        discordTeamsThreadId: 'thread-tgt-event',
        discordTeamThreads: { 'tgt-r1': { 'team-1': 'thread-tgt-team-1' } },
      })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result.success).toBe(true)
      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_tgt' },
        data: {
          discordTeamsThreadId: 'thread-src-event',
          discordTeamThreads: { 'tgt-r1': { 'team-1': 'thread-team-1' } },
        },
      })
      expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledWith('evt_tgt', 'Admin User', {
        sourceEventName: 'Manual Daytona',
        droppedThreads: [
          {
            kind: 'event',
            droppedThreadId: 'thread-tgt-event',
            keptThreadId: 'thread-src-event',
          },
          {
            kind: 'team',
            droppedThreadId: 'thread-tgt-team-1',
            keptThreadId: 'thread-team-1',
            raceId: 'tgt-r1',
            teamId: 'team-1',
          },
        ],
      })
    })

    it('honors explicit keptEventThreadId and keptTeamThreadIds choosing synced threads and surfaces dropped-thread warning on Discord failure', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
        ...baseTargetEvent,
        discordTeamsThreadId: 'thread-tgt-event',
        discordTeamThreads: { 'tgt-r1': { 'team-1': 'thread-tgt-team-1' } },
      })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
      mockRefreshMergedEventDiscordThreads.mockResolvedValueOnce(false)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        keptEventThreadId: 'thread-tgt-event',
        keptTeamThreadIds: { 'tgt-r1:team-1': 'thread-tgt-team-1' },
      })

      expect(result).toMatchObject({
        success: true,
        discordRefreshed: false,
        warning:
          'Event merged, but some Discord threads could not be refreshed or closed automatically.',
      })
      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_tgt' },
        data: {
          discordTeamsThreadId: 'thread-tgt-event',
          discordTeamThreads: { 'tgt-r1': { 'team-1': 'thread-tgt-team-1' } },
        },
      })
      expect(mockRefreshMergedEventDiscordThreads).toHaveBeenCalledWith('evt_tgt', 'Admin User', {
        sourceEventName: 'Manual Daytona',
        droppedThreads: [
          {
            kind: 'event',
            droppedThreadId: 'thread-src-event',
            keptThreadId: 'thread-tgt-event',
          },
          {
            kind: 'team',
            droppedThreadId: 'thread-team-1',
            keptThreadId: 'thread-tgt-team-1',
            raceId: 'tgt-r1',
            teamId: 'team-1',
          },
        ],
      })
    })

    it('rejects fabricated keptEventThreadId or keptTeamThreadIds before modifying registrations', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        keptEventThreadId: 'not-a-real-thread',
      })

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error).toMatch(/event Discord thread/i)
      }
      expect(mockPrisma.registration.update).not.toHaveBeenCalled()
    })

    it('returns discordGuildId and resolved teamNamesById from getMergeTargetEvents', async () => {
      vi.stubEnv('DISCORD_GUILD_ID', 'guild-999')
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_src',
        name: 'Manual Daytona',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-12T12:00:00Z'),
        externalId: null,
        discordTeamsThreadId: 'src-evt-th',
        discordTeamThreads: { 'src-r1': { team_red: 'th-red' } },
        carClasses: [],
        races: [],
      })
      mockPrisma.event.findMany.mockResolvedValueOnce([
        {
          id: 'evt_tgt',
          name: 'Synced Daytona',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2026-07-11T12:00:00Z'),
          endTime: new Date('2026-07-12T12:00:00Z'),
          externalId: 'ir-1',
          discordTeamsThreadId: 'tgt-evt-th',
          discordTeamThreads: { 'tgt-r1': { team_blue: 'th-blue' } },
          carClasses: [],
          races: [],
        },
      ])
      mockPrisma.team.findMany.mockResolvedValueOnce([
        { id: 'team_red', name: 'Team Red Official', alias: 'Red' },
        { id: 'team_blue', name: 'Team Blue Official', alias: null },
      ])

      const result = await getMergeTargetEvents('evt_src')
      vi.unstubAllEnvs()

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.discordGuildId).toBe('guild-999')
        expect(result.teamNamesById).toEqual({
          team_red: 'Red',
          team_blue: 'Team Blue Official',
        })
      }
    })
  })
})
