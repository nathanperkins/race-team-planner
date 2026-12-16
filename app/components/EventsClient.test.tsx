import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useRouter, useSearchParams } from 'next/navigation'
import EventsClient from './EventsClient'
import { resetClassPillsMetricsCache } from './EventClassPills'
import { TimeZoneProvider } from '@/components/TimeZoneProvider'
import TimeZoneSelector from '@/components/TimeZoneSelector'
import type { Prisma } from '@/lib/generated/prisma/client'
import {
  PINNED_EVENTS_DISMISSED_STORAGE_KEY,
  resetDismissedPinnedEventsCacheForTests,
} from '@/lib/pinned-events'
import { LicenseLevel } from '@/lib/utils'

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(),
  useSearchParams: vi.fn(),
}))

beforeEach(() => {
  resetClassPillsMetricsCache()
  window.localStorage.removeItem(PINNED_EVENTS_DISMISSED_STORAGE_KEY)
  resetDismissedPinnedEventsCacheForTests()
  vi.mocked(useRouter).mockReturnValue({ push: vi.fn() } as any)
  vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams() as any)
})

vi.mock('./EventDetailModal', () => ({
  default: ({
    event,
    onClose,
    onEventMerged,
  }: {
    event?: { sportingRuleset?: string | null }
    onClose: () => void
    onEventMerged?: (result: {
      success: true
      targetEventId: string
      targetEventName: string
      movedRegistrations: number
      deduplicatedRegistrations: number
      deletedOrphanClasses: number
      discordRefreshed: boolean
      warning?: string
    }) => void
  }) => (
    <div data-testid="event-modal" data-sporting-ruleset={event?.sportingRuleset ?? ''}>
      <button onClick={onClose} type="button">
        Close Modal
      </button>
      <button
        onClick={() =>
          onEventMerged?.({
            success: true,
            targetEventId: 'synced-target-99',
            targetEventName: 'Synced Daytona 24',
            movedRegistrations: 1,
            deduplicatedRegistrations: 0,
            deletedOrphanClasses: 0,
            discordRefreshed: true,
          })
        }
        type="button"
      >
        Trigger Merge
      </button>
      <button
        onClick={() =>
          onEventMerged?.({
            success: true,
            targetEventId: 'synced-target-99',
            targetEventName: 'Synced Daytona 24',
            movedRegistrations: 1,
            deduplicatedRegistrations: 0,
            deletedOrphanClasses: 0,
            discordRefreshed: false,
            warning: 'Event merged, but Discord threads could not be refreshed automatically.',
          })
        }
        type="button"
      >
        Trigger Merge With Warning
      </button>
    </div>
  ),
}))

// ---------------------------------------------------------------------------
// Typed factories — cast is scoped here, not scattered across each test
// ---------------------------------------------------------------------------

type EventWithRaces = Prisma.EventGetPayload<{
  include: {
    carClasses: true
    races: {
      include: {
        raceTeams: {
          include: {
            team: true
            carClass: true
          }
        }
        registrations: {
          include: {
            user: { include: { racerStats: true } }
            carClass: true
            team: true
            manualDriver: true
          }
        }
      }
    }
  }
}>

function makeRegistration(fields: { userId?: string | null; id?: string } = {}) {
  return {
    id: fields.id ?? 'reg-1',
    userId: fields.userId ?? 'user-123',
    manualDriverId: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    raceId: 'race-1',
    carClassId: 'class-1',
    teamId: null,
    raceTeamId: null,
    carClass: {
      id: 'class-1',
      externalId: 1,
      name: 'IMSA23',
      shortName: 'IMSA23',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    manualDriver: null,
    team: null,
    user: {
      id: fields.userId ?? 'user-123',
      name: 'Test User',
      email: 'test@example.com',
      emailVerified: null,
      image: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      expectationsVersion: 1,
      role: 'USER' as const,
      iracingName: null,
      onboardedAnnounced: false,
      iracingCustomerId: null,
      racerStats: [],
    },
  }
}

function makeRace(
  fields: {
    id?: string
    startTime?: Date
    endTime?: Date
    registrations?: ReturnType<typeof makeRegistration>[]
  } = {}
) {
  return {
    id: fields.id ?? 'race-1',
    externalId: null,
    startTime: fields.startTime ?? new Date('2026-02-15T06:00:00Z'),
    endTime: fields.endTime ?? new Date('2026-02-15T08:00:00Z'),
    teamsAssigned: false,
    discordTeamsSnapshot: null,
    maxDriversPerTeam: null,
    teamAssignmentStrategy: 'BALANCED_IRATING' as const,
    eventId: 'event-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    raceTeams: [],
    registrations: fields.registrations ?? [],
  }
}

function makeEvent(
  fields: {
    id?: string
    name?: string
    licenseGroup?: number | null
    durationMins?: number | null
    races?: ReturnType<typeof makeRace>[]
    carClasses?: Array<{ id: string; name: string; shortName: string; alias?: string | null }>
    startTime?: Date
    endTime?: Date
    pinnedAt?: Date | null
    pinNote?: string | null
  } = {}
): EventWithRaces {
  return {
    id: fields.id ?? 'event-1',
    name: fields.name ?? 'IMSA Endurance Series',
    startTime: fields.startTime ?? new Date('2026-02-15T06:00:00Z'),
    endTime: fields.endTime ?? new Date('2026-02-15T08:00:00Z'),
    pinnedAt: fields.pinnedAt ?? null,
    pinNote: fields.pinNote ?? null,
    licenseGroup: 'licenseGroup' in fields ? fields.licenseGroup : 3,
    durationMins: 'durationMins' in fields ? fields.durationMins : 120,
    track: 'Daytona',
    trackConfig: 'Road',
    externalId: null,
    tempValue: null,
    tempUnits: null,
    relHumidity: null,
    skies: null,
    precipChance: null,
    description: null,
    discordTeamsThreadId: null,
    discordTeamThreads: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    carClasses: fields.carClasses
      ? fields.carClasses.map((cc, idx) => ({
          ...cc,
          alias: cc.alias ?? null,
          externalId: idx + 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        }))
      : [
          {
            id: 'class-1',
            externalId: 1,
            name: 'IMSA23',
            shortName: 'IMSA23',
            alias: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
    races: (fields.races ?? [makeRace()]) as unknown as EventWithRaces['races'],
  } as EventWithRaces
}

function makeWeek(
  fields: {
    events?: EventWithRaces[]
    weekNumber?: number
    weekStart?: Date
    weekEnd?: Date
    seasonYear?: number
    seasonQuarter?: number
  } = {}
) {
  const events = fields.events ?? [makeEvent()]
  return {
    weekStart: fields.weekStart ?? new Date('2026-02-09T00:00:00Z'),
    weekEnd: fields.weekEnd ?? new Date('2026-02-16T00:00:00Z'),
    weekNumber: fields.weekNumber ?? 5,
    seasonYear: fields.seasonYear ?? 2026,
    seasonQuarter: fields.seasonQuarter ?? 1,
    official: true,
    meta: { events: events.length, tracks: ['Daytona'], classes: ['IMSA23'] },
    events,
  }
}

// ---------------------------------------------------------------------------
// Registered badge
// ---------------------------------------------------------------------------

describe('EventsClient registered badge', () => {
  it('shows "Registered" badge for events the user is registered for', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            id: 'event-registered',
            name: 'IMSA Endurance Series',
            races: [makeRace({ registrations: [makeRegistration({ userId: 'user-123' })] })],
          }),
          makeEvent({
            id: 'event-not-registered',
            name: 'GT3 Challenge Series',
            races: [makeRace({ id: 'race-2' })],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-123"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getByRole('button', { name: /IMSA Endurance Series/i })).toHaveTextContent(
      'Registered'
    )
    expect(screen.getByRole('button', { name: /GT3 Challenge Series/i })).not.toHaveTextContent(
      'Registered'
    )
  })

  it('does not show "Registered" badge when user has no registrations', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [makeRace({ registrations: [makeRegistration({ userId: 'other-user' })] })],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-123"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getAllByRole('button')[0]).not.toHaveTextContent('Registered')
  })

  it('shows "Registered" badge when user is registered for at least one race in multi-race event', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({ id: 'race-1', registrations: [makeRegistration({ userId: 'user-123' })] }),
              makeRace({
                id: 'race-2',
                registrations: [makeRegistration({ id: 'reg-2', userId: 'other-user' })],
              }),
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-123"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getAllByRole('button')[0]).toHaveTextContent('Registered')
  })
})

// ---------------------------------------------------------------------------
// Optimistic modal
// ---------------------------------------------------------------------------

describe('EventsClient optimistic modal', () => {
  const weeks = [makeWeek()]

  it('opens the modal immediately when an event card is clicked, before RSC responds', () => {
    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={null}
        teams={[]}
      />
    )

    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /IMSA Endurance Series/i }))
    expect(screen.getByTestId('event-modal')).toBeInTheDocument()
  })

  it('clears optimistic event when selectedEvent transitions from truthy to null (browser back)', () => {
    const event = makeEvent()
    const { rerender } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={event}
        teams={[]}
      />
    )

    expect(screen.getByTestId('event-modal')).toBeInTheDocument()

    rerender(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={null}
        teams={[]}
      />
    )

    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Scroll lock
// ---------------------------------------------------------------------------

describe('EventsClient scroll lock', () => {
  const weeks = [makeWeek()]

  it('locks page scrolling while the event modal is open', async () => {
    document.body.style.overflow = ''
    document.documentElement.style.overflow = ''

    const { rerender } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={weeks[0].events[0]}
        teams={[]}
      />
    )

    expect(screen.queryByTestId('event-modal')).toBeInTheDocument()
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.documentElement.style.overflow).toBe('hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Close Modal' }))
    rerender(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={null}
        teams={[]}
      />
    )
    await waitFor(() => {
      expect(document.body.style.overflow).toBe('')
      expect(document.documentElement.style.overflow).toBe('')
    })
  })

  it('should not render details modal with no selected event', () => {
    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={null}
        teams={[]}
      />
    )

    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })
})

// ---------------------------------------------------------------------------
// LIVE badge
// ---------------------------------------------------------------------------

describe('EventsClient LIVE badge', () => {
  it('shows LIVE badge when a race is currently in progress', () => {
    const now = new Date()
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                startTime: new Date(now.getTime() - 60_000),
                endTime: new Date(now.getTime() + 60_000),
              }),
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getAllByText('LIVE').length).toBeGreaterThan(0)
  })

  it('does not show LIVE badge when no race is currently in progress', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                startTime: new Date('2026-01-01T06:00:00Z'),
                endTime: new Date('2026-01-01T08:00:00Z'),
              }),
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
  })

  it('shows muted LIVE badge and muted live race pill when live timeslot has no community racers', () => {
    const now = new Date()
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                id: 'live-empty',
                startTime: new Date(now.getTime() - 60_000),
                endTime: new Date(now.getTime() + 60_000),
                registrations: [],
              }),
              // Non-live future timeslot WITH racers should not un-mute the live badge
              makeRace({
                id: 'future-populated',
                startTime: new Date(now.getTime() + 3_600_000),
                endTime: new Date(now.getTime() + 7_200_000),
                registrations: [makeRegistration()],
              }),
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    const liveBadges = screen.getAllByText('LIVE')
    expect(liveBadges.length).toBeGreaterThan(0)
    expect(liveBadges[0]!.className).toContain('liveBadgeMuted')
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some(
          (t) =>
            t.textContent === 'Live now — no community racers registered in the active timeslot'
        )
    ).toBe(true)
    expect(container.querySelector('[class*="racePillLiveMuted"]')).toBeInTheDocument()
  })

  it('shows active (non-muted) LIVE badge when a community racer is in the active live timeslot', () => {
    const now = new Date()
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                id: 'live-populated',
                startTime: new Date(now.getTime() - 60_000),
                endTime: new Date(now.getTime() + 60_000),
                registrations: [makeRegistration()],
              }),
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    const liveBadges = screen.getAllByText('LIVE')
    expect(liveBadges.length).toBeGreaterThan(0)
    expect(liveBadges[0]!.className).not.toContain('liveBadgeMuted')
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some((t) => t.textContent === 'Community racers are currently racing in this event')
    ).toBe(true)
    expect(container.querySelector('[class*="racePillLive"]')).toBeInTheDocument()
    expect(container.querySelector('[class*="racePillLiveMuted"]')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Race pill completed state
// ---------------------------------------------------------------------------

describe('EventsClient race pill completed state', () => {
  it('applies completed style to race pills whose end time is in the past', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                startTime: new Date('2026-01-01T06:00:00Z'),
                endTime: new Date('2026-01-01T07:00:00Z'),
              }),
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="racePillCompleted"]')).toBeInTheDocument()
  })

  it('applies live style to race pills when race has started but not ended', () => {
    const now = new Date()
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                startTime: new Date(now.getTime() - 60_000),
                endTime: new Date(now.getTime() + 60_000),
              }),
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="racePillLive"]')).toBeInTheDocument()
    expect(container.querySelector('[class*="racePillCompleted"]')).not.toBeInTheDocument()
  })

  it('does not apply completed style to future race pills', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            races: [
              makeRace({
                startTime: new Date('2099-01-01T06:00:00Z'),
                endTime: new Date('2099-01-01T08:00:00Z'),
              }),
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="racePillCompleted"]')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// License eligibility (ShieldCheck vs ShieldX)
// ---------------------------------------------------------------------------

describe('EventsClient license eligibility', () => {
  it('does not mark row ineligible when user meets the license requirement', () => {
    const weeks = [makeWeek({ events: [makeEvent({ licenseGroup: LicenseLevel.C })] })]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={LicenseLevel.C}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="eventRowIneligible"]')).not.toBeInTheDocument()
  })

  it('marks row ineligible when user does not meet the license requirement', () => {
    const weeks = [makeWeek({ events: [makeEvent({ licenseGroup: LicenseLevel.A })] })]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={LicenseLevel.D}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="eventRowIneligible"]')).toBeInTheDocument()
  })

  it('displays an Open to All badge with open-enrollment tooltip when event has no license requirement', () => {
    const weeks = [makeWeek({ events: [makeEvent({ licenseGroup: null })] })]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(container.querySelector('[class*="eventRowIneligible"]')).not.toBeInTheDocument()
    const badges = screen.getAllByText('Open to All')
    expect(badges.length).toBeGreaterThan(0)
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some((t) => t.textContent === 'No license requirement — open to all drivers')
    ).toBe(true)
    expect(screen.queryByText('N/A')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// handleCloseModal — removes eventId from URL, preserves other params
// ---------------------------------------------------------------------------

describe('EventsClient handleCloseModal URL cleanup', () => {
  it('removes eventId param and preserves other filters when modal is closed', () => {
    const push = vi.fn()
    vi.mocked(useRouter).mockReturnValue({ push } as any)
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('eventId=event-1&from=2026-01-01&name=test') as any
    )

    const weeks = [makeWeek()]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={weeks[0].events[0]}
        teams={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close Modal' }))

    expect(push).toHaveBeenCalled()
    const url: string = push.mock.calls[0][0]
    expect(url).not.toContain('eventId')
    expect(url).toContain('from=2026-01-01')
    expect(url).toContain('name=test')
  })
})

describe('EventsClient timezone formatting', () => {
  it('formats race pills in the selected timezone while keeping official week range in UTC', () => {
    // 2026-02-15T06:00:00Z is Feb 14, 10:00 PM PST in America/Los_Angeles, and Feb 15, 6:00 AM UTC
    const weeks = [makeWeek()]

    render(
      <TimeZoneProvider initialTimeZone="America/Los_Angeles">
        <TimeZoneSelector />
        <EventsClient
          weeks={weeks}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={null}
          teams={[]}
        />
      </TimeZoneProvider>
    )

    // Official week range stays anchored to canonical UTC dates (Feb 9 – Feb 16, 2026)
    expect(screen.getByText(/Feb 9\s*–\s*Feb 16, 2026/)).toBeInTheDocument()
    expect(screen.getByText(/2\/14\s*•\s*10:00 PM PST/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/display time zone/i), {
      target: { value: 'UTC' },
    })

    expect(screen.getByText(/2\/15\s*•\s*6:00 AM UTC/)).toBeInTheDocument()
  })
})

describe('EventsClient merge navigation', () => {
  it('replaces eventId query param with targetEventId and refreshes router when an event is merged', () => {
    const push = vi.fn()
    const replace = vi.fn()
    const refresh = vi.fn()
    vi.mocked(useRouter).mockReturnValue({ push, replace, refresh } as any)
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('eventId=manual-1&name=daytona') as any
    )

    const weeks = [makeWeek()]
    render(
      <EventsClient
        weeks={weeks}
        isAdmin={true}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={weeks[0].events[0]}
        teams={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Merge' }))

    expect(replace).toHaveBeenCalledWith('?eventId=synced-target-99&name=daytona', {
      scroll: false,
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a dismissible warning toast when a merge returns a non-blocking Discord refresh warning', () => {
    const push = vi.fn()
    const replace = vi.fn()
    const refresh = vi.fn()
    vi.mocked(useRouter).mockReturnValue({ push, replace, refresh } as any)
    vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('eventId=manual-1') as any)

    const weeks = [makeWeek()]
    render(
      <EventsClient
        weeks={weeks}
        isAdmin={true}
        userId="user-1"
        userLicenseLevel={null}
        selectedEvent={weeks[0].events[0]}
        teams={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Merge With Warning' }))

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(
      'Event merged, but Discord threads could not be refreshed automatically.'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss warning' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('EventsClient car class truncation tooltip (issue #222)', () => {
  it('shows a +N indicator and tooltip listing all car classes when an event has more than 3 classes', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            carClasses: [
              { id: 'c1', name: 'GT3 Class', shortName: 'GT3' },
              { id: 'c2', name: 'LMP2 Class', shortName: 'LMP2' },
              { id: 'c3', name: 'GTP Class', shortName: 'GTP' },
              { id: 'c4', name: 'GTE Class', shortName: 'GTE' },
              { id: 'c5', name: 'LMP3 Class', shortName: 'LMP3' },
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.getByText('LMP2')).toBeInTheDocument()
    expect(screen.getByText('GTP')).toBeInTheDocument()
    expect(screen.getByText('+2')).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some((t) => t.textContent === 'GT3, LMP2, GTP, GTE, LMP3')
    ).toBe(true)
  })

  it('does not show a +N indicator or car class tooltip when an event has 3 or fewer classes', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            carClasses: [
              { id: 'c1', name: 'GT3 Class', shortName: 'GT3' },
              { id: 'c2', name: 'LMP2 Class', shortName: 'LMP2' },
              { id: 'c3', name: 'GTP Class', shortName: 'GTP' },
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getByText('GT3')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
    expect(
      screen
        .getAllByRole('tooltip', { hidden: true })
        .some((t) => t.textContent === 'GT3, LMP2, GTP')
    ).toBe(false)
  })

  it('places racePills and subRow at full card width outside eventLeft below eventHeader (issue #501)', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            carClasses: [
              { id: 'c1', name: 'GTP Class', shortName: 'GTP' },
              { id: 'c2', name: 'LMP2 Class', shortName: 'LMP2' },
              { id: 'c3', name: 'GT3 Class', shortName: 'GT3' },
            ],
          }),
        ],
      }),
    ]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    const eventRow = container.querySelector('[class*="eventRow"]')!
    const eventHeader = eventRow.querySelector('[class*="eventHeader"]')!
    const eventLeft = eventHeader.querySelector('[class*="eventLeft"]')!
    const racePills = eventRow.querySelector('[class*="racePills"]')!
    const subRow = eventRow.querySelector('[class*="subRow"]')!

    expect(eventHeader).toBeInTheDocument()
    expect(eventLeft).toBeInTheDocument()
    expect(eventLeft.contains(racePills)).toBe(false)
    expect(eventLeft.contains(subRow)).toBe(false)
    expect(racePills.parentElement).toBe(eventRow)
    expect(subRow.parentElement).toBe(eventRow)
  })

  it('dynamically collapses 3-class event into +N with tooltip when narrow instead of truncating GTP (issue #501)', () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const makeRect = (width: number) =>
          ({
            width,
            height: 20,
            top: 0,
            left: 0,
            bottom: 20,
            right: width,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect

        if (this.dataset.testid === 'event-class-pills-slot') return makeRect(170)
        if (this.dataset.measurePill === 'true') {
          const widths: Record<string, number> = {
            GTP: 28,
            'Dallara P217': 90,
            'GT3 Class': 70,
          }
          return makeRect(widths[this.textContent ?? ''] ?? 40)
        }
        if (this.dataset.measureSep === 'true') return makeRect(8)
        if (this.dataset.measureMore === 'single') return makeRect(30)
        return makeRect(0)
      })

    try {
      const weeks = [
        makeWeek({
          events: [
            makeEvent({
              carClasses: [
                { id: 'c1', name: 'GTP', shortName: 'GTP' },
                { id: 'c2', name: 'Dallara P217', shortName: 'Dallara P217' },
                { id: 'c3', name: 'GT3 Class', shortName: 'GT3 Class' },
              ],
            }),
          ],
        }),
      ]

      const { container } = render(
        <EventsClient
          weeks={weeks}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={null}
          teams={[]}
        />
      )

      expect(screen.getByText('GTP')).toBeInTheDocument()
      expect(screen.getByText('Dallara P217')).toBeInTheDocument()
      expect(screen.queryByText('GT3 Class')).not.toBeInTheDocument()
      expect(screen.getByText('+1')).toBeInTheDocument()
      expect(container.querySelector('[class*="classPillTruncate"]')).not.toBeInTheDocument()
      expect(
        screen
          .getAllByRole('tooltip', { hidden: true })
          .some((t) => t.textContent === 'GTP, Dallara P217, GT3 Class')
      ).toBe(true)
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('deduplicates combined aliased classes on event cards and shows original full class names in hover tooltip', () => {
    const weeks = [
      makeWeek({
        events: [
          makeEvent({
            carClasses: [
              { id: 'c1', name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
              { id: 'c2', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
              { id: 'c3', name: 'Dallara P217', shortName: 'P217', alias: 'LMP2' },
            ],
          }),
        ],
      }),
    ]

    render(
      <EventsClient
        weeks={weeks}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getAllByText('GT3')).toHaveLength(1)
    expect(screen.getByText('LMP2')).toBeInTheDocument()
    const tooltips = screen.getAllByRole('tooltip', { hidden: true }).map((t) => t.textContent)
    expect(tooltips).toContain('IMSA23 — GT3 2025')
    expect(tooltips).toContain('Dallara P217')
  })
})

describe('EventsClient sorting (issue #19)', () => {
  const buildMultiWeekFixture = () => [
    makeWeek({
      weekNumber: 5,
      weekStart: new Date('2026-02-09T00:00:00Z'),
      weekEnd: new Date('2026-02-16T00:00:00Z'),
      events: [
        makeEvent({
          id: 'ev-early',
          name: 'GT Endurance Series - 2026 Season 1 - Week 5',
          startTime: new Date('2026-02-14T12:00:00Z'),
          durationMins: 180,
          races: [makeRace({ id: 'r-1', registrations: [makeRegistration({ id: 'reg-1' })] })],
        }),
        makeEvent({
          id: 'ev-nodur',
          name: 'Club Charity Open - 2026 Season 1 - Week 5',
          startTime: new Date('2026-02-15T18:00:00Z'),
          durationMins: null,
          races: [makeRace({ id: 'r-2', registrations: [] })],
        }),
      ],
    }),
    makeWeek({
      weekNumber: 6,
      weekStart: new Date('2026-02-16T00:00:00Z'),
      weekEnd: new Date('2026-02-23T00:00:00Z'),
      events: [
        makeEvent({
          id: 'ev-popular',
          name: 'Daytona 24 Hours - 2026 Season 1 - Week 6',
          startTime: new Date('2026-02-21T14:00:00Z'),
          durationMins: 1440,
          races: [
            makeRace({
              id: 'r-3',
              registrations: [
                makeRegistration({ id: 'reg-3a', userId: 'u-1' }),
                makeRegistration({ id: 'reg-3b', userId: 'u-2' }),
                makeRegistration({ id: 'reg-3c', userId: 'u-3' }),
              ],
            }),
          ],
        }),
      ],
    }),
  ]

  it('renders week-grouped tiles in chronological order for default sort="date"', () => {
    render(
      <EventsClient
        weeks={[...buildMultiWeekFixture()].reverse()}
        sort="date"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('GT Endurance Series'),
      expect.stringContaining('Club Charity Open'),
      expect.stringContaining('Daytona 24 Hours'),
    ])
    expect(screen.getByText('2026 - Season 1 - Week 5')).toBeInTheDocument()
    expect(screen.getByText('2026 - Season 1 - Week 6')).toBeInTheDocument()
  })

  it('renders a flat cross-week sorted panel with week context badges for sort="registrations"', () => {
    render(
      <EventsClient
        weeks={buildMultiWeekFixture()}
        sort="registrations"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(
      screen.getByRole('region', { name: 'Events sorted by Most Registrations' })
    ).toBeInTheDocument()
    expect(screen.getByText('Sorted by Most Registrations')).toBeInTheDocument()
    expect(screen.getByText('3 events')).toBeInTheDocument()

    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('Daytona 24 Hours'),
      expect.stringContaining('GT Endurance Series'),
      expect.stringContaining('Club Charity Open'),
    ])
    expect(buttons[0]).toHaveTextContent('2026 S1 · W6')
    expect(buttons[1]).toHaveTextContent('2026 S1 · W5')
  })

  it('sorts across weeks for name (A–Z) and durationDesc (Longest, null durations last)', () => {
    const weeks = buildMultiWeekFixture()

    const { rerender } = render(
      <EventsClient
        weeks={weeks}
        sort="name"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Club Charity Open'),
      expect.stringContaining('Daytona 24 Hours'),
      expect.stringContaining('GT Endurance Series'),
    ])

    rerender(
      <EventsClient
        weeks={weeks}
        sort="durationDesc"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Daytona 24 Hours'),
      expect.stringContaining('GT Endurance Series'),
      expect.stringContaining('Club Charity Open'),
    ])
  })

  it('preserves active sort param when opening and closing the event detail modal', () => {
    const push = vi.fn()
    vi.mocked(useRouter).mockReturnValue({ push } as any)
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('sort=registrations&carClass=cc-1') as any
    )

    const weeks = buildMultiWeekFixture()
    render(
      <EventsClient
        weeks={weeks}
        sort="registrations"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Daytona 24 Hours/i }))
    expect(push).toHaveBeenCalledWith('?sort=registrations&carClass=cc-1&eventId=ev-popular', {
      scroll: false,
    })

    // Simulate URL now containing eventId when closing the modal
    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams('sort=registrations&carClass=cc-1&eventId=ev-popular') as any
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close Modal' }))
    expect(push).toHaveBeenLastCalledWith('?sort=registrations&carClass=cc-1', { scroll: false })
  })

  it('renders an empty state when no events match the current filters', () => {
    render(
      <EventsClient
        weeks={[]}
        sort="registrations"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.getByText('No upcoming events found')).toBeInTheDocument()
  })

  it('does not render sporting ruleset badges on event cards while still passing sportingRuleset into EventDetailModal', () => {
    const weeks = buildMultiWeekFixture()
    weeks[0].events[0].sportingRuleset = 'NEC'
    weeks[0].events[1].sportingRuleset = 'IMSA'
    weeks[1].events[0].sportingRuleset = 'NONE'

    render(
      <EventsClient
        weeks={weeks}
        sort="date"
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={null}
        teams={[]}
      />
    )

    expect(screen.queryByText(/Ruleset:/i)).not.toBeInTheDocument()
    expect(screen.queryByText('NEC')).not.toBeInTheDocument()
    expect(screen.queryByText('IMSA')).not.toBeInTheDocument()
    expect(screen.queryByText(/Global \/ Default/i)).not.toBeInTheDocument()

    // Clicking the event card opens EventDetailModal with the event's sportingRuleset intact
    fireEvent.click(screen.getByRole('button', { name: /GT Endurance Series/i }))
    const modal = screen.getByTestId('event-modal')
    expect(modal).toBeInTheDocument()
    expect(modal).toHaveAttribute('data-sporting-ruleset', 'NEC')
  })
})

describe('EventsClient Pinned Events', () => {
  it('renders filter-independent Pinned Events section above weekly cards, displays weekly Pinned badge, uses non-nested buttons, and dismisses cleanly', () => {
    const futureStart = new Date('2099-03-10T14:00:00Z')
    const futureEnd = new Date('2099-03-10T20:00:00Z')
    const pinnedEvent = makeEvent({
      id: 'evt-pinned-1',
      name: 'Special Daytona 24h',
      startTime: futureStart,
      endTime: futureEnd,
      pinnedAt: new Date('2026-12-01T12:00:00Z'),
      pinNote: 'Need 2 more GT3 drivers',
      races: [
        makeRace({
          id: 'race-pinned-1',
          startTime: futureStart,
          endTime: futureEnd,
          registrations: [makeRegistration({ userId: 'user-123' })],
        }),
      ],
    })
    const regularEvent = makeEvent({
      id: 'evt-regular-1',
      name: 'Regular Weekly Sprint',
      startTime: new Date('2099-03-11T14:00:00Z'),
      endTime: new Date('2099-03-11T16:00:00Z'),
      races: [
        makeRace({
          id: 'race-regular-1',
          startTime: new Date('2099-03-11T14:00:00Z'),
          endTime: new Date('2099-03-11T16:00:00Z'),
        }),
      ],
    })

    const weeks = [makeWeek({ events: [pinnedEvent, regularEvent] })]

    const { container } = render(
      <EventsClient
        weeks={weeks}
        pinnedEvents={[pinnedEvent]}
        isAdmin={false}
        userId="user-123"
        userLicenseLevel={LicenseLevel.A}
        teams={[]}
      />
    )

    // Pinned Events section exists and sits above the weekly grid
    const pinnedSection = screen.getByRole('region', { name: 'Pinned Events' })
    const weekGrid = container.querySelector('[class*="weekGrid"]') as HTMLElement
    expect(pinnedSection).toBeInTheDocument()
    expect(weekGrid).toBeInTheDocument()
    expect(
      pinnedSection.compareDocumentPosition(weekGrid) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // Pinned card shows note, Registered badge, and has valid non-nested button semantics
    expect(pinnedSection).toHaveTextContent('Special Daytona 24h')
    expect(pinnedSection).toHaveTextContent('Need 2 more GT3 drivers')
    expect(pinnedSection).toHaveTextContent('Registered')
    expect(pinnedSection.querySelector('button button')).toBeNull()

    // Weekly schedule card displays the subtle Pinned badge for active pinned event only
    const weeklyPinnedRow = within(weekGrid).getByRole('button', { name: /Special Daytona 24h/i })
    const weeklyRegularRow = within(weekGrid).getByRole('button', {
      name: /Regular Weekly Sprint/i,
    })
    expect(weeklyPinnedRow).toHaveTextContent('Pinned')
    expect(weeklyRegularRow).not.toHaveTextContent('Pinned')

    // Clicking Dismiss hides the Pinned Events section WITHOUT opening Event Details and keeps the event in its weekly card
    fireEvent.click(
      within(pinnedSection).getByRole('button', { name: /Dismiss Special Daytona 24h/i })
    )
    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Pinned Events' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Show dismissed/i)).not.toBeInTheDocument()
    expect(within(weekGrid).getByRole('button', { name: /Special Daytona 24h/i })).toBeVisible()
  })

  it('keeps Pinned Events section visible even when filtered weekly results are empty', () => {
    const pinnedEvent = makeEvent({
      id: 'evt-pinned-only',
      name: 'Spa 24h Special',
      startTime: new Date('2099-07-10T12:00:00Z'),
      endTime: new Date('2099-07-11T12:00:00Z'),
      pinnedAt: new Date('2026-12-01T12:00:00Z'),
      pinNote: 'Team signups close Friday',
      races: [
        makeRace({
          id: 'race-spa-1',
          startTime: new Date('2099-07-10T12:00:00Z'),
          endTime: new Date('2099-07-11T12:00:00Z'),
        }),
      ],
    })

    render(
      <EventsClient
        weeks={[]}
        pinnedEvents={[pinnedEvent]}
        isAdmin={false}
        userId="user-1"
        userLicenseLevel={LicenseLevel.A}
        teams={[]}
      />
    )

    const pinnedSection = screen.getByRole('region', { name: 'Pinned Events' })
    expect(pinnedSection).toBeInTheDocument()
    expect(pinnedSection).toHaveTextContent('Spa 24h Special')
    expect(pinnedSection).toHaveTextContent('Team signups close Friday')
    expect(screen.getByText('No upcoming events found')).toBeInTheDocument()

    // Clicking the pinned event card opens Event Details
    fireEvent.click(within(pinnedSection).getByRole('button', { name: /^Spa 24h Special/i }))
    expect(screen.getByTestId('event-modal')).toBeInTheDocument()
  })

  describe('EventsClient horizon controls', () => {
    it('renders Show next 30 days (+N) and Show all (+M) controls below results and preserves active query params on click', () => {
      const push = vi.fn()
      vi.mocked(useRouter).mockReturnValue({ push } as any)
      vi.mocked(useSearchParams).mockReturnValue(
        new URLSearchParams('carClass=cc-1&name=endurance') as any
      )

      const sampleEvent = makeEvent({
        id: 'evt-horizon-1',
        name: 'Week 1 Sprint',
        startTime: new Date('2099-07-02T12:00:00Z'),
        endTime: new Date('2099-07-02T14:00:00Z'),
        races: [
          makeRace({
            id: 'race-h1',
            startTime: new Date('2099-07-02T12:00:00Z'),
            endTime: new Date('2099-07-02T14:00:00Z'),
          }),
        ],
      })

      render(
        <EventsClient
          weeks={[
            {
              weekStart: new Date('2099-07-01T00:00:00Z'),
              weekEnd: new Date('2099-07-07T23:59:59Z'),
              weekNumber: 1,
              seasonYear: 2099,
              seasonQuarter: 3,
              events: [sampleEvent],
              meta: { events: 1, tracks: ['Spa'], classes: ['GT3'] },
            },
          ]}
          horizon={{
            mode: 'days',
            days: 30,
            nextDays: 60,
            nextChunkCount: 2,
            hiddenEventCount: 5,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )

      const region = screen.getByRole('region', { name: 'Event schedule range' })
      expect(region).toHaveTextContent(
        'Showing events for the next 30 days — 5 more scheduled later'
      )

      fireEvent.click(within(region).getByRole('button', { name: /Show next 30 days \(\+2\)/i }))
      expect(push).toHaveBeenCalledWith('?carClass=cc-1&name=endurance&days=60', { scroll: false })

      fireEvent.click(within(region).getByRole('button', { name: /Show all \(\+5\)/i }))
      expect(push).toHaveBeenCalledWith('?carClass=cc-1&name=endurance&days=all', { scroll: false })
    })

    it('omits Show next 30 days when remaining events equal nextChunkCount, shows Reset to 30 days when expanded, and offers inline empty-state expansion', () => {
      const push = vi.fn()
      vi.mocked(useRouter).mockReturnValue({ push } as any)
      vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('days=all&name=monza') as any)

      const sampleEvent = makeEvent({
        id: 'evt-horizon-expanded',
        name: 'Late Season Monza',
        startTime: new Date('2099-08-02T12:00:00Z'),
        endTime: new Date('2099-08-03T12:00:00Z'),
        races: [
          makeRace({
            id: 'race-h2',
            startTime: new Date('2099-08-02T12:00:00Z'),
            endTime: new Date('2099-08-03T12:00:00Z'),
          }),
        ],
      })

      const { rerender } = render(
        <EventsClient
          weeks={[
            {
              weekStart: new Date('2099-08-01T00:00:00Z'),
              weekEnd: new Date('2099-08-07T23:59:59Z'),
              weekNumber: 5,
              seasonYear: 2099,
              seasonQuarter: 3,
              events: [sampleEvent],
              meta: { events: 1, tracks: ['Monza'], classes: ['GT3'] },
            },
          ]}
          horizon={{
            mode: 'all',
            days: null,
            nextDays: null,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: true,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )

      expect(screen.getByText('Showing all upcoming scheduled events')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Reset to 30 days/i }))
      expect(push).toHaveBeenCalledWith('?name=monza', { scroll: false })

      // Re-render in 0-match filtered state where 1 match lives beyond the 30-day window
      vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('name=monza') as any)
      rerender(
        <EventsClient
          weeks={[]}
          horizon={{
            mode: 'days',
            days: 30,
            nextDays: 60,
            nextChunkCount: 1,
            hiddenEventCount: 1,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )

      expect(screen.getByText('No matching events in the next 30 days')).toBeInTheDocument()
      expect(screen.getByText('1 matching event is scheduled further ahead.')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Show next 30 days/i })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Show all \(\+1\)/i }))
      expect(push).toHaveBeenCalledWith('?name=monza&days=all', { scroll: false })
    })

    it('hides the horizon region when hiddenEventCount is zero without expansion and under custom explicit dates', () => {
      const sampleEvent = makeEvent({
        id: 'evt-no-hidden',
        name: 'Default Sprint',
        startTime: new Date('2099-07-02T12:00:00Z'),
        endTime: new Date('2099-07-02T14:00:00Z'),
        races: [
          makeRace({
            id: 'race-nh-1',
            startTime: new Date('2099-07-02T12:00:00Z'),
            endTime: new Date('2099-07-02T14:00:00Z'),
          }),
        ],
      })
      const week = {
        weekStart: new Date('2099-07-01T00:00:00Z'),
        weekEnd: new Date('2099-07-07T23:59:59Z'),
        weekNumber: 1,
        seasonYear: 2099,
        seasonQuarter: 3,
        events: [sampleEvent],
        meta: { events: 1, tracks: ['Spa'], classes: ['GT3'] },
      }

      const { rerender } = render(
        <EventsClient
          weeks={[week]}
          horizon={{
            mode: 'days',
            days: 30,
            nextDays: 60,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.queryByRole('region', { name: 'Event schedule range' })).not.toBeInTheDocument()

      rerender(
        <EventsClient
          weeks={[week]}
          horizon={{
            mode: 'custom',
            days: null,
            nextDays: null,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.queryByRole('region', { name: 'Event schedule range' })).not.toBeInTheDocument()

      rerender(
        <EventsClient
          weeks={[]}
          horizon={{
            mode: 'custom',
            days: null,
            nextDays: null,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.getByText('No upcoming events found')).toBeInTheDocument()
      expect(
        screen.getByText('Try adjusting or clearing your filters to see more scheduled races.')
      ).toBeInTheDocument()
    })

    it('renders full-schedule message for days=60, expanded empty state, sole-param reset path, plural 0-match hint, and clamped step label', () => {
      const push = vi.fn()
      vi.mocked(useRouter).mockReturnValue({ push } as any)
      vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('days=60') as any)

      const sampleEvent = makeEvent({
        id: 'evt-60-full',
        name: 'Sixty Day Enduro',
        startTime: new Date('2099-07-02T12:00:00Z'),
        endTime: new Date('2099-07-02T14:00:00Z'),
        races: [
          makeRace({
            id: 'race-60-1',
            startTime: new Date('2099-07-02T12:00:00Z'),
            endTime: new Date('2099-07-02T14:00:00Z'),
          }),
        ],
      })

      const { rerender } = render(
        <EventsClient
          weeks={[
            {
              weekStart: new Date('2099-07-01T00:00:00Z'),
              weekEnd: new Date('2099-07-07T23:59:59Z'),
              weekNumber: 1,
              seasonYear: 2099,
              seasonQuarter: 3,
              events: [sampleEvent],
              meta: { events: 1, tracks: ['Spa'], classes: ['GT3'] },
            },
          ]}
          horizon={{
            mode: 'days',
            days: 60,
            nextDays: 90,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: true,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )

      expect(
        screen.getByText('Showing events for the next 60 days (full schedule shown)')
      ).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Reset to 30 days/i }))
      expect(push).toHaveBeenCalledWith(window.location.pathname, { scroll: false })

      // Expanded 0-match state with hiddenEventCount === 0
      rerender(
        <EventsClient
          weeks={[]}
          horizon={{
            mode: 'days',
            days: 60,
            nextDays: 90,
            nextChunkCount: 0,
            hiddenEventCount: 0,
            isExpanded: true,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.getByText('No upcoming events found')).toBeInTheDocument()
      expect(
        screen.getByText('Try adjusting your filters or resetting the date range.')
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Reset to 30 days/i })).toBeInTheDocument()

      // Plural 0-match hint with both Show next and Show all buttons
      vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('name=enduro') as any)
      rerender(
        <EventsClient
          weeks={[]}
          horizon={{
            mode: 'days',
            days: 30,
            nextDays: 60,
            nextChunkCount: 1,
            hiddenEventCount: 2,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.getByText('2 matching events are scheduled further ahead.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Show next 30 days \(\+1\)/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Show all \(\+2\)/i })).toBeInTheDocument()

      // Clamped step near MAX_EVENT_HORIZON_DAYS (360 -> 365 = 5 days)
      rerender(
        <EventsClient
          weeks={[]}
          horizon={{
            mode: 'days',
            days: 360,
            nextDays: 365,
            nextChunkCount: 2,
            hiddenEventCount: 5,
            isExpanded: false,
          }}
          isAdmin={false}
          userId="user-1"
          userLicenseLevel={LicenseLevel.A}
          teams={[]}
        />
      )
      expect(screen.getByRole('button', { name: /Show next 5 days \(\+2\)/i })).toBeInTheDocument()
    })
  })
})
