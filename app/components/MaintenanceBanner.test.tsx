import type React from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import MaintenanceBanner from './MaintenanceBanner'

const mockRefresh = vi.fn()
const mockDeactivate = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('next/link', () => ({
  default: (props: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={props.href} className={props.className}>
      {props.children}
    </a>
  ),
}))

vi.mock('@/app/admin/maintenanceActions', () => ({
  deactivateMaintenanceMode: () => mockDeactivate(),
}))

describe('MaintenanceBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders activator name, start time, elapsed duration, expected duration, and ends maintenance on click', async () => {
    mockDeactivate.mockResolvedValueOnce({ success: true })
    const startIso = '2026-12-06T20:00:00.000Z'
    const nowMs = Date.parse('2026-12-06T20:14:00.000Z')

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceBanner
          maintenance={{
            enabled: true,
            activatedByUserId: 'admin-1',
            activatedByName: 'Nathan',
            activatedAt: startIso,
            expectedDurationMinutes: 30,
            message: 'Upgrading DB',
          }}
          initialNowMs={nowMs}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByTestId('maintenance-banner')).toBeInTheDocument()
    expect(screen.getByText(/Maintenance Mode Active/i)).toBeInTheDocument()
    expect(screen.getByText('Nathan')).toBeInTheDocument()
    expect(screen.getByText('14m')).toBeInTheDocument()
    expect(screen.getByText('30 min')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Manage/i })).toHaveAttribute(
      'href',
      '/admin#maintenance'
    )

    fireEvent.click(screen.getByRole('button', { name: /End Maintenance/i }))
    await waitFor(() => {
      expect(mockDeactivate).toHaveBeenCalledTimes(1)
      expect(mockRefresh).toHaveBeenCalledTimes(1)
    })
  })

  it('indicates when maintenance has run past its expected duration', () => {
    const startIso = '2026-12-06T20:00:00.000Z'
    const nowMs = Date.parse('2026-12-06T20:45:00.000Z')

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceBanner
          maintenance={{
            enabled: true,
            activatedByUserId: 'admin-1',
            activatedByName: 'Nathan',
            activatedAt: startIso,
            expectedDurationMinutes: 30,
            message: null,
          }}
          initialNowMs={nowMs}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByText('45m')).toBeInTheDocument()
    expect(screen.getByText(/past estimate/i)).toBeInTheDocument()
  })
})
