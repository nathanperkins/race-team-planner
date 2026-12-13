import fs from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import Tooltip from './Tooltip'
import styles from './Tooltip.module.css'

describe('Tooltip', () => {
  it('renders trigger children and an accessible role="tooltip" bubble with default top placement', () => {
    render(
      <Tooltip content="Helpful explanation">
        <button type="button">Hover me</button>
      </Tooltip>
    )

    expect(screen.getByRole('button', { name: 'Hover me' })).toBeInTheDocument()
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('Helpful explanation')
    expect(tooltip).toHaveClass(styles.tooltip, styles.top)
    expect(tooltip.id).toBeTruthy()
  })

  it('supports bottom placement, multiline mode, custom id, fullWidth, and wrapper className', () => {
    const { container } = render(
      <Tooltip
        id="custom-tip-id"
        content="Longer multi-line tooltip description"
        position="bottom"
        multiline
        fullWidth
        className="extra-wrapper"
      >
        <span>Trigger</span>
      </Tooltip>
    )

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveAttribute('id', 'custom-tip-id')
    expect(tooltip).toHaveClass(styles.bottom, styles.multiline)

    const wrapper = container.firstElementChild
    expect(wrapper).toHaveClass(styles.wrapper, styles.fullWidth, 'extra-wrapper')
  })

  it('renders children directly without tooltip DOM when disabled or content is empty', () => {
    const { rerender } = render(
      <Tooltip content="Hidden tooltip" disabled>
        <button type="button">Action</button>
      </Tooltip>
    )

    expect(screen.getByRole('button', { name: 'Action' })).toBeInTheDocument()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    rerender(
      <Tooltip content="">
        <button type="button">Action</button>
      </Tooltip>
    )
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('dismisses the tooltip when clicking an enabled interactive trigger (including nested children) and re-enables on pointer leave/enter or unhovered blur', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <Tooltip content="Switch Trophy Room view">
        <button type="button">
          <span>Clubhouse Wall</span>
        </button>
      </Tooltip>
    )

    const wrapper = container.firstElementChild as HTMLElement
    const button = screen.getByRole('button', { name: 'Clubhouse Wall' })

    expect(wrapper).not.toHaveAttribute('data-dismissed')

    // Clicking nested child inside an enabled button immediately dismisses the tooltip
    await user.click(screen.getByText('Clubhouse Wall'))
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')

    // Blur while still hovered must NOT resurface the dismissed tooltip
    fireEvent.mouseEnter(wrapper)
    await user.click(button)
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')
    fireEvent.blur(button)
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')

    // Leaving resets dismissed state for subsequent hovers
    fireEvent.mouseLeave(wrapper)
    expect(wrapper).not.toHaveAttribute('data-dismissed')

    // Pressing Escape while hovered (without focus) dismisses per WCAG 1.4.13
    fireEvent.mouseEnter(wrapper)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')
    fireEvent.mouseLeave(wrapper)
    expect(wrapper).not.toHaveAttribute('data-dismissed')

    // Pressing Escape while focused dismisses and unhovered blur resets
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(wrapper).toHaveAttribute('data-dismissed', 'true')
    fireEvent.blur(button)
    expect(wrapper).not.toHaveAttribute('data-dismissed')
  })

  it('does not dismiss the tooltip when clicking a non-interactive trigger, disabled control, or label for a disabled control', async () => {
    const user = userEvent.setup()
    const { container, rerender } = render(
      <Tooltip content="Explains Dentistry Award">
        <span>Clean Drive Badge</span>
      </Tooltip>
    )

    const wrapper = container.firstElementChild as HTMLElement
    await user.click(screen.getByText('Clean Drive Badge'))
    expect(wrapper).not.toHaveAttribute('data-dismissed')

    rerender(
      <Tooltip content="Only GT3 trophies appear">
        <select aria-label="Car Class" disabled>
          <option value="">All Classes</option>
        </select>
      </Tooltip>
    )
    fireEvent.click(screen.getByLabelText('Car Class'))
    expect(container.firstElementChild).not.toHaveAttribute('data-dismissed')

    rerender(
      <Tooltip content="Disabled checkbox explanation">
        <label>
          <input type="checkbox" disabled />
          <span>Locked setting</span>
        </label>
      </Tooltip>
    )
    fireEvent.click(screen.getByText('Locked setting'))
    expect(container.firstElementChild).not.toHaveAttribute('data-dismissed')
  })

  it('scopes CSS hover to hover-capable devices and uses :focus-visible with data-dismissed instead of :focus-within', () => {
    const css = fs.readFileSync(path.join(__dirname, 'Tooltip.module.css'), 'utf8')
    expect(css).not.toContain(':focus-within')
    expect(css).toContain('@media (hover: hover)')
    expect(css).toContain(":not([data-dismissed='true']):hover")
    expect(css).toContain(":not([data-dismissed='true']):has(:focus-visible)")
  })
})
