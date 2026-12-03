import { render, screen } from '@testing-library/react'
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
})
