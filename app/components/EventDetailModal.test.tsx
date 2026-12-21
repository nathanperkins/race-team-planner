import type { ComponentProps } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EventDetailModal from './EventDetailModal'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { refreshEventDiscordThreads, type RefreshAllEventDiscordThreadsResult } from '@/app/actions'
import { announceEventAction, pinEventAction, unpinEventAction } from '@/app/admin/pinEventActions'
import type AddToCalendarButtonType from '@/components/AddToCalendarButton'
import type RaceDetailsType from '@/components/RaceDetails'
import { ResultsSyncStatus, TeamAssignmentStrategy } from '@/lib/generated/prisma/enums'

const mockRouterRefresh = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRouterRefresh }),
}))

vi.mock('@/app/actions', () => ({
  refreshEventDiscordThreads: vi.fn(),
}))

vi.mock('@/app/admin/pinEventActions', () => ({
  announceEventAction: vi.fn(),
  pinEventAction: vi.fn(),
  unpinEventAction: vi.fn(),
}))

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
  Megaphone: () => <div data-testid="icon-megaphone" />,
  Pin: () => <div data-testid="icon-pin" />,
  RefreshCw: ({ className }: { className?: string }) => (
    <div data-testid="icon-refresh-cw" className={className} />
  ),
  CheckCircle2: () => <div data-testid="icon-check-circle" />,
  AlertTriangle: () => <div data-testid="icon-alert-triangle" />,
  AlertCircle: () => <div data-testid="icon-alert-circle" />,
  RotateCcw: () => <div data-testid="icon-rotate-ccw" />,
  Scale: () => <div data-testid="icon-scale" />,
  Sparkles: () => <div data-testid="icon-sparkles" />,
  Trophy: () => <div data-testid="icon-trophy" />,
  Wrench: () => <div data-testid="icon-wrench" />,
}))

vi.mock('@/components/AddToCalendarButton', () => ({
  default: (props: ComponentProps<typeof AddToCalendarButtonType>) => (
    <button data-testid="add-to-calendar-button" data-thread-id={props.discordTeamsThreadId ?? ''}>
      {props.children}
    </button>
  ),
}))

// Mock RaceDetails to render children so we can test driver/team lists
vi.mock('@/components/RaceDetails', () => ({
  default: ({
    race,
    discordTeamsThreadId,
    discordTeamThreads,
    onDropdownToggle,
  }: ComponentProps<typeof RaceDetailsType>) => (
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
      {race.registrations?.map((reg) => (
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

type ModalProps = ComponentProps<typeof EventDetailModal>
type ModalEvent = ModalProps['event']
type ModalRace = ModalEvent['races'][number]
type ModalRegistration = ModalRace['registrations'][number]
type ModalCarClass = ModalEvent['carClasses'][number]
type ModalRaceTeam = ModalRace['raceTeams'][number]

const epoch = new Date('2026-01-01T00:00:00Z')

function makeCarClass(overrides: Partial<ModalCarClass> = {}): ModalCarClass {
  return {
    id: 'cc-1',
    externalId: 1,
    name: 'GT3 Class',
    shortName: 'GT3',
    alias: null,
    createdAt: epoch,
    updatedAt: epoch,
    ...overrides,
  }
}

function makeTeam(overrides: Partial<NonNullable<ModalRegistration['team']>> = {}) {
  return {
    id: 'team-1',
    name: 'Team Alpha',
    alias: null,
    createdAt: epoch,
    updatedAt: epoch,
    iracingTeamId: -1,
    requiredForOnboarding: false,
    isManualPlaceholder: false,
    ...overrides,
  }
}

function makeRegistration(overrides: Partial<ModalRegistration> = {}): ModalRegistration {
  return {
    id: 'reg-1',
    userId: 'user-1',
    manualDriverId: null,
    notes: null,
    createdAt: epoch,
    updatedAt: epoch,
    raceId: 'race-1',
    carClassId: 'cc-1',
    teamId: null,
    raceTeamId: null,
    resultOutcome: null,
    user: { id: 'user-1', name: 'Driver 1', image: null, iracingCustomerId: null, racerStats: [] },
    carClass: makeCarClass(),
    team: null,
    manualDriver: null,
    ...overrides,
  }
}

function makeRaceTeam(overrides: Partial<ModalRaceTeam> = {}): ModalRaceTeam {
  const carClass = overrides.carClass ?? makeCarClass()
  const team = overrides.team ?? makeTeam()
  return {
    id: 'rt-1',
    raceId: 'race-1',
    teamId: team.id,
    carClassId: carClass.id,
    discordThreadId: null,
    discordMainMessageId: null,
    iracePlanUrl: null,
    createdAt: epoch,
    updatedAt: epoch,
    team,
    carClass,
    ...overrides,
  }
}

function makeRace(overrides: Partial<ModalRace> = {}): ModalRace {
  return {
    id: 'race-1',
    externalId: null,
    startTime: new Date('2026-03-06T19:00:00Z'),
    endTime: new Date('2026-03-07T00:00:00Z'),
    teamsAssigned: false,
    discordTeamsSnapshot: null,
    maxDriversPerTeam: null,
    teamAssignmentStrategy: TeamAssignmentStrategy.BALANCED_IRATING,
    resultsSyncStatus: ResultsSyncStatus.PENDING,
    resultsSyncedAt: null,
    resultsLastCheckedAt: null,
    eventId: 'evt-123',
    createdAt: epoch,
    updatedAt: epoch,
    raceTeams: [],
    registrations: [],
    ...overrides,
  }
}

describe('EventDetailModal', () => {
  // Mock Event Data
  const mockEvent: ModalEvent = {
    id: 'evt-123',
    name: 'Test Series - 2026 Season 1',
    description: 'Test Description',
    startTime: new Date('2026-03-06T19:00:00Z'), // This should be Week 12 of 2026 S1
    endTime: new Date('2026-03-07T00:00:00Z'),
    track: 'Test Track',
    trackConfig: 'Full Course',
    createdAt: epoch,
    updatedAt: epoch,
    externalId: null,
    durationMins: 60,
    licenseGroup: 4,
    tempValue: 70,
    tempUnits: 0,
    relHumidity: 50,
    skies: 1,
    precipChance: 0,
    iracingTrackId: null,
    raceWeekNum: null,
    seriesId: null,
    seasonId: null,
    sportingRuleset: null,
    customCarClasses: [],
    discordTeamsThreadId: null,
    discordMainMessageId: null,
    discordTeamThreads: null,
    pinnedAt: null,
    pinNote: null,
    lastDiscordAnnouncedAt: null,
    lastDiscordAnnouncedBy: null,
    discoveryNotifiedAt: null,
    carClasses: [makeCarClass()],
    races: [
      makeRace({
        id: 'race-1',
        startTime: new Date('2026-03-06T19:00:00Z'),
        endTime: new Date('2026-03-07T00:00:00Z'),
        registrations: [
          makeRegistration({
            id: 'reg-1',
            user: {
              id: 'user-1',
              name: 'Driver 1',
              image: null,
              iracingCustomerId: null,
              racerStats: [],
            },
            team: makeTeam({ name: 'Team Alpha' }),
          }),
          makeRegistration({
            id: 'reg-2',
            userId: 'user-2',
            user: {
              id: 'user-2',
              name: 'Driver 2',
              image: null,
              iracingCustomerId: null,
              racerStats: [],
            },
            team: null,
          }),
        ],
      }),
    ],
  }

  function makeEvent(overrides: Partial<ModalEvent> = {}): ModalEvent {
    return { ...mockEvent, ...overrides }
  }

  const defaultProps: ModalProps = {
    event: mockEvent,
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
        event={makeEvent({
          startTime: new Date('2027-01-16T14:00:00Z'), // Calendar Week 5 of 2027 S1
          raceWeekNum: 3, // Actual biweekly IMSA series Week 3
        })}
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
    const multiRaceEvent = makeEvent({
      races: [
        makeRace({
          id: 'race-1',
          startTime: new Date('2026-03-06T19:00:00Z'),
          endTime: new Date('2026-03-06T20:00:00Z'),
          registrations: [],
        }),
        makeRace({
          id: 'race-2',
          startTime: new Date('2026-03-07T01:00:00Z'),
          endTime: new Date('2026-03-07T02:00:00Z'),
          registrations: [],
        }),
      ],
    })

    render(
      <TimeZoneProvider initialTimeZone="America/Los_Angeles">
        <EventDetailModal {...defaultProps} event={multiRaceEvent} />
      </TimeZoneProvider>
    )

    expect(screen.getByText(/3\/6\s*•\s*11:00 AM PST/)).toBeInTheDocument()
    expect(screen.getByText(/3\/6\s*•\s*5:00 PM PST/)).toBeInTheDocument()
  })

  it('displays an Open to All badge when event has no license requirement', () => {
    render(
      <EventDetailModal
        {...defaultProps}
        event={makeEvent({ licenseGroup: null })}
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
    const threadedEvent = makeEvent({
      discordTeamsThreadId: 'event-thread-77',
      discordTeamThreads: {
        'race-1': { 'team-a': 'thread-slot-1' },
        'race-2': { 'team-a': 'thread-slot-2' },
      },
      races: [
        makeRace({
          id: 'race-1',
          startTime: new Date('2026-03-06T19:00:00Z'),
          endTime: new Date('2026-03-06T20:00:00Z'),
          registrations: [],
        }),
        makeRace({
          id: 'race-2',
          startTime: new Date('2026-03-07T01:00:00Z'),
          endTime: new Date('2026-03-07T02:00:00Z'),
          registrations: [],
        }),
      ],
    })

    render(<EventDetailModal {...defaultProps} event={threadedEvent} />)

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
        event={makeEvent({ externalId: null })}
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
      <EventDetailModal {...defaultProps} isAdmin={true} event={makeEvent({ externalId: null })} />
    )

    expect(screen.getByTestId('merge-event-btn')).toHaveAttribute('data-has-on-merged', 'false')
    vi.unstubAllGlobals()
  })

  it('hides MergeEventButton for non-admins and for synced events', () => {
    const { rerender } = render(
      <EventDetailModal {...defaultProps} isAdmin={false} event={makeEvent({ externalId: null })} />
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
        event={makeEvent({ externalId: 'ir-synced-1' })}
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
        event={makeEvent({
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
        })}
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

      const multiSlotCompletedEvent = makeEvent({
        id: 'evt-completed-multi',
        races: [
          makeRace({
            id: 'race-slot-1',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              makeRegistration({
                id: 'reg-a1',
                userId: 'u-alice',
                manualDriverId: null,
                user: {
                  id: 'u-alice',
                  name: 'Alice',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: makeTeam({ name: 'Team Red' }),
              }),
              makeRegistration({
                id: 'reg-b1',
                userId: 'u-bob',
                manualDriverId: null,
                user: {
                  id: 'u-bob',
                  name: 'Bob',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: makeTeam({ name: 'Team Red' }),
              }),
              makeRegistration({
                id: 'reg-m1',
                userId: null,
                manualDriverId: 'md-1',
                user: null,
                manualDriver: {
                  id: 'md-1',
                  name: 'Manual One',
                  image: '',
                  irating: 1350,
                  createdAt: epoch,
                  updatedAt: epoch,
                },
                team: null,
              }),
            ],
          }),
          makeRace({
            id: 'race-slot-2',
            startTime: new Date('2026-10-25T00:00:00Z'),
            endTime: new Date('2026-10-25T06:00:00Z'),
            registrations: [
              // Same user and manual driver registered in second timeslot -> must deduplicate to 3 drivers
              makeRegistration({
                id: 'reg-a2',
                userId: 'u-alice',
                manualDriverId: null,
                user: {
                  id: 'u-alice',
                  name: 'Alice',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: null,
              }),
              makeRegistration({
                id: 'reg-m2',
                userId: null,
                manualDriverId: 'md-1',
                user: null,
                manualDriver: {
                  id: 'md-1',
                  name: 'Manual One',
                  image: '',
                  irating: 1350,
                  createdAt: epoch,
                  updatedAt: epoch,
                },
                team: null,
              }),
            ],
          }),
        ],
        raceResults: [sampleResult],
      })

      render(<EventDetailModal {...defaultProps} event={multiSlotCompletedEvent} />)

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

      const completedEvent = makeEvent({
        id: 'evt-completed-toggle',
        races: [
          makeRace({
            id: 'race-past-1',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              makeRegistration({
                id: 'reg-1',
                userId: 'u-alice',
                user: {
                  id: 'u-alice',
                  name: 'Alice',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: makeTeam({ name: 'Team Red' }),
              }),
              makeRegistration({
                id: 'reg-2',
                userId: 'u-bob',
                user: {
                  id: 'u-bob',
                  name: 'Bob',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: makeTeam({ name: 'Team Red' }),
              }),
            ],
          }),
        ],
        raceResults: [sampleResult],
      })

      render(<EventDetailModal {...defaultProps} event={completedEvent} />)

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

      const singleDriverEvent = makeEvent({
        id: 'evt-singular',
        races: [
          makeRace({
            id: 'race-single',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              makeRegistration({
                id: 'reg-1',
                userId: 'u-alice',
                user: {
                  id: 'u-alice',
                  name: 'Alice',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: null,
              }),
            ],
          }),
        ],
        raceResults: [sampleResult],
      })

      const { rerender } = render(<EventDetailModal {...defaultProps} event={singleDriverEvent} />)
      const toggle = screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      expect(toggle).toHaveTextContent('1 driver · 1 timeslot')
      expect(toggle).not.toHaveTextContent('1 drivers')
      expect(toggle).not.toHaveTextContent('1 timeslots')

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={makeEvent({
            ...singleDriverEvent,
            id: 'evt-zero-drivers',
            races: [{ ...singleDriverEvent.races[0], registrations: [] }],
          })}
        />
      )
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveTextContent('0 drivers · 1 timeslot')
    })

    it('keeps registrations expanded without a collapse toggle for upcoming, boundary, in-progress, no-results, empty-races, and invalid-endTime events', () => {
      vi.setSystemTime(new Date('2026-10-24T20:00:00Z'))

      // 1. Exact boundary (endTime === currentTime -> not strictly < currentTime)
      const exactBoundaryEvent = makeEvent({
        id: 'evt-boundary',
        races: [
          makeRace({
            id: 'race-boundary',
            startTime: new Date('2026-10-24T14:00:00Z'),
            endTime: new Date('2026-10-24T20:00:00Z'),
            registrations: [
              makeRegistration({
                id: 'r1',
                userId: 'u1',
                user: {
                  id: 'u1',
                  name: 'Alice',
                  image: null,
                  iracingCustomerId: null,
                  racerStats: [],
                },
                team: null,
              }),
            ],
          }),
        ],
        raceResults: [sampleResult],
      })
      const { rerender } = render(<EventDetailModal {...defaultProps} event={exactBoundaryEvent} />)
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('race-details-race-boundary')).toBeInTheDocument()

      // 2. Upcoming event even with raceResults
      rerender(
        <EventDetailModal
          {...defaultProps}
          event={makeEvent({
            ...exactBoundaryEvent,
            id: 'evt-upcoming',
            races: [
              makeRace({
                id: 'race-upcoming',
                startTime: new Date('2026-10-25T14:00:00Z'),
                endTime: new Date('2026-10-25T20:00:00Z'),
                registrations: [
                  makeRegistration({
                    id: 'r2',
                    userId: 'u1',
                    user: {
                      id: 'u1',
                      name: 'Alice',
                      image: null,
                      iracingCustomerId: null,
                      racerStats: [],
                    },
                    team: null,
                  }),
                ],
              }),
            ],
          })}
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
          event={makeEvent({
            ...exactBoundaryEvent,
            id: 'evt-in-progress',
            races: [
              makeRace({
                id: 'race-ended',
                startTime: new Date('2026-10-24T10:00:00Z'),
                endTime: new Date('2026-10-24T16:00:00Z'),
                registrations: [],
              }),
              makeRace({
                id: 'race-later',
                startTime: new Date('2026-10-25T10:00:00Z'),
                endTime: new Date('2026-10-25T16:00:00Z'),
                registrations: [],
              }),
            ],
          })}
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
          event={makeEvent({
            ...exactBoundaryEvent,
            id: 'evt-no-results',
            races: [
              makeRace({
                id: 'race-past-no-res',
                startTime: new Date('2026-10-24T10:00:00Z'),
                endTime: new Date('2026-10-24T16:00:00Z'),
                registrations: [],
              }),
            ],
            raceResults: [],
          })}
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
          event={makeEvent({
            ...exactBoundaryEvent,
            id: 'evt-invalid-end',
            races: [
              makeRace({
                id: 'race-invalid-end',
                startTime: new Date('2026-10-24T10:00:00Z'),
                endTime: new Date('invalid-date'),
                registrations: [],
              }),
            ],
          })}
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
          event={makeEvent({
            ...exactBoundaryEvent,
            id: 'evt-no-races',
            races: [],
          })}
        />
      )
      expect(
        screen.queryByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).not.toBeInTheDocument()
    })

    it('resets expanded state when switching event.id or transitioning into collapsible state, while preserving user state on benign prop updates', async () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
      const user = userEvent.setup()

      const makeCompletedEvent = (id: string, raceId: string, hasResults = true): ModalEvent =>
        makeEvent({
          id,
          races: [
            makeRace({
              id: raceId,
              startTime: new Date('2026-10-24T14:00:00Z'),
              endTime: new Date('2026-10-24T20:00:00Z'),
              registrations: [
                makeRegistration({
                  id: `reg-${id}`,
                  userId: 'u1',
                  user: {
                    id: 'u1',
                    name: 'Alice',
                    image: null,
                    iracingCustomerId: null,
                    racerStats: [],
                  },
                  team: null,
                }),
              ],
            }),
          ],
          raceResults: hasResults ? [sampleResult] : [],
        })

      const eventOne = makeCompletedEvent('evt-switch-1', 'race-switch-1', true)
      const eventTwo = makeCompletedEvent('evt-switch-2', 'race-switch-2', true)

      const { rerender } = render(<EventDetailModal {...defaultProps} event={eventOne} />)

      // Expand event 1
      await user.click(screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i }))
      expect(screen.getByTestId('race-details-race-switch-1')).toBeInTheDocument()

      // Benign prop update on same event.id keeps it expanded
      rerender(
        <EventDetailModal
          {...defaultProps}
          teams={[{ id: 'team-x', name: 'Team X', iracingTeamId: -1 }]}
          event={eventOne}
        />
      )
      expect(screen.getByTestId('race-details-race-switch-1')).toBeInTheDocument()

      // Switch to event 2 -> resets to collapsed
      rerender(<EventDetailModal {...defaultProps} event={eventTwo} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-2')).not.toBeInTheDocument()

      // Switch back to event 1 -> resets to collapsed
      rerender(<EventDetailModal {...defaultProps} event={eventOne} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-1')).not.toBeInTheDocument()

      // Same event.id transitioning from no results -> verified results collapses by default
      const eventThreeNoResults = makeCompletedEvent('evt-switch-3', 'race-switch-3', false)
      const eventThreeWithResults = makeCompletedEvent('evt-switch-3', 'race-switch-3', true)
      rerender(<EventDetailModal {...defaultProps} event={eventThreeNoResults} />)
      expect(screen.getByTestId('race-details-race-switch-3')).toBeInTheDocument()
      rerender(<EventDetailModal {...defaultProps} event={eventThreeWithResults} />)
      expect(
        screen.getByRole('button', { name: /Pre-Race Registrations & Teams/i })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('race-details-race-switch-3')).not.toBeInTheDocument()
    })

    it('clears active dropdown dim overlay when collapsing registrations or switching events', async () => {
      vi.setSystemTime(new Date('2026-10-25T12:00:00Z'))
      const user = userEvent.setup()

      const makeCompleted = (id: string, raceId: string): ModalEvent =>
        makeEvent({
          id,
          races: [
            makeRace({
              id: raceId,
              startTime: new Date('2026-10-24T14:00:00Z'),
              endTime: new Date('2026-10-24T20:00:00Z'),
              registrations: [
                makeRegistration({
                  id: `reg-${id}`,
                  userId: 'u-1',
                  user: {
                    id: 'u-1',
                    name: 'Alice',
                    image: null,
                    iracingCustomerId: null,
                    racerStats: [],
                  },
                  team: null,
                }),
              ],
            }),
          ],
          raceResults: [sampleResult],
        })

      const firstEvent = makeCompleted('evt-dim-1', 'race-dim-1')
      const secondEvent = makeCompleted('evt-dim-2', 'race-dim-2')

      const { container, rerender } = render(
        <EventDetailModal {...defaultProps} event={firstEvent} />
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
      rerender(<EventDetailModal {...defaultProps} event={secondEvent} />)
      expect(container.querySelector('[class*="modalDim"]')).toBeNull()
    })
  })

  describe('sporting ruleset stat item (issue #374)', () => {
    it('renders interactive Ruleset stat and popover with pit & fuel details for known rulesets', async () => {
      const user = userEvent.setup()
      render(
        <EventDetailModal
          {...defaultProps}
          event={makeEvent({ externalId: 'ir-sebring-12h', sportingRuleset: 'IMSA' })}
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
          event={makeEvent({ externalId: 'ir-legacy', sportingRuleset: null })}
        />
      )
      expect(screen.getByRole('button', { name: /Sporting ruleset: Unknown/i })).toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={makeEvent({ externalId: 'ir-creventic', sportingRuleset: 'NONE' })}
        />
      )
      expect(
        screen.getByRole('button', { name: /Sporting ruleset: Global \/ Default/i })
      ).toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          event={makeEvent({ externalId: null, sportingRuleset: null })}
        />
      )
      expect(screen.queryByRole('button', { name: /Sporting ruleset:/i })).not.toBeInTheDocument()
    })
  })

  describe('Refresh Discord Threads admin button', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.mocked(refreshEventDiscordThreads).mockReset()
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => [],
        })
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('is hidden for non-admins even when linked Discord threads exist', () => {
      render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={false}
          event={makeEvent({
            discordTeamsThreadId: 'evt-thread-1',
            discordTeamThreads: { 'race-1': { 'team-1': 'team-thread-1' } },
          })}
        />
      )

      expect(
        screen.queryByRole('button', { name: /Refresh Discord Threads/i })
      ).not.toBeInTheDocument()
    })

    it('is hidden for admins when the event has no linked Discord threads or only whitespace thread IDs', () => {
      const { rerender } = render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({
            discordTeamsThreadId: null,
            discordTeamThreads: null,
            races: [
              {
                ...mockEvent.races[0],
                raceTeams: [makeRaceTeam({ id: 'rt-1', teamId: 'team-1', discordThreadId: null })],
              },
            ],
          })}
        />
      )

      expect(
        screen.queryByRole('button', { name: /Refresh Discord Threads/i })
      ).not.toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({
            discordTeamsThreadId: '   ',
            discordTeamThreads: { 'race-1': { 'team-1': '   ' } },
            races: [
              {
                ...mockEvent.races[0],
                raceTeams: [makeRaceTeam({ id: 'rt-1', teamId: 'team-1', discordThreadId: '   ' })],
              },
            ],
          })}
        />
      )

      expect(
        screen.queryByRole('button', { name: /Refresh Discord Threads/i })
      ).not.toBeInTheDocument()
    })

    it('is visible for admins when an event discussion thread exists (including on synced events)', () => {
      render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({
            externalId: 'ir-synced-1',
            discordTeamsThreadId: 'evt-thread-1',
            discordTeamThreads: null,
          })}
        />
      )

      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).toBeInTheDocument()
    })

    it('is visible for admins when only a race team thread exists (canonical RaceTeam or legacy discordTeamThreads)', () => {
      const { rerender } = render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({
            discordTeamsThreadId: null,
            discordTeamThreads: null,
            races: [
              {
                ...mockEvent.races[0],
                raceTeams: [
                  makeRaceTeam({ id: 'rt-1', teamId: 'team-1', discordThreadId: 'team-thread-1' }),
                ],
              },
            ],
          })}
        />
      )

      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).toBeInTheDocument()

      rerender(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({
            discordTeamsThreadId: null,
            discordTeamThreads: { 'race-1': { 'team-legacy': 'legacy-thread-9' } },
            races: [{ ...mockEvent.races[0], raceTeams: [] }],
          })}
        />
      )

      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).toBeInTheDocument()
    })

    it('shows disabled loading state while refreshing, displays accessible success feedback, and restores focus to button on dismiss', async () => {
      const user = userEvent.setup()
      let resolveAction!: (value: RefreshAllEventDiscordThreadsResult) => void
      vi.mocked(refreshEventDiscordThreads).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAction = resolve
          })
      )

      render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({ discordTeamsThreadId: 'evt-thread-1' })}
        />
      )

      const button = screen.getByRole('button', { name: /Refresh Discord Threads/i })
      await user.click(button)

      expect(refreshEventDiscordThreads).toHaveBeenCalledWith('evt-123')
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button).toHaveTextContent('Refreshing...')

      resolveAction({
        success: true,
        eventFound: true,
        refreshedCount: 3,
        failedCount: 0,
        totalAttempted: 3,
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 2,
        failures: [],
      })

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent('Refreshed 3 Discord threads.')
      })
      expect(button).not.toBeDisabled()
      expect(button).toHaveTextContent('Refresh Discord Threads')

      // Dismiss feedback banner and verify focus returns to the refresh button
      await user.click(screen.getByRole('button', { name: /Dismiss refresh status/i }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(button).toHaveFocus()
    })

    it('formats singular thread count, warning when zero threads are found, total failure with >3 truncated failures, and unexpected rejections', async () => {
      const user = userEvent.setup()

      render(
        <EventDetailModal
          {...defaultProps}
          isAdmin={true}
          event={makeEvent({ discordTeamsThreadId: 'evt-thread-1' })}
        />
      )

      // 1. Singular success ("1 Discord thread")
      vi.mocked(refreshEventDiscordThreads).mockResolvedValueOnce({
        success: true,
        eventFound: true,
        refreshedCount: 1,
        failedCount: 0,
        totalAttempted: 1,
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 0,
        failures: [],
      })
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent('Refreshed 1 Discord thread.')
      })

      // 2. Zero attempted warning state (role="alert")
      vi.mocked(refreshEventDiscordThreads).mockResolvedValueOnce({
        success: true,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
      })
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'No linked Discord threads found to refresh.'
        )
      })

      // 3. Total failure (failedCount > 0, refreshedCount === 0) with > 3 failures truncated
      vi.mocked(refreshEventDiscordThreads).mockResolvedValueOnce({
        success: false,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 4,
        totalAttempted: 4,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [
          { kind: 'event', label: 'Event Discussion Thread', threadId: 't0', error: '404' },
          {
            kind: 'team',
            label: 'Team Alpha',
            threadId: 't1',
            error: 'Missing Discord permissions',
          },
          {
            kind: 'team',
            label: 'Team Beta',
            threadId: 't2',
            error: 'Discord rate limit exceeded',
          },
          { kind: 'team', label: 'Team Gamma', threadId: 't3', error: 'Discord request timed out' },
        ],
      })
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Failed to refresh 4 Discord threads: Event Discussion Thread — 404; Team Alpha — Missing Discord permissions; Team Beta — Discord rate limit exceeded; +1 more.'
        )
      })

      // 4. Top-level error & unexpected rejection
      vi.mocked(refreshEventDiscordThreads).mockResolvedValueOnce({
        success: false,
        eventFound: true,
        refreshedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 0,
        failures: [],
        error: 'Discord bot is not configured',
      })
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Discord bot is not configured')
      })

      vi.mocked(refreshEventDiscordThreads).mockRejectedValueOnce(new Error('Network down'))
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Failed to refresh Discord threads. Please try again.'
        )
      })
    })

    it('displays accessible alert feedback for partial failures, clears on event switch, and suppresses stale in-flight responses across A -> B -> A switches and unmount', async () => {
      const user = userEvent.setup()
      const eventOne = makeEvent({ id: 'evt-one', discordTeamsThreadId: 'evt-thread-1' })
      const eventTwo = makeEvent({ id: 'evt-two', discordTeamsThreadId: 'evt-thread-2' })

      vi.mocked(refreshEventDiscordThreads).mockResolvedValueOnce({
        success: false,
        eventFound: true,
        refreshedCount: 2,
        failedCount: 1,
        totalAttempted: 3,
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 1,
        failures: [
          {
            kind: 'team',
            label: 'Team Beta',
            threadId: 'team-thread-2',
            error: 'Thread not found or deleted in Discord',
          },
        ],
      })

      const { rerender, unmount } = render(
        <EventDetailModal {...defaultProps} isAdmin={true} event={eventOne} />
      )

      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Refreshed 2 of 3 Discord threads (1 failed: Team Beta — Thread not found or deleted in Discord).'
        )
      })

      // Switch to Event B clears feedback
      rerender(<EventDetailModal {...defaultProps} isAdmin={true} event={eventTwo} />)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      // Switch back to Event A, start a slow refresh, then switch A -> B -> A before it resolves
      rerender(<EventDetailModal {...defaultProps} isAdmin={true} event={eventOne} />)
      let resolveStaleA!: (value: RefreshAllEventDiscordThreadsResult) => void
      vi.mocked(refreshEventDiscordThreads).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStaleA = resolve
          })
      )

      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      expect(screen.getByRole('button', { name: /Refreshing/i })).toBeDisabled()

      // A -> B -> A while first request is still pending
      rerender(<EventDetailModal {...defaultProps} isAdmin={true} event={eventTwo} />)
      rerender(<EventDetailModal {...defaultProps} isAdmin={true} event={eventOne} />)

      resolveStaleA({
        success: true,
        eventFound: true,
        refreshedCount: 9,
        failedCount: 0,
        totalAttempted: 9,
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 8,
        failures: [],
      })
      await Promise.resolve()

      // Stale response from superseded request must be ignored
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).not.toBeDisabled()

      // Start another pending request and unmount mid-flight -> resolves cleanly with no error
      let resolveUnmounted!: (value: RefreshAllEventDiscordThreadsResult) => void
      vi.mocked(refreshEventDiscordThreads).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveUnmounted = resolve
          })
      )
      await user.click(screen.getByRole('button', { name: /Refresh Discord Threads/i }))
      unmount()
      resolveUnmounted({
        success: true,
        eventFound: true,
        refreshedCount: 1,
        failedCount: 0,
        totalAttempted: 1,
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 0,
        failures: [],
      })
      await Promise.resolve()
    })
  })

  describe('admin pin management', () => {
    const upcomingSyncedEvent = makeEvent({
      id: 'evt-upcoming-synced',
      externalId: '999123',
      startTime: new Date('2099-07-01T14:00:00Z'),
      endTime: new Date('2099-07-02T14:00:00Z'),
      pinnedAt: null,
      pinNote: null,
      races: [
        makeRace({
          id: 'race-upcoming-1',
          startTime: new Date('2099-07-01T14:00:00Z'),
          endTime: new Date('2099-07-02T14:00:00Z'),
          registrations: [],
        }),
      ],
    })

    it('hides pin controls from non-admin members and for completed events', () => {
      const { rerender } = render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={false} event={upcomingSyncedEvent} />
        </TimeZoneProvider>
      )
      expect(screen.queryByRole('button', { name: /^(Pin|Pinned)$/i })).not.toBeInTheDocument()

      // Completed event also hides pin button for admins
      const completedEvent = makeEvent({
        ...upcomingSyncedEvent,
        id: 'evt-completed',
        startTime: new Date('2026-01-10T12:00:00Z'),
        endTime: new Date('2026-01-10T18:00:00Z'),
      })
      rerender(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={completedEvent} />
        </TimeZoneProvider>
      )
      expect(screen.queryByRole('button', { name: /^(Pin|Pinned)$/i })).not.toBeInTheDocument()
    })

    it('allows admins to pin an upcoming synced event with a note, edit the note, and unpin it', async () => {
      const user = userEvent.setup()
      mockRouterRefresh.mockClear()
      vi.mocked(pinEventAction)
        .mockResolvedValueOnce({
          success: true,
          pinnedAt: '2026-12-15T08:00:00.000Z',
          pinNote: 'Need 2 more GT3 drivers',
        })
        .mockResolvedValueOnce({
          success: true,
          pinnedAt: '2026-12-15T08:00:00.000Z',
          pinNote: 'Final stint spot open',
        })
      vi.mocked(unpinEventAction).mockResolvedValueOnce({
        success: true,
      })

      render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={upcomingSyncedEvent} />
        </TimeZoneProvider>
      )

      // Open pin dialog
      await user.click(screen.getByRole('button', { name: /^Pin$/i }))
      const dialog = screen.getByRole('dialog', { name: /Pin Event/i })
      expect(dialog).toBeInTheDocument()
      expect(screen.getByText('0 / 140')).toBeInTheDocument()

      await user.type(screen.getByLabelText(/Pin Note/i), 'Need 2 more GT3 drivers')
      expect(screen.getByText('23 / 140')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Pin Event$/i }))

      await waitFor(() => {
        expect(pinEventAction).toHaveBeenCalledWith(
          'evt-upcoming-synced',
          'Need 2 more GT3 drivers'
        )
      })
      expect(screen.getByRole('button', { name: /^Pinned$/i })).toBeInTheDocument()
      const notice = screen.getByRole('status', { name: 'Pinned Event Notice' })
      expect(notice).toHaveTextContent('Pinned')
      expect(notice).toHaveTextContent('Need 2 more GT3 drivers')

      // Re-open to edit note
      await user.click(screen.getByRole('button', { name: /^Pinned$/i }))
      const noteField = screen.getByLabelText(/Pin Note/i)
      await user.clear(noteField)
      await user.type(noteField, 'Final stint spot open')
      await user.click(screen.getByRole('button', { name: /^Save Note$/i }))

      await waitFor(() => {
        expect(pinEventAction).toHaveBeenLastCalledWith(
          'evt-upcoming-synced',
          'Final stint spot open'
        )
      })
      expect(screen.getByRole('status', { name: 'Pinned Event Notice' })).toHaveTextContent(
        'Final stint spot open'
      )

      // Re-open and unpin
      await user.click(screen.getByRole('button', { name: /^Pinned$/i }))
      await user.click(screen.getByRole('button', { name: /^Unpin Event$/i }))

      await waitFor(() => {
        expect(unpinEventAction).toHaveBeenCalledWith('evt-upcoming-synced')
      })
      expect(screen.getByRole('button', { name: /^Pin$/i })).toBeInTheDocument()
      expect(screen.queryByRole('status', { name: 'Pinned Event Notice' })).not.toBeInTheDocument()
      expect(mockRouterRefresh).toHaveBeenCalledTimes(3)
    })

    it('lets admins opt into Discord Spotlight with discussion thread creation and shows banner feedback (#554)', async () => {
      const user = userEvent.setup()
      const upcomingEvent = makeEvent({
        id: 'evt-upcoming-spotlight',
        name: 'Unofficial Enduro - 2026 Season 4',
        endTime: new Date('2099-12-31T23:59:59Z'),
        pinnedAt: null,
        pinNote: null,
        discordTeamsThreadId: null,
        lastDiscordAnnouncedAt: null,
        lastDiscordAnnouncedBy: null,
      })

      vi.mocked(pinEventAction).mockResolvedValueOnce({
        success: true,
        pinnedAt: '2026-12-16T10:00:00.000Z',
        pinNote: 'Come race!',
        announcement: {
          status: 'sent',
          announcedAt: '2026-12-16T10:00:00.000Z',
          announcedBy: 'Alice',
          threadId: 'thread-new-123',
          threadCreated: true,
        },
      })

      render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={upcomingEvent} />
        </TimeZoneProvider>
      )

      expect(
        screen.queryByRole('button', { name: /Refresh Discord Threads/i })
      ).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Pin$/i }))
      await user.type(screen.getByLabelText(/Pin Note/i), 'Come race!')
      await user.click(screen.getByRole('checkbox', { name: /Post spotlight announcement/i }))
      await user.click(screen.getByRole('checkbox', { name: /Create Event Discussion Thread/i }))
      await user.click(screen.getByRole('button', { name: /^Pin & Announce$/i }))

      await waitFor(() => {
        expect(pinEventAction).toHaveBeenCalledWith('evt-upcoming-spotlight', 'Come race!', {
          announceOnDiscord: true,
          headline: '📣 Event Spotlight',
          message: 'Come race!',
          createDiscussionThread: true,
        })
      })

      expect(
        screen.getByText(/Event Spotlight posted to Discord and Event Discussion Thread created/i)
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).toBeInTheDocument()
    })

    it('forwards customCarClasses to Spotlight preview and preserves pinned UI on partial delivery failure (#554)', async () => {
      const user = userEvent.setup()
      const customEvent = makeEvent({
        id: 'evt-custom-partial',
        name: 'Community Custom Enduro - 2026 Season 4',
        endTime: new Date('2099-12-31T23:59:59Z'),
        pinnedAt: null,
        pinNote: null,
        discordTeamsThreadId: null,
        lastDiscordAnnouncedAt: null,
        lastDiscordAnnouncedBy: null,
        customCarClasses: ['LMP3', 'GT4'],
      })

      vi.mocked(pinEventAction).mockResolvedValueOnce({
        success: true,
        pinnedAt: '2026-12-16T10:00:00.000Z',
        pinNote: 'Custom note',
        announcement: {
          status: 'failed',
          error: 'Discord rate limit exceeded',
        },
      })

      render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={customEvent} />
        </TimeZoneProvider>
      )

      await user.click(screen.getByRole('button', { name: /^Pin$/i }))
      await user.type(screen.getByLabelText(/Pin Note/i), 'Custom note')
      await user.click(screen.getByRole('checkbox', { name: /Post spotlight announcement/i }))

      const preview = screen.getByLabelText('Discord Spotlight Preview')
      expect(preview).toHaveTextContent('GT4')
      expect(preview).toHaveTextContent('LMP3')

      await user.click(screen.getByRole('button', { name: /^Pin & Announce$/i }))

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          /Event was pinned, but the Discord announcement failed: Discord rate limit exceeded/i
        )
      })
      expect(screen.getByRole('status', { name: 'Pinned Event Notice' })).toHaveTextContent(
        'Custom note'
      )
      expect(screen.getByRole('button', { name: /^Pinned$/i })).toBeInTheDocument()
      expect(screen.queryByText(/Event Spotlight posted to Discord/i)).not.toBeInTheDocument()
    })

    it('hides standalone Announce button for non-admins and completed events, and shows it beside Pin for upcoming events (#556)', () => {
      const { rerender } = render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={false} event={upcomingSyncedEvent} />
        </TimeZoneProvider>
      )
      expect(screen.queryByRole('button', { name: /^Announce$/i })).not.toBeInTheDocument()

      rerender(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={upcomingSyncedEvent} />
        </TimeZoneProvider>
      )
      expect(screen.getByRole('button', { name: /^Announce$/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Pin$/i })).toBeInTheDocument()

      const completedEvent = makeEvent({
        ...upcomingSyncedEvent,
        id: 'evt-completed-announce',
        startTime: new Date('2026-01-10T12:00:00Z'),
        endTime: new Date('2026-01-10T18:00:00Z'),
      })
      rerender(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={completedEvent} />
        </TimeZoneProvider>
      )
      expect(screen.queryByRole('button', { name: /^Announce$/i })).not.toBeInTheDocument()
    })

    it('posts standalone Discord Spotlight without pinning and syncs discussion thread and Last announced metadata across Announce and Pin modals (#556)', async () => {
      const user = userEvent.setup()
      const announcedAtIso = new Date().toISOString()
      const upcomingEvent = makeEvent({
        id: 'evt-standalone-spotlight',
        endTime: new Date('2099-12-31T23:59:59Z'),
        pinnedAt: null,
        pinNote: null,
        discordTeamsThreadId: null,
        lastDiscordAnnouncedAt: null,
        lastDiscordAnnouncedBy: null,
      })

      vi.mocked(announceEventAction).mockResolvedValueOnce({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: announcedAtIso,
          announcedBy: 'Alice Admin',
          threadId: 'thread-standalone-99',
          threadCreated: true,
        },
      })

      render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal {...defaultProps} isAdmin={true} event={upcomingEvent} />
        </TimeZoneProvider>
      )

      expect(
        screen.queryByRole('button', { name: /Refresh Discord Threads/i })
      ).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Announce$/i }))
      expect(screen.getByRole('dialog', { name: /Announce Event on Discord/i })).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: '🏁 Unofficial Special Event' }))
      await user.type(screen.getByLabelText(/Discord Message/i), 'Seeking 2 GT3 drivers!')
      await user.click(screen.getByRole('checkbox', { name: /Create Event Discussion Thread/i }))
      await user.click(screen.getByRole('button', { name: /^Post Spotlight$/i }))

      await waitFor(() => {
        expect(announceEventAction).toHaveBeenCalledWith('evt-standalone-spotlight', {
          headline: '🏁 Unofficial Special Event',
          message: 'Seeking 2 GT3 drivers!',
          createDiscussionThread: true,
        })
      })

      expect(
        screen.getByText(/Event Spotlight posted to Discord and Event Discussion Thread created/i)
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Refresh Discord Threads/i })).toBeInTheDocument()

      // Pin state must stay unpinned
      expect(screen.getByRole('button', { name: /^Pin$/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Pinned$/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('status', { name: 'Pinned Event Notice' })).not.toBeInTheDocument()

      // Re-opening Announce reflects shared lastDiscordAnnouncedAt/By + existing thread
      await user.click(screen.getByRole('button', { name: /^Announce$/i }))
      const reannounceDialog = screen.getByRole('dialog', { name: /Announce Event on Discord/i })
      expect(reannounceDialog).toHaveTextContent(/Already announced .* by Alice Admin/i)
      expect(screen.getByRole('button', { name: /^Post Another Spotlight$/i })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Cancel$/i }))

      // Opening Pin also reflects shared lastDiscordAnnouncedAt/By before and after toggling Spotlight
      await user.click(screen.getByRole('button', { name: /^Pin$/i }))
      const pinDialog = screen.getByRole('dialog', { name: /Pin Event/i })
      expect(pinDialog).toHaveTextContent(/Last announced .* by Alice Admin/i)
      await user.click(
        screen.getByRole('checkbox', { name: /Post another spotlight announcement/i })
      )
      expect(pinDialog).toHaveTextContent(/Already announced .* by Alice Admin/i)
    })

    it('preserves existing pin state and notice when announcing an already-pinned event standalone (#556)', async () => {
      const user = userEvent.setup()
      const priorPinnedAt = new Date('2026-12-10T08:00:00.000Z')
      const announcedAtIso = new Date().toISOString()
      const onPinChange = vi.fn()
      const pinnedEvent = makeEvent({
        id: 'evt-already-pinned-modal',
        endTime: new Date('2099-12-31T23:59:59Z'),
        pinnedAt: priorPinnedAt,
        pinNote: 'Need 1 GTP driver',
        discordTeamsThreadId: 'existing-thread-42',
        lastDiscordAnnouncedAt: null,
        lastDiscordAnnouncedBy: null,
      })

      vi.mocked(announceEventAction).mockResolvedValueOnce({
        success: true,
        announcement: {
          status: 'sent',
          announcedAt: announcedAtIso,
          announcedBy: 'Alice Admin',
          threadId: 'existing-thread-42',
          threadCreated: false,
        },
      })

      render(
        <TimeZoneProvider initialTimeZone="UTC">
          <EventDetailModal
            {...defaultProps}
            isAdmin={true}
            event={pinnedEvent}
            onPinChange={onPinChange}
          />
        </TimeZoneProvider>
      )

      expect(screen.getByRole('button', { name: /^Pinned$/i })).toBeInTheDocument()
      expect(screen.getByRole('status', { name: 'Pinned Event Notice' })).toHaveTextContent(
        'Need 1 GTP driver'
      )

      await user.click(screen.getByRole('button', { name: /^Announce$/i }))
      expect(screen.getByText(/Event Discussion Thread already exists/i)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Post Spotlight$/i }))

      await waitFor(() => {
        expect(onPinChange).toHaveBeenCalledWith('evt-already-pinned-modal', {
          pinnedAt: priorPinnedAt,
          pinNote: 'Need 1 GTP driver',
          lastDiscordAnnouncedAt: new Date(announcedAtIso),
          lastDiscordAnnouncedBy: 'Alice Admin',
          discordTeamsThreadId: 'existing-thread-42',
        })
      })

      expect(screen.getByRole('button', { name: /^Pinned$/i })).toBeInTheDocument()
      expect(screen.getByRole('status', { name: 'Pinned Event Notice' })).toHaveTextContent(
        'Need 1 GTP driver'
      )
      expect(screen.getByText(/Event Spotlight posted to Discord\./i)).toBeInTheDocument()
    })
  })
})
