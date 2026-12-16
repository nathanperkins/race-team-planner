import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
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

    // 1. Escape dispatched inside focused dialog closes dialog and stops propagation before reaching parent
    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(/Pin Note/i)).toHaveFocus()
    await user.keyboard('{Escape}')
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

  it('keeps Discord spotlight unchecked by default and reveals live preview + message prefill when checked', async () => {
    const user = userEvent.setup()
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-15T09:00:00.000Z',
      pinNote: 'Need 2 GT3 drivers',
      announcement: {
        status: 'sent',
        announcedAt: '2026-12-15T09:00:00.000Z',
        announcedBy: 'Alice',
        threadId: 'thread-777',
        threadCreated: true,
      },
    })

    const onPinChange = vi.fn()
    const onAnnouncementSent = vi.fn()

    render(
      <PinEventButton
        eventId="evt-spotlight"
        eventName="Sebring 12hr"
        isPinned={false}
        pinNote={null}
        announcementContext={{
          fullEventName: 'Unofficial Sebring 12hr',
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
        onPinChange={onPinChange}
        onAnnouncementSent={onAnnouncementSent}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Pin$/i }))
    await user.type(screen.getByLabelText(/Pin Note/i), 'Need 2 GT3 drivers')

    const spotlightCheckbox = screen.getByRole('checkbox', {
      name: /Post spotlight announcement to Discord/i,
    })
    expect(spotlightCheckbox).not.toBeChecked()
    expect(screen.queryByLabelText(/Announcement Headline/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Discord Message/i)).not.toBeInTheDocument()

    // Opting in reveals headline, pitch prefilled from pin note, thread toggle, and live preview
    await user.click(spotlightCheckbox)
    expect(spotlightCheckbox).toBeChecked()

    const headlineInput = screen.getByLabelText(/Announcement Headline/i)
    expect(headlineInput).toHaveValue('📣 Event Spotlight')
    const messageTextarea = screen.getByLabelText(/Discord Message/i)
    expect(messageTextarea).toHaveValue('Need 2 GT3 drivers')

    await user.clear(headlineInput)
    await user.type(headlineInput, '🏁 Unofficial Special Event')

    // Preview updates dynamically
    const preview = screen.getByLabelText('Discord Spotlight Preview')
    expect(within(preview).getByText('🏁 Unofficial Sebring 12hr')).toBeInTheDocument()
    expect(within(preview).getByText('🏁 Unofficial Special Event')).toBeInTheDocument()
    expect(
      within(preview).getByText(/Sebring International Raceway \(International\)/)
    ).toBeInTheDocument()
    expect(within(preview).getByText('• GT3')).toBeInTheDocument()
    expect(within(preview).getByText('• LMP2')).toBeInTheDocument()

    const threadCheckbox = screen.getByRole('checkbox', {
      name: /Create Event Discussion Thread/i,
    })
    await user.click(threadCheckbox)

    await user.click(screen.getByRole('button', { name: /^Pin & Announce$/i }))

    await waitFor(() => {
      expect(pinEventAction).toHaveBeenCalledWith('evt-spotlight', 'Need 2 GT3 drivers', {
        announceOnDiscord: true,
        headline: '🏁 Unofficial Special Event',
        message: 'Need 2 GT3 drivers',
        createDiscussionThread: true,
      })
    })

    expect(onPinChange).toHaveBeenCalledWith({
      pinnedAt: new Date('2026-12-15T09:00:00.000Z'),
      pinNote: 'Need 2 GT3 drivers',
      lastDiscordAnnouncedAt: new Date('2026-12-15T09:00:00.000Z'),
      lastDiscordAnnouncedBy: 'Alice',
      discordTeamsThreadId: 'thread-777',
    })
    expect(onAnnouncementSent).toHaveBeenCalledWith({
      variant: 'success',
      message: 'Event Spotlight posted to Discord and Event Discussion Thread created.',
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('surfaces prior spotlight metadata with re-post warning and preserves pin state if Discord delivery fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-16T18:00:00.000Z'))
    const user = userEvent.setup()

    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-15T09:00:00.000Z',
      pinNote: 'Updated callout',
      announcement: {
        status: 'failed',
        error: 'Discord rate limit exceeded',
      },
    })

    const onPinChange = vi.fn()
    const recentAt = '2026-12-16T15:00:00.000Z'

    render(
      <PinEventButton
        eventId="evt-reannounce"
        eventName="Daytona 24hr"
        isPinned={true}
        pinNote="Original callout"
        announcementContext={{
          hasDiscussionThread: true,
          lastDiscordAnnouncedAt: recentAt,
          lastDiscordAnnouncedBy: 'Alice',
        }}
        onPinChange={onPinChange}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Pinned$/i }))
    expect(screen.getByText(/Last announced 3 hours ago by Alice/i)).toBeInTheDocument()

    const reannounceCheckbox = screen.getByRole('checkbox', {
      name: /Post another spotlight announcement to Discord/i,
    })
    await user.click(reannounceCheckbox)
    expect(
      screen.getByText(
        /Already announced 3 hours ago by Alice — submitting will post a new message to Discord\./i
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/Event Discussion Thread already exists/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('checkbox', { name: /Create Event Discussion Thread/i })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Save & Announce$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Event was pinned, but the Discord announcement failed: Discord rate limit exceeded/i
      )
    })
    expect(onPinChange).toHaveBeenCalledWith({
      pinnedAt: new Date('2026-12-15T09:00:00.000Z'),
      pinNote: 'Updated callout',
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('validates Spotlight headline (>80) & message (>500) limits, preset chips, case-insensitive preview classes, and manual message preservation', async () => {
    const user = userEvent.setup()

    render(
      <PinEventButton
        eventId="evt-validation"
        eventName="Watkins 6hr"
        isPinned={false}
        pinNote={null}
        announcementContext={{
          carClasses: ['GT3', 'gt3', 'LMP2'],
        }}
      />
    )

    await user.click(screen.getByRole('button', { name: /^Pin$/i }))
    await user.click(
      screen.getByRole('checkbox', { name: /Post spotlight announcement to Discord/i })
    )

    // Preset chips toggle headline and update aria-pressed
    const featuredChip = screen.getByRole('button', { name: '✨ Featured Event' })
    expect(featuredChip).toHaveAttribute('aria-pressed', 'false')
    await user.click(featuredChip)
    expect(featuredChip).toHaveAttribute('aria-pressed', 'true')
    const headlineInput = screen.getByLabelText(/Announcement Headline/i)
    expect(headlineInput).toHaveValue('✨ Featured Event')

    // Case-insensitive class deduplication in preview
    const preview = screen.getByLabelText('Discord Spotlight Preview')
    expect(within(preview).getAllByText('• GT3')).toHaveLength(1)
    expect(within(preview).getByText('• LMP2')).toBeInTheDocument()

    // Over-limit headline (>80 code points) marks aria-invalid and blocks submission
    fireEvent.change(headlineInput, { target: { value: '🏁'.repeat(81) } })
    expect(headlineInput).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: /^Pin & Announce$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Announcement headline must be 80 characters or fewer.'
    )
    expect(pinEventAction).not.toHaveBeenCalled()

    // Valid headline, over-limit message (>500 code points) blocks submission
    fireEvent.change(headlineInput, { target: { value: '✨ Featured Event' } })
    const messageInput = screen.getByLabelText(/Discord Message/i)
    fireEvent.change(messageInput, { target: { value: '🔥'.repeat(501) } })
    expect(messageInput).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: /^Pin & Announce$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Announcement message must be 500 characters or fewer.'
    )
    expect(pinEventAction).not.toHaveBeenCalled()

    // Manual edit to message is preserved when updating Pin Note and re-toggling announcement
    fireEvent.change(messageInput, { target: { value: 'Handcrafted Discord pitch' } })
    await user.type(screen.getByLabelText(/Pin Note/i), 'Web-only note')
    await user.click(
      screen.getByRole('checkbox', { name: /Post spotlight announcement to Discord/i })
    )
    await user.click(
      screen.getByRole('checkbox', { name: /Post spotlight announcement to Discord/i })
    )
    expect(screen.getByLabelText(/Discord Message/i)).toHaveValue('Handcrafted Discord pitch')
  })
})
