import { expect, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import {
  computeDiscordThreadPlan,
  resolveDiscordThreadSelections,
  shouldRefreshDiscordThreadsAfterMerge,
  type MergeEventInput,
} from '../../lib/event-merge-utils'
import { resolveMergedEventPinState, type EventPinState } from '../../lib/pinned-events'
import {
  executePinEvent,
  executeUnpinEvent,
  type PinEventActionResult,
  type PinnedEventRecord,
  type PinnedEventsDb,
  type UnpinEventActionResult,
} from '../../lib/services/pinned-events-service'

const { Given, When, Then } = createBdd()

const PENDING_IMPLEMENTATION = 'Pending implementation (#521)'
const SCENARIO_NOW = new Date('2026-07-15T12:00:00.000Z')
const UPCOMING_EVENT_END = new Date('2026-07-25T18:00:00.000Z')

function pending(detail?: string): never {
  throw new Error(detail ? `${PENDING_IMPLEMENTATION}: ${detail}` : PENDING_IMPLEMENTATION)
}

interface MergeEventFixture extends MergeEventInput {
  pinnedAt: Date | null
  pinNote: string | null
}

interface PinnedEventsBackendState {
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
}

const scenarioStates = new WeakMap<TestInfo, PinnedEventsBackendState>()

function getState(testInfo: TestInfo): PinnedEventsBackendState {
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
    }
    scenarioStates.set(testInfo, state)
  }
  return state
}

function registerEvent(state: PinnedEventsBackendState, record: PinnedEventRecord): void {
  state.events.set(record.id, { ...record })
  state.initialSnapshots.set(record.id, { ...record })
}

function createInMemoryPinnedEventsDb(state: PinnedEventsBackendState): PinnedEventsDb {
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

function executeInMemoryMergePinCarryover(state: PinnedEventsBackendState): void {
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
  async () => {
    pending()
  }
)

Given('an upcoming event is pinned with an admin note', async () => {
  pending()
})

Given('two upcoming events are pinned', async () => {
  pending()
})

Given('an upcoming event is pinned and I have dismissed it in my browser', async () => {
  pending()
})

Given('a pinned event whose final race end time has passed', async () => {
  pending()
})

Given('an upcoming event is pinned with an initial admin note', async () => {
  pending()
})

Given('an upcoming event exists', async ({ $testInfo }) => {
  const state = getState($testInfo)
  state.upcomingEventId = 'evt_upcoming_unpinned'
  state.pinnedUpcomingEventId = 'evt_upcoming_pinned'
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
  async ({ $testInfo }, note: string) => {
    pending(`${$testInfo.title} (${note})`)
  }
)

When(
  'I apply an event filter that excludes the pinned event from the weekly schedule',
  async () => {
    pending()
  }
)

When('I dismiss the first pinned event from Pit Wall', async () => {
  pending()
})

When('an admin unpins that event and later re-pins it', async () => {
  pending()
})

When(
  'I update the pin note to {string} from the Admin Panel',
  async ({ $testInfo }, updatedNote: string) => {
    pending(`${$testInfo.title} (${updatedNote})`)
  }
)

When('I unpin that event from the Admin Panel', async () => {
  pending()
})

When('I open Event Details for that upcoming event', async () => {
  pending()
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
  async ({ $testInfo }, stateLabel: string) => {
    pending(`${$testInfo.title} (${stateLabel})`)
  }
)

Then(
  'the {string} strip appears above the {string} section on Pit Wall',
  async ({ $testInfo }, pinnedSection: string, nextUpSection: string) => {
    pending(`${$testInfo.title} (${pinnedSection}, ${nextUpSection})`)
  }
)

Then(
  'the pinned events appear in chronological start time order with their admin notes, signup counts, ruleset badges, and Event Details links',
  async () => {
    pending()
  }
)

Then(
  'the pinned event I am registered for displays a {string} indicator',
  async ({ $testInfo }, label: string) => {
    pending(`${$testInfo.title} (${label})`)
  }
)

Then(
  'the pinned event appears in its chronological week card with a {string} badge',
  async ({ $testInfo }, badgeLabel: string) => {
    pending(`${$testInfo.title} (${badgeLabel})`)
  }
)

Then(
  'the {string} section displays the pinned event with its pin note and Event Details action above the filtered results',
  async ({ $testInfo }, sectionName: string) => {
    pending(`${$testInfo.title} (${sectionName})`)
  }
)

Then(
  'the dismissed pinned event is hidden from Pit Wall while the other pinned event remains visible',
  async () => {
    pending()
  }
)

Then(
  'the dismissed pinned event is also hidden from the {string} section on {string} while remaining in its chronological week',
  async ({ $testInfo }, sectionName: string, path: string) => {
    pending(`${$testInfo.title} (${sectionName}, ${path})`)
  }
)

Then(
  'the re-pinned event remains dismissed and hidden from the {string} strip in my browser',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} strip',
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)

Then(
  'the completed pinned event is not displayed in the {string} section',
  async ({ $testInfo }, sectionName: string) => {
    pending(`${$testInfo.title} (${sectionName})`)
  }
)

Then(
  'the completed event retains its stored pin metadata without destructive cleanup',
  async () => {
    pending()
  }
)

Then(
  'the Admin Panel lists the active pinned event in the {string} overview',
  async ({ $testInfo }, overviewName: string) => {
    pending(`${$testInfo.title} (${overviewName})`)
  }
)

Then(
  'the Admin Panel shows the updated pin note {string} for that event',
  async ({ $testInfo }, note: string) => {
    pending(`${$testInfo.title} (${note})`)
  }
)

Then(
  'the unpinned event no longer appears in the {string} overview or on Pit Wall',
  async ({ $testInfo }, overviewName: string) => {
    pending(`${$testInfo.title} (${overviewName})`)
  }
)

Then('no pin management control is visible to me', async () => {
  pending()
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
  async ({ $testInfo }, stripName: string) => {
    pending(`${$testInfo.title} (${stripName})`)
  }
)
