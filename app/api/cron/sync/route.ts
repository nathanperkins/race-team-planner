import { type NextRequest, NextResponse } from 'next/server'
import { runIRacingSync } from '@/lib/services/sync-service'
import { SyncSource } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import { flushTelemetry } from '@/lib/telemetry'
import { verifyCronAuthorization } from '@/lib/cron-auth'
import { getMaintenanceState } from '@/lib/maintenance'

const logger = createLogger('api-cron-sync')

export async function GET(request: NextRequest) {
  const authResult = await verifyCronAuthorization(request.headers.get('authorization'))
  if (!authResult.authorized) {
    if (authResult.reason === 'missing_secret' || authResult.reason === 'missing_oidc_config') {
      logger.error(
        { reason: authResult.reason },
        'Cron authorization is not configured; rejecting cron sync request'
      )
    }
    return new NextResponse('Unauthorized', { status: 401 })
  }

  try {
    const maintenance = await getMaintenanceState({ bypassCache: true })
    if (maintenance.enabled) {
      logger.info(
        { activatedByName: maintenance.activatedByName },
        'Skipping automated iRacing synchronization while maintenance mode is active'
      )
      return NextResponse.json({
        skipped: true,
        reason: 'maintenance_mode',
        message: 'Skipped synchronization during maintenance mode',
      })
    }

    logger.info('Starting automated iRacing synchronization...')
    const result = await runIRacingSync(SyncSource.CRON)

    if (result.success) {
      return NextResponse.json({
        message: 'Synchronization successful',
        eventsCount: result.eventsCount,
        newEventsCount: result.newEventsCount,
        carClassesCount: result.carClassesCount,
        usersCount: result.usersCount,
        teamsCount: result.teamsCount,
        ...(result.phaseDurationsMs ? { phaseDurationsMs: result.phaseDurationsMs } : {}),
        ...(result.iraceplanSync
          ? {
              iraceplanSync: {
                status: result.iraceplanSync.status,
                linkedCount: result.iraceplanSync.linkedCount,
              },
            }
          : {}),
      })
    } else {
      logger.error({ error: result.error }, 'Automated iRacing synchronization failed')
      return NextResponse.json(
        {
          message: 'Synchronization failed',
        },
        { status: 500 }
      )
    }
  } finally {
    await flushTelemetry()
  }
}
