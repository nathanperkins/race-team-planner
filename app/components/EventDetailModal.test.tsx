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
  ChevronDown: () => <div data-testid="icon-chevron-down" />,
  ChevronRight: () => <div data-testid="icon-chevron-right" />,
  ExternalLink: () => <div data-testid="icon-external-link" />,
  Fuel: () => <div data-testid="icon-fuel" />,
  Info: () => <div data-testid="icon-info" />,
  RotateCcw: () => <div data-testid="icon-rotate-ccw" />,
  Scale: () => <div data-testid="icon-scale" />,
  Sparkles: () => <div data-testid="icon-sparkles" />,
  Trophy: () => <div data-testid="icon-trophy" />,
  Wrench: () => <div data-testid="icon-wrench" />,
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
  default: ({ race, discordTeamsThreadId, discordTeamThreads, onDropdownToggle }: any) => (
    <div
      data-testid={`race-details-${race.id}`}
      data-event-thread-id={discordTeamsThreadId ?? ''}
      data-team-threads={JSON.stringify(discordTeamThreads ?? {})}
    >
      {onDropdownToggle && (
        <button
          type="button"
          data-testid={`mock-dropdown-open-${race.id}`}
          onClick={() => onDropdownToggle(true)}
        >
          Open mock dropdown
        </button>
      )}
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
    // Non-admin viewer sees graduated Dentistry Awards (no preview bar)
    expect(screen.getByText(/Gold Dentistry · 1\.00x\/hr \(6x in 6h\)/)).toBeInTheDocument()
    expect(screen.queryByTestId('event-dentistry-preview-bar')).not.toBeInTheDocument()
    expect(screen.getByText('Planner One')).toBeInTheDocument()
  })

  describe('results-first collapsible pre-race registrations', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    const sampleResult = {
      id: 'rr-1',
      subsessionId: 91000001,
      iracingTeamId: -330961,
      eventName: 'Petit Le Mans 6hr',
      trackName: 'Road Atlanta',
      trackConfig: 'Full Course',
      carClassName: 'GT3',
      teamName: 'Team Red Racing',
      startTime: new Date('2026-10-24T14:00:00Z'),
      raceDurationMins: 360,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 18,
      carsOverall: 48,
      strengthOfField: 3120,
      lapsComplete: 415,
      incidents: 4,
      reasonOut: 'Running',
      isDisqualified: false,
      isFinished: true,
      drivers: [
        {
          id: 'rrd-1',
          custId: 100001,
          displayName: 'Alice Anderson',
          lapsComplete: 142,
          incidents: 2,
          user: { id: 'u-1', name: 'Alice' },
        },
      ],
    }

    it('collapses pre-race registrations by default for completed events with verified results and deduplicates drivers across timeslots', () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))

      const multiSlotCompletedEvent = {
        ...mockEvent,
        id: 'evt-completed-multi',
        races: [
          {
            id: 'race-slot-1',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              {
                id: 'reg-a1',
                userId: 'u-alice',
                manualDriverId: null,
                user: { id: 'u-alice', name: 'Alice' },
                team: { name: 'Team Red' },
              },
              {
                id: 'reg-b1',
                userId: 'u-bob',
                manualDriverId: null,
                user: { id: 'u-bob', name: 'Bob' },
                team: { name: 'Team Red' },
              },
              {
                id: 'reg-m1',
                userId: null,
                manualDriverId: 'md-1',
                manualDriver: { id: 'md-1', name: 'Manual One' },
                team: null,
              },
            ],
          },
          {
            id: 'race-slot-2',
            startTime: new Date('2026-10-25T00:00:00Z'),
            endTime: new Date('2026-10-25T06:00:00Z'),
            registrations: [
              // Same user and manual driver registered in second timeslot -> must deduplicate to 3 drivers
              {
                id: 'reg-a2',
                userId: 'u-alice',
                manualDriverId: null,
                user: { id: 'u-alice', name: 'Alice' },
                team: null,
              },
              {
                id: 'reg-m2',
                userId: null,
                manualDriverId: 'md-1',
                manualDriver: { id: 'md-1', name: 'Manual One' },
                team: null,
              },
            ],
          },
        ],
        raceResults: [sampleResult],
      }

      render(<EventDetailModal {...defaultProps} event={multiSlotCompletedEvent as any} />)

      expect(screen.getByTestId('event-race-results')).toBeInTheDocument()

      const toggle = screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveAttribute('aria-controls')
      expect(toggle).toHaveTextContent('3 drivers · 2 timeslots')
      expect(toggle).toHaveTextContent('Show')
      expect(screen.getByTestId('icon-chevron-right')).toBeInTheDocument()

      expect(screen.queryByTestId('race-details-race-slot-1')).not.toBeInTheDocument()
      expect(screen.queryByTestId('race-details-race-slot-2')).not.toBeInTheDocument()
    })

    it('expands registrations on click and collapses them again on second click', async () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
      const user = userEvent.setup()

      const completedEvent = {
        ...mockEvent,
        id: 'evt-completed-toggle',
        races: [
          {
            id: 'race-past-1',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              {
                id: 'reg-1',
                userId: 'u-alice',
                user: { id: 'u-alice', name: 'Alice' },
                team: { name: 'Team Red' },
              },
              {
                id: 'reg-2',
                userId: 'u-bob',
                user: { id: 'u-bob', name: 'Bob' },
                team: { name: 'Team Red' },
              },
            ],
          },
        ],
        raceResults: [sampleResult],
      }

      render(<EventDetailModal {...defaultProps} event={completedEvent as any} />)

      const toggle = screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      const panelId = toggle.getAttribute('aria-controls')
      expect(panelId).toBeTruthy()
      expect(document.getElementById(panelId!)).toBeNull()

      await user.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(toggle).toHaveTextContent('Hide')
      expect(screen.getByTestId('icon-chevron-down')).toBeInTheDocument()
      const panel = document.getElementById(panelId!)
      expect(panel).not.toBeNull()
      expect(panel).toContainElement(screen.getByTestId('race-details-race-past-1'))

      await user.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveTextContent('Show')
      expect(document.getElementById(panelId!)).toBeNull()
      expect(screen.queryByTestId('race-details-race-past-1')).not.toBeInTheDocument()
    })

    it('formats singular and zero driver/timeslot counts cleanly', () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))

      const singleDriverEvent = {
        ...mockEvent,
        id: 'evt-singular',
        races: [
          {
            id: 'race-single',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              {
                id: 'reg-1',
                userId: 'u-alice',
                user: { id: 'u-alice', name: 'Alice' },
                team: null,
              },
            ],
          },
        ],
        raceResults: [sampleResult],
      }

      const { rerender } = render(
        <EventDetailModal {...defaultProps} event={singleDriverEvent as any} />
      )
      const toggle = screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      expect(toggle).toHaveTextContent('1 driver · 1 timeslot')
      expect(toggle).not.toHaveTextContent('1 drivers')
      expect(toggle).not.toHaveTextContent('1 timeslots')

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...singleDriverEvent,
              id: 'evt-zero-drivers',
              races: [{ ...singleDriverEvent.races[0], registrations: [] }],
            } as any
          }
        />
      )
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveTextContent('0 drivers · 1 timeslot')
    })

    it('keeps registrations expanded without a collapse toggle for upcoming, boundary, in-progress, no-results, empty-races, and invalid-endTime events', () => {
      vi.setSystemTime(new Date('2026-10-24T20:00:00Z'))

      // 1. Exact boundary (endTime === currentTime -> not strictly < currentTime)
      const exactBoundaryEvent = {
        ...mockEvent,
        id: 'evt-boundary',
        races: [
          {
            id: 'race-boundary',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [{ id: 'r1', userId: 'u1', user: { name: 'Alice' }, team: null }],
          },
        ],
        raceResults: [sampleResult],
      }
      const { rerender } = render(
        <EventDetailModal {...defaultProps} event={exactBoundaryEvent as any} />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-boundary')).toBeInTheDocument()

      // 2. Upcoming event even with raceResults
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...exactBoundaryEvent,
              id: 'evt-upcoming',
              races: [
                {
                  id: 'race-upcoming',
                  startTime: new Date('2026-10-25T14:00:00Z'),
                  endTime: new Date('2026-10-25T20:00:00Z'),
                  registrations: [{ id: 'r2', userId: 'u1', user: { name: 'Alice' }, team: null }],
                },
              ],
            } as any
          }
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-upcoming')).toBeInTheDocument()

      // 3. In-progress event (1 race ended, 1 race upcoming) with raceResults
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...exactBoundaryEvent,
              id: 'evt-in-progress',
              races: [
                {
                  id: 'race-ended',
                  startTime: new Date('2026-10-24T10:00:00Z'),
                  endTime: new Date('2026-10-24T16:00:00Z'),
                  registrations: [],
                },
                {
                  id: 'race-later',
                  startTime: new Date('2026-10-25T10:00:00Z'),
                  endTime: new Date('2026-10-25T16:00:00Z'),
                  registrations: [],
                },
              ],
            } as any
          }
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-ended')).toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-later')).toBeInTheDocument()

      // 4. Completed event with 0 verified results
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...exactBoundaryEvent,
              id: 'evt-no-results',
              races: [
                {
                  id: 'race-past-no-res',
                  startTime: new Date('2026-10-24T10:00:00Z'),
                  endTime: new Date('2026-10-24T16:00:00Z'),
                  registrations: [],
                },
              ],
              raceResults: [],
            } as any
          }
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-past-no-res')).toBeInTheDocument()

      // 5. Completed event with invalid endTime (NaN) -> does not collapse
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...exactBoundaryEvent,
              id: 'evt-invalid-end',
              races: [
                {
                  id: 'race-invalid-end',
                  startTime: new Date('2026-10-24T10:00:00Z'),
                  endTime: new Date('invalid-date'),
                  registrations: [],
                },
              ],
            } as any
          }
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-invalid-end')).toBeInTheDocument()

      // 6. Event with 0 races and raceResults -> does not render collapse toggle
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={
            {
              ...exactBoundaryEvent,
              id: 'evt-no-races',
              races: [],
            } as any
          }
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
    })

    it('resets expanded state when switching event.id or transitioning into collapsible state, while preserving user state on benign prop updates', async () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
      const user = userEvent.setup()

      const makeCompletedEvent = (id: string, raceId: string, hasResults = true) => ({
        ...mockEvent,
        id,
        races: [
          {
            id: raceId,
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [{ id: `reg-${id}`, userId: 'u1', user: { name: 'Alice' }, team: null }],
          },
        ],
        raceResults: hasResults ? [sampleResult] : [],
      })

      const eventOne = makeCompletedEvent('evt-switch-1', 'race-switch-1', true)
      const eventTwo = makeCompletedEvent('evt-switch-2', 'race-switch-2', true)

      const { rerender } = render(<EventDetailModal {...defaultProps} event={eventOne as any} />)

      // Expand event 1
      await user.click(screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i }))
      expect(screen.getByTestId('race-details-race-switch-1')).toBeInTheDocument()

      // Benign prop update on same event.id keeps it expanded
      rerender(
        <EventDetailModal
          {...defaultProps}
          teams={[{ id: 'team-x', name: 'Team X', iracingTeamId: -1 }]}
          event={eventOne as any}
        />
      )
      expect(screen.getByTestId('race-details-race-switch-1')).toBeInTheDocument()

      // Switch to event 2 -> resets to collapsed
      rerender(<EventDetailModal {...defaultProps} event={eventTwo as any} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-2')).not.toBeInTheDocument()

      // Switch back to event 1 -> resets to collapsed
      rerender(<EventDetailModal {...defaultProps} event={eventOne as any} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-1')).not.toBeInTheDocument()

      // Same event.id transitioning from no results -> verified results collapses by default
      const eventThreeNoResults = makeCompletedEvent('evt-switch-3', 'race-switch-3', false)
      const eventThreeWithResults = makeCompletedEvent('evt-switch-3', 'race-switch-3', true)
      rerender(<EventDetailModal {...defaultProps} event={eventThreeNoResults as any} />)
      expect(screen.getByTestId('race-details-race-switch-3')).toBeInTheDocument()
      rerender(<EventDetailModal {...defaultProps} event={eventThreeWithResults as any} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-3')).not.toBeInTheDocument()
    })

    it('clears active dropdown dim overlay when collapsing registrations or switching events', async () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
      const user = userEvent.setup()

      const makeCompleted = (id: string, raceId: string) => ({
        ...mockEvent,
        id,
        races: [
          {
            id: raceId,
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              { id: `reg-${id}`, userId: 'u-1', user: { id: 'u-1', name: 'Alice' }, team: null },
            ],
          },
        ],
        raceResults: [sampleResult],
      })

      const firstEvent = makeCompleted('evt-dim-1', 'race-dim-1')
      const secondEvent = makeCompleted('evt-dim-2', 'race-dim-2')

      const { container, rerender } = render(
        <EventDetailModal {...defaultProps} event={firstEvent as any} />
      )

      const toggle = screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      await user.click(toggle)
      await user.click(screen.getByTestId('mock-dropdown-open-race-dim-1'))
      expect(container.querySelector('[class*="modalDim"]')).not.toBeNull()

      // Collapsing clears modalDim and stays clear upon re-expanding
      await user.click(toggle)
      expect(container.querySelector('[class*="modalDim"]')).toBeNull()
      await user.click(toggle)
      expect(container.querySelector('[class*="modalDim"]')).toBeNull()

      // Open dropdown again, then switch event -> modalDim clears
      await user.click(screen.getByTestId('mock-dropdown-open-race-dim-1'))
      expect(container.querySelector('[class*="modalDim"]')).not.toBeNull()
      rerender(<EventDetailModal {...defaultProps} event={secondEvent as any} />)
      expect(container.querySelector('[class*="modalDim"]')).toBeNull()
    })
  })

  describe('sporting ruleset stat item (issue #374)', () => {
    it('renders interactive Ruleset stat and popover with pit & fuel details for known rulesets', async () => {
      const user = userEvent.setup()
      render(
        <EventDetailModal
          {...defaultProps}
          event={{ ...mockEvent, externalId: 'ir-sebring-12h', sportingRuleset: 'IMSA' } as any}
        />
      )

      const trigger = screen.getByRole('button', { name: /Sporting ruleset: IMSA/i })
      expect(trigger).toHaveTextContent('IMSA')
      await user.click(trigger)
      expect(screen.getByText(/Simultaneous \(tires while fueling\)/i)).toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: /iRacing Sporting Regulations Guide/i })
      ).toBeVisible()
    })

    it('distinguishes synced null (Unknown) from synced NONE (Global / Default) and hides null on custom events', () => {
      const { rerender } = render(
        <EventDetailModal
          {...defaultProps}
          event={{ ...mockEvent, externalId: 'ir-legacy', sportingRuleset: null } as any}
        />
      )
      expect(screen.getByRole('button', { name: /Sporting ruleset: Unknown/i })).toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={{ ...mockEvent, externalId: 'ir-creventic', sportingRuleset: 'NONE' } as any}
        />
      )
      expect(
        screen.getByRole('button', { name: /Sporting ruleset: Global \/ Default/i })
      ).toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={{ ...mockEvent, externalId: null, sportingRuleset: null } as any}
        />
      )
      expect(screen.queryByRole('button', { name: /Sporting ruleset:/i })).not.toBeInTheDocument()
    })
  })
})
