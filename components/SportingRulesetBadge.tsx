'use client'

import { ExternalLink, Fuel, Info, Scale, Wrench } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  IRACING_SPORTING_RULESETS_DOC_URL,
  getSportingRulesetInfo,
  isNonDefaultSportingRuleset,
  type RulesetVisualTone,
} from '@/lib/sporting-ruleset'
import styles from './SportingRulesetBadge.module.css'

interface SportingRulesetPopoverProps {
  /** Stored Event.sportingRuleset value ('NONE', 'IMSA', 'NEC', ..., or null). */
  sportingRuleset: string | null | undefined
  /**
   * True for synced iRacing events (`Boolean(event.externalId)`).
   * When true and `sportingRuleset` is null, renders a muted "Unknown" stat item;
   * when false (manual custom event) and null, renders nothing.
   */
  isSyncedEvent: boolean
}

function getStatToneClasses(tone: RulesetVisualTone): {
  icon: string
  value: string
  badge: string
} {
  switch (tone) {
    case 'accent':
      return {
        icon: `${styles.statIcon} ${styles.statIconAccent}`,
        value: `${styles.statValue} ${styles.statValueAccent}`,
        badge: `${styles.popoverBadge} ${styles.popoverBadgeAccent}`,
      }
    case 'warning':
      return {
        icon: `${styles.statIcon} ${styles.statIconWarning}`,
        value: `${styles.statValue} ${styles.statValueWarning}`,
        badge: `${styles.popoverBadge} ${styles.popoverBadgeWarning}`,
      }
    case 'info':
      return {
        icon: `${styles.statIcon} ${styles.statIconInfo}`,
        value: `${styles.statValue} ${styles.statValueInfo}`,
        badge: `${styles.popoverBadge} ${styles.popoverBadgeInfo}`,
      }
    case 'muted':
      return {
        icon: `${styles.statIcon} ${styles.statIconMuted}`,
        value: `${styles.statValue} ${styles.statValueMuted}`,
        badge: styles.popoverBadge,
      }
    default:
      return {
        icon: styles.statIcon,
        value: styles.statValue,
        badge: styles.popoverBadge,
      }
  }
}

/**
 * Interactive Ruleset stat item & popover for Event Details (`EventDetailModal` Stats Bar).
 * Opens on hover on pointer devices and toggles on click/tap for touch & keyboard users,
 * containing a clickable link to the official iRacing Sporting Regulations support page.
 */
export function SportingRulesetStat({
  sportingRuleset,
  isSyncedEvent,
}: SportingRulesetPopoverProps) {
  const info = getSportingRulesetInfo(sportingRuleset)
  const [isOpen, setIsOpen] = useState(false)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const [alignRight, setAlignRight] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popoverId = useId()

  useEffect(() => {
    return () => {
      if (closeHoverTimerRef.current) {
        clearTimeout(closeHoverTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return

    const handleOutsidePress = (event: MouseEvent | TouchEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        setIsOpen(false)
        setPinnedOpen(false)
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const focusInside = Boolean(anchorRef.current?.contains(document.activeElement))
        event.stopPropagation()
        setIsOpen(false)
        setPinnedOpen(false)
        if (focusInside) {
          triggerRef.current?.focus()
        }
      }
    }

    document.addEventListener('mousedown', handleOutsidePress)
    document.addEventListener('touchstart', handleOutsidePress, { passive: true })
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutsidePress)
      document.removeEventListener('touchstart', handleOutsidePress)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  if (!info.isKnown && !isSyncedEvent) {
    return null
  }

  const toneClasses = getStatToneClasses(info.tone)

  const updateHorizontalAlignment = () => {
    if (typeof window === 'undefined' || !anchorRef.current) return
    const rect = anchorRef.current.getBoundingClientRect()
    const container =
      anchorRef.current.closest('[role="dialog"]') ?? anchorRef.current.parentElement
    const containerRight = container ? container.getBoundingClientRect().right : window.innerWidth
    const maxRight = Math.min(window.innerWidth, containerRight) - 16
    setAlignRight(rect.left + 340 > maxRight && rect.right - 340 >= 16)
  }

  const handleMouseEnter = () => {
    if (closeHoverTimerRef.current) {
      clearTimeout(closeHoverTimerRef.current)
      closeHoverTimerRef.current = null
    }
    updateHorizontalAlignment()
    setIsOpen(true)
  }

  const handleMouseLeave = () => {
    if (pinnedOpen) return
    closeHoverTimerRef.current = setTimeout(() => {
      setIsOpen(false)
    }, 120)
  }

  const handleClick = () => {
    if (pinnedOpen && isOpen) {
      setPinnedOpen(false)
      setIsOpen(false)
    } else {
      updateHorizontalAlignment()
      setPinnedOpen(true)
      setIsOpen(true)
    }
  }

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocus = event.relatedTarget as Node | null
    if (nextFocus && anchorRef.current?.contains(nextFocus)) return
    setIsOpen(false)
    setPinnedOpen(false)
  }

  const showHeaderBadge = Boolean(info.code && (info.isDefault || info.label !== info.code))

  return (
    <div
      ref={anchorRef}
      className={styles.popoverAnchor}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onBlur={handleBlur}
    >
      <button
        ref={triggerRef}
        type="button"
        className={styles.statTrigger}
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        aria-label={`Sporting ruleset: ${info.label}. Click for pit stop and fuel details.`}
        onClick={handleClick}
      >
        <Scale size={18} className={toneClasses.icon} aria-hidden="true" />
        <div className={styles.statTextGroup}>
          <span className={styles.statLabel}>Ruleset</span>
          <span className={styles.statValueRow}>
            <span className={toneClasses.value}>{info.shortLabel}</span>
            <Info size={13} className={styles.infoIcon} aria-hidden="true" />
          </span>
        </div>
      </button>

      {isOpen && (
        <div
          id={popoverId}
          role="region"
          aria-label={`${info.label} sporting regulations`}
          className={`${styles.popover} ${alignRight ? styles.popoverAlignRight : ''}`}
        >
          <div className={styles.popoverHeader}>
            <h4 className={styles.popoverTitle}>
              <Scale size={14} aria-hidden="true" />
              {info.label}
            </h4>
            {showHeaderBadge && (
              <span className={toneClasses.badge}>{info.isDefault ? 'Default' : info.code}</span>
            )}
          </div>

          <div className={styles.popoverFacts}>
            <div className={styles.factRow}>
              <Wrench size={14} className={styles.factIcon} aria-hidden="true" />
              <span>
                <span className={styles.factLabel}>Tires + Fuel: </span>
                <span className={styles.factValue}>{info.pitOrderLabel}</span>
              </span>
            </div>
            <div className={styles.factRow}>
              <Fuel
                size={14}
                className={`${styles.factIcon} ${
                  info.fuelRate === 'slow' ? styles.factIconWarning : ''
                }`}
                aria-hidden="true"
              />
              <span>
                <span className={styles.factLabel}>Fuel Rate: </span>
                <span className={styles.factValue}>{info.fuelRateLabel}</span>
              </span>
            </div>
          </div>

          {info.notes.length > 0 && (
            <ul className={styles.notesList}>
              {info.notes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          )}

          <div className={styles.docLinkRow}>
            <a
              href={IRACING_SPORTING_RULESETS_DOC_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.docLink}
            >
              iRacing Sporting Regulations Guide
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}

interface SportingRulesetCardPillProps {
  sportingRuleset: string | null | undefined
}

function getPillToneClass(tone: RulesetVisualTone): string {
  switch (tone) {
    case 'accent':
      return styles.cardPillAccent
    case 'warning':
      return styles.cardPillWarning
    case 'info':
      return styles.cardPillInfo
    default:
      return styles.cardPillDefault
  }
}

/**
 * Compact non-interactive ruleset pill for Upcoming Event cards (rendered only
 * for non-default rulesets so cards stay clean and buttons are never nested).
 */
export function SportingRulesetCardPill({ sportingRuleset }: SportingRulesetCardPillProps) {
  if (!isNonDefaultSportingRuleset(sportingRuleset)) {
    return null
  }

  const info = getSportingRulesetInfo(sportingRuleset)
  const tooltipText = `${info.label}: ${info.pitOrderLabel} • ${info.fuelRateLabel}`

  return (
    <Tooltip content={tooltipText} className={styles.cardPillTooltip} multiline>
      <span className={`${styles.cardPill} ${getPillToneClass(info.tone)}`}>
        <Scale size={11} aria-hidden="true" />
        <span className={styles.srOnly}>Ruleset: {info.label}</span>
        <span aria-hidden="true">{info.shortLabel}</span>
      </span>
    </Tooltip>
  )
}
