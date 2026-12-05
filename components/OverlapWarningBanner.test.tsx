import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { TimeZoneProvider } from './TimeZoneProvider'
import OverlapWarningBanner from './OverlapWarningBanner'

describe('OverlapWarningBanner', () => {
  it('renders nothing when there are no overlapping races', () => {
    const { container } = render(<OverlapWarningBanner overlappingRaces={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders accessible warning banner with event name, formatted time range, and non-blocking hint for a single overlap', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <OverlapWarningBanner
          overlappingRaces={[
            {
              raceId: 'race-1',
              eventId: 'evt-1',
              eventName: 'Sebring 12hr - 2027 Season 1',
              startTime: '2027-01-03T22:00:00.000Z',
              endTime: '2027-01-04T10:00:00.000Z',
            },
          ]}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByRole('status', { name: /Schedule overlap warning/i })).toBeInTheDocument()
    expect(
      screen.getByText(/Schedule Overlap Warning — Overlaps with an existing registration/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Sebring 12hr')).toBeInTheDocument()
    expect(screen.getByText('1/3 • 10:00 PM – 1/4 • 10:00 AM UTC')).toBeInTheDocument()
    expect(
      screen.getByText(/You can still register if this overlap is intentional/i)
    ).toBeInTheDocument()
  })

  it('lists multiple overlapping races and adapts copy for already-registered variant', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <OverlapWarningBanner
          variant="registered"
          overlappingRaces={[
            {
              raceId: 'race-1',
              eventId: 'evt-1',
              eventName: 'Sebring 12hr',
              startTime: '2027-01-03T22:00:00.000Z',
              endTime: '2027-01-04T10:00:00.000Z',
            },
            {
              raceId: 'race-2',
              eventId: 'evt-2',
              eventName: 'Monza 3hr Sprint',
              startTime: '2027-01-04T02:00:00.000Z',
              endTime: '2027-01-04T05:00:00.000Z',
            },
          ]}
        />
      </TimeZoneProvider>
    )

    expect(
      screen.getByText(/Schedule Overlap — Also registered for 2 overlapping races/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Sebring 12hr')).toBeInTheDocument()
    expect(screen.getByText('Monza 3hr Sprint')).toBeInTheDocument()
    expect(screen.getByText('1/4 • 2:00 AM – 5:00 AM UTC')).toBeInTheDocument()
    expect(
      screen.queryByText(/You can still register if this overlap is intentional/i)
    ).not.toBeInTheDocument()
  })
})
