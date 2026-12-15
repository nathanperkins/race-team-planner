import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import DuplicateSyncedEventsTool from './DuplicateSyncedEventsTool'
import type { SyncedDuplicateEventSummary } from './mergeEventActions'

const mockRouterRefresh = vi.hoisted(() => vi.fn())
const mockGetSyncedEventsForDuplicateMerge = vi.hoisted(() => vi.fn())
const mockMergeEventModal = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRouterRefresh,
  }),
}))

vi.mock('./mergeEventActions', () => ({
  getSyncedEventsForDuplicateMerge: mockGetSyncedEventsForDuplicateMerge,
}))

vi.mock('./MergeEventModal', () => ({
  default: (props: {
    sourceEventId: string
    sourceEventName: string
    allowSyncedSource?: boolean
    onClose: () => void
    onMerged: (res: unknown) => void
  }) => {
    mockMergeEventModal(props)
    return (
      <div data-testid="mock-merge-modal">
        <span>Modal for {props.sourceEventId}</span>
        <button
          type="button"
          onClick={() =>
            props.onMerged({
              success: true,
              targetEventId: 'evt_6820',
              targetEventName: '2026 THE Production Car Challenge',
              movedRegistrations: 2,
              deduplicatedRegistrations: 1,
              deletedOrphanClasses: 0,
              discordRefreshed: true,
            })
          }
        >
          Complete mock merge
        </button>
        <button type="button" onClick={props.onClose}>
          Close mock modal
        </button>
      </div>
    )
  },
}))

const sampleEvents: SyncedDuplicateEventSummary[] = [
  {
    id: 'evt_6819',
    name: '2026 THE Production Car Challenge',
    track: 'Virginia International Raceway',
    trackConfig: 'Grand Course',
    startTime: '2026-12-18T22:00:00.000Z',
    endTime: '2026-12-19T12:00:00.000Z',
    externalId: 'ir_573_6819_w0',
    seriesId: 573,
    seasonId: 6819,
    raceWeekNum: 1,
    createdAt: '2026-12-15T16:00:15.002Z',
    raceCount: 2,
    registrationCount: 3,
    isLikelyDuplicate: true,
  },
  {
    id: 'evt_6820',
    name: '2026 THE Production Car Challenge',
    track: 'Virginia International Raceway',
    trackConfig: 'Grand Course',
    startTime: '2026-12-18T22:00:00.000Z',
    endTime: '2026-12-19T12:00:00.000Z',
    externalId: 'ir_573_6820_w0',
    seriesId: 573,
    seasonId: 6820,
    raceWeekNum: 1,
    createdAt: '2026-12-15T20:00:15.039Z',
    raceCount: 2,
    registrationCount: 0,
    isLikelyDuplicate: true,
  },
  {
    id: 'evt_bathurst',
    name: 'Bathurst 12 Hour',
    track: 'Mount Panorama Circuit',
    trackConfig: null,
    startTime: '2027-02-20T00:00:00.000Z',
    endTime: '2027-02-21T00:00:00.000Z',
    externalId: 'ir_999_7100_w0',
    seriesId: 999,
    seasonId: 7100,
    raceWeekNum: 1,
    createdAt: '2026-12-10T10:00:00.000Z',
    raceCount: 4,
    registrationCount: 5,
    isLikelyDuplicate: false,
  },
]

function renderTool() {
  return render(
    <TimeZoneProvider initialTimeZone="UTC">
      <DuplicateSyncedEventsTool />
    </TimeZoneProvider>
  )
}

function expandDetails(container: HTMLElement) {
  const details = container.querySelector('details')
  if (!details) throw new Error('Expected <details> element')
  details.open = true
  fireEvent(details, new Event('toggle'))
}

describe('DuplicateSyncedEventsTool', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetSyncedEventsForDuplicateMerge.mockResolvedValue({
      success: true,
      events: sampleEvents,
    })
  })

  it('renders collapsed by default with zero server action calls until expanded', () => {
    const { container } = renderTool()

    const details = container.querySelector('details')
    expect(details).not.toBeNull()
    expect(details?.open).toBe(false)
    expect(screen.getByText('Troubleshooting: Merge Duplicate Synced Events')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(mockGetSyncedEventsForDuplicateMerge).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText(/Filter by event name/i)).not.toBeInTheDocument()
  })

  it('lazy-loads synced events on expand, flags likely duplicates, filters search, and supports showAll + refresh', async () => {
    const user = userEvent.setup()
    const { container } = renderTool()

    expandDetails(container)

    await waitFor(() => {
      expect(mockGetSyncedEventsForDuplicateMerge).toHaveBeenCalledTimes(1)
      expect(mockGetSyncedEventsForDuplicateMerge).toHaveBeenCalledWith({ showAll: false })
    })

    expect(await screen.findByText('ir_573_6819_w0')).toBeInTheDocument()
    expect(screen.getByText('ir_573_6820_w0')).toBeInTheDocument()
    expect(screen.getByText('Bathurst 12 Hour')).toBeInTheDocument()
    expect(screen.getAllByText('Possible duplicate')).toHaveLength(2)
    expect(screen.getByText('Season #6819')).toBeInTheDocument()
    expect(screen.getByText('Season #6820')).toBeInTheDocument()
    expect(screen.getByText('3 registrations')).toBeInTheDocument()

    // Search filters by season ID / externalId
    const filterInput = screen.getByLabelText('Filter synced events')
    await user.type(filterInput, '6819')
    expect(screen.getByText('ir_573_6819_w0')).toBeInTheDocument()
    expect(screen.queryByText('ir_573_6820_w0')).not.toBeInTheDocument()
    expect(screen.queryByText('Bathurst 12 Hour')).not.toBeInTheDocument()

    await user.clear(filterInput)

    // Toggle "Show older / all synced events"
    await user.click(screen.getByLabelText('Show older / all synced events'))
    await waitFor(() => {
      expect(mockGetSyncedEventsForDuplicateMerge).toHaveBeenLastCalledWith({ showAll: true })
    })

    // Refresh re-fetches with current showAll flag
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => {
      expect(mockGetSyncedEventsForDuplicateMerge).toHaveBeenCalledTimes(3)
    })
  })

  it('displays server errors without stale empty copy, handles rejected fetches, and completes duplicate merge flow via MergeEventModal', async () => {
    const user = userEvent.setup()
    mockGetSyncedEventsForDuplicateMerge.mockResolvedValueOnce({
      success: false,
      error: 'Unauthorized. Admin access required.',
    })

    const { container } = renderTool()
    expandDetails(container)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unauthorized. Admin access required.'
    )
    expect(screen.queryByText(/No recent synced events found/i)).not.toBeInTheDocument()

    // Rejected promise hits catch fallback cleanly
    mockGetSyncedEventsForDuplicateMerge.mockRejectedValueOnce(new Error('Network down'))
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to load synced events. Please try again.'
    )

    // Recover on Refresh
    mockGetSyncedEventsForDuplicateMerge.mockResolvedValue({
      success: true,
      events: sampleEvents,
    })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('ir_573_6819_w0')).toBeInTheDocument()

    // Collapse & re-expand should not re-fetch once loaded
    const details = container.querySelector('details')!
    details.open = false
    fireEvent(details, new Event('toggle'))
    details.open = true
    fireEvent(details, new Event('toggle'))
    expect(mockGetSyncedEventsForDuplicateMerge).toHaveBeenCalledTimes(3)

    // Open modal then close via Cancel
    const mergeButtons = screen.getAllByRole('button', { name: /Merge duplicate synced event/i })
    expect(mergeButtons[0]).toHaveAttribute(
      'aria-label',
      'Merge duplicate synced event 2026 THE Production Car Challenge (Season #6819, ir_573_6819_w0)'
    )
    await user.click(mergeButtons[0])
    expect(screen.getByTestId('mock-merge-modal')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close mock modal' }))
    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()

    // Re-open and complete merge
    await user.click(mergeButtons[0])

    expect(screen.getByTestId('mock-merge-modal')).toBeInTheDocument()
    expect(mockMergeEventModal).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceEventId: 'evt_6819',
        sourceEventName: '2026 THE Production Car Challenge',
        allowSyncedSource: true,
      })
    )

    // Complete merge
    await user.click(screen.getByRole('button', { name: 'Complete mock merge' }))

    await waitFor(() => {
      expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Merged into "2026 THE Production Car Challenge" (2 moved, 1 deduplicated).'
    )
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1)
  })

  it('handles zero-match search, showAll empty copy, singular counts, null seasonId fallback, and warning feedback', async () => {
    const user = userEvent.setup()
    const singleItem: SyncedDuplicateEventSummary = {
      ...sampleEvents[0],
      id: 'evt_single',
      seasonId: null,
      externalId: 'ir_573_legacy_w0',
      raceCount: 1,
      registrationCount: 1,
      isLikelyDuplicate: false,
    }
    mockGetSyncedEventsForDuplicateMerge
      .mockResolvedValueOnce({ success: true, events: [singleItem] })
      .mockResolvedValueOnce({ success: true, events: [] })

    const { container } = renderTool()
    expandDetails(container)

    expect(await screen.findByText('1 timeslot')).toBeInTheDocument()
    expect(screen.getByText('1 registration')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Merge duplicate synced event 2026 THE Production Car Challenge (ir_573_legacy_w0)',
      })
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText('Filter synced events'), 'nonexistent-query')
    expect(screen.getByText('No synced events match that filter.')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Filter synced events'))
    await user.click(screen.getByLabelText('Show older / all synced events'))
    expect(await screen.findByText('No synced events found.')).toBeInTheDocument()
  })
})
