import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import MergeEventModal from './MergeEventModal'
import type { MergeEventCandidate } from './mergeEventActions'

const mockGetMergeTargetEvents = vi.hoisted(() => vi.fn())
const mockMergeCustomEventIntoSyncedEvent = vi.hoisted(() => vi.fn())

vi.mock('./mergeEventActions', () => ({
  getMergeTargetEvents: mockGetMergeTargetEvents,
  mergeCustomEventIntoSyncedEvent: mockMergeCustomEventIntoSyncedEvent,
}))

const mockSourceEvent: MergeEventCandidate = {
  id: 'src_evt_1',
  name: 'Manual Daytona 24',
  track: 'Daytona',
  trackConfig: null,
  startTime: '2026-07-11T12:00:00.000Z',
  endTime: '2026-07-12T12:00:00.000Z',
  externalId: null,
  discordTeamsThreadId: 'src-event-thread',
  discordTeamThreads: { 'src-r1': { 'team-1': 'src-team-thread' } },
  carClasses: [
    { id: 'src-gt3', externalId: -1, name: 'GT3', shortName: 'GT3' },
    { id: 'src-mystery', externalId: -2, name: 'Custom Proto', shortName: 'PROTO' },
  ],
  races: [
    {
      id: 'src-r1',
      startTime: '2026-07-11T12:00:00.000Z',
      endTime: '2026-07-12T12:00:00.000Z',
      teamsAssigned: true,
      maxDriversPerTeam: 4,
      teamAssignmentStrategy: 'BALANCED_IRATING',
      registrations: [
        {
          id: 'sreg-1',
          userId: 'u-alice',
          manualDriverId: null,
          teamId: 'team-1',
          carClassId: 'src-gt3',
          driverName: 'Alice',
          notes: null,
        },
        {
          id: 'sreg-2',
          userId: 'u-bob',
          manualDriverId: null,
          teamId: null,
          carClassId: 'src-mystery',
          driverName: 'Bob',
          notes: null,
        },
      ],
    },
  ],
}

const mockTargetEvent: MergeEventCandidate = {
  id: 'tgt_evt_1',
  name: 'iRacing Daytona 24',
  track: 'Daytona International Speedway',
  trackConfig: 'Road Course',
  startTime: '2026-07-11T12:00:00.000Z',
  endTime: '2026-07-12T12:00:00.000Z',
  externalId: 'ir-daytona-24',
  discordTeamsThreadId: 'tgt-event-thread',
  discordTeamThreads: {},
  carClasses: [
    { id: 'tgt-gt3', externalId: 100, name: 'GT3 Class', shortName: 'GT3' },
    { id: 'tgt-gtp', externalId: 200, name: 'IMSA GTP', shortName: 'GTP' },
  ],
  races: [
    {
      id: 'tgt-r1',
      startTime: '2026-07-11T12:00:00.000Z',
      endTime: '2026-07-12T12:00:00.000Z',
      teamsAssigned: false,
      maxDriversPerTeam: null,
      teamAssignmentStrategy: 'BALANCED_IRATING',
      registrations: [
        {
          id: 'treg-1',
          userId: 'u-alice',
          manualDriverId: null,
          teamId: null,
          carClassId: 'tgt-gt3',
          driverName: 'Alice',
          notes: null,
        },
      ],
    },
  ],
}

function renderModal(overrides: Partial<React.ComponentProps<typeof MergeEventModal>> = {}) {
  const onClose = overrides.onClose ?? vi.fn()
  const onMerged = overrides.onMerged ?? vi.fn()
  return {
    onClose,
    onMerged,
    ...render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MergeEventModal
          sourceEventId="src_evt_1"
          sourceEventName="Manual Daytona 24"
          onClose={onClose}
          onMerged={onMerged}
          {...overrides}
        />
      </TimeZoneProvider>
    ),
  }
}

describe('MergeEventModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMergeTargetEvents.mockResolvedValue({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [mockTargetEvent],
      discordGuildId: 'guild-123',
      teamNamesById: { 'team-1': 'Team Red' },
    })
    mockMergeCustomEventIntoSyncedEvent.mockResolvedValue({
      success: true,
      targetEventId: 'tgt_evt_1',
      targetEventName: 'iRacing Daytona 24',
      movedRegistrations: 1,
      deduplicatedRegistrations: 1,
      deletedOrphanClasses: 2,
      discordRefreshed: true,
    })
  })

  it('loads target events, shows auto-matched vs required car classes, and displays duplicate and Discord thread warnings', async () => {
    renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText('Target synced event')).toBeInTheDocument()
    })

    // Source manual event summary banner shows name, track, date range, and timeslot count
    const sourceBanner = screen.getByLabelText('Manual event details')
    expect(sourceBanner).toHaveTextContent('Manual Daytona 24')
    expect(sourceBanner).toHaveTextContent('Daytona')
    expect(sourceBanner).toHaveTextContent(/7\/11.*7\/12.*UTC/)
    expect(sourceBanner).toHaveTextContent('1 timeslot')

    // GT3 is auto-matched; PROTO requires explicit admin selection
    expect(screen.getByText('Auto-matched')).toBeInTheDocument()
    expect(screen.getByText('Required')).toBeInTheDocument()

    // Duplicate conflict for Alice is listed
    expect(screen.getByText(/1 duplicate driver conflict/i)).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()

    // Both events have Discord threads -> selector displayed defaulting to manual thread with clickable links
    expect(
      screen.getByText(/Both events already have a Discord discussion thread/i)
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Keep manual event thread/i })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Keep synced event thread/i })).not.toBeChecked()
    expect(
      screen.getByRole('link', { name: /Open manual event discussion thread in Discord/i })
    ).toHaveAttribute('href', 'https://discord.com/channels/guild-123/src-event-thread')
    expect(
      screen.getByRole('link', { name: /Open synced event discussion thread in Discord/i })
    ).toHaveAttribute('href', 'https://discord.com/channels/guild-123/tgt-event-thread')
    // Non-colliding team thread also displays with team name and clickable link
    expect(
      screen.getByRole('link', { name: /Open thread for Team Red in Discord/i })
    ).toHaveAttribute('href', 'https://discord.com/channels/guild-123/src-team-thread')

    // Merge button is disabled until unmapped PROTO class is mapped
    expect(screen.getByRole('button', { name: /Merge Event/i })).toBeDisabled()
  })

  it('enables merge after mapping required class, requires destructive confirmation, respects Escape precedence, and calls onMerged', async () => {
    const user = userEvent.setup()
    const { onClose, onMerged } = renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText('Target car class for PROTO')).toBeInTheDocument()
    })

    // Select target class for PROTO
    await user.selectOptions(screen.getByLabelText('Target car class for PROTO'), 'tgt-gtp')

    const mergeButton = screen.getByRole('button', { name: /Merge Event/i })
    expect(mergeButton).toBeEnabled()

    // Click Merge -> destructive WarningDialog opens with dropped Discord thread count
    await user.click(mergeButton)
    const confirmDialog = screen.getByRole('dialog', { name: 'Merge & Delete Manual Event?' })
    expect(confirmDialog).toBeInTheDocument()
    expect(confirmDialog).toHaveTextContent(/redirect & close 1 dropped Discord thread/i)

    // Pressing Escape closes the WarningDialog, NOT the MergeEventModal
    await user.keyboard('{Escape}')
    expect(
      screen.queryByRole('dialog', { name: 'Merge & Delete Manual Event?' })
    ).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    // Re-open confirmation and confirm
    await user.click(mergeButton)
    await user.click(screen.getByRole('button', { name: 'Merge & Delete' }))

    await waitFor(() => {
      expect(mockMergeCustomEventIntoSyncedEvent).toHaveBeenCalledWith({
        sourceEventId: 'src_evt_1',
        targetEventId: 'tgt_evt_1',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { 'src-gt3': 'tgt-gt3', 'src-mystery': 'tgt-gtp' },
        keptEventThreadId: 'src-event-thread',
      })
    })
    expect(onMerged).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, targetEventId: 'tgt_evt_1' })
    )
  })

  it('lets admins choose synced threads for colliding event and team threads and submits both choices', async () => {
    const user = userEvent.setup()
    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [
        {
          ...mockTargetEvent,
          discordTeamThreads: { 'tgt-r1': { 'team-1': 'tgt-team-thread' } },
        },
      ],
      discordGuildId: 'guild-123',
      teamNamesById: { 'team-1': 'Team Red' },
    })

    renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText('Target car class for PROTO')).toBeInTheDocument()
    })

    // Both event and team thread collisions appear in Step 4 (Choose Discord Threads) and default to manual thread
    const step4Section = screen
      .getByRole('heading', { name: '4. Choose Discord Threads' })
      .closest('div')?.parentElement
    const step5Section = screen
      .getByRole('heading', { name: '5. Merge Summary Preview' })
      .closest('div')
    expect(step4Section).toBeTruthy()
    expect(step5Section).toBeTruthy()
    expect(step5Section!.querySelectorAll('input, select')).toHaveLength(0)

    expect(screen.getByRole('radio', { name: /Keep manual event thread/i })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Keep manual team thread/i })).toBeChecked()
    expect(step5Section).toHaveTextContent(/Keep manual thread \(Manual Daytona 24\)/i)
    expect(step5Section).toHaveTextContent(/Team Red:.*Keep manual team thread/i)
    expect(
      screen.getByRole('link', { name: /Open manual thread for Team Red in Discord/i })
    ).toHaveAttribute('href', 'https://discord.com/channels/guild-123/src-team-thread')
    expect(
      screen.getByRole('link', { name: /Open synced thread for Team Red in Discord/i })
    ).toHaveAttribute('href', 'https://discord.com/channels/guild-123/tgt-team-thread')

    // Switch both to keep synced threads -> read-only Step 5 summary updates immediately
    await user.click(screen.getByRole('radio', { name: /Keep synced event thread/i }))
    await user.click(screen.getByRole('radio', { name: /Keep synced team thread/i }))
    expect(step5Section).toHaveTextContent(/Keep synced thread \(iRacing Daytona 24\)/i)
    expect(step5Section).toHaveTextContent(/Team Red:.*Keep synced team thread/i)
    await user.selectOptions(screen.getByLabelText('Target car class for PROTO'), 'tgt-gtp')

    await user.click(screen.getByRole('button', { name: /Merge Event/i }))
    const confirmDialog = screen.getByRole('dialog', { name: 'Merge & Delete Manual Event?' })
    expect(confirmDialog).toHaveTextContent(/redirect & close 2 dropped Discord threads/i)

    await user.click(screen.getByRole('button', { name: 'Merge & Delete' }))

    await waitFor(() => {
      expect(mockMergeCustomEventIntoSyncedEvent).toHaveBeenCalledWith({
        sourceEventId: 'src_evt_1',
        targetEventId: 'tgt_evt_1',
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { 'src-gt3': 'tgt-gt3', 'src-mystery': 'tgt-gtp' },
        keptEventThreadId: 'tgt-event-thread',
        keptTeamThreadIds: { 'tgt-r1:team-1': 'tgt-team-thread' },
      })
    })
  })

  it('re-queries targets when Show all events toggle is changed and updates hint text', async () => {
    const user = userEvent.setup()
    renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText(/Show all events/i)).toBeInTheDocument()
    })
    expect(mockGetMergeTargetEvents).toHaveBeenCalledWith('src_evt_1', { showAll: false })
    expect(
      screen.getByText(/Showing synced events within ±3 days of this manual event/i)
    ).toBeInTheDocument()

    await user.click(screen.getByLabelText(/Show all events/i))

    await waitFor(() => {
      expect(mockGetMergeTargetEvents).toHaveBeenCalledWith('src_evt_1', { showAll: true })
    })
    expect(
      await screen.findByText(/Showing all 1 synced event, ordered closest by date/i)
    ).toBeInTheDocument()
  })

  it('shows a helpful ±3 days empty state with a Show all synced events quick-action button', async () => {
    const user = userEvent.setup()
    mockGetMergeTargetEvents
      .mockResolvedValueOnce({
        success: true,
        sourceEvent: mockSourceEvent,
        targets: [],
      })
      .mockResolvedValueOnce({
        success: true,
        sourceEvent: mockSourceEvent,
        targets: [mockTargetEvent],
      })

    renderModal()

    expect(
      await screen.findByText(
        /No synced iRacing events were found within ±3 days of this manual event/i
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Show all events/i)).not.toBeChecked()

    const showAllButton = screen.getByRole('button', { name: /Show all synced events/i })
    await user.click(showAllButton)

    await waitFor(() => {
      expect(mockGetMergeTargetEvents).toHaveBeenCalledWith('src_evt_1', { showAll: true })
    })
    expect(screen.getByLabelText(/Show all events/i)).toBeChecked()
    expect(await screen.findByLabelText('Target synced event')).toBeInTheDocument()
  })

  it('shows a sync hint without the Show all synced events button when showAll is enabled and targets remain empty', async () => {
    const user = userEvent.setup()
    mockGetMergeTargetEvents
      .mockResolvedValueOnce({
        success: true,
        sourceEvent: mockSourceEvent,
        targets: [],
      })
      .mockResolvedValueOnce({
        success: true,
        sourceEvent: mockSourceEvent,
        targets: [],
      })

    renderModal()

    const checkbox = await screen.findByLabelText(/Show all events/i)
    await user.click(checkbox)

    expect(
      await screen.findByText(/No synced iRacing events found\. Try running a sync\./i)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Show all synced events/i })
    ).not.toBeInTheDocument()
  })

  it('closes modal on Escape when confirmation dialog is not open', async () => {
    const user = userEvent.setup()
    const { onClose } = renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText('Target synced event')).toBeInTheDocument()
    })

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('resets race and car class mappings when switching the selected target event', async () => {
    const user = userEvent.setup()
    const secondTarget: MergeEventCandidate = {
      ...mockTargetEvent,
      id: 'tgt_evt_2',
      name: 'iRacing Sebring 12',
      track: 'Sebring',
      trackConfig: null,
      carClasses: [{ id: 'tgt2-only', externalId: 300, name: 'Single Class', shortName: 'SC' }],
      races: [
        {
          id: 'tgt2-r1',
          startTime: '2026-07-11T15:00:00.000Z',
          endTime: '2026-07-12T03:00:00.000Z',
          teamsAssigned: false,
          maxDriversPerTeam: null,
          teamAssignmentStrategy: 'BALANCED_IRATING',
          registrations: [],
        },
      ],
    }

    mockGetMergeTargetEvents.mockResolvedValue({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [mockTargetEvent, secondTarget],
    })

    renderModal()

    await waitFor(() => {
      expect(screen.getByLabelText('Target car class for PROTO')).toBeInTheDocument()
    })

    // Manually map PROTO on first target
    await user.selectOptions(screen.getByLabelText('Target car class for PROTO'), 'tgt-gtp')
    expect(screen.getByLabelText('Target car class for PROTO')).toHaveValue('tgt-gtp')

    // Switch to second target (single-class fallback maps both classes to tgt2-only and race to tgt2-r1)
    await user.selectOptions(screen.getByLabelText('Target synced event'), 'tgt_evt_2')

    expect(screen.getByLabelText('Target car class for GT3')).toHaveValue('tgt2-only')
    expect(screen.getByLabelText('Target car class for PROTO')).toHaveValue('tgt2-only')
    expect(screen.getByRole('button', { name: /Merge Event/i })).toBeEnabled()
  })

  it('renders loadError, targetHasMissingStructure, and submitError banners with role="alert"', async () => {
    const user = userEvent.setup()

    // 1. Load error
    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: false,
      error: 'Unable to load targets.',
    })
    const { unmount } = renderModal()
    const loadAlert = await screen.findByRole('alert')
    expect(loadAlert).toHaveTextContent('Unable to load targets.')
    unmount()

    // 2. Target missing structure
    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [{ ...mockTargetEvent, races: [] }],
    })
    const { unmount: unmountMissing } = renderModal()
    const missingAlert = await screen.findByRole('alert')
    expect(missingAlert).toHaveTextContent(/missing timeslots or car classes/i)
    unmountMissing()

    // 3. Submit error
    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [mockTargetEvent],
    })
    mockMergeCustomEventIntoSyncedEvent.mockResolvedValueOnce({
      success: false,
      error: 'Merge rejected by server.',
    })

    renderModal()
    await waitFor(() => {
      expect(screen.getByLabelText('Target car class for PROTO')).toBeInTheDocument()
    })
    await user.selectOptions(screen.getByLabelText('Target car class for PROTO'), 'tgt-gtp')
    await user.click(screen.getByRole('button', { name: /Merge Event/i }))
    await user.click(screen.getByRole('button', { name: 'Merge & Delete' }))

    const submitAlert = await screen.findByRole('alert')
    expect(submitAlert).toHaveTextContent('Merge rejected by server.')
  })

  it('ignores stale showAll responses and keeps the Show all events checkbox mounted during reload', async () => {
    const user = userEvent.setup()

    let resolveInitial: ((value: unknown) => void) | null = null
    let resolveAll: ((value: unknown) => void) | null = null

    const distantTarget: MergeEventCandidate = {
      ...mockTargetEvent,
      id: 'tgt_distant_1',
      name: 'Distant Synced Daytona',
    }

    // Initial load resolves immediately so checkbox is visible
    mockGetMergeTargetEvents
      .mockResolvedValueOnce({
        success: true,
        sourceEvent: mockSourceEvent,
        targets: [mockTargetEvent],
      })
      // Second call (showAll: true) stays pending while user toggles back to false
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAll = resolve
          })
      )
      // Third call (showAll: false) resolves quickly
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveInitial = resolve
          })
      )

    renderModal()

    const checkbox = await screen.findByLabelText(/Show all events/i)

    // Toggle showAll -> true (slow response pending)
    await user.click(checkbox)
    // Checkbox remains mounted and in the document during reload
    expect(screen.getByLabelText(/Show all events/i)).toBe(checkbox)
    expect(screen.getByRole('status')).toHaveTextContent(/Updating list/i)

    // Toggle showAll -> false (newer response)
    await user.click(checkbox)

    // Newer response (showAll: false) resolves first
    resolveInitial!({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [mockTargetEvent],
    })

    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    // Now the stale showAll: true response resolves late -> MUST be ignored
    resolveAll!({
      success: true,
      sourceEvent: mockSourceEvent,
      targets: [distantTarget],
    })

    await waitFor(() => {
      expect(screen.getByLabelText('Target synced event')).toHaveValue('tgt_evt_1')
    })
    expect(screen.queryByText(/Distant Synced Daytona/i)).not.toBeInTheDocument()
  })

  it.each([
    {
      label: 'changed',
      sourceRuleset: 'IMSA',
      targetRuleset: 'NEC',
      expectedBanner: 'Ruleset: IMSA',
      expectedSummary: 'Changed from IMSA → NEC (Nürburgring) (synced event takes precedence)',
    },
    {
      label: 'added',
      sourceRuleset: 'IMSA',
      targetRuleset: null,
      expectedBanner: 'Ruleset: IMSA',
      expectedSummary: 'Added IMSA (carried over from manual event)',
    },
    {
      label: 'unchanged',
      sourceRuleset: 'IMSA',
      targetRuleset: 'IMSA',
      expectedBanner: 'Ruleset: IMSA',
      expectedSummary: 'Unchanged (IMSA)',
    },
    {
      label: 'kept-target',
      sourceRuleset: null,
      targetRuleset: 'NEC',
      expectedBanner: null,
      expectedSummary: 'Kept synced NEC (Nürburgring) (manual event had none)',
    },
    {
      label: 'both-unknown',
      sourceRuleset: null,
      targetRuleset: null,
      expectedBanner: null,
      expectedSummary: 'Unknown on both events (stays Unknown)',
    },
  ])(
    'displays sporting ruleset status ($label) cleanly in Step 5 Merge Summary Preview',
    async ({ sourceRuleset, targetRuleset, expectedBanner, expectedSummary }) => {
      mockGetMergeTargetEvents.mockResolvedValueOnce({
        success: true,
        sourceEvent: { ...mockSourceEvent, sportingRuleset: sourceRuleset },
        targets: [{ ...mockTargetEvent, sportingRuleset: targetRuleset }],
        discordGuildId: 'guild-123',
        teamNamesById: { 'team-1': 'Team Red' },
      })

      renderModal()

      await waitFor(() => {
        expect(screen.getByLabelText('Target synced event')).toBeInTheDocument()
      })

      const banner = screen.getByLabelText('Manual event details')
      if (expectedBanner) {
        expect(banner).toHaveTextContent(expectedBanner)
      } else {
        expect(banner).not.toHaveTextContent('Ruleset:')
      }

      expect(screen.getByText('Sporting ruleset')).toBeInTheDocument()
      expect(screen.getByText(expectedSummary)).toBeInTheDocument()
    }
  )

  it('supports allowSyncedSource mode with season ID disambiguation, Steps 2-5 source/target copy, warning callout, and synced-source confirmation', async () => {
    const user = userEvent.setup()
    const syncedSource: MergeEventCandidate = {
      ...mockSourceEvent,
      id: 'evt_6819',
      name: '2026 THE Production Car Challenge',
      externalId: 'ir_573_6819_w0',
      seriesId: 573,
      seasonId: 6819,
      sportingRuleset: 'IMSA',
      carClasses: [{ id: 'src-gt3', externalId: 101, name: 'GT3 Class', shortName: 'GT3' }],
      races: [
        {
          ...mockSourceEvent.races[0],
          registrations: [mockSourceEvent.races[0].registrations[0]],
        },
      ],
    }
    const syncedTarget: MergeEventCandidate = {
      ...mockTargetEvent,
      id: 'evt_6820',
      name: '2026 THE Production Car Challenge',
      externalId: 'ir_573_6820_w0',
      seriesId: 573,
      seasonId: 6820,
      sportingRuleset: null,
      carClasses: [{ id: 'tgt-gt3', externalId: 101, name: 'GT3 Class', shortName: 'GT3' }],
    }

    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: syncedSource,
      targets: [syncedTarget],
      discordGuildId: 'guild-123',
      teamNamesById: { 'team-1': 'Team Red' },
    })

    const { onMerged } = renderModal({
      sourceEventId: 'evt_6819',
      sourceEventName: '2026 THE Production Car Challenge',
      allowSyncedSource: true,
    })

    await waitFor(() => {
      expect(mockGetMergeTargetEvents).toHaveBeenCalledWith('evt_6819', {
        showAll: false,
        allowSyncedSource: true,
      })
    })

    expect(
      screen.getByRole('heading', { name: 'Merge Duplicate Synced Event' })
    ).toBeInTheDocument()
    const banner = screen.getByLabelText('Duplicate synced event details')
    expect(banner).toHaveTextContent('Duplicate Synced Event')
    expect(banner).toHaveTextContent('Season #6819')
    expect(banner).toHaveTextContent('ir_573_6819_w0')

    expect(screen.getByRole('note')).toHaveTextContent(
      /Merge the older duplicate into the active season/i
    )
    expect(
      screen.getByText(
        'Showing synced events within ±3 days (same series and newer seasons sorted first).'
      )
    ).toBeInTheDocument()
    const select = screen.getByLabelText('Target synced event') as HTMLSelectElement
    expect(select.options[0].text).toContain('Season #6820')
    expect(select.options[0].text).toContain('ir_573_6820_w0')

    // Steps 2 & 3 copy
    expect(
      screen.getByText('Multiple source timeslots can map to the same target timeslot.')
    ).toBeInTheDocument()
    expect(
      screen.getByText('Every source class must map to a class on the target event.')
    ).toBeInTheDocument()

    // Step 4 Discord collision & link labels
    expect(screen.getByRole('radio', { name: /Keep source synced event thread/i })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: /Keep target synced event thread/i })
    ).not.toBeChecked()
    expect(
      screen.getByRole('link', { name: 'Open source synced event discussion thread in Discord' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Open target synced event discussion thread in Discord' })
    ).toBeInTheDocument()

    // Step 5 preview uses source/target phrasing and Season IDs (never "manual")
    expect(
      screen.getByText(/Added IMSA \(carried over from source synced event\)/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Keep source thread \(2026 THE Production Car Challenge \(Season #6819\)\)/)
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog').textContent).not.toMatch(/\bmanual\b/i)

    await user.click(screen.getByRole('button', { name: /Merge Event/i }))
    const confirmDialog = screen.getByRole('dialog', {
      name: 'Merge & Delete Duplicate Synced Event?',
    })
    expect(confirmDialog).toHaveTextContent('Season #6820')
    expect(confirmDialog).toHaveTextContent('Season #6819')

    await user.click(screen.getByRole('button', { name: 'Merge & Delete' }))
    await waitFor(() => {
      expect(mockMergeCustomEventIntoSyncedEvent).toHaveBeenCalledWith({
        sourceEventId: 'evt_6819',
        targetEventId: 'evt_6820',
        allowSyncedSource: true,
        raceMapping: { 'src-r1': 'tgt-r1' },
        carClassMapping: { 'src-gt3': 'tgt-gt3' },
        keptEventThreadId: 'src-event-thread',
      })
    })
    expect(onMerged).toHaveBeenCalledTimes(1)
  })

  it('shows reverse-season caution when target season is older than source, omits Season #null, and shows synced empty state', async () => {
    const newerSource: MergeEventCandidate = {
      ...mockSourceEvent,
      id: 'evt_6820',
      name: '2026 THE Production Car Challenge',
      externalId: 'ir_573_6820_w0',
      seriesId: 573,
      seasonId: 6820,
      carClasses: [{ id: 'src-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
      discordTeamsThreadId: null,
      discordTeamThreads: null,
    }
    const olderTarget: MergeEventCandidate = {
      ...mockTargetEvent,
      id: 'evt_6819',
      name: '2026 THE Production Car Challenge',
      externalId: 'ir_573_6819_w0',
      seriesId: 573,
      seasonId: 6819,
      carClasses: [{ id: 'tgt-gt3', externalId: 101, name: 'GT3', shortName: 'GT3' }],
      discordTeamsThreadId: null,
      discordTeamThreads: null,
    }

    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: newerSource,
      targets: [olderTarget],
      discordGuildId: null,
      teamNamesById: {},
    })

    const { unmount } = renderModal({
      sourceEventId: 'evt_6820',
      sourceEventName: '2026 THE Production Car Challenge',
      allowSyncedSource: true,
    })

    expect(
      await screen.findByText('Target Season #6819 is older than source Season #6820')
    ).toBeInTheDocument()
    unmount()

    // Null seasonIds and empty target list
    mockGetMergeTargetEvents.mockResolvedValueOnce({
      success: true,
      sourceEvent: {
        ...newerSource,
        seasonId: null,
      },
      targets: [],
      discordGuildId: null,
      teamNamesById: {},
    })

    renderModal({
      sourceEventId: 'evt_6820',
      sourceEventName: '2026 THE Production Car Challenge',
      allowSyncedSource: true,
    })

    expect(
      await screen.findByText(
        /No other synced iRacing events were found within ±3 days of this synced event\./i
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog').textContent).not.toContain('Season #null')
  })
})
