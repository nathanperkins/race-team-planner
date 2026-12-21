// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { computeEventHorizonCutoff } from '@/lib/event-horizon'
import type { Prisma } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import type * as QueriesModule from '@/lib/queries'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import {
  mockResolvedPartial,
  mockResolvedPartialOnce,
  mockResolvedPayload,
  mockResolvedPayloadOnce,
} from '@/lib/test-helpers/prisma-mock'
import EventsPage from './page'

type UserWithStats = Prisma.UserGetPayload<{ include: { racerStats: true } }>
type EventWithRacesPayload = Prisma.EventGetPayload<{
  include: {
    carClasses: true
    races: { include: { registrations: true } }
  }
}>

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
  const actual = await importOriginal<typeof QueriesModule>()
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
  afterEach(() => {
    vi.useRealTimers()
  })

  beforeEach(async () => {
    vi.clearAllMocks()

    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    asAuthMock(auth).mockResolvedValue(
      makeSession({
        user: { id: 'user-1', role: UserRole.USER },
        expires: '2026-12-31T23:59:59.999Z',
      })
    )

    mockResolvedPayload<UserWithStats | null>(prisma.user.findUnique, {
      id: 'user-1',
      iracingCustomerId: null,
      racerStats: [],
    })
    vi.mocked(prisma.user.findMany).mockResolvedValue([])
    vi.mocked(prisma.team.findMany).mockResolvedValue([])
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([])
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    mockResolvedPayload<EventWithRacesPayload[]>(prisma.event.findMany, [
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
    ])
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
    mockResolvedPartial(prisma.carClass.findMany, [
      { id: 'cc-a', name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
      { id: 'cc-b', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
    ])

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
    mockResolvedPartial(prisma.carClass.findMany, [
      { id: 'cc-gt3-2025', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
    ])
    mockResolvedPartialOnce(prisma.carClass.findUnique, {
      name: 'IMSA23',
      shortName: 'IMSA23',
      alias: 'GT3',
    })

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

    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]) // filtered query returns 0 matches
    mockResolvedPayloadOnce<EventWithRacesPayload[]>(prisma.event.findMany, [pinnedEvent]) // filter-independent pinned query
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]) // beyond-horizon rows query

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ name: 'NonMatchingFilter' }),
    })
    render(jsx)

    expect(prisma.event.findMany).toHaveBeenCalledTimes(3)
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

  it('applies default 30-day horizon while keeping carClasses uncapped and computing nextChunkCount and eligible hidden counts', async () => {
    const fixedNow = new Date('2026-12-15T12:00:00Z')
    vi.useFakeTimers()
    vi.setSystemTime(fixedNow)

    const prisma = (await import('@/lib/prisma')).default
    mockResolvedPayload<UserWithStats | null>(prisma.user.findUnique, {
      id: 'user-1',
      iracingCustomerId: null,
      racerStats: [{ categoryId: 5, groupName: 'Class B' }],
    })

    const expectedCutoff30 = computeEventHorizonCutoff(fixedNow, 30)
    const in5Days = new Date('2026-12-20T12:00:00Z')
    const in41Days = new Date('2027-01-25T12:00:00Z')
    const in50Days = new Date('2027-02-03T12:00:00Z')
    const in80Days = new Date('2027-03-05T12:00:00Z')

    mockResolvedPayloadOnce<EventWithRacesPayload[]>(prisma.event.findMany, [
      makeDbEvent({
        id: 'ev-near',
        name: 'Near GT3 Sprint',
        startTime: in5Days,
        durationMins: 120,
      }),
    ])
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]) // pinned
    mockResolvedPartialOnce(prisma.event.findMany, [
      // B license eligible (+41d -> inside +60d step)
      { id: 'beyond-b-41', startTime: in41Days, licenseGroup: 4 },
      // A license INELIGIBLE (+50d -> filtered out when eligible=true)
      { id: 'beyond-a-50', startTime: in50Days, licenseGroup: 5 },
      // Rookie eligible (+80d -> outside +60d step)
      { id: 'beyond-r-80', startTime: in80Days, licenseGroup: 1 },
    ])

    const jsx = await EventsPage({
      searchParams: Promise.resolve({ eligible: 'true', name: 'GT3' }),
    })
    render(jsx)

    // listWhere caps main query at horizonCutoff and beyondHorizonRaw queries strictly after it with active filters
    const listWhere = vi.mocked(prisma.event.findMany).mock.calls[0]?.[0]?.where as {
      startTime?: { lte?: Date }
    }
    expect(listWhere?.startTime?.lte).toEqual(expectedCutoff30)

    const beyondWhere = vi.mocked(prisma.event.findMany).mock.calls[2]?.[0]?.where as {
      startTime?: { gt?: Date }
      OR?: Array<Record<string, unknown>>
    }
    expect(beyondWhere?.startTime?.gt).toEqual(expectedCutoff30)
    expect(beyondWhere?.OR).toEqual(
      expect.arrayContaining([{ name: { contains: 'GT3', mode: 'insensitive' } }])
    )

    // carClasses dropdown query must NOT include horizon startTime.lte so future classes remain selectable
    const carClassWhere = vi.mocked(prisma.carClass.findMany).mock.calls[0]?.[0]?.where as {
      events?: { some?: { startTime?: { lte?: Date } } }
    }
    expect(carClassWhere?.events?.some?.startTime?.lte).toBeUndefined()

    // Eligible filter applies identically to beyond-horizon hidden events (2 eligible of 3, 1 within +60d step)
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        horizon: {
          mode: 'days',
          days: 30,
          nextDays: 60,
          nextChunkCount: 1,
          hiddenEventCount: 2,
          isExpanded: false,
        },
      })
    )
  })

  it('supports ?days=60 expansion, future ?from= anchoring, and ?eventId=beyond-horizon fallback via getEvent', async () => {
    const fixedNow = new Date('2026-12-15T12:00:00Z')
    vi.useFakeTimers()
    vi.setSystemTime(fixedNow)

    const prisma = (await import('@/lib/prisma')).default
    const { getEvent } = await import('@/lib/queries')

    // 1. ?days=60 with active name filter sets isExpanded: true and nextDays: 90
    const expectedCutoff60 = computeEventHorizonCutoff(fixedNow, 60)
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    mockResolvedPartialOnce(prisma.event.findMany, [
      { id: 'beyond-80', startTime: new Date('2027-03-05T12:00:00Z'), licenseGroup: 1 },
      { id: 'beyond-120', startTime: new Date('2027-04-14T12:00:00Z'), licenseGroup: 1 },
    ])

    render(
      await EventsPage({
        searchParams: Promise.resolve({ days: '60', name: 'Endurance' }),
      })
    )

    const list60Where = vi.mocked(prisma.event.findMany).mock.calls[0]?.[0]?.where as {
      startTime?: { lte?: Date }
    }
    const beyond60Where = vi.mocked(prisma.event.findMany).mock.calls[2]?.[0]?.where as {
      startTime?: { gt?: Date }
      OR?: Array<Record<string, unknown>>
    }
    expect(list60Where?.startTime?.lte).toEqual(expectedCutoff60)
    expect(beyond60Where?.startTime?.gt).toEqual(expectedCutoff60)
    expect(beyond60Where?.OR).toEqual(
      expect.arrayContaining([{ name: { contains: 'Endurance', mode: 'insensitive' } }])
    )
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        horizon: {
          mode: 'days',
          days: 60,
          nextDays: 90,
          nextChunkCount: 1,
          hiddenEventCount: 2,
          isExpanded: true,
        },
      })
    )

    // 2. Future ?from=2099-06-01 anchors the 30-day cutoff from the selected from date
    vi.mocked(prisma.event.findMany).mockClear()
    mockEventsClient.mockClear()
    const futureAnchor = new Date('2099-06-01T00:00:00.000Z')
    const expectedFutureCutoff = computeEventHorizonCutoff(futureAnchor, 30)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    render(
      await EventsPage({
        searchParams: Promise.resolve({ from: '2099-06-01' }),
      })
    )
    const futureListWhere = vi.mocked(prisma.event.findMany).mock.calls[0]?.[0]?.where as {
      startTime?: { gte?: Date; lte?: Date }
    }
    expect(futureListWhere?.startTime?.gte).toEqual(futureAnchor)
    expect(futureListWhere?.startTime?.lte).toEqual(expectedFutureCutoff)

    // 3. ?eventId=beyond-horizon still resolves selectedEvent via getEvent when excluded from 30d window
    vi.mocked(prisma.event.findMany).mockClear()
    mockEventsClient.mockClear()
    const beyondEvent = makeDbEvent({
      id: 'beyond-horizon',
      name: 'Future Suzuka 10h',
      startTime: new Date('2027-06-01T12:00:00Z'),
      durationMins: 600,
    })
    mockResolvedPartialOnce(getEvent, beyondEvent)
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    render(
      await EventsPage({
        searchParams: Promise.resolve({ eventId: 'beyond-horizon' }),
      })
    )
    expect(getEvent).toHaveBeenCalledWith('beyond-horizon')
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedEvent: beyondEvent,
      })
    )
  })

  it('supports ?days=all and explicit ?to= override by disabling horizon lte and skipping beyond-horizon queries', async () => {
    const fixedNow = new Date('2026-12-15T12:00:00Z')
    vi.useFakeTimers()
    vi.setSystemTime(fixedNow)

    const prisma = (await import('@/lib/prisma')).default

    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    render(
      await EventsPage({
        searchParams: Promise.resolve({ days: 'all' }),
      })
    )
    expect(prisma.event.findMany).toHaveBeenCalledTimes(2)
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        horizon: {
          mode: 'all',
          days: null,
          nextDays: null,
          nextChunkCount: 0,
          hiddenEventCount: 0,
          isExpanded: true,
        },
      })
    )

    vi.mocked(prisma.event.findMany).mockClear()
    mockEventsClient.mockClear()
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    render(
      await EventsPage({
        searchParams: Promise.resolve({ days: '30', to: '2099-09-01' }),
      })
    )
    expect(prisma.event.findMany).toHaveBeenCalledTimes(2)
    expect(mockEventsClient).toHaveBeenCalledWith(
      expect.objectContaining({
        horizon: {
          mode: 'custom',
          days: null,
          nextDays: null,
          nextChunkCount: 0,
          hiddenEventCount: 0,
          isExpanded: false,
        },
      })
    )
  })
})
