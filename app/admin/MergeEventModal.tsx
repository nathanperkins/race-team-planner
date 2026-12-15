'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Clock,
  ExternalLink,
  GitMerge,
  Info,
  MapPin,
  Scale,
  X,
} from 'lucide-react'
import LoadingOverlay from '@/components/LoadingOverlay'
import { useTimeZone } from '@/components/TimeZoneProvider'
import WarningDialog from '@/components/WarningDialog'
import { buildDiscordWebLink } from '@/lib/discord-utils'
import {
  computeDefaultCarClassMapping,
  computeDefaultRaceMapping,
  computeDiscordThreadPlan,
  computeMergePreview,
  formatTimeDelta,
} from '@/lib/event-merge-utils'
import { computeMergeSportingRulesetChange, getSportingRulesetInfo } from '@/lib/sporting-ruleset'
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
  allowSyncedSource?: boolean
  onClose: () => void
  onMerged: (result: MergeEventSuccessResult) => void
}

function formatDateRange(startIso: string, endIso: string, timeZone: string): string {
  const startLabel = formatRaceDateTime(startIso, timeZone, { includeTimeZoneName: false })
  const endLabel = formatRaceDateTime(endIso, timeZone, { includeTimeZoneName: true })
  return startLabel === endLabel ? endLabel : `${startLabel} – ${endLabel}`
}

function renderDiscordThreadLink(
  discordGuildId: string | null,
  threadId: string,
  accessibleLabel: string
) {
  if (!discordGuildId) {
    return <span className={styles.discordIdFallback}>Thread {threadId}</span>
  }

  return (
    <a
      href={buildDiscordWebLink({ guildId: discordGuildId, threadId })}
      target="_blank"
      rel="noopener noreferrer"
      className={styles.discordLink}
      aria-label={accessibleLabel}
    >
      Open in Discord
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  )
}

interface MergeSelectionState {
  loadedForSourceId: string | null
  selectedTargetId: string
  raceMapping: Record<string, string>
  carClassMapping: Record<string, string>
  defaultCarClassMapping: Record<string, string>
  keptEventThreadId: string | undefined
  keptTeamThreadIds: Record<string, string>
}

const EMPTY_SELECTION: MergeSelectionState = {
  loadedForSourceId: null,
  selectedTargetId: '',
  raceMapping: {},
  carClassMapping: {},
  defaultCarClassMapping: {},
  keptEventThreadId: undefined,
  keptTeamThreadIds: {},
}

export default function MergeEventModal({
  sourceEventId,
  sourceEventName,
  allowSyncedSource = false,
  onClose,
  onMerged,
}: MergeEventModalProps) {
  const { timeZone } = useTimeZone()
  const modalRef = useRef<HTMLDivElement>(null)
  const mergingRef = useRef(false)

  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [isMerging, setIsMerging] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const [sourceEvent, setSourceEvent] = useState<MergeEventCandidate | null>(null)
  const [targets, setTargets] = useState<MergeEventCandidate[]>([])
  const [discordGuildId, setDiscordGuildId] = useState<string | null>(null)
  const [teamNamesById, setTeamNamesById] = useState<Record<string, string>>({})
  const [selection, setSelection] = useState<MergeSelectionState>(EMPTY_SELECTION)

  const {
    selectedTargetId,
    raceMapping,
    carClassMapping,
    defaultCarClassMapping,
    keptEventThreadId,
    keptTeamThreadIds,
  } = selection

  useEffect(() => {
    let cancelled = false

    void getMergeTargetEvents(sourceEventId, {
      showAll,
      ...(allowSyncedSource ? { allowSyncedSource: true } : {}),
    })
      .then((res) => {
        if (cancelled) return
        if (!res.success) {
          setLoadError(res.error)
          setSourceEvent(null)
          setTargets([])
          setDiscordGuildId(null)
          setTeamNamesById({})
          setSelection(EMPTY_SELECTION)
          setLoading(false)
          return
        }

        setLoadError('')
        setSourceEvent(res.sourceEvent)
        setTargets(res.targets)
        setDiscordGuildId(res.discordGuildId ?? null)
        setTeamNamesById(res.teamNamesById ?? {})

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
              keptEventThreadId: undefined,
              keptTeamThreadIds: {},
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
            keptEventThreadId: undefined,
            keptTeamThreadIds: {},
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
  }, [sourceEventId, showAll, allowSyncedSource])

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

  const handleToggleShowAll = (checked: boolean) => {
    setShowAll(checked)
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
        keptEventThreadId: undefined,
        keptTeamThreadIds: {},
      })
    } else {
      setSelection({
        loadedForSourceId: sourceEvent?.id ?? null,
        selectedTargetId: nextTargetId,
        raceMapping: {},
        carClassMapping: {},
        defaultCarClassMapping: {},
        keptEventThreadId: undefined,
        keptTeamThreadIds: {},
      })
    }
  }

  const preview = useMemo(() => {
    if (!sourceEvent || !selectedTarget) return null
    return computeMergePreview(sourceEvent, selectedTarget, raceMapping, carClassMapping)
  }, [sourceEvent, selectedTarget, raceMapping, carClassMapping])

  const sportingRulesetChange = useMemo(() => {
    if (!sourceEvent || !selectedTarget) return null
    return computeMergeSportingRulesetChange(
      sourceEvent.sportingRuleset,
      selectedTarget.sportingRuleset,
      { allowSyncedSource }
    )
  }, [sourceEvent, selectedTarget, allowSyncedSource])

  const threadPlan = useMemo(() => {
    if (!sourceEvent || !selectedTarget) return null
    return computeDiscordThreadPlan(sourceEvent, selectedTarget, raceMapping)
  }, [sourceEvent, selectedTarget, raceMapping])

  const effectiveKeptEventThreadId = useMemo(() => {
    if (!threadPlan) return null
    if (
      keptEventThreadId &&
      threadPlan.eventThread.options.some((opt) => opt.threadId === keptEventThreadId)
    ) {
      return keptEventThreadId
    }
    return threadPlan.eventThread.defaultKeptThreadId
  }, [threadPlan, keptEventThreadId])

  const effectiveKeptTeamThreadIds = useMemo(() => {
    const resolved: Record<string, string> = {}
    if (!threadPlan) return resolved
    for (const group of threadPlan.teamThreads) {
      const explicit = Object.hasOwn(keptTeamThreadIds, group.key)
        ? keptTeamThreadIds[group.key]
        : undefined
      resolved[group.key] =
        explicit && group.options.some((opt) => opt.threadId === explicit)
          ? explicit
          : group.defaultKeptThreadId
    }
    return resolved
  }, [threadPlan, keptTeamThreadIds])

  const collidingTeamGroups = useMemo(
    () => threadPlan?.teamThreads.filter((group) => group.isCollision) ?? [],
    [threadPlan]
  )

  const nonCollidingTeamGroups = useMemo(
    () => threadPlan?.teamThreads.filter((group) => !group.isCollision) ?? [],
    [threadPlan]
  )

  const droppedThreadCount = useMemo(() => {
    if (!threadPlan) return 0
    let count = 0
    if (threadPlan.eventThread.isCollision) {
      count += threadPlan.eventThread.options.length - 1
    }
    for (const group of threadPlan.teamThreads) {
      if (group.isCollision) {
        count += group.options.length - 1
      }
    }
    return count
  }, [threadPlan])

  const hasAnyDiscordThreads = Boolean(
    threadPlan && (threadPlan.eventThread.options.length > 0 || threadPlan.teamThreads.length > 0)
  )

  const carriedOverTeamThreadCount = useMemo(() => {
    if (!threadPlan) return 0
    let count = 0
    for (const group of threadPlan.teamThreads) {
      const keptId = effectiveKeptTeamThreadIds[group.key]
      const keptOpt = group.options.find((opt) => opt.threadId === keptId)
      if (keptOpt?.origin === 'source') {
        count++
      }
    }
    return count
  }, [threadPlan, effectiveKeptTeamThreadIds])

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
      const collidingTeamChoices: Record<string, string> = {}
      for (const group of collidingTeamGroups) {
        const chosen = effectiveKeptTeamThreadIds[group.key]
        if (chosen) {
          collidingTeamChoices[group.key] = chosen
        }
      }

      const result = await mergeCustomEventIntoSyncedEvent({
        sourceEventId: sourceEvent.id,
        targetEventId: selectedTarget.id,
        ...(allowSyncedSource ? { allowSyncedSource: true } : {}),
        raceMapping,
        carClassMapping,
        ...(threadPlan?.eventThread.isCollision && effectiveKeptEventThreadId
          ? { keptEventThreadId: effectiveKeptEventThreadId }
          : {}),
        ...(Object.keys(collidingTeamChoices).length > 0
          ? { keptTeamThreadIds: collidingTeamChoices }
          : {}),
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
      {isMerging && (
        <LoadingOverlay
          message={
            allowSyncedSource
              ? 'Merging duplicate synced event...'
              : 'Merging event into synced iRacing event...'
          }
        />
      )}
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
                <GitMerge size={20} aria-hidden="true" />{' '}
                {allowSyncedSource ? 'Merge Duplicate Synced Event' : 'Merge into Synced Event'}
              </h2>
              <p className={styles.subtitle}>
                {allowSyncedSource ? (
                  <>
                    Consolidate registrations, team assignments, and Discord threads from duplicate
                    synced event <strong>{sourceEvent?.name ?? sourceEventName}</strong> into the
                    surviving synced iRacing event.
                  </>
                ) : (
                  <>
                    Move registrations, team assignments, and Discord threads from{' '}
                    <strong>{sourceEvent?.name ?? sourceEventName}</strong> into an official synced
                    iRacing event.
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close merge modal"
              disabled={isMerging}
            >
              <X size={22} aria-hidden="true" />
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
                <div
                  className={styles.sourceEventBanner}
                  role="region"
                  aria-label={
                    allowSyncedSource ? 'Duplicate synced event details' : 'Manual event details'
                  }
                >
                  <div className={styles.sourceEventBannerTop}>
                    <span className={styles.sourceEventKicker}>
                      {allowSyncedSource ? 'Duplicate Synced Event' : 'Manual Event'}
                    </span>
                    <span className={styles.sourceEventMetaItem}>
                      <Clock size={14} aria-hidden="true" />
                      {sourceEvent.races.length}{' '}
                      {sourceEvent.races.length === 1 ? 'timeslot' : 'timeslots'}
                    </span>
                  </div>
                  <div className={styles.sourceEventName}>{sourceEvent.name}</div>
                  <div className={styles.sourceEventMeta}>
                    <span className={styles.sourceEventMetaItem}>
                      <MapPin size={14} aria-hidden="true" />
                      {sourceEvent.trackConfig
                        ? `${sourceEvent.track} (${sourceEvent.trackConfig})`
                        : sourceEvent.track}
                    </span>
                    <span className={styles.sourceEventMetaItem} suppressHydrationWarning>
                      <Calendar size={14} aria-hidden="true" />
                      {formatDateRange(sourceEvent.startTime, sourceEvent.endTime, timeZone)}
                    </span>
                    {sourceEvent.sportingRuleset && (
                      <span className={styles.sourceEventMetaItem}>
                        <Scale size={14} aria-hidden="true" />
                        Ruleset: {getSportingRulesetInfo(sourceEvent.sportingRuleset).label}
                      </span>
                    )}
                    {allowSyncedSource && sourceEvent.seasonId != null && (
                      <span className={styles.sourceEventMetaItem}>
                        Season #{sourceEvent.seasonId}
                      </span>
                    )}
                    {allowSyncedSource && sourceEvent.externalId && (
                      <code className={styles.externalIdPill}>{sourceEvent.externalId}</code>
                    )}
                  </div>
                </div>

                {allowSyncedSource && (
                  <div className={styles.calloutWarning} role="note">
                    <div className={styles.syncedSourceWarningHeader}>
                      <AlertTriangle size={15} aria-hidden="true" />
                      <span>Merge the older duplicate into the active season</span>
                    </div>
                    <span>
                      Verify you are merging the replaced or older duplicate into the current/newer
                      season ID — deleting an active season ID will cause the next iRacing sync to
                      recreate it.
                    </span>
                  </div>
                )}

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
                        checked={showAll}
                        onChange={(e) => handleToggleShowAll(e.target.checked)}
                        disabled={isMerging}
                      />
                      Show all events
                    </label>
                  </div>

                  {targets.length === 0 ? (
                    isReloadingTargets ? (
                      <p className={styles.sectionHint}>Loading synced iRacing events...</p>
                    ) : !showAll ? (
                      <div className={styles.emptyWindowBox}>
                        <div className={styles.emptyWindowMessage}>
                          <Info size={16} aria-hidden="true" className={styles.emptyWindowIcon} />
                          <p className={styles.emptyWindowText}>
                            No {allowSyncedSource ? 'other ' : ''}synced iRacing events were found
                            within ±3 days of this{' '}
                            {allowSyncedSource ? 'synced event' : 'manual event'}. Check{' '}
                            <strong>Show all events</strong> to search across all dates.
                          </p>
                        </div>
                        <button
                          type="button"
                          className={styles.inlineActionButton}
                          onClick={() => handleToggleShowAll(true)}
                          disabled={isMerging}
                        >
                          Show all synced events
                        </button>
                      </div>
                    ) : (
                      <p className={styles.sectionHint}>
                        No {allowSyncedSource ? 'other ' : ''}synced iRacing events found. Try
                        running a sync.
                      </p>
                    )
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
                          const seasonSuffix =
                            allowSyncedSource && (target.seasonId != null || target.externalId)
                              ? ` • ${[
                                  target.seasonId != null ? `Season #${target.seasonId}` : null,
                                  target.externalId ?? null,
                                ]
                                  .filter(Boolean)
                                  .join(' / ')}`
                              : ''
                          return (
                            <option key={target.id} value={target.id}>
                              {target.name} — {trackLabel} • {dateLabel} ({target.races.length}{' '}
                              {target.races.length === 1 ? 'timeslot' : 'timeslots'}){seasonSuffix}
                            </option>
                          )
                        })}
                      </select>

                      <p className={styles.sectionHint}>
                        {showAll
                          ? `Showing all ${targets.length} synced ${targets.length === 1 ? 'event' : 'events'}${allowSyncedSource ? '.' : ', ordered closest by date.'}`
                          : allowSyncedSource
                            ? 'Showing synced events within ±3 days (same series and newer seasons sorted first).'
                            : 'Showing synced events within ±3 days of this manual event.'}
                      </p>

                      {allowSyncedSource &&
                        selectedTarget &&
                        sourceEvent.seriesId != null &&
                        selectedTarget.seriesId === sourceEvent.seriesId &&
                        sourceEvent.seasonId != null &&
                        selectedTarget.seasonId != null &&
                        selectedTarget.seasonId < sourceEvent.seasonId && (
                          <div className={styles.calloutWarning} role="alert">
                            <div className={styles.syncedSourceWarningHeader}>
                              <AlertTriangle size={15} aria-hidden="true" />
                              <span>
                                Target Season #{selectedTarget.seasonId} is older than source Season
                                #{sourceEvent.seasonId}
                              </span>
                            </div>
                            <span>
                              Merging a newer season into an older replaced season will delete the
                              active season ID and cause the next iRacing sync to recreate it.
                              Double-check which season is currently active.
                            </span>
                          </div>
                        )}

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
                          {allowSyncedSource
                            ? 'Multiple source timeslots can map to the same target timeslot.'
                            : 'Multiple manual timeslots can map to the same synced timeslot.'}
                        </span>
                      </div>

                      {sourceEvent.races.length === 0 ? (
                        <p className={styles.sectionHint}>
                          {allowSyncedSource
                            ? 'This synced event has no race timeslots to map.'
                            : 'This manual event has no race timeslots to map.'}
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
                          {allowSyncedSource
                            ? 'Every source class must map to a class on the target event.'
                            : 'Every manual class must map to a class on the synced event.'}
                        </span>
                      </div>

                      {sourceEvent.carClasses.length === 0 ? (
                        <p className={styles.sectionHint}>
                          {allowSyncedSource
                            ? 'This synced event has no car classes to map.'
                            : 'This manual event has no car classes to map.'}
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

                    {/* 4. Choose Discord Threads */}
                    {threadPlan && (
                      <div className={styles.section}>
                        <div className={styles.sectionHeader}>
                          <h3 className={styles.sectionTitle}>4. Choose Discord Threads</h3>
                          {hasAnyDiscordThreads && (
                            <span className={styles.sectionHint}>
                              {droppedThreadCount > 0
                                ? 'Choose which thread to keep on collisions; unselected threads are redirected & closed.'
                                : 'No conflicting threads — existing threads carry over or are preserved automatically.'}
                            </span>
                          )}
                        </div>

                        {!hasAnyDiscordThreads ? (
                          <p className={styles.sectionHint}>
                            No Discord threads are linked to either event.
                          </p>
                        ) : (
                          <div className={styles.threadSection}>
                            {threadPlan.eventThread.isCollision && (
                              <div className={styles.calloutWarning}>
                                <div className={styles.calloutTitle}>
                                  <AlertTriangle size={16} /> Both events already have a Discord
                                  discussion thread — choose which to keep
                                </div>
                                <span>
                                  The unselected thread will receive a silent redirect notice
                                  pointing to the kept thread and be archived &amp; locked.
                                </span>
                                <div
                                  className={styles.threadOptionList}
                                  role="radiogroup"
                                  aria-label="Event discussion Discord thread to keep"
                                >
                                  {threadPlan.eventThread.options.map((opt) => {
                                    const isSelected = effectiveKeptEventThreadId === opt.threadId
                                    const isDefault =
                                      opt.threadId === threadPlan.eventThread.defaultKeptThreadId
                                    const labelText =
                                      opt.origin === 'source'
                                        ? allowSyncedSource
                                          ? 'Keep source synced event thread'
                                          : 'Keep manual event thread'
                                        : allowSyncedSource
                                          ? 'Keep target synced event thread'
                                          : 'Keep synced event thread'
                                    const eventLabel =
                                      opt.origin === 'source'
                                        ? allowSyncedSource && sourceEvent.seasonId != null
                                          ? `${sourceEvent.name} (Season #${sourceEvent.seasonId})`
                                          : sourceEvent.name
                                        : allowSyncedSource && selectedTarget.seasonId != null
                                          ? `${selectedTarget.name} (Season #${selectedTarget.seasonId})`
                                          : selectedTarget.name
                                    return (
                                      <div
                                        key={opt.threadId}
                                        className={`${styles.threadOptionRow} ${
                                          isSelected ? styles.threadOptionRowSelected : ''
                                        }`}
                                      >
                                        <label className={styles.threadOptionLabel}>
                                          <input
                                            type="radio"
                                            name="merge-kept-event-thread"
                                            value={opt.threadId}
                                            checked={isSelected}
                                            disabled={isMerging || isReloadingTargets}
                                            onChange={() => {
                                              setSelection((prev) => ({
                                                ...prev,
                                                keptEventThreadId: opt.threadId,
                                              }))
                                              setSubmitError('')
                                            }}
                                          />
                                          <span className={styles.threadOptionText}>
                                            <span>{labelText}</span>
                                            {isDefault && (
                                              <span className={styles.badgeDefault}>Default</span>
                                            )}
                                            <span className={styles.threadOptionSubtext}>
                                              ({eventLabel})
                                            </span>
                                          </span>
                                        </label>
                                        {renderDiscordThreadLink(
                                          discordGuildId,
                                          opt.threadId,
                                          `Open ${
                                            opt.origin === 'source'
                                              ? allowSyncedSource
                                                ? 'source synced'
                                                : 'manual'
                                              : allowSyncedSource
                                                ? 'target synced'
                                                : 'synced'
                                          } event discussion thread in Discord`
                                        )}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )}

                            {!threadPlan.eventThread.isCollision &&
                              threadPlan.eventThread.options.length === 1 && (
                                <div className={styles.calloutInfo}>
                                  <div className={styles.calloutTitle}>
                                    <Info size={16} aria-hidden="true" />{' '}
                                    {threadPlan.eventThread.options[0].origin === 'source'
                                      ? allowSyncedSource
                                        ? 'Source Discord discussion thread will carry over'
                                        : 'Discord discussion thread will carry over'
                                      : allowSyncedSource
                                        ? 'Target Discord discussion thread will be preserved'
                                        : 'Synced Discord discussion thread will be preserved'}
                                  </div>
                                  <div className={styles.threadNonCollidingRow}>
                                    <span className={styles.threadNonCollidingInfo}>
                                      <span>
                                        {threadPlan.eventThread.options[0].origin === 'source'
                                          ? `${
                                              allowSyncedSource && sourceEvent.seasonId != null
                                                ? `${sourceEvent.name} (Season #${sourceEvent.seasonId})`
                                                : sourceEvent.name
                                            } discussion thread`
                                          : `${
                                              allowSyncedSource && selectedTarget.seasonId != null
                                                ? `${selectedTarget.name} (Season #${selectedTarget.seasonId})`
                                                : selectedTarget.name
                                            } discussion thread`}
                                      </span>
                                      <span
                                        className={
                                          threadPlan.eventThread.options[0].origin === 'source'
                                            ? styles.badgeCarryOver
                                            : styles.badgePreserved
                                        }
                                      >
                                        {threadPlan.eventThread.options[0].origin === 'source'
                                          ? 'Carries over & renames'
                                          : 'Preserved & refreshed'}
                                      </span>
                                    </span>
                                    {renderDiscordThreadLink(
                                      discordGuildId,
                                      threadPlan.eventThread.options[0].threadId,
                                      'Open event discussion thread in Discord'
                                    )}
                                  </div>
                                </div>
                              )}

                            {collidingTeamGroups.length > 0 && (
                              <div className={styles.calloutWarning}>
                                <div className={styles.calloutTitle}>
                                  <AlertTriangle size={16} /> {collidingTeamGroups.length} colliding
                                  team {collidingTeamGroups.length === 1 ? 'thread' : 'threads'} —
                                  choose which to keep
                                </div>
                                <span>
                                  Unselected threads will receive a silent redirect notice pointing
                                  to the kept thread and be archived &amp; locked.
                                </span>
                                {collidingTeamGroups.map((group) => {
                                  const teamLabel = teamNamesById[group.teamId] ?? group.teamId
                                  const targetSlotLabel = group.targetRaceStartTime
                                    ? formatRaceDateTime(group.targetRaceStartTime, timeZone)
                                    : group.targetRaceId
                                  const selectedThreadId = effectiveKeptTeamThreadIds[group.key]
                                  const sourceOptionCount = group.options.filter(
                                    (o) => o.origin === 'source'
                                  ).length

                                  return (
                                    <div key={group.key} className={styles.threadGroup}>
                                      <div className={styles.threadGroupHeader}>
                                        <span>{teamLabel}</span>
                                        <span
                                          className={styles.threadGroupMeta}
                                          suppressHydrationWarning
                                        >
                                          {targetSlotLabel}
                                        </span>
                                      </div>
                                      <div
                                        className={styles.threadOptionList}
                                        role="radiogroup"
                                        aria-label={`Discord thread to keep for ${teamLabel}`}
                                      >
                                        {group.options.map((opt) => {
                                          const isSelected = selectedThreadId === opt.threadId
                                          const isDefault =
                                            opt.threadId === group.defaultKeptThreadId
                                          const labelText =
                                            opt.origin === 'source'
                                              ? allowSyncedSource
                                                ? 'Keep source synced team thread'
                                                : 'Keep manual team thread'
                                              : allowSyncedSource
                                                ? 'Keep target synced team thread'
                                                : 'Keep synced team thread'
                                          const sourceTeamOrigin =
                                            allowSyncedSource && sourceEvent.seasonId != null
                                              ? `${sourceEvent.name} (Season #${sourceEvent.seasonId})`
                                              : sourceEvent.name
                                          const targetTeamOrigin =
                                            allowSyncedSource && selectedTarget.seasonId != null
                                              ? `${selectedTarget.name} (Season #${selectedTarget.seasonId})`
                                              : selectedTarget.name
                                          const originDetail =
                                            opt.origin === 'source'
                                              ? sourceOptionCount > 1 && opt.sourceRaceStartTime
                                                ? `${formatRaceDateTime(
                                                    opt.sourceRaceStartTime,
                                                    timeZone
                                                  )}${
                                                    allowSyncedSource &&
                                                    sourceEvent.seasonId != null
                                                      ? ` • Season #${sourceEvent.seasonId}`
                                                      : ''
                                                  }`
                                                : sourceTeamOrigin
                                              : targetTeamOrigin

                                          return (
                                            <div
                                              key={opt.threadId}
                                              className={`${styles.threadOptionRow} ${
                                                isSelected ? styles.threadOptionRowSelected : ''
                                              }`}
                                            >
                                              <label className={styles.threadOptionLabel}>
                                                <input
                                                  type="radio"
                                                  name={`merge-kept-team-thread-${group.key}`}
                                                  value={opt.threadId}
                                                  checked={isSelected}
                                                  disabled={isMerging || isReloadingTargets}
                                                  onChange={() => {
                                                    setSelection((prev) => ({
                                                      ...prev,
                                                      keptTeamThreadIds: {
                                                        ...prev.keptTeamThreadIds,
                                                        [group.key]: opt.threadId,
                                                      },
                                                    }))
                                                    setSubmitError('')
                                                  }}
                                                />
                                                <span className={styles.threadOptionText}>
                                                  <span>{labelText}</span>
                                                  {isDefault && (
                                                    <span className={styles.badgeDefault}>
                                                      Default
                                                    </span>
                                                  )}
                                                  <span
                                                    className={styles.threadOptionSubtext}
                                                    suppressHydrationWarning
                                                  >
                                                    ({originDetail})
                                                  </span>
                                                </span>
                                              </label>
                                              {renderDiscordThreadLink(
                                                discordGuildId,
                                                opt.threadId,
                                                `Open ${
                                                  opt.origin === 'source'
                                                    ? allowSyncedSource
                                                      ? 'source synced'
                                                      : 'manual'
                                                    : allowSyncedSource
                                                      ? 'target synced'
                                                      : 'synced'
                                                } thread for ${teamLabel} in Discord`
                                              )}
                                            </div>
                                          )
                                        })}
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            )}

                            {nonCollidingTeamGroups.length > 0 && (
                              <div className={styles.calloutInfo}>
                                <div className={styles.calloutTitle}>
                                  <Info size={16} /> {nonCollidingTeamGroups.length} non-colliding
                                  team {nonCollidingTeamGroups.length === 1 ? 'thread' : 'threads'}
                                </div>
                                <div className={styles.threadNonCollidingList}>
                                  {nonCollidingTeamGroups.map((group) => {
                                    const opt = group.options[0]
                                    const teamLabel = teamNamesById[group.teamId] ?? group.teamId
                                    const targetSlotLabel = group.targetRaceStartTime
                                      ? formatRaceDateTime(group.targetRaceStartTime, timeZone)
                                      : group.targetRaceId
                                    const carriesOver = opt.origin === 'source'
                                    return (
                                      <div key={group.key} className={styles.threadNonCollidingRow}>
                                        <span className={styles.threadNonCollidingInfo}>
                                          <strong>{teamLabel}</strong>
                                          <span
                                            className={styles.threadOptionSubtext}
                                            suppressHydrationWarning
                                          >
                                            {targetSlotLabel}
                                          </span>
                                          <span
                                            className={
                                              carriesOver
                                                ? styles.badgeCarryOver
                                                : styles.badgePreserved
                                            }
                                          >
                                            {carriesOver ? 'Carries over' : 'Preserved'}
                                          </span>
                                        </span>
                                        {renderDiscordThreadLink(
                                          discordGuildId,
                                          opt.threadId,
                                          `Open thread for ${teamLabel} in Discord`
                                        )}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 5. Read-Only Pre-Merge Summary Preview */}
                    {preview && (
                      <div className={styles.section}>
                        <h3 className={styles.sectionTitle}>5. Merge Summary Preview</h3>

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
                            <span className={styles.summaryLabel}>
                              {droppedThreadCount > 0
                                ? 'Threads to redirect & close'
                                : 'Team threads carried over'}
                            </span>
                            <span className={styles.summaryValue}>
                              {droppedThreadCount > 0
                                ? droppedThreadCount
                                : carriedOverTeamThreadCount}
                            </span>
                          </div>
                        </div>

                        {sportingRulesetChange && (
                          <div
                            className={
                              sportingRulesetChange.status === 'changed'
                                ? styles.calloutWarning
                                : styles.calloutInfo
                            }
                          >
                            <div className={styles.calloutTitle}>
                              {sportingRulesetChange.status === 'changed' ? (
                                <AlertTriangle size={16} aria-hidden="true" />
                              ) : (
                                <Scale size={16} aria-hidden="true" />
                              )}{' '}
                              Sporting ruleset
                            </div>
                            <span>{sportingRulesetChange.summary}</span>
                          </div>
                        )}

                        {preview.duplicateConflicts.length > 0 && (
                          <div className={styles.calloutWarning}>
                            <div className={styles.calloutTitle}>
                              <AlertTriangle size={16} aria-hidden="true" />
                              {preview.duplicateConflicts.length} duplicate driver{' '}
                              {preview.duplicateConflicts.length === 1 ? 'conflict' : 'conflicts'}{' '}
                              will be merged non-destructively
                            </div>
                            <span>
                              Existing target registrations keep their team assignment when present;
                              otherwise they inherit the {allowSyncedSource ? 'source' : 'manual'}{' '}
                              team &amp; mapped class, and distinct notes are combined:
                            </span>
                            <ul className={styles.conflictList}>
                              {preview.duplicateConflicts.map((conflict, idx) => (
                                <li key={`${conflict.driverKey}-${conflict.sourceRaceId}-${idx}`}>
                                  <strong>{conflict.driverName}</strong> (
                                  {conflict.conflictType === 'source-target'
                                    ? 'already registered on target timeslot'
                                    : allowSyncedSource
                                      ? 'registered in multiple source timeslots mapped together'
                                      : 'registered in multiple manual timeslots mapped together'}
                                  )
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {threadPlan && hasAnyDiscordThreads && (
                          <div
                            className={
                              droppedThreadCount > 0 ? styles.calloutWarning : styles.calloutInfo
                            }
                          >
                            <div className={styles.calloutTitle}>
                              {droppedThreadCount > 0 ? (
                                <AlertTriangle size={16} aria-hidden="true" />
                              ) : (
                                <Info size={16} aria-hidden="true" />
                              )}{' '}
                              Discord thread updates
                            </div>
                            <ul className={styles.conflictList}>
                              {threadPlan.eventThread.options.length > 0 &&
                                (() => {
                                  const keptOpt = threadPlan.eventThread.options.find(
                                    (opt) => opt.threadId === effectiveKeptEventThreadId
                                  )
                                  const keptIsSource = keptOpt?.origin === 'source'
                                  const sourceThreadLabel =
                                    allowSyncedSource && sourceEvent.seasonId != null
                                      ? `${sourceEvent.name} (Season #${sourceEvent.seasonId})`
                                      : sourceEvent.name
                                  const targetThreadLabel =
                                    allowSyncedSource && selectedTarget.seasonId != null
                                      ? `${selectedTarget.name} (Season #${selectedTarget.seasonId})`
                                      : selectedTarget.name
                                  return (
                                    <li>
                                      <strong>Event discussion thread:</strong>{' '}
                                      {threadPlan.eventThread.isCollision
                                        ? keptIsSource
                                          ? allowSyncedSource
                                            ? `Keep source thread (${sourceThreadLabel}) and rename; silently redirect & close target thread (${targetThreadLabel}).`
                                            : `Keep manual thread (${sourceThreadLabel}) and rename; silently redirect & close synced thread.`
                                          : allowSyncedSource
                                            ? `Keep target thread (${targetThreadLabel}); silently redirect & close source thread (${sourceThreadLabel}).`
                                            : `Keep synced thread (${targetThreadLabel}); silently redirect & close manual thread.`
                                        : keptIsSource
                                          ? allowSyncedSource
                                            ? `Carry over source thread (${sourceThreadLabel}) and rename.`
                                            : `Carry over manual thread (${sourceThreadLabel}) and rename.`
                                          : allowSyncedSource
                                            ? `Preserve & refresh target thread (${targetThreadLabel}).`
                                            : `Preserve & refresh synced thread (${targetThreadLabel}).`}
                                    </li>
                                  )
                                })()}
                              {threadPlan.teamThreads.map((group) => {
                                const teamLabel = teamNamesById[group.teamId] ?? group.teamId
                                const keptId = effectiveKeptTeamThreadIds[group.key]
                                const keptOpt = group.options.find((opt) => opt.threadId === keptId)
                                const keptIsSource = keptOpt?.origin === 'source'
                                const droppedInGroup = group.options.length - 1
                                return (
                                  <li key={group.key}>
                                    <strong>{teamLabel}:</strong>{' '}
                                    {group.isCollision
                                      ? keptIsSource
                                        ? `Keep ${allowSyncedSource ? 'source' : 'manual'} team thread and rename; silently redirect & close ${droppedInGroup} unselected ${
                                            droppedInGroup === 1 ? 'thread' : 'threads'
                                          }.`
                                        : `Keep ${allowSyncedSource ? 'target' : 'synced'} team thread; silently redirect & close ${droppedInGroup} unselected ${
                                            droppedInGroup === 1 ? 'thread' : 'threads'
                                          }.`
                                      : keptIsSource
                                        ? `Carry over ${allowSyncedSource ? 'source' : 'manual'} team thread and rename.`
                                        : `Preserve & refresh ${allowSyncedSource ? 'target' : 'synced'} team thread.`}
                                  </li>
                                )
                              })}
                            </ul>
                            {droppedThreadCount > 0 && (
                              <span>
                                Each kept thread will also receive a silent cross-link referencing
                                its archived {droppedThreadCount === 1 ? 'thread' : 'threads'}.
                              </span>
                            )}
                          </div>
                        )}

                        {preview.orphanCustomCarClasses.length > 0 && (
                          <div className={styles.calloutInfo}>
                            <div className={styles.calloutTitle}>
                              <Info size={16} aria-hidden="true" /> Custom car class cleanup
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
                    <GitMerge size={16} aria-hidden="true" />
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
        title={
          allowSyncedSource
            ? 'Merge & Delete Duplicate Synced Event?'
            : 'Merge & Delete Manual Event?'
        }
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
              into <strong>{selectedTarget.name}</strong>
              {allowSyncedSource && selectedTarget.seasonId != null
                ? ` (Season #${selectedTarget.seasonId})`
                : ''}
              {droppedThreadCount > 0 ? (
                <>
                  , redirect &amp; close <strong>{droppedThreadCount}</strong> dropped Discord{' '}
                  {droppedThreadCount === 1 ? 'thread' : 'threads'}
                </>
              ) : null}
              , then permanently delete the{' '}
              {allowSyncedSource ? 'duplicate synced event' : 'manual event'}{' '}
              <strong>{sourceEvent?.name ?? sourceEventName}</strong>
              {allowSyncedSource && sourceEvent?.seasonId != null
                ? ` (Season #${sourceEvent.seasonId})`
                : ''}
              . This action cannot be undone.
            </>
          ) : allowSyncedSource ? (
            'Are you sure you want to merge and delete this duplicate synced event? This action cannot be undone.'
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
