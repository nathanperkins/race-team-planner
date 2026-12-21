import { expect, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import {
  buildEventSpotlightButtons,
  buildEventSpotlightEmbed,
  buildNewEventEmbeds,
  buildOnboardingEmbed,
  buildRaceResultButtons,
  buildRaceResultEmbed,
  buildRegistrationEmbed,
  buildRosterChangesEmbed,
  buildStrategyLinkThreadNotification,
  buildTeamThreadButtons,
  buildTeamThreadEmbed,
  buildTeamsAssignedEmbeds,
  buildWeeklyScheduleEmbeds,
  getDiscordEmbedCharCount,
  resolveStrategyLinkChangeAction,
  type DiscordEmbedLike,
  type EventSpotlightNotificationData,
  type NewEventNotificationData,
  type OnboardingNotificationData,
  type RaceResultNotificationData,
  type RegistrationNotificationData,
  type RosterChange,
  type StrategyLinkThreadNotificationPayload,
  type TeamThreadEmbedData,
  type TeamsAssignedNotificationData,
  type WeeklyScheduleEvent,
} from '../../lib/discord-utils'
import { sendEventSpotlightNotification } from '../../lib/discord'
import {
  backfillHistoricalIRacePlanLinks,
  syncUpcomingIRacePlanLinks,
} from '../../lib/services/iraceplan-sync-service'

const { Given, When, Then } = createBdd()

const APP_TITLE = 'Race Team Planner'
const DISCORD_MAX_DESCRIPTION_CHARS = 4096
const DISCORD_MAX_TOTAL_EMBED_CHARS = 6000

interface StrategyLinkTransitionSnapshot {
  embed: ReturnType<typeof buildTeamThreadEmbed>
  buttons: ReturnType<typeof buildTeamThreadButtons>
  notification: StrategyLinkThreadNotificationPayload | null
}

interface DiscordNotificationState {
  newEvents?: NewEventNotificationData[]
  newEventEmbeds?: ReturnType<typeof buildNewEventEmbeds>
  eventThreadInput?: TeamsAssignedNotificationData
  knownRulesetEventEmbeds?: ReturnType<typeof buildTeamsAssignedEmbeds>
  unsetRulesetEventEmbeds?: ReturnType<typeof buildTeamsAssignedEmbeds>
  teamThreadInput?: TeamThreadEmbedData & { mainEventThreadUrl?: string }
  teamThreadEmbed?: ReturnType<typeof buildTeamThreadEmbed>
  teamThreadButtons?: ReturnType<typeof buildTeamThreadButtons>
  unsafeTeamThreadEmbed?: ReturnType<typeof buildTeamThreadEmbed>
  unsafeTeamThreadButtons?: ReturnType<typeof buildTeamThreadButtons>
  raceResultInput?: RaceResultNotificationData
  raceResultEmbed?: ReturnType<typeof buildRaceResultEmbed>
  raceResultButtons?: ReturnType<typeof buildRaceResultButtons>
  dqRaceResultEmbed?: ReturnType<typeof buildRaceResultEmbed>
  dqRaceResultButtons?: ReturnType<typeof buildRaceResultButtons>
  weeklyEvents?: WeeklyScheduleEvent[]
  weeklyEmbeds?: ReturnType<typeof buildWeeklyScheduleEmbeds>
  registrationInput?: RegistrationNotificationData
  rosterChangesInput?: RosterChange[]
  onboardingInput?: OnboardingNotificationData
  registrationEmbed?: ReturnType<typeof buildRegistrationEmbed>
  unsetRegistrationEmbed?: ReturnType<typeof buildRegistrationEmbed>
  rosterChangesEmbed?: ReturnType<typeof buildRosterChangesEmbed>
  onboardingEmbed?: ReturnType<typeof buildOnboardingEmbed>
  strategyLinkTransitions?: {
    autoSyncAdded: StrategyLinkTransitionSnapshot
    adminUpdated: StrategyLinkTransitionSnapshot
    adminCleared: StrategyLinkTransitionSnapshot
    unchangedRepeatNotifications: number
    historicalBackfillNotifications: number
  }
  spotlightInput?: EventSpotlightNotificationData & {
    guildId?: string | null
    threadId?: string | null
  }
  spotlightEmbed?: ReturnType<typeof buildEventSpotlightEmbed>
  spotlightButtons?: ReturnType<typeof buildEventSpotlightButtons>
  spotlightInvalidButtons?: ReturnType<typeof buildEventSpotlightButtons>
  spotlightPostedPayload?: Record<string, unknown>
  generatedEmbeds: DiscordEmbedLike[]
}

const scenarioStates = new WeakMap<TestInfo, DiscordNotificationState>()

function getState(testInfo: TestInfo): DiscordNotificationState {
  let state = scenarioStates.get(testInfo)
  if (!state) {
    state = { generatedEmbeds: [] }
    scenarioStates.set(testInfo, state)
  }
  return state
}

function makeNewEvent(
  overrides: Partial<NewEventNotificationData> & { name: string; raceTimes: Date[] }
): NewEventNotificationData {
  const fallbackStart =
    overrides.startTime ??
    overrides.raceTimes.find((time) => !Number.isNaN(time.getTime())) ??
    new Date('2026-03-21T12:00:00Z')
  const fallbackEnd =
    overrides.endTime ??
    (Number.isNaN(fallbackStart.getTime())
      ? fallbackStart
      : new Date(fallbackStart.getTime() + 6 * 60 * 60 * 1000))

  return {
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    startTime: fallbackStart,
    endTime: fallbackEnd,
    durationMins: 360,
    tempValue: 74,
    precipChance: 15,
    carClasses: ['LMP2', 'GT3'],
    eventUrl: `https://planner.example.com/events/${encodeURIComponent(overrides.name.toLowerCase().replace(/\s+/g, '-'))}`,
    ...overrides,
  }
}

function extractActionButtons(
  components: Array<Record<string, unknown>> | undefined
): Array<{ label: string; url: string }> {
  if (!components) return []
  const buttons: Array<{ label: string; url: string }> = []
  for (const row of components) {
    const children = row.components
    if (!Array.isArray(children)) continue
    for (const child of children) {
      if (
        child &&
        typeof child === 'object' &&
        typeof (child as { label?: unknown }).label === 'string' &&
        typeof (child as { url?: unknown }).url === 'string'
      ) {
        buttons.push({
          label: (child as { label: string }).label,
          url: (child as { url: string }).url,
        })
      }
    }
  }
  return buttons
}

Given(
  'a single newly discovered upcoming event with multiple race timeslots and car classes',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.newEvents = [
      makeNewEvent({
        name: 'Production Endurance Challenge - 2027 Season 1 - Week 5',
        seriesId: 575,
        seasonId: 6900,
        raceWeekNum: 5,
        track: 'Autodromo Internazionale del Mugello',
        trackConfig: 'Short',
        durationMins: 120,
        raceTimes: [
          new Date('2027-01-15T19:00:00Z'),
          new Date('2027-01-16T07:00:00Z'),
          new Date('2027-01-17T18:00:00Z'),
        ],
        carClasses: ['Toyota GR86', 'BMW M2 Racing (G87)', 'Renault Clio', 'Mazda MX-5 Cup 2016'],
        eventUrl: 'https://planner.example.com/events?eventId=pec-w5',
      }),
    ]
  }
)

Given(
  '7 newly discovered events spanning multiple series and weeks in unsorted order',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.newEvents = [
      // Later series: Global Endurance Series (starts Mar 28)
      makeNewEvent({
        name: 'Global Endurance Series - 2026 Season 2 - Week 3',
        seriesId: 300,
        raceWeekNum: 3,
        track: 'Watkins Glen International',
        trackConfig: 'Boot',
        durationMins: 360,
        carClasses: ['LMP2', 'GTP', 'GT3'],
        raceTimes: [new Date('2026-04-04T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=ges-w3',
      }),
      makeNewEvent({
        name: 'Global Endurance Series - 2026 Season 2 - Week 2',
        seriesId: 300,
        raceWeekNum: 2,
        track: 'Autodromo Enzo e Dino Ferrari',
        trackConfig: 'Grand Prix',
        durationMins: 360,
        carClasses: ['GT3', 'LMP2'],
        raceTimes: [new Date('2026-03-28T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=ges-w2',
      }),
      // Earlier series: Production Endurance Challenge (starts Mar 20)
      makeNewEvent({
        name: 'Production Endurance Challenge - 2026 Season 2 - Week 3',
        seriesId: 575,
        raceWeekNum: 3,
        track: 'Silverstone Circuit',
        trackConfig: 'Grand Prix',
        durationMins: 120,
        carClasses: ['Toyota GR86', 'BMW M2'],
        raceTimes: [new Date('2026-04-03T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=pec-w3',
      }),
      makeNewEvent({
        name: 'Production Endurance Challenge - 2026 Season 2 - Week 1',
        seriesId: 575,
        raceWeekNum: 1,
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        durationMins: 120,
        carClasses: ['BMW M2', 'Mazda MX-5'],
        raceTimes: [new Date('2026-03-20T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=pec-w1',
      }),
      makeNewEvent({
        name: 'Production Endurance Challenge - 2026 Season 2 - Week 2',
        seriesId: 575,
        raceWeekNum: 2,
        track: 'Road Atlanta',
        trackConfig: 'Full Course',
        durationMins: 120,
        carClasses: ['Toyota GR86', 'Mazda MX-5'],
        raceTimes: [new Date('2026-03-27T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=pec-w2',
      }),
      // Third series: Special Club Endurance (starts Apr 11)
      makeNewEvent({
        name: 'Special Club Endurance - 2026 Season 2 - Week 4',
        seriesId: 900,
        raceWeekNum: 4,
        track: 'Autodromo Nazionale Monza',
        trackConfig: 'Grand Prix',
        durationMins: 720,
        carClasses: ['GT3'],
        raceTimes: [new Date('2026-04-11T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=sce-w4',
      }),
      makeNewEvent({
        name: 'Global Endurance Series - 2026 Season 2 - Week 4',
        seriesId: 300,
        raceWeekNum: 4,
        track: 'Fuji International Speedway',
        trackConfig: 'GP',
        durationMins: 360,
        carClasses: ['GT3', 'GTP', 'LMP2'],
        raceTimes: [new Date('2026-04-11T18:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=ges-w4',
      }),
    ]
  }
)

Given(
  'a large multi-week rollout of {int} newly discovered events across a full season',
  async ({ $testInfo }, count: number) => {
    const state = getState($testInfo)
    const weekBaseUtc = Date.parse('2026-03-17T12:00:00Z')
    const events: NewEventNotificationData[] = []

    // Put 30 weeks under Series 1 so that Series 1 itself spans across embed chunk boundaries,
    // and place the remaining events in Series 2.
    for (let i = 0; i < count; i += 1) {
      const inFirstSeries = i < 30
      const weekNum = inFirstSeries ? i + 1 : i - 29
      const raceTime = new Date(weekBaseUtc + (inFirstSeries ? i : i + 1) * 7 * 24 * 60 * 60 * 1000)
      events.push(
        makeNewEvent({
          name: inFirstSeries
            ? `Global Endurance Rollout Series - 2026 Season 2 - Week ${weekNum}`
            : `Touring Car Marathon Series - 2026 Season 2 - Week ${weekNum}`,
          seriesId: inFirstSeries ? 101 : 202,
          raceWeekNum: weekNum,
          track: `Circuit de la Sarthe International Endurance Circuit Layout Variant Number ${String(i + 1).padStart(2, '0')}`,
          trackConfig: '24 Heures du Mans Historic Layout',
          raceTimes: [raceTime],
          durationMins: 360,
          carClasses: ['GTP', 'LMP2', 'GT3', 'GT4'],
          eventUrl: `https://planner.example.com/events?eventId=rollout-event-${String(i + 1).padStart(2, '0')}`,
        })
      )
    }

    state.newEvents = events.reverse()
  }
)

Given(
  'newly discovered events spanning a cross-year season rollover alongside a pre-anchor date and an invalid date',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const invalidDate = new Date('not-a-valid-date')
    state.newEvents = [
      makeNewEvent({
        name: 'Mystery Unscheduled Event',
        startTime: invalidDate,
        endTime: invalidDate,
        raceTimes: [invalidDate],
        eventUrl: 'https://planner.example.com/events?eventId=mystery',
      }),
      makeNewEvent({
        name: 'Winter Endurance Series - 2026 Season 1 - Week 1',
        seriesId: 400,
        raceWeekNum: null,
        raceTimes: [new Date('2025-12-20T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=s1w1',
      }),
      makeNewEvent({
        name: 'Winter Endurance Series - 2025 Season 4 - Week 13',
        seriesId: 400,
        raceWeekNum: null,
        raceTimes: [new Date('2025-12-13T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=s4w13',
      }),
      makeNewEvent({
        name: 'Pre-Anchor Classic',
        raceTimes: [new Date('2024-11-01T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=pre-anchor',
      }),
      makeNewEvent({
        name: 'Winter Endurance Series - 2026 Season 1 - Week 2',
        seriesId: 400,
        raceWeekNum: 2,
        raceTimes: [new Date('2025-12-27T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=s1w2',
      }),
      makeNewEvent({
        name: 'Winter Endurance Series - 2025 Season 4 - Week 12',
        seriesId: 400,
        raceWeekNum: 12,
        raceTimes: [new Date('2025-12-06T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=s4w12',
      }),
    ]
  }
)

When('the new events Discord announcement is built', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.newEvents).toBeDefined()
  state.newEventEmbeds = buildNewEventEmbeds(state.newEvents!, APP_TITLE)
  state.generatedEmbeds = state.newEventEmbeds
})

Then(
  'it produces a single shortened series-grouped embed listing duration and sorted car classes on the header',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    expect(embeds).toHaveLength(1)
    expect(embeds[0].title).toBe('🆕 New Event Discovered')
    const [header] = embeds[0].description.split('\n')
    expect(header).toBe(
      '**Production Endurance Challenge** • 2h • BMW M2 Racing (G87), Mazda MX-5 Cup 2016, Renault Clio, Toyota GR86'
    )
  }
)

Then(
  'the embed links the week and track with date only while omitting individual race timeslots',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const desc = embeds[0].description
    expect(desc).toContain(
      '• [Wk 5: Autodromo Internazionale del Mugello (Short)](https://planner.example.com/events?eventId=pec-w5)'
    )
    expect(desc).toMatch(/<t:\d+:D>/)
    expect(desc).not.toMatch(/<t:\d+:F>/)
    expect(desc).not.toContain('Race Times')
    expect(desc).not.toContain('74°F')
  }
)

Then(
  'it groups the events under bold series headers ordered chronologically with duration, sorted car classes, and week counts',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    expect(embeds).toHaveLength(1)
    expect(embeds[0].title).toBe('🆕 7 New Events Discovered')

    const desc = embeds[0].description
    const pecIdx = desc.indexOf(
      '**Production Endurance Challenge** • 2h • BMW M2, Mazda MX-5, Toyota GR86 (3 weeks)'
    )
    const gesIdx = desc.indexOf('**Global Endurance Series** • 6h • GT3, GTP, LMP2 (3 weeks)')
    const sceIdx = desc.indexOf('**Special Club Endurance** • 12h • GT3')

    expect(pecIdx).toBe(0)
    expect(gesIdx).toBeGreaterThan(pecIdx)
    expect(sceIdx).toBeGreaterThan(gesIdx)
  }
)

Then(
  'each series lists its weeks chronologically as clickable bullets without individual race timeslots',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const desc = embeds[0].description
    expect(desc).not.toContain('Race Times')
    expect(desc).not.toMatch(/<t:\d+:F>/)

    const pecW1 = desc.indexOf(
      '[Wk 1: Sebring International Raceway (International)](https://planner.example.com/events?eventId=pec-w1)'
    )
    const pecW2 = desc.indexOf(
      '[Wk 2: Road Atlanta (Full Course)](https://planner.example.com/events?eventId=pec-w2)'
    )
    const pecW3 = desc.indexOf(
      '[Wk 3: Silverstone Circuit (Grand Prix)](https://planner.example.com/events?eventId=pec-w3)'
    )
    expect(pecW1).toBeGreaterThan(0)
    expect(pecW2).toBeGreaterThan(pecW1)
    expect(pecW3).toBeGreaterThan(pecW2)

    const gesW2 = desc.indexOf(
      '[Wk 2: Autodromo Enzo e Dino Ferrari (Grand Prix)](https://planner.example.com/events?eventId=ges-w2)'
    )
    const gesW3 = desc.indexOf(
      '[Wk 3: Watkins Glen International (Boot)](https://planner.example.com/events?eventId=ges-w3)'
    )
    const gesW4 = desc.indexOf(
      '[Wk 4: Fuji International Speedway (GP)](https://planner.example.com/events?eventId=ges-w4)'
    )
    expect(gesW2).toBeGreaterThan(pecW3)
    expect(gesW3).toBeGreaterThan(gesW2)
    expect(gesW4).toBeGreaterThan(gesW3)
  }
)

Then(
  'it splits across multiple continuation embeds with no orphaned series headers',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    expect(embeds.length).toBeGreaterThan(1)
    expect(embeds[0].title).toBe('🆕 45 New Events Discovered')
    for (let i = 1; i < embeds.length; i += 1) {
      expect(embeds[i].title).toBe('🆕 45 New Events Discovered (cont.)')
    }

    for (const embed of embeds) {
      const lines = embed.description
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      expect(lines.length).toBeGreaterThan(1)
      // An embed must never end with a standalone series header.
      const lastLine = lines[lines.length - 1]
      expect(lastLine.startsWith('• ')).toBe(true)
      // Every series header line must immediately precede an event bullet line.
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].startsWith('**')) {
          expect(lines[i + 1]?.startsWith('• ')).toBe(true)
        }
      }
    }
  }
)

Then(
  'any series spanning an embed boundary repeats its bold header with {string}',
  async ({ $testInfo }, contSuffix: string) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const hasContinuedSeriesHeader = embeds
      .slice(1)
      .some((embed) =>
        embed.description
          .split('\n')
          .some(
            (line) =>
              line.startsWith('**Global Endurance Rollout Series') && line.includes(contSuffix)
          )
      )
    expect(hasContinuedSeriesHeader).toBe(true)
  }
)

Then(
  'all {int} events appear in the digest while staying within Discord character limits',
  async ({ $testInfo }, expectedCount: number) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const combined = embeds.map((embed) => embed.description).join('\n')
    const eventLines = combined.split('\n').filter((line) => line.startsWith('• ['))
    expect(eventLines).toHaveLength(expectedCount)

    for (const embed of embeds) {
      expect(embed.description.length).toBeLessThanOrEqual(DISCORD_MAX_DESCRIPTION_CHARS)
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(DISCORD_MAX_TOTAL_EMBED_CHARS)
    }
  }
)

Then(
  "the cross-year rollover sorts chronologically from Season 4 Week 13 into next year's Season 1 Week 1",
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const combined = embeds.map((embed) => embed.description).join('\n')

    const s4w12 = combined.indexOf('[Wk 12:')
    const s4w13 = combined.indexOf('[Wk 13:')
    const s1w1 = combined.indexOf('[Wk 1:')
    const s1w2 = combined.indexOf('[Wk 2:')

    const s4w12Url = combined.indexOf('eventId=s4w12')
    const s4w13Url = combined.indexOf('eventId=s4w13')
    const s1w1Url = combined.indexOf('eventId=s1w1')
    const s1w2Url = combined.indexOf('eventId=s1w2')

    expect(s4w12).toBeGreaterThanOrEqual(0)
    expect(s4w13).toBeGreaterThan(s4w12)
    expect(s1w1).toBeGreaterThan(s4w13)
    expect(s1w2).toBeGreaterThan(s1w1)

    expect(s4w12Url).toBeGreaterThan(s4w12)
    expect(s4w13Url).toBeGreaterThan(s4w13)
    expect(s1w1Url).toBeGreaterThan(s1w1)
    expect(s1w2Url).toBeGreaterThan(s1w2)
  }
)

Then(
  'the pre-anchor and invalid-date events render safely with {string} last and no NaN timestamps',
  async ({ $testInfo }, unscheduledLabel: string) => {
    const embeds = getState($testInfo).newEventEmbeds ?? []
    const combined = embeds.map((embed) => embed.description).join('\n')

    expect(combined).toContain('**Pre-Anchor Classic**')
    expect(combined).toContain('**Mystery Unscheduled Event**')
    expect(combined).toContain(`— ${unscheduledLabel}`)
    expect(combined).not.toContain('NaN')

    // Pre-anchor dated group sorts first; valid Winter Endurance comes next; invalid-date Unscheduled sorts last.
    const preAnchorIdx = combined.indexOf('**Pre-Anchor Classic**')
    const winterIdx = combined.indexOf('**Winter Endurance Series**')
    const unscheduledIdx = combined.indexOf('**Mystery Unscheduled Event**')
    expect(preAnchorIdx).toBeGreaterThanOrEqual(0)
    expect(winterIdx).toBeGreaterThan(preAnchorIdx)
    expect(unscheduledIdx).toBeGreaterThan(winterIdx)
  }
)

Then(
  'every generated Discord embed stays within Discord character limits',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).generatedEmbeds
    expect(embeds.length).toBeGreaterThan(0)
    for (const embed of embeds) {
      if (embed.description) {
        expect(embed.description.length).toBeLessThanOrEqual(DISCORD_MAX_DESCRIPTION_CHARS)
      }
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(DISCORD_MAX_TOTAL_EMBED_CHARS)
    }
  }
)

Given(
  'an event thread payload with timeslots, car classes, and assigned teams',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.eventThreadInput = {
      eventName: 'Nürburgring Endurance Championship - 2026 Season 2',
      raceUrl: 'https://planner.example.com/events/nec-2026',
      track: 'Nürburgring Combined',
      trackConfig: 'Gesamtstrecke VLN',
      tempValue: 64,
      precipChance: 25,
      carClasses: ['GT4', 'GT3'],
      timeslots: [
        {
          raceStartTime: new Date('2026-04-11T12:00:00Z'),
          teams: [
            {
              name: 'Team Apex',
              carClassName: 'GT3',
              avgSof: 2850,
              threadUrl: 'https://discord.com/channels/guild-1/team-thread-1',
              members: [
                { name: 'Alice', carClass: 'GT3', discordId: '1001' },
                { name: 'Bob', carClass: 'GT3', discordId: '1002' },
              ],
            },
          ],
          unassigned: [{ name: 'Charlie', carClass: 'GT4', discordId: '1003' }],
        },
      ],
    }
  }
)

When(
  'the event thread overview is built for a known sporting ruleset {string} and for an unset sporting ruleset',
  async ({ $testInfo }, ruleset: string) => {
    const state = getState($testInfo)
    expect(state.eventThreadInput).toBeDefined()
    state.knownRulesetEventEmbeds = buildTeamsAssignedEmbeds(
      { ...state.eventThreadInput!, durationMins: 240, sportingRuleset: ruleset },
      APP_TITLE
    )
    state.unsetRulesetEventEmbeds = buildTeamsAssignedEmbeds(
      { ...state.eventThreadInput!, durationMins: null, sportingRuleset: null },
      APP_TITLE
    )
    state.generatedEmbeds = [...state.knownRulesetEventEmbeds, ...state.unsetRulesetEventEmbeds]
  }
)

Then(
  'the known-ruleset event overview includes the race duration and sporting pit rules summary alongside track, timeslots, classes, and rosters',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).knownRulesetEventEmbeds ?? []
    expect(embeds).toHaveLength(1)

    const desc = embeds[0].description
    expect(embeds[0].title).toBe('🏁 Event Thread: Nürburgring Endurance Championship')
    expect(desc).toContain('**🏟️ Track:** Nürburgring Combined (Gesamtstrecke VLN)')
    expect(desc).toContain('**⏱️ Duration:** 4h')
    expect(desc).toContain('**🌤️ Weather:** 64°F, 25% Rain')
    expect(desc.indexOf('**🏟️ Track:**')).toBeLessThan(desc.indexOf('**⏱️ Duration:**'))
    expect(desc.indexOf('**⏱️ Duration:**')).toBeLessThan(desc.indexOf('**🌤️ Weather:**'))
    expect(desc).toContain(
      '**⛽ Pit Rules:** **NEC** — Simultaneous fuel & tires • Slow Nürburgring fuel pumps'
    )
    expect(desc).toContain('**🕐 Race Times:**')
    expect(desc).toContain('**🏎 Classes:**')
    expect(desc.indexOf('• GT3')).toBeLessThan(desc.indexOf('• GT4'))
    expect(desc).toContain('**Team Apex** • GT3 • 2850 SOF')
    expect(desc).toContain('↳ [Team Thread](https://discord.com/channels/guild-1/team-thread-1)')
    expect(desc).toContain('<@1001>')
    expect(desc).toContain('**Unassigned - GT4**')
  }
)

Then(
  'the unset-ruleset event overview omits the Duration and Pit Rules sections',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).unsetRulesetEventEmbeds ?? []
    expect(embeds).toHaveLength(1)
    expect(embeds[0].description).not.toContain('Duration')
    expect(embeds[0].description).not.toContain('Pit Rules')
  }
)

Given(
  'a team thread payload for crew members with an iRacePlan strategy link and sporting ruleset {string}',
  async ({ $testInfo }, ruleset: string) => {
    const state = getState($testInfo)
    state.teamThreadInput = {
      teamName: 'Official Endurance Squad',
      teamAlias: 'Team Blue',
      eventName: 'Sebring 12 Hours',
      raceStartTime: new Date('2026-03-21T12:00:00Z'),
      carClassName: 'GTP',
      members: ['Alice', 'Bob', 'Charlie'],
      track: 'Sebring International Raceway',
      trackConfig: 'International',
      tempValue: 78,
      precipChance: 10,
      sportingRuleset: ruleset,
      iracePlanUrl: 'https://iraceplan.com/plans/sebring-12h-blue',
      raceUrl: 'https://planner.example.com/events/sebring-12h',
      mainEventThreadUrl: 'https://discord.com/channels/guild-1/event-thread-1',
      createdByName: 'Admin One',
      editedByName: 'Admin Two',
    }
  }
)

When('the team thread overview is built', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.teamThreadInput).toBeDefined()
  const input = state.teamThreadInput!

  state.teamThreadEmbed = buildTeamThreadEmbed(input, APP_TITLE)
  state.teamThreadButtons = buildTeamThreadButtons({
    eventUrl: input.raceUrl,
    mainEventThreadUrl: input.mainEventThreadUrl,
    iracePlanUrl: input.iracePlanUrl,
  })

  state.unsafeTeamThreadEmbed = buildTeamThreadEmbed(
    { ...input, iracePlanUrl: 'https://evil.example.com/phish', sportingRuleset: null },
    APP_TITLE
  )
  state.unsafeTeamThreadButtons = buildTeamThreadButtons({
    eventUrl: 'javascript:alert(1)',
    mainEventThreadUrl: input.mainEventThreadUrl,
    iracePlanUrl: 'javascript:alert(1)',
  })

  state.generatedEmbeds = [state.teamThreadEmbed, state.unsafeTeamThreadEmbed]
})

Then(
  'the team thread embed displays the team crew, car class, race start time, sporting pit rules, and iRacePlan link',
  async ({ $testInfo }) => {
    const embed = getState($testInfo).teamThreadEmbed
    expect(embed).toBeDefined()
    expect(embed!.title).toBe('🏎️ Team Thread: Team Blue')

    const fieldByName = new Map(embed!.fields.map((field) => [field.name, field.value]))
    expect(fieldByName.get('🏎️ Team')).toBe('Team Blue')
    expect(fieldByName.get('🏁 Class')).toBe('GTP')
    expect(fieldByName.get('🕐 Race Start')).toMatch(/^<t:\d+:F>$/)
    expect(fieldByName.get('👥 Members')).toBe('Alice\nBob\nCharlie')
    expect(fieldByName.get('📋 Strategy Plan')).toBe(
      '[Open in iRacePlan](https://iraceplan.com/plans/sebring-12h-blue)'
    )
    expect(fieldByName.get('⛽ Pit Rules')).toBe(
      '**IMSA** — Simultaneous fuel & tires • Standard fuel rate'
    )
  }
)

Then(
  'the team thread action buttons include {string}, {string}, and {string}',
  async ({ $testInfo }, firstLabel: string, secondLabel: string, thirdLabel: string) => {
    const buttons = getState($testInfo).teamThreadButtons ?? []
    expect(buttons.map((button) => button.label)).toEqual([firstLabel, secondLabel, thirdLabel])
    expect(buttons[0].url).toBe('https://planner.example.com/events/sebring-12h')
    expect(buttons[1].url).toBe('https://discord.com/channels/guild-1/event-thread-1')
    expect(buttons[2].url).toBe('https://iraceplan.com/plans/sebring-12h-blue')
  }
)

Then(
  'unsafe event or non-iRacePlan strategy URLs are omitted from the team thread embed and action buttons',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const unsafeFieldNames = (state.unsafeTeamThreadEmbed?.fields ?? []).map((field) => field.name)
    expect(unsafeFieldNames).not.toContain('📋 Strategy Plan')
    expect(unsafeFieldNames).not.toContain('⛽ Pit Rules')

    const unsafeButtonLabels = (state.unsafeTeamThreadButtons ?? []).map((button) => button.label)
    expect(unsafeButtonLabels).toEqual(['View Main Event Thread'])
  }
)

Given(
  'a verified finished team race result earning both a Gold Podium Trophy and a Gold Dentistry Award',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.raceResultInput = {
      eventName: 'Sebring 12 Hours',
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      carClassName: 'GT3',
      teamName: 'Team Apex GT3',
      subsessionId: 77123456,
      startTime: new Date('2026-03-21T12:00:00Z'),
      raceDurationMins: 720, // 12h -> 18x = 1.50x/hr (Gold Dentistry <= 2x/hr)
      finishPosition: 4,
      finishPositionInClass: 1, // Gold Podium
      carsInClass: 24,
      carsOverall: 50,
      strengthOfField: 3120,
      lapsComplete: 342,
      incidents: 18,
      isFinished: true,
      isDisqualified: false,
      drivers: [
        { custId: 202, displayName: 'Charlie iRacing', plannerName: 'Charlie' },
        { custId: 101, displayName: 'Alice iRacing', plannerName: 'Alice' },
        { custId: 303, displayName: 'Bob iRacing', plannerName: null },
      ],
      eventUrl: 'https://planner.example.com/events?eventId=evt_sebring',
      trophyRoomUrl: 'https://planner.example.com/trophy-room?trophy=res_sebring_1',
    }
  }
)

When('the race result Discord announcement is built', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.raceResultInput).toBeDefined()
  const input = state.raceResultInput!

  state.raceResultEmbed = buildRaceResultEmbed(input, APP_TITLE)
  state.raceResultButtons = buildRaceResultButtons(input)

  const dqInput: RaceResultNotificationData = {
    ...input,
    isDisqualified: true,
    reasonOut: 'Minimum drive time not met',
  }
  state.dqRaceResultEmbed = buildRaceResultEmbed(dqInput, APP_TITLE)
  state.dqRaceResultButtons = buildRaceResultButtons(dqInput)
  state.generatedEmbeds = [state.raceResultEmbed, state.dqRaceResultEmbed]
})

Then(
  'the race result embed highlights the finish position, Podium Trophy, Dentistry Award with clean rate, incidents, and sorted drivers',
  async ({ $testInfo }) => {
    const embed = getState($testInfo).raceResultEmbed
    expect(embed).toBeDefined()
    expect(embed!.title).toBe('🥇 Team Apex GT3 — Sebring 12 Hours')
    expect(embed!.description).toContain('🥇 **Podium Trophy:** 1st of 24 in GT3')
    expect(embed!.description).toContain(
      '🦷✨ **Dentistry Award:** Gold Dentistry · 1.50x/hr (18x in 12h)'
    )

    const fieldByName = new Map(embed!.fields.map((field) => [field.name, field.value]))
    expect(fieldByName.get('🏁 Class Finish')).toBe('1st of 24 in GT3')
    expect(fieldByName.get('📊 Overall')).toBe('4th of 50')
    expect(fieldByName.get('⚠️ Incidents')).toBe('18x')
    expect(fieldByName.get('👥 Drivers')).toBe('• Alice\n• Bob iRacing\n• Charlie')
  }
)

Then(
  'the race result action buttons include the official iRacing result, View Event, and View Trophy Room links',
  async ({ $testInfo }) => {
    const buttons = extractActionButtons(getState($testInfo).raceResultButtons)
    expect(buttons.map((button) => button.label)).toEqual([
      'iRacing Result',
      'View Event',
      'View Trophy Room',
    ])
    expect(buttons[0].url).toContain('subsessionid=77123456')
    expect(buttons[1].url).toBe('https://planner.example.com/events?eventId=evt_sebring')
    expect(buttons[2].url).toBe('https://planner.example.com/trophy-room?trophy=res_sebring_1')
  }
)

Then(
  'a disqualified result omits Podium and Dentistry awards and the Trophy Room button',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const dqEmbed = state.dqRaceResultEmbed!
    expect(dqEmbed.title.startsWith('🏁 ')).toBe(true)
    expect(dqEmbed.description).toContain(
      '⚠️ **Status:** Disqualified (Minimum drive time not met)'
    )
    expect(dqEmbed.description).not.toContain('Podium Trophy')
    expect(dqEmbed.description).not.toContain('Dentistry Award')

    const dqButtons = extractActionButtons(state.dqRaceResultButtons)
    expect(dqButtons.map((button) => button.label)).toEqual(['iRacing Result', 'View Event'])
  }
)

Given(
  '2 upcoming weekend events where one has registered drivers and one has no registrations yet',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.weeklyEvents = [
      {
        name: 'IMSA Endurance Series',
        track: 'Daytona International Speedway',
        durationMins: 160,
        startTime: new Date('2026-04-11T12:00:00Z'),
        endTime: new Date('2026-04-11T18:00:00Z'),
        raceTimes: [new Date('2026-04-11T18:00:00Z'), new Date('2026-04-11T12:00:00Z')],
        tempValue: 72,
        precipChance: 20,
        carClasses: ['LMP2', 'GT3', 'GTP'],
        registeredUsers: [
          { name: 'Charlie' },
          { name: 'Alice', discordId: '2001' },
          { name: 'Bob', discordId: '2002' },
        ],
        eventUrl: 'https://planner.example.com/events?eventId=evt_imsa',
      },
      {
        name: 'Global Endurance Tour',
        track: 'Circuit de Spa-Francorchamps',
        durationMins: null,
        startTime: new Date('2026-04-12T12:00:00Z'),
        endTime: new Date('2026-04-12T18:00:00Z'),
        raceTimes: [new Date('2026-04-12T12:00:00Z')],
        tempValue: null,
        precipChance: null,
        carClasses: ['GT3'],
        registeredUsers: [],
        eventUrl: 'https://planner.example.com/events?eventId=evt_get',
      },
    ]
  }
)

When('the weekly schedule Discord summary is built', async ({ $testInfo }) => {
  const state = getState($testInfo)
  expect(state.weeklyEvents).toBeDefined()
  state.weeklyEmbeds = buildWeeklyScheduleEmbeds(state.weeklyEvents!)
  state.generatedEmbeds = state.weeklyEmbeds
})

Then(
  'it produces {int} weekly schedule embeds with race duration when known, sorted race times, sorted car classes, and event links',
  async ({ $testInfo }, expectedCount: number) => {
    const embeds = getState($testInfo).weeklyEmbeds ?? []
    expect(embeds).toHaveLength(expectedCount)

    const first = embeds[0]
    expect(first.title).toBe('📅 IMSA Endurance Series')
    expect(first.url).toBe('https://planner.example.com/events?eventId=evt_imsa')
    expect(first.description).toContain('⏱️ **Duration:** 2h 40m')
    expect(first.description).toContain('🌤️ **Weather:** 72°F, 20% Rain')
    expect(first.description.indexOf('🏟️ **Track:**')).toBeLessThan(
      first.description.indexOf('⏱️ **Duration:**')
    )
    expect(first.description.indexOf('⏱️ **Duration:**')).toBeLessThan(
      first.description.indexOf('🌤️ **Weather:**')
    )

    expect(embeds[1].description).not.toContain('Duration')

    const earlyUnix = Math.floor(Date.parse('2026-04-11T12:00:00Z') / 1000)
    const lateUnix = Math.floor(Date.parse('2026-04-11T18:00:00Z') / 1000)
    expect(first.description.indexOf(`<t:${earlyUnix}:F>`)).toBeLessThan(
      first.description.indexOf(`<t:${lateUnix}:F>`)
    )
    expect(first.description.indexOf('• GT3')).toBeLessThan(first.description.indexOf('• GTP'))
    expect(first.description.indexOf('• GTP')).toBeLessThan(first.description.indexOf('• LMP2'))
  }
)

Then(
  'the registered event mentions signed-up drivers while the empty event invites the first registration',
  async ({ $testInfo }) => {
    const embeds = getState($testInfo).weeklyEmbeds ?? []
    expect(embeds[0].description).toContain('• <@2001>\n• <@2002>\n• Charlie')
    expect(embeds[1].description).toContain('🌤️ **Weather:** Unknown')
    expect(embeds[1].description).toContain('No registrations yet — be the first!')
  }
)

Given(
  'a race registration with same-class drivers, a roster change summary with a dropped driver, and a newly onboarded member missing a required team',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.registrationInput = {
      userName: 'Alice',
      eventName: 'Watkins Glen 6 Hours',
      raceStartTime: new Date('2026-06-20T12:00:00Z'),
      durationMins: 360,
      carClassId: 'class_gt3',
      carClassName: 'GT3',
      eventUrl: 'https://planner.example.com/events?eventId=evt_glen',
      userGuideUrl: 'https://guide.example.com/signup',
      discordUser: { id: '3001', name: 'Alice' },
      otherRegisteredDrivers: [
        { name: 'Bob', carClassId: 'class_gt3', carClassName: 'GT3', discordId: '3002' },
        { name: 'Charlie', carClassId: 'class_lmp2', carClassName: 'LMP2', discordId: '3003' },
      ],
      threadId: 'thread_glen',
      guildId: 'guild_1',
      track: 'Watkins Glen International',
      trackConfig: 'Boot',
    }
    state.rosterChangesInput = [
      {
        type: 'dropped',
        driverName: 'Bob',
        fromTeam: 'Team Red',
        carClassName: 'GT3',
        stillRegisteredCount: 1,
      },
    ]
    state.onboardingInput = {
      userName: 'New Racer',
      iracingCustomerId: '654321',
      iracingName: 'New Racer IR',
      profileUrl: 'https://planner.example.com/roster',
      discordUser: { id: '4001', name: 'New Racer' },
      missingRequiredTeams: ['Core Endurance Team'],
    }
  }
)

When(
  'the registration, roster change, and onboarding Discord announcements are built',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.registrationEmbed = buildRegistrationEmbed(state.registrationInput!, APP_TITLE, {
      includeRegisteredDrivers: true,
      includeDiscussionLink: false,
      includeHowToSignUp: true,
    })
    state.unsetRegistrationEmbed = buildRegistrationEmbed(
      { ...state.registrationInput!, durationMins: null },
      APP_TITLE,
      {
        includeRegisteredDrivers: true,
        includeDiscussionLink: false,
        includeHowToSignUp: true,
      }
    )
    state.rosterChangesEmbed = buildRosterChangesEmbed(
      state.rosterChangesInput!,
      APP_TITLE,
      'Alice',
      new Date('2026-06-20T12:00:00Z')
    )
    state.onboardingEmbed = buildOnboardingEmbed(state.onboardingInput!, APP_TITLE)
    state.generatedEmbeds = [
      state.registrationEmbed,
      state.unsetRegistrationEmbed,
      state.rosterChangesEmbed,
      state.onboardingEmbed,
    ]
  }
)

Then(
  'the registration embed lists race duration when known, same-class drivers, and How to Sign Up instructions',
  async ({ $testInfo }) => {
    const { registrationEmbed, unsetRegistrationEmbed } = getState($testInfo)
    const embed = registrationEmbed!
    expect(embed.title).toBe('🚦 Alice registered for a race!')
    expect(embed.description).toContain('⏱️ 6h')
    expect(embed.description.indexOf('📅')).toBeLessThan(embed.description.indexOf('⏱️ 6h'))
    expect(embed.description.indexOf('⏱️ 6h')).toBeLessThan(embed.description.indexOf('🏎️ GT3'))
    expect(embed.description).toContain('<@3001>')
    expect(embed.description).toContain('<@3002>')
    expect(embed.description).not.toContain('<@3003>')
    expect(embed.description).toContain('📝 **How to Sign Up**')
    expect(embed.description).toContain('[User Guide](https://guide.example.com/signup)')
    expect(unsetRegistrationEmbed!.description).not.toContain('⏱️')
  }
)

Then(
  'the roster change embed summarizes the drop with prior team and remaining timeslots',
  async ({ $testInfo }) => {
    const embed = getState($testInfo).rosterChangesEmbed!
    expect(embed.title).toBe('📋 Roster Changes')
    expect(embed.description).toBe('1 change made by **Alice**')

    const droppedField = embed.fields.find((field) => field.name === '🚫 Dropped from Race')
    expect(droppedField?.value).toBe(
      '**Bob** (GT3, was on Team Red) — *still registered in 1 other timeslot*'
    )
  }
)

Then(
  "the onboarding embed includes the member's iRacing ID and an admin callout for missing required team invites",
  async ({ $testInfo }) => {
    const embed = getState($testInfo).onboardingEmbed!
    expect(embed.title).toBe('👋 New User Onboarded')
    expect(embed.description).toContain('<@4001>')

    const fieldByName = new Map(embed.fields.map((field) => [field.name, field.value]))
    expect(fieldByName.get('🆔 iRacing ID')).toBe('654321')
    expect(fieldByName.get('🏎️ iRacing Name')).toBe('New Racer IR')
    expect(fieldByName.get('⚠️ iRacing Team Invites Needed')).toContain('**Core Endurance Team**')
  }
)

Given('an upcoming race team slot with an existing Discord team thread', async ({ $testInfo }) => {
  const state = getState($testInfo)
  state.teamThreadInput = {
    teamName: 'Official Endurance Squad',
    teamAlias: 'Team Blue',
    eventName: 'Sebring 12 Hours',
    raceStartTime: new Date('2026-07-18T12:00:00Z'),
    carClassName: 'GTP',
    members: ['Alice', 'Bob'],
    track: 'Sebring International Raceway',
    trackConfig: 'International',
    sportingRuleset: 'IMSA',
    iracePlanUrl: null,
    raceUrl: 'https://planner.example.com/events/sebring-12h',
    mainEventThreadUrl: 'https://discord.com/channels/guild-1/event-thread-1',
  }
})

When(
  'its iRacePlan strategy link is added, updated, or cleared by an admin or auto-sync',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    expect(state.teamThreadInput).toBeDefined()
    const baseInput = state.teamThreadInput!

    const syncedUrl = 'https://iraceplan.com/plannings/9412'
    const updatedUrl = 'https://iraceplan.com/plannings/9999'

    // 1. Auto-sync adds strategy link (null -> syncedUrl)
    const addAction = resolveStrategyLinkChangeAction(null, syncedUrl)
    expect(addAction).toBe('added')
    const autoSyncAdded: StrategyLinkTransitionSnapshot = {
      embed: buildTeamThreadEmbed({ ...baseInput, iracePlanUrl: syncedUrl }, APP_TITLE),
      buttons: buildTeamThreadButtons({
        eventUrl: baseInput.raceUrl,
        mainEventThreadUrl: baseInput.mainEventThreadUrl,
        iracePlanUrl: syncedUrl,
      }),
      notification: buildStrategyLinkThreadNotification({
        action: addAction!,
        url: syncedUrl,
        source: 'auto_sync',
        teamName: 'Team Blue',
      }),
    }

    // 2. Admin updates strategy link (syncedUrl -> updatedUrl)
    const updateAction = resolveStrategyLinkChangeAction(syncedUrl, updatedUrl)
    expect(updateAction).toBe('updated')
    const adminUpdated: StrategyLinkTransitionSnapshot = {
      embed: buildTeamThreadEmbed({ ...baseInput, iracePlanUrl: updatedUrl }, APP_TITLE),
      buttons: buildTeamThreadButtons({
        eventUrl: baseInput.raceUrl,
        mainEventThreadUrl: baseInput.mainEventThreadUrl,
        iracePlanUrl: updatedUrl,
      }),
      notification: buildStrategyLinkThreadNotification({
        action: updateAction!,
        url: updatedUrl,
        source: 'admin',
        teamName: 'Team Blue',
        actorName: 'Alice',
      }),
    }

    // 3. Admin clears strategy link (updatedUrl -> null)
    const clearAction = resolveStrategyLinkChangeAction(updatedUrl, null)
    expect(clearAction).toBe('cleared')
    const adminCleared: StrategyLinkTransitionSnapshot = {
      embed: buildTeamThreadEmbed({ ...baseInput, iracePlanUrl: null }, APP_TITLE),
      buttons: buildTeamThreadButtons({
        eventUrl: baseInput.raceUrl,
        mainEventThreadUrl: baseInput.mainEventThreadUrl,
        iracePlanUrl: null,
      }),
      notification: buildStrategyLinkThreadNotification({
        action: clearAction!,
        url: null,
        source: 'admin',
        teamName: 'Team Blue',
        actorName: 'Alice',
      }),
    }

    // 4. Verify unchanged repeat sync sends zero notifications
    let unchangedRepeatNotifications = 0
    const repeatCandidate = {
      raceTeamId: 'rt-blue-repeat',
      raceId: 'race-sebring-1',
      raceStartTime: new Date('2026-07-18T12:00:00Z'),
      raceEndTime: new Date('2026-07-19T00:00:00Z'),
      iracePlanUrl: syncedUrl,
      discordThreadId: 'thread-blue-1',
      team: {
        id: 'team-blue',
        name: 'Team Blue',
        iracingTeamId: -330966,
        isManualPlaceholder: false,
      },
      event: {
        id: 'evt-sebring',
        name: 'Sebring 12 Hours',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        iracingTrackId: 95,
      },
    }
    const repeatRes = await syncUpcomingIRacePlanLinks({
      trigger: 'cron',
      now: new Date('2026-07-17T00:00:00Z'),
      apiKey: 'irp_test',
      db: {
        syncLog: {
          create: async () => ({ id: 'log-repeat' }),
          update: async () => ({}),
        },
        raceTeam: {
          findMany: async () => [repeatCandidate],
          updateMany: async () => ({ count: 0 }),
        },
      },
      fetchPlanningsFn: async () => [
        {
          id: 9412,
          type: 'team',
          session: { start_at: '2026-07-18T12:00:00Z', name: 'Sebring 12 Hours' },
          registrable: { iracing_id: 330966, name: 'Team Blue' },
          track: { iracing_id: 95, name: 'Sebring International Raceway - International' },
        },
      ],
      notifyTeamThreadFn: async () => {
        unchangedRepeatNotifications += 1
      },
      evaluateRecoveryAlertFn: async () => {},
      skipRevalidate: true,
    })
    expect(repeatRes.success).toBe(true)
    expect(repeatRes.notificationsSent).toBe(0)

    // 5. Verify historical past-race backfill links quietly with zero Discord notifications
    let historicalBackfillNotifications = 0
    const originalFetch = globalThis.fetch
    const originalBotToken = process.env.DISCORD_BOT_TOKEN
    process.env.DISCORD_BOT_TOKEN = originalBotToken || 'e2e-discord-bot-token'
    globalThis.fetch = (async () => {
      historicalBackfillNotifications += 1
      return new Response(JSON.stringify({ id: 'unexpected' }), { status: 200 })
    }) as typeof fetch

    let backfillRes: Awaited<ReturnType<typeof backfillHistoricalIRacePlanLinks>>
    try {
      backfillRes = await backfillHistoricalIRacePlanLinks({
        dryRun: false,
        now: new Date('2026-09-01T00:00:00Z'),
        apiKey: 'irp_test',
        db: {
          raceTeam: {
            findMany: async () => [{ ...repeatCandidate, iracePlanUrl: null }],
            updateMany: async () => ({ count: 1 }),
          },
        },
        fetchPlanningsFn: async () => [
          {
            id: 9412,
            type: 'team',
            session: { start_at: '2026-07-18T12:00:00Z', name: 'Sebring 12 Hours' },
            registrable: { iracing_id: 330966, name: 'Team Blue' },
            track: { iracing_id: 95, name: 'Sebring International Raceway - International' },
          },
        ],
        fetchPlanningDetailFn: async () => ({
          id: 9412,
          type: 'team',
          session: { start_at: '2026-07-18T12:00:00Z', name: 'Sebring 12 Hours' },
          registrable: { iracing_id: 330966, name: 'Team Blue' },
          track: { iracing_id: 95, name: 'Sebring International Raceway - International' },
          strategies: [{ id: 1, name: 'Strategy 1' }],
        }),
      })
    } finally {
      globalThis.fetch = originalFetch
      if (originalBotToken === undefined) {
        delete process.env.DISCORD_BOT_TOKEN
      } else {
        process.env.DISCORD_BOT_TOKEN = originalBotToken
      }
    }
    expect(backfillRes.updatedCount).toBe(1)

    state.strategyLinkTransitions = {
      autoSyncAdded,
      adminUpdated,
      adminCleared,
      unchangedRepeatNotifications,
      historicalBackfillNotifications,
    }
    state.generatedEmbeds = [autoSyncAdded.embed, adminUpdated.embed, adminCleared.embed]
  }
)

Then(
  'the team thread overview and action buttons are refreshed to reflect the current strategy link',
  async ({ $testInfo }) => {
    const transitions = getState($testInfo).strategyLinkTransitions!
    expect(transitions).toBeDefined()

    // Added -> field + View Event & Open iRacePlan buttons with synced URL
    expect(
      transitions.autoSyncAdded.embed.fields.find((f) => f.name === '📋 Strategy Plan')?.value
    ).toBe('[Open in iRacePlan](https://iraceplan.com/plannings/9412)')
    expect(transitions.autoSyncAdded.buttons.find((b) => b.label === 'View Event')?.url).toBe(
      'https://planner.example.com/events/sebring-12h'
    )
    expect(transitions.autoSyncAdded.buttons.find((b) => b.label === 'Open iRacePlan')?.url).toBe(
      'https://iraceplan.com/plannings/9412'
    )

    // Updated -> field + View Event & Open iRacePlan buttons with updated URL
    expect(
      transitions.adminUpdated.embed.fields.find((f) => f.name === '📋 Strategy Plan')?.value
    ).toBe('[Open in iRacePlan](https://iraceplan.com/plannings/9999)')
    expect(transitions.adminUpdated.buttons.find((b) => b.label === 'View Event')?.url).toBe(
      'https://planner.example.com/events/sebring-12h'
    )
    expect(transitions.adminUpdated.buttons.find((b) => b.label === 'Open iRacePlan')?.url).toBe(
      'https://iraceplan.com/plannings/9999'
    )

    // Cleared -> field and Open iRacePlan button removed while View Event and View Main Event Thread remain
    expect(
      transitions.adminCleared.embed.fields.find((f) => f.name === '📋 Strategy Plan')
    ).toBeUndefined()
    expect(
      transitions.adminCleared.buttons.find((b) => b.label === 'Open iRacePlan')
    ).toBeUndefined()
    expect(transitions.adminCleared.buttons.find((b) => b.label === 'View Event')?.url).toBe(
      'https://planner.example.com/events/sebring-12h'
    )
    expect(
      transitions.adminCleared.buttons.find((b) => b.label === 'View Main Event Thread')
    ).toBeDefined()
  }
)

Then(
  'a silent strategy link change notification message without everyone or here pings is posted in the team thread',
  async ({ $testInfo }) => {
    const transitions = getState($testInfo).strategyLinkTransitions!
    for (const snapshot of [
      transitions.autoSyncAdded,
      transitions.adminUpdated,
      transitions.adminCleared,
    ]) {
      expect(snapshot.notification).not.toBeNull()
      expect(snapshot.notification!.flags).toBe(4096)
      expect(snapshot.notification!.allowed_mentions).toEqual({ parse: [] })
      expect(snapshot.notification!.content).not.toContain('@everyone')
      expect(snapshot.notification!.content).not.toContain('@here')
    }
    expect(transitions.autoSyncAdded.notification!.content).toContain(
      'https://iraceplan.com/plannings/9412'
    )
    expect(transitions.adminUpdated.notification!.content).toContain(
      'https://iraceplan.com/plannings/9999'
    )
    expect(transitions.adminCleared.notification!.content).toContain('Cleared')
  }
)

Then(
  'unchanged repeat syncs and historical past-race backfills post no team thread notification',
  async ({ $testInfo }) => {
    const transitions = getState($testInfo).strategyLinkTransitions!
    expect(
      resolveStrategyLinkChangeAction(
        'https://iraceplan.com/plannings/9412',
        'https://iraceplan.com/plannings/9412'
      )
    ).toBeNull()
    expect(transitions.unchangedRepeatNotifications).toBe(0)
    expect(transitions.historicalBackfillNotifications).toBe(0)
  }
)

Given(
  'an upcoming custom endurance event with multiple timeslots, weather, pit rules, and a discussion thread',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    state.spotlightInput = {
      headline: '🔥 Community Special @everyone <@&987654321>',
      message: 'Join us @here for night stints!\nPing <@!123456789> for setups.',
      eventName: 'Unofficial Le Mans 12hr',
      eventUrl: 'https://planner.example.com/events?eventId=evt-lemans-12h',
      userGuideUrl: 'https://planner.example.com/guide',
      track: 'Circuit des 24 Heures du Mans',
      trackConfig: '24 Heures du Mans',
      durationMins: 720,
      raceTimes: [new Date('2026-09-12T17:00:00.000Z'), new Date('2026-09-12T12:00:00.000Z')],
      carClasses: ['LMP2', 'GT3', 'GTP', 'GT3'],
      tempValue: 74,
      precipChance: 15,
      sportingRuleset: 'IMSA',
      registeredCount: 6,
      announcedByName: 'Admin @everyone',
      guildId: '111222333444555666',
      threadId: '999888777666555444',
    }
  }
)

When(
  'a manual Event Spotlight announcement is built with custom headline and pitch containing mass-ping tokens',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const input = state.spotlightInput!

    state.spotlightEmbed = buildEventSpotlightEmbed(input, APP_TITLE)
    state.spotlightButtons = buildEventSpotlightButtons({
      eventUrl: input.eventUrl,
      guildId: input.guildId,
      threadId: input.threadId,
    })
    state.spotlightInvalidButtons = buildEventSpotlightButtons({
      eventUrl: 'javascript:alert(1)',
      guildId: '../bad',
      threadId: '123/messages/456',
    })

    const originalFetch = globalThis.fetch
    const originalBotToken = process.env.DISCORD_BOT_TOKEN
    const originalChannelId = process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID
    let capturedBody: Record<string, unknown> | undefined

    try {
      process.env.DISCORD_BOT_TOKEN = 'bdd-bot-token'
      process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID = '555444333222111000'
      globalThis.fetch = (async (_url, init) => {
        if (typeof init?.body === 'string') {
          capturedBody = JSON.parse(init.body) as Record<string, unknown>
        }
        return new Response(JSON.stringify({ id: 'spotlight-msg-1' }), { status: 200 })
      }) as typeof fetch

      const result = await sendEventSpotlightNotification(input)
      expect(result).toEqual({ ok: true })
    } finally {
      globalThis.fetch = originalFetch
      if (originalBotToken === undefined) {
        delete process.env.DISCORD_BOT_TOKEN
      } else {
        process.env.DISCORD_BOT_TOKEN = originalBotToken
      }
      if (originalChannelId === undefined) {
        delete process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID
      } else {
        process.env.DISCORD_NOTIFICATIONS_CHANNEL_ID = originalChannelId
      }
    }

    state.spotlightPostedPayload = capturedBody
    state.generatedEmbeds = [state.spotlightEmbed]
  }
)

Then(
  'the Event Spotlight embed displays the custom headline, neutralized pitch quote, track, duration, weather, pit rules, timeslots, sorted classes, and How to Sign Up guide',
  async ({ $testInfo }) => {
    const embed = getState($testInfo).spotlightEmbed!
    expect(embed.title).toBe('🏁 Unofficial Le Mans 12hr')
    expect(embed.author.name).toContain('Community Special')
    expect(embed.description).toContain('> Join us @\u200bhere for night stints!')
    expect(embed.description).toContain('> Ping <@\u200b!123456789> for setups.')
    expect(embed.description).toContain(
      '🏟️ **Track:** Circuit des 24 Heures du Mans (24 Heures du Mans)'
    )
    expect(embed.description).toContain('⏱️ **Duration:** 12h')
    expect(embed.description).toContain('🌤️ **Weather:** 74°F, 15% Rain')
    expect(embed.description).toContain('⛽ **Pit Rules:**')
    expect(embed.description).toContain('👥 **Signed Up:** 6 drivers')
    expect(embed.description).toContain('📝 **How to Sign Up**')

    const earliestIdx = embed.description.indexOf(
      `<t:${Math.floor(new Date('2026-09-12T12:00:00.000Z').getTime() / 1000)}:F>`
    )
    const laterIdx = embed.description.indexOf(
      `<t:${Math.floor(new Date('2026-09-12T17:00:00.000Z').getTime() / 1000)}:F>`
    )
    expect(earliestIdx).toBeGreaterThan(-1)
    expect(earliestIdx).toBeLessThan(laterIdx)

    const classesIdx = embed.description.indexOf('🏎️ **Classes:**')
    const gt3Idx = embed.description.indexOf('• GT3', classesIdx)
    const gtpIdx = embed.description.indexOf('• GTP', classesIdx)
    const lmp2Idx = embed.description.indexOf('• LMP2', classesIdx)
    expect(gt3Idx).toBeGreaterThan(classesIdx)
    expect(gt3Idx).toBeLessThan(gtpIdx)
    expect(gtpIdx).toBeLessThan(lmp2Idx)
  }
)

Then(
  'the Event Spotlight payload neutralizes everyone, here, and user mentions while staying non-silent',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const embed = state.spotlightEmbed!
    const payload = state.spotlightPostedPayload!

    expect(embed.author.name).not.toContain('@everyone')
    expect(embed.author.name).not.toContain('<@&987654321>')
    expect(embed.description).not.toContain('@here')
    expect(embed.description).not.toContain('<@!123456789>')
    expect(embed.footer.text).not.toContain('@everyone')

    expect(payload.flags).toBeUndefined()
    expect(payload.allowed_mentions).toEqual({ parse: [] })
  }
)

Then(
  'the Event Spotlight action buttons include View Event and View Thread links while omitting invalid URLs',
  async ({ $testInfo }) => {
    const state = getState($testInfo)
    const buttons = state.spotlightButtons![0].components
    expect(buttons.map((b) => b.label)).toEqual(['View Event', 'View Thread'])
    expect(buttons[0].url).toBe('https://planner.example.com/events?eventId=evt-lemans-12h')
    expect(buttons[1].url).toBe(
      'https://discord.com/channels/111222333444555666/999888777666555444'
    )
    expect(state.spotlightInvalidButtons).toBeUndefined()
  }
)
