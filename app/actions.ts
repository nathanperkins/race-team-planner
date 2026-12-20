'use server'

import { randomUUID } from 'node:crypto'
import { auth } from '@/lib/auth'
import { isVerifiedAdmin } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getAutoMaxDriversPerTeam, getRaceDurationMinutes } from '@/lib/utils'
import { Prisma } from '@/lib/generated/prisma/client'
import { TeamAssignmentStrategy } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import { UserFacingError } from '@/lib/errors'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import type {
  DroppedRegistrationSnapshot,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
} from '@/lib/services/team-notification-service'
import {
  refreshEventDiscordThreadsImpl,
  sendTeamsAssignmentNotificationImpl,
} from './actions/discord-threads'
import { agreeToExpectationsImpl } from './actions/expectations'
import {
  updateRaceTeamIRacePlanUrlImpl,
  type UpdateIRacePlanUrlResult,
} from './actions/iraceplan-url'
import {
  adminRegisterDriverImpl,
  deleteRegistrationImpl,
  isRegistrationUserForeignKeyError,
  rebalanceTeamsForClass,
  registerForRaceImpl,
  type RegisterForRaceState,
  type State,
  updateRegistrationCarClassImpl,
  updateRegistrationRaceTimeImpl,
  upsertRaceTeamSlot,
} from './actions/registrations'

export type {
  DroppedRegistrationSnapshot,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
  UpdateIRacePlanUrlResult,
}

const logger = createLogger('actions')

const SaveRaceRegistrationUpdateSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

const SaveRaceNewTeamsSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      name: z.string().trim().min(1).max(100),
    })
  )
  .max(100)

const SaveRaceTeamNameOverridesSchema = z
  .record(z.string().min(1).max(64), z.string().trim().max(100))
  .refine((overrides) => Object.keys(overrides).length <= 100, 'Too many team name overrides')

const SaveRacePendingAdditionsSchema = z
  .array(
    z.object({
      tempId: z.string().max(64).optional(),
      userId: z.string().min(1).max(64).nullable().optional(),
      manualDriverId: z.string().min(1).max(64).nullable().optional(),
      carClassId: z.string().min(1).max(64),
      teamId: z.string().min(1).max(64).nullable(),
    })
  )
  .max(500)

const SaveRacePendingDropsSchema = z.array(z.string().min(1).max(64)).max(500)

const SaveRaceTeamsSchema = z
  .array(
    z.object({
      teamId: z.string().min(1).max(64),
      carClassId: z.string().min(1).max(64),
    })
  )
  .max(100)

export async function registerForRace(
  prevState: RegisterForRaceState,
  formData: FormData
): Promise<RegisterForRaceState> {
  return registerForRaceImpl(prevState, formData)
}

export async function deleteRegistration(registrationId: string): Promise<void> {
  return deleteRegistrationImpl(registrationId)
}

export async function updateRegistrationCarClass(prevState: State, formData: FormData) {
  return updateRegistrationCarClassImpl(prevState, formData)
}

export async function updateRegistrationRaceTime(prevState: State, formData: FormData) {
  return updateRegistrationRaceTimeImpl(prevState, formData)
}

export async function updateRaceTeamSettings(formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { message: 'Unauthorized' }
  }

  if (!(await isVerifiedAdmin(session))) {
    return { message: 'Only admins can update max drivers' }
  }

  const raceId = formData.get('raceId') as string
  const rawValue = (formData.get('maxDriversPerTeam') as string | null) ?? ''
  const rawStrategy = (formData.get('teamAssignmentStrategy') as string | null) ?? ''

  if (!raceId) {
    return { message: 'Race ID required' }
  }

  let maxDriversPerTeam: number | null = null
  const trimmed = rawValue.trim()
  if (trimmed.length > 0) {
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
      return { message: 'Max drivers must be a positive number' }
    }
    maxDriversPerTeam = Math.floor(parsed)
  }

  const teamAssignmentStrategy =
    rawStrategy === TeamAssignmentStrategy.BALANCED_IRATING
      ? TeamAssignmentStrategy.BALANCED_IRATING
      : TeamAssignmentStrategy.BALANCED_IRATING

  const race = await prisma.race.update({
    where: { id: raceId },
    data: { maxDriversPerTeam, teamAssignmentStrategy },
    select: { eventId: true },
  })

  if (maxDriversPerTeam && maxDriversPerTeam > 0) {
    const classIds = await prisma.registration.findMany({
      where: { raceId },
      select: { carClassId: true },
      distinct: ['carClassId'],
    })

    for (const { carClassId } of classIds) {
      await rebalanceTeamsForClass(raceId, carClassId, maxDriversPerTeam, teamAssignmentStrategy)
    }
  }

  revalidatePath('/events')
  revalidatePath(`/events/${race.eventId}`)

  return { message: 'Success' }
}

/**
 * Dedicated data loading functions to avoid duplication across helper functions
 * Each function loads only the specific fields needed by the calling functions
 */

/**
 * Loads team data for use in team operations
 * If raceId is provided, only loads teams that are used in that race
 */
async function loadTeamsData(
  raceId?: string
): Promise<Array<{ id: string; name: string; iracingTeamId: number | null }>> {
  const whereClause = raceId
    ? {
        OR: [
          {
            registrations: {
              some: {
                raceId: raceId,
              },
            },
          },
          {
            raceTeams: {
              some: {
                raceId: raceId,
              },
            },
          },
        ],
      }
    : {}

  return prisma.team.findMany({
    where: whereClause,
    select: {
      id: true,
      name: true,
      iracingTeamId: true,
    },
  })
}

/**
 * Loads users by their IDs
 */
async function loadUsersByIds(userIds: string[]): Promise<Array<{ id: string }>> {
  if (userIds.length === 0) return []
  return prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true },
  })
}

/**
 * Loads manual drivers by their IDs
 */
async function loadManualDriversByIds(manualDriverIds: string[]): Promise<Array<{ id: string }>> {
  if (manualDriverIds.length === 0) return []
  return prisma.manualDriver.findMany({
    where: { id: { in: manualDriverIds } },
    select: { id: true },
  })
}

/**
 * Loads registrations by their IDs
 */
async function loadRegistrationsByIds(registrationIds: string[]) {
  if (registrationIds.length === 0) return []
  return prisma.registration.findMany({
    where: { id: { in: registrationIds } },
    select: {
      id: true,
      userId: true,
      raceId: true,
      teamId: true,
      raceTeamId: true,
    },
  })
}

/**
 * Loads car class IDs for a race
 */
async function loadCarClassIdsForRace(raceId: string) {
  return prisma.registration.findMany({
    where: { raceId },
    select: { carClassId: true },
    distinct: ['carClassId'],
  })
}

/**
 * Loads registration existence for multiple user-race pairs in batch
 */
async function loadUserRegistrationExistenceBatch(
  raceId: string,
  userIds: string[]
): Promise<Array<string>> {
  if (userIds.length === 0) return []
  const registrations = await prisma.registration.findMany({
    where: {
      raceId,
      userId: { in: userIds },
    },
    select: { id: true, userId: true },
  })
  const resultMap = new Map<string, string>()
  userIds.forEach((userId) => resultMap.set(userId, ''))
  registrations.forEach((reg) => {
    if (reg.userId) resultMap.set(reg.userId, reg.id)
  })
  return userIds.map((userId) => {
    const result = resultMap.get(userId)
    return result !== undefined ? result : ''
  })
}

/**
 * Loads registration existence for multiple manual driver-race pairs in batch
 */
async function loadManualDriverRegistrationExistenceBatch(
  raceId: string,
  manualDriverIds: string[]
): Promise<Array<string>> {
  if (manualDriverIds.length === 0) return []
  const registrations = await prisma.registration.findMany({
    where: {
      raceId,
      manualDriverId: { in: manualDriverIds },
    },
    select: { id: true, manualDriverId: true },
  })
  const resultMap = new Map<string, string>()
  manualDriverIds.forEach((manualDriverId) => resultMap.set(manualDriverId, ''))
  registrations.forEach((reg) => {
    if (reg.manualDriverId) resultMap.set(reg.manualDriverId, reg.id)
  })
  return manualDriverIds.map((manualDriverId) => {
    const result = resultMap.get(manualDriverId)
    return result !== undefined ? result : ''
  })
}

/**
 * Handles team name overrides and new team creation.
 * Renames run after new teams are created so they can reference the new IDs.
 */
async function processTeamEdits(
  isAdmin: boolean,
  newTeams: Array<{ id: string; name: string }>,
  teamNameOverrides: Record<string, string>,
  race: {
    id: string
    raceTeams?: Array<{ teamId: string; discordThreadId: string | null }>
    event: {
      discordTeamThreads: Prisma.JsonValue | null
    } | null
  }
): Promise<Map<string, string>> {
  if (!isAdmin) return new Map()

  const teamOperations: Promise<unknown>[] = []
  const tempTeamMap = new Map<string, string>()

  // Fetch existing teams data once for both rename and new team operations
  let existingTeamsData: Array<{ id: string; name: string; iracingTeamId: number | null }> = []
  if (Object.keys(teamNameOverrides).length > 0 || newTeams.length > 0) {
    existingTeamsData = await loadTeamsData(race.id)
  }

  // Handle team name overrides
  if (Object.keys(teamNameOverrides).length > 0) {
    const existingTeamNames = new Set(existingTeamsData.map((team) => team.name))
    const teamById = new Map(existingTeamsData.map((team) => [team.id, team]))

    const renameUpdates: Array<{ id: string; name: string }> = []

    for (const [teamId, rawName] of Object.entries(teamNameOverrides)) {
      const current = teamById.get(teamId)
      if (!current) continue
      let name = rawName.trim() || 'Team'
      if (name === current.name) continue
      existingTeamNames.delete(current.name)
      if (existingTeamNames.has(name)) {
        let suffix = 2
        while (existingTeamNames.has(`${name} ${suffix}`)) {
          suffix += 1
        }
        name = `${name} ${suffix}`
      }
      existingTeamNames.add(name)
      renameUpdates.push({ id: teamId, name })
    }

    // Check if any teams being renamed have Discord threads for this race
    const threadMap = resolveRaceTeamThreads(
      race.raceTeams,
      race.event?.discordTeamThreads,
      race.id
    )
    for (const update of renameUpdates) {
      if (threadMap[update.id]) {
        throw new UserFacingError(
          'Cannot rename team: Discord thread already exists for this team. Team names are immutable after thread creation to prevent confusion.'
        )
      }
    }

    // Batch team rename updates
    if (renameUpdates.length > 0) {
      teamOperations.push(
        prisma.$transaction(
          renameUpdates.map((update) =>
            prisma.team.update({
              where: { id: update.id },
              data: { name: update.name },
            })
          )
        )
      )
    }
  }

  // Handle new teams
  if (newTeams.length > 0) {
    const existingTeamNames = new Set(existingTeamsData.map((team) => team.name))
    const existingTeamIds = new Set(
      existingTeamsData
        .map((team) => team.iracingTeamId)
        .filter((value): value is number => typeof value === 'number')
    )
    let baseId = -Math.floor(Date.now() / 1000)

    const teamsToCreate = newTeams.map((team) => {
      let name = team.name.trim() || 'Team'
      if (existingTeamNames.has(name)) {
        let suffix = 2
        while (existingTeamNames.has(`${name} ${suffix}`)) {
          suffix += 1
        }
        name = `${name} ${suffix}`
      }
      existingTeamNames.add(name)

      while (existingTeamIds.has(baseId)) {
        baseId -= 1
      }
      const iracingTeamId = baseId
      baseId -= 1
      existingTeamIds.add(iracingTeamId)

      const id = randomUUID()
      if (team.id) {
        tempTeamMap.set(team.id, id)
      }

      return {
        id,
        name,
        iracingTeamId,
        isManualPlaceholder: true,
      }
    })

    // Create all teams in a single batch with pre-generated IDs
    await prisma.team.createMany({
      data: teamsToCreate,
    })
  }

  // Execute team operations in parallel
  if (teamOperations.length > 0) {
    await Promise.all(teamOperations)
  }

  return tempTeamMap
}

/**
 * Processes pending drops, additions, updates, and canonical RaceTeam slots.
 * Combines all RaceTeam and Registration mutations into a single atomic transaction
 * so Registration.carClassId, Registration.teamId, and Registration.raceTeamId remain
 * strictly synchronized with canonical RaceTeam.carClassId.
 */
async function processRegistrationEdits(
  isAdmin: boolean,
  session: { user: { id: string } },
  raceId: string,
  pendingDrops: string[],
  pendingAdditions: Array<{
    tempId?: string
    userId?: string | null
    manualDriverId?: string | null
    carClassId: string
    teamId: string | null
  }>,
  updates: Array<{ id: string; carClassId: string; teamId: string | null }>,
  tempTeamMap: Map<string, string> = new Map(),
  allowedCarClassIds?: Set<string>,
  explicitRaceTeams: Array<{ teamId: string; carClassId: string }> = [],
  hasExplicitRaceTeams = false
): Promise<{
  teamsWereAssigned: boolean
  droppedRegistrations: DroppedRegistrationSnapshot[]
}> {
  let teamsWereAssigned = false
  let droppedRegistrations: DroppedRegistrationSnapshot[] = []

  const resolveTeamId = (teamId: string | null | undefined): string | null => {
    if (!teamId) return null
    return tempTeamMap.get(teamId) ?? teamId
  }

  // Map each active teamId in this race to its single canonical carClassId.
  // Explicit RaceTeam entries (including empty pre-allocated slots) take priority.
  const canonicalClassByTeamId = new Map<string, string>()

  if (isAdmin && explicitRaceTeams.length > 0) {
    for (const slot of explicitRaceTeams) {
      if (
        allowedCarClassIds &&
        allowedCarClassIds.size > 0 &&
        !allowedCarClassIds.has(slot.carClassId)
      ) {
        throw new UserFacingError('Invalid car class for this event')
      }
      const resolvedTeamId = resolveTeamId(slot.teamId)
      if (!resolvedTeamId) continue
      canonicalClassByTeamId.set(resolvedTeamId, slot.carClassId)
      teamsWereAssigned = true
    }
  }

  // BATCHED PENDING DROPS - capture pre-drop metadata first so unassigned racers who signed up
  // outside Team Picker still emit drop notifications on save.
  const hasDrops = isAdmin && pendingDrops.length > 0
  if (hasDrops) {
    const rowsToDrop = await prisma.registration.findMany({
      where: { id: { in: pendingDrops }, raceId },
      select: {
        id: true,
        userId: true,
        manualDriverId: true,
        teamId: true,
        team: { select: { id: true, name: true, alias: true } },
        user: { select: { name: true } },
        manualDriver: { select: { name: true } },
        carClass: { select: { id: true, name: true, shortName: true, alias: true } },
      },
    })
    droppedRegistrations = (rowsToDrop ?? []).map((row) => ({
      id: row.id,
      userId: row.userId ?? null,
      manualDriverId: row.manualDriverId ?? null,
      teamId: row.teamId ?? null,
      teamName: row.team?.alias || row.team?.name || null,
      driverName: row.user?.name || row.manualDriver?.name || 'Driver',
      carClassId: row.carClass?.id,
      carClassName: getCarClassDisplayName(row.carClass) || undefined,
    }))
  }

  // Prepare pending additions (validate users/manual drivers before opening transaction)
  const pendingAdditionUpdates: Array<{
    id: string
    carClassId: string
    teamId: string | null
  }> = []
  const pendingNewRegistrations: Array<{
    userId?: string | null
    manualDriverId?: string | null
    carClassId: string
    teamId: string | null
  }> = []

  if (isAdmin && pendingAdditions.length > 0) {
    const userAdditions = pendingAdditions.filter((a): a is typeof a & { userId: string } =>
      Boolean(a.userId)
    )
    const manualDriverAdditions = pendingAdditions.filter(
      (a): a is typeof a & { manualDriverId: string } => Boolean(a.manualDriverId)
    )

    const userIds = userAdditions.map((a) => a.userId)
    const manualDriverIds = manualDriverAdditions.map((a) => a.manualDriverId)

    // Fetch all required data in a single parallel call
    const [existingUsers, existingManualDrivers, userExistingRegs, manualDriverExistingRegs] =
      await Promise.all([
        loadUsersByIds(userIds),
        loadManualDriversByIds(manualDriverIds),
        loadUserRegistrationExistenceBatch(raceId, userIds),
        loadManualDriverRegistrationExistenceBatch(raceId, manualDriverIds),
      ])

    const existingUserIds = new Set(existingUsers.map((u) => u.id))
    const existingManualDriverIds = new Set(existingManualDrivers.map((d) => d.id))

    // Check for non-existent users/drivers
    for (const addition of pendingAdditions) {
      if (addition.userId && !existingUserIds.has(addition.userId)) {
        throw new UserFacingError(
          'One of the selected drivers no longer exists. Please refresh and try again.'
        )
      }
      if (addition.manualDriverId && !existingManualDriverIds.has(addition.manualDriverId)) {
        throw new UserFacingError(
          'One of the selected manual drivers no longer exists. Please refresh and try again.'
        )
      }
    }

    // Build maps for O(1) lookup by driver ID
    const userExistingMap = new Map(userIds.map((id, i) => [id, userExistingRegs[i]]))
    const manualDriverExistingMap = new Map(
      manualDriverIds.map((id, i) => [id, manualDriverExistingRegs[i]])
    )

    for (const addition of userAdditions) {
      const resolvedTeamId = resolveTeamId(addition.teamId)
      let effectiveCarClassId = addition.carClassId
      if (resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, addition.carClassId)
        }
      }

      const existingId = userExistingMap.get(addition.userId)
      if (existingId) {
        pendingAdditionUpdates.push({
          id: existingId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      } else {
        pendingNewRegistrations.push({
          userId: addition.userId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      }
    }

    for (const addition of manualDriverAdditions) {
      const resolvedTeamId = resolveTeamId(addition.teamId)
      let effectiveCarClassId = addition.carClassId
      if (resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, addition.carClassId)
        }
      }

      const existingId = manualDriverExistingMap.get(addition.manualDriverId)
      if (existingId) {
        pendingAdditionUpdates.push({
          id: existingId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      } else {
        pendingNewRegistrations.push({
          manualDriverId: addition.manualDriverId,
          carClassId: effectiveCarClassId,
          teamId: resolvedTeamId,
        })
      }
    }
  }

  // Prepare registration updates (enforce ownership & authorization before opening transaction)
  const preparedUpdates: Array<{
    id: string
    carClassId: string
    teamId: string | null
    preservedRaceTeamId: string | null
  }> = []

  if (updates.length > 0) {
    const droppedIdSet = new Set(pendingDrops)
    const regs = await loadRegistrationsByIds(updates.map((u) => u.id))
    const regMap = new Map(regs.map((reg) => [reg.id, reg]))

    for (const update of updates) {
      if (droppedIdSet.has(update.id)) continue
      const reg = regMap.get(update.id)
      if (!reg || reg.raceId !== raceId) continue
      if (!isAdmin && reg.userId !== session.user.id) continue

      if (!isAdmin) {
        if (update.teamId !== reg.teamId) {
          throw new UserFacingError('Only admins can modify team assignments')
        }
        if (
          allowedCarClassIds &&
          allowedCarClassIds.size > 0 &&
          !allowedCarClassIds.has(update.carClassId)
        ) {
          throw new UserFacingError('Invalid car class for this event')
        }
      }

      const resolvedTeamId = isAdmin ? resolveTeamId(update.teamId) : reg.teamId
      let effectiveCarClassId = update.carClassId
      if (isAdmin && resolvedTeamId) {
        teamsWereAssigned = true
        const existingCanonical = canonicalClassByTeamId.get(resolvedTeamId)
        if (existingCanonical !== undefined) {
          effectiveCarClassId = existingCanonical
        } else {
          canonicalClassByTeamId.set(resolvedTeamId, update.carClassId)
        }
      }

      preparedUpdates.push({
        id: update.id,
        carClassId: effectiveCarClassId,
        teamId: resolvedTeamId,
        preservedRaceTeamId: reg.raceTeamId ?? null,
      })
    }
  }

  const hasWrites =
    hasDrops ||
    pendingAdditionUpdates.length > 0 ||
    pendingNewRegistrations.length > 0 ||
    preparedUpdates.length > 0 ||
    canonicalClassByTeamId.size > 0 ||
    (isAdmin && hasExplicitRaceTeams)

  // Execute all RaceTeam and Registration mutations atomically in a single transaction
  if (hasWrites) {
    await prisma.$transaction(async (tx) => {
      if (hasDrops) {
        await tx.registration.deleteMany({ where: { id: { in: pendingDrops }, raceId } })
      }

      const raceTeamIdByTeamId = new Map<string, string>()
      if (isAdmin && canonicalClassByTeamId.size > 0) {
        for (const [teamId, carClassId] of canonicalClassByTeamId.entries()) {
          const raceTeamId = await upsertRaceTeamSlot(tx, raceId, teamId, carClassId)
          if (raceTeamId) {
            raceTeamIdByTeamId.set(teamId, raceTeamId)
          }
        }
      }

      for (const update of pendingAdditionUpdates) {
        const raceTeamId = update.teamId ? (raceTeamIdByTeamId.get(update.teamId) ?? null) : null
        await tx.registration.update({
          where: { id: update.id },
          data: {
            carClassId: update.carClassId,
            teamId: update.teamId,
            raceTeamId,
          },
        })
      }

      if (pendingNewRegistrations.length > 0) {
        const createData: Prisma.RegistrationCreateManyInput[] = pendingNewRegistrations.map(
          (entry) => {
            const raceTeamId = entry.teamId ? (raceTeamIdByTeamId.get(entry.teamId) ?? null) : null
            return {
              ...(entry.userId !== undefined ? { userId: entry.userId } : {}),
              ...(entry.manualDriverId !== undefined
                ? { manualDriverId: entry.manualDriverId }
                : {}),
              raceId,
              carClassId: entry.carClassId,
              teamId: entry.teamId,
              raceTeamId,
            }
          }
        )
        await tx.registration.createMany({ data: createData })
      }

      for (const update of preparedUpdates) {
        const raceTeamId = isAdmin
          ? update.teamId
            ? (raceTeamIdByTeamId.get(update.teamId) ?? null)
            : null
          : update.preservedRaceTeamId
        await tx.registration.update({
          where: { id: update.id },
          data: {
            carClassId: update.carClassId,
            teamId: update.teamId,
            raceTeamId,
          },
        })
      }

      // Ensure any untouched registrations assigned to an updated RaceTeam stay strictly in sync
      if (
        isAdmin &&
        canonicalClassByTeamId.size > 0 &&
        typeof tx.registration?.updateMany === 'function'
      ) {
        for (const [teamId, carClassId] of canonicalClassByTeamId.entries()) {
          const raceTeamId = raceTeamIdByTeamId.get(teamId) ?? null
          await tx.registration.updateMany({
            where: { raceId, teamId },
            data: {
              carClassId,
              ...(raceTeamId ? { raceTeamId } : {}),
            },
          })
        }
      }

      // Clean up removed empty RaceTeam slots only when the caller explicitly provided `raceTeams`
      // so legacy/partial callers omitting `raceTeams` never wipe pre-allocated empty slots.
      if (isAdmin && hasExplicitRaceTeams && typeof tx.raceTeam?.deleteMany === 'function') {
        const keepTeamIds = Array.from(canonicalClassByTeamId.keys())
        await tx.raceTeam.deleteMany({
          where: {
            raceId,
            ...(keepTeamIds.length > 0 ? { teamId: { notIn: keepTeamIds } } : {}),
            discordThreadId: null,
            registrations: { none: {} },
          },
        })
      }
    })
  }

  return { teamsWereAssigned, droppedRegistrations }
}

/**
 * Persists race settings and sends a notification when teams have been assigned.
 * Must run after applyTeamRebalancing so the notification reflects the final state.
 */
async function updateRaceSettings(
  raceId: string,
  maxDriversPerTeam: number | null,
  teamAssignmentStrategy: TeamAssignmentStrategy | null,
  teamsWereAssigned: boolean,
  alreadyAssigned: boolean,
  droppedRegistrations?: DroppedRegistrationSnapshot[]
): Promise<void> {
  const teamsAssigned = alreadyAssigned || teamsWereAssigned
  await prisma.race.update({
    where: { id: raceId },
    data: {
      maxDriversPerTeam,
      teamAssignmentStrategy: teamAssignmentStrategy || undefined,
      teamsAssigned,
    },
  })

  // Always update the event thread on team picker save so it reflects current registrations,
  // even when there are only unassigned drivers. Roster change notifications are posted to
  // the event and affected team threads only when there are actual changes.
  try {
    await sendTeamsAssignmentNotification(
      raceId,
      droppedRegistrations && droppedRegistrations.length > 0 ? { droppedRegistrations } : undefined
    )
  } catch (notificationError) {
    logger.error({ err: notificationError }, 'Failed to send teams assigned notification')
  }
}

/**
 * Applies team rebalancing across all car classes in parallel
 */
async function applyTeamRebalancing(
  raceId: string,
  maxDriversPerTeam: number | null,
  teamAssignmentStrategy: TeamAssignmentStrategy | null,
  raceStartTime: Date,
  raceEndTime: Date
): Promise<void> {
  const resolvedMaxDrivers =
    maxDriversPerTeam ??
    getAutoMaxDriversPerTeam(getRaceDurationMinutes(raceStartTime, raceEndTime))

  if (!resolvedMaxDrivers || resolvedMaxDrivers <= 0) return

  // Single query to get all car class IDs for rebalancing
  const classIds = await loadCarClassIdsForRace(raceId)

  // Execute rebalancing for each class in parallel
  await Promise.all(
    classIds.map(({ carClassId }) =>
      rebalanceTeamsForClass(raceId, carClassId, resolvedMaxDrivers, teamAssignmentStrategy)
    )
  )
}

export async function saveRaceEdits(formData: FormData) {
  try {
    const session = await auth()
    if (!session || !session.user?.id) {
      return { message: 'Unauthorized' }
    }
    const rawRaceId = formData.get('raceId')
    if (typeof rawRaceId !== 'string' || !rawRaceId.trim()) {
      return { message: 'Race ID required' }
    }
    const raceId = rawRaceId.trim()
    const rawMaxDrivers =
      typeof formData.get('maxDriversPerTeam') === 'string'
        ? (formData.get('maxDriversPerTeam') as string)
        : ''
    const rawStrategy =
      typeof formData.get('teamAssignmentStrategy') === 'string'
        ? (formData.get('teamAssignmentStrategy') as string)
        : ''
    const rawApplyRebalance =
      typeof formData.get('applyRebalance') === 'string'
        ? (formData.get('applyRebalance') as string)
        : 'false'
    const rawUpdates =
      typeof formData.get('registrationUpdates') === 'string'
        ? (formData.get('registrationUpdates') as string)
        : '[]'
    const rawNewTeams =
      typeof formData.get('newTeams') === 'string' ? (formData.get('newTeams') as string) : '[]'
    const rawPendingAdditions =
      typeof formData.get('pendingAdditions') === 'string'
        ? (formData.get('pendingAdditions') as string)
        : '[]'
    const rawPendingDrops =
      typeof formData.get('pendingDrops') === 'string'
        ? (formData.get('pendingDrops') as string)
        : '[]'
    const rawTeamNameOverrides =
      typeof formData.get('teamNameOverrides') === 'string'
        ? (formData.get('teamNameOverrides') as string)
        : '{}'
    const hasExplicitRaceTeams = formData.has('raceTeams')
    const rawRaceTeams =
      typeof formData.get('raceTeams') === 'string' ? (formData.get('raceTeams') as string) : '[]'

    const race = await prisma.race.findUnique({
      where: { id: raceId },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        eventId: true,
        maxDriversPerTeam: true,
        teamsAssigned: true,
        discordTeamsSnapshot: true,
        raceTeams: {
          select: {
            teamId: true,
            discordThreadId: true,
          },
        },
        event: {
          select: {
            discordTeamThreads: true,
            carClasses: {
              select: { id: true },
            },
          },
        },
      },
    })

    if (!race) return { message: 'Race not found' }
    if (new Date() > race.endTime) {
      return { message: 'Cannot update a completed race' }
    }

    const isAdmin = await isVerifiedAdmin(session)
    if (!isAdmin && race.teamsAssigned) {
      return { message: 'Teams are already assigned for this race' }
    }

    let maxDriversPerTeam: number | null = null
    const trimmed = rawMaxDrivers.trim()
    if (trimmed.length > 0) {
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
        return { message: 'Max drivers must be a positive number' }
      }
      maxDriversPerTeam = Math.floor(parsed)
    }

    const teamAssignmentStrategy =
      rawStrategy === TeamAssignmentStrategy.BALANCED_IRATING
        ? TeamAssignmentStrategy.BALANCED_IRATING
        : TeamAssignmentStrategy.BALANCED_IRATING

    let updates: z.infer<typeof SaveRaceRegistrationUpdateSchema> = []
    try {
      const parsedUpdates = SaveRaceRegistrationUpdateSchema.safeParse(JSON.parse(rawUpdates))
      if (!parsedUpdates.success) {
        return { message: 'Invalid registration updates' }
      }
      updates = parsedUpdates.data
    } catch {
      return { message: 'Invalid registration updates' }
    }

    let newTeams: z.infer<typeof SaveRaceNewTeamsSchema> = []
    try {
      const parsedNewTeams = SaveRaceNewTeamsSchema.safeParse(JSON.parse(rawNewTeams))
      if (!parsedNewTeams.success) {
        return { message: 'Invalid team updates' }
      }
      newTeams = parsedNewTeams.data
    } catch {
      return { message: 'Invalid team updates' }
    }

    let teamNameOverrides: z.infer<typeof SaveRaceTeamNameOverridesSchema> = {}
    try {
      const parsedOverrides = SaveRaceTeamNameOverridesSchema.safeParse(
        JSON.parse(rawTeamNameOverrides)
      )
      if (!parsedOverrides.success) {
        return { message: 'Invalid team name overrides' }
      }
      teamNameOverrides = parsedOverrides.data
    } catch {
      return { message: 'Invalid team name overrides' }
    }

    let pendingAdditions: z.infer<typeof SaveRacePendingAdditionsSchema> = []
    try {
      const parsedAdditions = SaveRacePendingAdditionsSchema.safeParse(
        JSON.parse(rawPendingAdditions)
      )
      if (!parsedAdditions.success) {
        return { message: 'Invalid pending additions' }
      }
      pendingAdditions = parsedAdditions.data
    } catch {
      return { message: 'Invalid pending additions' }
    }

    let pendingDrops: z.infer<typeof SaveRacePendingDropsSchema> = []
    try {
      const parsedDrops = SaveRacePendingDropsSchema.safeParse(JSON.parse(rawPendingDrops))
      if (!parsedDrops.success) {
        return { message: 'Invalid pending drops' }
      }
      pendingDrops = parsedDrops.data
    } catch {
      return { message: 'Invalid pending drops' }
    }

    let explicitRaceTeams: z.infer<typeof SaveRaceTeamsSchema> = []
    try {
      const parsedRaceTeams = SaveRaceTeamsSchema.safeParse(JSON.parse(rawRaceTeams))
      if (!parsedRaceTeams.success) {
        return { message: 'Invalid race team slots' }
      }
      explicitRaceTeams = parsedRaceTeams.data
    } catch {
      return { message: 'Invalid race team slots' }
    }

    // Process team edits (name overrides and new teams)
    let tempTeamMap: Map<string, string> = new Map()
    try {
      tempTeamMap = await processTeamEdits(isAdmin, newTeams, teamNameOverrides, race)
    } catch (error) {
      if (error instanceof UserFacingError) {
        return { message: error.message }
      }
      throw error
    }

    const allowedCarClassIds = race.event?.carClasses
      ? new Set(race.event.carClasses.map((c) => c.id))
      : undefined

    // Process registration and canonical RaceTeam edits atomically
    let teamsWereAssigned = false
    let droppedRegistrations: DroppedRegistrationSnapshot[] = []
    try {
      const result = await processRegistrationEdits(
        isAdmin,
        session,
        raceId,
        pendingDrops,
        pendingAdditions,
        updates,
        tempTeamMap,
        allowedCarClassIds,
        explicitRaceTeams,
        hasExplicitRaceTeams
      )
      teamsWereAssigned = result.teamsWereAssigned
      droppedRegistrations = result.droppedRegistrations
    } catch (error) {
      if (error instanceof UserFacingError) {
        return { message: error.message }
      }
      throw error
    }

    if (isAdmin) {
      // Rebalance first so the notification in updateRaceSettings reflects final team state
      if (rawApplyRebalance === 'true') {
        await applyTeamRebalancing(
          raceId,
          maxDriversPerTeam,
          teamAssignmentStrategy,
          race.startTime,
          race.endTime
        )
      }
      await updateRaceSettings(
        raceId,
        maxDriversPerTeam,
        teamAssignmentStrategy,
        teamsWereAssigned,
        race.teamsAssigned,
        droppedRegistrations
      )
    }

    revalidatePath('/events')
    revalidatePath(`/events/${race.eventId}`)

    return { message: 'Success' }
  } catch (error) {
    logger.error({ err: error }, 'Save race edits error')
    if (error instanceof Prisma.PrismaClientInitializationError) {
      return { message: 'Database connection failed' }
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P1001') {
        return { message: 'Database server is unreachable' }
      }
      if (error.code === 'P1002') {
        return { message: 'Database connection timed out' }
      }
      if (isRegistrationUserForeignKeyError(error)) {
        return {
          message: 'One of the selected drivers no longer exists. Please refresh and try again.',
        }
      }
    }
    if (error instanceof UserFacingError) {
      return { message: error.message }
    }
    return { message: 'Failed to save changes' }
  }
}

/**
 * Sets or clears the iRacePlan strategy URL for a canonical `RaceTeam` slot.
 * Authorized for verified admins only.
 * Best-effort syncs the team's Discord thread starter embed and link button when present.
 */
export async function updateRaceTeamIRacePlanUrl(input: {
  raceTeamId: string
  iracePlanUrl: string | null
}): Promise<UpdateIRacePlanUrlResult> {
  return updateRaceTeamIRacePlanUrlImpl(input)
}

/**
 * Orchestration layer for team assignment notifications.
 * This function handles the "Business Logic":
 * 1. Fetches raw data from Prisma (Registrations, Users, RacerStats).
 * 2. Processes logic like calculating average SOF and mapping team compositions.
 * 3. Identifies which users have changed teams (Snapshots) to determine who to mention.
 * 4. Coordinates calls to lib/discord.ts to perform the actual API actions.
 * 5. Persists the resulting Discord IDs (Thread IDs) and Snapshots back to the database.
 */
export async function sendTeamsAssignmentNotification(
  raceId: string,
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
) {
  return sendTeamsAssignmentNotificationImpl(raceId, options)
}

export async function agreeToExpectations() {
  return agreeToExpectationsImpl()
}

export async function adminRegisterDriver(prevState: State, formData: FormData) {
  return adminRegisterDriverImpl(prevState, formData)
}

export async function refreshEventDiscordThreads(
  eventId: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  return refreshEventDiscordThreadsImpl(eventId)
}
