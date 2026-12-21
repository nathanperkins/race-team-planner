import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

const mockRedirect = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`)
})

const mockHeaders = vi.fn()

vi.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
}))

vi.mock('next/headers', () => ({
  headers: () => mockHeaders(),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    registration: {
      findMany: vi.fn(),
    },
    event: {
      findMany: vi.fn(),
    },
    raceResult: {
      findMany: vi.fn(),
    },
    raceResultDriver: {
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

vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) => (
    <span>{new Date(date).toISOString().slice(0, 16)}</span>
  ),
}))

import { auth } from '@/lib/auth'
import type { Prisma } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import {
  PINNED_EVENTS_DISMISSED_STORAGE_KEY,
  resetDismissedPinnedEventsCacheForTests,
} from '@/lib/pinned-events'
import prisma from '@/lib/prisma'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import {
  mockResolvedPartialOnce,
  mockResolvedPayload,
  mockResolvedPayloadOnce,
} from '@/lib/test-helpers/prisma-mock'
import HomePage from './page'

type HomeRegistrationPayload = Prisma.RegistrationGetPayload<{
  include: {
    carClass: true
    team: true
    raceTeam: {
      include: {
        registrations: {
          include: { user: true; manualDriver: true }
        }
      }
    }
    race: { include: { event: true } }
  }
}>

type HomeEventPayload = Prisma.EventGetPayload<{
  include: { races: { include: { registrations: true } } }
}>

type HomeRaceResultPayload = Prisma.RaceResultGetPayload<{
  include: { drivers: true }
}>

type HomeRaceResultDriverPayload = Prisma.RaceResultDriverGetPayload<{
  include: { raceResult: true }
}>

describe('HomePage (Pit Wall)', () => {
  const aliceSession = makeSession({
    user: {
      id: 'user-alice',
      name: 'Alice Driver',
      role: UserRole.USER,
      iracingCustomerId: 1001,
      expectationsVersion: 1,
    },
    expires: '2027-01-01T00:00:00.000Z',
  })

  function makeSebringRegistration() {
    return {
      id: 'reg-sebring',
      raceId: 'race-sebring-1',
      teamId: 'team-red',
      carClass: { name: 'GT3 Class', shortName: 'GT3' },
      team: { id: 'team-red', name: 'Sim Racing Garage Red', alias: 'SRG Red' },
      raceTeam: {
        id: 'rt-sebring-red',
        teamId: 'team-red',
        discordThreadId: 'thread-999',
        iracePlanUrl: 'https://iraceplan.com/plan/sebring-red',
        registrations: [
          {
            id: 'reg-sebring',
            userId: 'user-alice',
            manualDriverId: null,
            user: {
              id: 'user-alice',
              name: 'Alice Driver',
              iracingName: 'Alice Driver',
              image: 'https://cdn.discordapp.com/avatars/1/alice.png',
            },
            manualDriver: null,
          },
          {
            id: 'reg-bob',
            userId: 'user-bob',
            manualDriverId: null,
            user: {
              id: 'user-bob',
              name: 'Bob Racer',
              iracingName: 'Bob Racer',
              image: null,
            },
            manualDriver: null,
          },
        ],
      },
      race: {
        id: 'race-sebring-1',
        startTime: new Date('2026-06-03T15:00:00.000Z'),
        endTime: new Date('2026-06-04T03:00:00.000Z'),
        event: {
          id: 'evt-sebring',
          name: 'Sebring 12hr',
          track: 'Sebring International Raceway',
          trackConfig: 'International',
          durationMins: 720,
          sportingRuleset: 'IMSA',
          discordTeamThreads: null,
        },
      },
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.removeItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)
    resetDismissedPinnedEventsCacheForTests()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'))
    vi.stubEnv('DISCORD_GUILD_ID', 'guild-123')
    mockHeaders.mockResolvedValue(
      new Headers({
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/125.0.0.0',
      })
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('redirects unauthenticated or stale sessions to /login without querying Prisma', async () => {
    asAuthMock(auth).mockResolvedValue(null)
    await expect(HomePage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(prisma.registration.findMany).not.toHaveBeenCalled()

    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(makeSession({ user: { id: '', name: 'Stale' } }))
    await expect(HomePage()).rejects.toThrow('NEXT_REDIRECT:/login')
    expect(prisma.registration.findMany).not.toHaveBeenCalled()
  })

  it('renders populated Next Up hero, schedule with overlaps, open signups, two-step honors, and HoF standing', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)

    mockResolvedPayload<HomeRegistrationPayload[]>(prisma.registration.findMany, [
      makeSebringRegistration(),
      {
        id: 'reg-atlanta',
        raceId: 'race-atlanta-1',
        teamId: null,
        carClass: { name: 'GT3 Class', shortName: 'GT3' },
        team: null,
        raceTeam: null,
        race: {
          id: 'race-atlanta-1',
          startTime: new Date('2026-06-03T18:00:00.000Z'),
          endTime: new Date('2026-06-04T00:00:00.000Z'),
          event: {
            id: 'evt-atlanta',
            name: 'Atlanta 6hr',
            track: 'Road Atlanta',
            trackConfig: null,
            durationMins: 360,
            sportingRuleset: 'NONE',
            discordTeamThreads: null,
          },
        },
      },
    ])

    mockResolvedPayload<HomeEventPayload[]>(prisma.event.findMany, [
      {
        id: 'evt-sebring',
        name: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        startTime: new Date('2026-06-03T15:00:00.000Z'),
        endTime: new Date('2026-06-04T03:00:00.000Z'),
        durationMins: 720,
        sportingRuleset: 'IMSA',
        races: [
          {
            id: 'race-sebring-1',
            startTime: new Date('2026-06-03T15:00:00.000Z'),
            endTime: new Date('2026-06-04T03:00:00.000Z'),
            registrations: [
              { id: 'reg-sebring', userId: 'user-alice', manualDriverId: null },
              { id: 'reg-bob', userId: 'user-bob', manualDriverId: null },
            ],
          },
        ],
      },
      {
        id: 'evt-spa',
        name: 'Spa 24hr',
        track: 'Spa-Francorchamps',
        trackConfig: null,
        startTime: new Date('2026-06-20T12:00:00.000Z'),
        endTime: new Date('2026-06-21T12:00:00.000Z'),
        durationMins: 1440,
        sportingRuleset: 'NONE',
        races: [
          {
            id: 'race-spa-1',
            startTime: new Date('2026-06-20T12:00:00.000Z'),
            endTime: new Date('2026-06-21T12:00:00.000Z'),
            registrations: [{ id: 'reg-charlie', userId: 'user-charlie', manualDriverId: null }],
          },
        ],
      },
    ])

    // Step 1: lightweight scalar eligibility scan (includes a non-trophy finish that gets filtered out)
    mockResolvedPartialOnce(prisma.raceResult.findMany, [
      {
        id: 'rr-non-trophy',
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 12,
        incidents: 80,
        raceDurationMins: 360,
      },
      {
        id: 'rr-daytona',
        isFinished: true,
        isDisqualified: false,
        finishPositionInClass: 1,
        incidents: 20,
        raceDurationMins: 1440,
      },
    ])
    // Step 2: hydrate only the trophy-eligible IDs (no drivers.user join)
    mockResolvedPayloadOnce<HomeRaceResultPayload[]>(prisma.raceResult.findMany, [
      {
        id: 'rr-daytona',
        subsessionId: 88001,
        eventId: 'evt-daytona',
        eventName: 'Daytona 24hr',
        seriesName: 'IMSA Endurance',
        teamName: 'SRG Red',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GT3',
        startTime: new Date('2026-05-15T12:00:00.000Z'),
        raceDurationMins: 1440,
        finishPositionInClass: 1,
        carsInClass: 22,
        strengthOfField: 2800,
        incidents: 20,
        isFinished: true,
        isDisqualified: false,
        drivers: [{ userId: 'user-alice', custId: 1001 }],
      },
    ])

    mockResolvedPayload<HomeRaceResultDriverPayload[]>(prisma.raceResultDriver.findMany, [
      {
        userId: 'user-alice',
        raceResultId: 'rr-daytona',
        raceResult: {
          subsessionId: 88001,
          startTime: new Date('2026-05-15T12:00:00.000Z'),
        },
      },
      {
        userId: 'user-alice',
        raceResultId: 'rr-monza',
        raceResult: {
          subsessionId: 88002,
          startTime: new Date('2026-04-10T12:00:00.000Z'),
        },
      },
    ])

    const ui = await HomePage()
    render(ui)

    expect(screen.getByRole('heading', { level: 1, name: 'Pit Wall' })).toBeInTheDocument()

    // Confirm two-step honors hydration queried only eligible IDs and avoided User joins
    expect(prisma.raceResult.findMany).toHaveBeenCalledTimes(2)
    expect(vi.mocked(prisma.raceResult.findMany).mock.calls[1]?.[0]).toMatchObject({
      where: { id: { in: ['rr-daytona'] } },
    })

    // Next Up hero
    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(nextUpRegion).toHaveTextContent('Sebring 12hr')
    expect(nextUpRegion).toHaveTextContent('In 2d 3h')
    expect(nextUpRegion).toHaveTextContent('IMSA')
    expect(nextUpRegion).toHaveTextContent('GT3')
    expect(nextUpRegion).toHaveTextContent('SRG Red')
    expect(nextUpRegion).toHaveTextContent('Crew · 2 drivers')
    expect(nextUpRegion).toHaveTextContent('Alice Driver')
    expect(nextUpRegion).toHaveTextContent('Bob Racer')
    expect(within(nextUpRegion).getByRole('link', { name: /Event Details/i })).toHaveAttribute(
      'href',
      '/events?eventId=evt-sebring'
    )
    expect(within(nextUpRegion).getByRole('link', { name: /iRacePlan/i })).toHaveAttribute(
      'href',
      'https://iraceplan.com/plan/sebring-red'
    )
    expect(within(nextUpRegion).getByRole('link', { name: /Team Thread/i })).toHaveAttribute(
      'href',
      'discord://-/channels/guild-123/thread-999'
    )

    // Your Schedule card
    const scheduleRegion = screen.getByRole('region', { name: 'Your Schedule' })
    const scheduleItems = within(scheduleRegion).getAllByRole('listitem')
    expect(scheduleItems).toHaveLength(2)
    expect(scheduleItems[0]).toHaveTextContent('Sebring 12hr')
    expect(scheduleItems[0]).toHaveTextContent('Assigned team')
    expect(scheduleItems[0]).toHaveTextContent('Overlap')
    expect(scheduleItems[1]).toHaveTextContent('Atlanta 6hr')
    expect(scheduleItems[1]).toHaveTextContent('Open')
    expect(scheduleItems[1]).toHaveTextContent('Overlap')
    expect(within(scheduleRegion).getByRole('link', { name: /View all/i })).toHaveAttribute(
      'href',
      '/drivers/user-alice?tab=scheduled'
    )

    // Open Signups card
    const openRegion = screen.getByRole('region', { name: 'Open Signups' })
    const openItems = within(openRegion).getAllByRole('listitem')
    expect(openItems).toHaveLength(2)
    expect(openItems[0]).toHaveTextContent('2 drivers')
    expect(openItems[0]).toHaveTextContent('Signed up')
    expect(openItems[0]).toHaveTextContent('IMSA')
    expect(openItems[1]).not.toHaveTextContent('NONE')
    expect(openItems[1]).not.toHaveTextContent('Global / Default')

    // Latest Team Honors card
    expect(
      screen.getByText(/Your upcoming races, open community signups, and latest team honors\./i)
    ).toBeInTheDocument()
    const honorsRegion = screen.getByRole('region', { name: 'Latest Team Honors' })
    const trophyLink = within(honorsRegion).getByRole('link', { name: /Daytona 24hr/i })
    expect(trophyLink).toHaveAttribute('href', '/trophy-room?trophy=rr-daytona')
    expect(honorsRegion).toHaveTextContent('P1/22')
    expect(honorsRegion).toHaveTextContent('Gold Podium')
    expect(honorsRegion).toHaveTextContent('Gold Dentistry')
    expect(honorsRegion).toHaveTextContent('You raced')
    expect(honorsRegion).toHaveTextContent('#1 · 2 races')
    expect(within(honorsRegion).getByRole('link', { name: /Standings/i })).toHaveAttribute(
      'href',
      '/hall-of-fame'
    )
  })

  it('resolves mobile Team Thread link on the server to https://discord.com/channels/... via user-agent header', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)
    mockHeaders.mockResolvedValue(
      new Headers({
        'user-agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
      })
    )

    mockResolvedPayload<HomeRegistrationPayload[]>(prisma.registration.findMany, [
      makeSebringRegistration(),
    ])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(within(nextUpRegion).getByRole('link', { name: /Team Thread/i })).toHaveAttribute(
      'href',
      'https://discord.com/channels/guild-123/thread-999'
    )
  })

  it('renders unassigned Next Up Pit Box (Awaiting Team Placement / Open) when no team is assigned', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)

    mockResolvedPayload<HomeRegistrationPayload[]>(prisma.registration.findMany, [
      {
        ...makeSebringRegistration(),
        teamId: null,
        team: null,
        raceTeam: null,
      },
    ])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(nextUpRegion).toHaveTextContent('Awaiting Team Placement')
    expect(nextUpRegion).toHaveTextContent('Open')
    expect(within(nextUpRegion).queryByRole('link', { name: /Team Thread/i })).toBeNull()
    expect(within(nextUpRegion).queryByRole('link', { name: /iRacePlan/i })).toBeNull()
  })

  it('renders empty-schedule hero with community event preview, empty-state CTAs, and friendly unranked HoF copy when viewer has 0 signups', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)

    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    mockResolvedPayload<HomeEventPayload[]>(prisma.event.findMany, [
      {
        id: 'evt-watkins',
        name: 'Watkins Glen 6hr',
        track: 'Watkins Glen International',
        trackConfig: 'Boot',
        startTime: new Date('2026-06-14T13:00:00.000Z'),
        endTime: new Date('2026-06-14T19:00:00.000Z'),
        durationMins: 360,
        sportingRuleset: 'IMSA',
        races: [
          {
            id: 'race-wg-1',
            startTime: new Date('2026-06-14T13:00:00.000Z'),
            endTime: new Date('2026-06-14T19:00:00.000Z'),
            registrations: [{ id: 'r1', userId: 'user-bob', manualDriverId: null }],
          },
        ],
      },
    ])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    // When Step 1 returns 0 eligible honors, Step 2 hydration query is skipped
    expect(prisma.raceResult.findMany).toHaveBeenCalledTimes(1)

    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(nextUpRegion).toHaveTextContent('No upcoming races on your schedule')
    expect(nextUpRegion).toHaveTextContent(
      'Explore upcoming endurance and team races to reserve your timeslot and car class.'
    )
    expect(
      within(nextUpRegion).getByRole('link', { name: /Browse Upcoming Events/i })
    ).toHaveAttribute('href', '/events')
    expect(within(nextUpRegion).getByRole('link', { name: /Watkins Glen 6hr/i })).toHaveAttribute(
      'href',
      '/events?eventId=evt-watkins'
    )

    const scheduleRegion = screen.getByRole('region', { name: 'Your Schedule' })
    expect(
      within(scheduleRegion).getByRole('link', { name: /Explore open events/i })
    ).toHaveAttribute('href', '/events')
    expect(
      within(scheduleRegion).getByRole('link', { name: /View past registrations/i })
    ).toHaveAttribute('href', '/drivers/user-alice?tab=completed')

    const honorsRegion = screen.getByRole('region', { name: 'Latest Team Honors' })
    expect(honorsRegion).toHaveTextContent(
      'No verified team trophies yet — race with your team to earn podiums and Dentistry awards.'
    )
    expect(
      within(honorsRegion).getByRole('link', { name: /Visit the Trophy Room/i })
    ).toHaveAttribute('href', '/trophy-room')
    expect(honorsRegion).toHaveTextContent('0 team races · Join a team race to rank')
  })

  it('renders cleanly with inline CTAs when personal schedule, open community events, and honors are all empty', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)

    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(nextUpRegion).toHaveTextContent('No upcoming races on your schedule')
    expect(nextUpRegion).not.toHaveTextContent('Next Community Event')

    const scheduleRegion = screen.getByRole('region', { name: 'Your Schedule' })
    expect(scheduleRegion).toHaveTextContent(
      'No upcoming signups yet. Register on any event to track your schedule here.'
    )
    expect(
      within(scheduleRegion).getByRole('link', { name: /Explore open events/i })
    ).toHaveAttribute('href', '/events')
    expect(
      within(scheduleRegion).getByRole('link', { name: /View past registrations/i })
    ).toHaveAttribute('href', '/drivers/user-alice?tab=completed')

    const openRegion = screen.getByRole('region', { name: 'Open Signups' })
    expect(openRegion).toHaveTextContent(
      'No upcoming community events are posted yet — check back soon or browse past races.'
    )
    expect(within(openRegion).getByRole('link', { name: /Browse Events/i })).toHaveAttribute(
      'href',
      '/events'
    )

    const honorsRegion = screen.getByRole('region', { name: 'Latest Team Honors' })
    expect(honorsRegion).toHaveTextContent(
      'No verified team trophies yet — race with your team to earn podiums and Dentistry awards.'
    )
    expect(
      within(honorsRegion).getByRole('link', { name: /Visit the Trophy Room/i })
    ).toHaveAttribute('href', '/trophy-room')
    expect(honorsRegion).toHaveTextContent('0 team races · Join a team race to rank')
  })

  it('uses configured CLUB_NAME in the Pit Wall subtitle, honors card heading, and honors tooltip', async () => {
    vi.stubEnv('CLUB_NAME', 'Apex')
    asAuthMock(auth).mockResolvedValue(aliceSession)

    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    expect(
      screen.getByText(/Your upcoming races, open community signups, and latest Apex honors\./)
    ).toBeInTheDocument()
    const honorsRegion = screen.getByRole('region', { name: 'Latest Apex Honors' })
    expect(
      within(honorsRegion).getByRole('heading', { name: 'Latest Apex Honors' })
    ).toBeInTheDocument()

    const honorsTrigger = within(honorsRegion).getByRole('img', {
      name: 'About Latest Apex Honors',
    })
    expect(honorsTrigger).toHaveAttribute('tabindex', '0')
    const honorsTooltipId = honorsTrigger.getAttribute('aria-describedby')
    expect(honorsTooltipId).toBeTruthy()
    const honorsTooltip = document.getElementById(honorsTooltipId!)
    expect(honorsTooltip).toHaveAttribute('role', 'tooltip')
    expect(honorsTooltip).toHaveTextContent(
      'Most recent Apex podium finishes and Dentistry Awards from synced race results.'
    )
  })

  it('renders accessible info tooltip triggers with exact copy, click persistence, and Escape dismissal for all 3 Pit Wall cards', async () => {
    vi.stubEnv('CLUB_NAME', '')
    asAuthMock(auth).mockResolvedValue(aliceSession)

    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    const expectedCards = [
      {
        regionName: 'Your Schedule',
        triggerName: 'About Your Schedule',
        tooltipCopy:
          'Your next upcoming race registrations, team assignments, and any overlapping race warnings.',
      },
      {
        regionName: 'Open Signups',
        triggerName: 'About Open Signups',
        tooltipCopy:
          'Soonest upcoming community events accepting driver signups, with current driver counts.',
      },
      {
        regionName: 'Latest Team Honors',
        triggerName: 'About Latest Team Honors',
        tooltipCopy:
          'Most recent club podium finishes and Dentistry Awards from synced race results.',
      },
    ]

    for (const { regionName, triggerName, tooltipCopy } of expectedCards) {
      const region = screen.getByRole('region', { name: regionName })
      expect(within(region).getByRole('heading', { name: regionName })).toBeInTheDocument()

      const trigger = within(region).getByRole('img', { name: triggerName })
      expect(trigger).toHaveAttribute('tabindex', '0')

      const tooltipId = trigger.getAttribute('aria-describedby')
      expect(tooltipId).toBeTruthy()

      const tooltip = document.getElementById(tooltipId!)
      expect(tooltip).toHaveAttribute('role', 'tooltip')
      expect(tooltip).toHaveTextContent(tooltipCopy)

      // Pure info triggers must NOT trigger #483 action-button click-dismissal
      const wrapper = trigger.parentElement as HTMLElement
      fireEvent.click(trigger)
      expect(wrapper).not.toHaveAttribute('data-dismissed')

      // WCAG 1.4.13: Escape dismisses the tooltip, and blur resets dismissed state
      fireEvent.keyDown(trigger, { key: 'Escape' })
      expect(wrapper).toHaveAttribute('data-dismissed', 'true')
      fireEvent.blur(trigger)
      expect(wrapper).not.toHaveAttribute('data-dismissed')
    }
  })

  it('renders Pinned Events strip above Next Up in chronological order, supports dismissal, and omits strip when all dismissed', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)

    mockResolvedPayload<HomeRegistrationPayload[]>(prisma.registration.findMany, [
      makeSebringRegistration(),
    ])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const sebringPinned = {
      id: 'evt-sebring',
      name: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      startTime: new Date('2026-06-03T15:00:00.000Z'),
      endTime: new Date('2026-06-04T03:00:00.000Z'),
      pinnedAt: new Date('2026-05-30T10:00:00.000Z'),
      pinNote: 'Practice server open',
      sportingRuleset: 'IMSA',
      races: [
        {
          id: 'race-sebring-1',
          startTime: new Date('2026-06-03T15:00:00.000Z'),
          endTime: new Date('2026-06-04T03:00:00.000Z'),
          registrations: [
            { id: 'reg-1', userId: 'user-alice', manualDriverId: null },
            { id: 'reg-2', userId: 'user-bob', manualDriverId: null },
          ],
        },
      ],
    }
    const monzaPinned = {
      id: 'evt-monza',
      name: 'Monza 24hr Special',
      track: 'Autodromo Nazionale Monza',
      trackConfig: null,
      startTime: new Date('2026-06-20T12:00:00.000Z'),
      endTime: new Date('2026-06-21T12:00:00.000Z'),
      pinnedAt: new Date('2026-05-20T10:00:00.000Z'),
      pinNote: 'Need 2 more GT3 drivers',
      sportingRuleset: 'DTM',
      races: [
        {
          id: 'race-monza-1',
          startTime: new Date('2026-06-20T12:00:00.000Z'),
          endTime: new Date('2026-06-21T12:00:00.000Z'),
          registrations: [{ id: 'reg-3', userId: 'user-charlie', manualDriverId: null }],
        },
      ],
    }

    mockResolvedPayloadOnce<HomeEventPayload[]>(prisma.event.findMany, [sebringPinned, monzaPinned])
    mockResolvedPayloadOnce<HomeEventPayload[]>(prisma.event.findMany, [monzaPinned, sebringPinned])

    const ui = await HomePage()
    render(ui)

    const pinnedRegion = screen.getByRole('region', { name: 'Pinned Events' })
    const nextUpRegion = screen.getByRole('region', { name: 'Next Up' })
    expect(
      pinnedRegion.compareDocumentPosition(nextUpRegion) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    const items = within(pinnedRegion).getAllByRole('listitem')
    expect(items).toHaveLength(2)

    // Chronological order: Sebring first even though Monza had earlier pinnedAt
    expect(items[0]).toHaveTextContent('Sebring 12hr')
    expect(items[0]).toHaveTextContent('Practice server open')
    expect(items[0]).toHaveTextContent('2 drivers')
    expect(items[0]).toHaveTextContent('IMSA')
    expect(items[0]).toHaveTextContent('Signed up')
    expect(within(items[0]!).getByRole('link', { name: /Event Details/i })).toHaveAttribute(
      'href',
      '/events?eventId=evt-sebring'
    )

    expect(items[1]).toHaveTextContent('Monza 24hr Special')
    expect(items[1]).toHaveTextContent('Need 2 more GT3 drivers')
    expect(items[1]).toHaveTextContent('1 driver')
    expect(items[1]).toHaveTextContent('DTM')
    expect(items[1]).not.toHaveTextContent('Signed up')

    // Dismiss first pinned event -> switches to single banner for Monza
    fireEvent.click(within(items[0]!).getByRole('button', { name: /Dismiss Sebring 12hr/i }))
    expect(within(pinnedRegion).getAllByRole('listitem')).toHaveLength(1)
    expect(pinnedRegion).not.toHaveTextContent('Sebring 12hr')
    expect(pinnedRegion).toHaveTextContent('Monza 24hr Special')

    // Dismiss remaining pinned event -> omits Pinned Events section completely with no Show dismissed UI
    fireEvent.click(
      within(pinnedRegion).getByRole('button', { name: /Dismiss Monza 24hr Special/i })
    )
    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Show dismissed/i)).not.toBeInTheDocument()
  })

  it('omits Pinned Events strip when there are zero active pinned events', async () => {
    asAuthMock(auth).mockResolvedValue(aliceSession)
    vi.mocked(prisma.registration.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([])
    vi.mocked(prisma.raceResultDriver.findMany).mockResolvedValue([])

    const ui = await HomePage()
    render(ui)

    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()
  })
})
