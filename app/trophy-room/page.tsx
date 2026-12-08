import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import type { ResultsTimeframeRawSearchParams } from '@/lib/results-timeframe-utils'
import { DEFAULT_TIMEZONE, TIMEZONE_COOKIE_NAME, parseTimeZoneCookie } from '@/lib/timezone-utils'
import TrophyRoomClient, { type SerializedTrophyRaceResult } from './TrophyRoomClient'

export const metadata: Metadata = {
  title: 'Trophy Room',
  description: 'Celebrating our team podium finishes together, newest first.',
}

interface Props {
  searchParams?: Promise<ResultsTimeframeRawSearchParams>
}

export default async function TrophyRoomPage({ searchParams }: Props) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    redirect(guard.status === 401 ? '/login' : '/events')
  }

  const resolvedSearchParams = (await searchParams) || {}
  const timeframeParams: ResultsTimeframeRawSearchParams = {
    timeframe: resolvedSearchParams.timeframe,
    rolling: resolvedSearchParams.rolling,
    year: resolvedSearchParams.year,
    season: resolvedSearchParams.season,
  }
  const serverNowIso = new Date().toISOString()

  const cookieStore = await cookies()
  const viewerTimeZone =
    parseTimeZoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value) ?? DEFAULT_TIMEZONE

  const results = await prisma.raceResult.findMany({
    where: {
      countsForParticipation: true,
      isDisqualified: false,
      isFinished: true,
      OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
    },
    select: {
      id: true,
      subsessionId: true,
      eventName: true,
      trackName: true,
      trackConfig: true,
      carClassName: true,
      startTime: true,
      raceDurationMins: true,
      finishPositionInClass: true,
      carsInClass: true,
      strengthOfField: true,
      incidents: true,
      isFinished: true,
      isDisqualified: true,
      drivers: {
        select: {
          custId: true,
          displayName: true,
          user: {
            select: {
              name: true,
            },
          },
        },
      },
    },
    orderBy: [{ startTime: 'desc' }, { subsessionId: 'desc' }, { id: 'asc' }],
  })

  const serializedResults: SerializedTrophyRaceResult[] = results.map((result) => ({
    ...result,
    startTime: result.startTime.toISOString(),
  }))

  return (
    <TrophyRoomClient
      results={serializedResults}
      viewerTimeZone={viewerTimeZone}
      rawSearchParams={timeframeParams}
      serverNowIso={serverNowIso}
    />
  )
}
