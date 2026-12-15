import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'

const mockSyncLogFindFirst = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    syncLog: {
      findFirst: (...args: unknown[]) => mockSyncLogFindFirst(...args),
    },
  },
}))

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date }) => <time>{date.toISOString()}</time>,
}))

import IRacePlanSyncStatus from './IRacePlanSyncStatus'

describe('IRacePlanSyncStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('IRACEPLAN_API_KEY', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('renders nothing without querying DB when IRACEPLAN_API_KEY is unset', async () => {
    const jsx = await IRacePlanSyncStatus()
    expect(jsx).toBeNull()
    expect(mockSyncLogFindFirst).not.toHaveBeenCalled()
  })

  it('renders a visible alert banner with the error message when latest sync failed', async () => {
    vi.stubEnv('IRACEPLAN_API_KEY', 'irp_configured_key')
    mockSyncLogFindFirst.mockResolvedValue({
      status: SyncStatus.FAILURE,
      startTime: new Date('2026-07-18T12:00:00Z'),
      endTime: new Date('2026-07-18T12:00:03Z'),
      count: null,
      error: 'iRacePlan API rate-limited (HTTP 429)',
    })

    const jsx = await IRacePlanSyncStatus()
    render(jsx!)

    expect(mockSyncLogFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          source: { in: [SyncSource.IRACEPLAN_CRON, SyncSource.IRACEPLAN_MANUAL] },
        }),
      })
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/iRacePlan Sync Failed/i)
    expect(screen.getByRole('alert')).toHaveTextContent(/HTTP 429/i)
  })

  it('renders latest sync count and timestamp when latest sync succeeded', async () => {
    vi.stubEnv('IRACEPLAN_API_KEY', 'irp_configured_key')
    mockSyncLogFindFirst.mockResolvedValue({
      status: SyncStatus.SUCCESS,
      startTime: new Date('2026-07-18T12:00:00Z'),
      endTime: new Date('2026-07-18T12:00:02Z'),
      count: 2,
      error: null,
    })

    const jsx = await IRacePlanSyncStatus()
    render(jsx!)

    expect(screen.getByText(/iRacePlan last synced/i)).toBeInTheDocument()
    expect(screen.getByText(/2 links populated/i)).toBeInTheDocument()
  })
})
