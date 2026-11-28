import { NextRequest, NextResponse } from 'next/server'
import { runIRacingSync } from '@/lib/services/sync-service'
import { SyncSource } from '@/lib/generated/prisma/enums'
import { createLogger } from '@/lib/logger'
import { flushTelemetry } from '@/lib/telemetry'

const logger = createLogger('api-cron-sync')

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const cronSecret = process.env.CRON_SECRET

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  try {
    logger.info('Starting automated iRacing synchronization...')
    const result = await runIRacingSync(SyncSource.CRON)

    if (result.success) {
      return NextResponse.json({
        message: 'Synchronization successful',
        eventsCount: result.eventsCount,
        carClassesCount: result.carClassesCount,
        usersCount: result.usersCount,
        teamsCount: result.teamsCount,
      })
    } else {
      return NextResponse.json(
        {
          message: 'Synchronization failed',
          error: result.error,
        },
        { status: 500 }
      )
    }
  } finally {
    await flushTelemetry()
  }
}
