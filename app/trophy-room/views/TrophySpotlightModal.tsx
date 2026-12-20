'use client'

import Link from 'next/link'
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Share2,
  Sparkles,
  X,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  DEFAULT_TROPHY_ICON_STYLE,
  DEFAULT_TROPHY_SURFACE_STYLE,
  type TrophyIconStyle,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import {
  DENTISTRY_AWARD_EXPLANATION,
  buildTrophyDeepLinkPath,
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
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import { DentistryMedallionSvg, PodiumMedallionSvg } from './TrophyMedallions'
import styles from './TrophySpotlightModal.module.css'

export interface TrophySpotlightModalProps {
  item: TrophyDisplayItem | null
  timeZone: string
  viewerCustomerId: number | null
  clubName?: string | null
  iconStyle?: TrophyIconStyle
  surfaceStyle?: TrophySurfaceStyle
  currentIndex?: number
  totalCount?: number
  onNavigatePrevious?: () => void
  onNavigateNext?: () => void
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

const SURFACE_CLASSES: Record<TrophySurfaceStyle, string> = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
}

function buildAbsoluteAwardUrl(raceResultId: string): string {
  const path = buildTrophyDeepLinkPath(raceResultId)
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${path}`
  }
  return path
}

export default function TrophySpotlightModal({
  item,
  timeZone,
  viewerCustomerId,
  clubName,
  iconStyle = DEFAULT_TROPHY_ICON_STYLE,
  surfaceStyle = DEFAULT_TROPHY_SURFACE_STYLE,
  currentIndex,
  totalCount,
  onNavigatePrevious,
  onNavigateNext,
  onClose,
}: TrophySpotlightModalProps) {
  const titleId = useId()
  const subtitleId = useId()
  const dentistryTooltipId = useId()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shareResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const currentItemId = item?.itemId ?? null
  const isOpen = Boolean(item)
  const activeItemIdRef = useRef<string | null>(currentItemId)
  const [prevItemId, setPrevItemId] = useState<string | null>(currentItemId)
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null)
  const [sharedItemId, setSharedItemId] = useState<string | null>(null)
  const [copyAnnouncement, setCopyAnnouncement] = useState('')

  if (currentItemId !== prevItemId) {
    setPrevItemId(currentItemId)
    setCopiedItemId(null)
    setSharedItemId(null)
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
      if (shareResetTimerRef.current !== null) {
        clearTimeout(shareResetTimerRef.current)
        shareResetTimerRef.current = null
      }
    }
  }, [currentItemId])

  const isCopied = Boolean(item && copiedItemId === item.itemId)
  const isShared = Boolean(item && sharedItemId === item.itemId)
  const navigation =
    typeof currentIndex === 'number' &&
    currentIndex >= 0 &&
    typeof totalCount === 'number' &&
    totalCount > 1
      ? { currentIndex, totalCount }
      : null
  const hasPrevious = Boolean(navigation && navigation.currentIndex > 0 && onNavigatePrevious)
  const hasNext = Boolean(
    navigation && navigation.currentIndex < navigation.totalCount - 1 && onNavigateNext
  )

  // Lock body scroll and manage initial/restore focus strictly on modal open/close transitions
  useEffect(() => {
    if (!isOpen) return

    const previousActiveElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    closeButtonRef.current?.focus()

    return () => {
      document.body.style.overflow = previousOverflow
      previousActiveElement?.focus?.()
    }
  }, [isOpen])

  // Keyboard shortcuts: Escape to close, Tab focus trap, ArrowLeft / ArrowRight to browse
  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }

      if (event.key === 'ArrowLeft' && hasPrevious && onNavigatePrevious) {
        event.preventDefault()
        onNavigatePrevious()
        return
      }

      if (event.key === 'ArrowRight' && hasNext && onNavigateNext) {
        event.preventDefault()
        onNavigateNext()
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
    }
  }, [isOpen, hasPrevious, hasNext, onNavigatePrevious, onNavigateNext, onClose])

  if (!item) {
    return null
  }

  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''
  const trimmedCarClass = item.carClassName.trim()
  const classAccent = getCarClassAccent(trimmedCarClass)
  const safeEventId = sanitizeEventId(item.eventId)

  const handleCopyShareLink = async () => {
    const targetItemId = item.itemId
    const shareUrl = buildAbsoluteAwardUrl(item.raceResultId)
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl)
        if (activeItemIdRef.current !== targetItemId) {
          return
        }
        setSharedItemId(targetItemId)
        setCopyAnnouncement('Award link copied to clipboard.')
        if (shareResetTimerRef.current !== null) {
          clearTimeout(shareResetTimerRef.current)
        }
        shareResetTimerRef.current = setTimeout(() => {
          shareResetTimerRef.current = null
          if (activeItemIdRef.current === targetItemId) {
            setSharedItemId(null)
            setCopyAnnouncement('')
          }
        }, 2500)
      } else if (activeItemIdRef.current === targetItemId) {
        setCopyAnnouncement('Unable to copy award link: clipboard is unavailable.')
      }
    } catch {
      if (activeItemIdRef.current === targetItemId) {
        setCopyAnnouncement('Unable to copy award link to clipboard.')
      }
    }
  }

  const handleCopySummary = async () => {
    const targetItemId = item.itemId
    const shareUrl = buildAbsoluteAwardUrl(item.raceResultId)
    const summary = formatDiscordTrophySummary(item, timeZone, shareUrl)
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
        className={`${styles.dialog} ${DIALOG_TIER_CLASS[item.primaryTier]} ${SURFACE_CLASSES[surfaceStyle]}`}
      >
        <div className={`${styles.hero} ${HERO_TIER_CLASS[item.primaryTier]}`}>
          {navigation && (
            <div className={styles.headerNav} role="group" aria-label="Browse trophies">
              <button
                type="button"
                className={styles.navButton}
                onClick={onNavigatePrevious}
                disabled={!hasPrevious}
                aria-label="Previous trophy"
                title="Previous trophy (←)"
              >
                <ChevronLeft size={15} aria-hidden="true" />
              </button>
              <span className={styles.navCounter} aria-live="polite">
                {navigation.currentIndex + 1} / {navigation.totalCount}
              </span>
              <button
                type="button"
                className={styles.navButton}
                onClick={onNavigateNext}
                disabled={!hasNext}
                aria-label="Next trophy"
                title="Next trophy (→)"
              >
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className={styles.headerActions}>
            <button
              type="button"
              className={`${styles.shareButton} ${isShared ? styles.shareButtonCopied : ''}`}
              onClick={handleCopyShareLink}
              aria-label={isShared ? 'Award link copied' : 'Copy direct link to this award'}
              title={isShared ? 'Award link copied!' : 'Copy direct link to this award'}
            >
              {isShared ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <Share2 size={15} aria-hidden="true" />
              )}
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close trophy spotlight"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className={styles.heroTop}>
            <div className={styles.emblemStage} aria-hidden="true">
              {item.podium && (
                <PodiumMedallionSvg
                  tier={item.podium.tier}
                  position={item.podium.finishPositionInClass}
                  iconStyle={iconStyle}
                  className={styles.emblem}
                />
              )}
              {item.dentistry && (
                <DentistryMedallionSvg
                  tier={item.dentistry.tier}
                  iconStyle={iconStyle}
                  className={styles.emblem}
                />
              )}
            </div>

            {item.isMarquee && (
              <span className={styles.marqueeBadge}>
                <Sparkles size={12} aria-hidden="true" />
                <span>Special Event</span>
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
                  <dt className={styles.telemetryLabel}>
                    {clubName?.trim() ? `${clubName.trim()} Team` : 'Team'}
                  </dt>
                  <dd className={styles.telemetryValue}>{item.teamName}</dd>
                </div>
              )}
              {trimmedCarClass && (
                <div className={styles.telemetryCell}>
                  <dt className={styles.telemetryLabel}>Car Class</dt>
                  <dd className={styles.telemetryValue}>
                    <Tooltip
                      content={item.carClassHoverTitle ?? ''}
                      disabled={!item.carClassHoverTitle}
                    >
                      <span tabIndex={item.carClassHoverTitle ? 0 : undefined}>
                        <span
                          className={styles.classDot}
                          style={{ backgroundColor: classAccent }}
                          aria-hidden="true"
                        />{' '}
                        <span>{trimmedCarClass}</span>
                      </span>
                    </Tooltip>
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
              linkToProfile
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
