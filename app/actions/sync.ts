'use server'

import { auth } from '@/lib/auth'
import { verifyAdminSession } from '@/lib/auth-guards'
import { SyncSource } from '@/lib/generated/prisma/enums'
import { runIRacingSync, syncUserStats } from '@/lib/services/sync-service'
import { createLogger } from '@/lib/logger'
import { UserFacingError } from '@/lib/errors'

const logger = createLogger('sync')

/**
 * Triggers a global iRacing synchronization (events and all drivers).
 * Restricted to ADMIN role.
 */
export async function syncGlobalDataAction() {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false as const, error: 'Unauthorized: Admin role required' }
  }

  return runIRacingSync(SyncSource.MANUAL)
}

/**
 * Syncs iRacing stats for the currently authenticated user.
 */
export async function syncCurrentUserAction() {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { success: false, error: 'Not authenticated' }
  }

  try {
    const result = await syncUserStats(session.user.id)
    return result
  } catch (error: unknown) {
    logger.error({ err: error }, 'Failed to sync user stats')
    return {
      success: false,
      error: error instanceof UserFacingError ? error.message : 'Failed to sync iRacing stats.',
    }
  }
}
