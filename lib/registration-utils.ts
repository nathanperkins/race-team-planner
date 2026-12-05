import {
  DEFAULT_TIMEZONE,
  formatRaceDateTime,
  formatShortTimeZoneName,
  getDatePartsInTimeZone,
  resolveTimeZone,
} from './timezone-utils'

export interface RegisteredRaceWindow {
  raceId: string
  eventId: string
  eventName: string
  track?: string | null
  startTime: Date | string
  endTime: Date | string
}

export interface OverlappingRaceInfo {
  raceId: string
  eventId: string
  eventName: string
  track?: string | null
  startTime: string
  endTime: string
}

function toValidEpochMs(value: Date | string): number | null {
  const date = value instanceof Date ? value : new Date(value)
  const ms = date.getTime()
  return Number.isNaN(ms) ? null : ms
}

/**
 * Returns `true` when two half-open race timeslot intervals `[startA, endA)` and
 * `[startB, endB)` strictly overlap (`startA < endB && endA > startB`).
 *
 * Exact boundary touches (`endA === startB` or `endB === startA`) do NOT overlap.
 * Invalid dates or zero/negative duration intervals return `false`.
 */
export function doTimeRangesOverlap(
  startA: Date | string,
  endA: Date | string,
  startB: Date | string,
  endB: Date | string
): boolean {
  const startAMs = toValidEpochMs(startA)
  const endAMs = toValidEpochMs(endA)
  const startBMs = toValidEpochMs(startB)
  const endBMs = toValidEpochMs(endB)

  if (startAMs === null || endAMs === null || startBMs === null || endBMs === null) {
    return false
  }
  if (endAMs <= startAMs || endBMs <= startBMs) {
    return false
  }

  return startAMs < endBMs && endAMs > startBMs
}

/**
 * Finds all existing registrations whose race timeslot overlaps the target race timeslot,
 * excluding the target race itself. Returns a deterministically sorted, deduplicated list
 * with ISO-8601 UTC timestamps.
 */
export function findOverlappingRegistrations(
  target: {
    raceId: string
    startTime: Date | string
    endTime: Date | string
  },
  existingRegistrations: ReadonlyArray<RegisteredRaceWindow>
): OverlappingRaceInfo[] {
  const targetStartMs = toValidEpochMs(target.startTime)
  const targetEndMs = toValidEpochMs(target.endTime)
  if (targetStartMs === null || targetEndMs === null || targetEndMs <= targetStartMs) {
    return []
  }

  const seenRaceIds = new Set<string>()
  const matches: Array<{ info: OverlappingRaceInfo; startMs: number; endMs: number }> = []

  for (const existing of existingRegistrations) {
    if (!existing || existing.raceId === target.raceId || seenRaceIds.has(existing.raceId)) {
      continue
    }

    const existingStartMs = toValidEpochMs(existing.startTime)
    const existingEndMs = toValidEpochMs(existing.endTime)
    if (existingStartMs === null || existingEndMs === null || existingEndMs <= existingStartMs) {
      continue
    }

    if (existingStartMs < targetEndMs && existingEndMs > targetStartMs) {
      seenRaceIds.add(existing.raceId)
      matches.push({
        startMs: existingStartMs,
        endMs: existingEndMs,
        info: {
          raceId: existing.raceId,
          eventId: existing.eventId,
          eventName: existing.eventName,
          ...(existing.track ? { track: existing.track } : {}),
          startTime: new Date(existingStartMs).toISOString(),
          endTime: new Date(existingEndMs).toISOString(),
        },
      })
    }
  }

  matches.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs
    if (a.endMs !== b.endMs) return a.endMs - b.endMs
    const nameCompare = a.info.eventName.localeCompare(b.info.eventName)
    if (nameCompare !== 0) return nameCompare
    return a.info.raceId.localeCompare(b.info.raceId)
  })

  return matches.map((entry) => entry.info)
}

const TIME_ONLY_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>()
const MAX_TIME_FORMATTER_CACHE_SIZE = 50

function getTimeOnlyFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = TIME_ONLY_FORMATTER_CACHE.get(timeZone)
  if (existing) return existing

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  })
  if (TIME_ONLY_FORMATTER_CACHE.size >= MAX_TIME_FORMATTER_CACHE_SIZE) {
    const oldestKey = TIME_ONLY_FORMATTER_CACHE.keys().next().value
    if (oldestKey !== undefined) {
      TIME_ONLY_FORMATTER_CACHE.delete(oldestKey)
    }
  }
  TIME_ONLY_FORMATTER_CACHE.set(timeZone, formatter)
  return formatter
}

/**
 * Formats an overlapping race time range in the viewer's selected timezone.
 * Same-day ranges render as `M/D • h:mm AM – h:mm PM TZ`; multi-day ranges render as
 * `M/D • h:mm AM – M/D • h:mm AM TZ`.
 */
export function formatOverlapTimeRange(
  startTime: Date | string,
  endTime: Date | string,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const startMs = toValidEpochMs(startTime)
  const endMs = toValidEpochMs(endTime)
  if (startMs === null) return ''

  const tz = resolveTimeZone(timeZone)
  const startDate = new Date(startMs)

  if (endMs === null || endMs <= startMs) {
    return formatRaceDateTime(startDate, tz)
  }

  const endDate = new Date(endMs)
  const startParts = getDatePartsInTimeZone(startDate, tz)
  const endParts = getDatePartsInTimeZone(endDate, tz)
  const sameDay =
    startParts.year === endParts.year &&
    startParts.month === endParts.month &&
    startParts.day === endParts.day

  const startFormatted = formatRaceDateTime(startDate, tz, { includeTimeZoneName: false })
  const startTz = formatShortTimeZoneName(startDate, tz)
  const endTz = formatShortTimeZoneName(endDate, tz)

  if (sameDay) {
    const endTimeOnly = getTimeOnlyFormatter(tz).format(endDate)
    if (startTz !== endTz) {
      return `${startFormatted} ${startTz} – ${endTimeOnly} ${endTz}`
    }
    return `${startFormatted} – ${endTimeOnly} ${startTz}`
  }

  const endFormatted = formatRaceDateTime(endDate, tz, { includeTimeZoneName: false })
  if (startTz !== endTz) {
    return `${startFormatted} ${startTz} – ${endFormatted} ${endTz}`
  }
  return `${startFormatted} – ${endFormatted} ${endTz}`
}
