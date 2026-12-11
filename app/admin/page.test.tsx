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

vi.mock('./AddEventButton', () => ({ default: () => <div data-testid="add-event-btn" /> }))
vi.mock('./ManualEventsList', () => ({ default: () => <div data-testid="manual-events-list" /> }))
vi.mock('@/app/components/SyncButton', () => ({ default: () => <div data-testid="sync-btn" /> }))
vi.mock('./TriggerReportButton', () => ({
  default: () => <div data-testid="trigger-report-btn" />,
}))
vi.mock('./TeamManagement', () => ({ default: () => <div data-testid="team-management" /> }))
vi.mock('./BackfillNicknamesButton', () => ({
  default: () => <div data-testid="backfill-nicknames-btn" />,
}))
vi.mock('./ImportRaceResultButton', () => ({
  default: () => <div data-testid="import-race-result-btn" />,
}))
vi.mock('./MaintenanceModeControl', () => ({
  default: () => <div data-testid="maintenance-mode-control" />,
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

  it('renders the Feature Previews placeholder section inside #feature-previews with no active preview toggles', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default
    const { getMaintenanceState } = await import('@/lib/maintenance')

    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', role: 'ADMIN' } },
    } as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([])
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
  })
})
