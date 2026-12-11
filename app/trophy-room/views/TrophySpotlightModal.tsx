'use client'

import Link from 'next/link'
import { Calendar, Check, Copy, ExternalLink, Sparkles, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatDentistrySummary,
  formatDiscordTrophySummary,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  sanitizeEventId,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from '../TrophyEmblems'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import styles from './TrophySpotlightModal.module.css'

export interface TrophySpotlightModalProps {
  item: TrophyDisplayItem | null
  timeZone: string
  viewerCustomerId: number | null
  onClose: () => void
}

const DIALOG_TIER_CLASS: Record<TrophyTier, string> = {
  GOLD: styles.dialogGold,
  SILVER: styles.dialogSilver,
  BRONZE: styles.dialogBronze,
}

const HERO_TIER_CLASS: Record<TrophyTier, string> = {
  GOLD: styles.heroGold,
  SILVER: styles.heroSilver,
  BRONZE: styles.heroBronze,
}

const PILL_TIER_CLASS: Record<TrophyTier, string> = {
  GOLD: styles.awardPillGold,
  SILVER: styles.awardPillSilver,
  BRONZE: styles.awardPillBronze,
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
}

export default function TrophySpotlightModal({
  item,
  timeZone,
  viewerCustomerId,
  onClose,
}: TrophySpotlightModalProps) {
  const titleId = useId()
  const subtitleId = useId()
  const dentistryTooltipId = useId()
  const svgIdPrefix = useId()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const currentItemId = item?.itemId ?? null
  const activeItemIdRef = useRef<string | null>(currentItemId)
  const [prevItemId, setPrevItemId] = useState<string | null>(currentItemId)
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null)
  const [copyAnnouncement, setCopyAnnouncement] = useState('')

  if (currentItemId !== prevItemId) {
    setPrevItemId(currentItemId)
    setCopiedItemId(null)
    setCopyAnnouncement('')
  }

  useEffect(() => {
    activeItemIdRef.current = currentItemId
    return () => {
      activeItemIdRef.current = null
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current)
        copyResetTimerRef.current = null
      }
    }
  }, [currentItemId])

  const isCopied = Boolean(item && copiedItemId === item.itemId)

  useEffect(() => {
    if (!item) return

    const previousActiveElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    closeButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current)
        if (focusables.length === 0) return

        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement

        if (!dialogRef.current.contains(active)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && active === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      previousActiveElement?.focus?.()
    }
  }, [item, onClose])

  if (!item) {
    return null
  }

  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''
  const trimmedCarClass = item.carClassName.trim()
  const classAccent = getCarClassAccent(trimmedCarClass)
  const safeEventId = sanitizeEventId(item.eventId)

  const handleCopySummary = async () => {
    const targetItemId = item.itemId
    const summary = formatDiscordTrophySummary(item, timeZone)
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary)
        if (activeItemIdRef.current !== targetItemId) {
          return
        }
        setCopiedItemId(targetItemId)
        setCopyAnnouncement('Discord trophy summary copied to clipboard.')
        if (copyResetTimerRef.current !== null) {
          clearTimeout(copyResetTimerRef.current)
        }
        copyResetTimerRef.current = setTimeout(() => {
          copyResetTimerRef.current = null
          if (activeItemIdRef.current === targetItemId) {
            setCopiedItemId(null)
            setCopyAnnouncement('')
          }
        }, 2500)
      } else if (activeItemIdRef.current === targetItemId) {
        setCopyAnnouncement('Unable to copy summary: clipboard is unavailable.')
      }
    } catch {
      if (activeItemIdRef.current === targetItemId) {
        setCopyAnnouncement('Unable to copy summary to clipboard.')
      }
    }
  }

  return (
    <div
      className={styles.backdrop}
      data-testid="trophy-spotlight-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitleId}
        className={`${styles.dialog} ${DIALOG_TIER_CLASS[item.primaryTier]}`}
      >
        <div className={`${styles.hero} ${HERO_TIER_CLASS[item.primaryTier]}`}>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close trophy spotlight"
          >
            <X size={16} aria-hidden="true" />
          </button>

          <div className={styles.heroTop}>
            <div className={styles.emblemStage} aria-hidden="true">
              {item.podium && (
                <PodiumTrophyEmblem
                  tier={item.podium.tier}
                  idSuffix={`${svgIdPrefix}-spotlight-podium-${item.itemId}`}
                  className={styles.emblem}
                />
              )}
              {item.dentistry && (
                <DentistryAwardEmblem
                  tier={item.dentistry.tier}
                  idSuffix={`${svgIdPrefix}-spotlight-dentistry-${item.itemId}`}
                  className={styles.emblem}
                />
              )}
            </div>

            {item.isMarquee && (
              <span className={styles.marqueeBadge}>
                <Sparkles size={12} aria-hidden="true" />
                <span>Marquee Endurance</span>
              </span>
            )}

            <h2 id={titleId} className={styles.title}>
              {item.eventName}
            </h2>
            <p id={subtitleId} className={styles.subtitle}>
              {trackLabel}
              {formattedDate ? ` · ${formattedDate}` : ''}
            </p>

            <div className={styles.awardPills}>
              {item.podium && (
                <span
                  className={`${styles.awardPill} ${PILL_TIER_CLASS[item.podium.tier]}`}
                  aria-label={formatPodiumAccessibleLabel(
                    item.podium.finishPositionInClass,
                    item.podium.carsInClass,
                    item.podium.carClassName
                  )}
                >
                  {formatPodiumBadge(
                    item.podium.finishPositionInClass,
                    item.podium.carsInClass,
                    item.podium.carClassName
                  )}
                </span>
              )}
              {item.dentistry && (
                <Tooltip
                  id={dentistryTooltipId}
                  content={DENTISTRY_AWARD_EXPLANATION}
                  position="bottom"
                  multiline
                >
                  <span
                    className={`${styles.awardPill} ${PILL_TIER_CLASS[item.dentistry.tier]} ${styles.awardPillTooltip}`}
                    tabIndex={0}
                    aria-describedby={dentistryTooltipId}
                  >
                    {formatDentistryBadge(item.dentistry.award)}
                  </span>
                </Tooltip>
              )}
            </div>
          </div>
        </div>

        <div className={styles.body}>
          <section aria-label="Race telemetry">
            <h3 className={styles.sectionTitle}>Race Details</h3>
            <dl className={styles.telemetryGrid}>
              {item.teamName && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>SRG Team</dt>
                  <dd className={styles.telemetryValue}>{item.teamName}</dd>
                </div>
              )}
              {trimmedCarClass && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Car Class</dt>
                  <dd className={styles.telemetryValue}>
                    <span
                      className={styles.classDot}
                      style={{ backgroundColor: classAccent }}
                      aria-hidden="true"
                    />
                    <span>{trimmedCarClass}</span>
                  </dd>
                </div>
              )}
              {item.strengthOfField > 0 && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Split SOF</dt>
                  <dd className={styles.telemetryValue}>
                    {item.strengthOfField.toLocaleString('en-US')}
                  </dd>
                </div>
              )}
              {durationLabel && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Duration</dt>
                  <dd className={styles.telemetryValue}>{durationLabel}</dd>
                </div>
              )}
              {item.lapsComplete !== null && item.lapsComplete > 0 && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Laps Completed</dt>
                  <dd className={styles.telemetryValue}>
                    {item.lapsComplete.toLocaleString('en-US')}
                  </dd>
                </div>
              )}
              {item.seasonLabel && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Season</dt>
                  <dd className={styles.telemetryValue}>{item.seasonLabel}</dd>
                </div>
              )}
            </dl>
          </section>

          {item.dentistry && (
            <section className={styles.dentistryCard} aria-label="Dentistry Award breakdown">
              <div className={styles.dentistryHeader}>
                <span className={styles.dentistryHeadline}>
                  {formatTrophyTierLabel(item.dentistry.tier)} Dentistry Clean-Driving Award
                </span>
                <span className={styles.dentistryRate}>
                  {item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr
                </span>
              </div>
              <p className={styles.dentistryBreakdown}>
                Team finished with{' '}
                <strong>
                  {formatDentistrySummary(
                    item.dentistry.award.incidents,
                    item.dentistry.raceDurationMins
                  )}
                </strong>
                .
              </p>
              <p className={styles.dentistryCriteria}>{DENTISTRY_AWARD_EXPLANATION}</p>
            </section>
          )}

          <section aria-label="Team drivers">
            <h3 className={styles.sectionTitle}>Drivers</h3>
            <DriverAvatarChips
              drivers={item.drivers}
              viewerCustomerId={viewerCustomerId}
              size="lg"
            />
          </section>
        </div>

        <footer className={styles.footer}>
          <div className={styles.footerLinks}>
            {safeEventId && (
              <Link
                href={`/events/${encodeURIComponent(safeEventId)}`}
                className={styles.actionLink}
              >
                <Calendar size={14} aria-hidden="true" />
                <span>View Event Plan</span>
              </Link>
            )}
            <a
              href={item.iracingResultUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.actionLink}
            >
              <span>iRacing Result #{item.subsessionId}</span>
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>

          <button
            type="button"
            onClick={handleCopySummary}
            className={`${styles.copyButton} ${isCopied ? styles.copyButtonCopied : ''}`}
          >
            {isCopied ? (
              <>
                <Check size={14} aria-hidden="true" />
                <span>Copied Summary</span>
              </>
            ) : (
              <>
                <Copy size={14} aria-hidden="true" />
                <span>Copy Discord Summary</span>
              </>
            )}
          </button>
          <span className={styles.srOnly} role="status" aria-live="polite">
            {copyAnnouncement}
          </span>
        </footer>
      </div>
    </div>
  )
}
