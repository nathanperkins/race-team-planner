/**
 * @vitest-environment jsdom
 *
 * Real PostgreSQL integration tests for My Registrations outcome visibility,
 * backup timeslot collapsing, timeslot swaps, URL-synced filtering, and
 * `/roster` Completed count alignment (#407).
 *
 * Run with: npm run db:test && npm run test:integration
 */
import React from 'react'
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { PrismaClient } from '@/lib/generated/prisma/client'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
  UserRole,
} from '@/lib/generated/prisma/enums'
import { createTestPrisma, truncateAll } from '@/lib/test-db'
import { SEED_IDS, seedDatabase } from '@/prisma/seed'

const prismaHolder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
}))

vi.mock('@/lib/prisma', () => ({
  get default() {
    if (!prismaHolder.client) {
      throw new Error('Test PrismaClient not initialized')
    }
    return prismaHolder.client
  },
}))

vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/drivers/alice',
}))

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'viewer-admin', name: 'Admin Viewer', role: UserRole.ADMIN },
    expires: '2027-01-01T00:00:00.000Z',
  })),
}))

vi.mock('next/link', async () => {
  const { MockNextLink } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextLink }
})

vi.mock('next/image', async () => {
  const { MockNextImage } = await import('@/lib/test-helpers/next-mocks')
  return { default: MockNextImage }
})

vi.mock('@/components/DropRegistrationButton', () => ({
  default: () =>
    React.createElement('button', { 'data-testid': 'drop-registration-button' }, 'Drop'),
}))
vi.mock('@/components/EditableCarClass', () => ({
  default: ({ currentCarClassShortName }: { currentCarClassShortName: string }) =>
    React.createElement('span', null, currentCarClassShortName),
}))
vi.mock('@/components/EditableRaceTime', () => ({
  default: ({ currentRaceStartTime }: { currentRaceStartTime: Date }) =>
    React.createElement('span', null, currentRaceStartTime.toISOString()),
}))
vi.mock('@/components/FormattedDate', () => ({
  default: ({ date }: { date: Date | string }) =>
    React.createElement('span', null, new Date(date).toISOString()),
}))
vi.mock('@/components/AddToCalendarButton', () => ({
  default: () => React.createElement('button', { 'data-testid': 'add-to-calendar-button' }, 'Add'),
}))
vi.mock('@/components/UserRoleBadge', () => ({
  default: () => React.createElement('span', { 'data-testid': 'user-role-badge' }),
}))
vi.mock('@/app/roster/RosterSortControls', () => ({
  default: () => React.createElement('div', { 'data-testid': 'roster-sort-controls' }),
}))

import DriverHubPage from '@/app/drivers/[id]/page'
import RosterPage from '@/app/roster/page'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
  prismaHolder.client = testPrisma
})

beforeEach(async () => {
  vi.clearAllMocks()
  await truncateAll(testPrisma)
})

afterEach(() => {
  cleanup()
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

describe('My Registrations & Roster real PostgreSQL integration (#407)', () => {
  async function seedScenario() {
    const now = new Date()
    const hour = 60 * 60 * 1000
    const day = 24 * hour

    const [gt3, lmp2] = await Promise.all([
      testPrisma.carClass.create({
        data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
      }),
      testPrisma.carClass.create({
        data: { externalId: 2523, name: 'LMP2 Class', shortName: 'LMP2' },
      }),
    ])

    const [teamRed, teamBlue, teamGreen] = await Promise.all([
      testPrisma.team.create({
        data: {
          name: 'APEX Red',
          alias: 'Red',
          iracingTeamId: -330961,
          isManualPlaceholder: false,
        },
      }),
      testPrisma.team.create({
        data: {
          name: 'APEX Blue',
          alias: 'Blue',
          iracingTeamId: -330962,
          isManualPlaceholder: false,
        },
      }),
      testPrisma.team.create({
        data: {
          name: 'APEX Green',
          alias: 'Green',
          iracingTeamId: -330963,
          isManualPlaceholder: false,
        },
      }),
    ])

    const [alice, bob] = await Promise.all([
      testPrisma.user.create({
        data: {
          email: 'alice-407@example.com',
          name: 'Alice Driver',
          iracingCustomerId: 100101,
          role: UserRole.USER,
        },
      }),
      testPrisma.user.create({
        data: {
          email: 'bob-407@example.com',
          name: 'Bob Teammate',
          iracingCustomerId: 100102,
          role: UserRole.USER,
        },
      }),
    ])

    // 1. Bathurst 12hr — 2 registered slots for Alice, 1 qualifying RaceResult on slot 2 (team swap Blue -> Red)
    const bathurstEvent = await testPrisma.event.create({
      data: {
        name: 'Bathurst 12hr',
        track: 'Mount Panorama Circuit',
        startTime: new Date(now.getTime() - 10 * day),
        endTime: new Date(now.getTime() - 9 * day),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const [bathurstSlot1, bathurstSlot2] = await Promise.all([
      testPrisma.race.create({
        data: {
          eventId: bathurstEvent.id,
          startTime: new Date(now.getTime() - 10 * day),
          endTime: new Date(now.getTime() - 10 * day + 6 * hour),
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
      testPrisma.race.create({
        data: {
          eventId: bathurstEvent.id,
          startTime: new Date(now.getTime() - 9 * day),
          endTime: new Date(now.getTime() - 9 * day + 6 * hour),
          teamsAssigned: true,
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
    ])
    await testPrisma.registration.createMany({
      data: [
        {
          userId: alice.id,
          raceId: bathurstSlot1.id,
          carClassId: gt3.id,
          teamId: null,
          resultOutcome: RegistrationOutcome.VERIFIED, // backup slot marked VERIFIED by #406
        },
        {
          userId: alice.id,
          raceId: bathurstSlot2.id,
          carClassId: gt3.id,
          teamId: teamBlue.id,
          resultOutcome: RegistrationOutcome.VERIFIED,
        },
      ],
    })
    const rrBathurst = await testPrisma.raceResult.create({
      data: {
        subsessionId: 880001,
        iracingTeamId: -330961,
        raceId: bathurstSlot2.id,
        eventId: bathurstEvent.id,
        teamId: teamRed.id,
        carClassId: gt3.id,
        eventName: 'Bathurst 12hr',
        seriesName: 'iRacing Special Events',
        trackName: 'Mount Panorama Circuit',
        carClassName: 'GT3',
        teamName: 'APEX Red',
        startTime: new Date(now.getTime() - 9 * day),
        finishPosition: 2,
        finishPositionInClass: 1,
        carsInClass: 20,
        carsOverall: 45,
        strengthOfField: 2800,
        lapsComplete: 210,
        incidents: 6,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        source: RaceResultSource.AUTO_SYNC,
      },
    })
    await testPrisma.raceResultDriver.createMany({
      data: [
        {
          raceResultId: rrBathurst.id,
          custId: 100101,
          userId: alice.id,
          displayName: 'Alice Driver',
          lapsComplete: 105,
          incidents: 3,
        },
        {
          raceResultId: rrBathurst.id,
          custId: 100102,
          userId: bob.id,
          displayName: 'Bob Teammate',
          lapsComplete: 105,
          incidents: 3,
        },
      ],
    })

    // 2. Watkins Glen 6hr — Timeslot swap: Alice registered slot 1, raced qualifying RaceResult in slot 2
    const glenEvent = await testPrisma.event.create({
      data: {
        name: 'Watkins Glen 6hr',
        track: 'Watkins Glen International',
        startTime: new Date(now.getTime() - 8 * day),
        endTime: new Date(now.getTime() - 7 * day),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const [glenSlot1, glenSlot2] = await Promise.all([
      testPrisma.race.create({
        data: {
          eventId: glenEvent.id,
          startTime: new Date(now.getTime() - 8 * day),
          endTime: new Date(now.getTime() - 8 * day + 6 * hour),
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
      testPrisma.race.create({
        data: {
          eventId: glenEvent.id,
          startTime: new Date(now.getTime() - 7 * day),
          endTime: new Date(now.getTime() - 7 * day + 6 * hour),
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
    ])
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: glenSlot1.id,
        carClassId: gt3.id,
        teamId: teamBlue.id,
        resultOutcome: RegistrationOutcome.VERIFIED,
      },
    })
    const rrGlen = await testPrisma.raceResult.create({
      data: {
        subsessionId: 880002,
        iracingTeamId: -330962,
        raceId: glenSlot2.id,
        eventId: glenEvent.id,
        teamId: teamBlue.id,
        carClassId: gt3.id,
        eventName: 'Watkins Glen 6hr',
        seriesName: 'iRacing Endurance Series',
        trackName: 'Watkins Glen International',
        carClassName: 'GT3',
        teamName: 'APEX Blue',
        startTime: new Date(now.getTime() - 7 * day),
        finishPosition: 4,
        finishPositionInClass: 2,
        carsInClass: 18,
        carsOverall: 42,
        strengthOfField: 2500,
        lapsComplete: 180,
        incidents: 8,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        source: RaceResultSource.AUTO_SYNC,
      },
    })
    await testPrisma.raceResultDriver.create({
      data: {
        raceResultId: rrGlen.id,
        custId: 100101,
        userId: alice.id,
        displayName: 'Alice Driver',
        lapsComplete: 90,
        incidents: 4,
      },
    })

    // 3. Nurburgring Solo Race (SOLO_ENTRY, countsForParticipation: false)
    const nurbEvent = await testPrisma.event.create({
      data: {
        name: 'Nurburgring 4hr',
        track: 'Nürburgring Combined',
        startTime: new Date(now.getTime() - 6 * day),
        endTime: new Date(now.getTime() - 6 * day + 4 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const nurbRace = await testPrisma.race.create({
      data: {
        eventId: nurbEvent.id,
        startTime: new Date(now.getTime() - 6 * day),
        endTime: new Date(now.getTime() - 6 * day + 4 * hour),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: nurbRace.id,
        carClassId: gt3.id,
        resultOutcome: RegistrationOutcome.SOLO_RACE,
      },
    })
    const rrSolo = await testPrisma.raceResult.create({
      data: {
        subsessionId: 880003,
        iracingTeamId: 100101,
        raceId: nurbRace.id,
        eventId: nurbEvent.id,
        teamId: null,
        carClassId: gt3.id,
        eventName: 'Nurburgring 4hr',
        seriesName: 'NEC',
        trackName: 'Nürburgring Combined',
        carClassName: 'GT3',
        teamName: 'Alice Driver',
        startTime: new Date(now.getTime() - 6 * day),
        finishPosition: 6,
        finishPositionInClass: 4,
        carsInClass: 14,
        carsOverall: 40,
        strengthOfField: 2100,
        lapsComplete: 28,
        incidents: 5,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
        source: RaceResultSource.AUTO_SYNC,
      },
    })
    await testPrisma.raceResultDriver.create({
      data: {
        raceResultId: rrSolo.id,
        custId: 100101,
        userId: alice.id,
        displayName: 'Alice Driver',
        lapsComplete: 28,
        incidents: 5,
      },
    })

    // 4. Imola 6hr (INSUFFICIENT_SRG_DRIVERS, countsForParticipation: false)
    const imolaEvent = await testPrisma.event.create({
      data: {
        name: 'Imola 6hr',
        track: 'Imola',
        startTime: new Date(now.getTime() - 5 * day),
        endTime: new Date(now.getTime() - 5 * day + 6 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: lmp2.id }] },
      },
    })
    const imolaRace = await testPrisma.race.create({
      data: {
        eventId: imolaEvent.id,
        startTime: new Date(now.getTime() - 5 * day),
        endTime: new Date(now.getTime() - 5 * day + 6 * hour),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: imolaRace.id,
        carClassId: lmp2.id,
        teamId: teamGreen.id,
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      },
    })
    const rrNoMate = await testPrisma.raceResult.create({
      data: {
        subsessionId: 880004,
        iracingTeamId: -330963,
        raceId: imolaRace.id,
        eventId: imolaEvent.id,
        teamId: teamGreen.id,
        carClassId: lmp2.id,
        eventName: 'Imola 6hr',
        seriesName: 'iRacing Endurance Series',
        trackName: 'Imola',
        carClassName: 'LMP2',
        teamName: 'APEX Green',
        startTime: new Date(now.getTime() - 5 * day),
        finishPosition: 8,
        finishPositionInClass: 5,
        carsInClass: 12,
        carsOverall: 35,
        strengthOfField: 2250,
        lapsComplete: 165,
        incidents: 10,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        source: RaceResultSource.AUTO_SYNC,
      },
    })
    await testPrisma.raceResultDriver.create({
      data: {
        raceResultId: rrNoMate.id,
        custId: 100101,
        userId: alice.id,
        displayName: 'Alice Driver',
        lapsComplete: 85,
        incidents: 4,
      },
    })

    // 5. Silverstone 3hr (DNS for Alice & Bob)
    const silverEvent = await testPrisma.event.create({
      data: {
        name: 'Silverstone 3hr',
        track: 'Silverstone',
        startTime: new Date(now.getTime() - 4 * day),
        endTime: new Date(now.getTime() - 4 * day + 3 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const silverRace = await testPrisma.race.create({
      data: {
        eventId: silverEvent.id,
        startTime: new Date(now.getTime() - 4 * day),
        endTime: new Date(now.getTime() - 4 * day + 3 * hour),
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      },
    })
    await testPrisma.registration.createMany({
      data: [
        {
          userId: alice.id,
          raceId: silverRace.id,
          carClassId: gt3.id,
          resultOutcome: RegistrationOutcome.DNS,
        },
        {
          userId: bob.id,
          raceId: silverRace.id,
          carClassId: gt3.id,
          resultOutcome: RegistrationOutcome.DNS,
        },
      ],
    })

    // 6. Brands Hatch 2hr (EXHAUSTED race with null resultOutcome — must render & filter uniformly as Did Not Race)
    const brandsEvent = await testPrisma.event.create({
      data: {
        name: 'Brands Hatch 2hr',
        track: 'Brands Hatch',
        startTime: new Date(now.getTime() - 3 * day),
        endTime: new Date(now.getTime() - 3 * day + 2 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const brandsRace = await testPrisma.race.create({
      data: {
        eventId: brandsEvent.id,
        startTime: new Date(now.getTime() - 3 * day),
        endTime: new Date(now.getTime() - 3 * day + 2 * hour),
        resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: brandsRace.id,
        carClassId: gt3.id,
        resultOutcome: null,
      },
    })

    // 7. Suzuka 4hr (Pending Sync — ended 3h ago)
    const suzukaEvent = await testPrisma.event.create({
      data: {
        name: 'Suzuka 4hr',
        track: 'Suzuka',
        startTime: new Date(now.getTime() - 7 * hour),
        endTime: new Date(now.getTime() - 3 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const suzukaRace = await testPrisma.race.create({
      data: {
        eventId: suzukaEvent.id,
        startTime: new Date(now.getTime() - 7 * hour),
        endTime: new Date(now.getTime() - 3 * hour),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: suzukaRace.id,
        carClassId: gt3.id,
        resultOutcome: null,
      },
    })

    // 8. Standalone ADMIN_IMPORT qualifying finish for Alice
    const rrImport = await testPrisma.raceResult.create({
      data: {
        subsessionId: 880005,
        iracingTeamId: -330961,
        raceId: null,
        eventId: null,
        teamId: teamRed.id,
        carClassId: gt3.id,
        eventName: 'Daytona 24h Imported',
        seriesName: 'Special Events',
        trackName: 'Daytona',
        carClassName: 'GT3',
        teamName: 'APEX Red',
        startTime: new Date(now.getTime() - 20 * day),
        finishPosition: 3,
        finishPositionInClass: 2,
        carsInClass: 25,
        carsOverall: 60,
        strengthOfField: 3000,
        lapsComplete: 600,
        incidents: 12,
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
        source: RaceResultSource.ADMIN_IMPORT,
      },
    })
    await testPrisma.raceResultDriver.create({
      data: {
        raceResultId: rrImport.id,
        custId: 100101,
        userId: alice.id,
        displayName: 'Alice Driver',
        lapsComplete: 200,
        incidents: 4,
      },
    })

    // 9. Upcoming Sebring 12hr for Alice
    const sebringEvent = await testPrisma.event.create({
      data: {
        name: 'Sebring 12hr Upcoming',
        track: 'Sebring',
        startTime: new Date(now.getTime() + 5 * day),
        endTime: new Date(now.getTime() + 5 * day + 12 * hour),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const sebringRace = await testPrisma.race.create({
      data: {
        eventId: sebringEvent.id,
        startTime: new Date(now.getTime() + 5 * day),
        endTime: new Date(now.getTime() + 5 * day + 12 * hour),
      },
    })
    await testPrisma.registration.create({
      data: {
        userId: alice.id,
        raceId: sebringRace.id,
        carClassId: gt3.id,
      },
    })

    return { alice, bob }
  }

  it('renders non-qualifying results, all finalized outcomes, Pending Sync, and collapses backup timeslots in real PostgreSQL', async () => {
    const { alice } = await seedScenario()

    const jsx = await DriverHubPage({
      params: Promise.resolve({ id: alice.id }),
      searchParams: Promise.resolve({ tab: 'completed' }),
    })
    const { unmount } = render(jsx)

    const panel = within(screen.getByRole('tabpanel'))
    // 8 visible completed items (Bathurst backup collapsed; Watkins Glen swap merged without duplication)
    expect(screen.getByText('Showing 8 of 8')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(panel.getAllByText('Bathurst 12hr')).toHaveLength(1)
    expect(panel.getAllByText('Watkins Glen 6hr')).toHaveLength(1)

    // All 4 finalized UI outcomes + Pending Sync present (EXHAUSTED null-outcome renders uniformly as Did Not Race)
    expect(panel.getAllByText('Verified Result', { selector: 'span' })).toHaveLength(3)
    expect(panel.getByText('Solo Race', { selector: 'span' })).toBeInTheDocument()
    expect(panel.getByText('No Club Teammate', { selector: 'span' })).toBeInTheDocument()
    expect(panel.getAllByText('Did Not Race', { selector: 'span' })).toHaveLength(2)
    expect(panel.getByText('Pending Sync', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Did Not Race' })).toBeInTheDocument()

    // Non-counting statuses expose participation callout in tooltips (no separate text)
    expect(panel.queryByText('Not counted toward team participation')).not.toBeInTheDocument()
    const tooltips = panel.getAllByRole('tooltip')
    expect(
      tooltips.filter((el) => /Not counted toward team participation/.test(el.textContent ?? ''))
    ).toHaveLength(4)
    expect(
      tooltips.filter((el) =>
        /expressed interest on a synced event, but did not race in official iRacing results/.test(
          el.textContent ?? ''
        )
      )
    ).toHaveLength(2)
    expect(
      tooltips.filter((el) =>
        /Not yet counted toward team participation/.test(el.textContent ?? '')
      )
    ).toHaveLength(1)

    // Expand all raced cards to verify external iRacing Result links in telemetry drawers
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(panel.getAllByRole('link', { name: /iRacing Result/i })).toHaveLength(5)
    unmount()

    // Outcome filtering via URL query param against real DB: non-qualifying
    const filteredJsx = await DriverHubPage({
      params: Promise.resolve({ id: alice.id }),
      searchParams: Promise.resolve({ tab: 'completed', outcome: 'non-qualifying' }),
    })
    const nonQualView = render(filteredJsx)

    expect(screen.getByText('Showing 2 of 8')).toBeInTheDocument()
    expect(screen.getByText('Nurburgring 4hr')).toBeInTheDocument()
    expect(screen.getByText('Imola 6hr')).toBeInTheDocument()
    expect(screen.queryByText('Bathurst 12hr')).not.toBeInTheDocument()
    nonQualView.unmount()

    // Outcome filtering via URL query param against real DB: did-not-race matches both explicit DNS and EXHAUSTED null-outcome
    const dnrJsx = await DriverHubPage({
      params: Promise.resolve({ id: alice.id }),
      searchParams: Promise.resolve({ tab: 'completed', outcome: 'did-not-race' }),
    })
    render(dnrJsx)

    expect(screen.getByText('Showing 2 of 8')).toBeInTheDocument()
    expect(screen.getByText('Silverstone 3hr')).toBeInTheDocument()
    expect(screen.getByText('Brands Hatch 2hr')).toBeInTheDocument()
    expect(screen.queryByText('Bathurst 12hr')).not.toBeInTheDocument()
  })

  it('aligns /roster Completed counts strictly to qualifying SRG team finishes against real PostgreSQL', async () => {
    await seedScenario()

    const jsx = await RosterPage({
      searchParams: Promise.resolve({ sort: 'completed' }),
    })
    render(jsx)

    // Alice: 3 qualifying SRG team finishes (Bathurst, Watkins Glen swap, Standalone Import)
    //        and 1 upcoming (Sebring). Excludes backup slot, Solo, No SRG Teammate, Did Not Race, Pending Sync.
    // Bob:   1 qualifying SRG team finish (Bathurst), 0 upcoming (excludes Silverstone Did Not Race).
    const upcomingLinks = screen.getAllByRole('link', { name: /upcoming/i })
    const completedLinks = screen.getAllByRole('link', { name: /completed/i })

    expect(upcomingLinks.map((el) => el.textContent)).toEqual(['1Upcoming', '0Upcoming'])
    expect(completedLinks.map((el) => el.textContent)).toEqual(['3Completed', '1Completed'])
  })

  it('collapses unused backup timeslots against SOLO_ENTRY and INSUFFICIENT_SRG_DRIVERS races in real PostgreSQL', async () => {
    const now = new Date()
    const hour = 60 * 60 * 1000
    const day = 24 * hour

    const gt3 = await testPrisma.carClass.create({
      data: { externalId: 2708, name: 'GT3 Class', shortName: 'GT3' },
    })
    const alice = await testPrisma.user.create({
      data: {
        email: 'alice-solo-backup@example.com',
        name: 'Alice Solo Backup',
        iracingCustomerId: 100201,
        role: UserRole.USER,
      },
    })

    const soloMultiEvent = await testPrisma.event.create({
      data: {
        name: 'Fuji 4hr Multi-Slot Solo',
        track: 'Fuji International Speedway',
        startTime: new Date(now.getTime() - 4 * day),
        endTime: new Date(now.getTime() - 3 * day),
        customCarClasses: [],
        carClasses: { connect: [{ id: gt3.id }] },
      },
    })
    const [slot1, slot2] = await Promise.all([
      testPrisma.race.create({
        data: {
          eventId: soloMultiEvent.id,
          startTime: new Date(now.getTime() - 4 * day),
          endTime: new Date(now.getTime() - 4 * day + 4 * hour),
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
      testPrisma.race.create({
        data: {
          eventId: soloMultiEvent.id,
          startTime: new Date(now.getTime() - 3 * day),
          endTime: new Date(now.getTime() - 3 * day + 4 * hour),
          resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        },
      }),
    ])
    await testPrisma.registration.createMany({
      data: [
        {
          userId: alice.id,
          raceId: slot1.id,
          carClassId: gt3.id,
          resultOutcome: RegistrationOutcome.SOLO_RACE,
        },
        {
          userId: alice.id,
          raceId: slot2.id,
          carClassId: gt3.id,
          resultOutcome: RegistrationOutcome.SOLO_RACE, // propagated backup slot
        },
      ],
    })
    const rrSolo = await testPrisma.raceResult.create({
      data: {
        subsessionId: 889001,
        iracingTeamId: 100201,
        raceId: slot1.id,
        eventId: soloMultiEvent.id,
        carClassId: gt3.id,
        eventName: 'Fuji 4hr Multi-Slot Solo',
        seriesName: 'Special Events',
        trackName: 'Fuji International Speedway',
        carClassName: 'GT3',
        teamName: 'Alice Solo Backup',
        startTime: new Date(now.getTime() - 4 * day),
        finishPosition: 4,
        finishPositionInClass: 4,
        carsInClass: 15,
        carsOverall: 30,
        strengthOfField: 2200,
        lapsComplete: 95,
        incidents: 3,
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
        source: RaceResultSource.AUTO_SYNC,
      },
    })
    await testPrisma.raceResultDriver.create({
      data: {
        raceResultId: rrSolo.id,
        custId: 100201,
        userId: alice.id,
        displayName: 'Alice Solo Backup',
        lapsComplete: 95,
        incidents: 3,
      },
    })

    const jsx = await DriverHubPage({
      params: Promise.resolve({ id: alice.id }),
      searchParams: Promise.resolve({ tab: 'completed' }),
    })
    render(jsx)

    const panel = within(screen.getByRole('tabpanel'))
    expect(screen.getByText('Showing 1 of 1')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(screen.getByText('+1 backup timeslot collapsed')).toBeInTheDocument()
    expect(panel.getAllByText('Fuji 4hr Multi-Slot Solo')).toHaveLength(1)
    expect(panel.getByText('Solo Race', { selector: 'span' })).toBeInTheDocument()
    expect(panel.queryByText('Did Not Race', { selector: 'span' })).not.toBeInTheDocument()
  })

  it('renders Milestone 1.9 dev seed Driver Hub outcomes/filters and /roster counts seamlessly against real PostgreSQL (#407, #419, #446)', async () => {
    await seedDatabase(testPrisma)

    // 1. Default Upcoming & Recent (±14d) shows the 5 recent completed races and links to later scheduled races
    const recentJsx = await DriverHubPage({
      params: Promise.resolve({ id: SEED_IDS.users.alice }),
      searchParams: Promise.resolve({}),
    })
    const recentView = render(recentJsx)
    expect(screen.getByText('[MOCK] Suzuka 4hr')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Brands Hatch 2hr')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Silverstone 3hr')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Zolder 4hr Cup')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Nürburgring 4hr Solo')).toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /View all scheduled \(3\)/i }).length
    ).toBeGreaterThan(0)
    recentView.unmount()

    // 2. Completed All-Time view renders all 15 items, backup collapse, and all 4 active outcome states + Pending Sync
    const completedJsx = await DriverHubPage({
      params: Promise.resolve({ id: SEED_IDS.users.alice }),
      searchParams: Promise.resolve({ tab: 'completed', timeframe: 'all' }),
    })
    const completedView = render(completedJsx)
    const panel = within(screen.getByRole('tabpanel'))

    expect(screen.getByText('Showing 15 of 15')).toBeInTheDocument()
    expect(screen.getByText('1 backup timeslot collapsed')).toBeInTheDocument()
    expect(panel.getAllByText('[MOCK] Bathurst 12hr')).toHaveLength(1)
    expect(panel.getAllByText('Verified Result', { selector: 'span' })).toHaveLength(10)
    expect(panel.getByText('Solo Race', { selector: 'span' })).toBeInTheDocument()
    expect(panel.getByText('No Club Teammate', { selector: 'span' })).toBeInTheDocument()
    expect(panel.getAllByText('Did Not Race', { selector: 'span' })).toHaveLength(2)
    expect(panel.getByText('Pending Sync', { selector: 'span' })).toBeInTheDocument()
    expect(panel.queryByText('Not counted toward team participation')).not.toBeInTheDocument()
    const seedTooltips = panel.getAllByRole('tooltip')
    expect(
      seedTooltips.filter((el) =>
        /Not counted toward team participation/.test(el.textContent ?? '')
      )
    ).toHaveLength(4)
    expect(
      seedTooltips.filter((el) =>
        /Not yet counted toward team participation/.test(el.textContent ?? '')
      )
    ).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(panel.getAllByRole('link', { name: /iRacing Result/i })).toHaveLength(12)
    completedView.unmount()

    // 3. Outcome filter: non-qualifying
    const nonQualJsx = await DriverHubPage({
      params: Promise.resolve({ id: SEED_IDS.users.alice }),
      searchParams: Promise.resolve({
        tab: 'completed',
        timeframe: 'all',
        outcome: 'non-qualifying',
      }),
    })
    const nonQualView = render(nonQualJsx)
    expect(screen.getByText('Showing 2 of 15')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Nürburgring 4hr Solo')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Zolder 4hr Cup')).toBeInTheDocument()
    nonQualView.unmount()

    // 3b. Outcome filter: did-not-race
    const dnrSeedJsx = await DriverHubPage({
      params: Promise.resolve({ id: SEED_IDS.users.alice }),
      searchParams: Promise.resolve({
        tab: 'completed',
        timeframe: 'all',
        outcome: 'did-not-race',
      }),
    })
    const dnrSeedView = render(dnrSeedJsx)
    expect(screen.getByText('Showing 2 of 15')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Silverstone 3hr')).toBeInTheDocument()
    expect(screen.getByText('[MOCK] Brands Hatch 2hr')).toBeInTheDocument()
    dnrSeedView.unmount()

    // 4. Roster Completed counts match qualifying SRG team finishes across all 8 seeded drivers
    const rosterJsx = await RosterPage({
      searchParams: Promise.resolve({ sort: 'completed' }),
    })
    render(rosterJsx)

    const upcomingLinks = screen.getAllByRole('link', { name: /upcoming/i })
    const completedLinks = screen.getAllByRole('link', { name: /completed/i })
    expect(upcomingLinks.map((el) => el.textContent)).toEqual([
      '3Upcoming',
      '3Upcoming',
      '3Upcoming',
      '1Upcoming',
      '2Upcoming',
      '2Upcoming',
      '1Upcoming',
      '2Upcoming',
    ])
    expect(completedLinks.map((el) => el.textContent)).toEqual([
      '10Completed',
      '9Completed',
      '9Completed',
      '7Completed',
      '5Completed',
      '5Completed',
      '5Completed',
      '1Completed',
    ])
  })
})
