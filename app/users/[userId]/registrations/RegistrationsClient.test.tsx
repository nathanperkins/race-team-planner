// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  mergeAndCollapseRegistrations,
  type RegistrationRecordInput,
} from '@/lib/registration-filters'
import RegistrationsClient from './RegistrationsClient'

const mockPush = vi.fn()
const mockReplace = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  usePathname: () => '/users/user-1/registrations',
}))

vi.mock('next/link', () => ({
  default: (props: any) => <a href={props.href}>{props.children}</a>,
}))

vi.mock('@/components/DropRegistrationButton', () => ({
  default: () => <button data-testid="drop-registration-button">Drop</button>,
}))
vi.mock('@/components/EditableCarClass', () => ({
  default: ({
    currentCarClassShortName,
    currentCarClassHoverTitle,
  }: {
    currentCarClassShortName: string
    currentCarClassHoverTitle?: string | null
  }) => (
    <span
      data-testid="editable-car-class"
      data-hover-title={
        currentCarClassHoverTitle === null ? '__null__' : (currentCarClassHoverTitle ?? '')
      }
    >
      {currentCarClassShortName}
      {currentCarClassHoverTitle ? <span role="tooltip">{currentCarClassHoverTitle}</span> : null}
    </span>
  ),
}))
vi.mock('@/components/EditableRaceTime', () => ({
  default: ({ currentRaceStartTime }: { currentRaceStartTime: Date }) => (
    <span data-testid="editable-race-time">{currentRaceStartTime.toISOString()}</span>
  ),
}))
vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) => (
    <span data-testid="formatted-date">{new Date(date).toISOString().slice(0, 10)}</span>
  ),
}))
vi.mock('@/components/AddToCalendarButton', () => ({
  default: () => <button data-testid="add-to-calendar-button">Add to calendar</button>,
}))

const NOW = new Date('2026-12-08T12:00:00Z')

function makeReg(
  overrides: Partial<RegistrationRecordInput> & {
    id: string
    raceId: string
    eventId?: string
    eventName?: string
    track?: string
    startTime?: Date
    endTime?: Date
    shortName?: string
  }
): RegistrationRecordInput {
  const startTime = overrides.startTime ?? new Date('2026-12-02T14:00:00Z')
  const endTime = overrides.endTime ?? new Date('2026-12-02T20:00:00Z')
  const eventId = overrides.eventId ?? `evt-${overrides.raceId}`
  return {
    id: overrides.id,
    raceId: overrides.raceId,
    teamId: overrides.teamId ?? null,
    resultOutcome: overrides.resultOutcome ?? null,
    carClass: overrides.carClass ?? {
      id: `cc-${overrides.shortName ?? 'GT3'}`,
      shortName: overrides.shortName ?? 'GT3',
      name: `${overrides.shortName ?? 'GT3'} Class`,
    },
    team: overrides.team ?? null,
    race: {
      id: overrides.raceId,
      eventId,
      startTime,
      endTime,
      teamsAssigned: overrides.race?.teamsAssigned ?? false,
      resultsSyncStatus: overrides.race?.resultsSyncStatus ?? ResultsSyncStatus.COMPLETE,
      event: {
        id: eventId,
        name: overrides.eventName ?? 'Test Endurance',
        track: overrides.track ?? 'Sebring',
        trackConfig: null,
        discordTeamsThreadId: null,
        carClasses: [],
        races: [{ id: overrides.raceId, startTime }],
        durationMins: 360,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
      },
    },
  }
}

describe('RegistrationsClient interactive URL-synced filter bar & badges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('cancels pending search debounce timer on timeframe navigation so stale router.replace never overwrites view switch', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-1',
          raceId: 'r-1',
          eventName: 'Bathurst 12hr',
          resultOutcome: RegistrationOutcome.DNS,
        }),
      ],
      [],
      'desc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    const searchInput = screen.getByLabelText('Event / Track')
    fireEvent.change(searchInput, { target: { value: 'Daytona' } })

    // Switch timeframe BEFORE 250ms debounce fires
    fireEvent.click(screen.getByRole('button', { name: 'All' }))

    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith('/users/user-1/registrations?filter=all&q=Daytona')

    // Advancing past 250ms must NOT fire a stale router.replace back to filter=completed
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('does not overwrite cleared search input when an earlier debounced RSC response arrives in-flight', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-1',
          raceId: 'r-1',
          eventName: 'Monza 24hr',
          resultOutcome: RegistrationOutcome.DNS,
        }),
      ],
      [],
      'desc',
      NOW
    )

    const { rerender } = render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    const searchInput = screen.getByLabelText('Event / Track') as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: 'Monza' } })

    // Debounce fires for 'Monza'
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).toHaveBeenCalledWith(
      '/users/user-1/registrations?filter=completed&q=Monza',
      {
        scroll: false,
      }
    )

    // User immediately clears the input while the ?q=Monza RSC response is still in flight
    fireEvent.change(searchInput, { target: { value: '' } })
    expect(searchInput.value).toBe('')

    // In-flight ?q=Monza RSC response lands -> must NOT restore 'Monza' over cleared input!
    rerender(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: 'Monza', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )
    expect(searchInput.value).toBe('')

    // Debounce for cleared input fires cleanly
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).toHaveBeenLastCalledWith('/users/user-1/registrations?filter=completed', {
      scroll: false,
    })
  })

  it('flushes search immediately on Enter and clears secondary filters while keeping active view on Clear Filters', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-1',
          raceId: 'r-1',
          eventName: 'Bathurst 12hr',
          track: 'Mount Panorama',
          shortName: 'GT3',
          teamId: 'team-red',
          team: { id: 'team-red', name: 'Red Racing', alias: 'Red' },
          resultOutcome: RegistrationOutcome.VERIFIED,
        }),
        makeReg({
          id: 'reg-2',
          raceId: 'r-2',
          eventName: 'Spa 3hr',
          track: 'Spa-Francorchamps',
          shortName: 'LMP2',
          teamId: 'team-green',
          team: { id: 'team-green', name: 'Green Performance', alias: 'Green' },
          resultOutcome: RegistrationOutcome.DNS,
        }),
      ],
      [
        {
          id: 'rrd-1',
          raceResult: {
            id: 'rr-1',
            subsessionId: 9001,
            raceId: 'r-1',
            eventId: 'evt-r-1',
            teamId: 'team-red',
            eventName: 'Bathurst 12hr',
            trackName: 'Mount Panorama',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Red Racing',
            startTime: new Date('2026-12-02T14:00:00Z'),
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            team: { name: 'Red Racing', alias: 'Red' },
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
      ],
      'desc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByText('Showing 2 of 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Clear Filters/i })).not.toBeInTheDocument()

    const searchInput = screen.getByLabelText('Event / Track')
    fireEvent.change(searchInput, { target: { value: 'Spa' } })
    fireEvent.keyDown(searchInput, { key: 'Enter' })

    expect(mockReplace).toHaveBeenCalledWith('/users/user-1/registrations?filter=completed&q=Spa', {
      scroll: false,
    })
    expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument()

    // Select conflicting Car Class -> hits empty filtered state with Clear Filters
    fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: 'GT3' } })
    expect(screen.getByText('Showing 0 of 2')).toBeInTheDocument()
    expect(screen.getByText('No registrations match the current filters.')).toBeInTheDocument()

    const clearButtons = screen.getAllByRole('button', { name: /Clear Filters/i })
    fireEvent.click(clearButtons[0])

    expect(mockReplace).toHaveBeenLastCalledWith('/users/user-1/registrations?filter=completed', {
      scroll: false,
    })
    expect(screen.getByText('Showing 2 of 2')).toBeInTheDocument()
  })

  it('disables Outcome, Car Class, and Team dropdowns with explanatory tooltips when no options apply', () => {
    const upcomingOnly = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-up',
          raceId: 'r-up',
          eventName: 'Sebring Upcoming',
          startTime: new Date('2026-12-20T14:00:00Z'),
          endTime: new Date('2026-12-20T20:00:00Z'),
        }),
      ],
      [],
      'asc',
      NOW
    )

    const { rerender } = render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'upcoming', outcome: 'all', q: '', carClass: '', team: '' }}
        items={upcomingOnly.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByLabelText('Outcome')).toBeDisabled()
    expect(screen.getByLabelText('Team')).toBeDisabled()
    expect(screen.getByRole('option', { name: 'No Teams' })).toBeInTheDocument()
    expect(screen.getByLabelText('Car Class')).not.toBeDisabled()

    const tooltips = screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)
    expect(tooltips).toContain(
      'Outcome filtering applies to Completed, All, or Upcoming & Recent views.'
    )
    expect(tooltips).toContain('No teams available to filter.')

    // With zero items overall, Car Class also disables with tooltip
    rerender(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={[]}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByLabelText('Car Class')).toBeDisabled()
    expect(screen.getByRole('option', { name: 'No Classes' })).toBeInTheDocument()
    const emptyTooltips = screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)
    expect(emptyTooltips).toContain('No car classes available to filter.')
    expect(emptyTooltips).toContain('No completed registrations in this view to filter by outcome.')
  })

  it('renders all 4 finalized outcomes + Pending Sync badges, explanatory tooltips, and collapsed backup chip', () => {
    const pastEnd = new Date('2026-12-01T20:00:00Z')
    const pastStart = new Date('2026-12-01T14:00:00Z')
    const recentEnd = new Date('2026-12-08T08:00:00Z')
    const recentStart = new Date('2026-12-08T04:00:00Z')

    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-ver',
          raceId: 'r-ver',
          eventId: 'evt-ver',
          eventName: 'Bathurst 12hr',
          teamId: 'team-blue',
          team: { id: 'team-blue', name: 'Blue', alias: 'Blue' },
          resultOutcome: RegistrationOutcome.VERIFIED,
          startTime: pastStart,
          endTime: pastEnd,
        }),
        makeReg({
          id: 'reg-ver-backup',
          raceId: 'r-ver-backup',
          eventId: 'evt-ver',
          eventName: 'Bathurst 12hr',
          resultOutcome: RegistrationOutcome.VERIFIED,
          startTime: new Date('2026-11-30T14:00:00Z'),
          endTime: new Date('2026-11-30T20:00:00Z'),
        }),
        makeReg({
          id: 'reg-solo',
          raceId: 'r-solo',
          eventName: 'Nurburgring Solo',
          resultOutcome: RegistrationOutcome.SOLO_RACE,
        }),
        makeReg({
          id: 'reg-nomate',
          raceId: 'r-nomate',
          eventName: 'Imola 6hr',
          teamId: 'team-green',
          team: { id: 'team-green', name: 'Green', alias: 'Green' },
          resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
        }),
        makeReg({
          id: 'reg-dns',
          raceId: 'r-dns',
          eventName: 'Silverstone 3hr',
          resultOutcome: RegistrationOutcome.DNS,
        }),
        makeReg({
          id: 'reg-pending',
          raceId: 'r-pending',
          eventName: 'Suzuka 4hr',
          resultOutcome: null,
          startTime: recentStart,
          endTime: recentEnd,
          race: {
            id: 'r-pending',
            eventId: 'evt-pending',
            startTime: recentStart,
            endTime: recentEnd,
            teamsAssigned: false,
            resultsSyncStatus: ResultsSyncStatus.PENDING,
            event: {
              id: 'evt-pending',
              name: 'Suzuka 4hr',
              track: 'Suzuka',
              trackConfig: null,
              discordTeamsThreadId: null,
              carClasses: [],
              races: [],
              durationMins: 240,
              tempValue: null,
              tempUnits: null,
              relHumidity: null,
            },
          },
        }),
      ],
      [
        {
          id: 'rrd-ver',
          raceResult: {
            id: 'rr-ver',
            subsessionId: 7001,
            raceId: 'r-ver',
            eventId: 'evt-ver',
            teamId: 'team-red',
            eventName: 'Bathurst 12hr',
            trackName: 'Mount Panorama',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Red',
            startTime: pastStart,
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            team: { name: 'Red', alias: 'Red' },
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
        {
          id: 'rrd-solo',
          raceResult: {
            id: 'rr-solo',
            subsessionId: 7002,
            raceId: 'r-solo',
            eventId: 'evt-r-solo',
            teamId: null,
            eventName: 'Nurburgring Solo',
            trackName: 'Nordschleife',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Alice Solo',
            startTime: pastStart,
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.SOLO_ENTRY,
            team: null,
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
        {
          id: 'rrd-nomate',
          raceResult: {
            id: 'rr-nomate',
            subsessionId: 7003,
            raceId: 'r-nomate',
            eventId: 'evt-r-nomate',
            teamId: 'team-green',
            eventName: 'Imola 6hr',
            trackName: 'Imola',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Green',
            startTime: pastStart,
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            team: { name: 'Green', alias: 'Green' },
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
      ],
      'desc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={false}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={merged.collapsedBackupCount}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByText('Showing 5 of 5')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(screen.getByText('+1 backup timeslot collapsed')).toBeInTheDocument()

    const table = within(screen.getByRole('table'))
    expect(table.getByText('Verified Result')).toBeInTheDocument()
    expect(table.getByText('Solo Race')).toBeInTheDocument()
    expect(table.getByText('No Club Teammate')).toBeInTheDocument()
    expect(table.getByText('Did Not Race')).toBeInTheDocument()
    expect(table.getByText('Pending Sync')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Verified Team' })).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Non-Qualifying (Solo / No Club Teammate)' })
    ).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Did Not Race' })).toBeInTheDocument()
    expect(screen.queryByText(/\bSRG\b/)).not.toBeInTheDocument()

    // Non-counting rows explain non-participation via tooltips (not separate inline text) AND show iRacing Result links
    expect(table.queryByText('Not counted toward team participation')).not.toBeInTheDocument()
    const tooltips = table.getAllByRole('tooltip')
    expect(
      tooltips.filter((el) => /Not counted toward team participation/.test(el.textContent ?? ''))
    ).toHaveLength(3)
    expect(
      tooltips.filter((el) =>
        /expressed interest on a synced event, but did not race in official iRacing results/.test(
          el.textContent ?? ''
        )
      )
    ).toHaveLength(1)
    expect(
      tooltips.filter((el) =>
        /Not yet counted toward team participation/.test(el.textContent ?? '')
      )
    ).toHaveLength(1)
    expect(table.getAllByRole('link', { name: /iRacing Result/i })).toHaveLength(3)
    // Team pill relies solely on <Tooltip> without redundant native title attribute
    expect(table.getByText('Red').closest('span')).not.toHaveAttribute('title')
    expect(table.getByText('Red').parentElement).not.toHaveAttribute('title')

    // Filtering by Did Not Race matches DNS rows
    fireEvent.change(screen.getByLabelText('Outcome'), {
      target: { value: 'did-not-race' },
    })
    expect(screen.getByText('Showing 1 of 5')).toBeInTheDocument()
    expect(table.getByText('Silverstone 3hr')).toBeInTheDocument()
    expect(table.queryByText('Bathurst 12hr')).not.toBeInTheDocument()
  })

  it('uses configured clubName in RegistrationsClient filter options, team tooltip, and outcome badges', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-nomate',
          raceId: 'r-nomate',
          eventName: 'Imola 6hr',
          shortName: 'GT3',
          resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
        }),
      ],
      [
        {
          id: 'p-nomate',
          raceResult: {
            id: 'rr-nomate',
            subsessionId: 80003,
            raceId: 'r-nomate',
            eventId: 'evt-r-nomate',
            teamId: null,
            eventName: 'Imola 6hr',
            trackName: 'Imola',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Guest Team',
            startTime: new Date('2026-12-01T14:00:00Z'),
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            team: null,
            carClass: { shortName: 'GT3', name: 'GT3' },
          },
        },
      ],
      'desc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="u1"
        userName="Driver One"
        canEdit
        appBaseUrl="https://planner.example.com"
        clubName="Apex"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={merged.collapsedBackupCount}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByRole('option', { name: 'Verified Apex Team' })).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Non-Qualifying (Solo / No Apex Teammate)' })
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('tooltip')
        .some((el) => /Filter by assigned or verified Apex team\./.test(el.textContent ?? ''))
    ).toBe(true)

    const table = within(screen.getByRole('table'))
    expect(table.getByText('No Apex Teammate')).toBeInTheDocument()
    expect(
      table
        .getAllByRole('tooltip')
        .some((el) =>
          /Not counted toward Apex team participation — team race had fewer than 2 Apex drivers/.test(
            el.textContent ?? ''
          )
        )
    ).toBe(true)
  })

  it('ignores superseded in-flight RSC echo D1 when D2 was dispatched before D1 commits', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-1',
          raceId: 'r-1',
          eventName: 'Monza 24hr',
          shortName: 'GT3',
          resultOutcome: RegistrationOutcome.DNS,
        }),
        makeReg({
          id: 'reg-2',
          raceId: 'r-2',
          eventName: 'Monza Sprint',
          shortName: 'LMP2',
          resultOutcome: RegistrationOutcome.DNS,
        }),
      ],
      [],
      'desc',
      NOW
    )

    const { rerender } = render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: '', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    const searchInput = screen.getByLabelText('Event / Track') as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: 'Monza' } })

    // D1 fires via debounce: q='Monza'
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).toHaveBeenCalledWith(
      '/users/user-1/registrations?filter=completed&q=Monza',
      { scroll: false }
    )

    // Before D1's RSC response commits, user selects Car Class = GT3 (D2)
    fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: 'GT3' } })
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/users/user-1/registrations?filter=completed&q=Monza&carClass=GT3',
      { scroll: false }
    )

    // Also start typing a new pending search edit D3 before D1 lands
    fireEvent.change(searchInput, { target: { value: 'Monza 24hr' } })

    // D1 RSC echo arrives: must NOT clobber carClass='GT3', searchInput='Monza 24hr', or cancel pending timer!
    rerender(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'completed', outcome: 'all', q: 'Monza', carClass: '', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByLabelText('Car Class')).toHaveValue('GT3')
    expect(searchInput.value).toBe('Monza 24hr')
    expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument()

    // Pending search timer was NOT cancelled by superseded D1 echo
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/users/user-1/registrations?filter=completed&q=Monza+24hr&carClass=GT3',
      { scroll: false }
    )
  })

  it('canonicalizes case-insensitive carClass and team URL values against available dropdown options', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-1',
          raceId: 'r-1',
          eventName: 'Bathurst 12hr',
          shortName: 'GT3',
          teamId: 'team-red',
          team: { id: 'team-red', name: 'Red Racing', alias: 'Red' },
          resultOutcome: RegistrationOutcome.DNS,
        }),
      ],
      [],
      'desc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{
          view: 'completed',
          outcome: 'all',
          q: '',
          carClass: 'gt3',
          team: 'red',
        }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    expect(screen.getByLabelText('Car Class')).toHaveValue('GT3')
    expect(screen.getByLabelText('Team')).toHaveValue('Red')
    expect(screen.getAllByRole('option', { name: /gt3/i })).toHaveLength(1)
    expect(screen.getAllByRole('option', { name: /red/i })).toHaveLength(1)
  })

  it('renders a single combined tooltip without duplicate/nested EditableCarClass tooltip on locked aliased registrations, and passes hover title when unlocked', () => {
    const merged = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'reg-locked',
          raceId: 'r-locked',
          eventName: 'Daytona 24h',
          startTime: new Date('2026-12-20T14:00:00Z'),
          endTime: new Date('2026-12-21T14:00:00Z'),
          carClass: { id: 'cc-imsa23', name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
          race: {
            id: 'r-locked',
            eventId: 'evt-locked',
            startTime: new Date('2026-12-20T14:00:00Z'),
            endTime: new Date('2026-12-21T14:00:00Z'),
            teamsAssigned: true,
            event: {
              id: 'evt-locked',
              name: 'Daytona 24h',
              track: 'Daytona',
              trackConfig: null,
              discordTeamsThreadId: null,
              carClasses: [],
              races: [],
              durationMins: 1440,
              tempValue: null,
              tempUnits: null,
              relHumidity: null,
            },
          },
        }),
        makeReg({
          id: 'reg-unlocked',
          raceId: 'r-unlocked',
          eventName: 'Spa 24h',
          startTime: new Date('2026-12-22T14:00:00Z'),
          endTime: new Date('2026-12-23T14:00:00Z'),
          carClass: { id: 'cc-gt3-25', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
          race: {
            id: 'r-unlocked',
            eventId: 'evt-unlocked',
            startTime: new Date('2026-12-22T14:00:00Z'),
            endTime: new Date('2026-12-23T14:00:00Z'),
            teamsAssigned: false,
            event: {
              id: 'evt-unlocked',
              name: 'Spa 24h',
              track: 'Spa',
              trackConfig: null,
              discordTeamsThreadId: null,
              carClasses: [],
              races: [],
              durationMins: 1440,
              tempValue: null,
              tempUnits: null,
              relHumidity: null,
            },
          },
        }),
      ],
      [],
      'asc',
      NOW
    )

    render(
      <RegistrationsClient
        userId="user-1"
        userName="Alice"
        canEdit={true}
        appBaseUrl="http://localhost:3000"
        initialFilters={{ view: 'upcoming', outcome: 'all', q: '', carClass: 'IMSA23', team: '' }}
        items={merged.items}
        collapsedBackupCount={0}
        upcomingRaceWindows={[]}
        nowIso={NOW.toISOString()}
      />
    )

    // Backward-compatible ?carClass=IMSA23 resolves to canonical alias 'GT3' matching both rows
    expect(screen.getByLabelText('Car Class')).toHaveValue('GT3')
    expect(screen.getByText('Showing 2 of 2')).toBeInTheDocument()

    const rows = screen.getAllByRole('row').slice(1)
    const lockedClassCell = within(rows[0]).getAllByRole('cell')[2]
    const lockedEditable = within(lockedClassCell).getByTestId('editable-car-class')
    // Explicitly passed null so EditableCarClass does not render a second nested Tooltip
    expect(lockedEditable).toHaveAttribute('data-hover-title', '__null__')
    expect(within(lockedClassCell).getAllByRole('tooltip')).toHaveLength(1)
    expect(within(lockedClassCell).getByRole('tooltip')).toHaveTextContent(
      'IMSA23 — Teams Assigned, contact an admin to change'
    )

    const unlockedClassCell = within(rows[1]).getAllByRole('cell')[2]
    const unlockedEditable = within(unlockedClassCell).getByTestId('editable-car-class')
    expect(unlockedEditable).toHaveAttribute('data-hover-title', 'GT3 2025')
    expect(within(unlockedClassCell).getAllByRole('tooltip')).toHaveLength(1)
    expect(within(unlockedClassCell).getByRole('tooltip')).toHaveTextContent('GT3 2025')
  })
})
