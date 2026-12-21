import { getCarClassDisplayName } from '@/lib/car-class-utils'
import prisma from '@/lib/prisma'
import { normalizeUpsertRaceResultFields, resolveUpsertWriteFields } from './sync-planner'
import type { UpsertRaceResultInput, UpsertRaceResultOutput } from './types'

function isMutableMap<K, V>(map: ReadonlyMap<K, V> | undefined): map is Map<K, V> {
  return map !== undefined && 'set' in map && typeof map.set === 'function'
}

/**
 * Shared atomic upsert for a single team's result entry within an iRacing subsession.
 * Upserts `RaceResult` by `(subsessionId, iracingTeamId)` and all `RaceResultDriver`
 * entries from `teamEntry.driverResults` (including 0-lap registered drivers), linking
 * `User.iracingCustomerId` -> `userId` and preferring `event.durationMins` over derived
 * subsession duration when available.
 *
 * Exported for reuse across automated sync (#341), CLI backfill, Admin Import (#342),
 * and post-race notifications (#48).
 */
export async function upsertRaceResultFromSubsession(
  input: UpsertRaceResultInput
): Promise<UpsertRaceResultOutput> {
  const {
    subsession,
    teamEntry,
    race,
    event,
    team,
    carClass,
    source,
    userIdByCustId,
    carClassIdByExternalId,
    carClassDisplayNameByExternalId,
    db = prisma,
  } = input

  const normalized = normalizeUpsertRaceResultFields(input)
  const { dedupedDrivers, isValidExternalCarClassId } = normalized

  const txResult = await db.$transaction(async (tx) => {
    let autoCreatedCarClass: { externalId: number; id: string; displayName: string } | null = null

    const existing = await tx.raceResult.findUnique({
      where: {
        subsessionId_iracingTeamId: {
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
        },
      },
      select: {
        id: true,
        raceId: true,
        eventId: true,
        teamId: true,
        carClassId: true,
        eventName: true,
        splitCount: true,
        source: true,
      },
    })

    const created = existing === null

    let resolvedTeamId: string | null
    if (team !== undefined) {
      resolvedTeamId = team?.id ?? null
    } else if (existing?.teamId) {
      resolvedTeamId = existing.teamId
    } else {
      const dbTeam = await tx.team.findUnique({
        where: { iracingTeamId: teamEntry.iracingTeamId },
        select: { id: true },
      })
      resolvedTeamId = dbTeam?.id ?? null
    }

    let resolvedCarClassId: string | null
    if (carClass !== undefined) {
      resolvedCarClassId = carClass?.id ?? null
    } else if (carClassIdByExternalId !== undefined) {
      resolvedCarClassId =
        carClassIdByExternalId.get(teamEntry.carClassId) ?? existing?.carClassId ?? null
    } else if (existing?.carClassId) {
      resolvedCarClassId = existing.carClassId
    } else if (isValidExternalCarClassId) {
      const dbCarClass = await tx.carClass.findUnique({
        where: { externalId: teamEntry.carClassId },
        select: { id: true },
      })
      resolvedCarClassId = dbCarClass?.id ?? null
    } else {
      resolvedCarClassId = null
    }

    if (
      !resolvedCarClassId &&
      carClass === undefined &&
      isValidExternalCarClassId &&
      typeof teamEntry.carClassName === 'string' &&
      teamEntry.carClassName.trim().length > 0 &&
      typeof tx.carClass?.createMany === 'function' &&
      typeof tx.carClass?.findUnique === 'function'
    ) {
      const trimmedClassName = teamEntry.carClassName.trim()
      const trimmedShortName = teamEntry.carClassShortName?.trim() || trimmedClassName
      await tx.carClass.createMany({
        data: [
          {
            externalId: teamEntry.carClassId,
            name: trimmedClassName,
            shortName: trimmedShortName,
          },
        ],
        skipDuplicates: true,
      })
      const persistedCarClass = await tx.carClass.findUnique({
        where: { externalId: teamEntry.carClassId },
        select: { id: true, name: true, shortName: true, alias: true },
      })
      if (persistedCarClass) {
        resolvedCarClassId = persistedCarClass.id
        autoCreatedCarClass = {
          externalId: teamEntry.carClassId,
          id: persistedCarClass.id,
          displayName:
            getCarClassDisplayName({
              alias: persistedCarClass.alias,
              shortName: persistedCarClass.shortName,
              name: persistedCarClass.name ?? trimmedClassName,
            }) || trimmedClassName,
        }
      }
    }

    const writeFields = resolveUpsertWriteFields({
      normalized,
      subsession,
      teamEntry,
      existing,
      race,
      event,
      resolvedTeamId,
      resolvedCarClassId,
      source,
    })

    const raceResult = await tx.raceResult.upsert({
      where: {
        subsessionId_iracingTeamId: {
          subsessionId: subsession.subsessionId,
          iracingTeamId: teamEntry.iracingTeamId,
        },
      },
      create: writeFields.create,
      update: writeFields.update,
    })

    let resolvedUserMap: ReadonlyMap<number, string>
    if (userIdByCustId !== undefined) {
      resolvedUserMap = userIdByCustId
    } else if (dedupedDrivers.length > 0) {
      const matchingUsers = await tx.user.findMany({
        where: {
          iracingCustomerId: {
            in: dedupedDrivers.map((d) => d.custId),
          },
        },
        select: { id: true, iracingCustomerId: true },
      })
      const map = new Map<number, string>()
      for (const user of matchingUsers) {
        if (user.iracingCustomerId !== null) {
          map.set(user.iracingCustomerId, user.id)
        }
      }
      resolvedUserMap = map
    } else {
      resolvedUserMap = new Map()
    }

    const driverCustIds = dedupedDrivers.map((d) => d.custId)
    if (existing) {
      await tx.raceResultDriver.deleteMany({
        where: {
          raceResultId: raceResult.id,
          ...(driverCustIds.length > 0 ? { custId: { notIn: driverCustIds } } : {}),
        },
      })
    }

    for (const driver of dedupedDrivers) {
      const linkedUserId = resolvedUserMap.get(driver.custId) ?? null
      await tx.raceResultDriver.upsert({
        where: {
          raceResultId_custId: {
            raceResultId: raceResult.id,
            custId: driver.custId,
          },
        },
        create: {
          raceResultId: raceResult.id,
          custId: driver.custId,
          userId: linkedUserId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
        update: {
          userId: linkedUserId,
          displayName: driver.displayName,
          lapsComplete: driver.lapsComplete,
          incidents: driver.incidents,
        },
      })
    }

    return {
      output: {
        raceResult,
        created,
        driversCount: dedupedDrivers.length,
      },
      autoCreatedCarClass,
    }
  })

  if (txResult.autoCreatedCarClass) {
    if (isMutableMap(carClassIdByExternalId)) {
      carClassIdByExternalId.set(
        txResult.autoCreatedCarClass.externalId,
        txResult.autoCreatedCarClass.id
      )
    }
    if (txResult.autoCreatedCarClass.displayName && isMutableMap(carClassDisplayNameByExternalId)) {
      carClassDisplayNameByExternalId.set(
        txResult.autoCreatedCarClass.externalId,
        txResult.autoCreatedCarClass.displayName
      )
    }
  }

  return txResult.output
}
