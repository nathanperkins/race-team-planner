import { getSeriesNameOnly } from './utils'

export const EVENT_SORT_OPTIONS = [
  { value: 'date', label: 'Date (Soonest)' },
  { value: 'registrations', label: 'Most Registrations' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'durationDesc', label: 'Duration (Longest)' },
] as const

export type EventSortOption = (typeof EVENT_SORT_OPTIONS)[number]['value']

export const DEFAULT_EVENT_SORT: EventSortOption = 'date'

const VALID_EVENT_SORTS = new Set<string>(EVENT_SORT_OPTIONS.map((option) => option.value))

export interface SortableEvent {
  id: string
  name: string
  startTime: Date | string
  durationMins?: number | null
  races: ReadonlyArray<{
    registrations: ReadonlyArray<unknown>
  }>
}

export interface WeekContext {
  weekStart: Date | string
  weekEnd: Date | string
  weekNumber: number
  seasonYear?: number
  seasonQuarter?: number
}

export interface SortableWeekGroup<TEvent extends SortableEvent> extends WeekContext {
  events: TEvent[]
}

export interface FlattenedWeekEvent<TEvent extends SortableEvent> {
  event: TEvent
  week: WeekContext
}

export function parseEventSort(value: string | undefined | null): EventSortOption {
  if (typeof value === 'string' && VALID_EVENT_SORTS.has(value)) {
    return value as EventSortOption
  }
  return DEFAULT_EVENT_SORT
}

export function getEventSortLabel(sort: EventSortOption): string {
  const option = EVENT_SORT_OPTIONS.find((item) => item.value === sort)
  return option ? option.label : EVENT_SORT_OPTIONS[0].label
}

export function isDateSort(sort: EventSortOption): boolean {
  return sort === 'date'
}

export function getEventRegistrationCount(event: Pick<SortableEvent, 'races'>): number {
  return event.races.reduce((sum, race) => sum + race.registrations.length, 0)
}

export function getEventDisplayName(event: Pick<SortableEvent, 'name'>): string {
  const seriesName = getSeriesNameOnly(event.name)
  return seriesName || event.name.trim()
}

export function formatWeekBadge(
  week: Pick<WeekContext, 'seasonYear' | 'seasonQuarter' | 'weekNumber'>
): string {
  if (week.seasonYear !== undefined && week.seasonQuarter !== undefined) {
    return `${week.seasonYear} S${week.seasonQuarter} · W${week.weekNumber}`
  }
  return `W${week.weekNumber}`
}

function toTimestamp(value: Date | string): number {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isNaN(ms) ? 0 : ms
}

function normalizeDuration(durationMins?: number | null): number | null {
  if (typeof durationMins !== 'number' || !Number.isFinite(durationMins) || durationMins <= 0) {
    return null
  }
  return durationMins
}

function compareDisplayStrings(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })
}

function compareExactIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function compareTieBreakers(a: SortableEvent, b: SortableEvent): number {
  const timeDiff = toTimestamp(a.startTime) - toTimestamp(b.startTime)
  if (timeDiff !== 0) return timeDiff

  const displayNameDiff = compareDisplayStrings(getEventDisplayName(a), getEventDisplayName(b))
  if (displayNameDiff !== 0) return displayNameDiff

  const fullNameDiff = a.name.localeCompare(b.name, 'en')
  if (fullNameDiff !== 0) return fullNameDiff

  return compareExactIds(a.id, b.id)
}

export function compareEvents(a: SortableEvent, b: SortableEvent, sort: EventSortOption): number {
  switch (sort) {
    case 'date': {
      const diff = toTimestamp(a.startTime) - toTimestamp(b.startTime)
      return diff !== 0 ? diff : compareTieBreakers(a, b)
    }
    case 'registrations': {
      const diff = getEventRegistrationCount(b) - getEventRegistrationCount(a)
      return diff !== 0 ? diff : compareTieBreakers(a, b)
    }
    case 'name': {
      const diff = compareDisplayStrings(getEventDisplayName(a), getEventDisplayName(b))
      return diff !== 0 ? diff : compareTieBreakers(a, b)
    }
    case 'durationDesc': {
      const durA = normalizeDuration(a.durationMins)
      const durB = normalizeDuration(b.durationMins)
      // Always place events without a valid positive duration last
      if (durA === null && durB !== null) return 1
      if (durA !== null && durB === null) return -1
      if (durA !== null && durB !== null) {
        const diff = durB - durA
        if (diff !== 0) return diff
      }
      return compareTieBreakers(a, b)
    }
  }
}

export function sortEvents<T extends SortableEvent>(
  events: readonly T[],
  sort: EventSortOption
): T[] {
  return [...events].sort((a, b) => compareEvents(a, b, sort))
}

export function sortWeekGroups<
  TEvent extends SortableEvent,
  TWeek extends SortableWeekGroup<TEvent>,
>(weeks: readonly TWeek[], sort: EventSortOption): TWeek[] {
  return [...weeks]
    .sort((a, b) => {
      const startDiff = toTimestamp(a.weekStart) - toTimestamp(b.weekStart)
      if (startDiff !== 0) return startDiff
      const yearDiff = (a.seasonYear ?? 0) - (b.seasonYear ?? 0)
      if (yearDiff !== 0) return yearDiff
      const quarterDiff = (a.seasonQuarter ?? 0) - (b.seasonQuarter ?? 0)
      if (quarterDiff !== 0) return quarterDiff
      return a.weekNumber - b.weekNumber
    })
    .map((week) => ({
      ...week,
      events: sortEvents(week.events, sort),
    }))
}

export function flattenAndSortWeekEvents<TEvent extends SortableEvent>(
  weeks: readonly SortableWeekGroup<TEvent>[],
  sort: EventSortOption
): FlattenedWeekEvent<TEvent>[] {
  const entries: FlattenedWeekEvent<TEvent>[] = []
  for (const week of weeks) {
    const weekContext: WeekContext = {
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      weekNumber: week.weekNumber,
      seasonYear: week.seasonYear,
      seasonQuarter: week.seasonQuarter,
    }
    for (const event of week.events) {
      entries.push({ event, week: weekContext })
    }
  }
  return entries.sort((a, b) => compareEvents(a.event, b.event, sort))
}
