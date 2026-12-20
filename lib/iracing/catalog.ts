import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createLogger } from '@/lib/logger'
import { extractSportingRulesetFromSeason } from '@/lib/sporting-ruleset'
import { MAX_PG_INT32, parseIRacingTrackId } from '@/lib/track-id-backfill'
import {
  asNonEmptyString,
  asPositiveSafeInteger,
  fetchFromIRacing,
  getAccessToken,
  hasIRacingCredentials,
  isRecord,
} from './client'
import { fetchMockEvents, getMockMemberInfo } from './mocks'
import {
  iracingCarClassSchema,
  iracingMemberGetResponseSchema,
  iracingRawSeasonScheduleSchema,
  iracingRawSeasonSchema,
  iracingTeamInfoResponseSchema,
  iracingTeamMemberSchema,
  iracingTeamMembersResponseSchema,
} from './schemas'
import type {
  FetchSeasonsSportingRulesetsOptions,
  IRacingCarClass,
  IRacingEvent,
  IRacingLicense,
  IRacingMemberInfo,
  IRacingRace,
  IRacingRawScheduleWeek,
  IRacingRawSeason,
  IRacingTeam,
  IRacingTeamMember,
  IRacingTrackCatalogEntry,
} from './types'

const logger = createLogger('iracing')

function collectIssuePaths(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  const paths = new Set<string>()
  for (const issue of issues) {
    paths.add(issue.path.map(String).join('.'))
  }
  return Array.from(paths)
}

/**
 * Main entry point for fetching events.
 * Dispatches to real API if credentials are present, otherwise returns mock data.
 */
export async function fetchSpecialEvents(): Promise<IRacingEvent[]> {
  // 1. If no credentials in Dev, use Mock
  if (!hasIRacingCredentials()) {
    if (process.env.NODE_ENV === 'development') {
      logger.warn('⚠️ No iRacing credentials found. Using MOCK data.')
      return fetchMockEvents()
    }
    throw new Error('Missing iRacing credentials.')
  }

  // 2. If credentials exist, try to get token
  const token = await getAccessToken()

  // 3. If token fails but we had credentials, that's a REAL error
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  return fetchRealEvents(token)
}

/**
 * Fetches all car classes from iRacing.
 */
export async function fetchCarClasses(): Promise<IRacingCarClass[]> {
  if (!hasIRacingCredentials()) {
    if (process.env.NODE_ENV === 'development') {
      return []
    }
    throw new Error('Missing iRacing credentials.')
  }

  const token = await getAccessToken()
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  const data = await fetchFromIRacing('/data/carclass/get', token)
  if (!Array.isArray(data)) {
    logger.warn('Unexpected iRacing car classes response: expected array')
    return []
  }

  const classes: IRacingCarClass[] = []
  let skippedCount = 0
  const issuePaths = new Set<string>()
  for (const item of data) {
    const parsed = iracingCarClassSchema.safeParse(item)
    if (parsed.success) {
      classes.push({
        carClassId: parsed.data.car_class_id,
        name: parsed.data.name,
        shortName: parsed.data.short_name,
      })
    } else {
      skippedCount += 1
      for (const pathKey of collectIssuePaths(parsed.error.issues)) {
        issuePaths.add(pathKey)
      }
    }
  }
  if (skippedCount > 0) {
    logger.warn(
      { skippedCount, issuePaths: Array.from(issuePaths) },
      'Skipped malformed iRacing car class entries'
    )
  }

  return classes
}

/**
 * Fetches team information from iRacing by team ID.
 */
export async function fetchTeamInfo(teamId: number): Promise<IRacingTeam | null> {
  const token = await getAccessToken()
  if (!token) {
    if (process.env.NODE_ENV === 'development') {
      return { teamId, teamName: `Mock Team ${teamId}` }
    }
    return null
  }

  try {
    const raw = await fetchFromIRacing(
      `/data/team/get?team_id=${encodeURIComponent(String(teamId))}`,
      token
    )
    if (!raw) return null

    const parsed = iracingTeamInfoResponseSchema.safeParse(raw)
    if (!parsed.success) {
      logger.warn(
        { teamId, issuePaths: collectIssuePaths(parsed.error.issues) },
        'Invalid iRacing team info payload'
      )
      return null
    }

    logger.debug(
      { teamId: parsed.data.team_id, teamName: parsed.data.team_name },
      'Fetched iRacing team info'
    )

    return {
      teamId: parsed.data.team_id,
      teamName: parsed.data.team_name,
    }
  } catch (error) {
    logger.error({ err: error, teamId }, 'Failed to fetch team')
    return null
  }
}

/**
 * Fetches team members from iRacing by team ID.
 */
export async function fetchTeamMembers(teamId: number): Promise<IRacingTeamMember[]> {
  const token = await getAccessToken()
  if (!token) {
    if (process.env.NODE_ENV === 'development') {
      // Return mock data for development
      return [
        { custId: 123456, displayName: 'Mock Driver 1' },
        { custId: 123457, displayName: 'Mock Driver 2' },
        { custId: 123458, displayName: 'Mock Driver 3' },
      ]
    }
    return []
  }

  try {
    const raw = await fetchFromIRacing(
      `/data/team/get?team_id=${encodeURIComponent(String(teamId))}&include_licenses=true`,
      token
    )
    if (!raw) return []

    const parsed = iracingTeamMembersResponseSchema.safeParse(raw)
    if (!parsed.success) {
      logger.warn(
        { teamId, issuePaths: collectIssuePaths(parsed.error.issues) },
        'Invalid iRacing team members payload'
      )
      return []
    }
    if (!parsed.data.roster) return []

    const { team_name: teamName, owner_display_name: ownerName, roster } = parsed.data
    const members: IRacingTeamMember[] = []
    let skippedCount = 0
    const issuePaths = new Set<string>()
    for (const entry of roster) {
      const parsedMember = iracingTeamMemberSchema.safeParse(entry)
      if (parsedMember.success) {
        const member = parsedMember.data
        members.push({
          custId: member.cust_id,
          displayName: member.display_name || member.name || `Member ${member.cust_id}`,
          teamName: teamName ?? undefined,
          ownerName: ownerName ?? undefined,
          owner: member.owner ?? false,
          admin: member.admin ?? false,
        })
      } else {
        skippedCount += 1
        for (const pathKey of collectIssuePaths(parsedMember.error.issues)) {
          issuePaths.add(pathKey)
        }
      }
    }
    if (skippedCount > 0) {
      logger.warn(
        { teamId, skippedCount, issuePaths: Array.from(issuePaths) },
        'Skipped malformed iRacing team member entries'
      )
    }

    return members
  } catch {
    // Silently return empty array for failed fetches (team might not exist or be private)
    return []
  }
}

/**
 * Fetches stats for a specific customer ID using the authenticated session.
 * Uses /data/member/get to retrieve public info.
 */
export async function fetchDriverStats(custId: number): Promise<IRacingMemberInfo | null> {
  const token = await getAccessToken()
  if (!token) {
    if (process.env.NODE_ENV === 'development') {
      return getMockMemberInfo(custId)
    }
    throw new Error('Failed to authenticate with iRacing API')
  }

  // Fetch member profile
  const raw = await fetchFromIRacing(
    `/data/member/get?cust_ids=${encodeURIComponent(String(custId))}&include_licenses=true`,
    token
  )
  const parsed = iracingMemberGetResponseSchema.safeParse(raw)
  if (!parsed.success) {
    logger.warn(
      { custId, issuePaths: collectIssuePaths(parsed.error.issues) },
      'Invalid iRacing member payload'
    )
    return null
  }
  if (!parsed.data.members || !parsed.data.members[0]) return null

  const member = parsed.data.members[0]

  // Also fetch recent stats to ensure accuracy if needed, but member/get usually has current licenses
  // The structure from member/get might differ slightly from member/info
  // We need to map it carefully.

  const licenses: Record<string, IRacingLicense> = {}

  if (member.licenses) {
    for (const lic of member.licenses) {
      // Map dictionary based on category
      const catKey =
        lic.category_id === 1
          ? 'oval'
          : lic.category_id === 2
            ? 'road' // Deprecated/Old?
            : lic.category_id === 3
              ? 'dirt_oval'
              : lic.category_id === 4
                ? 'dirt_road'
                : lic.category_id === 5
                  ? 'sports_car'
                  : lic.category_id === 6
                    ? 'formula_car'
                    : `cat_${lic.category_id}`

      licenses[catKey] = {
        categoryId: lic.category_id,
        category: lic.category_name, // member/get returns category_name usually
        categoryName: lic.category_name,
        licenseLevel: lic.license_level,
        safetyRating: lic.safety_rating,
        cpi: lic.cpi,
        irating: lic.irating,
        ttRating: lic.tt_rating,
        mprNumRaces: lic.mpr_num_races,
        color: lic.color,
        groupName: lic.group_name,
        groupId: lic.group_id,
        proPromotable: lic.pro_promotable,
        seq: lic.seq,
        mprNumTts: lic.mpr_num_tts,
      }
    }
  }

  return {
    custId: member.cust_id,
    displayName: member.display_name,
    licenses,
  }
}

/**
 * Transforms raw iRacing season data into IRacingEvent objects for all team-enabled
 * seasons (`driver_changes` or `max_team_drivers > 1`), retaining all upcoming weeks
 * in the published schedule (`weekEnd > now`).
 *
 * `now` is injectable for testing; defaults to the current time.
 */
export function transformSeasonsToEvents(
  seasons: readonly IRacingRawSeason[],
  now: Date = new Date()
): IRacingEvent[] {
  const events: IRacingEvent[] = []

  for (const season of seasons) {
    const isTeam = Boolean(season.driver_changes) || (season.max_team_drivers ?? 1) > 1
    if (!isTeam) continue
    if (!season.schedules) continue

    const name = season.season_name || ''
    const sportingRuleset = extractSportingRulesetFromSeason(season)

    for (const week of season.schedules) {
      const weekEnd = new Date(week.week_end_time || week.start_date)

      if (weekEnd > now) {
        const normalizedRawWeekNum =
          typeof week.race_week_num === 'number' &&
          Number.isInteger(week.race_week_num) &&
          week.race_week_num >= 0
            ? week.race_week_num
            : 0
        const races: IRacingRace[] = []

        if (week.race_time_descriptors) {
          for (const descriptor of week.race_time_descriptors) {
            if (descriptor.session_times) {
              for (let i = 0; i < descriptor.session_times.length; i++) {
                const sessionTime = descriptor.session_times[i]
                const start = new Date(sessionTime)
                // Use session_minutes for end time — it covers the full session
                // (practice + qualifying + warmup + race), unlike race_time_limit
                // which is only the race portion.
                const sessionDurationMinutes =
                  descriptor.session_minutes || week.race_time_limit || 60
                const end = new Date(start.getTime() + sessionDurationMinutes * 60000)
                const externalId = `ir_${season.series_id}_${season.season_id}_w${normalizedRawWeekNum}_s${i}`
                races.push({
                  externalId,
                  startTime: start.toISOString(),
                  endTime: end.toISOString(),
                })
              }
            }
          }
        }

        if (races.length === 0) {
          const start = new Date(week.start_date)
          // Same priority as above: prefer session_minutes over race_time_limit
          const sessionDurationMinutes =
            (week.race_time_descriptors && week.race_time_descriptors[0]?.session_minutes) ||
            week.race_time_limit ||
            60
          const end = new Date(start.getTime() + sessionDurationMinutes * 60000)
          races.push({
            startTime: start.toISOString(),
            endTime: end.toISOString(),
          })
        }

        // Sort races by start time
        races.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())

        // durationMins is the race-only duration, shown in the calendar description
        // (e.g., "Duration: 2h"). Use race_time_limit, falling back to session_minutes.
        const durationMins =
          week.race_time_limit ||
          (week.race_time_descriptors && week.race_time_descriptors[0]?.session_minutes) ||
          60

        const eventStart = races[0].startTime
        const eventEnd = races[races.length - 1].endTime
        const raceWeekNum =
          typeof week.race_week_num === 'number' &&
          Number.isInteger(week.race_week_num) &&
          week.race_week_num >= 0
            ? week.race_week_num + 1
            : undefined
        const seriesId =
          typeof season.series_id === 'number' &&
          Number.isInteger(season.series_id) &&
          season.series_id > 0 &&
          season.series_id <= MAX_PG_INT32
            ? season.series_id
            : undefined
        const seasonId =
          typeof season.season_id === 'number' &&
          Number.isInteger(season.season_id) &&
          season.season_id > 0 &&
          season.season_id <= MAX_PG_INT32
            ? season.season_id
            : undefined
        const iracingTrackId = parseIRacingTrackId(week.track?.track_id)

        events.push({
          externalId: `ir_${season.series_id}_${season.season_id}_w${normalizedRawWeekNum}`,
          name:
            week.race_week_num == null || week.race_week_num === 0
              ? name
              : `${name} - Week ${week.race_week_num + 1}`,
          startTime: eventStart,
          endTime: eventEnd,
          track: week.track?.track_name || 'TBA',
          trackConfig: week.track?.config_name || week.track?.track_config_name || undefined,
          iracingTrackId,
          description: season.schedule_description || name,
          races,
          carClassIds: season.car_class_ids || [],
          licenseGroup: season.license_group,
          tempValue: week.weather?.temp_value,
          tempUnits: week.weather?.temp_units,
          relHumidity: week.weather?.rel_humidity,
          skies: week.weather?.skies,
          precipChance: week.weather?.weather_summary?.precip_chance,
          durationMins,
          raceWeekNum,
          seriesId,
          seasonId,
          sportingRuleset,
        })
      }
    }
  }

  return events.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
}

async function fetchRealEvents(token: string): Promise<IRacingEvent[]> {
  const seasons = await fetchFromIRacing('/data/series/seasons', token)
  if (!Array.isArray(seasons)) {
    logger.warn('Unexpected iRacing seasons response: expected array')
    return []
  }
  if (process.env.NODE_ENV === 'development' && process.env.IRACING_DEBUG_SEASONS === 'true') {
    const dump = JSON.stringify(seasons, null, 2)
    const outPath = path.join(process.cwd(), 'iracing-seasons.json')
    await writeFile(outPath, dump, 'utf-8')
    logger.info('iRacing seasons raw written to: %s', outPath)
  }

  const events: IRacingEvent[] = []
  let validSeasonCount = 0
  let skippedSeasons = 0
  const seasonIssuePaths = new Set<string>()
  let skippedWeeks = 0
  const weekIssuePaths = new Set<string>()

  for (const item of seasons) {
    const parsedSeason = iracingRawSeasonSchema.safeParse(item)
    if (!parsedSeason.success) {
      skippedSeasons += 1
      for (const pathKey of collectIssuePaths(parsedSeason.error.issues)) {
        seasonIssuePaths.add(pathKey)
      }
      continue
    }

    validSeasonCount += 1
    let validSchedules: IRacingRawScheduleWeek[] | null | undefined = undefined
    if (parsedSeason.data.schedules === null) {
      validSchedules = null
    } else if (parsedSeason.data.schedules !== undefined) {
      validSchedules = []
      for (const rawWeek of parsedSeason.data.schedules) {
        const parsedWeek = iracingRawSeasonScheduleSchema.safeParse(rawWeek)
        if (parsedWeek.success) {
          validSchedules.push(parsedWeek.data)
        } else {
          skippedWeeks += 1
          for (const pathKey of collectIssuePaths(parsedWeek.error.issues)) {
            weekIssuePaths.add(pathKey)
          }
        }
      }
    }

    const rawRuleset = parsedSeason.data.car_ruleset
    const hasInvalidRuleset =
      rawRuleset !== undefined && rawRuleset !== null && typeof rawRuleset !== 'string'
    const safeRuleset =
      rawRuleset === undefined || rawRuleset === null || typeof rawRuleset === 'string'
        ? rawRuleset
        : null

    const normalizedSeason: IRacingRawSeason = {
      ...parsedSeason.data,
      car_ruleset: safeRuleset,
      schedules: validSchedules,
    }

    const seasonEvents = transformSeasonsToEvents([normalizedSeason])
    if (hasInvalidRuleset) {
      for (const event of seasonEvents) {
        event.sportingRuleset = null
      }
    }
    events.push(...seasonEvents)
  }

  if (skippedSeasons > 0) {
    logger.warn(
      { skippedCount: skippedSeasons, issuePaths: Array.from(seasonIssuePaths) },
      'Skipped malformed iRacing season entries'
    )
  }
  if (seasons.length > 0 && validSeasonCount === 0) {
    logger.warn({ totalCount: seasons.length }, 'All iRacing season entries failed validation')
  }
  if (skippedWeeks > 0) {
    logger.warn(
      { skippedCount: skippedWeeks, issuePaths: Array.from(weekIssuePaths) },
      'Skipped malformed iRacing season schedule weeks'
    )
  }

  return events.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
}

/**
 * Extracts a `seasonId -> sportingRuleset` map from a raw `/data/series/seasons`
 * array payload.
 *
 * - Confirmed series with no `car_ruleset` (omitted, `null`, or blank) map to `'NONE'`
 *   (`Global / Default`).
 * - Confirmed series with a valid `car_ruleset` map to the normalized uppercase code
 *   (e.g. `'IMSA'`, `'NEC'`, `'ROOKIE'`).
 * - Seasons with an unparseable or non-string `car_ruleset` fail closed to `null`
 *   rather than falsely asserting `'NONE'`.
 */
export function extractSeasonRulesetMap(seasons: unknown): Map<number, string | null> {
  const result = new Map<number, string | null>()
  if (!Array.isArray(seasons)) {
    return result
  }

  for (const item of seasons) {
    if (!isRecord(item)) continue
    const seasonId = asPositiveSafeInteger(item.season_id)
    if (seasonId === null) continue

    const rawRuleset = item.car_ruleset
    if (rawRuleset !== undefined && rawRuleset !== null && typeof rawRuleset !== 'string') {
      result.set(seasonId, null)
      continue
    }

    result.set(seasonId, extractSportingRulesetFromSeason({ car_ruleset: rawRuleset }))
  }

  return result
}

/**
 * Fetches authoritative sporting rulesets from `/data/series/seasons`, either for
 * currently active seasons (no options) or a specific historical `(seasonYear, seasonQuarter)`.
 *
 * Unlike `/data/series/past_seasons` and `/data/series/season_list` (which omit
 * `car_ruleset`), `/data/series/seasons?season_year=YYYY&season_quarter=Q` returns
 * `car_ruleset` authoritatively for historical quarters.
 */
export async function fetchSeasonsSportingRulesets(
  options?: FetchSeasonsSportingRulesetsOptions
): Promise<Map<number, string | null>> {
  const hasYear = options?.seasonYear !== undefined
  const hasQuarter = options?.seasonQuarter !== undefined
  if (hasYear !== hasQuarter) {
    throw new Error(
      'fetchSeasonsSportingRulesets requires both seasonYear and seasonQuarter when querying a historical quarter'
    )
  }

  let endpoint = '/data/series/seasons'
  if (hasYear && hasQuarter) {
    const seasonYear = options.seasonYear as number
    const seasonQuarter = options.seasonQuarter as number
    if (!Number.isSafeInteger(seasonYear) || seasonYear < 2008 || seasonYear > 2100) {
      throw new Error(`Invalid seasonYear "${String(seasonYear)}": expected integer 2008..2100`)
    }
    if (!Number.isSafeInteger(seasonQuarter) || seasonQuarter < 1 || seasonQuarter > 4) {
      throw new Error(`Invalid seasonQuarter "${String(seasonQuarter)}": expected integer 1..4`)
    }
    endpoint = `/data/series/seasons?season_year=${encodeURIComponent(String(seasonYear))}&season_quarter=${encodeURIComponent(String(seasonQuarter))}`
  }

  if (!hasIRacingCredentials()) {
    throw new Error('Missing iRacing credentials.')
  }

  const token = await getAccessToken()
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  const raw = await fetchFromIRacing(endpoint, token)
  if (!Array.isArray(raw)) {
    throw new Error(`Unexpected response from ${endpoint}: expected an array of seasons`)
  }

  return extractSeasonRulesetMap(raw)
}

/**
 * Extracts validated `{ track_id, track_name, config_name }` entries from a raw
 * iRacing `/data/track/get` array payload, filtering out invalid/non-positive IDs
 * and blank track names while deduplicating by `track_id`.
 */
export function extractTrackCatalog(raw: unknown): IRacingTrackCatalogEntry[] {
  if (!Array.isArray(raw)) {
    return []
  }

  const byTrackId = new Map<number, IRacingTrackCatalogEntry>()
  for (const item of raw) {
    if (!isRecord(item)) continue
    const trackId = parseIRacingTrackId(item.track_id)
    if (trackId === null) continue
    const trackName = asNonEmptyString(item.track_name)
    if (!trackName) continue

    const configName =
      asNonEmptyString(item.config_name) ?? asNonEmptyString(item.track_config_name) ?? null

    if (!byTrackId.has(trackId)) {
      byTrackId.set(trackId, {
        track_id: trackId,
        track_name: trackName,
        config_name: configName,
        retired: item.retired === true,
      })
    }
  }

  return Array.from(byTrackId.values())
}

/**
 * Fetches iRacing's full track catalog from `/data/track/get`, returning
 * `{ track_id, track_name, config_name }[]`.
 */
export async function fetchTrackCatalog(): Promise<IRacingTrackCatalogEntry[]> {
  if (!hasIRacingCredentials()) {
    throw new Error('Missing iRacing credentials.')
  }

  const token = await getAccessToken()
  if (!token) {
    throw new Error('Authentication failed. Please check your iRacing credentials.')
  }

  const raw = await fetchFromIRacing('/data/track/get', token)
  if (!Array.isArray(raw)) {
    throw new Error('Unexpected response from /data/track/get: expected an array of tracks')
  }

  return extractTrackCatalog(raw)
}
