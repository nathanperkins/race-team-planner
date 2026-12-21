import { ParticipationQualification, RegistrationOutcome } from '@/lib/generated/prisma/enums'
import { DENTISTRY_THRESHOLDS, getPodiumTier } from '@/lib/trophy-utils'
import { DENTISTRY_DURATION_ROUND_MINS, MAX_PG_INT32 } from './constants'
import type {
  ExistingReconciliationCandidate,
  ExistingReconciliationChange,
  ExistingReconciliationPlan,
  OutcomeRaceResultRef,
  ParticipationQualificationResult,
  QualificationReconciliationCandidate,
  QualificationReconciliationChange,
  QualificationReconciliationPlan,
  RegistrationOutcomeCandidate,
  RegistrationOutcomeUpdatePlan,
  SplitBackfillCandidate,
  SplitBackfillQueueItem,
} from './types'

/**
 * Evaluates whether an iRacing result entry counts toward SRG participation
 * (Hall of Fame, Trophy Room, Events results, Roster completed counts).
 *
 * Rules:
 * - Solo entries (`!isTeamEvent`) never qualify (`SOLO_ENTRY`).
 * - Single-driver entries in team-enabled iRacing series that allow min-1 driver
 *   (e.g. Production Endurance Challenge, GT Endurance, NEC) also classify as `SOLO_ENTRY`.
 * - Multi-driver team entries require >= 2 distinct SRG drivers (`custId > 0 && srgCustIds.has(custId)`),
 *   including 0-lap registered drivers (rule 2B).
 * - Multi-driver team entries with < 2 distinct SRG drivers are still stored with
 *   `countsForParticipation = false` and `INSUFFICIENT_SRG_DRIVERS`.
 */
export function evaluateParticipationQualification(
  isTeamEvent: boolean,
  driverResults: readonly { custId: number }[],
  srgCustIds: ReadonlySet<number>
): ParticipationQualificationResult {
  if (!isTeamEvent) {
    return {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    }
  }

  const distinctAllCustIds = new Set<number>()
  const distinctSrgCustIds = new Set<number>()
  for (const driver of driverResults) {
    if (Number.isSafeInteger(driver.custId) && driver.custId > 0) {
      distinctAllCustIds.add(driver.custId)
      if (srgCustIds.has(driver.custId)) {
        distinctSrgCustIds.add(driver.custId)
      }
    }
  }

  if (distinctAllCustIds.size === 1) {
    return {
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    }
  }

  if (distinctSrgCustIds.size >= 2) {
    return {
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
    }
  }

  return {
    countsForParticipation: false,
    qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
  }
}

/**
 * Computes the authoritative `RegistrationOutcome` for a single user registration
 * when its race is finalized (`COMPLETE` or `EXHAUSTED` with no fetch errors).
 *
 * Returns one of the 4 finalized outcomes (`VERIFIED`, `SOLO_RACE`,
 * `NO_SRG_TEAMMATE`, `DNS`).
 */
export function computeRegistrationOutcome(params: {
  raceId: string
  eventId: string
  userId: string
  iracingCustomerId: number | null
  eventRaceResults: readonly OutcomeRaceResultRef[]
}): RegistrationOutcome {
  const { raceId, eventId, userId, iracingCustomerId, eventRaceResults } = params

  const matchesDriver = (rr: OutcomeRaceResultRef): boolean =>
    rr.drivers.some(
      (driver) =>
        driver.userId === userId ||
        (iracingCustomerId !== null && driver.custId === iracingCustomerId)
    )

  const matchesRaceOrEvent = (rr: OutcomeRaceResultRef): boolean =>
    rr.raceId === raceId || rr.eventId === eventId

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        (rr.qualificationReason === ParticipationQualification.QUALIFIED ||
          rr.countsForParticipation) &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.VERIFIED
  }

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        rr.qualificationReason === ParticipationQualification.SOLO_ENTRY &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.SOLO_RACE
  }

  if (
    eventRaceResults.some(
      (rr) =>
        matchesRaceOrEvent(rr) &&
        rr.qualificationReason === ParticipationQualification.INSUFFICIENT_SRG_DRIVERS &&
        matchesDriver(rr)
    )
  ) {
    return RegistrationOutcome.NO_SRG_TEAMMATE
  }

  return RegistrationOutcome.DNS
}

/**
 * Groups finalized race registrations whose computed `RegistrationOutcome` differs
 * from their persisted `resultOutcome`.
 */
export function planRegistrationOutcomeUpdates(params: {
  finalizedRaces: ReadonlyArray<{ id: string; eventId: string }>
  raceRegistrations: readonly RegistrationOutcomeCandidate[]
  eventRaceResults: readonly OutcomeRaceResultRef[]
  resultOverrides?: ReadonlyMap<string, ParticipationQualificationResult>
}): RegistrationOutcomeUpdatePlan {
  const { finalizedRaces, raceRegistrations, eventRaceResults, resultOverrides } = params
  const regsByRaceId = new Map<string, RegistrationOutcomeCandidate[]>()

  for (const reg of raceRegistrations) {
    if (!reg.userId) continue

    let raceRegs = regsByRaceId.get(reg.raceId)
    if (!raceRegs) {
      raceRegs = []
      regsByRaceId.set(reg.raceId, raceRegs)
    }
    raceRegs.push(reg)
  }

  const regIdsByOutcome = new Map<RegistrationOutcome, string[]>()

  for (const race of finalizedRaces) {
    const raceRegs = regsByRaceId.get(race.id)
    if (!raceRegs || raceRegs.length === 0) continue

    const scopedResults = eventRaceResults
      .filter((rr) => rr.raceId === race.id || rr.eventId === race.eventId)
      .map((rr) => {
        const override = resultOverrides?.get(rr.id)
        return override
          ? {
              ...rr,
              countsForParticipation: override.countsForParticipation,
              qualificationReason: override.qualificationReason,
            }
          : rr
      })

    for (const reg of raceRegs) {
      if (!reg.userId) continue
      const outcome = computeRegistrationOutcome({
        raceId: race.id,
        eventId: race.eventId,
        userId: reg.userId,
        iracingCustomerId: reg.user?.iracingCustomerId ?? null,
        eventRaceResults: scopedResults,
      })

      if (reg.resultOutcome !== outcome) {
        const list = regIdsByOutcome.get(outcome)
        if (list) {
          list.push(reg.id)
        } else {
          regIdsByOutcome.set(outcome, [reg.id])
        }
      }
    }
  }

  let updatedCount = 0
  const countsByOutcome: Partial<Record<RegistrationOutcome, number>> = {}
  for (const [outcome, ids] of regIdsByOutcome.entries()) {
    updatedCount += ids.length
    countsByOutcome[outcome] = ids.length
  }

  return { regIdsByOutcome, updatedCount, countsByOutcome }
}

/**
 * Plans qualification updates and affected event/race scopes for stored `RaceResult`
 * rows without mutating the database.
 */
export function planQualificationReconciliation(
  results: readonly QualificationReconciliationCandidate[],
  srgCustIds: ReadonlySet<number>,
  options?: { refreshOutcomesForAll?: boolean; onlyUpgrades?: boolean }
): QualificationReconciliationPlan {
  const updates: QualificationReconciliationChange[] = []
  const affectedEventIds = new Set<string>()
  const affectedRaceIds = new Set<string>()
  let upgradedCount = 0

  for (const rr of results) {
    let qualificationChanged = false
    if (rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY) {
      const evalRes = evaluateParticipationQualification(true, rr.drivers, srgCustIds)
      const isUpgrade =
        evalRes.countsForParticipation &&
        evalRes.qualificationReason === ParticipationQualification.QUALIFIED
      const changed =
        evalRes.countsForParticipation !== rr.countsForParticipation ||
        evalRes.qualificationReason !== rr.qualificationReason

      if (options?.onlyUpgrades ? isUpgrade : changed) {
        updates.push({
          id: rr.id,
          eventId: rr.eventId,
          raceId: rr.raceId,
          countsForParticipation: evalRes.countsForParticipation,
          qualificationReason: evalRes.qualificationReason,
        })
        qualificationChanged = true
        if (evalRes.qualificationReason === ParticipationQualification.QUALIFIED) {
          upgradedCount += 1
        }
      }
    }

    if (qualificationChanged || options?.refreshOutcomesForAll) {
      if (rr.eventId) affectedEventIds.add(rr.eventId)
      if (rr.raceId) affectedRaceIds.add(rr.raceId)
    }
  }

  return { updates, upgradedCount, affectedEventIds, affectedRaceIds }
}

/**
 * Plans zero-API reconciliation across all stored `RaceResult` rows, preserving
 * negative real iRacing team IDs (`iracingTeamId < 0`) as the team-event discriminator.
 */
export function planExistingReconciliation(
  storedResults: readonly ExistingReconciliationCandidate[],
  srgCustIds: ReadonlySet<number>
): ExistingReconciliationPlan {
  const resultOverrides = new Map<string, ParticipationQualificationResult>()
  const resultIdsByTarget = new Map<ParticipationQualification, string[]>()
  const changes: ExistingReconciliationChange[] = []
  let resultsUpgraded = 0
  let resultsDowngraded = 0
  let resultsReclassified = 0

  for (const rr of storedResults) {
    const isTeamEvent =
      rr.qualificationReason !== ParticipationQualification.SOLO_ENTRY && rr.iracingTeamId < 0
    const evalRes = evaluateParticipationQualification(isTeamEvent, rr.drivers, srgCustIds)

    if (
      evalRes.countsForParticipation !== rr.countsForParticipation ||
      evalRes.qualificationReason !== rr.qualificationReason
    ) {
      resultOverrides.set(rr.id, evalRes)
      if (evalRes.countsForParticipation && !rr.countsForParticipation) {
        resultsUpgraded += 1
      } else if (!evalRes.countsForParticipation && rr.countsForParticipation) {
        resultsDowngraded += 1
      } else {
        resultsReclassified += 1
      }

      const bucket = resultIdsByTarget.get(evalRes.qualificationReason)
      if (bucket) {
        bucket.push(rr.id)
      } else {
        resultIdsByTarget.set(evalRes.qualificationReason, [rr.id])
      }

      changes.push({
        id: rr.id,
        subsessionId: rr.subsessionId,
        eventName: rr.eventName,
        startTime: rr.startTime,
        fromReason: rr.qualificationReason,
        toReason: evalRes.qualificationReason,
      })
    }
  }

  return {
    resultOverrides,
    resultIdsByTarget,
    changes,
    resultsUpgraded,
    resultsDowngraded,
    resultsReclassified,
  }
}

export function normalizeSplitCount(value: number | null | undefined): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_PG_INT32
    ? value
    : null
}

/**
 * Checks whether a finished, non-disqualified, qualifying `RaceResult` is eligible
 * for a Podium or Dentistry trophy. Uses the inclusive 5-minute-ceiled duration
 * rule so boundary Dentistry finishes are backfilled consistently.
 */
export function isTrophySplitBackfillCandidate(row: {
  isFinished: boolean
  isDisqualified: boolean
  finishPositionInClass: number
  incidents: number
  raceDurationMins: number | null
}): boolean {
  if (!row.isFinished || row.isDisqualified) return false
  if (getPodiumTier(row) !== null) return true
  if (
    row.raceDurationMins == null ||
    !Number.isFinite(row.raceDurationMins) ||
    row.raceDurationMins <= 0 ||
    !Number.isFinite(row.incidents) ||
    row.incidents < 0
  ) {
    return false
  }
  const effectiveDurationMins =
    Math.ceil(row.raceDurationMins / DENTISTRY_DURATION_ROUND_MINS) * DENTISTRY_DURATION_ROUND_MINS
  return row.incidents * 60 <= DENTISTRY_THRESHOLDS.BRONZE * effectiveDurationMins
}

/**
 * Filters trophy-eligible split-count backfill candidates and deduplicates them
 * by `subsessionId` while preserving encounter order.
 */
export function planSplitCountBackfillQueue(rawCandidates: readonly SplitBackfillCandidate[]): {
  trophyCandidates: SplitBackfillCandidate[]
  queue: SplitBackfillQueueItem[]
} {
  const trophyCandidates = rawCandidates.filter(isTrophySplitBackfillCandidate)
  const subsessionsById = new Map<number, SplitBackfillQueueItem>()

  for (const row of trophyCandidates) {
    const existing = subsessionsById.get(row.subsessionId)
    if (existing) {
      existing.rowCount += 1
    } else {
      subsessionsById.set(row.subsessionId, {
        subsessionId: row.subsessionId,
        rowCount: 1,
        eventName: row.eventName,
      })
    }
  }

  return {
    trophyCandidates,
    queue: Array.from(subsessionsById.values()),
  }
}
