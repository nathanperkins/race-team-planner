import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AnnounceEventButton from './AnnounceEventButton'
import { announceEventAction } from './pinEventActions'

const mockRefresh = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('./pinEventActions', () => ({
  announceEventAction: vi.fn(),
}))

describe('AnnounceEventButton', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders a standalone Announce button with dialog popup semantics and no aria-pressed attribute', () => {
    render(<AnnounceEventButton eventId="evt-1" eventName="Spa 24hr" />)

    const trigger = screen.getByRole('button', { name: /^Announce$/i })
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    expect(trigger).not.toHaveAttribute('aria-pressed')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens with auto-focused headline, renders live Discord preview, and announces without pinning', async () => {
    const user = userEvent.setup()
    vi.mocked(announceEventAction).mockResolvedValueOnce({
      success: true,
      announcement: {
        status: 'sent',
        announcedAt: '2026-12-16T18:00:00.000Z',
        announcedBy: 'Alice',
        threadId: 'thread-standalone-1',
        threadCreated: true,
      },
    })

    const onAnnounced = vi.fn()
    const onAnnouncementSent = vi.fn()

    render(
      <AnnounceEventButton
        eventId="evt-standalone"
        eventName="Sebring 12hr"
        announcementContext={{
          fullEventName: 'Unofficial Sebring 12hr Special',
          track: 'Sebring International Raceway',
          trackConfig: 'International',
          durationMins: 720,
          raceTimes: ['2026-12-20T14:00:00.000Z'],
          carClasses: ['LMP2', 'GT3'],
          tempValue: 76,
          precipChance: 10,
          sportingRuleset: 'IMSA',
          registeredCount: 4,
          hasDiscussionThread: false,
        }}
        onAnnounced={onAnnounced}
        onAnnouncementSent={onAnnouncementSent}
      />
    )

    const trigger = screen.getByRole('button', { name: /^Announce$/i })
    await user.click(trigger)

    const dialog = screen.getByRole('dialog', { name: /Announce Event on Discord/i })
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveTextContent(
      /Posts an Event Spotlight to the Discord notifications channel without pinning this event\./i
    )

    const headlineInput = screen.getByLabelText(/Announcement Headline/i)
    expect(headlineInput).toHaveFocus()
    expect(headlineInput).toHaveValue('📣 Event Spotlight')

    await user.click(screen.getByRole('button', { name: '🏁 Unofficial Special Event' }))
    const messageInput = screen.getByLabelText(/Discord Message/i)
    await user.type(messageInput, 'Join our unofficial weekend run!')
    await user.click(screen.getByRole('checkbox', { name: /Create Event Discussion Thread/i }))

    const preview = screen.getByLabelText('Discord Spotlight Preview')
    expect(within(preview).getByText('🏁 Unofficial Sebring 12hr Special')).toBeInTheDocument()
    expect(within(preview).getByText('🏁 Unofficial Special Event')).toBeInTheDocument()
    expect(within(preview).getByText('Join our unofficial weekend run!')).toBeInTheDocument()
    expect(within(preview).getByText('• GT3')).toBeInTheDocument()
    expect(within(preview).getByText('• LMP2')).toBeInTheDocument()
    expect(within(preview).getByText('View Thread')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Post Spotlight$/i }))

    await waitFor(() => {
      expect(announceEventAction).toHaveBeenCalledWith('evt-standalone', {
        headline: '🏁 Unofficial Special Event',
        message: 'Join our unofficial weekend run!',
        createDiscussionThread: true,
      })
    })

    expect(onAnnounced).toHaveBeenCalledWith({
      lastDiscordAnnouncedAt: new Date('2026-12-16T18:00:00.000Z'),
      lastDiscordAnnouncedBy: 'Alice',
      discordTeamsThreadId: 'thread-standalone-1',
    })
    expect(onAnnouncementSent).toHaveBeenCalledWith({
      variant: 'success',
      message: 'Event Spotlight posted to Discord and Event Discussion Thread created.',
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('closes cleanly via capture-phase Escape, Cancel, and backdrop without closing parent modal', async () => {
    const user = userEvent.setup()
    const parentEscapeSpy = vi.fn()

    render(
      <div onKeyDown={(e) => e.key === 'Escape' && parentEscapeSpy()}>
        <AnnounceEventButton eventId="evt-escape" eventName="Spa 24hr" />
      </div>
    )

    const trigger = screen.getByRole('button', { name: /^Announce$/i })

    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(/Announcement Headline/i)).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(parentEscapeSpy).not.toHaveBeenCalled()

    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    const dialog = screen.getByRole('dialog')
    fireEvent.click(dialog.parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('validates >80 headline / >500 message, surfaces deterministic re-announce warning, and preserves drafts on server failure', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-16T18:00:00.000Z'))
    const user = userEvent.setup()

    vi.mocked(announceEventAction).mockResolvedValueOnce({
      success: false,
      error: 'Discord rate limit exceeded',
    })

    const onAnnounced = vi.fn()

    render(
      <AnnounceEventButton
        eventId="evt-reannounce"
        eventName="Daytona 24hr"
        announcementContext={{
          hasDiscussionThread: true,
          lastDiscordAnnouncedAt: '2026-12-16T15:00:00.000Z',
          lastDiscordAnnouncedBy: 'Alice',
        }}
        onAnnounced={onAnnounced}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Announce$/i }))
    expect(
      screen.getByText(
        /Already announced 3 hours ago by Alice — submitting will post a new message to Discord\./i
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/Event Discussion Thread already exists/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('checkbox', { name: /Create Event Discussion Thread/i })
    ).not.toBeInTheDocument()

    const headlineInput = screen.getByLabelText(/Announcement Headline/i)
    fireEvent.change(headlineInput, { target: { value: '📣'.repeat(81) } })
    expect(headlineInput).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: /^Post Another Spotlight$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Announcement headline must be 80 characters or fewer.'
    )
    expect(announceEventAction).not.toHaveBeenCalled()

    fireEvent.change(headlineInput, { target: { value: '📣 Second Call' } })
    const messageInput = screen.getByLabelText(/Discord Message/i)
    fireEvent.change(messageInput, { target: { value: '🔥'.repeat(501) } })
    expect(messageInput).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: /^Post Another Spotlight$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Announcement message must be 500 characters or fewer.'
    )
    expect(announceEventAction).not.toHaveBeenCalled()

    fireEvent.change(messageInput, { target: { value: 'Final stint call' } })
    await user.click(screen.getByRole('button', { name: /^Post Another Spotlight$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Discord rate limit exceeded')
    })
    expect(messageInput).toHaveValue('Final stint call')
    expect(onAnnounced).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    // Typing clears prior alert error
    fireEvent.change(messageInput, { target: { value: 'Updated stint call' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('traps Tab and Shift+Tab focus, guards in-flight submission, handles warning/rejection/X close cleanly', async () => {
    const user = userEvent.setup()
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return document.body
      },
    })

    try {
      let releaseSubmit!: (val: {
        success: true
        announcement: {
          status: 'sent'
          announcedAt: string
          announcedBy: string | null
          threadId: string | null
          threadCreated: boolean
          warning?: string | null
        }
      }) => void
      const submitGate = new Promise<{
        success: true
        announcement: {
          status: 'sent'
          announcedAt: string
          announcedBy: string | null
          threadId: string | null
          threadCreated: boolean
          warning?: string | null
        }
      }>((resolve) => {
        releaseSubmit = resolve
      })

      vi.mocked(announceEventAction).mockReturnValueOnce(submitGate)
      const onAnnounced = vi.fn()
      const onAnnouncementSent = vi.fn()

      render(
        <AnnounceEventButton
          eventId="evt-trap"
          eventName="Watkins Glen 6hr"
          onAnnounced={onAnnounced}
          onAnnouncementSent={onAnnouncementSent}
        />
      )

      const trigger = screen.getByRole('button', { name: /^Announce$/i })
      await user.click(trigger)

      const closeBtn = screen.getByRole('button', { name: /Close announce dialog/i })
      const submitBtn = screen.getByRole('button', { name: /^Post Spotlight$/i })

      // Shift+Tab from first focusable wraps to last (submitBtn)
      closeBtn.focus()
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      expect(submitBtn).toHaveFocus()

      // Tab from last focusable wraps to first (closeBtn)
      await user.keyboard('{Tab}')
      expect(closeBtn).toHaveFocus()

      // Clicking X closes dialog and restores focus to trigger
      await user.click(closeBtn)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()

      // Open again and test in-flight state + warning resolution
      await user.click(trigger)
      await user.click(screen.getByRole('button', { name: /^Post Spotlight$/i }))

      expect(screen.getByRole('button', { name: /Posting Spotlight\.\.\./i })).toBeDisabled()
      expect(screen.getByLabelText(/Announcement Headline/i)).toBeDisabled()
      expect(screen.getByLabelText(/Discord Message/i)).toBeDisabled()
      expect(screen.getByRole('button', { name: /^Cancel$/i })).toBeDisabled()
      expect(screen.getByRole('button', { name: /Close announce dialog/i })).toBeDisabled()
      expect(screen.getByRole('button', { name: '🏁 Unofficial Special Event' })).toBeDisabled()

      // Escape & backdrop are ignored while submitting
      await user.keyboard('{Escape}')
      const dialog = screen.getByRole('dialog')
      fireEvent.click(dialog.parentElement!)
      expect(dialog).toBeInTheDocument()

      releaseSubmit({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: '2026-12-16T19:00:00.000Z',
          announcedBy: 'Alice',
          threadId: null,
          threadCreated: false,
          warning: 'Posted announcement, but failed to create the Event Discussion Thread.',
        },
      })

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
      expect(onAnnounced).toHaveBeenCalledTimes(1)
      expect(onAnnouncementSent).toHaveBeenCalledWith({
        variant: 'warning',
        message: 'Posted announcement, but failed to create the Event Discussion Thread.',
      })

      // Rejected promise catch fallback preserves dialog and draft
      vi.mocked(announceEventAction).mockRejectedValueOnce(new Error('Network down'))
      await user.click(trigger)
      await user.type(screen.getByLabelText(/Discord Message/i), 'Keep this draft')
      await user.click(screen.getByRole('button', { name: /^Post Spotlight$/i }))

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Failed to send Discord announcement. Please try again.'
        )
      })
      expect(screen.getByLabelText(/Discord Message/i)).toHaveValue('Keep this draft')
    } finally {
      if (descriptor) {
        Object.defineProperty(HTMLElement.prototype, 'offsetParent', descriptor)
      } else {
        delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent
      }
    }
  })
})
