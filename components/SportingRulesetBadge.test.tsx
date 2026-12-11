import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { SportingRulesetCardPill, SportingRulesetStat } from './SportingRulesetBadge'
import { IRACING_SPORTING_RULESETS_DOC_URL } from '@/lib/sporting-ruleset'

describe('SportingRulesetStat', () => {
  it('renders nothing for custom (non-synced) events when sportingRuleset is null', () => {
    const { container } = render(
      <SportingRulesetStat sportingRuleset={null} isSyncedEvent={false} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders muted Unknown stat and popover for synced events when sportingRuleset is null', () => {
    render(<SportingRulesetStat sportingRuleset={null} isSyncedEvent={true} />)

    const trigger = screen.getByRole('button', {
      name: /Sporting ruleset: Unknown/i,
    })
    expect(trigger).toHaveTextContent('Ruleset')
    expect(trigger).toHaveTextContent('Unknown')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).not.toHaveAttribute('aria-controls')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const region = screen.getByRole('region', { name: /Unknown sporting regulations/i })
    expect(trigger).toHaveAttribute('aria-controls', region.id)
    expect(region).toHaveTextContent('Not yet determined')
    expect(region).toHaveTextContent('Check iRacing series details')

    const link = screen.getByRole('link', { name: /iRacing Sporting Regulations Guide/i })
    expect(link).toHaveAttribute('href', IRACING_SPORTING_RULESETS_DOC_URL)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('renders Global / Default for NONE on both synced and custom events', () => {
    render(<SportingRulesetStat sportingRuleset="NONE" isSyncedEvent={false} />)

    const trigger = screen.getByRole('button', {
      name: /Sporting ruleset: Global \/ Default/i,
    })
    expect(trigger).toHaveTextContent('Global / Default')

    fireEvent.click(trigger)
    const region = screen.getByRole('region', { name: /Global \/ Default sporting regulations/i })
    expect(region).toHaveTextContent('Sequential (fuel before tires)')
    expect(region).toHaveTextContent('Standard fuel rate')
    expect(region).toHaveTextContent('Default')
  })

  it('renders NEC details, returns focus to trigger on Escape, stays open on inside click, and closes on outside mouse/touch/blur', () => {
    render(
      <div>
        <button type="button">Outside</button>
        <SportingRulesetStat sportingRuleset="NEC" isSyncedEvent={true} />
      </div>
    )

    const outside = screen.getByRole('button', { name: 'Outside' })
    const trigger = screen.getByRole('button', {
      name: /Sporting ruleset: NEC/i,
    })
    expect(trigger).toHaveTextContent('NEC')

    // Click to pin open
    fireEvent.click(trigger)
    const region = screen.getByRole('region', { name: /NEC \(Nürburgring\) sporting regulations/i })
    expect(region).toHaveTextContent('Simultaneous (tires while fueling)')
    expect(region).toHaveTextContent('Slow Nürburgring fuel pumps')

    // Clicking inside the popover keeps it open
    const guideLink = screen.getByRole('link', { name: /iRacing Sporting Regulations Guide/i })
    fireEvent.mouseDown(guideLink)
    expect(screen.getByRole('region')).toBeInTheDocument()

    // Escape while focused inside popover closes and restores focus to trigger
    guideLink.focus()
    expect(document.activeElement).toBe(guideLink)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(trigger)

    // Reopen and close via outside mousedown
    fireEvent.click(trigger)
    expect(screen.getByRole('region')).toBeInTheDocument()
    fireEvent.mouseDown(outside)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()

    // Reopen and close via outside touchstart (mobile)
    fireEvent.click(trigger)
    expect(screen.getByRole('region')).toBeInTheDocument()
    fireEvent.touchStart(outside)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()

    // Reopen and close when focus blurs outside anchor
    fireEvent.click(trigger)
    expect(screen.getByRole('region')).toBeInTheDocument()
    fireEvent.blur(trigger.parentElement!, { relatedTarget: outside })
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('opens on mouseEnter, cancels close on re-enter, closes on mouseLeave delay when unpinned, and stays open when pinned', () => {
    vi.useFakeTimers()
    try {
      render(<SportingRulesetStat sportingRuleset="IMSA" isSyncedEvent={true} />)
      const trigger = screen.getByRole('button', { name: /Sporting ruleset: IMSA/i })
      const anchor = trigger.parentElement!

      // Hover open -> leave briefly -> re-enter before 120ms keeps it open
      fireEvent.mouseEnter(anchor)
      expect(screen.getByRole('region', { name: /IMSA sporting regulations/i })).toBeInTheDocument()
      // Header should not render a redundant duplicate 'IMSA' badge when label === code
      expect(screen.getAllByText('IMSA')).toHaveLength(2) // trigger value + popover title only

      fireEvent.mouseLeave(anchor)
      act(() => {
        vi.advanceTimersByTime(60)
      })
      fireEvent.mouseEnter(anchor)
      act(() => {
        vi.advanceTimersByTime(150)
      })
      expect(screen.getByRole('region')).toBeInTheDocument()

      // Leaving past 120ms closes unpinned popover
      fireEvent.mouseLeave(anchor)
      act(() => {
        vi.advanceTimersByTime(150)
      })
      expect(screen.queryByRole('region')).not.toBeInTheDocument()

      // Clicking pins open so mouseLeave does not close it
      fireEvent.click(trigger)
      fireEvent.mouseLeave(anchor)
      act(() => {
        vi.advanceTimersByTime(200)
      })
      expect(screen.getByRole('region')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('toggles closed when clicking the trigger a second time while pinned', () => {
    render(<SportingRulesetStat sportingRuleset="DTM" isSyncedEvent={true} />)
    const trigger = screen.getByRole('button', { name: /Sporting ruleset: DTM/i })

    fireEvent.click(trigger)
    expect(screen.getByRole('region')).toBeInTheDocument()

    fireEvent.click(trigger)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('gracefully displays unrecognized future iRacing API ruleset codes', () => {
    render(<SportingRulesetStat sportingRuleset="WEC_2027" isSyncedEvent={true} />)

    const trigger = screen.getByRole('button', { name: /Sporting ruleset: WEC_2027/i })
    expect(trigger).toHaveTextContent('WEC_2027')

    fireEvent.click(trigger)
    const region = screen.getByRole('region', { name: /WEC_2027 sporting regulations/i })
    expect(region).toHaveTextContent('See iRacing regulations')
    expect(region).toHaveTextContent('not yet cataloged')
  })
})

describe('SportingRulesetCardPill', () => {
  it('renders nothing for null or NONE (Global / Default)', () => {
    const { container: nullContainer } = render(<SportingRulesetCardPill sportingRuleset={null} />)
    expect(nullContainer.firstChild).toBeNull()

    const { container: noneContainer } = render(<SportingRulesetCardPill sportingRuleset="NONE" />)
    expect(noneContainer.firstChild).toBeNull()
  })

  it('renders a non-interactive pill with accessible sr-only label and never nests a button or anchor', () => {
    const { container } = render(<SportingRulesetCardPill sportingRuleset="IMSA" />)

    expect(screen.getByText('Ruleset: IMSA')).toBeInTheDocument()
    expect(screen.getByText('IMSA')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
  })

  it('renders NEC short label visually with full NEC (Nürburgring) sr-only label', () => {
    render(<SportingRulesetCardPill sportingRuleset="NEC" />)
    expect(screen.getByText('Ruleset: NEC (Nürburgring)')).toBeInTheDocument()
    expect(screen.getByText('NEC')).toHaveAttribute('aria-hidden', 'true')
  })
})
