import type { PrismaClient } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  ResultsSyncStatus,
  type RegistrationOutcome,
} from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { REAL_TEAM_WHERE } from './constants'
import {
  planExistingReconciliation,
  planQualificationReconciliation,
  planRegistrationOutcomeUpdates,
} from './qualification'
import { validateDateRange } from './sync-planner'
import type {
  ParticipationQualificationResult,
  PrismaDbOrTx,
  ReconcileDriverLinksResult,
  ReconcileExistingOptions,
  ReconcileExistingResult,
} from './types'

const logger = createLogger('results-sync-service')

export async function loadSrgCustIds(
  db: Pick<PrismaClient, 'user' | 'teamMember'>
): Promise<Set<number>> {
  const [users, teamMembers] = await Promise.all([
    typeof db.user?.findMany === 'function'
      ? db.user.findMany({
          where: { iracingCustomerId: { not: null } },
          select: { iracingCustomerId: true },
        })
      : Promise.resolve([]),
    typeof db.teamMember?.findMany === 'function'
      ? db.teamMember.findMany({
          where: { teams: { some: REAL_TEAM_WHERE } },
          select: { custId: true },
        })
      : Promise.resolve([]),
  ])

  const srgCustIds = new Set<number>()
  for (const user of users ?? []) {
    if (
      user.iracingCustomerId !== null &&
      Number.isSafeInteger(user.iracingCustomerId) &&
      user.iracingCustomerId > 0
    ) {
      srgCustIds.add(user.iracingCustomerId)
    }
  }
  for (const tm of teamMembers ?? []) {
    if (Number.isSafeInteger(tm.custId) && tm.custId > 0) {
      srgCustIds.add(tm.custId)
    }
  }
  return srgCustIds
}

export async function updateRegistrationOutcomesForRaces(
  db: Pick<PrismaClient, 'registration' | 'raceResult'>,
  finalizedRaces: ReadonlyArray<{ id: string; eventId: string }>,
  options?: {
    dryRun?: boolean
    resultOverrides?: ReadonlyMap<string, ParticipationQualificationResult>
  }
): Promise<{
  updatedCount: number
  countsByOutcome: Partial<Record<RegistrationOutcome, number>>
}> {
  if (
    finalizedRaces.length === 0 ||
    typeof db.registration?.findMany !== 'function' ||
    typeof db.registration?.updateMany !== 'function' ||
    typeof db.raceResult?.findMany !== 'function'
  ) {
    return { updatedCount: 0, countsByOutcome: {} }
  }

  const raceIds = Array.from(new Set(finalizedRaces.map((r) => r.id)))
  const eventIds = Array.from(new Set(finalizedRaces.map((r) => r.eventId)))

  const [raceRegistrations, eventRaceResults] = await Promise.all([
    db.registration.findMany({
      where: {
        userId: { not: null },
        raceId: { in: raceIds },
      },
      select: {
        id: true,
        raceId: true,
        userId: true,
        resultOutcome: true,
        user: {
          select: {
            iracingCustomerId: true,
          },
        },
      },
    }),
    db.raceResult.findMany({
      where: {
        OR: [{ raceId: { in: raceIds } }, { eventId: { in: eventIds } }],
      },
      select: {
        id: true,
        raceId: true,
        eventId: true,
        countsForParticipation: true,
        qualificationReason: true,
        drivers: {
          select: {
            userId: true,
            custId: true,
          },
        },
      },
    }),
  ])

  const plan = planRegistrationOutcomeUpdates({
    finalizedRaces,
    raceRegistrations: raceRegistrations ?? [],
    eventRaceResults: eventRaceResults ?? [],
    resultOverrides: options?.resultOverrides,
  })

  if (!options?.dryRun) {
    for (const [outcome, ids] of plan.regIdsByOutcome.entries()) {
      await db.registration.updateMany({
        where: { id: { in: ids } },
        data: { resultOutcome: outcome },
      })
    }
  }

  return {
    updatedCount: plan.updatedCount,
    countsByOutcome: plan.countsByOutcome,
  }
}

/**
 * Refreshes `Registration.resultOutcome` on any finalized (`COMPLETE` or `EXHAUSTED`)
 * races belonging to `eventId` (e.g., after an admin imports results for an event).
 */
export async function refreshFinalizedOutcomesForEvent(
  eventId: string,
  db: PrismaClient = prisma
): Promise<void> {
  if (!eventId || typeof db.race?.findMany !== 'function') {
    return
  }

  const finalizedRaces = await db.race.findMany({
    where: {
      eventId,
      resultsSyncStatus: {
        in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
      },
    },
    select: { id: true, eventId: true },
  })

  if (finalizedRaces && finalizedRaces.length > 0) {
    await updateRegistrationOutcomesForRaces(db, finalizedRaces)
  }
}

export async function reconcileQualificationForResultIds(
  db: PrismaDbOrTx,
  raceResultIds: readonly string[],
  options?: { refreshOutcomesForAll?: boolean }
): Promise<{ upgradedCount: number }> {
  if (
    raceResultIds.length === 0 ||
    typeof db.raceResult?.findMany !== 'function' ||
    typeof db.raceResult?.update !== 'function'
  ) {
    return { upgradedCount: 0 }
  }

  const results = await db.raceResult.findMany({
    where: {
      id: { in: Array.from(new Set(raceResultIds)) },
    },
    select: {
      id: true,
      eventId: true,
      raceId: true,
      countsForParticipation: true,
      qualificationReason: true,
      drivers: {
        select: { custId: true },
      },
    },
  })

  if (!results || results.length === 0) {
    return { upgradedCount: 0 }
  }

  const hasNonSolo = results.some(
    (rr) => rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY
  )
  const srgCustIds = hasNonSolo ? await loadSrgCustIds(db) : new Set<number>()
  const plan = planQualificationReconciliation(results, srgCustIds, {
    refreshOutcomesForAll: options?.refreshOutcomesForAll,
  })

  for (const update of plan.updates) {
    await db.raceResult.update({
      where: { id: update.id },
      data: {
        countsForParticipation: update.countsForParticipation,
        qualificationReason: update.qualificationReason,
      },
    })
  }

  if (
    (plan.affectedEventIds.size > 0 || plan.affectedRaceIds.size > 0) &&
    typeof db.race?.findMany === 'function'
  ) {
    const finalizedRaces = await db.race.findMany({
      where: {
        resultsSyncStatus: {
          in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
        },
        OR: [
          ...(plan.affectedEventIds.size > 0
            ? [{ eventId: { in: Array.from(plan.affectedEventIds) } }]
            : []),
          ...(plan.affectedRaceIds.size > 0
            ? [{ id: { in: Array.from(plan.affectedRaceIds) } }]
            : []),
        ],
      },
      select: { id: true, eventId: true },
    })

    if (finalizedRaces && finalizedRaces.length > 0) {
      await updateRegistrationOutcomesForRaces(db, finalizedRaces)
    }
  }

  return { upgradedCount: plan.upgradedCount }
}

/**
 * Re-evaluates stored non-solo `RaceResult` rows marked `INSUFFICIENT_SRG_DRIVERS`
 * against the latest `srgCustIds` (`User.iracingCustomerId ∪ TeamMember.custId` on
 * non-placeholder SRG teams) without issuing any iRacing API calls, upgrading
 * newly-qualifying rows to `QUALIFIED` and refreshing finalized `Registration.resultOutcome`.
 *
 * Performs a single indexed read and zero writes when no row changes.
 */
export async function reconcileInsufficientQualificationResults(
  db: PrismaClient = prisma
): Promise<{ upgradedCount: number }> {
  if (typeof db.raceResult?.findMany !== 'function') {
    return { upgradedCount: 0 }
  }

  const insufficientResults = await db.raceResult.findMany({
    where: {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    },
    select: {
      id: true,
      eventId: true,
      raceId: true,
      countsForParticipation: true,
      qualificationReason: true,
      drivers: {
        select: { custId: true },
      },
    },
  })

  if (!insufficientResults || insufficientResults.length === 0) {
    return { upgradedCount: 0 }
  }

  const srgCustIds = await loadSrgCustIds(db)
  const plan = planQualificationReconciliation(insufficientResults, srgCustIds, {
    onlyUpgrades: true,
  })

  if (plan.updates.length === 0) {
    return { upgradedCount: 0 }
  }

  const applyUpgrade = async (tx: PrismaDbOrTx): Promise<void> => {
    const qualifyingIds = plan.updates.map((rr) => rr.id)

    if (typeof tx.raceResult?.updateMany === 'function') {
      await tx.raceResult.updateMany({
        where: { id: { in: qualifyingIds } },
        data: {
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        },
      })
    } else if (typeof tx.raceResult?.update === 'function') {
      for (const id of qualifyingIds) {
        await tx.raceResult.update({
          where: { id },
          data: {
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
          },
        })
      }
    }

    if (
      (plan.affectedEventIds.size > 0 || plan.affectedRaceIds.size > 0) &&
      typeof tx.race?.findMany === 'function'
    ) {
      const finalizedRaces = await tx.race.findMany({
        where: {
          resultsSyncStatus: {
            in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
          },
          OR: [
            ...(plan.affectedEventIds.size > 0
              ? [{ eventId: { in: Array.from(plan.affectedEventIds) } }]
              : []),
            ...(plan.affectedRaceIds.size > 0
              ? [{ id: { in: Array.from(plan.affectedRaceIds) } }]
              : []),
          ],
        },
        select: { id: true, eventId: true },
      })

      if (finalizedRaces && finalizedRaces.length > 0) {
        await updateRegistrationOutcomesForRaces(tx, finalizedRaces)
      }
    }
  }

  if (typeof db.$transaction === 'function') {
    await db.$transaction(async (tx) => applyUpgrade(tx))
  } else {
    await applyUpgrade(db)
  }

  return { upgradedCount: plan.updates.length }
}

/**
 * Retroactively links historical `RaceResultDriver` rows to a user when they set
 * or change their `iracingCustomerId`, clears stale `userId` links when they
 * change or remove their `iracingCustomerId`, and re-evaluates qualification and
 * finalized registration outcomes on affected results.
 */
export async function reconcileDriverLinksForUser(
  userId: string,
  iracingCustomerId: number | null,
  db: PrismaClient = prisma
): Promise<ReconcileDriverLinksResult> {
  if (!userId) {
    throw new Error('Invalid userId')
  }

  if (iracingCustomerId === null) {
    const clearLinks = async (tx: PrismaDbOrTx): Promise<ReconcileDriverLinksResult> => {
      const affectedResults =
        typeof tx.raceResult?.findMany === 'function'
          ? await tx.raceResult.findMany({
              where: {
                drivers: { some: { userId } },
              },
              select: { id: true },
            })
          : []

      const unlinked = await tx.raceResultDriver.updateMany({
        where: { userId },
        data: { userId: null },
      })

      if (unlinked.count > 0 && affectedResults && affectedResults.length > 0) {
        await reconcileQualificationForResultIds(
          tx,
          affectedResults.map((r) => r.id),
          { refreshOutcomesForAll: true }
        )
      }

      return { linkedCount: 0, unlinkedCount: unlinked.count }
    }

    return typeof db.$transaction === 'function'
      ? db.$transaction(async (tx) => clearLinks(tx))
      : clearLinks(db)
  }

  if (!Number.isSafeInteger(iracingCustomerId) || iracingCustomerId <= 0) {
    throw new Error(`Invalid iracingCustomerId: ${iracingCustomerId}`)
  }

  return db.$transaction(async (tx) => {
    const affectedResults =
      typeof tx.raceResult?.findMany === 'function'
        ? await tx.raceResult.findMany({
            where: {
              drivers: {
                some: {
                  OR: [
                    { userId, custId: { not: iracingCustomerId } },
                    { custId: iracingCustomerId },
                  ],
                },
              },
            },
            select: { id: true },
          })
        : []

    const unlinked = await tx.raceResultDriver.updateMany({
      where: {
        userId,
        custId: { not: iracingCustomerId },
      },
      data: { userId: null },
    })

    const linked = await tx.raceResultDriver.updateMany({
      where: {
        custId: iracingCustomerId,
        OR: [{ userId: null }, { userId: { not: userId } }],
      },
      data: { userId },
    })

    if ((unlinked.count > 0 || linked.count > 0) && affectedResults && affectedResults.length > 0) {
      await reconcileQualificationForResultIds(
        tx,
        affectedResults.map((r) => r.id),
        { refreshOutcomesForAll: true }
      )
    }

    return {
      linkedCount: linked.count,
      unlinkedCount: unlinked.count,
    }
  })
}

/**
 * Bulk-reconciles any unlinked `RaceResultDriver` rows (`userId: null`) whose `custId`
 * matches a known registered user, and re-evaluates any `INSUFFICIENT_SRG_DRIVERS`
 * results against current SRG team/user membership. Performs zero writes when nothing changes.
 */
export async function reconcileUnlinkedDriverLinks(
  users: ReadonlyArray<{ id: string; iracingCustomerId: number | null }>,
  db: PrismaClient = prisma
): Promise<{ linkedCount: number }> {
  const userIdByCustId = new Map<number, string>()
  for (const user of users) {
    if (
      user.iracingCustomerId !== null &&
      Number.isSafeInteger(user.iracingCustomerId) &&
      user.iracingCustomerId > 0
    ) {
      userIdByCustId.set(user.iracingCustomerId, user.id)
    }
  }

  let linkedCount = 0

  if (userIdByCustId.size > 0) {
    const unlinkedCustIds = await db.raceResultDriver.findMany({
      where: {
        userId: null,
        custId: { in: Array.from(userIdByCustId.keys()) },
      },
      select: { custId: true },
      distinct: ['custId'],
    })

    if (unlinkedCustIds.length > 0) {
      const linkedCustIdsList = unlinkedCustIds.map((r) => r.custId)
      const affectedResults =
        typeof db.raceResult?.findMany === 'function'
          ? await db.raceResult.findMany({
              where: {
                drivers: {
                  some: {
                    custId: { in: linkedCustIdsList },
                  },
                },
              },
              select: { id: true },
            })
          : []

      const updates = unlinkedCustIds
        .map(({ custId }) => {
          const userId = userIdByCustId.get(custId)
          if (!userId) return null
          return db.raceResultDriver.updateMany({
            where: { custId, userId: null },
            data: { userId },
          })
        })
        .filter((op): op is NonNullable<typeof op> => op !== null)

      if (updates.length > 0) {
        const results = updates.length === 1 ? [await updates[0]] : await db.$transaction(updates)
        linkedCount = results.reduce((sum, r) => sum + r.count, 0)

        if (linkedCount > 0 && affectedResults && affectedResults.length > 0) {
          await reconcileQualificationForResultIds(
            db,
            affectedResults.map((r) => r.id),
            { refreshOutcomesForAll: true }
          )
        }
      }
    }
  }

  await reconcileInsufficientQualificationResults(db)

  return { linkedCount }
}

/**
 * Performs a zero-API, idempotent local reconciliation across all stored historical
 * `RaceResultDriver`, `RaceResult`, and finalized `Race` / `Registration` records:
 * 1. Links any unlinked `RaceResultDriver` (`userId: null`) whose `custId` matches a `User`.
 * 2. Re-evaluates `RaceResult.countsForParticipation` & `qualificationReason` against current SRG
 *    membership (including downgrading legacy rows that had `< 2` SRG drivers on deploy).
 * 3. Populates or refreshes `Registration.resultOutcome` on every `COMPLETE` / `EXHAUSTED` race.
 *
 * When `dryRun: true`, computes and logs every pending change without writing to the database.
 */
export async function reconcileExistingRaceResultsAndOutcomes(
  options?: ReconcileExistingOptions
): Promise<ReconcileExistingResult> {
  const startedAt = performance.now()
  const dryRun = options?.dryRun ?? false
  const since = options?.since
  const until = options?.until
  const db = options?.db ?? prisma

  const buildInvalidResult = (error: string): ReconcileExistingResult => ({
    success: false,
    dryRun,
    driverLinksUpdated: 0,
    resultsChecked: 0,
    resultsUpgraded: 0,
    resultsDowngraded: 0,
    resultsReclassified: 0,
    racesChecked: 0,
    outcomesUpdated: 0,
    outcomesByTarget: {},
    durationMs: Math.round(performance.now() - startedAt),
    error,
  })

  const dateValidation = validateDateRange(since, until)
  if (!dateValidation.valid) {
    return buildInvalidResult(dateValidation.error)
  }

  const { startTimeFilter } = dateValidation

  try {
    let driverLinksUpdated = 0
    let resultsChecked = 0
    let resultsUpgraded = 0
    let resultsDowngraded = 0
    let resultsReclassified = 0
    let racesChecked = 0
    let outcomesUpdated = 0
    let outcomesByTarget: Partial<Record<RegistrationOutcome, number>> = {}

    const runWork = async (tx: PrismaDbOrTx): Promise<void> => {
      // Step A: Catch up any unlinked RaceResultDriver rows for registered users
      const users = await tx.user.findMany({
        where: { iracingCustomerId: { not: null } },
        select: { id: true, iracingCustomerId: true },
      })
      const userIdByCustId = new Map<number, string>()
      for (const user of users) {
        if (
          user.iracingCustomerId !== null &&
          Number.isSafeInteger(user.iracingCustomerId) &&
          user.iracingCustomerId > 0
        ) {
          userIdByCustId.set(user.iracingCustomerId, user.id)
        }
      }

      if (userIdByCustId.size > 0) {
        const unlinkedDrivers = await tx.raceResultDriver.findMany({
          where: {
            userId: null,
            custId: { in: Array.from(userIdByCustId.keys()) },
            ...(startTimeFilter ? { raceResult: { startTime: startTimeFilter } } : {}),
          },
          select: { id: true, custId: true },
        })

        const driverIdsByUserId = new Map<string, string[]>()
        for (const driver of unlinkedDrivers) {
          const matchedUserId = userIdByCustId.get(driver.custId)
          if (!matchedUserId) continue
          driverLinksUpdated += 1
          const ids = driverIdsByUserId.get(matchedUserId)
          if (ids) {
            ids.push(driver.id)
          } else {
            driverIdsByUserId.set(matchedUserId, [driver.id])
          }
        }

        if (!dryRun) {
          for (const [userId, ids] of driverIdsByUserId.entries()) {
            await tx.raceResultDriver.updateMany({
              where: { id: { in: ids }, userId: null },
              data: { userId },
            })
          }
        }
      }

      // Step B: Re-evaluate RaceResult qualification against current SRG membership
      const srgCustIds = await loadSrgCustIds(tx)
      const storedResults = await tx.raceResult.findMany({
        where: startTimeFilter ? { startTime: startTimeFilter } : undefined,
        select: {
          id: true,
          subsessionId: true,
          iracingTeamId: true,
          eventName: true,
          startTime: true,
          countsForParticipation: true,
          qualificationReason: true,
          drivers: {
            select: { custId: true },
          },
        },
      })

      resultsChecked = storedResults.length
      const plan = planExistingReconciliation(storedResults, srgCustIds)
      resultsUpgraded = plan.resultsUpgraded
      resultsDowngraded = plan.resultsDowngraded
      resultsReclassified = plan.resultsReclassified

      for (const change of plan.changes) {
        logger.info(
          {
            dryRun,
            subsessionId: change.subsessionId,
            eventName: change.eventName,
            startTime: change.startTime,
            fromReason: change.fromReason,
            toReason: change.toReason,
          },
          `${dryRun ? '[DRY RUN] ' : ''}Reconciling RaceResult qualification: ${change.eventName} (subsession ${change.subsessionId}: ${change.fromReason} -> ${change.toReason})`
        )
      }

      if (!dryRun) {
        for (const [targetReason, ids] of plan.resultIdsByTarget.entries()) {
          await tx.raceResult.updateMany({
            where: { id: { in: ids } },
            data: {
              countsForParticipation: targetReason === ParticipationQualification.QUALIFIED,
              qualificationReason: targetReason,
            },
          })
        }
      }

      // Step C: Populate / refresh Registration.resultOutcome across finalized races
      const finalizedRaces = await tx.race.findMany({
        where: {
          resultsSyncStatus: {
            in: [ResultsSyncStatus.COMPLETE, ResultsSyncStatus.EXHAUSTED],
          },
          ...(startTimeFilter ? { startTime: startTimeFilter } : {}),
        },
        select: { id: true, eventId: true },
      })

      racesChecked = finalizedRaces.length
      const outcomeSummary = await updateRegistrationOutcomesForRaces(tx, finalizedRaces, {
        dryRun,
        resultOverrides: dryRun ? plan.resultOverrides : undefined,
      })
      outcomesUpdated = outcomeSummary.updatedCount
      outcomesByTarget = outcomeSummary.countsByOutcome
    }

    if (!dryRun && typeof db.$transaction === 'function') {
      await db.$transaction(async (tx) => runWork(tx))
    } else {
      await runWork(db)
    }

    return {
      success: true,
      dryRun,
      driverLinksUpdated,
      resultsChecked,
      resultsUpgraded,
      resultsDowngraded,
      resultsReclassified,
      racesChecked,
      outcomesUpdated,
      outcomesByTarget,
      durationMs: Math.round(performance.now() - startedAt),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error({ err: error, dryRun }, 'Zero-API race results reconciliation failed')
    return {
      success: false,
      dryRun,
      driverLinksUpdated: 0,
      resultsChecked: 0,
      resultsUpgraded: 0,
      resultsDowngraded: 0,
      resultsReclassified: 0,
      racesChecked: 0,
      outcomesUpdated: 0,
      outcomesByTarget: {},
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    }
  }
}
