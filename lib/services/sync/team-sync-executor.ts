import { revalidatePath } from 'next/cache'
import { mapWithConcurrency } from '@/lib/concurrency'
import { features } from '@/lib/config'
import type { Prisma } from '@/lib/generated/prisma/client'
import { fetchTeamMembers, type IRacingTeamMember } from '@/lib/iracing'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  REAL_TEAM_WHERE,
  reconcileInsufficientQualificationResults,
} from '@/lib/services/results-sync-service'
import {
  buildUsersByCustomerId,
  deduplicateTeamMemberInputs,
  planTeamMemberRecordsSyncFromMap,
  planTeamMembershipDiff,
  planTeamSyncCooldown,
  reconcileCreatedTeamMembers,
} from './diff-planners'
import {
  SYNC_API_CONCURRENCY,
  SYNC_DB_CONCURRENCY,
  TEAM_SNAPSHOT_SELECT,
  TEAM_SYNC_COOLDOWN_MS,
  type ExistingTeamSnapshot,
  type TeamMemberInput,
  type TeamMemberRecord,
  type UserTeamSyncResult,
} from './types'

const logger = createLogger('sync-service')

/**
 * Batch-syncs unique TeamMember records using one lookup, skipping unchanged
 * display names, bulk-inserting new members via createMany, and updating
 * renamed members with bounded concurrency.
 */
export async function syncTeamMembersRecords(
  members: readonly TeamMemberInput[]
): Promise<Map<number, TeamMemberRecord>> {
  const uniqueByCustId = deduplicateTeamMemberInputs(members)
  if (uniqueByCustId.size === 0) {
    return new Map<number, TeamMemberRecord>()
  }

  const custIds = Array.from(uniqueByCustId.keys())
  const existingRows = await prisma.teamMember.findMany({
    where: { custId: { in: custIds } },
    select: { id: true, custId: true, displayName: true },
  })

  const plan = planTeamMemberRecordsSyncFromMap(uniqueByCustId, existingRows)
  let { resolvedByCustId, toUpdate } = plan
  const { toCreate } = plan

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

    const reconciled = reconcileCreatedTeamMembers(
      toCreate,
      createdRows,
      resolvedByCustId,
      toUpdate
    )
    resolvedByCustId = reconciled.resolvedByCustId
    toUpdate = reconciled.toUpdate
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
export async function applyTeamMembershipDiff(
  teamId: string,
  uniqueMembers: readonly IRacingTeamMember[],
  teamMemberByCustId: ReadonlyMap<number, TeamMemberRecord>,
  usersByCustId: ReadonlyMap<number, string[]>,
  existingTeam?: ExistingTeamSnapshot
): Promise<{ synced: boolean; memberCount: number; changed: boolean }> {
  const plan = planTeamMembershipDiff(
    teamId,
    uniqueMembers,
    teamMemberByCustId,
    usersByCustId,
    existingTeam
  )

  if (!plan.hasChanges) {
    return { synced: true, memberCount: plan.memberCount, changed: false }
  }

  const txOps: Array<Prisma.PrismaPromise<unknown>> = []

  if (plan.rolesChanged) {
    txOps.push(
      prisma.teamMemberRole.deleteMany({
        where: { teamId },
      })
    )
    if (plan.desiredRoles.length > 0) {
      txOps.push(
        prisma.teamMemberRole.createMany({
          data: plan.desiredRoles,
        })
      )
    }
  }

  if (plan.teamMembersChanged || plan.enrolledUsersChanged) {
    txOps.push(
      prisma.team.update({
        where: { id: teamId },
        data: {
          ...(plan.teamMembersChanged
            ? {
                teamMembers: {
                  set: plan.desiredTeamMemberIds.map((id) => ({ id })),
                },
              }
            : {}),
          ...(plan.enrolledUsersChanged
            ? {
                members: {
                  set: plan.desiredUserIds.map((id) => ({ id })),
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

  return { synced: true, memberCount: plan.memberCount, changed: true }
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

  const cooldown = planTeamSyncCooldown(now, lastTeamSyncCompletedAt, TEAM_SYNC_COOLDOWN_MS)
  if (cooldown.skip) {
    return {
      success: true,
      skippedCooldown: true,
      retryAfterSeconds: cooldown.retryAfterSeconds,
      lastSyncedAt: cooldown.lastSyncedAt,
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
