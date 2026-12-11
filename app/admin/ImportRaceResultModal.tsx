'use client'

import Link from 'next/link'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Search,
  Sparkles,
  Trophy,
  UserCheck,
  X,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import { createLogger } from '@/lib/logger'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  getDentistryAward,
  type TrophyTier,
} from '@/lib/trophy-utils'
import {
  importSubsessionResultAction,
  previewSubsessionResultAction,
} from './importRaceResultActions'
import {
  MAX_EVENT_NAME_OVERRIDE_LENGTH,
  parseSubsessionIdInput,
  type ImportSubsessionResult,
  type SubsessionPreviewData,
} from './importRaceResultSchema'
import styles from './ImportRaceResultModal.module.css'

const logger = createLogger('import-race-result-modal')

interface ImportRaceResultModalProps {
  onClose: () => void
}

function getTierClassName(tier: TrophyTier): string {
  switch (tier) {
    case 'GOLD':
      return styles.tierGold
    case 'SILVER':
      return styles.tierSilver
    case 'BRONZE':
      return styles.tierBronze
  }
}

function formatSessionDate(isoString: string): string {
  const date = new Date(isoString)
  if (!Number.isFinite(date.getTime())) {
    return isoString
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export default function ImportRaceResultModal({ onClose }: ImportRaceResultModalProps) {
  const [subsessionInput, setSubsessionInput] = useState('')
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [preview, setPreview] = useState<SubsessionPreviewData | null>(null)
  const [selectedTeamIds, setSelectedTeamIds] = useState<number[]>([])
  const [selectedEventId, setSelectedEventId] = useState<string>('')
  const [eventNameOverride, setEventNameOverride] = useState<string>('')
  const [importSuccess, setImportSuccess] = useState<Extract<
    ImportSubsessionResult,
    { success: true }
  > | null>(null)

  const backdropRef = useRef<HTMLDivElement>(null)
  const subsessionInputRef = useRef<HTMLInputElement>(null)
  const dentistryTooltipBaseId = useId()

  const isBusy = isPreviewing || isImporting

  // Focus the Subsession ID input on open
  useEffect(() => {
    subsessionInputRef.current?.focus()
  }, [])

  // Close on Escape when not busy
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isBusy, onClose])

  const selectedPlannerEvent = useMemo(() => {
    if (!preview || !selectedEventId) return null
    return preview.plannerEvents.find((ev) => ev.id === selectedEventId) ?? null
  }, [preview, selectedEventId])

  const effectiveDurationMins = useMemo(() => {
    if (!preview) return null
    if (selectedPlannerEvent?.durationMins != null && selectedPlannerEvent.durationMins > 0) {
      return selectedPlannerEvent.durationMins
    }
    return preview.raceDurationMins
  }, [preview, selectedPlannerEvent])

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === backdropRef.current && !isBusy) {
      onClose()
    }
  }

  const handlePreviewSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isBusy) return

    const parsedId = parseSubsessionIdInput(subsessionInput)
    if (parsedId === null) {
      setImportSuccess(null)
      setErrorMessage('Please enter a valid positive numeric Subsession ID.')
      return
    }

    setErrorMessage(null)
    setImportSuccess(null)
    setIsPreviewing(true)

    try {
      const response = await previewSubsessionResultAction(parsedId)
      if (!response.success) {
        setPreview(null)
        setSelectedTeamIds([])
        setErrorMessage(response.error)
        return
      }

      const nextPreview = response.preview
      setPreview(nextPreview)
      setSelectedTeamIds(nextPreview.preselectedTeamIds)
      setSelectedEventId(nextPreview.suggestedEventId ?? '')
      setEventNameOverride('')
    } catch (err) {
      logger.error({ err, subsessionId: parsedId }, 'Preview subsession action failed')
      setPreview(null)
      setSelectedTeamIds([])
      setErrorMessage('An unexpected error occurred while fetching the subsession preview.')
    } finally {
      setIsPreviewing(false)
    }
  }

  const toggleTeamSelection = (iracingTeamId: number) => {
    setSelectedTeamIds((prev) =>
      prev.includes(iracingTeamId)
        ? prev.filter((id) => id !== iracingTeamId)
        : [...prev, iracingTeamId]
    )
  }

  const handleImportClick = async () => {
    if (!preview || selectedTeamIds.length === 0 || isBusy) return

    setErrorMessage(null)
    setImportSuccess(null)
    setIsImporting(true)

    try {
      const response = await importSubsessionResultAction({
        subsessionId: preview.subsessionId,
        iracingTeamIds: selectedTeamIds,
        eventId: selectedEventId || null,
        eventNameOverride: eventNameOverride.trim() || null,
      })

      if (!response.success) {
        setErrorMessage(response.error)
        return
      }

      setImportSuccess(response)
      // Mark imported teams as alreadyImported in the current preview state
      const importedIdSet = new Set(response.results.map((r) => r.iracingTeamId))
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              teamEntries: prev.teamEntries.map((entry) =>
                importedIdSet.has(entry.iracingTeamId)
                  ? {
                      ...entry,
                      alreadyImported: true,
                      existingEventName: response.eventName,
                      existingEventId: response.linkedEventId,
                    }
                  : entry
              ),
            }
          : prev
      )
    } catch (err) {
      logger.error({ err, subsessionId: preview.subsessionId }, 'Import subsession action failed')
      setErrorMessage('An unexpected error occurred while importing the race result.')
    } finally {
      setIsImporting(false)
    }
  }

  const defaultNamePlaceholder =
    selectedPlannerEvent?.name ?? preview?.defaultEventName ?? 'Custom display name'

  const importButtonLabel = isImporting
    ? 'Importing...'
    : selectedTeamIds.length > 1
      ? `Import ${selectedTeamIds.length} Results`
      : 'Import Result'

  return (
    <div className={styles.backdrop} ref={backdropRef} onClick={handleBackdropClick}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-race-result-title"
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <Download size={20} className={styles.titleIcon} aria-hidden="true" />
            <h2 id="import-race-result-title" className={styles.title}>
              Import Race Result
            </h2>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close modal"
            disabled={isBusy}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.body}>
          <form onSubmit={handlePreviewSubmit} className={styles.lookupForm} noValidate>
            <label htmlFor="subsession-id-input" className={styles.label}>
              iRacing Subsession ID
            </label>
            <p className={styles.helperText}>
              Paste any team race Subsession ID (hosted, league, or historical official race) to
              preview results, trophy eligibility, and drivers before importing.
            </p>
            <div className={styles.lookupRow}>
              <input
                ref={subsessionInputRef}
                id="subsession-id-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className={styles.input}
                placeholder="e.g. 74123456"
                value={subsessionInput}
                onChange={(e) => setSubsessionInput(e.target.value)}
                disabled={isBusy}
                autoComplete="off"
              />
              <button type="submit" className={styles.previewButton} disabled={isBusy}>
                <Search size={16} aria-hidden="true" />
                {isPreviewing ? 'Previewing...' : 'Preview'}
              </button>
            </div>
          </form>

          {errorMessage && (
            <div className={styles.error} role="alert">
              <AlertCircle
                size={18}
                style={{ flexShrink: 0, marginTop: '1px' }}
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          {importSuccess && (
            <div className={styles.successBanner} role="status">
              <div className={styles.successHeader}>
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>
                  Imported {importSuccess.importedCount}{' '}
                  {importSuccess.importedCount === 1 ? 'race result' : 'race results'} for{' '}
                  {importSuccess.eventName}
                </span>
              </div>
              <p className={styles.successDetail}>
                Subsession #{importSuccess.subsessionId}: {importSuccess.createdCount} created,{' '}
                {importSuccess.updatedCount} updated ({importSuccess.driversCount}{' '}
                {importSuccess.driversCount === 1 ? 'driver' : 'drivers'} recorded).
              </p>
              <div className={styles.successLinks}>
                <Link href="/trophy-room" className={styles.successLink}>
                  View Trophy Room
                </Link>
                <Link href="/hall-of-fame" className={styles.successLink}>
                  View Hall of Fame
                </Link>
              </div>
            </div>
          )}

          {preview && (
            <>
              <div className={styles.summaryCard}>
                <div className={styles.summaryHeader}>
                  <div className={styles.summaryTitleBlock}>
                    <h3 className={styles.summaryEventName}>{preview.defaultEventName}</h3>
                    <p className={styles.summarySubtext}>
                      {preview.trackName}
                      {preview.trackConfig ? ` — ${preview.trackConfig}` : ''}
                    </p>
                  </div>
                  <div className={styles.summaryHeaderBadges}>
                    <span
                      className={`${styles.sessionTypeBadge} ${
                        preview.officialSession ? styles.sessionOfficial : styles.sessionHosted
                      }`}
                    >
                      {preview.officialSession ? 'Official' : 'Hosted / Unofficial'}
                    </span>
                    <a
                      href={preview.iracingResultUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.iracingLink}
                    >
                      Subsession #{preview.subsessionId}
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <div className={styles.metaGrid}>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Start Time</span>
                    <span className={styles.metaValue}>{formatSessionDate(preview.startTime)}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Race Duration</span>
                    <span className={styles.metaValue}>
                      {effectiveDurationMins != null && effectiveDurationMins > 0
                        ? formatTrophyDuration(effectiveDurationMins)
                        : 'Unknown'}
                    </span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Strength of Field</span>
                    <span className={styles.metaValue}>
                      {preview.eventStrengthOfField > 0
                        ? `${preview.eventStrengthOfField.toLocaleString()} SOF`
                        : 'N/A'}
                    </span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Field / Laps</span>
                    <span className={styles.metaValue}>
                      {preview.carsOverall} cars · {preview.eventLapsComplete} laps
                    </span>
                  </div>
                </div>
              </div>

              <div className={styles.sectionBlock}>
                <div className={styles.sectionBlockHeader}>
                  <h3 className={styles.sectionBlockTitle}>
                    Team Entries ({preview.teamEntries.length})
                  </h3>
                  <span className={styles.selectionHint}>
                    {selectedTeamIds.length} selected · matched org teams are pre-checked
                  </span>
                </div>

                <div className={styles.teamList}>
                  {(() => {
                    const preparedEntries = preview.teamEntries.map((entry) => ({
                      entry,
                      liveDentistryAward: getDentistryAward({
                        isFinished: entry.isFinished,
                        isDisqualified: entry.isDisqualified,
                        incidents: entry.incidents,
                        raceDurationMins: effectiveDurationMins,
                      }),
                    }))
                    const hasAnyDentistry = preparedEntries.some(
                      ({ liveDentistryAward }) => liveDentistryAward !== null
                    )

                    return (
                      <>
                        {preparedEntries.map(({ entry, liveDentistryAward }) => {
                          const isSelected = selectedTeamIds.includes(entry.iracingTeamId)
                          const statusLabel = entry.isDisqualified
                            ? 'Disqualified'
                            : entry.isFinished
                              ? 'Finished'
                              : entry.reasonOut || 'DNF'

                          return (
                            <div
                              key={entry.iracingTeamId}
                              className={`${styles.teamCard} ${isSelected ? styles.teamCardSelected : ''}`}
                            >
                              <div className={styles.teamCardTop}>
                                <label className={styles.teamCheckboxLabel}>
                                  <input
                                    type="checkbox"
                                    className={styles.teamCheckbox}
                                    checked={isSelected}
                                    onChange={() => toggleTeamSelection(entry.iracingTeamId)}
                                    disabled={isBusy}
                                  />
                                  <div className={styles.teamIdentity}>
                                    <div className={styles.teamNameRow}>
                                      <span className={styles.teamName}>{entry.teamName}</span>
                                      {entry.matchedOrgTeamId && (
                                        <span className={styles.orgBadge}>Org Team</span>
                                      )}
                                      {entry.alreadyImported && (
                                        <span className={styles.reimportBadge}>
                                          Already imported · will update
                                        </span>
                                      )}
                                    </div>
                                    <div className={styles.teamStatsRow}>
                                      <span>
                                        Class: P{entry.finishPositionInClass} / {entry.carsInClass}{' '}
                                        ({entry.carClassName})
                                      </span>
                                      <span>
                                        Overall: P{entry.finishPosition} / {entry.carsOverall}
                                      </span>
                                      {entry.carName && <span>{entry.carName}</span>}
                                      <span>{entry.lapsComplete} laps</span>
                                      <span>{entry.incidents}x</span>
                                      <span
                                        className={
                                          entry.isFinished && !entry.isDisqualified
                                            ? styles.statusFinished
                                            : styles.statusNotFinished
                                        }
                                      >
                                        {statusLabel}
                                      </span>
                                    </div>
                                  </div>
                                </label>
                              </div>

                              <div className={styles.awardsRow}>
                                {entry.podiumTier && (
                                  <span
                                    className={`${styles.awardBadge} ${getTierClassName(entry.podiumTier)}`}
                                  >
                                    <Trophy size={13} aria-hidden="true" />
                                    {formatTrophyTierLabel(entry.podiumTier)} Podium ·{' '}
                                    {formatPodiumBadge(
                                      entry.finishPositionInClass,
                                      entry.carsInClass,
                                      entry.carClassName
                                    )}
                                  </span>
                                )}
                                {liveDentistryAward && (
                                  <Tooltip
                                    id={`${dentistryTooltipBaseId}-${entry.iracingTeamId}`}
                                    content={DENTISTRY_AWARD_EXPLANATION}
                                    position="bottom"
                                    multiline
                                  >
                                    <span
                                      className={`${styles.awardBadge} ${styles.awardBadgeInteractive} ${getTierClassName(liveDentistryAward.tier)}`}
                                      tabIndex={0}
                                      aria-describedby={`${dentistryTooltipBaseId}-${entry.iracingTeamId}`}
                                    >
                                      <Sparkles size={13} aria-hidden="true" />
                                      {formatDentistryBadge(liveDentistryAward)}
                                    </span>
                                  </Tooltip>
                                )}
                                {!entry.podiumTier && !liveDentistryAward && (
                                  <span className={styles.noAwardsNote}>
                                    No Podium or Dentistry awards (result is still saved to race
                                    history)
                                  </span>
                                )}
                              </div>

                              <div className={styles.driversSection}>
                                <span className={styles.driversLabel}>
                                  Drivers ({entry.drivers.length})
                                </span>
                                <ul className={styles.driverList}>
                                  {entry.drivers.map((driver) => (
                                    <li
                                      key={driver.custId}
                                      className={`${styles.driverChip} ${
                                        driver.linkedUserId ? styles.driverLinked : ''
                                      }`}
                                    >
                                      {driver.linkedUserId ? (
                                        <>
                                          <UserCheck size={13} aria-hidden="true" />
                                          <span>{driver.linkedUserName || driver.displayName}</span>
                                          <span className={styles.driverStatusTag}>Linked</span>
                                        </>
                                      ) : (
                                        <>
                                          <span>{driver.displayName}</span>
                                          <span className={styles.driverUnlinkedTag}>Unlinked</span>
                                        </>
                                      )}
                                      <span className={styles.driverMeta}>
                                        ({driver.lapsComplete}L · {driver.incidents}x)
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          )
                        })}
                        {hasAnyDentistry && (
                          <p className={styles.dentistryFootnote}>{DENTISTRY_AWARD_EXPLANATION}</p>
                        )}
                      </>
                    )
                  })()}
                </div>
              </div>

              <div className={styles.optionsGrid}>
                <div className={styles.field}>
                  <label htmlFor="import-planner-event" className={styles.label}>
                    Attach to Planner Event (optional)
                  </label>
                  <select
                    id="import-planner-event"
                    className={styles.select}
                    value={selectedEventId}
                    onChange={(e) => setSelectedEventId(e.target.value)}
                    disabled={isBusy}
                  >
                    <option value="">None (standalone / historical)</option>
                    {preview.plannerEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.isSuggestedMatch ? '[Suggested] ' : ''}
                        {ev.name} — {ev.track}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.field}>
                  <label htmlFor="import-event-name-override" className={styles.label}>
                    Custom Event Name Override (optional)
                  </label>
                  <input
                    id="import-event-name-override"
                    type="text"
                    className={styles.input}
                    maxLength={MAX_EVENT_NAME_OVERRIDE_LENGTH}
                    placeholder={defaultNamePlaceholder}
                    value={eventNameOverride}
                    onChange={(e) => setEventNameOverride(e.target.value)}
                    disabled={isBusy}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className={styles.footer}>
          <button type="button" className={styles.cancelButton} onClick={onClose} disabled={isBusy}>
            {importSuccess ? 'Close' : 'Cancel'}
          </button>
          {preview && (
            <button
              type="button"
              className={styles.importButton}
              onClick={handleImportClick}
              disabled={isBusy || selectedTeamIds.length === 0}
            >
              <Download size={16} aria-hidden="true" />
              {importButtonLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
