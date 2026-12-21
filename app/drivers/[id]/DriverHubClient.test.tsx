import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { RaceResultSource } from '@/lib/generated/prisma/enums'
import type { DriverHubData } from '@/lib/driver-hub-data'
import {
  DENTISTRY_AWARD_EXPLANATION,
  getDefaultDriverHubCompletedFilters,
  type DriverHubCompletedEntry,
  type DriverHubFilterState,
  type DriverHubUpcomingEntry,
} from '@/lib/driver-hub-utils'
import type { HomePinnedEventItem } from '@/lib/home-page-utils'
import {
  PINNED_EVENTS_DISMISSED_STORAGE_KEY,
  resetDismissedPinnedEventsCacheForTests,
} from '@/lib/pinned-events'
import DriverHubClient from './DriverHubClient'

const mockPush = vi.fn()
const mockReplace = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}))

vi.mock('next/link', async () => {
  const { MockNextLink } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextLink }
})

vi.mock('next/image', async () => {
  const { MockNextImage } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextImage }
})

vi.mock('@/components/TimeZoneProvider', () => ({
  useTimeZone: () => ({ timeZone: 'UTC', setTimeZone: vi.fn() }),
}))

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) => (
    <span>{new Date(date).toISOString().slice(0, 10)}</span>
  ),
}))

vi.mock('@/components/EditableCarClass', () => ({
  default: ({
    currentCarClassShortName,
    readOnly,
  }: {
    currentCarClassShortName: string
    readOnly?: boolean
  }) =>
    readOnly ? (
      <span data-testid="readonly-car-class">{currentCarClassShortName}</span>
    ) : (
      <button type="button" data-testid="editable-car-class">
        {currentCarClassShortName}
      </button>
    ),
}))

vi.mock('@/components/EditableRaceTime', () => ({
  default: ({
    currentRaceStartTime,
    readOnly,
  }: {
    currentRaceStartTime: Date
    readOnly?: boolean
  }) =>
    readOnly ? (
      <span data-testid="readonly-race-time">
        {currentRaceStartTime.toISOString().slice(0, 10)}
      </span>
    ) : (
      <button type="button" data-testid="editable-race-time">
        {currentRaceStartTime.toISOString().slice(0, 10)}
      </button>
    ),
}))

vi.mock('@/components/DropRegistrationButton', () => ({
  default: ({ isAssignedToTeam }: { isAssignedToTeam?: boolean }) => (
    <button
      type="button"
      aria-label="Drop registration"
      data-assigned={String(Boolean(isAssignedToTeam))}
    >
      Drop
    </button>
  ),
}))

vi.mock('@/components/AddToCalendarButton', () => ({
  default: () => (
    <button type="button" aria-label="Add to calendar">
      Calendar
    </button>
  ),
}))

const NOW_ISO = '2026-12-15T12:00:00.000Z'

function makeUpcomingEntry(
  overrides: Partial<DriverHubUpcomingEntry> = {}
): DriverHubUpcomingEntry {
  return {
    registrationId: 'reg-up-1',
    key: 'reg-reg-up-1',
    raceId: 'race-up-1',
    eventId: 'evt-sebring',
    eventName: 'Sebring 12hr',
    trackName: 'Sebring International Raceway',
    trackConfig: 'International',
    startTime: new Date('2026-12-20T14:00:00.000Z'),
    endTime: new Date('2026-12-21T02:00:00.000Z'),
    durationMins: 720,
    tempValue: 78,
    tempUnits: 0,
    relHumidity: 60,
    licenseGroup: 4,
    ruleset: {
      code: 'IMSA',
      label: 'IMSA Sporting Rules',
      shortLabel: 'IMSA',
      summary: 'IMSA multi-class rules',
      tone: 'accent',
    },
    carClassId: 'cc-gt3',
    carClassName: 'GT3',
    carClassOriginalName: 'GT3 Class',
    carClassHoverTitle: 'GT3 Class',
    availableCarClasses: [
      { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null },
      { id: 'cc-gtp', name: 'GTP Class', shortName: 'GTP', alias: null },
    ],
    availableRaces: [
      { id: 'race-up-1', startTime: new Date('2026-12-20T14:00:00.000Z') },
      { id: 'race-up-2', startTime: new Date('2026-12-21T06:00:00.000Z') },
    ],
    teamsAssigned: false,
    status: 'FORMING',
    statusLabel: 'Forming',
    team: null,
    discordTeamsThreadId: 'thread-1',
    discordThreadHref: null,
    iracePlanUrl: null,
    overlaps: [],
    readinessWarnings: [],
    season: {
      key: '2026-S4',
      label: '2026 Season 4',
      shortLabel: '2026 S4',
      year: 2026,
      quarter: 4,
    },
    ...overrides,
  }
}

function makeCompletedEntry(
  overrides: Partial<DriverHubCompletedEntry> = {}
): DriverHubCompletedEntry {
  return {
    key: 'rr-1',
    kind: 'registration',
    entrySource: 'REGISTERED',
    isBackupSlot: false,
    sortTime: new Date('2026-12-10T14:00:00.000Z'),
    season: {
      key: '2026-S4',
      label: '2026 Season 4',
      shortLabel: '2026 S4',
      year: 2026,
      quarter: 4,
    },
    outcome: 'VERIFIED',
    eventId: 'evt-petit',
    eventName: 'Petit Le Mans 6hr',
    trackName: 'Road Atlanta',
    trackConfig: 'Full Course',
    carClassName: 'GT3',
    carClassOriginalName: 'GT3 Class',
    carClassHoverTitle: 'GT3 Class',
    teamDisplayName: 'Red Racing',
    teamFilterValue: 'Red Racing',
    teamSwapped: false,
    teamResolvedFromUnassigned: false,
    registeredTeamName: 'Red Racing',
    timeslotSwapped: false,
    registeredStartTime: null,
    collapsedBackupCount: 0,
    collapsedBackupTimes: [],
    withinSyncWindow: false,
    resultSource: RaceResultSource.AUTO_SYNC,
    raceResultId: 'rr-petit',
    subsessionId: 910001,
    iRacingResultUrl:
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=910001',
    finishTile: { label: 'P1/24', tone: 'gold' },
    finishPositionInClass: 1,
    carsInClass: 24,
    isFinished: true,
    isDisqualified: false,
    reasonOut: null,
    strengthOfField: 3250,
    raceDurationMins: 360,
    lapsComplete: 218,
    incidents: 5,
    incidentsPerHour: 0.83,
    drivers: [
      {
        custId: 100001,
        userId: 'user-alice',
        name: 'Mock Alice',
        image: null,
        lapsComplete: 112,
        incidents: 2,
        isTargetDriver: true,
      },
      {
        custId: 100002,
        userId: 'user-bob',
        name: 'Mock Bob',
        image: null,
        lapsComplete: 106,
        incidents: 3,
        isTargetDriver: false,
      },
    ],
    podiumTier: 'GOLD',
    dentistryAward: {
      tier: 'GOLD',
      incidentsPerHour: 0.83,
      incidents: 5,
      durationHours: 6,
    },
    trophyRoomHref: '/trophy-room?trophy=rr-petit',
    ...overrides,
  }
}

function makeHubData(overrides: Partial<DriverHubData> = {}): DriverHubData {
  return {
    driver: {
      id: 'user-alice',
      displayName: 'Mock Alice',
      initials: 'MA',
      image: null,
      iracingCustomerId: 100001,
      primaryLicense: {
        categoryId: 5,
        category: 'sports_car',
        groupName: 'Class A',
        licenseGroup: 5,
        safetyRating: 4.12,
        irating: 3450,
        color: '#0153db',
      },
      licenses: [
        {
          categoryId: 5,
          category: 'sports_car',
          groupName: 'Class A',
          licenseGroup: 5,
          safetyRating: 4.12,
          irating: 3450,
          color: '#0153db',
        },
      ],
    },
    isOwnProfile: true,
    canEdit: true,
    kpis: {
      hallOfFame: {
        rank: 1,
        isTied: false,
        rankLabel: '1',
        spotlightBadge: 'P1',
        verifiedRaceCount: 7,
        totalRankedDrivers: 8,
        href: '/hall-of-fame',
      },
      podiums: {
        total: 9,
        gold: 4,
        silver: 3,
        bronze: 2,
        breakdownLabel: '4G·3S·2B',
        doubleAwardCount: 5,
        href: '/trophy-room?timeframe=all&mine=1&type=podium',
      },
      dentistry: {
        total: 11,
        gold: 5,
        silver: 4,
        bronze: 2,
        breakdownLabel: '5G·4S·2B',
        tooltip: DENTISTRY_AWARD_EXPLANATION,
        href: '/trophy-room?timeframe=all&mine=1&type=dentistry',
      },
    },
    pinnedEvents: [],
    upcomingEntries: [],
    completedEntries: [],
    backupSlotEntries: [],
    totalCollapsedBackupCount: 0,
    nowIso: NOW_ISO,
    ...overrides,
  }
}

function makePinnedEvent(overrides: Partial<HomePinnedEventItem> = {}): HomePinnedEventItem {
  return {
    eventId: 'evt-sebring',
    eventHref: '/events?eventId=evt-sebring',
    eventName: 'Sebring 12hr',
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    startTime: '2026-12-20T14:00:00.000Z',
    endTime: '2026-12-21T02:00:00.000Z',
    countdownLabel: 'In 5d 2h',
    isLive: false,
    driverCount: 6,
    driverCountLabel: '6 drivers',
    ruleset: {
      code: 'IMSA',
      label: 'IMSA Sporting Rules',
      shortLabel: 'IMSA',
      summary: 'IMSA multi-class rules',
      tone: 'accent',
    },
    pinNote: 'Practice server opens Wednesday',
    isSignedUp: true,
    ...overrides,
  }
}

function makeInitialFilters(overrides: Partial<DriverHubFilterState> = {}): DriverHubFilterState {
  return {
    tab: 'overview',
    ...getDefaultDriverHubCompletedFilters(),
    ...overrides,
  }
}

describe('DriverHubClient', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.removeItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)
    resetDismissedPinnedEventsCacheForTests()
  })

  it('renders Driver Hub header identity, synced licenses, clickable KPI cards, valid non-nested Dentistry tooltip, and only 3 streamlined tabs', () => {
    const data = makeHubData({
      upcomingEntries: [makeUpcomingEntry()],
      completedEntries: [makeCompletedEntry()],
    })

    render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters()}
        appBaseUrl="http://localhost:3000"
      />
    )

    expect(screen.getByRole('heading', { name: 'Driver Hub' })).toBeInTheDocument()
    expect(screen.getByText('My Hub')).toBeInTheDocument()
    expect(screen.getByText(/Class A/)).toBeInTheDocument()
    expect(screen.getByText(/SR 4\.12/)).toBeInTheDocument()
    expect(screen.getByText(/3,450 iR/)).toBeInTheDocument()

    // 3 clickable KPI cards
    const hofCard = screen.getByTestId('kpi-hall-of-fame')
    expect(hofCard).toHaveAttribute('href', '/hall-of-fame')
    expect(hofCard).toHaveTextContent('#1')
    expect(hofCard).toHaveTextContent('7 verified races')

    const podiumCard = screen.getByTestId('kpi-podiums')
    expect(podiumCard).toHaveAttribute('href', '/trophy-room?timeframe=all&mine=1&type=podium')
    expect(podiumCard).toHaveTextContent('9')
    expect(podiumCard).toHaveTextContent('(4G·3S·2B)')
    expect(podiumCard).toHaveTextContent('5 double awards')

    const dentistryCard = screen.getByTestId('kpi-dentistry')
    const dentistryLink = within(dentistryCard).getByRole('link')
    expect(dentistryLink).toHaveAttribute(
      'href',
      '/trophy-room?timeframe=all&mine=1&type=dentistry'
    )
    expect(dentistryCard).toHaveTextContent('11')
    expect(dentistryCard).toHaveTextContent('(5G·4S·2B)')

    // Dentistry tooltip trigger is a sibling outside the link (valid HTML semantics)
    const infoTrigger = within(dentistryCard).getByRole('img', { name: 'About Dentistry Awards' })
    expect(dentistryLink.contains(infoTrigger)).toBe(false)
    const tooltip = within(dentistryCard).getByRole('tooltip')
    expect(tooltip).toHaveTextContent(/Gold ≤ 2x\/hr/)
    expect(tooltip).toHaveTextContent(/Silver ≤ 3x\/hr/)
    expect(tooltip).toHaveTextContent(/Bronze ≤ 4x\/hr/)

    // Exactly 3 tabs, zero "All" tab, zero filter box on Upcoming & Recent
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, '').trim())).toEqual([
      'Upcoming & Recent',
      'Scheduled',
      'Completed',
    ])
    expect(screen.queryByRole('tab', { name: /^All$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Completed race filters' })).not.toBeInTheDocument()
  })

  it('surfaces all 3 readiness warnings and overlap banner on both own hub and strictly read-only teammate views', () => {
    const lockedEntry = makeUpcomingEntry({
      registrationId: 'reg-locked',
      key: 'reg-locked',
      eventName: 'Daytona 24hr',
      teamsAssigned: true,
      status: 'CONFIRMED',
      statusLabel: 'Confirmed',
      team: {
        id: 'team-red',
        name: 'Red Racing',
        crew: [
          {
            id: 'user-alice',
            name: 'Mock Alice',
            image: null,
            isTargetDriver: true,
            isManual: false,
          },
        ],
      },
      iracePlanUrl: 'https://iraceplan.com/plan/test',
      discordThreadHref: 'https://discord.com/channels/1/2',
      overlaps: [
        {
          raceId: 'race-other',
          eventId: 'evt-other',
          eventName: 'Atlanta 6hr',
          track: 'Road Atlanta',
          startTime: '2026-12-20T18:00:00.000Z',
          endTime: '2026-12-21T00:00:00.000Z',
        },
      ],
      readinessWarnings: [
        {
          code: 'MISSING_TEAM_MEMBERSHIP',
          severity: 'warning',
          label: 'Missing iRacing team membership',
          message: 'Not a member of Red Racing on iRacing.',
        },
        {
          code: 'NOT_QUALIFIED_LICENSE',
          severity: 'error',
          label: 'Not qualified (license)',
          message: 'Requires Class A — current license is Class C.',
        },
        {
          code: 'LOW_SAFETY_RATING',
          severity: 'warning',
          label: 'Close to losing required license',
          message: 'Class B Safety Rating is 1.25 — below 1.50 (demotion occurs below 1.00).',
        },
      ],
    })

    // 1. Own hub: shows warnings, locked controls with tooltip, links, and drop button
    const { rerender } = render(
      <DriverHubClient
        data={makeHubData({ upcomingEntries: [lockedEntry], isOwnProfile: true, canEdit: true })}
        initialFilters={makeInitialFilters({ tab: 'scheduled' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    expect(screen.getByRole('status', { name: 'Schedule overlap warning' })).toBeInTheDocument()
    expect(screen.getByText(/Missing iRacing team membership/i)).toBeInTheDocument()
    expect(screen.getByText(/Not qualified \(license\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Close to losing required license/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /iRacePlan/i })).toHaveAttribute(
      'href',
      'https://iraceplan.com/plan/test'
    )
    expect(screen.getByRole('link', { name: /Team Thread/i })).toHaveAttribute(
      'href',
      'https://discord.com/channels/1/2'
    )
    expect(screen.getByTestId('readonly-car-class')).toBeInTheDocument()
    expect(screen.getByTestId('readonly-race-time')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Drop registration' })).toHaveAttribute(
      'data-assigned',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument()

    // 2. Read-only teammate view (including admins): hides self-service controls but keeps readiness warnings!
    rerender(
      <DriverHubClient
        data={makeHubData({ upcomingEntries: [lockedEntry], isOwnProfile: false, canEdit: false })}
        initialFilters={makeInitialFilters({ tab: 'scheduled' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    expect(screen.getByRole('heading', { name: "Mock Alice's Driver Hub" })).toBeInTheDocument()
    expect(screen.getByText('Read-Only Teammate View')).toBeInTheDocument()
    expect(screen.getByText(/Missing iRacing team membership/i)).toBeInTheDocument()
    expect(screen.getByText(/Not qualified \(license\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Close to losing required license/i)).toBeInTheDocument()
    expect(screen.queryByTestId('upcoming-self-service-controls')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Drop registration' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).not.toBeInTheDocument()
  })

  it('supports Completed tab timeframe modes, secondary filters, expandable telemetry drawers for non-qualifying runs, Expand all/Collapse all, and Clear Filters reset to Rolling Last 90 Days', () => {
    const recentVerified = makeCompletedEntry({
      key: 'rr-recent',
      eventName: 'Petit Le Mans 6hr',
      sortTime: new Date('2026-11-15T14:00:00.000Z'),
      season: {
        key: '2026-S4',
        label: '2026 Season 4',
        shortLabel: '2026 S4',
        year: 2026,
        quarter: 4,
      },
      collapsedBackupCount: 1,
      collapsedBackupTimes: [new Date('2026-11-15T20:00:00.000Z')],
    })

    const oldSolo = makeCompletedEntry({
      key: 'rr-old-solo',
      kind: 'result-only',
      entrySource: 'SPONTANEOUS',
      eventName: 'Bathurst 4hr Solo',
      trackName: 'Mount Panorama',
      teamDisplayName: 'Solo Entry',
      teamFilterValue: null,
      sortTime: new Date('2026-05-10T14:00:00.000Z'),
      season: {
        key: '2026-S2',
        label: '2026 Season 2',
        shortLabel: '2026 S2',
        year: 2026,
        quarter: 2,
      },
      outcome: 'SOLO_RACE',
      podiumTier: null,
      dentistryAward: null,
      trophyRoomHref: null,
      finishTile: { label: 'P4/18', tone: 'neutral' },
      strengthOfField: 2150,
      lapsComplete: 92,
      incidents: 6,
      incidentsPerHour: 1.5,
    })

    const data = makeHubData({
      completedEntries: [recentVerified, oldSolo],
      totalCollapsedBackupCount: 1,
    })

    render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'completed' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    // Defaults to Rolling · Last 90 Days (shows only recentVerified, hides May oldSolo)
    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Select rolling time period')).toHaveValue('3m')
    expect(screen.getByText('Showing 1 of 1')).toBeInTheDocument()
    expect(screen.getByText('Petit Le Mans 6hr')).toBeInTheDocument()
    expect(screen.queryByText('Bathurst 4hr Solo')).not.toBeInTheDocument()

    // Switch to All-Time -> both races appear under iRacing Season dividers
    fireEvent.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(screen.getByText('Showing 2 of 2')).toBeInTheDocument()
    expect(screen.getByText('Bathurst 4hr Solo')).toBeInTheDocument()
    const seasonGroups = screen.getAllByTestId('completed-season-group')
    expect(seasonGroups).toHaveLength(2)
    expect(seasonGroups[0]).toHaveTextContent('2026 Season 4')
    expect(seasonGroups[1]).toHaveTextContent('2026 Season 2')

    // Expand the Solo Race card drawer -> telemetry is shown even for non-qualifying Solo Race!
    const soloCard = screen
      .getAllByTestId('completed-race-card')
      .find((el) => el.getAttribute('data-event-name') === 'Bathurst 4hr Solo')!
    fireEvent.click(within(soloCard).getByRole('button', { name: 'Details' }))
    const drawer = within(soloCard).getByTestId('completed-telemetry-drawer')
    expect(drawer).toHaveTextContent('2,150 SOF')
    expect(drawer).toHaveTextContent('92')
    expect(drawer).toHaveTextContent('6x')
    expect(drawer).toHaveTextContent('1.50x/hr')

    // Toggle Expand all -> Collapse all
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getAllByTestId('completed-telemetry-drawer')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryAllByTestId('completed-telemetry-drawer')).toHaveLength(0)

    // Filter by Source = Spontaneous then Clear Filters -> resets back to Rolling Last 90 Days!
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'spontaneous' } })
    expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }))

    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Select rolling time period')).toHaveValue('3m')
    expect(screen.getByLabelText('Source')).toHaveValue('all')
    expect(screen.getByText('Showing 1 of 1')).toBeInTheDocument()
  })

  it('renders friendly empty states and disables empty filter dropdowns when a driver has no races', () => {
    const data = makeHubData({
      driver: {
        id: 'user-empty',
        displayName: 'E2E No Signups Member',
        initials: 'EN',
        image: null,
        iracingCustomerId: 999902,
        primaryLicense: null,
        licenses: [],
      },
      kpis: {
        hallOfFame: {
          rank: null,
          isTied: false,
          rankLabel: null,
          spotlightBadge: null,
          verifiedRaceCount: 0,
          totalRankedDrivers: 8,
          href: '/hall-of-fame',
        },
        podiums: {
          total: 0,
          gold: 0,
          silver: 0,
          bronze: 0,
          breakdownLabel: '0G·0S·0B',
          doubleAwardCount: 0,
          href: '/trophy-room?timeframe=all&mine=1&type=podium',
        },
        dentistry: {
          total: 0,
          gold: 0,
          silver: 0,
          bronze: 0,
          breakdownLabel: '0G·0S·0B',
          tooltip: DENTISTRY_AWARD_EXPLANATION,
          href: '/trophy-room?timeframe=all&mine=1&type=dentistry',
        },
      },
      upcomingEntries: [],
      completedEntries: [],
    })

    const { rerender } = render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    expect(screen.getByText('Unranked')).toBeInTheDocument()
    expect(
      screen.getByText('No registrations found for E2E No Signups Member.')
    ).toBeInTheDocument()

    rerender(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'completed' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    expect(screen.getByLabelText('Outcome')).toBeDisabled()
    expect(screen.getByLabelText('Car Class')).toBeDisabled()
    expect(screen.getByLabelText('Team')).toBeDisabled()
    expect(
      screen.getByText('No completed races found for E2E No Signups Member.')
    ).toBeInTheDocument()
  })

  it('supports WAI-ARIA keyboard navigation across tabs and overview quick-action buttons', () => {
    const soonRace = makeUpcomingEntry({
      registrationId: 'reg-soon',
      key: 'reg-soon',
      eventName: 'Soon Sebring 12hr',
      startTime: new Date('2026-12-20T14:00:00.000Z'),
    })
    const laterRace = makeUpcomingEntry({
      registrationId: 'reg-later',
      key: 'reg-later',
      eventName: 'Future Daytona 24hr',
      startTime: new Date('2027-01-20T14:00:00.000Z'),
      season: {
        key: '2027-S1',
        label: '2027 Season 1',
        shortLabel: '2027 S1',
        year: 2027,
        quarter: 1,
      },
    })
    const data = makeHubData({
      upcomingEntries: [soonRace, laterRace],
      completedEntries: [makeCompletedEntry()],
    })

    render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    const overviewTab = screen.getByRole('tab', { name: /Upcoming & Recent/i })
    const scheduledTab = screen.getByRole('tab', { name: /Scheduled/i })
    const completedTab = screen.getByRole('tab', { name: /Completed/i })

    // ArrowRight: overview -> scheduled
    fireEvent.keyDown(overviewTab, { key: 'ArrowRight' })
    expect(scheduledTab).toHaveAttribute('aria-selected', 'true')
    expect(mockPush).toHaveBeenLastCalledWith('/drivers/user-alice?tab=scheduled', {
      scroll: false,
    })

    // End: -> completed
    fireEvent.keyDown(scheduledTab, { key: 'End' })
    expect(completedTab).toHaveAttribute('aria-selected', 'true')
    expect(mockPush).toHaveBeenLastCalledWith('/drivers/user-alice?tab=completed', {
      scroll: false,
    })

    // ArrowLeft: completed -> scheduled
    fireEvent.keyDown(completedTab, { key: 'ArrowLeft' })
    expect(scheduledTab).toHaveAttribute('aria-selected', 'true')

    // Home: -> overview
    fireEvent.keyDown(scheduledTab, { key: 'Home' })
    expect(overviewTab).toHaveAttribute('aria-selected', 'true')

    // Overview quick-action button "View all scheduled (2)" switches to Scheduled tab
    fireEvent.click(screen.getByRole('button', { name: /View all scheduled \(2\)/i }))
    expect(scheduledTab).toHaveAttribute('aria-selected', 'true')

    // Back to overview, click "View all completed races" -> switches to Completed tab
    fireEvent.click(overviewTab)
    fireEvent.click(screen.getByRole('button', { name: /View all completed races/i }))
    expect(completedTab).toHaveAttribute('aria-selected', 'true')
  })

  it('distinguishes unlocked editable upcoming controls from locked team-assigned tooltip controls', () => {
    const unlockedEntry = makeUpcomingEntry({
      registrationId: 'reg-unlocked',
      key: 'reg-unlocked',
      eventName: 'Unlocked Sebring',
      teamsAssigned: false,
    })
    const lockedEntry = makeUpcomingEntry({
      registrationId: 'reg-locked',
      key: 'reg-locked',
      eventName: 'Locked Watkins Glen',
      teamsAssigned: true,
      status: 'CONFIRMED',
      statusLabel: 'Confirmed',
      team: { id: 'team-1', name: 'Red Racing', crew: [] },
    })

    render(
      <DriverHubClient
        data={makeHubData({ upcomingEntries: [unlockedEntry, lockedEntry] })}
        initialFilters={makeInitialFilters({ tab: 'scheduled' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    const cards = screen.getAllByTestId('upcoming-race-card')
    const unlockedCard = cards.find(
      (c) => c.getAttribute('data-event-name') === 'Unlocked Sebring'
    )!
    const lockedCard = cards.find(
      (c) => c.getAttribute('data-event-name') === 'Locked Watkins Glen'
    )!

    // Unlocked card exposes editable class/time controls and no lock tooltips
    expect(within(unlockedCard).getByTestId('editable-car-class')).toBeInTheDocument()
    expect(within(unlockedCard).getByTestId('editable-race-time')).toBeInTheDocument()
    expect(within(unlockedCard).getByRole('button', { name: 'Drop registration' })).toHaveAttribute(
      'data-assigned',
      'false'
    )
    expect(
      within(unlockedCard).queryByText('Teams Assigned, contact an admin to change')
    ).not.toBeInTheDocument()

    // Locked card renders read-only chips with aria-describedby pointing to lock tooltips
    expect(within(lockedCard).getByTestId('readonly-car-class')).toBeInTheDocument()
    expect(within(lockedCard).getByTestId('readonly-race-time')).toBeInTheDocument()
    const lockTooltips = within(lockedCard)
      .getAllByRole('tooltip')
      .filter((t) => t.textContent?.includes('Teams Assigned, contact an admin to change'))
    expect(lockTooltips).toHaveLength(2)
    for (const tip of lockTooltips) {
      expect(tip.id).toBeTruthy()
      expect(lockedCard.querySelector(`[aria-describedby="${tip.id}"]`)).not.toBeNull()
    }
  })

  it('supports debounced search, immediate Enter submit, backup toggle, timeframe/secondary selects, zero-match empty state, non-expandable DNS/Pending cards, and clubName white-labeling', () => {
    vi.useFakeTimers()
    try {
      const recentVerified = makeCompletedEntry({
        key: 'rr-2026-s4',
        eventName: 'Petit Le Mans 6hr',
        trackName: 'Road Atlanta',
        carClassName: 'GT3',
        teamDisplayName: 'Red Racing',
        teamFilterValue: 'Red Racing',
        sortTime: new Date('2026-11-15T14:00:00.000Z'),
        season: {
          key: '2026-S4',
          label: '2026 Season 4',
          shortLabel: '2026 S4',
          year: 2026,
          quarter: 4,
        },
        collapsedBackupCount: 1,
        collapsedBackupTimes: [new Date('2026-11-15T20:00:00.000Z')],
      })
      const backupSlot = makeCompletedEntry({
        key: 'reg-backup-1',
        kind: 'registration',
        isBackupSlot: true,
        eventName: 'Petit Le Mans 6hr',
        trackName: 'Road Atlanta',
        carClassName: 'GT3',
        teamDisplayName: 'Unassigned',
        teamFilterValue: null,
        outcome: 'DNS',
        finishTile: { label: 'DNS', tone: 'muted' },
        raceResultId: null,
        subsessionId: null,
        iRacingResultUrl: null,
        lapsComplete: null,
        incidents: null,
        incidentsPerHour: null,
        strengthOfField: null,
        drivers: [],
        podiumTier: null,
        dentistryAward: null,
        trophyRoomHref: null,
        sortTime: new Date('2026-11-15T20:00:00.000Z'),
        season: {
          key: '2026-S4',
          label: '2026 Season 4',
          shortLabel: '2026 S4',
          year: 2026,
          quarter: 4,
        },
      })
      const pendingEntry = makeCompletedEntry({
        key: 'reg-pending-1',
        kind: 'registration',
        eventName: 'Spa 6hr Pending',
        trackName: 'Spa-Francorchamps',
        carClassName: 'GTP',
        teamDisplayName: 'Blue Racing',
        teamFilterValue: 'Blue Racing',
        outcome: 'PENDING_SYNC',
        withinSyncWindow: true,
        finishTile: { label: 'Pending', tone: 'muted' },
        raceResultId: null,
        subsessionId: null,
        iRacingResultUrl: null,
        lapsComplete: null,
        incidents: null,
        incidentsPerHour: null,
        strengthOfField: null,
        drivers: [],
        podiumTier: null,
        dentistryAward: null,
        trophyRoomHref: null,
        sortTime: new Date('2026-12-14T18:00:00.000Z'),
        season: {
          key: '2026-S4',
          label: '2026 Season 4',
          shortLabel: '2026 S4',
          year: 2026,
          quarter: 4,
        },
      })
      const olderNoTeammate = makeCompletedEntry({
        key: 'rr-2025-s2',
        kind: 'result-only',
        entrySource: 'SPONTANEOUS',
        eventName: 'Nurburgring 24hr',
        trackName: 'Nordschleife',
        carClassName: 'GT4',
        teamDisplayName: 'Guest Team',
        teamFilterValue: 'Guest Team',
        outcome: 'NO_SRG_TEAMMATE',
        finishTile: { label: 'P5/20', tone: 'neutral' },
        podiumTier: null,
        dentistryAward: null,
        trophyRoomHref: null,
        sortTime: new Date('2025-05-10T14:00:00.000Z'),
        season: {
          key: '2025-S2',
          label: '2025 Season 2',
          shortLabel: '2025 S2',
          year: 2025,
          quarter: 2,
        },
      })

      render(
        <DriverHubClient
          data={makeHubData({
            completedEntries: [pendingEntry, recentVerified, olderNoTeammate],
            backupSlotEntries: [backupSlot],
            totalCollapsedBackupCount: 1,
          })}
          initialFilters={makeInitialFilters({ tab: 'completed', timeframe: 'all' })}
          appBaseUrl="http://localhost:3000"
          clubName="Apex"
        />
      )

      // White-labeled clubName options and badge
      expect(screen.getByRole('option', { name: 'Verified Apex Team' })).toBeInTheDocument()
      expect(
        screen.getByRole('option', { name: 'Non-Qualifying (Solo / No Apex Teammate)' })
      ).toBeInTheDocument()
      expect(screen.getByText('No Apex Teammate')).toBeInTheDocument()

      // Pending Sync card has no Details button
      const pendingCard = screen
        .getAllByTestId('completed-race-card')
        .find((c) => c.getAttribute('data-event-name') === 'Spa 6hr Pending')!
      expect(within(pendingCard).queryByRole('button', { name: 'Details' })).not.toBeInTheDocument()

      // Backup collapse toggle shows backup DNS card (also non-expandable) and updates URL
      const backupBtn = screen.getByRole('button', { name: /1 backup timeslot collapsed/i })
      fireEvent.click(backupBtn)
      expect(mockReplace).toHaveBeenLastCalledWith(
        expect.stringContaining('backups=show'),
        expect.objectContaining({ scroll: false })
      )
      expect(screen.getByRole('button', { name: /Showing backup timeslots/i })).toBeInTheDocument()
      const dnsCards = screen
        .getAllByTestId('completed-race-card')
        .filter((c) => within(c).queryByText('DNS') !== null)
      expect(dnsCards).toHaveLength(1)
      expect(within(dnsCards[0]).queryByRole('button', { name: 'Details' })).not.toBeInTheDocument()

      // Toggle backups back off
      fireEvent.click(screen.getByRole('button', { name: /Showing backup timeslots/i }))
      expect(
        screen.getByRole('button', { name: /1 backup timeslot collapsed/i })
      ).toBeInTheDocument()

      // Year selector
      fireEvent.click(screen.getByRole('button', { name: 'Year' }))
      const yearSelect = screen.getByLabelText('Select calendar year')
      fireEvent.change(yearSelect, { target: { value: '2025' } })
      expect(screen.getByText('Nurburgring 24hr')).toBeInTheDocument()
      expect(screen.queryByText('Petit Le Mans 6hr')).not.toBeInTheDocument()

      // iRacing Season selector
      fireEvent.click(screen.getByRole('button', { name: 'iRacing Season' }))
      const seasonSelect = screen.getByLabelText('Select iRacing season')
      fireEvent.change(seasonSelect, { target: { value: '2026-S4' } })
      expect(screen.getByText('Petit Le Mans 6hr')).toBeInTheDocument()
      expect(screen.queryByText('Nurburgring 24hr')).not.toBeInTheDocument()

      // Rolling selector (switch to Last 2 Years)
      fireEvent.click(screen.getByRole('button', { name: 'Rolling' }))
      fireEvent.change(screen.getByLabelText('Select rolling time period'), {
        target: { value: '2y' },
      })
      expect(screen.getByText('Nurburgring 24hr')).toBeInTheDocument()
      expect(screen.getByText('Petit Le Mans 6hr')).toBeInTheDocument()

      // Outcome, Car Class, and Team selects
      fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'verified' } })
      expect(screen.getByText('Showing 1 of 3')).toBeInTheDocument()

      fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'all' } })
      fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: 'GTP' } })
      expect(screen.getByText('Spa 6hr Pending')).toBeInTheDocument()
      expect(screen.queryByText('Petit Le Mans 6hr')).not.toBeInTheDocument()

      fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: '' } })
      fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'Red Racing' } })
      expect(screen.getByText('Petit Le Mans 6hr')).toBeInTheDocument()
      expect(screen.queryByText('Spa 6hr Pending')).not.toBeInTheDocument()

      // Debounced search -> zero-match empty state + Clear Filters
      const searchInput = screen.getByLabelText('Search')
      mockReplace.mockClear()
      fireEvent.change(searchInput, { target: { value: 'nonexistent-circuit' } })
      expect(mockReplace).not.toHaveBeenCalled()
      expect(screen.getByText('No completed races match the current filters.')).toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(mockReplace).toHaveBeenCalledWith(
        expect.stringContaining('q=nonexistent-circuit'),
        expect.objectContaining({ scroll: false })
      )

      // Immediate Enter submit bypasses debounce
      mockReplace.mockClear()
      fireEvent.change(searchInput, { target: { value: 'petit' } })
      fireEvent.keyDown(searchInput, { key: 'Enter' })
      expect(mockReplace).toHaveBeenCalledTimes(1)
      expect(mockReplace).toHaveBeenLastCalledWith(
        expect.stringContaining('q=petit'),
        expect.objectContaining({ scroll: false })
      )

      // Clear Filters resets everything back to Rolling Last 90 Days
      fireEvent.change(searchInput, { target: { value: 'zero-match-query' } })
      const emptyClearBtns = screen.getAllByRole('button', { name: 'Clear Filters' })
      fireEvent.click(emptyClearBtns[emptyClearBtns.length - 1])
      expect(screen.getByLabelText('Search')).toHaveValue('')
      expect(screen.getByLabelText('Select rolling time period')).toHaveValue('3m')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not trigger a false external navigation reset when switching from Rolling 1y to All-Time and receiving canonical initialFilters', () => {
    const recentRace = makeCompletedEntry({
      key: 'rr-recent',
      eventName: 'Petit Le Mans 6hr',
      sortTime: new Date('2026-11-15T14:00:00.000Z'),
    })
    const oldRace = makeCompletedEntry({
      key: 'rr-old',
      eventName: 'Bathurst 2024',
      sortTime: new Date('2024-03-10T14:00:00.000Z'),
      season: {
        key: '2024-S2',
        label: '2024 Season 2',
        shortLabel: '2024 S2',
        year: 2024,
        quarter: 2,
      },
    })
    const data = makeHubData({ completedEntries: [recentRace, oldRace] })

    const { rerender } = render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({
          tab: 'completed',
          timeframe: 'rolling',
          rolling: '1y',
        })}
        appBaseUrl="http://localhost:3000"
      />
    )

    // Switch Rolling (1y) -> All-Time
    fireEvent.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/drivers/user-alice?tab=completed&timeframe=all',
      {
        scroll: false,
      }
    )

    // User immediately types a search before Next.js delivers the canonical All-Time props
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'Bathurst' } })

    // Next.js delivers the canonicalized URL props (timeframe='all', rolling='3m')
    rerender(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({
          tab: 'completed',
          timeframe: 'all',
          rolling: '3m',
        })}
        appBaseUrl="http://localhost:3000"
      />
    )

    // Pending dispatch matched canonical href -> local searchInput is preserved, not wiped!
    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Search')).toHaveValue('Bathurst')
    expect(screen.getByText('Bathurst 2024')).toBeInTheDocument()
  })

  it('shows active Pinned Events strip above Upcoming Schedule on own Upcoming & Recent tab, switches 2-col grid to 1-card banner on dismissal, and omits strip when all dismissed', () => {
    const sebringPin = makePinnedEvent({
      eventId: 'evt-sebring',
      eventHref: '/events?eventId=evt-sebring',
      eventName: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      countdownLabel: 'In 5d 2h',
      driverCount: 6,
      driverCountLabel: '6 drivers',
      pinNote: 'Practice server opens Wednesday',
      isSignedUp: true,
    })
    const monzaPin = makePinnedEvent({
      eventId: 'evt-monza',
      eventHref: '/events?eventId=evt-monza',
      eventName: 'Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: null,
      countdownLabel: 'In 12d 1h',
      driverCount: 3,
      driverCountLabel: '3 drivers',
      ruleset: null,
      pinNote: 'Need 2 more GT3 drivers',
      isSignedUp: false,
    })

    const data = makeHubData({
      isOwnProfile: true,
      canEdit: true,
      pinnedEvents: [sebringPin, monzaPin],
      upcomingEntries: [makeUpcomingEntry()],
    })

    render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    const pinnedRegion = screen.getByRole('region', { name: 'Pinned Events' })
    const upcomingRegion = screen.getByRole('region', { name: 'Upcoming schedule' })

    // Pinned Events sits directly above Upcoming Schedule inside Upcoming & Recent
    expect(
      pinnedRegion.compareDocumentPosition(upcomingRegion) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // Zero nested interactive elements
    expect(pinnedRegion.querySelector('a button, button a')).toBeNull()

    // 2 active pins -> 2-column grid layout
    const list = within(pinnedRegion).getByRole('list')
    expect(list).toHaveAttribute('data-layout', 'grid')

    const items = within(pinnedRegion).getAllByRole('listitem')
    expect(items).toHaveLength(2)

    expect(items[0]).toHaveTextContent('Pinned')
    expect(items[0]).toHaveTextContent('Sebring 12hr')
    expect(items[0]).toHaveTextContent('IMSA')
    expect(items[0]).toHaveTextContent('Signed up')
    expect(items[0]).toHaveTextContent('6 drivers')
    expect(items[0]).toHaveTextContent('Practice server opens Wednesday')
    expect(within(items[0]).getByRole('link', { name: /Event Details/i })).toHaveAttribute(
      'href',
      '/events?eventId=evt-sebring'
    )

    expect(items[1]).toHaveTextContent('Monza 24hr Special')
    expect(items[1]).not.toHaveTextContent('Signed up')
    expect(items[1]).toHaveTextContent('Need 2 more GT3 drivers')
    expect(within(items[1]).getByRole('link', { name: /Event Details/i })).toHaveAttribute(
      'href',
      '/events?eventId=evt-monza'
    )

    // Dismiss first pinned event -> persists to shared localStorage and transitions to 1-card full-width banner
    fireEvent.click(within(items[0]).getByRole('button', { name: /Dismiss Sebring 12hr/i }))

    expect(
      JSON.parse(window.localStorage.getItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY) || '[]')
    ).toEqual(['evt-sebring'])
    expect(within(pinnedRegion).getByRole('list')).toHaveAttribute('data-layout', 'banner')
    expect(within(pinnedRegion).getAllByRole('listitem')).toHaveLength(1)
    expect(pinnedRegion).not.toHaveTextContent('Sebring 12hr')
    expect(pinnedRegion).toHaveTextContent('Monza 24hr Special')
    expect(upcomingRegion).toHaveTextContent('Sebring 12hr')

    // Dismiss remaining pinned event -> omits Pinned Events strip cleanly with no "Show dismissed" UI
    fireEvent.click(
      within(pinnedRegion).getByRole('button', { name: /Dismiss Monza 24hr Special/i })
    )

    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Show dismissed/i)).not.toBeInTheDocument()
  })

  it('respects pinned events already dismissed on Pit Wall or Events via shared localStorage', () => {
    window.localStorage.setItem(
      PINNED_EVENTS_DISMISSED_STORAGE_KEY,
      JSON.stringify(['evt-sebring'])
    )
    resetDismissedPinnedEventsCacheForTests()

    const data = makeHubData({
      isOwnProfile: true,
      pinnedEvents: [
        makePinnedEvent({ eventId: 'evt-sebring', eventName: 'Sebring 12hr' }),
        makePinnedEvent({ eventId: 'evt-monza', eventName: 'Monza 24hr Special' }),
      ],
    })

    render(
      <DriverHubClient
        data={data}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    const pinnedRegion = screen.getByRole('region', { name: 'Pinned Events' })
    expect(within(pinnedRegion).getByRole('list')).toHaveAttribute('data-layout', 'banner')
    expect(pinnedRegion).not.toHaveTextContent('Sebring 12hr')
    expect(pinnedRegion).toHaveTextContent('Monza 24hr Special')
  })

  it('hides Pinned Events on Scheduled and Completed tabs and omits strip completely on teammate Driver Hubs', () => {
    const pinned = [makePinnedEvent()]

    const { rerender } = render(
      <DriverHubClient
        data={makeHubData({ isOwnProfile: true, canEdit: true, pinnedEvents: pinned })}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )

    // Visible on own Upcoming & Recent tab
    expect(screen.getByRole('region', { name: 'Pinned Events' })).toBeInTheDocument()

    // Switch to Scheduled tab -> hidden
    fireEvent.click(screen.getByRole('tab', { name: /Scheduled/i }))
    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()

    // Switch to Completed tab -> hidden
    fireEvent.click(screen.getByRole('tab', { name: /Completed/i }))
    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()

    // Back to Upcoming & Recent -> visible again
    fireEvent.click(screen.getByRole('tab', { name: /Upcoming & Recent/i }))
    expect(screen.getByRole('region', { name: 'Pinned Events' })).toBeInTheDocument()

    // Read-only teammate Driver Hub -> omitted even if pinnedEvents is non-empty
    rerender(
      <DriverHubClient
        data={makeHubData({ isOwnProfile: false, canEdit: false, pinnedEvents: pinned })}
        initialFilters={makeInitialFilters({ tab: 'overview' })}
        appBaseUrl="http://localhost:3000"
      />
    )
    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()
  })
})
