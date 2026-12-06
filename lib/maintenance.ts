import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'
import { INACTIVE_MAINTENANCE_STATE, type MaintenanceState } from '@/lib/maintenance-utils'

const logger = createLogger('maintenance')

export const MAINTENANCE_SINGLETON_ID = 'singleton'
const MAINTENANCE_CACHE_TTL_MS = 2_000

let cachedState: MaintenanceState | null = null
let cacheExpiresAt = 0

export function invalidateMaintenanceCache(): void {
  cachedState = null
  cacheExpiresAt = 0
}

export function getServerNowMs(): number {
  return Date.now()
}

/**
 * Loads the current Maintenance Mode state from PostgreSQL with a short TTL cache
 * (invalidated immediately on local writes) and honors the `MAINTENANCE_BYPASS=true`
 * emergency escape hatch.
 */
export async function getMaintenanceState(
  options: { bypassCache?: boolean } = {}
): Promise<MaintenanceState> {
  if (process.env.MAINTENANCE_BYPASS === 'true') {
    return INACTIVE_MAINTENANCE_STATE
  }

  const now = Date.now()
  if (!options.bypassCache && cachedState && now < cacheExpiresAt) {
    return cachedState
  }

  try {
    if (!prisma.maintenanceMode?.findUnique) {
      return INACTIVE_MAINTENANCE_STATE
    }

    const row = await prisma.maintenanceMode.findUnique({
      where: { id: MAINTENANCE_SINGLETON_ID },
      select: {
        enabled: true,
        activatedByUserId: true,
        activatedByName: true,
        activatedAt: true,
        expectedDurationMinutes: true,
        message: true,
        activatedBy: {
          select: {
            name: true,
            iracingName: true,
          },
        },
      },
    })

    const nextState: MaintenanceState =
      row && row.enabled
        ? {
            enabled: true,
            activatedByUserId: row.activatedByUserId,
            activatedByName:
              row.activatedBy?.name?.trim() ||
              row.activatedBy?.iracingName?.trim() ||
              row.activatedByName?.trim() ||
              'An administrator',
            activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
            expectedDurationMinutes: row.expectedDurationMinutes,
            message: row.message,
          }
        : INACTIVE_MAINTENANCE_STATE

    cachedState = nextState
    cacheExpiresAt = now + MAINTENANCE_CACHE_TTL_MS
    return nextState
  } catch (err) {
    logger.error({ err }, 'Failed to query MaintenanceMode state')
    return cachedState ?? INACTIVE_MAINTENANCE_STATE
  }
}
