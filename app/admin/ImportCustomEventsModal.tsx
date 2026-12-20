'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CloudSun,
  Copy,
  Download,
  Eye,
  FileUp,
  Loader2,
  Scale,
  Shield,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import Tooltip from '@/components/Tooltip'
import {
  MAX_IMPORT_PAYLOAD_CHARS,
  buildImportPromptTemplate,
  buildRawImportTemplate,
  formatLicenseGroupLabel,
  formatSkiesLabel,
  formatTempUnitsSymbol,
  parseCustomEventImportInput,
  type CustomEventImportParseResult,
  type ImportCustomEventSubmission,
  type ImportFormat,
  type ImportFormatSelection,
  type NormalizedImportEvent,
} from '@/lib/custom-event-import'
import { createLogger } from '@/lib/logger'
import { getSportingRulesetInfo } from '@/lib/sporting-ruleset'
import { formatShortTimeZoneName, resolveTimeZone } from '@/lib/timezone-utils'
import { importCustomEvents, type ImportCustomEventsResult } from './actions'
import type { SyncedCarClassOption } from './customEventSchema'
import styles from './ImportCustomEventsModal.module.css'

const logger = createLogger('import-custom-events-modal')

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

interface ImportCustomEventsModalProps {
  onClose: () => void
  availableCarClasses?: SyncedCarClassOption[]
  existingEventNames?: string[]
}

function formatDurationLabel(durationMins: number | null): string {
  if (durationMins === null) return 'Default (60m)'
  const hours = Math.floor(durationMins / 60)
  const mins = durationMins % 60
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`
  if (hours > 0) return `${hours}h`
  return `${mins}m`
}

function formatWeatherSummary(event: NormalizedImportEvent): string | null {
  const parts: string[] = []
  if (event.tempValue !== null) {
    parts.push(`${event.tempValue}${formatTempUnitsSymbol(event.tempUnits)}`)
  }
  const skiesLabel = formatSkiesLabel(event.skies)
  if (skiesLabel) {
    parts.push(skiesLabel)
  }
  if (event.relHumidity !== null) {
    parts.push(`${event.relHumidity}% RH`)
  }
  if (event.precipChance !== null) {
    parts.push(`${event.precipChance}% rain`)
  }
  return parts.length > 0 ? parts.join(' • ') : null
}

function isUtcTimeZone(tz: string): boolean {
  return tz === 'UTC' || tz === 'Etc/UTC' || tz === 'Etc/GMT'
}

/**
 * Formats a preview timeslot with the full 4-digit year so admins can immediately catch
 * AI-generated or pasted year mistakes before confirming import.
 */
function formatPreviewDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const tz = resolveTimeZone(timeZone)
  const dateStr = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
  const timeStr = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
  return `${dateStr} • ${timeStr} ${formatShortTimeZoneName(date, tz)}`
}

function formatCreatedEventsSummary(createdEvents: Array<{ name: string }>): string {
  const maxShown = 5
  const shown = createdEvents.slice(0, maxShown).map((ev) => ev.name)
  const remaining = createdEvents.length - shown.length
  return remaining > 0 ? `${shown.join(', ')}, and ${remaining} more` : shown.join(', ')
}

function scrollElementIntoView(el: HTMLElement | null) {
  if (!el || typeof el.scrollIntoView !== 'function') return
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({
    behavior: prefersReducedMotion ? 'auto' : 'smooth',
    block: 'start',
  })
}

export default function ImportCustomEventsModal({
  onClose,
  availableCarClasses = [],
  existingEventNames = [],
}: ImportCustomEventsModalProps) {
  const router = useRouter()
  const { timeZone: viewerTimeZone } = useTimeZone()
  const checkboxIdPrefix = useId()
  const duplicateTooltipPrefix = useId()

  const [templateFormat, setTemplateFormat] = useState<ImportFormat>('json')
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [formatSelection, setFormatSelection] = useState<ImportFormatSelection>('auto')
  const [rawInput, setRawInput] = useState('')
  const [parseResult, setParseResult] = useState<CustomEventImportParseResult | null>(null)
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])
  const [isImporting, setIsImporting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [importSuccess, setImportSuccess] = useState<Extract<
    ImportCustomEventsResult,
    { success: true }
  > | null>(null)
  const [importedNamesSession, setImportedNamesSession] = useState<string[]>([])

  const backdropRef = useRef<HTMLDivElement>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewSectionRef = useRef<HTMLElement>(null)
  const errorBannerRef = useRef<HTMLDivElement>(null)
  const successBannerRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const promptPreview = useMemo(
    () => buildImportPromptTemplate(templateFormat, availableCarClasses),
    [templateFormat, availableCarClasses]
  )

  const allExistingEventNames = useMemo(
    () => [...existingEventNames, ...importedNamesSession],
    [existingEventNames, importedNamesSession]
  )

  useEffect(() => {
    textareaRef.current?.focus()
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // Escape to close (when not importing) + Tab focus trap inside dialog
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isImporting) {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement)
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !modalRef.current.contains(document.activeElement)
          ) {
            event.preventDefault()
            last.focus()
          }
        } else if (
          document.activeElement === last ||
          !modalRef.current.contains(document.activeElement)
        ) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isImporting, onClose])

  useEffect(() => {
    if (parseResult && !parseResult.fatalError) {
      scrollElementIntoView(previewSectionRef.current)
    }
  }, [parseResult])

  useEffect(() => {
    if (errorMessage) {
      scrollElementIntoView(errorBannerRef.current)
    }
  }, [errorMessage])

  useEffect(() => {
    if (importSuccess) {
      scrollElementIntoView(successBannerRef.current)
    }
  }, [importSuccess])

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === backdropRef.current && !isImporting) {
      onClose()
    }
  }

  const handleSwitchTemplateFormat = (nextFormat: ImportFormat) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    setTemplateFormat(nextFormat)
    setCopiedPrompt(false)
  }

  const runPreview = (inputText: string, format: ImportFormatSelection) => {
    setErrorMessage(null)
    setImportSuccess(null)

    try {
      const result = parseCustomEventImportInput(inputText, {
        format,
        availableCarClasses,
        existingEventNames: allExistingEventNames,
      })

      if (result.fatalError) {
        setParseResult(null)
        setSelectedIndices([])
        setErrorMessage(result.fatalError)
        return
      }

      setParseResult(result)
      setSelectedIndices(result.items.filter((item) => item.valid).map((item) => item.index))
    } catch (err) {
      logger.error({ err }, 'Unexpected error while parsing custom event import input')
      setParseResult(null)
      setSelectedIndices([])
      setErrorMessage('Could not parse the provided input. Please check its format and try again.')
    }
  }

  const handlePreviewClick = () => {
    if (isImporting) return
    runPreview(rawInput, formatSelection)
  }

  const handleClear = () => {
    if (isImporting) return
    setRawInput('')
    setParseResult(null)
    setSelectedIndices([])
    setErrorMessage(null)
    setImportSuccess(null)
    textareaRef.current?.focus()
  }

  const handleCopyPrompt = async () => {
    setErrorMessage(null)
    try {
      if (!navigator.clipboard?.writeText) {
        setErrorMessage(
          'Clipboard access is unavailable in this browser. Expand "View prompt & template" below to copy manually.'
        )
        return
      }
      await navigator.clipboard.writeText(promptPreview)
      setCopiedPrompt(true)
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = setTimeout(() => setCopiedPrompt(false), 2500)
    } catch (err) {
      logger.warn({ err }, 'Failed to copy AI import prompt to clipboard')
      setErrorMessage(
        'Could not copy to clipboard. Expand "View prompt & template" below to copy manually.'
      )
    }
  }

  const handleDownloadTemplate = () => {
    const content = buildRawImportTemplate(templateFormat)
    const mime = templateFormat === 'json' ? 'application/json' : 'text/csv'
    const blob = new Blob([content], { type: `${mime};charset=utf-8` })
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = `custom-events-template.${templateFormat}`
      document.body.appendChild(link)
      link.click()
      link.remove()
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Reset input so selecting the same file again re-fires onChange
    event.target.value = ''
    if (!file || isImporting) return

    if (file.size > MAX_IMPORT_PAYLOAD_CHARS) {
      setParseResult(null)
      setSelectedIndices([])
      setImportSuccess(null)
      setErrorMessage(
        `File "${file.name}" is too large (${file.size.toLocaleString()} bytes; maximum is ${MAX_IMPORT_PAYLOAD_CHARS.toLocaleString()} bytes).`
      )
      return
    }

    try {
      const content = await file.text()
      const lowerName = file.name.toLowerCase()
      const inferredFormat: ImportFormatSelection = lowerName.endsWith('.json')
        ? 'json'
        : lowerName.endsWith('.csv')
          ? 'csv'
          : 'auto'

      setRawInput(content)
      setFormatSelection(inferredFormat)
      runPreview(content, inferredFormat)
    } catch (err) {
      logger.error({ err, fileName: file.name }, 'Failed to read uploaded import file')
      setParseResult(null)
      setSelectedIndices([])
      setImportSuccess(null)
      setErrorMessage('Could not read the selected file. Please check the file and try again.')
    }
  }

  const toggleItemSelection = (index: number) => {
    setSelectedIndices((prev) =>
      prev.includes(index) ? prev.filter((item) => item !== index) : [...prev, index]
    )
  }

  const selectedIndexSet = useMemo(() => new Set(selectedIndices), [selectedIndices])

  const validItems = useMemo(
    () => (parseResult ? parseResult.items.filter((item) => item.valid && item.event) : []),
    [parseResult]
  )

  const selectedValidItems = useMemo(
    () => validItems.filter((item) => selectedIndexSet.has(item.index)),
    [validItems, selectedIndexSet]
  )

  const selectedTimeslotsCount = useMemo(
    () =>
      selectedValidItems.reduce((sum, item) => sum + (item.event?.startTimesIso.length ?? 0), 0),
    [selectedValidItems]
  )

  const allValidSelected = validItems.length > 0 && selectedValidItems.length === validItems.length

  const handleToggleSelectAll = () => {
    if (allValidSelected) {
      setSelectedIndices([])
    } else {
      setSelectedIndices(validItems.map((item) => item.index))
    }
  }

  const handleConfirmImport = async () => {
    if (selectedValidItems.length === 0 || isImporting) return

    setErrorMessage(null)
    setImportSuccess(null)
    setIsImporting(true)

    try {
      const payload: ImportCustomEventSubmission[] = selectedValidItems.flatMap((item) => {
        const ev = item.event
        if (!ev) return []
        return [
          {
            name: ev.name,
            track: ev.track,
            trackConfig: ev.trackConfig,
            description: ev.description,
            carClassIds: ev.carClassIds,
            customCarClasses: ev.customCarClasses,
            startTimesIso: ev.startTimesIso,
            durationMins: ev.durationMins,
            licenseGroup: ev.licenseGroup,
            sportingRuleset: ev.sportingRuleset,
            tempValue: ev.tempValue,
            tempUnits: ev.tempUnits,
            relHumidity: ev.relHumidity,
            skies: ev.skies,
            precipChance: ev.precipChance,
          },
        ]
      })

      const response = await importCustomEvents({ events: payload })
      if (!response.success) {
        setErrorMessage(response.error)
        return
      }

      setImportSuccess(response)
      setImportedNamesSession((prev) => [...prev, ...response.createdEvents.map((ev) => ev.name)])
      setParseResult(null)
      setSelectedIndices([])
      setRawInput('')
      router.refresh()
    } catch (err) {
      logger.error({ err }, 'Unexpected error while importing custom events')
      setErrorMessage('An unexpected error occurred while importing events. Please try again.')
    } finally {
      setIsImporting(false)
    }
  }

  const showUtcAlongsideViewer = !isUtcTimeZone(viewerTimeZone)

  const confirmButtonLabel = isImporting
    ? 'Importing...'
    : selectedValidItems.length === 0
      ? 'Confirm & Import'
      : selectedValidItems.length === 1
        ? 'Confirm & Import 1 Event'
        : `Confirm & Import ${selectedValidItems.length} Events`

  return (
    <div className={styles.backdrop} ref={backdropRef} onClick={handleBackdropClick}>
      <div
        ref={modalRef}
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-custom-events-title"
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <FileUp size={20} className={styles.titleIcon} aria-hidden="true" />
            <h2 id="import-custom-events-title" className={styles.title}>
              Import Custom Events
            </h2>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close modal"
            disabled={isImporting}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.body}>
          <section className={styles.templateCard} aria-label="AI prompt and import template">
            <div className={styles.templateHeader}>
              <div className={styles.templateTitleBlock}>
                <h3 className={styles.templateTitle}>
                  <Sparkles size={15} aria-hidden="true" />
                  AI Agent Prompt &amp; Template
                </h3>
                <p className={styles.templateSubtitle}>
                  Copy the instructions and schema into ChatGPT, Claude, or Gemini along with raw
                  iRacing event details to generate a ready-to-paste payload, or download a blank
                  template.
                </p>
              </div>
              <div className={styles.formatToggle} role="group" aria-label="Template format">
                <button
                  type="button"
                  className={`${styles.formatToggleButton} ${
                    templateFormat === 'json' ? styles.formatToggleButtonActive : ''
                  }`}
                  aria-pressed={templateFormat === 'json'}
                  onClick={() => handleSwitchTemplateFormat('json')}
                  disabled={isImporting}
                >
                  JSON
                </button>
                <button
                  type="button"
                  className={`${styles.formatToggleButton} ${
                    templateFormat === 'csv' ? styles.formatToggleButtonActive : ''
                  }`}
                  aria-pressed={templateFormat === 'csv'}
                  onClick={() => handleSwitchTemplateFormat('csv')}
                  disabled={isImporting}
                >
                  CSV
                </button>
              </div>
            </div>

            <div className={styles.templateActions}>
              <button
                type="button"
                className={`${styles.copyButton} ${copiedPrompt ? styles.copyButtonCopied : ''}`}
                onClick={handleCopyPrompt}
                disabled={isImporting}
              >
                {copiedPrompt ? (
                  <>
                    <Check size={15} aria-hidden="true" />
                    Copied Prompt &amp; Template!
                  </>
                ) : (
                  <>
                    <Copy size={15} aria-hidden="true" />
                    Copy AI Prompt &amp; {templateFormat.toUpperCase()} Template
                  </>
                )}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleDownloadTemplate}
                disabled={isImporting}
              >
                <Download size={15} aria-hidden="true" />
                Download .{templateFormat} Template
              </button>
            </div>

            <details className={styles.promptDetails}>
              <summary className={styles.promptSummary}>
                View {templateFormat.toUpperCase()} prompt &amp; template
              </summary>
              <pre className={styles.templatePre}>{promptPreview}</pre>
            </details>
          </section>

          <section className={styles.inputSection}>
            <div className={styles.inputHeaderRow}>
              <label htmlFor="import-custom-events-input" className={styles.label}>
                Paste Event Details (JSON or CSV)
              </label>
              <div className={styles.inputTools}>
                <select
                  aria-label="Import format"
                  className={styles.formatSelect}
                  value={formatSelection}
                  onChange={(e) => {
                    setFormatSelection(e.target.value as ImportFormatSelection)
                    setParseResult(null)
                    setSelectedIndices([])
                    setErrorMessage(null)
                  }}
                  disabled={isImporting}
                >
                  <option value="auto">Auto-detect format</option>
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                </select>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,application/json,text/csv"
                  className={styles.hiddenFileInput}
                  onChange={handleFileChange}
                  aria-label="Upload JSON or CSV file"
                />
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isImporting}
                >
                  <Upload size={15} aria-hidden="true" />
                  Upload File
                </button>
              </div>
            </div>

            <textarea
              ref={textareaRef}
              id="import-custom-events-input"
              className={styles.textarea}
              placeholder={
                'Paste one or more events in JSON or CSV (Markdown ```json / ```csv code blocks are automatically unwrapped)...'
              }
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value)
                setParseResult(null)
                setSelectedIndices([])
                setErrorMessage(null)
              }}
              disabled={isImporting}
              spellCheck={false}
            />

            <div className={styles.inputFooterRow}>
              <p className={styles.helperText}>
                Supports single or bulk imports (up to 50 events). Preview and confirm before
                anything is saved.
              </p>
              <div className={styles.inputActionButtons}>
                {(rawInput.length > 0 || parseResult !== null) && (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={handleClear}
                    disabled={isImporting}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className={styles.previewButton}
                  onClick={handlePreviewClick}
                  disabled={isImporting || rawInput.trim().length === 0}
                >
                  <Eye size={16} aria-hidden="true" />
                  Preview Events
                </button>
              </div>
            </div>
          </section>

          {errorMessage && (
            <div ref={errorBannerRef} className={styles.errorBanner} role="alert">
              <AlertCircle
                size={18}
                style={{ flexShrink: 0, marginTop: '1px' }}
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          {importSuccess && (
            <div ref={successBannerRef} className={styles.successBanner} role="status">
              <div className={styles.successHeader}>
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>
                  Imported {importSuccess.importedCount}{' '}
                  {importSuccess.importedCount === 1 ? 'custom event' : 'custom events'} (
                  {importSuccess.totalRacesCount}{' '}
                  {importSuccess.totalRacesCount === 1 ? 'timeslot' : 'timeslots'})
                </span>
              </div>
              <p className={styles.successDetail}>
                Created: {formatCreatedEventsSummary(importSuccess.createdEvents)}.
              </p>
              <div className={styles.successLinks}>
                <Link href="/events" className={styles.successLink}>
                  View Events Page
                </Link>
              </div>
            </div>
          )}

          {parseResult && !parseResult.fatalError && (
            <section
              ref={previewSectionRef}
              className={styles.previewSection}
              aria-label="Import preview"
            >
              <div className={styles.previewHeader}>
                <div className={styles.previewTitleGroup}>
                  <h3 className={styles.previewTitle}>Preview &amp; Confirm</h3>
                  <span className={`${styles.pill} ${styles.pillFormat}`}>
                    {parseResult.detectedFormat}
                  </span>
                  <span className={`${styles.pill} ${styles.pillValid}`}>
                    {parseResult.validCount} ready
                  </span>
                  {parseResult.invalidCount > 0 && (
                    <span className={`${styles.pill} ${styles.pillInvalid}`}>
                      {parseResult.invalidCount} with issues
                    </span>
                  )}
                </div>
                {validItems.length > 1 && (
                  <button
                    type="button"
                    className={styles.selectToggleButton}
                    onClick={handleToggleSelectAll}
                    disabled={isImporting}
                  >
                    {allValidSelected ? 'Deselect all' : 'Select all valid'}
                  </button>
                )}
              </div>

              <div className={styles.previewList}>
                {parseResult.items.map((item) => {
                  const isSelected = selectedIndexSet.has(item.index)
                  const ev = item.event
                  const licenseLabel = ev ? formatLicenseGroupLabel(ev.licenseGroup) : null
                  const weatherSummary = ev ? formatWeatherSummary(ev) : null
                  const displayTitle = ev?.name || item.rawName || item.sourceLabel
                  const checkboxId = `${checkboxIdPrefix}-${item.index}`

                  return (
                    <article
                      key={item.index}
                      className={`${styles.eventCard} ${
                        !item.valid
                          ? styles.eventCardInvalid
                          : isSelected
                            ? styles.eventCardSelected
                            : ''
                      }`}
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        className={styles.eventCheckbox}
                        checked={isSelected}
                        disabled={!item.valid || isImporting}
                        onChange={() => toggleItemSelection(item.index)}
                        aria-label={`Select ${displayTitle} for import`}
                      />
                      <div className={styles.eventCardContent}>
                        <div className={styles.eventCardHeader}>
                          <label
                            htmlFor={checkboxId}
                            className={`${styles.eventCardTitleLabel} ${
                              item.valid && !isImporting ? styles.eventCardTitleClickable : ''
                            }`}
                          >
                            <h4 className={styles.eventCardName}>{displayTitle}</h4>
                            {(ev?.track || item.rawTrack) && (
                              <p className={styles.eventCardTrack}>
                                {ev ? ev.track : item.rawTrack}
                                {ev?.trackConfig ? ` — ${ev.trackConfig}` : ''}
                              </p>
                            )}
                          </label>
                          <div className={styles.eventCardBadges}>
                            <span className={`${styles.pill} ${styles.pillNeutral}`}>
                              {item.sourceLabel}
                            </span>
                            {item.duplicateWarning && (
                              <Tooltip
                                id={`${duplicateTooltipPrefix}-${item.index}`}
                                content="Matches an existing manual event or another entry in this import"
                              >
                                <span className={`${styles.pill} ${styles.pillWarning}`}>
                                  <AlertTriangle size={12} aria-hidden="true" />
                                  Duplicate name
                                </span>
                              </Tooltip>
                            )}
                            {!item.valid && (
                              <span className={`${styles.pill} ${styles.pillInvalid}`}>
                                Invalid
                              </span>
                            )}
                          </div>
                        </div>

                        {ev ? (
                          <>
                            <div className={styles.metaRow}>
                              <span className={styles.metaTag}>
                                <Clock size={13} aria-hidden="true" />
                                <span
                                  className={
                                    ev.durationMins === null ? styles.metaMuted : undefined
                                  }
                                >
                                  {formatDurationLabel(ev.durationMins)}
                                </span>
                              </span>
                              {licenseLabel && (
                                <span className={styles.metaTag}>
                                  <Shield size={13} aria-hidden="true" />
                                  {licenseLabel}
                                </span>
                              )}
                              {ev.sportingRuleset && (
                                <span className={styles.metaTag}>
                                  <Scale size={13} aria-hidden="true" />
                                  {getSportingRulesetInfo(ev.sportingRuleset).label}
                                </span>
                              )}
                              {weatherSummary && (
                                <span className={styles.metaTag}>
                                  <CloudSun size={13} aria-hidden="true" />
                                  {weatherSummary}
                                </span>
                              )}
                            </div>

                            {ev.description && (
                              <p className={styles.eventDescription}>{ev.description}</p>
                            )}

                            <div className={styles.detailBlock}>
                              <span className={styles.detailLabel}>Car Classes</span>
                              <div className={styles.classChips}>
                                {ev.matchedCarClasses.map((cc) => (
                                  <span key={cc.id} className={styles.classChipSynced}>
                                    {cc.shortName}
                                    <span className={styles.classChipTag}>Synced</span>
                                  </span>
                                ))}
                                {ev.customCarClasses.map((customName) => (
                                  <span key={customName} className={styles.classChipCustom}>
                                    {customName}
                                    <span className={styles.classChipTag}>Custom</span>
                                  </span>
                                ))}
                              </div>
                            </div>

                            <div className={styles.detailBlock}>
                              <span className={styles.detailLabel}>
                                Timeslots ({ev.startTimesIso.length})
                              </span>
                              <div className={styles.timeslotList}>
                                {ev.startTimesIso.map((iso) => (
                                  <span key={iso} className={styles.timeslotChip}>
                                    <Calendar size={12} aria-hidden="true" />
                                    <span>{formatPreviewDateTime(iso, viewerTimeZone)}</span>
                                    {showUtcAlongsideViewer && (
                                      <span className={styles.timeslotUtc}>
                                        ({formatPreviewDateTime(iso, 'UTC')})
                                      </span>
                                    )}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </>
                        ) : (
                          <ul className={styles.itemErrorList}>
                            {item.errors.map((err, errIdx) => (
                              <li key={errIdx}>{err}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          )}
        </div>

        <div className={styles.footer}>
          <p className={styles.footerNote}>
            {selectedValidItems.length > 0
              ? `Ready to import ${selectedValidItems.length} ${
                  selectedValidItems.length === 1 ? 'event' : 'events'
                } (${selectedTimeslotsCount} ${
                  selectedTimeslotsCount === 1 ? 'timeslot' : 'timeslots'
                }) into Event Management.`
              : parseResult
                ? 'Select at least one valid event above to confirm import.'
                : 'Paste JSON or CSV above and click Preview Events to review before importing.'}
          </p>
          <div className={styles.footerActions}>
            <button
              type="button"
              className={styles.cancelButton}
              onClick={onClose}
              disabled={isImporting}
            >
              {importSuccess ? 'Done' : 'Cancel'}
            </button>
            <button
              type="button"
              className={styles.confirmButton}
              onClick={handleConfirmImport}
              disabled={selectedValidItems.length === 0 || isImporting}
              aria-busy={isImporting}
            >
              {isImporting ? (
                <Loader2 size={16} className={styles.spinIcon} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={16} aria-hidden="true" />
              )}
              {confirmButtonLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
