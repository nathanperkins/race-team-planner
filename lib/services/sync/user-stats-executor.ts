import { revalidatePath } from 'next/cache'
import { UserFacingError } from '@/lib/errors'
import type { Prisma } from '@/lib/generated/prisma/client'
import { fetchDriverStats } from '@/lib/iracing'
import prisma from '@/lib/prisma'
import { planUserStatsSync } from './diff-planners'
import { RACER_STATS_SELECT, type SyncUserStatsOptions } from './types'

export async function syncUserStatsInternal(
  userId: string,
  overrideCustomerId?: number,
  options?: SyncUserStatsOptions
): Promise<{ success: true; count: number; changed: boolean }> {
  let customerId = overrideCustomerId
  let existingIracingName: string | null | undefined = options?.preloadedIracingName

  if (!customerId) {
    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { iracingCustomerId: true, iracingName: true },
    })
    customerId = existingUser?.iracingCustomerId ?? undefined
    if (existingIracingName === undefined) {
      existingIracingName = existingUser?.iracingName
    }
  }

  if (!customerId) {
    throw new UserFacingError('User does not have an iRacing Customer ID set.')
  }

  if (isNaN(customerId)) {
    throw new UserFacingError('Invalid iRacing Customer ID.')
  }

  const [memberInfo, existingStatsMap] = await Promise.all([
    fetchDriverStats(customerId),
    options?.preloadedStats !== undefined
      ? Promise.resolve(options.preloadedStats)
      : prisma.racerStats
          .findMany({
            where: { userId },
            select: RACER_STATS_SELECT,
          })
          .then((rows) => new Map(rows.map((row) => [row.categoryId, row]))),
  ])

  if (!memberInfo) {
    throw new UserFacingError('Failed to fetch stats from iRacing.')
  }

  const licenses = Object.values(memberInfo.licenses)
  const plan = planUserStatsSync(
    memberInfo.displayName,
    existingIracingName,
    licenses,
    existingStatsMap
  )

  const writeOps: Array<Prisma.PrismaPromise<unknown>> = []

  if (plan.shouldUpdateName) {
    writeOps.push(
      prisma.user.update({
        where: { id: userId },
        data: { iracingName: memberInfo.displayName },
      })
    )
  }

  for (const lic of plan.changedLicenses) {
    writeOps.push(
      prisma.racerStats.upsert({
        where: {
          userId_categoryId: {
            userId,
            categoryId: lic.categoryId,
          },
        },
        update: {
          category: lic.category,
          irating: lic.irating || 0,
          licenseLevel: lic.licenseLevel,
          licenseGroup: lic.groupId,
          safetyRating: lic.safetyRating,
          cpi: lic.cpi,
          ttRating: lic.ttRating,
          mprNumRaces: lic.mprNumRaces,
          color: lic.color,
          groupName: lic.groupName,
        },
        create: {
          userId,
          categoryId: lic.categoryId,
          category: lic.category,
          irating: lic.irating || 0,
          licenseLevel: lic.licenseLevel,
          licenseGroup: lic.groupId,
          safetyRating: lic.safetyRating,
          cpi: lic.cpi,
          ttRating: lic.ttRating,
          mprNumRaces: lic.mprNumRaces,
          color: lic.color,
          groupName: lic.groupName,
        },
      })
    )
  }

  const changed = plan.hasChanges
  if (writeOps.length === 1) {
    await writeOps[0]
  } else if (writeOps.length > 1) {
    await prisma.$transaction(writeOps)
  }

  if (!options?.skipRosterRevalidate) {
    revalidatePath('/roster')
  }
  if (!options?.skipUnchangedRevalidate || changed) {
    revalidatePath(`/users/${userId}`)
    revalidatePath(`/drivers/${userId}`)
  }

  return { success: true, count: plan.totalLicenses, changed }
}

/**
 * Syncs iRacing stats for a specific user.
 */
export async function syncUserStats(
  userId: string,
  overrideCustomerId?: number,
  options?: SyncUserStatsOptions
) {
  const { success, count } = await syncUserStatsInternal(userId, overrideCustomerId, options)
  return { success, count }
}
