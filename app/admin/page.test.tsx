import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminPage from './page'

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`)
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    carClass: { findMany: vi.fn() },
    event: { findMany: vi.fn() },
  },
}))

vi.mock('@/lib/maintenance', () => ({
  getMaintenanceState: vi.fn(),
  getServerNowMs: vi.fn(() => 1_765_000_000_000),
}))

const mockImportCustomEventsButton = vi.fn()
const mockPinnedEventsOverview = vi.fn()

vi.mock('./AddEventButton', () => ({ default: () => <div data-testid="add-event-btn" /> }))
vi.mock('./ImportCustomEventsButton', () => ({
  default: (props: unknown) => {
    mockImportCustomEventsButton(props)
    return <div data-testid="import-custom-events-btn" />
  },
}))
vi.mock('./PinnedEventsOverview', () => ({
  default: (props: unknown) => {
    mockPinnedEventsOverview(props)
    return <div data-testid="pinned-events-overview" />
  },
}))
vi.mock('./ManualEventsList', () => ({ default: () => <div data-testid="manual-events-list" /> }))
vi.mock('@/app/components/SyncButton', () => ({ default: () => <div data-testid="sync-btn" /> }))
vi.mock('./TriggerReportButton', () => ({
  default: () => <div data-testid="trigger-report-btn" />,
}))
vi.mock('./TeamManagement', () => ({ default: () => <div data-testid="team-management" /> }))
vi.mock('./CarClassManagement', () => ({
  default: () => <div data-testid="car-class-management" />,
}))
vi.mock('./BackfillNicknamesButton', () => ({
  default: () => <div data-testid="backfill-nicknames-btn" />,
}))
vi.mock('./ImportRaceResultButton', () => ({
  default: () => <div data-testid="import-race-result-btn" />,
}))
vi.mock('./MaintenanceModeControl', () => ({
  default: () => <div data-testid="maintenance-mode-control" />,
}))
vi.mock('./SyncIRacePlanButton', () => ({
  default: () => <div data-testid="sync-iraceplan-btn" />,
}))
vi.mock('./IRacePlanSyncStatus', () => ({
  default: () => <div data-testid="iraceplan-sync-status" />,
}))
vi.mock('./DuplicateSyncedEventsTool', () => ({
  default: () => <div data-testid="duplicate-synced-events-tool" />,
}))

describe('AdminPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('redirects unauthenticated users to /login and non-admins to /events without querying DB or maintenance state', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default
    const { getMaintenanceState } = await import('@/lib/maintenance')

    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      authorized: false,
      status: 401,
      error: 'Unauthorized',
    } as never)
    await expect(AdminPage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.carClass.findMany).not.toHaveBeenCalled()
    expect(prisma.event.findMany).not.toHaveBeenCalled()
    expect(getMaintenanceState).not.toHaveBeenCalled()

    mockRedirect.mockClear()
    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      authorized: false,
      status: 403,
      error: 'Forbidden',
    } as never)
    await expect(AdminPage()).rejects.toThrow('NEXT_REDIRECT:/events')
    expect(mockRedirect).toHaveBeenCalledWith('/events')
    expect(prisma.carClass.findMany).not.toHaveBeenCalled()
    expect(prisma.event.findMany).not.toHaveBeenCalled()
    expect(getMaintenanceState).not.toHaveBeenCalled()
  })

  it('renders Event Management with wired ImportCustomEventsButton, PinnedEventsOverview, and Feature Previews placeholder', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default
    const { getMaintenanceState } = await import('@/lib/maintenance')

    const mockCarClasses = [{ id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 }]
    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', role: 'ADMIN' } },
    } as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValueOnce(mockCarClasses as never)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([
        {
          id: 'evt-manual-1',
          name: 'Sebring 12hr',
          track: 'Sebring',
          trackConfig: null,
          description: null,
          startTime: new Date('2026-03-21T01:00:00.000Z'),
          endTime: new Date('2026-03-21T13:00:00.000Z'),
          durationMins: 720,
          licenseGroup: 3,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
          skies: null,
          precipChance: null,
          carClasses: mockCarClasses,
          races: [
            {
              id: 'race-1',
              startTime: new Date('2026-03-21T01:00:00.000Z'),
              endTime: new Date('2026-03-21T13:00:00.000Z'),
              _count: { registrations: 2 },
            },
          ],
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          id: 'evt-pinned-1',
          name: 'Monza 24hr Special',
          track: 'Monza',
          trackConfig: 'GP',
          startTime: new Date('2099-07-10T12:00:00.000Z'),
          endTime: new Date('2099-07-11T12:00:00.000Z'),
          pinnedAt: new Date('2026-12-01T12:00:00.000Z'),
          pinNote: 'Need 2 more GT3 drivers',
        },
        {
          id: 'evt-pinned-completed',
          name: 'Completed Daytona 24hr',
          track: 'Daytona',
          trackConfig: 'Road',
          startTime: new Date('2026-01-17T12:00:00.000Z'),
          endTime: new Date('2026-01-18T12:00:00.000Z'),
          pinnedAt: new Date('2026-01-01T12:00:00.000Z'),
          pinNote: 'Should be filtered out',
        },
      ] as never)
    vi.mocked(getMaintenanceState).mockResolvedValueOnce({
      enabled: false,
      activatedAt: null,
      activatedByUserId: null,
      activatedByName: null,
      expectedDurationMinutes: null,
      message: null,
    })

    const jsx = await AdminPage()
    const { container } = render(jsx)

    expect(getMaintenanceState).toHaveBeenCalledWith({ bypassCache: true })
    expect(screen.getByRole('heading', { level: 1, name: 'Admin Panel' })).toBeInTheDocument()
    expect(screen.getByTestId('import-custom-events-btn')).toBeInTheDocument()
    expect(screen.getByTestId('add-event-btn')).toBeInTheDocument()
    expect(screen.getByTestId('pinned-events-overview')).toBeInTheDocument()
    expect(mockPinnedEventsOverview).toHaveBeenCalledWith({
      events: [
        {
          id: 'evt-pinned-1',
          name: 'Monza 24hr Special',
          track: 'Monza',
          trackConfig: 'GP',
          startTime: '2099-07-10T12:00:00.000Z',
          endTime: '2099-07-11T12:00:00.000Z',
          pinnedAt: '2026-12-01T12:00:00.000Z',
          pinNote: 'Need 2 more GT3 drivers',
          lastDiscordAnnouncedAt: null,
          lastDiscordAnnouncedBy: null,
        },
      ],
    })
    expect(mockImportCustomEventsButton).toHaveBeenCalledWith({
      availableCarClasses: mockCarClasses,
      existingEventNames: ['Sebring 12hr'],
    })
    const previewsSection = container.querySelector('#feature-previews')
    expect(previewsSection).not.toBeNull()
    const previewsScope = within(previewsSection as HTMLElement)
    expect(
      previewsScope.getByRole('heading', { level: 2, name: 'Feature Previews' })
    ).toBeInTheDocument()
    expect(
      previewsScope.getByText('There are no preview features at the moment.')
    ).toBeInTheDocument()
    expect(
      previewsScope.getByText(
        'Upcoming features in internal admin preview will appear here before launch.'
      )
    ).toBeInTheDocument()
    expect(previewsScope.queryByRole('switch')).not.toBeInTheDocument()
    const sysOpsSection = screen
      .getByRole('heading', { level: 2, name: 'System Operations' })
      .closest('section')
    expect(sysOpsSection).not.toBeNull()
    expect(
      within(sysOpsSection as HTMLElement).getByTestId('duplicate-synced-events-tool')
    ).toBeInTheDocument()
  })
})
