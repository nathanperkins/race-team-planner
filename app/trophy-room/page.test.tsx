import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN_PREVIEW_STORAGE_KEY } from '@/lib/admin-preview'
import TrophyRoomPage from './page'

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`)
})

const mockCookieGet = vi.fn()

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
}))

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    raceResult: {
      findMany: vi.fn(),
    },
  },
}))

const adminGuard = {
  authorized: true as const,
  userId: 'admin-1',
  session: {
    user: {
      id: 'admin-1',
      name: 'Nathan Perkins',
      role: 'ADMIN',
    },
    expires: '2027-01-01T00:00:00Z',
  } as never,
}

const sampleResults = [
  {
    id: 'race-glen',
    subsessionId: 81492031,
    eventName: 'IMSA Endurance — 6 Hours of the Glen',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    startTime: new Date('2026-11-22T18:00:00Z'),
    raceDurationMins: 360,
    finishPositionInClass: 1,
    carsInClass: 18,
    strengthOfField: 2180,
    incidents: 8, // 1.33x/hr -> Silver Dentistry under default 1/3/5, Gold under 2/4/6!
    isFinished: true,
    isDisqualified: false,
    drivers: [
      { custId: 412890, displayName: 'Nathan P.', user: { name: 'Nathan Perkins' } },
      { custId: 520194, displayName: 'Maya Lin', user: { name: 'Maya Lin' } },
      { custId: 999111, displayName: 'Marcus Bell', user: null },
    ],
  },
  {
    id: 'race-glen-gtp',
    subsessionId: 81492104,
    eventName: 'IMSA Endurance — 6 Hours of the Glen (GTP)',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GTP',
    startTime: new Date('2026-11-22T18:00:00Z'),
    raceDurationMins: 360,
    finishPositionInClass: 6,
    carsInClass: 12,
    strengthOfField: 2340,
    incidents: 19, // 3.17x/hr -> Bronze Dentistry under default 1/3/5
    isFinished: true,
    isDisqualified: false,
    drivers: [{ custId: 398112, displayName: 'Steven Case', user: { name: 'Steven Case' } }],
  },
  {
    id: 'race-hosted-solo',
    subsessionId: 80100555,
    eventName: 'Community Invitational',
    trackName: 'Sebring International Raceway',
    trackConfig: null,
    carClassName: 'LMP2',
    startTime: new Date('2026-09-06T12:00:00Z'),
    raceDurationMins: 240,
    finishPositionInClass: 1,
    carsInClass: 1, // 1-car class still earns podium, shows "1st of 1 in LMP2"
    strengthOfField: -1, // Hosted session without SOF -> omitted
    incidents: 40, // 10x/hr -> no dentistry
    isFinished: true,
    isDisqualified: false,
    drivers: [{ custId: 702311, displayName: 'Alex Rivera', user: null }],
  },
]

describe('TrophyRoomPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mockCookieGet.mockReturnValue(undefined)
  })

  it('redirects unauthenticated visitors (401) to /login without querying the database', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue({
      authorized: false,
      status: 401,
      error: 'Unauthorized',
    })

    await expect(TrophyRoomPage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('redirects non-admin users (403) to /events without querying the database', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue({
      authorized: false,
      status: 403,
      error: 'Forbidden',
    })

    await expect(TrophyRoomPage()).rejects.toThrow('NEXT_REDIRECT:/events')
    expect(mockRedirect).toHaveBeenCalledWith('/events')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('shows playful Admin Preview Banner and Podium-only cards by default until Dentistry Preview is toggled on', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage()
    render(jsx)

    // Verify Prisma query filters finished non-DQ rows and omits PII / per-driver competitive stats
    expect(prisma.raceResult.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isDisqualified: false,
          isFinished: true,
          OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
        },
        select: expect.objectContaining({
          drivers: {
            select: {
              custId: true,
              displayName: true,
              user: { select: { name: true } },
            },
          },
        }),
      })
    )

    expect(screen.getByTestId('admin-preview-banner')).toBeInTheDocument()
    expect(screen.getByText(/Secret Upcoming Feature — Admin Preview/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /manage preview toggles/i })).toHaveAttribute(
      'href',
      '/admin#feature-previews'
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Trophy Room' })).toBeInTheDocument()
    expect(
      screen.getByText("Celebrating our community's podium finishes together — newest first.")
    ).toBeInTheDocument()

    // Dentistry Preview is OFF by default -> only the 2 Podium cards render
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[0]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[0]).getByText('1st of 18 in GT3')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(cards[0]).queryByText('Nathan P.')).not.toBeInTheDocument()
    expect(within(cards[0]).getByText('Marcus Bell')).toBeInTheDocument()

    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(within(cards[1]).getByText('1st of 1 in LMP2')).toBeInTheDocument()
    expect(within(cards[1]).queryByText(/SOF/)).not.toBeInTheDocument()
  })

  it('toggles Dentistry Awards Preview on, evaluates 1/3/5 defaults, and live-updates cards when editing cutoffs', async () => {
    const user = userEvent.setup()
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage()
    const { container } = render(jsx)

    const toggle = screen.getByRole('switch', { name: /dentistry awards preview/i })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Showing 2 Dentistry Awards · 2 Podium Trophies')).toBeInTheDocument()

    // 4 cards total with default 1 / 3 / 5 cutoffs:
    // 1. race-glen-gtp Bronze Dentistry (3.17x/hr < 5)
    // 2. race-glen Gold Podium
    // 3. race-glen Silver Dentistry (1.33x/hr < 3)
    // 4. race-hosted-solo Gold Podium
    let cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(4)
    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[0]).toHaveAttribute('data-trophy-tier', 'bronze')
    expect(within(cards[0]).getByText('Bronze Dentistry · 3.17x/hr')).toBeInTheDocument()

    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[2]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[2]).toHaveAttribute('data-trophy-tier', 'silver')
    expect(within(cards[2]).getByText('Silver Dentistry · 1.33x/hr')).toBeInTheDocument()

    // Ensure every SVG linearGradient ID is unique
    const gradientIds = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id)
    expect(gradientIds.length).toBe(4)
    expect(new Set(gradientIds).size).toBe(gradientIds.length)

    // Live-edit Gold cutoff from 1 -> 2: promotes race-glen (1.33x/hr) from Silver to Gold!
    const goldInput = screen.getByLabelText(/gold dentistry cutoff/i)
    fireEvent.change(goldInput, { target: { value: '2' } })

    cards = screen.getAllByRole('article')
    expect(cards[2]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[2]).getByText('Gold Dentistry · 1.33x/hr')).toBeInTheDocument()

    // Invalid ordering (Gold = 4 >= Silver = 3) displays inline error and keeps last valid (2/3/5)
    fireEvent.change(goldInput, { target: { value: '4' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/Gold < Silver < Bronze/i)
    expect(
      within(screen.getAllByRole('article')[2]).getByText('Gold Dentistry · 1.33x/hr')
    ).toBeInTheDocument()

    // Reset button restores defaults (1 / 3 / 5) -> race-glen returns to Silver Dentistry
    await user.click(screen.getByRole('button', { name: /reset \(1x \/ 3x \/ 5x\)/i }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(
      within(screen.getAllByRole('article')[2]).getByText('Silver Dentistry · 1.33x/hr')
    ).toBeInTheDocument()
  })

  it('respects the viewer timezone cookie when formatting race dates', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    // 2026-11-23T02:00:00Z is Nov 22, 2026 in America/Los_Angeles
    mockCookieGet.mockReturnValue({ value: 'America/Los_Angeles' })
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      {
        id: 'race-tz',
        subsessionId: 81500001,
        eventName: 'Late Night Enduro',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GT3',
        startTime: new Date('2026-11-23T02:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 2,
        carsInClass: 15,
        strengthOfField: 2000,
        incidents: 50,
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 1, displayName: 'Driver One', user: null }],
      },
    ] as any)

    const jsx = await TrophyRoomPage()
    render(jsx)

    expect(screen.getByText('Nov 22, 2026')).toBeInTheDocument()
  })

  it('adapts empty state cleanly for Podium-only vs Dentistry-enabled mode', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])

    const jsx = await TrophyRoomPage()
    const { unmount } = render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.getByText('Podium: 1st–3rd in class')).toBeInTheDocument()
    expect(screen.queryByText(/Dentistry: Gold/i)).not.toBeInTheDocument()

    unmount()

    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showHallOfFameAndTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 1, silver: 3, bronze: 5 },
      })
    )

    const jsx2 = await TrophyRoomPage()
    render(jsx2)

    expect(
      screen.getByText('Dentistry: Gold < 1x/hr · Silver < 3x/hr · Bronze < 5x/hr')
    ).toBeInTheDocument()
  })
})
