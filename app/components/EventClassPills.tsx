'use client'

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import styles from '../events/events.module.css'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export const DEFAULT_INITIAL_VISIBLE_COUNT = 3
const SUBPIXEL_EPSILON = 0.5

export interface ClassPillsLayoutResult {
  visibleCount: number
  isSingleOverflow: boolean
}

export interface ClassPillsMetrics {
  chromeWidth: number
  itemWidths: number[]
  separatorWidth: number
  moreWidthSingleDigit: number
  moreWidthDoubleDigit: number
  moreWidthsByCount?: ReadonlyMap<number, number>
}

interface FontMetricsCacheEntry {
  chromeWidth: number | null
  separatorWidth: number | null
  moreWidthSingleDigit: number | null
  moreWidthDoubleDigit: number | null
  moreWidthsByCount: Map<number, number>
  itemWidths: Map<string, number>
}

type ResizeCallback = (width: number) => void

const metricsCache = new Map<string, FontMetricsCacheEntry>()
let lastClearedFontsReady: Promise<unknown> | null = null

let sharedResizeObserver: ResizeObserver | null = null
let sharedResizeObserverCtor: typeof ResizeObserver | null = null
const observedElements = new WeakMap<Element, ResizeCallback>()
let observedCount = 0

export function resetClassPillsMetricsCache(): void {
  metricsCache.clear()
  lastClearedFontsReady = null
}

function observeSlotResize(el: Element, callback: ResizeCallback): () => void {
  const CurrentResizeObserver = typeof ResizeObserver === 'function' ? ResizeObserver : null

  if (!CurrentResizeObserver) {
    const handleResize = () => callback(0)
    window.addEventListener('resize', handleResize, { passive: true })
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }

  if (!sharedResizeObserver || sharedResizeObserverCtor !== CurrentResizeObserver) {
    sharedResizeObserver?.disconnect()
    sharedResizeObserverCtor = CurrentResizeObserver
    sharedResizeObserver = new CurrentResizeObserver((entries) => {
      for (const entry of entries) {
        const cb = observedElements.get(entry.target)
        if (cb) {
          cb(entry.contentRect?.width ?? 0)
        }
      }
    })
  }

  const observer = sharedResizeObserver
  observedElements.set(el, callback)
  observedCount += 1
  observer.observe(el)

  return () => {
    if (observedElements.get(el) === callback) {
      observedElements.delete(el)
    }
    observer.unobserve(el)
    observedCount = Math.max(0, observedCount - 1)
    if (observedCount === 0 && sharedResizeObserver === observer) {
      observer.disconnect()
      sharedResizeObserver = null
      sharedResizeObserverCtor = null
    }
  }
}

export function computeClassPillsLayout({
  availableWidth,
  chromeWidth,
  itemWidths,
  separatorWidth,
  moreWidthSingleDigit,
  moreWidthDoubleDigit,
  moreWidthsByCount,
}: ClassPillsMetrics & { availableWidth: number }): ClassPillsLayoutResult {
  const count = itemWidths.length
  if (count === 0) {
    return { visibleCount: 0, isSingleOverflow: false }
  }

  const budget = availableWidth + SUBPIXEL_EPSILON

  // 1. Check whether all class names fit cleanly without a +N overflow badge.
  let totalAllWidth = chromeWidth
  for (let i = 0; i < count; i++) {
    if (i > 0) totalAllWidth += separatorWidth
    totalAllWidth += itemWidths[i] ?? 0
  }
  if (totalAllWidth <= budget) {
    return { visibleCount: count, isSingleOverflow: false }
  }

  // 2. A single class name that exceeds the container falls back to ellipsis + tooltip.
  if (count === 1) {
    return { visibleCount: 1, isSingleOverflow: true }
  }

  // 3. Otherwise fit as many complete class names as possible alongside the +N badge.
  let prefixWidth = chromeWidth
  let bestFit = 0
  for (let k = 1; k < count; k++) {
    if (k > 1) prefixWidth += separatorWidth
    prefixWidth += itemWidths[k - 1] ?? 0
    const hiddenCount = count - k
    const moreWidth =
      hiddenCount >= 100
        ? (moreWidthsByCount?.get(hiddenCount) ??
          moreWidthsByCount?.get(count - 1) ??
          moreWidthDoubleDigit)
        : hiddenCount >= 10
          ? moreWidthDoubleDigit
          : moreWidthSingleDigit
    if (prefixWidth + moreWidth <= budget) {
      bestFit = k
    }
  }

  if (bestFit >= 1) {
    return { visibleCount: bestFit, isSingleOverflow: false }
  }

  // 4. Even 1 class + the +N badge exceeds available width: truncate only that single class.
  return { visibleCount: 1, isSingleOverflow: true }
}

function parsePixelValue(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function measureElementOuterWidth(el: HTMLElement): number {
  const rectWidth = el.getBoundingClientRect().width
  const style = window.getComputedStyle(el)
  return rectWidth + parsePixelValue(style.marginLeft) + parsePixelValue(style.marginRight)
}

function measureChromeWidthFromStyle(style: CSSStyleDeclaration): number {
  return (
    parsePixelValue(style.paddingLeft) +
    parsePixelValue(style.paddingRight) +
    parsePixelValue(style.borderLeftWidth) +
    parsePixelValue(style.borderRightWidth)
  )
}

function getOrCreateCacheEntry(fontSignature: string): FontMetricsCacheEntry {
  let entry = metricsCache.get(fontSignature)
  if (!entry) {
    entry = {
      chromeWidth: null,
      separatorWidth: null,
      moreWidthSingleDigit: null,
      moreWidthDoubleDigit: null,
      moreWidthsByCount: new Map(),
      itemWidths: new Map(),
    }
    metricsCache.set(fontSignature, entry)
  }
  return entry
}

function resolveClassPillsMetrics(
  slotEl: HTMLElement,
  pillsEl: HTMLElement | null,
  classNames: string[]
): ClassPillsMetrics | null {
  if (classNames.length === 0) return null

  const styleTarget = pillsEl ?? slotEl
  const baseStyle = window.getComputedStyle(styleTarget)
  const fontSignature = `${baseStyle.fontSize}|${baseStyle.fontWeight}|${baseStyle.fontFamily}`
  const entry = getOrCreateCacheEntry(fontSignature)

  const maxHidden = classNames.length - 1
  const needsChrome = entry.chromeWidth === null
  const needsSep = classNames.length > 1 && entry.separatorWidth === null
  const needsMoreSingle = classNames.length > 1 && entry.moreWidthSingleDigit === null
  const needsMoreDouble = classNames.length > 10 && entry.moreWidthDoubleDigit === null
  const needsMoreCustom = maxHidden >= 100 && !entry.moreWidthsByCount.has(maxHidden)

  const uncachedNames: string[] = []
  const seenUncached = new Set<string>()
  for (const name of classNames) {
    if (!entry.itemWidths.has(name) && !seenUncached.has(name)) {
      seenUncached.add(name)
      uncachedNames.push(name)
    }
  }

  const needsProbe =
    uncachedNames.length > 0 ||
    needsSep ||
    needsMoreSingle ||
    needsMoreDouble ||
    needsMoreCustom ||
    (needsChrome && !pillsEl)

  let measuredChrome = entry.chromeWidth
  if (needsChrome && pillsEl && !needsProbe) {
    measuredChrome = measureChromeWidthFromStyle(baseStyle)
    entry.chromeWidth = measuredChrome
  }

  if (needsProbe) {
    const probe = document.createElement('div')
    probe.className = `${styles.classPills} ${styles.classPillsMeasure}`
    probe.setAttribute('aria-hidden', 'true')
    probe.dataset.measureProbe = 'true'

    const pillNodes: Array<{ name: string; node: HTMLSpanElement }> = uncachedNames.map((name) => {
      const pill = document.createElement('span')
      pill.className = styles.classPill
      pill.dataset.measurePill = 'true'
      pill.textContent = name
      probe.appendChild(pill)
      return { name, node: pill }
    })

    let sepNode: HTMLSpanElement | null = null
    if (needsSep) {
      sepNode = document.createElement('span')
      sepNode.className = styles.classPillSep
      sepNode.dataset.measureSep = 'true'
      sepNode.textContent = ','
      probe.appendChild(sepNode)
    }

    let moreSingleNode: HTMLSpanElement | null = null
    if (needsMoreSingle) {
      moreSingleNode = document.createElement('span')
      moreSingleNode.className = styles.classPillMore
      moreSingleNode.dataset.measureMore = 'single'
      moreSingleNode.textContent = '+9'
      probe.appendChild(moreSingleNode)
    }

    let moreDoubleNode: HTMLSpanElement | null = null
    if (needsMoreDouble) {
      moreDoubleNode = document.createElement('span')
      moreDoubleNode.className = styles.classPillMore
      moreDoubleNode.dataset.measureMore = 'double'
      moreDoubleNode.textContent = '+99'
      probe.appendChild(moreDoubleNode)
    }

    let moreCustomNode: HTMLSpanElement | null = null
    if (needsMoreCustom) {
      moreCustomNode = document.createElement('span')
      moreCustomNode.className = styles.classPillMore
      moreCustomNode.dataset.measureMore = 'custom'
      moreCustomNode.textContent = `+${maxHidden}`
      probe.appendChild(moreCustomNode)
    }

    slotEl.appendChild(probe)
    try {
      const measuredNewWidths = pillNodes.map(({ name, node }) => ({
        name,
        width: measureElementOuterWidth(node),
      }))

      const hasPositiveWidth =
        measuredNewWidths.some(({ width }) => width > 0) ||
        classNames.some((name) => (entry.itemWidths.get(name) ?? 0) > 0)

      if (!hasPositiveWidth) {
        return null
      }

      for (const { name, width } of measuredNewWidths) {
        entry.itemWidths.set(name, width)
      }

      if (needsChrome) {
        measuredChrome = measureChromeWidthFromStyle(window.getComputedStyle(probe))
        entry.chromeWidth = measuredChrome
      }
      if (sepNode) {
        entry.separatorWidth = measureElementOuterWidth(sepNode)
      }
      if (moreSingleNode) {
        entry.moreWidthSingleDigit = measureElementOuterWidth(moreSingleNode)
      }
      if (moreDoubleNode) {
        entry.moreWidthDoubleDigit = measureElementOuterWidth(moreDoubleNode)
      }
      if (moreCustomNode) {
        entry.moreWidthsByCount.set(maxHidden, measureElementOuterWidth(moreCustomNode))
      }
    } finally {
      probe.remove()
    }
  }

  const itemWidths = classNames.map((name) => entry.itemWidths.get(name) ?? 0)
  if (itemWidths.every((width) => width <= 0)) {
    return null
  }

  const moreWidthSingleDigit = entry.moreWidthSingleDigit ?? 0
  const moreWidthDoubleDigit = entry.moreWidthDoubleDigit ?? moreWidthSingleDigit

  return {
    chromeWidth: measuredChrome ?? 0,
    itemWidths,
    separatorWidth: entry.separatorWidth ?? 0,
    moreWidthSingleDigit,
    moreWidthDoubleDigit,
    moreWidthsByCount: entry.moreWidthsByCount.size > 0 ? entry.moreWidthsByCount : undefined,
  }
}

export interface EventClassPillItem {
  label: string
  hoverTitle?: string
}

interface EventClassPillsProps {
  classNames?: readonly string[]
  classBadges?: readonly EventClassPillItem[]
}

export default function EventClassPills({ classNames, classBadges }: EventClassPillsProps) {
  const badgesKey = JSON.stringify(
    classBadges
      ? classBadges.map((badge) => ({
          label: badge.label,
          ...(badge.hoverTitle ? { hoverTitle: badge.hoverTitle } : {}),
        }))
      : (classNames ?? []).map((label) => ({ label }))
  )
  const stableBadges = useMemo(() => JSON.parse(badgesKey) as EventClassPillItem[], [badgesKey])
  const labelsKey = useMemo(
    () => JSON.stringify(stableBadges.map((badge) => badge.label)),
    [stableBadges]
  )
  const stableClassNames = useMemo(() => JSON.parse(labelsKey) as string[], [labelsKey])

  const slotRef = useRef<HTMLDivElement>(null)
  const pillsRef = useRef<HTMLDivElement>(null)

  const [layout, setLayout] = useState<{
    key: string
    visibleCount: number
    isSingleOverflow: boolean
  }>(() => ({
    key: labelsKey,
    visibleCount: Math.min(stableClassNames.length, DEFAULT_INITIAL_VISIBLE_COUNT),
    isSingleOverflow: false,
  }))

  const measureLayout = useCallback(
    (observedWidth?: number) => {
      const slotEl = slotRef.current
      if (!slotEl || stableClassNames.length === 0) return

      const availableWidth =
        typeof observedWidth === 'number' && observedWidth > 0
          ? observedWidth
          : slotEl.getBoundingClientRect().width
      if (availableWidth <= 0) return

      const metrics = resolveClassPillsMetrics(slotEl, pillsRef.current, stableClassNames)
      if (!metrics) return

      const next = computeClassPillsLayout({ availableWidth, ...metrics })
      setLayout((prev) =>
        prev.key === labelsKey &&
        prev.visibleCount === next.visibleCount &&
        prev.isSingleOverflow === next.isSingleOverflow
          ? prev
          : {
              key: labelsKey,
              visibleCount: next.visibleCount,
              isSingleOverflow: next.isSingleOverflow,
            }
      )
    },
    [labelsKey, stableClassNames]
  )

  useIsomorphicLayoutEffect(() => {
    const slotEl = slotRef.current
    if (!slotEl || stableClassNames.length === 0) return

    let cancelled = false
    measureLayout()

    const fonts =
      typeof document !== 'undefined' && 'fonts' in document ? document.fonts : undefined
    if (fonts && fonts.status !== 'loaded' && typeof fonts.ready?.then === 'function') {
      const fontsReady = fonts.ready
      void fontsReady.then(() => {
        if (lastClearedFontsReady !== fontsReady) {
          lastClearedFontsReady = fontsReady
          metricsCache.clear()
        }
        if (cancelled) return
        measureLayout()
      })
    }

    const unobserve = observeSlotResize(slotEl, (width) => {
      if (cancelled) return
      measureLayout(width)
    })

    return () => {
      cancelled = true
      unobserve()
    }
  }, [labelsKey, stableClassNames, measureLayout])

  if (stableBadges.length === 0) {
    return null
  }

  const activeLayout =
    layout.key === labelsKey
      ? layout
      : {
          key: labelsKey,
          visibleCount: Math.min(stableBadges.length, DEFAULT_INITIAL_VISIBLE_COUNT),
          isSingleOverflow: false,
        }

  const effectiveVisibleCount = Math.max(
    1,
    Math.min(activeLayout.visibleCount, stableBadges.length)
  )
  const visibleBadges = stableBadges.slice(0, effectiveVisibleCount)
  const hiddenCount = stableBadges.length - visibleBadges.length
  const isSingleOverflow = effectiveVisibleCount === 1 && activeLayout.isSingleOverflow
  const shouldShowOverflowTooltip = hiddenCount > 0 || isSingleOverflow
  const overflowTooltipText = stableBadges
    .map((badge) => (badge.hoverTitle ? `${badge.label} (${badge.hoverTitle})` : badge.label))
    .join(', ')

  return (
    <div ref={slotRef} className={styles.classPillsSlot} data-testid="event-class-pills-slot">
      <Tooltip
        content={overflowTooltipText}
        disabled={!shouldShowOverflowTooltip}
        multiline
        className={styles.classPillsTooltip}
      >
        <div
          ref={pillsRef}
          className={`${styles.classPills}${
            shouldShowOverflowTooltip ? ` ${styles.classPillsClipped}` : ''
          }`}
        >
          {visibleBadges.map((badge, index) => {
            const pillNode = (
              <span
                className={`${styles.classPill}${
                  isSingleOverflow ? ` ${styles.classPillTruncate}` : ''
                }`}
              >
                {badge.label}
              </span>
            )

            return (
              <Fragment key={`${badge.label}-${index}`}>
                {!shouldShowOverflowTooltip && badge.hoverTitle ? (
                  <Tooltip content={badge.hoverTitle} multiline>
                    {pillNode}
                  </Tooltip>
                ) : (
                  pillNode
                )}
                {index < visibleBadges.length - 1 && (
                  <span className={styles.classPillSep} aria-hidden="true">
                    ,
                  </span>
                )}
              </Fragment>
            )
          })}
          {hiddenCount > 0 && (
            <>
              <span className={styles.classPillMore} aria-hidden="true">
                +{hiddenCount}
              </span>
              <span className={styles.srOnly}>
                {`, and ${hiddenCount} more car ${hiddenCount === 1 ? 'class' : 'classes'}`}
              </span>
            </>
          )}
        </div>
      </Tooltip>
    </div>
  )
}
