'use server'

import { revalidatePath } from 'next/cache'
import type { Prisma } from '@/lib/generated/prisma/client'
import { verifyAdminSession } from '@/lib/auth-guards'
import { UserFacingError } from '@/lib/errors'
import { getRaceTeamThreads, isPlainRecord } from '@/lib/discord-thread-map'
import {
  combineDistinctNotes,
  computeDiscordThreadPlan,
  mergeRaceSnapshots,
  resolveDiscordThreadSelections,
  type MergeCarClassInput,
  type MergeEventInput,
} from '@/lib/event-merge-utils'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  refreshMergedEventDiscordThreads,
  type DroppedMergeDiscordThread,
} from '@/lib/services/team-notification-service'
import { isValidRouteId } from '@/lib/validation'
import { mergeEventSchema, type MergeEventPayload } from './mergeEventSchema'

const logger = createLogger('merge-event-actions')

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
const MAX_PAST_MERGE_TARGETS = 50

export interface MergeEventCandidate extends MergeEventInput {
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  externalId: string | null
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
  warning?: string
}

export type MergeEventResult =
  | MergeEventSuccessResult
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
  options?: { includePast?: boolean }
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

    if (sourceEvent.externalId !== null) {
      return {
        success: false,
        error: 'Only manual custom events can be merged into synced events.',
      }
    }

    // Merge event carClasses with any distinct carClass referenced by source registrations
    const sourceClassById = new Map<string, MergeCarClassInput>()
    for (const cc of sourceEvent.carClasses) {
      sourceClassById.set(cc.id, cc)
    }
    for (const race of sourceEvent.races) {
      for (const reg of race.registrations) {
        if (!sourceClassById.has(reg.carClass.id)) {
          sourceClassById.set(reg.carClass.id, reg.carClass)
        }
      }
    }
    const mergedSourceCarClasses = Array.from(sourceClassById.values()).sort((a, b) =>
      (a.shortName || a.name).localeCompare(b.shortName || b.name)
    )

    const includePast = Boolean(options?.includePast)
    const thirtyDaysAgo = new Date(Date.now() - THIRTY_DAYS_MS)

    const targetEvents = await prisma.event.findMany({
      where: {
        externalId: { not: null },
        id: { not: sourceEventId },
        ...(includePast ? {} : { endTime: { gte: thirtyDaysAgo } }),
      },
      ...(includePast
        ? { orderBy: { startTime: 'desc' as const }, take: MAX_PAST_MERGE_TARGETS }
        : {}),
      select: {
        id: true,
        name: true,
        track: true,
        trackConfig: true,
        startTime: true,
        endTime: true,
        externalId: true,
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

    const sourceStartMs = sourceEvent.startTime.getTime()
    targetEvents.sort((a, b) => {
      const deltaA = Math.abs(a.startTime.getTime() - sourceStartMs)
      const deltaB = Math.abs(b.startTime.getTime() - sourceStartMs)
      if (deltaA !== deltaB) return deltaA - deltaB
      const startDiff = a.startTime.getTime() - b.startTime.getTime()
      if (startDiff !== 0) return startDiff
      return a.name.localeCompare(b.name)
    })

    const serializeSource: MergeEventCandidate = {
      id: sourceEvent.id,
      name: sourceEvent.name,
      track: sourceEvent.track,
      trackConfig: sourceEvent.trackConfig,
      startTime: sourceEvent.startTime.toISOString(),
      endTime: sourceEvent.endTime.toISOString(),
      externalId: sourceEvent.externalId,
      discordTeamsThreadId: sourceEvent.discordTeamsThreadId,
      discordTeamThreads: sourceEvent.discordTeamThreads,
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

    const serializedTargets: MergeEventCandidate[] = targetEvents.map((event) => ({
      id: event.id,
      name: event.name,
      track: event.track,
      trackConfig: event.trackConfig,
      startTime: event.startTime.toISOString(),
      endTime: event.endTime.toISOString(),
      externalId: event.externalId,
      discordTeamsThreadId: event.discordTeamsThreadId,
      discordTeamThreads: event.discordTeamThreads,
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
    }))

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
    collectTeamIdsFromRaw(sourceEvent.discordTeamThreads)
    for (const event of targetEvents) {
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
              registrations: {
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      })

      // 2. Enforce all domain and cross-event ownership invariants
      if (!sourceEvent) {
        throw new UserFacingError('Source manual event was not found.')
      }
      if (sourceEvent.externalId !== null) {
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
          throw new UserFacingError('Every manual timeslot must be mapped to a target timeslot.')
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
            'One or more race mappings reference a timeslot outside the source manual event.'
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
        for (const reg of sourceRace.registrations) {
          requiredSourceCarClassIds.add(reg.carClassId)
        }
      }

      const validatedCarClassMapping: Record<string, string> = {}
      for (const sourceClassId of requiredSourceCarClassIds) {
        if (!Object.hasOwn(carClassMapping, sourceClassId)) {
          throw new UserFacingError(
            'Every manual car class must be mapped to a target event car class.'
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
            'One or more car class mappings reference a class outside the source manual event.'
          )
        }
        if (!targetCarClassById.has(mappedTargetClassId)) {
          throw new UserFacingError(
            'One or more car class mappings reference a class outside the selected target event.'
          )
        }
      }

      const threadPlan = computeDiscordThreadPlan(sourceEvent, targetEvent, orderedRaceMapping)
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
        for (const reg of sourceRace.registrations) {
          if (reg.carClass.externalId < 0) {
            candidateOrphanClassIdSet.add(reg.carClass.id)
          }
        }
      }
      const candidateOrphanClassIds = Array.from(candidateOrphanClassIdSet)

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
        const userMap = liveByUserId.get(targetRaceId)!
        const manualMap = liveByManualDriverId.get(targetRaceId)!

        for (const srcReg of sourceRace.registrations) {
          const mappedCarClassId = validatedCarClassMapping[srcReg.carClassId]
          const existingTargetReg = srcReg.userId
            ? userMap.get(srcReg.userId)
            : srcReg.manualDriverId
              ? manualMap.get(srcReg.manualDriverId)
              : undefined

          if (!existingTargetReg) {
            await tx.registration.update({
              where: { id: srcReg.id },
              data: {
                raceId: targetRaceId,
                carClassId: mappedCarClassId,
              },
            })

            const movedLive: LiveTargetRegistration = {
              id: srcReg.id,
              userId: srcReg.userId,
              manualDriverId: srcReg.manualDriverId,
              teamId: srcReg.teamId,
              carClassId: mappedCarClassId,
              notes: srcReg.notes,
            }
            if (movedLive.userId) userMap.set(movedLive.userId, movedLive)
            if (movedLive.manualDriverId) manualMap.set(movedLive.manualDriverId, movedLive)
            movedRegistrations++
          } else {
            const mergedTeamId = existingTargetReg.teamId ?? srcReg.teamId
            const mergedCarClassId =
              !existingTargetReg.teamId && srcReg.teamId
                ? mappedCarClassId
                : existingTargetReg.carClassId
            const mergedNotes = combineDistinctNotes(existingTargetReg.notes, srcReg.notes)

            if (
              mergedTeamId !== existingTargetReg.teamId ||
              mergedCarClassId !== existingTargetReg.carClassId ||
              mergedNotes !== existingTargetReg.notes
            ) {
              await tx.registration.update({
                where: { id: existingTargetReg.id },
                data: {
                  teamId: mergedTeamId,
                  carClassId: mergedCarClassId,
                  notes: mergedNotes,
                },
              })
              existingTargetReg.teamId = mergedTeamId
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
        const targetRace = targetRaceById.get(targetRaceId)!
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

      // 6. Carry over Event-level Discord thread fields using validated thread selections
      const mergedEventThreadId = threadResolution.keptEventThreadId
      const mergedTeamThreads = threadResolution.mergedTeamThreads
      const hasMergedTeamThreads = Object.keys(mergedTeamThreads).length > 0

      if (
        mergedEventThreadId !== targetEvent.discordTeamsThreadId ||
        hasMergedTeamThreads ||
        targetEvent.discordTeamThreads !== null
      ) {
        await tx.event.update({
          where: { id: targetEvent.id },
          data: {
            discordTeamsThreadId: mergedEventThreadId,
            ...(hasMergedTeamThreads
              ? { discordTeamThreads: mergedTeamThreads as Prisma.InputJsonValue }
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

      // 7. Guard against mid-merge signups before deleting the manual event
      const remainingRegs = await tx.registration.count({
        where: { race: { eventId: sourceEvent.id } },
      })
      if (remainingRegs > 0) {
        throw new UserFacingError(
          'New registrations were added to the manual event during the merge. Please retry.'
        )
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
          },
        })
        deletedOrphanClasses = deleteResult.count
      }

      return {
        targetEventId: targetEvent.id,
        targetEventName: targetEvent.name,
        sourceEventName: sourceEvent.name,
        movedRegistrations,
        deduplicatedRegistrations,
        deletedOrphanClasses,
        droppedThreads,
        hasDiscordThreadsToRefresh:
          Boolean(mergedEventThreadId) || hasMergedTeamThreads || droppedThreads.length > 0,
      }
    })

    // Best-effort post-transaction Discord refresh — never fails the merge
    let discordRefreshed = true
    let warning: string | undefined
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
          warning = discordFailureWarning
        }
      } catch (discordError) {
        logger.error(
          { err: discordError, targetEventId: txResult.targetEventId },
          'Post-merge Discord thread refresh failed'
        )
        discordRefreshed = false
        warning = discordFailureWarning
      }
    }

    revalidatePath('/events')
    revalidatePath(`/events/${sourceEventId}`)
    revalidatePath(`/events/${targetEventId}`)
    revalidatePath('/admin')
    revalidatePath('/roster')

    return {
      success: true,
      targetEventId: txResult.targetEventId,
      targetEventName: txResult.targetEventName,
      movedRegistrations: txResult.movedRegistrations,
      deduplicatedRegistrations: txResult.deduplicatedRegistrations,
      deletedOrphanClasses: txResult.deletedOrphanClasses,
      discordRefreshed,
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
