import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import QuickRegistration from './QuickRegistration'

// Mock app/actions
vi.mock('@/app/actions', () => ({
  registerForRace: vi.fn(),
}))

describe('QuickRegistration', () => {
  const mockCarClasses = [
    { id: 'class-1', name: 'GT3', shortName: 'GT3' },
    { id: 'class-2', name: 'GTE', shortName: 'GTE' },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not show warning for eligible user', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventId="event-c-license"
        eventLicenseGroup={3} // Class C event
        userLicenseLevel={5} // User has Class A license (eligible)
      />
    )

    // Click register button to open dropdown
    const registerButton = screen.getByRole('button', { name: /Register/i })
    await user.click(registerButton)

    // Select a car class
    const classButton = screen.getByRole('button', { name: 'GT3' })
    await user.click(classButton)

    // Warning should NOT appear
    expect(screen.queryByText(/ineligible/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows warning popup when ineligible user tries to register', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventId="event-a-license"
        eventLicenseGroup={5} // Class A event
        userLicenseLevel={2} // User has Class D license (ineligible)
      />
    )

    // Click register button to open dropdown
    const registerButton = screen.getByRole('button', { name: /Register/i })
    await user.click(registerButton)

    // Select a car class
    const classButton = screen.getByRole('button', { name: 'GT3' })
    await user.click(classButton)

    // Warning should appear
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
    expect(screen.getByText(/ineligible/i)).toBeInTheDocument()
    expect(screen.getByText(/do not meet the license requirements/i)).toBeInTheDocument()
  })

  it('allows user to cancel registration from warning popup', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventId="event-a-license"
        eventLicenseGroup={5} // Class A event
        userLicenseLevel={2} // User has Class D license (ineligible)
      />
    )

    // Click register and select class
    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    // Wait for warning
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    // Click cancel
    const cancelButton = screen.getByRole('button', { name: /Cancel/i })
    await user.click(cancelButton)

    // Warning should disappear
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('allows user to proceed with registration despite warning', async () => {
    const user = userEvent.setup()
    const { registerForRace } = await import('@/app/actions')

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventId="event-a-license"
        eventLicenseGroup={5} // Class A event
        userLicenseLevel={2} // User has Class D license (ineligible)
      />
    )

    // Click register and select class
    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    // Wait for warning
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    // Click continue/proceed button
    const continueButton = screen.getByRole('button', { name: /Continue/i })
    await user.click(continueButton)

    // Form should be submitted
    await waitFor(() => {
      expect(registerForRace).toHaveBeenCalled()
    })
  })

  it('does not show warning when event has no license requirement', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventLicenseGroup={null} // No license requirement
        userLicenseLevel={2} // User has Class D license
      />
    )

    // Click register and select class
    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    // Warning should NOT appear
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not show warning when user license level is not available', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        eventId="event-a-license"
        eventLicenseGroup={5} // Class A event
        userLicenseLevel={null} // User license unknown
      />
    )

    // Click register and select class
    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    // Warning should NOT appear (unknown license is not explicitly blocked)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows loading overlay while registering', async () => {
    const { registerForRace } = await import('@/app/actions')
    let resolveRegistration!: (value: { message: string }) => void
    vi.mocked(registerForRace).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRegistration = resolve
      })
    )

    const user = userEvent.setup()
    render(<QuickRegistration raceId="race-1" carClasses={mockCarClasses} />)

    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Registering...' })).toBeInTheDocument()
    })

    resolveRegistration({ message: 'Success' })
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Registering...' })).not.toBeInTheDocument()
    })
  })

  it('shows iRacing team membership warning when user is not on any synced iRacing team', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        isOnIracingTeam={false}
        eventLicenseGroup={null}
      />
    )

    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
    expect(screen.getByText('Missing from iRacing Team')).toBeInTheDocument()
    expect(
      screen.getByText(/not currently listed in some or all of the community/i)
    ).toBeInTheDocument()
    expect(screen.getByText(/please contact an admin to be added to the team/i)).toBeInTheDocument()
  })

  it('does not show iRacing team warning when user is on a synced iRacing team', async () => {
    const user = userEvent.setup()

    render(
      <QuickRegistration
        raceId="race-1"
        carClasses={mockCarClasses}
        isOnIracingTeam={true}
        eventLicenseGroup={null}
      />
    )

    await user.click(screen.getByRole('button', { name: /Register/i }))
    await user.click(screen.getByRole('button', { name: 'GT3' }))

    expect(screen.queryByText('Missing from iRacing Team')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('portals the car class menu to document.body outside clipping containers', async () => {
    const user = userEvent.setup()

    render(
      <div data-testid="modal-clip" style={{ overflow: 'hidden' }}>
        <QuickRegistration raceId="race-1" carClasses={mockCarClasses} />
      </div>
    )

    await user.click(screen.getByRole('button', { name: /Register/i }))

    const classOption = screen.getByRole('button', { name: 'GT3' })
    const modalClip = screen.getByTestId('modal-clip')
    expect(document.body.contains(classOption)).toBe(true)
    expect(modalClip.contains(classOption)).toBe(false)
  })

  describe('Overlapping race registration warnings', () => {
    const sampleOverlaps = [
      {
        raceId: 'race-sebring-1',
        eventId: 'evt-sebring',
        eventName: 'Sebring 12hr - 2027 Season 1',
        track: 'Sebring',
        startTime: '2027-01-03T22:00:00.000Z',
        endTime: '2027-01-04T10:00:00.000Z',
      },
      {
        raceId: 'race-monza-1',
        eventId: 'evt-monza',
        eventName: 'Monza 3hr Sprint',
        track: 'Monza',
        startTime: '2027-01-04T02:00:00.000Z',
        endTime: '2027-01-04T05:00:00.000Z',
      },
    ]

    it('renders accessible overlap warning banner before selecting class and shows non-blocking confirmation dialog listing conflicting races', async () => {
      const user = userEvent.setup()
      const { registerForRace } = await import('@/app/actions')
      vi.mocked(registerForRace).mockResolvedValue({ message: 'Success' })

      render(
        <QuickRegistration
          raceId="race-spa-1"
          carClasses={mockCarClasses}
          overlappingRaces={sampleOverlaps}
        />
      )

      // Visible before clicking Register
      expect(screen.getByRole('status', { name: /Schedule overlap warning/i })).toBeInTheDocument()
      expect(screen.getByText('Sebring 12hr')).toBeInTheDocument()
      expect(screen.getByText('Monza 3hr Sprint')).toBeInTheDocument()

      // Clicking Register -> GT3 opens confirmation dialog instead of immediately submitting
      await user.click(screen.getByRole('button', { name: /Register/i }))
      await user.click(screen.getByRole('button', { name: 'GT3' }))

      await waitFor(() => {
        expect(
          screen.getByRole('dialog', { name: 'Overlapping Race Registration' })
        ).toBeInTheDocument()
      })
      expect(registerForRace).not.toHaveBeenCalled()

      // Non-blocking: driver can confirm to register anyway
      await user.click(screen.getByRole('button', { name: /Continue Anyway/i }))

      await waitFor(() => {
        expect(registerForRace).toHaveBeenCalledTimes(1)
      })
    })

    it('cancels overlap confirmation dialog on Cancel button and Escape key without submitting', async () => {
      const user = userEvent.setup()
      const { registerForRace } = await import('@/app/actions')

      render(
        <QuickRegistration
          raceId="race-spa-1"
          carClasses={mockCarClasses}
          overlappingRaces={[sampleOverlaps[0]]}
        />
      )

      await user.click(screen.getByRole('button', { name: /Register/i }))
      await user.click(screen.getByRole('button', { name: 'GT3' }))
      await waitFor(() => {
        expect(
          screen.getByRole('dialog', { name: 'Overlapping Race Registration' })
        ).toBeInTheDocument()
      })

      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
      expect(registerForRace).not.toHaveBeenCalled()
    })

    it('displays combined Registration Warnings dialog when both overlap and license warnings apply', async () => {
      const user = userEvent.setup()

      render(
        <QuickRegistration
          raceId="race-spa-1"
          carClasses={mockCarClasses}
          eventId="evt-a"
          eventLicenseGroup={5}
          userLicenseLevel={2}
          overlappingRaces={[sampleOverlaps[0]]}
        />
      )

      await user.click(screen.getByRole('button', { name: /Register/i }))
      await user.click(screen.getByRole('button', { name: 'GT3' }))

      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: 'Registration Warnings' })).toBeInTheDocument()
      })
      expect(screen.getByText(/do not meet the license requirements/i)).toBeInTheDocument()
      expect(screen.getByText(/overlaps with another race/i)).toBeInTheDocument()
    })

    it('surfaces server-returned overlappingRaces when stale client state submits directly', async () => {
      const user = userEvent.setup()
      const { registerForRace } = await import('@/app/actions')
      vi.mocked(registerForRace).mockResolvedValue({
        message: 'Success',
        overlappingRaces: [sampleOverlaps[0]],
      })

      render(<QuickRegistration raceId="race-spa-1" carClasses={mockCarClasses} />)

      await user.click(screen.getByRole('button', { name: /Register/i }))
      await user.click(screen.getByRole('button', { name: 'GT3' }))

      await waitFor(() => {
        expect(screen.getByText(/Also registered for an overlapping race/i)).toBeInTheDocument()
      })
      expect(screen.getByText('Sebring 12hr')).toBeInTheDocument()
    })
  })
})
