import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import { ADMIN_PREVIEW_STORAGE_KEY } from '@/lib/admin-preview'
import EventRaceResults, { type EventRaceResultItem } from './EventRaceResults'

vi.mock('lucide-react', () => ({
  ExternalLink: () => <span data-testid="icon-external-link" />,
  RotateCcw: () => <span data-testid="icon-rotate-ccw" />,
  Sparkles: () => <span data-testid="icon-sparkles" />,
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
    incidents: 8, // 1.33x/hr -> Silver Dentistry under 1/3/5, Gold under 2/4/6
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
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('omits the results section gracefully when no race results exist', () => {
    const { container } = render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[]} />
      </TimeZoneProvider>
    )

    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId('event-race-results')).not.toBeInTheDocument()
  })

  it('renders Podium Trophy only for non-admins and NEVER displays Dentistry Awards (empty or populated localStorage)', () => {
    const { unmount } = render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult({ incidents: 2 })]} isAdmin={false} />
      </TimeZoneProvider>
    )
    expect(screen.queryByTestId('event-dentistry-preview-bar')).not.toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
    unmount()

    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showHallOfFameAndTrophyRoom: true,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 2, silver: 4, bronze: 6 },
      })
    )

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult({ incidents: 2 })]} isAdmin={false} />
      </TimeZoneProvider>
    )

    expect(screen.getByText('Verified Race Results')).toBeInTheDocument()
    expect(screen.getByText('APEX Blue')).toBeInTheDocument()
    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('1st of 18 in GT3')).toBeInTheDocument()
    expect(screen.queryByTestId('event-dentistry-preview-bar')).not.toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/)).not.toBeInTheDocument()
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
  })

  it('shows Local Admin Preview bar and Dentistry badge by default for admins, updates live on cutoff change, and allows toggling off', async () => {
    const user = userEvent.setup()

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <EventRaceResults raceResults={[makeResult()]} isAdmin={true} />
      </TimeZoneProvider>
    )

    expect(screen.getByTestId('event-dentistry-preview-bar')).toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: /enable dentistry awards preview/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    // 8x in 6h = 1.33x/hr -> Silver Dentistry under default 1/3/5 immediately
    expect(screen.getByText(/Silver Dentistry · 1\.33x\/hr \(8x in 6h\)/)).toBeInTheDocument()

    // Raise Gold cutoff to 2 -> promotes live to Gold Dentistry!
    const goldInput = screen.getByLabelText(/gold dentistry cutoff/i)
    fireEvent.change(goldInput, { target: { value: '2' } })
    expect(screen.getByText(/Gold Dentistry · 1\.33x\/hr \(8x in 6h\)/)).toBeInTheDocument()

    // Reset restores 1/3/5 -> back to Silver Dentistry
    await user.click(screen.getByRole('button', { name: /reset \(1x \/ 3x \/ 5x\)/i }))
    expect(screen.getByText(/Silver Dentistry · 1\.33x\/hr \(8x in 6h\)/)).toBeInTheDocument()

    // Admin can still toggle Dentistry preview OFF locally
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText(/Dentistry ·/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/gold dentistry cutoff/i)).not.toBeInTheDocument()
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
