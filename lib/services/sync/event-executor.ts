import { mapWithConcurrency } from '@/lib/concurrency'
import {
  findSeasonReplacementMatches,
  type SeasonReplacementMatch,
} from '@/lib/event-sync-matching'
import type { IRacingEvent, IRacingRace } from '@/lib/iracing'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  advanceEventSnapshot,
  buildDisappearedEventCandidates,
  buildUnmatchedIncomingCandidates,
  groupEventsByExternalId,
  planSingleEventWrite,
} from './event-planner'
import {
  EVENT_SNAPSHOT_SELECT,
  SYNC_DB_CONCURRENCY,
  type ExistingEventSnapshot,
  type ExistingRaceSnapshot,
} from './types'

const logger = createLogger('sync-service')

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
export async function syncEvents(
  externalEvents: readonly IRacingEvent[],
  carClassMap: ReadonlyMap<number, string>
): Promise<{
  newEventsCount: number
  unchangedCount: number
  writtenCount: number
}> {
  const eventsByExternalId = groupEventsByExternalId(externalEvents)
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
  const { unmatchedIncomingCandidates, unmatchedSeriesIds } = buildUnmatchedIncomingCandidates(
    eventsByExternalId,
    existingByExternalId,
    syncNow
  )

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

    const { disappearedById, disappearedCandidates } = buildDisappearedEventCandidates(
      Array.isArray(rawCandidateExisting) ? rawCandidateExisting : [],
      incomingExternalIdSet,
      syncNow
    )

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

      for (let idx = 0; idx < eventGroup.length; idx++) {
        const event = eventGroup[idx]
        const plan = planSingleEventWrite({
          externalId,
          event,
          carClassMap,
          currentSnapshot,
          wasKnown,
          pendingExternalIdAdoption,
          isInitialEventSeed,
          syncNow,
        })

        let savedEventId: string
        let writtenRaces: ExistingRaceSnapshot[] = []
        if (plan.mode === 'noop' && currentSnapshot) {
          savedEventId = currentSnapshot.id
          unchangedCount += 1
        } else if (plan.mode === 'races_only' && currentSnapshot) {
          // Event row and car classes are unchanged; only upsert added/modified races
          savedEventId = currentSnapshot.id
          if (plan.racesToUpsert.length === 1) {
            writtenRaces = [
              await syncSingleRaceRecord(
                prisma.race,
                plan.racesToUpsert[0],
                savedEventId,
                plan.existingRacesByExternalId,
                plan.existingRacesByStartMs
              ),
            ]
          } else {
            writtenRaces = await prisma.$transaction(async (tx) => {
              const saved: ExistingRaceSnapshot[] = []
              for (const r of plan.racesToUpsert) {
                saved.push(
                  await syncSingleRaceRecord(
                    tx.race,
                    r,
                    savedEventId,
                    plan.existingRacesByExternalId,
                    plan.existingRacesByStartMs
                  )
                )
              }
              return saved
            })
          }
          writtenCount += 1
        } else if (plan.mode === 'adopt_event' && currentSnapshot) {
          const adoptionTargetId = currentSnapshot.id
          const adoptionUpdateData = plan.eventUpdateData

          const upsertedResult = await prisma.$transaction(async (tx) => {
            const savedEvent = await tx.event.update({
              where: { id: adoptionTargetId },
              data: {
                externalId,
                ...adoptionUpdateData,
              },
            })

            const txWrittenRaces: ExistingRaceSnapshot[] = []
            for (const racePlan of plan.adoptionRacePlans) {
              if (racePlan.kind === 'update') {
                const updatedRace = await tx.race.update({
                  where: { id: racePlan.existingId },
                  data: {
                    ...(racePlan.externalId !== undefined
                      ? { externalId: racePlan.externalId }
                      : {}),
                    endTime: racePlan.endTime,
                  },
                })
                txWrittenRaces.push({
                  id: updatedRace?.id ?? racePlan.existingId,
                  externalId: racePlan.externalId ?? racePlan.existingExternalId,
                  startTime: racePlan.startTime,
                  endTime: racePlan.endTime,
                  eventId: savedEvent.id,
                })
              } else if (racePlan.kind === 'upsert') {
                const upsertedRace = await tx.race.upsert({
                  where: { externalId: racePlan.externalId },
                  update: {
                    startTime: racePlan.startTime,
                    endTime: racePlan.endTime,
                    eventId: savedEvent.id,
                  },
                  create: {
                    externalId: racePlan.externalId,
                    startTime: racePlan.startTime,
                    endTime: racePlan.endTime,
                    eventId: savedEvent.id,
                  },
                })
                txWrittenRaces.push({
                  ...(upsertedRace?.id ? { id: upsertedRace.id } : {}),
                  externalId: racePlan.externalId,
                  startTime: racePlan.startTime,
                  endTime: racePlan.endTime,
                  eventId: savedEvent.id,
                })
              } else {
                const createdRace = await tx.race.create({
                  data: {
                    startTime: racePlan.startTime,
                    endTime: racePlan.endTime,
                    eventId: savedEvent.id,
                  },
                })
                txWrittenRaces.push({
                  ...(createdRace?.id ? { id: createdRace.id } : {}),
                  externalId: null,
                  startTime: racePlan.startTime,
                  endTime: racePlan.endTime,
                  eventId: savedEvent.id,
                })
              }
            }

            return { savedEvent, txWrittenRaces }
          })
          savedEventId = upsertedResult.savedEvent.id
          writtenRaces = upsertedResult.txWrittenRaces
          writtenCount += 1

          if (adoption) {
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
        } else if (plan.mode === 'upsert_event') {
          const upsertUpdateData = plan.eventUpdateData
          const upsertCreateData = plan.eventCreateData

          const upsertedResult = await prisma.$transaction(async (tx) => {
            const savedEvent = await tx.event.upsert({
              where: { externalId },
              update: upsertUpdateData,
              create: upsertCreateData,
            })

            const txWrittenRaces: ExistingRaceSnapshot[] = []
            for (const r of plan.racesToUpsert) {
              txWrittenRaces.push(
                await syncSingleRaceRecord(
                  tx.race,
                  r,
                  savedEvent.id,
                  plan.existingRacesByExternalId,
                  plan.existingRacesByStartMs
                )
              )
            }

            return { savedEvent, txWrittenRaces }
          })
          savedEventId = upsertedResult.savedEvent.id
          writtenRaces = upsertedResult.txWrittenRaces
          writtenCount += 1
        } else {
          continue
        }

        if (plan.mode !== 'noop' && idx < eventGroup.length - 1) {
          currentSnapshot = advanceEventSnapshot(currentSnapshot, {
            savedEventId,
            externalId,
            event,
            start: plan.start,
            end: plan.end,
            incomingIracingTrackId: plan.incomingIracingTrackId,
            dbCarClassIds: plan.dbCarClassIds,
            writtenRaces,
          })
        }
        wasKnown = true

        if (plan.isNewlyDiscoveredUpcoming) {
          isNewlyDiscoveredUpcoming = true
        }
      }

      return isNewlyDiscoveredUpcoming
    }
  )

  const newEventsCount = discoveryResults.filter(Boolean).length

  return { newEventsCount, unchangedCount, writtenCount }
}
