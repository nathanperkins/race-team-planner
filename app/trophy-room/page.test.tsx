import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN_PREVIEW_STORAGE_KEY } from '@/lib/admin-preview'
import TrophyRoomPage from './page'

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`)
})

const mockCookieGet = vi.fn()
const mockPush = vi.fn()
const mockReplace = vi.fn()

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}))

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
    onClick,
  }: {
    href: string
    children: React.ReactNode
    className?: string
    onClick?: React.MouseEventHandler<HTMLAnchorElement>
  }) => (
    <a href={href} className={className} onClick={onClick}>
      {children}
    </a>
  ),
}))

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: vi.fn(),
    },
    raceResult: {
      findMany: vi.fn(),
    },
  },
}))

const adminSession = {
  user: {
    id: 'admin-1',
    name: 'Nathan Perkins',
    role: 'ADMIN',
    iracingCustomerId: 412890,
  },
  expires: '2027-01-01T00:00:00Z',
} as never

const memberSession = {
  user: {
    id: 'user-2',
    name: 'Maya Lin',
    role: 'USER',
    iracingCustomerId: 520194,
  },
  expires: '2027-01-01T00:00:00Z',
} as never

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
    incidents: 14, // 2.33x/hr -> Silver Dentistry under default 2/3/4, Gold under 2.5/3/4!
    isFinished: true,
    isDisqualified: false,
    drivers: [
      {
        custId: 412890,
        userId: 'admin-1',
        displayName: 'Nathan P.',
        user: { name: 'Nathan Perkins' },
      },
      { custId: 520194, userId: 'user-maya', displayName: 'Maya Lin', user: { name: 'Maya Lin' } },
      { custId: 999111, userId: null, displayName: 'Marcus Bell', user: null },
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
    incidents: 19, // 3.17x/hr -> Bronze Dentistry under default 2/3/4
    isFinished: true,
    isDisqualified: false,
    drivers: [
      {
        custId: 398112,
        userId: 'user-steven',
        displayName: 'Steven Case',
        user: { name: 'Steven Case' },
      },
    ],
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
    drivers: [{ custId: 702311, userId: null, displayName: 'Alex Rivera', user: null }],
  },
]

describe('TrophyRoomPage', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mockCookieGet.mockReturnValue(undefined)
    const prisma = (await import('@/lib/prisma')).default
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ iracingCustomerId: 412890 } as never)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects unauthenticated visitors and stale sessions missing user.id to /login without querying the database', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValueOnce(null)
    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()

    mockRedirect.mockClear()
    vi.mocked(auth as any).mockResolvedValueOnce({ user: { name: 'Stale User', role: 'USER' } })
    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('allows regular non-admin members to open Trophy Room (Podiums only) without admin preview banner or Dentistry preview even if localStorage has preview flags', async () => {
    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showDentistryAwards: true,
        dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
      })
    )

    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(memberSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ iracingCustomerId: 520194 } as never)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /dentistry/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Dentistry/i)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Trophy Room' })).toBeInTheDocument()
    expect(
      screen.getByText("Celebrating our community's podium finishes together — newest first.")
    ).toBeInTheDocument()
    expect(screen.getByText('2 Podium Trophies')).toBeInTheDocument()

    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(2)
    expect(cards.every((c) => c.getAttribute('data-trophy-kind') === 'podium')).toBe(true)
  })

  it('shows Admin Preview Banner, shared timeframe filters (default Rolling 1y), Podium + Dentistry cards by default under 2/3/4 cutoffs, and live-updates cards when editing cutoffs', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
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
              userId: true,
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

    // Dentistry Preview is ON by default for admins -> all 4 cards render under 2/3/4 cutoffs:
    // 1. race-glen-gtp Bronze Dentistry (3.17x/hr < 4)
    // 2. race-glen Gold Podium
    // 3. race-glen Silver Dentistry (2.33x/hr < 3)
    // 4. race-hosted-solo Gold Podium
    const toggle = screen.getByRole('switch', { name: /dentistry awards preview/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Showing 2 Dentistry Awards · 2 Podium Trophies')).toBeInTheDocument()
    expect(screen.getByText('4 trophies · 2 Podiums · 2 Dentistry')).toBeInTheDocument()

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
    expect(within(cards[2]).getByText('Silver Dentistry · 2.33x/hr')).toBeInTheDocument()

    expect(cards[3]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(within(cards[3]).getByText('1st of 1 in LMP2')).toBeInTheDocument()
    expect(within(cards[3]).queryByText(/SOF/)).not.toBeInTheDocument()

    // Non-competitive guardrails (no driver picker, SRG team filter, tables, leaderboards, or trophy counters)
    expect(container.querySelectorAll('table')).toHaveLength(0)
    expect(screen.queryByRole('combobox', { name: /driver|racer|team/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/leaderboard/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/total trophies/i)).not.toBeInTheDocument()
    // Other users' internal IDs must never be serialized into client HTML/props
    expect(container.innerHTML).not.toContain('user-maya')
    expect(container.innerHTML).not.toContain('user-steven')

    // Ensure every SVG linearGradient ID is unique
    const gradientIds = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id)
    expect(gradientIds.length).toBe(4)
    expect(new Set(gradientIds).size).toBe(gradientIds.length)

    // Live-edit Gold cutoff from 2 -> 2.5: promotes race-glen (2.33x/hr) from Silver to Gold!
    const goldInput = screen.getByLabelText(/gold dentistry cutoff/i)
    fireEvent.change(goldInput, { target: { value: '2.5' } })

    cards = screen.getAllByRole('article')
    expect(cards[2]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[2]).getByText('Gold Dentistry · 2.33x/hr')).toBeInTheDocument()

    // Invalid ordering (Gold = 4 >= Silver = 3) displays inline error and keeps last valid (2.5/3/4)
    fireEvent.change(goldInput, { target: { value: '4' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/Gold < Silver < Bronze/i)
    expect(
      within(screen.getAllByRole('article')[2]).getByText('Gold Dentistry · 2.33x/hr')
    ).toBeInTheDocument()

    // Reset button restores defaults (2 / 3 / 4) -> race-glen returns to Silver Dentistry
    await user.click(screen.getByRole('button', { name: /reset \(2x \/ 3x \/ 4x\)/i }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(
      within(screen.getAllByRole('article')[2]).getByText('Silver Dentistry · 2.33x/hr')
    ).toBeInTheDocument()
  })

  it('allows admins to toggle Dentistry Awards Preview off to view Podium-only cards', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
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
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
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
        incidents: 4, // 0.67x/hr -> Gold Dentistry under 2/3/4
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
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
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
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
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
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])

    const jsx = await TrophyRoomPage({})
    const { unmount } = render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.getByText('Podium: 1st–3rd in class')).toBeInTheDocument()
    expect(
      screen.getByText('Dentistry: Gold < 2x/hr · Silver < 3x/hr · Bronze < 4x/hr')
    ).toBeInTheDocument()

    unmount()

    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showDentistryAwards: false,
        dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
      })
    )

    const jsx2 = await TrophyRoomPage({})
    render(jsx2)

    expect(screen.getByText('Podium: 1st–3rd in class')).toBeInTheDocument()
    expect(screen.queryByText(/Dentistry: Gold/i)).not.toBeInTheDocument()
  })

  it('filters by My Trophies matching userId and/or iracingCustomerId without exposing other users IDs', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ iracingCustomerId: 412890 } as never)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      // Match 1: matched via userId even with different custId
      {
        id: 'race-by-user-id',
        subsessionId: 82000001,
        eventName: 'Linked User Race',
        trackName: 'Monza',
        trackConfig: null,
        carClassName: 'GT3',
        startTime: new Date('2026-11-25T12:00:00Z'),
        raceDurationMins: 240,
        finishPositionInClass: 1,
        carsInClass: 15,
        strengthOfField: 2400,
        incidents: 1, // Gold Podium + Gold Dentistry
        isFinished: true,
        isDisqualified: false,
        drivers: [
          {
            custId: 888888,
            userId: 'admin-1',
            displayName: 'Nathan Alt',
            user: { name: 'Nathan Perkins' },
          },
          {
            custId: 555555,
            userId: 'secret-other-user-id',
            displayName: 'Teammate',
            user: { name: 'Teammate' },
          },
        ],
      },
      // Match 2: matched via iracingCustomerId even when driver.userId is null
      {
        id: 'race-by-cust-id',
        subsessionId: 82000002,
        eventName: 'CustId Only Race',
        trackName: 'Spa',
        trackConfig: null,
        carClassName: 'GTP',
        startTime: new Date('2026-10-10T12:00:00Z'),
        raceDurationMins: 240,
        finishPositionInClass: 2,
        carsInClass: 12,
        strengthOfField: 2200,
        incidents: 30, // Silver Podium only
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 412890, userId: null, displayName: 'Nathan P.', user: null }],
      },
      // Non-match: another driver's podium
      sampleResults[2],
    ] as any)

    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    const { container } = render(jsx)

    expect(container.innerHTML).not.toContain('secret-other-user-id')
    expect(screen.getAllByRole('article')).toHaveLength(4)

    const myTrophiesBtn = screen.getByRole('button', { name: /my trophies/i })
    expect(myTrophiesBtn).toHaveAttribute('aria-pressed', 'false')

    await user.click(myTrophiesBtn)
    expect(myTrophiesBtn).toHaveAttribute('aria-pressed', 'true')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=all&mine=1', { scroll: false })

    // Only Linked User Race (2 cards) + CustId Only Race (1 card) remain; Community Invitational excluded
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(3)
    expect(screen.queryByText('Community Invitational')).not.toBeInTheDocument()
    expect(
      screen.getByText('Showing 3 of 4 trophies · 2 Podiums · 1 Dentistry')
    ).toBeInTheDocument()
    expect(screen.getByText('Showing 1 Dentistry Award · 2 Podium Trophies')).toBeInTheDocument()
  })

  it('filters by Trophy Type and cumulative Award Tier (Bronze+, Silver+, Gold only) and syncs URL params', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    // sampleResults yields 4 cards:
    // - race-glen-gtp: Bronze Dentistry (GTP)
    // - race-glen: Gold Podium (GT3)
    // - race-glen: Silver Dentistry (GT3)
    // - race-hosted-solo: Gold Podium (LMP2)
    const jsx = await TrophyRoomPage({})
    render(jsx)

    const tierSelect = screen.getByLabelText('Award Tier')
    expect(tierSelect).toHaveValue('all')
    expect(Array.from(tierSelect.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'All Tiers (Bronze+)',
      'Silver & above',
      'Gold only',
    ])

    // Silver & above -> keeps Gold + Silver (3 cards), drops Bronze Dentistry
    await user.selectOptions(tierSelect, 'silver')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?tier=silver', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.queryByText('Bronze Dentistry · 3.17x/hr')).not.toBeInTheDocument()
    expect(
      screen.getByText('Showing 3 of 4 trophies · 2 Podiums · 1 Dentistry')
    ).toBeInTheDocument()

    // Gold only -> keeps Gold (2 cards: both Podiums)
    await user.selectOptions(tierSelect, 'gold')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?tier=gold', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.queryByText('Silver Dentistry · 2.33x/hr')).not.toBeInTheDocument()

    // Back to All Tiers, then filter Trophy Type to Dentistry Awards
    await user.selectOptions(tierSelect, 'all')
    await user.click(screen.getByRole('button', { name: 'Dentistry Awards' }))
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=dentistry', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(
      screen
        .getAllByRole('article')
        .every((c) => c.getAttribute('data-trophy-kind') === 'dentistry')
    ).toBe(true)

    // Trophy Type = Podiums
    await user.click(screen.getByRole('button', { name: 'Podiums' }))
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=podium', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(
      screen.getAllByRole('article').every((c) => c.getAttribute('data-trophy-kind') === 'podium')
    ).toBe(true)
  })

  it('adapts cleanly when Dentistry Awards preview is toggled off so type=dentistry never traps the user', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    // 1. Live toggle off while ?type=dentistry is active
    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ type: 'dentistry' }),
    })
    const { unmount } = render(jsx)

    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Dentistry Awards' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    await user.click(screen.getByRole('switch', { name: /dentistry awards preview/i }))

    // Dentistry Awards button & type filter adapt out cleanly and Podium trophies remain visible (not trapped!)
    expect(screen.queryByRole('button', { name: 'Dentistry Awards' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText('2 Podium Trophies')).toBeInTheDocument()
    expect(mockReplace).toHaveBeenCalledWith('/trophy-room', { scroll: false })
    unmount()

    // 2. Direct load of ?type=dentistry when showDentistryAwards is already false in localStorage
    window.localStorage.setItem(
      ADMIN_PREVIEW_STORAGE_KEY,
      JSON.stringify({
        showDentistryAwards: false,
        dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
      })
    )
    const jsx2 = await TrophyRoomPage({
      searchParams: Promise.resolve({ type: 'dentistry' }),
    })
    render(jsx2)

    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.queryByText('No trophies match your filters')).not.toBeInTheDocument()
    expect(screen.getByText('2 Podium Trophies')).toBeInTheDocument()
  })

  it('populates Car Class options dynamically and disables with explanatory tooltip when 0-1 classes exist', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    const { unmount } = render(jsx)

    const classSelect = screen.getByLabelText('Car Class')
    expect(classSelect).toBeEnabled()
    expect(Array.from(classSelect.querySelectorAll('option')).map((o) => o.value)).toEqual([
      '',
      'GT3',
      'GTP',
      'LMP2',
    ])

    // Filter to GT3 -> shows 2 GT3 cards and updates URL
    await user.selectOptions(classSelect, 'GT3')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?class=GT3', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText('Showing 2 of 4 trophies · 1 Podium · 1 Dentistry')).toBeInTheDocument()

    // Reset back to All Classes, then toggle My Trophies (only GT3 exists for Nathan in sampleResults) -> disables Car Class!
    await user.selectOptions(classSelect, '')
    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    expect(screen.getByLabelText('Car Class')).toBeDisabled()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      /Only GT3 trophies appear in the active set/i
    )
    unmount()

    // Empty dataset (0 classes) -> disabled with empty-set tooltip
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    render(await TrophyRoomPage({}))
    const emptyClassSelect = screen.getByLabelText('Car Class')
    expect(emptyClassSelect).toBeDisabled()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      /No car classes available in the active trophies/i
    )
  })

  it('searches case-insensitively by event or track name, updates URL debounced, preserves filters on timeframe switch, and resets cleanly from empty state', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    const searchBox = screen.getByRole('searchbox', { name: /search by event or track/i })

    // Case-insensitive track match ("sebring")
    await user.type(searchBox, 'sebring')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Community Invitational')).toBeInTheDocument()
    expect(screen.getByText('Showing 1 of 4 trophies · 1 Podium · 0 Dentistry')).toBeInTheDocument()

    // Switching timeframe preserves active Trophy Room filters (?q=sebring)
    await user.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=all&q=sebring')

    // Clear search restores all 4 cards and clears q immediately
    await user.click(screen.getByRole('button', { name: /clear search/i }))
    expect(searchBox).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(4)

    // Search by event name ("glen") + combine with My Trophies + Gold only -> 1 card
    await user.type(searchBox, 'GLEN')
    expect(screen.getAllByRole('article')).toHaveLength(3)

    // Driver name search ("Marcus Bell") yields empty state (intentional: no driver filtering/search)
    await user.clear(searchBox)
    await user.type(searchBox, 'Marcus Bell')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies match your filters' })
    ).toBeInTheDocument()

    // Click Reset filters in empty state -> restores all 4 cards and pushes clean URL
    const resetButtons = screen.getAllByRole('button', { name: /reset filters/i })
    await user.click(resetButtons[resetButtons.length - 1])
    expect(searchBox).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(4)
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room', { scroll: false })
  })

  it('hydrates combined URL search params on initial server render and debounces search URL updates', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({
        timeframe: 'all',
        mine: '1',
        type: 'podium',
        tier: 'gold',
        class: 'gt3',
        q: 'glen',
      }),
    })
    render(jsx)

    expect(screen.getByRole('button', { name: /my trophies/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Podiums' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Award Tier')).toHaveValue('gold')
    expect(screen.getByLabelText('Car Class')).toHaveValue('GT3')
    expect(screen.getByRole('searchbox', { name: /search by event or track/i })).toHaveValue('glen')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('1st of 18 in GT3')).toBeInTheDocument()

    // Verify debounced router.replace when search changes
    vi.useFakeTimers()
    const searchBox = screen.getByRole('searchbox', { name: /search by event or track/i })
    fireEvent.change(searchBox, { target: { value: 'watkins' } })
    expect(mockReplace).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(mockReplace).toHaveBeenCalledWith(
      '/trophy-room?timeframe=all&mine=1&type=podium&tier=gold&class=GT3&q=watkins',
      { scroll: false }
    )

    // Enter key canonicalizes lowercase URL class param (?class=gt3 -> ?class=GT3)
    mockReplace.mockClear()
    fireEvent.keyDown(searchBox, { key: 'Enter' })
    expect(mockReplace).toHaveBeenCalledWith(
      '/trophy-room?timeframe=all&mine=1&type=podium&tier=gold&class=GT3&q=watkins',
      { scroll: false }
    )
  })

  it('cancels pending search debounce timer when switching timeframe within 250ms', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    vi.useFakeTimers()
    const searchBox = screen.getByRole('searchbox', { name: /search by event or track/i })
    fireEvent.change(searchBox, { target: { value: 'Daytona' } })

    // Click All-Time before the 250ms debounce fires
    fireEvent.click(screen.getByRole('button', { name: 'All-Time' }))
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=all&q=Daytona')

    // Advancing timers past 250ms must NOT fire stale rolling replace
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).not.toHaveBeenCalled()

    // Same for clicking "View All-Time Trophies" empty-state link within <250ms
    fireEvent.change(searchBox, { target: { value: 'NonExistentTrack' } })
    const viewAllTimeLink = screen.getByRole('link', { name: 'View All-Time Trophies' })
    fireEvent.click(viewAllTimeLink)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('prevents in-flight search RSC echoes from overwriting cleared input and preserves clear dispatch', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue(sampleResults as any)

    const initialJsx = await TrophyRoomPage({})
    const { rerender } = render(initialJsx)

    vi.useFakeTimers()
    const searchBox = screen.getByRole('searchbox', { name: /search by event or track/i })

    // 1. Type 'monza' and let debounce fire (RSC still in flight; rawSearchParams.q is still '')
    fireEvent.change(searchBox, { target: { value: 'monza' } })
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(mockReplace).toHaveBeenCalledWith('/trophy-room?q=monza', { scroll: false })

    // 2. Clear input back to '' BEFORE the ?q=monza RSC response arrives
    fireEvent.change(searchBox, { target: { value: '' } })
    expect(searchBox).toHaveValue('')

    // 3. In-flight ?q=monza RSC arrives: must NOT overwrite searchBox back to 'monza'
    const echoJsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ q: 'monza' }),
    })
    rerender(echoJsx)
    expect(screen.getByRole('searchbox', { name: /search by event or track/i })).toHaveValue('')

    // 4. Clearing debounce must still dispatch clean '/trophy-room' against lastDispatchedSearch ('monza')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(mockReplace).toHaveBeenLastCalledWith('/trophy-room', { scroll: false })
  })

  it('prefers authoritative DB null iracingCustomerId over stale session iracingCustomerId for My Trophies', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth as any).mockResolvedValue(adminSession)
    // DB authoritatively has null even though adminSession.user.iracingCustomerId is 412890
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ iracingCustomerId: null } as never)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      {
        ...sampleResults[0],
        // Unlinked driver row with custId 412890 only
        drivers: [{ custId: 412890, userId: null, displayName: 'Nathan P.', user: null }],
      },
    ] as any)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies match your filters' })
    ).toBeInTheDocument()
  })
})
