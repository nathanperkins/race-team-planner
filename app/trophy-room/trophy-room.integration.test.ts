/**
 * @vitest-environment jsdom
 *
 * Real PostgreSQL integration tests for Trophy Room filters, `My Trophies`
 * server-side `userId`/`iracingCustomerId` matching, and strict exclusion of
 * `SOLO_ENTRY` & `INSUFFICIENT_SRG_DRIVERS` (`countsForParticipation: false`) (#414).
 *
 * Run with: npm run db:test && npm run test:integration
 */
import React from 'react'
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import { ParticipationQualification, UserRole } from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { SEED_IDS, seedDatabase } from '@/prisma/seed'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))
const mockRedirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`)
  })
)
const mockPush = vi.hoisted(() => vi.fn())
const mockReplace = vi.hoisted(() => vi.fn())
const mockCookieGet = vi.hoisted(() => vi.fn())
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
  redirect: (url: string) => mockRedirect(url),
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}))

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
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
  }) => React.createElement('a', { href, className, onClick }, children),
}))

import TrophyRoomPage from './page'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('srg:trophy-room:tour-seen:v1', '1')
  mockCookieGet.mockReturnValue(undefined)
  mockAuth.mockResolvedValue({
    user: {
      id: SEED_IDS.users.alice,
      name: 'Mock Alice (AI)',
      role: UserRole.ADMIN,
      iracingCustomerId: SEED_IDS.iracingCustIds.alice,
    },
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

describe('Trophy Room real PostgreSQL integration (#414, #413, #385, #448)', () => {
  it('allows regular non-admin members to view graduated Podiums + Dentistry Awards without preview banner and honors My Trophies', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'))

    await seedDatabase(testPrisma)

    mockAuth.mockResolvedValue({
      user: {
        id: SEED_IDS.users.bob,
        name: 'Mock Bob (Builder)',
        role: UserRole.USER,
        iracingCustomerId: SEED_IDS.iracingCustIds.bob,
      },
      expires: '2027-01-01T00:00:00.000Z',
    })

    const user = userEvent.setup()
    const jsx = await TrophyRoomPage({})
    render(jsx)

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('admin-preview-banner')).not.toBeInTheDocument()
    // 21 trophies across 12 paired races in Rolling 1y window
    expect(screen.getAllByRole('article')).toHaveLength(12)
    expect(screen.getByText('21 trophies · 11 Podiums · 10 Dentistry')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    const bobCards = screen.getAllByRole('article')
    expect(bobCards).toHaveLength(6)
    expect(bobCards.some((c) => c.getAttribute('data-trophy-kind') === 'dual')).toBe(true)
    expect(bobCards.some((c) => c.getAttribute('data-trophy-kind') === 'podium')).toBe(true)
    expect(screen.queryByText('[MOCK] Imola 4hr Endurance')).not.toBeInTheDocument()
  })

  it('filters seeded multi-class/multi-tier trophies, honors My Trophies, and excludes non-qualifying SOLO_ENTRY and INSUFFICIENT_SRG_DRIVERS rows', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'))

    await seedDatabase(testPrisma)

    const user = userEvent.setup()
    const jsx = await TrophyRoomPage({})
    const { container, unmount } = render(jsx)

    // Default Rolling 1y view: 12 paired race plaques (21 trophies) across GT3/GTP/LMP2 and GOLD/SILVER/BRONZE
    expect(screen.getAllByRole('article')).toHaveLength(12)
    expect(screen.getByText('21 trophies · 11 Podiums · 10 Dentistry')).toBeInTheDocument()

    // Non-qualifying & DQ results must never appear in Trophy Room
    expect(screen.queryByText('[MOCK] Nürburgring 4hr Solo')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Zolder 4hr Cup')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Sebring 12hr (2025)')).not.toBeInTheDocument()

    // Non-viewer internal user IDs must never leak into rendered plaque HTML (only linked inside modal)
    expect(container.innerHTML).not.toContain(SEED_IDS.users.bob)
    expect(container.innerHTML).not.toContain(SEED_IDS.users.emma)

    // Toggle My Trophies -> narrows 12 -> 6 paired race plaques (11 trophies for Alice in 2026)
    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    expect(mockPush).toHaveBeenCalledWith('/trophy-room?mine=1', { scroll: false })
    expect(screen.getAllByRole('article')).toHaveLength(6)
    expect(screen.queryByText('[MOCK] Watkins Glen 6hr Classic')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Imola 4hr Endurance')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Laguna Seca 3hr Sprint')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Monza 3hr Endurance')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Le Mans 6hr Global Endurance')).not.toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Silverstone 4hr Endurance')).not.toBeInTheDocument()

    // Car Class dropdown stays enabled across all 3 classes even under My Trophies
    const classSelect = screen.getByLabelText('Car Class')
    expect(classSelect).toBeEnabled()
    expect(Array.from(classSelect.querySelectorAll('option')).map((o) => o.value)).toEqual([
      '',
      'GT3',
      'GTP',
      'LMP2',
    ])

    // Combine My Trophies + Trophy Type (Podiums) + Award Tier (Silver only) + Car Class (GTP)
    await user.click(screen.getByRole('button', { name: 'Podiums' }))
    await user.selectOptions(screen.getByLabelText('Award Tier'), 'silver')
    await user.selectOptions(classSelect, 'GTP')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('[MOCK] Daytona 24hr')).toBeInTheDocument()

    // Search while toggling back to All Trophies -> dual-award Imola renders as 1 paired plaque
    await user.selectOptions(classSelect, '')
    await user.selectOptions(screen.getByLabelText('Award Tier'), 'all')
    await user.click(screen.getByRole('button', { name: 'All' }))
    await user.click(screen.getByRole('button', { name: /my trophies/i }))
    await user.type(screen.getByRole('searchbox', { name: /search by event or track/i }), 'imola')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('[MOCK] Imola 4hr Endurance')).toBeInTheDocument()
    unmount()

    // All-Time unfiltered render confirms 2025 trophies appear (16 paired race plaques = 26 trophies) while 2025 DQ stays excluded
    const allTimeUnfilteredJsx = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all' }),
    })
    const { unmount: unmountAllTime } = render(allTimeUnfilteredJsx)
    expect(screen.getAllByRole('article')).toHaveLength(16)
    expect(screen.getByText('[MOCK] Fuji 4hr Hosted Invitational')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Suzuka 10hr Special')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Spa 24hr Special')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Interlagos 6hr Endurance')).toBeInTheDocument()
    expect(screen.queryByText('[MOCK] Sebring 12hr (2025)')).not.toBeInTheDocument()
    unmountAllTime()

    // Hydrate combined URL searchParams against All-Time dataset (includes 2025 Fuji ADMIN_IMPORT)
    const hydratedJsx = await TrophyRoomPage({
      searchParams: Promise.resolve({
        timeframe: 'all',
        mine: '1',
        type: 'dentistry',
        tier: 'gold',
        class: 'gt3',
        q: 'fuji',
      }),
    })
    render(hydratedJsx)

    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('[MOCK] Fuji 4hr Hosted Invitational')).toBeInTheDocument()
    expect(
      screen.getByText('Showing 1 of 26 trophies · 0 Podiums · 1 Dentistry')
    ).toBeInTheDocument()
  })

  it('matches My Trophies server-side by userId and authoritative DB iracingCustomerId while ignoring stale session claims', async () => {
    const [alice, otherUser] = await Promise.all([
      testPrisma.user.create({
        data: {
          email: 'alice-trophy@example.com',
          name: 'Alice Trophy',
          role: UserRole.ADMIN,
          iracingCustomerId: 412890,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 'secret-other@example.com',
          name: 'Secret Teammate',
          role: UserRole.USER,
          iracingCustomerId: 555222,
        },
      }),
    ])

    mockAuth.mockResolvedValue({
      user: {
        id: alice.id,
        name: 'Alice Trophy',
        role: UserRole.ADMIN,
        iracingCustomerId: 412890,
      },
      expires: '2027-01-01T00:00:00.000Z',
    })

    // 1. Matched by userId even with alternate custId (and contains otherUser whose ID must not leak)
    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991001,
        iracingTeamId: -41001,
        eventName: 'UserId Linked Endurance',
        seriesName: 'Special Events',
        trackName: 'Monza',
        carClassName: 'GT3',
        teamName: 'Team A',
        startTime: new Date('2026-11-01T12:00:00.000Z'),
        raceDurationMins: 240,
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 15,
        carsOverall: 40,
        strengthOfField: 2400,
        lapsComplete: 130,
        incidents: 40, // 10.0x/hr -> Podium card only
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [
            { custId: 888999, userId: alice.id, displayName: 'Alice Alt' },
            { custId: 555222, userId: otherUser.id, displayName: 'Secret Teammate' },
          ],
        },
      },
    })

    // 2. Matched by DB iracingCustomerId even when driver.userId is null (unlinked historical row)
    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991002,
        iracingTeamId: -41002,
        eventName: 'CustId Retroactive Race',
        seriesName: 'Special Events',
        trackName: 'Spa-Francorchamps',
        carClassName: 'GTP',
        teamName: 'Team B',
        startTime: new Date('2026-10-15T12:00:00.000Z'),
        raceDurationMins: 240,
        finishPosition: 2,
        finishPositionInClass: 2,
        carsInClass: 12,
        carsOverall: 36,
        strengthOfField: 2300,
        lapsComplete: 115,
        incidents: 24,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [{ custId: 412890, userId: null, displayName: 'Alice Unlinked' }],
        },
      },
    })

    // 3. Another driver's podium (must be excluded under mine=1)
    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991003,
        iracingTeamId: -41003,
        eventName: 'Other Squad Podium',
        seriesName: 'Special Events',
        trackName: 'Sebring',
        carClassName: 'LMP2',
        teamName: 'Team C',
        startTime: new Date('2026-09-20T12:00:00.000Z'),
        raceDurationMins: 240,
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 10,
        carsOverall: 30,
        strengthOfField: 2200,
        lapsComplete: 110,
        incidents: 20,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [{ custId: 555222, userId: otherUser.id, displayName: 'Secret Teammate' }],
        },
      },
    })

    // 4. Non-qualifying SOLO_ENTRY, DNF, and DQ with Alice's custId (must NEVER appear at all)
    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991004,
        iracingTeamId: 412890,
        eventName: 'Solo Podium Excluded',
        seriesName: 'Solo Series',
        trackName: 'Watkins Glen',
        carClassName: 'GT3',
        teamName: 'Alice Trophy',
        startTime: new Date('2026-11-10T12:00:00.000Z'),
        raceDurationMins: 180,
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 14,
        carsOverall: 28,
        strengthOfField: 2100,
        lapsComplete: 90,
        incidents: 1,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
        drivers: {
          create: [{ custId: 412890, userId: alice.id, displayName: 'Alice Trophy' }],
        },
      },
    })

    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991005,
        iracingTeamId: -41005,
        eventName: 'DNF Podium Excluded',
        seriesName: 'Special Events',
        trackName: 'Daytona',
        carClassName: 'GT3',
        teamName: 'Team DNF',
        startTime: new Date('2026-11-12T12:00:00.000Z'),
        raceDurationMins: 180,
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 14,
        carsOverall: 28,
        strengthOfField: 2100,
        lapsComplete: 90,
        incidents: 0,
        isFinished: false,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [{ custId: 412890, userId: alice.id, displayName: 'Alice Trophy' }],
        },
      },
    })

    await testPrisma.raceResult.create({
      data: {
        subsessionId: 991006,
        iracingTeamId: -41006,
        eventName: 'DQ Podium Excluded',
        seriesName: 'Special Events',
        trackName: 'Suzuka',
        carClassName: 'GT3',
        teamName: 'Team DQ',
        startTime: new Date('2026-11-14T12:00:00.000Z'),
        raceDurationMins: 180,
        finishPosition: 1,
        finishPositionInClass: 1,
        carsInClass: 14,
        carsOverall: 28,
        strengthOfField: 2100,
        lapsComplete: 90,
        incidents: 0,
        isDisqualified: true,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        drivers: {
          create: [{ custId: 412890, userId: alice.id, displayName: 'Alice Trophy' }],
        },
      },
    })

    // With DB iracingCustomerId = 412890 -> matches both UserId Linked + CustId Retroactive
    const jsx1 = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all', mine: '1' }),
    })
    const { container, unmount } = render(jsx1)

    expect(container.innerHTML).not.toContain(otherUser.id)
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText('UserId Linked Endurance')).toBeInTheDocument()
    expect(screen.getByText('CustId Retroactive Race')).toBeInTheDocument()
    expect(screen.queryByText('Other Squad Podium')).not.toBeInTheDocument()
    expect(screen.queryByText('Solo Podium Excluded')).not.toBeInTheDocument()
    expect(screen.queryByText('DNF Podium Excluded')).not.toBeInTheDocument()
    expect(screen.queryByText('DQ Podium Excluded')).not.toBeInTheDocument()
    unmount()

    // Clear DB iracingCustomerId to null while JWT session still has stale 412890
    await testPrisma.user.update({
      where: { id: alice.id },
      data: { iracingCustomerId: null },
    })

    const jsx2 = await TrophyRoomPage({
      searchParams: Promise.resolve({ timeframe: 'all', mine: '1' }),
    })
    render(jsx2)

    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('UserId Linked Endurance')).toBeInTheDocument()
    expect(screen.queryByText('CustId Retroactive Race')).not.toBeInTheDocument()
  })
})
