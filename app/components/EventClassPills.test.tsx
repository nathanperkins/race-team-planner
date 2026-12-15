import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EventClassPills, {
  computeClassPillsLayout,
  resetClassPillsMetricsCache,
} from './EventClassPills'

interface MockResizeObserverInstance {
  observe: ReturnType<typeof vi.fn>
  unobserve: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  trigger: (width: number, target?: Element) => void
}

function createResizeObserverMock() {
  const instances: MockResizeObserverInstance[] = []

  class MockResizeObserver {
    private readonly observed = new Set<Element>()
    observe = vi.fn((el: Element) => {
      this.observed.add(el)
    })
    unobserve = vi.fn((el: Element) => {
      this.observed.delete(el)
    })
    disconnect = vi.fn(() => {
      this.observed.clear()
    })
    private readonly callback: ResizeObserverCallback

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
      instances.push(this)
    }

    trigger(width: number, target?: Element) {
      const targets = target ? [target] : Array.from(this.observed)
      this.callback(
        targets.map(
          (el) =>
            ({
              target: el,
              contentRect: { width } as DOMRectReadOnly,
            }) as ResizeObserverEntry
        ),
        this as unknown as ResizeObserver
      )
    }
  }

  return { MockResizeObserver, instances }
}

function makeDomRect(width: number): DOMRect {
  return {
    width,
    height: 20,
    top: 0,
    left: 0,
    bottom: 20,
    right: width,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect
}

function mockElementWidths(options: {
  slotWidth: () => number
  pillWidths: Record<string, number>
  sepWidth?: number
  moreSingleWidth?: number
  moreDoubleWidth?: number
}) {
  const sepWidth = options.sepWidth ?? 8
  const moreSingleWidth = options.moreSingleWidth ?? 30
  const moreDoubleWidth = options.moreDoubleWidth ?? 38

  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.dataset.testid === 'event-class-pills-slot') {
      return makeDomRect(options.slotWidth())
    }
    if (this.dataset.measurePill === 'true') {
      return makeDomRect(options.pillWidths[this.textContent ?? ''] ?? 40)
    }
    if (this.dataset.measureSep === 'true') {
      return makeDomRect(sepWidth)
    }
    if (this.dataset.measureMore === 'single') {
      return makeDomRect(moreSingleWidth)
    }
    if (this.dataset.measureMore === 'double') {
      return makeDomRect(moreDoubleWidth)
    }
    return makeDomRect(0)
  })
}

function createDeferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('computeClassPillsLayout', () => {
  it('returns 0 visible classes for an empty array', () => {
    expect(
      computeClassPillsLayout({
        availableWidth: 300,
        chromeWidth: 20,
        itemWidths: [],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 0, isSingleOverflow: false })
  })

  it('fits more than 3 short classes when all fit in available width', () => {
    // chrome 20 + 5*30 + 4*8 = 202 <= 300
    expect(
      computeClassPillsLayout({
        availableWidth: 300,
        chromeWidth: 20,
        itemWidths: [30, 30, 30, 30, 30],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 5, isSingleOverflow: false })
  })

  it('moves overflowing classes into +N without truncating earlier short classes', () => {
    // GTP (28), Dallara P217 (90), GT3 Class (70)
    // All 3: 20 + 28 + 8 + 90 + 8 + 70 = 224 > 190
    // 2 + (+1): 20 + 28 + 8 + 90 + 30 = 176 <= 190
    expect(
      computeClassPillsLayout({
        availableWidth: 190,
        chromeWidth: 20,
        itemWidths: [28, 90, 70],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 2, isSingleOverflow: false })
  })

  it('flags isSingleOverflow when a single class exceeds the container width', () => {
    expect(
      computeClassPillsLayout({
        availableWidth: 180,
        chromeWidth: 20,
        itemWidths: [240],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 1, isSingleOverflow: true })
  })

  it('does not flag isSingleOverflow when a single class fits cleanly', () => {
    expect(
      computeClassPillsLayout({
        availableWidth: 180,
        chromeWidth: 20,
        itemWidths: [80],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 1, isSingleOverflow: false })
  })

  it('falls back to 1 truncated class + +N when even the first class plus +N overflows', () => {
    // 1st class (160) + chrome (20) + more (30) = 210 > 150
    expect(
      computeClassPillsLayout({
        availableWidth: 150,
        chromeWidth: 20,
        itemWidths: [160, 40],
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 38,
      })
    ).toEqual({ visibleCount: 1, isSingleOverflow: true })
  })

  it('accounts for wider double-digit +N badges when 10 or more classes are hidden', () => {
    // 12 classes of 40px each; chrome 20, sep 8, +9=30, +99=42
    // k=2 => hidden=10 (double digit 42): 20 + 40 + 8 + 40 + 42 = 150
    // k=1 => hidden=11 (double digit 42): 20 + 40 + 42 = 102
    expect(
      computeClassPillsLayout({
        availableWidth: 145,
        chromeWidth: 20,
        itemWidths: Array.from({ length: 12 }, () => 40),
        separatorWidth: 8,
        moreWidthSingleDigit: 30,
        moreWidthDoubleDigit: 42,
      })
    ).toEqual({ visibleCount: 1, isSingleOverflow: false })
  })
})

describe('EventClassPills component', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  const originalDocumentFonts = Object.getOwnPropertyDescriptor(document, 'fonts')

  beforeEach(() => {
    vi.restoreAllMocks()
    resetClassPillsMetricsCache()
  })

  afterEach(() => {
    resetClassPillsMetricsCache()
    globalThis.ResizeObserver = originalResizeObserver
    if (originalDocumentFonts) {
      Object.defineProperty(document, 'fonts', originalDocumentFonts)
    } else {
      Reflect.deleteProperty(document, 'fonts')
    }
  })

  it('renders nothing when classNames is empty', () => {
    const { container } = render(<EventClassPills classNames={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders all complete class names without truncation or tooltip when container is wide', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 400,
      pillWidths: { GT3: 32, LMP2: 38, GTP: 30, GTE: 30, LMP3: 38 },
    })

    const { container } = render(
      <EventClassPills classNames={['GT3', 'LMP2', 'GTP', 'GTE', 'LMP3']} />
    )

    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('LMP2')).toBeInTheDocument()
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('GTE')).toBeInTheDocument()
    expect(screen.getByText('LMP3')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
    expect(container.querySelector('[class*="classPillTruncate"]')).not.toBeInTheDocument()
    // Ensure temporary measurement probe was cleaned up
    expect(container.querySelector('[data-measure-probe="true"]')).not.toBeInTheDocument()
  })

  it('dynamically collapses overflowing classes into +N with tooltip and ARIA 1.2 labels when narrow', () => {
    const { MockResizeObserver, instances } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    let currentWidth = 175
    mockElementWidths({
      slotWidth: () => currentWidth,
      pillWidths: { GTP: 28, 'Dallara P217': 90, 'GT3 Class': 70 },
    })

    const { container } = render(
      <EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />
    )

    // At 175px: GTP (28) + sep (8) + Dallara P217 (90) + (+1) (30) = 156 <= 175
    // All 3 would be 28 + 8 + 90 + 8 + 70 = 204 > 175
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('Dallara P217')).toBeInTheDocument()
    expect(screen.queryByText('GT3 Class')).not.toBeInTheDocument()
    const moreBadge = screen.getByText('+1')
    expect(moreBadge).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText(', and 1 more car class')).toBeInTheDocument()
    expect(container.querySelector('[class*="classPillTruncate"]')).not.toBeInTheDocument()

    // Comma separator is marked aria-hidden="true"
    const separators = container.querySelectorAll('[class*="classPillSep"]')
    expect(separators).toHaveLength(1)
    expect(separators[0]).toHaveAttribute('aria-hidden', 'true')

    const tooltip = screen.getByRole('tooltip', { hidden: true })
    expect(tooltip).toHaveTextContent('GTP, Dallara P217, GT3 Class')

    // Widening the container via ResizeObserver reveals all 3 classes and disables the tooltip
    currentWidth = 300
    act(() => {
      instances[0]!.trigger(300)
    })

    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('Dallara P217')).toBeInTheDocument()
    expect(screen.getByText('GT3 Class')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
    expect(container.querySelectorAll('[class*="classPillSep"]')).toHaveLength(2)

    // Narrowing again collapses down to 1 complete class + +2 with plural sr-only text
    currentWidth = 80
    act(() => {
      instances[0]!.trigger(80)
    })

    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.queryByText('Dallara P217')).not.toBeInTheDocument()
    expect(screen.getByText('+2')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText(', and 2 more car classes')).toBeInTheDocument()
    expect(container.querySelector('[class*="classPillTruncate"]')).not.toBeInTheDocument()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      'GTP, Dallara P217, GT3 Class'
    )
  })

  it('accounts for non-zero getComputedStyle padding, border, and margins when computing +N overflow', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    // Raw text widths sum to 28 + 8 + 90 + 8 + 70 = 204px, which would fit inside 220px
    // WITHOUT chrome/margins. Adding 22px container chrome + 6px sep margin-right + 6px more margin-left
    // pushes all-3 total to 22 + 28 + 14 + 90 + 14 + 70 = 238px > 220px, triggering +1 collapse.
    mockElementWidths({
      slotWidth: () => 220,
      pillWidths: { GTP: 28, 'Dallara P217': 90, 'GT3 Class': 70 },
      sepWidth: 8,
      moreSingleWidth: 30,
    })

    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const htmlEl = el as HTMLElement
      if (htmlEl.dataset?.measureProbe === 'true' || htmlEl.className.includes('classPills')) {
        return {
          fontSize: '12px',
          fontWeight: '600',
          fontFamily: 'Arial',
          paddingLeft: '10px',
          paddingRight: '10px',
          borderLeftWidth: '1px',
          borderRightWidth: '1px',
          marginLeft: '0px',
          marginRight: '0px',
        } as CSSStyleDeclaration
      }
      if (htmlEl.dataset?.measureSep === 'true') {
        return {
          marginLeft: '0px',
          marginRight: '6px',
        } as CSSStyleDeclaration
      }
      if (htmlEl.dataset?.measureMore === 'single') {
        return {
          marginLeft: '6px',
          marginRight: '0px',
        } as CSSStyleDeclaration
      }
      return {
        fontSize: '12px',
        fontWeight: '600',
        fontFamily: 'Arial',
        paddingLeft: '0px',
        paddingRight: '0px',
        borderLeftWidth: '0px',
        borderRightWidth: '0px',
        marginLeft: '0px',
        marginRight: '0px',
      } as CSSStyleDeclaration
    })

    render(<EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />)

    // 2 classes + (+1): 22 + 28 + 14 + 90 + (30 + 6) = 190 <= 220
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('Dallara P217')).toBeInTheDocument()
    expect(screen.queryByText('GT3 Class')).not.toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })

  it('re-measures when deferred document.fonts.ready resolves and cancels cleanly on unmount', async () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const deferred = createDeferred<FontFaceSet>()
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        status: 'loading',
        ready: deferred.promise,
      },
    })

    let gtpWidth = 30
    let lmp2Width = 40
    let gt3Width = 40
    mockElementWidths({
      slotWidth: () => 160,
      pillWidths: new Proxy({} as Record<string, number>, {
        get(_target, prop) {
          if (prop === 'GTP') return gtpWidth
          if (prop === 'LMP2') return lmp2Width
          if (prop === 'GT3') return gt3Width
          return 40
        },
      }),
    })

    // Initially all 3 fit: 30 + 8 + 40 + 8 + 40 = 126 <= 160
    render(<EventClassPills classNames={['GTP', 'LMP2', 'GT3']} />)
    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()

    // Simulate web font loading with wider glyphs: 50 + 8 + 60 + 8 + 60 = 186 > 160
    gtpWidth = 50
    lmp2Width = 60
    gt3Width = 60

    await act(async () => {
      deferred.resolve({} as FontFaceSet)
      await deferred.promise
    })

    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('LMP2')).toBeInTheDocument()
    expect(screen.queryByText('GT3')).not.toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })

  it('does not probe or update state if unmounted before document.fonts.ready resolves', async () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const deferred = createDeferred<FontFaceSet>()
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        status: 'loading',
        ready: deferred.promise,
      },
    })

    const rectSpy = mockElementWidths({
      slotWidth: () => 200,
      pillWidths: { GTP: 30, LMP2: 40 },
    })

    const { unmount } = render(<EventClassPills classNames={['GTP', 'LMP2']} />)
    unmount()
    const callsAfterUnmount = rectSpy.mock.calls.length

    await act(async () => {
      deferred.resolve({} as FontFaceSet)
      await deferred.promise
    })

    expect(rectSpy.mock.calls.length).toBe(callsAfterUnmount)
  })

  it('skips subscribing to document.fonts.ready when fonts are already loaded', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const thenSpy = vi.fn()
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        status: 'loaded',
        ready: { then: thenSpy },
      },
    })

    mockElementWidths({
      slotWidth: () => 200,
      pillWidths: { GTP: 30, LMP2: 40 },
    })

    render(<EventClassPills classNames={['GTP', 'LMP2']} />)
    expect(thenSpy).not.toHaveBeenCalled()
  })

  it('updates layout cleanly when classNames prop changes on an already-mounted component', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 170,
      pillWidths: {
        GTP: 28,
        'Dallara P217': 90,
        'GT3 Class': 70,
        LMP3: 35,
      },
    })

    const { rerender } = render(
      <EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />
    )
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('Dallara P217')).toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()

    // Update to shorter classes that all fit inside 170px: 28 + 8 + 35 = 71 <= 170
    rerender(<EventClassPills classNames={['GTP', 'LMP3']} />)
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('LMP3')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
  })

  it('handles 0 to positive width transition via ResizeObserver when transitioning from hidden to visible', () => {
    const { MockResizeObserver, instances } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    let currentWidth = 0
    mockElementWidths({
      slotWidth: () => currentWidth,
      pillWidths: { GT3: 32, LMP2: 38, GTP: 30, GTE: 30, LMP3: 38 },
    })

    render(<EventClassPills classNames={['GT3', 'LMP2', 'GTP', 'GTE', 'LMP3']} />)

    // While hidden (width === 0), stays at SSR fallback (3 visible + +2)
    expect(screen.getByText('+2')).toBeInTheDocument()

    // Becomes visible at 350px -> all 5 short classes fit without +N
    currentWidth = 350
    act(() => {
      instances[0]!.trigger(350)
    })

    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('GTE')).toBeInTheDocument()
    expect(screen.getByText('LMP3')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
  })

  it('falls back to window resize events when ResizeObserver is unavailable', () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver

    let currentWidth = 175
    mockElementWidths({
      slotWidth: () => currentWidth,
      pillWidths: { GTP: 28, 'Dallara P217': 90, 'GT3 Class': 70 },
    })

    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const { unmount } = render(
      <EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />
    )

    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(addSpy).toHaveBeenCalledWith('resize', expect.any(Function), { passive: true })

    currentWidth = 300
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })

    expect(screen.getByText('GT3 Class')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()

    unmount()
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function))
  })

  it('enables single-pill ellipsis and tooltip when a single class exceeds container width', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 140,
      pillWidths: { 'Porsche 911 GT3 Cup (992) Endurance Class': 260 },
    })

    const { container } = render(
      <EventClassPills classNames={['Porsche 911 GT3 Cup (992) Endurance Class']} />
    )

    const truncatedPill = container.querySelector('[class*="classPillTruncate"]')
    expect(truncatedPill).toBeInTheDocument()
    expect(truncatedPill).toHaveTextContent('Porsche 911 GT3 Cup (992) Endurance Class')
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      'Porsche 911 GT3 Cup (992) Endurance Class'
    )
  })

  it('truncates only the first pill while keeping +N untruncated when first class plus +N overflows', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 140,
      pillWidths: { 'Porsche 911 GT3 Cup (992) Endurance Class': 260, GT3: 32 },
    })

    const { container } = render(
      <EventClassPills classNames={['Porsche 911 GT3 Cup (992) Endurance Class', 'GT3']} />
    )

    const truncatedPill = container.querySelector('[class*="classPillTruncate"]')
    expect(truncatedPill).toBeInTheDocument()
    expect(truncatedPill).toHaveTextContent('Porsche 911 GT3 Cup (992) Endurance Class')
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      'Porsche 911 GT3 Cup (992) Endurance Class, GT3'
    )
  })

  it('shares a single ResizeObserver across multiple cards and disconnects when the last unmounts', () => {
    const { MockResizeObserver, instances } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 250,
      pillWidths: { GTP: 28, LMP2: 38, GT3: 32 },
    })

    const first = render(<EventClassPills classNames={['GTP', 'LMP2', 'GT3']} />)
    const second = render(<EventClassPills classNames={['GTP', 'LMP2', 'GT3']} />)

    expect(instances).toHaveLength(1)
    expect(instances[0]!.observe).toHaveBeenCalledTimes(2)
    expect(instances[0]!.disconnect).not.toHaveBeenCalled()

    first.unmount()
    expect(instances[0]!.unobserve).toHaveBeenCalledTimes(1)
    expect(instances[0]!.disconnect).not.toHaveBeenCalled()

    second.unmount()
    expect(instances[0]!.unobserve).toHaveBeenCalledTimes(2)
    expect(instances[0]!.disconnect).toHaveBeenCalledTimes(1)
  })

  it('avoids forcing slot getBoundingClientRect when ResizeObserver provides a positive width', () => {
    const { MockResizeObserver, instances } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const rectSpy = mockElementWidths({
      slotWidth: () => 175,
      pillWidths: { GTP: 28, 'Dallara P217': 90, 'GT3 Class': 70 },
    })

    render(<EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />)
    const callsAfterMount = rectSpy.mock.calls.length

    act(() => {
      instances[0]!.trigger(300)
    })

    expect(screen.getByText('GT3 Class')).toBeInTheDocument()
    // Cached metrics + observedWidth > 0 => zero additional getBoundingClientRect calls
    expect(rectSpy.mock.calls.length).toBe(callsAfterMount)
  })

  it('dismisses the tooltip on click when nested inside an event card button', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 120,
      pillWidths: { GTP: 28, 'Dallara P217': 90, 'GT3 Class': 70 },
    })

    render(
      <button type="button">
        <EventClassPills classNames={['GTP', 'Dallara P217', 'GT3 Class']} />
      </button>
    )

    const tooltip = screen.getByRole('tooltip', { hidden: true })
    const wrapper = tooltip.parentElement!
    expect(wrapper).not.toHaveAttribute('data-dismissed', 'true')

    fireEvent.click(screen.getByText('GTP'))
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')
  })

  it('shows individual hover tooltips for aliased classBadges when all pills fit and omits tooltips on non-aliased pills', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 300,
      pillWidths: { GT3: 32, P217: 38, GTP: 30 },
    })

    render(
      <EventClassPills
        classBadges={[
          { label: 'GT3', hoverTitle: 'GT3 Class' },
          { label: 'P217', hoverTitle: 'Dallara P217' },
          { label: 'GTP' },
        ]}
      />
    )

    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('P217')).toBeInTheDocument()
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()

    const tooltips = screen.getAllByRole('tooltip', { hidden: true })
    expect(tooltips.map((t) => t.textContent)).toEqual(['GT3 Class', 'Dallara P217'])
  })

  it('includes original class names in the outer overflow tooltip without nested individual tooltips when +N is active', () => {
    const { MockResizeObserver, instances } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    let currentWidth = 110
    mockElementWidths({
      slotWidth: () => currentWidth,
      pillWidths: { GT3: 32, P217: 38, GTP: 30 },
    })

    const { container } = render(
      <EventClassPills
        classBadges={[
          { label: 'GT3', hoverTitle: 'GT3 Class' },
          { label: 'P217', hoverTitle: 'Dallara P217' },
          { label: 'GTP' },
        ]}
      />
    )

    // 32 + 8 + 38 + 30 = 108 <= 110 -> 2 visible + +1 hidden
    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('P217')).toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(container.querySelector('[class*="classPillsClipped"]')).toBeInTheDocument()

    // Single outer overflow tooltip only — no nested individual pill tooltips
    const overflowTooltips = screen.getAllByRole('tooltip', { hidden: true })
    expect(overflowTooltips).toHaveLength(1)
    expect(overflowTooltips[0]).toHaveTextContent('GT3 (GT3 Class), P217 (Dallara P217), GTP')

    // Widening removes overflow and restores individual aliased tooltips without clipping them
    currentWidth = 300
    act(() => {
      instances[0]!.trigger(300)
    })

    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(container.querySelector('[class*="classPillsClipped"]')).not.toBeInTheDocument()
    expect(screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)).toEqual([
      'GT3 Class',
      'Dallara P217',
    ])
  })

  it('shows a single non-nested tooltip with label and original name when a single aliased pill overflows', () => {
    const { MockResizeObserver } = createResizeObserverMock()
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    mockElementWidths({
      slotWidth: () => 120,
      pillWidths: { 'Endurance GT3 Pro': 180 },
    })

    const { container } = render(
      <EventClassPills
        classBadges={[{ label: 'Endurance GT3 Pro', hoverTitle: 'IMSA23 — GT3 Class 2025' }]}
      />
    )

    expect(container.querySelector('[class*="classPillTruncate"]')).toBeInTheDocument()
    const tooltips = screen.getAllByRole('tooltip', { hidden: true })
    expect(tooltips).toHaveLength(1)
    expect(tooltips[0]).toHaveTextContent('Endurance GT3 Pro (IMSA23 — GT3 Class 2025)')
  })
})
