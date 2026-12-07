'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Clock, ShieldAlert, Wrench } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import { deactivateMaintenanceMode } from '@/app/admin/maintenanceActions'
import {
  formatElapsedDuration,
  formatExpectedDuration,
  getExpectedEndTime,
  isOverExpectedDuration,
  type MaintenanceState,
} from '@/lib/maintenance-utils'
import styles from './MaintenanceBanner.module.css'

interface MaintenanceBannerProps {
  maintenance: MaintenanceState
  initialNowMs?: number
}

const START_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const END_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
}

export default function MaintenanceBanner({ maintenance, initialNowMs }: MaintenanceBannerProps) {
  const router = useRouter()
  const [nowMs, setNowMs] = useState<number>(() => initialNowMs ?? Date.now())
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    if (!maintenance.enabled || !maintenance.activatedAt) return
    const interval = setInterval(() => {
      setNowMs(Date.now())
    }, 15_000)
    return () => clearInterval(interval)
  }, [maintenance.enabled, maintenance.activatedAt])

  if (!maintenance.enabled) {
    return null
  }

  const activatorName = maintenance.activatedByName || 'An administrator'
  const elapsedLabel = maintenance.activatedAt
    ? formatElapsedDuration(maintenance.activatedAt, nowMs)
    : '< 1m'
  const expectedLabel = maintenance.expectedDurationMinutes
    ? formatExpectedDuration(maintenance.expectedDurationMinutes)
    : null
  const expectedEnd =
    maintenance.activatedAt && maintenance.expectedDurationMinutes
      ? getExpectedEndTime(maintenance.activatedAt, maintenance.expectedDurationMinutes)
      : null
  const isOverdue =
    maintenance.activatedAt && maintenance.expectedDurationMinutes
      ? isOverExpectedDuration(maintenance.activatedAt, maintenance.expectedDurationMinutes, nowMs)
      : false

  const handleDisable = () => {
    setError(null)
    startTransition(async () => {
      const result = await deactivateMaintenanceMode()
      if (!result.success) {
        setError(result.error || 'Failed to disable maintenance mode.')
        return
      }
      router.refresh()
    })
  }

  return (
    <div className={styles.banner} role="status" data-testid="maintenance-banner">
      <div className={styles.content}>
        <div className={styles.iconWrapper} aria-hidden="true">
          <ShieldAlert size={20} />
        </div>
        <div className={styles.textBlock}>
          <div className={styles.topRow}>
            <span className={styles.badge}>
              <Wrench size={12} aria-hidden="true" />
              Maintenance Mode Active
            </span>
            <span className={styles.scopeNote}>
              Only you can access the site — all other users and crons are paused.
            </span>
          </div>
          <div className={styles.metaRow}>
            <span>
              Activated by <strong>{activatorName}</strong>
            </span>
            {maintenance.activatedAt && (
              <>
                <span className={styles.sep} aria-hidden="true">
                  •
                </span>
                <span>
                  Started{' '}
                  <strong>
                    <FormattedDate date={maintenance.activatedAt} format={START_TIME_FORMAT} />
                  </strong>
                </span>
                <span className={styles.sep} aria-hidden="true">
                  •
                </span>
                <span className={styles.elapsed}>
                  <Clock size={13} aria-hidden="true" />
                  Running for <strong>{elapsedLabel}</strong>
                </span>
              </>
            )}
            {expectedLabel && (
              <>
                <span className={styles.sep} aria-hidden="true">
                  •
                </span>
                <span className={isOverdue ? styles.overdue : undefined}>
                  Expected ~<strong>{expectedLabel}</strong>
                  {expectedEnd && (
                    <>
                      {' '}
                      (est. end <FormattedDate date={expectedEnd} format={END_TIME_FORMAT} />)
                    </>
                  )}
                  {isOverdue && ' — past estimate'}
                </span>
              </>
            )}
          </div>
          {error && (
            <p className={styles.errorText} role="alert">
              {error}
            </p>
          )}
        </div>
      </div>

      <div className={styles.actions}>
        <Link href="/admin#maintenance" className={styles.manageLink}>
          Manage
        </Link>
        <button
          type="button"
          className={styles.disableButton}
          onClick={handleDisable}
          disabled={isPending}
        >
          {isPending ? 'Ending...' : 'End Maintenance'}
        </button>
      </div>
    </div>
  )
}
