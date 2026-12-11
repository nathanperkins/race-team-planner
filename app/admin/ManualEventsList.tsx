'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import EditEventButton from './EditEventButton'
import MergeEventButton from './MergeEventButton'
import type { SyncedCarClassOption } from './customEventSchema'
import type { MergeEventSuccessResult } from './mergeEventActions'
import styles from './admin.module.css'

export interface AdminManualEventItem {
  id: string
  name: string
  track: string
  trackConfig: string | null
  description: string | null
  startTime: string
  endTime: string
  durationMins: number | null
  licenseGroup: number | null
  tempValue: number | null
  tempUnits: number | null
  relHumidity: number | null
  skies: number | null
  precipChance: number | null
  sportingRuleset?: string | null
  carClasses: Array<{ id: string; name: string; shortName: string; externalId?: number }>
  races: Array<{
    id: string
    startTime: string
    endTime: string
    registrationCount: number
  }>
}

interface ManualEventsListProps {
  events: AdminManualEventItem[]
  availableCarClasses?: SyncedCarClassOption[]
}

export default function ManualEventsList({
  events,
  availableCarClasses = [],
}: ManualEventsListProps) {
  const router = useRouter()
  const { timeZone } = useTimeZone()
  const [mergeFeedback, setMergeFeedback] = useState<{
    message: string
    warning?: string
  } | null>(null)

  const handleMerged = (result: MergeEventSuccessResult) => {
    const rulesetSuffix = result.sportingRulesetChange
      ? ` Ruleset: ${result.sportingRulesetChange.summary}.`
      : ''
    setMergeFeedback({
      message: `Merged into "${result.targetEventName}" (${result.movedRegistrations} moved${
        result.deduplicatedRegistrations > 0
          ? `, ${result.deduplicatedRegistrations} deduplicated`
          : ''
      }).${rulesetSuffix}`,
      warning: result.warning,
    })
    router.refresh()
  }

  return (
    <div className={styles.manualEventsWrapper}>
      <h3 className={styles.subSectionTitle}>Manual Custom Events</h3>

      {mergeFeedback && (
        <div
          className={mergeFeedback.warning ? styles.feedbackWarning : styles.feedbackSuccess}
          role="status"
        >
          <span>{mergeFeedback.message}</span>
          {mergeFeedback.warning && <span> {mergeFeedback.warning}</span>}
        </div>
      )}

      {events.length === 0 ? (
        <p className={styles.emptyText}>No manual custom events.</p>
      ) : (
        <div className={styles.manualEventsList}>
          {events.map((event) => {
            const totalRegistrations = event.races.reduce(
              (sum, race) => sum + race.registrationCount,
              0
            )
            const classLabels = event.carClasses.map((cc) => cc.shortName || cc.name)

            return (
              <div key={event.id} className={styles.manualEventRow}>
                <div className={styles.manualEventInfo}>
                  <div className={styles.manualEventName}>{event.name}</div>
                  <div className={styles.manualEventMeta} suppressHydrationWarning>
                    <span>
                      {event.track}
                      {event.trackConfig ? ` (${event.trackConfig})` : ''}
                    </span>
                    <span>•</span>
                    <span>{formatRaceDateTime(event.startTime, timeZone)}</span>
                    <span>•</span>
                    <span>
                      {event.races.length} {event.races.length === 1 ? 'timeslot' : 'timeslots'}
                    </span>
                    <span>•</span>
                    <span>
                      {totalRegistrations}{' '}
                      {totalRegistrations === 1 ? 'registration' : 'registrations'}
                    </span>
                    {classLabels.length > 0 && (
                      <>
                        <span>•</span>
                        <span>{classLabels.join(', ')}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className={styles.manualEventActions}>
                  <EditEventButton
                    availableCarClasses={availableCarClasses}
                    event={{
                      id: event.id,
                      name: event.name,
                      track: event.track,
                      trackConfig: event.trackConfig,
                      description: event.description,
                      startTime: event.startTime,
                      endTime: event.endTime,
                      durationMins: event.durationMins,
                      licenseGroup: event.licenseGroup,
                      tempValue: event.tempValue,
                      tempUnits: event.tempUnits,
                      relHumidity: event.relHumidity,
                      skies: event.skies,
                      precipChance: event.precipChance,
                      sportingRuleset: event.sportingRuleset ?? null,
                      carClasses: event.carClasses,
                      races: event.races.map((r) => ({
                        id: r.id,
                        startTime: r.startTime,
                        endTime: r.endTime,
                      })),
                    }}
                  />
                  <MergeEventButton
                    event={{ id: event.id, name: event.name }}
                    onMerged={handleMerged}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
