import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ImportRaceResultButton from './ImportRaceResultButton'
import ImportRaceResultModal from './ImportRaceResultModal'
import {
  importSubsessionResultAction,
  previewSubsessionResultAction,
} from './importRaceResultActions'
import type { SubsessionPreviewData } from './importRaceResultSchema'

vi.mock('./importRaceResultActions', () => ({
  previewSubsessionResultAction: vi.fn(),
  importSubsessionResultAction: vi.fn(),
}))

const SAMPLE_PREVIEW: SubsessionPreviewData = {
  subsessionId: 74123456,
  seriesId: 444,
  seriesName: 'iRacing Bathurst 12 Hour',
  sessionName: null,
  defaultEventName: 'iRacing Bathurst 12 Hour',
  trackName: 'Mount Panorama Circuit',
  trackConfig: 'Grand Prix',
  startTime: '2026-02-07T12:00:00.000Z',
  endTime: '2026-02-08T00:00:00.000Z',
  officialSession: true,
  eventStrengthOfField: 2450,
  eventLapsComplete: 312,
  raceDurationMins: 720,
  carsOverall: 42,
  iracingResultUrl:
    'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=74123456',
  teamEntries: [
    {
      iracingTeamId: -330963,
      teamName: 'Our Org Blue',
      matchedOrgTeamId: 'team-blue',
      matchedOrgTeamName: 'Our Org Blue',
      carClassId: 2708,
      carClassName: 'GT3 Class',
      carClassShortName: 'GT3',
      carName: 'Porsche 911 GT3 R (992)',
      finishPosition: 6,
      finishPositionInClass: 2,
      carsInClass: 22,
      carsOverall: 42,
      lapsComplete: 311,
      incidents: 18,
      reasonOut: 'Running',
      isDisqualified: false,
      isFinished: true,
      podiumTier: 'SILVER',
      dentistryAward: {
        tier: 'GOLD',
        incidentsPerHour: 1.5,
        incidents: 18,
        durationHours: 12,
      },
      alreadyImported: true,
      existingEventName: 'Bathurst 12h 2026',
      existingEventId: 'evt-bathurst',
      drivers: [
        {
          custId: 123456,
          displayName: 'Alex Racer',
          lapsComplete: 160,
          incidents: 8,
          linkedUserId: 'user-alex',
          linkedUserName: 'Alex (Planner)',
        },
        {
          custId: 123457,
          displayName: 'Jamie Stint',
          lapsComplete: 151,
          incidents: 10,
          linkedUserId: null,
          linkedUserName: null,
        },
      ],
    },
    {
      iracingTeamId: -999001,
      teamName: 'Historical Alumni Squad',
      matchedOrgTeamId: null,
      matchedOrgTeamName: null,
      carClassId: 4029,
      carClassName: 'GTP Class',
      carClassShortName: 'GTP',
      carName: 'BMW M Hybrid V8',
      finishPosition: 10,
      finishPositionInClass: 7,
      carsInClass: 20,
      carsOverall: 42,
      lapsComplete: 305,
      incidents: 42,
      reasonOut: 'Running',
      isDisqualified: false,
      isFinished: true,
      podiumTier: null,
      dentistryAward: {
        tier: 'BRONZE',
        incidentsPerHour: 3.5,
        incidents: 42,
        durationHours: 12,
      },
      alreadyImported: false,
      existingEventName: null,
      existingEventId: null,
      drivers: [
        {
          custId: 888001,
          displayName: 'Chris Alumni',
          lapsComplete: 305,
          incidents: 42,
          linkedUserId: null,
          linkedUserName: null,
        },
      ],
    },
  ],
  preselectedTeamIds: [-330963],
  plannerEvents: [
    {
      id: 'evt-bathurst',
      name: 'Bathurst 12h 2026',
      track: 'Mount Panorama Circuit',
      startTime: '2026-02-07T11:00:00.000Z',
      durationMins: 720,
      isSuggestedMatch: true,
    },
    {
      id: 'evt-short',
      name: 'Short 3h League Race',
      track: 'Mount Panorama Circuit',
      startTime: '2026-02-01T11:00:00.000Z',
      durationMins: 180,
      isSuggestedMatch: false,
    },
  ],
  suggestedEventId: 'evt-bathurst',
}

describe('ImportRaceResultModal & Button', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens from ImportRaceResultButton, focuses Subsession ID input, and closes on Escape restoring focus', async () => {
    const user = userEvent.setup()
    render(<ImportRaceResultButton />)

    const trigger = screen.getByRole('button', { name: /import race result/i })
    await user.click(trigger)

    const dialog = screen.getByRole('dialog', { name: /import race result/i })
    expect(dialog).toBeInTheDocument()

    const input = screen.getByLabelText(/iracing subsession id/i)
    expect(input).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('validates invalid Subsession ID inline without calling preview action', async () => {
    const user = userEvent.setup()
    render(<ImportRaceResultModal onClose={vi.fn()} />)

    await user.type(screen.getByLabelText(/iracing subsession id/i), 'not-a-number')
    await user.click(screen.getByRole('button', { name: /^preview$/i }))

    expect(screen.getByRole('alert')).toHaveTextContent(/valid positive numeric subsession id/i)
    expect(previewSubsessionResultAction).not.toHaveBeenCalled()
  })

  it('displays preview summary, Podium + Dentistry award badges, linked/unlinked drivers, and imports selected teams', async () => {
    const user = userEvent.setup()
    vi.mocked(previewSubsessionResultAction).mockResolvedValueOnce({
      success: true,
      preview: SAMPLE_PREVIEW,
    })
    vi.mocked(importSubsessionResultAction).mockResolvedValueOnce({
      success: true,
      subsessionId: 74123456,
      importedCount: 2,
      createdCount: 1,
      updatedCount: 1,
      driversCount: 3,
      eventName: 'League Bathurst Special',
      linkedEventId: 'evt-bathurst',
      results: [
        { iracingTeamId: -330963, teamName: 'Our Org Blue', created: false, driversCount: 2 },
        {
          iracingTeamId: -999001,
          teamName: 'Historical Alumni Squad',
          created: true,
          driversCount: 1,
        },
      ],
    })

    render(<ImportRaceResultModal onClose={vi.fn()} />)

    await user.type(screen.getByLabelText(/iracing subsession id/i), '74123456')
    await user.click(screen.getByRole('button', { name: /^preview$/i }))

    expect(await screen.findByText('iRacing Bathurst 12 Hour')).toBeInTheDocument()
    expect(screen.getByText(/Mount Panorama Circuit — Grand Prix/)).toBeInTheDocument()
    expect(screen.getByText('Official')).toBeInTheDocument()
    expect(screen.getByText('2,450 SOF')).toBeInTheDocument()
    const podiumBadge = screen.getByText(/Silver Podium · 2nd of 22 in GT3 Class/i)
    expect(podiumBadge).toBeInTheDocument()
    expect(podiumBadge).not.toHaveAttribute('aria-describedby')

    const goldDentistryBadge = screen.getByText('Gold Dentistry · 1.50x/hr')
    const bronzeDentistryBadge = screen.getByText('Bronze Dentistry · 3.50x/hr')
    expect(goldDentistryBadge).toBeInTheDocument()
    expect(bronzeDentistryBadge).toBeInTheDocument()
    expect(goldDentistryBadge).toHaveAttribute('tabIndex', '0')
    expect(bronzeDentistryBadge).toHaveAttribute('tabIndex', '0')
    const goldTooltipId = goldDentistryBadge.getAttribute('aria-describedby')
    const bronzeTooltipId = bronzeDentistryBadge.getAttribute('aria-describedby')
    expect(goldTooltipId).toBeTruthy()
    expect(bronzeTooltipId).toBeTruthy()
    expect(goldTooltipId).not.toBe(bronzeTooltipId)
    for (const id of [goldTooltipId!, bronzeTooltipId!]) {
      const tooltip = document.getElementById(id)
      expect(tooltip).toHaveAttribute('role', 'tooltip')
      expect(tooltip).toHaveTextContent(
        'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).'
      )
    }

    // Single criteria footnote rendered under the team list
    expect(
      screen.getAllByText(
        'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).',
        { selector: 'p' }
      )
    ).toHaveLength(1)

    expect(screen.getByText(/Already imported · will update/i)).toBeInTheDocument()
    expect(screen.getByText('Alex (Planner)')).toBeInTheDocument()
    expect(screen.getByText('Jamie Stint')).toBeInTheDocument()

    // Matched org team is pre-checked; unlinked team is unchecked
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeChecked()

    // Also select the historical unlinked team
    await user.click(checkboxes[1])
    expect(checkboxes[1]).toBeChecked()

    // Enter a custom event name override
    await user.type(screen.getByLabelText(/custom event name override/i), 'League Bathurst Special')

    // Click Import 2 Results
    await user.click(screen.getByRole('button', { name: /import 2 results/i }))

    await waitFor(() => {
      expect(importSubsessionResultAction).toHaveBeenCalledWith({
        subsessionId: 74123456,
        iracingTeamIds: [-330963, -999001],
        eventId: 'evt-bathurst',
        eventNameOverride: 'League Bathurst Special',
      })
    })

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(/Imported 2 race results for League Bathurst Special/i)
    expect(status).toHaveTextContent(/1 created, 1 updated/i)
    expect(screen.getByRole('link', { name: /view trophy room/i })).toHaveAttribute(
      'href',
      '/trophy-room'
    )
    expect(screen.getByRole('link', { name: /view hall of fame/i })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )
  })

  it('recalculates Dentistry badges cleanly when switching attached planner event duration', async () => {
    const user = userEvent.setup()
    vi.mocked(previewSubsessionResultAction).mockResolvedValueOnce({
      success: true,
      preview: SAMPLE_PREVIEW,
    })

    render(<ImportRaceResultModal onClose={vi.fn()} />)

    await user.type(screen.getByLabelText(/iracing subsession id/i), '74123456')
    await user.click(screen.getByRole('button', { name: /^preview$/i }))

    // 18x / 12h = 1.50x/hr -> Gold Dentistry under locked 2/3/4 cutoffs
    expect(await screen.findByText('Gold Dentistry · 1.50x/hr')).toBeInTheDocument()
    // 42x / 12h = 3.50x/hr -> Bronze Dentistry under locked 2/3/4 cutoffs
    expect(screen.getByText('Bronze Dentistry · 3.50x/hr')).toBeInTheDocument()

    // Switch to the 3h event: 18x / 3h = 6.0x/hr (not < 4.0, so no Dentistry award or footnote)
    await user.selectOptions(screen.getByLabelText(/attach to planner event/i), 'evt-short')
    expect(screen.queryByText(/Dentistry ·/i)).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Dentistry Awards celebrate clean driving/i, { selector: 'p' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/No Podium or Dentistry awards \(result is still saved to race history\)/i)
    ).toBeInTheDocument()
  })

  it('displays server errors from preview action', async () => {
    const user = userEvent.setup()
    vi.mocked(previewSubsessionResultAction).mockResolvedValueOnce({
      success: false,
      error: 'Subsession #12345 is not a team race (solo sessions cannot be imported).',
    })

    render(<ImportRaceResultModal onClose={vi.fn()} />)

    await user.type(screen.getByLabelText(/iracing subsession id/i), '12345')
    await user.click(screen.getByRole('button', { name: /^preview$/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/not a team race/i)
  })
})
