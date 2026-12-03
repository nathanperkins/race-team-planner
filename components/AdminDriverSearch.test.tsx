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
})
