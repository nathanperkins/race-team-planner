import type { ReactNode } from 'react'
import { useId } from 'react'
import styles from './Tooltip.module.css'

export type TooltipPosition = 'top' | 'bottom'

export interface TooltipProps {
  /** Tooltip body rendered inside the standardized bubble. */
  content: ReactNode
  /** Trigger element(s) that activate the tooltip on hover or focus-within. */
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

  return (
    <span className={wrapperClass}>
      {children}
      <span id={tooltipId} role="tooltip" className={bubbleClass}>
        {content}
      </span>
    </span>
  )
}
