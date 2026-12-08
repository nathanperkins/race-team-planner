import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncSource } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'
import LastSyncStatus from './LastSyncStatus'

vi.mock('@/lib/prisma', () => ({
  default: {
    syncLog: {
      findFirst: vi.fn(),
    },
  },
}))

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date }) => <time>{date.toISOString()}</time>,
}))

describe('LastSyncStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('queries only MANUAL and CRON SyncSource rows so RESULTS_SWEEP logs do not mask data sync status', async () => {
    const endTime = new Date('2026-12-08T08:00:00.000Z')
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce({ endTime } as never)

    const jsx = await LastSyncStatus({ className: 'custom-class' })
    render(jsx)

    expect(prisma.syncLog.findFirst).toHaveBeenCalledWith({
      where: {
        status: 'SUCCESS',
        source: { in: [SyncSource.MANUAL, SyncSource.CRON] },
      },
      orderBy: { endTime: 'desc' },
    })
    expect(screen.getByText(/Data syncs every 4 hours/)).toBeInTheDocument()
    expect(screen.getByText('2026-12-08T08:00:00.000Z')).toBeInTheDocument()
  })

  it('returns null when no successful MANUAL or CRON sync exists', async () => {
    vi.mocked(prisma.syncLog.findFirst).mockResolvedValueOnce(null as never)

    const jsx = await LastSyncStatus({})

    expect(jsx).toBeNull()
  })
})
