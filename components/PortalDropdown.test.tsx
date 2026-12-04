import { useRef, useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import PortalDropdown from './PortalDropdown'

function TestHarness({
  initialOpen = false,
  onCloseSpy,
  align = 'left',
}: {
  initialOpen?: boolean
  onCloseSpy?: () => void
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(initialOpen)
  const triggerRef = useRef<HTMLDivElement>(null)

  return (
    <div data-testid="clipping-modal" style={{ overflow: 'hidden' }}>
      <div ref={triggerRef}>
        <button type="button" onClick={() => setOpen((prev) => !prev)}>
          Toggle Menu
        </button>
      </div>
      <PortalDropdown
        isOpen={open}
        anchorRef={triggerRef}
        align={align}
        role="menu"
        ariaLabel="Test options"
        onClose={() => {
          setOpen(false)
          onCloseSpy?.()
        }}
      >
        <button type="button" role="menuitem">
          Option A
        </button>
      </PortalDropdown>
    </div>
  )
}

describe('PortalDropdown', () => {
  it('renders menu into document.body outside clipping modal with fixed positioning', async () => {
    const user = userEvent.setup()
    render(<TestHarness />)

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Toggle Menu' }))

    const menu = screen.getByRole('menu', { name: 'Test options' })
    const modal = screen.getByTestId('clipping-modal')
    expect(document.body.contains(menu)).toBe(true)
    expect(modal.contains(menu)).toBe(false)
    expect(menu.style.position).toBe('fixed')
    expect(menu.style.zIndex).toBe('1350')
  })

  it('closes on outside click and Escape key, but stays open when clicking inside menu', async () => {
    const onCloseSpy = vi.fn()
    const user = userEvent.setup()
    render(<TestHarness initialOpen onCloseSpy={onCloseSpy} />)

    const menu = screen.getByRole('menu')
    expect(menu).toBeInTheDocument()

    // Clicking inside the portaled menu does not trigger outside-click close
    await user.click(screen.getByRole('menuitem', { name: 'Option A' }))
    expect(onCloseSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()

    // Pressing Escape closes the menu
    await user.keyboard('{Escape}')
    expect(onCloseSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    // Reopen and click outside on document.body
    await user.click(screen.getByRole('button', { name: 'Toggle Menu' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.click(document.body)
    expect(onCloseSpy).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('flips upward when anchor is near the bottom of the viewport', async () => {
    const originalInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 520,
      bottom: 560,
      left: 100,
      right: 300,
      width: 200,
      height: 40,
      x: 100,
      y: 520,
      toJSON: () => ({}),
    })

    try {
      render(<TestHarness initialOpen />)
      const menu = screen.getByRole('menu')
      expect(menu.style.top).toBe('auto')
      expect(parseInt(menu.style.bottom, 10)).toBeGreaterThan(0)
    } finally {
      rectSpy.mockRestore()
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: originalInnerHeight,
      })
    }
  })
})
