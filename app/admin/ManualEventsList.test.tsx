import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import ManualEventsList, { type AdminManualEventItem } from './ManualEventsList'
import type { MergeEventSuccessResult } from './mergeEventActions'

const mockRefresh = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}))

vi.mock('@/components/TimeZoneProvider', () => ({
  useTimeZone: () => ({
    timeZone: 'America/Los_Angeles',
  }),
}))

const editEventButtonSpy = vi.fn()
vi.mock('./EditEventButton', () => ({
  default: (props: Record<string, unknown>) => {
    editEventButtonSpy(props)
    return <button type="button">Mock Edit</button>
  },
}))

let capturedOnMerged: ((result: MergeEventSuccessResult) => void) | undefined
vi.mock('./MergeEventButton', () => ({
  default: ({
    event,
    onMerged,
  }: {
    event: { id: string; name: string }
    onMerged?: (result: MergeEventSuccessResult) => void
  }) => {
    capturedOnMerged = onMerged
    return (
      <button type="button" data-testid={`merge-${event.id}`}>
        Mock Merge
      </button>
    )
  },
}))

const sampleEvent: AdminManualEventItem = {
  id: 'evt-manual-1',
  name: 'Daytona 24 Placeholder',
  track: 'Daytona International Speedway',
  trackConfig: 'Road Course',
  description: 'Early signups',
  startTime: '2026-01-17T12:00:00.000Z',
  endTime: '2026-01-18T12:00:00.000Z',
  durationMins: 1440,
  licenseGroup: 4,
  tempValue: 70,
  tempUnits: 0,
  relHumidity: 50,
  skies: 1,
  precipChance: 0,
  carClasses: [
    { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 100 },
    { id: 'cc-gtp', name: 'IMSA GTP', shortName: 'GTP', externalId: 200 },
  ],
  races: [
    {
      id: 'race-1',
      startTime: '2026-01-17T12:00:00.000Z',
      endTime: '2026-01-18T12:00:00.000Z',
      registrationCount: 3,
    },
    {
      id: 'race-2',
      startTime: '2026-01-17T16:00:00.000Z',
      endTime: '2026-01-18T16:00:00.000Z',
      registrationCount: 2,
    },
  ],
}

describe('ManualEventsList', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capturedOnMerged = undefined
  })

  it('renders an empty state message when there are no manual events', () => {
    render(<ManualEventsList events={[]} />)
    expect(screen.getByText('Manual Custom Events')).toBeInTheDocument()
    expect(screen.getByText('No manual custom events.')).toBeInTheDocument()
  })

  it('renders event metadata, plural/singular counts, and forwards availableCarClasses to EditEventButton', () => {
    const availableCarClasses = [
      { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 100 },
    ]
    const singleRaceEvent: AdminManualEventItem = {
      ...sampleEvent,
      id: 'evt-manual-2',
      name: 'Single Slot Event',
      trackConfig: null,
      carClasses: [],
      races: [
        {
          id: 'race-single',
          startTime: '2026-02-01T12:00:00.000Z',
          endTime: '2026-02-01T15:00:00.000Z',
          registrationCount: 1,
        },
      ],
    }

    render(
      <ManualEventsList
        events={[sampleEvent, singleRaceEvent]}
        availableCarClasses={availableCarClasses}
      />
    )

    expect(screen.getByText('Daytona 24 Placeholder')).toBeInTheDocument()
    expect(screen.getByText('Daytona International Speedway (Road Course)')).toBeInTheDocument()
    expect(screen.getByText('2 timeslots')).toBeInTheDocument()
    expect(screen.getByText('5 registrations')).toBeInTheDocument()
    expect(screen.getByText('GT3, GTP')).toBeInTheDocument()

    expect(screen.getByText('Single Slot Event')).toBeInTheDocument()
    expect(screen.getByText('1 timeslot')).toBeInTheDocument()
    expect(screen.getByText('1 registration')).toBeInTheDocument()

    expect(editEventButtonSpy).toHaveBeenCalledTimes(2)
    expect(editEventButtonSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        availableCarClasses,
        event: expect.objectContaining({
          id: 'evt-manual-1',
          name: 'Daytona 24 Placeholder',
          carClasses: sampleEvent.carClasses,
        }),
      })
    )
  })

  it('shows merge success and warning feedback and refreshes the router on merge completion', () => {
    render(<ManualEventsList events={[sampleEvent]} />)

    expect(capturedOnMerged).toBeDefined()
    fireEvent.click(screen.getByTestId('merge-evt-manual-1'))

    // Simulate clean merge with deduplication
    act(() => {
      capturedOnMerged!({
        success: true,
        targetEventId: 'evt-synced-1',
        targetEventName: 'iRacing Daytona 24',
        movedRegistrations: 4,
        deduplicatedRegistrations: 1,
        deletedOrphanClasses: 1,
        discordRefreshed: true,
      })
    })

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Merged into "iRacing Daytona 24" (4 moved, 1 deduplicated).')
    expect(mockRefresh).toHaveBeenCalledTimes(1)

    // Simulate merge with non-blocking Discord refresh warning
    act(() => {
      capturedOnMerged!({
        success: true,
        targetEventId: 'evt-synced-1',
        targetEventName: 'iRacing Daytona 24',
        movedRegistrations: 2,
        deduplicatedRegistrations: 0,
        deletedOrphanClasses: 0,
        discordRefreshed: false,
        warning: 'Discord threads could not be refreshed automatically.',
      })
    })

    expect(screen.getByRole('status')).toHaveTextContent(
      'Merged into "iRacing Daytona 24" (2 moved). Discord threads could not be refreshed automatically.'
    )
    expect(mockRefresh).toHaveBeenCalledTimes(2)
  })
})
