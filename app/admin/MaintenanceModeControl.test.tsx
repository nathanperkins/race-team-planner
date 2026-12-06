import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import { INACTIVE_MAINTENANCE_STATE } from '@/lib/maintenance-utils'
import MaintenanceModeControl from './MaintenanceModeControl'

const mockRefresh = vi.fn()
const mockActivate = vi.fn()
const mockUpdate = vi.fn()
const mockDeactivate = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('./maintenanceActions', () => ({
  activateMaintenanceMode: (...args: unknown[]) => mockActivate(...args),
  updateMaintenanceMode: (...args: unknown[]) => mockUpdate(...args),
  deactivateMaintenanceMode: (...args: unknown[]) => mockDeactivate(...args),
}))

describe('MaintenanceModeControl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requires confirmation before activating and submits selected expected duration & message', async () => {
    mockActivate.mockResolvedValueOnce({
      success: true,
      state: {
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
        activatedAt: '2026-12-06T20:00:00.000Z',
        expectedDurationMinutes: 30,
        message: 'Backing up DB',
      },
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceModeControl
          initialState={INACTIVE_MAINTENANCE_STATE}
          initialNowMs={Date.parse('2026-12-06T20:00:00.000Z')}
        />
      </TimeZoneProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '30 min' }))
    fireEvent.change(screen.getByLabelText(/Status Message/i), {
      target: { value: 'Backing up DB' },
    })

    fireEvent.click(screen.getByRole('button', { name: /Activate Maintenance Mode/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(mockActivate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Activate/i }))
    await waitFor(() => {
      expect(mockActivate).toHaveBeenCalledWith({
        expectedDurationMinutes: '30',
        message: 'Backing up DB',
      })
      expect(mockRefresh).toHaveBeenCalledTimes(1)
    })
  })

  it('allows updating expected duration and disabling when active', async () => {
    mockUpdate.mockResolvedValueOnce({
      success: true,
      state: {
        enabled: true,
        activatedByUserId: 'admin-1',
        activatedByName: 'Nathan',
        activatedAt: '2026-12-06T20:00:00.000Z',
        expectedDurationMinutes: 60,
        message: 'Extended window',
      },
    })
    mockDeactivate.mockResolvedValueOnce({
      success: true,
      state: INACTIVE_MAINTENANCE_STATE,
    })

    render(
      <TimeZoneProvider initialTimeZone="UTC">
        <MaintenanceModeControl
          initialState={{
            enabled: true,
            activatedByUserId: 'admin-1',
            activatedByName: 'Nathan',
            activatedAt: '2026-12-06T20:00:00.000Z',
            expectedDurationMinutes: 30,
            message: 'Initial note',
          }}
          initialNowMs={Date.parse('2026-12-06T20:10:00.000Z')}
        />
      </TimeZoneProvider>
    )

    expect(screen.getByText('10m')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1 hour' }))
    fireEvent.change(screen.getByLabelText(/Status Message/i), {
      target: { value: 'Extended window' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Update Details/i }))

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith({
        expectedDurationMinutes: '60',
        message: 'Extended window',
      })
    })

    const disableButton = await screen.findByRole('button', { name: /Disable Maintenance Mode/i })
    fireEvent.click(disableButton)
    await waitFor(() => {
      expect(mockDeactivate).toHaveBeenCalledTimes(1)
    })
  })
})
