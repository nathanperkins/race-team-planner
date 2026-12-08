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
import { cleanup, render, screen, within } from '@testing-library/react'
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

    // Top-3 spotlight shows P1 (Alice=5) and =P2 (Bob=4, Emma=4) with TIED badges
    const spotlight = screen.getByLabelText('Top participation leaders')
    const spotlightLinks = within(spotlight).getAllByRole('link')
    expect(spotlightLinks).toHaveLength(3)
    expect(within(spotlightLinks[0]).getByText('P1')).toBeInTheDocument()
    expect(within(spotlightLinks[0]).getByText('Mock Alice (AI)')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('=P2')).toBeInTheDocument()
    expect(within(spotlightLinks[1]).getByText('TIED')).toBeInTheDocument()
    expect(within(spotlightLinks[2]).getByText('=P2')).toBeInTheDocument()
    expect(within(spotlightLinks[2]).getByText('TIED')).toBeInTheDocument()

    // Full standings strictly enforce countsForParticipation: true (Alice has 5, NOT 7 from SOLO_EVENT / INSUFFICIENT_SRG_DRIVERS)
    const standings = screen.getByLabelText('Driver standings')
    const rows = within(standings).getAllByRole('listitem')
    expect(rows).toHaveLength(8)

    expect(rows[0]).toHaveTextContent(/1.*Mock Alice \(AI\).*5races/)
    expect(rows[1]).toHaveTextContent(/=2.*Mock Bob \(Builder\).*4races/)
    expect(rows[2]).toHaveTextContent(/=2.*Mock Emma \(Steady\).*4races/)
    expect(rows[3]).toHaveTextContent(/4.*Mock Charlie \(Tester\).*3races/)
    expect(rows[4]).toHaveTextContent(/=5.*Mock David \(Expert\).*2races/)
    expect(rows[5]).toHaveTextContent(/=5.*Mock Grace \(Racer\).*2races/)
    expect(rows[6]).toHaveTextContent(/=5.*Mock Henry \(Casual\).*2races/)
    expect(rows[7]).toHaveTextContent(/8.*Mock Frank \(Rookie\).*1race/)

    // Unregistered guest is completely excluded
    expect(within(standings).queryByText(/Guest/i)).not.toBeInTheDocument()
  })

  it('filters standings accurately across Rolling 1y default, Year 2025, and Season 2026-S3 on real PostgreSQL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'))

    await seedDatabase(testPrisma)

    // 1. Default Rolling 1y: excludes 2025 Fuji & 2025 Sebring DQ
    const rollingJsx = await HallOfFamePage({})
    const rollingView = render(rollingJsx)
    expect(screen.getByText('Driver Standings (Last 1 Year)')).toBeInTheDocument()
    const rollingRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(rollingRows[0]).toHaveTextContent(/1.*Mock Alice \(AI\).*4races/)
    expect(rollingRows[1]).toHaveTextContent(/=2.*Mock Bob \(Builder\).*3races/)
    expect(rollingRows[2]).toHaveTextContent(/=2.*Mock Emma \(Steady\).*3races/)
    rollingView.unmount()

    // 2. Year 2025: includes Fuji ADMIN_IMPORT + Sebring 2025 DQ -> Charlie leads with 2
    const yearJsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'year', year: '2025' }),
    })
    const yearView = render(yearJsx)
    expect(screen.getByText('Driver Standings (2025)')).toBeInTheDocument()
    const yearRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(yearRows).toHaveLength(5)
    expect(yearRows[0]).toHaveTextContent(/1.*Mock Charlie \(Tester\).*2races/)
    yearView.unmount()

    // 3. Season 2026-S3: Watkins + Bathurst + Imola -> Emma leads with 2
    const seasonJsx = await HallOfFamePage({
      searchParams: Promise.resolve({ timeframe: 'season', season: '2026-S3' }),
    })
    render(seasonJsx)
    expect(screen.getByText('Driver Standings (2026 S3)')).toBeInTheDocument()
    const seasonRows = within(screen.getByLabelText('Driver standings')).getAllByRole('listitem')
    expect(seasonRows).toHaveLength(5)
    expect(seasonRows[0]).toHaveTextContent(/1.*Mock Emma \(Steady\).*2races/)
  })
})
