'use server'

import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'
import { invalidateMaintenanceCache, MAINTENANCE_SINGLETON_ID } from '@/lib/maintenance'
import {
  INACTIVE_MAINTENANCE_STATE,
  validateExpectedDurationMinutes,
  validateMaintenanceMessage,
  type MaintenanceState,
} from '@/lib/maintenance-utils'

const logger = createLogger('maintenance-actions')

export interface MaintenanceActionResult {
  success: boolean
  error?: string
  state?: MaintenanceState
}

export interface MaintenanceInput {
  expectedDurationMinutes?: number | string | null
  message?: string | null
}

function toMaintenanceState(row: {
  enabled: boolean
  activatedByUserId: string | null
  activatedByName: string | null
  activatedAt: Date | null
  expectedDurationMinutes: number | null
  message: string | null
}): MaintenanceState {
  if (!row.enabled) {
    return INACTIVE_MAINTENANCE_STATE
  }

  return {
    enabled: true,
    activatedByUserId: row.activatedByUserId,
    activatedByName: row.activatedByName || 'An administrator',
    activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
    expectedDurationMinutes: row.expectedDurationMinutes,
    message: row.message,
  }
}

export async function activateMaintenanceMode(
  input: MaintenanceInput = {}
): Promise<MaintenanceActionResult> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false, error: guard.error }
  }

  const durationCheck = validateExpectedDurationMinutes(input.expectedDurationMinutes)
  if (!durationCheck.ok) {
    return { success: false, error: durationCheck.error }
  }

  const messageCheck = validateMaintenanceMessage(input.message)
  if (!messageCheck.ok) {
    return { success: false, error: messageCheck.error }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.maintenanceMode.findUnique({
        where: { id: MAINTENANCE_SINGLETON_ID },
        select: {
          enabled: true,
          activatedByUserId: true,
          activatedByName: true,
          activatedAt: true,
        },
      })

      if (existing?.enabled && existing.activatedByUserId !== guard.userId) {
        return {
          conflict: true as const,
          ownerName: existing.activatedByName || 'another administrator',
        }
      }

      const dbUser = await tx.user.findUnique({
        where: { id: guard.userId },
        select: { name: true, iracingName: true },
      })

      const activatorName =
        dbUser?.name?.trim() ||
        dbUser?.iracingName?.trim() ||
        guard.session.user?.name?.trim() ||
        'Administrator'

      const activatedAt =
        existing?.enabled && existing.activatedAt ? existing.activatedAt : new Date()

      const saved = await tx.maintenanceMode.upsert({
        where: { id: MAINTENANCE_SINGLETON_ID },
        create: {
          id: MAINTENANCE_SINGLETON_ID,
          enabled: true,
          activatedByUserId: guard.userId,
          activatedByName: activatorName,
          activatedAt,
          expectedDurationMinutes: durationCheck.value,
          message: messageCheck.value,
        },
        update: {
          enabled: true,
          activatedByUserId: guard.userId,
          activatedByName: activatorName,
          activatedAt,
          expectedDurationMinutes: durationCheck.value,
          message: messageCheck.value,
        },
      })

      return { conflict: false as const, saved }
    })

    if (result.conflict) {
      return {
        success: false,
        error: `Maintenance mode is already active (started by ${result.ownerName}).`,
      }
    }

    invalidateMaintenanceCache()
    revalidatePath('/', 'layout')

    logger.info(
      {
        adminUserId: guard.userId,
        expectedDurationMinutes: durationCheck.value,
        hasMessage: Boolean(messageCheck.value),
      },
      'Maintenance mode activated'
    )

    return {
      success: true,
      state: toMaintenanceState(result.saved),
    }
  } catch (err) {
    logger.error({ err, adminUserId: guard.userId }, 'Failed to activate maintenance mode')
    return { success: false, error: 'Failed to activate maintenance mode. Please try again.' }
  }
}

export async function updateMaintenanceMode(
  input: MaintenanceInput
): Promise<MaintenanceActionResult> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false, error: guard.error }
  }

  const durationCheck = validateExpectedDurationMinutes(input.expectedDurationMinutes)
  if (!durationCheck.ok) {
    return { success: false, error: durationCheck.error }
  }

  const messageCheck = validateMaintenanceMessage(input.message)
  if (!messageCheck.ok) {
    return { success: false, error: messageCheck.error }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.maintenanceMode.findUnique({
        where: { id: MAINTENANCE_SINGLETON_ID },
        select: {
          enabled: true,
          activatedByUserId: true,
          activatedByName: true,
        },
      })

      if (!existing?.enabled) {
        return { error: 'Maintenance mode is not currently active.' as const }
      }

      if (existing.activatedByUserId !== guard.userId) {
        return {
          error:
            `Only ${existing.activatedByName || 'the admin who activated maintenance'} can update maintenance settings.` as const,
        }
      }

      const saved = await tx.maintenanceMode.update({
        where: { id: MAINTENANCE_SINGLETON_ID },
        data: {
          expectedDurationMinutes: durationCheck.value,
          message: messageCheck.value,
        },
      })

      return { saved }
    })

    if ('error' in result) {
      return { success: false, error: result.error }
    }

    invalidateMaintenanceCache()
    revalidatePath('/', 'layout')

    logger.info(
      {
        adminUserId: guard.userId,
        expectedDurationMinutes: durationCheck.value,
        hasMessage: Boolean(messageCheck.value),
      },
      'Maintenance mode details updated'
    )

    return {
      success: true,
      state: toMaintenanceState(result.saved),
    }
  } catch (err) {
    logger.error({ err, adminUserId: guard.userId }, 'Failed to update maintenance mode')
    return { success: false, error: 'Failed to update maintenance details. Please try again.' }
  }
}

export async function deactivateMaintenanceMode(): Promise<MaintenanceActionResult> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false, error: guard.error }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.maintenanceMode.findUnique({
        where: { id: MAINTENANCE_SINGLETON_ID },
        select: {
          enabled: true,
          activatedByUserId: true,
          activatedByName: true,
          activatedAt: true,
        },
      })

      if (!existing?.enabled) {
        return { alreadyInactive: true as const }
      }

      if (existing.activatedByUserId !== guard.userId) {
        return {
          forbidden: true as const,
          ownerName: existing.activatedByName || 'the admin who activated maintenance',
        }
      }

      const durationMs = existing.activatedAt
        ? Math.max(0, Date.now() - existing.activatedAt.getTime())
        : null

      await tx.maintenanceMode.update({
        where: { id: MAINTENANCE_SINGLETON_ID },
        data: {
          enabled: false,
          activatedByUserId: null,
          activatedByName: null,
          activatedAt: null,
          expectedDurationMinutes: null,
          message: null,
        },
      })

      return { alreadyInactive: false as const, forbidden: false as const, durationMs }
    })

    if ('forbidden' in result && result.forbidden) {
      return {
        success: false,
        error: `Only ${result.ownerName} can disable maintenance mode.`,
      }
    }

    invalidateMaintenanceCache()
    revalidatePath('/', 'layout')

    logger.info(
      {
        adminUserId: guard.userId,
        durationMs: 'durationMs' in result ? result.durationMs : 0,
      },
      'Maintenance mode deactivated'
    )

    return {
      success: true,
      state: INACTIVE_MAINTENANCE_STATE,
    }
  } catch (err) {
    logger.error({ err, adminUserId: guard.userId }, 'Failed to deactivate maintenance mode')
    return { success: false, error: 'Failed to disable maintenance mode. Please try again.' }
  }
}
