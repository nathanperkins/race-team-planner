import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EventDetailModal from './EventDetailModal'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import { describe, it, expect, vi, afterEach } from 'vitest'

// Mock icons to avoid lucide-react render issues in tests if any
vi.mock('lucide-react', () => ({
  X: () => <div data-testid="icon-x" />,
  Cloud: () => <div data-testid="icon-cloud" />,
  Globe: () => <div data-testid="icon-globe" />,
  ShieldCheck: () => <div data-testid="icon-shield-check" />,
  ShieldX: () => <div data-testid="icon-shield-x" />,
  Thermometer: () => <div data-testid="icon-thermometer" />,
  Droplets: () => <div data-testid="icon-droplets" />,
  Timer: () => <div data-testid="icon-timer" />,
  MapPin: () => <div data-testid="icon-map-pin" />,
  Calendar: () => <div data-testid="icon-calendar" />,
  CalendarPlus: () => <div data-testid="icon-calendar-plus" />,
  Chrome: () => <div data-testid="icon-chrome" />,
  Mail: () => <div data-testid="icon-mail" />,
  Download: () => <div data-testid="icon-download" />,
  Car: () => <div data-testid="icon-car" />,
  ExternalLink: () => <div data-testid="icon-external-link" />,
  Trophy: () => <div data-testid="icon-trophy" />,
}))

vi.mock('@/components/AddToCalendarButton', () => ({
  default: (props: any) => (
    <button data-testid="add-to-calendar-button" data-thread-id={props.discordTeamsThreadId ?? ''}>
      {props.children}
    </button>
  ),
}))

// Mock RaceDetails to render children so we can test driver/team lists
vi.mock('@/components/RaceDetails', () => ({
  default: ({ race, discordTeamsThreadId, discordTeamThreads }: any) => (
    <div
      data-testid={`race-details-${race.id}`}
      data-event-thread-id={discordTeamsThreadId ?? ''}
      data-team-threads={JSON.stringify(discordTeamThreads ?? {})}
    >
      {race.registrations?.map((reg: any) => (
        <div key={reg.id}>
          {reg.user?.name}
          {reg.team?.name}
        </div>
      ))}
    </div>
  ),
}))

// Mock EditEventButton
vi.mock('@/app/admin/EditEventButton', () => ({
  default: () => <div data-testid="edit-event-btn">Edit Event</div>,
}))

// Mock MergeEventButton
vi.mock('@/app/admin/MergeEventButton', () => ({
  default: ({
    onMerged,
  }: {
    onMerged?: (result: {
      success: true
      targetEventId: string
      targetEventName: string
      movedRegistrations: number
      deduplicatedRegistrations: number
      deletedOrphanClasses: number
      discordRefreshed: boolean
      warning?: string
    }) => void
  }) => (
    <button
      type="button"
      data-testid="merge-event-btn"
      data-has-on-merged={String(typeof onMerged === 'function')}
      onClick={() =>
        onMerged?.({
          success: true,
          targetEventId: 'tgt-synced-1',
          targetEventName: 'Synced Target',
          movedRegistrations: 2,
          deduplicatedRegistrations: 0,
          deletedOrphanClasses: 1,
          discordRefreshed: false,
          warning: 'Event merged, but Discord threads could not be refreshed automatically.',
        })
      }
    >
      Merge Event
    </button>
  ),
}))

describe('EventDetailModal', () => {
  // Mock Event Data
  const mockEvent = {
    id: 'evt-123',
    name: 'Test Series - 2026 Season 1',
    description: 'Test Description',
    startTime: new Date('2026-03-06T19:00:00Z'), // This should be Week 12 of 2026 S1
    endTime: new Date('2026-03-07T00:00:00Z'),
    track: 'Test Track',
    trackConfig: 'Full Course',
    durationMins: 60,
    licenseGroup: 4,
    tempValue: 70,
    tempUnits: 0,
    relHumidity: 50,
    skies: 1,
    precipChance: 0,
    carClasses: [{ id: 1, name: 'GT3 Class', shortName: 'GT3' }],
    races: [
      {
        id: 'race-1',
        startTime: new Date('2026-03-06T19:00:00Z'),
        endTime: new Date('2026-03-07T00:00:00Z'),
        registrations: [
          {
            id: 'reg-1',
            user: { name: 'Driver 1' },
            team: { name: 'Team Alpha' },
          },
          {
            id: 'reg-2',
            user: { name: 'Driver 2' },
            team: null,
          },
        ],
      },
    ],
  }

  const defaultProps = {
    event: mockEvent as any,
    onClose: vi.fn(),
    isAdmin: false,
    userId: 'user-1',
    userLicenseLevel: null,
    teams: [],
    discordGuildId: 'guild-1',
  }

  it('renders season and calendar week information when raceWeekNum is not set', () => {
    render(<EventDetailModal {...defaultProps} />)

    // Based on our previous verification:
    // March 6, 2026 is Week 12 of Season 1, 2026.
    // The modal should display "2026 • Season 1 • Week 12"

    const seasonText = screen.getByText(/2026 • Season 1 • Week 12/i)
    expect(seasonText).toBeInTheDocument()
  })

  it('prefers actual iRacing series raceWeekNum over calendar week for biweekly/non-weekly events', () => {
    render(
      <EventDetailModal
        {...defaultProps}
        event={
          {
            ...mockEvent,
            startTime: new Date('2027-01-16T14:00:00Z'), // Calendar Week 5 of 2027 S1
            raceWeekNum: 3, // Actual biweekly IMSA series Week 3
          } as any
        }
      />
    )

    expect(screen.getByText(/2027 • Season 1 • Week 3/i)).toBeInTheDocument()
    expect(screen.queryByText(/2027 • Season 1 • Week 5/i)).not.toBeInTheDocument()
  })

  it('renders track name correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/Test Track - Full Course/)).toBeInTheDocument()
  })

  it('renders car class correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/GT3/)).toBeInTheDocument()
  })

  it('renders the description correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/Test Description/)).toBeInTheDocument()
  })

  it('renders the temp correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/70\s*°\s*F/)).toBeInTheDocument()
  })

  it('renders the start time correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/3\/6/)).toBeInTheDocument()
    expect(screen.getByText(/11:00 AM PST/)).toBeInTheDocument()
  })

  it('renders the duration correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/1h/)).toBeInTheDocument()
  })

  it('renders the drivers correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/Driver 1/)).toBeInTheDocument()
    expect(screen.getByText(/Driver 2/)).toBeInTheDocument()
  })
  it('renders the teams correctly', () => {
    render(<EventDetailModal {...defaultProps} />)
    expect(screen.getByText(/Team Alpha/)).toBeInTheDocument()
  })

  describe('add-to-calendar button on timeslot pills', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('shows the calendar button for upcoming timeslots', () => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z')) // before the race
      render(<EventDetailModal {...defaultProps} />)
      expect(screen.getByTestId('add-to-calendar-button')).toBeInTheDocument()
    })

    it('hides the calendar button for past timeslots', () => {
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z')) // after the race ended
      render(<EventDetailModal {...defaultProps} />)
      expect(screen.queryByTestId('add-to-calendar-button')).not.toBeInTheDocument()
    })
  })

  it('updates displayed race times when changing the display time zone selector', async () => {
    const user = userEvent.setup()
    render(
      <TimeZoneProvider initialTimeZone="America/Los_Angeles">
        <EventDetailModal {...defaultProps} />
      </TimeZoneProvider>
    )

    expect(screen.getByText(/11:00 AM PST/)).toBeInTheDocument()

    const tzSelect = screen.getByLabelText(/display time zone/i)
    await user.selectOptions(tzSelect, 'UTC')

    expect(screen.getByText(/7:00 PM UTC/)).toBeInTheDocument()
  })

  it('shows the timezone abbreviation on every timeslot pill for multi-timeslot events', () => {
    const multiRaceEvent = {
      ...mockEvent,
      races: [
        {
          id: 'race-1',
          startTime: new Date('2026-03-06T19:00:00Z'),
          endTime: new Date('2026-03-06T20:00:00Z'),
          registrations: [],
        },
        {
          id: 'race-2',
          startTime: new Date('2026-03-07T01:00:00Z'),
          endTime: new Date('2026-03-07T02:00:00Z'),
          registrations: [],
        },
      ],
    }

    render(
      <TimeZoneProvider initialTimeZone="America/Los_Angeles">
        <EventDetailModal {...defaultProps} event={multiRaceEvent as any} />
      </TimeZoneProvider>
    )

    expect(screen.getByText(/3\/6\s*•\s*11:00 AM PST/)).toBeInTheDocument()
    expect(screen.getByText(/3\/6\s*•\s*5:00 PM PST/)).toBeInTheDocument()
  })

  it('displays an Open to All badge when event has no license requirement', () => {
    render(
      <EventDetailModal
        {...defaultProps}
        event={{ ...mockEvent, licenseGroup: null } as any}
        userLicenseLevel={null}
      />
    )

    const badge = screen.getByText('Open to All')
    expect(badge).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some((t) => t.textContent === 'No license requirement — open to all drivers')
    ).toBe(true)
    expect(screen.queryByText('N/A')).not.toBeInTheDocument()
  })

  it('passes event-level discordTeamsThreadId and race-scoped discordTeamThreads to RaceDetails and AddToCalendarButton', () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const threadedEvent = {
      ...mockEvent,
      discordTeamsThreadId: 'event-thread-77',
      discordTeamThreads: {
        'race-1': { 'team-a': 'thread-slot-1' },
        'race-2': { 'team-a': 'thread-slot-2' },
      },
      races: [
        {
          id: 'race-1',
          startTime: new Date('2026-03-06T19:00:00Z'),
          endTime: new Date('2026-03-06T20:00:00Z'),
          registrations: [],
        },
        {
          id: 'race-2',
          startTime: new Date('2026-03-07T01:00:00Z'),
          endTime: new Date('2026-03-07T02:00:00Z'),
          registrations: [],
        },
      ],
    }

    render(<EventDetailModal {...defaultProps} event={threadedEvent as any} />)

    const calButtons = screen.getAllByTestId('add-to-calendar-button')
    expect(calButtons).toHaveLength(2)
    expect(calButtons[0]).toHaveAttribute('data-thread-id', 'event-thread-77')
    expect(calButtons[1]).toHaveAttribute('data-thread-id', 'event-thread-77')

    const race1Details = screen.getByTestId('race-details-race-1')
    const race2Details = screen.getByTestId('race-details-race-2')
    expect(race1Details).toHaveAttribute('data-event-thread-id', 'event-thread-77')
    expect(race1Details).toHaveAttribute(
      'data-team-threads',
      JSON.stringify({ 'team-a': 'thread-slot-1' })
    )
    expect(race2Details).toHaveAttribute('data-event-thread-id', 'event-thread-77')
    expect(race2Details).toHaveAttribute(
      'data-team-threads',
      JSON.stringify({ 'team-a': 'thread-slot-2' })
    )
    vi.useRealTimers()
  })

  it('renders MergeEventButton next to EditEventButton for admins on manual events and forwards full MergeEventSuccessResult', async () => {
    const user = userEvent.setup()
    const onEventMerged = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      })
    )

    render(
      <EventDetailModal
        {...defaultProps}
        isAdmin={true}
        event={{ ...mockEvent, externalId: null } as any}
        onEventMerged={onEventMerged}
      />
    )

    expect(screen.getByTestId('edit-event-btn')).toBeInTheDocument()
    const mergeBtn = screen.getByTestId('merge-event-btn')
    expect(mergeBtn).toBeInTheDocument()
    expect(mergeBtn).toHaveAttribute('data-has-on-merged', 'true')

    await user.click(mergeBtn)
    expect(onEventMerged).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        targetEventId: 'tgt-synced-1',
        warning: 'Event merged, but Discord threads could not be refreshed automatically.',
      })
    )
    vi.unstubAllGlobals()
  })

  it('does not pass onMerged to MergeEventButton when onEventMerged is undefined', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      })
    )

    render(
      <EventDetailModal
        {...defaultProps}
        isAdmin={true}
        event={{ ...mockEvent, externalId: null } as any}
      />
    )

    expect(screen.getByTestId('merge-event-btn')).toHaveAttribute('data-has-on-merged', 'false')
    vi.unstubAllGlobals()
  })

  it('hides MergeEventButton for non-admins and for synced events', () => {
    const { rerender } = render(
      <EventDetailModal
        {...defaultProps}
        isAdmin={false}
        event={{ ...mockEvent, externalId: null } as any}
      />
    )
    expect(screen.queryByTestId('merge-event-btn')).not.toBeInTheDocument()

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      })
    )
    rerender(
      <EventDetailModal
        {...defaultProps}
        isAdmin={true}
        event={{ ...mockEvent, externalId: 'ir-synced-1' } as any}
      />
    )
    expect(screen.queryByTestId('merge-event-btn')).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('renders Verified Race Results when event has raceResults and omits section when empty', () => {
    const { rerender } = render(<EventDetailModal {...defaultProps} />)
    expect(screen.queryByTestId('event-race-results')).not.toBeInTheDocument()

    rerender(
      <EventDetailModal
        {...defaultProps}
        event={
          {
            ...mockEvent,
            raceResults: [
              {
                id: 'rr-modal-1',
                subsessionId: 80999111,
                iracingTeamId: -330963,
                eventName: 'Test Series - 2026 Season 1',
                trackName: 'Test Track',
                trackConfig: 'Full Course',
                carClassName: 'GT3',
                teamName: 'APEX Blue',
                startTime: new Date('2026-03-06T19:00:00Z'),
                raceDurationMins: 360,
                finishPosition: 1,
                finishPositionInClass: 1,
                carsInClass: 16,
                carsOverall: 40,
                strengthOfField: 2800,
                lapsComplete: 205,
                incidents: 6,
                reasonOut: 'Running',
                isDisqualified: false,
                isFinished: true,
                drivers: [
                  {
                    id: 'rrd-m1',
                    custId: 1001,
                    displayName: 'Driver One',
                    lapsComplete: 205,
                    incidents: 6,
                    user: { id: 'u1', name: 'Planner One' },
                  },
                ],
              },
            ],
          } as any
        }
      />
    )

    expect(screen.getByTestId('event-race-results')).toBeInTheDocument()
    expect(screen.getByText('Verified Race Results')).toBeInTheDocument()
    expect(screen.getByText('1st of 16 in GT3')).toBeInTheDocument()
    // Non-admin viewer never sees Dentistry Awards or preview bar
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('event-dentistry-preview-bar')).not.toBeInTheDocument()
    expect(screen.getByText('Planner One')).toBeInTheDocument()
  })
})
