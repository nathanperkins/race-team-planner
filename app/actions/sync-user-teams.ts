'use server'

import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { syncAllTeamMembersForUser } from '@/lib/services/sync-service'
import {
  getUserTeamMembershipOverview,
  type UserTeamMembershipOverview,
} from '@/lib/team-onboarding'

export type SyncUserTeamsActionResult =
  | {
      success: true
      skippedCooldown: false
      syncedTeamsCount: number
      totalTeamsCount: number
      lastSyncedAt: string
      overview: UserTeamMembershipOverview
    }
  | {
      success: true
      skippedCooldown: true
      retryAfterSeconds: number
      lastSyncedAt: string
      overview: UserTeamMembershipOverview
    }
  | {
      success: false
      error: string
    }

export async function syncUserTeams(): Promise<SyncUserTeamsActionResult> {
  const session = await auth()
  if (!session?.user?.id) {
    return { success: false, error: 'Not authenticated.' }
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { iracingCustomerId: true },
  })

  if (!user?.iracingCustomerId) {
    return {
      success: false,
      error: 'Please save your iRacing Customer ID before syncing teams.',
    }
  }

  const syncResult = await syncAllTeamMembersForUser()
  if (!syncResult.success) {
    return syncResult
  }

  const overview = await getUserTeamMembershipOverview(session.user.id)

  if (syncResult.skippedCooldown) {
    return {
      success: true,
      skippedCooldown: true,
      retryAfterSeconds: syncResult.retryAfterSeconds,
      lastSyncedAt: syncResult.lastSyncedAt,
      overview,
    }
  }

  return {
    success: true,
    skippedCooldown: false,
    syncedTeamsCount: syncResult.syncedTeamsCount,
    totalTeamsCount: syncResult.totalTeamsCount,
    lastSyncedAt: syncResult.lastSyncedAt,
    overview,
  }
}
