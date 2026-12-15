import { auth } from '@/lib/auth'
import { getClubName } from '@/lib/config'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { Medal } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import { getLicenseColor } from '@/lib/utils'
import {
  buildResultsTimeframeHref,
  computeHallOfFameStandings,
  resolveHallOfFameFilter,
  type HallOfFameParticipationInput,
} from '@/lib/hall-of-fame-utils'
import ResultsTimeframeFilters from '@/components/ResultsTimeframeFilters'
import HallOfFameStandings, { type SerializedHallOfFameStanding } from './HallOfFameStandings'
import styles from './hall-of-fame.module.css'

interface Props {
  searchParams?: Promise<{
    timeframe?: string | string[]
    rolling?: string | string[]
    year?: string | string[]
    season?: string | string[]
  }>
}

const DATE_ONLY_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
}

export default async function HallOfFamePage({ searchParams }: Props) {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const clubName = getClubName()
  const clubDriversLabel = clubName ? `${clubName} drivers` : 'club drivers'
  const clubTeamPhrase = clubName ? `a tracked ${clubName} team` : 'a club team'
  const spontaneousRacePhrase = clubName
    ? `spontaneous ${clubName} team races`
    : 'spontaneous team races'

  const rawSearchParams = (await searchParams) || {}

  // Fetch registered-user participations with explicit non-PII fields only.
  // Deliberately does NOT filter by lap count, finish position, DNF, or DQ.
  const driverRows = await prisma.raceResultDriver.findMany({
    where: {
      userId: { not: null },
      raceResult: {
        countsForParticipation: true,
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
      user: {
        select: {
          id: true,
          name: true,
          image: true,
          iracingName: true,
          racerStats: {
            select: {
              categoryId: true,
              groupName: true,
              licenseGroup: true,
              safetyRating: true,
              irating: true,
            },
          },
        },
      },
    },
  })

  const participations: HallOfFameParticipationInput[] = driverRows.map((row) => ({
    userId: row.userId,
    raceResultId: row.raceResultId,
    subsessionId: row.raceResult.subsessionId,
    startTime: row.raceResult.startTime,
    user: row.user,
  }))

  const filter = resolveHallOfFameFilter(participations, rawSearchParams)
  const standings = computeHallOfFameStandings(participations, filter)
  const serializedStandings: SerializedHallOfFameStanding[] = standings.map((entry) => ({
    ...entry,
    lastRaceDate: entry.lastRaceDate.toISOString(),
  }))
  const standingsResetKey = `${filter.timeframe}:${filter.selectedRollingWindow}:${filter.selectedYear ?? ''}:${filter.selectedSeason?.key ?? ''}`
  const currentUserId = session.user.id
  const topThree = standings.slice(0, 3)
  const hasAnyParticipations = filter.availableYears.length > 0
  const isPeriodEmpty = hasAnyParticipations && filter.timeframe !== 'all'

  return (
    <div className={styles.container}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <div className={styles.titleRow}>
              <Medal size={28} className={styles.titleIcon} aria-hidden="true" />
              <h1 className={styles.title}>Hall of Fame</h1>
            </div>
            <p className={styles.subtitle}>
              Participation leaderboard — 1 point per eligible team race synced from iRacing (see
              footnote for details).
            </p>
          </div>

          <ResultsTimeframeFilters
            basePath="/hall-of-fame"
            timeframe={filter.timeframe}
            selectedRollingWindow={filter.selectedRollingWindow}
            selectedYear={filter.selectedYear}
            selectedSeasonKey={filter.selectedSeason?.key ?? null}
            availableYears={filter.availableYears}
            availableSeasons={filter.availableSeasons}
          />
        </header>

        {standings.length === 0 ? (
          <section className={styles.emptyCard} aria-label="No participations recorded">
            <div className={styles.emptyIconWrap}>
              <Medal size={24} aria-hidden="true" />
            </div>
            <h2 className={styles.emptyTitle}>
              {isPeriodEmpty
                ? `No participations recorded for ${filter.periodLabel}`
                : 'No race participations recorded yet'}
            </h2>
            <p className={styles.emptyDescription}>
              Points come from eligible race results synced automatically from iRacing or imported
              by admins — awarding 1 point per subsession to each member listed on an eligible team
              entry (a team race with at least 2 {clubDriversLabel}). Solo races and entries with
              fewer than 2 {clubDriversLabel} do not count.
            </p>
            <Link
              href={
                isPeriodEmpty
                  ? buildResultsTimeframeHref('/hall-of-fame', { timeframe: 'all' })
                  : '/events'
              }
              className={styles.emptyAction}
            >
              {isPeriodEmpty ? 'View All-Time Standings' : 'Browse Upcoming Events'}
            </Link>
          </section>
        ) : (
          <>
            <section className={styles.spotlightGrid} aria-label="Top participation leaders">
              {topThree.map((entry) => {
                const isCurrentUser = entry.userId === currentUserId
                const licenseColor = entry.primaryStats
                  ? getLicenseColor(entry.primaryStats.groupName)
                  : null
                const avatarBorderStyle = licenseColor ? { borderColor: licenseColor } : undefined
                const positionDescription = entry.isTied
                  ? `Tied for P${entry.rank}`
                  : `P${entry.rank}`
                const cardTierClass =
                  entry.rank === 1
                    ? styles.spotlightLeader
                    : entry.rank === 2
                      ? styles.spotlightSecond
                      : entry.rank === 3
                        ? styles.spotlightThird
                        : ''
                const tileTierClass =
                  entry.rank === 1
                    ? styles.positionTileP1
                    : entry.rank === 2
                      ? styles.positionTileP2
                      : entry.rank === 3
                        ? styles.positionTileP3
                        : ''

                return (
                  <Link
                    key={entry.userId}
                    href={`/users/${entry.userId}/registrations?filter=completed`}
                    className={`${styles.spotlightCard} ${cardTierClass} ${isCurrentUser ? styles.spotlightCardCurrentUser : ''}`}
                  >
                    <div>
                      <div className={styles.spotlightTopRow}>
                        <div className={styles.spotlightPositionGroup}>
                          <span
                            className={`${styles.positionTile} ${styles.spotlightTile} ${tileTierClass}`}
                            title={positionDescription}
                            aria-label={positionDescription}
                          >
                            {entry.spotlightBadge}
                          </span>
                          {entry.isTied && <span className={styles.tiedChip}>TIED</span>}
                        </div>
                        <span className={styles.periodTag}>{filter.periodLabel}</span>
                      </div>

                      <div className={styles.spotlightIdentity}>
                        {entry.image ? (
                          <Image
                            src={entry.image}
                            alt={entry.displayName}
                            width={44}
                            height={44}
                            className={`${styles.avatarImage} ${styles.avatarLarge}`}
                            style={avatarBorderStyle}
                          />
                        ) : (
                          <span
                            className={`${styles.avatarFallback} ${styles.avatarLarge}`}
                            style={avatarBorderStyle}
                            aria-hidden="true"
                          >
                            {entry.initials}
                          </span>
                        )}
                        <div className={styles.identityMeta}>
                          <div className={styles.spotlightNameRow}>
                            <span className={styles.spotlightName}>{entry.displayName}</span>
                            {isCurrentUser && <span className={styles.youChip}>You</span>}
                          </div>
                          <div className={styles.lastRaced}>
                            Last raced{' '}
                            <FormattedDate
                              date={entry.lastRaceDate}
                              format={DATE_ONLY_FORMAT}
                              hideTimezone
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className={styles.spotlightFooter}>
                      <span className={styles.spotlightMetricLabel}>Participation</span>
                      <span className={styles.spotlightMetricValue}>
                        {entry.points}
                        <span className={styles.spotlightMetricUnit}>
                          {entry.points === 1 ? 'pt' : 'pts'}
                        </span>
                      </span>
                    </div>
                  </Link>
                )
              })}
            </section>

            <HallOfFameStandings
              key={standingsResetKey}
              standings={serializedStandings}
              periodLabel={filter.periodLabel}
              currentUserId={currentUserId}
            />
          </>
        )}

        <p className={styles.footnote}>
          Based on eligible race results synced automatically from iRacing or imported by admins for
          Race Team Planner members. An eligible team race is any team race on {clubTeamPhrase} (or
          registered planner event) with at least 2 {clubDriversLabel} listed in the iRacing result
          — including {spontaneousRacePhrase} without a planner signup, regardless of finish
          position, laps completed, or DNF. Solo races and entries with fewer than 2{' '}
          {clubDriversLabel} do not count. Teammates who raced before joining are retroactively
          credited once they save their iRacing Customer ID.
        </p>
      </div>
    </div>
  )
}
