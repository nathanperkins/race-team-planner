import { SpanStatusCode, trace } from '@opentelemetry/api'
import { revalidatePath } from 'next/cache'
import { mapWithConcurrency } from '@/lib/concurrency'
import { features, getNewEventsDigestConfig } from '@/lib/config'
import { sendNewEventsNotification } from '@/lib/discord'
import type { NewEventNotificationData } from '@/lib/discord-utils'
import { shouldFlushDiscoveryDigest } from '@/lib/discovery-digest'
import { UserFacingError } from '@/lib/errors'
import type { Prisma } from '@/lib/generated/prisma/client'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import {
  fetchCarClasses,
  fetchDriverStats,
  fetchSpecialEvents,
  fetchTeamMembers,
  type IRacingCarClass,
  type IRacingEvent,
  type IRacingLicense,
  type IRacingRace,
  type IRacingTeamMember,
} from '@/lib/iracing'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  handleCronSyncFailureAlert,
  handleCronSyncRecoveryAlert,
} from '@/lib/services/sync-alerting'
import {
  REAL_TEAM_WHERE,
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
} from '@/lib/services/results-sync-service'
import { syncUpcomingIRacePlanLinks } from '@/lib/services/iraceplan-sync-service'
import {
  findSeasonReplacementMatches,
  resolveRaceWeekNum,
  resolveSeasonId,
  resolveSeriesId,
  type ExistingDisappearedEventCandidate,
  type SeasonReplacementMatch,
  type SyncEventIdentityCandidate,
} from '@/lib/event-sync-matching'
import { parseIRacingTrackId } from '@/lib/track-id-backfill'

const logger = createLogger('sync-service')
const tracer = trace.getTracer('sync-service')

/**
 * Bounded concurrency for outbound iRacing API requests during bulk syncs.
 * Keeps in-flight requests low enough to avoid iRacing HTTP 429 rate limits
 * while delivering ~4x speedup over sequential loops.
 */
export const SYNC_API_CONCURRENCY = 4

/**
 * Bounded concurrency for parallel PostgreSQL write operations during bulk syncs.
 * Leaves headroom inside node-postgres's default pool (max 10) for live web traffic.
 */
export const SYNC_DB_CONCURRENCY = 4

export interface SyncPhaseDurationsMs {
  fetchGlobal: number
  carClasses: number
  events: number
  users: number
  teams: number
  totalMs: number
}

export interface IRacePlanSyncSummary {
  status: 'linked' | 'no_changes' | 'failed'
  linkedCount: number
  error?: string
}

export type IRacingSyncResult =
  | {
      success: true
      eventsCount: number
      newEventsCount: number
      carClassesCount: number
      usersCount: number
      teamsCount: number
      phaseDurationsMs?: SyncPhaseDurationsMs
      iraceplanSync?: IRacePlanSyncSummary
    }
  | {
      success: false
      error: string
    }

interface RacerStatsSnapshot {
  categoryId: number
  category: string
  irating: number
  licenseLevel: number
  licenseGroup: number
  safetyRating: number
  cpi: number
  ttRating: number
  mprNumRaces: number
  color: string
  groupName: string
}

export interface SyncUserStatsOptions {
  preloadedIracingName?: string | null
  preloadedStats?: ReadonlyMap<number, RacerStatsSnapshot>
  /** When true, skips per-user `/roster` revalidation (caller revalidates `/roster` once). */
  skipRosterRevalidate?: boolean
  /** When true, skips `/users/${userId}` revalidation if nothing changed in DB. */
  skipUnchangedRevalidate?: boolean
}

interface ExistingRaceSnapshot {
  id?: string
  externalId: string | null
  startTime: Date
  endTime: Date
  eventId: string
}

interface ExistingEventSnapshot {
  id: string
  externalId: string | null
  name?: string
  startTime?: Date
  endTime?: Date
  track?: string
  trackConfig?: string | null
  iracingTrackId?: number | null
  description?: string | null
  licenseGroup?: number | null
  tempValue?: number | null
  tempUnits?: number | null
  relHumidity?: number | null
  skies?: number | null
  precipChance?: number | null
  durationMins?: number | null
  raceWeekNum?: number | null
  seriesId?: number | null
  seasonId?: number | null
  sportingRuleset?: string | null
  carClasses?: Array<{ id: string; externalId?: number }>
  races?: ExistingRaceSnapshot[]
}

const EVENT_SNAPSHOT_SELECT = {
  id: true,
  externalId: true,
  name: true,
  startTime: true,
  endTime: true,
  track: true,
  trackConfig: true,
  iracingTrackId: true,
  description: true,
  licenseGroup: true,
  tempValue: true,
  tempUnits: true,
  relHumidity: true,
  skies: true,
  precipChance: true,
  durationMins: true,
  raceWeekNum: true,
  seriesId: true,
  seasonId: true,
  sportingRuleset: true,
  carClasses: { select: { id: true, externalId: true } },
  races: {
    select: {
      id: true,
      externalId: true,
      startTime: true,
      endTime: true,
      eventId: true,
    },
  },
} as const

interface ExistingTeamSnapshot {
  id: string
  iracingTeamId: number
  teamMembers?: Array<{ id: string }>
  members?: Array<{ id: string }>
  roles?: Array<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }>
}

interface TeamMemberRecord {
  id: string
  custId: number
  displayName: string
}

const RACER_STATS_SELECT = {
  categoryId: true,
  category: true,
  irating: true,
  licenseLevel: true,
  licenseGroup: true,
  safetyRating: true,
  cpi: true,
  ttRating: true,
  mprNumRaces: true,
  color: true,
  groupName: true,
} as const

const TEAM_SNAPSHOT_SELECT = {
  id: true,
  iracingTeamId: true,
  teamMembers: { select: { id: true } },
  members: { select: { id: true } },
  roles: { select: { teamMemberId: true, isOwner: true, isAdmin: true } },
} as const

const EMPTY_RACER_STATS_MAP: ReadonlyMap<number, RacerStatsSnapshot> = new Map()

let inFlightSyncPromise: Promise<IRacingSyncResult> | null = null
let inFlightSyncSource: SyncSource | null = null

async function runTimedPhase<T>(
  phaseKey: Exclude<keyof SyncPhaseDurationsMs, 'totalMs'>,
  phaseDurationsMs: SyncPhaseDurationsMs,
  fn: () => Promise<T>
): Promise<T> {
  const start = performance.now()
  return tracer.startActiveSpan(`sync.${phaseKey}`, async (span) => {
    try {
      return await fn()
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      })
      if (error instanceof Error) {
        span.recordException(error)
      }
      throw error
    } finally {
      const durationMs = Math.round(performance.now() - start)
      phaseDurationsMs[phaseKey] = durationMs
      span.setAttribute('sync.phase.duration_ms', durationMs)
      span.end()
    }
  })
}

function hasScalarChanged<T>(
  existingVal: T | null | undefined,
  incomingVal: T | undefined
): boolean {
  // Prisma skips `undefined` fields during `update`, so undefined incoming values
  // do not request a DB mutation.
  if (incomingVal === undefined) return false
  return existingVal !== incomingVal
}

function hasSameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const item of setA) {
    if (!setB.has(item)) return false
  }
  return true
}

function hasEventMetadataChanged(
  existing: ExistingEventSnapshot,
  event: IRacingEvent,
  start: Date,
  end: Date,
  incomingIracingTrackId: number | undefined
): boolean {
  if (!(existing.startTime instanceof Date) || !(existing.endTime instanceof Date)) {
    return true
  }

  return (
    existing.startTime.getTime() !== start.getTime() ||
    existing.endTime.getTime() !== end.getTime() ||
    hasScalarChanged(existing.name, event.name) ||
    hasScalarChanged(existing.track, event.track) ||
    hasScalarChanged(existing.trackConfig, event.trackConfig) ||
    hasScalarChanged(existing.iracingTrackId, incomingIracingTrackId) ||
    hasScalarChanged(existing.description, event.description) ||
    hasScalarChanged(existing.licenseGroup, event.licenseGroup) ||
    hasScalarChanged(existing.tempValue, event.tempValue) ||
    hasScalarChanged(existing.tempUnits, event.tempUnits) ||
    hasScalarChanged(existing.relHumidity, event.relHumidity) ||
    hasScalarChanged(existing.skies, event.skies) ||
    hasScalarChanged(existing.precipChance, event.precipChance) ||
    hasScalarChanged(existing.durationMins, event.durationMins) ||
    hasScalarChanged(existing.raceWeekNum, event.raceWeekNum) ||
    hasScalarChanged(existing.seriesId, event.seriesId) ||
    hasScalarChanged(existing.seasonId, event.seasonId) ||
    hasScalarChanged(existing.sportingRuleset, event.sportingRuleset)
  )
}

function hasRacerStatsChanged(existing: RacerStatsSnapshot, lic: IRacingLicense): boolean {
  return (
    existing.category !== lic.category ||
    existing.irating !== (lic.irating || 0) ||
    existing.licenseLevel !== lic.licenseLevel ||
    existing.licenseGroup !== lic.groupId ||
    existing.safetyRating !== lic.safetyRating ||
    existing.cpi !== lic.cpi ||
    existing.ttRating !== lic.ttRating ||
    existing.mprNumRaces !== lic.mprNumRaces ||
    existing.color !== lic.color ||
    existing.groupName !== lic.groupName
  )
}

function haveTeamRolesChanged(
  existingRoles:
    ReadonlyArray<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }> | undefined,
  desiredRoles: ReadonlyArray<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }>
): boolean {
  if (!Array.isArray(existingRoles)) return true
  if (existingRoles.length !== desiredRoles.length) return true

  const existingByMemberId = new Map(existingRoles.map((r) => [r.teamMemberId, r]))
  for (const desired of desiredRoles) {
    const current = existingByMemberId.get(desired.teamMemberId)
    if (!current || current.isOwner !== desired.isOwner || current.isAdmin !== desired.isAdmin) {
      return true
    }
  }
  return false
}

function buildUsersByCustomerId(
  users: ReadonlyArray<{ id: string; iracingCustomerId: number | null }>
): Map<number, string[]> {
  const byCustId = new Map<number, string[]>()
  for (const user of users) {
    if (user.iracingCustomerId === null) continue
    const list = byCustId.get(user.iracingCustomerId)
    if (list) {
      list.push(user.id)
    } else {
      byCustId.set(user.iracingCustomerId, [user.id])
    }
  }
  return byCustId
}

/**
 * Syncs CarClass rows using a single batch lookup, skipping unchanged rows,
 * batch-inserting new rows via createMany, and updating modified rows with
 * bounded concurrency.
 */
async function syncCarClasses(externalCarClasses: readonly IRacingCarClass[]): Promise<{
  carClassMap: Map<number, string>
  carClassNameByExternalId: Map<number, string>
  createdCount: number
  updatedCount: number
  unchangedCount: number
}> {
  const carClassMap = new Map<number, string>()
  const carClassNameByExternalId = new Map<number, string>()

  // Deduplicate by carClassId (last entry wins, matching sequential upsert semantics)
  const uniqueByExternalId = new Map<number, IRacingCarClass>()
  for (const carClass of externalCarClasses) {
    uniqueByExternalId.set(carClass.carClassId, carClass)
    carClassNameByExternalId.set(
      carClass.carClassId,
      getCarClassDisplayName({ shortName: carClass.shortName, name: carClass.name })
    )
  }

  if (uniqueByExternalId.size === 0) {
    return {
      carClassMap,
      carClassNameByExternalId,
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
  const existingByExternalId = new Map(existingRows.map((row) => [row.externalId, row]))

  const toCreate: IRacingCarClass[] = []
  const toUpdate: IRacingCarClass[] = []
  let unchangedCount = 0

  for (const carClass of uniqueByExternalId.values()) {
    const existing = existingByExternalId.get(carClass.carClassId)
    if (!existing) {
      toCreate.push(carClass)
    } else {
      carClassNameByExternalId.set(
        carClass.carClassId,
        getCarClassDisplayName({
          alias: existing.alias,
          shortName: carClass.shortName,
          name: carClass.name,
        })
      )
      if (existing.name === carClass.name && existing.shortName === carClass.shortName) {
        carClassMap.set(carClass.carClassId, existing.id)
        unchangedCount += 1
      } else {
        toUpdate.push(carClass)
      }
    }
  }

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
    const createdByExternalId = new Map(createdRows.map((row) => [row.externalId, row]))

    for (const carClass of toCreate) {
      const row = createdByExternalId.get(carClass.carClassId)
      if (row) {
        carClassNameByExternalId.set(
          carClass.carClassId,
          getCarClassDisplayName({
            alias: row.alias,
            shortName: carClass.shortName,
            name: carClass.name,
          })
        )
      }
      if (!row || row.name !== carClass.name || row.shortName !== carClass.shortName) {
        // Reconcile if concurrently inserted with stale fields or concurrently deleted
        toUpdate.push(carClass)
      } else {
        carClassMap.set(carClass.carClassId, row.id)
        createdCount += 1
      }
    }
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

interface RaceWriteDelegate {
  update: typeof prisma.race.update
  upsert: typeof prisma.race.upsert
  create: typeof prisma.race.create
}

async function syncSingleRaceRecord(
  raceDelegate: RaceWriteDelegate,
  r: IRacingRace,
  savedEventId: string,
  existingRacesByExternalId: ReadonlyMap<string, ExistingRaceSnapshot>,
  existingRacesByStartMs: ReadonlyMap<number, ExistingRaceSnapshot>
): Promise<ExistingRaceSnapshot> {
  const rStart = new Date(r.startTime)
  const rEnd = new Date(r.endTime)
  const existingByExt = r.externalId ? existingRacesByExternalId.get(r.externalId) : undefined
  const existingByStart = existingRacesByStartMs.get(rStart.getTime())

  if (!existingByExt && existingByStart?.id) {
    const updated = await raceDelegate.update({
      where: { id: existingByStart.id },
      data: {
        ...(r.externalId !== undefined ? { externalId: r.externalId } : {}),
        endTime: rEnd,
      },
    })
    return {
      id: updated?.id ?? existingByStart.id,
      externalId: r.externalId ?? existingByStart.externalId,
      startTime: rStart,
      endTime: rEnd,
      eventId: savedEventId,
    }
  }

  if (r.externalId) {
    const upserted = await raceDelegate.upsert({
      where: { externalId: r.externalId },
      update: {
        startTime: rStart,
        endTime: rEnd,
        eventId: savedEventId,
      },
      create: {
        externalId: r.externalId,
        startTime: rStart,
        endTime: rEnd,
        eventId: savedEventId,
      },
    })
    const retainedId = upserted?.id ?? existingByExt?.id
    return {
      ...(retainedId ? { id: retainedId } : {}),
      externalId: r.externalId,
      startTime: rStart,
      endTime: rEnd,
      eventId: savedEventId,
    }
  }

  const created = await raceDelegate.create({
    data: {
      startTime: rStart,
      endTime: rEnd,
      eventId: savedEventId,
    },
  })
  return {
    ...(created?.id ? { id: created.id } : {}),
    externalId: null,
    startTime: rStart,
    endTime: rEnd,
    eventId: savedEventId,
  }
}

/**
 * Syncs Special Events and their Race timeslots with a single batch preload,
 * skipping unchanged events and races, deduplicating concurrent writes on the
 * same externalId, and running distinct events with bounded concurrency.
 */
async function syncEvents(
  externalEvents: readonly IRacingEvent[],
  carClassMap: ReadonlyMap<number, string>
): Promise<{
  newEventsCount: number
  unchangedCount: number
  writtenCount: number
}> {
  // Group events by externalId in encounter order so distinct events run
  // concurrently while duplicate externalIds in the same batch stay serialized.
  const eventsByExternalId = new Map<string, IRacingEvent[]>()
  for (const event of externalEvents) {
    if (!event.externalId) continue
    const group = eventsByExternalId.get(event.externalId)
    if (group) {
      group.push(event)
    } else {
      eventsByExternalId.set(event.externalId, [event])
    }
  }

  const uniqueExternalEventIds = Array.from(eventsByExternalId.keys())

  const [existingSyncedEventCount, existingEvents] = await Promise.all([
    prisma.event.count({ where: { externalId: { not: null } } }),
    uniqueExternalEventIds.length > 0
      ? prisma.event.findMany({
          where: { externalId: { in: uniqueExternalEventIds } },
          select: EVENT_SNAPSHOT_SELECT,
        })
      : Promise.resolve([]),
  ])

  // Suppress notifications on an empty DB bootstrap while ensuring manual events
  // (externalId: null) do not disable the guard.
  const isInitialEventSeed = existingSyncedEventCount === 0
  const existingByExternalId = new Map<string, ExistingEventSnapshot>()
  for (const existing of existingEvents) {
    if (typeof existing.externalId === 'string') {
      existingByExternalId.set(existing.externalId, existing)
    }
  }

  const syncNow = new Date()
  let unchangedCount = 0
  let writtenCount = 0

  const incomingExternalIdSet = new Set(uniqueExternalEventIds)
  const unmatchedIncomingCandidates: SyncEventIdentityCandidate[] = []
  const unmatchedSeriesIds = new Set<number>()

  for (const [externalId, eventGroup] of eventsByExternalId.entries()) {
    if (existingByExternalId.has(externalId)) continue
    const latestEvent = eventGroup[eventGroup.length - 1]
    if (!latestEvent) continue

    const hasUpcomingEntry = eventGroup.some((entry) => {
      const start = new Date(entry.startTime)
      const end = entry.endTime
        ? new Date(entry.endTime)
        : new Date(start.getTime() + 24 * 60 * 60 * 1000)
      return end > syncNow
    })
    if (!hasUpcomingEntry) continue

    const resolvedSeriesId = resolveSeriesId({
      seriesId: latestEvent.seriesId ?? null,
      externalId,
    })
    if (resolvedSeriesId === null) continue

    unmatchedSeriesIds.add(resolvedSeriesId)
    unmatchedIncomingCandidates.push({
      externalId,
      seriesId: resolvedSeriesId,
      seasonId: latestEvent.seasonId ?? null,
      raceWeekNum: latestEvent.raceWeekNum ?? null,
      track: latestEvent.track,
      trackConfig: latestEvent.trackConfig ?? null,
      iracingTrackId: parseIRacingTrackId(latestEvent.iracingTrackId),
      carClassExternalIds: latestEvent.carClassIds ?? [],
      raceStartTimesMs: eventGroup.flatMap((entry) =>
        entry.races.map((r) => new Date(r.startTime).getTime())
      ),
    })
  }

  const adoptedSnapshotByNewExternalId = new Map<
    string,
    { snapshot: ExistingEventSnapshot; match: SeasonReplacementMatch }
  >()

  if (
    !isInitialEventSeed &&
    unmatchedIncomingCandidates.length > 0 &&
    unmatchedSeriesIds.size > 0
  ) {
    const rawCandidateExisting = await prisma.event.findMany({
      where: {
        externalId: { not: null },
        OR: [{ seriesId: { in: Array.from(unmatchedSeriesIds) } }, { seriesId: null }],
        endTime: { gt: syncNow },
      },
      select: EVENT_SNAPSHOT_SELECT,
    })

    const disappearedById = new Map<string, ExistingEventSnapshot>()
    const disappearedCandidates: ExistingDisappearedEventCandidate[] = []

    for (const row of Array.isArray(rawCandidateExisting) ? rawCandidateExisting : []) {
      if (typeof row.externalId !== 'string' || incomingExternalIdSet.has(row.externalId)) {
        continue
      }
      if (row.endTime instanceof Date && row.endTime <= syncNow) {
        continue
      }
      disappearedById.set(row.id, row)
      disappearedCandidates.push({
        id: row.id,
        externalId: row.externalId,
        seriesId: row.seriesId ?? null,
        seasonId: row.seasonId ?? null,
        raceWeekNum: row.raceWeekNum ?? null,
        track: row.track ?? '',
        trackConfig: row.trackConfig ?? null,
        iracingTrackId: parseIRacingTrackId(row.iracingTrackId),
        carClassExternalIds: (row.carClasses ?? [])
          .map((cc) => cc.externalId)
          .filter((id): id is number => typeof id === 'number'),
        raceStartTimesMs: (row.races ?? []).map((r) => r.startTime.getTime()),
      })
    }

    if (disappearedCandidates.length > 0) {
      const matchResult = findSeasonReplacementMatches(
        unmatchedIncomingCandidates,
        disappearedCandidates
      )

      if (matchResult.ambiguousIncomingExternalIds.length > 0) {
        logger.warn(
          { ambiguousExternalIds: matchResult.ambiguousIncomingExternalIds },
          'Skipped automatic season replacement reconciliation due to ambiguous candidate matches'
        )
      }

      for (const [newExternalId, match] of matchResult.matchesByIncomingExternalId.entries()) {
        const snapshot = disappearedById.get(match.existingId)
        if (snapshot) {
          adoptedSnapshotByNewExternalId.set(newExternalId, { snapshot, match })
        }
      }
    }
  }

  const discoveryResults = await mapWithConcurrency(
    Array.from(eventsByExternalId.entries()),
    SYNC_DB_CONCURRENCY,
    async ([externalId, eventGroup]): Promise<boolean> => {
      const adoption = adoptedSnapshotByNewExternalId.get(externalId)
      let currentSnapshot = existingByExternalId.get(externalId) ?? adoption?.snapshot
      let wasKnown = currentSnapshot !== undefined
      let pendingExternalIdAdoption = Boolean(adoption)
      let isNewlyDiscoveredUpcoming = false

      for (const event of eventGroup) {
        // Default end time to 24 hours after start if not provided
        const start = new Date(event.startTime)
        const end = event.endTime
          ? new Date(event.endTime)
          : new Date(start.getTime() + 24 * 60 * 60 * 1000)

        const dbCarClassIds = Array.from(
          new Set(
            (event.carClassIds || [])
              .map((id) => carClassMap.get(id))
              .filter((id): id is string => Boolean(id))
          )
        )

        const isNewEvent = !isInitialEventSeed && !wasKnown

        // Deduplicate races by externalId within the event (last entry wins)
        const dedupedRaces: IRacingRace[] = []
        const seenRaceIndex = new Map<string, number>()
        for (const race of event.races) {
          if (race.externalId) {
            const prevIdx = seenRaceIndex.get(race.externalId)
            if (prevIdx !== undefined) {
              dedupedRaces[prevIdx] = race
              continue
            }
            seenRaceIndex.set(race.externalId, dedupedRaces.length)
          }
          dedupedRaces.push(race)
        }

        const existingRacesByExternalId = new Map<string, ExistingRaceSnapshot>()
        const existingRacesByStartMs = new Map<number, ExistingRaceSnapshot>()
        if (currentSnapshot?.races) {
          for (const race of currentSnapshot.races) {
            if (typeof race.externalId === 'string') {
              existingRacesByExternalId.set(race.externalId, race)
            }
            existingRacesByStartMs.set(race.startTime.getTime(), race)
          }
        }

        const racesToUpsert = dedupedRaces.filter((r) => {
          if (!currentSnapshot) return true
          const rStart = new Date(r.startTime)
          const rEnd = new Date(r.endTime)
          if (r.externalId) {
            const existingRace = existingRacesByExternalId.get(r.externalId)
            if (
              existingRace &&
              existingRace.eventId === currentSnapshot.id &&
              existingRace.startTime.getTime() === rStart.getTime() &&
              existingRace.endTime.getTime() === rEnd.getTime()
            ) {
              return false
            }
            return true
          }
          // Fallback race without externalId: skip if an identical timeslot already exists on the event
          const matchingFallback = currentSnapshot.races?.some(
            (existingRace) =>
              existingRace.startTime.getTime() === rStart.getTime() &&
              existingRace.endTime.getTime() === rEnd.getTime()
          )
          return !matchingFallback
        })

        const incomingIracingTrackId = parseIRacingTrackId(event.iracingTrackId) ?? undefined
        const metadataChanged =
          !currentSnapshot ||
          hasEventMetadataChanged(currentSnapshot, event, start, end, incomingIracingTrackId)
        const carClassesChanged =
          !currentSnapshot ||
          !Array.isArray(currentSnapshot.carClasses) ||
          !hasSameStringSet(
            currentSnapshot.carClasses.map((c) => c.id),
            dbCarClassIds
          )

        const wasAdoption = pendingExternalIdAdoption && Boolean(currentSnapshot)
        let savedEventId: string
        let writtenRaces: ExistingRaceSnapshot[] = []
        if (
          currentSnapshot &&
          !pendingExternalIdAdoption &&
          !metadataChanged &&
          !carClassesChanged &&
          racesToUpsert.length === 0
        ) {
          savedEventId = currentSnapshot.id
          unchangedCount += 1
        } else if (
          currentSnapshot &&
          !pendingExternalIdAdoption &&
          !metadataChanged &&
          !carClassesChanged
        ) {
          // Event row and car classes are unchanged; only upsert added/modified races
          savedEventId = currentSnapshot.id
          if (racesToUpsert.length === 1) {
            writtenRaces = [
              await syncSingleRaceRecord(
                prisma.race,
                racesToUpsert[0],
                savedEventId,
                existingRacesByExternalId,
                existingRacesByStartMs
              ),
            ]
          } else {
            writtenRaces = await prisma.$transaction(async (tx) => {
              const saved: ExistingRaceSnapshot[] = []
              for (const r of racesToUpsert) {
                saved.push(
                  await syncSingleRaceRecord(
                    tx.race,
                    r,
                    savedEventId,
                    existingRacesByExternalId,
                    existingRacesByStartMs
                  )
                )
              }
              return saved
            })
          }
          writtenCount += 1
        } else {
          const upsertedResult = await prisma.$transaction(async (tx) => {
            const eventUpdateData = {
              name: event.name,
              startTime: start,
              endTime: end,
              track: event.track,
              trackConfig: event.trackConfig,
              ...(incomingIracingTrackId !== undefined
                ? { iracingTrackId: incomingIracingTrackId }
                : {}),
              description: event.description,
              licenseGroup: event.licenseGroup,
              tempValue: event.tempValue,
              tempUnits: event.tempUnits,
              relHumidity: event.relHumidity,
              skies: event.skies,
              precipChance: event.precipChance,
              durationMins: event.durationMins,
              raceWeekNum: event.raceWeekNum,
              seriesId: event.seriesId,
              seasonId: event.seasonId,
              sportingRuleset: event.sportingRuleset,
              ...(!currentSnapshot || carClassesChanged
                ? {
                    carClasses: {
                      set: dbCarClassIds.map((id) => ({ id })),
                    },
                  }
                : {}),
            }

            const savedEvent =
              wasAdoption && currentSnapshot
                ? await tx.event.update({
                    where: { id: currentSnapshot.id },
                    data: {
                      externalId,
                      ...eventUpdateData,
                    },
                  })
                : await tx.event.upsert({
                    where: { externalId },
                    update: eventUpdateData,
                    create: {
                      externalId,
                      name: event.name,
                      startTime: start,
                      endTime: end,
                      track: event.track,
                      trackConfig: event.trackConfig,
                      ...(incomingIracingTrackId !== undefined
                        ? { iracingTrackId: incomingIracingTrackId }
                        : {}),
                      description: event.description,
                      licenseGroup: event.licenseGroup,
                      tempValue: event.tempValue,
                      tempUnits: event.tempUnits,
                      relHumidity: event.relHumidity,
                      skies: event.skies,
                      precipChance: event.precipChance,
                      durationMins: event.durationMins,
                      raceWeekNum: event.raceWeekNum,
                      seriesId: event.seriesId,
                      seasonId: event.seasonId,
                      sportingRuleset: event.sportingRuleset,
                      discoveryNotifiedAt:
                        !isInitialEventSeed && end > syncNow ? null : new Date(0),
                      carClasses: {
                        connect: dbCarClassIds.map((id) => ({ id })),
                      },
                    },
                  })

            const txWrittenRaces: ExistingRaceSnapshot[] = []
            if (wasAdoption) {
              for (const r of dedupedRaces) {
                const rStart = new Date(r.startTime)
                const rEnd = new Date(r.endTime)
                const existingRaceByStart = existingRacesByStartMs.get(rStart.getTime())

                if (existingRaceByStart?.id) {
                  const needsRaceUpdate =
                    (r.externalId !== undefined &&
                      existingRaceByStart.externalId !== r.externalId) ||
                    existingRaceByStart.endTime.getTime() !== rEnd.getTime()

                  if (needsRaceUpdate) {
                    const updatedRace = await tx.race.update({
                      where: { id: existingRaceByStart.id },
                      data: {
                        ...(r.externalId !== undefined ? { externalId: r.externalId } : {}),
                        endTime: rEnd,
                      },
                    })
                    txWrittenRaces.push({
                      id: updatedRace?.id ?? existingRaceByStart.id,
                      externalId: r.externalId ?? existingRaceByStart.externalId,
                      startTime: rStart,
                      endTime: rEnd,
                      eventId: savedEvent.id,
                    })
                  }
                } else if (!existingRaceByStart) {
                  if (r.externalId) {
                    const upsertedRace = await tx.race.upsert({
                      where: { externalId: r.externalId },
                      update: {
                        startTime: rStart,
                        endTime: rEnd,
                        eventId: savedEvent.id,
                      },
                      create: {
                        externalId: r.externalId,
                        startTime: rStart,
                        endTime: rEnd,
                        eventId: savedEvent.id,
                      },
                    })
                    txWrittenRaces.push({
                      ...(upsertedRace?.id ? { id: upsertedRace.id } : {}),
                      externalId: r.externalId,
                      startTime: rStart,
                      endTime: rEnd,
                      eventId: savedEvent.id,
                    })
                  } else {
                    const createdRace = await tx.race.create({
                      data: {
                        startTime: rStart,
                        endTime: rEnd,
                        eventId: savedEvent.id,
                      },
                    })
                    txWrittenRaces.push({
                      ...(createdRace?.id ? { id: createdRace.id } : {}),
                      externalId: null,
                      startTime: rStart,
                      endTime: rEnd,
                      eventId: savedEvent.id,
                    })
                  }
                }
              }
            } else {
              for (const r of racesToUpsert) {
                txWrittenRaces.push(
                  await syncSingleRaceRecord(
                    tx.race,
                    r,
                    savedEvent.id,
                    existingRacesByExternalId,
                    existingRacesByStartMs
                  )
                )
              }
            }

            return { savedEvent, txWrittenRaces }
          })
          savedEventId = upsertedResult.savedEvent.id
          writtenRaces = upsertedResult.txWrittenRaces
          writtenCount += 1

          if (wasAdoption && adoption) {
            pendingExternalIdAdoption = false
            logger.info(
              {
                eventId: savedEventId,
                previousExternalId: adoption.match.previousExternalId,
                newExternalId: externalId,
                previousSeasonId: adoption.snapshot.seasonId ?? null,
                newSeasonId: event.seasonId ?? null,
                matchTier: adoption.match.matchTier,
              },
              'Reconciled replaced iRacing season onto existing event'
            )
          }
        }

        // Keep local snapshot in sync so any duplicate entry with the same externalId
        // compares accurately against the latest persisted state.
        const nextRacesByKey = new Map<string, ExistingRaceSnapshot>()
        for (const existingRace of currentSnapshot?.races ?? []) {
          const key =
            existingRace.id ?? existingRace.externalId ?? String(existingRace.startTime.getTime())
          nextRacesByKey.set(key, existingRace)
        }
        for (const writtenRace of writtenRaces) {
          if (writtenRace.id) {
            if (writtenRace.externalId) {
              nextRacesByKey.delete(writtenRace.externalId)
            }
            nextRacesByKey.delete(String(writtenRace.startTime.getTime()))
          }
          const key =
            writtenRace.id ?? writtenRace.externalId ?? String(writtenRace.startTime.getTime())
          nextRacesByKey.set(key, writtenRace)
        }
        currentSnapshot = {
          id: savedEventId,
          externalId,
          name: event.name,
          startTime: start,
          endTime: end,
          track: event.track,
          trackConfig:
            event.trackConfig !== undefined
              ? event.trackConfig
              : (currentSnapshot?.trackConfig ?? null),
          iracingTrackId:
            incomingIracingTrackId !== undefined
              ? incomingIracingTrackId
              : (currentSnapshot?.iracingTrackId ?? null),
          description:
            event.description !== undefined
              ? event.description
              : (currentSnapshot?.description ?? null),
          licenseGroup:
            event.licenseGroup !== undefined
              ? event.licenseGroup
              : (currentSnapshot?.licenseGroup ?? null),
          tempValue:
            event.tempValue !== undefined ? event.tempValue : (currentSnapshot?.tempValue ?? null),
          tempUnits:
            event.tempUnits !== undefined ? event.tempUnits : (currentSnapshot?.tempUnits ?? null),
          relHumidity:
            event.relHumidity !== undefined
              ? event.relHumidity
              : (currentSnapshot?.relHumidity ?? null),
          skies: event.skies !== undefined ? event.skies : (currentSnapshot?.skies ?? null),
          precipChance:
            event.precipChance !== undefined
              ? event.precipChance
              : (currentSnapshot?.precipChance ?? null),
          durationMins:
            event.durationMins !== undefined
              ? event.durationMins
              : (currentSnapshot?.durationMins ?? null),
          raceWeekNum:
            event.raceWeekNum !== undefined
              ? event.raceWeekNum
              : (currentSnapshot?.raceWeekNum ?? null),
          seriesId:
            event.seriesId !== undefined ? event.seriesId : (currentSnapshot?.seriesId ?? null),
          seasonId:
            event.seasonId !== undefined ? event.seasonId : (currentSnapshot?.seasonId ?? null),
          sportingRuleset:
            event.sportingRuleset !== undefined
              ? event.sportingRuleset
              : (currentSnapshot?.sportingRuleset ?? null),
          carClasses: dbCarClassIds.map((id) => ({ id })),
          races: Array.from(nextRacesByKey.values()),
        }
        wasKnown = true

        if (isNewEvent && end > syncNow) {
          isNewlyDiscoveredUpcoming = true
        }
      }

      return isNewlyDiscoveredUpcoming
    }
  )

  const newEventsCount = discoveryResults.filter(Boolean).length

  return { newEventsCount, unchangedCount, writtenCount }
}

export interface FlushDiscoveryDigestResult {
  flushedCount: number
  sent: boolean
  reason: 'no_pending_events' | 'already_sent_window' | 'outside_window' | 'sent' | 'send_failed'
}

async function flushDiscoveryDigestSafely(source: SyncSource): Promise<void> {
  try {
    const digestResult = await flushPendingNewEventsDigest(new Date())
    if (digestResult.sent) {
      logger.info(
        { source, count: digestResult.flushedCount },
        `[${source}] Sent new events Discord digest (${digestResult.flushedCount} event(s))`
      )
    }
  } catch (notifyError) {
    logger.error({ err: notifyError, source }, 'Failed to send new events Discord notification')
  }
}

/**
 * Checks for pending synced upcoming events (`externalId != null`, `discoveryNotifiedAt == null`,
 * `endTime > now`) and sends a single batched Discord digest when inside the configured schedule
 * window without having already flushed in the current window.
 */
export async function flushPendingNewEventsDigest(
  now: Date = new Date()
): Promise<FlushDiscoveryDigestResult> {
  const pendingEvents = await prisma.event.findMany({
    where: {
      externalId: { not: null },
      discoveryNotifiedAt: null,
      endTime: { gt: now },
    },
    select: {
      id: true,
      externalId: true,
      name: true,
      track: true,
      trackConfig: true,
      startTime: true,
      endTime: true,
      durationMins: true,
      tempValue: true,
      precipChance: true,
      seriesId: true,
      seasonId: true,
      raceWeekNum: true,
      carClasses: { select: { name: true, shortName: true, alias: true } },
      races: { select: { startTime: true }, orderBy: { startTime: 'asc' } },
    },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
  })

  if (pendingEvents.length === 0) {
    return { flushedCount: 0, sent: false, reason: 'no_pending_events' }
  }

  const latestAggregate = await prisma.event.aggregate({
    where: {
      externalId: { not: null },
      discoveryNotifiedAt: { not: null },
    },
    _max: {
      discoveryNotifiedAt: true,
    },
  })
  const lastNotifiedAt = latestAggregate?._max?.discoveryNotifiedAt ?? null

  const decision = shouldFlushDiscoveryDigest(now, lastNotifiedAt, getNewEventsDigestConfig())
  if (!decision.shouldFlush) {
    logger.info(
      {
        pendingCount: pendingEvents.length,
        inDispatchWindow: decision.inDispatchWindow,
        alreadySentThisWindow: decision.alreadySentThisWindow,
        currentWindowStart: Number.isNaN(decision.currentWindowStart.getTime())
          ? null
          : decision.currentWindowStart.toISOString(),
      },
      'Deferring new events discovery digest outside dispatch window or after already-sent window'
    )
    return {
      flushedCount: 0,
      sent: false,
      reason: decision.alreadySentThisWindow ? 'already_sent_window' : 'outside_window',
    }
  }

  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const payload: NewEventNotificationData[] = pendingEvents.map((event) => {
    const seenClassKeys = new Set<string>()
    const carClasses: string[] = []
    for (const cc of event.carClasses) {
      const label = getCarClassDisplayName(cc).trim()
      if (!label) continue
      const key = label.toLowerCase()
      if (seenClassKeys.has(key)) continue
      seenClassKeys.add(key)
      carClasses.push(label)
    }
    carClasses.sort((a, b) => a.localeCompare(b))

    const raceTimes = event.races.map((r) => r.startTime).sort((a, b) => a.getTime() - b.getTime())

    return {
      name: event.name,
      track: event.track,
      trackConfig: event.trackConfig ?? null,
      startTime: event.startTime,
      endTime: event.endTime,
      raceTimes,
      durationMins: event.durationMins ?? null,
      tempValue: event.tempValue ?? null,
      precipChance: event.precipChance ?? null,
      seriesId: resolveSeriesId({ seriesId: event.seriesId ?? null, externalId: event.externalId }),
      seasonId: resolveSeasonId({ seasonId: event.seasonId ?? null, externalId: event.externalId }),
      raceWeekNum: resolveRaceWeekNum({
        raceWeekNum: event.raceWeekNum ?? null,
        externalId: event.externalId,
      }),
      carClasses,
      eventUrl: `${baseUrl}/events?eventId=${event.id}`,
    }
  })

  const sent = await sendNewEventsNotification(payload)
  if (sent !== true) {
    logger.warn(
      { pendingCount: pendingEvents.length },
      'New events discovery digest send did not succeed; leaving events queued for next window'
    )
    return { flushedCount: 0, sent: false, reason: 'send_failed' }
  }

  await prisma.event.updateMany({
    where: {
      id: { in: pendingEvents.map((e) => e.id) },
      discoveryNotifiedAt: null,
    },
    data: {
      discoveryNotifiedAt: now,
    },
  })

  return { flushedCount: pendingEvents.length, sent: true, reason: 'sent' }
}

/**
 * Batch-syncs unique TeamMember records using one lookup, skipping unchanged
 * display names, bulk-inserting new members via createMany, and updating
 * renamed members with bounded concurrency.
 */
async function syncTeamMembersRecords(
  members: ReadonlyArray<{ custId: number; displayName: string }>
): Promise<Map<number, TeamMemberRecord>> {
  const uniqueByCustId = new Map<number, { custId: number; displayName: string }>()
  for (const member of members) {
    uniqueByCustId.set(member.custId, member)
  }

  const resolvedByCustId = new Map<number, TeamMemberRecord>()
  if (uniqueByCustId.size === 0) {
    return resolvedByCustId
  }

  const custIds = Array.from(uniqueByCustId.keys())
  const existingRows = await prisma.teamMember.findMany({
    where: { custId: { in: custIds } },
    select: { id: true, custId: true, displayName: true },
  })
  const existingByCustId = new Map(existingRows.map((row) => [row.custId, row]))

  const toCreate: Array<{ custId: number; displayName: string }> = []
  const toUpdate: Array<{ custId: number; displayName: string }> = []

  for (const member of uniqueByCustId.values()) {
    const existing = existingByCustId.get(member.custId)
    if (!existing) {
      toCreate.push(member)
    } else if (existing.displayName === member.displayName) {
      resolvedByCustId.set(member.custId, existing)
    } else {
      toUpdate.push(member)
    }
  }

  if (toCreate.length > 0) {
    await prisma.teamMember.createMany({
      data: toCreate.map((member) => ({
        custId: member.custId,
        displayName: member.displayName,
      })),
      skipDuplicates: true,
    })

    const createdRows = await prisma.teamMember.findMany({
      where: { custId: { in: toCreate.map((m) => m.custId) } },
      select: { id: true, custId: true, displayName: true },
    })
    const createdByCustId = new Map(createdRows.map((row) => [row.custId, row]))

    for (const member of toCreate) {
      const row = createdByCustId.get(member.custId)
      if (!row || row.displayName !== member.displayName) {
        toUpdate.push(member)
      } else {
        resolvedByCustId.set(member.custId, row)
      }
    }
  }

  if (toUpdate.length > 0) {
    const upserted = await mapWithConcurrency(toUpdate, SYNC_DB_CONCURRENCY, (member) =>
      prisma.teamMember.upsert({
        where: { custId: member.custId },
        create: {
          custId: member.custId,
          displayName: member.displayName,
        },
        update: {
          displayName: member.displayName,
        },
        select: { id: true, custId: true, displayName: true },
      })
    )
    for (const row of upserted) {
      resolvedByCustId.set(row.custId, row)
    }
  }

  return resolvedByCustId
}

/**
 * Applies only the changed team membership relations and TeamMemberRole records
 * for a single team, skipping the transaction entirely when the DB already matches.
 */
async function applyTeamMembershipDiff(
  teamId: string,
  uniqueMembers: readonly IRacingTeamMember[],
  teamMemberByCustId: ReadonlyMap<number, TeamMemberRecord>,
  usersByCustId: ReadonlyMap<number, string[]>,
  existingTeam?: ExistingTeamSnapshot
): Promise<{ synced: boolean; memberCount: number; changed: boolean }> {
  const resolvedMembers: TeamMemberRecord[] = []
  for (const member of uniqueMembers) {
    const record = teamMemberByCustId.get(member.custId)
    if (record) {
      resolvedMembers.push(record)
    }
  }

  const desiredTeamMemberIds = resolvedMembers.map((tm) => tm.id)

  const matchingUserIdSet = new Set<string>()
  for (const member of uniqueMembers) {
    const userIds = usersByCustId.get(member.custId)
    if (userIds) {
      for (const userId of userIds) {
        matchingUserIdSet.add(userId)
      }
    }
  }
  const desiredUserIds = Array.from(matchingUserIdSet)

  const roleByCustId = new Map(
    uniqueMembers.map((m) => [m.custId, { isOwner: m.owner || false, isAdmin: m.admin || false }])
  )
  const desiredRoles = resolvedMembers.map((tm) => {
    const role = roleByCustId.get(tm.custId)
    return {
      teamMemberId: tm.id,
      teamId,
      isOwner: role?.isOwner ?? false,
      isAdmin: role?.isAdmin ?? false,
    }
  })

  const teamMembersChanged =
    !existingTeam ||
    !Array.isArray(existingTeam.teamMembers) ||
    !hasSameStringSet(
      existingTeam.teamMembers.map((m) => m.id),
      desiredTeamMemberIds
    )

  const enrolledUsersChanged =
    !existingTeam ||
    !Array.isArray(existingTeam.members) ||
    !hasSameStringSet(
      existingTeam.members.map((u) => u.id),
      desiredUserIds
    )

  const rolesChanged = haveTeamRolesChanged(existingTeam?.roles, desiredRoles)

  if (!teamMembersChanged && !enrolledUsersChanged && !rolesChanged) {
    return { synced: true, memberCount: uniqueMembers.length, changed: false }
  }

  const txOps: Array<Prisma.PrismaPromise<unknown>> = []

  if (rolesChanged) {
    txOps.push(
      prisma.teamMemberRole.deleteMany({
        where: { teamId },
      })
    )
    if (desiredRoles.length > 0) {
      txOps.push(
        prisma.teamMemberRole.createMany({
          data: desiredRoles,
        })
      )
    }
  }

  if (teamMembersChanged || enrolledUsersChanged) {
    txOps.push(
      prisma.team.update({
        where: { id: teamId },
        data: {
          ...(teamMembersChanged
            ? {
                teamMembers: {
                  set: desiredTeamMemberIds.map((id) => ({ id })),
                },
              }
            : {}),
          ...(enrolledUsersChanged
            ? {
                members: {
                  set: desiredUserIds.map((id) => ({ id })),
                },
              }
            : {}),
        },
      })
    )
  }

  if (txOps.length === 1) {
    await txOps[0]
  } else {
    await prisma.$transaction(txOps)
  }

  return { synced: true, memberCount: uniqueMembers.length, changed: true }
}

/**
 * Orchestrates the synchronization of car classes, special events, and driver stats from iRacing.
 * Can be triggered manually by an admin or automatically via a cron job.
 * Coalesces overlapping triggers in-process so concurrent cron/manual requests cannot
 * run duplicate high-volume syncs simultaneously.
 */
export async function runIRacingSync(
  source: SyncSource = SyncSource.MANUAL
): Promise<IRacingSyncResult> {
  if (!features.iracingSync) {
    return { success: false as const, error: 'iRacing integration is not enabled' }
  }

  if (inFlightSyncPromise) {
    const coalescedSource = inFlightSyncSource
    logger.info(
      { source, coalescedSource },
      'iRacing sync already in progress; reusing in-flight sync'
    )
    const result = await inFlightSyncPromise
    if (source === SyncSource.CRON && coalescedSource !== SyncSource.CRON && result.success) {
      await flushDiscoveryDigestSafely(source)
    }
    return result
  }

  inFlightSyncSource = source
  const syncPromise = executeIRacingSync(source).finally(() => {
    if (inFlightSyncPromise === syncPromise) {
      inFlightSyncPromise = null
      inFlightSyncSource = null
    }
  })

  inFlightSyncPromise = syncPromise
  return syncPromise
}

async function executeIRacingSync(source: SyncSource): Promise<IRacingSyncResult> {
  const syncStart = performance.now()
  const phaseDurationsMs: SyncPhaseDurationsMs = {
    fetchGlobal: 0,
    carClasses: 0,
    events: 0,
    users: 0,
    teams: 0,
    totalMs: 0,
  }

  // 1. Initialize Sync Log
  const log = await prisma.syncLog.create({
    data: {
      status: SyncStatus.IN_PROGRESS,
      source,
    },
  })

  try {
    // 2. Fetch Global Data from iRacing API
    const [externalEvents, externalCarClasses] = await runTimedPhase(
      'fetchGlobal',
      phaseDurationsMs,
      () => Promise.all([fetchSpecialEvents(), fetchCarClasses()])
    )
    logger.info(
      `[${source}] Fetched ${externalEvents.length} events and ${externalCarClasses.length} car classes from iRacing.`
    )

    // 3. Sync Car Classes First
    const carClassesResult = await runTimedPhase('carClasses', phaseDurationsMs, () =>
      syncCarClasses(externalCarClasses)
    )
    logger.info(
      `[${source}] Synced ${carClassesResult.carClassMap.size} car classes (created=${carClassesResult.createdCount}, updated=${carClassesResult.updatedCount}, unchanged=${carClassesResult.unchangedCount}).`
    )

    // 4. Sync Special Events
    const eventsResult = await runTimedPhase('events', phaseDurationsMs, () =>
      syncEvents(externalEvents, carClassesResult.carClassMap)
    )
    logger.info(
      `[${source}] Synced ${externalEvents.length} events (written=${eventsResult.writtenCount}, unchanged=${eventsResult.unchangedCount}, new=${eventsResult.newEventsCount}).`
    )

    // 5. Sync Driver Stats for all users with iracingCustomerId
    const usersResult = await runTimedPhase('users', phaseDurationsMs, async () => {
      const usersToSync = await prisma.user.findMany({
        where: {
          iracingCustomerId: { not: null },
        },
        select: { id: true, iracingCustomerId: true, iracingName: true },
      })

      logger.info(`[${source}] Syncing stats for ${usersToSync.length} users...`)

      const existingRacerStats =
        usersToSync.length > 0
          ? await prisma.racerStats.findMany({
              where: {
                userId: { in: usersToSync.map((u) => u.id) },
              },
              select: {
                userId: true,
                ...RACER_STATS_SELECT,
              },
            })
          : []

      const statsByUserId = new Map<string, Map<number, RacerStatsSnapshot>>()
      for (const row of existingRacerStats) {
        let userMap = statsByUserId.get(row.userId)
        if (!userMap) {
          userMap = new Map()
          statsByUserId.set(row.userId, userMap)
        }
        userMap.set(row.categoryId, row)
      }

      let unchangedCount = 0
      let failedCount = 0

      await mapWithConcurrency(usersToSync, SYNC_API_CONCURRENCY, async (user) => {
        try {
          const result = await syncUserStatsInternal(user.id, user.iracingCustomerId ?? undefined, {
            preloadedIracingName: user.iracingName,
            preloadedStats: statsByUserId.get(user.id) ?? EMPTY_RACER_STATS_MAP,
            skipRosterRevalidate: true,
            skipUnchangedRevalidate: true,
          })
          if (!result.changed) {
            unchangedCount += 1
          }
        } catch (userError) {
          failedCount += 1
          logger.error({ err: userError, userId: user.id, source }, 'Failed to sync stats for user')
        }
      })

      return { usersToSync, unchangedCount, failedCount }
    })
    const { usersToSync } = usersResult
    logger.info(
      `[${source}] Finished syncing stats (total=${usersToSync.length}, unchanged=${usersResult.unchangedCount}, failed=${usersResult.failedCount}).`
    )

    // 5a. Reconcile any unlinked historical RaceResultDriver rows for registered users
    let reconciledLinkedCount = 0
    if (usersToSync.length > 0) {
      try {
        const { linkedCount } = await reconcileUnlinkedDriverLinks(usersToSync)
        reconciledLinkedCount = linkedCount
        if (linkedCount > 0) {
          logger.info(
            { source, linkedCount },
            `[${source}] Reconciled ${linkedCount} unlinked race result driver record(s).`
          )
        }
      } catch (reconcileError) {
        logger.error(
          { err: reconcileError, source },
          'Failed to reconcile race result driver links'
        )
      }
    }

    // 5b. Sync iRacing Team Memberships for all registered official iRacing teams.
    // Real iRacing team IDs returned by /data/team/get are negative integers (e.g. -330963),
    // so official vs. manual placeholder teams are distinguished explicitly by Team.isManualPlaceholder.
    const teamsResult = await runTimedPhase('teams', phaseDurationsMs, async () => {
      const teamsToSync = await prisma.team.findMany({
        where: REAL_TEAM_WHERE,
        select: TEAM_SNAPSHOT_SELECT,
      })

      logger.info(`[${source}] Syncing memberships for ${teamsToSync.length} teams...`)

      if (teamsToSync.length === 0) {
        return { totalAttempted: 0, syncedTeamsCount: 0, unchangedCount: 0, failedCount: 0 }
      }

      let failedCount = 0

      type FetchedTeamRoster = {
        team: ExistingTeamSnapshot
        uniqueMembers: IRacingTeamMember[]
      }

      const fetchedRosters = await mapWithConcurrency(
        teamsToSync,
        SYNC_API_CONCURRENCY,
        async (team): Promise<FetchedTeamRoster | null> => {
          if (!team.iracingTeamId || !Number.isInteger(team.iracingTeamId)) {
            logger.warn(
              { teamId: team.id, iracingTeamId: team.iracingTeamId },
              'Skipping team member sync for invalid iracingTeamId'
            )
            return null
          }

          try {
            const iracingMembers = await fetchTeamMembers(team.iracingTeamId)
            // Every valid iRacing team has at least its owner; fetchTeamMembers returns []
            // on transient network/auth errors, so preserve cached memberships rather than wiping.
            if (iracingMembers.length === 0) {
              logger.warn(
                { teamId: team.id, iracingTeamId: team.iracingTeamId },
                'Received empty roster from iRacing; preserving cached team memberships'
              )
              return null
            }

            const uniqueMembers = Array.from(
              new Map(iracingMembers.map((m) => [m.custId, m])).values()
            )
            return { team, uniqueMembers }
          } catch (teamError) {
            failedCount += 1
            logger.error(
              { err: teamError, teamId: team.id, iracingTeamId: team.iracingTeamId, source },
              'Failed to sync memberships for team'
            )
            return null
          }
        }
      )

      const validRosters = fetchedRosters.filter(
        (entry): entry is FetchedTeamRoster => entry !== null
      )

      if (validRosters.length === 0) {
        return {
          totalAttempted: teamsToSync.length,
          syncedTeamsCount: 0,
          unchangedCount: 0,
          failedCount,
        }
      }

      // Deduplicate and batch-sync all TeamMember records once across all fetched teams
      // to eliminate cross-team duplicate upserts and pool contention.
      const allUniqueMembers: Array<{ custId: number; displayName: string }> = []
      for (const { uniqueMembers } of validRosters) {
        for (const member of uniqueMembers) {
          allUniqueMembers.push({ custId: member.custId, displayName: member.displayName })
        }
      }

      let teamMemberByCustId: Map<number, TeamMemberRecord>
      try {
        teamMemberByCustId = await syncTeamMembersRecords(allUniqueMembers)
      } catch (memberSyncError) {
        failedCount += validRosters.length
        logger.error(
          { err: memberSyncError, source, teamsAffected: validRosters.length },
          'Failed to sync team member records'
        )
        return {
          totalAttempted: teamsToSync.length,
          syncedTeamsCount: 0,
          unchangedCount: 0,
          failedCount,
        }
      }

      const usersByCustId = buildUsersByCustomerId(usersToSync)
      let syncedTeamsCount = 0
      let unchangedCount = 0

      await mapWithConcurrency(
        validRosters,
        SYNC_DB_CONCURRENCY,
        async ({ team, uniqueMembers }) => {
          try {
            const teamSyncResult = await applyTeamMembershipDiff(
              team.id,
              uniqueMembers,
              teamMemberByCustId,
              usersByCustId,
              team
            )
            if (teamSyncResult.synced) {
              syncedTeamsCount += 1
              if (!teamSyncResult.changed) {
                unchangedCount += 1
              }
            }
          } catch (teamError) {
            failedCount += 1
            logger.error(
              { err: teamError, teamId: team.id, iracingTeamId: team.iracingTeamId, source },
              'Failed to sync memberships for team'
            )
          }
        }
      )

      return {
        totalAttempted: teamsToSync.length,
        syncedTeamsCount,
        unchangedCount,
        failedCount,
      }
    })
    const { syncedTeamsCount } = teamsResult
    logger.info(
      `[${source}] Finished syncing team memberships (${syncedTeamsCount}/${teamsResult.totalAttempted}, unchanged=${teamsResult.unchangedCount}, failed=${teamsResult.failedCount}).`
    )

    // 5c. Re-evaluate stored INSUFFICIENT_SRG_DRIVERS results against updated SRG team memberships
    let reconciledUpgradedCount = 0
    try {
      const { upgradedCount } = await reconcileInsufficientQualificationResults()
      reconciledUpgradedCount = upgradedCount
      if (upgradedCount > 0) {
        logger.info(
          { source, upgradedCount },
          `[${source}] Retroactively qualified ${upgradedCount} race result(s) after team membership sync.`
        )
      }
    } catch (reconcileError) {
      logger.error(
        { err: reconcileError, source },
        'Failed to reconcile race result participation qualifications'
      )
    }

    // 6. Update Log to Success
    await prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status: SyncStatus.SUCCESS,
        endTime: new Date(),
        count: externalEvents.length,
      },
    })

    if (source === SyncSource.CRON) {
      await flushDiscoveryDigestSafely(source)
    } else if (eventsResult.newEventsCount > 0) {
      logger.info(
        { source, count: eventsResult.newEventsCount },
        `[${source}] Queued ${eventsResult.newEventsCount} new event(s) for the next scheduled discovery digest`
      )
    }

    if (source === SyncSource.CRON) {
      await handleCronSyncRecoveryAlert(log.id, {
        eventsCount: externalEvents.length,
        carClassesCount: externalCarClasses.length,
        usersCount: usersToSync.length,
        teamsCount: syncedTeamsCount,
      })
    }

    revalidatePath('/events')
    revalidatePath('/roster')
    revalidatePath('/admin')
    if (reconciledLinkedCount > 0 || reconciledUpgradedCount > 0) {
      revalidatePath('/hall-of-fame')
      revalidatePath('/trophy-room')
    }

    phaseDurationsMs.totalMs = Math.round(performance.now() - syncStart)

    logger.info(
      {
        source,
        phaseDurationsMs,
        counts: {
          events: externalEvents.length,
          newEvents: eventsResult.newEventsCount,
          carClasses: externalCarClasses.length,
          users: usersToSync.length,
          teams: syncedTeamsCount,
          teamsAttempted: teamsResult.totalAttempted,
        },
        skipped: {
          carClassesUnchanged: carClassesResult.unchangedCount,
          eventsUnchanged: eventsResult.unchangedCount,
          usersUnchanged: usersResult.unchangedCount,
          teamsUnchanged: teamsResult.unchangedCount,
        },
        failures: {
          usersFailed: usersResult.failedCount,
          teamsFailed: teamsResult.failedCount,
        },
      },
      `[${source}] Completed iRacing sync in ${phaseDurationsMs.totalMs}ms`
    )

    // 6b. Optional iRacePlan strategy link auto-sync (isolated — never aborts event sync)
    let iraceplanSync: IRacePlanSyncSummary | undefined
    try {
      const iraceplanResult = await syncUpcomingIRacePlanLinks({
        trigger: source === SyncSource.CRON ? 'cron' : 'manual',
      })
      if (iraceplanResult.status !== 'unconfigured') {
        iraceplanSync =
          iraceplanResult.status === 'failed'
            ? {
                status: 'failed',
                linkedCount: iraceplanResult.linkedCount,
                error: iraceplanResult.error,
              }
            : {
                status: iraceplanResult.status,
                linkedCount: iraceplanResult.linkedCount,
              }
      }
    } catch (iraceplanError) {
      logger.warn(
        { err: iraceplanError, source },
        'Unexpected error running iRacePlan strategy link sync'
      )
      iraceplanSync = {
        status: 'failed',
        linkedCount: 0,
        error: 'iRacePlan sync failed unexpectedly',
      }
    }

    return {
      success: true as const,
      eventsCount: externalEvents.length,
      newEventsCount: eventsResult.newEventsCount,
      carClassesCount: externalCarClasses.length,
      usersCount: usersToSync.length,
      teamsCount: syncedTeamsCount,
      phaseDurationsMs,
      ...(iraceplanSync ? { iraceplanSync } : {}),
    }
  } catch (error: unknown) {
    phaseDurationsMs.totalMs = Math.round(performance.now() - syncStart)
    const message = error instanceof Error ? error.message : 'Unknown error'
    // Log individual CRON sync failures at warn level so transient 1–2 blips do not
    // open GCP Cloud Error Reporting groups; sustained outages escalate to error via
    // ConsecutiveSyncFailureError in handleCronSyncFailureAlert.
    if (source === SyncSource.CRON) {
      logger.warn({ err: error, source, phaseDurationsMs }, 'Failed to sync iRacing data')
    } else {
      logger.error({ err: error, source, phaseDurationsMs }, 'Failed to sync iRacing data')
    }

    // 7. Update Log to Failure
    await prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status: SyncStatus.FAILURE,
        endTime: new Date(),
        error: message,
      },
    })

    if (source === SyncSource.CRON) {
      await handleCronSyncFailureAlert(message, error)
    }

    return {
      success: false as const,
      error: message,
    }
  }
}

async function syncUserStatsInternal(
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

  const shouldUpdateName =
    existingIracingName === undefined || existingIracingName !== memberInfo.displayName

  const licenses = Object.values(memberInfo.licenses)
  const changedLicenses = licenses.filter((lic) => {
    const existing = existingStatsMap.get(lic.categoryId)
    return !existing || hasRacerStatsChanged(existing, lic)
  })

  const writeOps: Array<Prisma.PrismaPromise<unknown>> = []

  if (shouldUpdateName) {
    writeOps.push(
      prisma.user.update({
        where: { id: userId },
        data: { iracingName: memberInfo.displayName },
      })
    )
  }

  for (const lic of changedLicenses) {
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

  const changed = writeOps.length > 0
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

  return { success: true, count: licenses.length, changed }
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

/**
 * Syncs iRacing team memberships for a single team, updating TeamMember rows,
 * TeamMemberRole records, and enrolled User-to-Team relations atomically.
 */
export async function syncSingleTeamMembers(
  teamId: string,
  iracingTeamId: number,
  preloadedUsers?: Array<{ id: string; iracingCustomerId: number | null }>
): Promise<{ synced: boolean; memberCount: number }> {
  if (!iracingTeamId || !Number.isInteger(iracingTeamId)) {
    logger.warn({ teamId, iracingTeamId }, 'Skipping team member sync for invalid iracingTeamId')
    return { synced: false, memberCount: 0 }
  }

  const iracingMembers = await fetchTeamMembers(iracingTeamId)

  // Every valid iRacing team has at least its owner; fetchTeamMembers returns []
  // on transient network/auth errors, so preserve cached memberships rather than wiping.
  if (iracingMembers.length === 0) {
    logger.warn(
      { teamId, iracingTeamId },
      'Received empty roster from iRacing; preserving cached team memberships'
    )
    return { synced: false, memberCount: 0 }
  }

  const uniqueMembers = Array.from(new Map(iracingMembers.map((m) => [m.custId, m])).values())

  const [teamMemberByCustId, users, existingTeam] = await Promise.all([
    syncTeamMembersRecords(uniqueMembers),
    preloadedUsers !== undefined
      ? Promise.resolve(preloadedUsers)
      : prisma.user.findMany({
          where: {
            iracingCustomerId: {
              not: null,
            },
          },
          select: {
            id: true,
            iracingCustomerId: true,
          },
        }),
    prisma.team.findUnique({
      where: { id: teamId },
      select: TEAM_SNAPSHOT_SELECT,
    }),
  ])

  const usersByCustId = buildUsersByCustomerId(users)
  const result = await applyTeamMembershipDiff(
    teamId,
    uniqueMembers,
    teamMemberByCustId,
    usersByCustId,
    existingTeam ?? undefined
  )

  if (result.changed) {
    try {
      const { upgradedCount } = await reconcileInsufficientQualificationResults()
      if (upgradedCount > 0) {
        logger.info(
          { teamId, iracingTeamId, upgradedCount },
          `Retroactively qualified ${upgradedCount} race result(s) after team membership sync.`
        )
      }
    } catch (reconcileError) {
      logger.error(
        { err: reconcileError, teamId, iracingTeamId },
        'Failed to reconcile race result participation qualifications after team membership sync'
      )
    }
  }

  return { synced: result.synced, memberCount: result.memberCount }
}

export const TEAM_SYNC_COOLDOWN_MS = 2 * 60 * 1000

export type UserTeamSyncResult =
  | {
      success: true
      skippedCooldown: false
      syncedTeamsCount: number
      totalTeamsCount: number
      lastSyncedAt: string
    }
  | {
      success: true
      skippedCooldown: true
      retryAfterSeconds: number
      lastSyncedAt: string
    }
  | {
      success: false
      error: string
    }

let inFlightTeamSyncPromise: Promise<UserTeamSyncResult> | null = null
let lastTeamSyncCompletedAt: number | null = null

export function _resetTeamSyncStateForTesting() {
  inFlightTeamSyncPromise = null
  lastTeamSyncCompletedAt = null
}

/**
 * Refreshes iRacing memberships for all iRacing-linked teams on behalf of an
 * authenticated user. Coalesces concurrent requests and enforces a short global
 * cooldown so repeated clicks do not exhaust iRacing API rate limits.
 */
export async function syncAllTeamMembersForUser(
  now: number = Date.now()
): Promise<UserTeamSyncResult> {
  if (!features.iracingSync) {
    return { success: false, error: 'iRacing integration is not enabled.' }
  }

  if (inFlightTeamSyncPromise) {
    logger.info('User team sync already in progress; reusing in-flight sync')
    return inFlightTeamSyncPromise
  }

  if (lastTeamSyncCompletedAt !== null) {
    const elapsedMs = now - lastTeamSyncCompletedAt
    if (elapsedMs >= 0 && elapsedMs < TEAM_SYNC_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((TEAM_SYNC_COOLDOWN_MS - elapsedMs) / 1000))
      return {
        success: true,
        skippedCooldown: true,
        retryAfterSeconds,
        lastSyncedAt: new Date(lastTeamSyncCompletedAt).toISOString(),
      }
    }
  }

  const syncPromise = executeUserTeamSync().finally(() => {
    if (inFlightTeamSyncPromise === syncPromise) {
      inFlightTeamSyncPromise = null
    }
  })

  inFlightTeamSyncPromise = syncPromise
  return syncPromise
}

async function executeUserTeamSync(): Promise<UserTeamSyncResult> {
  try {
    const [usersToSync, teamsToSync] = await Promise.all([
      prisma.user.findMany({
        where: { iracingCustomerId: { not: null } },
        select: { id: true, iracingCustomerId: true },
      }),
      prisma.team.findMany({
        where: REAL_TEAM_WHERE,
        select: { id: true, iracingTeamId: true },
      }),
    ])

    let syncedTeamsCount = 0
    await mapWithConcurrency(teamsToSync, SYNC_API_CONCURRENCY, async (team) => {
      try {
        const result = await syncSingleTeamMembers(team.id, team.iracingTeamId, usersToSync)
        if (result.synced) {
          syncedTeamsCount += 1
        }
      } catch (teamError) {
        logger.error(
          { err: teamError, teamId: team.id, iracingTeamId: team.iracingTeamId },
          'Failed to sync memberships for team during user-triggered sync'
        )
      }
    })

    if (teamsToSync.length > 0 && syncedTeamsCount === 0) {
      return {
        success: false,
        error: 'Could not sync teams from iRacing right now. Please try again shortly.',
      }
    }

    const completedAt = Date.now()
    lastTeamSyncCompletedAt = completedAt

    revalidatePath('/', 'layout')
    revalidatePath('/profile')
    revalidatePath('/events')
    revalidatePath('/roster')
    revalidatePath('/admin')

    return {
      success: true,
      skippedCooldown: false,
      syncedTeamsCount,
      totalTeamsCount: teamsToSync.length,
      lastSyncedAt: new Date(completedAt).toISOString(),
    }
  } catch (error) {
    logger.error({ err: error }, 'User-triggered team sync failed')
    return {
      success: false,
      error: 'Could not sync teams from iRacing right now. Please try again shortly.',
    }
  }
}
