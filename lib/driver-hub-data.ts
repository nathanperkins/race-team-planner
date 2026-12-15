import prisma from '@/lib/prisma'
import { buildCarClassAliasLookup } from '@/lib/car-class-utils'
import {
  type HallOfFameParticipationInput,
  selectPrimaryRacerStats,
} from '@/lib/hall-of-fame-utils'
import { buildHomePinnedEvents, type HomePinnedEventItem } from '@/lib/home-page-utils'
import { getRollingCutoffDate } from '@/lib/results-timeframe-utils'
import {
  buildDriverHubCompletedEntries,
  buildDriverHubIdentity,
  buildDriverHubUpcomingEntries,
  computeDriverHubKpis,
  type DriverHubCompletedEntry,
  type DriverHubCompletedRegistrationInput,
  type DriverHubIdentity,
  type DriverHubKpiSummary,
  type DriverHubRaceResultParticipationInput,
  type DriverHubUpcomingEntry,
  type DriverHubUpcomingRegistrationInput,
} from '@/lib/driver-hub-utils'

export interface LoadDriverHubDataParams {
  targetUserId: string
  viewerUserId: string
  discordGuildId?: string | null
  userAgent?: string
  now?: Date
}

export interface DriverHubData {
  driver: DriverHubIdentity
  isOwnProfile: boolean
  /**
   * Strictly `true` ONLY when viewing one's own Driver Hub (`viewerUserId === targetUserId`).
   * Teammate views are strictly read-only for all viewers, including club admins.
   */
  canEdit: boolean
  kpis: DriverHubKpiSummary
  pinnedEvents: HomePinnedEventItem[]
  upcomingEntries: DriverHubUpcomingEntry[]
  completedEntries: DriverHubCompletedEntry[]
  backupSlotEntries: DriverHubCompletedEntry[]
  totalCollapsedBackupCount: number
  nowIso: string
}

/**
 * Loads all non-PII Driver Hub data for a target member in a single parallel query batch:
 * - Member identity & synced iRacing license/iRating stats
 * - Career KPI cards (Rolling 1-Year Hall of Fame rank, Career Podiums & Dentistry Awards)
 * - Enriched upcoming registrations (O(1) team-membership checks, readiness warnings, overlaps, crew, strategy/Discord links)
 * - Full completed & spontaneous race history with slim registration selects and full result telemetry
 *
 * Returns `null` when `targetUserId` does not exist.
 */
export async function loadDriverHubData({
  targetUserId,
  viewerUserId,
  discordGuildId,
  userAgent,
  now = new Date(),
}: LoadDriverHubDataParams): Promise<DriverHubData | null> {
  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      name: true,
      image: true,
      iracingName: true,
      iracingCustomerId: true,
      racerStats: {
        select: {
          categoryId: true,
          category: true,
          groupName: true,
          licenseGroup: true,
          safetyRating: true,
          irating: true,
        },
        orderBy: { categoryId: 'asc' },
      },
    },
  })

  if (!targetUser) {
    return null
  }

  const isOwnProfile = viewerUserId === targetUser.id
  const canEdit = isOwnProfile
  const rollingOneYearCutoff = getRollingCutoffDate('1y', now)
  const driverResultWhere =
    targetUser.iracingCustomerId != null
      ? { OR: [{ userId: targetUser.id }, { custId: targetUser.iracingCustomerId }] }
      : { userId: targetUser.id }

  const [
    upcomingRegistrations,
    completedRegistrations,
    rawParticipations,
    rawHofParticipations,
    aliasedCarClasses,
    pinnedEventsRaw,
  ] = await Promise.all([
    prisma.registration.findMany({
      where: {
        userId: targetUser.id,
        race: { endTime: { gt: now } },
      },
      select: {
        id: true,
        raceId: true,
        teamId: true,
        raceTeamId: true,
        carClassId: true,
        resultOutcome: true,
        carClass: {
          select: {
            id: true,
            name: true,
            shortName: true,
            alias: true,
          },
        },
        team: {
          select: {
            id: true,
            name: true,
            alias: true,
            iracingTeamId: true,
            isManualPlaceholder: true,
            _count: {
              select: {
                teamMembers: true,
              },
            },
            ...(targetUser.iracingCustomerId != null
              ? {
                  teamMembers: {
                    where: { custId: targetUser.iracingCustomerId },
                    select: { custId: true },
                    take: 1,
                  },
                }
              : {}),
          },
        },
        raceTeam: {
          select: {
            id: true,
            teamId: true,
            discordThreadId: true,
            iracePlanUrl: true,
            registrations: {
              select: {
                id: true,
                userId: true,
                manualDriverId: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    iracingName: true,
                    image: true,
                  },
                },
                manualDriver: {
                  select: {
                    id: true,
                    name: true,
                    image: true,
                  },
                },
              },
            },
          },
        },
        race: {
          select: {
            id: true,
            eventId: true,
            startTime: true,
            endTime: true,
            teamsAssigned: true,
            resultsSyncStatus: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                licenseGroup: true,
                sportingRuleset: true,
                discordTeamsThreadId: true,
                discordTeamThreads: true,
                durationMins: true,
                tempValue: true,
                tempUnits: true,
                relHumidity: true,
                carClasses: {
                  select: {
                    id: true,
                    name: true,
                    shortName: true,
                    alias: true,
                  },
                },
                races: {
                  select: {
                    id: true,
                    startTime: true,
                  },
                  orderBy: {
                    startTime: 'asc',
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        race: {
          startTime: 'asc',
        },
      },
    }),
    prisma.registration.findMany({
      where: {
        userId: targetUser.id,
        race: { endTime: { lte: now } },
      },
      select: {
        id: true,
        raceId: true,
        teamId: true,
        carClassId: true,
        resultOutcome: true,
        carClass: {
          select: {
            id: true,
            name: true,
            shortName: true,
            alias: true,
          },
        },
        team: {
          select: {
            id: true,
            name: true,
            alias: true,
          },
        },
        race: {
          select: {
            id: true,
            eventId: true,
            startTime: true,
            endTime: true,
            teamsAssigned: true,
            resultsSyncStatus: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
              },
            },
          },
        },
      },
      orderBy: {
        race: {
          startTime: 'desc',
        },
      },
    }),
    prisma.raceResultDriver.findMany({
      where: driverResultWhere,
      select: {
        id: true,
        custId: true,
        userId: true,
        displayName: true,
        lapsComplete: true,
        incidents: true,
        raceResult: {
          select: {
            id: true,
            subsessionId: true,
            raceId: true,
            eventId: true,
            teamId: true,
            eventName: true,
            seriesName: true,
            trackName: true,
            trackConfig: true,
            carClassName: true,
            teamName: true,
            startTime: true,
            raceDurationMins: true,
            finishPosition: true,
            finishPositionInClass: true,
            carsInClass: true,
            carsOverall: true,
            splitCount: true,
            strengthOfField: true,
            lapsComplete: true,
            incidents: true,
            reasonOut: true,
            isDisqualified: true,
            isFinished: true,
            countsForParticipation: true,
            qualificationReason: true,
            source: true,
            team: {
              select: {
                name: true,
                alias: true,
              },
            },
            carClass: {
              select: {
                id: true,
                shortName: true,
                name: true,
                alias: true,
              },
            },
            drivers: {
              select: {
                custId: true,
                userId: true,
                displayName: true,
                lapsComplete: true,
                incidents: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    image: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        raceResult: {
          startTime: 'desc',
        },
      },
    }),
    prisma.raceResultDriver.findMany({
      where: {
        userId: { not: null },
        raceResult: {
          countsForParticipation: true,
          startTime: { gte: rollingOneYearCutoff },
        },
      },
      select: {
        userId: true,
        raceResultId: true,
        raceResult: {
          select: {
            subsessionId: true,
            startTime: true,
          },
        },
      },
    }),
    typeof prisma.carClass?.findMany === 'function'
      ? prisma.carClass.findMany({
          where: { alias: { not: null } },
          select: { name: true, shortName: true, alias: true },
        })
      : Promise.resolve([]),
    isOwnProfile && typeof prisma.event?.findMany === 'function'
      ? prisma.event.findMany({
          where: {
            pinnedAt: { not: null },
            endTime: { gt: now },
          },
          orderBy: [{ startTime: 'asc' }, { pinnedAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            track: true,
            trackConfig: true,
            startTime: true,
            endTime: true,
            pinnedAt: true,
            pinNote: true,
            sportingRuleset: true,
            races: {
              where: {
                endTime: { gt: now },
              },
              orderBy: {
                startTime: 'asc',
              },
              select: {
                id: true,
                startTime: true,
                endTime: true,
                registrations: {
                  select: {
                    id: true,
                    userId: true,
                    manualDriverId: true,
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ])

  const driver = buildDriverHubIdentity(targetUser)
  const primaryStats = selectPrimaryRacerStats(targetUser.racerStats)

  const carClassAliasLookup = buildCarClassAliasLookup(aliasedCarClasses ?? [])

  const hallOfFameParticipations: HallOfFameParticipationInput[] = (rawHofParticipations ?? []).map(
    (row) => ({
      userId: row.userId,
      raceResultId: row.raceResultId,
      subsessionId: row.raceResult.subsessionId,
      startTime: row.raceResult.startTime,
      user: row.userId ? { id: row.userId, name: null, image: null } : null,
    })
  )

  const participations = (rawParticipations ?? []) as DriverHubRaceResultParticipationInput[]
  const typedUpcomingRegs = (upcomingRegistrations ?? []) as DriverHubUpcomingRegistrationInput[]
  const typedCompletedRegs = (completedRegistrations ?? []) as DriverHubCompletedRegistrationInput[]

  const kpis = computeDriverHubKpis({
    targetUserId: targetUser.id,
    isOwnProfile,
    hallOfFameParticipations,
    driverRaceResults: participations.map((p) => ({
      id: p.raceResult.id,
      subsessionId: p.raceResult.subsessionId,
      countsForParticipation: p.raceResult.countsForParticipation,
      isFinished: Boolean(p.raceResult.isFinished),
      isDisqualified: Boolean(p.raceResult.isDisqualified),
      finishPositionInClass: p.raceResult.finishPositionInClass ?? 0,
      incidents: p.raceResult.incidents ?? 0,
      raceDurationMins: p.raceResult.raceDurationMins,
    })),
    now,
  })

  const pinnedEvents = isOwnProfile
    ? buildHomePinnedEvents(pinnedEventsRaw ?? [], {
        viewerUserId: targetUser.id,
        now,
      })
    : []

  const upcomingEntries = buildDriverHubUpcomingEntries(typedUpcomingRegs, {
    targetUserId: targetUser.id,
    driverCustomerId: targetUser.iracingCustomerId,
    driverPrimaryStats: primaryStats,
    discordGuildId,
    userAgent,
    now,
  })

  const {
    entries: completedEntries,
    backupSlotEntries,
    totalCollapsedBackupCount,
  } = buildDriverHubCompletedEntries(typedCompletedRegs, participations, {
    targetUserId: targetUser.id,
    driverCustomerId: targetUser.iracingCustomerId,
    carClassAliasLookup,
    now,
  })

  return {
    driver,
    isOwnProfile,
    canEdit,
    kpis,
    pinnedEvents,
    upcomingEntries,
    completedEntries,
    backupSlotEntries,
    totalCollapsedBackupCount,
    nowIso: now.toISOString(),
  }
}
