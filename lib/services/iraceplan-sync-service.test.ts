import { describe, expect, it, vi } from 'vitest'
import { SyncSource, SyncStatus } from '@/lib/generated/prisma/enums'
import * as iraceplanApi from '@/lib/iraceplan-api'
import { IRacePlanApiError, type IRacePlanPlanningListItem } from '@/lib/iraceplan-api'
import {
  backfillHistoricalIRacePlanLinks,
  doesIRacePlanTrackMatch,
  matchIRacePlanPlanningsToRaceTeams,
  scoreEventNameSimilarity,
  syncUpcomingIRacePlanLinks,
  type IRacePlanCandidateRaceTeam,
  type IRacePlanSyncDb,
} from './iraceplan-sync-service'

function makePlanning(
  overrides: Partial<IRacePlanPlanningListItem> = {}
): IRacePlanPlanningListItem {
  return {
    id: 9412,
    type: 'team',
    session: {
      start_at: '2026-07-18T12:00:00Z',
      end_at: '2026-07-19T00:00:00Z',
      name: 'iRacing 12 Hours of Sebring',
    },
    registrable: {
      iracing_id: 330966,
      name: 'SRG Blue',
    },
    track: {
      iracing_id: 95,
      name: 'Sebring International Raceway - International',
    },
    roster_size: 4,
    ...overrides,
  }
}

function makeCandidate(
  overrides: Partial<IRacePlanCandidateRaceTeam> = {}
): IRacePlanCandidateRaceTeam {
  return {
    raceTeamId: 'rt-blue-1',
    raceId: 'race-1',
    raceStartTime: new Date('2026-07-18T12:00:00Z'),
    raceEndTime: new Date('2026-07-19T00:00:00Z'),
    iracePlanUrl: null,
    discordThreadId: 'thread-blue-1',
    discordMainMessageId: 'msg-blue-1',
    team: {
      id: 'team-blue',
      name: 'Sim Racing Garage Blue',
      alias: 'SRG Blue',
      iracingTeamId: -330966,
      isManualPlaceholder: false,
    },
    carClass: {
      id: 'class-gt3',
      name: 'GT3 Class',
      shortName: 'GT3',
    },
    event: {
      id: 'evt-sebring',
      name: '12 Hours of Sebring - 2026',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      iracingTrackId: null,
    },
    registrations: [],
    ...overrides,
  }
}

describe('doesIRacePlanTrackMatch', () => {
  it('prefers exact iracingTrackId equality when both sides provide positive integer IDs', () => {
    expect(
      doesIRacePlanTrackMatch(
        { track: 'Completely Different Name', iracingTrackId: 95 },
        { iracing_id: 95, name: 'Sebring' }
      )
    ).toBe(true)

    expect(
      doesIRacePlanTrackMatch(
        { track: 'Sebring International Raceway', iracingTrackId: 999 },
        { iracing_id: 95, name: 'Sebring International Raceway' }
      )
    ).toBe(false)
  })

  it('matches normalized track names with diacritics and compatible configs, rejecting conflicting configs', () => {
    expect(
      doesIRacePlanTrackMatch(
        { track: 'Nürburgring Combined', trackConfig: 'Gesamtstrecke VLN' },
        { iracing_id: 263, name: 'Nurburgring Combined - Gesamtstrecke VLN' }
      )
    ).toBe(true)

    expect(
      doesIRacePlanTrackMatch(
        { track: 'Daytona International Speedway', trackConfig: 'Road Course' },
        { iracing_id: 192, name: 'Daytona International Speedway - Oval' }
      )
    ).toBe(false)

    expect(
      doesIRacePlanTrackMatch(
        { track: 'Daytona International Speedway', trackConfig: 'Road Course' },
        { iracing_id: 192, name: 'Daytona International Speedway Oval' }
      )
    ).toBe(false)

    expect(
      doesIRacePlanTrackMatch(
        { track: 'Sebring International Raceway', trackConfig: 'International' },
        { iracing_id: 95, name: 'Sebring International Raceway International Course' }
      )
    ).toBe(true)
  })
})

describe('scoreEventNameSimilarity', () => {
  it('ranks matching series/event names above unrelated series names', () => {
    const imsaScore = scoreEventNameSimilarity(
      'IMSA Endurance Series - 2026 Season 3',
      'IMSA Endurance Series'
    )
    const gtScore = scoreEventNameSimilarity(
      'GT Endurance VRS Series - 2026 Season 3',
      'IMSA Endurance Series'
    )
    expect(imsaScore).toBeGreaterThan(gtScore)
    expect(imsaScore).toBe(1)
  })
})

describe('matchIRacePlanPlanningsToRaceTeams', () => {
  it('reconciles negative DB iracingTeamId with positive iRacePlan registrable.iracing_id', () => {
    const result = matchIRacePlanPlanningsToRaceTeams([makePlanning()], [makeCandidate()])
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]).toMatchObject({
      raceTeamId: 'rt-blue-1',
      planningId: 9412,
      iracePlanUrl: 'https://iraceplan.com/plannings/9412',
    })
  })

  it('ignores individual/solo plannings, manual placeholder teams, and mismatched team/track/timeslot', () => {
    const candidate = makeCandidate()
    const plannings = [
      makePlanning({ id: 101, type: 'individual' }),
      makePlanning({ id: 102, registrable: { iracing_id: 999999, name: 'Other Team' } }),
      makePlanning({
        id: 103,
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      makePlanning({
        id: 104,
        session: {
          start_at: '2026-07-18T14:00:00Z',
          end_at: '2026-07-19T02:00:00Z',
          name: '12 Hours of Sebring',
        },
      }),
    ]

    const result = matchIRacePlanPlanningsToRaceTeams(plannings, [
      candidate,
      makeCandidate({
        raceTeamId: 'rt-placeholder',
        team: {
          id: 'team-manual',
          name: 'Manual Slot',
          iracingTeamId: -330966,
          isManualPlaceholder: true,
        },
      }),
    ])

    expect(result.matches).toHaveLength(0)
    expect(result.unmatchedRaceTeamIds).toEqual(['rt-blue-1'])
  })

  it('never overwrites race teams that already have a manually entered or synced link', () => {
    const existing = makeCandidate({
      iracePlanUrl: 'https://iraceplan.com/plannings/1111',
    })
    const result = matchIRacePlanPlanningsToRaceTeams([makePlanning({ id: 9412 })], [existing])
    expect(result.matches).toHaveLength(0)
    expect(result.skippedAlreadyLinkedIds).toEqual(['rt-blue-1'])
  })

  it('disambiguates multiple events sharing the same team, timeslot, and track using session/event name', () => {
    const imsaSlot = makeCandidate({
      raceTeamId: 'rt-imsa',
      event: {
        id: 'evt-imsa',
        name: 'IMSA Endurance Series - 2026 Season 3',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
      },
    })
    const gtSlot = makeCandidate({
      raceTeamId: 'rt-gt',
      event: {
        id: 'evt-gt',
        name: 'GT Sprint Endurance Cup - 2026 Season 3',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
      },
    })

    const planning = makePlanning({
      id: 7701,
      session: {
        start_at: '2026-07-18T12:00:00Z',
        end_at: '2026-07-18T14:40:00Z',
        name: 'IMSA Endurance Series',
      },
    })

    const result = matchIRacePlanPlanningsToRaceTeams([planning], [imsaSlot, gtSlot])
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0].raceTeamId).toBe('rt-imsa')
    expect(result.matches[0].planningId).toBe(7701)

    // Run #2 after rt-imsa has been linked to planning 7701 must NOT let rt-gt steal 7701
    const secondRun = matchIRacePlanPlanningsToRaceTeams(
      [planning],
      [{ ...imsaSlot, iracePlanUrl: 'https://iraceplan.com/plannings/7701' }, gtSlot]
    )
    expect(secondRun.matches).toHaveLength(0)
    expect(secondRun.skippedAlreadyLinkedIds).toEqual(['rt-imsa'])

    // Even when rt-imsa has a DIFFERENT manual URL, rt-imsa still participates in contention
    // so rt-gt cannot steal rt-imsa's IMSA planning
    const manualRun = matchIRacePlanPlanningsToRaceTeams(
      [planning],
      [{ ...imsaSlot, iracePlanUrl: 'https://iraceplan.com/plannings/1111' }, gtSlot]
    )
    expect(manualRun.matches).toHaveLength(0)
    expect(manualRun.skippedAlreadyLinkedIds).toEqual(['rt-imsa'])
    expect(manualRun.ambiguousRaceTeamIds).toEqual(['rt-gt'])
  })

  it('skips genuinely ambiguous conflicting plannings instead of guessing', () => {
    const result = matchIRacePlanPlanningsToRaceTeams(
      [makePlanning({ id: 9001 }), makePlanning({ id: 9002 })],
      [makeCandidate()]
    )

    expect(result.matches).toHaveLength(0)
    expect(result.ambiguousRaceTeamIds).toEqual(['rt-blue-1'])
  })
})

describe('syncUpcomingIRacePlanLinks', () => {
  function createInMemoryDb(initialCandidates: IRacePlanCandidateRaceTeam[]) {
    const state = new Map(initialCandidates.map((c) => [c.raceTeamId, { ...c }]))
    const syncLogs: Array<{
      id: string
      source: SyncSource
      status: SyncStatus
      count?: number
      error?: string
    }> = []

    const db: IRacePlanSyncDb = {
      syncLog: {
        create: vi.fn(async ({ data }) => {
          const entry = { id: `log-${syncLogs.length + 1}`, ...data }
          syncLogs.push(entry)
          return { id: entry.id }
        }),
        update: vi.fn(async ({ where, data }) => {
          const entry = syncLogs.find((l) => l.id === where.id)
          if (entry) Object.assign(entry, data)
          return entry
        }),
      },
      raceTeam: {
        findMany: vi.fn(async () => Array.from(state.values()).map((c) => ({ ...c }))),
        updateMany: vi.fn(async ({ where, data }) => {
          const existing = state.get(where.id)
          if (!existing || existing.iracePlanUrl !== null) {
            return { count: 0 }
          }
          existing.iracePlanUrl = data.iracePlanUrl
          return { count: 1 }
        }),
      },
    }

    return { db, state, syncLogs }
  }

  it('performs a clean silent no-op with zero DB calls when unconfigured', async () => {
    const { db } = createInMemoryDb([makeCandidate()])
    const fetchPlanningsFn = vi.fn()
    const notifyTeamThreadFn = vi.fn()

    const result = await syncUpcomingIRacePlanLinks({
      apiKey: null,
      db,
      fetchPlanningsFn,
      notifyTeamThreadFn,
      skipRevalidate: true,
    })

    expect(result).toEqual({
      status: 'unconfigured',
      success: true,
      linkedCount: 0,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    })
    expect(db.syncLog.create).not.toHaveBeenCalled()
    expect(fetchPlanningsFn).not.toHaveBeenCalled()
    expect(notifyTeamThreadFn).not.toHaveBeenCalled()
  })

  it('links newly matched upcoming team slots, notifies Discord once, and is idempotent on repeat runs', async () => {
    const { db, state, syncLogs } = createInMemoryDb([makeCandidate()])
    const fetchPlanningsFn = vi.fn(async () => [makePlanning({ id: 9412 })])
    const notifyTeamThreadFn = vi.fn(async () => true)

    const first = await syncUpcomingIRacePlanLinks({
      trigger: 'cron',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db,
      fetchPlanningsFn,
      notifyTeamThreadFn,
      evaluateRecoveryAlertFn: vi.fn(async () => {}),
      skipRevalidate: true,
    })

    expect(first).toMatchObject({
      status: 'linked',
      success: true,
      linkedCount: 1,
      notificationsSent: 1,
    })
    expect(state.get('rt-blue-1')?.iracePlanUrl).toBe('https://iraceplan.com/plannings/9412')
    expect(notifyTeamThreadFn).toHaveBeenCalledTimes(1)
    expect(syncLogs[0]).toMatchObject({
      source: SyncSource.IRACEPLAN_CRON,
      status: SyncStatus.SUCCESS,
      count: 1,
    })

    // Second run is strictly idempotent with zero mutations and zero Discord notifications
    const second = await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T04:00:00Z'),
      db,
      fetchPlanningsFn,
      notifyTeamThreadFn,
      evaluateRecoveryAlertFn: vi.fn(async () => {}),
      skipRevalidate: true,
    })

    expect(second).toMatchObject({
      status: 'no_changes',
      success: true,
      linkedCount: 0,
      skippedAlreadyLinked: 1,
      notificationsSent: 0,
    })
    expect(syncLogs[1]).toMatchObject({
      source: SyncSource.IRACEPLAN_MANUAL,
      status: SyncStatus.SUCCESS,
      count: 0,
    })
    expect(notifyTeamThreadFn).toHaveBeenCalledTimes(1)
  })

  it('only increments notificationsSent when notifyTeamThreadFn reports true', async () => {
    const { db } = createInMemoryDb([makeCandidate()])
    const fetchPlanningsFn = vi.fn(async () => [makePlanning({ id: 9412 })])
    const notifyTeamThreadFn = vi.fn(async () => false)

    const result = await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db,
      fetchPlanningsFn,
      notifyTeamThreadFn,
      skipRevalidate: true,
    })

    expect(result).toMatchObject({
      status: 'linked',
      success: true,
      linkedCount: 1,
      notificationsSent: 0,
    })
    expect(notifyTeamThreadFn).toHaveBeenCalledTimes(1)
  })

  it('records SyncLog FAILURE, redacts secrets, triggers sustained failure alerting on cron, and leaves links untouched', async () => {
    const manualSlot = makeCandidate({
      raceTeamId: 'rt-manual',
      iracePlanUrl: 'https://iraceplan.com/plannings/777',
    })
    const emptySlot = makeCandidate({ raceTeamId: 'rt-empty', iracePlanUrl: null })
    const { db, state, syncLogs } = createInMemoryDb([manualSlot, emptySlot])

    const secret = 'irp_live_secret_xyz'
    const evaluateFailureAlertFn = vi.fn(async () => {})
    const fetchPlanningsFn = vi.fn(async () => {
      throw new IRacePlanApiError(`iRacePlan API rate-limited (HTTP 429) token=${secret}`, {
        status: 429,
      })
    })

    const result = await syncUpcomingIRacePlanLinks({
      trigger: 'cron',
      apiKey: secret,
      db,
      fetchPlanningsFn,
      evaluateFailureAlertFn,
      skipRevalidate: true,
    })

    expect(result.success).toBe(false)
    expect(result.status).toBe('failed')
    if (result.status === 'failed') {
      expect(result.error).toContain('HTTP 429')
      expect(result.error).not.toContain(secret)
    }
    expect(syncLogs[0].source).toBe(SyncSource.IRACEPLAN_CRON)
    expect(syncLogs[0].status).toBe(SyncStatus.FAILURE)
    expect(syncLogs[0].error).not.toContain(secret)
    expect(evaluateFailureAlertFn).toHaveBeenCalledTimes(1)
    expect(state.get('rt-manual')?.iracePlanUrl).toBe('https://iraceplan.com/plannings/777')
    expect(state.get('rt-empty')?.iracePlanUrl).toBeNull()
  })

  it('requests upcoming headquarter plannings with limit 100 by default', async () => {
    const { db } = createInMemoryDb([makeCandidate()])
    const fetchSpy = vi
      .spyOn(iraceplanApi, 'fetchIRacePlanPlannings')
      .mockResolvedValueOnce([makePlanning({ id: 9412 })])

    try {
      const result = await syncUpcomingIRacePlanLinks({
        trigger: 'manual',
        apiKey: 'irp_hq_key',
        now: new Date('2026-07-17T00:00:00Z'),
        db,
        notifyTeamThreadFn: vi.fn(async () => false),
        skipRevalidate: true,
      })

      expect(result).toMatchObject({ status: 'linked', success: true, linkedCount: 1 })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy).toHaveBeenCalledWith('irp_hq_key', undefined, {
        period: 'upcoming',
        limit: 100,
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('skips fetchPlanningsFn and evaluateRecoveryAlertFn on cron when all upcoming slots are linked, while manual still calls fetchPlanningsFn', async () => {
    const linked = makeCandidate({
      iracePlanUrl: 'https://iraceplan.com/plannings/9412',
    })
    const { db, syncLogs } = createInMemoryDb([linked])
    const fetchPlanningsFn = vi.fn(async () => [makePlanning({ id: 9412 })])
    const evaluateRecoveryAlertFn = vi.fn(async () => {})

    const cronResult = await syncUpcomingIRacePlanLinks({
      trigger: 'cron',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db,
      fetchPlanningsFn,
      evaluateRecoveryAlertFn,
      skipRevalidate: true,
    })

    expect(cronResult).toEqual({
      status: 'no_changes',
      success: true,
      linkedCount: 0,
      candidatesChecked: 1,
      skippedAlreadyLinked: 1,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    })
    expect(fetchPlanningsFn).not.toHaveBeenCalled()
    expect(evaluateRecoveryAlertFn).not.toHaveBeenCalled()
    expect(syncLogs[0]).toMatchObject({
      source: SyncSource.IRACEPLAN_CRON,
      status: SyncStatus.SUCCESS,
      count: 0,
    })

    const manualResult = await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T01:00:00Z'),
      db,
      fetchPlanningsFn,
      evaluateRecoveryAlertFn,
      skipRevalidate: true,
    })

    expect(manualResult).toMatchObject({
      status: 'no_changes',
      success: true,
      candidatesChecked: 1,
      skippedAlreadyLinked: 1,
    })
    expect(fetchPlanningsFn).toHaveBeenCalledTimes(1)
  })

  it('bypasses cron fast-path and probes API when the latest completed IRACEPLAN_CRON SyncLog entry is FAILURE', async () => {
    const linked = makeCandidate({
      iracePlanUrl: 'https://iraceplan.com/plannings/9412',
    })
    const { db, syncLogs } = createInMemoryDb([linked])
    const findFirst = vi.fn(async () => ({ status: SyncStatus.FAILURE }))
    db.syncLog.findFirst = findFirst
    const fetchPlanningsFn = vi.fn(async () => [makePlanning({ id: 9412 })])
    const evaluateRecoveryAlertFn = vi.fn(async () => {})

    const result = await syncUpcomingIRacePlanLinks({
      trigger: 'cron',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db,
      fetchPlanningsFn,
      evaluateRecoveryAlertFn,
      skipRevalidate: true,
    })

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        source: SyncSource.IRACEPLAN_CRON,
        status: { in: [SyncStatus.SUCCESS, SyncStatus.FAILURE] },
      },
      orderBy: [{ endTime: 'desc' }, { startTime: 'desc' }],
      select: { status: true },
    })
    expect(fetchPlanningsFn).toHaveBeenCalledTimes(1)
    expect(evaluateRecoveryAlertFn).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      status: 'no_changes',
      success: true,
      candidatesChecked: 1,
      skippedAlreadyLinked: 1,
    })
    expect(syncLogs[0]).toMatchObject({
      source: SyncSource.IRACEPLAN_CRON,
      status: SyncStatus.SUCCESS,
      count: 0,
    })
  })

  it('calls findNotificationContext lazily only for newly linked matches with an existing Discord thread, skips on null, and falls back only when omitted', async () => {
    const withThread = makeCandidate({
      raceTeamId: 'rt-with-thread',
      discordThreadId: 'thread-1',
      registrations: [],
    })
    const withoutThread = makeCandidate({
      raceTeamId: 'rt-no-thread',
      discordThreadId: null,
      team: {
        id: 'team-red',
        name: 'SRG Red',
        alias: 'SRG Red',
        iracingTeamId: -330961,
        isManualPlaceholder: false,
      },
    })
    const alreadyLinked = makeCandidate({
      raceTeamId: 'rt-already-linked',
      discordThreadId: 'thread-existing',
      iracePlanUrl: 'https://iraceplan.com/plannings/777',
      team: {
        id: 'team-green',
        name: 'SRG Green',
        alias: 'SRG Green',
        iracingTeamId: -330962,
        isManualPlaceholder: false,
      },
    })
    const enrichedCandidate: IRacePlanCandidateRaceTeam = {
      ...withThread,
      carClass: { id: 'class-gt3', name: 'GT3 Full', shortName: 'GT3' },
      registrations: [{ raceTeamId: 'rt-with-thread', user: { name: 'Alice' } }],
    }

    const { db } = createInMemoryDb([withThread, withoutThread, alreadyLinked])
    const findNotificationContext = vi.fn(async (id: string) =>
      id === 'rt-with-thread' ? enrichedCandidate : null
    )
    db.raceTeam.findNotificationContext = findNotificationContext
    const notifyTeamThreadFn = vi.fn(async () => true)

    await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db,
      fetchPlanningsFn: async () => [
        makePlanning({ id: 9412, registrable: { iracing_id: 330966, name: 'SRG Blue' } }),
        makePlanning({ id: 9413, registrable: { iracing_id: 330961, name: 'SRG Red' } }),
      ],
      notifyTeamThreadFn,
      skipRevalidate: true,
    })

    expect(findNotificationContext).toHaveBeenCalledTimes(1)
    expect(findNotificationContext).toHaveBeenCalledWith('rt-with-thread')
    expect(notifyTeamThreadFn).toHaveBeenCalledTimes(1)
    expect(notifyTeamThreadFn).toHaveBeenCalledWith(
      expect.objectContaining({
        candidate: enrichedCandidate,
        existingThreadId: 'thread-1',
      })
    )

    // Skips notification instead of sending slim match.candidate when findNotificationContext returns null
    const { db: nullDb } = createInMemoryDb([withThread])
    const nullContextFn = vi.fn(async () => null)
    nullDb.raceTeam.findNotificationContext = nullContextFn
    const nullNotify = vi.fn(async () => true)

    const nullRes = await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db: nullDb,
      fetchPlanningsFn: async () => [makePlanning({ id: 9412 })],
      notifyTeamThreadFn: nullNotify,
      skipRevalidate: true,
    })

    expect(nullContextFn).toHaveBeenCalledWith('rt-with-thread')
    expect(nullNotify).not.toHaveBeenCalled()
    expect(nullRes.notificationsSent).toBe(0)

    // Falls back to match.candidate when findNotificationContext is omitted from the DB adapter
    const { db: omittedDb } = createInMemoryDb([withThread])
    const omittedNotify = vi.fn(async () => true)

    const omittedRes = await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db: omittedDb,
      fetchPlanningsFn: async () => [makePlanning({ id: 9412 })],
      notifyTeamThreadFn: omittedNotify,
      skipRevalidate: true,
    })

    expect(omittedNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        candidate: withThread,
        existingThreadId: 'thread-1',
      })
    )
    expect(omittedRes.notificationsSent).toBe(1)

    // Does not call findNotificationContext when updateMany loses the race ({ count: 0 })
    const { db: raceLostDb } = createInMemoryDb([withThread])
    raceLostDb.raceTeam.updateMany = vi.fn(async () => ({ count: 0 }))
    const raceLostContextFn = vi.fn(async () => enrichedCandidate)
    raceLostDb.raceTeam.findNotificationContext = raceLostContextFn
    const raceLostNotify = vi.fn(async () => true)

    await syncUpcomingIRacePlanLinks({
      trigger: 'manual',
      apiKey: 'irp_test_token',
      now: new Date('2026-07-17T00:00:00Z'),
      db: raceLostDb,
      fetchPlanningsFn: async () => [makePlanning({ id: 9412 })],
      notifyTeamThreadFn: raceLostNotify,
      skipRevalidate: true,
    })

    expect(raceLostContextFn).not.toHaveBeenCalled()
    expect(raceLostNotify).not.toHaveBeenCalled()
  })
})

describe('backfillHistoricalIRacePlanLinks', () => {
  it('links past strategy-bearing plannings while skipping empty post-race shells and existing manual links', async () => {
    const pastSlotWithStrategy = makeCandidate({
      raceTeamId: 'rt-past-strategy',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      iracePlanUrl: null,
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
      },
    })
    const pastSlotEmptyShellOnly = makeCandidate({
      raceTeamId: 'rt-past-empty-shell',
      raceStartTime: new Date('2026-02-15T12:00:00Z'),
      raceEndTime: new Date('2026-02-16T00:00:00Z'),
      iracePlanUrl: null,
      event: {
        id: 'evt-bathurst',
        name: 'Bathurst 12 Hour',
        track: 'Mount Panorama Circuit',
        trackConfig: null,
      },
    })
    const pastSlotManual = makeCandidate({
      raceTeamId: 'rt-past-manual',
      raceStartTime: new Date('2026-03-21T12:00:00Z'),
      raceEndTime: new Date('2026-03-22T00:00:00Z'),
      iracePlanUrl: 'https://iraceplan.com/plannings/888',
    })

    const stored = new Map(
      [pastSlotWithStrategy, pastSlotEmptyShellOnly, pastSlotManual].map((c) => [
        c.raceTeamId,
        { ...c },
      ])
    )

    const db = {
      raceTeam: {
        findMany: vi.fn(async () => Array.from(stored.values()).map((c) => ({ ...c }))),
        updateMany: vi.fn(async ({ where, data }) => {
          const item = stored.get(where.id)
          if (!item || item.iracePlanUrl !== null) return { count: 0 }
          item.iracePlanUrl = data.iracePlanUrl
          return { count: 1 }
        }),
      },
    }

    const plannings: IRacePlanPlanningListItem[] = [
      // Daytona has BOTH a real strategy planning AND an empty post-race shell
      makePlanning({
        id: 5001,
        session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      makePlanning({
        id: 5002,
        session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      // Bathurst has ONLY an empty post-race shell
      makePlanning({
        id: 5003,
        session: { start_at: '2026-02-15T12:00:00Z', name: 'Bathurst 12 Hour' },
        track: { iracing_id: 219, name: 'Mount Panorama Circuit' },
      }),
      // Sebring has a planning but slot already has a manual link
      makePlanning({
        id: 5004,
        session: { start_at: '2026-03-21T12:00:00Z', name: '12 Hours of Sebring' },
      }),
    ]

    const fetchPlanningDetailFn = vi.fn(async (id: number) => ({
      ...plannings.find((p) => p.id === id)!,
      strategies: id === 5001 ? [{ id: 1, name: 'Race Plan' }] : [],
    }))

    // Dry-run makes zero DB writes
    const dryRunResult = await backfillHistoricalIRacePlanLinks({
      dryRun: true,
      apiKey: 'irp_backfill_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      fetchPlanningsFn: async () => plannings,
      fetchPlanningDetailFn,
    })

    expect(dryRunResult).toMatchObject({
      success: true,
      dryRun: true,
      matchedWithStrategies: 1,
      skippedEmptyShell: 2,
      skippedAlreadyLinked: 1,
      updatedCount: 0,
    })
    expect(db.raceTeam.updateMany).not.toHaveBeenCalled()

    // Apply mode updates ONLY the unlinked slot with a strategy-bearing planning
    const applyResult = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_backfill_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      fetchPlanningsFn: async () => plannings,
      fetchPlanningDetailFn,
    })

    expect(applyResult).toMatchObject({
      success: true,
      dryRun: false,
      matchedWithStrategies: 1,
      skippedEmptyShell: 2,
      skippedAlreadyLinked: 1,
      updatedCount: 1,
    })
    expect(stored.get('rt-past-strategy')?.iracePlanUrl).toBe(
      'https://iraceplan.com/plannings/5001'
    )
    expect(stored.get('rt-past-empty-shell')?.iracePlanUrl).toBeNull()
    expect(stored.get('rt-past-manual')?.iracePlanUrl).toBe('https://iraceplan.com/plannings/888')
  })

  it('skips a single HTTP 404 planning detail without aborting other backfill matches, while aborting on HTTP 429', async () => {
    const slotMissing = makeCandidate({
      raceTeamId: 'rt-missing-404',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const slotValid = makeCandidate({
      raceTeamId: 'rt-valid-200',
      raceStartTime: new Date('2026-02-15T12:00:00Z'),
      raceEndTime: new Date('2026-02-16T00:00:00Z'),
      event: {
        id: 'evt-bathurst',
        name: 'Bathurst 12 Hour',
        track: 'Mount Panorama Circuit',
        trackConfig: null,
        iracingTrackId: 219,
      },
    })

    const plannings: IRacePlanPlanningListItem[] = [
      makePlanning({
        id: 6001,
        session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      makePlanning({
        id: 6002,
        session: { start_at: '2026-02-15T12:00:00Z', name: 'Bathurst 12 Hour' },
        track: { iracing_id: 219, name: 'Mount Panorama Circuit' },
      }),
    ]

    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [slotMissing, slotValid]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    }

    const res404 = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      fetchPlanningsFn: async () => plannings,
      fetchPlanningDetailFn: async (id) => {
        if (id === 6001) {
          throw new IRacePlanApiError('iRacePlan API request failed (HTTP 404)', { status: 404 })
        }
        return { ...plannings[1], strategies: [{ id: 10, name: 'Bathurst Plan' }] }
      },
    })

    expect(res404).toMatchObject({
      success: true,
      matchedWithStrategies: 1,
      updatedCount: 1,
    })
    expect(res404.plannedLinks).toEqual([
      expect.objectContaining({
        raceTeamId: 'rt-valid-200',
        planningId: 6002,
      }),
    ])

    const res429 = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      sleepFn: vi.fn(async () => {}),
      fetchPlanningsFn: async () => plannings,
      fetchPlanningDetailFn: async () => {
        throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429)', { status: 429 })
      },
    })

    expect(res429.success).toBe(false)
    expect(res429.error).toContain('HTTP 429')
  })

  it('requests past headquarter plannings with limit 100 by default', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-past-default',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      iracePlanUrl: null,
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 5099,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const fetchSpy = vi
      .spyOn(iraceplanApi, 'fetchIRacePlanPlannings')
      .mockResolvedValueOnce([planning])
    const fetchPlanningDetailFn = vi.fn(async () => ({
      ...planning,
      strategies: [{ id: 1, name: 'Main Strategy' }],
    }))

    try {
      const result = await backfillHistoricalIRacePlanLinks({
        dryRun: true,
        apiKey: 'irp_hq_key',
        now: new Date('2026-06-01T00:00:00Z'),
        db,
        fetchPlanningDetailFn,
      })

      expect(result).toMatchObject({
        success: true,
        dryRun: true,
        matchedWithStrategies: 1,
        updatedCount: 0,
      })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy).toHaveBeenCalledWith('irp_hq_key', undefined, {
        period: 'past',
        limit: 100,
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('skips fetchPlanningsFn when all past race team slots are already linked', async () => {
    const alreadyLinked = makeCandidate({
      raceTeamId: 'rt-past-linked',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      iracePlanUrl: 'https://iraceplan.com/plannings/5001',
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [alreadyLinked]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const fetchPlanningsFn = vi.fn(async () => [])
    const fetchPlanningDetailFn = vi.fn()

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_backfill_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      fetchPlanningsFn,
      fetchPlanningDetailFn,
    })

    expect(result).toEqual({
      success: true,
      dryRun: false,
      candidatesChecked: 1,
      skippedAlreadyLinked: 1,
      matchedWithStrategies: 0,
      skippedEmptyShell: 0,
      skippedAmbiguous: 0,
      updatedCount: 0,
      plannedLinks: [],
    })
    expect(fetchPlanningsFn).not.toHaveBeenCalled()
    expect(fetchPlanningDetailFn).not.toHaveBeenCalled()
  })

  it('retries transient HTTP 429 honoring retryAfterMs without discarding earlier fetches', async () => {
    const slotFirst = makeCandidate({
      raceTeamId: 'rt-first',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const slotSecond = makeCandidate({
      raceTeamId: 'rt-second',
      raceStartTime: new Date('2026-02-15T12:00:00Z'),
      raceEndTime: new Date('2026-02-16T00:00:00Z'),
      event: {
        id: 'evt-bathurst',
        name: 'Bathurst 12 Hour',
        track: 'Mount Panorama Circuit',
        trackConfig: null,
        iracingTrackId: 219,
      },
    })
    const plannings: IRacePlanPlanningListItem[] = [
      makePlanning({
        id: 7001,
        session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      makePlanning({
        id: 7002,
        session: { start_at: '2026-02-15T12:00:00Z', name: 'Bathurst 12 Hour' },
        track: { iracing_id: 219, name: 'Mount Panorama Circuit' },
      }),
    ]
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [slotFirst, slotSecond]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    let secondAttempts = 0
    const fetchPlanningDetailFn = vi.fn(async (id: number) => {
      if (id === 7002 && secondAttempts === 0) {
        secondAttempts += 1
        throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429) (retry after 2s)', {
          status: 429,
          retryAfterMs: 2_000,
        })
      }
      const planning = plannings.find((p) => p.id === id)!
      return { ...planning, strategies: [{ id: 1, name: 'Race Plan' }] }
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      sleepFn,
      fetchPlanningsFn: async () => plannings,
      fetchPlanningDetailFn,
    })

    expect(result).toMatchObject({
      success: true,
      matchedWithStrategies: 2,
      updatedCount: 2,
    })
    expect(sleepFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).toHaveBeenCalledWith(2_000)
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(3)
  })

  it('fails fast with zero retries or sleeps when retryAfterMs exceeds maxRetryAfterMs', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-long-wait',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7101,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    const fetchPlanningDetailFn = vi.fn(async () => {
      throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429) (retry after 60s)', {
        status: 429,
        retryAfterMs: 60_000,
      })
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      maxRetryAfterMs: 10_000,
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('HTTP 429')
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
  })

  it('aborts cleanly with exponential backoff once maxRateLimitRetries is exhausted', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-exhausted',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7201,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    const fetchPlanningDetailFn = vi.fn(async () => {
      throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429)', { status: 429 })
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      maxRateLimitRetries: 2,
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('HTTP 429')
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(3)
    expect(sleepFn.mock.calls).toEqual([[1_000], [2_000]])
  })

  it('skips planning when a 404 follows a transient 429 retry', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-429-then-404',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7301,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    let attempt = 0
    const fetchPlanningDetailFn = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429)', {
          status: 429,
          retryAfterMs: 500,
        })
      }
      throw new IRacePlanApiError('iRacePlan API request failed (HTTP 404)', { status: 404 })
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result).toMatchObject({
      success: true,
      matchedWithStrategies: 0,
      updatedCount: 0,
    })
    expect(sleepFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).toHaveBeenCalledWith(500)
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(2)
  })

  it('fails fast without sleeping when maxRetryAfterMs is 0 and Retry-After is omitted', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-zero-max',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7401,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    const fetchPlanningDetailFn = vi.fn(async () => {
      throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429)', { status: 429 })
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      maxRetryAfterMs: 0,
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('HTTP 429')
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
  })

  it('retries when delayMs equals maxRetryAfterMs and honors retryAfterMs: 0', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-boundary',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7501,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    let attempt = 0
    const fetchPlanningDetailFn = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429) (retry after 0s)', {
          status: 429,
          retryAfterMs: 0,
        })
      }
      if (attempt === 2) {
        throw new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429) (retry after 5s)', {
          status: 429,
          retryAfterMs: 5_000,
        })
      }
      return { ...planning, strategies: [{ id: 1, name: 'Boundary Plan' }] }
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      maxRateLimitRetries: 2,
      maxRetryAfterMs: 5_000,
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result).toMatchObject({
      success: true,
      matchedWithStrategies: 1,
      updatedCount: 1,
    })
    expect(sleepFn.mock.calls).toEqual([[0], [5_000]])
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(3)
  })

  it('aborts immediately without retrying or sleeping on non-429 HTTP errors', async () => {
    const candidate = makeCandidate({
      raceTeamId: 'rt-500',
      raceStartTime: new Date('2026-01-18T12:00:00Z'),
      raceEndTime: new Date('2026-01-19T12:00:00Z'),
      event: {
        id: 'evt-daytona',
        name: 'Daytona 24',
        track: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        iracingTrackId: 192,
      },
    })
    const planning = makePlanning({
      id: 7601,
      session: { start_at: '2026-01-18T12:00:00Z', name: 'Daytona 24' },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const db = {
      raceTeam: {
        findMany: vi.fn(async () => [candidate]),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const sleepFn = vi.fn(async () => {})
    const fetchPlanningDetailFn = vi.fn(async () => {
      throw new IRacePlanApiError('iRacePlan API request failed (HTTP 500)', { status: 500 })
    })

    const result = await backfillHistoricalIRacePlanLinks({
      dryRun: false,
      apiKey: 'irp_key',
      now: new Date('2026-06-01T00:00:00Z'),
      db,
      sleepFn,
      fetchPlanningsFn: async () => [planning],
      fetchPlanningDetailFn,
    })

    expect(result.success).toBe(false)
    expect(result.error).toContain('HTTP 500')
    expect(fetchPlanningDetailFn).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
  })
})
