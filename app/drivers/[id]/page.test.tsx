import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UserRole } from '@/lib/generated/prisma/enums'
import type { DriverHubData } from '@/lib/driver-hub-data'

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`)
})
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
}))

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/driver-hub-data', () => ({
  loadDriverHubData: vi.fn(),
}))

const mockDriverHubClient = vi.fn((props: any) => (
  <div
    data-testid="driver-hub-client"
    data-can-edit={String(props.data.canEdit)}
    data-is-own={String(props.data.isOwnProfile)}
    data-tab={props.initialFilters.tab}
    data-timeframe={props.initialFilters.timeframe}
  >
    <h1>
      {props.data.isOwnProfile ? 'Driver Hub' : `${props.data.driver.displayName}'s Driver Hub`}
    </h1>
  </div>
))

vi.mock('./DriverHubClient', () => ({
  default: (props: any) => mockDriverHubClient(props),
}))

function makeDriverHubData(overrides: Partial<DriverHubData> = {}): DriverHubData {
  return {
    driver: {
      id: 'user-alice',
      displayName: 'Alice',
      initials: 'AL',
      image: null,
      iracingCustomerId: 1001,
      primaryLicense: null,
      licenses: [],
    },
    isOwnProfile: true,
    canEdit: true,
    kpis: {
      hallOfFame: {
        rank: 1,
        isTied: false,
        rankLabel: '1',
        spotlightBadge: 'P1',
        verifiedRaceCount: 4,
        totalRankedDrivers: 10,
        href: '/hall-of-fame',
      },
      podiums: {
        total: 2,
        gold: 1,
        silver: 1,
        bronze: 0,
        breakdownLabel: '1G·1S·0B',
        doubleAwardCount: 1,
        href: '/trophy-room?timeframe=all&mine=1&type=podium',
      },
      dentistry: {
        total: 1,
        gold: 1,
        silver: 0,
        bronze: 0,
        breakdownLabel: '1G·0S·0B',
        tooltip: 'Dentistry Awards',
        href: '/trophy-room?timeframe=all&mine=1&type=dentistry',
      },
    },
    pinnedEvents: [],
    upcomingEntries: [],
    completedEntries: [],
    backupSlotEntries: [],
    totalCollapsedBackupCount: 0,
    nowIso: '2026-12-15T12:00:00.000Z',
    ...overrides,
  }
}

describe('DriverHubPage (/drivers/[id])', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('redirects unauthenticated visitors to /login', async () => {
    const { auth } = await import('@/lib/auth')
    vi.mocked(auth as any).mockResolvedValue(null)

    const DriverHubPage = (await import('./page')).default
    await expect(DriverHubPage({ params: Promise.resolve({ id: 'user-alice' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/login'
    )
  })

  it('returns notFound() for malformed route IDs without querying the database', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-alice', role: UserRole.USER } })

    const DriverHubPage = (await import('./page')).default
    await expect(DriverHubPage({ params: Promise.resolve({ id: '../evil' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND'
    )
    expect(loadDriverHubData).not.toHaveBeenCalled()
  })

  it('returns notFound() when target driver does not exist', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-alice', role: UserRole.USER } })
    vi.mocked(loadDriverHubData).mockResolvedValue(null)

    const DriverHubPage = (await import('./page')).default
    await expect(
      DriverHubPage({ params: Promise.resolve({ id: 'user-unknown' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('renders DriverHubClient with own-profile context and canEdit=true', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-alice', role: UserRole.USER } })
    vi.mocked(loadDriverHubData).mockResolvedValue(
      makeDriverHubData({ isOwnProfile: true, canEdit: true })
    )

    const DriverHubPage = (await import('./page')).default
    const jsx = await DriverHubPage({ params: Promise.resolve({ id: 'user-alice' }) })
    render(jsx)

    expect(screen.getByRole('heading', { name: 'Driver Hub' })).toBeInTheDocument()
    const client = screen.getByTestId('driver-hub-client')
    expect(client).toHaveAttribute('data-can-edit', 'true')
    expect(client).toHaveAttribute('data-tab', 'overview')
  })

  it('enforces strictly read-only teammate view for both regular members and club admins', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')

    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-admin', role: UserRole.ADMIN } })
    vi.mocked(loadDriverHubData).mockResolvedValue(
      makeDriverHubData({ isOwnProfile: false, canEdit: false })
    )

    const DriverHubPage = (await import('./page')).default
    const jsx = await DriverHubPage({ params: Promise.resolve({ id: 'user-alice' }) })
    render(jsx)

    expect(screen.getByRole('heading', { name: "Alice's Driver Hub" })).toBeInTheDocument()
    expect(screen.getByTestId('driver-hub-client')).toHaveAttribute('data-can-edit', 'false')
    expect(loadDriverHubData).toHaveBeenCalledWith(
      expect.objectContaining({
        targetUserId: 'user-alice',
        viewerUserId: 'user-admin',
      })
    )
  })

  it('parses canonical tabs and legacy ?filter=upcoming / ?filter=all bookmarks cleanly', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-alice', role: UserRole.USER } })
    vi.mocked(loadDriverHubData).mockResolvedValue(makeDriverHubData())

    const DriverHubPage = (await import('./page')).default

    const cases = [
      { query: { tab: 'scheduled' }, expectedTab: 'scheduled', expectedTimeframe: 'rolling' },
      { query: { filter: 'upcoming' }, expectedTab: 'scheduled', expectedTimeframe: 'rolling' },
      { query: { tab: 'completed' }, expectedTab: 'completed', expectedTimeframe: 'rolling' },
      { query: { filter: 'all' }, expectedTab: 'completed', expectedTimeframe: 'all' },
      { query: { tab: 'overview' }, expectedTab: 'overview', expectedTimeframe: 'rolling' },
    ]

    for (const c of cases) {
      mockDriverHubClient.mockClear()
      const jsx = await DriverHubPage({
        params: Promise.resolve({ id: 'user-alice' }),
        searchParams: Promise.resolve(c.query),
      })
      const { unmount } = render(jsx)
      expect(mockDriverHubClient).toHaveBeenCalledWith(
        expect.objectContaining({
          initialFilters: expect.objectContaining({
            tab: c.expectedTab,
            timeframe: c.expectedTimeframe,
          }),
        })
      )
      unmount()
    }
  })
})
