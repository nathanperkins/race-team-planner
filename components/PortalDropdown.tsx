'use client'

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

const VIEWPORT_MARGIN = 8
const DEFAULT_OFFSET = 6
const DEFAULT_FLIP_THRESHOLD = 220
const DEFAULT_MAX_HEIGHT = 360
const DEFAULT_Z_INDEX = 1350

export interface PortalDropdownProps {
  /** Whether the dropdown menu is currently open. */
  isOpen: boolean
  /** Trigger element or wrapper used to anchor the floating menu. */
  anchorRef: RefObject<HTMLElement | null>
  /** Optional callback invoked on outside click or Escape key. */
  onClose?: () => void
  /** Optional className applied to the portaled menu container. */
  className?: string
  /** Optional extra className added when the menu flips upward above the trigger. */
  upClassName?: string
  /** Optional element ID forwarded to the menu container (e.g., for aria-controls). */
  id?: string
  /** Optional ARIA role forwarded to the menu container (e.g., 'menu' or 'listbox'). */
  role?: string
  /** Optional accessible label forwarded to the menu container. */
  ariaLabel?: string
  /** Horizontal alignment relative to the anchor element. Defaults to 'left'. */
  align?: 'left' | 'right'
  /** Match the anchor's width (at least minWidth if specified). Defaults to true. */
  matchWidth?: boolean
  /** Minimum width in pixels for the menu container. */
  minWidth?: number
  /** Vertical gap in pixels between the anchor and menu. Defaults to 6. */
  offset?: number
  /** Minimum viewport space below the trigger before flipping upward. Defaults to 220. */
  flipThreshold?: number
  /** Preferred maximum height in pixels before scrolling. Defaults to 360. */
  desiredMaxHeight?: number
  /** Stack order for the fixed portal container. Defaults to 1350 (above modals 1000-1200, below WarningDialog 1400). */
  zIndex?: number
  /** Apply overflow-y: auto and maxHeight directly to the menu container. Defaults to true. */
  scrollable?: boolean
  /** Whether clicking outside both anchorRef and the menu invokes onClose. Defaults to true. */
  closeOnClickOutside?: boolean
  /** Whether pressing Escape invokes onClose and stops propagation. Defaults to true. */
  closeOnEscape?: boolean
  /** Optional mouseDown handler (e.g. preventDefault on combobox listboxes to keep input focused). */
  onMouseDown?: MouseEventHandler<HTMLDivElement>
  /** HTML tag for the portaled menu container. Defaults to 'div'. */
  as?: 'div' | 'ul'
  /** Dropdown menu contents. */
  children: ReactNode
}

interface FloatingPosition {
  style: CSSProperties
  placement: 'down' | 'up'
}

function computeFloatingPosition(
  anchorRect: DOMRect,
  options: {
    align: 'left' | 'right'
    matchWidth: boolean
    minWidth?: number
    offset: number
    flipThreshold: number
    desiredMaxHeight: number
    zIndex: number
    scrollable: boolean
  }
): FloatingPosition {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  const spaceBelow = viewportHeight - anchorRect.bottom - options.offset - VIEWPORT_MARGIN
  const spaceAbove = anchorRect.top - options.offset - VIEWPORT_MARGIN
  const shouldFlipUp = spaceBelow < options.flipThreshold && spaceAbove > spaceBelow

  const maxAllowedWidth = Math.max(120, viewportWidth - VIEWPORT_MARGIN * 2)
  const resolvedWidth = options.matchWidth
    ? Math.min(Math.max(anchorRect.width, options.minWidth ?? 0), maxAllowedWidth)
    : undefined

  const estimatedWidth = resolvedWidth ?? options.minWidth ?? anchorRect.width
  const horizontalStyle: CSSProperties =
    options.align === 'right'
      ? anchorRect.right - estimatedWidth >= VIEWPORT_MARGIN
        ? {
            left: 'auto',
            right: Math.max(VIEWPORT_MARGIN, viewportWidth - anchorRect.right),
          }
        : {
            left: VIEWPORT_MARGIN,
            right: 'auto',
          }
      : {
          left: Math.min(
            Math.max(VIEWPORT_MARGIN, anchorRect.left),
            Math.max(VIEWPORT_MARGIN, viewportWidth - estimatedWidth - VIEWPORT_MARGIN)
          ),
          right: 'auto',
        }

  const availableVertical = shouldFlipUp ? spaceAbove : spaceBelow
  const resolvedMaxHeight = Math.max(120, Math.min(options.desiredMaxHeight, availableVertical))

  const verticalStyle: CSSProperties = shouldFlipUp
    ? {
        top: 'auto',
        bottom: Math.max(VIEWPORT_MARGIN, viewportHeight - anchorRect.top + options.offset),
      }
    : {
        top: Math.min(viewportHeight - VIEWPORT_MARGIN, anchorRect.bottom + options.offset),
        bottom: 'auto',
      }

  const style: CSSProperties = {
    position: 'fixed',
    zIndex: options.zIndex,
    marginTop: 0,
    marginBottom: 0,
    ...horizontalStyle,
    ...verticalStyle,
    ...(resolvedWidth !== undefined ? { width: resolvedWidth, minWidth: 0 } : {}),
    ...(!options.matchWidth && options.minWidth !== undefined
      ? { minWidth: Math.min(options.minWidth, maxAllowedWidth) }
      : {}),
    ...(options.scrollable ? { maxHeight: resolvedMaxHeight, overflowY: 'auto' } : {}),
  }

  return {
    style,
    placement: shouldFlipUp ? 'up' : 'down',
  }
}

export default function PortalDropdown({
  isOpen,
  anchorRef,
  onClose,
  className,
  upClassName,
  id,
  role,
  ariaLabel,
  align = 'left',
  matchWidth = true,
  minWidth,
  offset = DEFAULT_OFFSET,
  flipThreshold = DEFAULT_FLIP_THRESHOLD,
  desiredMaxHeight = DEFAULT_MAX_HEIGHT,
  zIndex = DEFAULT_Z_INDEX,
  scrollable = true,
  closeOnClickOutside = true,
  closeOnEscape = true,
  onMouseDown,
  as = 'div',
  children,
}: PortalDropdownProps) {
  const menuRef = useRef<HTMLElement>(null)
  const [floating, setFloating] = useState<FloatingPosition | null>(null)

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    setFloating(
      computeFloatingPosition(rect, {
        align,
        matchWidth,
        minWidth,
        offset,
        flipThreshold,
        desiredMaxHeight,
        zIndex,
        scrollable,
      })
    )
  }, [
    anchorRef,
    align,
    matchWidth,
    minWidth,
    offset,
    flipThreshold,
    desiredMaxHeight,
    zIndex,
    scrollable,
  ])

  useLayoutEffect(() => {
    if (!isOpen) return
    updatePosition()
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen) return

    const handleReposition = () => {
      updatePosition()
    }

    window.addEventListener('resize', handleReposition)
    window.addEventListener('scroll', handleReposition, true)
    return () => {
      window.removeEventListener('resize', handleReposition)
      window.removeEventListener('scroll', handleReposition, true)
    }
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen || !closeOnClickOutside || !onClose) return

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (anchorRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      onClose()
    }

    document.addEventListener('mousedown', handleMouseDown)
    return () => document.removeEventListener('mousedown', handleMouseDown)
  }, [isOpen, closeOnClickOutside, onClose, anchorRef])

  useEffect(() => {
    if (!isOpen || !closeOnEscape || !onClose) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [isOpen, closeOnEscape, onClose])

  if (!isOpen || typeof document === 'undefined') {
    return null
  }

  const fallbackStyle: CSSProperties = {
    position: 'fixed',
    zIndex,
    marginTop: 0,
    marginBottom: 0,
    ...(scrollable ? { maxHeight: desiredMaxHeight, overflowY: 'auto' } : {}),
  }

  const combinedClassName = [
    className ?? '',
    floating?.placement === 'up' && upClassName ? upClassName : '',
  ]
    .filter(Boolean)
    .join(' ')

  if (as === 'ul') {
    return createPortal(
      <ul
        ref={menuRef as RefObject<HTMLUListElement>}
        id={id}
        role={role}
        aria-label={ariaLabel}
        className={combinedClassName || undefined}
        style={floating?.style ?? fallbackStyle}
        onMouseDown={onMouseDown as MouseEventHandler<HTMLUListElement> | undefined}
      >
        {children}
      </ul>,
      document.body
    )
  }

  return createPortal(
    <div
      ref={menuRef as RefObject<HTMLDivElement>}
      id={id}
      role={role}
      aria-label={ariaLabel}
      className={combinedClassName || undefined}
      style={floating?.style ?? fallbackStyle}
      onMouseDown={onMouseDown}
    >
      {children}
    </div>,
    document.body
  )
}
