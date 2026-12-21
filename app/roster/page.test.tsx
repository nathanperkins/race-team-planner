import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { Prisma } from '@/lib/generated/prisma/client'
import { RegistrationOutcome, UserRole } from '@/lib/generated/prisma/enums'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import { mockResolvedPayload } from '@/lib/test-helpers/prisma-mock'
import RosterPage from './page'

type RosterUserPayload = Prisma.UserGetPayload<{
  include: {
    racerStats: true
    registrations: { include: { race: true } }
    raceResultDrivers: { include: { raceResult: true } }
    teams: true
  }
}>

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

vi.mock('next/link', async () => {
  const { MockNextLink } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextLink }
})

vi.mock('next/image', async () => {
  const { MockNextImage } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextImage }
})

vi.mock('@/components/UserRoleBadge', () => ({
  default: () => <span data-testid="user-role-badge" />,
}))

vi.mock('@/components/CompletedEventsButton', () => ({
  default: (props: { userId: string; completedCount: number; clubName?: string | null }) => (
    <a
      href={`/drivers/${props.userId}?tab=completed`}
      data-testid="completed-events-link"
      data-club-name={props.clubName ?? ''}
    >
      {props.completedCount} Completed
    </a>
  ),
}))

vi.mock('./RosterSortControls', () => ({
  default: () => <div data-testid="roster-sort-controls" />,
}))

describe('RosterPage', () => {
  it('displays iRacing customer ID, strictly counts qualifying SRG team finishes (excluding DNS/non-qualifying/backups), and links upcoming & completed pills in grid view', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        expires: '2026-12-31T23:59:59.999Z',
      })
    )

    mockResolvedPayload<RosterUserPayload[]>(prisma.user.findMany, [
      {
        id: 'u1',
        name: 'Sim Racer',
        role: 'USER',
        iracingCustomerId: 123456,
        racerStats: [],
        registrations: [
          {
            raceId: 'race-upcoming',
            resultOutcome: null,
            race: { endTime: new Date('2099-01-01T00:00:00Z'), eventId: 'evt-up' },
          },
          {
            raceId: 'race-past-1',
            resultOutcome: RegistrationOutcome.VERIFIED,
            race: { endTime: new Date('2020-01-01T00:00:00Z'), eventId: 'evt-1' },
          },
          // Backup timeslot for evt-1 must be collapsed (not double counted)
          {
            raceId: 'race-past-1-backup',
            resultOutcome: RegistrationOutcome.VERIFIED,
            race: { endTime: new Date('2020-01-02T00:00:00Z'), eventId: 'evt-1' },
          },
          // Non-qualifying and did-not-race outcomes must be excluded
          {
            raceId: 'race-dns',
            resultOutcome: RegistrationOutcome.DNS,
            race: { endTime: new Date('2020-02-01T00:00:00Z'), eventId: 'evt-dns' },
          },
          {
            raceId: 'race-solo',
            resultOutcome: RegistrationOutcome.SOLO_RACE,
            race: { endTime: new Date('2020-02-03T00:00:00Z'), eventId: 'evt-solo' },
          },
          {
            raceId: 'race-no-mate',
            resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
            race: { endTime: new Date('2020-02-04T00:00:00Z'), eventId: 'evt-no-mate' },
          },
          {
            raceId: 'race-pending',
            resultOutcome: null,
            race: { endTime: new Date('2020-02-05T00:00:00Z'), eventId: 'evt-pending' },
          },
        ],
        raceResultDrivers: [
          // Matches completed registration -> counted once
          {
            raceResult: { id: 'rr-1', subsessionId: 1001, raceId: 'race-past-1', eventId: 'evt-1' },
          },
          // Standalone admin-imported result (raceId: null) -> +1 completed
          { raceResult: { id: 'rr-2', subsessionId: 1002, raceId: null, eventId: null } },
          // Unregistered fill-in driver result -> +1 completed
          {
            raceResult: {
              id: 'rr-3',
              subsessionId: 1003,
              raceId: 'race-unregistered',
              eventId: 'evt-unreg',
            },
          },
        ],
        teams: [],
      },
    ])

    const jsx = await RosterPage({ searchParams: Promise.resolve({}) })
    render(jsx)

    expect(screen.getByText('123456')).toBeInTheDocument()
    expect(screen.getByTitle('iRacing Customer ID')).toBeInTheDocument()

    const upcomingLink = screen.getByRole('link', { name: /1\s*upcoming/i })
    expect(upcomingLink).toHaveAttribute('href', '/drivers/u1?tab=scheduled')

    // Strictly 3 qualifying SRG team finishes (race-past-1 + standalone + unregistered; excludes backup/DNS/Solo/No SRG Teammate/Pending)
    const completedLink = screen.getByRole('link', { name: /3\s*completed/i })
    expect(completedLink).toHaveAttribute('href', '/drivers/u1?tab=completed')

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          registrations: expect.objectContaining({
            select: expect.objectContaining({
              resultOutcome: true,
              race: expect.objectContaining({
                select: expect.objectContaining({
                  endTime: true,
                  eventId: true,
                }),
              }),
            }),
          }),
          raceResultDrivers: expect.objectContaining({
            where: {
              raceResult: {
                countsForParticipation: true,
              },
            },
            select: {
              raceResult: {
                select: {
                  id: true,
                  subsessionId: true,
                  raceId: true,
                  eventId: true,
                },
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

    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        expires: '2026-12-31T23:59:59.999Z',
      })
    )

    mockResolvedPayload<RosterUserPayload[]>(prisma.user.findMany, [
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
    ])

    const jsx = await RosterPage({ searchParams: Promise.resolve({}) })
    render(jsx)

    expect(screen.queryByTitle('iRacing Customer ID')).not.toBeInTheDocument()
  })

  it('displays iRacing customer ID and upcoming & completed links in list view', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        expires: '2026-12-31T23:59:59.999Z',
      })
    )

    mockResolvedPayload<RosterUserPayload[]>(prisma.user.findMany, [
      {
        id: 'u1',
        name: 'Sim Racer',
        role: 'USER',
        iracingCustomerId: 654321,
        racerStats: [],
        registrations: [
          {
            raceId: 'race-upcoming',
            resultOutcome: null,
            race: { endTime: new Date('2099-01-01T00:00:00Z'), eventId: 'evt-up' },
          },
          {
            raceId: 'race-past-1',
            resultOutcome: RegistrationOutcome.VERIFIED,
            race: { endTime: new Date('2020-01-01T00:00:00Z'), eventId: 'evt-1' },
          },
        ],
        raceResultDrivers: [
          {
            raceResult: { id: 'rr-1', subsessionId: 1001, raceId: 'race-past-1', eventId: 'evt-1' },
          },
        ],
        teams: [],
      },
    ])

    const jsx = await RosterPage({ searchParams: Promise.resolve({ view: 'list' }) })
    render(jsx)

    expect(screen.getAllByText('654321').length).toBeGreaterThan(0)
    expect(screen.getAllByTitle('iRacing Customer ID').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: /1\s*upcoming/i })).toHaveAttribute(
      'href',
      '/drivers/u1?tab=scheduled'
    )
    expect(screen.getByRole('link', { name: /1\s*completed/i })).toHaveAttribute(
      'href',
      '/drivers/u1?tab=completed'
    )
  })

  it('sorts by total and completed strictly using qualifying SRG finishes', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        expires: '2026-12-31T23:59:59.999Z',
      })
    )

    mockResolvedPayload<RosterUserPayload[]>(prisma.user.findMany, [
      {
        id: 'u-reg-only',
        name: 'Alpha RegOnly',
        role: 'USER',
        iracingCustomerId: 1001,
        racerStats: [],
        registrations: [
          {
            raceId: 'r1',
            resultOutcome: RegistrationOutcome.DNS,
            race: { endTime: new Date('2020-01-01T00:00:00Z'), eventId: 'e1' },
          },
          {
            raceId: 'r2',
            resultOutcome: RegistrationOutcome.SOLO_RACE,
            race: { endTime: new Date('2020-02-01T00:00:00Z'), eventId: 'e2' },
          },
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
        registrations: [
          {
            raceId: 'r1',
            resultOutcome: RegistrationOutcome.VERIFIED,
            race: { endTime: new Date('2020-01-01T00:00:00Z'), eventId: 'e1' },
          },
        ],
        raceResultDrivers: [
          { raceResult: { id: 'rr1', subsessionId: 5001, raceId: 'r1', eventId: 'e1' } },
          { raceResult: { id: 'rr2', subsessionId: 5002, raceId: null, eventId: null } },
          { raceResult: { id: 'rr3', subsessionId: 5003, raceId: null, eventId: null } },
        ],
        teams: [],
      },
    ])

    const jsx = await RosterPage({ searchParams: Promise.resolve({ sort: 'completed' }) })
    render(jsx)

    // Beta has 3 qualifying finishes vs Alpha's 0 (DNS + SOLO_RACE excluded)
    const headings = screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent)
    expect(headings).toEqual(['Beta VerifiedHeavy', 'Alpha RegOnly'])
    for (const link of screen.getAllByTestId('completed-events-link')) {
      expect(link).toHaveAttribute('data-club-name', '')
    }
  })

  it('forwards configured CLUB_NAME from getClubName() to CompletedEventsButton in grid and list views', async () => {
    vi.stubEnv('CLUB_NAME', '  Apex  ')
    try {
      const { auth } = await import('@/lib/auth')
      const prisma = (await import('@/lib/prisma')).default

      asAuthMock(auth).mockResolvedValue(
        makeSession({
          user: { id: 'admin-1', role: UserRole.ADMIN },
          expires: '2026-12-31T23:59:59.999Z',
        })
      )

      mockResolvedPayload<RosterUserPayload[]>(prisma.user.findMany, [
        {
          id: 'u-1',
          name: 'Driver One',
          role: 'USER',
          iracingCustomerId: 1001,
          racerStats: [],
          registrations: [],
          raceResultDrivers: [],
          teams: [],
        },
      ])

      const { unmount } = render(
        await RosterPage({ searchParams: Promise.resolve({ view: 'grid' }) })
      )
      expect(screen.getByTestId('completed-events-link')).toHaveAttribute('data-club-name', 'Apex')
      unmount()

      render(await RosterPage({ searchParams: Promise.resolve({ view: 'list' }) }))
      expect(screen.getByTestId('completed-events-link')).toHaveAttribute('data-club-name', 'Apex')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
