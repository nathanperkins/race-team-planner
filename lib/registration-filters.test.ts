import { describe, expect, it } from 'vitest'
import {
  ParticipationQualification,
  RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  buildRegistrationsHref,
  filterRegistrationItems,
  getRegistrationOutcomeMeta,
  mergeAndCollapseRegistrations,
  parseRegistrationsSearchParams,
  type RegistrationRecordInput,
  type ResultParticipationInput,
} from './registration-filters'

const NOW = new Date('2026-12-08T12:00:00Z')

function makeReg(
  overrides: Partial<RegistrationRecordInput> & {
    id: string
    raceId: string
    eventId?: string
  }
): RegistrationRecordInput {
  const { eventId: overrideEventId, ...restOverrides } = overrides
  const resolvedEventId = overrideEventId ?? 'evt-1'
  return {
    teamId: null,
    resultOutcome: null,
    carClass: { id: 'cc-gt3', shortName: 'GT3', name: 'GT3 Class' },
    team: null,
    race: {
      id: overrides.raceId,
      eventId: resolvedEventId,
      startTime: new Date('2026-12-01T14:00:00Z'),
      endTime: new Date('2026-12-01T20:00:00Z'),
      teamsAssigned: false,
      resultsSyncStatus: ResultsSyncStatus.COMPLETE,
      event: {
        id: resolvedEventId,
        name: 'Test Endurance Event',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        discordTeamsThreadId: null,
        carClasses: [],
        races: [{ id: overrides.raceId, startTime: new Date('2026-12-01T14:00:00Z') }],
        durationMins: 360,
        tempValue: null,
        tempUnits: null,
        relHumidity: null,
      },
    },
    ...restOverrides,
  }
}

function makeParticipation(
  overrides: Partial<ResultParticipationInput['raceResult']> & {
    driverId?: string
    subsessionId: number
  }
): ResultParticipationInput {
  const { driverId, ...raceResultOverrides } = overrides
  return {
    id: driverId ?? `rrd-${overrides.subsessionId}`,
    lapsComplete: 42,
    incidents: 3,
    raceResult: {
      id: `rr-${overrides.subsessionId}`,
      raceId: null,
      eventId: null,
      teamId: null,
      eventName: 'Test Endurance Event',
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      carClassName: 'GT3',
      teamName: 'APEX Red',
      startTime: new Date('2026-12-01T14:00:00Z'),
      source: RaceResultSource.AUTO_SYNC,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      finishPositionInClass: 2,
      carsInClass: 15,
      team: { name: 'APEX Red', alias: 'Red' },
      carClass: { shortName: 'GT3', name: 'GT3 Class' },
      ...raceResultOverrides,
    },
  }
}

describe('parseRegistrationsSearchParams & buildRegistrationsHref', () => {
  it('defaults to recent view and all outcomes with empty secondary filters', () => {
    expect(parseRegistrationsSearchParams({})).toEqual({
      view: 'recent',
      outcome: 'all',
      q: '',
      carClass: '',
      team: '',
    })
  })

  it('preserves backwards compatibility with ?filter=completed, ?filter=upcoming, and ?showCompleted=true', () => {
    expect(parseRegistrationsSearchParams({ filter: 'completed' }).view).toBe('completed')
    expect(parseRegistrationsSearchParams({ filter: 'upcoming' }).view).toBe('upcoming')
    expect(parseRegistrationsSearchParams({ filter: 'all' }).view).toBe('all')
    expect(parseRegistrationsSearchParams({ showCompleted: 'true' }).view).toBe('all')
    // filter=completed takes precedence over showCompleted=true
    expect(
      parseRegistrationsSearchParams({ filter: 'completed', showCompleted: 'true' }).view
    ).toBe('completed')
  })

  it('falls back to recent view for bogus filter values and handles array params safely', () => {
    expect(parseRegistrationsSearchParams({ filter: 'invalid' }).view).toBe('recent')
    expect(
      parseRegistrationsSearchParams({
        filter: ['completed', 'upcoming'],
        outcome: ['non-qualifying', 'verified'],
        q: ['  Sebring ', 'Daytona'],
      })
    ).toEqual({
      view: 'completed',
      outcome: 'non-qualifying',
      q: 'Sebring',
      carClass: '',
      team: '',
    })
  })

  it('clears outcome to all when view is upcoming so upcoming events are never hidden', () => {
    expect(
      parseRegistrationsSearchParams({
        filter: 'upcoming',
        outcome: 'verified',
      })
    ).toMatchObject({
      view: 'upcoming',
      outcome: 'all',
    })
  })

  it('builds clean canonical URLs omitting default values and excluding outcome on upcoming', () => {
    expect(
      buildRegistrationsHref('user-1', {
        view: 'recent',
        outcome: 'all',
        q: '',
        carClass: '',
        team: '',
      })
    ).toBe('/users/user-1/registrations')

    expect(
      buildRegistrationsHref('user-1', {
        view: 'completed',
        outcome: 'non-qualifying',
        q: '  Nurburgring ',
        carClass: 'GT3',
        team: 'Red Racing',
      })
    ).toBe(
      '/users/user-1/registrations?filter=completed&outcome=non-qualifying&q=Nurburgring&carClass=GT3&team=Red+Racing'
    )

    expect(
      buildRegistrationsHref('user-1', {
        view: 'completed',
        outcome: 'did-not-race',
        q: '',
        carClass: '',
        team: '',
      })
    ).toBe('/users/user-1/registrations?filter=completed&outcome=did-not-race')

    expect(
      parseRegistrationsSearchParams({
        filter: 'completed',
        outcome: 'did-not-race',
      })
    ).toEqual({
      view: 'completed',
      outcome: 'did-not-race',
      q: '',
      carClass: '',
      team: '',
    })

    expect(
      buildRegistrationsHref('user-1', {
        view: 'upcoming',
        outcome: 'verified',
        q: 'Sebring',
        carClass: '',
        team: '',
      })
    ).toBe('/users/user-1/registrations?filter=upcoming&q=Sebring')
  })
})

describe('mergeAndCollapseRegistrations', () => {
  it('collapses unused backup availability timeslots when the user has a verified qualifying result on the same event', () => {
    const slot1Start = new Date('2026-12-05T14:00:00Z')
    const slot1End = new Date('2026-12-05T20:00:00Z')
    const slot2Start = new Date('2026-12-06T14:00:00Z')
    const slot2End = new Date('2026-12-06T20:00:00Z')

    const regBackup = makeReg({
      id: 'reg-slot-1',
      raceId: 'race-slot-1',
      resultOutcome: RegistrationOutcome.VERIFIED, // #406 sets VERIFIED on sibling slots
      race: {
        id: 'race-slot-1',
        eventId: 'evt-bathurst',
        startTime: slot1Start,
        endTime: slot1End,
        teamsAssigned: false,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-bathurst',
          name: 'Bathurst 12hr',
          track: 'Mount Panorama',
          trackConfig: null,
          discordTeamsThreadId: null,
          carClasses: [],
          races: [
            { id: 'race-slot-1', startTime: slot1Start },
            { id: 'race-slot-2', startTime: slot2Start },
          ],
          durationMins: 360,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
        },
      },
    })

    const regPrimary = makeReg({
      id: 'reg-slot-2',
      raceId: 'race-slot-2',
      teamId: 'team-blue',
      team: { id: 'team-blue', name: 'APEX Blue', alias: 'Blue' },
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        id: 'race-slot-2',
        eventId: 'evt-bathurst',
        startTime: slot2Start,
        endTime: slot2End,
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: regBackup.race.event,
      },
    })

    const participation = makeParticipation({
      subsessionId: 91000101,
      raceId: 'race-slot-2',
      eventId: 'evt-bathurst',
      teamId: 'team-red',
      teamName: 'APEX Red',
      team: { name: 'APEX Red', alias: 'Red' },
      startTime: slot2Start,
    })

    const res = mergeAndCollapseRegistrations([regBackup, regPrimary], [participation], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(1)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      kind: 'registration',
      outcome: 'VERIFIED',
      collapsedBackupCount: 1,
      teamDisplayName: 'Red',
      teamSwapped: true,
      registeredTeamName: 'Blue',
      timeslotSwapped: false,
    })
  })

  it('matches timeslot-swapped qualifying result on the same eventId without creating duplicate rows', () => {
    const slot1Start = new Date('2026-12-05T14:00:00Z')
    const slot1End = new Date('2026-12-05T20:00:00Z')
    const slot2Start = new Date('2026-12-06T14:00:00Z')

    const regSlot1 = makeReg({
      id: 'reg-slot-1',
      raceId: 'race-slot-1',
      teamId: 'team-blue',
      team: { id: 'team-blue', name: 'APEX Blue', alias: 'Blue' },
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        id: 'race-slot-1',
        eventId: 'evt-glen',
        startTime: slot1Start,
        endTime: slot1End,
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-glen',
          name: 'Watkins Glen 6hr',
          track: 'Watkins Glen',
          trackConfig: 'Boot',
          discordTeamsThreadId: null,
          carClasses: [],
          races: [
            { id: 'race-slot-1', startTime: slot1Start },
            { id: 'race-slot-2', startTime: slot2Start },
          ],
          durationMins: 360,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
        },
      },
    })

    const participationSlot2 = makeParticipation({
      subsessionId: 91000202,
      raceId: 'race-slot-2',
      eventId: 'evt-glen',
      teamId: 'team-blue',
      team: { name: 'APEX Blue', alias: 'Blue' },
      startTime: slot2Start,
    })

    const res = mergeAndCollapseRegistrations([regSlot1], [participationSlot2], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(0)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      kind: 'registration',
      outcome: 'VERIFIED',
      timeslotSwapped: true,
      sortTime: slot2Start,
      iRacingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=91000202',
    })
  })

  it('keeps both rows when user actually drove two distinct qualifying subsessions on the same event', () => {
    const slot1Start = new Date('2026-12-05T14:00:00Z')
    const slot2Start = new Date('2026-12-06T14:00:00Z')

    const reg1 = makeReg({
      id: 'reg-1',
      raceId: 'r-1',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        id: 'r-1',
        eventId: 'evt-dual',
        startTime: slot1Start,
        endTime: new Date('2026-12-05T20:00:00Z'),
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-dual',
          name: 'Sebring 6hr',
          track: 'Sebring',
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
    })
    const reg2 = makeReg({
      id: 'reg-2',
      raceId: 'r-2',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        ...reg1.race,
        id: 'r-2',
        startTime: slot2Start,
        endTime: new Date('2026-12-06T20:00:00Z'),
      },
    })

    const p1 = makeParticipation({ subsessionId: 1001, raceId: 'r-1', eventId: 'evt-dual' })
    const p2 = makeParticipation({ subsessionId: 1002, raceId: 'r-2', eventId: 'evt-dual' })

    const res = mergeAndCollapseRegistrations([reg1, reg2], [p1, p2], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(0)
    expect(res.items).toHaveLength(2)
  })

  it('never collapses an upcoming registration even when an earlier slot of the same event already verified', () => {
    const pastStart = new Date('2026-12-06T14:00:00Z')
    const pastEnd = new Date('2026-12-06T20:00:00Z')
    const futureStart = new Date('2026-12-10T14:00:00Z')
    const futureEnd = new Date('2026-12-10T20:00:00Z')

    const regPast = makeReg({
      id: 'reg-past',
      raceId: 'r-past',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        id: 'r-past',
        eventId: 'evt-week',
        startTime: pastStart,
        endTime: pastEnd,
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-week',
          name: 'Multi-day Event',
          track: 'Daytona',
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
    })
    const regFuture = makeReg({
      id: 'reg-future',
      raceId: 'r-future',
      race: {
        ...regPast.race,
        id: 'r-future',
        startTime: futureStart,
        endTime: futureEnd,
        resultsSyncStatus: ResultsSyncStatus.PENDING,
      },
    })

    const pPast = makeParticipation({ subsessionId: 2001, raceId: 'r-past', eventId: 'evt-week' })
    const res = mergeAndCollapseRegistrations([regPast, regFuture], [pPast], 'asc', NOW)

    expect(res.collapsedBackupCount).toBe(0)
    expect(res.items).toHaveLength(2)
    expect(res.items[0].outcome).toBe('VERIFIED')
    expect(res.items[1].outcome).toBe('UPCOMING')
  })

  it('maps all 4 finalized outcomes plus Pending Sync and attaches non-qualifying iRacing result links', () => {
    const regs: RegistrationRecordInput[] = [
      makeReg({
        id: 'reg-solo',
        raceId: 'r-solo',
        eventId: 'evt-solo',
        resultOutcome: RegistrationOutcome.SOLO_RACE,
      }),
      makeReg({
        id: 'reg-no-mate',
        raceId: 'r-no-mate',
        eventId: 'evt-no-mate',
        teamId: 'team-green',
        team: { id: 'team-green', name: 'APEX Green', alias: 'Green' },
        resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      }),
      makeReg({
        id: 'reg-dns',
        raceId: 'r-dns',
        eventId: 'evt-dns',
        teamId: 'team-yellow',
        team: { id: 'team-yellow', name: 'APEX Yellow', alias: 'Yellow' },
        resultOutcome: RegistrationOutcome.DNS,
      }),
      makeReg({
        id: 'reg-pending',
        raceId: 'r-pending',
        resultOutcome: null,
        race: {
          id: 'r-pending',
          eventId: 'evt-pending',
          startTime: new Date('2026-12-08T04:00:00Z'),
          endTime: new Date('2026-12-08T08:00:00Z'), // 4h ago -> within 24h window
          teamsAssigned: false,
          resultsSyncStatus: ResultsSyncStatus.PENDING,
          event: {
            id: 'evt-pending',
            name: 'Suzuka 4hr',
            track: 'Suzuka',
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
      }),
    ]

    const soloParticipation = makeParticipation({
      subsessionId: 3001,
      raceId: 'r-solo',
      eventId: 'evt-solo',
      teamId: null,
      team: null,
      teamName: 'Alice Solo',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const noMateParticipation = makeParticipation({
      subsessionId: 3002,
      raceId: 'r-no-mate',
      eventId: 'evt-no-mate',
      teamId: 'team-green',
      team: { name: 'APEX Green', alias: 'Green' },
      teamName: 'APEX Green',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    })

    const res = mergeAndCollapseRegistrations(
      regs,
      [soloParticipation, noMateParticipation],
      'desc',
      NOW
    )

    const byId = new Map(res.items.map((item) => [item.key, item]))

    expect(byId.get('reg-reg-solo')).toMatchObject({
      outcome: 'SOLO_RACE',
      teamDisplayName: 'Solo Entry',
      teamFilterValue: null,
      iRacingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=3001',
    })
    expect(byId.get('reg-reg-no-mate')).toMatchObject({
      outcome: 'NO_SRG_TEAMMATE',
      teamDisplayName: 'Green',
      teamFilterValue: 'Green',
      iRacingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=3002',
    })
    expect(byId.get('reg-reg-dns')?.outcome).toBe('DNS')
    expect(byId.get('reg-reg-pending')).toMatchObject({
      outcome: 'PENDING_SYNC',
      withinSyncWindow: true,
    })
  })

  it('does NOT collapse 2 un-raced slots (DNS / Pending Sync) on the same event when no verified result exists', () => {
    const slot1 = makeReg({
      id: 'reg-s1',
      raceId: 'r-s1',
      resultOutcome: RegistrationOutcome.DNS,
    })
    const slot2 = makeReg({
      id: 'reg-s2',
      raceId: 'r-s2',
      resultOutcome: null,
      race: {
        ...slot1.race,
        id: 'r-s2',
        startTime: new Date('2026-12-08T04:00:00Z'),
        endTime: new Date('2026-12-08T08:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.PENDING,
      },
    })

    const res = mergeAndCollapseRegistrations([slot1, slot2], [], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(0)
    expect(res.items).toHaveLength(2)
    expect(res.items.map((i) => i.outcome)).toEqual(['PENDING_SYNC', 'DNS'])
  })

  it('preserves both slots as DNS with collapsedBackupCount === 0 on an un-raced multi-slot event with DNS + DNS', () => {
    const slot1 = makeReg({
      id: 'reg-dns-1',
      raceId: 'r-dns-1',
      resultOutcome: RegistrationOutcome.DNS,
    })
    const slot2 = makeReg({
      id: 'reg-dns-2',
      raceId: 'r-dns-2',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...slot1.race,
        id: 'r-dns-2',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
      },
    })

    const res = mergeAndCollapseRegistrations([slot1, slot2], [], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(0)
    expect(res.items).toHaveLength(2)
    expect(res.items.map((i) => i.outcome)).toEqual(['DNS', 'DNS'])
  })

  it('collapses an unused EXHAUSTED DNS backup slot into a sibling VERIFIED slot', () => {
    const racedSlot = makeReg({
      id: 'reg-ver-slot',
      raceId: 'r-ver-slot',
      resultOutcome: RegistrationOutcome.VERIFIED,
      teamId: 'team-red',
      team: { id: 'team-red', name: 'Red Racing', alias: 'Red' },
    })
    const backupDnsSlot = makeReg({
      id: 'reg-backup-dns',
      raceId: 'r-backup-dns',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...racedSlot.race,
        id: 'r-backup-dns',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
        resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
      },
    })
    const verifiedParticipation = makeParticipation({
      subsessionId: 9101,
      raceId: 'r-ver-slot',
      eventId: racedSlot.race.eventId,
      teamId: 'team-red',
      team: { name: 'Red Racing', alias: 'Red' },
    })

    const res = mergeAndCollapseRegistrations(
      [racedSlot, backupDnsSlot],
      [verifiedParticipation],
      'desc',
      NOW
    )

    expect(res.collapsedBackupCount).toBe(1)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      key: 'reg-reg-ver-slot',
      outcome: 'VERIFIED',
      collapsedBackupCount: 1,
    })
  })

  it('emits standalone result-only items for both qualifying and unregistered non-qualifying results', () => {
    const pQual = makeParticipation({
      subsessionId: 8001,
      raceId: null,
      eventId: null,
      eventName: 'Imported Classic',
      teamName: 'APEX Gold',
      team: null,
      source: RaceResultSource.ADMIN_IMPORT,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
    })
    const pNonQual = makeParticipation({
      subsessionId: 8002,
      raceId: 'r-unreg',
      eventId: 'evt-unreg',
      eventName: 'Ad-Hoc Team Entry',
      teamId: 'team-green',
      team: { name: 'Green', alias: 'Green' },
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    })

    const res = mergeAndCollapseRegistrations([], [pQual, pNonQual], 'desc', NOW)

    expect(res.items).toHaveLength(2)
    expect(res.items[0]).toMatchObject({
      kind: 'result-only',
      outcome: 'VERIFIED',
      teamDisplayName: 'APEX Gold',
      teamFilterValue: 'APEX Gold',
    })
    expect(res.items[1]).toMatchObject({
      kind: 'result-only',
      outcome: 'NO_SRG_TEAMMATE',
      teamDisplayName: 'Green',
      teamFilterValue: 'Green',
    })
  })

  it('preserves synced SRG team name for 1-driver SRG SOLO_ENTRY runs while using Solo Entry when rr.team and reg.team are null', () => {
    const srgSoloReg = makeReg({
      id: 'reg-srg-solo',
      raceId: 'r-srg-solo',
      teamId: null,
      team: null,
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      race: {
        id: 'r-srg-solo',
        eventId: 'evt-srg-solo',
        startTime: new Date('2026-12-07T08:00:00Z'),
        endTime: new Date('2026-12-07T10:00:00Z'),
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-srg-solo',
          name: 'GT Endurance Solo in SRG Team',
          track: 'Spa',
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
    })

    const srgSoloParticipation = makeParticipation({
      subsessionId: 8010,
      raceId: 'r-srg-solo',
      eventId: 'evt-srg-solo',
      teamId: 'team-carbon',
      team: { name: 'SRG - Carbon', alias: 'Carbon' },
      teamName: 'SRG - Carbon',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const pureSoloParticipation = makeParticipation({
      subsessionId: 8011,
      raceId: null,
      eventId: null,
      teamId: null,
      team: null,
      teamName: 'Team Alice',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const res = mergeAndCollapseRegistrations(
      [srgSoloReg],
      [srgSoloParticipation, pureSoloParticipation],
      'desc',
      NOW
    )

    const byKey = new Map(res.items.map((item) => [item.key, item]))
    expect(byKey.get('reg-reg-srg-solo')).toMatchObject({
      outcome: 'SOLO_RACE',
      teamDisplayName: 'Carbon',
      teamFilterValue: 'Carbon',
    })
    expect(byKey.get('result-rrd-8011')).toMatchObject({
      kind: 'result-only',
      outcome: 'SOLO_RACE',
      teamDisplayName: 'Solo Entry',
      teamFilterValue: null,
    })
  })

  it('does not consume a RaceResult in Pass 1 for an uncompleted registration (endTime > now)', () => {
    const regFutureEnd = makeReg({
      id: 'reg-early',
      raceId: 'r-early',
      race: {
        id: 'r-early',
        eventId: 'evt-early',
        startTime: new Date('2026-12-08T10:00:00Z'),
        endTime: new Date('2026-12-08T16:00:00Z'), // > NOW (overestimated duration)
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.PENDING,
        event: {
          id: 'evt-early',
          name: 'Early Finish Endurance',
          track: 'Monza',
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
    })
    const earlyResult = makeParticipation({
      subsessionId: 8003,
      raceId: 'r-early',
      eventId: 'evt-early',
      eventName: 'Early Finish Endurance',
      startTime: new Date('2026-12-08T10:00:00Z'),
    })

    const res = mergeAndCollapseRegistrations([regFutureEnd], [earlyResult], 'desc', NOW)

    expect(res.items).toHaveLength(2)
    expect(res.items.map((i) => i.outcome)).toEqual(
      expect.arrayContaining(['UPCOMING', 'VERIFIED'])
    )
  })

  it('preserves sibling VERIFIED fallback registration when another slot on the event matched a non-qualifying result', () => {
    const regSoloSlot = makeReg({
      id: 'reg-solo-slot',
      raceId: 'r-solo-slot',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        id: 'r-solo-slot',
        eventId: 'evt-mixed',
        startTime: new Date('2026-12-01T14:00:00Z'),
        endTime: new Date('2026-12-01T18:00:00Z'),
        teamsAssigned: false,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-mixed',
          name: 'Mixed Event',
          track: 'Spa',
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
    })
    const regVerifiedSlot = makeReg({
      id: 'reg-ver-slot',
      raceId: 'r-ver-slot',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        ...regSoloSlot.race,
        id: 'r-ver-slot',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
      },
    })
    const soloResult = makeParticipation({
      subsessionId: 8004,
      raceId: 'r-solo-slot',
      eventId: 'evt-mixed',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const res = mergeAndCollapseRegistrations(
      [regSoloSlot, regVerifiedSlot],
      [soloResult],
      'desc',
      NOW
    )

    expect(res.items).toHaveLength(2)
    expect(res.items.map((i) => i.outcome)).toEqual(
      expect.arrayContaining(['SOLO_RACE', 'VERIFIED'])
    )
  })

  it('collapses un-raced sibling slot with propagated #406 SOLO_RACE outcome into the matched Solo Race row', () => {
    const slot1 = makeReg({
      id: 'reg-slot-1',
      raceId: 'r-s1',
      resultOutcome: RegistrationOutcome.SOLO_RACE, // propagated by #406
      race: {
        id: 'r-s1',
        eventId: 'evt-solo-multi',
        startTime: new Date('2026-12-01T14:00:00Z'),
        endTime: new Date('2026-12-01T18:00:00Z'),
        teamsAssigned: false,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-solo-multi',
          name: 'Nurburgring Multi',
          track: 'Nürburgring',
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
    })
    const slot2 = makeReg({
      id: 'reg-slot-2',
      raceId: 'r-s2',
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      race: {
        ...slot1.race,
        id: 'r-s2',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
      },
    })
    const soloResult = makeParticipation({
      subsessionId: 8005,
      raceId: 'r-s2',
      eventId: 'evt-solo-multi',
      teamId: null,
      team: null,
      teamName: 'Alice Solo',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const res = mergeAndCollapseRegistrations([slot1, slot2], [soloResult], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(1)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      key: 'reg-reg-slot-2',
      outcome: 'SOLO_RACE',
      collapsedBackupCount: 1,
      iRacingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=8005',
    })
  })

  it('collapses unused backup DNS or propagated NO_SRG_TEAMMATE slot against matched INSUFFICIENT_SRG_DRIVERS result', () => {
    const slot1 = makeReg({
      id: 'reg-mate-1',
      raceId: 'r-m1',
      resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
      teamId: 'team-green',
      team: { id: 'team-green', name: 'APEX Green', alias: 'Green' },
      race: {
        id: 'r-m1',
        eventId: 'evt-mate-multi',
        startTime: new Date('2026-12-01T14:00:00Z'),
        endTime: new Date('2026-12-01T18:00:00Z'),
        teamsAssigned: true,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-mate-multi',
          name: 'Zolder Multi',
          track: 'Circuit Zolder',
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
    })
    const slot2 = makeReg({
      id: 'reg-mate-2',
      raceId: 'r-m2',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...slot1.race,
        id: 'r-m2',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
      },
    })
    const noMateResult = makeParticipation({
      subsessionId: 8006,
      raceId: 'r-m1',
      eventId: 'evt-mate-multi',
      teamId: 'team-green',
      team: { name: 'APEX Green', alias: 'Green' },
      teamName: 'APEX Green',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
    })

    const res = mergeAndCollapseRegistrations([slot1, slot2], [noMateResult], 'desc', NOW)

    expect(res.collapsedBackupCount).toBe(1)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      key: 'reg-reg-mate-1',
      outcome: 'NO_SRG_TEAMMATE',
      collapsedBackupCount: 1,
      iRacingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=8006',
    })
  })

  it('collapses backup slots for fallback-only SOLO_RACE and unconsumed result-only SOLO_ENTRY runs', () => {
    // Case A: Fallback-only (no RaceResult row) keeps primary SOLO_RACE and collapses sibling
    const fb1 = makeReg({
      id: 'reg-fb-1',
      raceId: 'r-fb1',
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      race: {
        id: 'r-fb1',
        eventId: 'evt-fb-solo',
        startTime: new Date('2026-12-01T10:00:00Z'),
        endTime: new Date('2026-12-01T14:00:00Z'),
        teamsAssigned: false,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-fb-solo',
          name: 'Fallback Solo Event',
          track: 'Monza',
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
    })
    const fb2 = makeReg({
      id: 'reg-fb-2',
      raceId: 'r-fb2',
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      race: {
        ...fb1.race,
        id: 'r-fb2',
        startTime: new Date('2026-12-02T10:00:00Z'),
        endTime: new Date('2026-12-02T14:00:00Z'),
      },
    })

    const fallbackRes = mergeAndCollapseRegistrations([fb1, fb2], [], 'desc', NOW)
    expect(fallbackRes.collapsedBackupCount).toBe(1)
    expect(fallbackRes.items).toHaveLength(1)
    expect(fallbackRes.items[0]).toMatchObject({
      key: 'reg-reg-fb-1',
      outcome: 'SOLO_RACE',
      collapsedBackupCount: 1,
    })

    // Case B: Timeslot-swapped SOLO_ENTRY matches one slot and collapses the unused backup slot
    const roSlot1 = makeReg({
      id: 'reg-ro-1',
      raceId: 'r-ro-1',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...fb1.race,
        id: 'r-ro-1',
        eventId: 'evt-ro-solo',
        startTime: new Date('2026-12-01T10:00:00Z'),
        endTime: new Date('2026-12-01T14:00:00Z'),
      },
    })
    const roSlot2 = makeReg({
      id: 'reg-ro-2',
      raceId: 'r-ro-2',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...fb1.race,
        id: 'r-ro-2',
        eventId: 'evt-ro-solo',
        startTime: new Date('2026-12-02T10:00:00Z'),
        endTime: new Date('2026-12-02T14:00:00Z'),
      },
    })
    const swappedSolo = makeParticipation({
      subsessionId: 8007,
      raceId: 'r-ro-3',
      eventId: 'evt-ro-solo',
      teamId: null,
      team: null,
      teamName: 'Solo Driver',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
      startTime: new Date('2026-12-02T12:00:00Z'),
    })
    const swappedRes = mergeAndCollapseRegistrations([roSlot1, roSlot2], [swappedSolo], 'desc', NOW)
    expect(swappedRes.collapsedBackupCount).toBe(1)
    expect(swappedRes.items).toHaveLength(1)
    expect(swappedRes.items[0]).toMatchObject({
      key: 'reg-reg-ro-2',
      outcome: 'SOLO_RACE',
      timeslotSwapped: true,
      collapsedBackupCount: 1,
    })
  })

  it('on mixed events (matched SOLO_ENTRY + fallback VERIFIED + DNS), keeps SOLO_RACE and VERIFIED, collapses DNS, and attaches backup count to VERIFIED', () => {
    const slotSolo = makeReg({
      id: 'reg-mix-1',
      raceId: 'r-mix-1',
      resultOutcome: RegistrationOutcome.SOLO_RACE,
      race: {
        id: 'r-mix-1',
        eventId: 'evt-mixed-3slot',
        startTime: new Date('2026-12-01T14:00:00Z'),
        endTime: new Date('2026-12-01T18:00:00Z'),
        teamsAssigned: false,
        resultsSyncStatus: ResultsSyncStatus.COMPLETE,
        event: {
          id: 'evt-mixed-3slot',
          name: 'Mixed 3-Slot Special',
          track: 'Spa',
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
    })
    const slotVerified = makeReg({
      id: 'reg-mix-2',
      raceId: 'r-mix-2',
      resultOutcome: RegistrationOutcome.VERIFIED,
      race: {
        ...slotSolo.race,
        id: 'r-mix-2',
        startTime: new Date('2026-12-02T14:00:00Z'),
        endTime: new Date('2026-12-02T18:00:00Z'),
      },
    })
    const slotDns = makeReg({
      id: 'reg-mix-3',
      raceId: 'r-mix-3',
      resultOutcome: RegistrationOutcome.DNS,
      race: {
        ...slotSolo.race,
        id: 'r-mix-3',
        startTime: new Date('2026-12-03T14:00:00Z'),
        endTime: new Date('2026-12-03T18:00:00Z'),
      },
    })
    const soloResult = makeParticipation({
      subsessionId: 8008,
      raceId: 'r-mix-1',
      eventId: 'evt-mixed-3slot',
      teamId: null,
      team: null,
      teamName: 'Solo Driver',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.SOLO_ENTRY,
    })

    const res = mergeAndCollapseRegistrations(
      [slotSolo, slotVerified, slotDns],
      [soloResult],
      'desc',
      NOW
    )

    expect(res.collapsedBackupCount).toBe(1)
    expect(res.items).toHaveLength(2)
    const byKey = new Map(res.items.map((item) => [item.key, item]))
    expect(byKey.get('reg-reg-mix-1')).toMatchObject({
      outcome: 'SOLO_RACE',
      collapsedBackupCount: 0,
    })
    expect(byKey.get('reg-reg-mix-2')).toMatchObject({
      outcome: 'VERIFIED',
      collapsedBackupCount: 1,
    })
  })
})

describe('filterRegistrationItems & getRegistrationOutcomeMeta', () => {
  it('filters by outcome group, search text, car class, and team and exposes available dropdown options', () => {
    const items = mergeAndCollapseRegistrations(
      [
        makeReg({
          id: 'r1',
          raceId: 'race-1',
          resultOutcome: RegistrationOutcome.VERIFIED,
          teamId: 'team-red',
          team: { id: 'team-red', name: 'Red Racing', alias: 'Red' },
        }),
        makeReg({
          id: 'r2',
          raceId: 'race-2',
          carClass: { id: 'cc-lmp2', shortName: 'LMP2', name: 'LMP2 Class' },
          resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
          teamId: 'team-green',
          team: { id: 'team-green', name: 'Green Performance', alias: 'Green' },
          race: {
            id: 'race-2',
            eventId: 'evt-2',
            startTime: new Date('2026-12-02T14:00:00Z'),
            endTime: new Date('2026-12-02T18:00:00Z'),
            teamsAssigned: true,
            resultsSyncStatus: ResultsSyncStatus.COMPLETE,
            event: {
              id: 'evt-2',
              name: 'Imola 6hr',
              track: 'Autodromo Enzo e Dino Ferrari',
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
        }),
        makeReg({
          id: 'r3',
          raceId: 'race-3',
          resultOutcome: RegistrationOutcome.DNS,
          race: {
            id: 'race-3',
            eventId: 'evt-3',
            startTime: new Date('2026-12-03T14:00:00Z'),
            endTime: new Date('2026-12-03T16:00:00Z'),
            teamsAssigned: false,
            resultsSyncStatus: ResultsSyncStatus.COMPLETE,
            event: {
              id: 'evt-3',
              name: 'Monza Sprint',
              track: 'Monza',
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
        }),
        makeReg({
          id: 'r3b',
          raceId: 'race-3b',
          resultOutcome: null,
          race: {
            id: 'race-3b',
            eventId: 'evt-3b',
            startTime: new Date('2026-12-04T14:00:00Z'),
            endTime: new Date('2026-12-04T16:00:00Z'),
            teamsAssigned: false,
            resultsSyncStatus: ResultsSyncStatus.EXHAUSTED,
            event: {
              id: 'evt-3b',
              name: 'Brands Exhausted Sprint',
              track: 'Brands Hatch',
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
        }),
        makeReg({
          id: 'r4',
          raceId: 'race-4',
          resultOutcome: null,
          race: {
            id: 'race-4',
            eventId: 'evt-4',
            startTime: new Date('2026-12-08T06:00:00Z'),
            endTime: new Date('2026-12-08T09:00:00Z'),
            teamsAssigned: false,
            resultsSyncStatus: ResultsSyncStatus.PENDING,
            event: {
              id: 'evt-4',
              name: 'Suzuka 3hr',
              track: 'Suzuka',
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
        }),
      ],
      [
        makeParticipation({
          subsessionId: 4001,
          raceId: 'race-1',
          eventId: 'evt-1',
          teamId: 'team-red',
          team: { name: 'Red Racing', alias: 'Red' },
        }),
        makeParticipation({
          subsessionId: 4002,
          raceId: 'race-2',
          eventId: 'evt-2',
          teamId: 'team-green',
          team: { name: 'Green Performance', alias: 'Green' },
          carClassName: 'LMP2',
          carClass: { shortName: 'LMP2', name: 'LMP2 Class' },
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        }),
      ],
      'desc',
      NOW
    ).items

    const nonQual = filterRegistrationItems(items, {
      outcome: 'non-qualifying',
      q: 'ferrari',
      carClass: 'LMP2',
      team: 'Green',
    })
    expect(nonQual.availableCarClasses).toEqual(['GT3', 'LMP2'])
    expect(nonQual.availableTeams).toEqual(['Green', 'Red'])
    expect(nonQual.filteredItems).toHaveLength(1)
    expect(nonQual.filteredItems[0].key).toBe('reg-r2')

    const didNotRace = filterRegistrationItems(items, {
      outcome: 'did-not-race',
      q: '',
      carClass: '',
      team: '',
    }).filteredItems
    expect(didNotRace).toHaveLength(2)
    expect(didNotRace.map((item) => item.key)).toEqual(['reg-r3b', 'reg-r3'])
    expect(didNotRace.every((item) => item.outcome === 'DNS')).toBe(true)

    expect(
      filterRegistrationItems(items, { outcome: 'pending', q: '', carClass: '', team: '' })
        .filteredItems
    ).toHaveLength(1)
  })

  it('produces generic white-label tooltips and non-counted labels by default when clubName is unset', () => {
    const verifiedMeta = getRegistrationOutcomeMeta('VERIFIED', {
      teamSwapped: true,
      registeredTeamName: 'Blue',
      verifiedTeamName: 'Red',
      timeslotSwapped: true,
      collapsedBackupCount: 2,
    })
    expect(verifiedMeta.label).toBe('Verified Result')
    expect(verifiedMeta.tooltip).toContain(
      'Eligible team race result — counted toward team participation.'
    )
    expect(verifiedMeta.tooltip).not.toContain('SRG')
    expect(verifiedMeta.tooltip).toContain('Blue')
    expect(verifiedMeta.tooltip).toContain('Red')
    expect(verifiedMeta.tooltip).toContain('different timeslot')
    expect(verifiedMeta.tooltip).toContain('2 backup')

    const soloMeta = getRegistrationOutcomeMeta('SOLO_RACE', { collapsedBackupCount: 1 })
    expect(soloMeta.label).toBe('Solo Race')
    expect(soloMeta.tooltip).toContain(
      'Not counted toward team participation — solo race entry (requires a team race with at least 2 club drivers).'
    )
    expect(soloMeta.tooltip).not.toContain('SRG')
    expect(soloMeta.tooltip).toContain('1 backup availability timeslot')

    const noMateMeta = getRegistrationOutcomeMeta('NO_SRG_TEAMMATE', { collapsedBackupCount: 2 })
    expect(noMateMeta.label).toBe('No Club Teammate')
    expect(noMateMeta.tooltip).toContain(
      'Not counted toward team participation — team race had fewer than 2 club drivers (stored for reference).'
    )
    expect(noMateMeta.tooltip).not.toContain('SRG')
    expect(noMateMeta.tooltip).toContain('2 backup availability timeslots')

    const dnsMeta = getRegistrationOutcomeMeta('DNS')
    expect(dnsMeta.label).toBe('Did Not Race')
    expect(dnsMeta.tone).toBe('muted')
    expect(dnsMeta.tooltip).toContain('Not counted toward team participation')
    expect(dnsMeta.tooltip).not.toContain('SRG')
    expect(dnsMeta.tooltip).toContain('did not race')

    const pendingMeta = getRegistrationOutcomeMeta('PENDING_SYNC', { withinSyncWindow: true })
    expect(pendingMeta.label).toBe('Pending Sync')
    expect(pendingMeta.tooltip).toContain('Not yet counted toward team participation')
    expect(pendingMeta.tooltip).not.toContain('SRG')
    expect(pendingMeta.tooltip).toContain('24-hour')
  })

  it('uses configured clubName in outcome labels and tooltips when provided', () => {
    const verifiedMeta = getRegistrationOutcomeMeta('VERIFIED', { clubName: '  SRG  ' })
    expect(verifiedMeta.tooltip).toContain(
      'Eligible team race result — counted toward SRG team participation.'
    )

    const soloMeta = getRegistrationOutcomeMeta('SOLO_RACE', { clubName: 'SRG' })
    expect(soloMeta.tooltip).toContain(
      'Not counted toward SRG team participation — solo race entry (requires a team race with at least 2 SRG drivers).'
    )

    const noMateMeta = getRegistrationOutcomeMeta('NO_SRG_TEAMMATE', { clubName: 'Apex' })
    expect(noMateMeta.label).toBe('No Apex Teammate')
    expect(noMateMeta.tooltip).toContain(
      'Not counted toward Apex team participation — team race had fewer than 2 Apex drivers (stored for reference).'
    )

    const dnsMeta = getRegistrationOutcomeMeta('DNS', { clubName: 'Apex' })
    expect(dnsMeta.tooltip).toContain('Not counted toward Apex team participation')

    const pendingMeta = getRegistrationOutcomeMeta('PENDING_SYNC', {
      withinSyncWindow: false,
      clubName: 'Apex',
    })
    expect(pendingMeta.tooltip).toContain('Not yet counted toward Apex team participation')
  })

  it('resolves aliased classes and legacy unlinked RaceResult carClassNames, combines filter options, and exposes hover titles', () => {
    const aliasLookup = new Map([['imsa23', { name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' }]])
    const reg = makeReg({
      id: 'reg-alias',
      raceId: 'race-alias',
      carClass: { id: 'cc-gt3-25', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
      race: {
        id: 'race-alias',
        eventId: 'evt-alias',
        startTime: new Date('2026-12-20T14:00:00Z'),
        endTime: new Date('2026-12-20T18:00:00Z'),
        teamsAssigned: false,
        event: {
          id: 'evt-alias',
          name: 'Daytona 24h',
          track: 'Daytona',
          trackConfig: null,
          discordTeamsThreadId: null,
          carClasses: [],
          races: [],
          durationMins: 1440,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
        },
      },
    })
    const legacyParticipation = makeParticipation({
      id: 'p-legacy',
      subsessionId: 9001,
      raceId: null,
      eventId: null,
      carClass: null,
      carClassName: 'IMSA23',
      eventName: 'Sebring 12h 2023',
      trackName: 'Sebring',
    })

    const merged = mergeAndCollapseRegistrations(
      [reg],
      [legacyParticipation],
      'desc',
      NOW,
      aliasLookup
    )

    expect(merged.items).toHaveLength(2)
    expect(merged.items.map((item) => [item.carClassName, item.carClassHoverTitle])).toEqual([
      ['GT3', 'GT3 2025'],
      ['GT3', 'IMSA23'],
    ])

    const filtered = filterRegistrationItems(merged.items, {
      outcome: 'all',
      q: '',
      carClass: 'GT3',
      team: '',
    })
    expect(filtered.availableCarClasses).toEqual(['GT3'])
    expect(filtered.filteredItems).toHaveLength(2)

    const searchByOriginal = filterRegistrationItems(merged.items, {
      outcome: 'all',
      q: 'IMSA23',
      carClass: '',
      team: '',
    })
    expect(searchByOriginal.filteredItems).toHaveLength(1)
    expect(searchByOriginal.filteredItems[0].eventName).toBe('Sebring 12h 2023')

    // Backward-compatible ?carClass=IMSA23 bookmark resolves to combined alias 'GT3'
    const byOriginalBookmark = filterRegistrationItems(merged.items, {
      outcome: 'all',
      q: '',
      carClass: 'IMSA23',
      team: '',
    })
    expect(byOriginalBookmark.resolvedCarClass).toBe('GT3')
    expect(byOriginalBookmark.filteredItems).toHaveLength(2)
  })
})
