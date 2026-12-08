import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string
    children: React.ReactNode
    className?: string
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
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
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects unauthenticated visitors (401) to /login without querying the database', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue({
      authorized: false,
      status: 401,
      error: 'Unauthorized',
    })

    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/login')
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

    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/events')
    expect(mockRedirect).toHaveBeenCalledWith('/events')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('shows Admin Preview Banner, shared timeframe filters (default Rolling 1y), Podium + Dentistry cards by default under 1/3/5 cutoffs, and live-updates cards when editing cutoffs', async () => {
    const user = userEvent.setup()
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    const { container } = render(jsx)

    // Verify Prisma query filters finished non-DQ rows and omits PII / per-driver competitive stats
    expect(prisma.raceResult.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          countsForParticipation: true,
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
      screen.getByText(
        "Celebrating our community's podium finishes and clean-driving Dentistry Awards together — newest first."
      )
    ).toBeInTheDocument()

    // Default timeframe is Rolling (Last 1 Year)
    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Select rolling time period')).toHaveValue('1y')

    // Dentistry Preview is ON by default for admins -> all 4 cards render under 1/3/5 cutoffs:
    // 1. race-glen-gtp Bronze Dentistry (3.17x/hr < 5)
    // 2. race-glen Gold Podium
    // 3. race-glen Silver Dentistry (1.33x/hr < 3)
    // 4. race-hosted-solo Gold Podium
    const toggle = screen.getByRole('switch', { name: /dentistry awards preview/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Showing 2 Dentistry Awards · 2 Podium Trophies')).toBeInTheDocument()

    let cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(4)
    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[0]).toHaveAttribute('data-trophy-tier', 'bronze')
    expect(within(cards[0]).getByText('Bronze Dentistry · 3.17x/hr')).toBeInTheDocument()

    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[1]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[1]).getByText('1st of 18 in GT3')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(cards[1]).queryByText('Nathan P.')).not.toBeInTheDocument()
    expect(within(cards[1]).getByText('Marcus Bell')).toBeInTheDocument()

    expect(cards[2]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[2]).toHaveAttribute('data-trophy-tier', 'silver')
    expect(within(cards[2]).getByText('Silver Dentistry · 1.33x/hr')).toBeInTheDocument()

    expect(cards[3]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(within(cards[3]).getByText('1st of 1 in LMP2')).toBeInTheDocument()
    expect(within(cards[3]).queryByText(/SOF/)).not.toBeInTheDocument()

    // Non-competitive guardrails (no search, tables, leaderboards, or trophy counters outside preview controls)
    expect(container.querySelectorAll('table')).toHaveLength(0)
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.queryByText(/leaderboard/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/total trophies/i)).not.toBeInTheDocument()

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

  it('allows admins to toggle Dentistry Awards Preview off to view Podium-only cards', async () => {
    const user = userEvent.setup()
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    const toggle = screen.getByRole('switch', { name: /dentistry awards preview/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(4)

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.getByText("Celebrating our community's podium finishes together — newest first.")
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/gold dentistry cutoff/i)).not.toBeInTheDocument()

    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'podium')

    const saved = JSON.parse(window.localStorage.getItem(ADMIN_PREVIEW_STORAGE_KEY) || '{}')
    expect(saved.showDentistryAwards).toBe(false)
  })

  it('filters trophies by Rolling (default 1y), All-Time, Year, and iRacing Season, deriving options strictly from currently visible eligible trophies', async () => {
    const user = userEvent.setup()
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      {
        id: 'race-2026-s4',
        subsessionId: 81492031,
        eventName: 'Petit Le Mans 2026',
        trackName: 'Road Atlanta',
        trackConfig: null,
        carClassName: 'GT3',
        startTime: new Date('2026-10-24T14:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 1,
        carsInClass: 18,
        strengthOfField: 2180,
        incidents: 40, // Podium only
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 1, displayName: 'Driver One', user: null }],
      },
      {
        id: 'race-2025-s1',
        subsessionId: 71001001,
        eventName: 'Daytona 24h 2025',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GTP',
        startTime: new Date('2025-01-18T12:00:00Z'),
        raceDurationMins: 1440,
        finishPositionInClass: 2,
        carsInClass: 20,
        strengthOfField: 2500,
        incidents: 200, // Podium only (>1 year old relative to 2026-12-06)
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 2, displayName: 'Driver Two', user: null }],
      },
      {
        // Clean 2024 non-podium race -> 2024 only appears in availableYears when Dentistry Preview is ON!
        id: 'race-2024-dentistry',
        subsessionId: 60001002,
        eventName: 'Clean Spa 2024',
        trackName: 'Circuit de Spa-Francorchamps',
        trackConfig: null,
        carClassName: 'GT3',
        startTime: new Date('2024-07-10T12:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 7,
        carsInClass: 20,
        strengthOfField: 2000,
        incidents: 4, // 0.67x/hr -> Gold Dentistry under 1/3/5
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 4, displayName: 'Driver Four', user: null }],
      },
      {
        // Non-qualifying 2023 result -> 2023 must NEVER appear in availableYears
        id: 'race-2023-miss',
        subsessionId: 50001001,
        eventName: 'Rough Race 2023',
        trackName: 'Monza',
        trackConfig: null,
        carClassName: 'GT3',
        startTime: new Date('2023-06-10T12:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 9,
        carsInClass: 20,
        strengthOfField: 1900,
        incidents: 50,
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 3, displayName: 'Driver Three', user: null }],
      },
    ] as any)

    // 1. Default Rolling (Last 1 Year) includes 2026 only
    const defaultView = render(await TrophyRoomPage({}))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Petit Le Mans 2026')).toBeInTheDocument()
    expect(screen.queryByText('Daytona 24h 2025')).not.toBeInTheDocument()
    expect(screen.queryByText('Clean Spa 2024')).not.toBeInTheDocument()
    defaultView.unmount()

    // 2. All-Time includes all 3 eligible trophies with Dentistry ON by default (2026, 2025, 2024)
    const allView = render(
      await TrophyRoomPage({ searchParams: Promise.resolve({ timeframe: 'all' }) })
    )
    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByText('Petit Le Mans 2026')).toBeInTheDocument()
    expect(screen.getByText('Daytona 24h 2025')).toBeInTheDocument()
    expect(screen.getByText('Clean Spa 2024')).toBeInTheDocument()
    allView.unmount()

    // 3. Year filter shows only years with currently visible eligible trophies (2026, 2025, 2024 when Dentistry ON;
    //    drops 2024 live when Dentistry is toggled OFF — never 2023)
    const yearView = render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ timeframe: 'year', year: '2025' }),
      })
    )
    const yearSelect = screen.getByLabelText('Select calendar year')
    expect(Array.from(yearSelect.querySelectorAll('option')).map((o) => o.value)).toEqual([
      '2026',
      '2025',
      '2024',
    ])
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Daytona 24h 2025')).toBeInTheDocument()
    // Live match summary reflects the active 2025 timeframe (0 Dentistry · 1 Podium)
    expect(screen.getByText('Showing 0 Dentistry Awards · 1 Podium Trophy')).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: /dentistry awards preview/i }))
    expect(Array.from(yearSelect.querySelectorAll('option')).map((o) => o.value)).toEqual([
      '2026',
      '2025',
    ])
    yearView.unmount()

    // 4. Season filter
    const seasonView = render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ timeframe: 'season', season: '2026-S4' }),
      })
    )
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Petit Le Mans 2026')).toBeInTheDocument()
    seasonView.unmount()
  })

  it('renders a period-aware empty state with a View All-Time Trophies link when a rolling window has 0 trophies', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      {
        id: 'race-old-podium',
        subsessionId: 71001001,
        eventName: 'Daytona 24h 2025',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GTP',
        startTime: new Date('2025-01-18T12:00:00Z'),
        raceDurationMins: 1440,
        finishPositionInClass: 1,
        carsInClass: 20,
        strengthOfField: 2500,
        incidents: 200,
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 1, displayName: 'Driver One', user: null }],
      },
    ] as any)

    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'rolling', rolling: '3m' }),
    })
    render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf for Last 3 Months' })
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View All-Time Trophies' })).toHaveAttribute(
      'href',
      '/trophy-room?timeframe=all'
    )
    expect(screen.queryAllByRole('article')).toHaveLength(0)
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

    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(screen.getByText('Nov 22, 2026')).toBeInTheDocument()
  })

  it('adapts empty state cleanly for default Dentistry-enabled vs Podium-only mode', async () => {
    const { verifyAdminSession } = await import('@/lib/auth-guards')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(verifyAdminSession).mockResolvedValue(adminGuard)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])

    const jsx = await TrophyRoomPage({})
    const { unmount } = render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.getByText('Podium: 1st–3rd in class')).toBeInTheDocument()
    expect(
      screen.getByText('Dentistry: Gold < 1x/hr · Silver < 3x/hr · Bronze < 5x/hr')
    ).toBeInTheDocument()

    unmount()

    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showHallOfFameAndTrophyRoom: true,
        showDentistryAwards: false,
        dentistryThresholds: { gold: 1, silver: 3, bronze: 5 },
      })
    )

    const jsx2 = await TrophyRoomPage({})
    render(jsx2)

    expect(screen.getByText('Podium: 1st–3rd in class')).toBeInTheDocument()
    expect(screen.queryByText(/Dentistry: Gold/i)).not.toBeInTheDocument()
  })
})
