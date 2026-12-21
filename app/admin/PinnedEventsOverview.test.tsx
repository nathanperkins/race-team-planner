import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import PinnedEventsOverview, { type AdminPinnedEventItem } from './PinnedEventsOverview'
import { pinEventAction, unpinEventAction } from './pinEventActions'

const mockRefresh = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('next/link', async () => {
  const { MockNextLink } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextLink }
})

vi.mock('./pinEventActions', () => ({
  pinEventAction: vi.fn(),
  unpinEventAction: vi.fn(),
}))

const sampleEvents: AdminPinnedEventItem[] = [
  {
    id: 'evt-sebring',
    name: 'Sebring 12hr',
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    startTime: '2027-01-13T22:00:00.000Z',
    endTime: '2027-01-15T02:00:00.000Z',
    pinnedAt: '2026-12-01T10:00:00.000Z',
    pinNote: 'Practice server open',
  },
  {
    id: 'evt-monza',
    name: 'Monza 24hr Special',
    track: 'Autodromo Nazionale Monza',
    trackConfig: null,
    startTime: '2027-01-28T20:00:00.000Z',
    endTime: '2027-01-29T20:00:00.000Z',
    pinnedAt: '2026-12-02T10:00:00.000Z',
    pinNote: null,
  },
]

function renderOverview(events: AdminPinnedEventItem[] = sampleEvents) {
  return render(
    <TimeZoneProvider initialTimeZone="UTC">
      <PinnedEventsOverview events={events} />
    </TimeZoneProvider>
  )
}

describe('PinnedEventsOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders crisp empty state when 0 events are pinned', () => {
    renderOverview([])

    const section = screen.getByRole('region', { name: 'Pinned Events' })
    expect(section).toBeInTheDocument()
    expect(section).toHaveTextContent(/No active pinned events/i)
  })

  it('lists active pinned events with links, notes, and No note fallback', () => {
    renderOverview()

    const section = screen.getByRole('region', { name: 'Pinned Events' })
    expect(section).toHaveTextContent('2 active pins')
    expect(screen.getByRole('link', { name: 'Sebring 12hr' })).toHaveAttribute(
      'href',
      '/events?eventId=evt-sebring'
    )
    expect(section).toHaveTextContent('Practice server open')
    expect(screen.getByRole('link', { name: 'Monza 24hr Special' })).toHaveAttribute(
      'href',
      '/events?eventId=evt-monza'
    )
    expect(section).toHaveTextContent('No note')
  })

  it('supports inline editing a pin note with live 140-char counter and calls pinEventAction + router.refresh', async () => {
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-01T10:00:00.000Z',
      pinNote: 'Final stint spots open',
    })

    renderOverview()

    const editButtons = screen.getAllByRole('button', { name: /Edit Note/i })
    fireEvent.click(editButtons[0]!)

    const input = screen.getByLabelText('Pin note for Sebring 12hr')
    expect(input).toHaveValue('Practice server open')
    expect(screen.getByText('20 / 140')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'Final stint spots open' } })
    expect(screen.getByText('22 / 140')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(pinEventAction).toHaveBeenCalledWith('evt-sebring', 'Final stint spots open')
    })
    expect(screen.getByText('Final stint spots open')).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('unpins an event and removes it from the list immediately on success', async () => {
    vi.mocked(unpinEventAction).mockResolvedValueOnce({
      success: true,
    })

    renderOverview()

    const unpinButtons = screen.getAllByRole('button', { name: /^Unpin$/i })
    fireEvent.click(unpinButtons[0]!)

    await waitFor(() => {
      expect(unpinEventAction).toHaveBeenCalledWith('evt-sebring')
    })
    expect(screen.queryByRole('link', { name: 'Sebring 12hr' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Monza 24hr Special' })).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('displays an alert error message when pin or unpin fails and preserves inline edit draft on save failure', async () => {
    vi.mocked(unpinEventAction).mockResolvedValueOnce({
      success: false,
      error: 'Unauthorized. Admin access required.',
    })
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: false,
      error: 'Save failed on server.',
    })

    renderOverview()

    fireEvent.click(screen.getAllByRole('button', { name: /^Unpin$/i })[0]!)

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unauthorized. Admin access required.')
    })
    expect(screen.getByRole('link', { name: 'Sebring 12hr' })).toBeInTheDocument()
    expect(mockRefresh).not.toHaveBeenCalled()

    // Failed inline save preserves input draft and keeps inline form open
    fireEvent.click(screen.getAllByRole('button', { name: /Edit Note/i })[0]!)
    const input = screen.getByLabelText('Pin note for Sebring 12hr')
    fireEvent.change(input, { target: { value: 'Unsaved admin draft' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Save failed on server.')
    })
    expect(screen.getByLabelText('Pin note for Sebring 12hr')).toHaveValue('Unsaved admin draft')
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('clears an existing note back to No note when saved blank', async () => {
    vi.mocked(pinEventAction).mockResolvedValueOnce({
      success: true,
      pinnedAt: '2026-12-01T10:00:00.000Z',
      pinNote: null,
    })

    renderOverview([sampleEvents[0]!])

    fireEvent.click(screen.getByRole('button', { name: /Edit Note/i }))
    const input = screen.getByLabelText('Pin note for Sebring 12hr')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(pinEventAction).toHaveBeenCalledWith('evt-sebring', '   ')
    })
    expect(screen.getByText('No note')).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('cancels inline editing on Escape, restores focus to Edit Note button, and validates >140 Unicode code points', async () => {
    renderOverview([sampleEvents[0]!])

    fireEvent.click(screen.getByRole('button', { name: /Edit Note/i }))
    const input = screen.getByLabelText('Pin note for Sebring 12hr')
    expect(input).not.toHaveAttribute('maxlength')
    expect(input.getAttribute('aria-describedby')).toBeTruthy()

    // Over-limit emoji string triggers validation alert without calling action
    fireEvent.change(input, { target: { value: '🔥'.repeat(141) } })
    expect(screen.getByText('141 / 140')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent('Pin note must be 140 characters or fewer.')
    expect(pinEventAction).not.toHaveBeenCalled()

    // Pressing Escape cancels editing, clears error, and restores focus to Edit Note button
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByLabelText('Pin note for Sebring 12hr')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Edit Note/i })).toHaveFocus()
  })

  it('displays subtle Discord spotlight attribution when lastDiscordAnnouncedAt is set and omits it when null', () => {
    renderOverview([
      {
        ...sampleEvents[0]!,
        lastDiscordAnnouncedAt: '2026-12-16T17:22:00.000Z',
        lastDiscordAnnouncedBy: 'Alice',
      },
      {
        ...sampleEvents[1]!,
        lastDiscordAnnouncedAt: null,
        lastDiscordAnnouncedBy: null,
      },
    ])

    const section = screen.getByRole('region', { name: 'Pinned Events' })
    expect(section).toHaveTextContent(/Announced 12\/16 • 5:22 PM UTC by Alice/i)
    expect(section.textContent?.match(/Announced/g)).toHaveLength(1)
    expect(section).toHaveTextContent('Monza 24hr Special')
  })
})
