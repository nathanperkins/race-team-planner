'use client'

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { useState } from 'react'
import { sanitizeAvatarUrl, sanitizeEventId, type TrophyDriverDisplay } from '@/lib/trophy-utils'
import styles from './shared.module.css'

const DRIVER_AVATAR_PALETTE = [
  '#2563eb', // blue
  '#4f46e5', // indigo
  '#7c3aed', // violet
  '#0d9488', // teal
  '#059669', // emerald
  '#d97706', // amber
  '#e11d48', // rose
  '#0891b2', // cyan
  '#0284c7', // sky
  '#9333ea', // purple
] as const

const FALLBACK_CLASS_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#f97316',
  '#ef4444',
] as const

export function formatRaceDate(date: Date, timeZone: string): string {
  if (!Number.isFinite(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(date)
}

export function getDriverInitials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) {
    return '?'
  }

  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
  }

  return trimmed.slice(0, 2).toUpperCase()
}

export function getDriverColor(custId: number): string {
  const normalized = Number.isFinite(custId) ? Math.abs(Math.trunc(custId)) : 0
  return DRIVER_AVATAR_PALETTE[normalized % DRIVER_AVATAR_PALETTE.length]
}

export function getCarClassAccent(carClassName: string): string {
  const normalized = carClassName.trim().toLowerCase()
  if (!normalized) {
    return '#64748b'
  }

  if (/\b(gtp|hypercar|lmdh|lmh)\b/.test(normalized)) return '#ef4444'
  if (/\b(lmp2|p2)\b/.test(normalized)) return '#3b82f6'
  if (/\b(lmp3|p3)\b/.test(normalized)) return '#8b5cf6'
  if (/\b(gt3|gtd)\b/.test(normalized)) return '#f59e0b'
  if (/\b(gte|gtlm)\b/.test(normalized)) return '#10b981'
  if (/\b(gt4)\b/.test(normalized)) return '#06b6d4'
  if (/\b(tcr|touring)\b/.test(normalized)) return '#ec4899'
  if (/\b(cup|porsche\s*cup|pcup)\b/.test(normalized)) return '#f97316'

  let hash = 0
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0
  }
  return FALLBACK_CLASS_PALETTE[hash % FALLBACK_CLASS_PALETTE.length]
}

export function isSafeAvatarUrl(url: string | null | undefined): url is string {
  return Boolean(sanitizeAvatarUrl(url))
}

function DriverAvatar({ driver }: { driver: TrophyDriverDisplay }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const safeSrc = sanitizeAvatarUrl(driver.image)
  const showImage = Boolean(safeSrc && failedSrc !== safeSrc)

  return (
    <span
      className={styles.avatarWrap}
      style={showImage ? undefined : { backgroundColor: getDriverColor(driver.custId) }}
      aria-hidden="true"
    >
      {showImage && safeSrc ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={safeSrc}
          alt=""
          referrerPolicy="no-referrer"
          className={styles.avatarImg}
          onError={() => setFailedSrc(safeSrc)}
        />
      ) : (
        getDriverInitials(driver.name)
      )}
    </span>
  )
}

export interface DriverAvatarChipsProps {
  drivers: readonly TrophyDriverDisplay[]
  viewerCustomerId?: number | null
  size?: 'sm' | 'md' | 'lg'
  maxVisible?: number
  linkToProfile?: boolean
  className?: string
}

/**
 * Celebratory equal-billing driver chips with real Discord avatars and deterministic
 * initials fallback. Links to registered drivers' completed races pages when `linkToProfile` is enabled
 * (e.g. inside the Inspect modal), while remaining non-interactive on card fronts.
 */
export function DriverAvatarChips({
  drivers,
  viewerCustomerId = null,
  size = 'md',
  maxVisible,
  linkToProfile = false,
  className,
}: DriverAvatarChipsProps) {
  if (drivers.length === 0) {
    return <p className={styles.noDrivers}>Team entry</p>
  }

  const limit =
    typeof maxVisible === 'number' && maxVisible > 0 && drivers.length > maxVisible
      ? maxVisible
      : drivers.length
  const visibleDrivers = drivers.slice(0, limit)
  const overflowCount = drivers.length - visibleDrivers.length

  const sizeClass = size === 'sm' ? styles.sizeSm : size === 'lg' ? styles.sizeLg : ''
  const listClassName = [styles.driverList, sizeClass, className ?? ''].filter(Boolean).join(' ')

  return (
    <ul className={listClassName}>
      {visibleDrivers.map((driver) => {
        const isViewer =
          typeof viewerCustomerId === 'number' &&
          Number.isFinite(viewerCustomerId) &&
          driver.custId === viewerCustomerId
        const safeUserId = linkToProfile ? sanitizeEventId(driver.userId) : null

        if (safeUserId) {
          return (
            <li key={driver.custId} data-viewer={isViewer ? 'true' : undefined}>
              <Link
                href={`/users/${encodeURIComponent(safeUserId)}/registrations?filter=completed`}
                className={`${styles.driverChip} ${styles.driverChipLink} ${
                  isViewer ? styles.driverChipViewer : ''
                }`}
              >
                <DriverAvatar driver={driver} />
                <span className={styles.driverName}>{driver.name}</span>
                <ArrowUpRight size={12} className={styles.driverLinkIcon} aria-hidden="true" />
              </Link>
            </li>
          )
        }

        return (
          <li
            key={driver.custId}
            className={`${styles.driverChip} ${isViewer ? styles.driverChipViewer : ''}`}
            data-viewer={isViewer ? 'true' : undefined}
          >
            <DriverAvatar driver={driver} />
            <span className={styles.driverName}>{driver.name}</span>
          </li>
        )
      })}
      {overflowCount > 0 && (
        <li
          className={styles.overflowChip}
          title={drivers
            .slice(limit)
            .map((d) => d.name)
            .join(', ')}
        >
          +{overflowCount}
        </li>
      )}
    </ul>
  )
}
