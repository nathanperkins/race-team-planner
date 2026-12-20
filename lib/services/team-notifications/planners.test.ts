import { describe, expect, it } from 'vitest'
import {
  buildCurrentSnapshot,
  buildStillRegisteredCountByRegId,
  collectDroppedUserIds,
  computeEffectiveDrops,
  planAssignmentEventAndNotifications,
  planAssignmentEventThreadResult,
  planAssignmentRaceTeamUpdates,
  planAssignmentTeamThreads,
  shouldPersistAssignmentSnapshot,
} from './assignment-planner'
import {
  aggregateBulkRefreshResult,
  buildBulkMainEventThreadUrl,
  buildBulkTeamNameCounts,
  discoverBulkRefreshTargets,
  evaluateBulkTeamRefreshOutcome,
  planBulkTeamThreadRefresh,
} from './bulk-refresh-planner'
import {
  buildMergeCrossLinkMessage,
  classifyMergeTeamRefreshOutcome,
  computeMergeEventThreadName,
  discoverMergeRefreshTargets,
  mergeCasEventTeamThreads,
  patchMergeEventRaces,
  planMergeRaceTeamRefreshes,
  resolveMergeDroppedRedirect,
} from './merge-refresh-planner'
import {
  buildEventTimeslots,
  buildTeamsFromRegistrations,
  extractSnapshotTeamIds,
  getDiscordAccountId,
  getPreferredRating,
  planEventDiscussionPersistence,
  planEventDiscussionThreadRefresh,
} from './roster-planner'
import type {
  DroppedMergeDiscordThread,
  DroppedRegistrationSnapshot,
  EventThreadRaceTeam,
  EventThreadRegistration,
  RaceAssignmentData,
  RaceAssignmentRegistration,
  RefreshEventData,
  RefreshRaceData,
  TeamRecord,
} from './types'

const BASE_TIME = new Date('2026-07-11T12:00:00Z')
const LATER_TIME = new Date('2026-07-11T18:00:00Z')
const GUILD_ID = '111111111111111111'
const EVENT_THREAD_ID = '222222222222222222'
const TEAM_THREAD_A = '333333333333333333'
const TEAM_THREAD_B = '444444444444444444'
const TEAM_THREAD_NEW = '555555555555555555'
const DROPPED_THREAD_1 = '666666666666666666'
const DROPPED_THREAD_2 = '777777777777777777'

function makeRaceTeam(overrides: Partial<EventThreadRaceTeam> = {}): EventThreadRaceTeam {
  return {
    id: 'rt-1',
    teamId: 'team-1',
    carClassId: 'cc-gt3',
    discordThreadId: TEAM_THREAD_A,
    discordMainMessageId: 'msg-1',
    iracePlanUrl: null,
    team: { id: 'team-1', name: 'Apex Racing', alias: 'Apex' },
    carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null },
    ...overrides,
  }
}

function makeAssignmentReg(
  overrides: Partial<RaceAssignmentRegistration> = {}
): RaceAssignmentRegistration {
  return {
    id: 'reg-1',
    teamId: 'team-1',
    carClassId: 'cc-gt3',
    userId: 'user-1',
    manualDriverId: null,
    team: { id: 'team-1', name: 'Apex Racing', alias: 'Apex' },
    carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: null },
    user: {
      name: 'Alice',
      accounts: [{ providerAccountId: 'discord-alice' }],
      racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2500 }],
    },
    manualDriver: null,
    ...overrides,
  }
}

function makeAssignmentData(overrides: Partial<RaceAssignmentData> = {}): RaceAssignmentData {
  return {
    raceWithEvent: {
      id: 'race-1',
      startTime: BASE_TIME,
      teamsAssigned: true,
      discordTeamsSnapshot: null,
      raceTeams: [makeRaceTeam()],
      event: {
        id: 'evt-1',
        name: 'Daytona 24',
        track: 'Daytona',
        trackConfig: 'Road Course',
        durationMins: 1440,
        tempValue: 75,
        precipChance: 10,
        sportingRuleset: null,
        discordTeamsThreadId: EVENT_THREAD_ID,
        discordMainMessageId: 'evt-msg-1',
        discordTeamThreads: null,
        carClasses: [{ name: 'GT3 Class', shortName: 'GT3' }],
        customCarClasses: ['Hypercar'],
      },
    },
    registrations: [makeAssignmentReg()],
    allTeams: [{ id: 'team-1', name: 'Apex Racing', alias: 'Apex' }],
    siblingRaces: [],
    siblingRaceRegistrations: [],
    ...overrides,
  }
}

function makeRefreshRace(overrides: Partial<RefreshRaceData> = {}): RefreshRaceData {
  return {
    id: 'race-1',
    startTime: BASE_TIME,
    discordTeamsSnapshot: null,
    raceTeams: [makeRaceTeam()],
    registrations: [makeAssignmentReg()],
    ...overrides,
  }
}

function makeRefreshEvent(overrides: Partial<RefreshEventData> = {}): RefreshEventData {
  return {
    id: 'evt-1',
    name: 'Daytona 24',
    startTime: BASE_TIME,
    endTime: LATER_TIME,
    track: 'Daytona',
    trackConfig: 'Road Course',
    durationMins: 1440,
    tempValue: 75,
    precipChance: 10,
    sportingRuleset: null,
    discordTeamsThreadId: EVENT_THREAD_ID,
    discordMainMessageId: 'evt-msg-1',
    discordTeamThreads: null,
    carClasses: [{ name: 'GT3 Class', shortName: 'GT3' }],
    customCarClasses: [],
    races: [makeRefreshRace()],
    ...overrides,
  }
}

describe('roster-planner', () => {
  it('extractSnapshotTeamIds handles structured entries, legacy strings, and invalid inputs', () => {
    expect(extractSnapshotTeamIds(null)).toEqual([])
    expect(extractSnapshotTeamIds('bad')).toEqual([])
    expect(extractSnapshotTeamIds(['team-1'])).toEqual([])
    expect(
      extractSnapshotTeamIds({
        r1: 'team-legacy',
        r2: { teamId: 'team-struct', driverName: 'Alice' },
        r3: { teamId: null, driverName: 'Bob' },
        r4: null,
      })
    ).toEqual(['team-legacy', 'team-struct'])
  })

  it('getPreferredRating and getDiscordAccountId pick the preferred records', () => {
    expect(getPreferredRating(null)).toBeNull()
    expect(getPreferredRating([])).toBeNull()
    expect(
      getPreferredRating([
        { categoryId: 1, category: 'Oval', irating: 1200 },
        { categoryId: 2, category: 'Sports Car', irating: 2100 },
      ])
    ).toBe(2100)
    expect(
      getPreferredRating([
        { categoryId: 2, category: 'Sports Car', irating: 2100 },
        { categoryId: 5, category: 'Formula', irating: 3200 },
      ])
    ).toBe(3200)

    expect(getDiscordAccountId(undefined)).toBeUndefined()
    expect(getDiscordAccountId([{ provider: 'github', providerAccountId: 'gh-1' }])).toBeUndefined()
    expect(getDiscordAccountId([{ providerAccountId: 'd-legacy' }])).toBe('d-legacy')
    expect(
      getDiscordAccountId([
        { provider: 'github', providerAccountId: 'gh-1' },
        { provider: 'discord', providerAccountId: 'd-2' },
      ])
    ).toBe('d-2')
  })

  it('buildTeamsFromRegistrations seeds empty canonical slots, overrides carClass, computes avgSof, and sorts', () => {
    const emptyRaceTeam = makeRaceTeam({
      id: 'rt-empty',
      teamId: 'team-z',
      discordThreadId: null,
      team: { id: 'team-z', name: 'Zulu Squad', alias: null },
      carClass: { id: 'cc-lmp2', name: 'LMP2', shortName: 'LMP2', alias: 'P2' },
    })
    const activeRaceTeam = makeRaceTeam({
      id: 'rt-active',
      teamId: 'team-a',
      discordThreadId: TEAM_THREAD_A,
      team: { id: 'team-a', name: 'Alpha Motorsports', alias: 'Alpha' },
      carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', alias: 'GT3 Pro' },
    })
    const registrations: EventThreadRegistration[] = [
      makeAssignmentReg({
        id: 'reg-zoe',
        teamId: 'team-a',
        carClass: { id: 'cc-wrong', name: 'Wrong Class', shortName: 'WRG', alias: null },
        user: {
          name: 'Zoe',
          accounts: [{ providerAccountId: 'd-zoe' }],
          racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 3000 }],
        },
      }),
      makeAssignmentReg({
        id: 'reg-bob',
        teamId: 'team-a',
        user: null,
        manualDriver: { name: 'Bob', irating: 2000 },
      }),
      makeAssignmentReg({
        id: 'reg-unassigned-2',
        teamId: null,
        team: null,
        user: { name: 'Uma', accounts: [], racerStats: [] },
      }),
      makeAssignmentReg({
        id: 'reg-unassigned-1',
        teamId: null,
        team: null,
        user: { name: 'Aaron', accounts: [], racerStats: [] },
      }),
    ]

    const { teamsList, unassigned } = buildTeamsFromRegistrations(
      registrations,
      { 'team-z': TEAM_THREAD_B },
      GUILD_ID,
      [emptyRaceTeam, activeRaceTeam]
    )

    expect(teamsList.map((t) => t.name)).toEqual(['Alpha', 'Zulu Squad'])
    expect(teamsList[0].carClassName).toBe('GT3 Pro')
    expect(teamsList[0].avgSof).toBe(2500)
    expect(teamsList[0].members.map((m) => m.name)).toEqual(['Bob', 'Zoe'])
    expect(teamsList[0].members[0].carClass).toBe('GT3 Pro')
    expect(teamsList[0].members[1].carClass).toBe('GT3 Pro')
    expect(teamsList[0].threadUrl).toBe(`https://discord.com/channels/${GUILD_ID}/${TEAM_THREAD_A}`)

    expect(teamsList[1].members).toEqual([])
    expect(teamsList[1].avgSof).toBeUndefined()
    expect(teamsList[1].carClassName).toBe('P2')
    expect(teamsList[1].threadUrl).toBe(`https://discord.com/channels/${GUILD_ID}/${TEAM_THREAD_B}`)

    expect(unassigned.map((u) => u.name)).toEqual(['Aaron', 'Uma'])
  })

  it('buildEventTimeslots sorts races chronologically and resolves per-race thread URLs', () => {
    const timeslots = buildEventTimeslots(
      [
        {
          id: 'race-2',
          startTime: LATER_TIME,
          registrations: [],
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: null })],
        },
        {
          id: 'race-1',
          startTime: BASE_TIME,
          registrations: [makeAssignmentReg({ teamId: 'team-1' })],
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: TEAM_THREAD_A })],
        },
      ],
      { 'race-2': { 'team-1': TEAM_THREAD_B } },
      GUILD_ID
    )

    expect(timeslots.map((ts) => ts.raceStartTime)).toEqual([BASE_TIME, LATER_TIME])
    expect(timeslots[0].teams[0].threadUrl).toBe(
      `https://discord.com/channels/${GUILD_ID}/${TEAM_THREAD_A}`
    )
    expect(timeslots[1].teams[0].threadUrl).toBe(
      `https://discord.com/channels/${GUILD_ID}/${TEAM_THREAD_B}`
    )
    expect(timeslots[0].unassigned).toBeUndefined()
  })

  it('planEventDiscussionThreadRefresh validates updateOnly and resolves previousMainMessageId & URL', () => {
    const baseEvent = makeRefreshEvent({
      customCarClasses: ['GT3', 'LMP2'],
    })

    expect(
      planEventDiscussionThreadRefresh({
        options: { eventId: 'evt-1', updateOnly: true, existingThreadId: '   ' },
        eventData: { ...baseEvent, discordTeamsThreadId: null },
        races: [],
        baseUrl: 'https://planner.example.com',
      })
    ).toEqual({ skip: true, error: 'No linked event thread found' })

    expect(
      planEventDiscussionThreadRefresh({
        options: { eventId: 'evt-1', updateOnly: true, existingThreadId: 'bad/id?x=1' },
        eventData: baseEvent,
        races: [],
        baseUrl: 'https://planner.example.com',
      })
    ).toEqual({ skip: true, error: 'Invalid Discord thread ID' })

    const mismatchedPlan = planEventDiscussionThreadRefresh({
      options: { eventId: 'evt-1', existingThreadId: TEAM_THREAD_NEW },
      eventData: baseEvent,
      races: baseEvent.races,
      baseUrl: 'https://planner.example.com',
      guildId: GUILD_ID,
    })
    expect(mismatchedPlan.skip).toBe(false)
    if (!mismatchedPlan.skip) {
      expect(mismatchedPlan.previousMainMessageId).toBeNull()
      expect(mismatchedPlan.payload.raceUrl).toBe(
        'https://planner.example.com/events?eventId=evt-1'
      )
      expect(mismatchedPlan.payload.carClasses).toEqual(['GT3', 'LMP2'])
    }

    const noThreadCreatePlan = planEventDiscussionThreadRefresh({
      options: {
        eventId: 'evt-1',
        updateOnly: false,
        existingThreadId: null,
        existingMainMessageId: 'explicit-msg',
      },
      eventData: { ...baseEvent, discordTeamsThreadId: null, discordMainMessageId: null },
      races: [],
      baseUrl: 'https://planner.example.com',
    })
    expect(noThreadCreatePlan.skip).toBe(false)
    if (!noThreadCreatePlan.skip) {
      expect(noThreadCreatePlan.previousThreadId).toBeNull()
      expect(noThreadCreatePlan.previousMainMessageId).toBe('explicit-msg')
      expect(noThreadCreatePlan.payload.threadId).toBeUndefined()
      expect(noThreadCreatePlan.payload.mainMessageId).toBe('explicit-msg')
      expect(noThreadCreatePlan.payload.updateOnly).toBeUndefined()
    }
  })

  it('planEventDiscussionPersistence resets mainMessageId to null on replacement and preserves on reuse', () => {
    const replaced = planEventDiscussionPersistence({
      previousThreadId: EVENT_THREAD_ID,
      previousMainMessageId: 'old-msg',
      storedThreadId: EVENT_THREAD_ID,
      storedMainMessageId: 'old-msg',
      resultThreadId: TEAM_THREAD_NEW,
    })
    expect(replaced).toEqual({
      createdOrReplaced: true,
      nextMainMessageId: null,
      threadIdChanged: true,
      mainMessageIdChanged: true,
      shouldPersist: true,
      updateData: {
        discordTeamsThreadId: TEAM_THREAD_NEW,
        discordMainMessageId: null,
      },
    })

    const reused = planEventDiscussionPersistence({
      previousThreadId: EVENT_THREAD_ID,
      previousMainMessageId: 'old-msg',
      storedThreadId: EVENT_THREAD_ID,
      storedMainMessageId: 'old-msg',
      resultThreadId: EVENT_THREAD_ID,
    })
    expect(reused).toEqual({
      createdOrReplaced: false,
      nextMainMessageId: 'old-msg',
      threadIdChanged: false,
      mainMessageIdChanged: false,
      shouldPersist: false,
      updateData: {},
    })

    const driftedWithExplicitMsg = planEventDiscussionPersistence({
      previousThreadId: EVENT_THREAD_ID,
      previousMainMessageId: 'old-msg',
      storedThreadId: 'stale-db-thread',
      storedMainMessageId: 'old-msg',
      resultThreadId: EVENT_THREAD_ID,
      resultMainMessageId: 'new-explicit-msg',
    })
    expect(driftedWithExplicitMsg).toEqual({
      createdOrReplaced: false,
      nextMainMessageId: 'new-explicit-msg',
      threadIdChanged: true,
      mainMessageIdChanged: true,
      shouldPersist: true,
      updateData: {
        discordTeamsThreadId: EVENT_THREAD_ID,
        discordMainMessageId: 'new-explicit-msg',
      },
    })

    const reusedExplicitNull = planEventDiscussionPersistence({
      previousThreadId: EVENT_THREAD_ID,
      previousMainMessageId: 'old-msg',
      storedThreadId: EVENT_THREAD_ID,
      storedMainMessageId: 'old-msg',
      resultThreadId: EVENT_THREAD_ID,
      resultMainMessageId: null,
    })
    expect(reusedExplicitNull).toEqual({
      createdOrReplaced: false,
      nextMainMessageId: null,
      threadIdChanged: false,
      mainMessageIdChanged: true,
      shouldPersist: true,
      updateData: {
        discordMainMessageId: null,
      },
    })
  })
})

describe('assignment-planner', () => {
  it('buildCurrentSnapshot resolves teamId fallback, driver name fallback, and car class display name', () => {
    const snapshot = buildCurrentSnapshot([
      makeAssignmentReg({
        id: 'reg-team-id',
        teamId: 'team-1',
        team: { id: 'team-other', name: 'Other', alias: null },
        carClass: { id: 'cc-1', name: 'GT3 Full', shortName: 'GT3', alias: 'GT3 Pro' },
        user: { name: 'Alice', accounts: [], racerStats: [] },
      }),
      makeAssignmentReg({
        id: 'reg-team-rel',
        teamId: null,
        team: { id: 'team-2', name: 'Bravo', alias: null },
        carClass: { id: 'cc-2', name: 'LMP2', shortName: null, alias: null },
        user: null,
        manualDriver: { name: 'Manual Dan', irating: 1800 },
      }),
      makeAssignmentReg({
        id: 'reg-fallback',
        teamId: null,
        team: null,
        carClass: { id: 'cc-3', name: 'Porsche Cup', shortName: 'PCup', alias: null },
        user: null,
        manualDriver: null,
      }),
    ])

    expect(snapshot).toEqual({
      'reg-team-id': {
        teamId: 'team-1',
        driverName: 'Alice',
        carClassId: 'cc-1',
        carClassName: 'GT3 Pro',
      },
      'reg-team-rel': {
        teamId: 'team-2',
        driverName: 'Manual Dan',
        carClassId: 'cc-2',
        carClassName: 'LMP2',
      },
      'reg-fallback': {
        teamId: null,
        driverName: 'Driver',
        carClassId: 'cc-3',
        carClassName: 'PCup',
      },
    })
  })

  it('computeEffectiveDrops filters by id, non-null userId, or non-null manualDriverId', () => {
    const regs = [
      makeAssignmentReg({ id: 'reg-keep', userId: 'u-readded', manualDriverId: null }),
      makeAssignmentReg({ id: 'reg-manual', userId: null, manualDriverId: 'm-readded' }),
      makeAssignmentReg({ id: 'reg-exact', userId: null, manualDriverId: null }),
    ]
    const drops: DroppedRegistrationSnapshot[] = [
      {
        id: 'd-1',
        userId: 'u-readded',
        manualDriverId: null,
        teamId: 'team-1',
        teamName: 'Apex',
        driverName: 'Readded User',
      },
      {
        id: 'd-2',
        userId: null,
        manualDriverId: 'm-readded',
        teamId: 'team-1',
        teamName: 'Apex',
        driverName: 'Readded Manual',
      },
      {
        id: 'reg-exact',
        userId: null,
        manualDriverId: null,
        teamId: null,
        teamName: null,
        driverName: 'Exact ID',
      },
      {
        id: 'd-real',
        userId: null,
        manualDriverId: null,
        teamId: 'team-1',
        teamName: 'Apex',
        driverName: 'Real Manual Drop',
      },
    ]

    const effective = computeEffectiveDrops(regs, drops)
    expect(effective.map((d) => d.id)).toEqual(['d-real'])
    expect(
      collectDroppedUserIds([
        ...effective,
        {
          id: 'd-u',
          userId: 'u-dropped',
          manualDriverId: null,
          teamId: null,
          teamName: null,
          driverName: 'Dropped User',
        },
      ])
    ).toEqual(['u-dropped'])

    const counts = buildStillRegisteredCountByRegId(
      [
        {
          id: 'd-u',
          userId: 'u-dropped',
          manualDriverId: null,
          teamId: null,
          teamName: null,
          driverName: 'Dropped User',
        },
      ],
      [{ userId: 'u-dropped' }, { userId: 'u-dropped' }, { userId: null }]
    )
    expect(counts.get('d-u')).toBe(2)
  })

  it('planAssignmentTeamThreads plans activeTeamPlans and preserves emptied threads with snapshot carClass fallback and path raceUrl', () => {
    const activeData = makeAssignmentData({
      registrations: [
        makeAssignmentReg({
          id: 'reg-a1',
          teamId: 'team-1',
          user: {
            name: 'Alice',
            accounts: [{ providerAccountId: 'discord-alice' }],
            racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2500 }],
          },
        }),
        makeAssignmentReg({
          id: 'reg-a2',
          teamId: 'team-1',
          user: {
            name: 'Bob',
            accounts: [],
            racerStats: [],
          },
        }),
        makeAssignmentReg({
          id: 'reg-b1',
          teamId: 'team-2',
          team: { id: 'team-2', name: 'Bravo Squad', alias: null },
          user: {
            name: 'Cara',
            accounts: [{ providerAccountId: 'discord-cara' }],
            racerStats: [],
          },
        }),
      ],
      raceWithEvent: {
        ...makeAssignmentData().raceWithEvent,
        raceTeams: [
          makeRaceTeam({
            teamId: 'team-1',
            discordThreadId: TEAM_THREAD_A,
            discordMainMessageId: 'msg-match',
            iracePlanUrl: 'https://iraceplan.com/plan/1',
          }),
          makeRaceTeam({
            id: 'rt-2',
            teamId: 'team-2',
            discordThreadId: null,
            discordMainMessageId: 'msg-mismatch',
            team: { id: 'team-2', name: 'Bravo Squad', alias: null },
          }),
        ],
        event: {
          ...makeAssignmentData().raceWithEvent.event,
          sportingRuleset: 'IMSA 2026',
          discordTeamThreads: {
            'race-1': { 'team-2': TEAM_THREAD_B },
          },
        },
      },
    })

    const activePlan = planAssignmentTeamThreads({
      data: activeData,
      actorName: 'Race Admin',
      baseUrl: 'https://planner.example.com',
      guildId: GUILD_ID,
    })
    expect(activePlan.activeTeamPlans).toHaveLength(2)
    const team1Plan = activePlan.activeTeamPlans.find((p) => p.teamId === 'team-1')
    const team2Plan = activePlan.activeTeamPlans.find((p) => p.teamId === 'team-2')
    expect(team1Plan?.memberDiscordIds).toEqual(['discord-alice'])
    expect(team1Plan?.payload.existingMainMessageId).toBe('msg-match')
    expect(team1Plan?.payload.iracePlanUrl).toBe('https://iraceplan.com/plan/1')
    expect(team1Plan?.payload.sportingRuleset).toBe('IMSA 2026')
    expect(team2Plan?.memberDiscordIds).toEqual(['discord-cara'])
    expect(team2Plan?.payload.existingMainMessageId).toBeNull()
    expect(team2Plan?.payload.sportingRuleset).toBe('IMSA 2026')

    const data = makeAssignmentData({
      registrations: [],
      allTeams: [
        { id: 'team-1', name: 'Apex Racing', alias: 'Apex' },
        { id: 'team-legacy', name: 'Legacy Squad', alias: null },
      ],
      raceWithEvent: {
        ...makeAssignmentData().raceWithEvent,
        discordTeamsSnapshot: {
          'old-reg': { teamId: 'team-legacy', driverName: 'Old Driver', carClassName: 'LMP3' },
        },
        raceTeams: [
          makeRaceTeam({
            teamId: 'team-1',
            discordThreadId: TEAM_THREAD_A,
            discordMainMessageId: 'msg-a',
            carClass: { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3' },
          }),
        ],
        event: {
          ...makeAssignmentData().raceWithEvent.event,
          discordTeamThreads: {
            'race-1': {
              'team-legacy': TEAM_THREAD_B,
              'team-deleted': '999999999999999999',
            },
          },
        },
      },
    })

    const plan = planAssignmentTeamThreads({
      data,
      actorName: 'Admin',
      baseUrl: 'https://planner.example.com',
      guildId: GUILD_ID,
    })

    expect(plan.raceUrl).toBe('https://planner.example.com/events/evt-1')
    expect(plan.activeTeamPlans).toEqual([])
    expect(plan.emptiedTeamPlans).toHaveLength(2)
    const emptiedTeam1 = plan.emptiedTeamPlans.find((p) => p.teamId === 'team-1')
    expect(emptiedTeam1?.payload.carClassName).toBe('GT3')
    expect(emptiedTeam1?.payload.existingMainMessageId).toBe('msg-a')
    expect(emptiedTeam1?.payload.members).toEqual([])
    expect(emptiedTeam1?.payload.memberDiscordIds).toEqual([])
    expect(
      plan.emptiedTeamPlans.find((p) => p.teamId === 'team-legacy')?.payload.carClassName
    ).toBe('LMP3')
    expect(
      plan.emptiedTeamPlans.find((p) => p.teamId === 'team-legacy')?.payload.existingMainMessageId
    ).toBeNull()
  })

  it('suppresses event-thread mentions and skips snapshot on empty first assignment, and reports sorted drops on first save', () => {
    const data = makeAssignmentData({ registrations: [] })
    const planned = planAssignmentEventAndNotifications({
      data,
      currentSnapshot: {},
      normalizedPreviousSnapshot: null,
      effectiveDrops: [],
      stillRegisteredCountByRegId: new Map(),
      teamThreads: {},
      teamMainMessageIds: {},
      clearedThreadTeamIds: new Set(),
      raceUrl: 'https://planner.example.com/events/evt-1',
      guildId: GUILD_ID,
    })

    expect(planned.isFirstAssignment).toBe(true)
    expect(planned.eventThreadPayload.mentionRegistrationIds).toEqual([])
    expect(planned.rosterChangesForNotification).toBeUndefined()
    expect(shouldPersistAssignmentSnapshot(true, 0)).toBe(false)
    expect(shouldPersistAssignmentSnapshot(true, 1)).toBe(true)
    expect(shouldPersistAssignmentSnapshot(false, 0)).toBe(true)

    const firstSaveWithDrops = planAssignmentEventAndNotifications({
      data,
      currentSnapshot: {},
      normalizedPreviousSnapshot: null,
      effectiveDrops: [
        {
          id: 'drop-z',
          userId: 'u-z',
          manualDriverId: null,
          teamId: 'team-1',
          teamName: 'Apex',
          driverName: 'Zara',
          carClassName: 'GT3',
        },
        {
          id: 'drop-a',
          userId: 'u-a',
          manualDriverId: null,
          teamId: null,
          teamName: null,
          driverName: 'Aaron',
          carClassName: 'Unknown',
        },
      ],
      stillRegisteredCountByRegId: new Map([
        ['drop-z', 2],
        ['drop-a', 0],
      ]),
      teamThreads: {},
      teamMainMessageIds: {},
      clearedThreadTeamIds: new Set(),
      raceUrl: 'https://planner.example.com/events/evt-1',
      guildId: GUILD_ID,
    })

    expect(firstSaveWithDrops.rosterChangesForNotification).toEqual([
      {
        type: 'dropped',
        driverName: 'Aaron',
        fromTeam: 'Unassigned',
        stillRegisteredCount: 0,
      },
      {
        type: 'dropped',
        driverName: 'Zara',
        fromTeam: 'Apex',
        stillRegisteredCount: 2,
        carClassName: 'GT3',
      },
    ])
  })

  it('plans subsequent-save roster changes, event/team mentions, effectiveDrops merge, and sibling timeslots', () => {
    const regMoved = makeAssignmentReg({
      id: 'reg-moved',
      teamId: 'team-2',
      team: { id: 'team-2', name: 'Bravo Racing', alias: 'Bravo' },
      user: {
        name: 'Alice',
        accounts: [{ providerAccountId: 'discord-alice' }],
        racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2500 }],
      },
    })
    const regAdded = makeAssignmentReg({
      id: 'reg-added',
      teamId: 'team-2',
      team: { id: 'team-2', name: 'Bravo Racing', alias: 'Bravo' },
      user: {
        name: 'Bob',
        accounts: [{ providerAccountId: 'discord-bob' }],
        racerStats: [{ categoryId: 5, category: 'Sports Car', irating: 2200 }],
      },
    })
    const siblingAssignedReg = makeAssignmentReg({
      id: 'reg-sib-assigned',
      teamId: 'team-1',
      user: {
        name: 'Sibling Assigned',
        accounts: [],
        racerStats: [],
      },
    })
    const siblingUnassignedReg = makeAssignmentReg({
      id: 'reg-sib-unassigned',
      teamId: 'team-1',
      user: {
        name: 'Should Stay Hidden',
        accounts: [],
        racerStats: [],
      },
    })

    const data = makeAssignmentData({
      registrations: [regMoved, regAdded],
      allTeams: [
        { id: 'team-1', name: 'Apex Racing', alias: 'Apex' },
        { id: 'team-2', name: 'Bravo Racing', alias: 'Bravo' },
      ],
      siblingRaces: [
        {
          id: 'race-sib-assigned',
          startTime: LATER_TIME,
          teamsAssigned: true,
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: TEAM_THREAD_A })],
        },
        {
          id: 'race-sib-unassigned',
          startTime: new Date('2026-07-12T12:00:00Z'),
          teamsAssigned: false,
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: TEAM_THREAD_B })],
        },
      ],
      siblingRaceRegistrations: [
        {
          raceId: 'race-sib-assigned',
          registrations: [siblingAssignedReg],
        },
        {
          raceId: 'race-sib-unassigned',
          registrations: [siblingUnassignedReg],
        },
      ],
      raceWithEvent: {
        ...makeAssignmentData().raceWithEvent,
        raceTeams: [
          makeRaceTeam({
            teamId: 'team-2',
            discordThreadId: TEAM_THREAD_B,
            discordMainMessageId: 'old-msg-b',
            team: { id: 'team-2', name: 'Bravo Racing', alias: 'Bravo' },
          }),
        ],
      },
    })

    const planned = planAssignmentEventAndNotifications({
      data,
      currentSnapshot: buildCurrentSnapshot([regMoved, regAdded]),
      normalizedPreviousSnapshot: {
        'reg-moved': {
          teamId: 'team-1',
          driverName: 'Alice',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      },
      effectiveDrops: [
        {
          id: 'reg-dropped',
          userId: 'u-dropped',
          manualDriverId: null,
          teamId: 'team-1',
          teamName: 'Apex',
          driverName: 'Charlie',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      ],
      stillRegisteredCountByRegId: new Map([['reg-dropped', 1]]),
      teamThreads: { 'team-2': TEAM_THREAD_NEW },
      teamMainMessageIds: { 'team-2': 'updated-msg-b' },
      clearedThreadTeamIds: new Set(),
      raceUrl: 'https://planner.example.com/events/evt-1',
      guildId: GUILD_ID,
    })

    expect(planned.isFirstAssignment).toBe(false)
    // Event-thread mentions include only newly added registrations, not moved ones
    expect(planned.eventThreadPayload.mentionRegistrationIds).toEqual(['reg-added'])
    // Team-thread mentions include both added and moved drivers entering team-2
    expect(planned.teamMentionDiscordIdsRecord).toEqual({
      'team-2': ['discord-bob', 'discord-alice'],
    })
    expect(planned.rosterChangesForNotification).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'added', driverName: 'Bob', teamName: 'Bravo' }),
        expect.objectContaining({
          type: 'moved',
          driverName: 'Alice',
          fromTeam: 'Apex',
          toTeam: 'Bravo',
        }),
        expect.objectContaining({
          type: 'dropped',
          driverName: 'Charlie',
          fromTeam: 'Apex',
          stillRegisteredCount: 1,
        }),
      ])
    )

    // Updated current RaceTeam thread URL overrides legacy/stale thread ID
    const currentSlot = planned.eventThreadPayload.timeslots[0]
    expect(currentSlot.teams[0].threadUrl).toBe(
      `https://discord.com/channels/${GUILD_ID}/${TEAM_THREAD_NEW}`
    )
    // Assigned sibling shows its drivers; unassigned sibling shows empty teams
    expect(planned.eventThreadPayload.timeslots[1].teams[0].members.map((m) => m.name)).toEqual([
      'Sibling Assigned',
    ])
    expect(planned.eventThreadPayload.timeslots[2].teams).toEqual([])
  })

  it('planAssignmentRaceTeamUpdates uses Object.hasOwn to distinguish explicit null from untouched entries', () => {
    const raceTeamByTeamId = new Map<string, EventThreadRaceTeam>([
      [
        'team-unchanged',
        makeRaceTeam({
          teamId: 'team-unchanged',
          discordThreadId: TEAM_THREAD_A,
          discordMainMessageId: 'msg-1',
        }),
      ],
      [
        'team-cleared-msg',
        makeRaceTeam({
          teamId: 'team-cleared-msg',
          discordThreadId: TEAM_THREAD_B,
          discordMainMessageId: 'msg-2',
        }),
      ],
      [
        'team-replaced',
        makeRaceTeam({
          teamId: 'team-replaced',
          discordThreadId: TEAM_THREAD_A,
          discordMainMessageId: 'msg-3',
        }),
      ],
    ])

    const updates = planAssignmentRaceTeamUpdates({
      raceTeamByTeamId,
      teamThreads: {
        'team-unchanged': TEAM_THREAD_A,
        'team-cleared-msg': TEAM_THREAD_B,
        'team-replaced': TEAM_THREAD_NEW,
      },
      teamMainMessageIds: {
        'team-cleared-msg': null,
      },
      clearedThreadTeamIds: new Set(['team-emptied']),
    })

    expect(updates.upserts).toEqual([
      {
        teamId: 'team-cleared-msg',
        data: { discordThreadId: TEAM_THREAD_B, discordMainMessageId: null },
      },
      {
        teamId: 'team-replaced',
        data: { discordThreadId: TEAM_THREAD_NEW, discordMainMessageId: 'msg-3' },
      },
    ])
    expect(updates.clears).toEqual(['team-emptied'])

    expect(
      planAssignmentEventThreadResult({
        existingEventThreadId: EVENT_THREAD_ID,
        existingEventMainMessageId: 'evt-msg-1',
        resultThreadId: TEAM_THREAD_NEW,
      })
    ).toEqual({
      eventThreadReplaced: true,
      nextEventMainMessageId: null,
      eventMainMessageIdChanged: true,
    })

    expect(
      planAssignmentEventThreadResult({
        existingEventThreadId: EVENT_THREAD_ID,
        existingEventMainMessageId: 'evt-msg-1',
        resultThreadId: EVENT_THREAD_ID,
        resultMainMessageId: 'evt-msg-2',
      })
    ).toEqual({
      eventThreadReplaced: false,
      nextEventMainMessageId: 'evt-msg-2',
      eventMainMessageIdChanged: true,
    })

    expect(
      planAssignmentEventThreadResult({
        existingEventThreadId: EVENT_THREAD_ID,
        existingEventMainMessageId: 'evt-msg-1',
        resultThreadId: EVENT_THREAD_ID,
        resultMainMessageId: null,
      })
    ).toEqual({
      eventThreadReplaced: false,
      nextEventMainMessageId: null,
      eventMainMessageIdChanged: true,
    })
  })
})

describe('merge-refresh-planner', () => {
  it('discovers targets, builds refresh plans with explicit formatting, and classifies outcomes', () => {
    const emptyTargets = discoverMergeRefreshTargets(
      makeRefreshEvent({
        discordTeamsThreadId: null,
        discordTeamThreads: null,
        races: [],
      }),
      []
    )
    expect(emptyTargets).toEqual({
      combinedEventTeamThreads: {},
      raceTeamThreadEntries: [],
      hasWork: false,
      referencedTeamIds: [],
    })

    const dropped: DroppedMergeDiscordThread[] = [
      {
        kind: 'team',
        droppedThreadId: DROPPED_THREAD_1,
        keptThreadId: TEAM_THREAD_A,
        raceId: 'race-1',
        teamId: 'team-dropped',
      },
    ]
    const event = makeRefreshEvent()
    const targets = discoverMergeRefreshTargets(event, dropped)
    expect(targets.hasWork).toBe(true)
    expect(targets.referencedTeamIds).toEqual(['team-1', 'team-dropped'])

    const formatting = { locale: 'en-US', timeZone: 'UTC' }
    const plans = planMergeRaceTeamRefreshes({
      event,
      race: event.races[0],
      teamThreads: { 'team-1': TEAM_THREAD_A, 'team-missing': TEAM_THREAD_B },
      teamRecordById: new Map(),
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
      guildId: GUILD_ID,
      actorName: 'Admin',
      formatting,
    })
    expect(plans).toHaveLength(1)
    expect(plans[0].teamThreadName).toBe('Apex • Daytona 24 (7/11 12:00 PM)')
    expect(computeMergeEventThreadName(event, formatting)).toBe('Daytona 24 (7/11)')

    expect(
      classifyMergeTeamRefreshOutcome({
        raceId: 'race-1',
        teamId: 'team-1',
        threadId: TEAM_THREAD_A,
        memberCount: 1,
        canonicalRaceTeam: makeRaceTeam({
          discordThreadId: TEAM_THREAD_A,
          discordMainMessageId: 'old',
        }),
        updatedThreadId: TEAM_THREAD_A,
        updatedMainMessageId: 'new',
      })
    ).toEqual({
      kind: 'reused',
      effectiveThreadId: TEAM_THREAD_A,
      mainMessageIdUpdate: {
        raceId: 'race-1',
        teamId: 'team-1',
        threadId: TEAM_THREAD_A,
        mainMessageId: 'new',
      },
    })

    expect(
      classifyMergeTeamRefreshOutcome({
        raceId: 'race-1',
        teamId: 'team-1',
        threadId: TEAM_THREAD_A,
        memberCount: 1,
        updatedThreadId: TEAM_THREAD_NEW,
        updatedMainMessageId: 'new-msg',
      })
    ).toEqual({
      kind: 'replaced',
      effectiveThreadId: TEAM_THREAD_NEW,
      change: {
        prevThreadId: TEAM_THREAD_A,
        nextThreadId: TEAM_THREAD_NEW,
        nextMainMessageId: 'new-msg',
      },
    })

    expect(
      classifyMergeTeamRefreshOutcome({
        raceId: 'race-1',
        teamId: 'team-1',
        threadId: TEAM_THREAD_A,
        memberCount: 0,
        updatedThreadId: null,
        updatedMainMessageId: null,
      })
    ).toEqual({
      kind: 'pruned',
      change: { prevThreadId: TEAM_THREAD_A, nextThreadId: null, nextMainMessageId: null },
    })

    expect(
      classifyMergeTeamRefreshOutcome({
        raceId: 'race-1',
        teamId: 'team-1',
        threadId: TEAM_THREAD_A,
        memberCount: 1,
        updatedThreadId: null,
        updatedMainMessageId: null,
      })
    ).toEqual({ kind: 'failed' })
  })

  it('merges CAS team thread maps, patches event races, and builds redirects & cross-links', () => {
    const changed = new Map([
      [
        'race-1',
        {
          'team-replaced': {
            prevThreadId: TEAM_THREAD_A,
            nextThreadId: TEAM_THREAD_NEW,
            nextMainMessageId: 'msg-new',
          },
          'team-inserted': {
            prevThreadId: '777777777777777770',
            nextThreadId: DROPPED_THREAD_1,
            nextMainMessageId: 'msg-ins',
          },
          'team-pruned': {
            prevThreadId: TEAM_THREAD_B,
            nextThreadId: null,
            nextMainMessageId: null,
          },
          'team-stale-clear': {
            prevThreadId: '888888888888888888',
            nextThreadId: null,
            nextMainMessageId: null,
          },
          'team-stale-replace': {
            prevThreadId: '888888888888888889',
            nextThreadId: '999999999999999998',
            nextMainMessageId: 'msg-stale',
          },
        },
      ],
    ])

    const merged = mergeCasEventTeamThreads({
      persistedTeamThreads: {
        'race-1': {
          'team-replaced': TEAM_THREAD_A,
          'team-pruned': TEAM_THREAD_B,
          'team-stale-clear': '999999999999999999',
          'team-stale-replace': '999999999999999997',
        },
        'race-other': {
          'team-other': DROPPED_THREAD_2,
        },
      },
      changedThreadsByRaceId: changed,
    })

    expect(merged.persistedTeamThreads).toEqual({
      'race-1': {
        'team-replaced': TEAM_THREAD_NEW,
        'team-inserted': DROPPED_THREAD_1,
        'team-stale-clear': '999999999999999999',
        'team-stale-replace': '999999999999999997',
      },
      'race-other': {
        'team-other': DROPPED_THREAD_2,
      },
    })
    expect(merged.raceTeamOps).toEqual([
      {
        kind: 'replace',
        raceId: 'race-1',
        teamId: 'team-replaced',
        prevThreadId: TEAM_THREAD_A,
        nextThreadId: TEAM_THREAD_NEW,
        nextMainMessageId: 'msg-new',
      },
      {
        kind: 'replace',
        raceId: 'race-1',
        teamId: 'team-inserted',
        prevThreadId: '777777777777777770',
        nextThreadId: DROPPED_THREAD_1,
        nextMainMessageId: 'msg-ins',
      },
      {
        kind: 'clear',
        raceId: 'race-1',
        teamId: 'team-pruned',
        prevThreadId: TEAM_THREAD_B,
      },
      {
        kind: 'clear',
        raceId: 'race-1',
        teamId: 'team-stale-clear',
        prevThreadId: '888888888888888888',
      },
      {
        kind: 'replace',
        raceId: 'race-1',
        teamId: 'team-stale-replace',
        prevThreadId: '888888888888888889',
        nextThreadId: '999999999999999998',
        nextMainMessageId: 'msg-stale',
      },
    ])

    const patchedRaces = patchMergeEventRaces(
      [
        makeRefreshRace({
          raceTeams: [makeRaceTeam({ teamId: 'team-replaced', discordThreadId: TEAM_THREAD_A })],
        }),
      ],
      changed
    )
    expect(patchedRaces[0].raceTeams?.[0].discordThreadId).toBe(TEAM_THREAD_NEW)
    expect(patchedRaces[0].raceTeams?.[0].discordMainMessageId).toBe('msg-new')

    const teamRecordById = new Map<string, TeamRecord>([
      ['team-1', { id: 'team-1', name: 'Apex Racing', alias: 'Apex' }],
    ])

    // Self-link is skipped
    expect(
      resolveMergeDroppedRedirect({
        dropped: {
          kind: 'event',
          droppedThreadId: EVENT_THREAD_ID,
          keptThreadId: EVENT_THREAD_ID,
        },
        eventName: 'Daytona 24',
        effectiveEventThreadId: EVENT_THREAD_ID,
        effectiveTeamThreadIdByKey: new Map(),
        teamRecordById,
      })
    ).toBeNull()

    // Post-refresh self-link is also skipped
    expect(
      resolveMergeDroppedRedirect({
        dropped: {
          kind: 'team',
          droppedThreadId: TEAM_THREAD_NEW,
          keptThreadId: TEAM_THREAD_A,
          raceId: 'race-1',
          teamId: 'team-1',
        },
        eventName: 'Daytona 24',
        effectiveEventThreadId: EVENT_THREAD_ID,
        effectiveTeamThreadIdByKey: new Map([['race-1:team-1', TEAM_THREAD_NEW]]),
        teamRecordById,
      })
    ).toBeNull()

    // Event-level redirect
    expect(
      resolveMergeDroppedRedirect({
        dropped: {
          kind: 'event',
          droppedThreadId: DROPPED_THREAD_1,
          keptThreadId: TEAM_THREAD_A,
        },
        eventName: 'Daytona 24',
        effectiveEventThreadId: EVENT_THREAD_ID,
        effectiveTeamThreadIdByKey: new Map(),
        teamRecordById,
      })
    ).toEqual({
      liveKeptThreadId: EVENT_THREAD_ID,
      redirectMessage: `This event was merged into **Daytona 24**. Discussion has moved to <#${EVENT_THREAD_ID}> — this thread is now closed.`,
    })

    // Team-level redirect without matching team record falls back to generic wording
    expect(
      resolveMergeDroppedRedirect({
        dropped: {
          kind: 'team',
          droppedThreadId: DROPPED_THREAD_1,
          keptThreadId: TEAM_THREAD_A,
          raceId: 'race-1',
          teamId: 'team-unknown',
        },
        eventName: 'Daytona 24',
        effectiveEventThreadId: EVENT_THREAD_ID,
        effectiveTeamThreadIdByKey: new Map(),
        teamRecordById,
      })
    ).toEqual({
      liveKeptThreadId: TEAM_THREAD_A,
      redirectMessage: `This event was merged into **Daytona 24**. Discussion has moved to <#${TEAM_THREAD_A}> — this thread is now closed.`,
    })

    expect(
      resolveMergeDroppedRedirect({
        dropped: {
          kind: 'team',
          droppedThreadId: DROPPED_THREAD_1,
          keptThreadId: TEAM_THREAD_A,
          raceId: 'race-1',
          teamId: 'team-1',
        },
        eventName: 'Daytona 24',
        effectiveEventThreadId: EVENT_THREAD_ID,
        effectiveTeamThreadIdByKey: new Map([['race-1:team-1', TEAM_THREAD_NEW]]),
        teamRecordById,
      })
    ).toEqual({
      liveKeptThreadId: TEAM_THREAD_NEW,
      redirectMessage: `This event was merged into **Daytona 24**. Discussion for **Apex** has moved to <#${TEAM_THREAD_NEW}> — this thread is now closed.`,
    })

    expect(
      buildMergeCrossLinkMessage({ sourceEventName: 'Old Event', droppedIds: [DROPPED_THREAD_1] })
    ).toBe(
      `Merged from **Old Event** — archived discussion from the previous thread is available in <#${DROPPED_THREAD_1}>.`
    )
    expect(buildMergeCrossLinkMessage({ droppedIds: [DROPPED_THREAD_1, DROPPED_THREAD_2] })).toBe(
      `Merged event — archived discussion from previous threads is available in <#${DROPPED_THREAD_1}>, <#${DROPPED_THREAD_2}>.`
    )
  })
})

describe('bulk-refresh-planner', () => {
  it('deduplicates thread IDs seeded with discussionThreadId and finds missing team IDs', () => {
    const event = makeRefreshEvent({
      discordTeamsThreadId: ` ${EVENT_THREAD_ID} `,
      discordTeamThreads: {
        'race-1': { 'team-ghost': TEAM_THREAD_B },
      },
      races: [
        makeRefreshRace({
          id: 'race-1',
          raceTeams: [
            makeRaceTeam({ teamId: 'team-dup-event', discordThreadId: EVENT_THREAD_ID }),
            makeRaceTeam({ teamId: 'team-1', discordThreadId: ` ${TEAM_THREAD_A} ` }),
          ],
        }),
        makeRefreshRace({
          id: 'race-2',
          startTime: LATER_TIME,
          raceTeams: [
            makeRaceTeam({ teamId: 'team-dup-team', discordThreadId: TEAM_THREAD_A }),
            makeRaceTeam({ teamId: 'team-1', discordThreadId: TEAM_THREAD_NEW }),
          ],
          registrations: [],
        }),
      ],
    })

    const discovered = discoverBulkRefreshTargets(event, GUILD_ID)
    expect(discovered.discussionThreadId).toBe(EVENT_THREAD_ID)
    expect(discovered.teamTargets.map((t) => `${t.race.id}:${t.teamId}:${t.threadId}`)).toEqual([
      `race-1:team-ghost:${TEAM_THREAD_B}`,
      `race-1:team-1:${TEAM_THREAD_A}`,
      `race-2:team-1:${TEAM_THREAD_NEW}`,
    ])
    expect(discovered.missingTeamIds).toEqual(['team-ghost'])
    expect(buildBulkMainEventThreadUrl(GUILD_ID, EVENT_THREAD_ID)).toBe(
      `https://discord.com/channels/${GUILD_ID}/${EVENT_THREAD_ID}`
    )
    expect(buildBulkMainEventThreadUrl(GUILD_ID, 'bad/id?x=1')).toBeUndefined()
  })

  it('disambiguates multi-timeslot labels, reports Removed Team & unsafe IDs, and preserves untrimmed rawCanonicalThreadId', () => {
    const event = makeRefreshEvent({
      races: [
        makeRefreshRace({
          id: 'race-1',
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: ` ${TEAM_THREAD_A} ` })],
        }),
        makeRefreshRace({
          id: 'race-2',
          startTime: LATER_TIME,
          raceTeams: [makeRaceTeam({ teamId: 'team-1', discordThreadId: 'unsafe/id?x=1' })],
          registrations: [],
        }),
      ],
      discordTeamThreads: {
        'race-1': { 'team-ghost': TEAM_THREAD_B },
      },
    })

    const { teamTargets } = discoverBulkRefreshTargets(event, GUILD_ID)
    const teamNameCounts = buildBulkTeamNameCounts(teamTargets, new Map())
    const race1Team1Target = teamTargets.find(
      (t) => t.race.id === 'race-1' && t.teamId === 'team-1'
    )
    const ghostTarget = teamTargets.find((t) => t.teamId === 'team-ghost')
    const race2Team1Target = teamTargets.find(
      (t) => t.race.id === 'race-2' && t.teamId === 'team-1'
    )
    expect(race1Team1Target).toBeDefined()
    expect(ghostTarget).toBeDefined()
    expect(race2Team1Target).toBeDefined()
    if (!race1Team1Target || !ghostTarget || !race2Team1Target) return

    const firstPlan = planBulkTeamThreadRefresh({
      target: race1Team1Target,
      event,
      fallbackTeamById: new Map(),
      teamNameCounts,
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
    })
    expect(firstPlan.skip).toBe(false)
    if (!firstPlan.skip) {
      expect(firstPlan.label).toBe('Apex (Race 1)')
      expect(firstPlan.rawCanonicalThreadId).toBe(` ${TEAM_THREAD_A} `)
      expect(firstPlan.canonicalThreadId).toBe(TEAM_THREAD_A)
      expect(firstPlan.payload.existingMainMessageId).toBe('msg-1')
      expect(firstPlan.payload.updateOnly).toBe(true)
      expect(firstPlan.payload.memberDiscordIds).toEqual([])

      const outcome = evaluateBulkTeamRefreshOutcome({
        target: race1Team1Target,
        label: firstPlan.label,
        rawCanonicalThreadId: firstPlan.rawCanonicalThreadId,
        canonicalThreadId: firstPlan.canonicalThreadId,
        resultThreadId: TEAM_THREAD_A,
        resultMainMessageId: 'msg-updated',
      })
      expect(outcome).toEqual({
        ok: true,
        mainMessageIdUpdate: {
          raceId: 'race-1',
          teamId: 'team-1',
          threadId: ` ${TEAM_THREAD_A} `,
          mainMessageId: 'msg-updated',
        },
      })

      // No-op persistence paths: unchanged, empty/null rawCanonicalThreadId, mismatched canonicalThreadId
      expect(
        evaluateBulkTeamRefreshOutcome({
          target: race1Team1Target,
          label: firstPlan.label,
          rawCanonicalThreadId: firstPlan.rawCanonicalThreadId,
          canonicalThreadId: firstPlan.canonicalThreadId,
          resultThreadId: TEAM_THREAD_A,
          resultMainMessageId: 'msg-1',
        })
      ).toEqual({ ok: true })

      expect(
        evaluateBulkTeamRefreshOutcome({
          target: race1Team1Target,
          label: firstPlan.label,
          rawCanonicalThreadId: null,
          canonicalThreadId: firstPlan.canonicalThreadId,
          resultThreadId: TEAM_THREAD_A,
          resultMainMessageId: 'msg-updated',
        })
      ).toEqual({ ok: true })

      expect(
        evaluateBulkTeamRefreshOutcome({
          target: race1Team1Target,
          label: firstPlan.label,
          rawCanonicalThreadId: ` ${TEAM_THREAD_B} `,
          canonicalThreadId: TEAM_THREAD_B,
          resultThreadId: TEAM_THREAD_A,
          resultMainMessageId: 'msg-updated',
        })
      ).toEqual({ ok: true })

      // Failure paths: mismatched and undefined resultThreadId
      expect(
        evaluateBulkTeamRefreshOutcome({
          target: race1Team1Target,
          label: firstPlan.label,
          rawCanonicalThreadId: firstPlan.rawCanonicalThreadId,
          canonicalThreadId: firstPlan.canonicalThreadId,
          resultThreadId: TEAM_THREAD_B,
          resultMainMessageId: 'msg-updated',
        })
      ).toEqual({
        ok: false,
        failure: {
          kind: 'team',
          label: 'Apex (Race 1)',
          threadId: TEAM_THREAD_A,
          error: 'Failed to update Discord thread',
        },
      })

      expect(
        evaluateBulkTeamRefreshOutcome({
          target: race1Team1Target,
          label: firstPlan.label,
          rawCanonicalThreadId: firstPlan.rawCanonicalThreadId,
          canonicalThreadId: firstPlan.canonicalThreadId,
          resultThreadId: undefined,
          resultMainMessageId: null,
        })
      ).toEqual({
        ok: false,
        failure: {
          kind: 'team',
          label: 'Apex (Race 1)',
          threadId: TEAM_THREAD_A,
          error: 'Failed to update Discord thread',
        },
      })
    }

    const removedPlan = planBulkTeamThreadRefresh({
      target: ghostTarget,
      event,
      fallbackTeamById: new Map(),
      teamNameCounts,
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
    })
    expect(removedPlan).toEqual({
      skip: true,
      failure: {
        kind: 'team',
        label: 'Removed Team',
        threadId: TEAM_THREAD_B,
        error: 'Linked team record not found',
      },
    })

    const unsafePlan = planBulkTeamThreadRefresh({
      target: race2Team1Target,
      event,
      fallbackTeamById: new Map(),
      teamNameCounts,
      raceUrl: 'https://planner.example.com/events?eventId=evt-1',
    })
    expect(unsafePlan).toEqual({
      skip: true,
      failure: {
        kind: 'team',
        label: 'Apex (Race 2)',
        threadId: 'unsafe/id?x=1',
        error: 'Invalid Discord thread ID',
      },
    })

    expect(
      aggregateBulkRefreshResult({
        discussionThreadRefreshed: false,
        teamThreadsRefreshed: 2,
        failures: [],
      })
    ).toEqual({
      success: true,
      eventFound: true,
      refreshedCount: 2,
      failedCount: 0,
      totalAttempted: 2,
      discussionThreadRefreshed: false,
      teamThreadsRefreshed: 2,
      failures: [],
    })

    expect(
      aggregateBulkRefreshResult({
        discussionThreadRefreshed: true,
        teamThreadsRefreshed: 2,
        failures: [
          {
            kind: 'team',
            label: 'Removed Team',
            threadId: TEAM_THREAD_B,
            error: 'Linked team record not found',
          },
        ],
      })
    ).toEqual({
      success: false,
      eventFound: true,
      refreshedCount: 3,
      failedCount: 1,
      totalAttempted: 4,
      discussionThreadRefreshed: true,
      teamThreadsRefreshed: 2,
      failures: [
        {
          kind: 'team',
          label: 'Removed Team',
          threadId: TEAM_THREAD_B,
          error: 'Linked team record not found',
        },
      ],
    })
  })
})
