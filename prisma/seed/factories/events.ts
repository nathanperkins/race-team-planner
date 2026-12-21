import type { Event, Prisma, Race, RaceTeam, Registration } from '@/lib/generated/prisma/client'
import type {
  RegistrationOutcome,
  ResultsSyncStatus,
  TeamAssignmentStrategy,
} from '@/lib/generated/prisma/enums'
import { HOUR_MS } from '../ids'
import { type SeedDb, nextFactorySeq } from './club'

const DEFAULT_FACTORY_BASE_MS = Date.UTC(2026, 5, 1, 14, 0, 0)

// ---------------------------------------------------------------------------
// Event (M2M carClasses uses { set } on update and { connect } on create)
// ---------------------------------------------------------------------------

export interface EventScalarFields {
  name: string
  track: string
  trackConfig?: string | null
  iracingTrackId?: number | null
  startTime: Date
  endTime: Date
  durationMins?: number | null
  externalId?: string | null
  seriesId?: number | null
  seasonId?: number | null
  raceWeekNum?: number | null
  description?: string | null
  tempValue?: number | null
  tempUnits?: number | null
  relHumidity?: number | null
  skies?: number | null
  precipChance?: number | null
  licenseGroup?: number | null
  sportingRuleset?: string | null
  customCarClasses?: string[]
  pinnedAt?: Date | null
  pinNote?: string | null
  lastDiscordAnnouncedAt?: Date | null
  lastDiscordAnnouncedBy?: string | null
  discoveryNotifiedAt?: Date | null
}

export interface EventFactoryInput extends Partial<EventScalarFields> {
  id?: string
  carClassIds?: readonly string[]
}

export interface EventUpsertSpec extends EventScalarFields {
  id: string
  carClassIds: readonly string[]
}

function pickOptionalEventFields(
  fields: Partial<EventScalarFields>
): Omit<Prisma.EventCreateInput, 'name' | 'track' | 'startTime' | 'endTime' | 'carClasses'> {
  return {
    ...(fields.trackConfig !== undefined ? { trackConfig: fields.trackConfig } : {}),
    ...(fields.iracingTrackId !== undefined ? { iracingTrackId: fields.iracingTrackId } : {}),
    ...(fields.durationMins !== undefined ? { durationMins: fields.durationMins } : {}),
    ...(fields.externalId !== undefined ? { externalId: fields.externalId } : {}),
    ...(fields.seriesId !== undefined ? { seriesId: fields.seriesId } : {}),
    ...(fields.seasonId !== undefined ? { seasonId: fields.seasonId } : {}),
    ...(fields.raceWeekNum !== undefined ? { raceWeekNum: fields.raceWeekNum } : {}),
    ...(fields.description !== undefined ? { description: fields.description } : {}),
    ...(fields.tempValue !== undefined ? { tempValue: fields.tempValue } : {}),
    ...(fields.tempUnits !== undefined ? { tempUnits: fields.tempUnits } : {}),
    ...(fields.relHumidity !== undefined ? { relHumidity: fields.relHumidity } : {}),
    ...(fields.skies !== undefined ? { skies: fields.skies } : {}),
    ...(fields.precipChance !== undefined ? { precipChance: fields.precipChance } : {}),
    ...(fields.licenseGroup !== undefined ? { licenseGroup: fields.licenseGroup } : {}),
    ...(fields.sportingRuleset !== undefined ? { sportingRuleset: fields.sportingRuleset } : {}),
    ...(fields.customCarClasses !== undefined ? { customCarClasses: fields.customCarClasses } : {}),
    ...(fields.pinnedAt !== undefined ? { pinnedAt: fields.pinnedAt } : {}),
    ...(fields.pinNote !== undefined ? { pinNote: fields.pinNote } : {}),
    ...(fields.lastDiscordAnnouncedAt !== undefined
      ? { lastDiscordAnnouncedAt: fields.lastDiscordAnnouncedAt }
      : {}),
    ...(fields.lastDiscordAnnouncedBy !== undefined
      ? { lastDiscordAnnouncedBy: fields.lastDiscordAnnouncedBy }
      : {}),
    ...(fields.discoveryNotifiedAt !== undefined
      ? { discoveryNotifiedAt: fields.discoveryNotifiedAt }
      : {}),
  }
}

export function buildEventCreateInput(overrides: EventFactoryInput = {}): Prisma.EventCreateInput {
  const seq = nextFactorySeq()
  const startTime = overrides.startTime ?? new Date(DEFAULT_FACTORY_BASE_MS + seq * HOUR_MS)
  const endTime = overrides.endTime ?? new Date(startTime.getTime() + 4 * HOUR_MS)
  const carClassConnect = overrides.carClassIds?.map((id) => ({ id }))

  return {
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    name: overrides.name ?? `Factory Event ${seq}`,
    track: overrides.track ?? `Factory Track ${seq}`,
    startTime,
    endTime,
    externalId: overrides.externalId !== undefined ? overrides.externalId : `factory_event_${seq}`,
    ...pickOptionalEventFields({ ...overrides, externalId: undefined }),
    ...(carClassConnect !== undefined && carClassConnect.length > 0
      ? { carClasses: { connect: carClassConnect } }
      : {}),
  }
}

export function buildEventUpsertArgs(spec: EventUpsertSpec): Prisma.EventUpsertArgs {
  const { id, carClassIds, ...scalarFields } = spec
  const carClassRefs = carClassIds.map((classId) => ({ id: classId }))
  const sharedFields = {
    name: scalarFields.name,
    track: scalarFields.track,
    startTime: scalarFields.startTime,
    endTime: scalarFields.endTime,
    ...pickOptionalEventFields(scalarFields),
  }
  return {
    where: { id },
    update: {
      ...sharedFields,
      carClasses: { set: carClassRefs },
    },
    create: {
      id,
      ...sharedFields,
      carClasses: { connect: carClassRefs },
    },
  }
}

export function upsertEvent(db: SeedDb, spec: EventUpsertSpec): Promise<Event> {
  return db.event.upsert(buildEventUpsertArgs(spec))
}

export function createEvent(db: SeedDb, overrides: EventFactoryInput = {}): Promise<Event> {
  return db.event.create({ data: buildEventCreateInput(overrides) })
}

// ---------------------------------------------------------------------------
// Race
// ---------------------------------------------------------------------------

export interface RaceScalarFields {
  eventId: string
  startTime: Date
  endTime: Date
  externalId?: string | null
  teamsAssigned?: boolean
  maxDriversPerTeam?: number | null
  teamAssignmentStrategy?: TeamAssignmentStrategy
  resultsSyncStatus?: ResultsSyncStatus
  resultsSyncedAt?: Date | null
  resultsLastCheckedAt?: Date | null
}

export interface RaceFactoryInput extends Partial<RaceScalarFields> {
  id?: string
  eventId: string
}

export interface RaceUpsertSpec extends RaceScalarFields {
  id: string
}

function pickOptionalRaceFields(
  fields: Partial<RaceScalarFields>
): Omit<Prisma.RaceUncheckedCreateInput, 'eventId' | 'startTime' | 'endTime'> {
  return {
    ...(fields.externalId !== undefined ? { externalId: fields.externalId } : {}),
    ...(fields.teamsAssigned !== undefined ? { teamsAssigned: fields.teamsAssigned } : {}),
    ...(fields.maxDriversPerTeam !== undefined
      ? { maxDriversPerTeam: fields.maxDriversPerTeam }
      : {}),
    ...(fields.teamAssignmentStrategy !== undefined
      ? { teamAssignmentStrategy: fields.teamAssignmentStrategy }
      : {}),
    ...(fields.resultsSyncStatus !== undefined
      ? { resultsSyncStatus: fields.resultsSyncStatus }
      : {}),
    ...(fields.resultsSyncedAt !== undefined ? { resultsSyncedAt: fields.resultsSyncedAt } : {}),
    ...(fields.resultsLastCheckedAt !== undefined
      ? { resultsLastCheckedAt: fields.resultsLastCheckedAt }
      : {}),
  }
}

export function buildRaceCreateInput(input: RaceFactoryInput): Prisma.RaceUncheckedCreateInput {
  const seq = nextFactorySeq()
  const startTime = input.startTime ?? new Date(DEFAULT_FACTORY_BASE_MS + seq * HOUR_MS)
  const endTime = input.endTime ?? new Date(startTime.getTime() + 2 * HOUR_MS)

  return {
    ...(input.id !== undefined ? { id: input.id } : {}),
    eventId: input.eventId,
    startTime,
    endTime,
    externalId: input.externalId !== undefined ? input.externalId : `factory_race_${seq}`,
    ...pickOptionalRaceFields({ ...input, externalId: undefined }),
  }
}

export function buildRaceUpsertArgs(spec: RaceUpsertSpec): Prisma.RaceUpsertArgs {
  const { id, eventId, startTime, endTime, ...rest } = spec
  const sharedFields = {
    eventId,
    startTime,
    endTime,
    ...pickOptionalRaceFields(rest),
  }
  return {
    where: { id },
    update: sharedFields,
    create: { id, ...sharedFields },
  }
}

export function upsertRace(db: SeedDb, spec: RaceUpsertSpec): Promise<Race> {
  return db.race.upsert(buildRaceUpsertArgs(spec))
}

export function createRace(db: SeedDb, input: RaceFactoryInput): Promise<Race> {
  return db.race.create({ data: buildRaceCreateInput(input) })
}

// ---------------------------------------------------------------------------
// RaceTeam
// ---------------------------------------------------------------------------

export interface RaceTeamHandle {
  id: string
  teamId: string
  carClassId: string | null
}

export interface RaceTeamSpec {
  id?: string
  raceId: string
  teamId: string
  carClassId: string
  iracePlanUrl?: string | null
  discordThreadId?: string | null
  discordMainMessageId?: string | null
}

function pickOptionalRaceTeamFields(
  spec: RaceTeamSpec
): Pick<RaceTeamSpec, 'iracePlanUrl' | 'discordThreadId' | 'discordMainMessageId'> {
  return {
    ...(spec.iracePlanUrl !== undefined ? { iracePlanUrl: spec.iracePlanUrl } : {}),
    ...(spec.discordThreadId !== undefined ? { discordThreadId: spec.discordThreadId } : {}),
    ...(spec.discordMainMessageId !== undefined
      ? { discordMainMessageId: spec.discordMainMessageId }
      : {}),
  }
}

export function buildRaceTeamCreateInput(spec: RaceTeamSpec): Prisma.RaceTeamUncheckedCreateInput {
  return {
    ...(spec.id !== undefined ? { id: spec.id } : {}),
    raceId: spec.raceId,
    teamId: spec.teamId,
    carClassId: spec.carClassId,
    ...pickOptionalRaceTeamFields(spec),
  }
}

export function buildRaceTeamUpsertArgs(spec: RaceTeamSpec): Prisma.RaceTeamUpsertArgs {
  const optional = pickOptionalRaceTeamFields(spec)
  return {
    where: { raceId_teamId: { raceId: spec.raceId, teamId: spec.teamId } },
    update: { carClassId: spec.carClassId, ...optional },
    create: {
      ...(spec.id !== undefined ? { id: spec.id } : {}),
      raceId: spec.raceId,
      teamId: spec.teamId,
      carClassId: spec.carClassId,
      ...optional,
    },
  }
}

export function upsertRaceTeam(db: SeedDb, spec: RaceTeamSpec): Promise<RaceTeam> {
  return db.raceTeam.upsert(buildRaceTeamUpsertArgs(spec))
}

export function createRaceTeam(db: SeedDb, spec: RaceTeamSpec): Promise<RaceTeam> {
  return db.raceTeam.create({ data: buildRaceTeamCreateInput(spec) })
}

// ---------------------------------------------------------------------------
// Registration (keeps raceTeamId, teamId, and carClassId synchronized)
// ---------------------------------------------------------------------------

interface RegistrationAssignmentFields {
  raceTeam?: RaceTeamHandle | null
  carClassId?: string
  teamId?: string | null
  raceTeamId?: string | null
  notes?: string | null
  resultOutcome?: RegistrationOutcome | null
}

export type UserRegistrationSpec = RegistrationAssignmentFields & {
  userId: string
  manualDriverId?: never
  raceId: string
}

export type ManualDriverRegistrationSpec = RegistrationAssignmentFields & {
  manualDriverId: string
  userId?: never
  raceId: string
}

export type RegistrationSpec = UserRegistrationSpec | ManualDriverRegistrationSpec

interface ResolvedRegistrationAssignment {
  carClassId: string
  teamId: string | null
  raceTeamId: string | null
}

function resolveRegistrationAssignment(
  spec: RegistrationAssignmentFields
): ResolvedRegistrationAssignment {
  if (spec.raceTeam) {
    if (spec.raceTeamId !== undefined && spec.raceTeamId !== spec.raceTeam.id) {
      throw new Error(
        `Registration raceTeamId (${spec.raceTeamId}) disagrees with RaceTeam ${spec.raceTeam.id}`
      )
    }
    if (spec.teamId !== undefined && spec.teamId !== spec.raceTeam.teamId) {
      throw new Error(
        `Registration teamId (${spec.teamId}) disagrees with RaceTeam ${spec.raceTeam.id} teamId (${spec.raceTeam.teamId})`
      )
    }
    if (
      spec.raceTeam.carClassId !== null &&
      spec.carClassId !== undefined &&
      spec.carClassId !== spec.raceTeam.carClassId
    ) {
      throw new Error(
        `Registration carClassId (${spec.carClassId}) disagrees with RaceTeam ${spec.raceTeam.id} carClassId (${spec.raceTeam.carClassId})`
      )
    }
    const carClassId = spec.raceTeam.carClassId ?? spec.carClassId
    if (!carClassId) {
      throw new Error(
        `Registration referencing RaceTeam ${spec.raceTeam.id} requires carClassId when handle.carClassId is null`
      )
    }
    return {
      raceTeamId: spec.raceTeam.id,
      teamId: spec.raceTeam.teamId,
      carClassId,
    }
  }

  if (spec.raceTeamId !== undefined && spec.raceTeamId !== null) {
    throw new Error(
      `Registration with raceTeamId (${spec.raceTeamId}) requires a RaceTeam handle so raceTeamId, teamId, and carClassId stay synchronized`
    )
  }

  if (!spec.carClassId) {
    throw new Error('Unassigned Registration requires explicit carClassId')
  }

  return {
    raceTeamId: null,
    teamId: spec.teamId ?? null,
    carClassId: spec.carClassId,
  }
}

export function buildRegistrationCreateInput(
  spec: RegistrationSpec
): Prisma.RegistrationUncheckedCreateInput {
  const assignment = resolveRegistrationAssignment(spec)
  return {
    ...(spec.userId !== undefined ? { userId: spec.userId } : {}),
    ...(spec.manualDriverId !== undefined ? { manualDriverId: spec.manualDriverId } : {}),
    raceId: spec.raceId,
    carClassId: assignment.carClassId,
    teamId: assignment.teamId,
    raceTeamId: assignment.raceTeamId,
    ...(spec.notes !== undefined ? { notes: spec.notes } : {}),
    ...(spec.resultOutcome !== undefined ? { resultOutcome: spec.resultOutcome } : {}),
  }
}

export function buildRegistrationUpsertArgs(spec: RegistrationSpec): Prisma.RegistrationUpsertArgs {
  const assignment = resolveRegistrationAssignment(spec)
  const sharedFields = {
    carClassId: assignment.carClassId,
    teamId: assignment.teamId,
    raceTeamId: assignment.raceTeamId,
    ...(spec.notes !== undefined ? { notes: spec.notes } : {}),
    ...(spec.resultOutcome !== undefined ? { resultOutcome: spec.resultOutcome } : {}),
  }

  if (spec.userId !== undefined) {
    return {
      where: { userId_raceId: { userId: spec.userId, raceId: spec.raceId } },
      update: sharedFields,
      create: {
        userId: spec.userId,
        raceId: spec.raceId,
        ...sharedFields,
      },
    }
  }

  return {
    where: {
      manualDriverId_raceId: { manualDriverId: spec.manualDriverId, raceId: spec.raceId },
    },
    update: sharedFields,
    create: {
      manualDriverId: spec.manualDriverId,
      raceId: spec.raceId,
      ...sharedFields,
    },
  }
}

export function upsertRegistration(db: SeedDb, spec: RegistrationSpec): Promise<Registration> {
  return db.registration.upsert(buildRegistrationUpsertArgs(spec))
}

export function createRegistration(db: SeedDb, spec: RegistrationSpec): Promise<Registration> {
  return db.registration.create({ data: buildRegistrationCreateInput(spec) })
}
