'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, GitMerge, Info, X } from 'lucide-react'
import LoadingOverlay from '@/components/LoadingOverlay'
import { useTimeZone } from '@/components/TimeZoneProvider'
import WarningDialog from '@/components/WarningDialog'
import {
  computeDefaultCarClassMapping,
  computeDefaultRaceMapping,
  computeMergePreview,
  formatTimeDelta,
} from '@/lib/event-merge-utils'
import { formatRaceDateTime } from '@/lib/timezone-utils'
import {
  getMergeTargetEvents,
  mergeCustomEventIntoSyncedEvent,
  type MergeEventCandidate,
  type MergeEventSuccessResult,
} from './mergeEventActions'
import styles from './MergeEventModal.module.css'

interface MergeEventModalProps {
  sourceEventId: string
  sourceEventName: string
  onClose: () => void
  onMerged: (result: MergeEventSuccessResult) => void
}

function formatDateRange(startIso: string, endIso: string, timeZone: string): string {
  const startLabel = formatRaceDateTime(startIso, timeZone, { includeTimeZoneName: false })
  const endLabel = formatRaceDateTime(endIso, timeZone, { includeTimeZoneName: true })
  return startLabel === endLabel ? endLabel : `${startLabel} – ${endLabel}`
}

interface MergeSelectionState {
  loadedForSourceId: string | null
  selectedTargetId: string
  raceMapping: Record<string, string>
  carClassMapping: Record<string, string>
  defaultCarClassMapping: Record<string, string>
}

const EMPTY_SELECTION: MergeSelectionState = {
  loadedForSourceId: null,
  selectedTargetId: '',
  raceMapping: {},
  carClassMapping: {},
  defaultCarClassMapping: {},
}

export default function MergeEventModal({
  sourceEventId,
  sourceEventName,
  onClose,
  onMerged,
}: MergeEventModalProps) {
  const { timeZone } = useTimeZone()
  const modalRef = useRef<HTMLDivElement>(null)
  const mergingRef = useRef(false)

  const [includePast, setIncludePast] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [isMerging, setIsMerging] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const [sourceEvent, setSourceEvent] = useState<MergeEventCandidate | null>(null)
  const [targets, setTargets] = useState<MergeEventCandidate[]>([])
  const [selection, setSelection] = useState<MergeSelectionState>(EMPTY_SELECTION)

  const { selectedTargetId, raceMapping, carClassMapping, defaultCarClassMapping } = selection

  useEffect(() => {
    let cancelled = false

    void getMergeTargetEvents(sourceEventId, { includePast })
      .then((res) => {
        if (cancelled) return
        if (!res.success) {
          setLoadError(res.error)
          setSourceEvent(null)
          setTargets([])
          setSelection(EMPTY_SELECTION)
          setLoading(false)
          return
        }

        setLoadError('')
        setSourceEvent(res.sourceEvent)
        setTargets(res.targets)

        setSelection((prev) => {
          const sameSource = prev.loadedForSourceId === res.sourceEvent.id
          const retained = sameSource
            ? res.targets.find((t) => t.id === prev.selectedTargetId)
            : undefined
          const nextTarget = retained ?? res.targets[0] ?? null

          if (!nextTarget) {
            return {
              loadedForSourceId: res.sourceEvent.id,
              selectedTargetId: '',
              raceMapping: {},
              carClassMapping: {},
              defaultCarClassMapping: {},
            }
          }

          if (retained) {
            return {
              ...prev,
              loadedForSourceId: res.sourceEvent.id,
              selectedTargetId: retained.id,
            }
          }

          const nextRaceMap = computeDefaultRaceMapping(res.sourceEvent.races, nextTarget.races)
          const nextClassMap = computeDefaultCarClassMapping(
            res.sourceEvent.carClasses,
            nextTarget.carClasses
          )
          return {
            loadedForSourceId: res.sourceEvent.id,
            selectedTargetId: nextTarget.id,
            raceMapping: nextRaceMap,
            carClassMapping: nextClassMap,
            defaultCarClassMapping: nextClassMap,
          }
        })
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setLoadError('Failed to load synced events. Please try again.')
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [sourceEventId, includePast])

  // Escape key closes WarningDialog first, then modal (when not actively merging)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (confirmOpen) {
        event.preventDefault()
        setConfirmOpen(false)
        return
      }
      if (!isMerging) {
        event.preventDefault()
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [confirmOpen, isMerging, onClose])

  const selectedTarget = useMemo(
    () => targets.find((t) => t.id === selectedTargetId) ?? null,
    [targets, selectedTargetId]
  )

  const handleToggleIncludePast = (checked: boolean) => {
    setIncludePast(checked)
    setLoading(true)
    setLoadError('')
    setSubmitError('')
  }

  const handleSelectTarget = (nextTargetId: string) => {
    setSubmitError('')
    const target = targets.find((t) => t.id === nextTargetId)
    if (sourceEvent && target) {
      const nextRaceMap = computeDefaultRaceMapping(sourceEvent.races, target.races)
      const nextClassMap = computeDefaultCarClassMapping(sourceEvent.carClasses, target.carClasses)
      setSelection({
        loadedForSourceId: sourceEvent.id,
        selectedTargetId: nextTargetId,
        raceMapping: nextRaceMap,
        carClassMapping: nextClassMap,
        defaultCarClassMapping: nextClassMap,
      })
    } else {
      setSelection({
        loadedForSourceId: sourceEvent?.id ?? null,
        selectedTargetId: nextTargetId,
        raceMapping: {},
        carClassMapping: {},
        defaultCarClassMapping: {},
      })
    }
  }

  const preview = useMemo(() => {
    if (!sourceEvent || !selectedTarget) return null
    return computeMergePreview(sourceEvent, selectedTarget, raceMapping, carClassMapping)
  }, [sourceEvent, selectedTarget, raceMapping, carClassMapping])

  const regCountBySourceClassId = useMemo(() => {
    const counts = new Map<string, number>()
    if (!sourceEvent) return counts
    for (const race of sourceEvent.races) {
      for (const reg of race.registrations) {
        counts.set(reg.carClassId, (counts.get(reg.carClassId) ?? 0) + 1)
      }
    }
    return counts
  }, [sourceEvent])

  const targetHasMissingStructure = Boolean(
    selectedTarget && (selectedTarget.races.length === 0 || selectedTarget.carClasses.length === 0)
  )

  const canSubmit = Boolean(
    !loading &&
    !isMerging &&
    sourceEvent &&
    selectedTarget &&
    !targetHasMissingStructure &&
    preview &&
    preview.unmappedRaceIds.length === 0 &&
    preview.unmappedCarClassIds.length === 0
  )

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === modalRef.current && !isMerging && !confirmOpen) {
      onClose()
    }
  }

  const handleConfirmMerge = async () => {
    if (mergingRef.current || isMerging || !sourceEvent || !selectedTarget) return

    mergingRef.current = true
    setConfirmOpen(false)
    setIsMerging(true)
    setSubmitError('')

    try {
      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: sourceEvent.id,
        targetEventId: selectedTarget.id,
        raceMapping,
        carClassMapping,
      })

      if (!result.success) {
        mergingRef.current = false
        setSubmitError(result.error)
        setIsMerging(false)
        return
      }

      onMerged(result)
    } catch {
      mergingRef.current = false
      setSubmitError('Failed to merge event. Please try again.')
      setIsMerging(false)
    }
  }

  const isInitialLoading = loading && !sourceEvent
  const isReloadingTargets = loading && Boolean(sourceEvent)

  return (
    <>
      {isMerging && <LoadingOverlay message="Merging event into synced iRacing event..." />}
      <div className={styles.backdrop} ref={modalRef} onClick={handleBackdropClick}>
        <div
          className={styles.modal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="merge-event-modal-title"
        >
          <div className={styles.header}>
            <div className={styles.titleGroup}>
              <h2 id="merge-event-modal-title" className={styles.title}>
                <GitMerge size={20} /> Merge into Synced Event
              </h2>
              <p className={styles.subtitle}>
                Move registrations, team assignments, and Discord threads from{' '}
                <strong>{sourceEvent?.name ?? sourceEventName}</strong> into an official synced
                iRacing event.
              </p>
            </div>
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close merge modal"
              disabled={isMerging}
            >
              <X size={22} />
            </button>
          </div>

          <div className={styles.body}>
            {loadError && (
              <div className={styles.error} role="alert">
                {loadError}
              </div>
            )}

            {isInitialLoading ? (
              <div className={styles.emptyState}>Loading synced iRacing events...</div>
            ) : !sourceEvent ? null : (
              <>
                {/* 1. Target Synced Event Selector */}
                <div className={styles.section}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup}>
                      <h3 className={styles.sectionTitle}>1. Select Target Synced Event</h3>
                      {isReloadingTargets && (
                        <span className={styles.inlineLoading} role="status">
                          Updating list...
                        </span>
                      )}
                    </div>
                    <label className={styles.checkboxLabel}>
                      <input
                        type="checkbox"
                        checked={includePast}
                        onChange={(e) => handleToggleIncludePast(e.target.checked)}
                        disabled={isMerging}
                      />
                      Include past events
                    </label>
                  </div>

                  {targets.length === 0 ? (
                    <p className={styles.sectionHint}>
                      {isReloadingTargets
                        ? 'Loading synced iRacing events...'
                        : 'No synced iRacing events found. Try running a sync or enabling “Include past events”.'}
                    </p>
                  ) : (
                    <>
                      <select
                        id="merge-target-event-select"
                        aria-label="Target synced event"
                        className={styles.select}
                        value={selectedTargetId}
                        onChange={(e) => handleSelectTarget(e.target.value)}
                        disabled={isMerging || isReloadingTargets}
                      >
                        {targets.map((target) => {
                          const trackLabel = target.trackConfig
                            ? `${target.track} (${target.trackConfig})`
                            : target.track
                          const dateLabel = formatDateRange(
                            target.startTime,
                            target.endTime,
                            timeZone
                          )
                          return (
                            <option key={target.id} value={target.id}>
                              {target.name} — {trackLabel} • {dateLabel} ({target.races.length}{' '}
                              {target.races.length === 1 ? 'timeslot' : 'timeslots'})
                            </option>
                          )
                        })}
                      </select>

                      {targetHasMissingStructure && (
                        <div className={styles.error} role="alert">
                          The selected synced event is missing timeslots or car classes and cannot
                          be merged into.
                        </div>
                      )}
                    </>
                  )}
                </div>

                {selectedTarget && !targetHasMissingStructure && (
                  <>
                    {/* 2. Timeslot Mapping */}
                    <div className={styles.section}>
                      <div className={styles.sectionHeader}>
                        <h3 className={styles.sectionTitle}>2. Map Timeslots</h3>
                        <span className={styles.sectionHint}>
                          Multiple manual timeslots can map to the same synced timeslot.
                        </span>
                      </div>

                      {sourceEvent.races.length === 0 ? (
                        <p className={styles.sectionHint}>
                          This manual event has no race timeslots to map.
                        </p>
                      ) : (
                        <div className={styles.mappingList}>
                          {sourceEvent.races.map((srcRace) => {
                            const selectedRaceId = raceMapping[srcRace.id] ?? ''
                            const regCount = srcRace.registrations.length
                            return (
                              <div key={srcRace.id} className={styles.mappingRow}>
                                <div className={styles.sourceInfo}>
                                  <span className={styles.sourcePrimary} suppressHydrationWarning>
                                    {formatRaceDateTime(srcRace.startTime, timeZone)}
                                  </span>
                                  <span className={styles.sourceMeta}>
                                    {regCount} {regCount === 1 ? 'registration' : 'registrations'}
                                    {srcRace.teamsAssigned ? ' • Teams assigned' : ''}
                                  </span>
                                </div>

                                <div className={styles.arrow} aria-hidden="true">
                                  <ArrowRight size={16} />
                                </div>

                                <select
                                  aria-label={`Target timeslot for ${formatRaceDateTime(srcRace.startTime, timeZone)}`}
                                  className={`${styles.select} ${!selectedRaceId ? styles.selectError : ''}`}
                                  value={selectedRaceId}
                                  onChange={(e) => {
                                    const nextValue = e.target.value
                                    setSelection((prev) => ({
                                      ...prev,
                                      raceMapping: {
                                        ...prev.raceMapping,
                                        [srcRace.id]: nextValue,
                                      },
                                    }))
                                    setSubmitError('')
                                  }}
                                  disabled={isMerging || isReloadingTargets}
                                >
                                  <option value="">Select a target timeslot...</option>
                                  {selectedTarget.races.map((tgtRace) => {
                                    const delta = formatTimeDelta(
                                      srcRace.startTime,
                                      tgtRace.startTime
                                    )
                                    const existingCount = tgtRace.registrations.length
                                    return (
                                      <option key={tgtRace.id} value={tgtRace.id}>
                                        {formatRaceDateTime(tgtRace.startTime, timeZone)} ({delta} •{' '}
                                        {existingCount} {existingCount === 1 ? 'driver' : 'drivers'}
                                        )
                                      </option>
                                    )
                                  })}
                                </select>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* 3. Car Class Mapping */}
                    <div className={styles.section}>
                      <div className={styles.sectionHeader}>
                        <h3 className={styles.sectionTitle}>3. Map Car Classes</h3>
                        <span className={styles.sectionHint}>
                          Every manual class must map to a class on the synced event.
                        </span>
                      </div>

                      {sourceEvent.carClasses.length === 0 ? (
                        <p className={styles.sectionHint}>
                          This manual event has no car classes to map.
                        </p>
                      ) : (
                        <div className={styles.mappingList}>
                          {sourceEvent.carClasses.map((srcClass) => {
                            const selectedClassId = carClassMapping[srcClass.id] ?? ''
                            const defaultClassId = defaultCarClassMapping[srcClass.id] ?? ''
                            const regCount = regCountBySourceClassId.get(srcClass.id) ?? 0
                            const isRequired = !selectedClassId
                            const isAutoMatched =
                              !isRequired &&
                              defaultClassId !== '' &&
                              selectedClassId === defaultClassId

                            return (
                              <div key={srcClass.id} className={styles.mappingRow}>
                                <div className={styles.sourceInfo}>
                                  <span className={styles.sourcePrimary}>
                                    {srcClass.shortName || srcClass.name}
                                  </span>
                                  <span className={styles.sourceMeta}>
                                    <span>
                                      {regCount} {regCount === 1 ? 'registration' : 'registrations'}
                                    </span>
                                    {isRequired ? (
                                      <span className={styles.badgeRequired}>Required</span>
                                    ) : isAutoMatched ? (
                                      <span className={styles.badgeAuto}>Auto-matched</span>
                                    ) : (
                                      <span className={styles.badgeManual}>Mapped</span>
                                    )}
                                  </span>
                                </div>

                                <div className={styles.arrow} aria-hidden="true">
                                  <ArrowRight size={16} />
                                </div>

                                <select
                                  aria-label={`Target car class for ${srcClass.shortName || srcClass.name}`}
                                  className={`${styles.select} ${isRequired ? styles.selectError : ''}`}
                                  value={selectedClassId}
                                  onChange={(e) => {
                                    const nextValue = e.target.value
                                    setSelection((prev) => ({
                                      ...prev,
                                      carClassMapping: {
                                        ...prev.carClassMapping,
                                        [srcClass.id]: nextValue,
                                      },
                                    }))
                                    setSubmitError('')
                                  }}
                                  disabled={isMerging || isReloadingTargets}
                                >
                                  <option value="">Select a target car class...</option>
                                  {selectedTarget.carClasses.map((tgtClass) => (
                                    <option key={tgtClass.id} value={tgtClass.id}>
                                      {tgtClass.shortName && tgtClass.shortName !== tgtClass.name
                                        ? `${tgtClass.shortName} — ${tgtClass.name}`
                                        : tgtClass.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* 4. Pre-Merge Summary Preview */}
                    {preview && (
                      <div className={styles.section}>
                        <h3 className={styles.sectionTitle}>4. Merge Summary Preview</h3>

                        <div className={styles.summaryGrid}>
                          <div className={styles.summaryCard}>
                            <span className={styles.summaryLabel}>Registrations to move</span>
                            <span className={styles.summaryValue}>
                              {preview.registrationsToMove}
                            </span>
                          </div>
                          <div className={styles.summaryCard}>
                            <span className={styles.summaryLabel}>Duplicate conflicts</span>
                            <span className={styles.summaryValue}>{preview.duplicateCount}</span>
                          </div>
                          <div className={styles.summaryCard}>
                            <span className={styles.summaryLabel}>Timeslots carrying settings</span>
                            <span className={styles.summaryValue}>
                              {preview.teamSettingsCarryOverCount}
                            </span>
                          </div>
                          <div className={styles.summaryCard}>
                            <span className={styles.summaryLabel}>Team threads carried over</span>
                            <span className={styles.summaryValue}>
                              {preview.discordTeamThreadsToCarryOver}
                            </span>
                          </div>
                        </div>

                        {preview.duplicateConflicts.length > 0 && (
                          <div className={styles.calloutWarning}>
                            <div className={styles.calloutTitle}>
                              <AlertTriangle size={16} />
                              {preview.duplicateConflicts.length} duplicate driver{' '}
                              {preview.duplicateConflicts.length === 1 ? 'conflict' : 'conflicts'}{' '}
                              will be merged non-destructively
                            </div>
                            <span>
                              Existing target registrations keep their team assignment when present;
                              otherwise they inherit the manual team &amp; mapped class, and
                              distinct notes are combined:
                            </span>
                            <ul className={styles.conflictList}>
                              {preview.duplicateConflicts.map((conflict, idx) => (
                                <li key={`${conflict.driverKey}-${conflict.sourceRaceId}-${idx}`}>
                                  <strong>{conflict.driverName}</strong> (
                                  {conflict.conflictType === 'source-target'
                                    ? 'already registered on target timeslot'
                                    : 'registered in multiple manual timeslots mapped together'}
                                  )
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {preview.discordEventThreadStatus === 'both-exist' && (
                          <div className={styles.calloutWarning}>
                            <div className={styles.calloutTitle}>
                              <AlertTriangle size={16} /> Both events already have a Discord
                              discussion thread
                            </div>
                            <span>
                              The target synced event&apos;s existing Discord thread will be
                              preserved and refreshed; the manual event&apos;s discussion thread
                              will no longer be linked.
                            </span>
                          </div>
                        )}

                        {preview.discordEventThreadStatus === 'carry-over' && (
                          <div className={styles.calloutInfo}>
                            <div className={styles.calloutTitle}>
                              <Info size={16} /> Discord discussion thread will carry over
                            </div>
                            <span>
                              The manual event&apos;s Discord discussion thread (and{' '}
                              {preview.discordTeamThreadsToCarryOver} team{' '}
                              {preview.discordTeamThreadsToCarryOver === 1 ? 'thread' : 'threads'})
                              will be linked to the synced event and renamed automatically.
                            </span>
                          </div>
                        )}

                        {preview.discordTeamThreadsColliding > 0 && (
                          <div className={styles.calloutWarning}>
                            <div className={styles.calloutTitle}>
                              <AlertTriangle size={16} /> {preview.discordTeamThreadsColliding}{' '}
                              colliding team{' '}
                              {preview.discordTeamThreadsColliding === 1 ? 'thread' : 'threads'}
                            </div>
                            <span>
                              Where both events already have a Discord thread for the same team and
                              timeslot, the target event&apos;s thread is preserved.
                            </span>
                          </div>
                        )}

                        {preview.orphanCustomCarClasses.length > 0 && (
                          <div className={styles.calloutInfo}>
                            <div className={styles.calloutTitle}>
                              <Info size={16} /> Custom car class cleanup
                            </div>
                            <span>
                              Custom classes{' '}
                              <strong>
                                {preview.orphanCustomCarClasses
                                  .map((c) => c.shortName || c.name)
                                  .join(', ')}
                              </strong>{' '}
                              will be removed automatically if no other events reference them.
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {submitError && (
                  <div className={styles.error} role="alert">
                    {submitError}
                  </div>
                )}

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.cancelButton}
                    onClick={onClose}
                    disabled={isMerging}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.mergeButton}
                    onClick={() => setConfirmOpen(true)}
                    disabled={!canSubmit}
                  >
                    <GitMerge size={16} />
                    Merge Event
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <WarningDialog
        isOpen={confirmOpen}
        title="Merge & Delete Manual Event?"
        message={
          selectedTarget && preview ? (
            <>
              This will move <strong>{preview.registrationsToMove}</strong>{' '}
              {preview.registrationsToMove === 1 ? 'registration' : 'registrations'}
              {preview.duplicateCount > 0 ? (
                <>
                  {' '}
                  and merge <strong>{preview.duplicateCount}</strong> duplicate{' '}
                  {preview.duplicateCount === 1 ? 'conflict' : 'conflicts'}
                </>
              ) : null}{' '}
              into <strong>{selectedTarget.name}</strong>, then permanently delete the manual event{' '}
              <strong>{sourceEvent?.name ?? sourceEventName}</strong>. This action cannot be undone.
            </>
          ) : (
            'Are you sure you want to merge and delete this manual event? This action cannot be undone.'
          )
        }
        confirmLabel="Merge & Delete"
        cancelLabel="Cancel"
        confirmTone="destructive"
        onConfirm={handleConfirmMerge}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
