import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import AdminDriverSearch from './AdminDriverSearch'

vi.mock('@/app/actions', () => ({
  adminRegisterDriver: vi.fn(),
}))

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}))

const mockDrivers = [
  { id: 'user-1', name: 'Alice', image: null },
  { id: 'user-2', name: 'Bob', image: null },
]

describe('AdminDriverSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows loading overlay while adding a driver', async () => {
    const { adminRegisterDriver } = await import('@/app/actions')
    vi.mocked(adminRegisterDriver).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ message: 'Success', timestamp: 1 }), 200)
        )
    )

    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Alice/i }))

    await waitFor(() => {
      expect(screen.getByText('Adding driver...')).toBeInTheDocument()
    })

    // Wait for action to complete to prevent timer leaking into subsequent tests
    await waitFor(() => expect(screen.queryByText('Adding driver...')).not.toBeInTheDocument(), {
      timeout: 500,
    })
  })

  it('does not show loading overlay before selecting a driver', async () => {
    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))

    expect(screen.queryByText('Adding driver...')).not.toBeInTheDocument()
  })

  it('renders an aria-disabled button with tooltip when all drivers are registered', async () => {
    const onDropdownToggle = vi.fn()
    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1', 'user-2']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        onDropdownToggle={onDropdownToggle}
      />
    )

    const button = screen.getByRole('button', { name: /Add Driver/i })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('All drivers are already registered for this race')
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'All drivers are already registered for this race'
    )

    await user.click(button)
    expect(screen.queryByPlaceholderText('Search drivers...')).not.toBeInTheDocument()
    expect(onDropdownToggle).not.toHaveBeenCalledWith(true)
  })

  it('preserves custom buttonLabel when disabled and clears tooltip/aria-describedby when drivers remain', () => {
    const { rerender } = render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1', 'user-2']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        buttonLabel="Register Driver"
      />
    )

    const disabledBtn = screen.getByRole('button', { name: /Register Driver/i })
    expect(disabledBtn).toHaveAttribute('aria-disabled', 'true')
    expect(disabledBtn).toHaveAttribute('aria-describedby')
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    rerender(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        buttonLabel="Register Driver"
      />
    )

    const enabledBtn = screen.getByRole('button', { name: /Register Driver/i })
    expect(enabledBtn).not.toHaveAttribute('aria-disabled')
    expect(enabledBtn).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('closes dropdown and stays closed when transitioning through all-registered back to available', async () => {
    const onDropdownToggle = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        onDropdownToggle={onDropdownToggle}
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    expect(screen.getByPlaceholderText('Search drivers...')).toBeInTheDocument()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(true)

    rerender(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1', 'user-2']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        onDropdownToggle={onDropdownToggle}
      />
    )

    expect(screen.queryByPlaceholderText('Search drivers...')).not.toBeInTheDocument()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(false)

    // Unregistering a driver must NOT unexpectedly pop the dropdown back open
    rerender(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={['user-1']}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        onDropdownToggle={onDropdownToggle}
      />
    )

    expect(screen.queryByPlaceholderText('Search drivers...')).not.toBeInTheDocument()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(false)
  })

  it('shows error message when action returns a failure message', async () => {
    const { adminRegisterDriver } = await import('@/app/actions')
    vi.mocked(adminRegisterDriver).mockResolvedValue({
      message: 'Driver already registered',
      timestamp: 1,
    })

    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Alice/i }))

    await waitFor(() => {
      expect(screen.getByText('Driver already registered')).toBeInTheDocument()
    })
  })

  it('shows generic error message when action throws', async () => {
    const { adminRegisterDriver } = await import('@/app/actions')
    vi.mocked(adminRegisterDriver).mockRejectedValue(new Error('Network error'))

    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Alice/i }))

    await waitFor(() => {
      expect(screen.getByText('Failed to register driver')).toBeInTheDocument()
    })
  })

  it('closes dropdown on Escape and notifies onDropdownToggle(false) on unmount', async () => {
    const onDropdownToggle = vi.fn()
    const user = userEvent.setup()
    const { unmount } = render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-1"
        onDropdownToggle={onDropdownToggle}
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    expect(screen.getByPlaceholderText('Search drivers...')).toBeInTheDocument()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(true)

    await user.keyboard('{Escape}')
    expect(screen.queryByPlaceholderText('Search drivers...')).not.toBeInTheDocument()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(false)

    // Reopen and unmount -> must notify false on unmount
    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    expect(onDropdownToggle).toHaveBeenLastCalledWith(true)
    unmount()
    expect(onDropdownToggle).toHaveBeenLastCalledWith(false)
  })

  it('uses a two-step driver -> car class flow on multi-class events and submits the selected class', async () => {
    const { adminRegisterDriver } = await import('@/app/actions')
    vi.mocked(adminRegisterDriver).mockResolvedValue({ message: 'Success', timestamp: 1 })

    const user = userEvent.setup()
    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="class-gt3"
        carClasses={[
          { id: 'class-gt3', name: 'GT3 Class', shortName: 'GT3' },
          { id: 'class-gtp', name: 'IMSA GTP', shortName: 'GTP' },
        ]}
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Alice/i }))

    // Should NOT submit immediately — transitions to Step 2 car class selection
    expect(adminRegisterDriver).not.toHaveBeenCalled()
    expect(screen.getByText('Select car class')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GTP/i })).toBeInTheDocument()

    // Back button returns to driver list
    await user.click(screen.getByRole('button', { name: /Back to driver list/i }))
    expect(screen.getByPlaceholderText('Search drivers...')).toBeInTheDocument()

    // Pick Alice again and choose GTP
    await user.click(screen.getByRole('button', { name: /Alice/i }))
    await user.click(screen.getByRole('button', { name: /GTP/i }))

    await waitFor(() => {
      expect(adminRegisterDriver).toHaveBeenCalledTimes(1)
    })
    const [, submittedFormData] = vi.mocked(adminRegisterDriver).mock.calls[0]
    expect(submittedFormData.get('userId')).toBe('user-1')
    expect(submittedFormData.get('carClassId')).toBe('class-gtp')
  })

  it('shows a car class search input when an event has more than 5 classes and passes chosen class to onSelectDriver', async () => {
    const onSelectDriver = vi.fn()
    const user = userEvent.setup()
    const manyClasses = [
      { id: 'c1', name: 'GT3 Class', shortName: 'GT3' },
      { id: 'c2', name: 'IMSA GTP', shortName: 'GTP' },
      { id: 'c3', name: 'LMP2 Prototype', shortName: 'LMP2' },
      { id: 'c4', name: 'GT4 Class', shortName: 'GT4' },
      { id: 'c5', name: 'TCR Touring', shortName: 'TCR' },
      { id: 'c6', name: 'Porsche Cup', shortName: 'PCup' },
    ]

    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="c1"
        carClasses={manyClasses}
        onSelectDriver={onSelectDriver}
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Bob/i }))

    const classSearch = screen.getByPlaceholderText('Search car classes...')
    await user.type(classSearch, 'porsche')

    expect(screen.queryByRole('button', { name: /GT3/i })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /PCup/i }))

    expect(onSelectDriver).toHaveBeenCalledWith(mockDrivers[1], 'c6')
  })

  it('registers in a single click without a class step when only one car class exists', async () => {
    const onSelectDriver = vi.fn()
    const user = userEvent.setup()

    render(
      <AdminDriverSearch
        raceId="race-1"
        registeredUserIds={[]}
        allDrivers={mockDrivers}
        defaultCarClassId="c1"
        carClasses={[{ id: 'c1', name: 'GT3 Class', shortName: 'GT3' }]}
        onSelectDriver={onSelectDriver}
      />
    )

    await user.click(screen.getByRole('button', { name: /Add Driver/i }))
    await user.click(screen.getByRole('button', { name: /Alice/i }))

    expect(onSelectDriver).toHaveBeenCalledWith(mockDrivers[0], 'c1')
  })
})
