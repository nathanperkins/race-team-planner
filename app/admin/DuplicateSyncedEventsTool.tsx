'use client'

import { useCallback, useMemo, useRef, useState, type SyntheticEvent } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight, GitMerge } from 'lucide-react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import MergeEventModal from './MergeEventModal'
import {
  getSyncedEventsForDuplicateMerge,
  type MergeEventSuccessResult,
  type SyncedDuplicateEventSummary,
} from './mergeEventActions'
import styles from './admin.module.css'

export default function DuplicateSyncedEventsTool() {
  const router = useRouter()
  const { timeZone } = useTimeZone()
  const requestSeqRef = useRef(0)

  const [isOpen, setIsOpen] = useState(false)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [events, setEvents] = useState<SyncedDuplicateEventSummary[]>([])
  const [selectedSource, setSelectedSource] = useState<{ id: string; name: string } | null>(null)
  const [feedback, setFeedback] = useState<{ message: string; warning?: string } | null>(null)

  const loadEvents = useCallback(async (includeOlder: boolean) => {
    const seq = ++requestSeqRef.current
    setLoading(true)
    setError('')
    try {
      const result = await getSyncedEventsForDuplicateMerge({ showAll: includeOlder })
      if (seq !== requestSeqRef.current) return
      if (!result.success) {
        setError(result.error)
        return
      }
      setEvents(result.events)
      setHasLoaded(true)
    } catch {
      if (seq !== requestSeqRef.current) return
      setError('Failed to load synced events. Please try again.')
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  const handleToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const nextOpen = e.currentTarget.open
    setIsOpen(nextOpen)
    if (nextOpen && !hasLoaded && !loading) {
      void loadEvents(showAll)
    }
  }

  const handleToggleShowAll = (checked: boolean) => {
    setShowAll(checked)
    void loadEvents(checked)
  }

  const handleMerged = (result: MergeEventSuccessResult) => {
    setSelectedSource(null)
    const rulesetSuffix = result.sportingRulesetChange
      ? ` Ruleset: ${result.sportingRulesetChange.summary}.`
      : ''
    setFeedback({
      message: `Merged into "${result.targetEventName}" (${result.movedRegistrations} moved${
        result.deduplicatedRegistrations > 0
          ? `, ${result.deduplicatedRegistrations} deduplicated`
          : ''
      }).${rulesetSuffix}`,
      warning: result.warning,
    })
    void loadEvents(showAll)
    router.refresh()
  }

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return events
    return events.filter((event) => {
      const haystack = [
        event.name,
        event.track,
        event.trackConfig ?? '',
        event.externalId,
        event.seriesId != null ? String(event.seriesId) : '',
        event.seasonId != null ? String(event.seasonId) : '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [events, searchQuery])

  return (
    <details className={styles.troubleshootingDetails} onToggle={handleToggle}>
      <summary className={styles.troubleshootingSummary}>
        <ChevronRight size={14} aria-hidden="true" className={styles.troubleshootingChevron} />
        <span>Troubleshooting: Merge Duplicate Synced Events</span>
      </summary>

      {isOpen && (
        <div className={styles.troubleshootingBody}>
          <p className={styles.troubleshootingGuidance}>
            If iRacing republished a season ID before automatic reconciliation ran and created two
            synced events for the same race, merge the replaced/older duplicate into the active
            season ID. Avoid merging away an active season ID or the next sync will recreate it.
          </p>

          <div className={styles.troubleshootingControls}>
            <input
              type="search"
              aria-label="Filter synced events"
              placeholder="Filter by event name, track, season ID, or external ID..."
              className={styles.troubleshootingSearchInput}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <div className={styles.troubleshootingToggleGroup}>
              <label className={styles.troubleshootingCheckboxLabel}>
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(e) => handleToggleShowAll(e.target.checked)}
                  disabled={loading}
                />
                Show older / all synced events
              </label>
              <button
                type="button"
                className={styles.troubleshootingRefreshBtn}
                onClick={() => void loadEvents(showAll)}
                disabled={loading}
              >
                {loading ? 'Loading...' : 'Refresh'}
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className={feedback.warning ? styles.feedbackWarning : styles.feedbackSuccess}
              role="status"
            >
              <span>{feedback.message}</span>
              {feedback.warning && <span> {feedback.warning}</span>}
            </div>
          )}

          {error && (
            <div className={styles.troubleshootingErrorBanner} role="alert">
              {error}
            </div>
          )}

          {loading && !hasLoaded ? (
            <p className={styles.emptyText}>Loading synced events...</p>
          ) : error ? null : filteredEvents.length === 0 ? (
            <p className={styles.emptyText}>
              {events.length === 0
                ? showAll
                  ? 'No synced events found.'
                  : 'No recent synced events found.'
                : 'No synced events match that filter.'}
            </p>
          ) : (
            <div className={styles.duplicateEventsList}>
              {filteredEvents.map((event) => (
                <div
                  key={event.id}
                  className={
                    event.isLikelyDuplicate
                      ? `${styles.duplicateEventRow} ${styles.duplicateEventRowFlagged}`
                      : styles.duplicateEventRow
                  }
                >
                  <div className={styles.duplicateEventInfo}>
                    <div className={styles.duplicateEventTitleRow}>
                      <span className={styles.manualEventName}>{event.name}</span>
                      {event.isLikelyDuplicate && (
                        <span className={styles.possibleDuplicateBadge}>Possible duplicate</span>
                      )}
                    </div>
                    <div className={styles.manualEventMeta} suppressHydrationWarning>
                      <span>
                        {event.track}
                        {event.trackConfig ? ` (${event.trackConfig})` : ''}
                      </span>
                      <span>•</span>
                      <span>{formatRaceDateTime(event.startTime, timeZone)}</span>
                      {event.seasonId != null && (
                        <>
                          <span>•</span>
                          <span>Season #{event.seasonId}</span>
                        </>
                      )}
                      <span>•</span>
                      <code className={styles.syncedMetaCode}>{event.externalId}</code>
                      <span>•</span>
                      <span>
                        {event.raceCount} {event.raceCount === 1 ? 'timeslot' : 'timeslots'}
                      </span>
                      <span>•</span>
                      <span>
                        {event.registrationCount}{' '}
                        {event.registrationCount === 1 ? 'registration' : 'registrations'}
                      </span>
                    </div>
                  </div>

                  <div className={styles.manualEventActions}>
                    <button
                      type="button"
                      className={styles.duplicateMergeBtn}
                      onClick={() => setSelectedSource({ id: event.id, name: event.name })}
                      aria-label={`Merge duplicate synced event ${event.name}${event.seasonId != null ? ` (Season #${event.seasonId}, ${event.externalId})` : ` (${event.externalId})`}`}
                    >
                      <GitMerge size={14} aria-hidden="true" />
                      Merge…
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selectedSource && (
        <MergeEventModal
          sourceEventId={selectedSource.id}
          sourceEventName={selectedSource.name}
          allowSyncedSource
          onClose={() => setSelectedSource(null)}
          onMerged={handleMerged}
        />
      )}
    </details>
  )
}
