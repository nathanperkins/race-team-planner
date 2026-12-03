import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createCustomEvent, updateCustomEvent } from './actions'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'

vi.mock('@/lib/prisma', () => ({
  default: {
    event: {
      create: vi.fn(),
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
})
