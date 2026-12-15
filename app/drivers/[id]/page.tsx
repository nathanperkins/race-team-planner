import { auth } from '@/lib/auth'
import { getClubName } from '@/lib/config'
import { loadDriverHubData, type DriverHubData } from '@/lib/driver-hub-data'
import {
  parseRegistrationsSearchParams,
  type RegistrationRecordInput,
  type RegistrationsRawSearchParams,
  type ResolvedRegistrationItem,
} from '@/lib/registration-filters'
import { isValidRouteId } from '@/lib/validation'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import RegistrationsClient from '@/app/users/[userId]/registrations/RegistrationsClient'
import styles from '@/app/users/[userId]/registrations/registrations.module.css'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<RegistrationsRawSearchParams & { tab?: string | string[] }>
}

function mapDriverHubTabToLegacyFilter(
  rawSearchParams: RegistrationsRawSearchParams & { tab?: string | string[] }
): RegistrationsRawSearchParams {
  const rawTab = Array.isArray(rawSearchParams.tab) ? rawSearchParams.tab[0] : rawSearchParams.tab
  const normalizedTab = rawTab?.trim().toLowerCase()
  if (normalizedTab === 'scheduled' || normalizedTab === 'upcoming') {
    return { ...rawSearchParams, filter: 'upcoming' }
  }
  if (normalizedTab === 'completed') {
    return { ...rawSearchParams, filter: 'completed' }
  }
  if (
    normalizedTab === 'overview' ||
    normalizedTab === 'recent' ||
    normalizedTab === 'upcoming-recent'
  ) {
    return { ...rawSearchParams, filter: 'recent' }
  }
  return rawSearchParams
}

const LEGACY_RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Temporary Layer 1 bridge mapping `DriverHubData` into `RegistrationsClient` items so
 * `/drivers/[id]` works end-to-end before Layer 2 swaps in the redesigned Driver Hub UI.
 */
function toLegacyRegistrationItems(
  data: DriverHubData,
  view: 'recent' | 'upcoming' | 'completed' | 'all',
  now: Date
): {
  items: ResolvedRegistrationItem<RegistrationRecordInput>[]
  collapsedBackupCount: number
} {
  const recentCutoffMs = now.getTime() - LEGACY_RECENT_WINDOW_MS

  const upcomingItems: ResolvedRegistrationItem<RegistrationRecordInput>[] =
    view === 'completed'
      ? []
      : data.upcomingEntries.map((entry) => ({
          kind: 'registration',
          key: entry.key,
          sortTime: entry.startTime,
          outcome: 'UPCOMING',
          eventId: entry.eventId,
          eventName: entry.eventName,
          trackName: entry.trackName,
          trackConfig: entry.trackConfig,
          carClassName: entry.carClassName,
          carClassOriginalName: entry.carClassOriginalName,
          ...(entry.carClassHoverTitle ? { carClassHoverTitle: entry.carClassHoverTitle } : {}),
          teamDisplayName: entry.team?.name ?? 'Team Unassigned',
          teamFilterValue: entry.team?.name ?? null,
          iRacingResultUrl: null,
          subsessionId: null,
          teamSwapped: false,
          teamResolvedFromUnassigned: false,
          registeredTeamName: entry.team?.name ?? null,
          timeslotSwapped: false,
          registeredStartTime: null,
          collapsedBackupCount: 0,
          collapsedBackupTimes: [],
          withinSyncWindow: false,
          source: null,
          registration: {
            id: entry.registrationId,
            raceId: entry.raceId,
            carClassId: entry.carClassId,
            teamId: entry.team?.id ?? null,
            carClass: {
              id: entry.carClassId,
              name: entry.carClassOriginalName,
              shortName: entry.carClassName,
            },
            team: entry.team
              ? {
                  id: entry.team.id,
                  name: entry.team.name,
                  alias: null,
                }
              : null,
            race: {
              id: entry.raceId,
              eventId: entry.eventId,
              startTime: entry.startTime,
              endTime: entry.endTime,
              teamsAssigned: entry.teamsAssigned,
              event: {
                id: entry.eventId,
                name: entry.eventName,
                track: entry.trackName,
                trackConfig: entry.trackConfig,
                discordTeamsThreadId: entry.discordTeamsThreadId,
                carClasses: entry.availableCarClasses,
                races: entry.availableRaces,
                durationMins: entry.durationMins,
                tempValue: entry.tempValue,
                tempUnits: entry.tempUnits,
                relHumidity: entry.relHumidity,
              },
            },
          },
        }))

  const completedEntries =
    view === 'upcoming'
      ? []
      : view === 'recent'
        ? data.completedEntries.filter((entry) => entry.sortTime.getTime() >= recentCutoffMs)
        : data.completedEntries

  const completedItems: ResolvedRegistrationItem<RegistrationRecordInput>[] = completedEntries.map(
    (entry) => ({
      kind: 'result-only',
      key: entry.key,
      sortTime: entry.sortTime,
      outcome: entry.outcome,
      eventId: entry.eventId,
      eventName: entry.eventName,
      trackName: entry.trackName,
      trackConfig: entry.trackConfig,
      carClassName: entry.carClassName,
      carClassOriginalName: entry.carClassOriginalName,
      ...(entry.carClassHoverTitle ? { carClassHoverTitle: entry.carClassHoverTitle } : {}),
      teamDisplayName: entry.teamDisplayName,
      teamFilterValue: entry.teamFilterValue,
      iRacingResultUrl: entry.iRacingResultUrl,
      subsessionId: entry.subsessionId,
      teamSwapped: entry.teamSwapped,
      teamResolvedFromUnassigned: entry.teamResolvedFromUnassigned,
      registeredTeamName: entry.registeredTeamName,
      timeslotSwapped: entry.timeslotSwapped,
      registeredStartTime: entry.registeredStartTime,
      collapsedBackupCount: entry.collapsedBackupCount,
      collapsedBackupTimes: entry.collapsedBackupTimes,
      withinSyncWindow: entry.withinSyncWindow,
      source: entry.resultSource,
      registration: null,
    })
  )

  const sortOrder = view === 'completed' ? 'desc' : 'asc'
  const items = [...upcomingItems, ...completedItems].sort((a, b) => {
    const diff =
      sortOrder === 'desc'
        ? b.sortTime.getTime() - a.sortTime.getTime()
        : a.sortTime.getTime() - b.sortTime.getTime()
    return diff !== 0 ? diff : a.key.localeCompare(b.key)
  })

  const collapsedBackupCount = completedEntries.reduce(
    (sum, entry) => sum + entry.collapsedBackupCount,
    0
  )

  return { items, collapsedBackupCount }
}

export default async function DriverHubPage({ params, searchParams }: Props) {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const { id } = await params
  if (!isValidRouteId(id)) {
    notFound()
  }

  const now = new Date()
  const discordGuildId = process.env.DISCORD_GUILD_ID
  const requestHeaders = await headers()
  const userAgent = requestHeaders.get('user-agent') ?? ''
  const data = await loadDriverHubData({
    targetUserId: id,
    viewerUserId: session.user.id,
    discordGuildId,
    userAgent,
    now,
  })

  if (!data) {
    notFound()
  }

  const resolvedSearchParams = (await searchParams) || {}
  const initialFilters = parseRegistrationsSearchParams(
    mapDriverHubTabToLegacyFilter(resolvedSearchParams)
  )
  const { items, collapsedBackupCount } = toLegacyRegistrationItems(data, initialFilters.view, now)

  const appBaseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const upcomingRaceWindows = data.upcomingEntries.map((entry) => ({
    raceId: entry.raceId,
    eventId: entry.eventId,
    eventName: entry.eventName,
    track: entry.trackName,
    startTime: entry.startTime,
    endTime: entry.endTime,
  }))

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {data.isOwnProfile ? 'Driver Hub' : `${data.driver.displayName}'s Driver Hub`}
        </h1>
      </header>

      <RegistrationsClient
        userId={data.driver.id}
        userName={data.driver.displayName}
        canEdit={data.canEdit}
        appBaseUrl={appBaseUrl}
        discordGuildId={discordGuildId}
        clubName={getClubName()}
        initialFilters={initialFilters}
        items={items}
        collapsedBackupCount={collapsedBackupCount}
        upcomingRaceWindows={upcomingRaceWindows}
        nowIso={data.nowIso}
      />
    </div>
  )
}
