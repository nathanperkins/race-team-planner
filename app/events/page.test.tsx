// @vitest-environment jsdom
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import EventsPage from './page'

const mockEventFilters = vi.fn()
const mockEventsClient = vi.fn()

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}))

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: () => undefined }),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    teamMember: {
      findUnique: vi.fn(),
    },
    team: {
      findMany: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    event: {
      findMany: vi.fn(),
    },
    registration: {
      findMany: vi.fn(),
    },
  },
}))

vi.mock('@/lib/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/queries')>()
  return {
    ...actual,
    getEvent: vi.fn().mockResolvedValue(null),
  }
})

vi.mock('@/components/LastSyncStatus', () => ({
  default: () => <div data-testid="last-sync-status" />,
}))

vi.mock('@/components/TimeZoneSelector', () => ({
  default: () => <div data-testid="timezone-selector" />,
}))

vi.mock('../components/EventFilters', () => ({
  default: (props: Record<string, unknown>) => {
    mockEventFilters(props)
    return <div data-testid="event-filters" />
  },
}))

vi.mock('../components/EventsClient', () => ({
  default: (props: Record<string, unknown>) => {
    mockEventsClient(props)
    return <div data-testid="events-client" />
  },
}))

function makeDbEvent(overrides: {
  id: string
  name: string
  startTime: Date
  durationMins: number | null
  registrationCount?: number
}) {
  const endTime = new Date(overrides.startTime.getTime() + (overrides.durationMins ?? 120) * 60_000)
  return {
    id: overrides.id,
    name: overrides.name,
    track: 'Spa',
    trackConfig: 'GP',
    startTime: overrides.startTime,
    endTime,
    durationMins: overrides.durationMins,
    licenseGroup: 3,
    carClasses: [{ id: 'cc-1', name: 'GT3 Class', shortName: 'GT3', externalId: 1 }],
    races: [
      {
        id: `${overrides.id}-race-1`,
        startTime: overrides.startTime,
        endTime,
        registrations: Array.from({ length: overrides.registrationCount ?? 0 }, (_, idx) => ({
          id: `${overrides.id}-reg-${idx}`,
          userId: `u-${idx}`,
        })),
      },
    ],
  }
}

describe('EventsPage sorting integration', () => {
  beforeEach(async () => {
    vi.clearAllMocks()

    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(auth).mockResolvedValue({
      user: { id: 'user-1', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      iracingCustomerId: null,
      racerStats: [],
    } as any)
    vi.mocked(prisma.user.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.team.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      makeDbEvent({
        id: 'ev-w1',
        name: 'Early Endurance - 2026 Season 4 - Week 12',
        startTime: new Date('2026-12-06T12:00:00Z'),
        durationMins: 180,
        registrationCount: 1,
      }),
      makeDbEvent({
        id: 'ev-w2',
        name: 'Late Special - 2026 Season 4 - Week 13',
        startTime: new Date('2026-12-13T12:00:00Z'),
        durationMins: 1440,
        registrationCount: 5,
      }),
    ] as any)
  })

  it('passes activeSort and active filters to EventFilters and EventsClient when sort=durationDesc', async () => {
    const jsx = await EventsPage({
      searchParams: Promise.resolve({ sort: 'durationDesc', name: 'Special' }),
    })
    render(jsx)

    expect(screen.getByTestId('events-client')).toBeInTheDocument()
    expect(mockEventFilters).toHaveBeenCalledWith(
      expect.objectContaining({
        currentFilters: expect.objectContaining({
          sort: 'durationDesc',
          name: 'Special',
        }),
      })
    )
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: 'durationDesc',
      })
    )

    const passedWeeks = mockEventsClient.mock.calls[0][0].weeks as Array<{
      events: Array<{ id: string }>
    }>
    expect(passedWeeks.map((w) => w.events[0].id)).toEqual(['ev-w1', 'ev-w2'])
  })

  it('normalizes invalid or unsupported sort params to default date sort without marking sort filter active', async () => {
    const jsx = await EventsPage({
      searchParams: Promise.resolve({ sort: 'dateDesc' }),
    })
    render(jsx)

    expect(mockEventFilters).toHaveBeenCalledWith(
      expect.objectContaining({
        currentFilters: expect.objectContaining({
          sort: undefined,
        }),
      })
    )
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: 'date',
      })
    )

    const passedWeeks = mockEventsClient.mock.calls[0][0].weeks as Array<{
      events: Array<{ id: string }>
    }>
    expect(passedWeeks.map((w) => w.events[0].id)).toEqual(['ev-w1', 'ev-w2'])
  })

  it('passes registrations sort alongside active Prisma filters', async () => {
    const prisma = (await import('@/lib/prisma')).default

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ sort: 'registrations', carClass: 'cc-1' }),
    })
    render(jsx)

    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          carClasses: { some: { id: 'cc-1' } },
        }),
        include: expect.objectContaining({
          raceResults: expect.objectContaining({
            where: { countsForParticipation: true },
          }),
        }),
      })
    )
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: 'registrations',
      })
    )
  })

  it('expands combined car class aliases to all matching IDs and searches carClass aliases', async () => {
    const prisma = (await import('@/lib/prisma')).default
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-a', name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
      { id: 'cc-b', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
    ] as never)

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ carClass: 'GT3', name: 'GT3' }),
    })
    render(jsx)

    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          carClasses: { some: { id: { in: ['cc-a', 'cc-b'] } } },
          OR: expect.arrayContaining([
            expect.objectContaining({
              carClasses: {
                some: {
                  OR: expect.arrayContaining([{ alias: { contains: 'GT3', mode: 'insensitive' } }]),
                },
              },
            }),
          ]),
        }),
      })
    )
    expect(mockEventFilters).toHaveBeenCalledWith(
      expect.objectContaining({
        currentFilters: expect.objectContaining({
          carClass: 'cc-a',
        }),
      })
    )
  })

  it('resolves rolled-off carClass ID bookmarks to sibling combined classes via DB lookup', async () => {
    const prisma = (await import('@/lib/prisma')).default
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3-2025', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
    ] as never)
    vi.mocked(prisma.carClass.findUnique).mockResolvedValueOnce({
      name: 'IMSA23',
      shortName: 'IMSA23',
      alias: 'GT3',
    } as never)

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ carClass: 'cc-imsa23-retired' }),
    })
    render(jsx)

    expect(prisma.carClass.findUnique).toHaveBeenCalledWith({
      where: { id: 'cc-imsa23-retired' },
      select: { name: true, shortName: true, alias: true },
    })
    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          carClasses: { some: { id: 'cc-gt3-2025' } },
        }),
      })
    )
    expect(mockEventFilters).toHaveBeenCalledWith(
      expect.objectContaining({
        currentFilters: expect.objectContaining({
          carClass: 'cc-gt3-2025',
        }),
      })
    )
  })

  it('fetches active pinned events independently of active search filters and passes them to EventsClient', async () => {
    const prisma = (await import('@/lib/prisma')).default
    const pinnedEvent = {
      ...makeDbEvent({
        id: 'ev-pinned-special',
        name: 'Monza 24hr Special',
        startTime: new Date('2099-07-01T12:00:00Z'),
        durationMins: 1440,
        registrationCount: 3,
      }),
      pinnedAt: new Date('2026-12-01T10:00:00Z'),
      pinNote: 'Need 2 more GT3 drivers',
    }

    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([] as never) // filtered query returns 0 matches
      .mockResolvedValueOnce([pinnedEvent] as never) // filter-independent pinned query

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ name: 'NonMatchingFilter' }),
    })
    render(jsx)

    expect(prisma.event.findMany).toHaveBeenCalledTimes(2)
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          pinnedAt: { not: null },
          endTime: { gt: expect.any(Date) },
        }),
      })
    )
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        weeks: [],
        pinnedEvents: [
          expect.objectContaining({ id: 'ev-pinned-special', pinNote: 'Need 2 more GT3 drivers' }),
        ],
      })
    )
  })
})
