import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

// Mock Next.js modules
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/users/user-1/registrations',
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: vi.fn(),
    },
    registration: {
      findMany: vi.fn(),
    },
    raceResultDriver: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}))

vi.mock('next/link', () => ({
  default: (props: any) => <a href={props.href}>{props.children}</a>,
}))
vi.mock('@/components/DropRegistrationButton', () => ({
  default: () => <button data-testid="drop-registration-button">Drop</button>,
}))
vi.mock('@/components/EditableCarClass', () => ({
  default: () => <div data-testid="editable-car-class" />,
}))
vi.mock('@/components/EditableRaceTime', () => ({
  default: () => <div data-testid="editable-race-time" />,
}))
vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) => (
    <span data-testid="formatted-date">{new Date(date).toISOString().slice(0, 10)}</span>
  ),
}))
vi.mock('@/components/AddToCalendarButton', () => ({
  default: (props: any) => (
    <button data-testid="add-to-calendar-button" data-thread-id={props.discordTeamsThreadId ?? ''}>
      Add to calendar
    </button>
  ),
}))

describe('UserRegistrationsPage sorting and filtering', () => {
  it('should order registrations by start time ascending (closest first)', async () => {
    // This test verifies that we call Prisma with the correct orderBy parameters
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any

    const mockUser = { id: 'user-1', name: 'Test User' } as any

    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })

    // Verify orderBy was called with ascending order (we trust Prisma to sort correctly)
    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: {
          race: {
            startTime: 'asc', // Should be ascending
          },
        },
      })
    )
  })

  it('should show completed events from past week by default', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any

    const mockUser = { id: 'user-1', name: 'Test User' } as any

    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })

    // Verify where clause filters to show past week (7 days ago)
    const expectedCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          race: expect.objectContaining({
            endTime: {
              gte: expectedCutoff,
            },
          }),
        }),
      })
    )
  })

  it('should show all events when showCompleted=true', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any

    const mockUser = { id: 'user-1', name: 'Test User' } as any

    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    // Mock searchParams with showCompleted=true
    const UserRegistrationsPage = (await import('./page')).default
    await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ showCompleted: 'true' }),
    })

    // Verify NO filtering by endTime (shows all events)
    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
        },
      })
    )
  })

  it('should filter to completed events only (endTime <= now, newest first) when filter=completed', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any
    const mockUser = { id: 'user-1', name: 'Test User' } as any
    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ filter: 'completed' }),
    })
    render(jsx)

    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          race: {
            endTime: {
              lte: now,
            },
          },
        },
        orderBy: {
          race: {
            startTime: 'desc',
          },
        },
      })
    )
    expect(screen.getByText(/Showing completed events only\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Completed' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Upcoming & Recent' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.getByText('No completed registrations found for Test User.')).toBeInTheDocument()
  })

  it('should filter to upcoming events only (endTime > now, soonest first) when filter=upcoming', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any
    const mockUser = { id: 'user-1', name: 'Test User' } as any
    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ filter: 'upcoming' }),
    })
    render(jsx)

    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          race: {
            endTime: {
              gt: now,
            },
          },
        },
        orderBy: {
          race: {
            startTime: 'asc',
          },
        },
      })
    )
    expect(screen.getByText(/Showing upcoming events only\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upcoming' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('No upcoming registrations found for Test User.')).toBeInTheDocument()
  })

  it('should show all events when filter=all', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any
    const mockUser = { id: 'user-1', name: 'Test User' } as any
    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ filter: 'all' }),
    })
    render(jsx)

    expect(prisma.registration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1' },
      })
    )
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/Showing all upcoming and completed events\./)).toBeInTheDocument()
  })

  it('should fall back to default past-week filter for unknown filter values and handle array params safely', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    const mockSession = {
      user: { id: 'user-1', name: 'Test User', role: 'USER' },
      expires: '2026-12-31T23:59:59.999Z',
    } as any
    const mockUser = { id: 'user-1', name: 'Test User' } as any
    const now = new Date('2026-02-15T00:00:00Z')
    vi.setSystemTime(now)

    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ filter: 'bogus' }),
    })

    const expectedCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    expect(prisma.registration.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          race: {
            endTime: {
              gte: expectedCutoff,
            },
          },
        },
      })
    )

    await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'user-1' }),
      searchParams: Promise.resolve({ filter: ['completed', 'upcoming'] }),
    })

    expect(prisma.registration.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          race: {
            endTime: {
              lte: now,
            },
          },
        },
      })
    )
  })
})

describe('AddToCalendar button visibility on registrations page', () => {
  const mockSession = {
    user: { id: 'user-1', name: 'Test User', role: 'USER' },
    expires: '2026-12-31T23:59:59.999Z',
  } as any
  const mockUser = { id: 'user-1', name: 'Test User' } as any
  const now = new Date('2026-02-22T00:00:00Z')

  const makeRegistration = (endTime: Date, discordTeamsThreadId: string | null = null) => ({
    id: 'reg-1',
    raceId: 'race-1',
    carClassId: 'class-1',
    carClass: { id: 'class-1', name: 'GT3 Class', shortName: 'GT3' },
    race: {
      id: 'race-1',
      eventId: 'evt-1',
      startTime: new Date('2027-01-01T10:00:00Z'),
      endTime,
      teamsAssigned: false,
      event: {
        id: 'evt-1',
        name: 'Test Series',
        track: 'Sebring',
        trackConfig: null,
        discordTeamsThreadId,
        carClasses: [],
        races: [{ id: 'race-1', startTime: new Date('2027-01-01T10:00:00Z') }],
        durationMins: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
      },
    },
    team: null,
  })

  it('shows add-to-calendar button for upcoming races with event discordTeamsThreadId', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      makeRegistration(new Date('2027-06-01T12:00:00Z'), 'event-thread-99'), // future
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })
    render(jsx)

    const button = screen.getByTestId('add-to-calendar-button')
    expect(button).toBeInTheDocument()
    expect(button).toHaveAttribute('data-thread-id', 'event-thread-99')
  })

  it('hides add-to-calendar button for past races', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      makeRegistration(new Date('2025-01-01T12:00:00Z')), // past
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })
    render(jsx)

    expect(screen.queryByTestId('add-to-calendar-button')).not.toBeInTheDocument()
  })
})

describe('Overlapping registration warnings on registrations page', () => {
  const mockSession = {
    user: { id: 'user-1', name: 'Test User', role: 'USER' },
    expires: '2026-12-31T23:59:59.999Z',
  } as any
  const mockUser = { id: 'user-1', name: 'Test User' } as any
  const now = new Date('2026-02-22T00:00:00Z')

  afterEach(() => {
    vi.useRealTimers()
  })

  const makeReg = (
    id: string,
    raceId: string,
    eventName: string,
    startTime: Date,
    endTime: Date
  ) => ({
    id,
    raceId,
    carClassId: 'class-1',
    carClass: { id: 'class-1', name: 'GT3 Class', shortName: 'GT3' },
    race: {
      id: raceId,
      eventId: `evt-${raceId}`,
      startTime,
      endTime,
      teamsAssigned: false,
      event: {
        id: `evt-${raceId}`,
        name: eventName,
        track: 'Sebring',
        trackConfig: null,
        discordTeamsThreadId: null,
        carClasses: [],
        races: [{ id: raceId, startTime }],
        durationMins: null,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
      },
    },
    team: null,
  })

  it('shows overlap warning banners on upcoming registrations that overlap each other', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      makeReg(
        'reg-1',
        'race-1',
        'Sebring 12hr',
        new Date('2027-01-03T22:00:00Z'),
        new Date('2027-01-04T10:00:00Z')
      ),
      makeReg(
        'reg-2',
        'race-2',
        'Monza 3hr Sprint',
        new Date('2027-01-04T02:00:00Z'),
        new Date('2027-01-04T05:00:00Z')
      ),
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })
    render(jsx)

    expect(screen.getAllByRole('status', { name: /Schedule overlap warning/i })).toHaveLength(2)
  })

  it('does not show overlap warning when upcoming races only touch boundaries or when overlapping races are completed', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(mockSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(mockUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      makeReg(
        'reg-past-1',
        'race-past-1',
        'Completed Endurance A',
        new Date('2026-02-20T10:00:00Z'),
        new Date('2026-02-20T16:00:00Z')
      ),
      makeReg(
        'reg-past-2',
        'race-past-2',
        'Completed Sprint B',
        new Date('2026-02-20T12:00:00Z'),
        new Date('2026-02-20T14:00:00Z')
      ),
      makeReg(
        'reg-1',
        'race-1',
        'Race A',
        new Date('2027-01-03T10:00:00Z'),
        new Date('2027-01-03T12:00:00Z')
      ),
      makeReg(
        'reg-2',
        'race-2',
        'Race B',
        new Date('2027-01-03T12:00:00Z'),
        new Date('2027-01-03T14:00:00Z')
      ),
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({ params: Promise.resolve({ userId: 'user-1' }) })
    render(jsx)

    expect(screen.getByText('Completed Endurance A')).toBeInTheDocument()
    expect(screen.getByText('Completed Sprint B')).toBeInTheDocument()
    expect(
      screen.queryByRole('status', { name: /Schedule overlap warning/i })
    ).not.toBeInTheDocument()
  })
})

describe('Verified iRacing race participations on Completed Registrations (#343)', () => {
  const viewerSession = {
    user: { id: 'viewer-2', name: 'Teammate Viewer', role: 'USER' },
    expires: '2027-01-01T00:00:00.000Z',
  } as any
  const targetUser = { id: 'driver-1', name: 'Maya Lin' } as any
  const now = new Date('2026-12-01T00:00:00Z')

  afterEach(() => {
    vi.useRealTimers()
  })

  it('merges matching raceId without duplication, shows verified team on swap, renders standalone backfilled/imported races, and exposes iRacing links to non-owner teammates', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { RaceResultSource } = await import('@/lib/generated/prisma/enums')

    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      {
        id: 'reg-glen',
        raceId: 'race-glen',
        carClassId: 'cc-gt3',
        teamId: 'team-blue',
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: { id: 'team-blue', name: 'APEX Blue', alias: 'Blue' },
        race: {
          id: 'race-glen',
          eventId: 'evt-glen',
          startTime: new Date('2026-11-22T18:00:00Z'),
          endTime: new Date('2026-11-23T00:00:00Z'),
          teamsAssigned: true,
          event: {
            id: 'evt-glen',
            name: 'IMSA Endurance — 6 Hours of the Glen',
            track: 'Watkins Glen International',
            trackConfig: 'Boot',
            discordTeamsThreadId: null,
            carClasses: [],
            races: [{ id: 'race-glen', startTime: new Date('2026-11-22T18:00:00Z') }],
            durationMins: 360,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
    ] as any)

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      // Matches reg-glen by raceId, with last-minute team swap Blue -> Red
      {
        id: 'vrd-glen',
        lapsComplete: 90,
        incidents: 2,
        raceResult: {
          id: 'rr-glen',
          subsessionId: 81492031,
          raceId: 'race-glen',
          eventId: 'evt-glen',
          teamId: 'team-red',
          eventName: 'IMSA Endurance — 6 Hours of the Glen',
          trackName: 'Watkins Glen International',
          trackConfig: 'Boot',
          carClassName: 'GT3',
          teamName: 'APEX Red',
          startTime: new Date('2026-11-22T18:00:00Z'),
          source: RaceResultSource.AUTO_SYNC,
          countsForParticipation: true,
          qualificationReason: 'QUALIFIED',
          finishPositionInClass: 2,
          carsInClass: 18,
          team: { name: 'APEX Red', alias: 'Red' },
          carClass: { shortName: 'GT3', name: 'GT3 Class' },
        },
      },
      // Standalone admin-imported historical race with no Registration or Event link
      {
        id: 'vrd-daytona',
        lapsComplete: 120,
        incidents: 4,
        raceResult: {
          id: 'rr-daytona',
          subsessionId: 71122004,
          raceId: null,
          eventId: null,
          teamId: null,
          eventName: 'Daytona 24 Hour Special Event (2025)',
          trackName: 'Daytona International Speedway',
          trackConfig: 'Road Course',
          carClassName: 'GTP',
          teamName: 'APEX Gold',
          startTime: new Date('2025-01-18T12:00:00Z'),
          source: RaceResultSource.ADMIN_IMPORT,
          countsForParticipation: true,
          qualificationReason: 'QUALIFIED',
          finishPositionInClass: 5,
          carsInClass: 20,
          team: null,
          carClass: null,
        },
      },
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'completed' }),
    })
    render(jsx)

    // Only 2 rows total (reg-glen merged with vrd-glen -> no duplicate!) + standalone Daytona
    const rows = screen.getAllByRole('row')
    // 1 thead row + 2 tbody rows
    expect(rows).toHaveLength(3)

    // Merged Watkins Glen row displays swapped verified team ("Red") with swap context
    const table = within(screen.getByRole('table'))
    expect(table.getByText('IMSA Endurance — 6 Hours of the Glen')).toBeInTheDocument()
    expect(table.getByText('Red')).toBeInTheDocument()
    expect(table.getByText('(from Blue)')).toBeInTheDocument()

    // Standalone admin-imported Daytona row displays cleanly even without Event link
    expect(table.getByText('Daytona 24 Hour Special Event (2025)')).toBeInTheDocument()
    expect(table.getByText('Daytona International Speedway (Road Course)')).toBeInTheDocument()
    expect(table.getByText('APEX Gold')).toBeInTheDocument()

    // Both rows show Verified Result badge and official iRacing Result links even for non-owner viewer
    expect(table.getAllByText('Verified Result')).toHaveLength(2)
    const iracingLinks = table.getAllByRole('link', { name: /iRacing Result/i })
    expect(iracingLinks).toHaveLength(2)
    expect(iracingLinks[0]).toHaveAttribute(
      'href',
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031'
    )
    expect(iracingLinks[0]).toHaveAttribute('target', '_blank')
    expect(iracingLinks[0]).toHaveAttribute('rel', 'noopener noreferrer')
    expect(iracingLinks[1]).toHaveAttribute(
      'href',
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=71122004'
    )

    // Graduated Hall of Fame back-link is visible to all members on completed view
    expect(screen.getByRole('link', { name: 'Hall of Fame' })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )

    // #407 fetches all stored results for userId (including non-qualifying SOLO / INSUFFICIENT_SRG_DRIVERS)
    expect(prisma.raceResultDriver.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'driver-1',
        },
      })
    )
  })

  it('skips querying raceResultDriver when filter=upcoming and omits Hall of Fame link', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.clearAllMocks()
    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'upcoming' }),
    })
    render(jsx)

    expect(prisma.raceResultDriver.findMany).not.toHaveBeenCalled()
    expect(screen.queryByRole('link', { name: 'Hall of Fame' })).not.toBeInTheDocument()
  })

  it('shows Hall of Fame back-link on filter=completed', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.clearAllMocks()
    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue({
      user: { id: 'admin-1', name: 'Admin Viewer', role: 'ADMIN' },
      expires: '2026-12-31T23:59:59.999Z',
    })
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'completed' }),
    })
    render(jsx)

    expect(screen.getByRole('link', { name: 'Hall of Fame' })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )
    window.localStorage.clear()
  })

  it('applies outcome query param on SSR, collapses backup slots, and renders non-qualifying Solo Race with iRacing link (#407)', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { ParticipationQualification, RaceResultSource, RegistrationOutcome, ResultsSyncStatus } =
      await import('@/lib/generated/prisma/enums')

    vi.clearAllMocks()
    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      {
        id: 'reg-b1',
        raceId: 'race-b1',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: RegistrationOutcome.VERIFIED,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-b1',
          eventId: 'evt-bathurst',
          startTime: new Date('2026-11-28T14:00:00Z'),
          endTime: new Date('2026-11-28T20:00:00Z'),
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: {
            id: 'evt-bathurst',
            name: 'Bathurst 12hr',
            track: 'Mount Panorama',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 360,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
      {
        id: 'reg-b2',
        raceId: 'race-b2',
        carClassId: 'cc-gt3',
        teamId: 'team-red',
        resultOutcome: RegistrationOutcome.VERIFIED,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: { id: 'team-red', name: 'Red Racing', alias: 'Red' },
        race: {
          id: 'race-b2',
          eventId: 'evt-bathurst',
          startTime: new Date('2026-11-29T14:00:00Z'),
          endTime: new Date('2026-11-29T20:00:00Z'),
          teamsAssigned: true,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: {
            id: 'evt-bathurst',
            name: 'Bathurst 12hr',
            track: 'Mount Panorama',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 360,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
      {
        id: 'reg-solo',
        raceId: 'race-solo',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: RegistrationOutcome.SOLO_RACE,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-solo',
          eventId: 'evt-nurb',
          startTime: new Date('2026-11-25T14:00:00Z'),
          endTime: new Date('2026-11-25T18:00:00Z'),
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: {
            id: 'evt-nurb',
            name: 'Nurburgring Endurance',
            track: 'Nürburgring Combined',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 240,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
    ] as any)

    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([
      {
        id: 'rrd-b2',
        lapsComplete: 80,
        incidents: 3,
        raceResult: {
          id: 'rr-b2',
          subsessionId: 99101,
          raceId: 'race-b2',
          eventId: 'evt-bathurst',
          teamId: 'team-red',
          eventName: 'Bathurst 12hr',
          trackName: 'Mount Panorama',
          trackConfig: null,
          carClassName: 'GT3',
          teamName: 'Red Racing',
          startTime: new Date('2026-11-29T14:00:00Z'),
          source: RaceResultSource.AUTO_SYNC,
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
          team: { name: 'Red Racing', alias: 'Red' },
          carClass: { shortName: 'GT3', name: 'GT3 Class' },
        },
      },
      {
        id: 'rrd-solo',
        lapsComplete: 25,
        incidents: 4,
        raceResult: {
          id: 'rr-solo',
          subsessionId: 99102,
          raceId: 'race-solo',
          eventId: 'evt-nurb',
          teamId: null,
          eventName: 'Nurburgring Endurance',
          trackName: 'Nürburgring Combined',
          trackConfig: null,
          carClassName: 'GT3',
          teamName: 'Maya Solo',
          startTime: new Date('2026-11-25T14:00:00Z'),
          source: RaceResultSource.AUTO_SYNC,
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.SOLO_ENTRY,
          team: null,
          carClass: { shortName: 'GT3', name: 'GT3 Class' },
        },
      },
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'completed', outcome: 'non-qualifying' }),
    })
    render(jsx)

    // 2 total non-collapsed items (Bathurst backup collapsed), filtered to 1 Non-Qualifying row
    expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(screen.getByText('Nurburgring Endurance')).toBeInTheDocument()
    expect(screen.queryByText('Bathurst 12hr')).not.toBeInTheDocument()
    expect(screen.getByText('Solo Race')).toBeInTheDocument()
    expect(screen.queryByText('Not counted toward team participation')).not.toBeInTheDocument()
    expect(
      screen
        .getAllByRole('tooltip')
        .some((el) => /Not counted toward team participation/.test(el.textContent ?? ''))
    ).toBe(true)
    expect(screen.getByRole('link', { name: /iRacing Result/i })).toHaveAttribute(
      'href',
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=99102'
    )
  })

  it('loads extraParticipations in recent view for multi-race events straddling the 7-day cutoff without leaking older result-only rows', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { ParticipationQualification, RaceResultSource, RegistrationOutcome, ResultsSyncStatus } =
      await import('@/lib/generated/prisma/enums')

    const customNow = new Date('2026-12-08T12:00:00Z')
    const sixDaysAgoStart = new Date('2026-12-02T10:00:00Z')
    const sixDaysAgoEnd = new Date('2026-12-02T14:00:00Z')
    const fiveDaysAgoStart = new Date('2026-12-03T10:00:00Z')
    const fiveDaysAgoEnd = new Date('2026-12-03T14:00:00Z')
    const nineDaysAgoStart = new Date('2026-11-29T10:00:00Z')

    vi.clearAllMocks()
    vi.setSystemTime(customNow)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)

    const multiEvent = {
      id: 'evt-multi-week',
      name: 'Two-Week Endurance',
      track: 'Spa-Francorchamps',
      trackConfig: null,
      discordTeamsThreadId: null,
      carClasses: [],
      races: [
        { id: 'race-slot-1', startTime: nineDaysAgoStart },
        { id: 'race-slot-2', startTime: sixDaysAgoStart },
        { id: 'race-slot-3', startTime: fiveDaysAgoStart },
      ],
      durationMins: 240,
      tempValue: null,
      tempUnits: null,
      relHumidity: null,
    }

    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      {
        id: 'reg-recent-2',
        raceId: 'race-slot-2',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: RegistrationOutcome.VERIFIED,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-slot-2',
          eventId: 'evt-multi-week',
          startTime: sixDaysAgoStart,
          endTime: sixDaysAgoEnd,
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: multiEvent,
        },
      },
      {
        id: 'reg-recent-3',
        raceId: 'race-slot-3',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: RegistrationOutcome.VERIFIED,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-slot-3',
          eventId: 'evt-multi-week',
          startTime: fiveDaysAgoStart,
          endTime: fiveDaysAgoEnd,
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: multiEvent,
        },
      },
    ] as any)

    // Initial 7-day query returns no rows; second extraParticipations query returns slot-1 (>7d ago)
    // plus an older standalone result that must not leak as a result-only row in recent view.
    vi.mocked(prisma.raceResultDriver.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'rrd-older-slot1',
          lapsComplete: 95,
          incidents: 2,
          raceResult: {
            id: 'rr-older-slot1',
            subsessionId: 77701,
            raceId: 'race-slot-1',
            eventId: 'evt-multi-week',
            teamId: 'team-red',
            eventName: 'Two-Week Endurance',
            trackName: 'Spa-Francorchamps',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Red Racing',
            startTime: nineDaysAgoStart,
            source: RaceResultSource.AUTO_SYNC,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            team: { name: 'Red Racing', alias: 'Red' },
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
        {
          id: 'rrd-older-unrelated',
          lapsComplete: 50,
          incidents: 1,
          raceResult: {
            id: 'rr-older-unrelated',
            subsessionId: 77702,
            raceId: null,
            eventId: null,
            teamId: 'team-red',
            eventName: 'Older Unrelated Event',
            trackName: 'Monza',
            trackConfig: null,
            carClassName: 'GT3',
            teamName: 'Red Racing',
            startTime: nineDaysAgoStart,
            source: RaceResultSource.ADMIN_IMPORT,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            team: { name: 'Red Racing', alias: 'Red' },
            carClass: { shortName: 'GT3', name: 'GT3 Class' },
          },
        },
      ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({}),
    })
    render(jsx)

    expect(prisma.raceResultDriver.findMany).toHaveBeenCalledTimes(2)
    expect(prisma.raceResultDriver.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          userId: 'driver-1',
          raceResult: {
            eventId: { in: ['evt-multi-week'] },
          },
        },
      })
    )
    // slot-2 matched slot-1's qualifying result (timeslot swap), slot-3 collapsed, and >7d result-only filtered out
    expect(screen.getByText('Showing 1 of 1')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(screen.getByText('Two-Week Endurance')).toBeInTheDocument()
    expect(screen.queryByText('Older Unrelated Event')).not.toBeInTheDocument()
  })

  it('renders both explicit DNS and EXHAUSTED null-outcome rows uniformly as Did Not Race with consistent tooltip and matches both under outcome=did-not-race', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default
    const { RegistrationOutcome, ResultsSyncStatus } = await import('@/lib/generated/prisma/enums')

    vi.clearAllMocks()
    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])
    vi.mocked(prisma.registration.findMany).mockResolvedValue([
      {
        id: 'reg-dns',
        raceId: 'race-dns',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: RegistrationOutcome.DNS,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-dns',
          eventId: 'evt-silverstone',
          startTime: new Date('2026-11-28T14:00:00Z'),
          endTime: new Date('2026-11-28T17:00:00Z'),
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
          event: {
            id: 'evt-silverstone',
            name: 'Silverstone 3hr',
            track: 'Silverstone Circuit',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 180,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
      {
        id: 'reg-exhausted-dns',
        raceId: 'race-exhausted-dns',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: null,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-exhausted-dns',
          eventId: 'evt-brands',
          startTime: new Date('2026-11-27T14:00:00Z'),
          endTime: new Date('2026-11-27T16:00:00Z'),
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
          event: {
            id: 'evt-brands',
            name: 'Brands Hatch 2hr',
            track: 'Brands Hatch Circuit',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 120,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
      {
        id: 'reg-pending',
        raceId: 'race-pending',
        carClassId: 'cc-gt3',
        teamId: null,
        resultOutcome: null,
        carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        race: {
          id: 'race-pending',
          eventId: 'evt-suzuka',
          startTime: new Date('2026-11-30T08:00:00Z'),
          endTime: new Date('2026-11-30T10:00:00Z'),
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'evt-suzuka',
            name: 'Suzuka 2hr',
            track: 'Suzuka',
            trackConfig: null,
            discordTeamsThreadId: null,
            carClasses: [],
            races: [],
            durationMins: 120,
            tempValue: null,
            tempUnits: null,
            relHumidity: null,
          },
        },
      },
    ] as any)

    const UserRegistrationsPage = (await import('./page')).default
    const jsx = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'completed', outcome: 'did-not-race' }),
    })
    render(jsx)

    expect(screen.getByRole('option', { name: 'Did Not Race' })).toBeInTheDocument()
    expect(screen.getByText('Showing 2 of 3')).toBeInTheDocument()

    const table = within(screen.getByRole('table'))
    expect(table.getByText('Silverstone 3hr')).toBeInTheDocument()
    expect(table.getByText('Brands Hatch 2hr')).toBeInTheDocument()
    expect(table.queryByText('Suzuka 2hr')).not.toBeInTheDocument()
    expect(table.getAllByText('Did Not Race')).toHaveLength(2)

    const tooltips = table.getAllByRole('tooltip')
    expect(
      tooltips.filter((el) =>
        /Not counted toward team participation — expressed interest on a synced event, but did not race in official iRacing results\./.test(
          el.textContent ?? ''
        )
      )
    ).toHaveLength(2)
  })

  it('passes configured CLUB_NAME from server page into RegistrationsClient', async () => {
    vi.stubEnv('CLUB_NAME', 'SRG')
    try {
      const { auth } = await import('@/lib/auth')
      const prisma = (await import('@/lib/prisma')).default
      const { RegistrationOutcome, ResultsSyncStatus } =
        await import('@/lib/generated/prisma/enums')

      vi.mocked(auth as any).mockResolvedValue(viewerSession)
      vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
      vi.mocked(prisma.registration.findMany).mockResolvedValue([
        {
          id: 'reg-dns-srg',
          raceId: 'race-dns-srg',
          teamId: null,
          resultOutcome: RegistrationOutcome.DNS,
          carClass: { id: 'cc-gt3', name: 'GT3', shortName: 'GT3' },
          team: null,
          race: {
            id: 'race-dns-srg',
            eventId: 'evt-dns-srg',
            startTime: new Date('2026-12-01T14:00:00Z'),
            endTime: new Date('2026-12-01T17:00:00Z'),
            teamsAssigned: true,
            resultsSyncStatus: ResultsSyncStatus.COMPLETE,
            event: {
              id: 'evt-dns-srg',
              name: 'Monza 3hr',
              track: 'Monza',
              trackConfig: null,
              discordTeamsThreadId: null,
              durationMins: 180,
              tempValue: null,
              tempUnits: null,
              relHumidity: null,
              carClasses: [{ id: 'cc-gt3', name: 'GT3', shortName: 'GT3' }],
              races: [{ id: 'race-dns-srg', startTime: new Date('2026-12-01T14:00:00Z') }],
            },
          },
        },
      ] as any)
      vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([] as any)

      const UserRegistrationsPage = (await import('./page')).default
      const jsx = await UserRegistrationsPage({
        params: Promise.resolve({ userId: 'driver-1' }),
        searchParams: Promise.resolve({ filter: 'completed' }),
      })
      render(jsx)

      expect(screen.getByRole('option', { name: 'Verified SRG Team' })).toBeInTheDocument()
      expect(
        screen.getByRole('option', { name: 'Non-Qualifying (Solo / No SRG Teammate)' })
      ).toBeInTheDocument()
      expect(
        screen
          .getAllByRole('tooltip')
          .some((el) => /Not counted toward SRG team participation/.test(el.textContent ?? ''))
      ).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
