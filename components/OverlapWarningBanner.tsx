'use client'

import { AlertTriangle, Clock } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { formatOverlapTimeRange, type OverlappingRaceInfo } from '@/lib/registration-utils'
import { getSeriesNameOnly } from '@/lib/utils'
import styles from './OverlapWarningBanner.module.css'

interface OverlapWarningBannerProps {
  overlappingRaces: OverlappingRaceInfo[]
  variant?: 'pre-register' | 'registered'
  className?: string
}

export default function OverlapWarningBanner({
  overlappingRaces,
  variant = 'pre-register',
  className,
}: OverlapWarningBannerProps) {
  const { timeZone } = useTimeZone()

  if (overlappingRaces.length === 0) {
    return null
  }

  const count = overlappingRaces.length
  const heading =
    variant === 'registered'
      ? count === 1
        ? 'Schedule Overlap — Also registered for an overlapping race'
        : `Schedule Overlap — Also registered for ${count} overlapping races`
      : count === 1
        ? 'Schedule Overlap Warning — Overlaps with an existing registration'
        : `Schedule Overlap Warning — Overlaps with ${count} existing registrations`

  return (
    <div
      className={[styles.banner, className ?? ''].filter(Boolean).join(' ')}
      role="status"
      aria-label="Schedule overlap warning"
    >
      <div className={styles.header}>
        <AlertTriangle size={16} className={styles.icon} aria-hidden="true" />
        <span className={styles.title}>{heading}</span>
      </div>
      <ul className={styles.list}>
        {overlappingRaces.map((overlap) => (
          <li key={overlap.raceId} className={styles.item}>
            <span className={styles.eventName}>{getSeriesNameOnly(overlap.eventName)}</span>
            <span className={styles.timeRange} suppressHydrationWarning>
              <Clock size={12} className={styles.clockIcon} aria-hidden="true" />
              {formatOverlapTimeRange(overlap.startTime, overlap.endTime, timeZone)}
            </span>
          </li>
        ))}
      </ul>
      {variant === 'pre-register' && (
        <p className={styles.hint}>You can still register if this overlap is intentional.</p>
      )}
    </div>
  )
}
