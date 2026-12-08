'use client'

import { useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { ChevronDown, ChevronRight } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import { getLicenseColor } from '@/lib/utils'
import { HALL_OF_FAME_PAGE_SIZE, type HallOfFameStanding } from '@/lib/hall-of-fame-utils'
import styles from './hall-of-fame.module.css'

export type SerializedHallOfFameStanding = Omit<HallOfFameStanding, 'lastRaceDate'> & {
  lastRaceDate: string
}

interface Props {
  standings: SerializedHallOfFameStanding[]
  periodLabel: string
  pageSize?: number
}

const DATE_ONLY_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
}

export default function HallOfFameStandings({
  standings,
  periodLabel,
  pageSize = HALL_OF_FAME_PAGE_SIZE,
}: Props) {
  const safePageSize = pageSize > 0 ? pageSize : HALL_OF_FAME_PAGE_SIZE
  const [visibleCount, setVisibleCount] = useState(safePageSize)

  const visibleStandings = standings.slice(0, visibleCount)
  const remainingCount = Math.max(0, standings.length - visibleStandings.length)

  return (
    <section className={styles.standingsCard} aria-label="Driver standings">
      <div className={styles.standingsHeader}>
        <div className={styles.standingsHeaderLeft}>
          <span className={styles.posHeaderCol}>POS</span>
          <span>Driver Standings ({periodLabel})</span>
        </div>
        <div className={styles.standingsHeaderRight}>
          <span className={styles.racesHeaderCol}>RACES</span>
        </div>
      </div>

      <ol className={styles.standingsList}>
        {visibleStandings.map((entry, idx) => {
          const isLeader = entry.rank === 1
          const prevEntry = idx > 0 ? visibleStandings[idx - 1] : null
          const isTieContinuation = Boolean(
            entry.isTied && prevEntry && prevEntry.rank === entry.rank
          )
          const stats = entry.primaryStats
          const licenseColor = stats ? getLicenseColor(stats.groupName) : null
          const licenseLetter = stats?.groupName.replace('Class ', '').substring(0, 1)
          const avatarBorderStyle = licenseColor ? { borderColor: licenseColor } : undefined
          const positionDescription = entry.isTied ? `Tied for P${entry.rank}` : `P${entry.rank}`
          const tileTierClass =
            entry.rank === 1
              ? styles.positionTileP1
              : entry.rank === 2
                ? styles.positionTileP2
                : entry.rank === 3
                  ? styles.positionTileP3
                  : ''

          return (
            <li
              key={entry.userId}
              className={`${styles.standingsItem} ${isTieContinuation ? styles.standingsItemTieContinuation : ''}`}
            >
              <Link
                href={`/users/${entry.userId}/registrations?filter=completed`}
                className={`${styles.standingsRow} ${isLeader ? styles.standingsRowLeader : ''}`}
              >
                <span
                  className={`${styles.positionTile} ${styles.towerPositionTile} ${tileTierClass}`}
                  title={positionDescription}
                  aria-label={positionDescription}
                >
                  {entry.rankLabel}
                </span>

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
                  <span className={styles.pointsPill}>
                    {entry.points}
                    <span className={styles.pointsPillUnit}>
                      {entry.points === 1 ? 'race' : 'races'}
                    </span>
                  </span>
                  <ChevronRight size={16} className={styles.rowChevron} aria-hidden="true" />
                </div>
              </Link>
            </li>
          )
        })}
      </ol>

      {remainingCount > 0 && (
        <div className={styles.standingsFooter}>
          <span className={styles.standingsCount}>
            Showing {visibleStandings.length} of {standings.length} drivers
          </span>
          <button
            type="button"
            className={styles.showMoreButton}
            onClick={() => setVisibleCount((count) => count + safePageSize)}
          >
            <span>Show more</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  )
}
