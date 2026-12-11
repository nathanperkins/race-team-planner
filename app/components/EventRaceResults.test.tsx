import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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
    incidents: 14, // 2.33x/hr -> Silver Dentistry under 2/3/4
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
        incidents: 7,
        user: { id: 'u-1', name: 'Alice Planner' },
      },
      {
        id: 'rrd-2',
        custId: 1002,
        displayName: 'Bob Unlinked',
        lapsComplete: 100,
        incidents: 7,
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

  it('renders both Podium Trophy and graduated Dentistry Award badges for clean finishes without preview bars', () => {
    const { unmount } = render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult({ incidents: 2 })]} />
      </TimeZoneProvider>
    )

    expect(screen.queryByTestId('event-dentistry-preview-bar')).not.toBeInTheDocument()
    expect(screen.getByText('Verified Race Results')).toBeInTheDocument()
    expect(screen.getByText('APEX Blue')).toBeInTheDocument()
    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('1st of 18 in GT3')).toBeInTheDocument()
    const goldDentistryBadge = screen.getByText(/Gold Dentistry · 0\.33x\/hr \(2x in 6h\)/)
    expect(goldDentistryBadge).toBeInTheDocument()
    expect(goldDentistryBadge).toHaveAttribute('tabIndex', '0')
    const tooltipId = goldDentistryBadge.getAttribute('aria-describedby')
    expect(tooltipId).toBeTruthy()
    const tooltip = document.getElementById(tooltipId!)
    expect(tooltip).toHaveAttribute('role', 'tooltip')
    expect(tooltip).toHaveTextContent(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).'
    )

    // Footer explanation appears when at least one result earned a Dentistry Award
    expect(
      screen.getByText(
        'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).',
        { selector: 'p' }
      )
    ).toBeInTheDocument()

    expect(screen.getByText('1st')).toBeInTheDocument()
    expect(screen.getByText('out of 18 cars')).toBeInTheDocument()
    expect(screen.getByText('P2')).toBeInTheDocument()
    expect(screen.getByText('of 45')).toBeInTheDocument()
    expect(screen.getByText('2,450')).toBeInTheDocument()
    expect(screen.getByText('210')).toBeInTheDocument()
    expect(screen.getByText('2x')).toBeInTheDocument()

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
    unmount()

    // Borderline 14x in 6h = 2.33x/hr -> Silver Dentistry under locked 2/3/4 cutoffs
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult()]} />
      </TimeZoneProvider>
    )
    expect(screen.getByText(/Silver Dentistry · 2\.33x\/hr \(14x in 6h\)/)).toBeInTheDocument()
  })

  it('renders Dentistry-only non-podium finish with Dentistry tooltip and footer but no podium badge', () => {
    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults
          raceResults={[makeResult({ finishPosition: 12, finishPositionInClass: 6, incidents: 2 })]}
        />
      </TimeZoneProvider>
    )

    const dentistryBadge = screen.getByText(/Gold Dentistry · 0\.33x\/hr \(2x in 6h\)/)
    expect(dentistryBadge).toBeInTheDocument()
    expect(dentistryBadge).toHaveAttribute('aria-describedby')
    expect(screen.queryByText(/of 18 in GT3/)).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).',
        { selector: 'p' }
      )
    ).toBeInTheDocument()
  })

  it('renders Podium-only high-incident finish and null-duration finish without Dentistry badge, tooltip, or footer', () => {
    const podiumOnly = makeResult({
      id: 'rr-podium-only',
      teamName: 'APEX Gold',
      finishPosition: 1,
      finishPositionInClass: 1,
      incidents: 40, // 6.67x/hr -> no Dentistry
    })
    const nullDuration = makeResult({
      id: 'rr-null-duration',
      teamName: 'APEX White',
      finishPosition: 8,
      finishPositionInClass: 5,
      incidents: 0,
      raceDurationMins: null,
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[podiumOnly, nullDuration]} />
      </TimeZoneProvider>
    )

    const podiumBadge = screen.getByText('1st of 18 in GT3')
    expect(podiumBadge).toBeInTheDocument()
    expect(podiumBadge).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('assigns distinct tooltip IDs across multiple Dentistry results while rendering a single footer', () => {
    const teamA = makeResult({
      id: 'rr-clean-a',
      teamName: 'APEX Red',
      incidents: 2, // Gold Dentistry
    })
    const teamB = makeResult({
      id: 'rr-clean-b',
      teamName: 'APEX Blue',
      finishPosition: 5,
      finishPositionInClass: 4,
      incidents: 14, // Silver Dentistry
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[teamA, teamB]} />
      </TimeZoneProvider>
    )

    const badgeA = screen.getByText(/Gold Dentistry · 0\.33x\/hr \(2x in 6h\)/)
    const badgeB = screen.getByText(/Silver Dentistry · 2\.33x\/hr \(14x in 6h\)/)
    const idA = badgeA.getAttribute('aria-describedby')
    const idB = badgeB.getAttribute('aria-describedby')
    expect(idA).toBeTruthy()
    expect(idB).toBeTruthy()
    expect(idA).not.toBe(idB)
    expect(document.getElementById(idA!)).toHaveAttribute('role', 'tooltip')
    expect(document.getElementById(idB!)).toHaveAttribute('role', 'tooltip')

    const footnotes = screen.getAllByText(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).',
      { selector: 'p' }
    )
    expect(footnotes).toHaveLength(1)
  })

  it('renders regular non-award finish, DNF, and DQ without award badges or Dentistry footer', () => {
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
    const dq = makeResult({
      id: 'rr-dq',
      teamName: 'APEX Black',
      finishPosition: 28,
      finishPositionInClass: 1,
      incidents: 0,
      isFinished: true,
      isDisqualified: true,
      reasonOut: 'Incident limit',
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[regular, dnf, dq]} />
      </TimeZoneProvider>
    )

    expect(screen.getByText('3 Results')).toBeInTheDocument()
    expect(screen.getByText('APEX Silver')).toBeInTheDocument()
    expect(screen.getByText('APEX Red')).toBeInTheDocument()
    expect(screen.getByText('APEX Black')).toBeInTheDocument()
    expect(screen.getByText('DNF · Disconnected')).toBeInTheDocument()
    expect(screen.getByText('Disqualified · Incident limit')).toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(screen.queryByText('1st of 18 in GT3')).not.toBeInTheDocument()
  })
})
