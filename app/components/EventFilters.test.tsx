// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import EventFilters from './EventFilters'

const mockPush = vi.fn()
let mockSearchParams = new URLSearchParams()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/events',
  useSearchParams: () => mockSearchParams,
}))

describe('EventFilters', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSearchParams = new URLSearchParams()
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

  it('renders Sort By select with all 4 expected options and defaults to Date (Soonest)', () => {
    render(<EventFilters carClasses={[]} racers={[]} currentFilters={{}} />)

    const sortSelect = screen.getByLabelText('Sort By') as HTMLSelectElement
    expect(sortSelect.value).toBe('date')
    expect(Array.from(sortSelect.options).map((o) => [o.value, o.textContent])).toEqual([
      ['date', 'Date (Soonest)'],
      ['registrations', 'Most Registrations'],
      ['name', 'Name (A–Z)'],
      ['durationDesc', 'Duration (Longest)'],
    ])
    expect(screen.queryByRole('button', { name: /Clear Filters/i })).not.toBeInTheDocument()
  })

  it('updates sort query param while preserving active filter parameters', () => {
    mockSearchParams = new URLSearchParams('carClass=cc-1&name=sebring&eligible=true')

    render(
      <EventFilters
        carClasses={[{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3' }]}
        racers={[]}
        currentFilters={{ carClass: 'cc-1', name: 'sebring', eligible: 'true' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Sort By'), { target: { value: 'registrations' } })

    expect(mockPush).toHaveBeenCalledTimes(1)
    const pushedUrl = mockPush.mock.calls[0][0] as string
    expect(pushedUrl).toContain('/events?')
    const parsed = new URLSearchParams(pushedUrl.split('?')[1])
    expect(parsed.get('carClass')).toBe('cc-1')
    expect(parsed.get('name')).toBe('sebring')
    expect(parsed.get('eligible')).toBe('true')
    expect(parsed.get('sort')).toBe('registrations')
  })

  it('preserves active sort when updating another filter control', () => {
    mockSearchParams = new URLSearchParams('sort=durationDesc')

    render(
      <EventFilters
        carClasses={[{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3' }]}
        racers={[]}
        currentFilters={{ sort: 'durationDesc' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: 'cc-1' } })

    expect(mockPush).toHaveBeenCalledTimes(1)
    const pushedUrl = mockPush.mock.calls[0][0] as string
    const parsed = new URLSearchParams(pushedUrl.split('?')[1])
    expect(parsed.get('sort')).toBe('durationDesc')
    expect(parsed.get('carClass')).toBe('cc-1')
  })

  it('removes sort param cleanly when switching back to default Date (Soonest)', () => {
    mockSearchParams = new URLSearchParams('sort=name')

    render(<EventFilters carClasses={[]} racers={[]} currentFilters={{ sort: 'name' }} />)

    fireEvent.change(screen.getByLabelText('Sort By'), { target: { value: 'date' } })
    expect(mockPush).toHaveBeenCalledWith('/events')
  })

  it('counts non-default sort as active filter, shows Clear Filters, and resets on clear', () => {
    render(<EventFilters carClasses={[]} racers={[]} currentFilters={{ sort: 'durationDesc' }} />)

    const mobileToggle = screen.getByRole('button', { name: /^Filters/i })
    expect(mobileToggle).toHaveTextContent('1')

    const clearBtn = screen.getByRole('button', { name: /Clear Filters/i })
    fireEvent.click(clearBtn)
    expect(mockPush).toHaveBeenCalledWith('/events')
  })

  it('falls back safely to default sort without counting invalid sort values as active', () => {
    render(<EventFilters carClasses={[]} racers={[]} currentFilters={{ sort: 'not-a-sort' }} />)

    const sortSelect = screen.getByLabelText('Sort By') as HTMLSelectElement
    expect(sortSelect.value).toBe('date')
    expect(screen.queryByRole('button', { name: /Clear Filters/i })).not.toBeInTheDocument()
  })

  it('combines car classes sharing an alias into a single option and resolves member IDs or alias labels', () => {
    render(
      <EventFilters
        carClasses={[
          { id: 'cc-b', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
          { id: 'cc-a', name: 'IMSA23', shortName: 'IMSA23', alias: 'gt3' },
          { id: 'cc-c', name: 'Dallara P217', shortName: 'LMP2', alias: null },
        ]}
        racers={[]}
        currentFilters={{ carClass: 'cc-b' }}
      />
    )

    const carClassSelect = screen.getByLabelText('Car Class') as HTMLSelectElement
    expect(Array.from(carClassSelect.options).map((o) => [o.value, o.textContent])).toEqual([
      ['', 'All Classes'],
      ['cc-a', 'GT3'],
      ['cc-c', 'LMP2'],
    ])
    expect(carClassSelect.value).toBe('cc-a')
  })

  it('clears any expanded ?days param when selecting an explicit To date filter', () => {
    mockSearchParams = new URLSearchParams('carClass=cc-1&days=all')

    render(
      <EventFilters
        carClasses={[{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3' }]}
        racers={[]}
        currentFilters={{ carClass: 'cc-1' }}
      />
    )

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2099-08-31' } })

    expect(mockPush).toHaveBeenCalledTimes(1)
    const pushedUrl = mockPush.mock.calls[0][0] as string
    const parsed = new URLSearchParams(pushedUrl.split('?')[1])
    expect(parsed.get('carClass')).toBe('cc-1')
    expect(parsed.get('to')).toBe('2099-08-31')
    expect(parsed.has('days')).toBe(false)
  })

  it('preserves expanded ?days=60 when updating another filter such as Car Class', () => {
    mockSearchParams = new URLSearchParams('days=60&name=Endurance')

    render(
      <EventFilters
        carClasses={[{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3' }]}
        racers={[]}
        currentFilters={{ name: 'Endurance' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Car Class'), { target: { value: 'cc-1' } })

    expect(mockPush).toHaveBeenCalledTimes(1)
    const pushedUrl = mockPush.mock.calls[0][0] as string
    const parsed = new URLSearchParams(pushedUrl.split('?')[1])
    expect(parsed.get('carClass')).toBe('cc-1')
    expect(parsed.get('name')).toBe('Endurance')
    expect(parsed.get('days')).toBe('60')
  })
})
