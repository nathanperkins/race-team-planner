'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { verifyAdminSession } from '@/lib/auth-guards'
import { MAX_CAR_CLASS_ALIAS_LENGTH, hasCarClassAliasControlChars } from '@/lib/car-class-utils'
import prisma from '@/lib/prisma'
import { isValidRouteId } from '@/lib/validation'

export interface AdminCarClassItem {
  id: string
  externalId: number
  name: string
  shortName: string
  alias: string | null
  usageCount: number
  eventCount: number
  registrationCount: number
  raceTeamCount: number
  raceResultCount: number
}

const updateCarClassAliasSchema = z.object({
  id: z.string().refine(isValidRouteId, 'Invalid car class ID'),
  alias: z
    .string()
    .refine(
      (val) => !hasCarClassAliasControlChars(val),
      'Alias cannot contain line breaks or control characters'
    )
    .transform((val) => val.trim())
    .refine(
      (val) => val.length <= MAX_CAR_CLASS_ALIAS_LENGTH,
      `Alias must be ${MAX_CAR_CLASS_ALIAS_LENGTH} characters or fewer`
    )
    .transform((val) => (val.length > 0 ? val : null))
    .nullable()
    .optional()
    .transform((val) => val ?? null),
})

export async function getAdminCarClasses(options?: {
  includeUnused?: boolean
}): Promise<AdminCarClassItem[]> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  const includeUnused = Boolean(options?.includeUnused)

  const carClasses = await prisma.carClass.findMany({
    where: includeUnused
      ? undefined
      : {
          OR: [
            { alias: { not: null } },
            { events: { some: {} } },
            { registrations: { some: {} } },
            { raceTeams: { some: {} } },
            { raceResults: { some: {} } },
          ],
        },
    select: {
      id: true,
      externalId: true,
      name: true,
      shortName: true,
      alias: true,
      _count: {
        select: {
          events: true,
          registrations: true,
          raceTeams: true,
          raceResults: true,
        },
      },
    },
    orderBy: [{ name: 'asc' }, { externalId: 'asc' }],
  })

  return carClasses.map((cc) => {
    const eventCount = cc._count.events
    const registrationCount = cc._count.registrations
    const raceTeamCount = cc._count.raceTeams
    const raceResultCount = cc._count.raceResults
    return {
      id: cc.id,
      externalId: cc.externalId,
      name: cc.name,
      shortName: cc.shortName,
      alias: cc.alias,
      usageCount: eventCount + registrationCount + raceTeamCount + raceResultCount,
      eventCount,
      registrationCount,
      raceTeamCount,
      raceResultCount,
    }
  })
}

export async function updateCarClassAlias(id: string, alias: string | null) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  const parsed = updateCarClassAliasSchema.safeParse({ id, alias })
  if (!parsed.success) {
    const firstError = parsed.error.issues[0]?.message ?? 'Invalid car class alias input'
    throw new Error(firstError)
  }

  const existing = await prisma.carClass.findUnique({
    where: { id: parsed.data.id },
    select: { id: true },
  })

  if (!existing) {
    throw new Error('Car class not found')
  }

  const updated = await prisma.carClass.update({
    where: { id: parsed.data.id },
    data: { alias: parsed.data.alias },
    select: {
      id: true,
      externalId: true,
      name: true,
      shortName: true,
      alias: true,
    },
  })

  revalidatePath('/')
  revalidatePath('/admin')
  revalidatePath('/events')
  revalidatePath('/trophy-room')
  revalidatePath('/users', 'layout')
  revalidatePath('/drivers', 'layout')

  return updated
}
