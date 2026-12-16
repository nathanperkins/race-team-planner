import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createCustomEvent,
  importCustomEvents,
  triggerWeeklyReportAction,
  updateCustomEvent,
} from './actions'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { revalidatePath } from 'next/cache'

const mockSendWeeklyScheduleNotification = vi.fn()
const mockVerifyNotificationsChannel = vi.fn()
const mockVerifyGuildAccess = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    event: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    race: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/discord', () => ({
  sendWeeklyScheduleNotification: (...args: unknown[]) =>
    mockSendWeeklyScheduleNotification(...args),
  verifyNotificationsChannel: (...args: unknown[]) => mockVerifyNotificationsChannel(...args),
  verifyGuildAccess: (...args: unknown[]) => mockVerifyGuildAccess(...args),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

describe('admin actions', () => {
  const mockAdminSession = { user: { id: 'admin-1', role: 'ADMIN' } }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue(mockAdminSession as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (cbOrOps: any) => {
      if (typeof cbOrOps === 'function') {
        return cbOrOps(prisma)
      }
      return Promise.all(cbOrOps)
    })
  })

  describe('createCustomEvent', () => {
    it('creates an event with multiple races for multiple start times', async () => {
      const formData = new FormData()
      formData.append('name', 'Sebring 12hr')
      formData.append('track', 'Sebring International Raceway')
      formData.append('durationMins', '720')
      formData.append('carClasses', 'GTP, LMP2')
      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('startTimes', '2027-06-02T10:00:00')

      vi.mocked(prisma.event.create).mockResolvedValue({ id: 'event-1' } as any)

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Success' })

      const createArgs = vi.mocked(prisma.event.create).mock.calls[0][0] as any
      expect(createArgs.data.name).toBe('Sebring 12hr')
      // Races should be created for each start time
      expect(createArgs.data.races.create).toHaveLength(2)
      expect(createArgs.data.races.create[0].startTime.toISOString()).toContain('2027-06-01T')
      expect(createArgs.data.races.create[1].startTime.toISOString()).toContain('2027-06-02T')
      expect(createArgs.data.raceIds).toBeUndefined()
    })

    it('connects synced carClassIds and skips duplicate custom fallback names inside one transaction', async () => {
      const formData = new FormData()
      formData.append('name', 'Daytona 24h')
      formData.append('track', 'Daytona')
      formData.append('carClassIds', 'cc-gt3')
      formData.append('carClassIds', 'cc-gt3') // duplicate ID should be deduplicated
      formData.append('carClasses', 'gt3, Custom Cup')
      formData.append('startTimes', '2027-01-23T13:00')

      vi.mocked(prisma.carClass.findMany).mockResolvedValue([
        { id: 'cc-gt3', shortName: 'GT3' },
      ] as any)
      vi.mocked(prisma.carClass.findFirst)
        .mockResolvedValueOnce(null) // case-insensitive lookup for Custom Cup
        .mockResolvedValueOnce({ externalId: -4 } as any) // min negative externalId
      vi.mocked(prisma.carClass.create).mockResolvedValue({
        id: 'cc-custom-cup',
        shortName: 'Custom Cup',
        externalId: -5,
      } as any)
      vi.mocked(prisma.event.create).mockResolvedValue({ id: 'event-1' } as any)

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Success' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect(prisma.carClass.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['cc-gt3'] } },
        select: { id: true, shortName: true },
      })
      // Should only look up Custom Cup (not 'gt3', since synced GT3 is already selected)
      expect(prisma.carClass.findFirst).toHaveBeenNthCalledWith(1, {
        where: { shortName: { equals: 'Custom Cup', mode: 'insensitive' } },
        orderBy: { externalId: 'desc' },
      })
      expect(prisma.carClass.create).toHaveBeenCalledWith({
        data: {
          name: 'Custom Cup',
          shortName: 'Custom Cup',
          externalId: -5,
        },
      })
      const createArgs = vi.mocked(prisma.event.create).mock.calls[0][0] as any
      expect(createArgs.data.carClasses).toEqual({
        connect: [{ id: 'cc-gt3' }, { id: 'cc-custom-cup' }],
      })
    })

    it('surfaces UserFacingError when a selected carClassId does not exist', async () => {
      const formData = new FormData()
      formData.append('name', 'Daytona 24h')
      formData.append('track', 'Daytona')
      formData.append('carClassIds', 'cc-valid')
      formData.append('carClassIds', 'cc-missing')
      formData.append('startTimes', '2027-01-23T13:00')

      vi.mocked(prisma.carClass.findMany).mockResolvedValue([
        { id: 'cc-valid', shortName: 'GT3' },
      ] as any)

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({
        message: 'One or more selected car classes could not be found.',
      })
      expect(prisma.event.create).not.toHaveBeenCalled()
    })

    it('retries the outer transaction on P2002 from carClass.create and connects the created record', async () => {
      const formData = new FormData()
      formData.append('name', 'Special Event')
      formData.append('track', 'Spa')
      formData.append('carClasses', 'Spec Racer')
      formData.append('startTimes', '2027-06-01T10:00')

      vi.mocked(prisma.carClass.findFirst)
        .mockResolvedValueOnce(null) // attempt 1: lookup by shortName
        .mockResolvedValueOnce({ externalId: -1 } as any) // attempt 1: min negative externalId
        .mockResolvedValueOnce(null) // attempt 2: fresh lookup by shortName in new tx
        .mockResolvedValueOnce({ externalId: -2 } as any) // attempt 2: updated min negative externalId
      vi.mocked(prisma.carClass.create)
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockResolvedValueOnce({ id: 'cc-spec', shortName: 'Spec Racer', externalId: -3 } as any)
      vi.mocked(prisma.event.create).mockResolvedValue({ id: 'event-1' } as any)

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Success' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(2)
      expect(prisma.carClass.findFirst).toHaveBeenCalledTimes(4)
      expect(prisma.carClass.create).toHaveBeenCalledTimes(2)
      expect(prisma.carClass.create).toHaveBeenNthCalledWith(2, {
        data: { name: 'Spec Racer', shortName: 'Spec Racer', externalId: -3 },
      })
      const createArgs = vi.mocked(prisma.event.create).mock.calls[0][0] as any
      expect(createArgs.data.carClasses).toEqual({
        connect: [{ id: 'cc-spec' }],
      })
    })

    it('stops retrying after 3 carClass.create P2002 conflicts and returns a redacted error', async () => {
      const formData = new FormData()
      formData.append('name', 'Special Event')
      formData.append('track', 'Spa')
      formData.append('carClasses', 'Spec Racer')
      formData.append('startTimes', '2027-06-01T10:00')

      vi.mocked(prisma.carClass.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.carClass.create)
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockRejectedValueOnce({ code: 'P2002' })

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Failed to create event. Please try again.' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(3)
      expect(prisma.carClass.create).toHaveBeenCalledTimes(3)
      expect(prisma.event.create).not.toHaveBeenCalled()
    })

    it('does not retry unrelated P2002 errors in createCustomEvent', async () => {
      const formData = new FormData()
      formData.append('name', 'Special Event')
      formData.append('track', 'Spa')
      formData.append('carClasses', 'GT3')
      formData.append('startTimes', '2027-06-01T10:00')

      vi.mocked(prisma.carClass.findFirst).mockResolvedValueOnce({
        id: 'cc-gt3',
        shortName: 'GT3',
        externalId: 4011,
      } as any)
      vi.mocked(prisma.event.create).mockRejectedValueOnce({ code: 'P2002' })

      const result = await createCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Failed to create event. Please try again.' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    })

    it('returns error if missing track, startTimes, or car classes', async () => {
      const formData = new FormData()
      formData.append('name', 'Missing Stuff')
      // Missing track, startTimes, carClassesInput

      const result = await createCustomEvent({ message: '' }, formData)
      expect(result.message).toContain('are required')
    })

    it('persists normalized sportingRuleset and rejects invalid sportingRuleset in createCustomEvent', async () => {
      vi.mocked(prisma.carClass.findFirst).mockResolvedValueOnce({
        id: 'cc-gt3',
        shortName: 'GT3',
        externalId: 4011,
      } as any)
      vi.mocked(prisma.event.create).mockResolvedValueOnce({ id: 'evt-new' } as any)

      const validForm = new FormData()
      validForm.append('name', 'NEC Special')
      validForm.append('track', 'Nürburgring')
      validForm.append('carClasses', 'GT3')
      validForm.append('startTimes', '2027-06-01T10:00')
      validForm.append('sportingRuleset', 'nec')

      const okRes = await createCustomEvent({ message: '' }, validForm)
      expect(okRes).toEqual({ message: 'Success' })
      expect(prisma.event.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sportingRuleset: 'NEC' }),
        })
      )

      vi.mocked(prisma.event.create).mockClear()
      const badForm = new FormData()
      badForm.append('name', 'Bad Ruleset')
      badForm.append('track', 'Spa')
      badForm.append('carClasses', 'GT3')
      badForm.append('startTimes', '2027-06-01T10:00')
      badForm.append('sportingRuleset', 'INVALID_RULESET')

      const badRes = await createCustomEvent({ message: '' }, badForm)
      expect(badRes.message).toContain('Invalid sporting ruleset selected')
      expect(prisma.event.create).not.toHaveBeenCalled()
    })
  })

  describe('updateCustomEvent', () => {
    it('updates an event and creates/updates/deletes races appropriately', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('durationMins', '720')
      formData.append('carClasses', 'GTP, LMP2')

      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('raceIds', 'race-1') // Update existing

      formData.append('startTimes', '2027-06-02T10:00:00')
      formData.append('raceIds', '') // Create new

      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)

      vi.mocked(prisma.race.findMany).mockResolvedValue([
        { id: 'race-1', eventId: 'event-1' },
        { id: 'race-old', eventId: 'event-1' }, // old race, should be deleted
      ] as any)

      vi.mocked(prisma.race.create).mockResolvedValue({ id: 'race-2' } as any)

      const result = await updateCustomEvent({ message: '' }, formData)
      expect(result).toEqual({ message: 'Success' })

      const updateArgs = vi.mocked(prisma.event.update).mock.calls[0][0] as any
      expect(updateArgs.data.name).toBe('Updated Sebring')
      expect(updateArgs.data.raceIds).toBeUndefined()
      expect(prisma.race.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'race-1' },
        })
      )
      expect(prisma.race.create).toHaveBeenCalled()
      expect(prisma.race.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['race-old'] } },
        })
      )
    })

    it('resolves synced carClassIds and custom classes transactionally on updateCustomEvent', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('carClassIds', 'cc-gtp')
      formData.append('carClasses', 'LMP3 Custom')
      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('raceIds', 'race-1')

      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.carClass.findMany).mockResolvedValue([
        { id: 'cc-gtp', shortName: 'GTP' },
      ] as any)
      vi.mocked(prisma.carClass.findFirst).mockResolvedValueOnce({
        id: 'cc-lmp3',
        shortName: 'LMP3 Custom',
        externalId: 4099,
      } as any)
      vi.mocked(prisma.race.findMany).mockResolvedValue([
        { id: 'race-1', eventId: 'event-1' },
      ] as any)

      const result = await updateCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Success' })
      const updateArgs = vi.mocked(prisma.event.update).mock.calls[0][0] as any
      expect(updateArgs.data.carClasses).toEqual({
        set: [{ id: 'cc-gtp' }, { id: 'cc-lmp3' }],
      })
    })

    it('retries the outer transaction in updateCustomEvent on P2002 from carClass.create', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('carClasses', 'Spec Custom')
      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('raceIds', 'race-1')

      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.carClass.findFirst)
        .mockResolvedValueOnce(null) // attempt 1: lookup by shortName
        .mockResolvedValueOnce({ externalId: -1 } as any) // attempt 1: min negative externalId
        .mockResolvedValueOnce({
          id: 'cc-spec-custom',
          shortName: 'Spec Custom',
          externalId: -2,
        } as any) // attempt 2: found concurrently created class in fresh tx
      vi.mocked(prisma.carClass.create).mockRejectedValueOnce({ code: 'P2002' })
      vi.mocked(prisma.race.findMany).mockResolvedValue([
        { id: 'race-1', eventId: 'event-1' },
      ] as any)

      const result = await updateCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Success' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(2)
      expect(prisma.carClass.create).toHaveBeenCalledTimes(1)
      const updateArgs = vi.mocked(prisma.event.update).mock.calls[0][0] as any
      expect(updateArgs.data.carClasses).toEqual({
        set: [{ id: 'cc-spec-custom' }],
      })
    })

    it('does not retry unrelated P2002 errors such as duplicate race startTime on updateCustomEvent', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('carClasses', 'GTP')
      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('raceIds', '')

      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.carClass.findFirst).mockResolvedValueOnce({
        id: 'cc-gtp',
        shortName: 'GTP',
        externalId: 4029,
      } as any)
      vi.mocked(prisma.race.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.race.create).mockRejectedValueOnce({ code: 'P2002' })

      const result = await updateCustomEvent({ message: '' }, formData)

      expect(result).toEqual({ message: 'Failed to update event. Please try again.' })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    })

    it('surfaces UserFacingError when updateCustomEvent receives a missing carClassId', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('carClassIds', 'cc-gone')
      formData.append('startTimes', '2027-06-01T10:00:00')
      formData.append('raceIds', 'race-1')

      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as any)

      const result = await updateCustomEvent({ message: '' }, formData)

      expect(result).toEqual({
        message: 'One or more selected car classes could not be found.',
      })
      expect(prisma.event.update).not.toHaveBeenCalled()
    })

    it('returns error if event is synced (externalId)', async () => {
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Sebring')
      formData.append('track', 'Sebring Raceway')
      formData.append('carClasses', 'GTP')
      formData.append('startTimes', '2027-06-01T10:00:00')

      // Mock an event that has an externalId
      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: 'external-abc',
      } as any)

      const result = await updateCustomEvent({ message: '' }, formData)
      expect(result.message).toContain('Cannot edit synced events')
      expect(prisma.event.update).not.toHaveBeenCalled()
    })

    it('preserves exact UTC startTime across repeated updates in non-UTC timezones', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.race.findMany).mockResolvedValue([
        { id: 'race-1', eventId: 'event-1' },
      ] as any)

      // 05:00 PDT in America/Los_Angeles == 12:00:00.000Z
      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Sebring 12hr')
      formData.append('track', 'Sebring Raceway')
      formData.append('durationMins', '720')
      formData.append('carClasses', 'GTP')
      formData.append('timeZone', 'America/Los_Angeles')
      formData.append('startTimes', '2027-03-20T05:00')
      formData.append('raceIds', 'race-1')

      const result = await updateCustomEvent({ message: '' }, formData)
      expect(result).toEqual({ message: 'Success' })

      const raceUpdateArgs = vi.mocked(prisma.race.update).mock.calls[0][0] as any
      expect(raceUpdateArgs.data.startTime.toISOString()).toBe('2027-03-20T12:00:00.000Z')
      expect(raceUpdateArgs.data.endTime.toISOString()).toBe('2027-03-21T00:00:00.000Z')
    })

    it('redacts unexpected database errors on updateCustomEvent', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        races: [{ id: 'race-1' }],
      } as any)
      vi.mocked(prisma.$transaction).mockRejectedValue(
        new Error('Prisma P2025: internal constraint failure on column secret')
      )

      const formData = new FormData()
      formData.append('eventId', 'event-1')
      formData.append('name', 'Updated Special')
      formData.append('track', 'Sebring')
      formData.append('durationMinutes', '720')
      formData.append('carClasses', 'GTP')
      formData.append('timeZone', 'UTC')
      formData.append('startTimes', '2027-03-20T12:00')
      formData.append('raceIds', 'race-1')

      const result = await updateCustomEvent({ message: '' }, formData)
      expect(result).toEqual({
        message: 'Failed to update event. Please try again.',
      })
    })

    it('updates and clears sportingRuleset in updateCustomEvent', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue({
        id: 'event-1',
        externalId: null,
      } as any)
      vi.mocked(prisma.carClass.findFirst).mockResolvedValue({
        id: 'cc-gt3',
        shortName: 'GT3',
        externalId: 4011,
      } as any)
      vi.mocked(prisma.race.findMany).mockResolvedValue([{ id: 'race-1' }] as any)

      const updateForm = new FormData()
      updateForm.append('eventId', 'event-1')
      updateForm.append('name', 'Updated NEC')
      updateForm.append('track', 'Nürburgring')
      updateForm.append('carClasses', 'GT3')
      updateForm.append('startTimes', '2027-06-01T10:00')
      updateForm.append('raceIds', 'race-1')
      updateForm.append('sportingRuleset', 'NEC')

      expect(await updateCustomEvent({ message: '' }, updateForm)).toEqual({ message: 'Success' })
      expect(prisma.event.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'event-1' },
          data: expect.objectContaining({ sportingRuleset: 'NEC' }),
        })
      )

      const clearForm = new FormData()
      clearForm.append('eventId', 'event-1')
      clearForm.append('name', 'Cleared Ruleset')
      clearForm.append('track', 'Nürburgring')
      clearForm.append('carClasses', 'GT3')
      clearForm.append('startTimes', '2027-06-01T10:00')
      clearForm.append('raceIds', 'race-1')
      clearForm.append('sportingRuleset', '')

      expect(await updateCustomEvent({ message: '' }, clearForm)).toEqual({ message: 'Success' })
      expect(prisma.event.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'event-1' },
          data: expect.objectContaining({ sportingRuleset: null }),
        })
      )
    })

    it('resets iracingTrackId to null when track or trackConfig changes, and preserves it when unchanged', async () => {
      vi.mocked(prisma.carClass.findFirst).mockResolvedValue({
        id: 'cc-gt3',
        shortName: 'GT3',
        externalId: 4011,
      } as any)
      vi.mocked(prisma.race.findMany).mockResolvedValue([{ id: 'race-1' }] as any)

      // 1. Track and trackConfig unchanged -> iracingTrackId should NOT be overwritten
      vi.mocked(prisma.event.findUnique).mockResolvedValueOnce({
        externalId: null,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
      } as any)

      const sameTrackForm = new FormData()
      sameTrackForm.append('eventId', 'event-1')
      sameTrackForm.append('name', 'Renamed Only')
      sameTrackForm.append('track', 'Daytona International Speedway')
      sameTrackForm.append('trackConfig', 'Road Course')
      sameTrackForm.append('carClasses', 'GT3')
      sameTrackForm.append('startTimes', '2027-06-01T10:00')
      sameTrackForm.append('raceIds', 'race-1')

      expect(await updateCustomEvent({ message: '' }, sameTrackForm)).toEqual({
        message: 'Success',
      })
      const sameTrackUpdate = vi.mocked(prisma.event.update).mock.lastCall?.[0] as any
      expect(sameTrackUpdate.data).not.toHaveProperty('iracingTrackId')

      // 2. trackConfig changed -> iracingTrackId must be cleared to null
      vi.mocked(prisma.event.findUnique).mockResolvedValueOnce({
        externalId: null,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
      } as any)

      const changedConfigForm = new FormData()
      changedConfigForm.append('eventId', 'event-1')
      changedConfigForm.append('name', 'Changed Config')
      changedConfigForm.append('track', 'Daytona International Speedway')
      changedConfigForm.append('trackConfig', 'Oval')
      changedConfigForm.append('carClasses', 'GT3')
      changedConfigForm.append('startTimes', '2027-06-01T10:00')
      changedConfigForm.append('raceIds', 'race-1')

      expect(await updateCustomEvent({ message: '' }, changedConfigForm)).toEqual({
        message: 'Success',
      })
      const changedConfigUpdate = vi.mocked(prisma.event.update).mock.lastCall?.[0] as any
      expect(changedConfigUpdate.data.iracingTrackId).toBeNull()

      // 3. track changed -> iracingTrackId must be cleared to null
      vi.mocked(prisma.event.findUnique).mockResolvedValueOnce({
        externalId: null,
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
      } as any)

      const changedTrackForm = new FormData()
      changedTrackForm.append('eventId', 'event-1')
      changedTrackForm.append('name', 'Changed Track')
      changedTrackForm.append('track', 'Sebring International Raceway')
      changedTrackForm.append('trackConfig', 'Road Course')
      changedTrackForm.append('carClasses', 'GT3')
      changedTrackForm.append('startTimes', '2027-06-01T10:00')
      changedTrackForm.append('raceIds', 'race-1')

      expect(await updateCustomEvent({ message: '' }, changedTrackForm)).toEqual({
        message: 'Success',
      })
      const changedTrackUpdate = vi.mocked(prisma.event.update).mock.lastCall?.[0] as any
      expect(changedTrackUpdate.data.iracingTrackId).toBeNull()
    })
  })

  describe('error redaction on createCustomEvent', () => {
    it('redacts unexpected database errors', async () => {
      vi.mocked(prisma.event.create).mockRejectedValue(
        new Error('Connection failed to host db.internal:5432')
      )

      const formData = new FormData()
      formData.append('name', 'Test Custom Event')
      formData.append('track', 'Daytona')
      formData.append('durationMinutes', '1440')
      formData.append('carClasses', 'GT3')
      formData.append('timeZone', 'UTC')
      formData.append('startTimes', '2027-01-17T12:00')

      const result = await createCustomEvent({ message: '' }, formData)
      expect(result).toEqual({
        message: 'Failed to create event. Please try again.',
      })
    })
  })

  describe('importCustomEvents', () => {
    it('rejects unauthenticated, non-admin session, and DB-demoted admin callers before touching the transaction', async () => {
      vi.mocked(auth).mockResolvedValueOnce(null as any)
      const unauthResult = await importCustomEvents({
        events: [
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-01-17T13:00:00.000Z'],
          },
        ],
      })
      expect(unauthResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
      expect(prisma.$transaction).not.toHaveBeenCalled()

      // Non-admin session short-circuits before prisma.user.findUnique
      vi.mocked(auth).mockResolvedValueOnce({ user: { id: 'member-1', role: 'USER' } } as any)
      const nonAdminResult = await importCustomEvents({
        events: [
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-01-17T13:00:00.000Z'],
          },
        ],
      })
      expect(nonAdminResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(prisma.$transaction).not.toHaveBeenCalled()

      // Stale ADMIN JWT whose DB role was demoted to USER
      vi.mocked(auth).mockResolvedValueOnce(mockAdminSession as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ role: 'USER' } as any)
      const demotedResult = await importCustomEvents({
        events: [
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-01-17T13:00:00.000Z'],
          },
        ],
      })
      expect(demotedResult).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
      expect(prisma.$transaction).not.toHaveBeenCalled()
    })

    it('rejects empty, invalid, or oversized batches with clear validation errors', async () => {
      const emptyRes = await importCustomEvents({ events: [] })
      expect(emptyRes).toEqual({
        success: false,
        error: 'Select at least one valid event to import.',
      })

      const invalidEventRes = await importCustomEvents({
        events: [
          {
            name: 'Valid Event',
            track: 'Spa',
            carClassIds: [],
            customCarClasses: ['GT3'],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
          {
            name: 'Missing Classes',
            track: 'Monza',
            carClassIds: [],
            customCarClasses: [],
            startTimesIso: ['2027-08-01T12:00:00.000Z'],
          },
        ],
      })
      expect(invalidEventRes).toEqual({
        success: false,
        error: 'Event #2: At least one car class is required',
      })

      const oversizedRes = await importCustomEvents({
        events: Array.from({ length: 51 }, (_, i) => ({
          name: `Event ${i}`,
          track: 'Spa',
          carClassIds: [],
          customCarClasses: ['GT3'],
          startTimesIso: ['2027-07-18T12:00:00.000Z'],
        })),
      })
      expect(oversizedRes).toEqual({
        success: false,
        error: 'At most 50 events can be imported at once.',
      })
      expect(prisma.$transaction).not.toHaveBeenCalled()
    })

    it('atomically creates multiple events with batched car-class resolution, exact metadata/races, and path revalidation', async () => {
      vi.mocked(prisma.carClass.findMany)
        .mockResolvedValueOnce([{ id: 'cc-gt3', shortName: 'GT3' }] as any) // synced ID batch
        .mockResolvedValueOnce([] as any) // existing custom names batch
      vi.mocked(prisma.carClass.findFirst).mockResolvedValueOnce({ externalId: -2 } as any)
      vi.mocked(prisma.carClass.create).mockResolvedValueOnce({
        id: 'cc-custom-cup',
        shortName: 'Custom Cup',
        externalId: -3,
      } as any)
      vi.mocked(prisma.event.create)
        .mockResolvedValueOnce({ id: 'evt-1', name: 'Sebring 12hr' } as any)
        .mockResolvedValueOnce({ id: 'evt-2', name: 'Bathurst 12hr' } as any)

      const result = await importCustomEvents({
        events: [
          {
            name: 'Sebring 12hr',
            track: 'Sebring International Raceway',
            trackConfig: 'International',
            description: 'Endurance special',
            carClassIds: ['cc-gt3'],
            customCarClasses: ['Custom Cup'],
            startTimesIso: [
              '2027-03-21T13:00:00.000Z',
              '2027-03-21T01:00:00Z',
              '2027-03-21T01:00:00.000Z',
            ],
            durationMins: 720,
            licenseGroup: 3,
            tempValue: 0,
            tempUnits: 0,
            relHumidity: 0,
            skies: 0,
            precipChance: 0,
          },
          {
            name: 'Bathurst 12hr',
            track: 'Mount Panorama Circuit',
            carClassIds: ['cc-gt3'],
            customCarClasses: ['Custom Cup'],
            startTimesIso: ['2027-02-07T12:00:00.000Z'],
            durationMins: null,
          },
        ],
      })

      expect(result).toEqual({
        success: true,
        importedCount: 2,
        totalRacesCount: 3,
        createdEvents: [
          { id: 'evt-1', name: 'Sebring 12hr', racesCount: 2 },
          { id: 'evt-2', name: 'Bathurst 12hr', racesCount: 1 },
        ],
      })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      // Batched: 1 synced lookup + 1 custom lookup (not per-event N+1), and Custom Cup created once
      expect(prisma.carClass.findMany).toHaveBeenCalledTimes(2)
      expect(prisma.carClass.create).toHaveBeenCalledTimes(1)
      expect(prisma.event.create).toHaveBeenCalledTimes(2)

      const firstCreate = vi.mocked(prisma.event.create).mock.calls[0][0] as any
      expect(firstCreate.data).toMatchObject({
        name: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        description: 'Endurance special',
        durationMins: 720,
        licenseGroup: 3,
        tempValue: 0,
        tempUnits: 0,
        relHumidity: 0,
        skies: 0,
        precipChance: 0,
      })
      expect(firstCreate.data.startTime.toISOString()).toBe('2027-03-21T01:00:00.000Z')
      expect(firstCreate.data.endTime.toISOString()).toBe('2027-03-22T01:00:00.000Z')
      expect(
        firstCreate.data.races.create.map((r: { startTime: Date; endTime: Date }) => ({
          start: r.startTime.toISOString(),
          end: r.endTime.toISOString(),
        }))
      ).toEqual([
        { start: '2027-03-21T01:00:00.000Z', end: '2027-03-21T13:00:00.000Z' },
        { start: '2027-03-21T13:00:00.000Z', end: '2027-03-22T01:00:00.000Z' },
      ])
      expect(firstCreate.data.carClasses).toEqual({
        connect: [{ id: 'cc-gt3' }, { id: 'cc-custom-cup' }],
      })

      // Second event reuses pre-resolved cc-gt3 and cc-custom-cup, with default 60m duration
      const secondCreate = vi.mocked(prisma.event.create).mock.calls[1][0] as any
      expect(secondCreate.data.durationMins).toBeNull()
      expect(secondCreate.data.endTime.toISOString()).toBe('2027-02-07T13:00:00.000Z')
      expect(secondCreate.data.carClasses).toEqual({
        connect: [{ id: 'cc-gt3' }, { id: 'cc-custom-cup' }],
      })

      expect(revalidatePath).toHaveBeenCalledWith('/events')
      expect(revalidatePath).toHaveBeenCalledWith('/admin')
    })

    it('retries the transaction on carClass.create P2002 conflict and connects the newly created class', async () => {
      vi.mocked(prisma.carClass.findMany)
        .mockResolvedValueOnce([] as any)
        .mockResolvedValueOnce([] as any)
      vi.mocked(prisma.carClass.findFirst)
        .mockResolvedValueOnce({ externalId: -1 } as any)
        .mockResolvedValueOnce({ externalId: -2 } as any)
      vi.mocked(prisma.carClass.create)
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockResolvedValueOnce({ id: 'cc-new', shortName: 'New Spec', externalId: -3 } as any)
      vi.mocked(prisma.event.create).mockResolvedValueOnce({
        id: 'evt-1',
        name: 'Retry Event',
      } as any)

      const retryRes = await importCustomEvents({
        events: [
          {
            name: 'Retry Event',
            track: 'Spa',
            carClassIds: [],
            customCarClasses: ['New Spec'],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(retryRes).toEqual({
        success: true,
        importedCount: 1,
        totalRacesCount: 1,
        createdEvents: [{ id: 'evt-1', name: 'Retry Event', racesCount: 1 }],
      })
      expect(prisma.$transaction).toHaveBeenCalledTimes(2)
      expect(prisma.carClass.create).toHaveBeenNthCalledWith(2, {
        data: { name: 'New Spec', shortName: 'New Spec', externalId: -3 },
      })
      const createArgs = vi.mocked(prisma.event.create).mock.calls[0][0] as any
      expect(createArgs.data.carClasses).toEqual({ connect: [{ id: 'cc-new' }] })
    })

    it('stops after 3 carClass.create P2002 conflicts and does not retry unrelated event.create P2002 errors', async () => {
      vi.mocked(prisma.carClass.findMany)
        .mockResolvedValueOnce([] as any)
        .mockResolvedValueOnce([] as any)
        .mockResolvedValueOnce([] as any)
      vi.mocked(prisma.carClass.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.carClass.create)
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockRejectedValueOnce({ code: 'P2002' })

      const exhaustedRes = await importCustomEvents({
        events: [
          {
            name: 'Conflict Event',
            track: 'Spa',
            carClassIds: [],
            customCarClasses: ['Spec Racer'],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(exhaustedRes).toEqual({
        success: false,
        error: 'Failed to import events. Please try again.',
      })
      expect(prisma.$transaction).toHaveBeenCalledTimes(3)
      expect(prisma.event.create).not.toHaveBeenCalled()
      expect(revalidatePath).not.toHaveBeenCalled()

      vi.clearAllMocks()
      vi.mocked(auth).mockResolvedValue(mockAdminSession as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ role: 'ADMIN' } as any)
      vi.mocked(prisma.carClass.findMany).mockResolvedValueOnce([
        { id: 'cc-gt3', shortName: 'GT3' },
      ] as any)
      vi.mocked(prisma.event.create).mockRejectedValueOnce({ code: 'P2002' })

      const eventP2002Res = await importCustomEvents({
        events: [
          {
            name: 'Event Conflict',
            track: 'Spa',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(eventP2002Res).toEqual({
        success: false,
        error: 'Failed to import events. Please try again.',
      })
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect(revalidatePath).not.toHaveBeenCalled()
    })

    it('surfaces UserFacingError for missing synced carClassId and masks unexpected DB errors without revalidating', async () => {
      vi.mocked(prisma.carClass.findMany).mockResolvedValueOnce([] as any)
      const missingClassRes = await importCustomEvents({
        events: [
          {
            name: 'Missing Synced Class',
            track: 'Spa',
            carClassIds: ['cc-missing'],
            customCarClasses: [],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(missingClassRes).toEqual({
        success: false,
        error: 'One or more selected car classes could not be found.',
      })
      expect(prisma.event.create).not.toHaveBeenCalled()
      expect(revalidatePath).not.toHaveBeenCalled()

      vi.mocked(prisma.$transaction).mockRejectedValueOnce(
        new Error('sensitive postgres connection string leaked')
      )
      const dbErrRes = await importCustomEvents({
        events: [
          {
            name: 'DB Error Event',
            track: 'Spa',
            carClassIds: [],
            customCarClasses: ['GT3'],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(dbErrRes).toEqual({
        success: false,
        error: 'Failed to import events. Please try again.',
      })
      expect(revalidatePath).not.toHaveBeenCalled()
    })

    it('persists normalized sportingRuleset and rejects invalid sportingRuleset values', async () => {
      vi.mocked(prisma.carClass.findMany).mockResolvedValueOnce([
        { id: 'cc-gt3', shortName: 'GT3' },
      ] as any)
      vi.mocked(prisma.event.create).mockResolvedValueOnce({
        id: 'evt-ruleset',
        name: 'NEC Custom',
      } as any)

      const okRes = await importCustomEvents({
        events: [
          {
            name: 'NEC Custom',
            track: 'Nürburgring',
            sportingRuleset: 'nec',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(okRes.success).toBe(true)
      expect(prisma.event.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sportingRuleset: 'NEC' }),
        })
      )

      const badRes = await importCustomEvents({
        events: [
          {
            name: 'Bad Ruleset',
            track: 'Spa',
            sportingRuleset: 'INVALID_RULESET',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2027-07-18T12:00:00.000Z'],
          },
        ],
      })
      expect(badRes).toEqual({
        success: false,
        error: 'Event #1: Invalid sporting ruleset selected',
      })
    })
  })

  describe('triggerWeeklyReportAction', () => {
    it('forwards event durationMins to sendWeeklyScheduleNotification', async () => {
      vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
        {
          id: 'evt-sebring',
          name: 'Sebring 12 Hours',
          track: 'Sebring International Raceway',
          durationMins: 720,
          startTime: new Date('2027-03-20T12:00:00Z'),
          endTime: new Date('2027-03-21T00:00:00Z'),
          tempValue: 78,
          precipChance: 10,
          carClasses: [{ name: 'GT3 Class', shortName: 'GT3', alias: null }],
          races: [
            {
              startTime: new Date('2027-03-20T12:00:00Z'),
              registrations: [],
            },
          ],
        },
        {
          id: 'evt-club',
          name: 'Club Race',
          track: 'Limestone',
          durationMins: null,
          startTime: new Date('2027-03-21T12:00:00Z'),
          endTime: new Date('2027-03-21T13:00:00Z'),
          tempValue: null,
          precipChance: null,
          carClasses: [],
          races: [],
        },
      ] as any)
      mockSendWeeklyScheduleNotification.mockResolvedValueOnce(true)
      mockVerifyNotificationsChannel.mockResolvedValueOnce({ name: 'announcements' })
      mockVerifyGuildAccess.mockResolvedValueOnce({ name: 'SRG' })

      const res = await triggerWeeklyReportAction()

      expect(res.success).toBe(true)
      expect(res.count).toBe(2)
      expect(mockSendWeeklyScheduleNotification).toHaveBeenCalledWith([
        expect.objectContaining({
          name: 'Sebring 12 Hours',
          track: 'Sebring International Raceway',
          durationMins: 720,
        }),
        expect.objectContaining({
          name: 'Club Race',
          track: 'Limestone',
          durationMins: null,
        }),
      ])
    })
  })
})
