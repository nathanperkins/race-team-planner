import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'next-auth'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Prisma } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import { mockResolvedPartial, mockResolvedPayload } from '@/lib/test-helpers/prisma-mock'
import TrophyRoomPage from './page'

type TrophyRaceResultPayload = Prisma.RaceResultGetPayload<{
  select: {
    id: true
    subsessionId: true
    eventId: true
    eventName: true
    seriesName: true
    teamName: true
    trackName: true
    trackConfig: true
    carClassName: true
    carClass: {
      select: {
        id: true
        name: true
        shortName: true
        alias: true
      }
    }
    startTime: true
    raceDurationMins: true
    lapsComplete: true
    finishPositionInClass: true
    carsInClass: true
    carsOverall: true
    splitCount: true
    strengthOfField: true
    incidents: true
    isFinished: true
    isDisqualified: true
    drivers: {
      select: {
        custId: true
        userId: true
        displayName: true
        user: {
          select: {
            name: true
            image: true
          }
        }
      }
    }
  }
}>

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

vi.mock('next/link', async () => {
  const { MockNextLink } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextLink }
})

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

const adminSession = makeSession({
  user: {
    id: 'admin-1',
    name: 'Nathan Perkins',
    role: UserRole.ADMIN,
    iracingCustomerId: 412890,
  },
})

const memberSession = makeSession({
  user: {
    id: 'user-2',
    name: 'Maya Lin',
    role: UserRole.USER,
    iracingCustomerId: 520194,
  },
})

const sampleResults = [
  {
    id: 'race-glen',
    subsessionId: 81492031,
    eventId: 'evt-glen-6h',
    eventName: 'IMSA Endurance — 6 Hours of the Glen',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG Blue',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    startTime: new Date('2026-11-22T18:00:00Z'),
    raceDurationMins: 360,
    lapsComplete: 184,
    finishPositionInClass: 1,
    carsInClass: 18,
    strengthOfField: 2180,
    incidents: 14, // 2.33x/hr -> Silver Dentistry under locked 2/3/4 cutoffs
    isFinished: true,
    isDisqualified: false,
    drivers: [
      {
        custId: 412890,
        userId: 'admin-1',
        displayName: 'Nathan P.',
        user: {
          name: 'Nathan Perkins',
          image: 'https://cdn.discordapp.com/avatars/123456/nathan.png',
        },
      },
      {
        custId: 520194,
        userId: 'user-maya',
        displayName: 'Maya Lin',
        user: { name: 'Maya Lin', image: null },
      },
      { custId: 999111, userId: null, displayName: 'Marcus Bell', user: null },
    ],
  },
  {
    id: 'race-glen-gtp',
    subsessionId: 81492104,
    eventId: 'evt-glen-6h',
    eventName: 'IMSA Endurance — 6 Hours of the Glen (GTP)',
    seriesName: 'IMSA Endurance Series',
    teamName: 'SRG Red',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GTP',
    startTime: new Date('2026-11-22T18:00:00Z'),
    raceDurationMins: 360,
    lapsComplete: 201,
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
        user: { name: 'Steven Case', image: null },
      },
    ],
  },
  {
    id: 'race-hosted-solo',
    subsessionId: 80100555,
    eventId: null,
    eventName: 'Community Invitational',
    seriesName: 'Community Series',
    teamName: 'SRG Gold',
    trackName: 'Sebring International Raceway',
    trackConfig: null,
    carClassName: 'LMP2',
    startTime: new Date('2026-09-06T12:00:00Z'),
    raceDurationMins: 240,
    lapsComplete: 112,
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
    window.localStorage.setItem('srg:trophy-room:tour-seen:v1', '1')
    mockCookieGet.mockReturnValue(undefined)
    const prisma = (await import('@/lib/prisma')).default
    mockResolvedPartial(prisma.user.findUnique, { iracingCustomerId: 412890 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects unauthenticated visitors and stale sessions missing user.id to /login without querying the database', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValueOnce(null)
    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()

    mockRedirect.mockClear()
    asAuthMock(auth).mockResolvedValueOnce({
      user: { name: 'Stale User', role: UserRole.USER },
    } as unknown as Session)
    await expect(TrophyRoomPage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('allows regular non-admin members to view Podium + Dentistry trophies under locked 2/3/4 cutoffs with zero preview UI', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPartial(prisma.user.findUnique, { iracingCustomerId: 520194 })
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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
          eventId: true,
          seriesName: true,
          teamName: true,
          lapsComplete: true,
          splitCount: true,
          drivers: {
            select: {
              custId: true,
              userId: true,
              displayName: true,
              user: { select: { name: true, image: true } },
            },
          },
        }),
      })
    )

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /dentistry/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/gold dentistry cutoff/i)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Trophy Room' })).toBeInTheDocument()
    expect(
      screen.getByText(
        "Celebrating our community's podium finishes and clean-driving Dentistry Awards together — newest first."
      )
    ).toBeInTheDocument()

    // Default timeframe is Rolling (Last 1 Year)
    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Select rolling time period')).toHaveValue('1y')

    // All 4 trophies render for regular members under locked 2/3/4 cutoffs, paired by default into 3 cards:
    // 1. race-glen-gtp Bronze Dentistry (3.17x/hr < 4)
    // 2. race-glen Dual (Gold Podium + Silver Dentistry 2.33x/hr < 3)
    // 3. race-hosted-solo Gold Podium
    expect(screen.getByText('4 trophies · 2 Podiums · 2 Dentistry')).toBeInTheDocument()

    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(3)
    // Premier Special Event Hero Plaque promotes race-glen (Dual Gold Podium + Silver Dentistry)
    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'dual')
    expect(cards[0]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[0]).getByText('P1/18 GT3')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Silver Dentistry · 2.33x/hr')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(cards[0]).queryByText('Nathan P.')).not.toBeInTheDocument()
    expect(within(cards[0]).getByText('Marcus Bell')).toBeInTheDocument()

    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[1]).toHaveAttribute('data-trophy-tier', 'bronze')
    expect(within(cards[1]).getByText('Bronze Dentistry · 3.17x/hr')).toBeInTheDocument()

    expect(cards[2]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(within(cards[2]).getByText('P1/1 LMP2')).toBeInTheDocument()

    // Non-competitive guardrails (no driver picker, SRG team filter, tables, leaderboards, or trophy counters)
    expect(container.querySelectorAll('table')).toHaveLength(0)
    expect(screen.queryByRole('combobox', { name: /driver|racer|team/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/leaderboard/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/total trophies/i)).not.toBeInTheDocument()

    // Ensure every SVG linearGradient ID is unique
    const gradientIds = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id)
    expect(gradientIds.length).toBeGreaterThanOrEqual(4)
    expect(new Set(gradientIds).size).toBe(gradientIds.length)

    // Dentistry Award tooltips on Dentistry cards and the Dentistry Awards filter button
    const dentistryFilterButton = screen.getByRole('button', { name: 'Dentistry Awards' })
    const filterTooltipId = dentistryFilterButton.getAttribute('aria-describedby')
    expect(filterTooltipId).toBeTruthy()
    const filterTooltip = document.getElementById(filterTooltipId!)
    expect(filterTooltip).toHaveAttribute('role', 'tooltip')
    expect(filterTooltip).toHaveTextContent(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).'
    )

    const silverCardBadge = within(cards[0]).getByText('Silver Dentistry · 2.33x/hr').parentElement!
    const bronzeCardBadge = within(cards[1]).getByText('Bronze Dentistry · 3.17x/hr').parentElement!
    expect(bronzeCardBadge).toHaveAttribute('tabIndex', '0')
    expect(silverCardBadge).toHaveAttribute('tabIndex', '0')
    const bronzeTooltipId = bronzeCardBadge.getAttribute('aria-describedby')
    const silverTooltipId = silverCardBadge.getAttribute('aria-describedby')
    expect(bronzeTooltipId).toBeTruthy()
    expect(silverTooltipId).toBeTruthy()
    expect(new Set([filterTooltipId, bronzeTooltipId, silverTooltipId]).size).toBe(3)
    for (const id of [bronzeTooltipId!, silverTooltipId!]) {
      const cardTooltip = document.getElementById(id)
      expect(cardTooltip).toHaveAttribute('role', 'tooltip')
      expect(cardTooltip).toHaveTextContent(
        'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).'
      )
    }

    // Podium badge does not attach a Dentistry tooltip
    expect(within(cards[0]).getByText('P1/18 GT3')).not.toHaveAttribute('aria-describedby')

    // Scoring criteria footer stays visible alongside populated trophies
    const footer = screen.getByRole('contentinfo', { name: 'Dentistry Award criteria' })
    expect(footer).toHaveTextContent(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (race duration rounded up to the nearest 5 min).'
    )
  })

  it('ignores stale preview localStorage settings for admins and enforces locked 2/3/4 cutoffs', async () => {
    window.localStorage.setItem(
      'rtp_admin_feature_previews_v1',
      JSON.stringify({
        showDentistryAwards: false,
        dentistryThresholds: { gold: 5, silver: 6, bronze: 7 },
      })
    )

    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /dentistry/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/gold dentistry cutoff/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByText('4 trophies · 2 Podiums · 2 Dentistry')).toBeInTheDocument()
    // SampleGlen (2.33x/hr) remains Silver under locked 2/3/4 cutoffs, ignoring stale 5/6/7 localStorage
    expect(screen.getByText('Silver Dentistry · 2.33x/hr')).toBeInTheDocument()
  })

  it('filters trophies by Rolling (default 1y), All-Time, Year, and iRacing Season, deriving options strictly from eligible trophies', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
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
        // Clean 2024 non-podium race -> 2024 appears in availableYears via Dentistry Award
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
    ])

    // 1. Default Rolling (Last 1 Year) includes 2026 only
    const defaultView = render(await TrophyRoomPage({}))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Petit Le Mans 2026')).toBeInTheDocument()
    expect(screen.queryByText('Daytona 24h 2025')).not.toBeInTheDocument()
    expect(screen.queryByText('Clean Spa 2024')).not.toBeInTheDocument()
    defaultView.unmount()

    // 2. All-Time includes all 3 eligible trophies (2026, 2025, 2024)
    const allView = render(
      await TrophyRoomPage({ searchParams: Promise.resolve({ timeframe: 'all' }) })
    )
    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByText('Petit Le Mans 2026')).toBeInTheDocument()
    expect(screen.getByText('Daytona 24h 2025')).toBeInTheDocument()
    expect(screen.getByText('Clean Spa 2024')).toBeInTheDocument()
    allView.unmount()

    // 3. Year filter shows only years with eligible trophies (2026, 2025, 2024 — never 2023)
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
    expect(screen.getByText('1 trophy · 1 Podium · 0 Dentistry')).toBeInTheDocument()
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

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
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
    ])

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

    asAuthMock(auth).mockResolvedValue(adminSession)
    // 2026-11-23T02:00:00Z is Nov 22, 2026 in America/Los_Angeles
    mockCookieGet.mockReturnValue({ value: 'America/Los_Angeles' })
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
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
    ])

    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(screen.getByText('Nov 22, 2026')).toBeInTheDocument()
  })

  it('renders empty state with both Podium and Dentistry 2/3/4 criteria when no trophies exist', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])

    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.getByRole('contentinfo', { name: 'Dentistry Award criteria' })).toHaveTextContent(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (race duration rounded up to the nearest 5 min).'
    )
  })

  it('filters by My Trophies matching userId and/or iracingCustomerId without exposing other users IDs', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPartial(prisma.user.findUnique, { iracingCustomerId: 412890 })
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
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
    ])

    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    const { container } = render(jsx)

    expect(container.innerHTML).not.toContain('secret-other-user-id')
    expect(screen.getAllByRole('article')).toHaveLength(3)

    const myTrophiesBtn = screen.getByRole('button', { name: /my trophies/i })
    expect(myTrophiesBtn).toHaveAttribute('aria-pressed', 'false')

    await user.click(myTrophiesBtn)
    expect(myTrophiesBtn).toHaveAttribute('aria-pressed', 'true')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?timeframe=all&mine=1', { scroll: false })

    // Only Linked User Race (paired dual card) + CustId Only Race (1 card) remain; Community Invitational excluded
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(2)
    expect(screen.queryByText('Community Invitational')).not.toBeInTheDocument()
    expect(
      screen.getByText('Showing 3 of 4 trophies · 2 Podiums · 1 Dentistry')
    ).toBeInTheDocument()
  })

  it('filters by Trophy Type and exclusive Award Tier (Gold only, Silver only, Bronze only) and syncs URL params', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    // sampleResults yields 4 trophies paired into 3 display items:
    // - race-glen-gtp: Bronze Dentistry (GTP)
    // - race-glen: Gold Podium + Silver Dentistry (GT3, paired)
    // - race-hosted-solo: Gold Podium (LMP2)
    const jsx = await TrophyRoomPage({})
    render(jsx)

    const tierSelect = screen.getByLabelText('Award Tier')
    expect(tierSelect).toHaveValue('all')
    expect(Array.from(tierSelect.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'All Tiers',
      'Gold only',
      'Silver only',
      'Bronze only',
    ])

    // Silver only -> exclusively races with a Silver award (race-glen with Silver Dentistry), keeping its companion Gold Podium, dropping Gold-only & Bronze-only
    await user.selectOptions(tierSelect, 'silver')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?tier=silver', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Silver Dentistry · 2.33x/hr')).toBeInTheDocument()
    expect(screen.queryByText('Bronze Dentistry · 3.17x/hr')).not.toBeInTheDocument()
    expect(screen.getByText('Showing 2 of 4 trophies · 1 Podium · 1 Dentistry')).toBeInTheDocument()

    // Bronze only -> exclusively races with a Bronze award (race-glen-gtp)
    await user.selectOptions(tierSelect, 'bronze')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?tier=bronze', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Bronze Dentistry · 3.17x/hr')).toBeInTheDocument()
    expect(
      screen.getByText('Showing 1 of 4 trophies · 0 Podiums · 1 Dentistry')
    ).toBeInTheDocument()

    // Gold only -> keeps BOTH races with a Gold award AND preserves companion Silver Dentistry on race-glen
    await user.selectOptions(tierSelect, 'gold')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?tier=gold', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText('Silver Dentistry · 2.33x/hr')).toBeInTheDocument()

    // Back to All Tiers, then filter Trophy Type to Dentistry Awards
    await user.selectOptions(tierSelect, 'all')
    await user.click(screen.getByRole('button', { name: 'Dentistry Awards' }))
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=dentistry', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)

    // Trophy Type = Podiums
    await user.click(screen.getByRole('button', { name: 'Podiums' }))
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=podium', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(2)
  })

  it('populates Car Class options dynamically and disables with explanatory tooltip when 0-1 classes exist', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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

    // Filter to GT3 -> shows 1 paired GT3 card (2 trophies) and updates URL
    await user.selectOptions(classSelect, 'GT3')
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?class=GT3', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Showing 2 of 4 trophies · 1 Podium · 1 Dentistry')).toBeInTheDocument()

    // Reset back to All Classes, then toggle My Trophies (only GT3 exists for Nathan in sampleResults) -> disables Car Class!
    await user.selectOptions(classSelect, '')
    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    const disabledClassSelect = screen.getByLabelText('Car Class')
    expect(disabledClassSelect).toBeDisabled()
    const singleClassTooltipId = disabledClassSelect.getAttribute('aria-describedby')
    expect(singleClassTooltipId).toBeTruthy()
    const singleClassTooltip = document.getElementById(singleClassTooltipId!)
    expect(singleClassTooltip).toHaveAttribute('role', 'tooltip')
    expect(singleClassTooltip).toHaveTextContent(/Only GT3 trophies appear in the active set/i)
    unmount()

    // Empty dataset (0 classes) -> disabled with empty-set tooltip
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])
    render(await TrophyRoomPage({}))
    const emptyClassSelect = screen.getByLabelText('Car Class')
    expect(emptyClassSelect).toBeDisabled()
    const emptyClassTooltipId = emptyClassSelect.getAttribute('aria-describedby')
    expect(emptyClassTooltipId).toBeTruthy()
    const emptyClassTooltip = document.getElementById(emptyClassTooltipId!)
    expect(emptyClassTooltip).toHaveAttribute('role', 'tooltip')
    expect(emptyClassTooltip).toHaveTextContent(/No car classes available in the active trophies/i)
  })

  it('searches case-insensitively by event or track name, updates URL debounced, preserves filters on timeframe switch, and resets cleanly from empty state', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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

    // Clear search restores all 3 paired cards and clears q immediately
    await user.click(screen.getByRole('button', { name: /clear search/i }))
    expect(searchBox).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(3)

    // Search by event name ("glen") -> 2 paired cards (race-glen-gtp + race-glen)
    await user.type(searchBox, 'GLEN')
    expect(screen.getAllByRole('article')).toHaveLength(2)

    // Driver name search ("Marcus Bell") yields empty state (intentional: no driver filtering/search)
    await user.clear(searchBox)
    await user.type(searchBox, 'Marcus Bell')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies match your filters' })
    ).toBeInTheDocument()
    expect(screen.getByRole('contentinfo', { name: 'Dentistry Award criteria' })).toHaveTextContent(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (race duration rounded up to the nearest 5 min).'
    )

    // Click Reset filters in empty state -> restores all 3 paired cards and pushes clean URL
    const resetButtons = screen.getAllByRole('button', { name: /reset filters/i })
    await user.click(resetButtons[resetButtons.length - 1])
    expect(searchBox).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room', { scroll: false })
  })

  it('hydrates combined URL search params on initial server render and debounces search URL updates', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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
    expect(screen.getByText('P1/18 GT3')).toBeInTheDocument()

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

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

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

    asAuthMock(auth).mockResolvedValue(adminSession)
    // DB authoritatively has null even though adminSession.user.iracingCustomerId is 412890
    mockResolvedPartial(prisma.user.findUnique, { iracingCustomerId: null })
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        // Unlinked driver row with custId 412890 only
        drivers: [{ custId: 412890, userId: null, displayName: 'Nathan P.', user: null }],
      },
    ])

    const jsx = await TrophyRoomPage({})
    render(jsx)

    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies match your filters' })
    ).toBeInTheDocument()
  })

  it('filters out finished non-podium high-incident results server-side before passing props to the client', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      ...sampleResults,
      {
        id: 'race-non-trophy',
        subsessionId: 89999999,
        eventName: 'Rough Midpack Enduro',
        trackName: 'Monza',
        trackConfig: null,
        carClassName: 'TCR',
        startTime: new Date('2026-11-15T12:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 7,
        carsInClass: 20,
        strengthOfField: 1950,
        incidents: 36, // 6.0x/hr -> no Podium and no Dentistry
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 800001, userId: null, displayName: 'Midpack Driver', user: null }],
      },
    ])

    const jsx = await TrophyRoomPage({})
    const { container } = render(jsx)

    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByText('4 trophies · 2 Podiums · 2 Dentistry')).toBeInTheDocument()
    expect(container.innerHTML).not.toContain('Rough Midpack Enduro')
    expect(container.innerHTML).not.toContain('89999999')
    expect(screen.queryByRole('option', { name: 'TCR' })).not.toBeInTheDocument()
  })

  it('collapses View Options by default, saves per-view selections to browser storage, supports per-view Reset to defaults, and gates Trophy Workshop to admins', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const jsx = await TrophyRoomPage({})
    const { container, unmount } = render(jsx)

    // Default view is Metallic Plaques with View Options collapsed by default
    expect(screen.getByRole('button', { name: /Metallic Plaques/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    const viewOptionsToggle = screen.getByRole('button', { name: /View Options/i })
    expect(viewOptionsToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'Icon style' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(3)

    // Team Cabinet Summary quick filters strip renders directly below the filter box
    const cabinetSummary = screen.getByLabelText('Team cabinet summary')
    expect(within(cabinetSummary).getByText('Gold Podiums')).toBeInTheDocument()
    expect(within(cabinetSummary).getByText('Silver Podiums')).toBeInTheDocument()
    expect(within(cabinetSummary).getByText('Bronze Podiums')).toBeInTheDocument()
    expect(within(cabinetSummary).getByText('Gold Dentistry')).toBeInTheDocument()
    expect(within(cabinetSummary).getByText('Silver Dentistry')).toBeInTheDocument()
    expect(within(cabinetSummary).getByText('Bronze Dentistry')).toBeInTheDocument()

    // Expand View Options -> defaults are Ornate icons, Standard background, Carbon surface, Hero Only
    await user.click(viewOptionsToggle)
    expect(viewOptionsToggle).toHaveAttribute('aria-expanded', 'true')
    const iconsGroup = screen.getByRole('group', { name: 'Icon style' })
    const bgGroup = screen.getByRole('group', { name: 'Border and background style' })
    const surfaceGroup = screen.getByRole('group', { name: 'Surface and gradient style' })
    const specialsGroup = screen.getByRole('group', { name: 'Special events layout' })

    expect(within(iconsGroup).getByRole('button', { name: 'Ornate' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(bgGroup).getByRole('button', { name: 'Standard' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(surfaceGroup).getByRole('button', { name: 'Carbon' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(specialsGroup).getByRole('button', { name: 'Hero Only' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    // Customize Metallic Plaques options -> persists to localStorage & updates URL
    await user.click(within(iconsGroup).getByRole('button', { name: 'Standard' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/trophy-room?icon=standard', { scroll: false })

    await user.click(within(bgGroup).getByRole('button', { name: 'Ornate' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/trophy-room?icon=standard&border=ornate', {
      scroll: false,
    })

    await user.click(within(specialsGroup).getByRole('button', { name: 'Wide Only' }))
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/trophy-room?icon=standard&border=ornate&specials=wide',
      { scroll: false }
    )

    // Switch to Heritage Wall -> retains Heritage Wall's own independent defaults (Ornate / Standard / Carbon / Hero On)
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    expect(mockReplace).toHaveBeenLastCalledWith('/trophy-room?view=wall', { scroll: false })
    expect(container.querySelector('[data-view-concept="wall"]')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Special events layout' })).not.toBeInTheDocument()
    const heroGroup = screen.getByRole('group', { name: 'Heritage Wall hero banner' })
    expect(within(heroGroup).getByRole('button', { name: 'On' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await user.click(within(heroGroup).getByRole('button', { name: 'Off' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/trophy-room?view=wall&specials=none', {
      scroll: false,
    })

    // Switch back to Metallic Plaques -> remembers Metallic Plaques customizations; Reset to defaults resets ONLY Metallic Plaques
    await user.click(screen.getByRole('button', { name: /Metallic Plaques/i }))
    expect(
      within(screen.getByRole('group', { name: 'Icon style' })).getByRole('button', {
        name: 'Standard',
      })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: /Reset to defaults/i }))
    expect(
      within(screen.getByRole('group', { name: 'Icon style' })).getByRole('button', {
        name: 'Ornate',
      })
    ).toHaveAttribute('aria-pressed', 'true')

    // Heritage Wall's saved Hero: Off preference was NOT cleared by resetting Metallic Plaques,
    // and Clubhouse-only Trophy Workshop is not shown in Heritage Wall View Options
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    expect(
      within(screen.getByRole('group', { name: 'Heritage Wall hero banner' })).getByRole('button', {
        name: 'Off',
      })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /Trophy Workshop/i })).not.toBeInTheDocument()

    // Switch to Clubhouse Wall as Admin -> diagnostics/legend are hidden on wall, Trophy Workshop button appears inside View Options Admin Tools
    await user.click(screen.getByRole('button', { name: /Clubhouse Wall/i }))
    expect(screen.queryByLabelText('Clubhouse trophy size buckets')).not.toBeInTheDocument()
    const workshopBtn = screen.getByRole('button', { name: /Trophy Workshop/i })
    await user.click(workshopBtn)
    expect(screen.getByRole('region', { name: 'Admin Trophy Workshop' })).toBeInTheDocument()
    expect(screen.getByLabelText('Clubhouse trophy size buckets')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close Admin Trophy Workshop' }))
    expect(screen.queryByRole('region', { name: 'Admin Trophy Workshop' })).not.toBeInTheDocument()
    unmount()

    // Non-admin member on Clubhouse Wall does NOT see Trophy Workshop or admin diagnostics even with View Options expanded
    asAuthMock(auth).mockResolvedValue(memberSession)
    const memberJsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ view: 'clubhouse' }),
    })
    render(memberJsx)
    expect(screen.getByTestId('clubhouse-wall-view')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    expect(screen.queryByRole('button', { name: /Trophy Workshop/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Clubhouse trophy size buckets')).not.toBeInTheDocument()
  })

  it('opens TrophySpotlightModal with telemetry, Discord avatars, driver profile links, share link, and Copy Discord Summary', async () => {
    const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    try {
      const { auth } = await import('@/lib/auth')
      const prisma = (await import('@/lib/prisma')).default

      asAuthMock(auth).mockResolvedValue(adminSession)
      mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

      const jsx = await TrophyRoomPage({})
      render(jsx)

      // Click Inspect on the dual-award Watkins Glen card
      await user.click(
        screen.getByRole('button', {
          name: 'Inspect trophy details for IMSA Endurance — 6 Hours of the Glen',
        })
      )

      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('aria-modal', 'true')
      expect(within(dialog).getByText('Special Event')).toBeInTheDocument()
      expect(within(dialog).getByText('SRG Blue')).toBeInTheDocument()
      expect(within(dialog).getByText('184')).toBeInTheDocument()
      expect(within(dialog).getByText('6h')).toBeInTheDocument()
      expect(within(dialog).getByText(/Silver Dentistry Clean-Driving Award/i)).toBeInTheDocument()
      expect(within(dialog).getByRole('link', { name: /View Event Plan/i })).toHaveAttribute(
        'href',
        '/events/evt-glen-6h'
      )
      expect(
        within(dialog).getByRole('link', { name: /iRacing Result #81492031/i })
      ).toHaveAttribute(
        'href',
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031'
      )

      // Registered drivers link to their Driver Hub Completed tab
      expect(within(dialog).getByRole('link', { name: /Nathan Perkins/i })).toHaveAttribute(
        'href',
        '/drivers/admin-1?tab=completed'
      )

      // Real Discord avatar renders with referrerPolicy="no-referrer"
      const avatarImg = dialog.querySelector('img')
      expect(avatarImg).toHaveAttribute(
        'src',
        'https://cdn.discordapp.com/avatars/123456/nathan.png'
      )
      expect(avatarImg).toHaveAttribute('referrerpolicy', 'no-referrer')

      // Share link button copies direct award deep link
      await user.click(
        within(dialog).getByRole('button', { name: /Copy direct link to this award/i })
      )
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText.mock.calls[0][0]).toContain('/trophy-room?trophy=race-glen')

      // Copy Discord Summary writes formatted summary with deep link to clipboard, updates button, and announces status
      await user.click(within(dialog).getByRole('button', { name: /Copy Discord Summary/i }))
      expect(writeText).toHaveBeenCalledTimes(2)
      expect(writeText.mock.calls[1][0]).toContain('IMSA Endurance — 6 Hours of the Glen')
      expect(writeText.mock.calls[1][0]).toContain('/trophy-room?trophy=race-glen')
      expect(within(dialog).getByRole('button', { name: /Copied Summary/i })).toBeInTheDocument()
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        'Discord trophy summary copied to clipboard.'
      )

      // Escape closes the Spotlight Modal cleanly, and reopening resets copied state
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      await user.click(
        screen.getByRole('button', {
          name: 'Inspect trophy details for IMSA Endurance — 6 Hours of the Glen',
        })
      )
      const reopenedDialog = screen.getByRole('dialog')
      expect(
        within(reopenedDialog).getByRole('button', { name: /Copy Discord Summary/i })
      ).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      if (originalClipboardDescriptor) {
        Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard
      }
    }
  })

  it('strips non-allowlisted avatar URLs server-side before rendering client views', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        drivers: [
          {
            custId: 412890,
            userId: 'admin-1',
            displayName: 'Nathan P.',
            user: {
              name: 'Nathan Perkins',
              image: 'https://evil.example.com/avatars/tracker.png',
            },
          },
          {
            custId: 520194,
            userId: 'user-maya',
            displayName: 'Maya Lin',
            user: {
              name: 'Maya Lin',
              image: '/\\evil.example.com/slash.png',
            },
          },
        ],
      },
    ])

    const jsx = await TrophyRoomPage({})
    const { container } = render(jsx)

    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(container.innerHTML).not.toContain('evil.example.com')
  })

  it('gates Sample Data strictly to admins inside collapsible View Options (defaulting to Live DB) and ignores ?sample=1 for non-admins', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    // 1. Non-admin member never sees Sample Data toggle (even inside View Options) and ?sample=1 is ignored
    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const memberJsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all', sample: '1' }),
    })
    const { unmount: unmountMember } = render(memberJsx)
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.queryByRole('group', { name: 'Trophy Room data source' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    expect(screen.queryByRole('group', { name: 'Trophy Room data source' })).not.toBeInTheDocument()
    unmountMember()

    // 2. Admin sees clean uncluttered toolbar by default (Live DB), with Sample Data tucked inside View Options
    asAuthMock(auth).mockResolvedValue(adminSession)
    const jsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    const { container, unmount } = render(jsx)

    // Collapsed by default: data source switcher is hidden until View Options opens
    expect(screen.queryByRole('group', { name: 'Trophy Room data source' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(3)

    // Open View Options -> Admin Preview Data switcher appears, defaulting to Live DB
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    const sourceGroup = screen.getByRole('group', { name: 'Trophy Room data source' })
    const sampleBtn = within(sourceGroup).getByRole('button', { name: 'Sample Data (20)' })
    const liveBtn = within(sourceGroup).getByRole('button', { name: 'Live DB (3)' })

    expect(liveBtn).toHaveAttribute('aria-pressed', 'true')
    expect(sampleBtn).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.queryByText(
        'Showing 20 sample trophies for admin layout preview — live database untouched'
      )
    ).not.toBeInTheDocument()

    // Switch to Sample Data (20) -> renders all 20 curated races (30 trophies: 16 Podiums + 14 Dentistry)
    await user.click(sampleBtn)
    expect(sampleBtn).toHaveAttribute('aria-pressed', 'true')
    expect(liveBtn).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.getByText(
        'Showing 20 sample trophies for admin layout preview — live database untouched'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('30 trophies · 16 Podiums · 14 Dentistry')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(20)
    expect(screen.getByText('Petit Le Mans 6 Hours')).toBeInTheDocument()
    expect(screen.getByText('Daytona 24 Hours')).toBeInTheDocument()

    // Car class dropdown dynamically includes all 5 showcase classes
    const classSelect = screen.getByLabelText('Car Class')
    expect(Array.from(classSelect.querySelectorAll('option')).map((o) => o.value)).toEqual([
      '',
      'GT3',
      'GT4',
      'GTP',
      'LMP2',
      'PCup',
    ])

    // Heritage Wall works cleanly on Sample Data
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    expect(container.querySelector('[data-view-concept="wall"]')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(20)

    // Switch back to Metallic Plaques and filter by My Trophies -> 12 viewerDrove sample races with viewer chip highlight
    await user.click(screen.getByRole('button', { name: /Metallic Plaques/i }))
    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    expect(screen.getAllByRole('article')).toHaveLength(12)
    expect(container.querySelectorAll('[data-viewer="true"]').length).toBeGreaterThanOrEqual(12)
    expect(screen.queryByText('Imola 4h')).not.toBeInTheDocument()

    // Open Spotlight Modal on a sample race, then switch back to Live DB -> modal closes and Live DB restores
    await user.click(
      screen.getByRole('button', {
        name: 'Inspect trophy details for Petit Le Mans 6 Hours',
      })
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await user.click(liveBtn)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(liveBtn).toHaveAttribute('aria-pressed', 'true')
    expect(sampleBtn).toHaveAttribute('aria-pressed', 'false')
    // My Trophies filter is still active, leaving Nathan's 1 Live DB card (Watkins Glen)
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('IMSA Endurance — 6 Hours of the Glen')).toBeInTheDocument()
    unmount()

    // Admin ?sample=1 initializes Sample Data directly even when Live DB is empty
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])
    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ timeframe: 'all', sample: '1' }),
      })
    )
    expect(screen.getAllByRole('article')).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    expect(screen.getByRole('button', { name: 'Sample Data (20)' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Live DB (0)' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('shows a dismissible notice and strips ?trophy= (preserving sibling params) for unknown or malformed deep links', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const { unmount } = render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({
          timeframe: 'all',
          type: 'podium',
          trophy: 'unknown-award-id',
        }),
      })
    )

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      "That award wasn't found in the Trophy Room."
    )
    expect(mockReplace).toHaveBeenCalledWith('/trophy-room?timeframe=all&type=podium', {
      scroll: false,
    })

    await user.click(screen.getByRole('button', { name: 'Dismiss award not found notice' }))
    expect(
      screen.queryByText("That award wasn't found in the Trophy Room.")
    ).not.toBeInTheDocument()
    unmount()

    // Malformed ?trophy=bad!id also triggers recovery banner, strips param, and suppresses tour auto-start
    mockReplace.mockClear()
    window.localStorage.removeItem('srg:trophy-room:tour-seen:v1')
    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ trophy: 'bad!id/hack' }),
      })
    )
    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      "That award wasn't found in the Trophy Room."
    )
    expect(mockReplace).toHaveBeenCalledWith('/trophy-room', { scroll: false })
  })

  it('auto-opens valid ?trophy= deep links (including outside active timeframe), supports Prev/Next navigation, and suppresses auto-start tour', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    // Clear tour-seen to verify deep link suppresses auto-starting the tour
    window.localStorage.removeItem('srg:trophy-room:tour-seen:v1')

    const olderRace = {
      ...sampleResults[2],
      id: 'race-vintage-2024',
      subsessionId: 70001111,
      eventName: 'Daytona 24 Hours (2024)',
      startTime: new Date('2024-01-20T13:00:00Z'),
    }

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      ...sampleResults,
      olderRace,
    ])

    // 1. In-timeframe deep link opens modal with Next/Previous trophy navigation
    const { unmount } = render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ trophy: 'race-glen' }),
      })
    )

    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('IMSA Endurance — 6 Hours of the Glen')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: /Next trophy/i }))
    expect(
      within(screen.getByRole('dialog')).getByText('Community Invitational')
    ).toBeInTheDocument()

    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Previous trophy/i })
    )
    expect(
      within(screen.getByRole('dialog')).getByText('IMSA Endurance — 6 Hours of the Glen')
    ).toBeInTheDocument()
    unmount()

    // 2. Outside-timeframe deep link (2024 race under default 1y rolling window) still opens modal and hides Prev/Next
    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ trophy: 'race-vintage-2024' }),
      })
    )
    const olderDialog = screen.getByRole('dialog')
    expect(within(olderDialog).getByText('Daytona 24 Hours (2024)')).toBeInTheDocument()
    expect(
      within(olderDialog).queryByRole('button', { name: /Next trophy/i })
    ).not.toBeInTheDocument()
    expect(
      within(olderDialog).queryByRole('button', { name: /Previous trophy/i })
    ).not.toBeInTheDocument()
  })

  it('auto-starts the 4-step Guided Tour once on first visit, highlights active target, supports Back/Next/Done/Skip/Escape persistence, and replays via Tour button', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    window.localStorage.removeItem('srg:trophy-room:tour-seen:v1')
    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const { container, unmount } = render(await TrophyRoomPage({}))

    // Auto-starts at Step 1 of 4 and highlights [data-tour-target="timeframe"]
    const tour = screen.getByRole('region', { name: 'Trophy Room walkthrough' })
    expect(within(tour).getByText('Quick Tour · Step 1 of 4')).toBeInTheDocument()
    expect(within(tour).getByText('Timeframe & Seasons')).toBeInTheDocument()
    expect(within(tour).queryByRole('button', { name: /Back/i })).not.toBeInTheDocument()
    expect(container.querySelector('[data-tour-target="timeframe"]')).toHaveAttribute(
      'data-tour-active',
      'true'
    )

    // Step 1 -> 2 -> Back to 1 -> 2 -> 3 -> 4 -> Done
    await user.click(within(tour).getByRole('button', { name: /Next/i }))
    expect(within(tour).getByText('Quick Tour · Step 2 of 4')).toBeInTheDocument()
    expect(within(tour).getByText('Filters, Quick Stats & Dentistry Awards')).toBeInTheDocument()
    expect(container.querySelector('[data-tour-target="timeframe"]')).not.toHaveAttribute(
      'data-tour-active'
    )
    expect(container.querySelector('[data-tour-target="filters"]')).toHaveAttribute(
      'data-tour-active',
      'true'
    )

    await user.click(within(tour).getByRole('button', { name: /Back/i }))
    expect(within(tour).getByText('Quick Tour · Step 1 of 4')).toBeInTheDocument()

    await user.click(within(tour).getByRole('button', { name: /Next/i }))
    await user.click(within(tour).getByRole('button', { name: /Next/i }))
    expect(within(tour).getByText('Quick Tour · Step 3 of 4')).toBeInTheDocument()
    expect(within(tour).getByText('Three Views & View Options')).toBeInTheDocument()

    await user.click(within(tour).getByRole('button', { name: /Next/i }))
    expect(within(tour).getByText('Quick Tour · Step 4 of 4')).toBeInTheDocument()
    expect(within(tour).getByText('Hover, Click & Share')).toBeInTheDocument()

    await user.click(within(tour).getByRole('button', { name: 'Done' }))
    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()
    expect(container.querySelector('[data-tour-active="true"]')).toBeNull()
    expect(window.localStorage.getItem('srg:trophy-room:tour-seen:v1')).toBe('1')
    unmount()

    // Second visit does NOT auto-open; Tour button replays, Skip and Escape both dismiss cleanly
    render(await TrophyRoomPage({}))
    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()

    const tourBtn = screen.getByRole('button', { name: 'Start Trophy Room tour' })
    expect(tourBtn).toHaveAttribute('aria-expanded', 'false')
    await user.click(tourBtn)
    expect(tourBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Trophy Room walkthrough' })).toBeInTheDocument()
    expect(screen.getByText('Quick Tour · Step 1 of 4')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Skip' }))
    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()

    await user.click(tourBtn)
    expect(screen.getByRole('region', { name: 'Trophy Room walkthrough' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(
      screen.queryByRole('region', { name: 'Trophy Room walkthrough' })
    ).not.toBeInTheDocument()
  })

  it('filters exclusively and syncs URL, counts, and dropdown when clicking all 6 Team Cabinet Summary quick filter stats', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    // Fixture covering every Podium & Dentistry tier (Gold/Silver/Bronze) so every quick filter proves non-empty exclusive matching
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      ...sampleResults,
      {
        ...sampleResults[0],
        id: 'race-silver-podium-gold-dentistry',
        subsessionId: 88880011,
        eventName: 'Daytona 24hr Special',
        finishPositionInClass: 2, // Silver Podium
        raceDurationMins: 360,
        incidents: 6, // 1.00x/hr -> Gold Dentistry
      },
      {
        ...sampleResults[0],
        id: 'race-bronze-podium',
        subsessionId: 88880012,
        eventName: 'Spa 6hr Endurance',
        finishPositionInClass: 3, // Bronze Podium
        raceDurationMins: 360,
        incidents: 30, // 5.00x/hr -> no Dentistry
      },
    ])

    render(await TrophyRoomPage({}))

    const cabinet = screen.getByLabelText('Team cabinet summary')
    const tierSelect = screen.getByLabelText('Award Tier')
    const goldPodiumBtn = within(cabinet).getByRole('button', { name: /^2 Gold Podiums/i })
    const silverPodiumBtn = within(cabinet).getByRole('button', { name: /^1 Silver Podiums/i })
    const bronzePodiumBtn = within(cabinet).getByRole('button', { name: /^1 Bronze Podiums/i })
    const goldDentistryBtn = within(cabinet).getByRole('button', { name: /^1 Gold Dentistry/i })
    const silverDentistryBtn = within(cabinet).getByRole('button', {
      name: /^1 Silver Dentistry/i,
    })
    const bronzeDentistryBtn = within(cabinet).getByRole('button', {
      name: /^1 Bronze Dentistry/i,
    })

    // Gold Podiums -> race-glen + race-hosted-solo (2 races)
    await user.click(goldPodiumBtn)
    expect(goldPodiumBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('gold')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=podium&tier=gold', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(2)

    // Clicking active quick filter again clears back to all 5 races and pushes clean '/trophy-room'
    await user.click(goldPodiumBtn)
    expect(goldPodiumBtn).toHaveAttribute('aria-pressed', 'false')
    expect(tierSelect).toHaveValue('all')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(5)

    // Silver Podiums -> exclusively Daytona 24hr Special (1 race)
    await user.click(silverPodiumBtn)
    expect(silverPodiumBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('silver')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=podium&tier=silver', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Daytona 24hr Special')).toBeInTheDocument()

    // Switching directly to Bronze Podiums clears aria-pressed on Silver Podiums -> Spa 6hr Endurance
    await user.click(bronzePodiumBtn)
    expect(silverPodiumBtn).toHaveAttribute('aria-pressed', 'false')
    expect(bronzePodiumBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('bronze')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=podium&tier=bronze', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Spa 6hr Endurance')).toBeInTheDocument()

    // Gold Dentistry -> exclusively Daytona 24hr Special (1 race)
    await user.click(goldDentistryBtn)
    expect(bronzePodiumBtn).toHaveAttribute('aria-pressed', 'false')
    expect(goldDentistryBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('gold')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=dentistry&tier=gold', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Daytona 24hr Special')).toBeInTheDocument()

    // Silver Dentistry -> exclusively race-glen (1 race)
    await user.click(silverDentistryBtn)
    expect(goldDentistryBtn).toHaveAttribute('aria-pressed', 'false')
    expect(silverDentistryBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('silver')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=dentistry&tier=silver', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)

    // Bronze Dentistry -> exclusively race-glen-gtp (1 race)
    await user.click(bronzeDentistryBtn)
    expect(silverDentistryBtn).toHaveAttribute('aria-pressed', 'false')
    expect(bronzeDentistryBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tierSelect).toHaveValue('bronze')
    expect(mockPush).toHaveBeenLastCalledWith('/trophy-room?type=dentistry&tier=bronze', {
      scroll: false,
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('propagates real RaceResult.splitCount from PostgreSQL into ClubhouseWallView without estimated-split fallback notice', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(
      prisma.raceResult.findMany,
      sampleResults.map((row) => ({ ...row, carsOverall: 50, splitCount: 16 }))
    )

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ view: 'clubhouse' }),
      })
    )

    // Trophy Workshop is tucked inside View Options (not orphaned above the wall)
    expect(screen.queryByRole('button', { name: /Trophy Workshop/i })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    await user.click(screen.getByRole('button', { name: /Trophy Workshop/i }))
    expect(screen.getByRole('region', { name: 'Admin Trophy Workshop' })).toBeInTheDocument()
    // Real splitCount present on every race -> no "estimated" disclaimer shown
    expect(screen.queryByText(/Split totals estimated on Live DB/i)).not.toBeInTheDocument()
  })

  it('covers all 15 unique podium/dentistry award combinations across 7 seasons in PREVIEW_MOCK_TROPHY_RESULTS', async () => {
    const { PREVIEW_MOCK_TROPHY_RESULTS } = await import('./views/previewMockData')
    const { buildTrophyDisplayItems, expandTrophyCards } = await import('@/lib/trophy-utils')

    expect(PREVIEW_MOCK_TROPHY_RESULTS).toHaveLength(20)

    const cards = expandTrophyCards(PREVIEW_MOCK_TROPHY_RESULTS)
    const pairedItems = buildTrophyDisplayItems(cards, { paired: true })
    expect(pairedItems).toHaveLength(20)

    const combos = new Set(
      pairedItems.map((item) => `${item.podium?.tier ?? 'NONE'}+${item.dentistry?.tier ?? 'NONE'}`)
    )
    expect(combos).toEqual(
      new Set([
        'GOLD+NONE',
        'SILVER+NONE',
        'BRONZE+NONE',
        'NONE+GOLD',
        'NONE+SILVER',
        'NONE+BRONZE',
        'GOLD+GOLD',
        'SILVER+SILVER',
        'BRONZE+BRONZE',
        'GOLD+SILVER',
        'GOLD+BRONZE',
        'SILVER+GOLD',
        'SILVER+BRONZE',
        'BRONZE+GOLD',
        'BRONZE+SILVER',
      ])
    )

    const seasons = new Set(pairedItems.map((item) => item.seasonLabel))
    expect(seasons).toEqual(
      new Set(['2026 S4', '2026 S3', '2026 S2', '2026 S1', '2025 S4', '2025 S3', '2025 S2'])
    )
  })

  it('does not show the missing-award banner when closing a valid deep-linked award modal before router.replace settles', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ trophy: 'race-glen' }),
      })
    )

    // Modal opens for valid deep link without missing-award notice
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(
      screen.queryByText(/That award wasn't found in the Trophy Room/i)
    ).not.toBeInTheDocument()

    // Pressing Escape clears local inspectedTrophyId while rawSearchParams.trophy is still present
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/That award wasn't found in the Trophy Room/i)
    ).not.toBeInTheDocument()
  })

  it('renders a spotlight cutout overlay, anchors below/above with viewport clamping, resolves showcase article, and clears stale layout on close', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { TROPHY_ROOM_TOUR_STORAGE_KEY } = await import('./views/TrophyRoomTour')

    window.localStorage.removeItem(TROPHY_ROOM_TOUR_STORAGE_KEY)
    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    const origInnerWidth = window.innerWidth
    const origInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })

    const makeRect = (top: number, left: number, width: number, height: number): DOMRect =>
      ({
        top,
        left,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        // Near right edge -> tests horizontal clamping
        if (this.getAttribute('data-tour-target') === 'timeframe') {
          return makeRect(80, 1200, 220, 44)
        }
        // Near bottom of viewport -> tests placement="above"
        if (this.getAttribute('data-tour-target') === 'filters') {
          return makeRect(780, 200, 900, 48)
        }
        if (this.getAttribute('data-tour-target') === 'views') {
          return makeRect(220, 200, 900, 44)
        }
        // Step 4 resolves first <article> inside showcase
        if (this.tagName === 'ARTICLE') {
          return makeRect(320, 220, 960, 220)
        }
        return makeRect(0, 0, 0, 0)
      })

    try {
      render(await TrophyRoomPage({}))

      // Step 1: placed below timeframe, clamped within 1440px right edge (1440 - 390 - 12 = 1038)
      const overlay = await screen.findByTestId('tour-spotlight-overlay')
      expect(overlay).toBeInTheDocument()
      const tour = screen.getByRole('region', { name: 'Trophy Room walkthrough' })
      expect(tour).toHaveAttribute('data-tour-placement', 'below')
      expect(tour.style.left).toBe('1038px')

      // Step 2: target near bottom -> flips to placement="above"
      await user.click(screen.getByRole('button', { name: 'Next' }))
      await waitFor(() => expect(tour).toHaveAttribute('data-tour-placement', 'above'))

      // Step 3 -> Step 4: resolves first <article> inside showcase
      await user.click(screen.getByRole('button', { name: 'Next' }))
      await user.click(screen.getByRole('button', { name: 'Next' }))
      const firstArticle = screen.getAllByRole('article')[0]
      await waitFor(() => {
        expect(firstArticle).toHaveAttribute('data-tour-active', 'true')
        expect(firstArticle).toHaveAttribute('data-tour-spotlight', 'true')
      })

      // Closing tour removes overlay and clears active attributes
      await user.click(screen.getByRole('button', { name: 'Done' }))
      expect(screen.queryByTestId('tour-spotlight-overlay')).not.toBeInTheDocument()
      expect(firstArticle).not.toHaveAttribute('data-tour-active')
      expect(firstArticle).not.toHaveAttribute('data-tour-spotlight')
    } finally {
      rectSpy.mockRestore()
      Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    }
  })

  it('hides Admin Trophy Workshop toggle in View Options when Clubhouse Wall has no matching awards', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ view: 'clubhouse' }),
      })
    )

    await user.click(screen.getByRole('button', { name: /View Options/i }))
    expect(screen.getByRole('group', { name: 'Trophy Room data source' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Trophy Workshop/i })).not.toBeInTheDocument()
  })

  it('uses "Marquee Special Event" on Metallic Plaques hero and omits visible Inspect pills on both Metallic Plaques and Heritage Wall heroes while keeping full-card click to inspect', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-daytona-24',
        subsessionId: 88990011,
        eventName: 'Daytona 24hr Special',
        seriesName: 'iRacing Special Events',
        raceDurationMins: 1440,
      },
      sampleResults[1],
    ])

    render(await TrophyRoomPage({}))

    // Metallic Plaques hero heading is "Marquee Special Event" with no visible "Inspect Plaque" text
    const heroSection = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(
      within(heroSection).getByRole('heading', { level: 2, name: 'Marquee Special Event' })
    ).toBeInTheDocument()
    expect(within(heroSection).queryByText(/Inspect Plaque/i)).not.toBeInTheDocument()

    // Full-card button trigger still opens TrophySpotlightModal
    await user.click(
      within(heroSection).getByRole('button', {
        name: 'Inspect trophy details for Daytona 24hr Special',
      })
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Switch to Heritage Wall -> marquee hero has no visible "Inspect" pill text, yet clicking opens modal
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    const heritageHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(heritageHero).queryByText(/^Inspect$/i)).not.toBeInTheDocument()
    await user.click(
      within(heritageHero).getByRole('button', {
        name: 'Inspect trophy details for Daytona 24hr Special',
      })
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Switch to Clubhouse Wall -> shelf plank stage marks labeled=false in Hover Only and labeled=true in Minimal
    await user.click(screen.getByRole('button', { name: /Clubhouse Wall/i }))
    const wall = screen.getByTestId('clubhouse-wall-view')
    expect(wall.querySelector('[data-shelf-labeled="false"]')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    const labelsGroup = screen.getByRole('group', { name: 'Clubhouse wall labels' })
    await user.click(within(labelsGroup).getByRole('button', { name: 'Minimal' }))
    expect(wall.querySelector('[data-shelf-labeled="true"]')).toBeInTheDocument()
  })

  it('shows actual class finish position (not FIN) on Dentistry-only marquee heroes, omits visible Inspect labels on regular plaques, and defaults Clubhouse plaques to Nailed Above', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-spa-24-dentistry-only',
        subsessionId: 88990022,
        eventName: 'Spa 24hr Special',
        seriesName: 'iRacing Special Events',
        raceDurationMins: 1440,
        finishPositionInClass: 7,
        carsInClass: 22,
        incidents: 40, // 1.67x/hr -> Gold Dentistry, non-podium P7/22
      },
      sampleResults[1],
    ])

    render(await TrophyRoomPage({}))

    // Metallic Plaques: Dentistry-only marquee hero shows P7/22 instead of FIN, and no visible "Inspect" labels anywhere
    const plaquesHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(plaquesHero).getByText('P7/22')).toBeInTheDocument()
    expect(within(plaquesHero).queryByText('FIN')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Inspect$/i)).not.toBeInTheDocument()

    // Regular plaque card in Metallic Plaques is still clickable via its full-card accessible button
    await user.click(
      screen.getByRole('button', {
        name: `Inspect trophy details for ${sampleResults[1].eventName}`,
      })
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Heritage Wall: Dentistry-only marquee hero shows P7 / 22 instead of FIN, and regular rows omit visible "Inspect"
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    const heritageHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(heritageHero).getByText('P7 / 22')).toBeInTheDocument()
    expect(within(heritageHero).queryByText('FIN')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Inspect$/i)).not.toBeInTheDocument()

    // Regular timeline row in Heritage Wall is still clickable via its full-card accessible button
    await user.click(
      screen.getByRole('button', {
        name: `Inspect trophy details for ${sampleResults[1].eventName}`,
      })
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Clubhouse Wall: Plaques placement defaults to "Nailed Above"
    await user.click(screen.getByRole('button', { name: /Clubhouse Wall/i }))
    await user.click(screen.getByRole('button', { name: /View Options/i }))
    const plaquesGroup = screen.getByRole('group', { name: 'Clubhouse plaque placement layout' })
    expect(within(plaquesGroup).getByRole('button', { name: 'Nailed Above' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('omits /1 denominator when carsInClass is missing on Dentistry-only marquee hero and falls back to FIN when finishPositionInClass is invalid', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-spa-no-class-size',
        subsessionId: 88990023,
        eventName: 'Spa 24hr Missing Class Size',
        seriesName: 'iRacing Special Events',
        raceDurationMins: 1440,
        finishPositionInClass: 7,
        carsInClass: 0,
        incidents: 40,
      },
    ])

    const { unmount } = render(await TrophyRoomPage({}))
    const plaquesHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(plaquesHero).getByText('P7')).toBeInTheDocument()
    expect(within(plaquesHero).queryByText('P7/1')).not.toBeInTheDocument()
    unmount()

    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-spa-unknown-finish',
        subsessionId: 88990024,
        eventName: 'Spa 24hr Unknown Finish',
        seriesName: 'iRacing Special Events',
        raceDurationMins: 1440,
        finishPositionInClass: 0,
        carsInClass: 22,
        incidents: 40,
      },
    ])

    render(await TrophyRoomPage({}))
    const fallbackHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(fallbackHero).getByText('FIN')).toBeInTheDocument()
  })

  it('displays Clean Rate on Podium-only Marquee Special Event hero in both Metallic Plaques and Heritage Wall even without a Dentistry Award', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-n24-podium-only',
        subsessionId: 88990025,
        eventName: 'Nürburgring 24 Hours',
        seriesName: 'iRacing Special Events',
        raceDurationMins: 1440,
        finishPositionInClass: 3,
        carsInClass: 22,
        incidents: 124, // 5.17x/hr -> Podium only (no Dentistry Award)
      },
    ])

    const { unmount } = render(await TrophyRoomPage({}))

    const plaquesHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    const plaquesCleanRate = within(plaquesHero).getByText('5.17x/hr')
    expect(plaquesCleanRate).toBeInTheDocument()
    expect(plaquesCleanRate.className).not.toMatch(/valEmerald/)
    expect(within(plaquesHero).queryByText('—')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    const heritageHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    const heritageCleanRate = within(heritageHero).getByText('5.17x/hr')
    expect(heritageCleanRate).toBeInTheDocument()
    expect(heritageCleanRate.className).not.toMatch(/teleClean/)
    expect(within(heritageHero).getByText('124x total')).toBeInTheDocument()
    expect(within(heritageHero).queryByText('Podium Honor')).not.toBeInTheDocument()
    unmount()

    // Falls back to "—" (and "Podium Honor" on Heritage Wall) when raceDurationMins is missing
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-daytona-missing-duration',
        subsessionId: 88990026,
        eventName: 'Daytona 24 Hours',
        seriesName: 'iRacing Special Events',
        raceDurationMins: null,
        finishPositionInClass: 1,
        carsInClass: 18,
        incidents: 80,
      },
    ])

    render(await TrophyRoomPage({}))
    const fallbackHeritageHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(fallbackHeritageHero).getByText('Podium Honor')).toBeInTheDocument()
    expect(within(fallbackHeritageHero).getAllByText('—')).toHaveLength(2)
    expect(within(fallbackHeritageHero).queryByText(/x\/hr/i)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Metallic Plaques/i }))
    const fallbackPlaquesHero = screen.getByRole('region', { name: 'Marquee Special Event' })
    expect(within(fallbackPlaquesHero).getAllByText('—')).toHaveLength(2)
    expect(within(fallbackPlaquesHero).queryByText(/x\/hr/i)).not.toBeInTheDocument()
  })

  it('filters to Double Awards (Podium + Dentistry in one event), syncs ?type=double, and works across views and tiers', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-double-gold-silver',
        subsessionId: 88990031,
        eventName: 'Watkins Glen 6 Hours',
        seriesName: 'IMSA Endurance Series',
        raceDurationMins: 360,
        finishPositionInClass: 1, // Gold Podium
        carsInClass: 20,
        incidents: 15, // 2.50x/hr -> Silver Dentistry (Double Award)
      },
      {
        ...sampleResults[0],
        id: 'race-podium-only',
        subsessionId: 88990032,
        eventName: 'Monza 3 Hours',
        seriesName: 'GT Endurance Series',
        raceDurationMins: 180,
        finishPositionInClass: 1, // Gold Podium only
        carsInClass: 18,
        incidents: 18, // 6.00x/hr -> No Dentistry
      },
      {
        ...sampleResults[0],
        id: 'race-dentistry-only',
        subsessionId: 88990033,
        eventName: 'Road Atlanta 6 Hours',
        seriesName: 'IMSA Endurance Series',
        raceDurationMins: 360,
        finishPositionInClass: 6, // No Podium
        carsInClass: 18,
        incidents: 6, // 1.00x/hr -> Gold Dentistry only
      },
    ])

    render(await TrophyRoomPage({}))

    // All three races are initially visible
    expect(screen.getByText('Watkins Glen 6 Hours')).toBeInTheDocument()
    expect(screen.getByText('Monza 3 Hours')).toBeInTheDocument()
    expect(screen.getByText('Road Atlanta 6 Hours')).toBeInTheDocument()

    // Click Double Awards in the Award Type control
    const typeGroup = screen.getByRole('group', { name: 'Trophy type filter' })
    const doubleBtn = within(typeGroup).getByRole('button', { name: 'Double Awards' })
    expect(doubleBtn).toHaveAttribute('aria-pressed', 'false')
    expect(doubleBtn).toHaveAccessibleDescription(
      'Races where the team earned both a Podium Trophy and a Dentistry Award in the same event.'
    )

    await user.click(doubleBtn)

    expect(doubleBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Watkins Glen 6 Hours')).toBeInTheDocument()
    expect(screen.queryByText('Monza 3 Hours')).not.toBeInTheDocument()
    expect(screen.queryByText('Road Atlanta 6 Hours')).not.toBeInTheDocument()
    expect(mockPush).toHaveBeenCalledWith(expect.stringContaining('type=double'), {
      scroll: false,
    })

    // Exclusive tier filter (Silver only) keeps the Double Award race because its Dentistry Award is Silver
    const tierSelect = screen.getByLabelText('Award Tier')
    await user.selectOptions(tierSelect, 'silver')
    expect(screen.getByText('Watkins Glen 6 Hours')).toBeInTheDocument()

    // Exclusive tier filter (Bronze only) yields empty state cleanly
    await user.selectOptions(tierSelect, 'bronze')
    expect(screen.getByText('No trophies match your filters')).toBeInTheDocument()

    // Reset tier back to All Tiers and verify Heritage Wall & Clubhouse Wall also show only the Double Award
    await user.selectOptions(tierSelect, 'all')
    await user.click(screen.getByRole('button', { name: /Heritage Wall/i }))
    expect(screen.getByText('Watkins Glen 6 Hours')).toBeInTheDocument()
    expect(screen.queryByText('Monza 3 Hours')).not.toBeInTheDocument()
    expect(screen.queryByText('Road Atlanta 6 Hours')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Clubhouse Wall/i }))
    const clubhouseWall = screen.getByTestId('clubhouse-wall-view')
    expect(clubhouseWall).toBeInTheDocument()
    expect(
      within(clubhouseWall).getAllByRole('button', { name: /Watkins Glen 6 Hours/i })
    ).toHaveLength(2)
    expect(
      within(clubhouseWall).queryByRole('button', { name: /Monza 3 Hours/i })
    ).not.toBeInTheDocument()
    expect(
      within(clubhouseWall).queryByRole('button', { name: /Road Atlanta 6 Hours/i })
    ).not.toBeInTheDocument()

    // Reset filters clears Double Awards and restores all races
    await user.click(screen.getByRole('button', { name: /Metallic Plaques/i }))
    await user.click(screen.getByRole('button', { name: /Reset filters/i }))
    expect(doubleBtn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Monza 3 Hours')).toBeInTheDocument()
    expect(screen.getByText('Road Atlanta 6 Hours')).toBeInTheDocument()
  })

  it('hydrates ?type=double from initial URL search params', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        ...sampleResults[0],
        id: 'race-double-url',
        subsessionId: 88990041,
        eventName: 'Spa 6 Hours Double',
        seriesName: 'GT Endurance Series',
        raceDurationMins: 360,
        finishPositionInClass: 2,
        carsInClass: 20,
        incidents: 10, // 1.67x/hr -> Gold Dentistry + Silver Podium
      },
      {
        ...sampleResults[0],
        id: 'race-podium-only-url',
        subsessionId: 88990042,
        eventName: 'Imola 3 Hours Solo Award',
        seriesName: 'GT Endurance Series',
        raceDurationMins: 180,
        finishPositionInClass: 1,
        carsInClass: 18,
        incidents: 24, // 8.00x/hr -> No Dentistry
      },
    ])

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ type: 'double' }),
      })
    )

    const typeGroup = screen.getByRole('group', { name: 'Trophy type filter' })
    expect(within(typeGroup).getByRole('button', { name: 'Double Awards' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByText('Spa 6 Hours Double')).toBeInTheDocument()
    expect(screen.queryByText('Imola 3 Hours Solo Award')).not.toBeInTheDocument()
  })

  it('clears Clubhouse Wall hover card on award click, ignores pointer focus, and clears in-place without resurrection on layout/filter changes', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(memberSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, sampleResults)

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ view: 'clubhouse', timeframe: 'all' }),
      })
    )

    const wall = screen.getByTestId('clubhouse-wall-view')
    const firstSpot = within(wall).getAllByRole('button', { name: /Click for full details/i })[0]

    // Hovering displays the hover card tooltip; clicking dismisses it immediately as inspect opens
    await user.hover(firstSpot)
    expect(within(wall).getByRole('tooltip')).toBeInTheDocument()

    await user.click(firstSpot)
    expect(within(wall).queryByRole('tooltip')).not.toBeInTheDocument()

    // Close modal and verify non-keyboard focus restoration + pointer focus do not re-open the hover card
    const matchesSpy = vi.spyOn(firstSpot, 'matches').mockReturnValue(false)
    try {
      await user.keyboard('{Escape}')
      expect(within(wall).queryByRole('tooltip')).not.toBeInTheDocument()
      fireEvent.focus(firstSpot)
      expect(within(wall).queryByRole('tooltip')).not.toBeInTheDocument()
    } finally {
      matchesSpy.mockRestore()
    }

    // Hover in-place via mouseEnter, then switch a filter while the wall stays mounted -> hover card clears
    fireEvent.mouseEnter(firstSpot)
    expect(within(wall).getByRole('tooltip')).toBeInTheDocument()

    const typeGroup = screen.getByRole('group', { name: 'Trophy type filter' })
    await user.click(within(typeGroup).getByRole('button', { name: 'Podiums' }))
    expect(screen.getByTestId('clubhouse-wall-view')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('clubhouse-wall-view')).queryByRole('tooltip')
    ).not.toBeInTheDocument()

    // Toggling filter back to All must NOT resurrect the previously hovered card
    await user.click(within(typeGroup).getByRole('button', { name: 'All' }))
    expect(
      within(screen.getByTestId('clubhouse-wall-view')).queryByRole('tooltip')
    ).not.toBeInTheDocument()
  })

  it('uses generic white-label copy across TrophySpotlightModal, Clubhouse Wall, sample data, and Workshop when CLUB_NAME is unset', async () => {
    const user = userEvent.setup()
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { buildPreviewMockResults } = await import('./views/previewMockData')
    const { buildClubhouseWorkshopPreview } = await import('./views/clubhouseTrophyCatalog')

    // Preview mock dataset has zero hardcoded SRG team names by default
    const defaultMockResults = buildPreviewMockResults('2026-12-06T18:00:00.000Z', null)
    expect(defaultMockResults.every((r) => !/\bSRG\b/i.test(r.teamName ?? ''))).toBe(true)
    expect(defaultMockResults[0]?.teamName).toBe('Team - Carbon')

    // Workshop preview uses generic club defaults when clubName is unset
    const defaultWorkshop = buildClubhouseWorkshopPreview({
      sizeMetric: 'all-splits',
      sliderValue: 400,
      styleChoice: 'monumental-urn',
      tier: 'GOLD',
      variantSeed: 1,
      showDualPair: false,
    })
    expect(defaultWorkshop.primary.item.eventName).toBe('Club Endurance Championship')
    expect(defaultWorkshop.primary.item.teamName).toBe('Team - Carbon')

    asAuthMock(auth).mockResolvedValue(adminSession)
    mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])

    render(
      await TrophyRoomPage({
        searchParams: Promise.resolve({ view: 'clubhouse', sample: '1', timeframe: 'all' }),
      })
    )

    const wall = screen.getByTestId('clubhouse-wall-view')
    expect(within(wall).getByText('CLUB PADDOCK')).toBeInTheDocument()
    expect(within(wall).queryByText(/SRG PADDOCK/i)).not.toBeInTheDocument()

    // Open spotlight modal on a sample trophy and verify generic Team label and sample team name
    const firstSpot = within(wall).getAllByRole('button', { name: /Click for full details/i })[0]
    await user.click(firstSpot)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Team')).toBeInTheDocument()
    expect(within(dialog).queryByText('SRG Team')).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/\bSRG\b/i)).not.toBeInTheDocument()
  })

  it('uses configured CLUB_NAME across TrophySpotlightModal, Clubhouse Wall, sample data, and Workshop', async () => {
    vi.stubEnv('CLUB_NAME', 'Apex')
    try {
      const user = userEvent.setup()
      const { auth } = await import('@/lib/auth')
      const prisma = (await import('@/lib/prisma')).default
      const { buildPreviewMockResults } = await import('./views/previewMockData')
      const { buildClubhouseWorkshopPreview } = await import('./views/clubhouseTrophyCatalog')

      const apexMockResults = buildPreviewMockResults('2026-12-06T18:00:00.000Z', null, 'Apex')
      expect(apexMockResults[0]?.teamName).toBe('Apex - Carbon')

      const apexWorkshop = buildClubhouseWorkshopPreview({
        sizeMetric: 'all-splits',
        sliderValue: 400,
        styleChoice: 'monumental-urn',
        tier: 'GOLD',
        variantSeed: 1,
        showDualPair: false,
        clubName: 'Apex',
      })
      expect(apexWorkshop.primary.item.eventName).toBe('Apex Endurance Championship')
      expect(apexWorkshop.primary.item.teamName).toBe('Apex - Carbon')

      asAuthMock(auth).mockResolvedValue(adminSession)
      mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])

      render(
        await TrophyRoomPage({
          searchParams: Promise.resolve({ view: 'clubhouse', sample: '1', timeframe: 'all' }),
        })
      )

      const wall = screen.getByTestId('clubhouse-wall-view')
      expect(within(wall).getByText('APEX PADDOCK')).toBeInTheDocument()

      const firstSpot = within(wall).getAllByRole('button', { name: /Click for full details/i })[0]
      await user.click(firstSpot)
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText('Apex Team')).toBeInTheDocument()
      expect(within(dialog).getByText(/^Apex - /)).toBeInTheDocument()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('uses generic CLUB fallback vs configured clubName in ClubhouseTrophyArtwork when teamName is null', async () => {
    const { default: ClubhouseTrophyArtwork } = await import('./views/ClubhouseTrophyArtwork')
    const { buildClubhouseWorkshopPreview } = await import('./views/clubhouseTrophyCatalog')

    const preview = buildClubhouseWorkshopPreview({
      sizeMetric: 'all-splits',
      sliderValue: 30,
      styleChoice: 'vintage-brass-wall',
      tier: 'GOLD',
      variantSeed: 1,
      showDualPair: false,
    })
    const entryWithoutTeam = {
      ...preview.primary,
      item: {
        ...preview.primary.item,
        teamName: null,
      },
    }

    const { rerender, container } = render(<ClubhouseTrophyArtwork entry={entryWithoutTeam} />)
    expect(container.textContent).toContain('CLUB')
    expect(container.textContent).not.toContain('SRG')

    rerender(<ClubhouseTrophyArtwork entry={entryWithoutTeam} clubName="Apex" />)
    expect(container.textContent).toContain('APEX')
  })

  it('falls back to CLUB PADDOCK on the Clubhouse sticky note when CLUB_NAME exceeds 7 characters', async () => {
    vi.stubEnv('CLUB_NAME', 'Apex Motorsport')
    try {
      const { auth } = await import('@/lib/auth')
      const prisma = (await import('@/lib/prisma')).default

      asAuthMock(auth).mockResolvedValue(adminSession)
      mockResolvedPayload<TrophyRaceResultPayload[]>(prisma.raceResult.findMany, [])

      render(
        await TrophyRoomPage({
          searchParams: Promise.resolve({ view: 'clubhouse', sample: '1', timeframe: 'all' }),
        })
      )

      const wall = screen.getByTestId('clubhouse-wall-view')
      expect(within(wall).getByText('CLUB PADDOCK')).toBeInTheDocument()
      expect(within(wall).queryByText(/APEX .*PADDOCK/i)).not.toBeInTheDocument()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
