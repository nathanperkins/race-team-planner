import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ImportCustomEventsButton from './ImportCustomEventsButton'
import ImportCustomEventsModal from './ImportCustomEventsModal'
import { importCustomEvents, type ImportCustomEventsResult } from './actions'
import type { SyncedCarClassOption } from './customEventSchema'

const mockRefresh = vi.fn()
let mockViewerTimeZone = 'America/New_York'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}))

vi.mock('@/components/TimeZoneProvider', () => ({
  useTimeZone: () => ({
    timeZone: mockViewerTimeZone,
    localTimeZone: mockViewerTimeZone,
    setTimeZone: vi.fn(),
  }),
}))

vi.mock('./actions', () => ({
  importCustomEvents: vi.fn(),
}))

const AVAILABLE_CLASSES: SyncedCarClassOption[] = [
  { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 },
  { id: 'cc-gtp', name: 'GTP Class', shortName: 'GTP', externalId: 4029 },
  { id: 'cc-lmp2', name: 'LMP2 Class', shortName: 'LMP2', externalId: 2523 },
]

describe('ImportCustomEventsButton & ImportCustomEventsModal', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

  beforeEach(() => {
    vi.clearAllMocks()
    mockViewerTimeZone = 'America/New_York'
  })

  afterEach(() => {
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard
    }
  })

  it('opens from ImportCustomEventsButton and restores focus on Escape', async () => {
    const user = userEvent.setup()
    render(<ImportCustomEventsButton availableCarClasses={AVAILABLE_CLASSES} />)

    const trigger = screen.getByRole('button', { name: /import events/i })
    await user.click(trigger)

    expect(screen.getByRole('dialog', { name: /import custom events/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/paste event details/i)).toHaveFocus()
    // Initial empty state confirm button says "Confirm & Import" (not "0 Events") and is disabled
    const confirmBtn = screen.getByRole('button', { name: /^confirm & import$/i })
    expect(confirmBtn).toBeDisabled()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('copies AI prompt and template for JSON and CSV formats including synced car classes', async () => {
    const user = userEvent.setup()
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    })

    render(<ImportCustomEventsModal onClose={vi.fn()} availableCarClasses={AVAILABLE_CLASSES} />)

    await user.click(screen.getByRole('button', { name: /copy ai prompt & json template/i }))
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0][0]).toContain('GT3, GTP, LMP2')
    expect(writeTextMock.mock.calls[0][0]).toContain('```json')
    expect(screen.getByText(/copied prompt & template/i)).toBeInTheDocument()

    // Switch template toggle to CSV and copy again
    await user.click(screen.getByRole('button', { name: 'CSV' }))
    await user.click(screen.getByRole('button', { name: /copy ai prompt & csv template/i }))
    expect(writeTextMock).toHaveBeenCalledTimes(2)
    expect(writeTextMock.mock.calls[1][0]).toContain('```csv')
  })

  it('previews mixed valid/invalid JSON with 4-digit year + UTC times, toggles via title label, and confirms import', async () => {
    const user = userEvent.setup()
    vi.mocked(importCustomEvents).mockResolvedValueOnce({
      success: true,
      importedCount: 1,
      totalRacesCount: 2,
      createdEvents: [{ id: 'evt-new-1', name: 'Sebring 12 Hour', racesCount: 2 }],
    })

    render(
      <ImportCustomEventsModal
        onClose={vi.fn()}
        availableCarClasses={AVAILABLE_CLASSES}
        existingEventNames={['Sebring 12 Hour']}
      />
    )

    const payload = JSON.stringify([
      {
        name: 'Sebring 12 Hour',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        carClasses: ['GT3', 'Custom Cup'],
        startTimes: ['2026-03-21T01:00:00Z', '2026-03-21T13:00:00Z'],
        durationMins: 720,
        licenseGroup: 'Class C',
      },
      {
        name: 'Bathurst 12 Hour',
        track: 'Mount Panorama',
        carClasses: ['GTP'],
        startTimes: ['2026-02-07T12:00:00Z'],
        durationMins: 720,
      },
      {
        name: 'Broken Event',
        track: '',
        carClasses: [],
        startTimes: [],
      },
    ])

    const textarea = screen.getByLabelText(/paste event details/i)
    fireEvent.change(textarea, { target: { value: payload } })
    await user.click(screen.getByRole('button', { name: /preview events/i }))

    const previewSection = screen.getByRole('region', { name: /import preview/i })
    expect(within(previewSection).getByText('2 ready')).toBeInTheDocument()
    expect(within(previewSection).getByText('1 with issues')).toBeInTheDocument()
    expect(within(previewSection).getByText('Duplicate name')).toBeInTheDocument()
    expect(within(previewSection).getAllByText('Synced')).toHaveLength(2)
    expect(within(previewSection).getByText('Custom')).toBeInTheDocument()

    // Preview timeslots show 4-digit year in both viewer timezone and UTC
    expect(within(previewSection).getByText(/Mar 21, 2026 • 9:00 AM/i)).toBeInTheDocument()
    expect(within(previewSection).getByText(/\(Mar 21, 2026 • 1:00 PM UTC\)/i)).toBeInTheDocument()

    // Invalid item renders its validation errors and disables its checkbox
    expect(within(previewSection).getByText('Track is required')).toBeInTheDocument()
    const brokenCheckbox = screen.getByLabelText(/select broken event for import/i)
    expect(brokenCheckbox).toBeDisabled()
    expect(brokenCheckbox).not.toBeChecked()

    // Clicking the event title label toggles selection for Bathurst 12 Hour
    const bathurstCheckbox = screen.getByLabelText(/select bathurst 12 hour for import/i)
    expect(bathurstCheckbox).toBeChecked()
    await user.click(screen.getByRole('heading', { name: 'Bathurst 12 Hour' }))
    expect(bathurstCheckbox).not.toBeChecked()

    // Bulk toggle Deselect all -> Confirm disables -> Select all valid -> deselect Bathurst again
    await user.click(screen.getByRole('button', { name: /select all valid/i }))
    expect(bathurstCheckbox).toBeChecked()
    await user.click(screen.getByRole('button', { name: /deselect all/i }))
    expect(screen.getByRole('button', { name: /^confirm & import$/i })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /select all valid/i }))
    await user.click(bathurstCheckbox)

    const confirmBtn = screen.getByRole('button', { name: /confirm & import 1 event/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(importCustomEvents).toHaveBeenCalledTimes(1)
    })

    expect(importCustomEvents).toHaveBeenCalledWith({
      events: [
        expect.objectContaining({
          name: 'Sebring 12 Hour',
          track: 'Sebring International Raceway',
          trackConfig: 'International',
          carClassIds: ['cc-gt3'],
          customCarClasses: ['Custom Cup'],
          startTimesIso: ['2026-03-21T01:00:00.000Z', '2026-03-21T13:00:00.000Z'],
          durationMins: 720,
          licenseGroup: 3,
        }),
      ],
    })

    expect(await screen.findByRole('status')).toHaveTextContent(
      /imported 1 custom event \(2 timeslots\)/i
    )
    expect(screen.getByRole('link', { name: /view events page/i })).toHaveAttribute(
      'href',
      '/events'
    )
    expect(screen.getByRole('button', { name: /^done$/i })).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('clears stale preview and errors when editing textarea or changing format select', async () => {
    const user = userEvent.setup()
    render(<ImportCustomEventsModal onClose={vi.fn()} availableCarClasses={AVAILABLE_CLASSES} />)

    const textarea = screen.getByLabelText(/paste event details/i)
    fireEvent.change(textarea, {
      target: {
        value: JSON.stringify([
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClasses: ['GT3'],
            startTimes: ['2026-01-17T13:00:00Z'],
          },
        ]),
      },
    })

    await user.click(screen.getByRole('button', { name: /preview events/i }))
    expect(screen.getByRole('region', { name: /import preview/i })).toBeInTheDocument()

    // Editing textarea invalidates preview immediately
    fireEvent.change(textarea, { target: { value: '{broken' } })
    expect(screen.queryByRole('region', { name: /import preview/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^confirm & import$/i })).toBeDisabled()

    // Previewing invalid JSON shows alert; switching format clears both preview and alert
    await user.click(screen.getByRole('button', { name: /preview events/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/could not parse json/i)

    await user.selectOptions(screen.getByLabelText(/import format/i), 'csv')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('locks controls during in-flight import and handles rejected promises cleanly', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    let rejectImport!: (err: Error) => void
    vi.mocked(importCustomEvents).mockImplementationOnce(
      () =>
        new Promise<ImportCustomEventsResult>((_resolve, reject) => {
          rejectImport = reject
        })
    )

    render(<ImportCustomEventsModal onClose={onClose} availableCarClasses={AVAILABLE_CLASSES} />)

    fireEvent.change(screen.getByLabelText(/paste event details/i), {
      target: {
        value: JSON.stringify([
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClasses: ['GT3'],
            startTimes: ['2026-01-17T13:00:00Z'],
          },
        ]),
      },
    })

    await user.click(screen.getByRole('button', { name: /preview events/i }))
    await user.click(screen.getByRole('button', { name: /confirm & import 1 event/i }))

    const busyConfirm = screen.getByRole('button', { name: /importing/i })
    expect(busyConfirm).toBeDisabled()
    expect(busyConfirm).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: /close modal/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled()

    // Escape should NOT close while importing
    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()

    // Reject the promise -> error alert shown, controls re-enabled, no router.refresh
    rejectImport(new Error('Network dropped'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/unexpected error occurred/i)
    expect(screen.getByRole('button', { name: /confirm & import 1 event/i })).toBeEnabled()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('auto-previews uploaded CSV files, rejects oversized files, and clears stale preview on file read error', async () => {
    render(<ImportCustomEventsModal onClose={vi.fn()} availableCarClasses={AVAILABLE_CLASSES} />)

    const fileInput = screen.getByLabelText(/upload json or csv file/i) as HTMLInputElement

    // Oversized file should show error without reading
    const hugeFile = {
      name: 'huge.csv',
      size: 300_000,
      text: vi.fn(),
    } as unknown as File
    fireEvent.change(fileInput, { target: { files: [hugeFile] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/too large/i)
    expect(hugeFile.text).not.toHaveBeenCalled()

    // Valid CSV file auto-previews
    const csvContent =
      'name,track,carClasses,startTimes,durationMins\n"Spa 24h","Spa-Francorchamps","GT3","2026-07-18T12:00:00Z",1440'
    const validFile = new File([csvContent], 'special-events.csv', { type: 'text/csv' })
    Object.defineProperty(validFile, 'text', {
      value: vi.fn().mockResolvedValue(csvContent),
    })

    fireEvent.change(fileInput, { target: { files: [validFile] } })
    expect(await screen.findByRole('heading', { name: 'Spa 24h' })).toBeInTheDocument()
    expect(screen.getByText('CSV Row 2')).toBeInTheDocument()

    // Subsequent file read error clears stale preview
    const unreadableFile = {
      name: 'broken.json',
      size: 100,
      text: vi.fn().mockRejectedValue(new Error('disk error')),
    } as unknown as File
    fireEvent.change(fileInput, { target: { files: [unreadableFile] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not read the selected file/i)
    expect(screen.queryByRole('region', { name: /import preview/i })).not.toBeInTheDocument()
  })

  it('displays server errors cleanly when importCustomEvents returns failure', async () => {
    const user = userEvent.setup()
    vi.mocked(importCustomEvents).mockResolvedValueOnce({
      success: false,
      error: 'One or more selected car classes could not be found.',
    })

    render(<ImportCustomEventsModal onClose={vi.fn()} availableCarClasses={AVAILABLE_CLASSES} />)

    fireEvent.change(screen.getByLabelText(/paste event details/i), {
      target: {
        value: JSON.stringify([
          {
            name: 'Daytona 24h',
            track: 'Daytona',
            carClasses: ['GT3'],
            startTimes: ['2026-01-17T13:00:00Z'],
          },
        ]),
      },
    })

    await user.click(screen.getByRole('button', { name: /preview events/i }))
    await user.click(screen.getByRole('button', { name: /confirm & import 1 event/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'One or more selected car classes could not be found.'
    )
    expect(mockRefresh).not.toHaveBeenCalled()
  })
})
