// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import CarClassManagement from './CarClassManagement'

const mockGetAdminCarClasses = vi.fn()
const mockUpdateCarClassAlias = vi.fn()

vi.mock('./car-classes/actions', () => ({
  getAdminCarClasses: (...args: unknown[]) => mockGetAdminCarClasses(...args),
  updateCarClassAlias: (...args: unknown[]) => mockUpdateCarClassAlias(...args),
}))

describe('CarClassManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAdminCarClasses.mockResolvedValue([
      {
        id: 'cc-1',
        externalId: 2708,
        name: 'GT3 Class',
        shortName: 'GT3',
        alias: 'GT3',
        usageCount: 8,
        eventCount: 2,
        registrationCount: 4,
        raceTeamCount: 1,
        raceResultCount: 1,
      },
      {
        id: 'cc-2',
        externalId: 4011,
        name: 'IMSA23',
        shortName: 'IMSA23',
        alias: 'GT3',
        usageCount: 3,
        eventCount: 0,
        registrationCount: 0,
        raceTeamCount: 0,
        raceResultCount: 3,
      },
      {
        id: 'cc-3',
        externalId: 2523,
        name: 'Dallara P217',
        shortName: 'P217',
        alias: null,
        usageCount: 2,
        eventCount: 1,
        registrationCount: 1,
        raceTeamCount: 0,
        raceResultCount: 0,
      },
    ])
  })

  it('loads used car classes by default, shows combined indicators, and supports search + Show all toggle', async () => {
    render(<CarClassManagement />)

    await waitFor(() => {
      expect(screen.getByText('Original: GT3 Class')).toBeInTheDocument()
    })

    expect(mockGetAdminCarClasses).toHaveBeenCalledWith({ includeUnused: false })
    expect(screen.getAllByText('Combined (2 classes)')).toHaveLength(2)
    expect(screen.getByText('8 uses')).toBeInTheDocument()

    // Search filters by original name while preserving combined count across full loaded set
    const searchInput = screen.getByLabelText('Search car classes')
    fireEvent.change(searchInput, { target: { value: 'IMSA23' } })
    expect(screen.getByText('Original: IMSA23')).toBeInTheDocument()
    expect(screen.queryByText('Original: GT3 Class')).not.toBeInTheDocument()
    expect(screen.getByText('Combined (2 classes)')).toBeInTheDocument()

    // Search with no matches shows search empty state
    fireEvent.change(searchInput, { target: { value: 'NonexistentClass' } })
    expect(screen.getByText('No car classes match your search.')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Clear car class search'))
    expect(screen.getByText('Original: IMSA23')).toBeInTheDocument()

    // Toggle "Show all classes"
    fireEvent.click(screen.getByLabelText('Show all classes'))
    await waitFor(() => {
      expect(mockGetAdminCarClasses).toHaveBeenLastCalledWith({ includeUnused: true })
    })
  })

  it('saves and clears an alias inline with status feedback', async () => {
    mockUpdateCarClassAlias
      .mockResolvedValueOnce({
        id: 'cc-3',
        externalId: 2523,
        name: 'Dallara P217',
        shortName: 'P217',
        alias: 'LMP2',
      })
      .mockResolvedValueOnce({
        id: 'cc-3',
        externalId: 2523,
        name: 'Dallara P217',
        shortName: 'P217',
        alias: null,
      })

    render(<CarClassManagement />)

    const p217Input = await screen.findByLabelText('Alias for Dallara P217')
    fireEvent.change(p217Input, { target: { value: 'LMP2' } })
    fireEvent.keyDown(p217Input, { key: 'Enter' })

    await waitFor(() => {
      expect(mockUpdateCarClassAlias).toHaveBeenCalledWith('cc-3', 'LMP2')
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saved alias "LMP2" for Dallara P217.')

    const clearButtons = screen.getAllByRole('button', { name: 'Clear' })
    fireEvent.click(clearButtons[clearButtons.length - 1])

    await waitFor(() => {
      expect(mockUpdateCarClassAlias).toHaveBeenLastCalledWith('cc-3', null)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Cleared alias for Dallara P217.')
  })

  it('shows error alert preserving draft on save failure, reverts draft on Escape, and keeps Save disabled on whitespace-only edits', async () => {
    mockUpdateCarClassAlias.mockRejectedValueOnce(new Error('Validation failed'))

    render(<CarClassManagement />)

    const p217Input = (await screen.findByLabelText('Alias for Dallara P217')) as HTMLInputElement
    const saveButtons = screen.getAllByRole('button', { name: 'Save' })
    const p217SaveBtn = saveButtons[2]

    // Whitespace-only draft on unaliased class keeps Save disabled
    fireEvent.change(p217Input, { target: { value: '   ' } })
    expect(p217SaveBtn).toBeDisabled()

    // Typing a real draft enables Save; Escape reverts back to saved value
    fireEvent.change(p217Input, { target: { value: 'LMP2' } })
    expect(p217SaveBtn).not.toBeDisabled()
    fireEvent.keyDown(p217Input, { key: 'Escape' })
    expect(p217Input.value).toBe('')
    expect(p217SaveBtn).toBeDisabled()

    // Save failure renders role="alert" and preserves user's draft
    fireEvent.change(p217Input, { target: { value: 'Prototype' } })
    fireEvent.click(p217SaveBtn)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Validation failed')
    })
    expect(p217Input.value).toBe('Prototype')
  })

  it('renders error alert when initial load fails and empty-use message when no classes are in use', async () => {
    mockGetAdminCarClasses.mockRejectedValueOnce(new Error('DB offline'))
    const { unmount } = render(<CarClassManagement />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('DB offline')
    })
    unmount()

    mockGetAdminCarClasses.mockResolvedValueOnce([])
    render(<CarClassManagement />)
    await waitFor(() => {
      expect(
        screen.getByText(
          'No car classes are currently in use. Enable "Show all classes" to view all synced iRacing classes.'
        )
      ).toBeInTheDocument()
    })
  })
})
