import { createLogger } from '@/lib/logger'
import {
  asInteger,
  asNonEmptyString,
  asNonNegativeInteger,
  asNonZeroSafeInteger,
  asPositiveSafeInteger,
  asValidIsoTimestamp,
  fetchFromIRacing,
  fetchIRacingChunks,
  getAccessToken,
  getPositiveFiniteNumber,
  hasIRacingCredentials,
  IRACING_LAP_TIME_UNITS_PER_MINUTE,
  IRACING_RACE_EVENT_TYPE,
  IRACING_RACE_SIMSESSION_TYPE,
  isRecord,
  parseDateParam,
  toIRacingIsoUtc,
} from './client'
import { getMockSeriesResults, getMockSubsessionResult } from './mocks'
import { iracingSearchSeriesEnvelopeSchema } from './schemas'
import type {
  IRacingResultDriver,
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
  SearchSeriesResultsParams,
} from './types'

const logger = createLogger('iracing')

export const IRACING_SEARCH_SERIES_MAX_RANGE_DAYS = 89

/**
 * Splits a `[begin, end]` UTC window into consecutive chunks of at most `maxDays`
 * (default 89 days) so multi-month/historical queries respect iRacing's 90-day
 * `/data/results/search_series` limit.
 */
export function splitDateRangeChunks(
  begin: Date,
  end: Date,
  maxDays: number = IRACING_SEARCH_SERIES_MAX_RANGE_DAYS
): Array<{ begin: Date; end: Date }> {
  if (!Number.isSafeInteger(maxDays) || maxDays < 1) {
    throw new Error('Invalid maxDays: must be a positive integer')
  }
  const beginMs = begin.getTime()
  const endMs = end.getTime()
  if (Number.isNaN(beginMs) || Number.isNaN(endMs) || beginMs > endMs) {
    throw new Error('Invalid date range: startRangeBegin must be before or equal to startRangeEnd')
  }

  const maxSpanMs = maxDays * 24 * 60 * 60 * 1000
  if (endMs - beginMs <= maxSpanMs) {
    return [{ begin: new Date(beginMs), end: new Date(endMs) }]
  }

  const chunks: Array<{ begin: Date; end: Date }> = []
  let cursorMs = beginMs
  while (cursorMs < endMs) {
    const nextEndMs = Math.min(cursorMs + maxSpanMs, endMs)
    chunks.push({ begin: new Date(cursorMs), end: new Date(nextEndMs) })
    if (nextEndMs >= endMs) break
    cursorMs = nextEndMs
  }
  return chunks
}

/**
 * Searches official race subsessions within a UTC date range via
 * `/data/results/search_series` (`event_types=5`) and resolves its chunked S3 payload.
 * Requires at least one of `seriesId`, `teamId`, or `custId`.
 * Automatically splits date ranges > 89 days into sequential chunks (since iRacing caps
 * `search_series` windows at 90 days) and deduplicates summaries by `subsessionId`.
 */
export async function searchSeriesResults(
  params: SearchSeriesResultsParams
): Promise<IRacingSeriesResultSummary[]> {
  if (params.seriesId === undefined && params.teamId === undefined && params.custId === undefined) {
    throw new Error('At least one of seriesId, teamId, or custId must be provided')
  }

  if (
    params.seriesId !== undefined &&
    (!Number.isSafeInteger(params.seriesId) || params.seriesId <= 0)
  ) {
    throw new Error('Invalid seriesId: must be a positive integer')
  }

  const begin = parseDateParam(params.startRangeBegin, 'startRangeBegin')
  const end = parseDateParam(params.startRangeEnd, 'startRangeEnd')
  if (begin.getTime() > end.getTime()) {
    throw new Error('Invalid date range: startRangeBegin must be before or equal to startRangeEnd')
  }

  if (
    params.teamId !== undefined &&
    (!Number.isSafeInteger(params.teamId) || params.teamId === 0)
  ) {
    throw new Error('Invalid teamId: must be a non-zero integer')
  }

  if (params.custId !== undefined && (!Number.isSafeInteger(params.custId) || params.custId <= 0)) {
    throw new Error('Invalid custId: must be a positive integer')
  }

  if (!hasIRacingCredentials()) {
    if (process.env.NODE_ENV === 'development') {
      logger.warn('⚠️ No iRacing credentials found. Using MOCK series results.')
      return getMockSeriesResults(params, begin)
    }
    throw new Error('Missing iRacing credentials.')
  }

  const token = await getAccessToken()
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  const chunks = splitDateRangeChunks(begin, end)
  const summaries: IRacingSeriesResultSummary[] = []
  const seenSubsessionIds = new Set<number>()

  for (const chunk of chunks) {
    const query = new URLSearchParams({
      start_range_begin: toIRacingIsoUtc(chunk.begin),
      start_range_end: toIRacingIsoUtc(chunk.end),
      event_types: String(IRACING_RACE_EVENT_TYPE),
      official_only: String(params.officialOnly ?? true),
    })

    if (params.seriesId !== undefined) {
      query.set('series_id', String(params.seriesId))
    }

    if (params.teamId !== undefined) {
      query.set('team_id', String(params.teamId))
    }

    if (params.custId !== undefined) {
      query.set('cust_id', String(params.custId))
    }

    const response = await fetchFromIRacing(
      `/data/results/search_series?${query.toString()}`,
      token
    )

    const envelopeRaw = isRecord(response)
      ? isRecord(response.data)
        ? response.data
        : response
      : null
    const parsedEnvelope = iracingSearchSeriesEnvelopeSchema.safeParse(envelopeRaw)

    if (!parsedEnvelope.success) {
      throw new Error('Invalid iRacing series results search response')
    }

    const envelope = parsedEnvelope.data
    if (envelope.success === false) {
      throw new Error('iRacing series results search returned unsuccessful response')
    }

    const rawRows = await fetchIRacingChunks<unknown>(envelope.chunk_info ?? null)

    for (const row of rawRows) {
      if (!isRecord(row)) continue
      const subsessionId = asPositiveSafeInteger(row.subsession_id)
      if (subsessionId === null || seenSubsessionIds.has(subsessionId)) continue

      const startTime = asValidIsoTimestamp(row.start_time)
      if (!startTime) continue

      seenSubsessionIds.add(subsessionId)
      const track = isRecord(row.track) ? row.track : null
      const rawRaceWeekNum = asNonNegativeInteger(row.race_week_num)
      const resolvedSeriesId = asPositiveSafeInteger(row.series_id) ?? params.seriesId ?? 0

      summaries.push({
        subsessionId,
        sessionId: asPositiveSafeInteger(row.session_id),
        seriesId: resolvedSeriesId,
        seasonId: asNonNegativeInteger(row.season_id) ?? 0,
        seriesName:
          asNonEmptyString(row.series_name) ??
          asNonEmptyString(row.series_short_name) ??
          (resolvedSeriesId > 0 ? `Series ${resolvedSeriesId}` : 'Unknown Series'),
        trackName: asNonEmptyString(track?.track_name) ?? 'Unknown Track',
        trackConfig:
          asNonEmptyString(track?.config_name) ??
          asNonEmptyString(track?.track_config_name) ??
          null,
        startTime,
        endTime: asValidIsoTimestamp(row.end_time),
        eventStrengthOfField: asNonNegativeInteger(row.event_strength_of_field) ?? 0,
        officialSession: Boolean(row.official_session),
        driverChanges: Boolean(row.driver_changes),
        eventType: asNonNegativeInteger(row.event_type),
        raceWeekNum: rawRaceWeekNum !== null ? rawRaceWeekNum + 1 : null,
        numDrivers: asNonNegativeInteger(row.num_drivers),
        eventLapsComplete: asNonNegativeInteger(row.event_laps_complete),
      })
    }
  }

  return summaries
}

function deriveRaceDurationMins(
  raw: Record<string, unknown>,
  raceSummary: Record<string, unknown> | null
): number | null {
  const laps = getPositiveFiniteNumber(raw.event_laps_complete, raceSummary?.laps_complete)
  const avgLap = getPositiveFiniteNumber(raw.event_average_lap, raceSummary?.average_lap)

  if (laps !== null && avgLap !== null) {
    const minutes = (laps * avgLap) / IRACING_LAP_TIME_UNITS_PER_MINUTE
    if (Number.isFinite(minutes) && minutes > 0) {
      return Math.max(1, Math.round(minutes))
    }
  }

  const sessionMinutes = getPositiveFiniteNumber(raw.session_minutes)
  if (sessionMinutes !== null) {
    return Math.max(1, Math.round(sessionMinutes))
  }

  return null
}

/**
 * Classifies an iRacing race result entry's finish and disqualification status.
 *
 * iRacing Data API semantics:
 * - `reason_out_id === 0` (`reason_out === "Running"`) indicates a car classified
 *   as still running at the checkered flag (lead lap or laps down).
 * - `reason_out` matching Disqualified/DQ (including incident-limit or team Fair
 *   Share disqualifications) marks `isDisqualified = true` (we do not hardcode
 *   numeric `reason_out_id` values for DQ because e.g. `reason_out_id === 32` is
 *   `"Disconnected"` in iRacing's API).
 * - Non-zero codes such as Disconnected (`32`) / Out mark `isFinished = false`.
 * - Cars with `lapsComplete === 0` are marked `isFinished = false` even if they
 *   remained connected in the pits until the checkered flag, preventing 0-lap DNS
 *   entries from earning Podium Trophies or Dentistry Awards (their drivers are
 *   still preserved in `driverResults` for Hall of Fame participation credit).
 */
function parseFinishStatus(
  reasonOutId: number | null,
  reasonOut: string | null,
  lapsComplete: number
): { isDisqualified: boolean; isFinished: boolean } {
  const normalizedReasonOut = reasonOut?.toLowerCase() ?? null

  const isDisqualified =
    normalizedReasonOut !== null && /\b(disqualif\w*|dq)\b/i.test(normalizedReasonOut)

  const hasRunningStatus =
    reasonOutId !== null
      ? reasonOutId === 0 && (normalizedReasonOut === null || normalizedReasonOut === 'running')
      : normalizedReasonOut === 'running'

  const isFinished = !isDisqualified && lapsComplete > 0 && hasRunningStatus

  return { isDisqualified, isFinished }
}

function parseDriverResults(rawDrivers: unknown): IRacingResultDriver[] {
  if (!Array.isArray(rawDrivers)) return []

  const byCustId = new Map<number, IRacingResultDriver>()

  for (const driver of rawDrivers) {
    if (!isRecord(driver)) continue
    const custId = asPositiveSafeInteger(driver.cust_id)
    if (custId === null) continue

    const displayName =
      asNonEmptyString(driver.display_name) ?? asNonEmptyString(driver.name) ?? `Driver ${custId}`
    const lapsComplete = asNonNegativeInteger(driver.laps_complete) ?? 0
    const incidents = asNonNegativeInteger(driver.incidents) ?? 0

    const existing = byCustId.get(custId)
    if (existing) {
      existing.lapsComplete += lapsComplete
      existing.incidents += incidents
      if (existing.displayName === `Driver ${custId}` && displayName !== `Driver ${custId}`) {
        existing.displayName = displayName
      }
    } else {
      byCustId.set(custId, {
        custId,
        displayName,
        lapsComplete,
        incidents,
      })
    }
  }

  return Array.from(byCustId.values())
}

/**
 * Extracts the total number of splits for a timeslot from iRacing's
 * `associated_subsession_ids` array on `/data/results/get`.
 * Deduplicates positive safe integers and returns `null` when missing or empty.
 */
function extractSplitCount(raw: Record<string, unknown>): number | null {
  if (!Array.isArray(raw.associated_subsession_ids)) return null
  const uniqueIds = new Set<number>()
  for (const item of raw.associated_subsession_ids) {
    const id = asPositiveSafeInteger(item)
    if (id !== null) {
      uniqueIds.add(id)
    }
  }
  return uniqueIds.size > 0 ? uniqueIds.size : null
}

/**
 * Parses a raw iRacing `/data/results/get` payload into a normalized
 * `IRacingSubsessionResult`, locating the Race simsession (`simsession_type === 6`),
 * normalizing 0-based finish positions to 1-based, computing class & overall field
 * counts, deriving race-only duration, extracting total timeslot split counts,
 * extracting all team entries and drivers (including 0-lap registered drivers and
 * negative `team_id` values), and also extracting solo race entries into `soloEntries`.
 *
 * Returns `null` when the payload is invalid or contains no Race simsession.
 */
export function parseSubsessionResult(raw: unknown): IRacingSubsessionResult | null {
  if (!isRecord(raw)) return null

  const subsessionId = asPositiveSafeInteger(raw.subsession_id)
  if (subsessionId === null) return null

  const startTime = asValidIsoTimestamp(raw.start_time)
  if (!startTime) return null

  if (!Array.isArray(raw.session_results)) return null

  const raceSessions = raw.session_results.filter(
    (s): s is Record<string, unknown> =>
      isRecord(s) && s.simsession_type === IRACING_RACE_SIMSESSION_TYPE
  )
  if (raceSessions.length === 0) return null

  // Prefer the main feature race (simsession_number === 0); fall back to the last Race simsession.
  const raceSession =
    raceSessions.find((s) => s.simsession_number === 0) ?? raceSessions[raceSessions.length - 1]

  const raceResults = Array.isArray(raceSession.results) ? raceSession.results.filter(isRecord) : []

  const carClassLookup = new Map<number, { name: string | null; shortName: string | null }>()
  if (Array.isArray(raw.car_classes)) {
    for (const carClass of raw.car_classes) {
      if (!isRecord(carClass)) continue
      const classId = asInteger(carClass.car_class_id)
      if (classId === null) continue
      carClassLookup.set(classId, {
        name: asNonEmptyString(carClass.name),
        shortName: asNonEmptyString(carClass.short_name),
      })
    }
  }

  const carsOverall = raceResults.length
  const carsByClass: Record<number, number> = {}
  for (const entry of raceResults) {
    const classId = asInteger(entry.car_class_id) ?? 0
    carsByClass[classId] = (carsByClass[classId] ?? 0) + 1
  }

  const teamEntries: IRacingTeamResultEntry[] = []
  const soloEntries: IRacingTeamResultEntry[] = []

  for (const entry of raceResults) {
    // Real iRacing team IDs are negative integers (e.g. -330963); accept any non-zero integer
    // when driver_results is present or solo cust_id is absent. Solo race entries have a positive
    // cust_id and omit driver_results, so route them to soloEntries (using positive custId as
    // synthetic iracingTeamId, cleanly disjoint from negative team IDs).
    const teamId = asNonZeroSafeInteger(entry.team_id)
    const hasDriverResults = Array.isArray(entry.driver_results)
    const soloCustId = asPositiveSafeInteger(entry.cust_id)
    const isTeamEntry = teamId !== null && (hasDriverResults || soloCustId === null)
    const isSoloEntry = !isTeamEntry && soloCustId !== null && !hasDriverResults
    if (!isTeamEntry && !isSoloEntry) continue

    const rawFinishPos = asNonNegativeInteger(entry.finish_position)
    if (rawFinishPos === null) continue
    const rawFinishPosInClass = asNonNegativeInteger(entry.finish_position_in_class)

    const finishPosition = rawFinishPos + 1
    const finishPositionInClass =
      rawFinishPosInClass !== null ? rawFinishPosInClass + 1 : finishPosition

    const carClassId = asInteger(entry.car_class_id) ?? 0
    const classMeta = carClassLookup.get(carClassId)
    const carClassName =
      asNonEmptyString(entry.car_class_name) ??
      classMeta?.name ??
      asNonEmptyString(entry.car_class_short_name) ??
      classMeta?.shortName ??
      `Class ${carClassId}`
    const carClassShortName =
      asNonEmptyString(entry.car_class_short_name) ?? classMeta?.shortName ?? null

    const lapsComplete = asNonNegativeInteger(entry.laps_complete) ?? 0
    const incidents = asNonNegativeInteger(entry.incidents) ?? 0
    const reasonOutId = asInteger(entry.reason_out_id)
    const reasonOut = asNonEmptyString(entry.reason_out)
    const { isDisqualified, isFinished } = parseFinishStatus(reasonOutId, reasonOut, lapsComplete)

    if (isTeamEntry && teamId !== null) {
      teamEntries.push({
        iracingTeamId: teamId,
        teamName:
          asNonEmptyString(entry.display_name) ??
          asNonEmptyString(entry.team_name) ??
          `Team ${teamId}`,
        carClassId,
        carClassName,
        carClassShortName,
        carId: asPositiveSafeInteger(entry.car_id),
        carName: asNonEmptyString(entry.car_name),
        finishPosition,
        finishPositionInClass,
        carsInClass: carsByClass[carClassId] ?? 1,
        carsOverall,
        lapsComplete,
        incidents,
        reasonOut,
        reasonOutId,
        isDisqualified,
        isFinished,
        driverResults: parseDriverResults(entry.driver_results),
      })
    } else if (soloCustId !== null) {
      const driverName =
        asNonEmptyString(entry.display_name) ??
        asNonEmptyString(entry.team_name) ??
        `Driver ${soloCustId}`
      soloEntries.push({
        iracingTeamId: soloCustId,
        teamName: driverName,
        carClassId,
        carClassName,
        carClassShortName,
        carId: asPositiveSafeInteger(entry.car_id),
        carName: asNonEmptyString(entry.car_name),
        finishPosition,
        finishPositionInClass,
        carsInClass: carsByClass[carClassId] ?? 1,
        carsOverall,
        lapsComplete,
        incidents,
        reasonOut,
        reasonOutId,
        isDisqualified,
        isFinished,
        driverResults: [
          {
            custId: soloCustId,
            displayName: driverName,
            lapsComplete,
            incidents,
          },
        ],
      })
    }
  }

  const raceSummary = isRecord(raw.race_summary) ? raw.race_summary : null
  const track = isRecord(raw.track) ? raw.track : null
  const sessionName = asNonEmptyString(raw.session_name)
  const seasonName = asNonEmptyString(raw.season_name)
  const seriesName =
    asNonEmptyString(raw.series_name) ??
    asNonEmptyString(raw.series_short_name) ??
    sessionName ??
    seasonName ??
    'Unknown Series'

  const eventStrengthOfField =
    asPositiveSafeInteger(raw.event_strength_of_field) ??
    asPositiveSafeInteger(raceSummary?.field_strength) ??
    asNonNegativeInteger(raw.event_strength_of_field) ??
    asNonNegativeInteger(raceSummary?.field_strength) ??
    0

  const eventLapsComplete =
    asPositiveSafeInteger(raw.event_laps_complete) ??
    asPositiveSafeInteger(raceSummary?.laps_complete) ??
    asNonNegativeInteger(raw.event_laps_complete) ??
    asNonNegativeInteger(raceSummary?.laps_complete) ??
    0

  return {
    subsessionId,
    sessionId: asPositiveSafeInteger(raw.session_id),
    seriesId: asPositiveSafeInteger(raw.series_id),
    seasonId: asPositiveSafeInteger(raw.season_id),
    seriesName,
    sessionName,
    seasonName,
    trackName: asNonEmptyString(track?.track_name) ?? 'Unknown Track',
    trackConfig:
      asNonEmptyString(track?.config_name) ?? asNonEmptyString(track?.track_config_name) ?? null,
    startTime,
    endTime: asValidIsoTimestamp(raw.end_time),
    officialSession: Boolean(raw.official_session),
    isTeamEvent: Boolean(raw.driver_changes) || teamEntries.length > 0,
    eventStrengthOfField,
    eventLapsComplete,
    raceDurationMins: deriveRaceDurationMins(raw, raceSummary),
    carsOverall,
    splitCount: extractSplitCount(raw),
    carsByClass,
    teamEntries,
    soloEntries,
  }
}

/**
 * Fetches and parses a single subsession result from `/data/results/get?subsession_id=...`.
 * Returns `null` when the subsession is not found (HTTP 404) or contains no Race simsession.
 */
export async function fetchSubsessionResult(
  subsessionId: number
): Promise<IRacingSubsessionResult | null> {
  if (!Number.isSafeInteger(subsessionId) || subsessionId <= 0) {
    throw new Error('Invalid subsessionId: must be a positive integer')
  }

  if (!hasIRacingCredentials()) {
    if (process.env.NODE_ENV === 'development') {
      logger.warn(
        { subsessionId },
        '⚠️ No iRacing credentials found. Using MOCK subsession result.'
      )
      return getMockSubsessionResult(subsessionId)
    }
    throw new Error('Missing iRacing credentials.')
  }

  const token = await getAccessToken()
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  const raw = await fetchFromIRacing(
    `/data/results/get?subsession_id=${encodeURIComponent(String(subsessionId))}`,
    token,
    { allowNotFound: true }
  )

  if (!raw) return null

  const parsed = parseSubsessionResult(raw)
  if (!parsed) {
    logger.info({ subsessionId }, 'Subsession result payload has no valid Race simsession')
  }
  return parsed
}
