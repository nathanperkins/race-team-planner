import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { ChevronRight, Medal } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import { getLicenseColor } from '@/lib/utils'
import {
  computeHallOfFameStandings,
  resolveHallOfFameFilter,
  type HallOfFameParticipationInput,
} from '@/lib/hall-of-fame-utils'
import HallOfFameFilters from './HallOfFameFilters'
import styles from './hall-of-fame.module.css'

interface Props {
  searchParams?: Promise<{
    timeframe?: string | string[]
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
  if (!session) redirect('/login')

  const rawSearchParams = (await searchParams) || {}

  // Fetch registered-user participations with explicit non-PII fields only.
  // Deliberately does NOT filter by lap count, finish position, DNF, or DQ.
  const driverRows = await prisma.raceResultDriver.findMany({
    where: {
      userId: { not: null },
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
  const topThree = standings.slice(0, 3)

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
              Participation leaderboard — 1 point for every tracked team race registered in iRacing.
            </p>
          </div>

          <HallOfFameFilters
            timeframe={filter.timeframe}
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
              {filter.timeframe === 'all'
                ? 'No race participations recorded yet'
                : `No participations recorded for ${filter.periodLabel}`}
            </h2>
            <p className={styles.emptyDescription}>
              Points are awarded automatically after tracked team races finish in iRacing — 1 point
              per race subsession for every registered teammate on the entry.
            </p>
            <Link
              href={filter.timeframe === 'all' ? '/events' : '/hall-of-fame'}
              className={styles.emptyAction}
            >
              {filter.timeframe === 'all' ? 'Browse Upcoming Events' : 'View All-Time Standings'}
            </Link>
          </section>
        ) : (
          <>
            <section className={styles.spotlightGrid} aria-label="Top participation leaders">
              {topThree.map((entry) => {
                const licenseColor = entry.primaryStats
                  ? getLicenseColor(entry.primaryStats.groupName)
                  : null
                const stripeColor = licenseColor ?? '#475569'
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
                    className={`${styles.spotlightCard} ${cardTierClass}`}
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
                          <span
                            className={styles.licenseStripe}
                            style={{ backgroundColor: stripeColor }}
                            aria-hidden="true"
                          />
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
                          <div className={styles.spotlightName}>{entry.displayName}</div>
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

            <section className={styles.standingsCard} aria-label="Driver standings">
              <div className={styles.standingsHeader}>
                <div className={styles.standingsHeaderLeft}>
                  <span className={styles.posHeaderCol}>POS</span>
                  <span>Driver Standings ({filter.periodLabel})</span>
                </div>
                <div className={styles.standingsHeaderRight}>
                  <span className={styles.gapHeaderCol}>GAP</span>
                  <span className={styles.racesHeaderCol}>RACES</span>
                </div>
              </div>

              <ol className={styles.standingsList}>
                {standings.map((entry, idx) => {
                  const isLeader = entry.rank === 1
                  const prevEntry = idx > 0 ? standings[idx - 1] : null
                  const isTieContinuation = Boolean(
                    entry.isTied && prevEntry && prevEntry.rank === entry.rank
                  )
                  const stats = entry.primaryStats
                  const licenseColor = stats ? getLicenseColor(stats.groupName) : null
                  const stripeColor = licenseColor ?? '#475569'
                  const licenseLetter = stats?.groupName.replace('Class ', '').substring(0, 1)
                  const avatarBorderStyle = licenseColor ? { borderColor: licenseColor } : undefined
                  const positionDescription = entry.isTied
                    ? `Tied for P${entry.rank}`
                    : `P${entry.rank}`
                  const tileTierClass =
                    entry.rank === 1
                      ? styles.positionTileP1
                      : entry.rank === 2
                        ? styles.positionTileP2
                        : entry.rank === 3
                          ? styles.positionTileP3
                          : ''
                  const gapLabel = isLeader
                    ? entry.isTied
                      ? 'TIED'
                      : 'LEADER'
                    : `-${entry.gapToLeader}`
                  const gapTitle = isLeader
                    ? entry.isTied
                      ? 'Tied for the participation lead'
                      : 'Participation leader'
                    : `${entry.gapToLeader} ${entry.gapToLeader === 1 ? 'race' : 'races'} behind leader`

                  return (
                    <li
                      key={entry.userId}
                      className={`${styles.standingsItem} ${isTieContinuation ? styles.standingsItemTieContinuation : ''}`}
                    >
                      <Link
                        href={`/users/${entry.userId}/registrations?filter=completed`}
                        className={`${styles.standingsRow} ${isLeader ? styles.standingsRowLeader : ''}`}
                      >
                        <div className={styles.towerPosCluster}>
                          <span
                            className={`${styles.positionTile} ${styles.towerPositionTile} ${tileTierClass}`}
                            title={positionDescription}
                            aria-label={positionDescription}
                          >
                            {entry.rankLabel}
                          </span>
                          <span
                            className={styles.licenseStripe}
                            style={{ backgroundColor: stripeColor }}
                            aria-hidden="true"
                          />
                        </div>

                        {entry.image ? (
                          <Image
                            src={entry.image}
                            alt={entry.displayName}
                            width={36}
                            height={36}
                            className={`${styles.avatarImage} ${styles.avatarMedium}`}
                            style={avatarBorderStyle}
                          />
                        ) : (
                          <span
                            className={`${styles.avatarFallback} ${styles.avatarMedium}`}
                            style={avatarBorderStyle}
                            aria-hidden="true"
                          >
                            {entry.initials}
                          </span>
                        )}

                        <div className={styles.rowIdentity}>
                          <div className={styles.rowNameLine}>
                            <span className={styles.rowName}>{entry.displayName}</span>
                            {stats && licenseColor && (
                              <span
                                className={styles.licenseBadge}
                                style={{
                                  borderColor: licenseColor,
                                  color: licenseColor === '#3b82f6' ? '#93c5fd' : licenseColor,
                                  backgroundColor: `${licenseColor}26`,
                                }}
                              >
                                {licenseLetter} {stats.safetyRating.toFixed(2)} · {stats.irating}
                              </span>
                            )}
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

                        <div className={styles.rowRight}>
                          <span
                            className={`${styles.gapCell} ${isLeader ? styles.gapCellLeader : ''}`}
                            title={gapTitle}
                          >
                            {gapLabel}
                          </span>
                          <span className={styles.pointsPill}>
                            {entry.points}
                            <span className={styles.pointsPillUnit}>
                              {entry.points === 1 ? 'race' : 'races'}
                            </span>
                          </span>
                          <ChevronRight
                            size={16}
                            className={styles.rowChevron}
                            aria-hidden="true"
                          />
                        </div>
                      </Link>
                    </li>
                  )
                })}
              </ol>
            </section>
          </>
        )}

        <p className={styles.footnote}>
          Showing registered Race Team Planner members. Teammates who raced before joining are
          automatically credited once they save their iRacing Customer ID.
        </p>
      </div>
    </div>
  )
}
