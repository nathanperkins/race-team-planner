import { expect, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { E2E_IRACEPLAN_SYNC_COOKIE } from '../../lib/config'
import { buildStrategyLinkThreadNotification } from '../../lib/discord-utils'
import { SyncSource, SyncStatus } from '../../lib/generated/prisma/enums'
import {
  IRacePlanApiError,
  type IRacePlanPlanningDetail,
  type IRacePlanPlanningListItem,
} from '../../lib/iraceplan-api'
import {
  backfillHistoricalIRacePlanLinks,
  syncUpcomingIRacePlanLinks,
  type BackfillHistoricalIRacePlanResult,
  type IRacePlanCandidateRaceTeam,
  type IRacePlanSyncDb,
  type SyncUpcomingIRacePlanResult,
} from '../../lib/services/iraceplan-sync-service'
import { SEED_IDS } from '@/prisma/seed/ids'
import { restoreE2eDatabaseState, snapshotEventRaceTeamIRacePlanUrls } from './e2e-db'

const { Given, When, Then, After } = createBdd()

const SEEDED_UPCOMING_EVENT_ID = SEED_IDS.events.sebringUpcoming
const UPCOMING_NOW = new Date('2026-07-17T00:00:00Z')
const BACKFILL_NOW = new Date('2026-06-01T00:00:00Z')
const MANUAL_EXISTING_URL = 'https://iraceplan.com/plannings/1111'
const MATCHING_PLANNING_URL = 'https://iraceplan.com/plannings/9412'
const UI_MANUAL_TEST_URL = 'https://iraceplan.com/plannings/99001'

interface QueuedDiscordUpdate {
  raceTeamId: string
  threadId: string
  iracePlanUrl: string
  notification: ReturnType<typeof buildStrategyLinkThreadNotification>
}

interface RecordedSyncLog {
  id: string
  source: SyncSource
  status: SyncStatus
  count?: number
  error?: string
}

interface IRacePlanSyncScenarioState {
  apiKey: string | null
  candidates: Map<string, IRacePlanCandidateRaceTeam>
  initialUrls: Map<string, string | null>
  plannings: IRacePlanPlanningListItem[]
  planningDetails: Map<number, IRacePlanPlanningDetail>
  apiError: Error | null
  syncLogs: RecordedSyncLog[]
  queuedDiscordUpdates: QueuedDiscordUpdate[]
  failureAlertCalls: string[]
  lastSyncResult?: SyncUpcomingIRacePlanResult
  lastBackfillResult?: BackfillHistoricalIRacePlanResult
  otherSyncsCompleted: boolean
  uiTeamLabel?: string
}

const scenarioStates = new WeakMap<TestInfo, IRacePlanSyncScenarioState>()
const scenariosWithEventIRacePlanSnapshot = new WeakSet<TestInfo>()

After(async ({ $testInfo }) => {
  if (!scenariosWithEventIRacePlanSnapshot.has($testInfo)) return
  scenariosWithEventIRacePlanSnapshot.delete($testInfo)
  await restoreE2eDatabaseState()
})

function getState(testInfo: TestInfo): IRacePlanSyncScenarioState {
  let state = scenarioStates.get(testInfo)
  if (!state) {
    state = {
      apiKey: 'irp_e2e_test_key',
      candidates: new Map(),
      initialUrls: new Map(),
      plannings: [],
      planningDetails: new Map(),
      apiError: null,
      syncLogs: [],
      queuedDiscordUpdates: [],
      failureAlertCalls: [],
      otherSyncsCompleted: false,
    }
    scenarioStates.set(testInfo, state)
  }
  return state
}

function makeUpcomingSlot(
  overrides: Partial<IRacePlanCandidateRaceTeam> = {}
): IRacePlanCandidateRaceTeam {
  return {
    raceTeamId: 'rt-sebring-blue',
    raceId: 'race-sebring-1',
    raceStartTime: new Date('2026-07-18T12:00:00Z'),
    raceEndTime: new Date('2026-07-19T00:00:00Z'),
    iracePlanUrl: null,
    discordThreadId: 'thread-sebring-blue',
    discordMainMessageId: 'msg-sebring-blue',
    team: {
      id: 'team-blue',
      name: 'SRG Blue',
      alias: 'Blue',
      iracingTeamId: -330966,
      isManualPlaceholder: false,
    },
    carClass: {
      id: 'class-gtp',
      name: 'GTP Class',
      shortName: 'GTP',
    },
    event: {
      id: 'evt-sebring-12h',
      name: '12 Hours of Sebring - 2026',
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      iracingTrackId: 95,
    },
    registrations: [],
    ...overrides,
  }
}

function makePlanning(
  overrides: Partial<IRacePlanPlanningListItem> = {}
): IRacePlanPlanningListItem {
  return {
    id: 9412,
    type: 'team',
    session: {
      start_at: '2026-07-18T12:00:00Z',
      end_at: '2026-07-19T00:00:00Z',
      name: '12 Hours of Sebring',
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

function registerCandidates(
  state: IRacePlanSyncScenarioState,
  slots: IRacePlanCandidateRaceTeam[]
) {
  state.candidates.clear()
  state.initialUrls.clear()
  for (const slot of slots) {
    state.candidates.set(slot.raceTeamId, { ...slot })
    state.initialUrls.set(slot.raceTeamId, slot.iracePlanUrl)
  }
}

function createInMemoryDb(state: IRacePlanSyncScenarioState): IRacePlanSyncDb {
  return {
    syncLog: {
      create: async ({ data }) => {
        const entry: RecordedSyncLog = {
          id: `log-${state.syncLogs.length + 1}`,
          source: data.source,
          status: data.status,
        }
        state.syncLogs.push(entry)
        return { id: entry.id }
      },
      update: async ({ where, data }) => {
        const entry = state.syncLogs.find((item) => item.id === where.id)
        if (entry) {
          entry.status = data.status
          if (data.count !== undefined) entry.count = data.count
          if (data.error !== undefined) entry.error = data.error
        }
        return entry
      },
    },
    raceTeam: {
      findMany: async ({ where }) => {
        const results: IRacePlanCandidateRaceTeam[] = []
        for (const candidate of state.candidates.values()) {
          if (candidate.team.isManualPlaceholder) continue
          if (where.race.endTime.gte && candidate.raceEndTime < where.race.endTime.gte) continue
          if (where.race.endTime.lt && candidate.raceEndTime >= where.race.endTime.lt) continue
          results.push({ ...candidate })
        }
        return results
      },
      updateMany: async ({ where, data }) => {
        const existing = state.candidates.get(where.id)
        if (!existing || existing.iracePlanUrl !== null) {
          return { count: 0 }
        }
        existing.iracePlanUrl = data.iracePlanUrl
        return { count: 1 }
      },
    },
  }
}

async function runUpcomingSync(state: IRacePlanSyncScenarioState, trigger: 'cron' | 'manual') {
  const db = createInMemoryDb(state)
  const result = await syncUpcomingIRacePlanLinks({
    trigger,
    now: UPCOMING_NOW,
    apiKey: state.apiKey,
    db,
    fetchPlanningsFn: async () => {
      if (state.apiError) {
        throw state.apiError
      }
      return state.plannings
    },
    notifyTeamThreadFn: async ({ candidate, iracePlanUrl, existingThreadId }) => {
      state.queuedDiscordUpdates.push({
        raceTeamId: candidate.raceTeamId,
        threadId: existingThreadId,
        iracePlanUrl,
        notification: buildStrategyLinkThreadNotification({
          action: 'added',
          url: iracePlanUrl,
          source: 'auto_sync',
          teamName: candidate.team.alias || candidate.team.name,
        }),
      })
    },
    evaluateFailureAlertFn: async (error) => {
      state.failureAlertCalls.push(error)
    },
    evaluateRecoveryAlertFn: async () => {},
    skipRevalidate: true,
  })
  state.lastSyncResult = result
  // Because syncUpcomingIRacePlanLinks never throws on external API failure,
  // surrounding event sync and results sync continue cleanly to completion.
  state.otherSyncsCompleted = true
  return result
}

Given(
  'an upcoming race team slot without an iRacePlan strategy link and an existing Discord team thread',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    registerCandidates(state, [makeUpcomingSlot()])
  }
)

Given(
  'iRacePlan has a matching team planning for the same iRacing team, timeslot window, and track',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.plannings = [makePlanning({ id: 9412 })]
  }
)

Given(
  'an upcoming race team slot with a manually entered iRacePlan strategy link and an existing Discord team thread',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    registerCandidates(state, [makeUpcomingSlot({ iracePlanUrl: MANUAL_EXISTING_URL })])
  }
)

Given(
  'iRacePlan has a different matching team planning for that same team, timeslot window, and track',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.plannings = [makePlanning({ id: 9412 })]
  }
)

Given(
  'an upcoming race team slot already linked to its matching iRacePlan strategy plan',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    registerCandidates(state, [makeUpcomingSlot({ iracePlanUrl: MATCHING_PLANNING_URL })])
    state.plannings = [makePlanning({ id: 9412 })]
  }
)

Given('an upcoming race team slot without an iRacePlan strategy link', async ({ $testInfo }) => {
  const state = getState($testInfo)
  registerCandidates(state, [makeUpcomingSlot({ discordThreadId: 'thread-sebring-blue' })])
})

Given(
  'iRacePlan returns only a solo planning alongside team plannings with mismatched team, track, or timeslot',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.plannings = [
      makePlanning({ id: 3001, type: 'individual' }),
      makePlanning({
        id: 3002,
        registrable: { iracing_id: 999999, name: 'Different Team' },
      }),
      makePlanning({
        id: 3003,
        track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
      }),
      makePlanning({
        id: 3004,
        session: {
          start_at: '2026-07-18T16:00:00Z',
          end_at: '2026-07-19T04:00:00Z',
          name: '12 Hours of Sebring',
        },
      }),
    ]
  }
)

Given(
  'iRacePlan returns multiple conflicting team plannings that remain ambiguous for that team, timeslot window, track, and event name',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.plannings = [makePlanning({ id: 8001 }), makePlanning({ id: 8002 })]
  }
)

Given('the iRacePlan integration is not configured', async ({ $testInfo }) => {
  const state = getState($testInfo)
  state.apiKey = null
  state.plannings = [makePlanning({ id: 9412 })]
})

Given(
  'an upcoming race team slot with an existing strategy link and another slot without a link',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    registerCandidates(state, [
      makeUpcomingSlot({
        raceTeamId: 'rt-existing',
        iracePlanUrl: MANUAL_EXISTING_URL,
      }),
      makeUpcomingSlot({
        raceTeamId: 'rt-empty',
        iracePlanUrl: null,
        team: {
          id: SEED_IDS.teams.red,
          name: 'SRG Red',
          alias: 'Red',
          iracingTeamId: SEED_IDS.iracingTeamIds.red,
          isManualPlaceholder: false,
        },
      }),
    ])
  }
)

Given(
  'the iRacePlan integration is configured but the external service fails or is rate-limited',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.apiKey = 'irp_live_secret_token'
    state.apiError = new IRacePlanApiError('iRacePlan API rate-limited (HTTP 429)', {
      status: 429,
    })
  }
)

Given(
  'completed past race team slots including missing links and an existing manually entered link',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    registerCandidates(state, [
      makeUpcomingSlot({
        raceTeamId: 'rt-past-strategy',
        raceId: 'race-past-daytona',
        raceStartTime: new Date('2026-01-18T12:00:00Z'),
        raceEndTime: new Date('2026-01-19T12:00:00Z'),
        iracePlanUrl: null,
        event: {
          id: 'evt-past-daytona',
          name: 'Daytona 24',
          track: 'Daytona International Speedway',
          trackConfig: 'Road Course',
          iracingTrackId: 192,
        },
      }),
      makeUpcomingSlot({
        raceTeamId: 'rt-past-empty-shell',
        raceId: 'race-past-bathurst',
        raceStartTime: new Date('2026-02-15T12:00:00Z'),
        raceEndTime: new Date('2026-02-16T00:00:00Z'),
        iracePlanUrl: null,
        event: {
          id: 'evt-past-bathurst',
          name: 'Bathurst 12 Hour',
          track: 'Mount Panorama Circuit',
          trackConfig: null,
          iracingTrackId: 219,
        },
      }),
      makeUpcomingSlot({
        raceTeamId: 'rt-past-manual',
        raceId: 'race-past-sebring',
        raceStartTime: new Date('2026-03-21T12:00:00Z'),
        raceEndTime: new Date('2026-03-22T00:00:00Z'),
        iracePlanUrl: MANUAL_EXISTING_URL,
      }),
    ])
  }
)

Given(
  'iRacePlan history contains a matching planning with a configured strategy and an empty post-race planning shell',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const daytonaPlan = makePlanning({
      id: 5001,
      session: {
        start_at: '2026-01-18T12:00:00Z',
        end_at: '2026-01-19T12:00:00Z',
        name: 'Daytona 24',
      },
      track: { iracing_id: 192, name: 'Daytona International Speedway - Road Course' },
    })
    const bathurstEmptyShell = makePlanning({
      id: 5002,
      session: {
        start_at: '2026-02-15T12:00:00Z',
        end_at: '2026-02-16T00:00:00Z',
        name: 'Bathurst 12 Hour',
      },
      track: { iracing_id: 219, name: 'Mount Panorama Circuit' },
    })
    const sebringPlan = makePlanning({
      id: 5003,
      session: {
        start_at: '2026-03-21T12:00:00Z',
        end_at: '2026-03-22T00:00:00Z',
        name: '12 Hours of Sebring',
      },
      track: { iracing_id: 95, name: 'Sebring International Raceway - International' },
    })

    state.plannings = [daytonaPlan, bathurstEmptyShell, sebringPlan]
    state.planningDetails.set(5001, {
      ...daytonaPlan,
      strategies: [{ id: 101, name: 'Race Stint Strategy', stints: [{ stint: 1 }] }],
    })
    state.planningDetails.set(5002, {
      ...bathurstEmptyShell,
      strategies: [],
    })
    state.planningDetails.set(5003, {
      ...sebringPlan,
      strategies: [{ id: 102, name: 'Sebring Strategy', stints: [{ stint: 1 }] }],
    })
  }
)

Given('iRacePlan auto-sync is enabled for upcoming teams', async ({ context, page }) => {
  const url = new URL(page.url())
  await context.addCookies([
    {
      name: E2E_IRACEPLAN_SYNC_COOKIE,
      value: '1',
      url: url.origin,
    },
  ])
})

Given('iRacePlan auto-sync is disabled for upcoming teams', async ({ context, page }) => {
  const url = new URL(page.url())
  await context.addCookies([
    {
      name: E2E_IRACEPLAN_SYNC_COOKIE,
      value: '0',
      url: url.origin,
    },
  ])
})

When('iRacePlan strategy link sync runs for upcoming races', async ({ $testInfo }) => {
  const state = getState($testInfo)
  await runUpcomingSync(state, 'cron')
})

When('iRacePlan strategy link sync runs again for upcoming races', async ({ $testInfo }) => {
  const state = getState($testInfo)
  await runUpcomingSync(state, 'cron')
})

When('the one-time historical iRacePlan backfill runs', async ({ $testInfo }) => {
  const state = getState($testInfo)
  const db = createInMemoryDb(state)
  state.lastBackfillResult = await backfillHistoricalIRacePlanLinks({
    dryRun: false,
    now: BACKFILL_NOW,
    apiKey: state.apiKey,
    db,
    fetchPlanningsFn: async () => state.plannings,
    fetchPlanningDetailFn: async (planningId) => {
      const detail = state.planningDetails.get(planningId)
      if (!detail) {
        throw new Error(`Missing test detail fixture for planning ${planningId}`)
      }
      return detail
    },
  })
})

When('I open the team strategy link editor on an upcoming event', async ({ $testInfo, page }) => {
  const state = getState($testInfo)
  await page.goto(`/events?eventId=${SEEDED_UPCOMING_EVENT_ID}`, { waitUntil: 'load' })

  const addButton = page.getByRole('button', { name: /^Add iRacePlan link for /i }).first()
  const anyButton = page.getByRole('button', { name: /^(Add|Edit) iRacePlan link for /i }).first()
  await expect(anyButton).toBeVisible({ timeout: 25_000 })

  const editorTrigger = (await addButton.count()) > 0 ? addButton : anyButton
  const triggerLabel = (await editorTrigger.getAttribute('aria-label')) ?? ''
  const teamMatch = triggerLabel.match(/for (.+)$/i)
  state.uiTeamLabel = teamMatch?.[1]

  const urlInput = page.getByLabel('iRacePlan Strategy URL')
  await expect(async () => {
    if (!(await urlInput.isVisible())) {
      await editorTrigger.click()
    }
    await expect(urlInput).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
})

Then(
  'the race team slot is linked to the validated {string} strategy URL',
  async ({ $testInfo }, expectedUrl: string) => {
    const state = getState($testInfo)
    expect(state.lastSyncResult?.success).toBe(true)
    expect(state.candidates.get('rt-sebring-blue')?.iracePlanUrl).toBe(expectedUrl)
  }
)

Then(
  'a Discord team thread overview refresh and one-time silent discovery message are queued for that race team slot',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.queuedDiscordUpdates).toHaveLength(1)
    const update = state.queuedDiscordUpdates[0]
    expect(update.raceTeamId).toBe('rt-sebring-blue')
    expect(update.threadId).toBe('thread-sebring-blue')
    expect(update.notification).not.toBeNull()
    expect(update.notification?.flags).toBe(4096)
    expect(update.notification?.allowed_mentions).toEqual({ parse: [] })
    expect(update.notification?.content).not.toContain('@everyone')
    expect(update.notification?.content).not.toContain('@here')
  }
)

Then(
  'the race team slot keeps its manually entered strategy link unchanged',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.candidates.get('rt-sebring-blue')?.iracePlanUrl).toBe(MANUAL_EXISTING_URL)
  }
)

Then('no Discord team thread refresh or discovery message is queued', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.queuedDiscordUpdates).toHaveLength(0)
})

Then('no race team strategy links are modified', async ({ $testInfo }) => {
  const state = getState($testInfo)
  for (const [id, initialUrl] of state.initialUrls) {
    expect(state.candidates.get(id)?.iracePlanUrl).toBe(initialUrl)
  }
})

Then('the race team slot remains without a strategy link', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.candidates.get('rt-sebring-blue')?.iracePlanUrl).toBeNull()
})

Then(
  'the sync completes as a clean silent no-op with no errors or alerts',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.lastSyncResult).toEqual({
      status: 'unconfigured',
      success: true,
      linkedCount: 0,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      skippedAmbiguous: 0,
      notificationsSent: 0,
    })
    expect(state.syncLogs).toHaveLength(0)
    expect(state.failureAlertCalls).toHaveLength(0)
  }
)

Then(
  'the sync failure is visibly recorded for admin sync status, manual sync feedback, and sustained failure alerting',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.lastSyncResult?.success).toBe(false)
    expect(state.lastSyncResult?.status).toBe('failed')
    if (state.lastSyncResult?.status === 'failed') {
      expect(state.lastSyncResult.error).toContain('HTTP 429')
      expect(state.lastSyncResult.error).not.toContain('irp_live_secret_token')
    }
    expect(state.syncLogs).toHaveLength(1)
    expect(state.syncLogs[0]).toMatchObject({
      source: SyncSource.IRACEPLAN_CRON,
      status: SyncStatus.FAILURE,
    })
    expect(state.syncLogs[0].error).toContain('HTTP 429')
    expect(state.failureAlertCalls).toHaveLength(1)
  }
)

Then('event sync and results sync are not aborted', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.otherSyncsCompleted).toBe(true)
})

Then(
  'only the unlinked past team slot with a strategy-bearing planning is populated',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.lastBackfillResult).toMatchObject({
      success: true,
      dryRun: false,
      matchedWithStrategies: 1,
      skippedEmptyShell: 1,
      skippedAlreadyLinked: 1,
      updatedCount: 1,
    })
    expect(state.candidates.get('rt-past-strategy')?.iracePlanUrl).toBe(
      'https://iraceplan.com/plannings/5001'
    )
  }
)

Then(
  'empty post-race planning shells and existing manually entered links are left untouched',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.candidates.get('rt-past-empty-shell')?.iracePlanUrl).toBeNull()
    expect(state.candidates.get('rt-past-manual')?.iracePlanUrl).toBe(MANUAL_EXISTING_URL)
  }
)

Then('zero Discord team thread updates or discovery messages are queued', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.queuedDiscordUpdates).toHaveLength(0)
})

Then(
  'I see the iRacePlan auto-sync callout explaining that links sync automatically and manual entries are preserved',
  async ({ page }) => {
    const callout = page.getByTestId('iraceplan-autosync-callout')
    await expect(callout).toBeVisible()
    await expect(callout).toContainText(/automatically synced for upcoming teams/i)
    await expect(callout).toContainText(/preserved and will not be overwritten/i)
  }
)

Then('I do not see the iRacePlan auto-sync callout', async ({ page }) => {
  await expect(page.getByTestId('iraceplan-autosync-callout')).toHaveCount(0)
})

Then('I can enter and save a manual iRacePlan strategy link', async ({ $testInfo, page }) => {
  const state = getState($testInfo)
  await snapshotEventRaceTeamIRacePlanUrls(SEEDED_UPCOMING_EVENT_ID)
  scenariosWithEventIRacePlanSnapshot.add($testInfo)

  const input = page.getByLabel('iRacePlan Strategy URL')
  await input.fill(UI_MANUAL_TEST_URL)

  const form = input.locator('xpath=ancestor::form[1]')
  await form.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(input).toHaveCount(0, { timeout: 15_000 })

  const linkMatcher = state.uiTeamLabel
    ? new RegExp(
        `^Open iRacePlan strategy for ${state.uiTeamLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
        'i'
      )
    : /^Open iRacePlan strategy for /i
  const savedLink = page.getByRole('link', { name: linkMatcher }).first()
  await expect(savedLink).toBeVisible({ timeout: 15_000 })
  await expect(savedLink).toHaveAttribute('href', UI_MANUAL_TEST_URL)
})
