'use client'

import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import styles from './TrophyRoomTour.module.css'

export const TROPHY_ROOM_TOUR_STORAGE_KEY = 'srg:trophy-room:tour-seen:v1'

export type TrophyRoomTourTarget = 'timeframe' | 'filters' | 'views' | 'showcase'

export interface TrophyRoomTourStep {
  target: TrophyRoomTourTarget
  title: string
  description: string
}

export const TROPHY_ROOM_TOUR_STEPS: readonly TrophyRoomTourStep[] = [
  {
    target: 'timeframe',
    title: 'Timeframe & Seasons',
    description:
      'Switch between a rolling window (90d, 6m, 1y, 2y), All Time, or any iRacing year and season to browse awards from that era.',
  },
  {
    target: 'filters',
    title: 'Filters, Quick Stats & Dentistry Awards',
    description:
      'Filter by My Trophies, type, tier, class, or search — or click the stat pills below to jump straight to those awards. Dentistry Awards honor clean races (Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr, rounded up to 5 min).',
  },
  {
    target: 'views',
    title: 'Three Views & View Options',
    description:
      'Switch between Metallic Plaques, Heritage Wall, and Clubhouse Wall. Expand View Options to customize surfaces, borders, shelves, jitter, and labels — saved per view in your browser.',
  },
  {
    target: 'showcase',
    title: 'Hover, Click & Share',
    description:
      'Hover awards on the Clubhouse Wall for quick stats, or click any award to inspect full race results, linked driver profiles, Discord summary copy, and a direct share link.',
  },
] as const

const tourSeenListeners = new Set<() => void>()

export function subscribeTrophyRoomTourSeen(onStoreChange: () => void): () => void {
  tourSeenListeners.add(onStoreChange)
  if (typeof window === 'undefined') {
    return () => {
      tourSeenListeners.delete(onStoreChange)
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === TROPHY_ROOM_TOUR_STORAGE_KEY) {
      onStoreChange()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    tourSeenListeners.delete(onStoreChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function readTrophyRoomTourSeen(): boolean {
  if (typeof window === 'undefined') return true
  try {
    return window.localStorage.getItem(TROPHY_ROOM_TOUR_STORAGE_KEY) === '1'
  } catch {
    return true
  }
}

export function getServerTrophyRoomTourSeen(): boolean {
  return true
}

export function markTrophyRoomTourSeen(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TROPHY_ROOM_TOUR_STORAGE_KEY, '1')
  } catch {
    // Ignore storage errors (private mode / blocked storage)
  }
  for (const listener of tourSeenListeners) {
    listener()
  }
}

interface SpotlightRect {
  top: number
  left: number
  width: number
  height: number
}

interface TourAnchorLayout {
  spot: SpotlightRect
  placement: 'below' | 'above' | 'docked'
  cardTop: number
  cardLeft: number
  cardWidth: number
  arrowLeft: number
}

const SPOTLIGHT_PADDING = 8
const POPOVER_GAP = 14
const VIEWPORT_MARGIN = 12
const MOBILE_BREAKPOINT_PX = 768
const MOBILE_HEADER_CLEARANCE = 68
const MAX_CARD_WIDTH = 390
const FALLBACK_CARD_HEIGHT = 210

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function layoutsEqual(a: TourAnchorLayout | null, b: TourAnchorLayout | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.placement === b.placement &&
    a.cardTop === b.cardTop &&
    a.cardLeft === b.cardLeft &&
    a.cardWidth === b.cardWidth &&
    a.arrowLeft === b.arrowLeft &&
    a.spot.top === b.spot.top &&
    a.spot.left === b.spot.left &&
    a.spot.width === b.spot.width &&
    a.spot.height === b.spot.height
  )
}

function resolveSpotlightElement(
  target: TrophyRoomTourTarget,
  container: HTMLElement
): HTMLElement {
  if (target === 'showcase') {
    const firstAward = container.querySelector<HTMLElement>(
      'article, [data-testid="clubhouse-wall-view"]'
    )
    if (firstAward) return firstAward
  }
  return container
}

function computeTourLayout(
  target: TrophyRoomTourTarget,
  spotlightEl: HTMLElement,
  cardEl: HTMLElement | null
): TourAnchorLayout | null {
  if (typeof window === 'undefined') return null
  const rect = spotlightEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null

  const vw = window.innerWidth
  const vh = window.innerHeight
  const topInset = vw <= MOBILE_BREAKPOINT_PX ? MOBILE_HEADER_CLEARANCE : VIEWPORT_MARGIN

  // If the target has scrolled completely outside the visible viewport, fall back cleanly to docked card
  if (
    rect.bottom <= topInset ||
    rect.top >= vh - VIEWPORT_MARGIN ||
    rect.right <= 0 ||
    rect.left >= vw
  ) {
    return null
  }

  // Intersect the padded target rect with visible viewport bounds before capping tall showcase height
  const rawTop = rect.top - SPOTLIGHT_PADDING
  const rawBottom = rect.bottom + SPOTLIGHT_PADDING
  const rawLeft = rect.left - SPOTLIGHT_PADDING
  const rawRight = rect.right + SPOTLIGHT_PADDING

  const spotTop = Math.max(topInset, Math.round(rawTop))
  const intersectedBottom = Math.min(vh - VIEWPORT_MARGIN, Math.round(rawBottom))
  const maxSpotHeight =
    target === 'showcase'
      ? Math.max(240, Math.round(vh * 0.44))
      : Math.max(48, vh - topInset - VIEWPORT_MARGIN)
  const spotHeight = Math.min(intersectedBottom - spotTop, maxSpotHeight)

  const spotLeft = Math.max(VIEWPORT_MARGIN, Math.round(rawLeft))
  const intersectedRight = Math.min(vw - VIEWPORT_MARGIN, Math.round(rawRight))
  const spotWidth = intersectedRight - spotLeft

  if (spotWidth <= 0 || spotHeight <= 0) {
    return null
  }

  const spot: SpotlightRect = {
    top: spotTop,
    left: spotLeft,
    width: spotWidth,
    height: spotHeight,
  }

  const cardWidth = Math.min(MAX_CARD_WIDTH, vw - VIEWPORT_MARGIN * 2)
  const measuredHeight = cardEl?.offsetHeight || FALLBACK_CARD_HEIGHT
  const spotCenterX = spot.left + spot.width / 2

  // Align card center with target center, clamped cleanly inside viewport bounds
  const cardLeft = clamp(
    Math.round(spotCenterX - cardWidth / 2),
    VIEWPORT_MARGIN,
    Math.max(VIEWPORT_MARGIN, vw - cardWidth - VIEWPORT_MARGIN)
  )
  const arrowLeft = clamp(Math.round(spotCenterX - cardLeft), 24, Math.max(24, cardWidth - 24))

  const spaceBelow = vh - (spot.top + spot.height) - VIEWPORT_MARGIN
  const spaceAbove = spot.top - topInset

  if (spaceBelow >= measuredHeight + POPOVER_GAP) {
    return {
      spot,
      placement: 'below',
      cardTop: Math.round(spot.top + spot.height + POPOVER_GAP),
      cardLeft,
      cardWidth,
      arrowLeft,
    }
  }

  if (spaceAbove >= measuredHeight + POPOVER_GAP) {
    return {
      spot,
      placement: 'above',
      cardTop: Math.round(spot.top - POPOVER_GAP - measuredHeight),
      cardLeft,
      cardWidth,
      arrowLeft,
    }
  }

  return {
    spot,
    placement: 'docked',
    cardTop: Math.max(topInset, vh - measuredHeight - VIEWPORT_MARGIN),
    cardLeft,
    cardWidth,
    arrowLeft,
  }
}

interface TrophyRoomTourProps {
  open: boolean
  stepIndex: number
  /** When true (e.g. explicitly launched via Tour button), move focus into the tour card. */
  focusOnOpen?: boolean
  onStepChange: (nextStep: number) => void
  onClose: () => void
}

export default function TrophyRoomTour({
  open,
  stepIndex,
  focusOnOpen = false,
  onStepChange,
  onClose,
}: TrophyRoomTourProps) {
  const cardRef = useRef<HTMLElement | null>(null)
  const [anchorLayout, setAnchorLayout] = useState<TourAnchorLayout | null>(null)
  const [prevOpen, setPrevOpen] = useState(open)

  // Clear cached coordinates on close so reopening never flashes a stale spotlight position
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open && anchorLayout !== null) {
      setAnchorLayout(null)
    }
  }

  const safeIndex = Math.max(0, Math.min(stepIndex, TROPHY_ROOM_TOUR_STEPS.length - 1))
  const step = TROPHY_ROOM_TOUR_STEPS[safeIndex]
  const isFirst = safeIndex === 0
  const isLast = safeIndex === TROPHY_ROOM_TOUR_STEPS.length - 1

  useEffect(() => {
    if (!open || !focusOnOpen) return
    cardRef.current?.focus({ preventScroll: true })
  }, [open, focusOnOpen])

  useEffect(() => {
    if (!open || typeof document === 'undefined' || typeof window === 'undefined') return

    let rafId = 0
    let activeEl: HTMLElement | null = null

    const clearActiveAttr = () => {
      if (activeEl) {
        activeEl.removeAttribute('data-tour-active')
        activeEl.removeAttribute('data-tour-spotlight')
        activeEl = null
      }
    }

    const bindTarget = (shouldScroll: boolean): HTMLElement | null => {
      const container = document.querySelector<HTMLElement>(`[data-tour-target="${step.target}"]`)
      if (!container) {
        clearActiveAttr()
        return null
      }

      const nextEl = resolveSpotlightElement(step.target, container)
      if (nextEl !== activeEl) {
        clearActiveAttr()
        activeEl = nextEl
        activeEl.setAttribute('data-tour-active', 'true')
        if (shouldScroll && typeof activeEl.scrollIntoView === 'function') {
          try {
            const prefersReducedMotion =
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches
            activeEl.scrollIntoView({
              behavior: prefersReducedMotion ? 'auto' : 'smooth',
              block: step.target === 'showcase' ? 'center' : 'nearest',
            })
          } catch {
            // Ignore jsdom / unsupported options
          }
        }
      }
      return activeEl
    }

    const initialTarget = bindTarget(true)

    const scheduleMeasure = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const currentEl = activeEl && activeEl.isConnected ? activeEl : bindTarget(false)
        if (!currentEl) {
          setAnchorLayout((prev) => (prev === null ? prev : null))
          return
        }
        const nextLayout = computeTourLayout(step.target, currentEl, cardRef.current)
        if (nextLayout) {
          currentEl.setAttribute('data-tour-spotlight', 'true')
        } else {
          currentEl.removeAttribute('data-tour-spotlight')
        }
        setAnchorLayout((prev) => (layoutsEqual(prev, nextLayout) ? prev : nextLayout))
      })
    }

    scheduleMeasure()
    const settleTimer = window.setTimeout(scheduleMeasure, 340)

    window.addEventListener('resize', scheduleMeasure, { passive: true })
    window.addEventListener('scroll', scheduleMeasure, { passive: true, capture: true })
    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleMeasure) : null
    if (initialTarget) {
      resizeObserver?.observe(initialTarget)
    }
    const container = document.querySelector<HTMLElement>(`[data-tour-target="${step.target}"]`)
    if (container && container !== initialTarget) {
      resizeObserver?.observe(container)
    }
    if (cardRef.current) {
      resizeObserver?.observe(cardRef.current)
    }

    return () => {
      cancelAnimationFrame(rafId)
      window.clearTimeout(settleTimer)
      window.removeEventListener('resize', scheduleMeasure)
      window.removeEventListener('scroll', scheduleMeasure, true)
      resizeObserver?.disconnect()
      clearActiveAttr()
    }
  }, [open, step.target])

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  const cardInlineStyle: CSSProperties | undefined = anchorLayout
    ? {
        top: `${anchorLayout.cardTop}px`,
        left: `${anchorLayout.cardLeft}px`,
        right: 'auto',
        bottom: 'auto',
        width: `${anchorLayout.cardWidth}px`,
      }
    : undefined

  return (
    <>
      {anchorLayout && (
        <div className={styles.tourOverlay} aria-hidden="true" data-testid="tour-spotlight-overlay">
          <div
            className={styles.tourSpotlight}
            style={{
              top: `${anchorLayout.spot.top}px`,
              left: `${anchorLayout.spot.left}px`,
              width: `${anchorLayout.spot.width}px`,
              height: `${anchorLayout.spot.height}px`,
            }}
          />
        </div>
      )}

      <aside
        ref={cardRef}
        tabIndex={-1}
        className={`${styles.tourCard} ${anchorLayout ? styles.tourCardAnchored : ''}`}
        style={cardInlineStyle}
        role="region"
        aria-label="Trophy Room walkthrough"
        data-tour-placement={anchorLayout?.placement ?? 'docked'}
      >
        {anchorLayout && anchorLayout.placement === 'below' && (
          <span
            className={`${styles.tourArrow} ${styles.tourArrowTop}`}
            style={{ left: `${anchorLayout.arrowLeft}px` }}
            aria-hidden="true"
          />
        )}
        {anchorLayout && anchorLayout.placement === 'above' && (
          <span
            className={`${styles.tourArrow} ${styles.tourArrowBottom}`}
            style={{ left: `${anchorLayout.arrowLeft}px` }}
            aria-hidden="true"
          />
        )}

        <div className={styles.header}>
          <div className={styles.kicker}>
            <Compass size={14} aria-hidden="true" />
            <span>
              Quick Tour · Step {safeIndex + 1} of {TROPHY_ROOM_TOUR_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close Trophy Room tour"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div aria-live="polite" aria-atomic="true">
          <h2 className={styles.title}>{step.title}</h2>
          <p className={styles.description}>{step.description}</p>
        </div>

        <div className={styles.footer}>
          <div className={styles.dots} aria-hidden="true">
            {TROPHY_ROOM_TOUR_STEPS.map((s, idx) => (
              <span
                key={s.target}
                className={`${styles.dot} ${idx === safeIndex ? styles.dotActive : ''}`}
              />
            ))}
          </div>

          <div className={styles.actions}>
            <button type="button" className={styles.skipButton} onClick={onClose}>
              Skip
            </button>
            {!isFirst && (
              <button
                type="button"
                className={styles.navButton}
                onClick={() => onStepChange(safeIndex - 1)}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => {
                if (isLast) {
                  onClose()
                } else {
                  onStepChange(safeIndex + 1)
                }
              }}
            >
              <span>{isLast ? 'Done' : 'Next'}</span>
              {!isLast && <ArrowRight size={13} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
