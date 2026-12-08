import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// Mock Next.js modules
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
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
    expect(screen.getByRole('link', { name: 'Show upcoming & recent events' })).toHaveAttribute(
      'href',
      '/users/user-1/registrations'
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
    expect(screen.getByRole('link', { name: 'Show all completed events' })).toHaveAttribute(
      'href',
      '/users/user-1/registrations?showCompleted=true'
    )
    expect(screen.getByText('No upcoming registrations found for Test User.')).toBeInTheDocument()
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
          team: { name: 'APEX Red', alias: 'Red' },
          carClass: { shortName: 'GT3', name: 'GT3 Class' },
        },
      },
      // Standalone admin-imported historical race with no Registration or Event link
      {
        id: 'vrd-daytona',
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

    // Merged Watkins Glen row displays swapped verified team ("Red") instead of "Blue"
    expect(screen.getByText('IMSA Endurance — 6 Hours of the Glen')).toBeInTheDocument()
    expect(screen.getByText('Red')).toBeInTheDocument()
    expect(screen.queryByText('Blue')).not.toBeInTheDocument()

    // Standalone admin-imported Daytona row displays cleanly even without Event link
    expect(screen.getByText('Daytona 24 Hour Special Event (2025)')).toBeInTheDocument()
    expect(screen.getByText('Daytona International Speedway (Road Course)')).toBeInTheDocument()
    expect(screen.getByText('APEX Gold')).toBeInTheDocument()

    // Both rows show Verified Result badge and official iRacing Result links even for non-owner viewer
    expect(screen.getAllByText('Verified Result')).toHaveLength(2)
    const iracingLinks = screen.getAllByRole('link', { name: /iRacing Result/i })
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

    // Regular users never see the secret admin-preview Hall of Fame link
    expect(screen.queryByRole('link', { name: 'Hall of Fame' })).not.toBeInTheDocument()

    expect(prisma.raceResultDriver.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'driver-1',
          raceResult: {
            countsForParticipation: true,
          },
        },
      })
    )
  })

  it('skips querying raceResultDriver when filter=upcoming', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.clearAllMocks()
    vi.setSystemTime(now)
    vi.mocked(auth as any).mockResolvedValue(viewerSession)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(targetUser)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])

    const UserRegistrationsPage = (await import('./page')).default
    await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'upcoming' }),
    })

    expect(prisma.raceResultDriver.findMany).not.toHaveBeenCalled()
  })

  it('shows Hall of Fame back-link by default for admins on filter=completed and hides it when toggled off', async () => {
    const { auth } = await import('@/lib/auth')
    const prisma = (await import('@/lib/prisma')).default

    vi.clearAllMocks()
    window.localStorage.clear()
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
    const { unmount } = render(jsx)

    expect(screen.getByRole('link', { name: 'Hall of Fame' })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )
    unmount()

    window.localStorage.setItem(
      'rtp_admin_feature_previews_v1',
      JSON.stringify({
        showHallOfFameAndTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 1, silver: 3, bronze: 5 },
      })
    )
    const jsxOff = await UserRegistrationsPage({
      params: Promise.resolve({ userId: 'driver-1' }),
      searchParams: Promise.resolve({ filter: 'completed' }),
    })
    render(jsxOff)

    expect(screen.queryByRole('link', { name: 'Hall of Fame' })).not.toBeInTheDocument()
    window.localStorage.clear()
  })
})
