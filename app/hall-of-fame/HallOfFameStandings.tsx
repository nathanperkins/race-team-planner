'use client'

import { useRef, useState } from 'react'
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
  currentUserId: string
  pageSize?: number
}

const DATE_ONLY_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
}

function getTileTierClass(rank: number): string {
  if (rank === 1) return styles.positionTileP1
  if (rank === 2) return styles.positionTileP2
  if (rank === 3) return styles.positionTileP3
  return ''
}

export default function HallOfFameStandings({
  standings,
  periodLabel,
  currentUserId,
  pageSize = HALL_OF_FAME_PAGE_SIZE,
}: Props) {
  const safePageSize = pageSize > 0 ? pageSize : HALL_OF_FAME_PAGE_SIZE
  const [visibleCount, setVisibleCount] = useState(safePageSize)
  const currentUserRowRef = useRef<HTMLLIElement | null>(null)

  const visibleStandings = standings.slice(0, visibleCount)
  const remainingCount = Math.max(0, standings.length - visibleStandings.length)

  const currentUserIndex = standings.findIndex((entry) => entry.userId === currentUserId)
  const currentUserEntry = currentUserIndex >= 0 ? standings[currentUserIndex] : null
  const isCurrentUserHidden =
    currentUserEntry !== null && currentUserIndex >= visibleStandings.length

  const handleRevealCurrentUser = () => {
    if (currentUserIndex < 0) return
    const nextCount = Math.ceil((currentUserIndex + 1) / safePageSize) * safePageSize
    setVisibleCount(nextCount)
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        currentUserRowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      })
    }
  }

  return (
    <>
      <section className={styles.yourStandingCard} aria-label="Your standing">
        {currentUserEntry ? (
          <>
            <div className={styles.yourStandingLeft}>
              <span
                className={`${styles.positionTile} ${styles.towerPositionTile} ${getTileTierClass(currentUserEntry.rank)}`}
                title={
                  currentUserEntry.isTied
                    ? `Tied for P${currentUserEntry.rank}`
                    : `P${currentUserEntry.rank}`
                }
                aria-label={
                  currentUserEntry.isTied
                    ? `Tied for P${currentUserEntry.rank}`
                    : `P${currentUserEntry.rank}`
                }
              >
                {currentUserEntry.rankLabel}
              </span>
              <div className={styles.yourStandingMeta}>
                <div className={styles.yourStandingTitle}>Your standing</div>
                <div className={styles.yourStandingSummary}>
                  {currentUserEntry.isTied
                    ? `Tied for P${currentUserEntry.rank}`
                    : `P${currentUserEntry.rank}`}{' '}
                  · {currentUserEntry.points} {currentUserEntry.points === 1 ? 'race' : 'races'}
                </div>
              </div>
            </div>
            <div className={styles.yourStandingActions}>
              {isCurrentUserHidden && (
                <button
                  type="button"
                  className={styles.revealSelfButton}
                  onClick={handleRevealCurrentUser}
                >
                  Show in list
                </button>
              )}
              <Link
                href={`/users/${currentUserEntry.userId}/registrations?filter=completed`}
                className={styles.yourStandingLink}
              >
                <span>My races</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className={styles.yourStandingLeft}>
              <span
                className={`${styles.positionTile} ${styles.towerPositionTile} ${styles.unrankedTile}`}
                aria-hidden="true"
              >
                —
              </span>
              <div className={styles.yourStandingMeta}>
                <div className={styles.yourStandingTitle}>Your standing</div>
                <div className={styles.yourStandingSummary}>
                  Not yet ranked in {periodLabel} · 0 eligible team races
                </div>
              </div>
            </div>
            <div className={styles.yourStandingActions}>
              <Link href="/events" className={styles.yourStandingLink}>
                <span>Browse events</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </>
        )}
      </section>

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
            const isCurrentUser = entry.userId === currentUserId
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
            const tileTierClass = getTileTierClass(entry.rank)

            return (
              <li
                key={entry.userId}
                ref={isCurrentUser ? currentUserRowRef : undefined}
                className={`${styles.standingsItem} ${isTieContinuation ? styles.standingsItemTieContinuation : ''}`}
              >
                <Link
                  href={`/users/${entry.userId}/registrations?filter=completed`}
                  className={`${styles.standingsRow} ${isLeader ? styles.standingsRowLeader : ''} ${isCurrentUser ? styles.standingsRowCurrentUser : ''}`}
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
                      {isCurrentUser && <span className={styles.youChip}>You</span>}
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
    </>
  )
}
