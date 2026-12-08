import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ResultsTimeframeFilters from './ResultsTimeframeFilters'

const mockPush = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}))

describe('ResultsTimeframeFilters', () => {
  const availableYears = [2026, 2025]
  const availableSeasons = [
    { key: '2026-S4', label: '2026 S4', year: 2026, quarter: 4 },
    { key: '2026-S3', label: '2026 S3', year: 2026, quarter: 3 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders Rolling, All-Time, Year, iRacing Season in order and updates rolling window URLs', async () => {
    const user = userEvent.setup()

    render(
      <ResultsTimeframeFilters
        basePath="/hall-of-fame"
        timeframe="rolling"
        selectedRollingWindow="1y"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Rolling',
      'All-Time',
      'Year',
      'iRacing Season',
    ])
    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')

    const rollingSelect = screen.getByLabelText('Select rolling time period')
    expect(rollingSelect).toHaveValue('1y')
    expect(screen.queryByLabelText('Select calendar year')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Select iRacing season')).not.toBeInTheDocument()

    await user.selectOptions(rollingSelect, '3m')
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=rolling&rolling=3m')

    await user.selectOptions(rollingSelect, '2y')
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=rolling&rolling=2y')

    await user.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=all')

    await user.click(screen.getByRole('button', { name: 'Year' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=year&year=2026')

    await user.click(screen.getByRole('button', { name: 'iRacing Season' }))
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=season&season=2026-S4')
  })

  it('navigates to clean basePath when selecting default 1y rolling window on Trophy Room', async () => {
    const user = userEvent.setup()

    render(
      <ResultsTimeframeFilters
        basePath="/trophy-room"
        timeframe="rolling"
        selectedRollingWindow="6m"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    const rollingSelect = screen.getByLabelText('Select rolling time period')
    expect(rollingSelect).toHaveValue('6m')

    await user.selectOptions(rollingSelect, '1y')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room')
  })

  it('switches from All-Time back to Rolling cleanly and pushes ?timeframe=all from Year view', async () => {
    const user = userEvent.setup()

    const { rerender } = render(
      <ResultsTimeframeFilters
        basePath="/trophy-room"
        timeframe="all"
        selectedRollingWindow="1y"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Rolling' }))
    expect(mockPush).toHaveBeenCalledWith('/trophy-room')

    rerender(
      <ResultsTimeframeFilters
        basePath="/hall-of-fame"
        timeframe="year"
        selectedRollingWindow="1y"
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
    expect(mockPush).toHaveBeenCalledWith('/hall-of-fame?timeframe=all')
  })

  it('updates the URL when selecting a different iRacing season', async () => {
    const user = userEvent.setup()

    render(
      <ResultsTimeframeFilters
        basePath="/trophy-room"
        timeframe="season"
        selectedRollingWindow="1y"
        selectedYear={null}
        selectedSeasonKey="2026-S4"
        availableYears={availableYears}
        availableSeasons={availableSeasons}
      />
    )

    const seasonSelect = screen.getByLabelText('Select iRacing season')
    expect(seasonSelect).toHaveValue('2026-S4')

    await user.selectOptions(seasonSelect, '2026-S3')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=season&season=2026-S3')
  })

  it('disables Year and iRacing Season buttons when no data exists while keeping Rolling and All-Time enabled', () => {
    render(
      <ResultsTimeframeFilters
        basePath="/hall-of-fame"
        timeframe="rolling"
        selectedRollingWindow="1y"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={[]}
        availableSeasons={[]}
      />
    )

    expect(screen.getByRole('button', { name: 'Rolling' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'All-Time' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Year' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'iRacing Season' })).toBeDisabled()
  })

  it('preserves extraQueryParams and invokes onBeforeNavigate when switching timeframes or dropdown values', async () => {
    const user = userEvent.setup()
    const onBeforeNavigate = vi.fn()

    render(
      <ResultsTimeframeFilters
        basePath="/trophy-room"
        timeframe="rolling"
        selectedRollingWindow="1y"
        selectedYear={null}
        selectedSeasonKey={null}
        availableYears={availableYears}
        availableSeasons={availableSeasons}
        extraQueryParams={{ mine: '1', tier: 'silver', q: 'glen' }}
        onBeforeNavigate={onBeforeNavigate}
      />
    )

    await user.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(onBeforeNavigate).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=all&mine=1&tier=silver&q=glen')

    await user.selectOptions(screen.getByLabelText('Select rolling time period'), '3m')
    expect(onBeforeNavigate).toHaveBeenCalledTimes(2)
    expect(mockPush).toHaveBeenCalledWith(
      '/trophy-room?timeframe=rolling&rolling=3m&mine=1&tier=silver&q=glen'
    )

    await user.click(screen.getByRole('button', { name: 'Year' }))
    expect(onBeforeNavigate).toHaveBeenCalledTimes(3)
    expect(mockPush).toHaveBeenCalledWith(
      '/trophy-room?timeframe=year&year=2026&mine=1&tier=silver&q=glen'
    )
  })
})
