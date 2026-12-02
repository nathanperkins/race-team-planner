import prisma from '@/lib/prisma'
import { createLogger } from '@/lib/logger'

const logger = createLogger('api-health')

const HEALTH_OK_TTL_MS = 5_000
const HEALTH_ERROR_TTL_MS = 2_000

let cachedHealth: { ok: boolean; checkedAt: number } | null = null
let inFlightCheck: Promise<boolean> | null = null

/**
 * Resets cached health-check state (for unit tests).
 */
export function resetHealthCheckCache(): void {
  cachedHealth = null
  inFlightCheck = null
}

/**
 * Checks PostgreSQL connectivity with a short in-memory TTL cache and
 * in-flight request deduplication so unauthenticated health probes cannot
 * flood the database on single-instance deployments.
 */
export async function checkDatabaseHealth(): Promise<boolean> {
  const now = Date.now()
  if (cachedHealth) {
    const ttl = cachedHealth.ok ? HEALTH_OK_TTL_MS : HEALTH_ERROR_TTL_MS
    if (now - cachedHealth.checkedAt < ttl) {
      return cachedHealth.ok
    }
  }

  if (inFlightCheck) {
    return inFlightCheck
  }

  const checkPromise = runHealthQuery().finally(() => {
    if (inFlightCheck === checkPromise) {
      inFlightCheck = null
    }
  })

  inFlightCheck = checkPromise
  return checkPromise
}

async function runHealthQuery(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`
    cachedHealth = { ok: true, checkedAt: Date.now() }
    return true
  } catch (error: unknown) {
    logger.error({ err: error }, 'Database connection failed')
    cachedHealth = { ok: false, checkedAt: Date.now() }
    return false
  }
}
