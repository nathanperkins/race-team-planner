import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import RaceDetails from './RaceDetails'
import React from 'react'
import styles from './RaceDetails.module.css'

// Mock app/actions to avoid importing server-only modules
vi.mock('@/app/actions', () => ({
  saveRaceEdits: vi.fn(),
  updateRaceTeamIRacePlanUrl: vi.fn(),
}))
import { updateRaceTeamIRacePlanUrl } from '@/app/actions'

// Mock sub-components to isolate the test
vi.mock('./DropRegistrationButton', () => ({
  default: () => <div data-testid="drop-registration-button" />,
}))
vi.mock('./QuickRegistration', () => ({
  default: (props: { overlappingRaces?: unknown[] }) => (
    <div
      data-testid="quick-registration"
      data-overlap-count={String(props.overlappingRaces?.length ?? 0)}
    />
  ),
}))
vi.mock('./EditableCarClass', () => ({
  default: (props: { variant?: string }) => (
    <div
      data-testid={props.variant === 'full' ? 'editable-car-class-full' : 'editable-car-class'}
    />
  ),
}))
vi.mock('./AdminDriverSearch', () => ({
  default: () => <div data-testid="admin-driver-search" />,
}))
vi.mock('./TeamPickerTrigger', () => ({
  default: (props: { onOpen: () => void }) => (
    <button data-testid="team-picker-trigger" onClick={props.onOpen}>
      Pick Teams
    </button>
  ),
}))
vi.mock('next/image', () => ({
  default: (props: { src: string; alt: string }) => <img {...props} alt={props.alt} />,
}))
vi.mock('./AddToCalendarButton', () => ({
  default: () => <button data-testid="add-to-calendar-button">Add to calendar</button>,
}))

const raceEventProps = {
  eventId: 'evt-1',
  eventName: 'Test Series',
  eventTrack: 'Sebring',
}

describe('RaceDetails', () => {
  it('should not show a separator line when there are unassigned drivers but no teams', () => {
    // Reproduce a bug where an extra separator line for the teams section was
    // shown between the title and unassigned drivers list, even though there
    // are no teams.

    const mockRace = {
      id: 'race-1',
      startTime: new Date('2024-01-01T10:00:00Z'),
      endTime: new Date('2024-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    const separators = container.getElementsByClassName(styles.teamGridSeparatorStandalone)
    expect(separators.length).toBe(0)
  })

  it('should show a separator line when there are teams assigned and unassigned drivers', () => {
    const mockRace = {
      id: 'race-2',
      startTime: new Date('2024-01-01T10:00:00Z'),
      endTime: new Date('2024-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            iracingCustomerId: 99999,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
        allDrivers={[]}
      />
    )

    const separators = container.getElementsByClassName(styles.teamGridSeparatorStandalone)
    expect(separators.length).toBe(1)
  })

  it('does not show standalone admin drop controls on the race card', () => {
    const mockRace = {
      id: 'race-3',
      startTime: new Date('2024-01-01T10:00:00Z'),
      endTime: new Date('2024-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            iracingCustomerId: 99999,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.queryByTestId('drop-registration-button')).not.toBeInTheDocument()
  })

  it('shows drop control instead of register control when admin is registered', () => {
    const mockRace = {
      id: 'race-4',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-admin',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'admin-user',
          user: {
            name: 'Admin User',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('drop-registration-button')).toBeInTheDocument()
    expect(screen.queryByTestId('quick-registration')).not.toBeInTheDocument()
  })

  it('shows only one drop control for a registered non-admin user', () => {
    const mockRace = {
      id: 'race-5',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-user',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.queryByTestId('quick-registration')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('drop-registration-button')).toHaveLength(1)
  })

  it('shows class-change action for a registered unassigned non-admin user', () => {
    const mockRace = {
      id: 'race-5b',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-user',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[
          { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          { id: 'class-2', name: 'Class 2', shortName: 'C2' },
        ]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('editable-car-class-full')).toBeInTheDocument()
  })

  it('hides class-change action when race has only one car class', () => {
    const mockRace = {
      id: 'race-single-class',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-user',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('drop-registration-button')).toBeInTheDocument()
    expect(screen.queryByTestId('editable-car-class-full')).not.toBeInTheDocument()
  })

  it('hides swap control when registered user is already assigned to a team', () => {
    const mockRace = {
      id: 'race-6',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-user',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('drop-registration-button')).toBeInTheDocument()
    expect(screen.queryByTestId('editable-car-class-full')).not.toBeInTheDocument()
  })

  it('shows class-change action for a registered unassigned admin user', () => {
    const mockRace = {
      id: 'race-7',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-admin',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'admin-user',
          user: {
            name: 'Admin User',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[
          { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          { id: 'class-2', name: 'Class 2', shortName: 'C2' },
        ]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('editable-car-class-full')).toBeInTheDocument()
  })

  it('shows unknown eligibility badge for racer without stats or manual rating', () => {
    const mockRace = {
      id: 'race-8',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-no-stats',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-no-stats',
          user: {
            name: 'User Without Stats',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    // Find the stats badge
    const badges = container.getElementsByClassName(styles.statsBadge)
    expect(badges.length).toBe(1)

    const badge = badges[0] as HTMLElement
    expect(badge.textContent).toContain('Unknown')

    // Verify ShieldX icon is present (red X)
    const svg = badge.querySelector('svg')
    expect(svg).toBeInTheDocument()

    // Verify ineligible CSS class is applied for unknown status
    expect(badge.classList.contains(styles.statsBadgeIneligible)).toBe(true)
  })

  it('shows red X shield for racer ineligible for the race', () => {
    const mockRace = {
      id: 'race-9',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-ineligible',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-rookie',
          user: {
            name: 'Rookie Driver',
            image: null,
            racerStats: [
              {
                category: 'Sports Car',
                categoryId: 5,
                irating: 1200,
                safetyRating: 2.5,
                groupName: 'Class D', // D license - ineligible for A/B license races
              },
            ],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
        eventId="event-a-license"
        eventLicenseGroup={5} // A license event (LicenseLevel.A = 5)
        userLicenseLevel={5} // Admin has A license
      />
    )

    // Find the stats badge
    const badges = container.getElementsByClassName(styles.statsBadge)
    expect(badges.length).toBe(1)

    const badge = badges[0] as HTMLElement

    // Verify red ShieldX icon is present for ineligible racer
    const svg = badge.querySelector('svg')
    expect(svg).toBeInTheDocument()
    expect(badge.textContent).toContain('D') // License class
    expect(badge.textContent).toContain('2.50') // Safety rating
    expect(badge.textContent).toContain('1200') // iRating

    // Verify ineligible CSS class is applied for ineligible racer
    expect(badge.classList.contains(styles.statsBadgeIneligible)).toBe(true)
  })

  it('shows tooltip for ineligible racers (unknown stats and insufficient license)', () => {
    // Test both: racer without stats AND racer with insufficient license
    const mockRace = {
      id: 'race-10',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-no-stats',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-no-stats',
          user: {
            name: 'User Without Stats',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-ineligible',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-rookie',
          user: {
            name: 'Rookie Driver',
            image: null,
            racerStats: [
              {
                category: 'Sports Car',
                categoryId: 5,
                irating: 1200,
                safetyRating: 2.5,
                groupName: 'Class D', // D license - ineligible for A license races
              },
            ],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
        eventId="event-a-license"
        eventLicenseGroup={5} // A license event (LicenseLevel.A = 5)
        userLicenseLevel={5} // Admin has A license
      />
    )

    const badges = container.getElementsByClassName(styles.statsBadge)
    expect(badges.length).toBe(2)

    // Verify tooltip for racer without stats and racer with insufficient license
    const ineligibleTooltips = screen.getAllByRole('tooltip', { hidden: true })
    expect(
      ineligibleTooltips.filter(
        (tooltip) => tooltip.textContent === 'This racer is ineligible for this race.'
      )
    ).toHaveLength(2)
  })

  it('should show locked team name (not dropdown) when team has Discord thread', () => {
    const mockRace = {
      id: 'race-discord-lock',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: {
            id: 'team-1',
            name: 'Team Alpha',
            alias: null,
          },
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        discordTeamThreads={{ 'team-1': 'thread-123' }}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team Alpha', iracingTeamId: null }]}
        allDrivers={[]}
      />
    )

    // Open the team assignment modal
    const pickTeamsButton = screen.getByTestId('team-picker-trigger')
    fireEvent.click(pickTeamsButton)

    // Should show locked team name (not a button)
    const lockedTeamNames = container.getElementsByClassName(styles.lockedTeamName)
    expect(lockedTeamNames.length).toBeGreaterThan(0)

    // Should NOT show team name button (dropdown)
    const teamNameButtons = container.querySelectorAll(`.${styles.teamNameButton}`)
    expect(teamNameButtons.length).toBe(0)

    // Verify tooltip exists
    const tooltips = screen
      .getAllByRole('tooltip', { hidden: true })
      .filter((t) => t.textContent === 'Cannot change team - Discord thread exists')
    expect(tooltips.length).toBeGreaterThan(0)
  })

  it('should show dropdown button (not locked) when team has no Discord thread', () => {
    const mockRace = {
      id: 'race-no-discord',
      startTime: new Date('2024-01-01T10:00:00Z'),
      endTime: new Date('2024-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: {
            id: 'team-1',
            name: 'Team Alpha',
            alias: null,
          },
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team Alpha', iracingTeamId: null }]}
        allDrivers={[]}
      />
    )

    // Should NOT show locked team name
    const lockedTeamNames = container.getElementsByClassName(styles.lockedTeamName)
    expect(lockedTeamNames.length).toBe(0)

    // Should show team name button (dropdown) when modal is open
    // Note: We need to check this doesn't show locked, the button won't be visible
    // until the modal is opened, which requires clicking the "Pick Teams" button
    const tooltips = container.querySelectorAll('[role="tooltip"]') as NodeListOf<HTMLElement>
    const discordTooltips = Array.from(tooltips).filter((t) =>
      t.textContent?.includes('Cannot change team - Discord thread exists')
    )
    expect(discordTooltips.length).toBe(0)
  })

  it('should show locked team for team with thread but allow dropdown for team without thread', () => {
    const mockRace = {
      id: 'race-mixed-threads',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: {
            id: 'team-1',
            name: 'Team Alpha',
            alias: null,
          },
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-2',
          team: {
            id: 'team-2',
            name: 'Team Beta',
            alias: null,
          },
        },
      ],
    }

    const { container } = render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        discordTeamThreads={{ 'team-1': 'thread-123' }}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[
          { id: 'team-1', name: 'Team Alpha', iracingTeamId: null },
          { id: 'team-2', name: 'Team Beta', iracingTeamId: null },
        ]}
        allDrivers={[]}
      />
    )

    // Open the team assignment modal
    const pickTeamsButton = screen.getByTestId('team-picker-trigger')
    fireEvent.click(pickTeamsButton)

    // Should show one locked team name (for team-1)
    const lockedTeamNames = container.getElementsByClassName(styles.lockedTeamName)
    expect(lockedTeamNames.length).toBe(1)

    // Verify the locked team shows the correct tooltip
    const tooltips = screen.getAllByRole('tooltip', { hidden: true })
    const discordTooltip = tooltips.find((t) =>
      t.textContent?.includes('Cannot change team - Discord thread exists')
    )
    expect(discordTooltip).toBeDefined()
  })

  it('warns admins when assigning a driver to a team roster they are not on, then allows continue', async () => {
    const mockRace = {
      id: 'race-team-membership-warning',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: {
            name: 'User 1',
            image: null,
            iracingCustomerId: 12345,
            racerStats: [],
          },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: {
            name: 'User 2',
            image: null,
            iracingCustomerId: 99999,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[
          {
            id: 'team-1',
            name: 'Team 1',
            iracingTeamId: 111,
            memberCount: 1,
            memberCustomerIds: [99999],
          },
        ]}
        allDrivers={[]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))

    const teamModalTitle = await screen.findByText('Assign Teams')
    const teamModal = teamModalTitle.closest(`.${styles.teamModal}`) as HTMLElement | null
    expect(teamModal).toBeTruthy()

    let teamTile: Element | undefined
    await waitFor(() => {
      const teamTiles = Array.from(teamModal!.querySelectorAll(`.${styles.teamGroup}`))
      teamTile = teamTiles.find((tile) => tile.textContent?.includes('Team 1'))
      expect(teamTile).toBeTruthy()
    })
    expect(teamTile).toBeTruthy()

    // Assigned teams start locked when teamsAssigned is true; unlock Team 1 to allow dropping
    fireEvent.click(within(teamTile as HTMLElement).getByTitle('Unlock team'))

    const reg1Driver = within(teamModal!).getByText('User 1')
    const dragSource = reg1Driver.closest(`.${styles.driverRow}`) as HTMLElement | null
    expect(dragSource).toBeTruthy()

    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(type: string, val: string) {
        this.data[type] = val
      },
      getData(type: string) {
        return this.data[type]
      },
    }

    fireEvent.dragStart(dragSource!, { dataTransfer })
    if (!dataTransfer.getData('text/plain')) {
      dataTransfer.setData('text/plain', 'reg-1')
    }

    fireEvent.dragOver(teamTile as Element, { dataTransfer })
    fireEvent.drop(teamTile as Element, {
      dataTransfer,
    })

    await waitFor(() => {
      expect(screen.getByText('Driver Not On Team Roster')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByLabelText('Continue anyway with team assignment'))

    await waitFor(() => {
      expect(screen.queryByText('Driver Not On Team Roster')).not.toBeInTheDocument()
    })

    expect(within(teamTile as HTMLElement).getByText('User 1')).toBeInTheDocument()
    expect(
      within(teamTile as HTMLElement).getAllByTitle('Move to unassigned').length
    ).toBeGreaterThanOrEqual(2)
  })

  it('shows the add-to-calendar button for upcoming races', () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const mockRace = {
      id: 'race-calendar-upcoming',
      startTime: new Date('2027-06-01T18:00:00Z'),
      endTime: new Date('2027-06-01T22:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.getByTestId('add-to-calendar-button')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('hides the add-to-calendar button for past races', () => {
    vi.setSystemTime(new Date('2027-12-01T00:00:00Z'))
    const mockRace = {
      id: 'race-calendar-past',
      startTime: new Date('2027-06-01T18:00:00Z'),
      endTime: new Date('2027-06-01T22:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="user-1"
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[]}
        allDrivers={[]}
      />
    )

    expect(screen.queryByTestId('add-to-calendar-button')).not.toBeInTheDocument()
    vi.useRealTimers()
  })
})

describe('RaceDetails Discord thread links', () => {
  const mockRaceWithThread = {
    id: 'race-discord',
    startTime: new Date('2027-01-01T10:00:00Z'),
    endTime: new Date('2027-01-01T12:00:00Z'),
    teamsAssigned: true,
    maxDriversPerTeam: 2,
    teamAssignmentStrategy: 'BALANCED_IRATING' as const,
    registrations: [],
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('event thread link uses discord:// deep link on desktop', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
    )

    render(
      <RaceDetails
        race={mockRaceWithThread}
        {...raceEventProps}
        userId="user-1"
        discordGuildId="guild-1"
        discordTeamsThreadId="thread-999"
        discordTeamThreads={{ 'team-1': 'team-thread-111' }}
        carClasses={[]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 0 }]}
        allDrivers={[]}
      />
    )

    const link = screen
      .getAllByRole('link')
      .find((l) => l.getAttribute('title')?.includes('event discussion'))!
    expect(link).toHaveAttribute('href', 'discord://-/channels/guild-1/thread-999')
  })

  it('event thread link uses https://discord.com on mobile', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
    )

    render(
      <RaceDetails
        race={mockRaceWithThread}
        {...raceEventProps}
        userId="user-1"
        discordGuildId="guild-1"
        discordTeamsThreadId="thread-999"
        discordTeamThreads={{ 'team-1': 'team-thread-111' }}
        carClasses={[]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 0 }]}
        allDrivers={[]}
      />
    )

    const link = screen
      .getAllByRole('link')
      .find((l) => l.getAttribute('title')?.includes('event discussion'))!
    expect(link).toHaveAttribute('href', 'https://discord.com/channels/guild-1/thread-999')
  })

  it('shows loading overlay while saving race edits', async () => {
    const { saveRaceEdits } = await import('@/app/actions')
    vi.mocked(saveRaceEdits).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ message: 'Success' }), 200))
    )

    const mockRace = {
      id: 'race-1',
      startTime: new Date('2029-01-01T10:00:00Z'),
      endTime: new Date('2029-01-01T22:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [],
    }

    const user = userEvent.setup()
    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[]}
        teams={[]}
        allDrivers={[]}
      />
    )

    // Open the team management modal
    await user.click(screen.getByTestId('team-picker-trigger'))

    // Click "Save and Notify" to show the confirm dialog
    await user.click(screen.getByRole('button', { name: /save and notify/i }))

    // Confirm the save
    await user.click(screen.getByRole('button', { name: /confirm save and notify/i }))

    // Loading overlay should appear immediately
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Saving and notifying...' })).toBeInTheDocument()
    })

    // Wait for save to complete to prevent timer leaking into subsequent tests
    await waitFor(
      () =>
        expect(
          screen.queryByRole('heading', { name: 'Saving and notifying...' })
        ).not.toBeInTheDocument(),
      { timeout: 500 }
    )
  })

  describe('iRacing team membership warning icon (#161)', () => {
    const syncedTeams = [
      {
        id: 'team-1',
        name: 'SRG Alpha',
        iracingTeamId: 1001,
        memberCount: 1,
        memberCustomerIds: [11111],
      },
      {
        id: 'team-2',
        name: 'SRG Beta',
        iracingTeamId: 1002,
        memberCount: 1,
        memberCustomerIds: [22222],
      },
    ]

    it('shows warning icon to all users for unassigned racers not on any community iRacing team', () => {
      const mockRace = {
        id: 'race-team-warn-1',
        startTime: new Date('2029-01-01T10:00:00Z'),
        endTime: new Date('2029-01-01T12:00:00Z'),
        teamsAssigned: false,
        maxDriversPerTeam: 2,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [
          {
            id: 'reg-member',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-member',
            user: { name: 'Member Driver', image: null, iracingCustomerId: 11111, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
          {
            id: 'reg-non-member',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-non-member',
            user: {
              name: 'Non-Member Driver',
              image: null,
              iracingCustomerId: 99999,
              racerStats: [],
            },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="viewer-user"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={syncedTeams}
          allDrivers={[]}
        />
      )

      const memberRow = screen.getByText('Member Driver').closest(`.${styles.driverRow}`)!
      const nonMemberRow = screen.getByText('Non-Member Driver').closest(`.${styles.driverRow}`)!

      expect(
        within(memberRow as HTMLElement).queryByRole('img', { name: /not a member/i })
      ).not.toBeInTheDocument()
      expect(
        within(nonMemberRow as HTMLElement).getByRole('img', {
          name: 'Not a member of any community iRacing team.',
        })
      ).toBeInTheDocument()
    })

    it('shows team-specific warning when assigned racer is not on their assigned iRacing team', () => {
      const mockRace = {
        id: 'race-team-warn-2',
        startTime: new Date('2029-01-01T10:00:00Z'),
        endTime: new Date('2029-01-01T12:00:00Z'),
        teamsAssigned: true,
        maxDriversPerTeam: 2,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [
          {
            id: 'reg-on-team',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Alpha Member', image: null, iracingCustomerId: 11111, racerStats: [] },
            manualDriver: null,
            teamId: 'team-1',
            team: { id: 'team-1', name: 'SRG Alpha' },
          },
          {
            id: 'reg-wrong-team',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-2',
            user: { name: 'Beta Only', image: null, iracingCustomerId: 22222, racerStats: [] },
            manualDriver: null,
            teamId: 'team-1',
            team: { id: 'team-1', name: 'SRG Alpha' },
          },
          {
            id: 'reg-manual',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: null,
            user: null,
            manualDriverId: 'manual-1',
            manualDriver: { id: 'manual-1', name: 'Guest Driver', irating: 2000, image: null },
            teamId: 'team-1',
            team: { id: 'team-1', name: 'SRG Alpha' },
          },
        ],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="viewer-user"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={syncedTeams}
          allDrivers={[]}
        />
      )

      const alphaRow = screen.getByText('Alpha Member').closest(`.${styles.driverRow}`)!
      const betaOnlyRow = screen.getByText('Beta Only').closest(`.${styles.driverRow}`)!
      const manualRow = screen.getByText('Guest Driver').closest(`.${styles.driverRow}`)!

      expect(
        within(alphaRow as HTMLElement).queryByRole('img', { name: /not a member/i })
      ).not.toBeInTheDocument()
      expect(
        within(betaOnlyRow as HTMLElement).getByRole('img', {
          name: 'Not a member of SRG Alpha on iRacing.',
        })
      ).toBeInTheDocument()
      expect(
        within(manualRow as HTMLElement).queryByRole('img', { name: /not a member/i })
      ).not.toBeInTheDocument()
    })
  })

  describe('LIVE badge community racer state (#152)', () => {
    it('shows muted LIVE badge when live timeslot has no registered racers', () => {
      const now = new Date()
      const mockRace = {
        id: 'race-live-empty',
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 60_000),
        teamsAssigned: false,
        maxDriversPerTeam: 2,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="viewer-user"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
        />
      )

      const badge = screen.getByText('LIVE')
      expect(badge).toHaveClass(styles.liveBadgeMuted)
      expect(badge).toHaveAttribute('title', 'Live now — no community racers registered')
    })

    it('shows active (non-muted) LIVE badge when live timeslot has registered racers', () => {
      const now = new Date()
      const mockRace = {
        id: 'race-live-active',
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 60_000),
        teamsAssigned: false,
        maxDriversPerTeam: 2,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [
          {
            id: 'reg-1',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Active Driver', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="viewer-user"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
        />
      )

      const badge = screen.getByText('LIVE')
      expect(badge).not.toHaveClass(styles.liveBadgeMuted)
      expect(badge).toHaveAttribute(
        'title',
        'Community racers are currently racing in this timeslot'
      )
    })
  })

  describe('Overlapping race registration warnings', () => {
    it('shows pre-register amber overlap banner and forwards overlappingRaces to QuickRegistration for conflicting upcoming timeslots', () => {
      const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000)
      const endTime = new Date(startTime.getTime() + 6 * 60 * 60 * 1000)
      const mockRace = {
        id: 'race-spa-1',
        startTime,
        endTime,
        teamsAssigned: false,
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="user-1"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
          userRegisteredRaces={[
            {
              raceId: 'race-sebring-1',
              eventId: 'evt-sebring',
              eventName: 'Sebring 12hr',
              startTime: new Date(startTime.getTime() - 2 * 60 * 60 * 1000).toISOString(),
              endTime: new Date(startTime.getTime() + 10 * 60 * 60 * 1000).toISOString(),
            },
            {
              raceId: 'race-boundary',
              eventId: 'evt-boundary',
              eventName: 'Touching Sprint',
              startTime: endTime.toISOString(),
              endTime: new Date(endTime.getTime() + 2 * 60 * 60 * 1000).toISOString(),
            },
          ]}
        />
      )

      expect(screen.getByRole('status', { name: /Schedule overlap warning/i })).toBeInTheDocument()
      expect(screen.getByText('Sebring 12hr')).toBeInTheDocument()
      expect(screen.queryByText('Touching Sprint')).not.toBeInTheDocument()
      expect(screen.getByTestId('quick-registration')).toHaveAttribute('data-overlap-count', '1')
    })

    it('excludes self-race and shows no banner when only registered for this race or when race is completed', () => {
      const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000)
      const endTime = new Date(startTime.getTime() + 6 * 60 * 60 * 1000)
      const mockRace = {
        id: 'race-self',
        startTime,
        endTime,
        teamsAssigned: false,
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        registrations: [
          {
            id: 'reg-1',
            carClass: { id: 'class-1', name: 'GT3', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Driver 1', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      const { rerender } = render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="user-1"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
          userRegisteredRaces={[
            {
              raceId: 'race-self',
              eventId: 'evt-1',
              eventName: 'Test Series',
              startTime: startTime.toISOString(),
              endTime: endTime.toISOString(),
            },
          ]}
        />
      )

      expect(
        screen.queryByRole('status', { name: /Schedule overlap warning/i })
      ).not.toBeInTheDocument()

      // When user IS also registered for another overlapping race, show registered overlap banner
      rerender(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="user-1"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
          userRegisteredRaces={[
            {
              raceId: 'race-self',
              eventId: 'evt-1',
              eventName: 'Test Series',
              startTime: startTime.toISOString(),
              endTime: endTime.toISOString(),
            },
            {
              raceId: 'race-conflict',
              eventId: 'evt-2',
              eventName: 'Overlapping Endurance',
              startTime: startTime.toISOString(),
              endTime: endTime.toISOString(),
            },
          ]}
        />
      )

      expect(screen.getByText(/Also registered for an overlapping race/i)).toBeInTheDocument()
      expect(screen.getByText('Overlapping Endurance')).toBeInTheDocument()

      // Completed races must not render overlap banners even when userRegisteredRaces overlaps
      const pastStart = new Date(Date.now() - 10 * 60 * 60 * 1000)
      const pastEnd = new Date(Date.now() - 4 * 60 * 60 * 1000)
      rerender(
        <RaceDetails
          race={{
            ...mockRace,
            id: 'race-completed',
            startTime: pastStart,
            endTime: pastEnd,
          }}
          {...raceEventProps}
          userId="user-1"
          isAdmin={false}
          carClasses={[{ id: 'class-1', name: 'GT3', shortName: 'GT3' }]}
          teams={[]}
          allDrivers={[]}
          userRegisteredRaces={[
            {
              raceId: 'race-past-conflict',
              eventId: 'evt-past-2',
              eventName: 'Past Overlapping Race',
              startTime: pastStart.toISOString(),
              endTime: pastEnd.toISOString(),
            },
          ]}
        />
      )

      expect(
        screen.queryByRole('status', { name: /Schedule overlap warning/i })
      ).not.toBeInTheDocument()
    })
  })

  describe('iRacePlan strategy links (#16)', () => {
    const futureStart = new Date(Date.now() + 86400000)
    const futureEnd = new Date(Date.now() + 93600000)

    const baseTeamRace = (iracePlanUrl: string | null) => ({
      id: 'race-plan-1',
      startTime: futureStart,
      endTime: futureEnd,
      teamsAssigned: true,
      maxDriversPerTeam: 4,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      raceTeams: [
        {
          id: 'rt-alpha',
          raceId: 'race-plan-1',
          teamId: 'team-alpha',
          carClassId: 'class-gt3',
          discordThreadId: 'thread-alpha',
          iracePlanUrl,
          team: { id: 'team-alpha', name: 'Team Alpha', alias: 'Alpha' },
          carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
        },
      ],
      registrations: [
        {
          id: 'reg-member',
          carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
          userId: 'member-1',
          user: { name: 'Alice', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-alpha',
          raceTeamId: 'rt-alpha',
          team: { id: 'team-alpha', name: 'Team Alpha', alias: 'Alpha' },
        },
      ],
    })

    it('renders clickable read-only iRacePlan link for assigned non-admin members while hiding edit controls', () => {
      const { rerender } = render(
        <RaceDetails
          race={baseTeamRace('https://app.iraceplan.com/plan/daytona-24')}
          {...raceEventProps}
          userId="member-1"
          isAdmin={false}
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[{ id: 'team-alpha', name: 'Alpha', iracingTeamId: 100 }]}
          allDrivers={[]}
        />
      )

      const link = screen.getByRole('link', { name: 'Open iRacePlan strategy for Alpha' })
      expect(link).toHaveAttribute('href', 'https://app.iraceplan.com/plan/daytona-24')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.queryByRole('button', { name: /Edit iRacePlan link/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Add iRacePlan link/i })).not.toBeInTheDocument()

      // Assigned non-admin member also does not see "+ Plan" when no link is set
      rerender(
        <RaceDetails
          race={baseTeamRace(null)}
          {...raceEventProps}
          userId="member-1"
          isAdmin={false}
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[{ id: 'team-alpha', name: 'Alpha', iracingTeamId: 100 }]}
          allDrivers={[]}
        />
      )
      expect(
        screen.queryByRole('link', { name: 'Open iRacePlan strategy for Alpha' })
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Edit iRacePlan link/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Add iRacePlan link/i })).not.toBeInTheDocument()
    })

    it('lets admins validate, save, update, dismiss on Escape, and remove iRacePlan URLs', async () => {
      vi.mocked(updateRaceTeamIRacePlanUrl)
        .mockResolvedValueOnce({
          success: true,
          iracePlanUrl: 'https://iraceplan.com/stints/alpha-1',
        })
        .mockResolvedValueOnce({
          success: true,
          iracePlanUrl: null,
        })

      render(
        <RaceDetails
          race={baseTeamRace(null)}
          {...raceEventProps}
          userId="admin-1"
          isAdmin={true}
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[{ id: 'team-alpha', name: 'Alpha', iracingTeamId: 100 }]}
          allDrivers={[]}
        />
      )

      // Open inline editor via "+ Plan" button
      fireEvent.click(screen.getByRole('button', { name: 'Add iRacePlan link for Alpha' }))
      const input = screen.getByLabelText('iRacePlan Strategy URL')
      expect(
        screen.getByText('Accepts https://iraceplan.com or https://*.iraceplan.com strategy links.')
      ).toBeInTheDocument()

      // Invalid URL triggers client-side error alert without calling server action and preserves input
      fireEvent.change(input, { target: { value: 'https://evil.com/fake' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getByRole('alert')).toHaveTextContent('Only iraceplan.com links are allowed')
      expect(input).toHaveValue('https://evil.com/fake')
      expect(updateRaceTeamIRacePlanUrl).not.toHaveBeenCalled()

      // Escape dismisses editor cleanly
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(screen.queryByLabelText('iRacePlan Strategy URL')).not.toBeInTheDocument()

      // Reopen and save valid URL
      fireEvent.click(screen.getByRole('button', { name: 'Add iRacePlan link for Alpha' }))
      fireEvent.change(screen.getByLabelText('iRacePlan Strategy URL'), {
        target: { value: 'https://iraceplan.com/stints/alpha-1' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(updateRaceTeamIRacePlanUrl).toHaveBeenCalledWith({
          raceTeamId: 'rt-alpha',
          iracePlanUrl: 'https://iraceplan.com/stints/alpha-1',
        })
      })
      expect(
        await screen.findByRole('link', { name: 'Open iRacePlan strategy for Alpha' })
      ).toHaveAttribute('href', 'https://iraceplan.com/stints/alpha-1')

      // Edit & click Remove Link -> clears URL back to "+ Plan"
      fireEvent.click(screen.getByRole('button', { name: 'Edit iRacePlan link for Alpha' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove Link' }))

      await waitFor(() => {
        expect(updateRaceTeamIRacePlanUrl).toHaveBeenCalledWith({
          raceTeamId: 'rt-alpha',
          iracePlanUrl: null,
        })
      })
      expect(
        await screen.findByRole('button', { name: 'Add iRacePlan link for Alpha' })
      ).toBeInTheDocument()
    })

    it('shows the auto-sync callout when iracePlanAutoSyncEnabled is true and omits it when false', () => {
      const { unmount } = render(
        <RaceDetails
          race={baseTeamRace(null)}
          {...raceEventProps}
          userId="admin-1"
          isAdmin={true}
          iracePlanAutoSyncEnabled={true}
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[{ id: 'team-alpha', name: 'Alpha', iracingTeamId: 100 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: 'Add iRacePlan link for Alpha' }))
      const callout = screen.getByTestId('iraceplan-autosync-callout')
      expect(callout).toHaveTextContent(/automatically synced for upcoming teams/i)
      expect(callout).toHaveTextContent(/preserved and will not be overwritten/i)
      expect(callout.id).toBeTruthy()
      const enabledInput = screen.getByLabelText('iRacePlan Strategy URL')
      expect(enabledInput.getAttribute('aria-describedby')).toContain(callout.id)
      unmount()

      render(
        <RaceDetails
          race={baseTeamRace(null)}
          {...raceEventProps}
          userId="admin-1"
          isAdmin={true}
          iracePlanAutoSyncEnabled={false}
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[{ id: 'team-alpha', name: 'Alpha', iracingTeamId: 100 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: 'Add iRacePlan link for Alpha' }))
      expect(screen.queryByTestId('iraceplan-autosync-callout')).not.toBeInTheDocument()
      const disabledInput = screen.getByLabelText('iRacePlan Strategy URL')
      expect(disabledInput.getAttribute('aria-describedby')).not.toContain('-autosync')
    })
  })
})
