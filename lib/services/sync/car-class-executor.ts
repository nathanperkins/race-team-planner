import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { mapWithConcurrency } from '@/lib/concurrency'
import type { IRacingCarClass } from '@/lib/iracing'
import prisma from '@/lib/prisma'
import {
  deduplicateCarClasses,
  planCarClassSyncFromMap,
  reconcileCreatedCarClasses,
} from './diff-planners'
import { SYNC_DB_CONCURRENCY } from './types'

/**
 * Syncs CarClass rows using a single batch lookup, skipping unchanged rows,
 * batch-inserting new rows via createMany, and updating modified rows with
 * bounded concurrency.
 */
export async function syncCarClasses(externalCarClasses: readonly IRacingCarClass[]): Promise<{
  carClassMap: Map<number, string>
  carClassNameByExternalId: Map<number, string>
  createdCount: number
  updatedCount: number
  unchangedCount: number
}> {
  const { uniqueByExternalId, carClassNameByExternalId: initialNames } =
    deduplicateCarClasses(externalCarClasses)

  if (uniqueByExternalId.size === 0) {
    return {
      carClassMap: new Map<number, string>(),
      carClassNameByExternalId: initialNames,
      createdCount: 0,
      updatedCount: 0,
      unchangedCount: 0,
    }
  }

  const externalIds = Array.from(uniqueByExternalId.keys())
  const existingRows = await prisma.carClass.findMany({
    where: { externalId: { in: externalIds } },
    select: { id: true, externalId: true, name: true, shortName: true, alias: true },
  })

  const plan = planCarClassSyncFromMap(uniqueByExternalId, initialNames, existingRows)
  let { carClassMap, carClassNameByExternalId, toUpdate } = plan
  const { toCreate, unchangedCount } = plan

  let createdCount = 0
  if (toCreate.length > 0) {
    await prisma.carClass.createMany({
      data: toCreate.map((carClass) => ({
        externalId: carClass.carClassId,
        name: carClass.name,
        shortName: carClass.shortName,
      })),
      skipDuplicates: true,
    })

    const createdRows = await prisma.carClass.findMany({
      where: { externalId: { in: toCreate.map((c) => c.carClassId) } },
      select: { id: true, externalId: true, name: true, shortName: true, alias: true },
    })

    const reconciled = reconcileCreatedCarClasses(
      toCreate,
      createdRows,
      carClassMap,
      carClassNameByExternalId,
      toUpdate
    )
    carClassMap = reconciled.carClassMap
    carClassNameByExternalId = reconciled.carClassNameByExternalId
    toUpdate = reconciled.toUpdate
    createdCount = reconciled.createdCount
  }

  if (toUpdate.length > 0) {
    const upserted = await mapWithConcurrency(toUpdate, SYNC_DB_CONCURRENCY, (carClass) =>
      prisma.carClass.upsert({
        where: { externalId: carClass.carClassId },
        update: {
          name: carClass.name,
          shortName: carClass.shortName,
        },
        create: {
          externalId: carClass.carClassId,
          name: carClass.name,
          shortName: carClass.shortName,
        },
        select: { id: true, externalId: true, alias: true },
      })
    )
    for (const row of upserted) {
      carClassMap.set(row.externalId, row.id)
      const incoming = uniqueByExternalId.get(row.externalId)
      if (incoming) {
        carClassNameByExternalId.set(
          row.externalId,
          getCarClassDisplayName({
            alias: row.alias,
            shortName: incoming.shortName,
            name: incoming.name,
          })
        )
      }
    }
  }

  return {
    carClassMap,
    carClassNameByExternalId,
    createdCount,
    updatedCount: toUpdate.length,
    unchangedCount,
  }
}
