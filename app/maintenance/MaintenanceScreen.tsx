'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import {
  CalendarClock,
  Clock,
  Hourglass,
  LogIn,
  LogOut,
  RefreshCw,
  User,
  Wrench,
} from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import {
  formatElapsedDuration,
  formatExpectedDuration,
  getExpectedEndTime,
  isOverExpectedDuration,
  type MaintenanceState,
} from '@/lib/maintenance-utils'
import styles from './maintenance.module.css'

interface MaintenanceScreenProps {
  maintenance: MaintenanceState
  appTitle: string
  signedInUserName: string | null
  initialNowMs?: number
}

const FULL_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const END_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
}

export default function MaintenanceScreen({
  maintenance,
  appTitle,
  signedInUserName,
  initialNowMs,
}: MaintenanceScreenProps) {
  const router = useRouter()
  const [nowMs, setNowMs] = useState<number>(() => initialNowMs ?? Date.now())
  const [checking, startChecking] = useTransition()

  useEffect(() => {
    if (!maintenance.activatedAt) return
    const interval = setInterval(() => {
      setNowMs(Date.now())
    }, 15_000)
    return () => clearInterval(interval)
  }, [maintenance.activatedAt])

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

  const handleCheckStatus = () => {
    startChecking(() => {
      router.push('/')
      router.refresh()
    })
  }

  return (
    <div className={styles.container} data-testid="maintenance-screen">
      <div className={styles.card}>
        <div className={styles.brandRow}>
          <Image src="/logo.png" alt={`${appTitle} Logo`} width={48} height={48} priority />
          <span className={styles.appTitle}>{appTitle}</span>
        </div>

        <div className={styles.statusPill}>
          <Wrench size={14} aria-hidden="true" />
          <span>Maintenance in Progress</span>
        </div>

        <h1 className={styles.heading}>We&apos;ll Be Right Back</h1>
        <p className={styles.subtitle}>
          {appTitle} is temporarily offline while maintenance is underway. Please check back
          shortly.
        </p>

        {maintenance.message && (
          <div className={styles.messageBox} data-testid="maintenance-message">
            <div className={styles.messageLabel}>Admin Note</div>
            <p className={styles.messageText}>{maintenance.message}</p>
          </div>
        )}

        <div className={styles.detailsGrid}>
          <div className={styles.detailCard}>
            <div className={styles.detailHeader}>
              <User size={15} aria-hidden="true" />
              <span>Activated By</span>
            </div>
            <div className={styles.detailValue} data-testid="maintenance-activator">
              {activatorName}
            </div>
          </div>

          <div className={styles.detailCard}>
            <div className={styles.detailHeader}>
              <CalendarClock size={15} aria-hidden="true" />
              <span>Started At</span>
            </div>
            <div className={styles.detailValue} data-testid="maintenance-started-at">
              {maintenance.activatedAt ? (
                <FormattedDate date={maintenance.activatedAt} format={FULL_TIME_FORMAT} />
              ) : (
                'Just now'
              )}
            </div>
          </div>

          <div className={styles.detailCard}>
            <div className={styles.detailHeader}>
              <Clock size={15} aria-hidden="true" />
              <span>Elapsed Time</span>
            </div>
            <div className={styles.detailValue} data-testid="maintenance-elapsed">
              {elapsedLabel}
            </div>
          </div>

          <div className={styles.detailCard}>
            <div className={styles.detailHeader}>
              <Hourglass size={15} aria-hidden="true" />
              <span>Expected Duration</span>
            </div>
            <div className={styles.detailValue} data-testid="maintenance-expected">
              {expectedLabel ? (
                <>
                  <span>~{expectedLabel}</span>
                  {expectedEnd && (
                    <span className={styles.detailSubtext}>
                      {isOverdue ? (
                        <>Running past initial estimate</>
                      ) : (
                        <>
                          Est. completion around{' '}
                          <FormattedDate date={expectedEnd} format={END_TIME_FORMAT} />
                        </>
                      )}
                    </span>
                  )}
                </>
              ) : (
                <span className={styles.mutedValue}>Not specified</span>
              )}
            </div>
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={handleCheckStatus}
            disabled={checking}
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={checking ? styles.spin : undefined}
            />
            <span>{checking ? 'Checking...' : 'Check Status'}</span>
          </button>

          {signedInUserName ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => signOut({ callbackUrl: '/login' })}
            >
              <LogOut size={15} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          ) : (
            <Link href="/login" className={styles.secondaryButton}>
              <LogIn size={15} aria-hidden="true" />
              <span>Admin Sign In</span>
            </Link>
          )}
        </div>

        {signedInUserName && (
          <p className={styles.accountNote}>
            Signed in as <strong>{signedInUserName}</strong>. Only <strong>{activatorName}</strong>{' '}
            has access until maintenance ends.
          </p>
        )}
      </div>
    </div>
  )
}
