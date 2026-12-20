'use server'

import { revalidatePath } from 'next/cache'
import { features } from '@/lib/config'
import type { Prisma } from '@/lib/generated/prisma/client'
import { RaceResultSource, ResultsSyncStatus } from '@/lib/generated/prisma/enums'
import { verifyAdminSession } from '@/lib/auth-guards'
import { UserFacingError } from '@/lib/errors'
import {
  buildEventTeamThreadsMap,
  getRaceTeamThreads,
  isPlainRecord,
} from '@/lib/discord-thread-map'
import {
  combineDistinctNotes,
  computeDiscordThreadPlan,
  identifyLikelyDuplicateSyncedEventIds,
  mergeRaceSnapshots,
  resolveDiscordThreadSelections,
  shouldRefreshDiscordThreadsAfterMerge,
  type MergeCarClassInput,
  type MergeEventInput,
} from '@/lib/event-merge-utils'
import { resolveMergedDiscordAnnouncementState } from '@/lib/event-announcement'
import { resolveSeasonId, resolveSeriesId } from '@/lib/event-sync-matching'
import { createLogger } from '@/lib/logger'
import { resolveMergedEventPinState } from '@/lib/pinned-events'
import prisma from '@/lib/prisma'
import { runRaceResultsSync } from '@/lib/services/results-sync-service'
import {
  refreshMergedEventDiscordThreads,
  type DroppedMergeDiscordThread,
} from '@/lib/services/team-notification-service'
import {
  computeMergeSportingRulesetChange,
  type MergeSportingRulesetChange,
} from '@/lib/sporting-ruleset'
import { isValidRouteId } from '@/lib/validation'
import { mergeEventSchema, type MergeEventPayload } from './mergeEventSchema'

const logger = createLogger('merge-event-actions')

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000
const MAX_ALL_MERGE_TARGETS = 500

export interface MergeEventCandidate extends MergeEventInput {
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  externalId: string | null
  seriesId?: number | null
  seasonId?: number | null
  createdAt?: string | null
  sportingRuleset?: string | null
  pinnedAt?: string | null
  pinNote?: string | null
  races: Array<{
    id: string
    startTime: string
    endTime: string
    teamsAssigned: boolean
    maxDriversPerTeam: number | null
    teamAssignmentStrategy: string
    registrations: Array<{
      id: string
      userId: string | null
      manualDriverId: string | null
      teamId: string | null
      carClassId: string
      driverName: string
      notes: string | null
    }>
  }>
  carClasses: MergeCarClassInput[]
  discordTeamsThreadId: string | null
  discordTeamThreads: unknown
}

export type GetMergeTargetEventsResult =
  | {
      success: true
      sourceEvent: MergeEventCandidate
      targets: MergeEventCandidate[]
      discordGuildId?: string | null
      teamNamesById?: Record<string, string>
    }
  | {
      success: false
      error: string
    }

export type MergeEventSuccessResult = {
  success: true
  targetEventId: string
  targetEventName: string
  movedRegistrations: number
  deduplicatedRegistrations: number
  deletedOrphanClasses: number
  discordRefreshed: boolean
  reparentedResults?: number
  resultsMatched?: number
  sportingRulesetChange?: MergeSportingRulesetChange
  warning?: string
}

export type MergeEventResult =
  | MergeEventSuccessResult
  | {
      success: false
      error: string
    }

export interface SyncedDuplicateEventSummary {
  id: string
  name: string
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  externalId: string
  seriesId: number | null
  seasonId: number | null
  raceWeekNum: number | null
  createdAt: string
  raceCount: number
  registrationCount: number
  isLikelyDuplicate: boolean
}

export type GetSyncedEventsForDuplicateMergeResult =
  | {
      success: true
      events: SyncedDuplicateEventSummary[]
    }
  | {
      success: false
      error: string
    }

function formatDriverName(reg: {
  user: { name: string | null } | null
  manualDriver: { name: string } | null
}): string {
  return reg.user?.name?.trim() || reg.manualDriver?.name?.trim() || 'Driver'
}

export async function getMergeTargetEvents(
  sourceEventId: string,
  options?: { showAll?: boolean; includePast?: boolean; allowSyncedSource?: boolean }
): Promise<GetMergeTargetEventsResult> {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    if (!isValidRouteId(sourceEventId)) {
      return { success: false, error: 'Invalid event ID.' }
    }

    const sourceEvent = await prisma.event.findUnique({
      where: { id: sourceEventId },
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        externalId: true,
        seriesId: true,
        seasonId: true,
        createdAt: true,
        sportingRuleset: true,
        pinnedAt: true,
        pinNote: true,
        discordTeamsThreadId: true,
        discordTeamThreads: true,
        carClasses: {
          select: { id: true, externalId: true, name: true, shortName: true },
          orderBy: { name: 'asc' },
        },
        races: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            teamsAssigned: true,
            maxDriversPerTeam: true,
            teamAssignmentStrategy: true,
            raceTeams: {
              select: {
                teamId: true,
                carClassId: true,
                discordThreadId: true,
                carClass: { select: { id: true, externalId: true, name: true, shortName: true } },
              },
            },
            registrations: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
                teamId: true,
                carClassId: true,
                notes: true,
                user: { select: { name: true } },
                manualDriver: { select: { name: true } },
                carClass: { select: { id: true, externalId: true, name: true, shortName: true } },
              },
            },
          },
        },
      },
    })

    if (!sourceEvent) {
      return { success: false, error: 'Event not found.' }
    }

    if (sourceEvent.externalId !== null && !options?.allowSyncedSource) {
      return {
        success: false,
        error: 'Only manual custom events can be merged into synced events.',
      }
    }

    // Merge event carClasses with any distinct carClass referenced by source registrations or raceTeams
    const sourceClassById = new Map<string, MergeCarClassInput>()
    for (const cc of sourceEvent.carClasses) {
      sourceClassById.set(cc.id, cc)
    }
    for (const race of sourceEvent.races) {
      for (const rt of race.raceTeams ?? []) {
        if (rt.carClass && !sourceClassById.has(rt.carClass.id)) {
          sourceClassById.set(rt.carClass.id, rt.carClass)
        }
      }
      for (const reg of race.registrations) {
        if (!sourceClassById.has(reg.carClass.id)) {
          sourceClassById.set(reg.carClass.id, reg.carClass)
        }
      }
    }
    const mergedSourceCarClasses = Array.from(sourceClassById.values()).sort((a, b) =>
      (a.shortName || a.name).localeCompare(b.shortName || b.name)
    )

    const showAll = Boolean(options?.showAll ?? options?.includePast)
    const sourceStartMs = sourceEvent.startTime.getTime()
    const sourceEndMs = Math.max(sourceStartMs, sourceEvent.endTime.getTime())
    const windowStart = new Date(sourceStartMs - THREE_DAYS_MS)
    const windowEnd = new Date(sourceEndMs + THREE_DAYS_MS)

    const targetEvents = await prisma.event.findMany({
      where: {
        externalId: { not: null },
        id: { not: sourceEventId },
        ...(showAll ? {} : { startTime: { lte: windowEnd }, endTime: { gte: windowStart } }),
      },
      ...(showAll ? { orderBy: { startTime: 'desc' as const } } : {}),
      take: MAX_ALL_MERGE_TARGETS,
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        externalId: true,
        seriesId: true,
        seasonId: true,
        createdAt: true,
        sportingRuleset: true,
        pinnedAt: true,
        pinNote: true,
        discordTeamsThreadId: true,
        discordTeamThreads: true,
        carClasses: {
          select: { id: true, externalId: true, name: true, shortName: true },
          orderBy: { name: 'asc' },
        },
        races: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            teamsAssigned: true,
            maxDriversPerTeam: true,
            teamAssignmentStrategy: true,
            raceTeams: {
              select: {
                teamId: true,
                discordThreadId: true,
              },
            },
            registrations: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
                teamId: true,
                carClassId: true,
                notes: true,
                user: { select: { name: true } },
                manualDriver: { select: { name: true } },
              },
            },
          },
        },
      },
    })

    const sourceSeriesId =
      sourceEvent.externalId !== null
        ? resolveSeriesId({
            seriesId: sourceEvent.seriesId ?? null,
            externalId: sourceEvent.externalId,
          })
        : null
    const resolvedSourceSeasonId =
      sourceEvent.externalId !== null
        ? resolveSeasonId({
            seasonId: sourceEvent.seasonId ?? null,
            externalId: sourceEvent.externalId,
          })
        : (sourceEvent.seasonId ?? null)

    targetEvents.sort((a, b) => {
      if (sourceEvent.externalId !== null && sourceSeriesId !== null) {
        const aInWindow =
          a.startTime.getTime() <= windowEnd.getTime() &&
          a.endTime.getTime() >= windowStart.getTime()
        const bInWindow =
          b.startTime.getTime() <= windowEnd.getTime() &&
          b.endTime.getTime() >= windowStart.getTime()
        if (aInWindow !== bInWindow) {
          return aInWindow ? -1 : 1
        }
        const aSeriesId = resolveSeriesId({
          seriesId: a.seriesId ?? null,
          externalId: a.externalId,
        })
        const bSeriesId = resolveSeriesId({
          seriesId: b.seriesId ?? null,
          externalId: b.externalId,
        })
        const aSameSeries = aSeriesId === sourceSeriesId ? 1 : 0
        const bSameSeries = bSeriesId === sourceSeriesId ? 1 : 0
        if (aSameSeries !== bSameSeries) return bSameSeries - aSameSeries
        if (aSameSeries === 1) {
          const aSeasonId = resolveSeasonId({
            seasonId: a.seasonId ?? null,
            externalId: a.externalId,
          })
          const bSeasonId = resolveSeasonId({
            seasonId: b.seasonId ?? null,
            externalId: b.externalId,
          })
          const seasonDiff = (bSeasonId ?? -1) - (aSeasonId ?? -1)
          if (seasonDiff !== 0) return seasonDiff
        }
      }
      const deltaA = Math.abs(a.startTime.getTime() - sourceStartMs)
      const deltaB = Math.abs(b.startTime.getTime() - sourceStartMs)
      if (deltaA !== deltaB) return deltaA - deltaB
      const startDiff = a.startTime.getTime() - b.startTime.getTime()
      if (startDiff !== 0) return startDiff
      return a.name.localeCompare(b.name)
    })

    const combinedSourceThreads = buildEventTeamThreadsMap(
      sourceEvent.races,
      sourceEvent.discordTeamThreads
    )
    const serializeSource: MergeEventCandidate = {
      id: sourceEvent.id,
      name: sourceEvent.name,
      track: sourceEvent.track,
      trackConfig: sourceEvent.trackConfig,
      startTime: sourceEvent.startTime.toISOString(),
      endTime: sourceEvent.endTime.toISOString(),
      externalId: sourceEvent.externalId,
      seriesId: sourceSeriesId ?? sourceEvent.seriesId ?? null,
      seasonId: resolvedSourceSeasonId,
      createdAt: sourceEvent.createdAt instanceof Date ? sourceEvent.createdAt.toISOString() : null,
      sportingRuleset: sourceEvent.sportingRuleset ?? null,
      pinnedAt: sourceEvent.pinnedAt ? sourceEvent.pinnedAt.toISOString() : null,
      pinNote: sourceEvent.pinNote ?? null,
      discordTeamsThreadId: sourceEvent.discordTeamsThreadId,
      discordTeamThreads:
        Object.keys(combinedSourceThreads).length > 0
          ? combinedSourceThreads
          : sourceEvent.discordTeamThreads,
      carClasses: mergedSourceCarClasses,
      races: sourceEvent.races.map((race) => ({
        id: race.id,
        startTime: race.startTime.toISOString(),
        endTime: race.endTime.toISOString(),
        teamsAssigned: race.teamsAssigned,
        maxDriversPerTeam: race.maxDriversPerTeam,
        teamAssignmentStrategy: race.teamAssignmentStrategy,
        registrations: race.registrations.map((reg) => ({
          id: reg.id,
          userId: reg.userId,
          manualDriverId: reg.manualDriverId,
          teamId: reg.teamId,
          carClassId: reg.carClassId,
          driverName: formatDriverName(reg),
          notes: reg.notes,
        })),
      })),
    }

    const serializedTargets: MergeEventCandidate[] = targetEvents.map((event) => {
      const combinedTargetThreads = buildEventTeamThreadsMap(event.races, event.discordTeamThreads)
      return {
        id: event.id,
        name: event.name,
        track: event.track,
        trackConfig: event.trackConfig,
        startTime: event.startTime.toISOString(),
        endTime: event.endTime.toISOString(),
        externalId: event.externalId,
        seriesId: resolveSeriesId({
          seriesId: event.seriesId ?? null,
          externalId: event.externalId,
        }),
        seasonId: resolveSeasonId({
          seasonId: event.seasonId ?? null,
          externalId: event.externalId,
        }),
        createdAt: event.createdAt instanceof Date ? event.createdAt.toISOString() : null,
        sportingRuleset: event.sportingRuleset ?? null,
        pinnedAt: event.pinnedAt ? event.pinnedAt.toISOString() : null,
        pinNote: event.pinNote ?? null,
        discordTeamsThreadId: event.discordTeamsThreadId,
        discordTeamThreads:
          Object.keys(combinedTargetThreads).length > 0
            ? combinedTargetThreads
            : event.discordTeamThreads,
        carClasses: event.carClasses,
        races: event.races.map((race) => ({
          id: race.id,
          startTime: race.startTime.toISOString(),
          endTime: race.endTime.toISOString(),
          teamsAssigned: race.teamsAssigned,
          maxDriversPerTeam: race.maxDriversPerTeam,
          teamAssignmentStrategy: race.teamAssignmentStrategy,
          registrations: race.registrations.map((reg) => ({
            id: reg.id,
            userId: reg.userId,
            manualDriverId: reg.manualDriverId,
            teamId: reg.teamId,
            carClassId: reg.carClassId,
            driverName: formatDriverName(reg),
            notes: reg.notes,
          })),
        })),
      }
    })

    const referencedTeamIdSet = new Set<string>()
    const collectTeamIdsFromRaw = (raw: unknown) => {
      if (!isPlainRecord(raw)) return
      for (const raceId of Object.keys(raw)) {
        const raceThreads = getRaceTeamThreads(raw, raceId)
        for (const teamId of Object.keys(raceThreads)) {
          referencedTeamIdSet.add(teamId)
        }
      }
    }
    collectTeamIdsFromRaw(serializeSource.discordTeamThreads)
    for (const event of serializedTargets) {
      collectTeamIdsFromRaw(event.discordTeamThreads)
    }

    const teamNamesById: Record<string, string> = {}
    if (referencedTeamIdSet.size > 0 && typeof prisma.team?.findMany === 'function') {
      const teams = await prisma.team.findMany({
        where: { id: { in: Array.from(referencedTeamIdSet) } },
        select: { id: true, name: true, alias: true },
      })
      for (const team of teams ?? []) {
        teamNamesById[team.id] = team.alias || team.name
      }
    }

    return {
      success: true,
      sourceEvent: serializeSource,
      targets: serializedTargets,
      discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || null,
      teamNamesById,
    }
  } catch (error) {
    logger.error({ err: error, sourceEventId }, 'Failed to load merge target events')
    return { success: false, error: 'Failed to load synced events. Please try again.' }
  }
}

interface LiveTargetRegistration {
  id: string
  userId: string | null
  manualDriverId: string | null
  teamId: string | null
  raceTeamId: string | null
  carClassId: string
  notes: string | null
}

export async function mergeCustomEventIntoSyncedEvent(
  input: MergeEventPayload
): Promise<MergeEventResult> {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    const parsed = mergeEventSchema.safeParse(input)
    if (!parsed.success) {
      const firstMessage = parsed.error.issues[0]?.message || 'Invalid merge configuration.'
      return { success: false, error: firstMessage }
    }

    const {
      sourceEventId,
      targetEventId,
      allowSyncedSource,
      raceMapping,
      carClassMapping,
      keptEventThreadId,
      keptTeamThreadIds,
    } = parsed.data

    const txResult = await prisma.$transaction(async (tx) => {
      // 0. Lock both Event rows in deterministic ID order to prevent deadlocks and concurrent merges
      if (typeof tx.$queryRaw === 'function') {
        const [firstId, secondId] = [sourceEventId, targetEventId].sort()
        await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" IN (${firstId}, ${secondId}) ORDER BY "id" ASC FOR UPDATE`
      }

      // 1. Re-fetch source and target events sequentially inside the transaction
      // (a Prisma interactive transaction shares a single pg.Client connection)
      const sourceEvent = await tx.event.findUnique({
        where: { id: sourceEventId },
        include: {
          carClasses: { select: { id: true, externalId: true, name: true, shortName: true } },
          races: {
            orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
            include: {
              raceTeams: {
                include: {
                  carClass: { select: { id: true, externalId: true } },
                },
              },
              registrations: {
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                include: {
                  carClass: { select: { id: true, externalId: true } },
                },
              },
            },
          },
        },
      })

      const targetEvent = await tx.event.findUnique({
        where: { id: targetEventId },
        include: {
          carClasses: { select: { id: true, externalId: true, name: true, shortName: true } },
          races: {
            orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
            include: {
              raceTeams: true,
              registrations: {
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      })

      // 2. Enforce all domain and cross-event ownership invariants
      if (!sourceEvent) {
        throw new UserFacingError(
          allowSyncedSource
            ? 'Source synced event was not found.'
            : 'Source manual event was not found.'
        )
      }
      if (sourceEvent.externalId !== null && !allowSyncedSource) {
        throw new UserFacingError('Source event must be a manual custom event.')
      }
      if (!targetEvent) {
        throw new UserFacingError('Target synced event was not found.')
      }
      if (targetEvent.externalId === null) {
        throw new UserFacingError('Target event must be a synced iRacing event.')
      }
      if (sourceEvent.id === targetEvent.id) {
        throw new UserFacingError('Source and target events must be different.')
      }
      if (targetEvent.races.length === 0) {
        throw new UserFacingError('Target synced event has no race timeslots.')
      }
      if (targetEvent.carClasses.length === 0) {
        throw new UserFacingError('Target synced event has no car classes.')
      }

      const sourceRaceById = new Map(sourceEvent.races.map((r) => [r.id, r]))
      const targetRaceById = new Map(targetEvent.races.map((r) => [r.id, r]))
      const targetCarClassById = new Map(targetEvent.carClasses.map((cc) => [cc.id, cc]))

      const orderedRaceMapping: Record<string, string> = {}
      for (const sourceRace of sourceEvent.races) {
        if (!Object.hasOwn(raceMapping, sourceRace.id)) {
          throw new UserFacingError(
            allowSyncedSource
              ? 'Every source timeslot must be mapped to a target timeslot.'
              : 'Every manual timeslot must be mapped to a target timeslot.'
          )
        }
        const mappedTargetRaceId = raceMapping[sourceRace.id]
        if (!targetRaceById.has(mappedTargetRaceId)) {
          throw new UserFacingError(
            'One or more race mappings reference a timeslot outside the selected target event.'
          )
        }
        orderedRaceMapping[sourceRace.id] = mappedTargetRaceId
      }

      for (const [srcRaceId, mappedTargetRaceId] of Object.entries(raceMapping)) {
        if (!sourceRaceById.has(srcRaceId)) {
          throw new UserFacingError(
            allowSyncedSource
              ? 'One or more race mappings reference a timeslot outside the source synced event.'
              : 'One or more race mappings reference a timeslot outside the source manual event.'
          )
        }
        if (!targetRaceById.has(mappedTargetRaceId)) {
          throw new UserFacingError(
            'One or more race mappings reference a timeslot outside the selected target event.'
          )
        }
      }

      const requiredSourceCarClassIds = new Set<string>(sourceEvent.carClasses.map((cc) => cc.id))
      for (const sourceRace of sourceEvent.races) {
        for (const rt of sourceRace.raceTeams ?? []) {
          requiredSourceCarClassIds.add(rt.carClassId)
        }
        for (const reg of sourceRace.registrations) {
          requiredSourceCarClassIds.add(reg.carClassId)
        }
      }

      const validatedCarClassMapping: Record<string, string> = {}
      for (const sourceClassId of requiredSourceCarClassIds) {
        if (!Object.hasOwn(carClassMapping, sourceClassId)) {
          throw new UserFacingError(
            allowSyncedSource
              ? 'Every source car class must be mapped to a target event car class.'
              : 'Every manual car class must be mapped to a target event car class.'
          )
        }
        const mappedTargetClassId = carClassMapping[sourceClassId]
        if (!targetCarClassById.has(mappedTargetClassId)) {
          throw new UserFacingError(
            'One or more car class mappings reference a class outside the selected target event.'
          )
        }
        validatedCarClassMapping[sourceClassId] = mappedTargetClassId
      }

      for (const [srcClassId, mappedTargetClassId] of Object.entries(carClassMapping)) {
        if (!requiredSourceCarClassIds.has(srcClassId)) {
          throw new UserFacingError(
            allowSyncedSource
              ? 'One or more car class mappings reference a class outside the source synced event.'
              : 'One or more car class mappings reference a class outside the source manual event.'
          )
        }
        if (!targetCarClassById.has(mappedTargetClassId)) {
          throw new UserFacingError(
            'One or more car class mappings reference a class outside the selected target event.'
          )
        }
      }

      const effectiveSourceTeamThreads = buildEventTeamThreadsMap(
        sourceEvent.races,
        sourceEvent.discordTeamThreads
      )
      const effectiveTargetTeamThreads = buildEventTeamThreadsMap(
        targetEvent.races,
        targetEvent.discordTeamThreads
      )
      const threadPlan = computeDiscordThreadPlan(
        {
          ...sourceEvent,
          discordTeamThreads:
            Object.keys(effectiveSourceTeamThreads).length > 0
              ? effectiveSourceTeamThreads
              : sourceEvent.discordTeamThreads,
        },
        {
          ...targetEvent,
          discordTeamThreads:
            Object.keys(effectiveTargetTeamThreads).length > 0
              ? effectiveTargetTeamThreads
              : targetEvent.discordTeamThreads,
        },
        orderedRaceMapping
      )
      const threadResolution = resolveDiscordThreadSelections(threadPlan, {
        keptEventThreadId,
        keptTeamThreadIds,
      })
      if (threadResolution.invalidSelectionError) {
        throw new UserFacingError(threadResolution.invalidSelectionError)
      }

      // 3. Collect candidate orphan negative-externalId custom car classes
      const candidateOrphanClassIdSet = new Set<string>()
      for (const cc of sourceEvent.carClasses) {
        if (cc.externalId < 0) candidateOrphanClassIdSet.add(cc.id)
      }
      for (const sourceRace of sourceEvent.races) {
        for (const rt of sourceRace.raceTeams ?? []) {
          if (rt.carClass && rt.carClass.externalId < 0) {
            candidateOrphanClassIdSet.add(rt.carClass.id)
          }
        }
        for (const reg of sourceRace.registrations) {
          if (reg.carClass.externalId < 0) {
            candidateOrphanClassIdSet.add(reg.carClass.id)
          }
        }
      }
      const candidateOrphanClassIds = Array.from(candidateOrphanClassIdSet)

      // 3b. Merge/upsert canonical RaceTeam slots on target races BEFORE moving registrations
      // so moved & deduplicated registrations point to target RaceTeams rather than source RaceTeams
      // (which cascade-delete when sourceEvent is deleted in Step 7).
      const mainMessageIdByThreadId = new Map<string, string>()
      for (const race of [...targetEvent.races, ...sourceEvent.races]) {
        for (const rt of race.raceTeams ?? []) {
          if (rt.discordThreadId && rt.discordMainMessageId) {
            mainMessageIdByThreadId.set(rt.discordThreadId, rt.discordMainMessageId)
          }
        }
      }

      const targetRaceTeamByKey = new Map<
        string,
        {
          id: string
          carClassId: string
          discordThreadId: string | null
          discordMainMessageId?: string | null
          iracePlanUrl: string | null
        }
      >()
      const desiredTargetRaceTeams = new Map<
        string,
        {
          raceId: string
          teamId: string
          carClassId: string
          discordThreadId: string | null
          discordMainMessageId: string | null
          iracePlanUrl: string | null
        }
      >()

      for (const targetRace of targetEvent.races) {
        for (const rt of targetRace.raceTeams ?? []) {
          const key = `${targetRace.id}:${rt.teamId}`
          const resolvedThreadId =
            threadResolution.mergedTeamThreads[targetRace.id]?.[rt.teamId] ??
            rt.discordThreadId ??
            null
          const resolvedMainMessageId = resolvedThreadId
            ? (mainMessageIdByThreadId.get(resolvedThreadId) ?? null)
            : null
          targetRaceTeamByKey.set(key, {
            id: rt.id,
            carClassId: rt.carClassId,
            discordThreadId: rt.discordThreadId,
            discordMainMessageId: rt.discordMainMessageId ?? null,
            iracePlanUrl: rt.iracePlanUrl ?? null,
          })
          desiredTargetRaceTeams.set(key, {
            raceId: targetRace.id,
            teamId: rt.teamId,
            carClassId: rt.carClassId,
            discordThreadId: resolvedThreadId,
            discordMainMessageId: resolvedMainMessageId,
            iracePlanUrl: rt.iracePlanUrl ?? null,
          })
        }
      }

      for (const sourceRace of sourceEvent.races) {
        const targetRaceId = orderedRaceMapping[sourceRace.id]
        for (const rt of sourceRace.raceTeams ?? []) {
          const key = `${targetRaceId}:${rt.teamId}`
          const existingDesired = desiredTargetRaceTeams.get(key)
          if (!existingDesired) {
            const resolvedThreadId =
              threadResolution.mergedTeamThreads[targetRaceId]?.[rt.teamId] ??
              rt.discordThreadId ??
              null
            desiredTargetRaceTeams.set(key, {
              raceId: targetRaceId,
              teamId: rt.teamId,
              carClassId: validatedCarClassMapping[rt.carClassId],
              discordThreadId: resolvedThreadId,
              discordMainMessageId: resolvedThreadId
                ? (mainMessageIdByThreadId.get(resolvedThreadId) ?? null)
                : null,
              iracePlanUrl: rt.iracePlanUrl ?? null,
            })
          } else if (!existingDesired.iracePlanUrl && rt.iracePlanUrl) {
            existingDesired.iracePlanUrl = rt.iracePlanUrl
          }
        }
        for (const srcReg of sourceRace.registrations) {
          if (!srcReg.teamId) continue
          const key = `${targetRaceId}:${srcReg.teamId}`
          if (!desiredTargetRaceTeams.has(key)) {
            const resolvedThreadId =
              threadResolution.mergedTeamThreads[targetRaceId]?.[srcReg.teamId] ?? null
            desiredTargetRaceTeams.set(key, {
              raceId: targetRaceId,
              teamId: srcReg.teamId,
              carClassId: validatedCarClassMapping[srcReg.carClassId],
              discordThreadId: resolvedThreadId,
              discordMainMessageId: resolvedThreadId
                ? (mainMessageIdByThreadId.get(resolvedThreadId) ?? null)
                : null,
              iracePlanUrl: null,
            })
          }
        }
      }

      if (typeof tx.raceTeam?.upsert === 'function') {
        for (const [key, desired] of desiredTargetRaceTeams.entries()) {
          const existing = targetRaceTeamByKey.get(key)
          if (
            existing &&
            existing.discordThreadId === desired.discordThreadId &&
            (existing.discordMainMessageId ?? null) === desired.discordMainMessageId &&
            existing.iracePlanUrl === desired.iracePlanUrl
          ) {
            continue
          }
          const mainMessageIdChanged =
            (existing?.discordMainMessageId ?? null) !== desired.discordMainMessageId
          const upserted = await tx.raceTeam.upsert({
            where: {
              raceId_teamId: { raceId: desired.raceId, teamId: desired.teamId },
            },
            create: {
              raceId: desired.raceId,
              teamId: desired.teamId,
              carClassId: desired.carClassId,
              discordThreadId: desired.discordThreadId,
              ...(desired.discordMainMessageId !== null
                ? { discordMainMessageId: desired.discordMainMessageId }
                : {}),
              iracePlanUrl: desired.iracePlanUrl,
            },
            update: {
              discordThreadId: desired.discordThreadId,
              ...(mainMessageIdChanged
                ? { discordMainMessageId: desired.discordMainMessageId }
                : {}),
              iracePlanUrl: desired.iracePlanUrl,
            },
            select: {
              id: true,
              carClassId: true,
              discordThreadId: true,
              discordMainMessageId: true,
              iracePlanUrl: true,
            },
          })
          if (upserted) {
            targetRaceTeamByKey.set(key, upserted)
          }
        }
      }

      // 4. Move & deduplicate registrations with live per-target-race collision tracking
      const liveByUserId = new Map<string, Map<string, LiveTargetRegistration>>()
      const liveByManualDriverId = new Map<string, Map<string, LiveTargetRegistration>>()

      for (const targetRace of targetEvent.races) {
        const userMap = new Map<string, LiveTargetRegistration>()
        const manualMap = new Map<string, LiveTargetRegistration>()
        for (const reg of targetRace.registrations) {
          const liveReg: LiveTargetRegistration = {
            id: reg.id,
            userId: reg.userId,
            manualDriverId: reg.manualDriverId,
            teamId: reg.teamId,
            raceTeamId: reg.raceTeamId ?? null,
            carClassId: reg.carClassId,
            notes: reg.notes,
          }
          if (reg.userId) userMap.set(reg.userId, liveReg)
          if (reg.manualDriverId) manualMap.set(reg.manualDriverId, liveReg)
        }
        liveByUserId.set(targetRace.id, userMap)
        liveByManualDriverId.set(targetRace.id, manualMap)
      }

      let movedRegistrations = 0
      let deduplicatedRegistrations = 0
      const regIdRemap: Record<string, string> = {}

      for (const sourceRace of sourceEvent.races) {
        const targetRaceId = orderedRaceMapping[sourceRace.id]
        const userMap = liveByUserId.get(targetRaceId)
        const manualMap = liveByManualDriverId.get(targetRaceId)
        if (!userMap || !manualMap) {
          throw new Error(`Missing target race registration maps for race ${targetRaceId}`)
        }

        for (const srcReg of sourceRace.registrations) {
          const mappedCarClassId = validatedCarClassMapping[srcReg.carClassId]
          const existingTargetReg = srcReg.userId
            ? userMap.get(srcReg.userId)
            : srcReg.manualDriverId
              ? manualMap.get(srcReg.manualDriverId)
              : undefined

          if (!existingTargetReg) {
            const targetRaceTeam = srcReg.teamId
              ? targetRaceTeamByKey.get(`${targetRaceId}:${srcReg.teamId}`)
              : undefined
            const movedCarClassId = targetRaceTeam?.carClassId ?? mappedCarClassId
            const movedRaceTeamId = targetRaceTeam?.id ?? null

            await tx.registration.update({
              where: { id: srcReg.id },
              data: {
                raceId: targetRaceId,
                carClassId: movedCarClassId,
                ...(movedRaceTeamId !== null || srcReg.raceTeamId
                  ? { raceTeamId: movedRaceTeamId }
                  : {}),
              },
            })

            const movedLive: LiveTargetRegistration = {
              id: srcReg.id,
              userId: srcReg.userId,
              manualDriverId: srcReg.manualDriverId,
              teamId: srcReg.teamId,
              raceTeamId: movedRaceTeamId,
              carClassId: movedCarClassId,
              notes: srcReg.notes,
            }
            if (movedLive.userId) userMap.set(movedLive.userId, movedLive)
            if (movedLive.manualDriverId) manualMap.set(movedLive.manualDriverId, movedLive)
            movedRegistrations++
          } else {
            const mergedTeamId = existingTargetReg.teamId ?? srcReg.teamId
            const targetRaceTeam = mergedTeamId
              ? targetRaceTeamByKey.get(`${targetRaceId}:${mergedTeamId}`)
              : undefined
            const mergedRaceTeamId = targetRaceTeam?.id ?? existingTargetReg.raceTeamId
            const mergedCarClassId =
              targetRaceTeam?.carClassId ??
              (!existingTargetReg.teamId && srcReg.teamId
                ? mappedCarClassId
                : existingTargetReg.carClassId)
            const mergedNotes = combineDistinctNotes(existingTargetReg.notes, srcReg.notes)

            if (
              mergedTeamId !== existingTargetReg.teamId ||
              mergedRaceTeamId !== existingTargetReg.raceTeamId ||
              mergedCarClassId !== existingTargetReg.carClassId ||
              mergedNotes !== existingTargetReg.notes
            ) {
              await tx.registration.update({
                where: { id: existingTargetReg.id },
                data: {
                  teamId: mergedTeamId,
                  ...(mergedRaceTeamId !== existingTargetReg.raceTeamId
                    ? { raceTeamId: mergedRaceTeamId }
                    : {}),
                  carClassId: mergedCarClassId,
                  notes: mergedNotes,
                },
              })
              existingTargetReg.teamId = mergedTeamId
              existingTargetReg.raceTeamId = mergedRaceTeamId
              existingTargetReg.carClassId = mergedCarClassId
              existingTargetReg.notes = mergedNotes
            }

            await tx.registration.delete({
              where: { id: srcReg.id },
            })

            regIdRemap[srcReg.id] = existingTargetReg.id
            deduplicatedRegistrations++
          }
        }
      }

      // 5. Carry over Race-level state per mapped targetRaceId
      const sourceRacesByTargetRaceId = new Map<string, typeof sourceEvent.races>()
      for (const sourceRace of sourceEvent.races) {
        const targetRaceId = orderedRaceMapping[sourceRace.id]
        const list = sourceRacesByTargetRaceId.get(targetRaceId) ?? []
        list.push(sourceRace)
        sourceRacesByTargetRaceId.set(targetRaceId, list)
      }

      for (const [targetRaceId, mappedSourceRaces] of sourceRacesByTargetRaceId.entries()) {
        const targetRace = targetRaceById.get(targetRaceId)
        if (!targetRace) {
          throw new Error(`Missing target race ${targetRaceId} during merge`)
        }
        const mergedTeamsAssigned =
          targetRace.teamsAssigned || mappedSourceRaces.some((r) => r.teamsAssigned)
        const mergedMaxDriversPerTeam =
          targetRace.maxDriversPerTeam ??
          mappedSourceRaces.find((r) => r.maxDriversPerTeam !== null)?.maxDriversPerTeam ??
          null
        const mergedTeamAssignmentStrategy = targetRace.teamsAssigned
          ? targetRace.teamAssignmentStrategy
          : (mappedSourceRaces.find((r) => r.teamsAssigned)?.teamAssignmentStrategy ??
            targetRace.teamAssignmentStrategy)

        const mergedSnapshot = mergeRaceSnapshots(
          targetRace.discordTeamsSnapshot,
          mappedSourceRaces.map((r) => r.discordTeamsSnapshot),
          regIdRemap,
          validatedCarClassMapping,
          targetCarClassById
        )

        await tx.race.update({
          where: { id: targetRaceId },
          data: {
            teamsAssigned: mergedTeamsAssigned,
            maxDriversPerTeam: mergedMaxDriversPerTeam,
            teamAssignmentStrategy: mergedTeamAssignmentStrategy,
            ...(mergedSnapshot !== null
              ? { discordTeamsSnapshot: mergedSnapshot as Prisma.InputJsonValue }
              : {}),
          },
        })
      }

      // 6. Carry over Event-level Discord thread fields, sportingRuleset, & pin state
      const sportingRulesetChange = computeMergeSportingRulesetChange(
        sourceEvent.sportingRuleset,
        targetEvent.sportingRuleset,
        { allowSyncedSource }
      )
      const mergedPinState = resolveMergedEventPinState(
        {
          pinnedAt: sourceEvent.pinnedAt ?? null,
          pinNote: sourceEvent.pinNote ?? null,
        },
        {
          pinnedAt: targetEvent.pinnedAt ?? null,
          pinNote: targetEvent.pinNote ?? null,
        }
      )
      const shouldCarryOverPin =
        (targetEvent.pinnedAt ?? null) === null && mergedPinState.pinnedAt !== null
      const mergedAnnouncementState = resolveMergedDiscordAnnouncementState(
        {
          lastDiscordAnnouncedAt: sourceEvent.lastDiscordAnnouncedAt ?? null,
          lastDiscordAnnouncedBy: sourceEvent.lastDiscordAnnouncedBy ?? null,
        },
        {
          lastDiscordAnnouncedAt: targetEvent.lastDiscordAnnouncedAt ?? null,
          lastDiscordAnnouncedBy: targetEvent.lastDiscordAnnouncedBy ?? null,
        }
      )
      const shouldCarryOverAnnouncement =
        (mergedAnnouncementState.lastDiscordAnnouncedAt?.getTime() ?? null) !==
          (targetEvent.lastDiscordAnnouncedAt?.getTime() ?? null) ||
        (mergedAnnouncementState.lastDiscordAnnouncedBy ?? null) !==
          (targetEvent.lastDiscordAnnouncedBy ?? null)
      const mergedEventThreadId = threadResolution.keptEventThreadId
      const mergedEventMainMessageId =
        mergedEventThreadId === null
          ? null
          : mergedEventThreadId === targetEvent.discordTeamsThreadId
            ? (targetEvent.discordMainMessageId ??
              (mergedEventThreadId === sourceEvent.discordTeamsThreadId
                ? (sourceEvent.discordMainMessageId ?? null)
                : null))
            : mergedEventThreadId === sourceEvent.discordTeamsThreadId
              ? (sourceEvent.discordMainMessageId ?? null)
              : null
      const eventMainMessageIdChanged =
        mergedEventMainMessageId !== (targetEvent.discordMainMessageId ?? null)
      const mergedTeamThreads = threadResolution.mergedTeamThreads
      const hasMergedTeamThreads = Object.keys(mergedTeamThreads).length > 0

      if (
        mergedEventThreadId !== targetEvent.discordTeamsThreadId ||
        eventMainMessageIdChanged ||
        hasMergedTeamThreads ||
        targetEvent.discordTeamThreads !== null ||
        sportingRulesetChange.shouldUpdateTarget ||
        shouldCarryOverPin ||
        shouldCarryOverAnnouncement
      ) {
        await tx.event.update({
          where: { id: targetEvent.id },
          data: {
            discordTeamsThreadId: mergedEventThreadId,
            ...(eventMainMessageIdChanged
              ? { discordMainMessageId: mergedEventMainMessageId }
              : {}),
            ...(hasMergedTeamThreads
              ? { discordTeamThreads: mergedTeamThreads as Prisma.InputJsonValue }
              : {}),
            ...(sportingRulesetChange.shouldUpdateTarget
              ? { sportingRuleset: sportingRulesetChange.effectiveRuleset }
              : {}),
            ...(shouldCarryOverPin
              ? {
                  pinnedAt: mergedPinState.pinnedAt,
                  pinNote: mergedPinState.pinNote,
                }
              : {}),
            ...(shouldCarryOverAnnouncement
              ? {
                  lastDiscordAnnouncedAt: mergedAnnouncementState.lastDiscordAnnouncedAt,
                  lastDiscordAnnouncedBy: mergedAnnouncementState.lastDiscordAnnouncedBy,
                }
              : {}),
          },
        })
      }

      const droppedThreads: DroppedMergeDiscordThread[] = [
        ...threadResolution.droppedEventThreads.map((record) => ({
          kind: 'event' as const,
          droppedThreadId: record.droppedThreadId,
          keptThreadId: record.keptThreadId,
        })),
        ...threadResolution.droppedTeamThreads.map((record) => ({
          kind: 'team' as const,
          droppedThreadId: record.droppedThreadId,
          keptThreadId: record.keptThreadId,
          raceId: record.targetRaceId,
          teamId: record.teamId,
        })),
      ]

      // 7. Lock source Race rows and guard against mid-merge signups before deleting the source event
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Race" WHERE "eventId" = ${sourceEvent.id} ORDER BY "id" ASC FOR UPDATE`
      }
      const remainingRegs = await tx.registration.count({
        where: { race: { eventId: sourceEvent.id } },
      })
      if (remainingRegs > 0) {
        throw new UserFacingError(
          allowSyncedSource
            ? 'New registrations were added to the source event during the merge. Please retry.'
            : 'New registrations were added to the manual event during the merge. Please retry.'
        )
      }

      // 7b. Re-parent any RaceResult rows referencing sourceEvent or its races BEFORE deleting
      // sourceEvent (otherwise onDelete: SetNull would detach them on cascade delete).
      let reparentedResults = 0
      if (
        typeof tx.raceResult?.findMany === 'function' &&
        typeof tx.raceResult?.updateMany === 'function'
      ) {
        const sourceRaceIds = sourceEvent.races.map((r) => r.id)
        const sourceRaceResults = await tx.raceResult.findMany({
          where: {
            OR: [
              { eventId: sourceEvent.id },
              ...(sourceRaceIds.length > 0 ? [{ raceId: { in: sourceRaceIds } }] : []),
            ],
          },
          select: {
            id: true,
            raceId: true,
          },
        })

        const resultIdsByTargetRaceId = new Map<string | null, string[]>()
        for (const result of sourceRaceResults) {
          const mappedTargetRaceId =
            result.raceId && Object.hasOwn(orderedRaceMapping, result.raceId)
              ? orderedRaceMapping[result.raceId]
              : null
          const ids = resultIdsByTargetRaceId.get(mappedTargetRaceId) ?? []
          ids.push(result.id)
          resultIdsByTargetRaceId.set(mappedTargetRaceId, ids)
        }

        for (const [mappedTargetRaceId, ids] of resultIdsByTargetRaceId.entries()) {
          const updated = await tx.raceResult.updateMany({
            where: { id: { in: ids } },
            data: {
              eventId: targetEvent.id,
              raceId: mappedTargetRaceId,
            },
          })
          reparentedResults += updated.count
        }
      }

      await tx.event.delete({
        where: { id: sourceEvent.id },
      })

      // 8. Clean up orphaned custom negative-externalId CarClass rows (after Steps 4 & 7)
      let deletedOrphanClasses = 0
      if (candidateOrphanClassIds.length > 0) {
        const deleteResult = await tx.carClass.deleteMany({
          where: {
            id: { in: candidateOrphanClassIds },
            externalId: { lt: 0 },
            events: { none: {} },
            registrations: { none: {} },
            raceTeams: { none: {} },
          },
        })
        deletedOrphanClasses = deleteResult.count
      }

      const now = new Date()
      const hasPastSyncedRaces =
        targetEvent.seriesId != null && targetEvent.races.some((race) => race.endTime <= now)

      return {
        targetEventId: targetEvent.id,
        targetEventName: targetEvent.name,
        sourceEventName: sourceEvent.name,
        sourceExternalId: sourceEvent.externalId,
        targetExternalId: targetEvent.externalId,
        movedRegistrations,
        deduplicatedRegistrations,
        deletedOrphanClasses,
        reparentedResults,
        hasPastSyncedRaces,
        droppedThreads,
        hasDiscordThreadsToRefresh: shouldRefreshDiscordThreadsAfterMerge(threadResolution),
        sportingRulesetChange,
      }
    })

    // Best-effort post-transaction Discord refresh — never fails the merge
    let discordRefreshed = true
    const warnings: string[] = []
    if (txResult.hasDiscordThreadsToRefresh) {
      const discordFailureWarning =
        txResult.droppedThreads.length > 0
          ? 'Event merged, but some Discord threads could not be refreshed or closed automatically.'
          : 'Event merged, but Discord threads could not be refreshed automatically.'
      try {
        const ok = await refreshMergedEventDiscordThreads(
          txResult.targetEventId,
          guard.session.user?.name || 'Admin',
          {
            sourceEventName: txResult.sourceEventName,
            droppedThreads: txResult.droppedThreads,
          }
        )
        if (!ok) {
          discordRefreshed = false
          warnings.push(discordFailureWarning)
        }
      } catch (discordError) {
        logger.error(
          { err: discordError, targetEventId: txResult.targetEventId },
          'Post-merge Discord thread refresh failed'
        )
        discordRefreshed = false
        warnings.push(discordFailureWarning)
      }
    }

    // Best-effort post-transaction iRacing results sync for past synced races — never fails the merge
    let resultsMatched = 0
    let resultsChanged = false
    if (features.iracingSync && txResult.hasPastSyncedRaces) {
      const appendResultsSyncWarning = (partial: boolean) => {
        if (warnings.length > 0) {
          warnings.push(
            partial
              ? 'Some iRacing race results could not be synced automatically.'
              : 'iRacing race results could not be synced automatically.'
          )
        } else {
          warnings.push(
            partial
              ? 'Event merged, but some iRacing race results could not be synced automatically.'
              : 'Event merged, but iRacing race results could not be synced automatically.'
          )
        }
      }

      try {
        const syncResult = await runRaceResultsSync({
          eventId: txResult.targetEventId,
          source: RaceResultSource.BACKFILL,
          lookbackHours: null,
          includeStatuses: [ResultsSyncStatus.PENDING, ResultsSyncStatus.EXHAUSTED],
          skipRevalidate: true,
        })

        if (!syncResult.success) {
          logger.warn(
            { targetEventId: txResult.targetEventId, error: syncResult.error },
            'Post-merge iRacing race results sync did not succeed'
          )
          appendResultsSyncWarning(false)
        } else {
          resultsMatched = syncResult.resultsMatched
          resultsChanged = syncResult.resultsCreated > 0 || syncResult.resultsUpdated > 0
          if (syncResult.errorsCount > 0) {
            logger.warn(
              {
                targetEventId: txResult.targetEventId,
                racesChecked: syncResult.racesChecked,
                resultsMatched: syncResult.resultsMatched,
                resultsCreated: syncResult.resultsCreated,
                resultsUpdated: syncResult.resultsUpdated,
                errorsCount: syncResult.errorsCount,
              },
              'Post-merge iRacing race results sync completed with errors'
            )
            appendResultsSyncWarning(true)
          } else {
            logger.info(
              {
                targetEventId: txResult.targetEventId,
                skipped: syncResult.skipped,
                racesChecked: syncResult.racesChecked,
                resultsMatched: syncResult.resultsMatched,
                resultsCreated: syncResult.resultsCreated,
                resultsUpdated: syncResult.resultsUpdated,
              },
              'Post-merge iRacing race results sync completed'
            )
          }
        }
      } catch (syncError) {
        logger.error(
          { err: syncError, targetEventId: txResult.targetEventId },
          'Post-merge iRacing race results sync failed'
        )
        appendResultsSyncWarning(false)
      }
    }

    const warning = warnings.length > 0 ? warnings.join(' ') : undefined

    logger.info(
      {
        sourceEventId,
        targetEventId: txResult.targetEventId,
        sourceExternalId: txResult.sourceExternalId,
        targetExternalId: txResult.targetExternalId,
        allowSyncedSource: Boolean(allowSyncedSource),
        movedRegistrations: txResult.movedRegistrations,
        deduplicatedRegistrations: txResult.deduplicatedRegistrations,
        reparentedResults: txResult.reparentedResults,
      },
      'Completed admin event merge'
    )

    revalidatePath('/')
    revalidatePath('/events')
    revalidatePath(`/events/${sourceEventId}`)
    revalidatePath(`/events/${targetEventId}`)
    revalidatePath('/admin')
    revalidatePath('/roster')
    revalidatePath('/drivers', 'layout')
    if (txResult.reparentedResults > 0 || resultsChanged) {
      revalidatePath('/hall-of-fame')
      revalidatePath('/trophy-room')
    }

    return {
      success: true,
      targetEventId: txResult.targetEventId,
      targetEventName: txResult.targetEventName,
      movedRegistrations: txResult.movedRegistrations,
      deduplicatedRegistrations: txResult.deduplicatedRegistrations,
      deletedOrphanClasses: txResult.deletedOrphanClasses,
      discordRefreshed,
      sportingRulesetChange: txResult.sportingRulesetChange,
      ...(txResult.reparentedResults > 0 ? { reparentedResults: txResult.reparentedResults } : {}),
      ...(resultsMatched > 0 ? { resultsMatched } : {}),
      ...(warning ? { warning } : {}),
    }
  } catch (error) {
    if (error instanceof UserFacingError) {
      return { success: false, error: error.message }
    }
    logger.error({ err: error }, 'Failed to merge custom event into synced event')
    return { success: false, error: 'Failed to merge event. Please try again.' }
  }
}

export async function getSyncedEventsForDuplicateMerge(options?: {
  showAll?: boolean
}): Promise<GetSyncedEventsForDuplicateMergeResult> {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return { success: false, error: 'Unauthorized. Admin access required.' }
    }

    const showAll = Boolean(options?.showAll)
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const rows = await prisma.event.findMany({
      where: {
        externalId: { not: null },
        ...(showAll ? {} : { endTime: { gte: cutoff } }),
      },
      orderBy: { startTime: showAll ? 'desc' : 'asc' },
      take: MAX_ALL_MERGE_TARGETS,
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        externalId: true,
        seriesId: true,
        seasonId: true,
        raceWeekNum: true,
        createdAt: true,
        races: {
          select: {
            _count: {
              select: { registrations: true },
            },
          },
        },
      },
    })

    const likelyDuplicateIds = identifyLikelyDuplicateSyncedEventIds(rows)

    const events: SyncedDuplicateEventSummary[] = rows.map((row) => {
      const registrationCount = row.races.reduce(
        (sum, race) => sum + (race._count?.registrations ?? 0),
        0
      )
      return {
        id: row.id,
        name: row.name,
        track: row.track,
        trackConfig: row.trackConfig,
        startTime: row.startTime.toISOString(),
        endTime: row.endTime.toISOString(),
        externalId: row.externalId ?? '',
        seriesId: resolveSeriesId({ seriesId: row.seriesId ?? null, externalId: row.externalId }),
        seasonId: resolveSeasonId({ seasonId: row.seasonId ?? null, externalId: row.externalId }),
        raceWeekNum: row.raceWeekNum ?? null,
        createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : '',
        raceCount: row.races.length,
        registrationCount,
        isLikelyDuplicate: likelyDuplicateIds.has(row.id),
      }
    })

    events.sort((a, b) => {
      if (a.isLikelyDuplicate !== b.isLikelyDuplicate) {
        return a.isLikelyDuplicate ? -1 : 1
      }
      const startDiff = showAll
        ? new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
        : new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
      if (startDiff !== 0) return startDiff
      const seasonA = a.seasonId ?? Number.MAX_SAFE_INTEGER
      const seasonB = b.seasonId ?? Number.MAX_SAFE_INTEGER
      if (seasonA !== seasonB) return seasonA - seasonB
      if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt)
      return a.name.localeCompare(b.name)
    })

    return { success: true, events }
  } catch (error) {
    logger.error({ err: error }, 'Failed to load synced events for duplicate merge')
    return { success: false, error: 'Failed to load synced events. Please try again.' }
  }
}
