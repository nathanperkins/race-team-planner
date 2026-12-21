import { getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  resolveRaceWeekNum,
  resolveSeasonId,
  resolveSeriesId,
  type ExistingDisappearedEventCandidate,
  type SyncEventIdentityCandidate,
} from '@/lib/event-sync-matching'
import type { IRacingEvent, IRacingRace } from '@/lib/iracing'
import { parseIRacingTrackId } from '@/lib/track-id-backfill'
import { hasEventMetadataChanged, hasSameStringSet } from './diff-planners'
import type {
  AdoptionRaceWritePlan,
  DigestPayload,
  EventWriteCreateData,
  EventWritePlan,
  EventWriteUpdateData,
  ExistingEventSnapshot,
  ExistingRaceSnapshot,
  PendingDiscoveryEventRow,
} from './types'

const DEFAULT_EVENT_DURATION_MS = 24 * 60 * 60 * 1000

/**
 * Group events by externalId in encounter order so distinct events run
 * concurrently while duplicate externalIds in the same batch stay serialized.
 */
export function groupEventsByExternalId(
  externalEvents: readonly IRacingEvent[]
): Map<string, IRacingEvent[]> {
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
  return eventsByExternalId
}

export function buildUnmatchedIncomingCandidates(
  eventsByExternalId: ReadonlyMap<string, readonly IRacingEvent[]>,
  existingByExternalId: ReadonlyMap<string, ExistingEventSnapshot>,
  syncNow: Date
): {
  unmatchedIncomingCandidates: SyncEventIdentityCandidate[]
  unmatchedSeriesIds: Set<number>
} {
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
        : new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS)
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

  return { unmatchedIncomingCandidates, unmatchedSeriesIds }
}

export function buildDisappearedEventCandidates(
  rawCandidateExisting: readonly ExistingEventSnapshot[],
  incomingExternalIdSet: ReadonlySet<string>,
  syncNow: Date
): {
  disappearedById: Map<string, ExistingEventSnapshot>
  disappearedCandidates: ExistingDisappearedEventCandidate[]
} {
  const disappearedById = new Map<string, ExistingEventSnapshot>()
  const disappearedCandidates: ExistingDisappearedEventCandidate[] = []

  for (const row of rawCandidateExisting) {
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

  return { disappearedById, disappearedCandidates }
}

function deduplicateRaces(races: readonly IRacingRace[]): IRacingRace[] {
  // Deduplicate races by externalId within the event (last entry wins)
  const dedupedRaces: IRacingRace[] = []
  const seenRaceIndex = new Map<string, number>()
  for (const race of races) {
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
  return dedupedRaces
}

export function planSingleEventWrite(input: {
  externalId: string
  event: IRacingEvent
  carClassMap: ReadonlyMap<number, string>
  currentSnapshot: ExistingEventSnapshot | undefined
  wasKnown: boolean
  pendingExternalIdAdoption: boolean
  isInitialEventSeed: boolean
  syncNow: Date
}): EventWritePlan {
  const {
    externalId,
    event,
    carClassMap,
    currentSnapshot,
    wasKnown,
    pendingExternalIdAdoption,
    isInitialEventSeed,
    syncNow,
  } = input

  // Default end time to 24 hours after start if not provided
  const start = new Date(event.startTime)
  const end = event.endTime
    ? new Date(event.endTime)
    : new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS)

  const dbCarClassIds = Array.from(
    new Set(
      (event.carClassIds || [])
        .map((id) => carClassMap.get(id))
        .filter((id): id is string => Boolean(id))
    )
  )

  const isNewEvent = !isInitialEventSeed && !wasKnown
  const isNewlyDiscoveredUpcoming = isNewEvent && end > syncNow
  const dedupedRaces = deduplicateRaces(event.races)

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
  let mode: EventWritePlan['mode']
  if (
    currentSnapshot &&
    !pendingExternalIdAdoption &&
    !metadataChanged &&
    !carClassesChanged &&
    racesToUpsert.length === 0
  ) {
    mode = 'noop'
  } else if (
    currentSnapshot &&
    !pendingExternalIdAdoption &&
    !metadataChanged &&
    !carClassesChanged
  ) {
    mode = 'races_only'
  } else if (wasAdoption) {
    mode = 'adopt_event'
  } else {
    mode = 'upsert_event'
  }

  const eventUpdateData: EventWriteUpdateData = {
    name: event.name,
    startTime: start,
    endTime: end,
    track: event.track,
    trackConfig: event.trackConfig,
    ...(incomingIracingTrackId !== undefined ? { iracingTrackId: incomingIracingTrackId } : {}),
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

  const eventCreateData: EventWriteCreateData = {
    externalId,
    name: event.name,
    startTime: start,
    endTime: end,
    track: event.track,
    trackConfig: event.trackConfig,
    ...(incomingIracingTrackId !== undefined ? { iracingTrackId: incomingIracingTrackId } : {}),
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
    discoveryNotifiedAt: !isInitialEventSeed && end > syncNow ? null : new Date(0),
    carClasses: {
      connect: dbCarClassIds.map((id) => ({ id })),
    },
  }

  const adoptionRacePlans: AdoptionRaceWritePlan[] = []
  if (wasAdoption) {
    for (const r of dedupedRaces) {
      const rStart = new Date(r.startTime)
      const rEnd = new Date(r.endTime)
      const existingRaceByStart = existingRacesByStartMs.get(rStart.getTime())

      if (existingRaceByStart?.id) {
        const needsRaceUpdate =
          (r.externalId !== undefined && existingRaceByStart.externalId !== r.externalId) ||
          existingRaceByStart.endTime.getTime() !== rEnd.getTime()

        if (needsRaceUpdate) {
          adoptionRacePlans.push({
            kind: 'update',
            existingId: existingRaceByStart.id,
            existingExternalId: existingRaceByStart.externalId,
            externalId: r.externalId,
            startTime: rStart,
            endTime: rEnd,
          })
        }
      } else if (!existingRaceByStart) {
        if (r.externalId) {
          adoptionRacePlans.push({
            kind: 'upsert',
            externalId: r.externalId,
            startTime: rStart,
            endTime: rEnd,
          })
        } else {
          adoptionRacePlans.push({
            kind: 'create',
            startTime: rStart,
            endTime: rEnd,
          })
        }
      }
    }
  }

  return {
    mode,
    event,
    externalId,
    start,
    end,
    incomingIracingTrackId,
    dbCarClassIds,
    isNewEvent,
    isNewlyDiscoveredUpcoming,
    metadataChanged,
    carClassesChanged,
    dedupedRaces,
    racesToUpsert,
    existingRacesByExternalId,
    existingRacesByStartMs,
    adoptionRacePlans,
    eventUpdateData,
    eventCreateData,
  }
}

/**
 * Keeps local snapshot in sync so any duplicate entry with the same externalId
 * compares accurately against the latest persisted state.
 */
export function advanceEventSnapshot(
  currentSnapshot: ExistingEventSnapshot | undefined,
  input: {
    savedEventId: string
    externalId: string
    event: IRacingEvent
    start: Date
    end: Date
    incomingIracingTrackId: number | undefined
    dbCarClassIds: readonly string[]
    writtenRaces: readonly ExistingRaceSnapshot[]
  }
): ExistingEventSnapshot {
  const {
    savedEventId,
    externalId,
    event,
    start,
    end,
    incomingIracingTrackId,
    dbCarClassIds,
    writtenRaces,
  } = input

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
    const key = writtenRace.id ?? writtenRace.externalId ?? String(writtenRace.startTime.getTime())
    nextRacesByKey.set(key, writtenRace)
  }

  return {
    id: savedEventId,
    externalId,
    name: event.name,
    startTime: start,
    endTime: end,
    track: event.track,
    trackConfig:
      event.trackConfig !== undefined ? event.trackConfig : (currentSnapshot?.trackConfig ?? null),
    iracingTrackId:
      incomingIracingTrackId !== undefined
        ? incomingIracingTrackId
        : (currentSnapshot?.iracingTrackId ?? null),
    description:
      event.description !== undefined ? event.description : (currentSnapshot?.description ?? null),
    licenseGroup:
      event.licenseGroup !== undefined
        ? event.licenseGroup
        : (currentSnapshot?.licenseGroup ?? null),
    tempValue:
      event.tempValue !== undefined ? event.tempValue : (currentSnapshot?.tempValue ?? null),
    tempUnits:
      event.tempUnits !== undefined ? event.tempUnits : (currentSnapshot?.tempUnits ?? null),
    relHumidity:
      event.relHumidity !== undefined ? event.relHumidity : (currentSnapshot?.relHumidity ?? null),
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
      event.raceWeekNum !== undefined ? event.raceWeekNum : (currentSnapshot?.raceWeekNum ?? null),
    seriesId: event.seriesId !== undefined ? event.seriesId : (currentSnapshot?.seriesId ?? null),
    seasonId: event.seasonId !== undefined ? event.seasonId : (currentSnapshot?.seasonId ?? null),
    sportingRuleset:
      event.sportingRuleset !== undefined
        ? event.sportingRuleset
        : (currentSnapshot?.sportingRuleset ?? null),
    carClasses: dbCarClassIds.map((id) => ({ id })),
    races: Array.from(nextRacesByKey.values()),
  }
}

export function buildNewEventsDigestPayload(
  pendingEvents: readonly PendingDiscoveryEventRow[],
  baseUrl: string
): DigestPayload {
  return pendingEvents.map((event) => {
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
}
