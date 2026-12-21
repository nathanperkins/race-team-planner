import { expect, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import {
  computeDiscordThreadPlan,
  resolveDiscordThreadSelections,
  shouldRefreshDiscordThreadsAfterMerge,
  type MergeEventInput,
} from '../../lib/event-merge-utils'
import {
  resolveMergedDiscordAnnouncementState,
  type EventDiscordAnnouncementState,
} from '../../lib/event-announcement'
import { resolveMergedEventPinState, type EventPinState } from '../../lib/pinned-events'
import {
  executeAnnounceEvent,
  executePinEvent,
  executeUnpinEvent,
  type AnnounceEventActionResult,
  type PinEventActionResult,
  type PinnedEventRecord,
  type PinnedEventsDb,
  type UnpinEventActionResult,
} from '../../lib/services/pinned-events-service'
import { SEED_IDS } from '@/prisma/seed/ids'
import {
  getEventPinState,
  restoreE2eDatabaseState,
  setEventPinState,
  snapshotEventPinStates,
} from './e2e-db'

const { Given, When, Then, After } = createBdd()

const SCENARIO_NOW = new Date('2026-07-15T12:00:00.000Z')
const UPCOMING_EVENT_END = new Date('2026-07-25T18:00:00.000Z')

const SEED_SEBRING_EVENT = {
  id: SEED_IDS.events.sebringUpcoming,
  name: '[MOCK] Sebring 12hr',
  shortName: 'Sebring 12hr',
  ruleset: 'IMSA',
} as const

const SEED_ATLANTA_EVENT = {
  id: SEED_IDS.events.atlantaUpcoming,
  name: '[MOCK] Atlanta 6hr Endurance',
  shortName: 'Atlanta 6hr Endurance',
  ruleset: 'IMSA',
} as const

const SEED_MONZA_EVENT = {
  id: SEED_IDS.events.monzaUpcoming,
  name: '[MOCK] Monza 24hr Special',
  shortName: 'Monza 24hr Special',
  ruleset: 'DTM',
} as const

const SEED_COMPLETED_PETIT_EVENT = {
  id: SEED_IDS.events.petitCompleted,
  name: '[MOCK] Petit Le Mans 6hr',
  shortName: 'Petit Le Mans 6hr',
} as const

interface MergeEventFixture extends MergeEventInput {
  pinnedAt: Date | null
  pinNote: string | null
  lastDiscordAnnouncedAt?: Date | null
  lastDiscordAnnouncedBy?: string | null
}

interface BrowserPinnedEventFixture {
  id: string
  name: string
  shortName: string
  note: string | null
  ruleset?: string
  isRegistered?: boolean
}

interface PinnedEventsScenarioState {
  events: Map<string, PinnedEventRecord>
  initialSnapshots: Map<string, PinnedEventRecord>
  updateCallCount: number
  revalidatedPaths: string[]
  nonAdminResults: Array<PinEventActionResult | UnpinEventActionResult>
  upcomingEventId?: string
  pinnedUpcomingEventId?: string
  mergeSource?: MergeEventFixture
  mergeTarget?: MergeEventFixture
  mergedTargetPinState?: EventPinState
  discordCalls: string[]
  fetchCalls: string[]
  // Spotlight scenario tracking
  spotlightEventRecords: Map<
    string,
    PinnedEventRecord & EventDiscordAnnouncementState & { discordTeamsThreadId?: string | null }
  >
  spotlightSuccessResult?: PinEventActionResult
  spotlightSuccessEventId?: string
  spotlightFailureResult?: PinEventActionResult
  spotlightFailureEventId?: string
  unpinnedSpotlightEventId?: string
  mergedTargetAnnouncementState?: EventDiscordAnnouncementState
  standaloneResult?: AnnounceEventActionResult
  standaloneUpdateCount: number
  // Browser scenario tracking
  browserTargetEvent?: BrowserPinnedEventFixture
  browserPinnedEvents: BrowserPinnedEventFixture[]
  browserDismissedEvent?: BrowserPinnedEventFixture
  browserRemainingEvent?: BrowserPinnedEventFixture
  browserCompletedEvent?: BrowserPinnedEventFixture
  browserSavedNote?: string
}

const scenarioStates = new WeakMap<TestInfo, PinnedEventsScenarioState>()
const dbMutatedTests = new WeakSet<TestInfo>()

function getState(testInfo: TestInfo): PinnedEventsScenarioState {
  let state = scenarioStates.get(testInfo)
  if (!state) {
    state = {
      events: new Map(),
      initialSnapshots: new Map(),
      updateCallCount: 0,
      revalidatedPaths: [],
      nonAdminResults: [],
      discordCalls: [],
      fetchCalls: [],
      spotlightEventRecords: new Map(),
      standaloneUpdateCount: 0,
      browserPinnedEvents: [],
    }
    scenarioStates.set(testInfo, state)
  }
  return state
}

async function prepareCleanPinDatabase(testInfo: TestInfo): Promise<void> {
  if (!dbMutatedTests.has(testInfo)) {
    await snapshotEventPinStates({ clearExisting: true })
    dbMutatedTests.add(testInfo)
  }
}

// Keep After free of `{ page }` so pure-Node scenarios never launch a browser.
After(async ({ $testInfo }) => {
  if (!dbMutatedTests.has($testInfo)) return
  await restoreE2eDatabaseState()
})

function registerEvent(state: PinnedEventsScenarioState, record: PinnedEventRecord): void {
  state.events.set(record.id, { ...record })
  state.initialSnapshots.set(record.id, { ...record })
}

function createInMemoryPinnedEventsDb(state: PinnedEventsScenarioState): PinnedEventsDb {
  return {
    event: {
      findUnique: async ({ where }) => {
        const record = state.events.get(where.id)
        return record ? { ...record } : null
      },
      update: async ({ where, data }) => {
        state.updateCallCount += 1
        const existing = state.events.get(where.id)
        if (!existing) {
          throw new Error(`Event not found in in-memory DB: ${where.id}`)
        }
        const updated: PinnedEventRecord = {
          ...existing,
          pinnedAt: data.pinnedAt !== undefined ? data.pinnedAt : existing.pinnedAt,
          pinNote: data.pinNote !== undefined ? data.pinNote : existing.pinNote,
        }
        state.events.set(where.id, updated)
        return {
          id: updated.id,
          pinnedAt: updated.pinnedAt,
          pinNote: updated.pinNote,
        }
      },
    },
  }
}

function makeMergeFixture(
  id: string,
  name: string,
  raceId: string,
  classId: string,
  classExternalId: number,
  pinState: EventPinState
): MergeEventFixture {
  return {
    id,
    name,
    discordTeamsThreadId: null,
    discordTeamThreads: null,
    pinnedAt: pinState.pinnedAt,
    pinNote: pinState.pinNote,
    carClasses: [{ id: classId, externalId: classExternalId, name: 'GT3 Class', shortName: 'GT3' }],
    races: [
      {
        id: raceId,
        startTime: new Date('2026-08-01T12:00:00.000Z'),
        endTime: new Date('2026-08-02T12:00:00.000Z'),
      },
    ],
  }
}

function executeInMemoryMergePinCarryover(state: PinnedEventsScenarioState): void {
  const source = state.mergeSource
  const target = state.mergeTarget
  if (!source || !target) {
    throw new Error('Merge source and target fixtures must be initialized before merging')
  }

  const raceMapping = { [source.races[0].id]: target.races[0].id }
  const threadPlan = computeDiscordThreadPlan(source, target, raceMapping)
  const threadResolution = resolveDiscordThreadSelections(threadPlan, {})
  const hasDiscordThreadsToRefresh = shouldRefreshDiscordThreadsAfterMerge(threadResolution)

  const mergedPinState = resolveMergedEventPinState(
    { pinnedAt: source.pinnedAt, pinNote: source.pinNote },
    { pinnedAt: target.pinnedAt, pinNote: target.pinNote }
  )
  const shouldCarryOverPin = target.pinnedAt === null && mergedPinState.pinnedAt !== null

  if (shouldCarryOverPin) {
    target.pinnedAt = mergedPinState.pinnedAt
    target.pinNote = mergedPinState.pinNote
  }

  state.mergedTargetPinState = {
    pinnedAt: target.pinnedAt,
    pinNote: target.pinNote,
  }

  if (hasDiscordThreadsToRefresh) {
    state.discordCalls.push(`refreshMergedEventDiscordThreads:${target.id}`)
  }
}

Given(
  'two upcoming events are pinned in non-chronological pin order including one I am registered for and one with an admin note',
  async ({ $testInfo }) => {
    await prepareCleanPinDatabase($testInfo)
    const state = getState($testInfo)

    // Pin Monza (later start date) FIRST with an earlier pinnedAt timestamp
    const monzaNote = 'Need 2 more GT3 drivers for night stints'
    await setEventPinState(SEED_MONZA_EVENT.id, {
      pinnedAt: new Date('2026-12-01T10:00:00.000Z'),
      pinNote: monzaNote,
    })

    // Pin Sebring (sooner start date, Alice is registered) SECOND with a later pinnedAt timestamp
    const sebringNote = 'Practice server opens Wednesday'
    await setEventPinState(SEED_SEBRING_EVENT.id, {
      pinnedAt: new Date('2026-12-05T10:00:00.000Z'),
      pinNote: sebringNote,
    })

    // Expected display order is chronological by event start time: Sebring first, Monza second
    state.browserPinnedEvents = [
      {
        ...SEED_SEBRING_EVENT,
        note: sebringNote,
        isRegistered: true,
      },
      {
        ...SEED_MONZA_EVENT,
        note: monzaNote,
        isRegistered: false,
      },
    ]
  }
)

Given('an upcoming event is pinned with an admin note', async ({ $testInfo }) => {
  await prepareCleanPinDatabase($testInfo)
  const state = getState($testInfo)

  const note = 'Signups close next Friday — reserve your GT3 slot'
  await setEventPinState(SEED_ATLANTA_EVENT.id, {
    pinnedAt: new Date('2026-12-02T12:00:00.000Z'),
    pinNote: note,
  })

  state.browserTargetEvent = {
    ...SEED_ATLANTA_EVENT,
    note,
  }
})

Given('two upcoming events are pinned', async ({ $testInfo }) => {
  await prepareCleanPinDatabase($testInfo)
  const state = getState($testInfo)

  await setEventPinState(SEED_SEBRING_EVENT.id, {
    pinnedAt: new Date('2026-12-02T10:00:00.000Z'),
    pinNote: 'Sebring briefing at 18:00 UTC',
  })
  await setEventPinState(SEED_MONZA_EVENT.id, {
    pinnedAt: new Date('2026-12-03T10:00:00.000Z'),
    pinNote: 'Monza endurance roster open',
  })

  state.browserPinnedEvents = [
    { ...SEED_SEBRING_EVENT, note: 'Sebring briefing at 18:00 UTC' },
    { ...SEED_MONZA_EVENT, note: 'Monza endurance roster open' },
  ]
})

Given(
  'an upcoming event is pinned and I have dismissed it in my browser',
  async ({ page, $testInfo }) => {
    await prepareCleanPinDatabase($testInfo)
    const state = getState($testInfo)

    const note = 'Initial Monza pin before dismissal'
    await setEventPinState(SEED_MONZA_EVENT.id, {
      pinnedAt: new Date('2026-12-02T12:00:00.000Z'),
      pinNote: note,
    })

    state.browserTargetEvent = {
      ...SEED_MONZA_EVENT,
      note,
    }

    await page.goto('/')
    const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
    await expect(pinnedSection).toBeVisible()
    await expect(pinnedSection).toContainText(SEED_MONZA_EVENT.shortName)

    const dismissButton = pinnedSection.getByRole('button', {
      name: new RegExp(`Dismiss.*${SEED_MONZA_EVENT.shortName}`, 'i'),
    })
    await dismissButton.click()

    await expect(pinnedSection).toHaveCount(0)
  }
)

Given('a pinned event whose final race end time has passed', async ({ $testInfo }) => {
  await prepareCleanPinDatabase($testInfo)
  const state = getState($testInfo)

  const historicalNote = 'Completed event pin retained for audit'
  await setEventPinState(SEED_COMPLETED_PETIT_EVENT.id, {
    pinnedAt: new Date('2026-10-01T12:00:00.000Z'),
    pinNote: historicalNote,
  })

  state.browserCompletedEvent = {
    ...SEED_COMPLETED_PETIT_EVENT,
    note: historicalNote,
  }
})

Given('an upcoming event is pinned with an initial admin note', async ({ $testInfo }) => {
  await prepareCleanPinDatabase($testInfo)
  const state = getState($testInfo)

  const initialNote = 'Initial Monza admin callout'
  await setEventPinState(SEED_MONZA_EVENT.id, {
    pinnedAt: new Date('2026-12-02T12:00:00.000Z'),
    pinNote: initialNote,
  })

  state.browserTargetEvent = {
    ...SEED_MONZA_EVENT,
    note: initialNote,
  }
})

Given('an upcoming event exists', async ({ $testInfo }) => {
  const state = getState($testInfo)
  state.upcomingEventId = 'evt_upcoming_unpinned'
  state.pinnedUpcomingEventId = 'evt_upcoming_pinned'
  state.browserTargetEvent = {
    ...SEED_MONZA_EVENT,
    note: null,
  }
  registerEvent(state, {
    id: state.upcomingEventId,
    endTime: UPCOMING_EVENT_END,
    pinnedAt: null,
    pinNote: null,
  })
  registerEvent(state, {
    id: state.pinnedUpcomingEventId,
    endTime: UPCOMING_EVENT_END,
    pinnedAt: new Date('2026-07-01T10:00:00.000Z'),
    pinNote: 'Existing admin note',
  })
})

Given(
  'a pinned manual custom event with an admin note and an unpinned synced target event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.mergeSource = makeMergeFixture(
      'evt_manual_pinned',
      'Manual Watkins Glen 6h',
      'race_manual_1',
      'cls_manual_gt3',
      -101,
      {
        pinnedAt: new Date('2026-07-02T09:00:00.000Z'),
        pinNote: 'Signups close Aug 20 — need 2 more GT3 drivers',
      }
    )
    state.mergeTarget = makeMergeFixture(
      'evt_synced_unpinned',
      'iRacing Watkins Glen 6h',
      'race_synced_1',
      'cls_synced_gt3',
      101,
      {
        pinnedAt: null,
        pinNote: null,
      }
    )
  }
)

Given(
  'a pinned manual custom event and an already pinned synced target event with its own note',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.mergeSource = makeMergeFixture(
      'evt_manual_pinned_2',
      'Manual Petit Le Mans',
      'race_manual_2',
      'cls_manual_gt3_2',
      -102,
      {
        pinnedAt: new Date('2026-07-02T09:00:00.000Z'),
        pinNote: 'Manual placeholder note',
      }
    )
    state.mergeTarget = makeMergeFixture(
      'evt_synced_pinned',
      'iRacing Petit Le Mans 10h',
      'race_synced_2',
      'cls_synced_gt3_2',
      102,
      {
        pinnedAt: new Date('2026-07-06T14:30:00.000Z'),
        pinNote: 'Official synced note: teams lock Friday',
      }
    )
  }
)

Given(
  'an upcoming event and a pinned manual custom event ready to merge into a synced target event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.upcomingEventId = 'evt_upcoming_no_discord'
    registerEvent(state, {
      id: state.upcomingEventId,
      endTime: UPCOMING_EVENT_END,
      pinnedAt: null,
      pinNote: null,
    })
    state.mergeSource = makeMergeFixture(
      'evt_manual_merge_no_discord',
      'Manual Spa 24h',
      'race_manual_spa',
      'cls_manual_spa_gt3',
      -103,
      {
        pinnedAt: new Date('2026-07-03T11:00:00.000Z'),
        pinNote: 'Need night stint volunteers',
      }
    )
    state.mergeTarget = makeMergeFixture(
      'evt_synced_merge_no_discord',
      'iRacing Spa 24h',
      'race_synced_spa',
      'cls_synced_spa_gt3',
      103,
      {
        pinnedAt: null,
        pinNote: null,
      }
    )
  }
)

When(
  'I open Event Details for an upcoming unpinned event and pin it with note {string}',
  async ({ page, $testInfo }, note: string) => {
    await prepareCleanPinDatabase($testInfo)
    const state = getState($testInfo)

    state.browserTargetEvent = {
      ...SEED_MONZA_EVENT,
      note,
    }
    state.browserSavedNote = note

    await page.goto(`/events?eventId=${encodeURIComponent(SEED_MONZA_EVENT.id)}`)
    await expect(page.getByRole('heading', { level: 1, name: SEED_MONZA_EVENT.name })).toBeVisible()

    const pinButton = page.getByRole('button', { name: /^Pin$/i })
    await expect(pinButton).toBeVisible()
    await pinButton.click()

    const dialog = page.getByRole('dialog', { name: /Pin Event/i })
    await expect(dialog).toBeVisible()

    const noteTextarea = dialog.getByLabel(/Pin Note/i)
    await noteTextarea.fill(note)

    await dialog.getByRole('button', { name: /^Pin Event$/i }).click()
    await expect(dialog).toHaveCount(0, { timeout: 15_000 })
  }
)

When(
  'I apply an event filter that excludes the pinned event from the weekly schedule',
  async ({ page, $testInfo }) => {
    const state = getState($testInfo)
    const pinnedEvent = state.browserTargetEvent
    expect(pinnedEvent).toBeTruthy()

    const searchInput = page.getByLabel(/Event \/ Track/i)
    await expect(searchInput).toBeVisible()
    await searchInput.fill('Sebring')

    await expect(page).toHaveURL(/name=Sebring/)
    await expect(
      page.locator('[class*="weekGrid"]').getByRole('button', { name: /Sebring 12hr/i })
    ).toBeVisible()
    await expect(
      page
        .locator('[class*="weekGrid"]')
        .getByRole('button', { name: new RegExp(pinnedEvent!.shortName, 'i') })
    ).toHaveCount(0)
  }
)

When('I dismiss the first pinned event from Pit Wall', async ({ page, $testInfo }) => {
  const state = getState($testInfo)
  const [firstEvent, secondEvent] = state.browserPinnedEvents
  expect(firstEvent).toBeTruthy()
  expect(secondEvent).toBeTruthy()

  state.browserDismissedEvent = firstEvent
  state.browserRemainingEvent = secondEvent

  const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
  await expect(pinnedSection).toBeVisible()

  const firstItem = pinnedSection.getByRole('listitem').first()
  await expect(firstItem).toContainText(firstEvent.shortName)
  await firstItem.getByRole('button', { name: /Dismiss/i }).click()
})

When('an admin unpins that event and later re-pins it', async ({ $testInfo }) => {
  const state = getState($testInfo)
  const target = state.browserTargetEvent
  expect(target).toBeTruthy()

  await setEventPinState(target!.id, {
    pinnedAt: null,
    pinNote: null,
  })

  await setEventPinState(target!.id, {
    pinnedAt: new Date('2026-12-10T15:00:00.000Z'),
    pinNote: 'Re-pinned with a fresh callout note',
  })
})

When(
  'I update the pin note to {string} from the Admin Panel',
  async ({ page, $testInfo }, updatedNote: string) => {
    const state = getState($testInfo)
    const target = state.browserTargetEvent
    expect(target).toBeTruthy()

    const overview = page.getByRole('region', { name: 'Pinned Events' })
    await expect(overview).toBeVisible()

    await overview.getByRole('button', { name: /^Edit Note$/i }).click()
    const input = overview.getByLabel(new RegExp(`Pin note for`, 'i'))
    await expect(input).toBeVisible()
    await input.fill(updatedNote)

    await overview.getByRole('button', { name: /^Save$/i }).click()
    state.browserSavedNote = updatedNote
  }
)

When('I unpin that event from the Admin Panel', async ({ page }) => {
  const overview = page.getByRole('region', { name: 'Pinned Events' })
  await expect(overview).toBeVisible()
  await overview.getByRole('button', { name: /^Unpin$/i }).click()
})

When('I open Event Details for that upcoming event', async ({ page, $testInfo }) => {
  const state = getState($testInfo)
  const target = state.browserTargetEvent ?? { ...SEED_MONZA_EVENT, note: null }

  await page.goto(`/events?eventId=${encodeURIComponent(target.id)}`)
  await expect(page.getByRole('heading', { level: 1, name: target.name })).toBeVisible()
})

When(
  'a non-admin member attempts to pin, update the pin note of, or unpin that event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const db = createInMemoryPinnedEventsDb(state)
    const nonAdminDeps = {
      verifyAdmin: async () => ({ authorized: false }),
      db,
      revalidate: (paths: readonly string[]) => {
        state.revalidatedPaths.push(...paths)
      },
      now: SCENARIO_NOW,
    }

    const pinResult = await executePinEvent(
      state.upcomingEventId!,
      'Unauthorized pin attempt',
      nonAdminDeps
    )
    const updateNoteResult = await executePinEvent(
      state.pinnedUpcomingEventId!,
      'Unauthorized note edit',
      nonAdminDeps
    )
    const unpinResult = await executeUnpinEvent(state.pinnedUpcomingEventId!, nonAdminDeps)

    state.nonAdminResults.push(pinResult, updateNoteResult, unpinResult)
  }
)

When(
  'an admin merges the pinned manual event into the unpinned synced target event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    executeInMemoryMergePinCarryover(state)
  }
)

When(
  'an admin merges the pinned manual event into the already pinned synced target event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    executeInMemoryMergePinCarryover(state)
  }
)

When(
  'an admin pins, updates the pin note of, unpins, or merges a pinned event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const db = createInMemoryPinnedEventsDb(state)
    const adminDeps = {
      verifyAdmin: async () => ({ authorized: true }),
      db,
      revalidate: (paths: readonly string[]) => {
        state.revalidatedPaths.push(...paths)
      },
      now: SCENARIO_NOW,
    }

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      state.fetchCalls.push(String(input))
      throw new Error(`Unexpected outbound network call during pin flow: ${String(input)}`)
    }) as typeof fetch

    try {
      const pinResult = await executePinEvent(
        state.upcomingEventId!,
        'Initial pin note for Spa 24h',
        adminDeps
      )
      expect(pinResult.success).toBe(true)

      const editResult = await executePinEvent(
        state.upcomingEventId!,
        'Updated pin note: need 1 GT3 driver',
        adminDeps
      )
      expect(editResult.success).toBe(true)
      if (pinResult.success && editResult.success) {
        expect(editResult.pinnedAt).toBe(pinResult.pinnedAt)
        expect(editResult.pinNote).toBe('Updated pin note: need 1 GT3 driver')
      }

      const unpinResult = await executeUnpinEvent(state.upcomingEventId!, adminDeps)
      expect(unpinResult.success).toBe(true)

      executeInMemoryMergePinCarryover(state)
      expect(state.mergedTargetPinState).toEqual({
        pinnedAt: state.mergeSource!.pinnedAt,
        pinNote: state.mergeSource!.pinNote,
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  }
)

Then(
  'Event Details displays the {string} state and saved pin note for that event',
  async ({ page, $testInfo }, stateLabel: string) => {
    const state = getState($testInfo)
    expect(state.browserSavedNote).toBeTruthy()

    await expect(
      page.getByRole('button', { name: new RegExp(`^${stateLabel}$`, 'i') })
    ).toBeVisible()
    const pinnedNotice = page.getByRole('status', { name: 'Pinned Event Notice' })
    await expect(pinnedNotice).toBeVisible()
    await expect(pinnedNotice).toContainText(stateLabel)
    await expect(pinnedNotice).toContainText(state.browserSavedNote!)
  }
)

Then(
  'the {string} strip appears above the {string} section on Pit Wall',
  async ({ page }, pinnedSectionName: string, nextUpSectionName: string) => {
    const pinnedSection = page.getByRole('region', { name: pinnedSectionName })
    const nextUpSection = page.getByRole('region', { name: nextUpSectionName })

    await expect(pinnedSection).toBeVisible()
    await expect(nextUpSection).toBeVisible()

    const [pinnedBox, nextUpBox] = await Promise.all([
      pinnedSection.boundingBox(),
      nextUpSection.boundingBox(),
    ])
    expect(pinnedBox).not.toBeNull()
    expect(nextUpBox).not.toBeNull()
    expect(pinnedBox!.y + pinnedBox!.height).toBeLessThanOrEqual(nextUpBox!.y + 2)
  }
)

Then(
  'the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links',
  async ({ page, $testInfo }) => {
    const state = getState($testInfo)
    const expectedEvents = state.browserPinnedEvents
    expect(expectedEvents.length).toBeGreaterThanOrEqual(2)

    const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
    const items = pinnedSection.getByRole('listitem')
    await expect(items).toHaveCount(expectedEvents.length)

    for (let i = 0; i < expectedEvents.length; i++) {
      const expected = expectedEvents[i]
      const card = items.nth(i)
      await expect(card).toContainText(expected.shortName)
      await expect(card).toContainText(/\d+\s+drivers?/i)
      if (expected.note) {
        await expect(card).toContainText(expected.note)
      }
      if (expected.ruleset) {
        await expect(card).toContainText(expected.ruleset)
      }
      const detailsLink = card.getByRole('link', { name: /Event Details/i })
      await expect(detailsLink).toBeVisible()
      await expect(detailsLink).toHaveAttribute(
        'href',
        `/events?eventId=${encodeURIComponent(expected.id)}`
      )
    }
  }
)

Then(
  'the pinned event I am registered for displays a {string} indicator',
  async ({ page, $testInfo }, label: string) => {
    const state = getState($testInfo)
    const registeredEvent = state.browserPinnedEvents.find((event) => event.isRegistered)
    const unregisteredEvent = state.browserPinnedEvents.find((event) => !event.isRegistered)
    expect(registeredEvent).toBeTruthy()
    expect(unregisteredEvent).toBeTruthy()

    const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
    const registeredCard = pinnedSection
      .getByRole('listitem')
      .filter({ hasText: registeredEvent!.shortName })
    const unregisteredCard = pinnedSection
      .getByRole('listitem')
      .filter({ hasText: unregisteredEvent!.shortName })

    await expect(registeredCard).toContainText(label)
    await expect(unregisteredCard).not.toContainText(label)
  }
)

Then(
  'the pinned event appears in its chronological week card with a {string} badge',
  async ({ page, $testInfo }, badgeLabel: string) => {
    const state = getState($testInfo)
    const target = state.browserTargetEvent
    expect(target).toBeTruthy()

    const weeklyRow = page
      .locator('[class*="weekGrid"]')
      .getByRole('button', { name: new RegExp(target!.shortName, 'i') })
    await expect(weeklyRow).toBeVisible()
    await expect(weeklyRow).toContainText(badgeLabel)
  }
)

Then(
  'the {string} section displays the pinned event with its pin note and Event Details action above the filtered results',
  async ({ page, $testInfo }, sectionName: string) => {
    const state = getState($testInfo)
    const target = state.browserTargetEvent
    expect(target).toBeTruthy()

    const pinnedSection = page.getByRole('region', { name: sectionName })
    const weekGrid = page.locator('[class*="weekGrid"]')
    await expect(pinnedSection).toBeVisible()
    await expect(weekGrid).toBeVisible()

    const [pinnedBox, gridBox] = await Promise.all([
      pinnedSection.boundingBox(),
      weekGrid.boundingBox(),
    ])
    expect(pinnedBox).not.toBeNull()
    expect(gridBox).not.toBeNull()
    expect(pinnedBox!.y + pinnedBox!.height).toBeLessThanOrEqual(gridBox!.y + 2)

    await expect(pinnedSection).toContainText(target!.shortName)
    if (target!.note) {
      await expect(pinnedSection).toContainText(target!.note)
    }

    const eventCardButton = pinnedSection
      .locator('button[class*="pinnedEventRow"]')
      .filter({ hasText: target!.shortName })
      .first()
    await expect(eventCardButton).toBeVisible()
    await eventCardButton.click()

    await expect(page.getByRole('heading', { level: 1, name: target!.name })).toBeVisible()
  }
)

Then(
  'the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible',
  async ({ page, $testInfo }) => {
    const state = getState($testInfo)
    const dismissed = state.browserDismissedEvent!
    const remaining = state.browserRemainingEvent!

    const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
    await expect(pinnedSection).toBeVisible()
    await expect(pinnedSection).not.toContainText(dismissed.shortName)
    await expect(pinnedSection).toContainText(remaining.shortName)
    await expect(page.getByText(/Show dismissed/i)).toHaveCount(0)
  }
)

Then(
  'the dismissed pinned event is also hidden from the {string} section on {string} while remaining in its chronological week',
  async ({ page, $testInfo }, sectionName: string, path: string) => {
    const state = getState($testInfo)
    const dismissed = state.browserDismissedEvent!
    const remaining = state.browserRemainingEvent!

    await expect(page).toHaveURL(new RegExp(`${path.replace('/', '\\/')}(?:\\?|$)`))

    const pinnedSection = page.getByRole('region', { name: sectionName })
    await expect(pinnedSection).toBeVisible()
    await expect(pinnedSection).not.toContainText(dismissed.shortName)
    await expect(pinnedSection).toContainText(remaining.shortName)
    await expect(page.getByText(/Show dismissed/i)).toHaveCount(0)

    const weeklyRow = page
      .locator('[class*="weekGrid"]')
      .getByRole('button', { name: new RegExp(dismissed.shortName, 'i') })
    await expect(weeklyRow).toBeVisible()
  }
)

Then(
  'the re-pinned event remains dismissed and hidden from the {string} strip in my browser',
  async ({ page }, stripName: string) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Pit Wall' })).toBeVisible()
    await expect(page.getByRole('region', { name: stripName })).toHaveCount(0)
    await expect(page.getByText(/Show dismissed/i)).toHaveCount(0)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} strip',
  async ({ page }, stripName: string) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Pit Wall' })).toBeVisible()
    await expect(page.getByRole('region', { name: stripName })).toHaveCount(0)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} section',
  async ({ page }, sectionName: string) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Upcoming Events' })).toBeVisible()
    await expect(page.getByRole('region', { name: sectionName })).toHaveCount(0)
  }
)

Then(
  'the completed event retains its stored pin metadata without destructive cleanup',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const completed = state.browserCompletedEvent
    expect(completed).toBeTruthy()

    const stored = await getEventPinState(completed!.id)
    expect(stored).not.toBeNull()
    expect(stored!.pinnedAt).not.toBeNull()
    expect(stored!.pinNote).toBe(completed!.note)
  }
)

Then(
  'the Admin Panel lists the active pinned event in the {string} overview',
  async ({ page, $testInfo }, overviewName: string) => {
    const state = getState($testInfo)
    const target = state.browserTargetEvent
    expect(target).toBeTruthy()

    const overview = page.getByRole('region', { name: overviewName })
    await expect(overview).toBeVisible()
    await expect(overview).toContainText(target!.shortName)
    if (target!.note) {
      await expect(overview).toContainText(target!.note)
    }
  }
)

Then(
  'the Admin Panel shows the updated pin note {string} for that event',
  async ({ page }, note: string) => {
    const overview = page.getByRole('region', { name: 'Pinned Events' })
    await expect(overview).toBeVisible()
    await expect(overview).toContainText(note, { timeout: 15_000 })
  }
)

Then(
  'the unpinned event no longer appears in the {string} overview or on Pit Wall',
  async ({ page, $testInfo }, overviewName: string) => {
    const state = getState($testInfo)
    const target = state.browserTargetEvent
    expect(target).toBeTruthy()

    const overview = page.getByRole('region', { name: overviewName })
    await expect(overview).toBeVisible()
    await expect(overview).not.toContainText(target!.shortName)

    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Pit Wall' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Pinned Events' })).toHaveCount(0)
  }
)

Then('no pin management control is visible to me', async ({ page }) => {
  await expect(page.getByRole('button', { name: /^(Pin|Pinned)$/i })).toHaveCount(0)
})

Then(
  'the pin management request is rejected without modifying the event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.nonAdminResults).toHaveLength(3)
    for (const result of state.nonAdminResults) {
      expect(result).toEqual({
        success: false,
        error: 'Unauthorized. Admin access required.',
      })
    }
    expect(state.updateCallCount).toBe(0)
    expect(state.revalidatedPaths).toEqual([])
    for (const [id, snapshot] of state.initialSnapshots.entries()) {
      expect(state.events.get(id)).toEqual(snapshot)
    }
  }
)

Then(
  'the synced target event inherits the source pin state and pin note',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.mergedTargetPinState).toEqual({
      pinnedAt: state.mergeSource!.pinnedAt,
      pinNote: 'Signups close Aug 20 — need 2 more GT3 drivers',
    })
    expect(state.discordCalls).toEqual([])
  }
)

Then(
  'the synced target event preserves its own existing pin state and note',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.mergedTargetPinState).toEqual({
      pinnedAt: new Date('2026-07-06T14:30:00.000Z'),
      pinNote: 'Official synced note: teams lock Friday',
    })
    expect(state.discordCalls).toEqual([])
  }
)

Then('no Discord notifications or thread updates are triggered', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.discordCalls).toEqual([])
  expect(state.fetchCalls).toEqual([])
})

Then(
  'the {string} strip renders cleanly on mobile without horizontal overflow',
  async ({ page }, stripName: string) => {
    const pinnedSection = page.getByRole('region', { name: stripName })
    await expect(pinnedSection).toBeVisible()
    await expect(pinnedSection.getByRole('listitem')).toHaveCount(2)

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    )
    expect(hasHorizontalOverflow).toBe(false)
  }
)

const DRIVER_HUB_SEEDED_USERS: Record<string, { id: string; displayName: string }> = {
  alice: { id: SEED_IDS.users.alice, displayName: 'Mock Alice (AI)' },
  bob: { id: SEED_IDS.users.bob, displayName: 'Mock Bob (Builder)' },
}

When('I dismiss the first pinned event from my Driver Hub', async ({ page, $testInfo }) => {
  const state = getState($testInfo)
  const [firstEvent, secondEvent] = state.browserPinnedEvents
  expect(firstEvent).toBeTruthy()
  expect(secondEvent).toBeTruthy()

  state.browserDismissedEvent = firstEvent
  state.browserRemainingEvent = secondEvent

  const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
  await expect(pinnedSection).toBeVisible()

  const firstItem = pinnedSection.getByRole('listitem').first()
  await expect(firstItem).toContainText(firstEvent.shortName)
  await firstItem.getByRole('button', { name: /Dismiss/i }).click()
})

When('I dismiss the remaining pinned event from Pit Wall', async ({ page, $testInfo }) => {
  const state = getState($testInfo)
  const dismissed = state.browserDismissedEvent
  const remaining = state.browserRemainingEvent
  expect(dismissed).toBeTruthy()
  expect(remaining).toBeTruthy()

  await page.goto('/')
  const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
  await expect(pinnedSection).toBeVisible()
  await expect(pinnedSection).not.toContainText(dismissed!.shortName)
  await expect(pinnedSection).toContainText(remaining!.shortName)
  await expect(pinnedSection.getByRole('listitem')).toHaveCount(1)
  await pinnedSection
    .getByRole('button', { name: new RegExp(`Dismiss.*${remaining!.shortName}`, 'i') })
    .click()
  await expect(pinnedSection).toHaveCount(0)
})

When("I view teammate {string}'s Driver Hub", async ({ page }, memberName: string) => {
  const entry = DRIVER_HUB_SEEDED_USERS[memberName.trim().toLowerCase()]
  if (!entry) {
    throw new Error(`Unknown seeded teammate "${memberName}"`)
  }
  await page.goto(`/drivers/${entry.id}`)
  await expect(
    page.getByRole('heading', { name: `${entry.displayName}'s Driver Hub`, exact: true })
  ).toBeVisible()
  await expect(page.getByRole('tab', { name: /^Upcoming & Recent/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

Then(
  'the {string} strip appears above the {string} section on my Driver Hub',
  async ({ page }, pinnedSectionName: string, upcomingSectionName: string) => {
    const pinnedSection = page.getByRole('region', { name: pinnedSectionName })
    const upcomingSection = page.getByRole('region', { name: upcomingSectionName })

    await expect(pinnedSection).toBeVisible()
    await expect(upcomingSection).toBeVisible()

    const [pinnedBox, upcomingBox] = await Promise.all([
      pinnedSection.boundingBox(),
      upcomingSection.boundingBox(),
    ])
    expect(pinnedBox).not.toBeNull()
    expect(upcomingBox).not.toBeNull()
    expect(pinnedBox!.y + pinnedBox!.height).toBeLessThanOrEqual(upcomingBox!.y + 2)
  }
)

Then(
  'the dismissed pinned event is hidden from my Driver Hub while the other pinned event remains visible',
  async ({ page, $testInfo }) => {
    const state = getState($testInfo)
    const dismissed = state.browserDismissedEvent!
    const remaining = state.browserRemainingEvent!

    const pinnedSection = page.getByRole('region', { name: 'Pinned Events' })
    await expect(pinnedSection).toBeVisible()
    await expect(pinnedSection).not.toContainText(dismissed.shortName)
    await expect(pinnedSection).toContainText(remaining.shortName)
    await expect(page.getByText(/Show dismissed/i)).toHaveCount(0)
  }
)

Then(
  'the {string} strip is not displayed on the Driver Hub',
  async ({ page }, stripName: string) => {
    await expect(page.getByRole('region', { name: stripName })).toHaveCount(0)
    await expect(page.getByText(/Show dismissed/i)).toHaveCount(0)
  }
)

function createSpotlightInMemoryDb(state: PinnedEventsScenarioState): PinnedEventsDb {
  return {
    event: {
      findUnique: async ({ where }) => {
        const record = state.spotlightEventRecords.get(where.id)
        return record
          ? {
              id: record.id,
              endTime: record.endTime,
              pinnedAt: record.pinnedAt,
              pinNote: record.pinNote,
            }
          : null
      },
      update: async ({ where, data }) => {
        state.updateCallCount += 1
        const existing = state.spotlightEventRecords.get(where.id)
        if (!existing) {
          throw new Error(`Event not found in spotlight DB: ${where.id}`)
        }
        const updated = {
          ...existing,
          pinnedAt: data.pinnedAt !== undefined ? data.pinnedAt : existing.pinnedAt,
          pinNote: data.pinNote !== undefined ? data.pinNote : existing.pinNote,
        }
        state.spotlightEventRecords.set(where.id, updated)
        return {
          id: updated.id,
          pinnedAt: updated.pinnedAt,
          pinNote: updated.pinNote,
        }
      },
    },
  }
}

Given('an upcoming event exists ready for opt-in Discord spotlighting', async ({ $testInfo }) => {
  const state = getState($testInfo)
  state.spotlightEventRecords.set('evt_spotlight_ok', {
    id: 'evt_spotlight_ok',
    endTime: UPCOMING_EVENT_END,
    pinnedAt: null,
    pinNote: null,
    lastDiscordAnnouncedAt: null,
    lastDiscordAnnouncedBy: null,
    discordTeamsThreadId: null,
  })
  state.spotlightEventRecords.set('evt_spotlight_fail', {
    id: 'evt_spotlight_fail',
    endTime: UPCOMING_EVENT_END,
    pinnedAt: null,
    pinNote: null,
    lastDiscordAnnouncedAt: null,
    lastDiscordAnnouncedBy: null,
    discordTeamsThreadId: null,
  })
})

When(
  'an admin pins the event and opts into a Discord Event Spotlight with discussion thread creation',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const db = createSpotlightInMemoryDb(state)
    state.spotlightSuccessEventId = 'evt_spotlight_ok'

    state.spotlightSuccessResult = await executePinEvent(
      'evt_spotlight_ok',
      'Need 2 GT3 drivers',
      {
        verifyAdmin: async () => ({ authorized: true, session: { user: { name: 'Alice Admin' } } }),
        db,
        revalidate: (paths) => state.revalidatedPaths.push(...paths),
        now: SCENARIO_NOW,
        announceToDiscord: async (ctx) => {
          state.discordCalls.push(`spotlight:${ctx.eventId}`)
          const record = state.spotlightEventRecords.get(ctx.eventId)!
          record.discordTeamsThreadId = 'thread-created-1'
          record.lastDiscordAnnouncedAt = ctx.now
          record.lastDiscordAnnouncedBy = ctx.announcedByName
          return {
            status: 'sent',
            announcedAt: ctx.now.toISOString(),
            announcedBy: ctx.announcedByName,
            threadId: 'thread-created-1',
            threadCreated: true,
          }
        },
      },
      {
        announceOnDiscord: true,
        headline: '🏁 Unofficial Special',
        message: 'Join us Saturday!',
        createDiscussionThread: true,
      }
    )
  }
)

Then(
  'the event is pinned, the discussion thread is linked, and Discord Spotlight metadata records the announcing admin',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const record = state.spotlightEventRecords.get(state.spotlightSuccessEventId!)!
    expect(state.spotlightSuccessResult).toEqual({
      success: true,
      pinnedAt: SCENARIO_NOW.toISOString(),
      pinNote: 'Need 2 GT3 drivers',
      announcement: {
        status: 'sent',
        announcedAt: SCENARIO_NOW.toISOString(),
        announcedBy: 'Alice Admin',
        threadId: 'thread-created-1',
        threadCreated: true,
      },
    })
    expect(record.pinnedAt).toEqual(SCENARIO_NOW)
    expect(record.pinNote).toBe('Need 2 GT3 drivers')
    expect(record.discordTeamsThreadId).toBe('thread-created-1')
    expect(record.lastDiscordAnnouncedAt).toEqual(SCENARIO_NOW)
    expect(record.lastDiscordAnnouncedBy).toBe('Alice Admin')
  }
)

When(
  'Discord delivery fails during an opt-in Event Spotlight request on another upcoming event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const db = createSpotlightInMemoryDb(state)
    state.spotlightFailureEventId = 'evt_spotlight_fail'

    state.spotlightFailureResult = await executePinEvent(
      'evt_spotlight_fail',
      'Pin still saves',
      {
        verifyAdmin: async () => ({ authorized: true, session: { user: { name: 'Alice Admin' } } }),
        db,
        revalidate: (paths) => state.revalidatedPaths.push(...paths),
        now: SCENARIO_NOW,
        announceToDiscord: async () => ({
          status: 'failed',
          error: 'Discord HTTP 503',
        }),
      },
      {
        announceOnDiscord: true,
        headline: '📣 Event Spotlight',
        message: 'Check schedules',
      }
    )
  }
)

Then(
  'the pin and note are still saved while reporting the Spotlight failure without updating announcement metadata',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const record = state.spotlightEventRecords.get(state.spotlightFailureEventId!)!
    expect(state.spotlightFailureResult).toEqual({
      success: true,
      pinnedAt: SCENARIO_NOW.toISOString(),
      pinNote: 'Pin still saves',
      announcement: {
        status: 'failed',
        error: 'Discord HTTP 503',
      },
    })
    expect(record.pinnedAt).toEqual(SCENARIO_NOW)
    expect(record.pinNote).toBe('Pin still saves')
    expect(record.lastDiscordAnnouncedAt).toBeNull()
    expect(record.lastDiscordAnnouncedBy).toBeNull()
  }
)

Given(
  'a spotlighted upcoming event and a spotlighted manual custom event ready to merge into a synced event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const priorAnnouncedAt = new Date('2026-07-10T18:00:00.000Z')
    state.unpinnedSpotlightEventId = 'evt_spotlight_unpin'
    state.spotlightEventRecords.set('evt_spotlight_unpin', {
      id: 'evt_spotlight_unpin',
      endTime: UPCOMING_EVENT_END,
      pinnedAt: new Date('2026-07-09T12:00:00.000Z'),
      pinNote: 'Pinned earlier',
      lastDiscordAnnouncedAt: priorAnnouncedAt,
      lastDiscordAnnouncedBy: 'Alice Admin',
      discordTeamsThreadId: null,
    })

    const source = makeMergeFixture(
      'evt_manual_spotlight_merge',
      'Manual Enduro Spotlight',
      'r_manual_1',
      'cls_manual_gt3',
      4091,
      { pinnedAt: null, pinNote: null }
    )
    source.lastDiscordAnnouncedAt = new Date('2026-07-14T20:00:00.000Z')
    source.lastDiscordAnnouncedBy = 'Alice Admin'

    const target = makeMergeFixture(
      'evt_synced_spotlight_merge',
      'Official Synced Enduro',
      'r_synced_1',
      'cls_synced_gt3',
      4091,
      { pinnedAt: null, pinNote: null }
    )
    target.lastDiscordAnnouncedAt = null
    target.lastDiscordAnnouncedBy = null

    state.mergeSource = source
    state.mergeTarget = target
  }
)

When('an admin unpins the spotlighted upcoming event', async ({ $testInfo }) => {
  const state = getState($testInfo)
  const db = createSpotlightInMemoryDb(state)
  const res = await executeUnpinEvent(state.unpinnedSpotlightEventId!, {
    verifyAdmin: async () => ({ authorized: true }),
    db,
    revalidate: (paths) => state.revalidatedPaths.push(...paths),
  })
  expect(res).toEqual({ success: true })
})

Then(
  'the event clears pinned state while retaining its last Discord Spotlight metadata',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const record = state.spotlightEventRecords.get(state.unpinnedSpotlightEventId!)!
    expect(record.pinnedAt).toBeNull()
    expect(record.pinNote).toBeNull()
    expect(record.lastDiscordAnnouncedAt).toEqual(new Date('2026-07-10T18:00:00.000Z'))
    expect(record.lastDiscordAnnouncedBy).toBe('Alice Admin')
  }
)

When(
  'an admin merges the spotlighted manual custom event into the synced target event',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    executeInMemoryMergePinCarryover(state)
    state.mergedTargetAnnouncementState = resolveMergedDiscordAnnouncementState(
      {
        lastDiscordAnnouncedAt: state.mergeSource!.lastDiscordAnnouncedAt ?? null,
        lastDiscordAnnouncedBy: state.mergeSource!.lastDiscordAnnouncedBy ?? null,
      },
      {
        lastDiscordAnnouncedAt: state.mergeTarget!.lastDiscordAnnouncedAt ?? null,
        lastDiscordAnnouncedBy: state.mergeTarget!.lastDiscordAnnouncedBy ?? null,
      }
    )
  }
)

Then(
  'the synced target event inherits the newest Event Spotlight metadata without triggering Discord calls',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.mergedTargetAnnouncementState).toEqual({
      lastDiscordAnnouncedAt: new Date('2026-07-14T20:00:00.000Z'),
      lastDiscordAnnouncedBy: 'Alice Admin',
    })
    expect(state.discordCalls).toEqual([])
  }
)

Given(
  'an upcoming unpinned event and a completed event exist for standalone Discord spotlighting',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.spotlightEventRecords.set('evt_standalone_upcoming', {
      id: 'evt_standalone_upcoming',
      endTime: UPCOMING_EVENT_END,
      pinnedAt: null,
      pinNote: null,
      lastDiscordAnnouncedAt: null,
      lastDiscordAnnouncedBy: null,
      discordTeamsThreadId: null,
    })
    state.spotlightEventRecords.set('evt_standalone_completed', {
      id: 'evt_standalone_completed',
      endTime: new Date('2026-07-01T00:00:00.000Z'),
      pinnedAt: null,
      pinNote: null,
      lastDiscordAnnouncedAt: null,
      lastDiscordAnnouncedBy: null,
      discordTeamsThreadId: null,
    })
  }
)

When(
  'an admin sends a standalone Discord Event Spotlight without pinning',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const baseDb = createSpotlightInMemoryDb(state)
    const standaloneDb: PinnedEventsDb = {
      event: {
        findUnique: baseDb.event.findUnique,
        update: async (args) => {
          state.standaloneUpdateCount += 1
          return baseDb.event.update(args)
        },
      },
    }

    state.standaloneResult = await executeAnnounceEvent(
      'evt_standalone_upcoming',
      {
        headline: '🏁 Unofficial Enduro',
        message: 'Looking for 2 more drivers',
        createDiscussionThread: true,
      },
      {
        verifyAdmin: async () => ({ authorized: true, session: { user: { name: 'Alice Admin' } } }),
        db: standaloneDb,
        revalidate: (paths) => state.revalidatedPaths.push(...paths),
        now: SCENARIO_NOW,
        announceToDiscord: async (ctx) => {
          state.discordCalls.push(`standalone:${ctx.eventId}`)
          const record = state.spotlightEventRecords.get(ctx.eventId)!
          record.discordTeamsThreadId = 'thread-standalone-1'
          record.lastDiscordAnnouncedAt = ctx.now
          record.lastDiscordAnnouncedBy = ctx.announcedByName
          return {
            status: 'sent',
            announcedAt: ctx.now.toISOString(),
            announcedBy: ctx.announcedByName,
            threadId: 'thread-standalone-1',
            threadCreated: true,
          }
        },
      }
    )
  }
)

Then(
  'the announcement succeeds and records Spotlight metadata while leaving pinned state null',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const record = state.spotlightEventRecords.get('evt_standalone_upcoming')!
    expect(state.standaloneResult).toEqual({
      success: true,
      announcement: {
        status: 'sent',
        announcedAt: SCENARIO_NOW.toISOString(),
        announcedBy: 'Alice Admin',
        threadId: 'thread-standalone-1',
        threadCreated: true,
      },
    })
    expect(state.standaloneUpdateCount).toBe(0)
    expect(record.pinnedAt).toBeNull()
    expect(record.pinNote).toBeNull()
    expect(record.discordTeamsThreadId).toBe('thread-standalone-1')
    expect(record.lastDiscordAnnouncedAt).toEqual(SCENARIO_NOW)
    expect(record.lastDiscordAnnouncedBy).toBe('Alice Admin')
    expect(state.revalidatedPaths).toContain('/')
    expect(state.revalidatedPaths).toContain('/events')
    expect(state.revalidatedPaths).toContain('/events/evt_standalone_upcoming')
    expect(state.revalidatedPaths).toContain('/admin')
  }
)

Then(
  'standalone announcements reject non-admins, reject completed events, and share the per-event concurrency lock with pin announcements',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const db = createSpotlightInMemoryDb(state)

    const nonAdminRes = await executeAnnounceEvent('evt_standalone_upcoming', undefined, {
      verifyAdmin: async () => ({
        authorized: false,
        error: 'Unauthorized: Admin access required',
      }),
      db,
      revalidate: () => {},
      announceToDiscord: async () => {
        throw new Error('Non-admin must not announce')
      },
    })
    expect(nonAdminRes).toEqual({
      success: false,
      error: 'Unauthorized. Admin access required.',
    })

    const completedRes = await executeAnnounceEvent('evt_standalone_completed', undefined, {
      verifyAdmin: async () => ({ authorized: true }),
      db,
      revalidate: () => {},
      now: SCENARIO_NOW,
      announceToDiscord: async () => {
        throw new Error('Completed event must not announce')
      },
    })
    expect(completedRes).toEqual({
      success: false,
      error: 'Completed events cannot be announced.',
    })

    let resolveStarted!: () => void
    const startedPromise = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let releaseGate!: () => void
    const gatePromise = new Promise<void>((resolve) => {
      releaseGate = resolve
    })

    const pinPromise = executePinEvent(
      'evt_standalone_upcoming',
      'Pin with concurrent lock check',
      {
        verifyAdmin: async () => ({ authorized: true, session: { user: { name: 'Alice Admin' } } }),
        db,
        revalidate: () => {},
        now: SCENARIO_NOW,
        announceToDiscord: async () => {
          resolveStarted()
          await gatePromise
          return {
            status: 'sent',
            announcedAt: SCENARIO_NOW.toISOString(),
            announcedBy: 'Alice Admin',
            threadId: null,
            threadCreated: false,
          }
        },
      },
      { announceOnDiscord: true }
    )

    try {
      await startedPromise
      const concurrentRes = await executeAnnounceEvent('evt_standalone_upcoming', undefined, {
        verifyAdmin: async () => ({ authorized: true }),
        db,
        revalidate: () => {},
        now: SCENARIO_NOW,
        announceToDiscord: async () => {
          throw new Error('Concurrent standalone announce should be rejected by lock')
        },
      })
      expect(concurrentRes).toEqual({
        success: false,
        error: 'A Discord announcement is already being sent for this event.',
      })
    } finally {
      releaseGate()
    }

    const pinRes = await pinPromise
    expect(pinRes.success).toBe(true)
  }
)
