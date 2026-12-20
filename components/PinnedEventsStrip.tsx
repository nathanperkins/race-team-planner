'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { ArrowRight, Clock, MapPin, Pin, Users, X } from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import type { HomePinnedEventItem, HomeRulesetBadge } from '@/lib/home-page-utils'
import { useDismissedPinnedEvents } from '@/lib/use-dismissed-pinned-events'
import styles from './PinnedEventsStrip.module.css'

const COMPACT_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

function getRulesetToneClass(tone: HomeRulesetBadge['tone']): string {
  switch (tone) {
    case 'accent':
      return styles.rulesetAccent
    case 'warning':
      return styles.rulesetWarning
    case 'info':
      return styles.rulesetInfo
    case 'default':
    case 'muted':
      return styles.rulesetDefault
  }
}

export interface PinnedEventsStripProps {
  pinnedEvents: readonly HomePinnedEventItem[]
  className?: string
}

export default function PinnedEventsStrip({ pinnedEvents, className }: PinnedEventsStripProps) {
  const { isDismissed, dismiss } = useDismissedPinnedEvents()
  const visiblePinnedEvents = useMemo(
    () => pinnedEvents.filter((event) => !isDismissed(event.eventId)),
    [pinnedEvents, isDismissed]
  )

  if (visiblePinnedEvents.length === 0) {
    return null
  }

  const isSingle = visiblePinnedEvents.length === 1
  const sectionClassName = className ? `${styles.pinnedSection} ${className}` : styles.pinnedSection

  return (
    <section className={sectionClassName} aria-label="Pinned Events">
      <ul
        className={isSingle ? styles.pinnedSingle : styles.pinnedGrid}
        data-layout={isSingle ? 'banner' : 'grid'}
      >
        {visiblePinnedEvents.map((event) => (
          <li
            key={event.eventId}
            className={`${styles.pinnedCard} ${isSingle ? styles.pinnedCardBanner : ''}`}
          >
            <div className={styles.pinnedCardTopBar}>
              <div className={styles.pinnedBadgeGroup}>
                <span className={styles.pinnedBadge}>
                  <Pin size={12} aria-hidden="true" />
                  Pinned
                </span>{' '}
                <span
                  className={`${styles.countdownPill} ${
                    event.isLive
                      ? styles.countdownPillLive
                      : event.countdownLabel === 'Starting soon'
                        ? styles.countdownPillSoon
                        : ''
                  }`}
                >
                  {event.isLive && <span className={styles.liveDot} aria-hidden="true" />}
                  {event.countdownLabel}
                </span>
                {event.ruleset && (
                  <>
                    {' '}
                    <span
                      className={`${styles.rulesetPill} ${getRulesetToneClass(event.ruleset.tone)}`}
                      title={event.ruleset.summary}
                    >
                      {event.ruleset.shortLabel}
                    </span>
                  </>
                )}
                {event.isSignedUp && (
                  <>
                    {' '}
                    <span className={`${styles.statusPill} ${styles.statusSignedUp}`}>
                      Signed up
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                className={styles.pinnedDismissBtn}
                onClick={() => dismiss(event.eventId)}
                aria-label={`Dismiss ${event.eventName}`}
                title="Dismiss pinned event"
              >
                <X size={14} aria-hidden="true" />
                <span className={styles.pinnedDismissText}>Dismiss</span>
              </button>
            </div>

            <div className={styles.pinnedCardContent}>
              <div className={styles.pinnedCardBody}>
                <Link href={event.eventHref} className={styles.pinnedEventTitle}>
                  {event.eventName}
                </Link>
                <div className={styles.pinnedMetaRow}>
                  <span className={styles.pinnedMetaItem}>
                    <MapPin size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                    <span>
                      {event.track}
                      {event.trackConfig ? ` — ${event.trackConfig}` : ''}
                    </span>
                  </span>
                  <span className={styles.pinnedMetaItem}>
                    <Clock size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                    <FormattedDate date={event.startTime} format={COMPACT_DATE_FORMAT} />
                  </span>
                  <span className={styles.pinnedMetaItem}>
                    <Users size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                    <span>{event.driverCountLabel}</span>
                  </span>
                </div>
                {event.pinNote && <p className={styles.pinnedNote}>{event.pinNote}</p>}
              </div>

              <div className={styles.pinnedCardFooter}>
                <Link href={event.eventHref} className={styles.pinnedDetailsLink}>
                  Event Details
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
