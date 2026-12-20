'use server'

import { runAdminAction, runAuthedAction } from '@/lib/action-helpers'
import { verifyAdminSession } from '@/lib/auth-guards'
import { SyncSource } from '@/lib/generated/prisma/enums'
import { runIRacingSync, syncUserStats } from '@/lib/services/sync-service'
import {
  syncUpcomingIRacePlanLinks,
  type SyncUpcomingIRacePlanResult,
} from '@/lib/services/iraceplan-sync-service'
import { createLogger } from '@/lib/logger'

const logger = createLogger('sync')

/**
 * Triggers a global iRacing synchronization (events and all drivers).
 * Restricted to ADMIN role.
 */
export async function syncGlobalDataAction() {
  return runAdminAction(
    {
      unauthorizedError: 'Unauthorized: Admin role required',
      fallbackError: 'Failed to sync global iRacing data.',
      errorLogMessage: 'Failed to run global iRacing sync',
      logger,
    },
    async () => runIRacingSync(SyncSource.MANUAL)
  )
}

/**
 * Manually triggers an iRacePlan strategy link sync for upcoming race team slots.
 * Restricted to verified ADMIN role.
 */
export async function syncIRacePlanLinksAction(): Promise<
  SyncUpcomingIRacePlanResult | { status: 'failed'; success: false; error: string }
> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return {
      status: 'failed',
      success: false,
      error: 'Unauthorized: Admin role required',
    }
  }

  return syncUpcomingIRacePlanLinks({ trigger: 'manual' })
}

/**
 * Syncs iRacing stats for the currently authenticated user.
 */
export async function syncCurrentUserAction() {
  return runAuthedAction(
    {
      unauthorizedError: 'Not authenticated',
      fallbackError: 'Failed to sync iRacing stats.',
      errorLogMessage: 'Failed to sync user stats',
      logger,
    },
    async (ctx) => syncUserStats(ctx.userId)
  )
}
