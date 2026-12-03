// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import EventFilters from './EventFilters'

const mockPush = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/events',
  useSearchParams: () => new URLSearchParams(),
}))

describe('EventFilters', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('disables Car Class and Racers dropdowns with explanatory tooltips when their option lists are empty', () => {
    render(<EventFilters carClasses={[]} racers={[]} currentFilters={{}} />)

    const carClassSelect = screen.getByLabelText('Car Class')
    expect(carClassSelect).toBeDisabled()
    expect(screen.getByRole('option', { name: 'No Classes' })).toBeInTheDocument()

    const racerButton = screen.getByRole('button', { name: 'Racers' })
    expect(racerButton).toBeDisabled()
    expect(racerButton).toHaveTextContent('No Racers')
    fireEvent.click(racerButton)
    expect(screen.queryByRole('checkbox', { name: /Unknown/i })).not.toBeInTheDocument()

    const tooltips = screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)
    expect(tooltips).toContain('No car classes available to filter.')
    expect(tooltips).toContain('No registered racers available to filter.')
  })

  it('enables Car Class and Racers dropdowns when options are available and omits empty-state tooltips', () => {
    render(
      <EventFilters
        carClasses={[{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3' }]}
        racers={[{ id: 'u-1', name: 'Alice' }]}
        currentFilters={{}}
      />
    )

    const carClassSelect = screen.getByLabelText('Car Class')
    expect(carClassSelect).not.toBeDisabled()
    expect(screen.getByRole('option', { name: 'All Classes' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'GT3' })).toBeInTheDocument()

    const racerButton = screen.getByRole('button', { name: 'Racers' })
    expect(racerButton).not.toBeDisabled()
    expect(racerButton).toHaveTextContent('All Racers')
    fireEvent.click(racerButton)
    expect(screen.getByLabelText('Alice')).toBeInTheDocument()

    const tooltips = screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)
    expect(tooltips).not.toContain('No car classes available to filter.')
    expect(tooltips).not.toContain('No registered racers available to filter.')
  })
})
