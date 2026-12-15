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

const mockRegistrationsClient = vi.fn((props: any) => (
  <div data-testid="registrations-client" data-can-edit={String(props.canEdit)}>
    {props.userName}
  </div>
))

vi.mock('@/app/users/[userId]/registrations/RegistrationsClient', () => ({
  default: (props: any) => mockRegistrationsClient(props),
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

  it('renders own Driver Hub with heading "Driver Hub" and canEdit=true', async () => {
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
    expect(screen.getByTestId('registrations-client')).toHaveAttribute('data-can-edit', 'true')
  })

  it('enforces strictly read-only teammate view for both regular members and club admins', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')

    // Admin viewing another member's hub must still get canEdit=false!
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-admin', role: UserRole.ADMIN } })
    vi.mocked(loadDriverHubData).mockResolvedValue(
      makeDriverHubData({ isOwnProfile: false, canEdit: false })
    )

    const DriverHubPage = (await import('./page')).default
    const jsx = await DriverHubPage({ params: Promise.resolve({ id: 'user-alice' }) })
    render(jsx)

    expect(screen.getByRole('heading', { name: "Alice's Driver Hub" })).toBeInTheDocument()
    expect(screen.getByTestId('registrations-client')).toHaveAttribute('data-can-edit', 'false')
    expect(loadDriverHubData).toHaveBeenCalledWith(
      expect.objectContaining({
        targetUserId: 'user-alice',
        viewerUserId: 'user-admin',
      })
    )
  })

  it('maps canonical ?tab=scheduled, ?tab=completed, and ?tab=overview params in the Layer 1 bridge', async () => {
    const { auth } = await import('@/lib/auth')
    const { loadDriverHubData } = await import('@/lib/driver-hub-data')
    vi.mocked(auth as any).mockResolvedValue({ user: { id: 'user-alice', role: UserRole.USER } })
    vi.mocked(loadDriverHubData).mockResolvedValue(makeDriverHubData())

    const DriverHubPage = (await import('./page')).default

    for (const [tab, expectedView] of [
      ['scheduled', 'upcoming'],
      ['completed', 'completed'],
      ['overview', 'recent'],
    ] as const) {
      mockRegistrationsClient.mockClear()
      const jsx = await DriverHubPage({
        params: Promise.resolve({ id: 'user-alice' }),
        searchParams: Promise.resolve({ tab }),
      })
      render(jsx)
      expect(mockRegistrationsClient).toHaveBeenCalledWith(
        expect.objectContaining({
          initialFilters: expect.objectContaining({ view: expectedView }),
        })
      )
    }
  })
})
