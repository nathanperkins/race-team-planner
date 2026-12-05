import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EVENT_SORT,
  EVENT_SORT_OPTIONS,
  compareEvents,
  flattenAndSortWeekEvents,
  formatWeekBadge,
  getEventDisplayName,
  getEventRegistrationCount,
  getEventSortLabel,
  isDateSort,
  parseEventSort,
  sortEvents,
  sortWeekGroups,
  type EventSortOption,
  type SortableEvent,
} from './event-sort'

function makeSortableEvent(
  overrides: Partial<SortableEvent> & { id: string; registrationCounts?: number[] }
): SortableEvent {
  const races = overrides.registrationCounts
    ? overrides.registrationCounts.map((count) => ({
        registrations: Array.from({ length: count }, (_, idx) => ({
          id: `${overrides.id}-r-${idx}`,
        })),
      }))
    : (overrides.races ?? [])

  return {
    id: overrides.id,
    name: overrides.name ?? `Series ${overrides.id}`,
    startTime: overrides.startTime ?? new Date('2026-06-10T12:00:00Z'),
    durationMins: 'durationMins' in overrides ? overrides.durationMins : 120,
    races,
  }
}

describe('parseEventSort', () => {
  it('accepts all 4 supported sort options', () => {
    expect(EVENT_SORT_OPTIONS.map((o) => o.value)).toEqual([
      'date',
      'registrations',
      'name',
      'durationDesc',
    ])
    for (const option of EVENT_SORT_OPTIONS) {
      expect(parseEventSort(option.value)).toBe(option.value)
    }
  })

  it('falls back to default date sort for missing, invalid, or unsupported values', () => {
    expect(parseEventSort(undefined)).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort(null)).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('')).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('invalid')).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('DATE')).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('dateDesc')).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('nameDesc')).toBe(DEFAULT_EVENT_SORT)
    expect(parseEventSort('durationAsc')).toBe(DEFAULT_EVENT_SORT)
  })
})

describe('event sort metadata helpers', () => {
  it('identifies date sort (week-grouped) vs flat cross-week sorts', () => {
    expect(isDateSort('date')).toBe(true)
    expect(isDateSort('registrations')).toBe(false)
    expect(isDateSort('name')).toBe(false)
    expect(isDateSort('durationDesc')).toBe(false)
  })

  it('returns human-readable labels for all 4 sort options', () => {
    expect(getEventSortLabel('date')).toBe('Date (Soonest)')
    expect(getEventSortLabel('registrations')).toBe('Most Registrations')
    expect(getEventSortLabel('name')).toBe('Name (A–Z)')
    expect(getEventSortLabel('durationDesc')).toBe('Duration (Longest)')
  })

  it('sums registrations across multiple race timeslots', () => {
    const ev = makeSortableEvent({ id: 'e1', registrationCounts: [3, 0, 5] })
    expect(getEventRegistrationCount(ev)).toBe(8)
    expect(getEventRegistrationCount(makeSortableEvent({ id: 'e2', races: [] }))).toBe(0)
  })

  it('computes display name using series name with raw fallback', () => {
    expect(getEventDisplayName({ name: 'IMSA Endurance Series - 2026 Season 4 - Week 3' })).toBe(
      'IMSA Endurance Series'
    )
    expect(getEventDisplayName({ name: 'Custom Club Race' })).toBe('Custom Club Race')
    expect(getEventDisplayName({ name: ' - 2026 Season 1' })).toBe('- 2026 Season 1')
  })

  it('formats week badge with season metadata or fallback week number', () => {
    expect(formatWeekBadge({ seasonYear: 2026, seasonQuarter: 4, weekNumber: 12 })).toBe(
      '2026 S4 · W12'
    )
    expect(formatWeekBadge({ weekNumber: 5 })).toBe('W5')
  })
})

describe('sortEvents', () => {
  const sampleEvents: SortableEvent[] = [
    makeSortableEvent({
      id: 'ev-b',
      name: 'GT Endurance Series - 2026 Season 4 - Week 12',
      startTime: new Date('2026-12-07T13:00:00Z'),
      durationMins: 180,
      registrationCounts: [2],
    }),
    makeSortableEvent({
      id: 'ev-a',
      name: 'Daytona 24 Hours - 2027 Season 1 - Week 1',
      startTime: new Date('2026-12-21T13:00:00Z'),
      durationMins: 1440,
      registrationCounts: [4, 2], // total 6
    }),
    makeSortableEvent({
      id: 'ev-c',
      name: 'Community Open - 2026 Season 4 - Week 13',
      startTime: new Date('2026-12-08T16:00:00Z'),
      durationMins: null,
      registrationCounts: [1],
    }),
    makeSortableEvent({
      id: 'ev-d',
      name: 'IMSA Pilot Challenge - 2026 Season 4 - Week 12',
      startTime: new Date('2026-12-07T18:00:00Z'),
      durationMins: 120,
      registrationCounts: [0],
    }),
  ]

  it('sorts by date (soonest first) and does not mutate the input array', () => {
    const originalIds = sampleEvents.map((e) => e.id)
    const sorted = sortEvents(sampleEvents, 'date')
    expect(sorted.map((e) => e.id)).toEqual(['ev-b', 'ev-d', 'ev-c', 'ev-a'])
    expect(sampleEvents.map((e) => e.id)).toEqual(originalIds)
  })

  it('handles ISO string startTime values identically to Date instances', () => {
    const stringTimed = [
      makeSortableEvent({ id: 'later', startTime: '2026-12-10T10:00:00Z' }),
      makeSortableEvent({ id: 'earlier', startTime: '2026-12-05T10:00:00Z' }),
    ]
    expect(sortEvents(stringTimed, 'date').map((e) => e.id)).toEqual(['earlier', 'later'])
  })

  it('sorts by most registrations descending across all race timeslots', () => {
    const sorted = sortEvents(sampleEvents, 'registrations')
    expect(sorted.map((e) => e.id)).toEqual(['ev-a', 'ev-b', 'ev-c', 'ev-d'])
  })

  it('sorts by display name A–Z (case-insensitive, natural numeric)', () => {
    const events = [
      makeSortableEvent({ id: 'gt10', name: 'GT10 Challenge - 2026 Season 1 - Week 1' }),
      makeSortableEvent({ id: 'gt3', name: 'gt3 Cup - 2026 Season 1 - Week 1' }),
      makeSortableEvent({ id: 'alpine', name: 'Alpine Endurance - 2026 Season 1 - Week 1' }),
    ]
    expect(sortEvents(events, 'name').map((e) => e.id)).toEqual(['alpine', 'gt3', 'gt10'])
  })

  it('sorts by duration longest first with missing/null/zero/negative/NaN durations ALWAYS last', () => {
    const events = [
      makeSortableEvent({
        id: 'missing-null',
        startTime: new Date('2026-12-01T10:00:00Z'),
        durationMins: null,
      }),
      makeSortableEvent({
        id: 'missing-undef',
        startTime: new Date('2026-12-02T10:00:00Z'),
        durationMins: undefined,
      }),
      makeSortableEvent({
        id: 'zero-dur',
        startTime: new Date('2026-12-03T10:00:00Z'),
        durationMins: 0,
      }),
      makeSortableEvent({
        id: 'neg-dur',
        startTime: new Date('2026-12-04T10:00:00Z'),
        durationMins: -30,
      }),
      makeSortableEvent({
        id: 'nan-dur',
        startTime: new Date('2026-12-05T10:00:00Z'),
        durationMins: Number.NaN,
      }),
      makeSortableEvent({ id: 'short-2h', durationMins: 120 }),
      makeSortableEvent({ id: 'long-24h', durationMins: 1440 }),
      makeSortableEvent({ id: 'med-6h', durationMins: 360 }),
    ]

    expect(sortEvents(events, 'durationDesc').map((e) => e.id)).toEqual([
      'long-24h',
      'med-6h',
      'short-2h',
      'missing-null',
      'missing-undef',
      'zero-dur',
      'neg-dur',
      'nan-dur',
    ])
  })

  it('breaks ties deterministically across every sort option regardless of input order', () => {
    const tiedEvents: SortableEvent[] = [
      makeSortableEvent({
        id: 'id-3',
        name: 'Same Series - 2026 Season 1 - Week 1',
        startTime: new Date('2026-12-07T12:00:00Z'),
        durationMins: 180,
        registrationCounts: [2],
      }),
      makeSortableEvent({
        id: 'id-1',
        name: 'Same Series - 2026 Season 1 - Week 1',
        startTime: new Date('2026-12-07T12:00:00Z'),
        durationMins: 180,
        registrationCounts: [2],
      }),
      makeSortableEvent({
        id: 'id-2',
        name: 'Same Series - 2026 Season 1 - Week 2',
        startTime: new Date('2026-12-14T12:00:00Z'),
        durationMins: 180,
        registrationCounts: [2],
      }),
    ]

    const allSorts: EventSortOption[] = EVENT_SORT_OPTIONS.map((o) => o.value)
    for (const sort of allSorts) {
      const forward = sortEvents(tiedEvents, sort).map((e) => e.id)
      const reversed = sortEvents([...tiedEvents].reverse(), sort).map((e) => e.id)
      expect(forward).toEqual(reversed)
    }

    // Identical timestamp + display name + full name breaks ties by id asc; later week comes after
    expect(sortEvents(tiedEvents, 'registrations').map((e) => e.id)).toEqual([
      'id-1',
      'id-3',
      'id-2',
    ])
    expect(sortEvents(tiedEvents, 'name').map((e) => e.id)).toEqual(['id-1', 'id-3', 'id-2'])
  })

  it('satisfies comparator antisymmetry for all pairs and sort options', () => {
    const allSorts: EventSortOption[] = EVENT_SORT_OPTIONS.map((o) => o.value)
    for (const sort of allSorts) {
      for (const a of sampleEvents) {
        expect(compareEvents(a, a, sort)).toBe(0)
        for (const b of sampleEvents) {
          const signAB = Math.sign(compareEvents(a, b, sort))
          const signBA = Math.sign(compareEvents(b, a, sort))
          expect(signAB + signBA).toBe(0)
          if (a.id !== b.id) {
            expect(signAB).not.toBe(0)
          }
        }
      }
    }
  })
})

describe('sortWeekGroups & flattenAndSortWeekEvents', () => {
  const week1 = {
    weekStart: new Date('2026-12-01T00:00:00Z'),
    weekEnd: new Date('2026-12-07T23:59:59Z'),
    weekNumber: 12,
    seasonYear: 2026,
    seasonQuarter: 4,
    events: [
      makeSortableEvent({
        id: 'w1-late',
        name: 'Zulu Series - 2026 Season 4 - Week 12',
        startTime: new Date('2026-12-06T18:00:00Z'),
        durationMins: 120,
        registrationCounts: [1],
      }),
      makeSortableEvent({
        id: 'w1-early',
        name: 'Alpha Series - 2026 Season 4 - Week 12',
        startTime: new Date('2026-12-05T12:00:00Z'),
        durationMins: 360,
        registrationCounts: [5],
      }),
    ],
  }

  const week2 = {
    weekStart: new Date('2026-12-08T00:00:00Z'),
    weekEnd: new Date('2026-12-14T23:59:59Z'),
    weekNumber: 13,
    seasonYear: 2026,
    seasonQuarter: 4,
    events: [
      makeSortableEvent({
        id: 'w2-main',
        name: 'Bravo Series - 2026 Season 4 - Week 13',
        startTime: new Date('2026-12-12T14:00:00Z'),
        durationMins: 720,
        registrationCounts: [8],
      }),
    ],
  }

  it('sorts week groups and inner events ascending by date without mutating inputs', () => {
    const input = [week2, week1]
    const sorted = sortWeekGroups(input, 'date')
    expect(sorted.map((w) => w.weekNumber)).toEqual([12, 13])
    expect(sorted[0].events.map((e) => e.id)).toEqual(['w1-early', 'w1-late'])
    expect(input.map((w) => w.weekNumber)).toEqual([13, 12])
    expect(week1.events.map((e) => e.id)).toEqual(['w1-late', 'w1-early'])
  })

  it('flattens across weeks with preserved week context and global sorting', () => {
    const byRegs = flattenAndSortWeekEvents([week1, week2], 'registrations')
    expect(byRegs.map((item) => item.event.id)).toEqual(['w2-main', 'w1-early', 'w1-late'])
    expect(byRegs[0].week.weekNumber).toBe(13)
    expect(byRegs[1].week.weekNumber).toBe(12)

    const byName = flattenAndSortWeekEvents([week1, week2], 'name')
    expect(byName.map((item) => item.event.id)).toEqual(['w1-early', 'w2-main', 'w1-late'])

    const byDurationDesc = flattenAndSortWeekEvents([week1, week2], 'durationDesc')
    expect(byDurationDesc.map((item) => item.event.id)).toEqual(['w2-main', 'w1-early', 'w1-late'])
  })
})
