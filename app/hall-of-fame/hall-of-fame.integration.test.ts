/**
 * @vitest-environment jsdom
 *
 * Real PostgreSQL integration tests for Hall of Fame member graduation,
 * `countsForParticipation: true` isolation, 0-lap & DNF/DQ counting, guest
 * omission, competition tie ranking, and timeframe filters (#384, #406, #419).
 *
 * Run with: npm run db:test && npm run test:integration
 */
import React from 'react'
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { SEED_IDS, seedDatabase } from '@/prisma/seed'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))
const mockRedirect = vi.hoisted(() =>
  vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`)
  })
)
const mockAuth = vi.hoisted(() => vi.fn())

vi.mock('@/lib/prisma', () => ({
  get default() {
    if (!prismaHolder.client) {
      throw new Error('Test PrismaClient not initialized')
    }
    return prismaHolder.client
  },
}))

vi.mock('@/lib/auth', () => ({
  auth: mockAuth,
}))

vi.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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
  }) => React.createElement('a', { href, className }, children),
}))

vi.mock('next/image', () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) =>
    React.createElement('img', { src, alt, className }),
}))

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) =>
    React.createElement('span', null, new Date(date).toISOString().slice(0, 10)),
}))

import HallOfFamePage from './page'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({
    user: { id: SEED_IDS.users.bob, name: 'Mock Bob (Builder)', role: UserRole.USER },
    expires: '2027-01-01T00:00:00.000Z',
  })
  await truncateAll(testPrisma)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

describe('Hall of Fame real PostgreSQL integration (#384, #406)', () => {
  it('renders All-Time standings for non-admin members with countsForParticipation isolation, 0-lap & DNF/DQ counting, guest omission, and ties', async () => {
    await seedDatabase(testPrisma)

    const jsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    const { container } = render(jsx)

    // Graduated feature: non-admin USER accesses without redirect and without Admin Preview banner
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    expect(screen.queryByText(/dentistry/i)).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain('alice@example.com')

    // Top-3 spotlight shows P1 (Alice=10) and =P2 (Bob=9 with You, Emma=9) with TIED badges
    const spotlight = screen.getByLabelText('Top participation leaders')
    const spotlightLinks = within(spotlight).getAllByRole('link')
    expect(spotlightLinks).toHaveLength(3)
    expect(within(spotlightLinks[0]).getByText('P1')).toBeInTheDocument()
    expect(within(spotlightLinks[0]).getByText('Mock Alice (AI)')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('=P2')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('TIED')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('You')).toBeInTheDocument()
    expect(within(spotlightLinks[2]).getByText('=P2')).toBeInTheDocument()
    expect(within(spotlightLinks[2]).getByText('TIED')).toBeInTheDocument()

    const yourStanding = screen.getByLabelText('Your standing')
    expect(yourStanding).toHaveTextContent(/Tied for P2 · 9 races/)
    expect(
      within(yourStanding).queryByRole('button', { name: /show in list/i })
    ).not.toBeInTheDocument()

    // Full standings strictly enforce countsForParticipation: true (Alice has 10, NOT 12 from SOLO_ENTRY / INSUFFICIENT_SRG_DRIVERS)
    const standings = screen.getByLabelText('Driver standings')
    const rows = within(standings).getAllByRole('listitem')
    expect(rows).toHaveLength(8)

    expect(rows[0]).toHaveTextContent(/1.*Mock Alice \(AI\).*10races/)
    expect(rows[1]).toHaveTextContent(/=2.*Mock Bob \(Builder\).*You.*9races/)
    expect(rows[2]).toHaveTextContent(/=2.*Mock Emma \(Steady\).*9races/)
    expect(rows[3]).toHaveTextContent(/4.*Mock Charlie \(Tester\).*7races/)
    expect(rows[4]).toHaveTextContent(/=5.*Mock David \(Expert\).*5races/)
    expect(rows[5]).toHaveTextContent(/=5.*Mock Grace \(Racer\).*5races/)
    expect(rows[6]).toHaveTextContent(/=5.*Mock Henry \(Casual\).*5races/)
    expect(rows[7]).toHaveTextContent(/8.*Mock Frank \(Rookie\).*1race/)

    // Unregistered guests are completely excluded
    expect(within(standings).queryByText(/Guest/i)).not.toBeInTheDocument()
  })

  it('filters standings accurately across Rolling 1y default, Year 2025, and Season 2026-S3 on real PostgreSQL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'))

    await seedDatabase(testPrisma)

    // 1. Default Rolling 1y: excludes all 2025 races (Fuji, Sebring DQ, Suzuka 10h, Spa 24h, Interlagos 6h)
    const rollingJsx = await HallOfFamePage({})
    const rollingView = render(rollingJsx)
    expect(screen.getByText('Driver Standings (Last 1 Year)')).toBeInTheDocument()
    const rollingRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(rollingRows[0]).toHaveTextContent(/1.*Mock Alice \(AI\).*7races/)
    expect(rollingRows[1]).toHaveTextContent(/=2.*Mock Bob \(Builder\).*6races/)
    expect(rollingRows[2]).toHaveTextContent(/=2.*Mock Emma \(Steady\).*6races/)
    rollingView.unmount()

    // 2. Year 2025: includes Fuji, Sebring DQ, Suzuka 10h, Spa 24h, Interlagos 6h -> 4-way tie at 3 led by Alice
    const yearJsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'year', year: '2025' }),
    })
    const yearView = render(yearJsx)
    expect(screen.getByText('Driver Standings (2025)')).toBeInTheDocument()
    const yearRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(yearRows).toHaveLength(7)
    expect(yearRows[0]).toHaveTextContent(/=1.*Mock Alice \(AI\).*3races/)
    expect(yearRows[1]).toHaveTextContent(/=1.*Mock Bob \(Builder\).*3races/)
    expect(yearRows[2]).toHaveTextContent(/=1.*Mock Charlie \(Tester\).*3races/)
    expect(yearRows[3]).toHaveTextContent(/=1.*Mock Emma \(Steady\).*3races/)
    yearView.unmount()

    // 3. Season 2026-S3: Watkins + Bathurst + Imola + Monza -> Emma leads with 3
    const seasonJsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'season', season: '2026-S3' }),
    })
    render(seasonJsx)
    expect(screen.getByText('Driver Standings (2026 S3)')).toBeInTheDocument()
    const seasonRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(seasonRows).toHaveLength(6)
    expect(seasonRows[0]).toHaveTextContent(/1.*Mock Emma \(Steady\).*3races/)
  })

  it('sorts real PostgreSQL ties by last race time then Safety Rating and paginates at 12 rows with Show more', async () => {
    const specs = [
      // Later last race beats everyone on 1 point regardless of lower license/SR/alphabetical order
      {
        id: 'hof_tie_recent_c',
        name: 'Zed Recent LowSR',
        email: 'hof_recent@example.com',
        custId: 991001,
        startTime: new Date('2026-11-28T14:00:00Z'),
        subsessionId: 990001,
        licenseGroup: 3,
        groupName: 'Class C',
        safetyRating: 2.15,
      },
      // Shared earlier race sorted by licenseGroup desc, then safetyRating desc
      {
        id: 'hof_tie_a_high',
        name: 'Yara A High',
        email: 'hof_a_high@example.com',
        custId: 991002,
        startTime: new Date('2026-11-10T14:00:00Z'),
        subsessionId: 990002,
        licenseGroup: 5,
        groupName: 'Class A',
        safetyRating: 4.5,
      },
      {
        id: 'hof_tie_a_low',
        name: 'Xander A Low',
        email: 'hof_a_low@example.com',
        custId: 991003,
        startTime: new Date('2026-11-10T14:00:00Z'),
        subsessionId: 990002,
        licenseGroup: 5,
        groupName: 'Class A',
        safetyRating: 3.2,
      },
      {
        id: 'hof_tie_b_max',
        name: 'Aaron B Max',
        email: 'hof_b_max@example.com',
        custId: 991004,
        startTime: new Date('2026-11-10T14:00:00Z'),
        subsessionId: 990002,
        licenseGroup: 4,
        groupName: 'Class B',
        safetyRating: 4.95,
      },
      ...Array.from({ length: 10 }, (_, idx) => {
        const n = idx + 1
        return {
          id: `hof_tie_tail_${n}`,
          name: `Tail Driver ${String(n).padStart(2, '0')}`,
          email: `hof_tail_${n}@example.com`,
          custId: 991010 + n,
          startTime: new Date('2026-11-01T12:00:00Z'),
          subsessionId: 990003,
          licenseGroup: 2,
          groupName: 'Class D',
          safetyRating: Number((4.0 - idx * 0.1).toFixed(2)),
        }
      }),
    ]

    for (const s of specs) {
      await testPrisma.user.create({
        data: {
          id: s.id,
          name: s.name,
          email: s.email,
          iracingCustomerId: s.custId,
          racerStats: {
            create: {
              categoryId: 5,
              category: 'Sports Car',
              irating: 2000,
              licenseLevel: s.licenseGroup * 4,
              licenseGroup: s.licenseGroup,
              safetyRating: s.safetyRating,
              cpi: 50,
              ttRating: 1350,
              mprNumRaces: 5,
              color: '3b82f6',
              groupName: s.groupName,
            },
          },
        },
      })
    }

    const rrRecent = await testPrisma.raceResult.create({
      data: {
        subsessionId: 990001,
        iracingTeamId: -990001,
        eventName: 'Recent Sprint',
        seriesName: 'Special Events',
        trackName: 'Spa',
        carClassName: 'GT3',
        teamName: 'SRG Blue',
        startTime: new Date('2026-11-28T14:00:00Z'),
        finishPosition: 4,
        finishPositionInClass: 4,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 150,
        incidents: 12,
        countsForParticipation: true,
      },
    })
    const rrMid = await testPrisma.raceResult.create({
      data: {
        subsessionId: 990002,
        iracingTeamId: -990002,
        eventName: 'Mid Endurance',
        seriesName: 'Special Events',
        trackName: 'Monza',
        carClassName: 'GT3',
        teamName: 'SRG Red',
        startTime: new Date('2026-11-10T14:00:00Z'),
        finishPosition: 5,
        finishPositionInClass: 5,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 150,
        incidents: 14,
        countsForParticipation: true,
      },
    })
    const rrEarly = await testPrisma.raceResult.create({
      data: {
        subsessionId: 990003,
        iracingTeamId: -990003,
        eventName: 'Early Endurance',
        seriesName: 'Special Events',
        trackName: 'Sebring',
        carClassName: 'GT3',
        teamName: 'SRG Green',
        startTime: new Date('2026-11-01T12:00:00Z'),
        finishPosition: 6,
        finishPositionInClass: 6,
        carsInClass: 20,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 150,
        incidents: 16,
        countsForParticipation: true,
      },
    })

    for (const s of specs) {
      const rrId =
        s.subsessionId === 990001 ? rrRecent.id : s.subsessionId === 990002 ? rrMid.id : rrEarly.id
      await testPrisma.raceResultDriver.create({
        data: {
          raceResultId: rrId,
          custId: s.custId,
          userId: s.id,
          displayName: s.name,
        },
      })
    }

    mockAuth.mockResolvedValueOnce({
      user: { id: 'hof_tie_tail_10', name: 'Tail Driver 10', role: UserRole.USER },
      expires: '2027-01-01T00:00:00.000Z',
    })

    const jsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    render(jsx)

    const yourStanding = screen.getByLabelText('Your standing')
    expect(yourStanding).toHaveTextContent(/Tied for P1 · 1 race/)
    const revealBtn = within(yourStanding).getByRole('button', { name: /show in list/i })

    const standings = screen.getByLabelText('Driver standings')
    const initialRows = within(standings).getAllByRole('listitem')
    expect(initialRows).toHaveLength(12)
    expect(initialRows[0]).toHaveTextContent(/Zed Recent LowSR/)
    expect(initialRows[1]).toHaveTextContent(/Yara A High/)
    expect(initialRows[2]).toHaveTextContent(/Xander A Low/)
    expect(initialRows[3]).toHaveTextContent(/Aaron B Max/)
    expect(within(standings).getByText('Showing 12 of 14 drivers')).toBeInTheDocument()

    fireEvent.click(revealBtn)
    const expandedRows = within(standings).getAllByRole('listitem')
    expect(expandedRows).toHaveLength(14)
    expect(expandedRows[12]).toHaveTextContent(/Tail Driver 09/)
    expect(expandedRows[13]).toHaveTextContent(/Tail Driver 10.*You/)
    expect(
      within(yourStanding).queryByRole('button', { name: /show in list/i })
    ).not.toBeInTheDocument()
    expect(within(standings).queryByRole('button', { name: /show more/i })).not.toBeInTheDocument()
  })
})
