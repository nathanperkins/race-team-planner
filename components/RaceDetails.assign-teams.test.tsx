import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import RaceDetails from './RaceDetails'
import React from 'react'
import { saveRaceEdits } from '@/app/actions'

vi.mock('@/app/actions', () => ({
  saveRaceEdits: vi.fn(),
  updateRaceTeamIRacePlanUrl: vi.fn(),
}))

vi.mock('./DropRegistrationButton', () => ({
  default: (props: { registrationId: string; onConfirmDrop?: () => Promise<void> | void }) => (
    <button
      data-testid={`drop-registration-button-${props.registrationId}`}
      onClick={() => {
        void props.onConfirmDrop?.()
      }}
    >
      Drop
    </button>
  ),
}))
vi.mock('./QuickRegistration', () => ({
  default: () => <div data-testid="quick-registration" />,
}))
vi.mock('./EditableCarClass', () => ({
  default: () => <div data-testid="editable-car-class" />,
}))
vi.mock('./AdminDriverSearch', () => {
  let pickIndex = 0
  return {
    default: (props: {
      allDrivers?: Array<{
        id: string
        name: string | null
        image: string | null
        iracingCustomerId?: number | null
        isManual?: boolean
      }>
      defaultCarClassId?: string
      carClasses?: Array<{ id: string; name: string; shortName: string }>
      onSelectDriver?: (
        driver: {
          id: string
          name: string | null
          image: string | null
          iracingCustomerId?: number | null
          isManual?: boolean
        },
        carClassId: string
      ) => void
      onSuccess?: (payload: {
        message: string
        registration?: {
          id: string
          userId: string
          user: { name: string | null; image: string | null; racerStats: Array<unknown> }
          carClass: { id: string; name: string; shortName: string }
          manualDriver: null
          teamId: string | null
          team: null
        }
      }) => void
    }) => {
      return (
        <button
          data-testid={props.onSelectDriver ? 'admin-driver-search-select' : 'admin-driver-search'}
          data-car-class-id={props.defaultCarClassId ?? ''}
          data-has-car-classes={props.carClasses ? 'true' : 'false'}
          onClick={() => {
            const fallback = { id: 'mock-driver', name: 'Mock Driver', image: null }
            const pool = props.allDrivers ?? []
            const resolvedClassId = props.defaultCarClassId ?? 'class-1'
            if (pool.length === 0) {
              props.onSelectDriver?.(fallback, resolvedClassId)
              if (!props.onSelectDriver) {
                props.onSuccess?.({
                  message: `${fallback.name} Added!`,
                  registration: {
                    id: `reg-${fallback.id}`,
                    userId: fallback.id,
                    user: { name: fallback.name, image: fallback.image, racerStats: [] },
                    carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
                    manualDriver: null,
                    teamId: null,
                    team: null,
                  },
                })
              }
              return
            }
            const selected = pool[Math.min(pickIndex, pool.length - 1)] ?? fallback
            pickIndex += 1
            props.onSelectDriver?.(selected, resolvedClassId)
            if (!props.onSelectDriver) {
              props.onSuccess?.({
                message: `${selected.name || 'Driver'} Added!`,
                registration: {
                  id: `reg-${selected.id}`,
                  userId: selected.id,
                  user: { name: selected.name, image: selected.image, racerStats: [] },
                  carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
                  manualDriver: null,
                  teamId: null,
                  team: null,
                },
              })
            }
          }}
        >
          Add Driver
        </button>
      )
    },
  }
})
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

describe('RaceDetails Assign Teams', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('adds 3 drivers, assigns to one team, saves, then drops all and persists empty race state', async () => {
    vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' } as any)

    const mockRace = {
      id: 'race-add-assign-drop-1',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: false,
      maxDriversPerTeam: 3,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 0 }]}
        allDrivers={[
          { id: 'driver-1', name: 'Driver One', image: null },
          { id: 'driver-2', name: 'Driver Two', image: null },
          { id: 'driver-3', name: 'Driver Three', image: null },
        ]}
      />
    )

    fireEvent.click(screen.getByTestId('admin-driver-search'))
    fireEvent.click(screen.getByTestId('admin-driver-search'))
    fireEvent.click(screen.getByTestId('admin-driver-search'))

    await waitFor(() => {
      expect(screen.getAllByText('Driver One').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Driver Two').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Driver Three').length).toBeGreaterThan(0)
    })

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const unlockButton = screen.queryByTitle('Unlock team')
    if (unlockButton) {
      fireEvent.click(unlockButton)
    }

    fireEvent.click(screen.getByRole('button', { name: 'Form/Rebalance Teams' }))

    await waitFor(() => {
      expect(screen.getAllByTitle('Move to unassigned').length).toBe(3)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
    fireEvent.click(screen.getByLabelText('Confirm save and notify'))

    await waitFor(() => {
      expect(saveRaceEdits).toHaveBeenCalledTimes(1)
    })

    const firstSaveData = vi.mocked(saveRaceEdits).mock.calls[0][0] as FormData
    const firstUpdates = JSON.parse(
      (firstSaveData.get('registrationUpdates') as string) ?? '[]'
    ) as Array<{ id: string; teamId: string | null }>
    expect(firstUpdates).toHaveLength(3)
    expect(firstUpdates.every((entry) => !!entry.teamId)).toBe(true)

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const secondUnlockButton = screen.queryByTitle('Unlock team')
    if (secondUnlockButton) {
      fireEvent.click(secondUnlockButton)
    }

    const unassignButtons = screen.queryAllByTitle('Move to unassigned')
    unassignButtons.forEach((btn) => fireEvent.click(btn))

    await waitFor(() => {
      expect(screen.getAllByTestId(/drop-registration-button-reg-driver-/).length).toBe(3)
    })

    const dropButtons = screen.getAllByTestId(/drop-registration-button-reg-driver-/)
    dropButtons.forEach((btn) => fireEvent.click(btn))

    await waitFor(() => {
      expect(screen.getByText('No drivers registered for this race.')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
    fireEvent.click(screen.getByLabelText('Confirm save and notify'))

    await waitFor(() => {
      expect(saveRaceEdits).toHaveBeenCalledTimes(2)
    })

    const secondSaveData = vi.mocked(saveRaceEdits).mock.calls[1][0] as FormData
    const secondPendingAdditions = JSON.parse(
      (secondSaveData.get('pendingAdditions') as string) ?? '[]'
    ) as unknown[]
    const secondUpdates = JSON.parse(
      (secondSaveData.get('registrationUpdates') as string) ?? '[]'
    ) as unknown[]
    const secondPendingDrops = JSON.parse(
      (secondSaveData.get('pendingDrops') as string) ?? '[]'
    ) as unknown[]

    expect(secondPendingAdditions).toHaveLength(0)
    expect(secondUpdates).toHaveLength(0)
    expect(secondPendingDrops).toHaveLength(3)
  })

  it('includes dropped existing driver IDs in pendingDrops when saving', async () => {
    vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' } as any)

    const mockRace = {
      id: 'race-drop-save-1',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-existing',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'existing-user',
          user: {
            name: 'Existing Driver',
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
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
        allDrivers={[]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))

    const unlockButton = screen.queryByTitle('Unlock team')
    if (unlockButton) {
      fireEvent.click(unlockButton)
    }

    fireEvent.click(await screen.findByTitle('Move to unassigned'))
    fireEvent.click(await screen.findByTestId('drop-registration-button-reg-existing'))

    fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
    fireEvent.click(screen.getByLabelText('Confirm save and notify'))

    await waitFor(() => {
      expect(saveRaceEdits).toHaveBeenCalledTimes(1)
    })

    const formData = vi.mocked(saveRaceEdits).mock.calls[0][0] as FormData
    const pendingDropsRaw = formData.get('pendingDrops') as string
    const pendingDrops = JSON.parse(pendingDropsRaw) as string[]
    expect(pendingDrops).toContain('reg-existing')
  })

  it('can register then drop a driver in assign teams modal', async () => {
    const mockRace = {
      id: 'race-assign-1',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-existing',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'existing-user',
          user: {
            name: 'Existing Driver',
            image: null,
            racerStats: [],
          },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
      ],
    }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'new-user',
        type: 'user',
        name: 'New Driver',
        image: null,
        racerStats: [
          {
            category: 'Sports Car',
            categoryId: 5,
            irating: 5000,
            safetyRating: 4.99,
            groupName: 'Class A',
          },
        ],
      }),
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
        allDrivers={[{ id: 'new-user', name: 'New Driver', image: null }]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const unlockButton = screen.queryByTitle('Unlock team')
    if (unlockButton) {
      fireEvent.click(unlockButton)
    }
    fireEvent.click(await screen.findByTestId('admin-driver-search-select'))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith('/api/drivers/new-user')
    })

    expect((await screen.findAllByText('New Driver')).length).toBeGreaterThan(0)
    expect((await screen.findAllByText('A 4.99 5000')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Existing Driver').length).toBeGreaterThan(0)

    const unassignButton =
      (await screen.findAllByText('New Driver'))
        .map((node) => node.closest('[draggable]'))
        .filter((node): node is HTMLElement => !!node)
        .map((row) => row.querySelector('button[title="Move to unassigned"]'))
        .find((button): button is HTMLButtonElement => !!button) ?? null
    expect(unassignButton).toBeTruthy()
    fireEvent.click(unassignButton!)

    await waitFor(() => {
      expect(screen.getAllByTestId(/drop-registration-button-temp-reg-/).length).toBeGreaterThan(0)
    })
    fireEvent.click(screen.getAllByTestId(/drop-registration-button-temp-reg-/)[0]!)

    await waitFor(() => {
      expect(screen.queryByText('A 4.99 5000')).not.toBeInTheDocument()
    })

    vi.unstubAllGlobals()
  })

  it('rebalances across max/team 1 through 8 with class separation and team create/drop', async () => {
    const mockRace = {
      id: 'race-assign-2',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 3,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-a1',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'a1',
          user: { name: 'A-Driver1', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
        {
          id: 'reg-a2',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'a2',
          user: { name: 'A-Driver2', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-a3',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'a3',
          user: { name: 'A-Driver3', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-a4',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'a4',
          user: { name: 'A-Driver4', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-b1',
          carClass: { id: 'class-b', name: 'Class B', shortName: 'B' },
          userId: 'b1',
          user: { name: 'B-Driver1', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-b2',
          carClass: { id: 'class-b', name: 'Class B', shortName: 'B' },
          userId: 'b2',
          user: { name: 'B-Driver2', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-b3',
          carClass: { id: 'class-b', name: 'Class B', shortName: 'B' },
          userId: 'b3',
          user: { name: 'B-Driver3', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-b4',
          carClass: { id: 'class-b', name: 'Class B', shortName: 'B' },
          userId: 'b4',
          user: { name: 'B-Driver4', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'a-new',
        type: 'user',
        name: 'A-New',
        image: null,
        racerStats: [
          {
            category: 'Sports Car',
            categoryId: 5,
            irating: 4100,
            safetyRating: 4.11,
            groupName: 'Class A',
          },
        ],
      }),
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[
          { id: 'class-a', name: 'Class A', shortName: 'A' },
          { id: 'class-b', name: 'Class B', shortName: 'B' },
        ]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 0 }]}
        allDrivers={[{ id: 'a-new', name: 'A-New', image: null }]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const unlockButton = screen.queryByTitle('Unlock team')
    if (unlockButton) {
      fireEvent.click(unlockButton)
    }
    const teamAddButtons = await screen.findAllByTestId('admin-driver-search-select')
    fireEvent.click(teamAddButtons[0]!)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/drivers/a-new')
      expect(screen.getAllByText('A-New').length).toBeGreaterThan(0)
    })

    const expectedTeamCount = (maxPerTeam: number) =>
      Math.ceil(5 / maxPerTeam) + Math.ceil(4 / maxPerTeam)

    const getTeamTiles = () => {
      const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement | null
      expect(modal).toBeTruthy()
      const tiles = Array.from(modal!.querySelectorAll('div[class*="teamGroup_"]')) as HTMLElement[]
      return tiles.filter((tile) => {
        const text = tile.textContent || ''
        return /Team\s+\d+/.test(text) && !text.includes('Add Team')
      })
    }

    // Only test values where team count changes; 5-8 all yield the same result (2 teams each).
    // runRebalance is synchronous, so act() flushes all state updates without polling.
    for (const maxPerTeam of [1, 2, 3, 4, 5]) {
      const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement
      const maxInput = modal.querySelector('input[type="number"]') as HTMLInputElement | null
      expect(maxInput).toBeTruthy()
      fireEvent.change(maxInput!, { target: { value: String(maxPerTeam) } })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Form/Rebalance Teams' }))
      })

      const teamTiles = getTeamTiles()
      expect(teamTiles.length).toBe(expectedTeamCount(maxPerTeam))
      teamTiles.forEach((tile) => {
        const rows = tile.querySelectorAll('div[class*="driverRow_"]')
        expect(rows.length).toBeLessThanOrEqual(maxPerTeam)

        const text = tile.textContent || ''
        const hasA = /A-Driver|A-New/.test(text)
        const hasB = /B-Driver/.test(text)
        expect(hasA && hasB).toBe(false)
      })
    }

    vi.unstubAllGlobals()
  }, 15000)

  it('splits an oversized same-class team when max/team is set to 1', async () => {
    const mockRace = {
      id: 'race-assign-3',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 3,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-bob',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-bob',
          user: { name: 'Mock Bob (Builder)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-red',
          team: { id: 'team-red', name: 'SimRacersGroup - Titanium' },
        },
        {
          id: 'reg-david',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-david',
          user: { name: 'Mock David (Expert)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-red',
          team: { id: 'team-red', name: 'SimRacersGroup - Titanium' },
        },
        {
          id: 'reg-emma',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-emma',
          user: { name: 'Mock Emma (Steady)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-blue',
          team: { id: 'team-blue', name: 'SimRacersGroup - Cobalt' },
        },
        {
          id: 'reg-charlie',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-charlie',
          user: { name: 'Mock Charlie (Tester)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-gold',
          team: { id: 'team-gold', name: 'SimRacersGroup - Gold' },
        },
      ],
    }

    render(
      <RaceDetails
        race={mockRace}
        {...raceEventProps}
        userId="admin-user"
        isAdmin
        carClasses={[{ id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' }]}
        teams={[
          {
            id: 'team-red',
            name: 'SimRacersGroup - Titanium',
            iracingTeamId: null,
            memberCount: 0,
          },
          { id: 'team-blue', name: 'SimRacersGroup - Cobalt', iracingTeamId: null, memberCount: 0 },
          { id: 'team-gold', name: 'SimRacersGroup - Gold', iracingTeamId: null, memberCount: 0 },
          {
            id: 'team-carbon',
            name: 'SimRacersGroup - Carbon',
            iracingTeamId: null,
            memberCount: 0,
          },
        ]}
        allDrivers={[]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))

    const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement | null
    expect(modal).toBeTruthy()
    const maxInput = modal!.querySelector('input[type="number"]') as HTMLInputElement | null
    expect(maxInput).toBeTruthy()

    // Assigned teams start locked when teamsAssigned is true; unlock them so rebalance can split
    modal!.querySelectorAll<HTMLButtonElement>('button[title="Unlock team"]').forEach((button) => {
      fireEvent.click(button)
    })

    fireEvent.change(maxInput!, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Form/Rebalance Teams' }))

    await waitFor(() => {
      const teamTiles = Array.from(
        modal!.querySelectorAll('div[class*="teamGroup_"]')
      ) as HTMLElement[]
      const realTeamTiles = teamTiles.filter((tile) => {
        const text = tile.textContent || ''
        return text.includes('SimRacersGroup') && !text.includes('Add Team')
      })
      expect(realTeamTiles.length).toBeGreaterThanOrEqual(4)
      realTeamTiles.forEach((tile) => {
        const rows = tile.querySelectorAll('div[class*="driverRow_"]')
        expect(rows.length).toBeLessThanOrEqual(1)
      })
    })

    const bobTile = (await screen.findAllByText('Mock Bob (Builder)'))[0]?.closest(
      'div[class*="teamGroup_"]'
    ) as HTMLElement | null
    expect(bobTile).toBeTruthy()
    expect(bobTile?.textContent).not.toContain('Mock David (Expert)')
  })

  it('does not reuse the same seed team across two car classes during rebalance', async () => {
    const mockRace = {
      id: 'race-assign-4',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 3,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-toyota-1',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-bob',
          user: { name: 'Mock Bob (Builder)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-red',
          team: { id: 'team-red', name: 'SimRacersGroup - Titanium' },
        },
        {
          id: 'reg-mx5-1',
          carClass: { id: 'class-mx5', name: 'Mazda MX-5 Cup 2016', shortName: 'MX5 Cup 2016' },
          userId: 'user-steven',
          user: { name: 'Steven Case1', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-red',
          team: { id: 'team-red', name: 'SimRacersGroup - Titanium' },
        },
        {
          id: 'reg-toyota-2',
          carClass: { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          userId: 'user-david',
          user: { name: 'Mock David (Expert)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-blue',
          team: { id: 'team-blue', name: 'SimRacersGroup - Cobalt' },
        },
        {
          id: 'reg-mx5-2',
          carClass: { id: 'class-mx5', name: 'Mazda MX-5 Cup 2016', shortName: 'MX5 Cup 2016' },
          userId: 'user-henry',
          user: { name: 'Mock Henry (Casual)', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-pixidust',
          team: { id: 'team-pixidust', name: 'Team Pixidust' },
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
          { id: 'class-gr86', name: 'Toyota GR86', shortName: 'Toyota GR86' },
          { id: 'class-mx5', name: 'Mazda MX-5 Cup 2016', shortName: 'MX5 Cup 2016' },
        ]}
        teams={[
          {
            id: 'team-red',
            name: 'SimRacersGroup - Titanium',
            iracingTeamId: null,
            memberCount: 0,
          },
          { id: 'team-blue', name: 'SimRacersGroup - Cobalt', iracingTeamId: null, memberCount: 0 },
          { id: 'team-gold', name: 'SimRacersGroup - Gold', iracingTeamId: null, memberCount: 0 },
          {
            id: 'team-carbon',
            name: 'SimRacersGroup - Carbon',
            iracingTeamId: null,
            memberCount: 0,
          },
          { id: 'team-pixidust', name: 'Team Pixidust', iracingTeamId: null, memberCount: 0 },
        ]}
        allDrivers={[]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement | null
    expect(modal).toBeTruthy()
    const maxInput = modal!.querySelector('input[type="number"]') as HTMLInputElement | null
    expect(maxInput).toBeTruthy()

    fireEvent.change(maxInput!, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Form/Rebalance Teams' }))

    await waitFor(() => {
      const teamTiles = Array.from(
        modal!.querySelectorAll('div[class*="teamGroup_"]')
      ) as HTMLElement[]
      const realTeamTiles = teamTiles.filter((tile) => {
        const text = tile.textContent || ''
        return (
          (text.includes('SimRacersGroup') || text.includes('Team Pixidust')) &&
          !text.includes('Add Team')
        )
      })
      realTeamTiles.forEach((tile) => {
        const text = tile.textContent || ''
        const hasToyota = text.includes('Toyota GR86')
        const hasMx5 = text.includes('MX5 Cup 2016')
        expect(hasToyota && hasMx5).toBe(false)
      })
    })
  })

  it('keeps unassigned class tile order stable when moving drivers', async () => {
    const mockRace = {
      id: 'race-unassigned-order-1',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 2,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-assigned-a',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'assigned-a',
          user: { name: 'Assigned A', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
        {
          id: 'reg-unassigned-b',
          carClass: { id: 'class-b', name: 'Class B', shortName: 'B' },
          userId: 'unassigned-b',
          user: { name: 'Unassigned B', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
        {
          id: 'reg-unassigned-a',
          carClass: { id: 'class-a', name: 'Class A', shortName: 'A' },
          userId: 'unassigned-a',
          user: { name: 'Unassigned A', image: null, racerStats: [] },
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
          { id: 'class-a', name: 'Class A', shortName: 'A' },
          { id: 'class-b', name: 'Class B', shortName: 'B' },
        ]}
        teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
        allDrivers={[]}
      />
    )

    fireEvent.click(screen.getByTestId('team-picker-trigger'))
    const unlockButton = screen.queryByTitle('Unlock team')
    if (unlockButton) {
      fireEvent.click(unlockButton)
    }

    const getUnassignedClassLabels = () => {
      const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement | null
      expect(modal).toBeTruthy()
      const tiles = Array.from(modal!.querySelectorAll('div[class*="teamGroup_"]')) as HTMLElement[]
      return tiles
        .map((tile) => {
          const teamHeaderText = tile.querySelector('span')?.textContent?.trim() ?? ''
          return teamHeaderText
        })
        .filter((label) => label.startsWith('Unassigned - '))
    }

    await waitFor(() => {
      expect(getUnassignedClassLabels()).toHaveLength(2)
    })
    const beforeMove = getUnassignedClassLabels()

    const modal = document.querySelector('div[class*="teamModal_"]') as HTMLElement | null
    expect(modal).toBeTruthy()
    const assignedNameNode = screen.getAllByText('Assigned A').find((node) => modal!.contains(node))
    const assignedRow = assignedNameNode?.closest('[draggable]')
    expect(assignedRow).toBeTruthy()
    const moveButton = assignedRow?.querySelector('button[title="Move to unassigned"]') as
      HTMLButtonElement | undefined
    expect(moveButton).toBeTruthy()
    fireEvent.click(moveButton!)

    await waitFor(() => {
      expect(getUnassignedClassLabels()).toEqual(beforeMove)
    })
  })

  describe('unsaved changes confirmation (#55)', () => {
    const createAssignedRace = (id: string) => ({
      id,
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime: new Date('2027-01-01T12:00:00Z'),
      teamsAssigned: true,
      maxDriversPerTeam: 3,
      teamAssignmentStrategy: 'BALANCED_IRATING' as const,
      registrations: [
        {
          id: 'reg-1',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-1',
          user: { name: 'Driver One', image: null, racerStats: [] },
          manualDriver: null,
          teamId: 'team-1',
          team: { id: 'team-1', name: 'Team 1' },
        },
        {
          id: 'reg-2',
          carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
          userId: 'user-2',
          user: { name: 'Driver Two', image: null, racerStats: [] },
          manualDriver: null,
          teamId: null,
          team: null,
        },
      ],
    })

    const renderAssignedRace = (id: string) =>
      render(
        <RaceDetails
          race={createAssignedRace(id)}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
          teams={[
            { id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 },
            { id: 'team-2', name: 'Team 2', iracingTeamId: null, memberCount: 0 },
          ]}
          allDrivers={[]}
        />
      )

    it('closes immediately via X, backdrop, and Escape when no changes were made (even after unlocking a team)', () => {
      renderAssignedRace('race-confirm-clean-1')

      // Close via X after unlocking a team (UI-only state)
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()
      fireEvent.click(screen.getByTitle('Unlock team'))
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()

      // Close via backdrop click
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const overlay = document.querySelector('div[class*="teamModalOverlay_"]') as HTMLElement
      expect(overlay).toBeTruthy()
      fireEvent.click(overlay)
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()

      // Close via Escape
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
    })

    it('prompts before discarding when closing after moving a driver and reverts on Discard', () => {
      renderAssignedRace('race-confirm-dirty-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByTitle('Unlock team'))
      fireEvent.click(screen.getByTitle('Move to unassigned'))

      // Trigger via X -> confirmation appears and focuses Keep Editing
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.getByText('Discard Unsaved Changes?')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Keep Editing' })).toHaveFocus()

      // Keep Editing dismisses only confirmation and preserves unsaved move
      fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()
      expect(screen.queryByTitle('Move to unassigned')).not.toBeInTheDocument()

      // Trigger via backdrop -> dismiss via Escape
      const overlay = document.querySelector('div[class*="teamModalOverlay_"]') as HTMLElement
      fireEvent.click(overlay)
      expect(screen.getByText('Discard Unsaved Changes?')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()

      // Trigger via Escape -> dismiss via WarningDialog backdrop click
      fireEvent.keyDown(window, { key: 'Escape' })
      const discardDialog = screen.getByRole('dialog', { name: 'Discard Unsaved Changes?' })
      fireEvent.click(discardDialog)
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()

      // Confirm Discard -> closes modal and reverts driver back to Team 1
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()

      // Reopen and verify Driver One is still assigned to Team 1
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByTitle('Unlock team'))
      expect(screen.getByTitle('Move to unassigned')).toBeInTheDocument()
    })

    it('prompts when adding an empty team and clears when that empty team is removed', () => {
      renderAssignedRace('race-confirm-add-team-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByText('Add Team'))

      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.getByText('Discard Unsaved Changes?')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))

      // Remove the newly added unlocked empty team (the unlocked Remove team button)
      const removeButtons = screen.getAllByTitle('Remove team')
      const enabledRemoveButton = removeButtons.find((btn) => !(btn as HTMLButtonElement).disabled)
      expect(enabledRemoveButton).toBeTruthy()
      fireEvent.click(enabledRemoveButton!)

      // Now closing should succeed without prompting
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
    })

    it('prompts when Max/team changes, clears when reverted, and resets on Discard', () => {
      renderAssignedRace('race-confirm-max-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const modal = screen.getByRole('dialog', { name: 'Assign Teams' })
      const maxInput = modal.querySelector('input[type="number"]') as HTMLInputElement
      expect(maxInput.value).toBe('3')

      fireEvent.change(maxInput, { target: { value: '2' } })
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.getByText('Discard Unsaved Changes?')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))

      // Revert back to 3 -> closes immediately
      fireEvent.change(maxInput, { target: { value: '3' } })
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()

      // Change to 5 and Discard -> resets to 3 on reopen
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const reopenedModal = screen.getByRole('dialog', { name: 'Assign Teams' })
      const reopenedInput = reopenedModal.querySelector('input[type="number"]') as HTMLInputElement
      fireEvent.change(reopenedInput, { target: { value: '5' } })
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }))

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const finalModal = screen.getByRole('dialog', { name: 'Assign Teams' })
      const finalInput = finalModal.querySelector('input[type="number"]') as HTMLInputElement
      expect(finalInput.value).toBe('3')
    })

    it('dismisses nested overlays on Escape before prompting to discard unsaved changes', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Database error' } as any)
      renderAssignedRace('race-confirm-escape-layers-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByTitle('Unlock team'))

      // Open team name picker dropdown -> Escape closes dropdown first
      fireEvent.click(screen.getByTitle('Change team'))
      expect(screen.getByPlaceholderText('Search teams...')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByPlaceholderText('Search teams...')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()

      // Make an edit, open Confirm Save and Notify -> Escape closes save confirm first
      fireEvent.click(screen.getByTitle('Move to unassigned'))
      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      expect(screen.getByText('Confirm Save and Notify')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText('Confirm Save and Notify')).not.toBeInTheDocument()
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()

      // Trigger a failed save -> Escape dismisses Save failed modal first
      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))
      await waitFor(() => {
        expect(screen.getByText('Save failed')).toBeInTheDocument()
      })
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText('Save failed')).not.toBeInTheDocument()
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()

      // Next Escape finally triggers Discard Unsaved Changes
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.getByText('Discard Unsaved Changes?')).toBeInTheDocument()
    })

    it('ignores close attempts while saving and closes immediately without prompting on save success', async () => {
      let resolveSave!: (value: { message: string }) => void
      vi.mocked(saveRaceEdits).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSave = resolve
          }) as any
      )

      renderAssignedRace('race-confirm-saving-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByTitle('Unlock team'))
      fireEvent.click(screen.getByTitle('Move to unassigned'))

      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Close team assignment' })).toBeDisabled()
      })

      // Attempting to close via Escape or backdrop while saving does nothing
      fireEvent.keyDown(window, { key: 'Escape' })
      const overlay = document.querySelector('div[class*="teamModalOverlay_"]') as HTMLElement
      fireEvent.click(overlay)
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()

      // Resolve save -> modal closes immediately without prompting
      await act(async () => {
        resolveSave({ message: 'Success' })
      })

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
      })
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
    })

    it('closes cleanly on reopen after saving an emptied team without false positives', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' } as any)
      renderAssignedRace('race-confirm-reopen-after-empty-save-1')

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByTitle('Unlock team'))
      fireEvent.click(screen.getByTitle('Move to unassigned'))
      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
      })

      // Reopen and immediately close without editing -> must not prompt
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
    })

    it('handles multiple mounted RaceDetails modals independently on Escape', () => {
      render(
        <>
          <RaceDetails
            race={createAssignedRace('race-multi-1')}
            {...raceEventProps}
            userId="admin-user"
            isAdmin
            carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
            teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
            allDrivers={[]}
          />
          <RaceDetails
            race={createAssignedRace('race-multi-2')}
            {...raceEventProps}
            userId="admin-user"
            isAdmin
            carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
            teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
            allDrivers={[]}
          />
        </>
      )

      const triggers = screen.getAllByTestId('team-picker-trigger')
      fireEvent.click(triggers[1]!)
      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })
      expect(dialog).toHaveAttribute('aria-labelledby', 'assign-teams-title-race-multi-2')

      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
    })

    it('notifies onDropdownToggle(false) when closing the modal cleanly or discarding', () => {
      const onDropdownToggle = vi.fn()
      render(
        <RaceDetails
          race={createAssignedRace('race-confirm-overlay-toggle-1')}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          onDropdownToggle={onDropdownToggle}
          carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
          teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      expect(onDropdownToggle).toHaveBeenLastCalledWith(true)

      fireEvent.click(screen.getByTitle('Unlock team'))
      fireEvent.click(screen.getByTitle('Move to unassigned'))
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }))

      expect(onDropdownToggle).toHaveBeenLastCalledWith(false)
    })

    it('detects edits to a new server registration that arrives while the modal is open', () => {
      const initialRace = createAssignedRace('race-confirm-server-arrival-1')
      const { rerender } = render(
        <RaceDetails
          race={initialRace}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
          teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))

      const updatedRace = {
        ...initialRace,
        registrations: [
          ...initialRace.registrations,
          {
            id: 'reg-server-3',
            carClass: { id: 'class-1', name: 'Class 1', shortName: 'C1' },
            userId: 'user-3',
            user: { name: 'Server Driver', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      rerender(
        <RaceDetails
          race={updatedRace}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[{ id: 'class-1', name: 'Class 1', shortName: 'C1' }]}
          teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
          allDrivers={[]}
        />
      )

      // Untouched server arrival -> closing still succeeds with no false positive
      fireEvent.click(screen.getByRole('button', { name: 'Close team assignment' }))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Assign Teams' })).not.toBeInTheDocument()
    })
  })

  describe('Multi-class unassigned drag-and-drop and + Add Unassigned Class (#324)', () => {
    const multiCarClasses = [
      { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
      { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
      { id: 'class-lmp2', name: 'LMP2 Prototype', shortName: 'LMP2' },
    ]

    it('updates car class immediately when dragging a driver from Unassigned - GT3 onto Unassigned - GTP', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' })
      const future = new Date(Date.now() + 86400000)
      const race = {
        id: 'race-dnd-class-1',
        startTime: future,
        endTime: new Date(future.getTime() + 3600000),
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        teamsAssigned: false,
        registrations: [
          {
            id: 'reg-gt3-driver',
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Alice GT3', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
          {
            id: 'reg-gtp-driver',
            carClass: { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
            userId: 'user-2',
            user: { name: 'Bob GTP', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      render(
        <RaceDetails
          race={race}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={multiCarClasses}
          teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })
      const gtpHeader = screen.getAllByText('Unassigned - GTP').find((el) => dialog.contains(el))!
      const gtpTile = gtpHeader.closest('[class*="unassignedTile"]')!

      fireEvent.drop(gtpTile, {
        dataTransfer: {
          getData: (type: string) => (type === 'text/plain' ? 'reg-gt3-driver' : ''),
        },
      })

      // Should move immediately without showing the team cross-class confirmation dialog
      expect(screen.queryByText('Confirm car class change')).not.toBeInTheDocument()
      expect(gtpTile).toHaveTextContent('Alice GT3')
      expect(gtpTile).toHaveTextContent('Bob GTP')

      // Save and verify updated carClassId is persisted with teamId: null
      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))

      await waitFor(() => {
        expect(saveRaceEdits).toHaveBeenCalledTimes(1)
      })
      const submittedFormData = vi.mocked(saveRaceEdits).mock.calls[0]![0] as FormData
      const registrationUpdates = JSON.parse(
        (submittedFormData.get('registrationUpdates') as string) ?? '[]'
      ) as Array<{
        id: string
        carClassId: string
        teamId: string | null
      }>
      expect(registrationUpdates).toContainEqual({
        id: 'reg-gt3-driver',
        carClassId: 'class-gtp',
        teamId: null,
      })
    })

    it('reveals an empty unassigned car class via + Add Unassigned Class and supports dropping into it', () => {
      const future = new Date(Date.now() + 86400000)
      const race = {
        id: 'race-add-unassigned-class-1',
        startTime: future,
        endTime: new Date(future.getTime() + 3600000),
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        teamsAssigned: false,
        registrations: [
          {
            id: 'reg-gt3-only',
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Alice GT3', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      render(
        <RaceDetails
          race={race}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={multiCarClasses}
          teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })

      // Empty GTP bucket is hidden by default so multi-class events stay uncluttered
      expect(screen.queryByText('Unassigned - GTP')).not.toBeInTheDocument()

      // Reveal GTP via + Add Unassigned Class
      fireEvent.click(screen.getByRole('button', { name: /Add Unassigned Class/i }))
      fireEvent.click(screen.getByRole('button', { name: /GTP/i }))

      const gtpHeader = screen.getAllByText('Unassigned - GTP').find((el) => dialog.contains(el))!
      const gtpTile = gtpHeader.closest('[class*="unassignedTile"]')!
      expect(gtpTile).toHaveTextContent('No unassigned drivers')

      // Empty revealed tile can be dismissed before dropping
      fireEvent.click(screen.getByRole('button', { name: 'Hide empty unassigned class' }))
      expect(screen.queryByText('Unassigned - GTP')).not.toBeInTheDocument()

      // Reveal GTP again and drop Alice GT3 onto it
      fireEvent.click(screen.getByRole('button', { name: /Add Unassigned Class/i }))
      fireEvent.click(screen.getByRole('button', { name: /GTP/i }))
      const revealedGtpTile = screen
        .getAllByText('Unassigned - GTP')
        .find((el) => dialog.contains(el))!
        .closest('[class*="unassignedTile"]')!

      fireEvent.drop(revealedGtpTile, {
        dataTransfer: {
          getData: (type: string) => (type === 'text/plain' ? 'reg-gt3-only' : ''),
        },
      })

      expect(revealedGtpTile).toHaveTextContent('Alice GT3')
    })

    it('registers a driver directly into a specific Unassigned car class tile and persists teamId: null (#325)', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' })
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ racerStats: [] }),
      })
      vi.stubGlobal('fetch', fetchMock)

      const future = new Date(Date.now() + 86400000)
      const race = {
        id: 'race-add-to-unassigned-1',
        startTime: future,
        endTime: new Date(future.getTime() + 3600000),
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        teamsAssigned: false,
        registrations: [
          {
            id: 'reg-gt3-1',
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            userId: 'user-1',
            user: { name: 'Alice GT3', image: null, racerStats: [] },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      try {
        render(
          <RaceDetails
            race={race}
            {...raceEventProps}
            userId="admin-user"
            isAdmin
            carClasses={multiCarClasses}
            teams={[{ id: 'team-1', name: 'Team 1', iracingTeamId: null, memberCount: 1 }]}
            allDrivers={[{ id: 'user-new-gtp', name: 'New GTP Driver', image: null }]}
          />
        )

        fireEvent.click(screen.getByTestId('team-picker-trigger'))
        const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })

        // Reveal empty Unassigned - GTP tile via + Add Unassigned Class
        fireEvent.click(screen.getByRole('button', { name: /Add Unassigned Class/i }))
        fireEvent.click(screen.getByRole('button', { name: /GTP/i }))

        const gtpTile = screen
          .getAllByText('Unassigned - GTP')
          .find((el) => dialog.contains(el))!
          .closest('[class*="unassignedTile"]')!

        // Register Driver inside Unassigned - GTP is 1-click locked to class-gtp (no carClasses picker)
        const gtpAddButton = gtpTile.querySelector(
          '[data-testid="admin-driver-search-select"]'
        ) as HTMLButtonElement
        expect(gtpAddButton).toBeTruthy()
        expect(gtpAddButton).toHaveAttribute('data-car-class-id', 'class-gtp')
        expect(gtpAddButton).toHaveAttribute('data-has-car-classes', 'false')

        fireEvent.click(gtpAddButton)

        await waitFor(() => {
          expect(gtpTile).toHaveTextContent('New GTP Driver')
        })

        // Empty newly-added team without a class should enable 2-step carClasses picker
        fireEvent.click(screen.getByText('Add Team'))
        const emptyTeamAddButton = dialog.querySelector(
          '[data-testid="admin-driver-search-select"][data-has-car-classes="true"]'
        )
        expect(emptyTeamAddButton).toBeTruthy()

        // Save and verify pendingAdditions persists teamId: null + carClassId: 'class-gtp'
        fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
        fireEvent.click(screen.getByLabelText('Confirm save and notify'))

        await waitFor(() => {
          expect(saveRaceEdits).toHaveBeenCalledTimes(1)
        })
        const submittedFormData = vi.mocked(saveRaceEdits).mock.calls[0]![0] as FormData
        const pendingAdditions = JSON.parse(
          (submittedFormData.get('pendingAdditions') as string) ?? '[]'
        ) as Array<{ userId: string; carClassId: string; teamId: string | null }>
        expect(pendingAdditions).toContainEqual(
          expect.objectContaining({
            userId: 'user-new-gtp',
            carClassId: 'class-gtp',
            teamId: null,
          })
        )
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  describe('Team membership warning accuracy in Pick Teams (#331)', () => {
    it('preserves iracingCustomerId on staged Pick Teams additions so synced team members do not show false warnings before saving', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'user-synced-member',
          type: 'user',
          name: 'Synced Member',
          image: null,
          iracingCustomerId: 77777,
          racerStats: [],
        }),
      })
      vi.stubGlobal('fetch', fetchMock)

      const future = new Date(Date.now() + 86400000)
      const race = {
        id: 'race-membership-staged-1',
        startTime: future,
        endTime: new Date(future.getTime() + 3600000),
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        teamsAssigned: false,
        registrations: [
          {
            id: 'reg-existing-1',
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            userId: 'user-existing',
            user: {
              name: 'Existing Member',
              image: null,
              iracingCustomerId: 11111,
              racerStats: [],
            },
            manualDriver: null,
            teamId: null,
            team: null,
          },
        ],
      }

      try {
        render(
          <RaceDetails
            race={race}
            {...raceEventProps}
            userId="admin-user"
            isAdmin
            carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
            teams={[
              {
                id: 'team-srg-1',
                name: 'SRG Alpha',
                iracingTeamId: -1001,
                memberCount: 2,
                memberCustomerIds: [11111, 77777],
              },
            ]}
            allDrivers={[
              {
                id: 'user-synced-member',
                name: 'Synced Member',
                image: null,
                iracingCustomerId: 77777,
                isManual: false,
              },
            ]}
          />
        )

        fireEvent.click(screen.getByTestId('team-picker-trigger'))
        const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })

        // Add Synced Member directly into Unassigned - GT3
        const unassignedTile = screen
          .getAllByText('Unassigned - GT3')
          .find((el) => dialog.contains(el))!
          .closest('[class*="unassignedTile"]')!
        const addBtn = unassignedTile.querySelector(
          '[data-testid="admin-driver-search-select"]'
        ) as HTMLButtonElement
        fireEvent.click(addBtn)

        await waitFor(() => {
          expect(unassignedTile).toHaveTextContent('Synced Member')
        })

        // Staged Synced Member must NOT show a false "not a member" warning icon
        expect(screen.queryByRole('img', { name: /not a member/i })).not.toBeInTheDocument()

        // Reveal SRG Alpha via Add Team and drag Synced Member onto it -> must NOT pop roster warning
        fireEvent.click(screen.getByText('Add Team'))
        const teamTile = Array.from(dialog.querySelectorAll('[class*="teamGroup_"]')).find((tile) =>
          tile.textContent?.includes('SRG Alpha')
        )!
        const stagedRow = Array.from(unassignedTile.querySelectorAll('[draggable="true"]')).find(
          (row) => row.textContent?.includes('Synced Member')
        )!

        const transferData: Record<string, string> = {}
        const dataTransfer = {
          setData: (type: string, val: string) => {
            transferData[type] = val
          },
          getData: (type: string) => transferData[type] ?? '',
          effectAllowed: 'move',
        }
        fireEvent.dragStart(stagedRow, { dataTransfer })
        fireEvent.drop(teamTile, { dataTransfer })

        expect(screen.queryByText('Driver Not On Team Roster')).not.toBeInTheDocument()
        expect(teamTile).toHaveTextContent('Synced Member')
        expect(screen.queryByRole('img', { name: /not a member/i })).not.toBeInTheDocument()
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('does not trigger a roster warning when dragging a manual driver onto a synced team', () => {
      const future = new Date(Date.now() + 86400000)
      const race = {
        id: 'race-membership-manual-1',
        startTime: future,
        endTime: new Date(future.getTime() + 3600000),
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        teamsAssigned: false,
        registrations: [
          {
            id: 'reg-manual-1',
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            userId: null,
            user: null,
            manualDriverId: 'manual-1',
            manualDriver: { id: 'manual-1', name: 'Manual Guest', irating: 2000, image: null },
            teamId: null,
            team: null,
          },
        ],
      }

      render(
        <RaceDetails
          race={race}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[{ id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' }]}
          teams={[
            {
              id: 'team-srg-1',
              name: 'SRG Alpha',
              iracingTeamId: -1001,
              memberCount: 1,
              memberCustomerIds: [11111],
            },
          ]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })
      fireEvent.click(screen.getByText('Add Team'))
      const teamTile = Array.from(dialog.querySelectorAll('[class*="teamGroup_"]')).find((tile) =>
        tile.textContent?.includes('SRG Alpha')
      )!

      fireEvent.drop(teamTile, {
        dataTransfer: {
          getData: (type: string) => (type === 'text/plain' ? 'reg-manual-1' : ''),
        },
      })

      expect(screen.queryByText('Driver Not On Team Roster')).not.toBeInTheDocument()
      expect(teamTile).toHaveTextContent('Manual Guest')
    })
  })

  describe('canonical RaceTeam slots (#118)', () => {
    it('renders persisted empty RaceTeam slots and serializes canonical raceTeams on save', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' } as any)
      const future = new Date(Date.now() + 86400000)

      const mockRace = {
        id: 'race-empty-slot-1',
        startTime: future,
        endTime: new Date(future.getTime() + 7200000),
        teamsAssigned: true,
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        raceTeams: [
          {
            id: 'rt-alpha',
            raceId: 'race-empty-slot-1',
            teamId: 'team-alpha',
            carClassId: 'class-gt3',
            discordThreadId: null,
            team: { id: 'team-alpha', name: 'Team Alpha', alias: 'Alpha' },
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
          },
        ],
        registrations: [],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[
            { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
          ]}
          teams={[
            { id: 'team-alpha', name: 'Alpha', iracingTeamId: -1001, memberCount: 0 },
            { id: 'team-beta', name: 'Beta', iracingTeamId: -1002, memberCount: 0 },
          ]}
          allDrivers={[]}
        />
      )

      // Empty persisted RaceTeam slot is visible on the race card without drivers
      expect(screen.getByText('Alpha')).toBeInTheDocument()
      expect(screen.getByText('No drivers assigned')).toBeInTheDocument()
      expect(screen.queryByText('No drivers registered for this race.')).not.toBeInTheDocument()

      // Open modal and close immediately without edits -> should close cleanly with no discard warning
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      expect(screen.getByRole('dialog', { name: 'Assign Teams' })).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText('Close team assignment'))
      expect(screen.queryByText('Discard Unsaved Changes?')).not.toBeInTheDocument()

      // Reopen modal and save -> raceTeams FormData preserves the empty persisted slot
      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))

      await waitFor(() => {
        expect(saveRaceEdits).toHaveBeenCalledTimes(1)
      })
      const savedFormData = vi.mocked(saveRaceEdits).mock.calls[0][0] as FormData
      expect(JSON.parse((savedFormData.get('raceTeams') as string) ?? '[]')).toEqual([
        { teamId: 'team-alpha', carClassId: 'class-gt3' },
      ])
    })

    it('adds the next unused team via + Add Team when a persisted empty RaceTeam exists, and clears removal state if re-added', async () => {
      vi.mocked(saveRaceEdits).mockResolvedValue({ message: 'Success' } as any)
      const future = new Date(Date.now() + 86400000)

      const mockRace = {
        id: 'race-empty-slot-2',
        startTime: future,
        endTime: new Date(future.getTime() + 7200000),
        teamsAssigned: true,
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        raceTeams: [
          {
            id: 'rt-alpha',
            raceId: 'race-empty-slot-2',
            teamId: 'team-alpha',
            carClassId: 'class-gt3',
            discordThreadId: null,
            team: { id: 'team-alpha', name: 'Alpha', alias: null },
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
          },
        ],
        registrations: [],
      }

      render(
        <RaceDetails
          race={mockRace}
          {...raceEventProps}
          userId="admin-user"
          isAdmin
          carClasses={[
            { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
          ]}
          teams={[
            { id: 'team-alpha', name: 'Alpha', iracingTeamId: -1001, memberCount: 2 },
            { id: 'team-beta', name: 'Beta', iracingTeamId: -1002, memberCount: 2 },
          ]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })

      // Clicking + Add Team must reveal Beta (next unused), NOT duplicate/no-op on Alpha
      fireEvent.click(screen.getByText('Add Team'))
      expect(dialog).toHaveTextContent('Alpha')
      expect(dialog).toHaveTextContent('Beta')

      // Unlock Alpha, remove Alpha, then click + Add Team again to re-add Alpha and save
      fireEvent.click(screen.getByTitle('Unlock team'))
      const removeButtons = screen.getAllByTitle('Remove team')
      fireEvent.click(removeButtons[0])
      expect(dialog).not.toHaveTextContent('Alpha')

      fireEvent.click(screen.getByText('Add Team'))
      expect(dialog).toHaveTextContent('Alpha')

      fireEvent.click(screen.getByRole('button', { name: 'Save and Notify' }))
      fireEvent.click(screen.getByLabelText('Confirm save and notify'))

      await waitFor(() => {
        expect(saveRaceEdits).toHaveBeenCalledTimes(1)
      })
      const savedFormData = vi.mocked(saveRaceEdits).mock.calls[0][0] as FormData
      expect(JSON.parse((savedFormData.get('raceTeams') as string) ?? '[]')).toEqual([
        { teamId: 'team-alpha', carClassId: 'class-gt3' },
      ])
    })

    it('preserves canonical car class of a persisted empty RaceTeam slot during Form/Rebalance Teams', async () => {
      const future = new Date(Date.now() + 86400000)

      const mockRace = {
        id: 'race-rebalance-empty-slot',
        startTime: future,
        endTime: new Date(future.getTime() + 7200000),
        teamsAssigned: false,
        maxDriversPerTeam: 4,
        teamAssignmentStrategy: 'BALANCED_IRATING' as const,
        raceTeams: [
          {
            id: 'rt-alpha',
            raceId: 'race-rebalance-empty-slot',
            teamId: 'team-alpha',
            carClassId: 'class-gt3',
            discordThreadId: null,
            team: { id: 'team-alpha', name: 'Alpha', alias: null },
            carClass: { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
          },
        ],
        registrations: [
          {
            id: 'reg-gtp-1',
            carClass: { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
            userId: 'driver-1',
            user: { name: 'GTP Driver', image: null, racerStats: [] },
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
            { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
            { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
          ]}
          teams={[
            { id: 'team-alpha', name: 'Alpha', iracingTeamId: -1001, memberCount: 2 },
            { id: 'team-beta', name: 'Beta', iracingTeamId: -1002, memberCount: 2 },
          ]}
          allDrivers={[]}
        />
      )

      fireEvent.click(screen.getByTestId('team-picker-trigger'))
      fireEvent.click(screen.getByRole('button', { name: 'Form/Rebalance Teams' }))

      const dialog = screen.getByRole('dialog', { name: 'Assign Teams' })
      // GTP driver must be placed in Beta, NOT in Alpha which is reserved for GT3
      const betaTile = Array.from(dialog.querySelectorAll('[class*="teamGroup_"]')).find((tile) =>
        tile.textContent?.includes('Beta')
      )
      expect(betaTile).toBeDefined()
      expect(betaTile).toHaveTextContent('GTP Driver')
    })
  })
})
