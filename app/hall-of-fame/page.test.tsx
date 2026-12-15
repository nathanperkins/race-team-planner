import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

const mockRedirect = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`)
})

vi.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    raceResultDriver: {
      findMany: vi.fn(),
    },
  },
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

vi.mock('next/image', () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}))

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) => (
    <span>{new Date(date).toISOString().slice(0, 10)}</span>
  ),
}))

import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import HallOfFamePage from './page'

const mockAuth = auth as unknown as ReturnType<typeof vi.fn>

describe('HallOfFamePage', () => {
  const mockMemberSession = {
    user: { id: 'u1', name: 'Nathan Perkins', role: 'USER' },
    expires: '2027-01-01T00:00:00.000Z',
  }

  const mockAdminSession = {
    user: { id: 'admin-1', name: 'Admin User', role: 'ADMIN' },
    expires: '2027-01-01T00:00:00.000Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects unauthenticated users to /login without querying the database', async () => {
    mockAuth.mockResolvedValue(null)

    await expect(HallOfFamePage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResultDriver.findMany).not.toHaveBeenCalled()
  })

  it('redirects stale sessions missing user.id to /login without querying the database', async () => {
    mockAuth.mockResolvedValue({ user: { name: 'Stale User', role: 'USER' } })

    await expect(HallOfFamePage({})).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(prisma.raceResultDriver.findMany).not.toHaveBeenCalled()
  })

  it('allows regular non-admin members and renders empty state without admin preview banner or Dentistry controls', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByText(/Secret Upcoming Feature/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /manage preview toggles/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/dentistry/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Hall of Fame' })).toBeInTheDocument()
    expect(
      screen.getByText(
        /1 point per eligible team race synced from iRacing \(see footnote for details\)/i
      )
    ).toBeInTheDocument()
    expect(screen.getByText('No race participations recorded yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        /Points come from eligible race results synced automatically from iRacing or imported by admins/i
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /awarding 1 point per subsession to each member listed on an eligible team entry \(a team race with at least 2 club drivers\)/i
      )
    ).toBeInTheDocument()
    expect(
      screen.getAllByText(/Solo races and entries with fewer than 2 club drivers do not count/i)
    ).toHaveLength(2)
    expect(screen.queryByText(/\bSRG\b/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Browse Upcoming Events' })).toHaveAttribute(
      'href',
      '/events'
    )
  })

  it('renders without admin preview banner for ADMIN users as well', async () => {
    mockAuth.mockResolvedValue(mockAdminSession)
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByText(/Secret Upcoming Feature/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /manage preview toggles/i })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Hall of Fame' })).toBeInTheDocument()
  })

  it('defaults to Rolling (Last 1 Year) and excludes participations older than 1 year', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    const u1 = { id: 'u1', name: 'Nathan Perkins', image: null, iracingName: null, racerStats: [] }
    const u2 = { id: 'u2', name: 'Devon Brooks', image: null, iracingName: null, racerStats: [] }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        userId: 'u1',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u1,
      },
      {
        userId: 'u2',
        raceResultId: 'rr2',
        raceResult: { subsessionId: 71001, startTime: new Date('2025-01-18T12:00:00Z') },
        user: u2,
      },
    ] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    expect(screen.getByRole('button', { name: 'Rolling' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Select rolling time period')).toHaveValue('1y')
    expect(screen.getByText('Driver Standings (Last 1 Year)')).toBeInTheDocument()

    const standingsSection = screen.getByLabelText('Driver standings')
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(1)
    expect(within(standingsSection).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(standingsSection).queryByText('Devon Brooks')).not.toBeInTheDocument()
  })

  it('renders period-specific empty state linking to /hall-of-fame?timeframe=all when a rolling window has 0 participations', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    const u1 = { id: 'u1', name: 'Devon Brooks', image: null, iracingName: null, racerStats: [] }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        userId: 'u1',
        raceResultId: 'rr-old',
        raceResult: { subsessionId: 71001, startTime: new Date('2025-01-18T12:00:00Z') },
        user: u1,
      },
    ] as never)

    const jsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'rolling', rolling: '3m' }),
    })
    render(jsx)

    expect(screen.getByText('No participations recorded for Last 3 Months')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View All-Time Standings' })).toHaveAttribute(
      'href',
      '/hall-of-fame?timeframe=all'
    )
  })

  it('renders top-3 spotlight cards, competition-ranked All-Time standings, completed registrations links, and queries non-PII fields only', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)

    const u1 = {
      id: 'u1',
      name: 'Nathan Perkins',
      image: null,
      iracingName: null,
      racerStats: [{ categoryId: 5, groupName: 'Class A', safetyRating: 3.84, irating: 2410 }],
    }
    const u2 = {
      id: 'u2',
      name: 'Maya Lin',
      image: 'https://cdn.discordapp.com/avatars/1/2.png',
      iracingName: null,
      racerStats: [{ categoryId: 5, groupName: 'Class A', safetyRating: 4.12, irating: 2890 }],
    }
    const u3 = {
      id: 'u3',
      name: 'Steven Case',
      image: null,
      iracingName: null,
      racerStats: [{ categoryId: 5, groupName: 'Class B', safetyRating: 3.42, irating: 2180 }],
    }
    const u4 = {
      id: 'u4',
      name: 'Devon Brooks',
      image: null,
      iracingName: null,
      racerStats: [],
    }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      // Nathan: 3 subsessions (including 2 timeslots on the same weekend)
      {
        userId: 'u1',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u1,
      },
      {
        userId: 'u1',
        raceResultId: 'rr2',
        raceResult: { subsessionId: 81002, startTime: new Date('2026-11-22T18:00:00Z') },
        user: u1,
      },
      {
        userId: 'u1',
        raceResultId: 'rr3',
        raceResult: { subsessionId: 79001, startTime: new Date('2026-07-19T12:00:00Z') },
        user: u1,
      },
      // Maya & Steven: tied at 2 points -> =2 (Maya before Steven by higher Safety Rating on same lastRaceDate)
      {
        userId: 'u2',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u2,
      },
      {
        userId: 'u2',
        raceResultId: 'rr3',
        raceResult: { subsessionId: 79001, startTime: new Date('2026-07-19T12:00:00Z') },
        user: u2,
      },
      {
        userId: 'u3',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u3,
      },
      {
        userId: 'u3',
        raceResultId: 'rr4',
        raceResult: { subsessionId: 71001, startTime: new Date('2025-01-18T12:00:00Z') },
        user: u3,
      },
      // Devon: 1 point -> rank 4
      {
        userId: 'u4',
        raceResultId: 'rr4',
        raceResult: { subsessionId: 71001, startTime: new Date('2025-01-18T12:00:00Z') },
        user: u4,
      },
    ] as never)

    const jsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    render(jsx)

    // Verify Prisma query filters to registered users and excludes PII (email)
    const queryArg = vi.mocked(prisma.raceResultDriver.findMany).mock.calls[0][0] as {
      where: unknown
      select: {
        user: {
          select: Record<string, unknown> & {
            racerStats: { select: Record<string, unknown> }
          }
        }
      }
    }
    expect(queryArg.where).toEqual({
      userId: { not: null },
      raceResult: {
        countsForParticipation: true,
      },
    })
    expect(queryArg.select.user.select).not.toHaveProperty('email')
    expect(queryArg.select.user.select.racerStats.select).toHaveProperty('licenseGroup', true)

    // Eligible iRacing results explanation copy is visible in subtitle and footnote
    expect(
      screen.getByText(
        /1 point per eligible team race synced from iRacing \(see footnote for details\)/i
      )
    ).toBeInTheDocument()
    const footnote = screen.getByText(/Based on eligible race results/i)
    expect(footnote).toBeInTheDocument()
    expect(footnote).not.toHaveTextContent(/safety rating/i)
    expect(footnote).not.toHaveTextContent(/ties are ordered/i)
    expect(
      screen.getByText(/An eligible team race is any team race on a club team/i)
    ).toBeInTheDocument()
    expect(screen.queryByText(/\bSRG\b/i)).not.toBeInTheDocument()
    expect(
      screen.getByText(/retroactively credited once they save their iRacing Customer ID/i)
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All-Time' })).toHaveAttribute('aria-pressed', 'true')

    // Spotlight section shows top 3 with P1 and =P2 (+ TIED) badges linking to completed registrations
    const spotlight = screen.getByLabelText('Top participation leaders')
    const spotlightLinks = within(spotlight).getAllByRole('link')
    expect(spotlightLinks).toHaveLength(3)
    expect(spotlightLinks[0]).toHaveAttribute('href', '/users/u1/registrations?filter=completed')
    expect(within(spotlightLinks[0]).getByText('P1')).toHaveAttribute('title', 'P1')
    expect(within(spotlightLinks[0]).getByText('You')).toBeInTheDocument()
    expect(within(spotlightLinks[0]).queryByText('TIED')).not.toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('=P2')).toHaveAttribute('title', 'Tied for P2')
    expect(within(spotlightLinks[1]).getByText('TIED')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).queryByText('You')).not.toBeInTheDocument()
    expect(within(spotlightLinks[2]).getByText('=P2')).toHaveAttribute('title', 'Tied for P2')
    expect(within(spotlightLinks[2]).getByText('TIED')).toBeInTheDocument()

    // Compact "Your standing" callout reflects signed-in driver (u1: P1, 3 races) without Show in list button
    const yourStanding = screen.getByLabelText('Your standing')
    expect(yourStanding).toHaveTextContent(/Your standing/)
    expect(yourStanding).toHaveTextContent(/P1 · 3 races/)
    expect(within(yourStanding).getByRole('link', { name: /my races/i })).toHaveAttribute(
      'href',
      '/users/u1/registrations?filter=completed'
    )
    expect(
      within(yourStanding).queryByRole('button', { name: /show in list/i })
    ).not.toBeInTheDocument()

    // Full standings timing tower shows 1, =2, =2, 4 and RACES without a GAP column, with "You" on u1's row
    const standingsSection = screen.getByLabelText('Driver standings')
    expect(within(standingsSection).queryByText('GAP')).not.toBeInTheDocument()
    expect(within(standingsSection).queryByText('LEADER')).not.toBeInTheDocument()
    expect(within(standingsSection).getByText('POS')).toBeInTheDocument()
    expect(within(standingsSection).getByText('RACES')).toBeInTheDocument()

    const listItems = within(standingsSection).getAllByRole('listitem')
    expect(listItems).toHaveLength(4)
    expect(listItems[0]).toHaveTextContent(/1.*Nathan Perkins.*You.*3races/)
    expect(listItems[1]).toHaveTextContent(/=2.*Maya Lin.*2races/)
    expect(within(listItems[1]).queryByText('You')).not.toBeInTheDocument()
    expect(listItems[2]).toHaveTextContent(/=2.*Steven Case.*2races/)
    expect(listItems[3]).toHaveTextContent(/4.*Devon Brooks.*1race/)
    expect(within(listItems[1]).getByText('=2')).toHaveAttribute('title', 'Tied for P2')
    expect(within(listItems[3]).getByRole('link')).toHaveAttribute(
      'href',
      '/users/u4/registrations?filter=completed'
    )
  })

  it('filters standings by iRacing Season search param', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    const u1 = { id: 'u1', name: 'Nathan Perkins', image: null, iracingName: null, racerStats: [] }
    const u2 = { id: 'u2', name: 'Maya Lin', image: null, iracingName: null, racerStats: [] }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        userId: 'u1',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u1,
      },
      {
        userId: 'u2',
        raceResultId: 'rr2',
        raceResult: { subsessionId: 71001, startTime: new Date('2025-01-18T12:00:00Z') },
        user: u2,
      },
    ] as never)

    const jsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'season', season: '2026-S4' }),
    })
    render(jsx)

    expect(screen.getByText('Driver Standings (2026 S4)')).toBeInTheDocument()
    const standingsSection = screen.getByLabelText('Driver standings')
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(1)
    expect(within(standingsSection).getByText('Nathan Perkins')).toBeInTheDocument()
    expect(within(standingsSection).queryByText('Maya Lin')).not.toBeInTheDocument()
  })

  it('renders =P1 spotlight badges and =1 standings tiles when multiple drivers share the lead', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    const u1 = { id: 'u1', name: 'Alice Driver', image: null, iracingName: null, racerStats: [] }
    const u2 = { id: 'u2', name: 'Bob Racer', image: null, iracingName: null, racerStats: [] }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        userId: 'u1',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u1,
      },
      {
        userId: 'u2',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u2,
      },
    ] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    const spotlight = screen.getByLabelText('Top participation leaders')
    const spotlightLinks = within(spotlight).getAllByRole('link')
    expect(spotlightLinks).toHaveLength(2)
    expect(within(spotlightLinks[0]).getByText('=P1')).toHaveAttribute('title', 'Tied for P1')
    expect(within(spotlightLinks[0]).getByText('TIED')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('=P1')).toHaveAttribute('title', 'Tied for P1')
    expect(within(spotlightLinks[1]).getByText('TIED')).toBeInTheDocument()

    const standingsSection = screen.getByLabelText('Driver standings')
    const listItems = within(standingsSection).getAllByRole('listitem')
    expect(listItems[0]).toHaveTextContent(/=1.*Alice Driver.*1race/)
    expect(listItems[1]).toHaveTextContent(/=1.*Bob Racer.*1race/)
    expect(within(standingsSection).queryByText('TIED')).not.toBeInTheDocument()
  })

  it('orders ties by last race time then safety rating across spotlight and standings', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)
    const uRecentLow = {
      id: 'u-z',
      name: 'Zara Recent',
      image: null,
      iracingName: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class C', licenseGroup: 3, safetyRating: 2.1, irating: 1400 },
      ],
    }
    const uOlderHighA = {
      id: 'u-a',
      name: 'Aaron Older A',
      image: null,
      iracingName: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class A', licenseGroup: 5, safetyRating: 4.6, irating: 3200 },
      ],
    }
    const uOlderMaxB = {
      id: 'u-b',
      name: 'Bella Older B',
      image: null,
      iracingName: null,
      racerStats: [
        { categoryId: 5, groupName: 'Class B', licenseGroup: 4, safetyRating: 4.99, irating: 3500 },
      ],
    }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        userId: 'u-b',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 91001, startTime: new Date('2026-10-10T12:00:00Z') },
        user: uOlderMaxB,
      },
      {
        userId: 'u-a',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 91001, startTime: new Date('2026-10-10T12:00:00Z') },
        user: uOlderHighA,
      },
      {
        userId: 'u-z',
        raceResultId: 'rr2',
        raceResult: { subsessionId: 91002, startTime: new Date('2026-11-15T12:00:00Z') },
        user: uRecentLow,
      },
    ] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    const spotlightLinks = within(screen.getByLabelText('Top participation leaders')).getAllByRole(
      'link'
    )
    expect(spotlightLinks[0]).toHaveTextContent(/Zara Recent/)
    expect(spotlightLinks[1]).toHaveTextContent(/Aaron Older A/)
    expect(spotlightLinks[2]).toHaveTextContent(/Bella Older B/)

    const rows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/=1.*Zara Recent/)
    expect(rows[1]).toHaveTextContent(/=1.*Aaron Older A/)
    expect(rows[2]).toHaveTextContent(/=1.*Bella Older B/)
  })

  it('caps standings at 12 entries with Show more incremental reveal and omits footer at 12 or fewer', async () => {
    mockAuth.mockResolvedValue(mockMemberSession)

    const buildDrivers = (count: number) =>
      Array.from({ length: count }, (_, idx) => {
        const num = String(idx + 1).padStart(2, '0')
        const user = {
          id: `u-driver-${num}`,
          name: `Driver ${num}`,
          image: null,
          iracingName: null,
          racerStats: [
            {
              categoryId: 5,
              groupName: 'Class A',
              licenseGroup: 5,
              safetyRating: Math.max(1, 4.9 - idx * 0.1),
              irating: 2000,
            },
          ],
        }
        return {
          userId: user.id,
          raceResultId: 'rr-shared',
          raceResult: { subsessionId: 95001, startTime: new Date('2026-11-20T12:00:00Z') },
          user,
        }
      })

    // 1. Exactly 12 drivers -> all 12 shown, no Show more button
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce(buildDrivers(12) as never)
    const exact12Jsx = await HallOfFamePage({})
    const exact12View = render(exact12Jsx)
    expect(within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')).toHaveLength(
      12
    )
    expect(screen.queryByRole('button', { name: /show more/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Showing .* drivers/i)).not.toBeInTheDocument()
    exact12View.unmount()

    // 2. 26 drivers -> 12 -> Show more -> 24 -> Show more -> 26 (footer hides when complete)
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce(buildDrivers(26) as never)
    const pagedJsx = await HallOfFamePage({})
    render(pagedJsx)

    expect(
      within(screen.getByLabelText('Top participation leaders')).getAllByRole('link')
    ).toHaveLength(3)

    const standingsSection = screen.getByLabelText('Driver standings')
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(12)
    expect(within(standingsSection).getByText('Showing 12 of 26 drivers')).toBeInTheDocument()

    fireEvent.click(within(standingsSection).getByRole('button', { name: /show more/i }))
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(24)
    expect(within(standingsSection).getByText('Showing 24 of 26 drivers')).toBeInTheDocument()

    fireEvent.click(within(standingsSection).getByRole('button', { name: /show more/i }))
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(26)
    expect(
      within(standingsSection).queryByRole('button', { name: /show more/i })
    ).not.toBeInTheDocument()
    expect(within(standingsSection).queryByText(/Showing .* drivers/i)).not.toBeInTheDocument()
  })

  it('reveals signed-in driver below row 12 via Your standing Show in list button', async () => {
    mockAuth.mockResolvedValue({
      user: { id: 'u-driver-15', name: 'Driver 15', role: 'USER' },
      expires: '2027-01-01T00:00:00.000Z',
    })

    const rows = Array.from({ length: 20 }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0')
      const user = {
        id: `u-driver-${num}`,
        name: `Driver ${num}`,
        image: null,
        iracingName: null,
        racerStats: [
          {
            categoryId: 5,
            groupName: 'Class A',
            licenseGroup: 5,
            safetyRating: Math.max(1, 4.9 - idx * 0.1),
            irating: 2000,
          },
        ],
      }
      return {
        userId: user.id,
        raceResultId: 'rr-shared',
        raceResult: { subsessionId: 96001, startTime: new Date('2026-11-20T12:00:00Z') },
        user,
      }
    })
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce(rows as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    const yourStanding = screen.getByLabelText('Your standing')
    expect(yourStanding).toHaveTextContent(/Tied for P1 · 1 race/)
    const revealBtn = within(yourStanding).getByRole('button', { name: /show in list/i })

    const standingsSection = screen.getByLabelText('Driver standings')
    expect(within(standingsSection).getAllByRole('listitem')).toHaveLength(12)
    expect(within(standingsSection).queryByText('Driver 15')).not.toBeInTheDocument()

    fireEvent.click(revealBtn)

    const expandedItems = within(standingsSection).getAllByRole('listitem')
    expect(expandedItems).toHaveLength(20)
    expect(expandedItems[14]).toHaveTextContent(/Driver 15.*You/)
    expect(
      within(yourStanding).queryByRole('button', { name: /show in list/i })
    ).not.toBeInTheDocument()
  })

  it('shows unranked Your standing state linking to /events when signed-in user has 0 eligible races', async () => {
    mockAuth.mockResolvedValue({
      user: { id: 'u-unranked', name: 'New Member', role: 'USER' },
      expires: '2027-01-01T00:00:00.000Z',
    })
    const u1 = { id: 'u1', name: 'Nathan Perkins', image: null, iracingName: null, racerStats: [] }

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValueOnce([
      {
        userId: 'u1',
        raceResultId: 'rr1',
        raceResult: { subsessionId: 81001, startTime: new Date('2026-11-22T12:00:00Z') },
        user: u1,
      },
    ] as never)

    const jsx = await HallOfFamePage({})
    render(jsx)

    const yourStanding = screen.getByLabelText('Your standing')
    expect(yourStanding).toHaveTextContent(/Not yet ranked in Last 1 Year · 0 eligible team races/)
    expect(within(yourStanding).getByRole('link', { name: /browse events/i })).toHaveAttribute(
      'href',
      '/events'
    )
    expect(
      within(yourStanding).queryByRole('button', { name: /show in list/i })
    ).not.toBeInTheDocument()
  })

  it('uses configured CLUB_NAME in Hall of Fame empty state and footnote copy', async () => {
    vi.stubEnv('CLUB_NAME', 'Apex')
    try {
      mockAuth.mockResolvedValue(mockMemberSession)
      vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([] as never)

      const jsx = await HallOfFamePage({})
      render(jsx)

      expect(
        screen.getByText(
          /awarding 1 point per subsession to each member listed on an eligible team entry \(a team race with at least 2 Apex drivers\)/i
        )
      ).toBeInTheDocument()
      expect(
        screen.getAllByText(/Solo races and entries with fewer than 2 Apex drivers do not count/i)
      ).toHaveLength(2)
      expect(
        screen.getByText(/An eligible team race is any team race on a tracked Apex team/i)
      ).toBeInTheDocument()
      expect(
        screen.getByText(/including spontaneous Apex team races without a planner signup/i)
      ).toBeInTheDocument()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
