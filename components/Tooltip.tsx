'use client'

import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { useEffect, useId, useState } from 'react'
import styles from './Tooltip.module.css'

export type TooltipPosition = 'top' | 'bottom'

export interface TooltipProps {
  /** Tooltip body rendered inside the standardized bubble. */
  content: ReactNode
  /** Trigger element(s) that activate the tooltip on hover or keyboard focus-visible. */
  children: ReactNode
  /** Preferred placement relative to the trigger. Defaults to `'top'`. */
  position?: TooltipPosition
  /** Optional explicit ID for the tooltip element (e.g. to link via `aria-describedby`). */
  id?: string
  /** When true, renders `children` directly without a tooltip wrapper or bubble. */
  disabled?: boolean
  /** Allow multi-line wrapping up to a compact max-width for longer helper text. */
  multiline?: boolean
  /** Stretch the wrapper to full width (useful when wrapping full-width buttons). */
  fullWidth?: boolean
  /** Optional extra className applied to the wrapper element. */
  className?: string
}

const INTERACTIVE_TRIGGER_SELECTOR =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), label'

function isEnabledInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  // Intentionally allow `.closest()` to match enclosing card buttons (e.g. badges inside an event card button)
  const matched = target.closest(INTERACTIVE_TRIGGER_SELECTOR)
  if (!matched) return false
  if (matched instanceof HTMLLabelElement) {
    const control = matched.control as { disabled?: boolean } | null
    if (control?.disabled) return false
  }
  return true
}

export default function Tooltip({
  content,
  children,
  position = 'top',
  id,
  disabled = false,
  multiline = false,
  fullWidth = false,
  className,
}: TooltipProps) {
  const generatedId = useId()
  const [dismissed, setDismissed] = useState(false)
  const [hovered, setHovered] = useState(false)

  // WCAG 1.4.13: allow Escape to dismiss a tooltip while hovered even without keyboard focus
  useEffect(() => {
    if (!hovered || dismissed) return
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDismissed(true)
      }
    }
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => window.removeEventListener('keydown', handleWindowKeyDown)
  }, [hovered, dismissed])

  if (disabled || content === null || content === undefined || content === '') {
    return <>{children}</>
  }

  const tooltipId = id ?? generatedId
  const wrapperClass = [styles.wrapper, fullWidth ? styles.fullWidth : '', className ?? '']
    .filter(Boolean)
    .join(' ')
  const bubbleClass = [
    styles.tooltip,
    position === 'bottom' ? styles.bottom : styles.top,
    multiline ? styles.multiline : '',
  ]
    .filter(Boolean)
    .join(' ')

  const handleClick = (event: MouseEvent<HTMLSpanElement>) => {
    if (isEnabledInteractiveTarget(event.target)) {
      setDismissed(true)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Escape') {
      setDismissed(true)
    }
  }

  const handleMouseEnter = () => {
    setHovered(true)
    if (dismissed) {
      setDismissed(false)
    }
  }

  const handleMouseLeave = () => {
    setHovered(false)
    if (dismissed) {
      setDismissed(false)
    }
  }

  const handleBlur = (event: FocusEvent<HTMLSpanElement>) => {
    // Avoid resurfacing a click-dismissed tooltip if focus shifted programmatically while still hovered
    let stillHovered = hovered
    try {
      if (event.currentTarget.matches(':hover')) {
        stillHovered = true
      }
    } catch {
      // Ignore selector errors in minimal DOM environments
    }
    if (!stillHovered && dismissed) {
      setDismissed(false)
    }
  }

  return (
    <span
      className={wrapperClass}
      data-dismissed={dismissed ? 'true' : undefined}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      {children}
      <span id={tooltipId} role="tooltip" className={bubbleClass}>
        {content}
      </span>
    </span>
  )
}
