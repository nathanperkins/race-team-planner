import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PinEventButton from './PinEventButton'
import { pinEventAction, unpinEventAction } from './pinEventActions'

const mockRefresh = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('./pinEventActions', () => ({
  pinEventAction: vi.fn(),
  unpinEventAction: vi.fn(),
}))

describe('PinEventButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows alert error and preserves draft when pinEventAction or unpinEventAction fails', async () => {
    const user = userEvent.setup()
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: false,
      error: 'Database unavailable.',
    })
    vi.mocked(unpinEventAction).mockResolvedValueOnce({
      success: false,
      error: 'Failed to unpin event on server.',
    })

    const onPinChange = vi.fn()
    render(
      <PinEventButton
        eventId="evt-1"
        eventName="Monza 24hr Special"
        isPinned={true}
        pinNote="Original note"
        onPinChange={onPinChange}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Pinned$/i }))
    const textarea = screen.getByLabelText(/Pin Note/i)
    await user.clear(textarea)
    await user.type(textarea, 'Updated draft note')
    await user.click(screen.getByRole('button', { name: /^Save Note$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Database unavailable.')
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(textarea).toHaveValue('Updated draft note')
    expect(onPinChange).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: /^Unpin Event$/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to unpin event on server.')
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(textarea).toHaveValue('Updated draft note')
  })

  it('allows pinning with a blank or whitespace-only note', async () => {
    const user = userEvent.setup()
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-15T09:00:00.000Z',
      pinNote: null,
    })

    const onPinChange = vi.fn()
    render(
      <PinEventButton
        eventId="evt-blank"
        eventName="Sebring 12hr"
        isPinned={false}
        pinNote={null}
        onPinChange={onPinChange}
      />
    )

    const trigger = screen.getByRole('button', { name: /^Pin$/i })
    await user.click(trigger)
    await user.type(screen.getByLabelText(/Pin Note/i), '   ')
    await user.click(screen.getByRole('button', { name: /^Pin Event$/i }))

    await waitFor(() => {
      expect(pinEventAction).toHaveBeenCalledWith('evt-blank', '   ')
    })
    expect(onPinChange).toHaveBeenCalledWith({
      pinnedAt: new Date('2026-12-15T09:00:00.000Z'),
      pinNote: null,
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('closes via Escape, Cancel, and backdrop click without closing parent modal and restores focus to trigger', async () => {
    const user = userEvent.setup()
    const parentEscapeSpy = vi.fn()

    render(
      <div onKeyDown={(e) => e.key === 'Escape' && parentEscapeSpy()}>
        <PinEventButton eventId="evt-close" eventName="Spa 24h" isPinned={false} pinNote={null} />
      </div>
    )

    const trigger = screen.getByRole('button', { name: /^Pin$/i })

    // 1. Escape closes dialog and restores focus without invoking parent Escape handler
    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(parentEscapeSpy).not.toHaveBeenCalled()

    // 2. Cancel closes dialog and restores focus
    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    // 3. Backdrop click closes dialog and restores focus
    await user.click(trigger)
    const dialog = screen.getByRole('dialog')
    fireEvent.click(dialog.parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('counts Unicode emojis by code points without UTF-16 truncation and surfaces validation error past 140 code points', async () => {
    const user = userEvent.setup()
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-15T09:00:00.000Z',
      pinNote: '🏁'.repeat(140),
    })

    render(
      <PinEventButton
        eventId="evt-emoji"
        eventName="Daytona 24hr"
        isPinned={false}
        pinNote={null}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Pin$/i }))
    const textarea = screen.getByLabelText(/Pin Note/i)
    expect(textarea).not.toHaveAttribute('maxlength')
    expect(textarea.getAttribute('aria-describedby')).toBeTruthy()

    // 141 emojis (282 UTF-16 code units, 141 Unicode code points) -> over limit, blocked by validatePinNote
    fireEvent.change(textarea, { target: { value: '🏁'.repeat(141) } })
    expect(screen.getByText('141 / 140')).toBeInTheDocument()
    expect(textarea).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: /^Pin Event$/i }))

    expect(screen.getByRole('alert')).toHaveTextContent('Pin note must be 140 characters or fewer.')
    expect(pinEventAction).not.toHaveBeenCalled()

    // Exactly 140 emojis (280 UTF-16 code units, 140 Unicode code points) -> valid!
    fireEvent.change(textarea, { target: { value: '🏁'.repeat(140) } })
    expect(screen.getByText('140 / 140')).toBeInTheDocument()
    expect(textarea).toHaveAttribute('aria-invalid', 'false')
    await user.click(screen.getByRole('button', { name: /^Pin Event$/i }))

    await waitFor(() => {
      expect(pinEventAction).toHaveBeenCalledWith('evt-emoji', '🏁'.repeat(140))
    })
  })
})
