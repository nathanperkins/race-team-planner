import { type NextRequest, NextResponse } from 'next/server'
import { verifyCronAuthorization } from '@/lib/cron-auth'
import { createLogger } from '@/lib/logger'
import { runRaceResultsSync } from '@/lib/services/results-sync-service'
import { flushTelemetry } from '@/lib/telemetry'
import { getMaintenanceState } from '@/lib/maintenance'

const logger = createLogger('api-cron-sync-results')

export async function GET(request: NextRequest) {
  const authResult = await verifyCronAuthorization(request.headers.get('authorization'))
  if (!authResult.authorized) {
    if (authResult.reason === 'missing_secret' || authResult.reason === 'missing_oidc_config') {
      logger.error(
        { reason: authResult.reason },
        'Cron authorization is not configured; rejecting results sync request'
      )
    }
    return new NextResponse('Unauthorized', { status: 401 })
  }

  try {
    const maintenance = await getMaintenanceState({ bypassCache: true })
    if (maintenance.enabled) {
      logger.info(
        { activatedByName: maintenance.activatedByName },
        'Skipping automated race results synchronization while maintenance mode is active'
      )
      return NextResponse.json({
        skipped: true,
        reason: 'maintenance_mode',
        message: 'Skipped race results synchronization during maintenance mode',
      })
    }

    const result = await runRaceResultsSync()

    if (result.success) {
      return NextResponse.json({
        message: result.skipped
          ? 'No pending races to sync'
          : 'Race results synchronization successful',
        skipped: result.skipped,
        racesChecked: result.racesChecked,
        racesCompleted: result.racesCompleted,
        racesExhausted: result.racesExhausted,
        subsessionsFetched: result.subsessionsFetched,
        resultsMatched: result.resultsMatched,
        resultsCreated: result.resultsCreated,
        resultsUpdated: result.resultsUpdated,
        errorsCount: result.errorsCount,
        durationMs: result.durationMs,
      })
    }

    logger.error({ error: result.error }, 'Automated iRacing race results synchronization failed')
    return NextResponse.json(
      {
        message: 'Race results synchronization failed',
      },
      { status: 500 }
    )
  } finally {
    await flushTelemetry()
  }
}
