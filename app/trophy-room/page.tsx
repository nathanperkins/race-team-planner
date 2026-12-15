import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { buildCarClassAliasLookup, resolveRaceResultCarClass } from '@/lib/car-class-utils'
import { getClubName } from '@/lib/config'
import { UserRole } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import type { TrophyRoomRawSearchParams } from '@/lib/trophy-room-filters'
import { DEFAULT_TIMEZONE, TIMEZONE_COOKIE_NAME, parseTimeZoneCookie } from '@/lib/timezone-utils'
import {
  getDentistryAward,
  getPodiumTier,
  sanitizeAvatarUrl,
  sanitizeEventId,
} from '@/lib/trophy-utils'
import TrophyRoomClient, { type SerializedTrophyRaceResult } from './TrophyRoomClient'

export const metadata: Metadata = {
  title: 'Trophy Room',
  description:
    'Celebrating our team podium finishes and clean-driving Dentistry Awards together, newest first.',
}

interface Props {
  searchParams?: Promise<TrophyRoomRawSearchParams>
}

export default async function TrophyRoomPage({ searchParams }: Props) {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const userId = session.user.id
  const isAdmin = session.user.role === UserRole.ADMIN

  const resolvedSearchParams = (await searchParams) || {}
  const filterParams: TrophyRoomRawSearchParams = {
    timeframe: resolvedSearchParams.timeframe,
    rolling: resolvedSearchParams.rolling,
    year: resolvedSearchParams.year,
    season: resolvedSearchParams.season,
    mine: resolvedSearchParams.mine,
    type: resolvedSearchParams.type,
    tier: resolvedSearchParams.tier,
    class: resolvedSearchParams.class,
    q: resolvedSearchParams.q,
    view: resolvedSearchParams.view,
    icon: resolvedSearchParams.icon,
    border: resolvedSearchParams.border,
    surface: resolvedSearchParams.surface,
    specials: resolvedSearchParams.specials,
    size: resolvedSearchParams.size,
    dual: resolvedSearchParams.dual,
    shelf: resolvedSearchParams.shelf,
    plaques: resolvedSearchParams.plaques,
    jitter: resolvedSearchParams.jitter,
    labels: resolvedSearchParams.labels,
    trophy: resolvedSearchParams.trophy,
    sample: isAdmin ? resolvedSearchParams.sample : undefined,
  }
  const serverNowIso = new Date().toISOString()

  const cookieStore = await cookies()
  const viewerTimeZone =
    parseTimeZoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value) ?? DEFAULT_TIMEZONE

  const [currentUser, results, aliasedCarClasses] = await Promise.all([
    prisma.user?.findUnique
      ? prisma.user.findUnique({
          where: { id: userId },
          select: { iracingCustomerId: true },
        })
      : Promise.resolve(null),
    prisma.raceResult.findMany({
      where: {
        countsForParticipation: true,
        isDisqualified: false,
        isFinished: true,
        OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
      },
      select: {
        id: true,
        subsessionId: true,
        eventId: true,
        eventName: true,
        seriesName: true,
        teamName: true,
        trackName: true,
        trackConfig: true,
        carClassName: true,
        carClass: {
          select: {
            id: true,
            name: true,
            shortName: true,
            alias: true,
          },
        },
        startTime: true,
        raceDurationMins: true,
        lapsComplete: true,
        finishPositionInClass: true,
        carsInClass: true,
        carsOverall: true,
        splitCount: true,
        strengthOfField: true,
        incidents: true,
        isFinished: true,
        isDisqualified: true,
        drivers: {
          select: {
            custId: true,
            userId: true,
            displayName: true,
            user: {
              select: {
                name: true,
                image: true,
              },
            },
          },
        },
      },
      orderBy: [{ startTime: 'desc' }, { subsessionId: 'desc' }, { id: 'asc' }],
    }),
    typeof prisma.carClass?.findMany === 'function'
      ? prisma.carClass.findMany({
          where: { alias: { not: null } },
          select: { name: true, shortName: true, alias: true },
        })
      : Promise.resolve([]),
  ])

  const viewerCustomerId =
    currentUser !== null && currentUser !== undefined
      ? currentUser.iracingCustomerId
      : (session.user.iracingCustomerId ?? null)

  const carClassAliasLookup = buildCarClassAliasLookup(aliasedCarClasses ?? [])

  // Exclude non-trophy races and pass sanitized driver userId so authenticated teammates
  // can link to registered drivers' completed races pages from the Inspect modal
  // (matching Hall of Fame and Team Roster).
  const serializedResults: SerializedTrophyRaceResult[] = results
    .filter((result) => Boolean(getPodiumTier(result) || getDentistryAward(result)))
    .map((result) => {
      const { carClass, ...restResult } = result
      const resolvedClass = resolveRaceResultCarClass(
        { carClass, carClassName: result.carClassName },
        carClassAliasLookup
      )
      return {
        ...restResult,
        carClassName: resolvedClass.displayName,
        carClassOriginalName: resolvedClass.originalName,
        ...(resolvedClass.hoverTitle ? { carClassHoverTitle: resolvedClass.hoverTitle } : {}),
        eventId: sanitizeEventId(result.eventId),
        viewerDrove: result.drivers.some(
          (driver) =>
            driver.userId === userId ||
            (viewerCustomerId !== null && driver.custId === viewerCustomerId)
        ),
        drivers: result.drivers.map((driver) => {
          const safeDriverUserId = sanitizeEventId(driver.userId)
          return {
            custId: driver.custId,
            displayName: driver.displayName,
            user:
              driver.user || safeDriverUserId
                ? {
                    id: safeDriverUserId ?? undefined,
                    name: driver.user?.name ?? null,
                    image: sanitizeAvatarUrl(driver.user?.image),
                  }
                : null,
          }
        }),
        startTime: result.startTime.toISOString(),
      }
    })

  return (
    <TrophyRoomClient
      results={serializedResults}
      viewerTimeZone={viewerTimeZone}
      viewerCustomerId={viewerCustomerId}
      isAdmin={isAdmin}
      clubName={getClubName()}
      rawSearchParams={filterParams}
      serverNowIso={serverNowIso}
    />
  )
}
