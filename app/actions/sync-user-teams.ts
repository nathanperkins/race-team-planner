'use server'

import { actionErr, runAuthedAction } from '@/lib/action-helpers'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { syncAllTeamMembersForUser } from '@/lib/services/sync-service'
import {
  getUserTeamMembershipOverview,
  type UserTeamMembershipOverview,
} from '@/lib/team-onboarding'

const logger = createLogger('sync-user-teams')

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
  return runAuthedAction(
    {
      unauthorizedError: 'Not authenticated.',
      fallbackError: 'Could not sync teams from iRacing right now. Please try again shortly.',
      errorLogMessage: 'Failed to sync user teams',
      logger,
    },
    async (ctx): Promise<SyncUserTeamsActionResult> => {
      const user = await prisma.user.findUnique({
        where: { id: ctx.userId },
        select: { iracingCustomerId: true },
      })

      if (!user?.iracingCustomerId) {
        return actionErr('Please save your iRacing Customer ID before syncing teams.')
      }

      const syncResult = await syncAllTeamMembersForUser()
      if (!syncResult.success) {
        return syncResult
      }

      const overview = await getUserTeamMembershipOverview(ctx.userId)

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
  )
}
