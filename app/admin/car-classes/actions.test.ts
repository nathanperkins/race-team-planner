import { beforeEach, describe, expect, it, vi } from 'vitest'
import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { MAX_CAR_CLASS_ALIAS_LENGTH } from '@/lib/car-class-utils'
import prisma from '@/lib/prisma'
import { getAdminCarClasses, updateCarClassAlias } from './actions'

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    carClass: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}))

describe('admin car-classes actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(verifyAdminSession).mockResolvedValue({
      authorized: true,
      user: { id: 'admin-1', role: 'ADMIN' },
    } as never)
  })

  describe('getAdminCarClasses', () => {
    it('rejects unauthorized callers', async () => {
      vi.mocked(verifyAdminSession).mockResolvedValue({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      } as never)

      await expect(getAdminCarClasses()).rejects.toThrow('Unauthorized')
      expect(prisma.carClass.findMany).not.toHaveBeenCalled()
    })

    it('filters to used car classes by default and computes usage counts', async () => {
      vi.mocked(prisma.carClass.findMany).mockResolvedValue([
        {
          id: 'cc-1',
          externalId: 2708,
          name: 'GT3 Class',
          shortName: 'GT3',
          alias: 'GT3',
          _count: { events: 2, registrations: 5, raceTeams: 1, raceResults: 3 },
        },
      ] as never)

      const result = await getAdminCarClasses()

      expect(prisma.carClass.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { alias: { not: null } },
              { events: { some: {} } },
              { registrations: { some: {} } },
              { raceTeams: { some: {} } },
              { raceResults: { some: {} } },
            ],
          },
        })
      )
      expect(result).toEqual([
        {
          id: 'cc-1',
          externalId: 2708,
          name: 'GT3 Class',
          shortName: 'GT3',
          alias: 'GT3',
          usageCount: 11,
          eventCount: 2,
          registrationCount: 5,
          raceTeamCount: 1,
          raceResultCount: 3,
        },
      ])
    })

    it('returns all car classes when includeUnused is true', async () => {
      vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as never)

      await getAdminCarClasses({ includeUnused: true })

      expect(prisma.carClass.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: undefined,
        })
      )
    })
  })

  describe('updateCarClassAlias', () => {
    it('rejects non-admin callers', async () => {
      vi.mocked(verifyAdminSession).mockResolvedValue({
        authorized: false,
        status: 401,
        error: 'Unauthorized',
      } as never)

      await expect(updateCarClassAlias('cc-1', 'GT3')).rejects.toThrow('Unauthorized')
      expect(prisma.carClass.update).not.toHaveBeenCalled()
    })

    it('rejects invalid IDs, control characters/newlines, and aliases exceeding 50 chars while allowing exact 50 chars', async () => {
      await expect(updateCarClassAlias('../bad', 'GT3')).rejects.toThrow('Invalid car class ID')
      await expect(updateCarClassAlias('cc-1', 'GT3\nClass')).rejects.toThrow(
        'Alias cannot contain line breaks or control characters'
      )
      await expect(updateCarClassAlias('cc-1', 'GT3\r\n')).rejects.toThrow(
        'Alias cannot contain line breaks or control characters'
      )
      await expect(updateCarClassAlias('cc-1', 'GT3\tClass')).rejects.toThrow(
        'Alias cannot contain line breaks or control characters'
      )
      await expect(updateCarClassAlias('cc-1', 'GT3\u0000')).rejects.toThrow(
        'Alias cannot contain line breaks or control characters'
      )
      await expect(
        updateCarClassAlias('cc-1', 'X'.repeat(MAX_CAR_CLASS_ALIAS_LENGTH + 1))
      ).rejects.toThrow(`Alias must be ${MAX_CAR_CLASS_ALIAS_LENGTH} characters or fewer`)
      expect(prisma.carClass.update).not.toHaveBeenCalled()

      const exact50 = 'X'.repeat(MAX_CAR_CLASS_ALIAS_LENGTH)
      vi.mocked(prisma.carClass.findUnique).mockResolvedValueOnce({ id: 'cc-1' } as never)
      vi.mocked(prisma.carClass.update).mockResolvedValueOnce({
        id: 'cc-1',
        externalId: 4011,
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: exact50,
      } as never)
      const saved = await updateCarClassAlias('cc-1', exact50)
      expect(saved.alias).toBe(exact50)
    })

    it('throws when car class does not exist', async () => {
      vi.mocked(prisma.carClass.findUnique).mockResolvedValue(null as never)

      await expect(updateCarClassAlias('cc-missing', 'GT3')).rejects.toThrow('Car class not found')
      expect(prisma.carClass.update).not.toHaveBeenCalled()
    })

    it('trims and saves alias and revalidates affected paths', async () => {
      vi.mocked(prisma.carClass.findUnique).mockResolvedValue({ id: 'cc-1' } as never)
      vi.mocked(prisma.carClass.update).mockResolvedValue({
        id: 'cc-1',
        externalId: 4011,
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: 'GT3',
      } as never)

      const updated = await updateCarClassAlias('cc-1', '  GT3  ')

      expect(prisma.carClass.update).toHaveBeenCalledWith({
        where: { id: 'cc-1' },
        data: { alias: 'GT3' },
        select: {
          id: true,
          externalId: true,
          name: true,
          shortName: true,
          alias: true,
        },
      })
      expect(updated.alias).toBe('GT3')
      expect(revalidatePath).toHaveBeenCalledWith('/')
      expect(revalidatePath).toHaveBeenCalledWith('/admin')
      expect(revalidatePath).toHaveBeenCalledWith('/events')
      expect(revalidatePath).toHaveBeenCalledWith('/trophy-room')
      expect(revalidatePath).toHaveBeenCalledWith('/users', 'layout')
      expect(revalidatePath).toHaveBeenCalledWith('/drivers', 'layout')
    })

    it('clears alias when given empty or whitespace-only string or null', async () => {
      vi.mocked(prisma.carClass.findUnique).mockResolvedValue({ id: 'cc-1' } as never)
      vi.mocked(prisma.carClass.update).mockResolvedValue({
        id: 'cc-1',
        externalId: 4011,
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: null,
      } as never)

      await updateCarClassAlias('cc-1', '   ')
      expect(prisma.carClass.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cc-1' },
          data: { alias: null },
        })
      )

      await updateCarClassAlias('cc-1', null)
      expect(prisma.carClass.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'cc-1' },
          data: { alias: null },
        })
      )
    })
  })
})
