import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    raceResult: {
      findMany: vi.fn(),
    },
  },
}))

const authedSession = {
  user: {
    id: 'user-1',
    name: 'Nathan Perkins',
    role: 'USER',
  },
  expires: '2027-01-01T00:00:00Z',
}

describe('TrophyRoomPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCookieGet.mockReturnValue(undefined)
  })

  it('redirects unauthenticated visitors to /login without querying the database', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue(null as any)

    await expect(TrophyRoomPage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('redirects sessions missing user.id to /login', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({ user: { name: 'Stale' } } as any)

    await expect(TrophyRoomPage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(prisma.raceResult.findMany).not.toHaveBeenCalled()
  })

  it('renders Podium and Dentistry cards separately in newest-first order with strict non-competitive guardrails', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue(authedSession as any)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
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
        incidents: 8, // 1.33x/hr -> Gold Dentistry + Gold Podium (2 separate cards!)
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
        incidents: 19, // 3.17x/hr -> Silver Dentistry only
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
    ] as any)

    const jsx = await TrophyRoomPage()
    const { container } = render(jsx)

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

    expect(screen.getByRole('heading', { level: 1, name: 'Trophy Room' })).toBeInTheDocument()

    // Expect 4 cards total:
    // 1. race-glen-gtp Silver Dentistry (same startTime, higher subsessionId 81492104)
    // 2. race-glen Gold Podium (subsessionId 81492031)
    // 3. race-glen Gold Dentistry (separate card immediately after Podium)
    // 4. race-hosted-solo Gold Podium (older date, 1-car class)
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(4)

    expect(cards[0]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[0]).toHaveAttribute('data-trophy-tier', 'silver')
    expect(within(cards[0]).getByText('Silver Dentistry · 3.17x/hr')).toBeInTheDocument()
    expect(within(cards[0]).getByText('GTP · 19x in 6h')).toBeInTheDocument()
    expect(within(cards[0]).getByText('SOF 2,340')).toBeInTheDocument()

    expect(cards[1]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[1]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[1]).getByText('1st of 18 in GT3')).toBeInTheDocument()
    expect(within(cards[1]).getByLabelText('1st out of 18 cars in GT3')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Podium')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Watkins Glen International — Boot')).toBeInTheDocument()
    expect(within(cards[1]).getByText('2026 S4')).toBeInTheDocument()
    // Linked user shows planner display name ("Nathan Perkins"), unlinked shows iRacing displayName ("Marcus Bell")
    expect(within(cards[1]).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Maya Lin')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Marcus Bell')).toBeInTheDocument()
    expect(within(cards[1]).queryByText('Nathan P.')).not.toBeInTheDocument()

    expect(cards[2]).toHaveAttribute('data-trophy-kind', 'dentistry')
    expect(cards[2]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[2]).getByText('Gold Dentistry · 1.33x/hr')).toBeInTheDocument()
    expect(within(cards[2]).getByText('GT3 · 8x in 6h')).toBeInTheDocument()

    expect(cards[3]).toHaveAttribute('data-trophy-kind', 'podium')
    expect(cards[3]).toHaveAttribute('data-trophy-tier', 'gold')
    expect(within(cards[3]).getByText('1st of 1 in LMP2')).toBeInTheDocument()
    expect(within(cards[3]).getByLabelText('1st out of 1 car in LMP2')).toBeInTheDocument()
    expect(within(cards[3]).getByText('Sebring International Raceway')).toBeInTheDocument()
    // Negative/zero SOF is omitted
    expect(within(cards[3]).queryByText(/SOF/)).not.toBeInTheDocument()

    // Official iRacing result sheet links open safely in a new tab
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(4)
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(link.getAttribute('href')).toMatch(
        /^https:\/\/members-ng\.iracing\.com\/web\/racing\/results-stats\/results\?subsessionid=\d+$/
      )
    }

    // Ensure every SVG linearGradient ID in the document is unique
    const gradientIds = Array.from(container.querySelectorAll('linearGradient')).map((el) => el.id)
    expect(gradientIds.length).toBe(4)
    expect(new Set(gradientIds).size).toBe(gradientIds.length)

    // STRICT NON-COMPETITIVE GUARDRAILS:
    // No filters, no selects, no inputs, no buttons, no tables/leaderboards, no aggregate counters
    expect(container.querySelectorAll('select')).toHaveLength(0)
    expect(container.querySelectorAll('input')).toHaveLength(0)
    expect(container.querySelectorAll('form')).toHaveLength(0)
    expect(container.querySelectorAll('button')).toHaveLength(0)
    expect(container.querySelectorAll('table')).toHaveLength(0)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.queryByText(/leaderboard/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/total trophies/i)).not.toBeInTheDocument()
  })

  it('respects the viewer timezone cookie when formatting race dates', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue(authedSession as any)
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

  it('renders a thoughtful empty state when no trophies have been earned yet', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue(authedSession as any)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])

    const jsx = await TrophyRoomPage()
    render(jsx)

    expect(screen.getByRole('heading', { level: 1, name: 'Trophy Room' })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole('article')).toHaveLength(0)
  })

  it('renders the empty state when returned rows do not qualify for Podium or Dentistry', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue(authedSession as any)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([
      {
        id: 'race-miss',
        subsessionId: 81000001,
        eventName: 'Rough 6h Race',
        trackName: 'Monza',
        trackConfig: null,
        carClassName: 'GT3',
        startTime: new Date('2026-10-10T12:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 8,
        carsInClass: 20,
        strengthOfField: 1900,
        incidents: 36, // exact 6.00x/hr -> no Dentistry
        isFinished: true,
        isDisqualified: false,
        drivers: [{ custId: 1, displayName: 'Driver One', user: null }],
      },
    ] as any)

    const jsx = await TrophyRoomPage()
    render(jsx)

    expect(
      screen.getByRole('heading', { level: 2, name: 'No trophies on the shelf yet' })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole('article')).toHaveLength(0)
  })
})
