import type { Prisma, RaceResult, RaceResultDriver } from '@/lib/generated/prisma/client'
import { ParticipationQualification, RaceResultSource } from '@/lib/generated/prisma/enums'
import { type SeedDb, nextFactorySeq } from './club'

const DEFAULT_RESULT_START = new Date('2026-06-01T14:00:00.000Z')

// ---------------------------------------------------------------------------
// Driver Reference Helpers (eliminates repeated { custId, userId, displayName } blocks)
// ---------------------------------------------------------------------------

export interface SeedDriverRef {
  readonly custId: number
  readonly userId: string | null
  readonly displayName: string
}

export interface RaceResultDriverSpec {
  custId: number
  userId: string | null
  displayName: string
  lapsComplete: number
  incidents: number
}

export interface SeedUserIdentity {
  id: string
  iracingCustomerId: number | null
  iracingName: string | null
  name: string | null
}

/**
 * Builds an immutable driver reference from a seeded/created User record.
 */
export function fromSeedUser(user: SeedUserIdentity): SeedDriverRef {
  if (user.iracingCustomerId === null) {
    throw new Error(`Seed user ${user.id} is missing iracingCustomerId`)
  }
  return {
    custId: user.iracingCustomerId,
    userId: user.id,
    displayName: user.iracingName ?? user.name ?? user.id,
  }
}

/**
 * Builds an immutable driver reference for an unregistered iRacing guest driver.
 */
export function guestDriver(custId: number, displayName: string): SeedDriverRef {
  return {
    custId,
    userId: null,
    displayName,
  }
}

/**
 * Combines a reusable driver reference with per-race stint totals without mutating `ref`.
 */
export function driverStint(
  ref: SeedDriverRef,
  lapsComplete: number,
  incidents: number
): RaceResultDriverSpec {
  return {
    custId: ref.custId,
    userId: ref.userId,
    displayName: ref.displayName,
    lapsComplete,
    incidents,
  }
}

// ---------------------------------------------------------------------------
// RaceResult
// ---------------------------------------------------------------------------

export interface RaceResultFields {
  subsessionId: number
  iracingTeamId: number
  raceId: string | null
  eventId: string | null
  teamId: string | null
  carClassId: string | null
  eventName: string
  seriesName: string
  trackName: string
  trackConfig: string | null
  carClassName: string
  teamName: string
  startTime: Date
  raceDurationMins: number | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  splitCount?: number | null
  strengthOfField: number
  lapsComplete: number
  incidents: number
  reasonOut: string | null
  reasonOutId: number | null
  isDisqualified: boolean
  isFinished: boolean
  isOfficial?: boolean
  countsForParticipation: boolean
  qualificationReason: ParticipationQualification
  source: RaceResultSource
}

export interface RaceResultFactoryInput extends Partial<RaceResultFields> {
  id?: string
}

export interface RaceResultWithDriversSpec extends RaceResultFields {
  drivers: readonly RaceResultDriverSpec[]
}

export function buildRaceResultCreateInput(
  overrides: RaceResultFactoryInput = {}
): Prisma.RaceResultUncheckedCreateInput {
  const seq = nextFactorySeq()
  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    subsessionId: overrides.subsessionId ?? 92000000 + seq,
    // Real iRacing team IDs are negative integers.
    iracingTeamId: overrides.iracingTeamId ?? -900000 - seq,
    raceId: overrides.raceId !== undefined ? overrides.raceId : null,
    eventId: overrides.eventId !== undefined ? overrides.eventId : null,
    teamId: overrides.teamId !== undefined ? overrides.teamId : null,
    carClassId: overrides.carClassId !== undefined ? overrides.carClassId : null,
    eventName: overrides.eventName ?? `Factory Endurance ${seq}`,
    seriesName: overrides.seriesName ?? 'iRacing Endurance Series',
    trackName: overrides.trackName ?? 'Road Atlanta',
    trackConfig: overrides.trackConfig !== undefined ? overrides.trackConfig : 'Full Course',
    carClassName: overrides.carClassName ?? 'GT3',
    teamName: overrides.teamName ?? `Factory Team ${seq}`,
    startTime: overrides.startTime ?? DEFAULT_RESULT_START,
    raceDurationMins: overrides.raceDurationMins !== undefined ? overrides.raceDurationMins : 360,
    finishPosition: overrides.finishPosition ?? 1,
    finishPositionInClass: overrides.finishPositionInClass ?? 1,
    carsInClass: overrides.carsInClass ?? 15,
    carsOverall: overrides.carsOverall ?? 45,
    ...(overrides.splitCount !== undefined ? { splitCount: overrides.splitCount } : {}),
    strengthOfField: overrides.strengthOfField ?? 2500,
    lapsComplete: overrides.lapsComplete ?? 200,
    incidents: overrides.incidents ?? 4,
    reasonOut: overrides.reasonOut !== undefined ? overrides.reasonOut : 'Running',
    reasonOutId: overrides.reasonOutId !== undefined ? overrides.reasonOutId : 0,
    isDisqualified: overrides.isDisqualified ?? false,
    isFinished: overrides.isFinished ?? true,
    ...(overrides.isOfficial !== undefined ? { isOfficial: overrides.isOfficial } : {}),
    countsForParticipation: overrides.countsForParticipation ?? true,
    qualificationReason: overrides.qualificationReason ?? ParticipationQualification.QUALIFIED,
    source: overrides.source ?? RaceResultSource.AUTO_SYNC,
  }
}

export function buildRaceResultUpsertArgs(spec: RaceResultFields): Prisma.RaceResultUpsertArgs {
  const fields: Prisma.RaceResultUncheckedCreateInput = {
    subsessionId: spec.subsessionId,
    iracingTeamId: spec.iracingTeamId,
    raceId: spec.raceId,
    eventId: spec.eventId,
    teamId: spec.teamId,
    carClassId: spec.carClassId,
    eventName: spec.eventName,
    seriesName: spec.seriesName,
    trackName: spec.trackName,
    trackConfig: spec.trackConfig,
    carClassName: spec.carClassName,
    teamName: spec.teamName,
    startTime: spec.startTime,
    raceDurationMins: spec.raceDurationMins,
    finishPosition: spec.finishPosition,
    finishPositionInClass: spec.finishPositionInClass,
    carsInClass: spec.carsInClass,
    carsOverall: spec.carsOverall,
    ...(spec.splitCount !== undefined ? { splitCount: spec.splitCount } : {}),
    strengthOfField: spec.strengthOfField,
    lapsComplete: spec.lapsComplete,
    incidents: spec.incidents,
    reasonOut: spec.reasonOut,
    reasonOutId: spec.reasonOutId,
    isDisqualified: spec.isDisqualified,
    isFinished: spec.isFinished,
    ...(spec.isOfficial !== undefined ? { isOfficial: spec.isOfficial } : {}),
    countsForParticipation: spec.countsForParticipation,
    qualificationReason: spec.qualificationReason,
    source: spec.source,
  }

  return {
    where: {
      subsessionId_iracingTeamId: {
        subsessionId: spec.subsessionId,
        iracingTeamId: spec.iracingTeamId,
      },
    },
    update: fields,
    create: fields,
  }
}

export function upsertRaceResult(db: SeedDb, spec: RaceResultFields): Promise<RaceResult> {
  return db.raceResult.upsert(buildRaceResultUpsertArgs(spec))
}

export function createRaceResult(
  db: SeedDb,
  overrides: RaceResultFactoryInput = {}
): Promise<RaceResult> {
  return db.raceResult.create({ data: buildRaceResultCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// RaceResultDriver
// ---------------------------------------------------------------------------

export interface RaceResultDriverFactoryInput {
  raceResultId: string
  custId?: number
  userId?: string | null
  displayName?: string
  lapsComplete?: number
  incidents?: number
}

export function buildRaceResultDriverCreateInput(
  input: RaceResultDriverFactoryInput
): Prisma.RaceResultDriverUncheckedCreateInput {
  const seq = nextFactorySeq()
  return {
    raceResultId: input.raceResultId,
    custId: input.custId ?? 800000 + seq,
    userId: input.userId !== undefined ? input.userId : null,
    displayName: input.displayName ?? `Factory Driver ${seq}`,
    lapsComplete: input.lapsComplete ?? 0,
    incidents: input.incidents ?? 0,
  }
}

export function buildRaceResultDriverUpsertArgs(
  raceResultId: string,
  driver: RaceResultDriverSpec
): Prisma.RaceResultDriverUpsertArgs {
  return {
    where: {
      raceResultId_custId: {
        raceResultId,
        custId: driver.custId,
      },
    },
    update: {
      userId: driver.userId,
      displayName: driver.displayName,
      lapsComplete: driver.lapsComplete,
      incidents: driver.incidents,
    },
    create: {
      raceResultId,
      custId: driver.custId,
      userId: driver.userId,
      displayName: driver.displayName,
      lapsComplete: driver.lapsComplete,
      incidents: driver.incidents,
    },
  }
}

export function upsertRaceResultDriver(
  db: SeedDb,
  raceResultId: string,
  driver: RaceResultDriverSpec
): Promise<RaceResultDriver> {
  return db.raceResultDriver.upsert(buildRaceResultDriverUpsertArgs(raceResultId, driver))
}

export function createRaceResultDriver(
  db: SeedDb,
  input: RaceResultDriverFactoryInput
): Promise<RaceResultDriver> {
  return db.raceResultDriver.create({ data: buildRaceResultDriverCreateInput(input) })
}

export async function upsertRaceResultWithDrivers(
  db: SeedDb,
  spec: RaceResultWithDriversSpec
): Promise<RaceResult> {
  const { drivers, ...resultFields } = spec
  const raceResult = await upsertRaceResult(db, resultFields)
  for (const driver of drivers) {
    await upsertRaceResultDriver(db, raceResult.id, driver)
  }
  return raceResult
}
