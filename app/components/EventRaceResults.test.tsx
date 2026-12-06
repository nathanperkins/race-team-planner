import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import EventRaceResults, { type EventRaceResultItem } from './EventRaceResults'

vi.mock('lucide-react', () => ({
  ExternalLink: () => <span data-testid="icon-external-link" />,
  Trophy: () => <span data-testid="icon-trophy" />,
}))

function makeResult(overrides: Partial<EventRaceResultItem> = {}): EventRaceResultItem {
  return {
    id: 'rr-1',
    subsessionId: 80123456,
    iracingTeamId: -330963,
    raceId: 'race-1',
    eventId: 'evt-1',
    eventName: 'Watkins Glen 6 Hours',
    seriesName: 'iRacing Special Events',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    teamName: 'APEX Blue',
    startTime: new Date('2026-06-20T12:00:00Z'),
    raceDurationMins: 360,
    finishPosition: 2,
    finishPositionInClass: 1,
    carsInClass: 18,
    carsOverall: 45,
    strengthOfField: 2450,
    lapsComplete: 210,
    incidents: 8,
    reasonOut: 'Running',
    isDisqualified: false,
    isFinished: true,
    isOfficial: true,
    drivers: [
      {
        id: 'rrd-1',
        custId: 1001,
        displayName: 'Alice iRacing',
        lapsComplete: 110,
        incidents: 4,
        user: { id: 'u-1', name: 'Alice Planner' },
      },
      {
        id: 'rrd-2',
        custId: 1002,
        displayName: 'Bob Unlinked',
        lapsComplete: 100,
        incidents: 4,
        user: null,
      },
    ],
    ...overrides,
  }
}

describe('EventRaceResults', () => {
  it('omits the results section gracefully when no race results exist', () => {
    const { container } = render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[]} />
      </TimeZoneProvider>
    )

    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId('event-race-results')).not.toBeInTheDocument()
  })

  it('renders verified results with Podium Trophy, Dentistry Award, metrics, drivers, and official iRacing link', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult()]} />
      </TimeZoneProvider>
    )

    expect(screen.getByText('Verified Race Results')).toBeInTheDocument()
    expect(screen.getByText('APEX Blue')).toBeInTheDocument()
    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('1st of 18 in GT3')).toBeInTheDocument()
    expect(screen.getByText(/Gold Dentistry · 1\.33x\/hr \(8x in 6h\)/)).toBeInTheDocument()
    expect(screen.getByText('1st')).toBeInTheDocument()
    expect(screen.getByText('out of 18 cars')).toBeInTheDocument()
    expect(screen.getByText('P2')).toBeInTheDocument()
    expect(screen.getByText('of 45')).toBeInTheDocument()
    expect(screen.getByText('2,450')).toBeInTheDocument()
    expect(screen.getByText('210')).toBeInTheDocument()
    expect(screen.getByText('8x')).toBeInTheDocument()

    // Planner name preferred over iRacing displayName when linked
    expect(screen.getByText('Alice Planner')).toBeInTheDocument()
    expect(screen.queryByText('Alice iRacing')).not.toBeInTheDocument()
    expect(screen.getByText('Bob Unlinked')).toBeInTheDocument()

    const link = screen.getByRole('link', { name: /iRacing Result/i })
    expect(link).toHaveAttribute(
      'href',
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=80123456'
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('renders regular non-award finish and DNF/DQ without award badges', () => {
    const regular = makeResult({
      id: 'rr-regular',
      teamName: 'APEX Silver',
      finishPosition: 14,
      finishPositionInClass: 7,
      incidents: 42,
    })
    const dnf = makeResult({
      id: 'rr-dnf',
      teamName: 'APEX Red',
      finishPosition: 30,
      finishPositionInClass: 1,
      incidents: 0,
      isFinished: false,
      reasonOut: 'Disconnected',
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[regular, dnf]} />
      </TimeZoneProvider>
    )

    expect(screen.getByText('2 Results')).toBeInTheDocument()
    expect(screen.getByText('APEX Silver')).toBeInTheDocument()
    expect(screen.getByText('APEX Red')).toBeInTheDocument()
    expect(screen.getByText('DNF · Disconnected')).toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    expect(screen.queryByText('1st of 18 in GT3')).not.toBeInTheDocument()
  })
})
