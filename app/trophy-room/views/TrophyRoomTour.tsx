'use client'

import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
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
  const safeIndex = Math.max(0, Math.min(stepIndex, TROPHY_ROOM_TOUR_STEPS.length - 1))
  const step = TROPHY_ROOM_TOUR_STEPS[safeIndex]
  const isFirst = safeIndex === 0
  const isLast = safeIndex === TROPHY_ROOM_TOUR_STEPS.length - 1

  useEffect(() => {
    if (!open || !focusOnOpen) return
    cardRef.current?.focus({ preventScroll: true })
  }, [open, focusOnOpen])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return

    const el = document.querySelector<HTMLElement>(`[data-tour-target="${step.target}"]`)
    if (!el) return

    el.setAttribute('data-tour-active', 'true')
    if (typeof el.scrollIntoView === 'function') {
      try {
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'nearest',
        })
      } catch {
        // Ignore jsdom / unsupported options
      }
    }

    return () => {
      el.removeAttribute('data-tour-active')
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

  return (
    <aside
      ref={cardRef}
      tabIndex={-1}
      className={styles.tourCard}
      role="region"
      aria-label="Trophy Room walkthrough"
    >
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
  )
}
