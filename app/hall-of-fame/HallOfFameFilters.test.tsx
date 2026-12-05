import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import HallOfFameFilters from './HallOfFameFilters'

const mockPush = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}))

describe('HallOfFameFilters', () => {
  const availableYears = [2026, 2025]
  const availableSeasons = [
    { key: '2026-S4', label: '2026 S4', year: 2026, quarter: 4 },
    { key: '2026-S3', label: '2026 S3', year: 2026, quarter: 3 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('switches between All-Time, Year, and iRacing Season via URL search params', async () => {
    const user = userEvent.setup()

    render(
      <HallOfFameFilters
        timeframe="all"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByLabelText('Select calendar year')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Select iRacing season')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Year' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=year&year=2026')

    await user.click(screen.getByRole('button', { name: 'iRacing Season' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=season&season=2026-S4')
  })

  it('updates the URL when selecting a different year or returning to All-Time', async () => {
    const user = userEvent.setup()

    render(
      <HallOfFameFilters
        timeframe="year"
        selectedYear={2026}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    const yearSelect = screen.getByLabelText('Select calendar year')
    expect(yearSelect).toHaveValue('2026')

    await user.selectOptions(yearSelect, '2025')
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=year&year=2025')

    await user.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame')
  })

  it('updates the URL when selecting a different iRacing season', async () => {
    const user = userEvent.setup()

    render(
      <HallOfFameFilters
        timeframe="season"
        selectedYear={null}
        selectedSeasonKey="2026-S4"
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    const seasonSelect = screen.getByLabelText('Select iRacing season')
    expect(seasonSelect).toHaveValue('2026-S4')

    await user.selectOptions(seasonSelect, '2026-S3')
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=season&season=2026-S3')
  })

  it('disables Year and iRacing Season buttons when no participations exist', () => {
    render(
      <HallOfFameFilters
        timeframe="all"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={[]}
        availableSeasons={[]}
      />
    )

    expect(screen.getByRole('button', { name: 'Year' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'iRacing Season' })).toBeDisabled()
  })
})
