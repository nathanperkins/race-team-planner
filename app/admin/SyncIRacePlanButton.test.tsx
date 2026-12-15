import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRefresh = vi.fn()
const mockSyncIRacePlanLinksAction = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

vi.mock('@/app/actions/sync', () => ({
  syncIRacePlanLinksAction: (...args: unknown[]) => mockSyncIRacePlanLinksAction(...args),
}))

import SyncIRacePlanButton from './SyncIRacePlanButton'

describe('SyncIRacePlanButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows populated link counts and refreshes router on success', async () => {
    const user = userEvent.setup()
    mockSyncIRacePlanLinksAction.mockResolvedValue({
      status: 'linked',
      success: true,
      linkedCount: 2,
      candidatesChecked: 5,
      skippedAlreadyLinked: 1,
      skippedAmbiguous: 1,
      notificationsSent: 2,
    })

    render(<SyncIRacePlanButton />)
    await user.click(screen.getByRole('button', { name: /sync iraceplan links/i }))

    await waitFor(() => {
      expect(screen.getByText(/iRacePlan Sync Complete/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/2 strategy links populated/i)).toBeInTheDocument()
    expect(screen.getByText(/1 ambiguous skipped/i)).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('surfaces failure feedback in the modal when iRacePlan sync fails', async () => {
    const user = userEvent.setup()
    mockSyncIRacePlanLinksAction.mockResolvedValue({
      status: 'failed',
      success: false,
      error: 'iRacePlan API rate-limited (HTTP 429)',
    })

    render(<SyncIRacePlanButton />)
    await user.click(screen.getByRole('button', { name: /sync iraceplan links/i }))

    await waitFor(() => {
      expect(screen.getByText(/iRacePlan Sync Failed/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/HTTP 429/i)).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })
})
