import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import RosterPage from './page'

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findMany: vi.fn(),
    },
  },
}))

vi.mock('next/link', () => ({
  default: (props: any) => <a href={props.href}>{props.children}</a>,
}))

vi.mock('next/image', () => ({
  default: (props: any) => <img src={props.src} alt={props.alt} />,
}))

vi.mock('@/components/UserRoleBadge', () => ({
  default: () => <span data-testid="user-role-badge" />,
}))

vi.mock('@/components/CompletedEventsButton', () => ({
  default: (props: { userId: string; completedCount: number }) => (
    <a
      href={`/users/${props.userId}/registrations?filter=completed`}
      data-testid="completed-events-link"
    >
      {props.completedCount} Completed
    </a>
  ),
}))

vi.mock('./RosterSortControls', () => ({
  default: () => <div data-testid="roster-sort-controls" />,
}))

describe('RosterPage', () => {
  it('displays iRacing customer ID and links upcoming & completed pills in grid view', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any)

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      {
        id: 'u1',
        name: 'Sim Racer',
        role: 'USER',
        iracingCustomerId: 123456,
        racerStats: [],
        registrations: [
          { raceId: 'race-upcoming', race: { endTime: new Date('2099-01-01T00:00:00Z') } },
          { raceId: 'race-past-1', race: { endTime: new Date('2020-01-01T00:00:00Z') } },
          { raceId: 'race-past-2', race: { endTime: new Date('2020-02-01T00:00:00Z') } },
        ],
        raceResultDrivers: [
          // Matches completed registration -> must NOT double count
          { raceResult: { raceId: 'race-past-1' } },
          // Standalone admin-imported result (raceId: null) -> +1 completed
          { raceResult: { raceId: null } },
          // Unregistered fill-in driver result -> +1 completed
          { raceResult: { raceId: 'race-unregistered' } },
        ],
        teams: [],
      },
    ] as any)

    const jsx = await RosterPage({ searchParams: Promise.resolve({}) })
    render(jsx)

    expect(screen.getByText('123456')).toBeInTheDocument()
    expect(screen.getByTitle('iRacing Customer ID')).toBeInTheDocument()

    const upcomingLink = screen.getByRole('link', { name: /1\s*upcoming/i })
    expect(upcomingLink).toHaveAttribute('href', '/users/u1/registrations?filter=upcoming')

    // 2 completed registrations + 2 unmatched verified-only results = 4
    const completedLink = screen.getByRole('link', { name: /4\s*completed/i })
    expect(completedLink).toHaveAttribute('href', '/users/u1/registrations?filter=completed')

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          raceResultDrivers: expect.objectContaining({
            where: {
              raceResult: {
                countsForParticipation: true,
              },
            },
          }),
        }),
      })
    )
  })

  it('does not display iRacing customer ID when missing', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any)

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      {
        id: 'u2',
        name: 'Another Racer',
        role: 'USER',
        iracingCustomerId: null,
        racerStats: [],
        registrations: [],
        raceResultDrivers: [],
        teams: [],
      },
    ] as any)

    const jsx = await RosterPage({ searchParams: Promise.resolve({}) })
    render(jsx)

    expect(screen.queryByTitle('iRacing Customer ID')).not.toBeInTheDocument()
  })

  it('displays iRacing customer ID and upcoming & completed links in list view', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any)

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      {
        id: 'u1',
        name: 'Sim Racer',
        role: 'USER',
        iracingCustomerId: 654321,
        racerStats: [],
        registrations: [
          { raceId: 'race-upcoming', race: { endTime: new Date('2099-01-01T00:00:00Z') } },
          { raceId: 'race-past-1', race: { endTime: new Date('2020-01-01T00:00:00Z') } },
        ],
        raceResultDrivers: [{ raceResult: { raceId: 'race-past-1' } }],
        teams: [],
      },
    ] as any)

    const jsx = await RosterPage({ searchParams: Promise.resolve({ view: 'list' }) })
    render(jsx)

    expect(screen.getAllByText('654321').length).toBeGreaterThan(0)
    expect(screen.getAllByTitle('iRacing Customer ID').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: /1\s*upcoming/i })).toHaveAttribute(
      'href',
      '/users/u1/registrations?filter=upcoming'
    )
    expect(screen.getByRole('link', { name: /1\s*completed/i })).toHaveAttribute(
      'href',
      '/users/u1/registrations?filter=completed'
    )
  })

  it('sorts by total and completed including verified-only results', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any)

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      {
        id: 'u-reg-only',
        name: 'Alpha RegOnly',
        role: 'USER',
        iracingCustomerId: 1001,
        racerStats: [],
        registrations: [
          { raceId: 'r1', race: { endTime: new Date('2020-01-01T00:00:00Z') } },
          { raceId: 'r2', race: { endTime: new Date('2020-02-01T00:00:00Z') } },
        ],
        raceResultDrivers: [],
        teams: [],
      },
      {
        id: 'u-verified-heavy',
        name: 'Beta VerifiedHeavy',
        role: 'USER',
        iracingCustomerId: 1002,
        racerStats: [],
        registrations: [{ raceId: 'r1', race: { endTime: new Date('2020-01-01T00:00:00Z') } }],
        raceResultDrivers: [
          { raceResult: { raceId: 'r1' } },
          { raceResult: { raceId: null } },
          { raceResult: { raceId: null } },
        ],
        teams: [],
      },
    ] as any)

    const jsx = await RosterPage({ searchParams: Promise.resolve({ sort: 'total' }) })
    render(jsx)

    // Beta has 1 reg + 2 verified-only = 3 total vs Alpha's 2 total
    const headings = screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent)
    expect(headings).toEqual(['Beta VerifiedHeavy', 'Alpha RegOnly'])
  })
})
