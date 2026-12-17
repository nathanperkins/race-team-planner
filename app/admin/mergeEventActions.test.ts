import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'

const mockVerifyAdminSession = vi.hoisted(() => vi.fn())
const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRefreshMergedEventDiscordThreads = vi.hoisted(() => vi.fn())
const mockRunRaceResultsSync = vi.hoisted(() => vi.fn())
const mockFeatures = vi.hoisted(() => ({
  iracingSync: true,
}))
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
  raceTeam: {
    upsert: vi.fn(),
  },
  raceResult: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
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

vi.mock('@/lib/config', () => ({
  get features() {
    return mockFeatures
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

vi.mock('@/lib/services/team-notification-service', () => ({
  refreshMergedEventDiscordThreads: mockRefreshMergedEventDiscordThreads,
}))

vi.mock('@/lib/services/results-sync-service', () => ({
  runRaceResultsSync: mockRunRaceResultsSync,
}))

import {
  getMergeTargetEvents,
  getSyncedEventsForDuplicateMerge,
  mergeCustomEventIntoSyncedEvent,
} from './mergeEventActions'

describe('mergeEventActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFeatures.iracingSync = true
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', name: 'Admin User', role: 'ADMIN' } },
    })
    mockRefreshMergedEventDiscordThreads.mockResolvedValue(true)
    mockRunRaceResultsSync.mockResolvedValue({
      success: true,
      skipped: true,
      dryRun: false,
      racesChecked: 0,
      racesCompleted: 0,
      racesExhausted: 0,
      subsessionsFetched: 0,
      resultsMatched: 0,
      resultsCreated: 0,
      resultsUpdated: 0,
      errorsCount: 0,
      durationMs: 5,
      matches: [],
    })
    mockPrisma.registration.count.mockResolvedValue(0)
    mockPrisma.raceResult.findMany.mockResolvedValue([])
    mockPrisma.raceResult.updateMany.mockResolvedValue({ count: 0 })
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

    it('sorts target synced events by proximity to sourceEvent.startTime (then startTime, then name) and includes registration-only car classes', async () => {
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
          id: 'tgt-tie-after',
          name: 'After Tie',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2026-07-11T14:00:00Z'),
          endTime: new Date('2026-07-12T14:00:00Z'),
          externalId: 'sync-tie-after',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'tcls-1', externalId: 100, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
        {
          id: 'tgt-tie-before-b',
          name: 'Bravo Tie',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2026-07-11T10:00:00Z'),
          endTime: new Date('2026-07-12T10:00:00Z'),
          externalId: 'sync-tie-b',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'tcls-1', externalId: 100, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
        {
          id: 'tgt-tie-before-a',
          name: 'Alpha Tie',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2026-07-11T10:00:00Z'),
          endTime: new Date('2026-07-12T10:00:00Z'),
          externalId: 'sync-tie-a',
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
        expect(result.targets.map((t) => t.id)).toEqual([
          'tgt-near',
          'tgt-tie-before-a',
          'tgt-tie-before-b',
          'tgt-tie-after',
          'tgt-far',
        ])
        expect(result.sourceEvent.carClasses.map((c) => c.id)).toEqual(['cls-1', 'cls-extra'])
      }
    })

    it('removes the date cutoff, caps at 500, and sorts >50 older events by proximity when showAll is true', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_src',
        name: 'Historical Manual Event',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2025-01-18T12:00:00Z'),
        endTime: new Date('2025-01-19T12:00:00Z'),
        externalId: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      })

      // 55 synced events returned newest-first, with the oldest one matching the 2025 source date
      const newerEvents = Array.from({ length: 54 }, (_, idx) => ({
        id: `tgt-newer-${idx}`,
        name: `Newer Event ${idx}`,
        track: 'Spa',
        trackConfig: null,
        startTime: new Date(Date.UTC(2026, 11, 1) - idx * 86_400_000),
        endTime: new Date(Date.UTC(2026, 11, 2) - idx * 86_400_000),
        externalId: `sync-newer-${idx}`,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      }))
      const oldestMatch = {
        id: 'tgt-2025-match',
        name: 'Daytona 2025',
        track: 'Daytona',
        trackConfig: null,
        startTime: new Date('2025-01-18T13:00:00Z'),
        endTime: new Date('2025-01-19T13:00:00Z'),
        externalId: 'sync-2025',
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      }
      mockPrisma.event.findMany.mockResolvedValue([...newerEvents, oldestMatch])

      const result = await getMergeTargetEvents('evt_src', { showAll: true })
      expect(result.success).toBe(true)
      expect(mockPrisma.event.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            externalId: { not: null },
            id: { not: 'evt_src' },
          },
          orderBy: { startTime: 'desc' },
          take: 500,
        })
      )
      if (result.success) {
        expect(result.targets).toHaveLength(55)
        expect(result.targets[0].id).toBe('tgt-2025-match')
      }
    })

    it('preserves backwards compatibility with includePast while letting explicit showAll take precedence', async () => {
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

      // Legacy { includePast: true } behaves like showAll: true
      const legacyResult = await getMergeTargetEvents('evt_src', { includePast: true })
      expect(legacyResult.success).toBe(true)
      expect(mockPrisma.event.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            externalId: { not: null },
            id: { not: 'evt_src' },
          },
          orderBy: { startTime: 'desc' },
          take: 500,
        })
      )

      // Explicit { showAll: false, includePast: true } honors showAll: false
      const overrideResult = await getMergeTargetEvents('evt_src', {
        showAll: false,
        includePast: true,
      })
      expect(overrideResult.success).toBe(true)
      expect(mockPrisma.event.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            externalId: { not: null },
            id: { not: 'evt_src' },
            startTime: { lte: new Date('2026-07-15T12:00:00.000Z') },
            endTime: { gte: new Date('2026-07-08T12:00:00.000Z') },
          },
        })
      )
    })

    it('filters default target synced events to ±3 days around sourceEvent [startTime, endTime] regardless of current time', async () => {
      const fixedNow = new Date('2026-12-08T12:00:00.000Z')
      vi.useFakeTimers()
      vi.setSystemTime(fixedNow)

      try {
        mockPrisma.event.findUnique.mockResolvedValue({
          id: 'evt_src',
          name: 'Manual Historical Daytona',
          track: 'Daytona',
          trackConfig: null,
          startTime: new Date('2025-07-11T12:00:00Z'),
          endTime: new Date('2025-07-12T12:00:00Z'),
          externalId: null,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [],
          races: [],
        })
        mockPrisma.event.findMany.mockResolvedValue([])

        const result = await getMergeTargetEvents('evt_src')
        expect(result.success).toBe(true)
        const queryArgs = mockPrisma.event.findMany.mock.calls[0][0]
        expect(queryArgs.where).toEqual({
          externalId: { not: null },
          id: { not: 'evt_src' },
          startTime: { lte: new Date('2025-07-15T12:00:00.000Z') },
          endTime: { gte: new Date('2025-07-08T12:00:00.000Z') },
        })
        expect(queryArgs.take).toBe(500)
      } finally {
        vi.useRealTimers()
      }
    })

    it('guards against inverted source event dates when computing the ±3 day window', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_inverted',
        name: 'Inverted Dates Manual Event',
        track: 'Sebring',
        trackConfig: null,
        startTime: new Date('2026-07-11T12:00:00Z'),
        endTime: new Date('2026-07-01T12:00:00Z'),
        externalId: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      })
      mockPrisma.event.findMany.mockResolvedValue([])

      const result = await getMergeTargetEvents('evt_inverted')
      expect(result.success).toBe(true)
      expect(mockPrisma.event.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            externalId: { not: null },
            id: { not: 'evt_inverted' },
            startTime: { lte: new Date('2026-07-14T12:00:00.000Z') },
            endTime: { gte: new Date('2026-07-08T12:00:00.000Z') },
          },
        })
      )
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
      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2)
      const [strings, firstId, secondId] = mockPrisma.$queryRaw.mock.calls[0]
      expect(strings.join('')).toContain('FOR UPDATE')
      expect(firstId).toBe('evt_a_tgt')
      expect(secondId).toBe('evt_z_src')
      const [raceStrings, lockedSourceEventId] = mockPrisma.$queryRaw.mock.calls[1]
      expect(raceStrings.join('')).toContain('FROM "Race"')
      expect(raceStrings.join('')).toContain('FOR UPDATE')
      expect(lockedSourceEventId).toBe('evt_z_src')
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
        sportingRulesetChange: {
          status: 'both-unknown',
          sourceRuleset: null,
          targetRuleset: null,
          effectiveRuleset: null,
          shouldUpdateTarget: false,
          sourceLabel: 'Unknown',
          targetLabel: 'Unknown',
          effectiveLabel: 'Unknown',
          summary: 'Unknown on both events (stays Unknown)',
        },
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

    it('carries over source Event.discordMainMessageId when keeping the source event thread (#435)', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordMainMessageId: 'msg-src-event',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: 'thread-tgt-event',
          discordMainMessageId: 'msg-tgt-event',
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
          discordMainMessageId: 'msg-src-event',
          discordTeamThreads: { 'tgt-r1': { 'team-1': 'thread-team-1' } },
        },
      })
    })

    it('clears stale target Event.discordMainMessageId when switching to source thread with null message ID, carries over when sharing same thread ID, and reconciles RaceTeam.discordMainMessageId (#435)', async () => {
      // 1. Target has stale msg-tgt-event, source thread has discordMainMessageId: null -> cleared to null.
      //    RaceTeam team-1 keeps source thread-team-1 (carrying msg-src-team-1);
      //    RaceTeam team-2 switches from target thread (msg-tgt-team-2) to source thread with null message ID -> reset to null.
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordMainMessageId: null,
          discordTeamThreads: {
            'src-r1': { 'team-1': 'thread-team-1', 'team-2': 'thread-src-team-2' },
          },
          races: [
            {
              ...baseSourceEvent.races[0],
              raceTeams: [
                {
                  id: 'rt-src-1',
                  teamId: 'team-1',
                  carClassId: 'cls_src_gt3',
                  discordThreadId: 'thread-team-1',
                  discordMainMessageId: 'msg-src-team-1',
                  iracePlanUrl: null,
                  carClass: { id: 'cls_src_gt3', externalId: -1 },
                },
                {
                  id: 'rt-src-2',
                  teamId: 'team-2',
                  carClassId: 'cls_src_gt3',
                  discordThreadId: 'thread-src-team-2',
                  discordMainMessageId: null,
                  iracePlanUrl: null,
                  carClass: { id: 'cls_src_gt3', externalId: -1 },
                },
              ],
            },
          ],
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: 'thread-tgt-event',
          discordMainMessageId: 'msg-tgt-event',
          discordTeamThreads: {
            'tgt-r1': { 'team-2': 'thread-tgt-team-2' },
          },
          races: [
            {
              ...baseTargetEvent.races[0],
              raceTeams: [
                {
                  id: 'rt-tgt-2',
                  teamId: 'team-2',
                  carClassId: 'cls_tgt_gt3',
                  discordThreadId: 'thread-tgt-team-2',
                  discordMainMessageId: 'msg-tgt-team-2',
                  iracePlanUrl: null,
                },
              ],
            },
          ],
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const res1 = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(res1.success).toBe(true)
      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_tgt' },
        data: {
          discordTeamsThreadId: 'thread-src-event',
          discordMainMessageId: null,
          discordTeamThreads: {
            'tgt-r1': { 'team-1': 'thread-team-1', 'team-2': 'thread-src-team-2' },
          },
        },
      })
      expect(mockPrisma.raceTeam.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { raceId_teamId: { raceId: 'tgt-r1', teamId: 'team-1' } },
          create: expect.objectContaining({
            discordThreadId: 'thread-team-1',
            discordMainMessageId: 'msg-src-team-1',
          }),
          update: expect.objectContaining({
            discordThreadId: 'thread-team-1',
            discordMainMessageId: 'msg-src-team-1',
          }),
        })
      )
      expect(mockPrisma.raceTeam.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { raceId_teamId: { raceId: 'tgt-r1', teamId: 'team-2' } },
          update: expect.objectContaining({
            discordThreadId: 'thread-src-team-2',
            discordMainMessageId: null,
          }),
        })
      )

      // 2. When source and target share the same discordTeamsThreadId and target has null message ID,
      //    source's non-null discordMainMessageId is carried over.
      vi.clearAllMocks()
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: 'shared-event-thread',
          discordMainMessageId: 'shared-event-msg',
          discordTeamThreads: null,
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: 'shared-event-thread',
          discordMainMessageId: null,
          discordTeamThreads: null,
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const res2 = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(res2.success).toBe(true)
      expect(mockPrisma.event.update).toHaveBeenCalledWith({
        where: { id: 'evt_tgt' },
        data: {
          discordTeamsThreadId: 'shared-event-thread',
          discordMainMessageId: 'shared-event-msg',
        },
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

    it('re-parents RaceResult rows onto target event and mapped target race before deleting source event (#405)', async () => {
      mockPrisma.event.findUnique
        .mockResolvedValueOnce(baseSourceEvent)
        .mockResolvedValueOnce(baseTargetEvent)
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
      mockPrisma.raceResult.findMany.mockResolvedValueOnce([
        { id: 'rr-mapped-1', raceId: 'src-r1' },
        { id: 'rr-event-only', raceId: null },
        { id: 'rr-unmapped-race', raceId: 'unknown-race' },
      ])
      mockPrisma.raceResult.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 2 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toMatchObject({
        success: true,
        reparentedResults: 3,
      })

      expect(mockPrisma.raceResult.findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ eventId: 'evt_src' }, { raceId: { in: ['src-r1'] } }],
        },
        select: {
          id: true,
          raceId: true,
        },
      })
      expect(mockPrisma.raceResult.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['rr-mapped-1'] } },
        data: { eventId: 'evt_tgt', raceId: 'tgt-r1' },
      })
      expect(mockPrisma.raceResult.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['rr-event-only', 'rr-unmapped-race'] } },
        data: { eventId: 'evt_tgt', raceId: null },
      })

      // Ensure re-parenting happened BEFORE sourceEvent was deleted
      const lastUpdateOrder = Math.max(...mockPrisma.raceResult.updateMany.mock.invocationCallOrder)
      const deleteOrder = mockPrisma.event.delete.mock.invocationCallOrder[0]
      expect(lastUpdateOrder).toBeLessThan(deleteOrder)

      expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
    })

    it('triggers best-effort BACKFILL runRaceResultsSync for past synced target events and revalidates results pages (#405)', async () => {
      const fixedNow = new Date('2026-07-15T12:00:00.000Z')
      vi.useFakeTimers()
      vi.setSystemTime(fixedNow)

      try {
        mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
          ...baseTargetEvent,
          seriesId: 444,
          races: [
            {
              ...baseTargetEvent.races[0],
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-12T12:00:00Z'),
            },
          ],
        })
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
        mockRunRaceResultsSync.mockResolvedValueOnce({
          success: true,
          skipped: false,
          dryRun: false,
          racesChecked: 1,
          racesCompleted: 1,
          racesExhausted: 0,
          subsessionsFetched: 2,
          resultsMatched: 2,
          resultsCreated: 2,
          resultsUpdated: 0,
          errorsCount: 0,
          durationMs: 120,
          matches: [],
        })

        const result = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })

        expect(result).toMatchObject({
          success: true,
          resultsMatched: 2,
        })
        expect(mockRunRaceResultsSync).toHaveBeenCalledTimes(1)
        expect(mockRunRaceResultsSync).toHaveBeenCalledWith({
          eventId: 'evt_tgt',
          source: RaceResultSource.BACKFILL,
          lookbackHours: null,
          includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED],
          skipRevalidate: true,
        })
        expect(mockRevalidatePath).toHaveBeenCalledWith('/hall-of-fame')
        expect(mockRevalidatePath).toHaveBeenCalledWith('/trophy-room')
      } finally {
        vi.useRealTimers()
      }
    })

    it('skips post-merge results sync when target races are upcoming, seriesId is null, or features.iracingSync is disabled (#405)', async () => {
      const fixedNow = new Date('2026-07-10T12:00:00.000Z')
      vi.useFakeTimers()
      vi.setSystemTime(fixedNow)

      try {
        // 1. Upcoming target race (endTime > now) with seriesId present
        mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
          ...baseTargetEvent,
          seriesId: 444,
          races: [
            {
              ...baseTargetEvent.races[0],
              startTime: new Date('2026-07-11T12:00:00Z'),
              endTime: new Date('2026-07-12T12:00:00Z'),
            },
          ],
        })
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

        const upcomingResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(upcomingResult.success).toBe(true)
        expect(mockRunRaceResultsSync).not.toHaveBeenCalled()

        // 2. Past race but seriesId is null
        vi.setSystemTime(new Date('2026-07-15T12:00:00.000Z'))
        mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
          ...baseTargetEvent,
          seriesId: null,
        })
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

        const noSeriesResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(noSeriesResult.success).toBe(true)
        expect(mockRunRaceResultsSync).not.toHaveBeenCalled()

        // 3. Past race with seriesId present, but features.iracingSync disabled
        mockFeatures.iracingSync = false
        mockPrisma.event.findUnique.mockResolvedValueOnce(baseSourceEvent).mockResolvedValueOnce({
          ...baseTargetEvent,
          seriesId: 444,
        })
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

        const disabledResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(disabledResult.success).toBe(true)
        expect(mockRunRaceResultsSync).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('succeeds with non-blocking warning when post-merge runRaceResultsSync returns failure, partial errors, or throws (#405)', async () => {
      const fixedNow = new Date('2026-07-15T12:00:00.000Z')
      vi.useFakeTimers()
      vi.setSystemTime(fixedNow)

      try {
        const pastSyncedTarget = {
          ...baseTargetEvent,
          seriesId: 444,
        }

        // Case 1: runRaceResultsSync returns { success: false }
        mockPrisma.event.findUnique
          .mockResolvedValueOnce(baseSourceEvent)
          .mockResolvedValueOnce(pastSyncedTarget)
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
        mockRunRaceResultsSync.mockResolvedValueOnce({
          success: false,
          error: 'iRacing auth failed',
        })

        const failureResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(failureResult).toMatchObject({
          success: true,
          warning: 'Event merged, but iRacing race results could not be synced automatically.',
        })

        // Case 2: runRaceResultsSync throws AND Discord refresh also fails
        mockPrisma.event.findUnique
          .mockResolvedValueOnce(baseSourceEvent)
          .mockResolvedValueOnce(pastSyncedTarget)
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
        mockRefreshMergedEventDiscordThreads.mockResolvedValueOnce(false)
        mockRunRaceResultsSync.mockRejectedValueOnce(new Error('iRacing 503'))

        const throwResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(throwResult).toMatchObject({
          success: true,
          discordRefreshed: false,
          warning:
            'Event merged, but Discord threads could not be refreshed automatically. iRacing race results could not be synced automatically.',
        })

        // Case 3: runRaceResultsSync succeeds partially with errorsCount > 0
        mockPrisma.event.findUnique
          .mockResolvedValueOnce(baseSourceEvent)
          .mockResolvedValueOnce(pastSyncedTarget)
        mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })
        mockRunRaceResultsSync.mockResolvedValueOnce({
          success: true,
          skipped: false,
          dryRun: false,
          racesChecked: 1,
          racesCompleted: 0,
          racesExhausted: 0,
          subsessionsFetched: 1,
          resultsMatched: 1,
          resultsCreated: 1,
          resultsUpdated: 0,
          errorsCount: 1,
          durationMs: 90,
          matches: [],
        })

        const partialResult = await mergeCustomEventIntoSyncedEvent({
          sourceEventId: 'evt_src',
          targetEventId: 'evt_tgt',
          raceMapping: { 'src-r1': 'tgt-r1' },
          carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
        })
        expect(partialResult).toMatchObject({
          success: true,
          resultsMatched: 1,
          warning: 'Event merged, but some iRacing race results could not be synced automatically.',
        })
      } finally {
        vi.useRealTimers()
      }
    })

    it('carries over manual sportingRuleset when target is null and preserves target sportingRuleset when known', async () => {
      // Case 1: Target sportingRuleset is null, manual has IMSA -> carries over onto target
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: 'IMSA',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: null,
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const addedResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(addedResult).toMatchObject({
        success: true,
        sportingRulesetChange: expect.objectContaining({
          status: 'added',
          sourceRuleset: 'IMSA',
          targetRuleset: null,
          effectiveRuleset: 'IMSA',
          shouldUpdateTarget: true,
        }),
      })
      expect(mockPrisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'evt_tgt' },
          data: expect.objectContaining({ sportingRuleset: 'IMSA' }),
        })
      )

      // Case 2: Target sportingRuleset is NEC, manual has IMSA + Discord thread -> synced NEC takes precedence and event.update never clobbers sportingRuleset
      vi.mocked(mockPrisma.event.update).mockClear()
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: 'thread-src-event',
          discordTeamThreads: null,
          sportingRuleset: 'IMSA',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: 'NEC',
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const changedResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(changedResult).toMatchObject({
        success: true,
        sportingRulesetChange: expect.objectContaining({
          status: 'changed',
          sourceRuleset: 'IMSA',
          targetRuleset: 'NEC',
          effectiveRuleset: 'NEC',
          shouldUpdateTarget: false,
        }),
      })
      expect(mockPrisma.event.update).toHaveBeenCalledTimes(1)
      const updateCallArg = vi.mocked(mockPrisma.event.update).mock.calls[0][0] as {
        data: Record<string, unknown>
      }
      expect(updateCallArg.data).not.toHaveProperty('sportingRuleset')
    })

    it('carries over source pin state and note onto an unpinned synced target without triggering Discord notifications (#521)', async () => {
      const sourcePinnedAt = new Date('2026-07-01T10:00:00Z')
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          pinnedAt: sourcePinnedAt,
          pinNote: 'Need 2 more GT3 drivers',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          pinnedAt: null,
          pinNote: null,
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toMatchObject({ success: true })
      expect(mockPrisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'evt_tgt' },
          data: expect.objectContaining({
            pinnedAt: sourcePinnedAt,
            pinNote: 'Need 2 more GT3 drivers',
          }),
        })
      )
      expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()
      expect(mockRevalidatePath).toHaveBeenCalledWith('/')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
    })

    it('preserves an already-pinned synced target event pin state and note during merge without triggering Discord notifications (#521)', async () => {
      const sourcePinnedAt = new Date('2026-07-01T10:00:00Z')
      const targetPinnedAt = new Date('2026-07-05T15:00:00Z')
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          pinnedAt: sourcePinnedAt,
          pinNote: 'Manual event note',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          pinnedAt: targetPinnedAt,
          pinNote: 'Official synced target note',
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toMatchObject({ success: true })
      expect(mockPrisma.event.update).not.toHaveBeenCalled()
      expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()
    })

    it('omits pinnedAt and pinNote from event.update when an already-pinned target updates for another field (#521)', async () => {
      const sourcePinnedAt = new Date('2026-07-01T10:00:00Z')
      const targetPinnedAt = new Date('2026-07-05T15:00:00Z')
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: 'IMSA',
          pinnedAt: sourcePinnedAt,
          pinNote: 'Manual event note',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: null,
          pinnedAt: targetPinnedAt,
          pinNote: 'Official synced target note',
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(result).toMatchObject({ success: true })
      expect(mockPrisma.event.update).toHaveBeenCalledTimes(1)
      const updateCallArg = vi.mocked(mockPrisma.event.update).mock.calls[0][0] as {
        data: Record<string, unknown>
      }
      expect(updateCallArg.data).toMatchObject({ sportingRuleset: 'IMSA' })
      expect(updateCallArg.data).not.toHaveProperty('pinnedAt')
      expect(updateCallArg.data).not.toHaveProperty('pinNote')
      expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()
    })

    it('carries over newer manual Discord Spotlight metadata to target and omits keys when target is already newer (#554)', async () => {
      const olderAnnounced = new Date('2026-07-02T10:00:00.000Z')
      const newerAnnounced = new Date('2026-07-08T18:00:00.000Z')

      // 1. Source is announced, target is unannounced -> carries over without triggering Discord calls
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          lastDiscordAnnouncedAt: newerAnnounced,
          lastDiscordAnnouncedBy: 'Alice',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          lastDiscordAnnouncedAt: null,
          lastDiscordAnnouncedBy: null,
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const carryResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(carryResult).toMatchObject({ success: true })
      expect(mockPrisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'evt_tgt' },
          data: expect.objectContaining({
            lastDiscordAnnouncedAt: newerAnnounced,
            lastDiscordAnnouncedBy: 'Alice',
          }),
        })
      )
      expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()

      // 2. Target is already newer than source -> preserves target and omits announcement fields from update
      vi.clearAllMocks()
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          ...baseSourceEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: 'IMSA',
          lastDiscordAnnouncedAt: olderAnnounced,
          lastDiscordAnnouncedBy: 'Bob',
        })
        .mockResolvedValueOnce({
          ...baseTargetEvent,
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          sportingRuleset: null,
          lastDiscordAnnouncedAt: newerAnnounced,
          lastDiscordAnnouncedBy: 'Alice',
        })
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const preserveResult = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_src',
        targetEventId: 'evt_tgt',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { cls_src_gt3: 'cls_tgt_gt3' },
      })

      expect(preserveResult).toMatchObject({ success: true })
      const secondUpdateData = vi.mocked(mockPrisma.event.update).mock.calls[0]![0].data as Record<
        string,
        unknown
      >
      expect(secondUpdateData).toMatchObject({ sportingRuleset: 'IMSA' })
      expect(secondUpdateData).not.toHaveProperty('lastDiscordAnnouncedAt')
      expect(secondUpdateData).not.toHaveProperty('lastDiscordAnnouncedBy')
      expect(mockRefreshMergedEventDiscordThreads).not.toHaveBeenCalled()
    })
  })

  describe('synced duplicate event support (allowSyncedSource & getSyncedEventsForDuplicateMerge)', () => {
    it('allows synced source events in getMergeTargetEvents only when allowSyncedSource is true, prioritizing same-series newer seasons', async () => {
      mockPrisma.event.findUnique.mockResolvedValue({
        id: 'evt_6819',
        name: '2026 THE Production Car Challenge',
        track: 'Virginia International Raceway',
        trackConfig: 'Grand Course',
        startTime: new Date('2026-12-18T22:00:00Z'),
        endTime: new Date('2026-12-19T12:00:00Z'),
        externalId: 'ir_573_6819_w0',
        seriesId: 573,
        seasonId: 6819,
        createdAt: new Date('2026-12-15T16:00:15.002Z'),
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ id: 'cls-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
        races: [],
      })

      mockPrisma.event.findMany.mockResolvedValue([
        {
          id: 'tgt_other_series',
          name: 'Other Series Same Time',
          track: 'Spa',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_999_7000_w0',
          seriesId: 999,
          seasonId: 7000,
          createdAt: new Date('2026-12-15T18:00:00Z'),
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'cls-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
        {
          id: 'tgt_older_season',
          name: '2026 THE Production Car Challenge',
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6818_w0',
          seriesId: 573,
          seasonId: 6818,
          createdAt: new Date('2026-12-15T12:00:00Z'),
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'cls-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
        {
          id: 'tgt_newer_season',
          name: '2026 THE Production Car Challenge',
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6820_w0',
          seriesId: 573,
          seasonId: 6820,
          createdAt: new Date('2026-12-15T20:00:15.039Z'),
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'cls-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [],
        },
      ])

      const defaultBlocked = await getMergeTargetEvents('evt_6819')
      expect(defaultBlocked).toEqual({
        success: false,
        error: 'Only manual custom events can be merged into synced events.',
      })

      const allowed = await getMergeTargetEvents('evt_6819', { allowSyncedSource: true })
      expect(allowed.success).toBe(true)
      if (allowed.success) {
        expect(allowed.sourceEvent.seasonId).toBe(6819)
        expect(allowed.targets.map((t) => t.id)).toEqual([
          'tgt_newer_season',
          'tgt_older_season',
          'tgt_other_series',
        ])
        expect(mockPrisma.event.findMany).toHaveBeenLastCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              externalId: { not: null },
              id: { not: 'evt_6819' },
            }),
          })
        )
      }
    })

    it('merges a synced source event into another synced event only when allowSyncedSource is true', async () => {
      const syncedSrc = {
        id: 'evt_6819',
        name: '2026 THE Production Car Challenge',
        track: 'VIR',
        trackConfig: null,
        startTime: new Date('2026-12-18T22:00:00Z'),
        endTime: new Date('2026-12-19T12:00:00Z'),
        externalId: 'ir_573_6819_w0',
        seriesId: 573,
        seasonId: 6819,
        sportingRuleset: null,
        pinnedAt: null,
        pinNote: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ id: 'cls_gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
        races: [
          {
            id: 'src_r1',
            startTime: new Date('2026-12-18T22:00:00Z'),
            endTime: new Date('2026-12-19T02:00:00Z'),
            teamsAssigned: false,
            maxDriversPerTeam: null,
            teamAssignmentStrategy: 'BALANCED_IRATING',
            raceTeams: [],
            registrations: [
              {
                id: 'reg_1',
                userId: 'user_1',
                manualDriverId: null,
                teamId: null,
                raceTeamId: null,
                carClassId: 'cls_gt3',
                notes: null,
                carClass: { id: 'cls_gt3', externalId: 101 },
              },
            ],
          },
        ],
      }
      const syncedTgt = {
        id: 'evt_6820',
        name: '2026 THE Production Car Challenge',
        track: 'VIR',
        trackConfig: null,
        startTime: new Date('2026-12-18T22:00:00Z'),
        endTime: new Date('2026-12-19T12:00:00Z'),
        externalId: 'ir_573_6820_w0',
        seriesId: 573,
        seasonId: 6820,
        sportingRuleset: null,
        pinnedAt: null,
        pinNote: null,
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [{ id: 'cls_gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
        races: [
          {
            id: 'tgt_r1',
            startTime: new Date('2026-12-18T22:00:00Z'),
            endTime: new Date('2026-12-19T02:00:00Z'),
            teamsAssigned: false,
            maxDriversPerTeam: null,
            teamAssignmentStrategy: 'BALANCED_IRATING',
            raceTeams: [],
            registrations: [],
          },
        ],
      }

      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma)
      )
      mockPrisma.event.findUnique.mockResolvedValueOnce(syncedSrc).mockResolvedValueOnce(syncedTgt)
      mockPrisma.registration.count.mockResolvedValueOnce(0)
      mockPrisma.carClass.deleteMany.mockResolvedValueOnce({ count: 0 })

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_6819',
        targetEventId: 'evt_6820',
        allowSyncedSource: true,
        raceMapping: { src_r1: 'tgt_r1' },
        carClassMapping: { cls_gt3: 'cls_gt3' },
      })

      expect(result).toMatchObject({
        success: true,
        targetEventId: 'evt_6820',
        movedRegistrations: 1,
      })
      expect(mockPrisma.registration.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'reg_1' },
          data: expect.objectContaining({ raceId: 'tgt_r1', carClassId: 'cls_gt3' }),
        })
      )
      expect(mockPrisma.event.delete).toHaveBeenCalledWith({ where: { id: 'evt_6819' } })
    })

    it('enforces admin guard and lists/flags likely duplicate synced events in getSyncedEventsForDuplicateMerge', async () => {
      mockVerifyAdminSession.mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })
      const denied = await getSyncedEventsForDuplicateMerge()
      expect(denied).toEqual({ success: false, error: 'Unauthorized. Admin access required.' })
      expect(mockPrisma.event.findMany).not.toHaveBeenCalled()

      mockPrisma.event.findMany.mockResolvedValueOnce([
        {
          id: 'evt_unique',
          name: 'Unique Future Endurance',
          track: 'Spa',
          trackConfig: null,
          startTime: new Date('2026-12-17T10:00:00Z'),
          endTime: new Date('2026-12-17T16:00:00Z'),
          externalId: 'ir_900_1_w0',
          seriesId: 900,
          seasonId: 1,
          raceWeekNum: 1,
          createdAt: new Date('2026-12-15T10:00:00Z'),
          races: [{ _count: { registrations: 2 } }],
        },
        {
          id: 'evt_6820',
          name: '2026 THE Production Car Challenge',
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6820_w0',
          seriesId: 573,
          seasonId: 6820,
          raceWeekNum: 1,
          createdAt: new Date('2026-12-15T20:00:15Z'),
          races: [{ _count: { registrations: 0 } }],
        },
        {
          id: 'evt_6819',
          name: '2026 THE Production Car Challenge',
          track: 'Virginia International Raceway',
          trackConfig: 'Grand Course',
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6819_w0',
          seriesId: 573,
          seasonId: 6819,
          raceWeekNum: 1,
          createdAt: new Date('2026-12-15T16:00:15Z'),
          races: [{ _count: { registrations: 4 } }],
        },
      ])

      const listed = await getSyncedEventsForDuplicateMerge({ showAll: false })
      expect(listed.success).toBe(true)
      if (listed.success) {
        expect(listed.events.map((e) => e.id)).toEqual(['evt_6819', 'evt_6820', 'evt_unique'])
        expect(listed.events.map((e) => e.isLikelyDuplicate)).toEqual([true, true, false])
        expect(listed.events[0].registrationCount).toBe(4)
        expect(listed.events[1].registrationCount).toBe(0)
      }

      mockPrisma.event.findMany.mockResolvedValueOnce([])
      await getSyncedEventsForDuplicateMerge({ showAll: true })
      expect(mockPrisma.event.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { externalId: { not: null } },
          orderBy: { startTime: 'desc' },
        })
      )
    })

    it('resolves legacy null seriesId/seasonId from externalId, keeps ±3d targets ahead of distant seasons in showAll, protects positive CarClasses, and handles synced error branches', async () => {
      mockPrisma.event.findUnique.mockResolvedValueOnce({
        id: 'evt_6819',
        name: 'Legacy Synced Event',
        track: 'VIR',
        trackConfig: null,
        startTime: new Date('2026-12-18T22:00:00Z'),
        endTime: new Date('2026-12-19T12:00:00Z'),
        externalId: 'ir_573_6819_w0',
        seriesId: null,
        seasonId: null,
        createdAt: new Date('2026-12-15T16:00:15Z'),
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        carClasses: [],
        races: [],
      })
      mockPrisma.event.findMany.mockResolvedValueOnce([
        {
          id: 'tgt_distant_newer_season',
          name: 'Future Year PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2027-06-01T22:00:00Z'),
          endTime: new Date('2027-06-02T12:00:00Z'),
          externalId: 'ir_573_7100_w0',
          seriesId: null,
          seasonId: null,
          createdAt: new Date('2026-12-15T20:00:00Z'),
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [],
          races: [],
        },
        {
          id: 'tgt_same_weekend_dupe',
          name: 'Current Weekend PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6820_w0',
          seriesId: null,
          seasonId: null,
          createdAt: new Date('2026-12-15T20:00:00Z'),
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [],
          races: [],
        },
      ])

      const targetsRes = await getMergeTargetEvents('evt_6819', {
        allowSyncedSource: true,
        showAll: true,
      })
      expect(targetsRes.success).toBe(true)
      if (targetsRes.success) {
        expect(targetsRes.sourceEvent.seriesId).toBe(573)
        expect(targetsRes.sourceEvent.seasonId).toBe(6819)
        expect(targetsRes.targets.map((t) => t.id)).toEqual([
          'tgt_same_weekend_dupe',
          'tgt_distant_newer_season',
        ])
        expect(targetsRes.targets[0].seasonId).toBe(6820)
      }

      // Synced source not found error text
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma)
      )
      mockPrisma.event.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      const missingRes = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_missing',
        targetEventId: 'evt_6820',
        allowSyncedSource: true,
        raceMapping: {},
        carClassMapping: {},
      })
      expect(missingRes).toEqual({
        success: false,
        error: 'Source synced event was not found.',
      })

      // Positive externalId CarClasses skip deleteMany, and out-of-bounds synced race error uses synced copy
      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_6819',
          name: 'PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6819_w0',
          carClasses: [{ id: 'cls_pos', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [
            {
              id: 'src_r1',
              startTime: new Date('2026-12-18T22:00:00Z'),
              endTime: new Date('2026-12-19T02:00:00Z'),
              teamsAssigned: false,
              maxDriversPerTeam: null,
              teamAssignmentStrategy: 'BALANCED_IRATING',
              raceTeams: [],
              registrations: [],
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'evt_6820',
          name: 'PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6820_w0',
          carClasses: [{ id: 'cls_pos', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [
            {
              id: 'tgt_r1',
              startTime: new Date('2026-12-18T22:00:00Z'),
              endTime: new Date('2026-12-19T02:00:00Z'),
              teamsAssigned: false,
              maxDriversPerTeam: null,
              teamAssignmentStrategy: 'BALANCED_IRATING',
              raceTeams: [],
              registrations: [],
            },
          ],
        })
      const badRaceMap = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_6819',
        targetEventId: 'evt_6820',
        allowSyncedSource: true,
        raceMapping: { src_r1: 'tgt_r1', src_bogus: 'tgt_r1' },
        carClassMapping: { cls_pos: 'cls_pos' },
      })
      expect(badRaceMap).toEqual({
        success: false,
        error: 'One or more race mappings reference a timeslot outside the source synced event.',
      })

      mockPrisma.event.findUnique
        .mockResolvedValueOnce({
          id: 'evt_6819',
          name: 'PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6819_w0',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'cls_pos', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [
            {
              id: 'src_r1',
              startTime: new Date('2026-12-18T22:00:00Z'),
              endTime: new Date('2026-12-19T02:00:00Z'),
              teamsAssigned: false,
              maxDriversPerTeam: null,
              teamAssignmentStrategy: 'BALANCED_IRATING',
              raceTeams: [],
              registrations: [],
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'evt_6820',
          name: 'PCC',
          track: 'VIR',
          trackConfig: null,
          startTime: new Date('2026-12-18T22:00:00Z'),
          endTime: new Date('2026-12-19T12:00:00Z'),
          externalId: 'ir_573_6820_w0',
          discordTeamsThreadId: null,
          discordTeamThreads: null,
          carClasses: [{ id: 'cls_pos', externalId: 101, name: 'GT3', shortName: 'GT3' }],
          races: [
            {
              id: 'tgt_r1',
              startTime: new Date('2026-12-18T22:00:00Z'),
              endTime: new Date('2026-12-19T02:00:00Z'),
              teamsAssigned: false,
              maxDriversPerTeam: null,
              teamAssignmentStrategy: 'BALANCED_IRATING',
              raceTeams: [],
              registrations: [],
            },
          ],
        })
      mockPrisma.registration.count.mockResolvedValueOnce(0)
      await mergeCustomEventIntoSyncedEvent({
        sourceEventId: 'evt_6819',
        targetEventId: 'evt_6820',
        allowSyncedSource: true,
        raceMapping: { src_r1: 'tgt_r1' },
        carClassMapping: { cls_pos: 'cls_pos' },
      })
      expect(mockPrisma.carClass.deleteMany).not.toHaveBeenCalled()

      // getSyncedEventsForDuplicateMerge DB error fallback
      mockPrisma.event.findMany.mockRejectedValueOnce(new Error('DB connection lost'))
      const listErr = await getSyncedEventsForDuplicateMerge()
      expect(listErr).toEqual({
        success: false,
        error: 'Failed to load synced events. Please try again.',
      })
    })
  })
})
