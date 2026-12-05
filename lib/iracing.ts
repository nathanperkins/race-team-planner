import crypto from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createLogger } from '@/lib/logger'

const logger = createLogger('iracing')

export interface IRacingRace {
  externalId?: string
  startTime: string
  endTime: string
}

export interface IRacingEvent {
  externalId?: string
  name: string
  startTime: string // The earliest race start
  endTime: string // The latest race end
  track: string
  trackConfig?: string // e.g., "Grand Prix", "Road Course"
  description: string
  races: IRacingRace[]
  carClassIds: number[]
  licenseGroup?: number
  tempValue?: number
  tempUnits?: number
  relHumidity?: number
  skies?: number
  precipChance?: number
  durationMins?: number
  raceWeekNum?: number
  seriesId?: number
  seasonId?: number
}

export interface IRacingCarClass {
  carClassId: number
  name: string
  shortName: string
}

export interface IRacingLicense {
  categoryId: number
  category: string
  categoryName: string
  licenseLevel: number
  safetyRating: number
  cpi: number
  irating: number
  ttRating: number
  mprNumRaces: number
  color: string
  groupName: string
  groupId: number
  proPromotable: boolean
  seq: number
  mprNumTts: number
}

export interface IRacingMemberInfo {
  custId: number
  displayName: string
  licenses: Record<string, IRacingLicense>
}

export interface IRacingTeam {
  teamId: number
  teamName: string
}

export interface IRacingTeamMember {
  custId: number
  displayName: string
  teamName?: string
  ownerName?: string
  owner?: boolean
  admin?: boolean
  isEnrolled?: boolean
  userId?: string
}
const MOCK_MEMBER_INFO: IRacingMemberInfo = {
  custId: 123456,
  displayName: 'Local Dev User',
  licenses: {
    sports_car: {
      categoryId: 5,
      category: 'sports_car',
      categoryName: 'Sports Car',
      licenseLevel: 19,
      safetyRating: 3.55,
      cpi: 80.5,
      irating: 2500,
      ttRating: 1350,
      mprNumRaces: 0,
      color: '0153db',
      groupName: 'Class A',
      groupId: 5,
      proPromotable: false,
      seq: 2,
      mprNumTts: 0,
    },
    formula_car: {
      categoryId: 6,
      category: 'formula_car',
      categoryName: 'Formula Car',
      licenseLevel: 10,
      safetyRating: 2.15,
      cpi: 45.2,
      irating: 1800,
      ttRating: 1300,
      mprNumRaces: 2,
      color: '00c702',
      groupName: 'Class B',
      groupId: 4,
      proPromotable: false,
      seq: 3,
      mprNumTts: 0,
    },
  },
}

// Mock license data that varies by timestamp for testing
function getMockMemberInfo(custId: number): IRacingMemberInfo {
  const licenseVariants = [
    { groupName: 'Class A', irating: 2500, licenseLevel: 19 },
    { groupName: 'Class B', irating: 1800, licenseLevel: 13 },
    { groupName: 'Class C', irating: 1200, licenseLevel: 7 },
    { groupName: 'Class D', irating: 800, licenseLevel: 4 },
  ]

  const irating = Math.ceil(custId / 100)

  const licenseIndex = licenseVariants.findIndex((v) => irating >= v.irating)
  const variantIndex = licenseIndex !== -1 ? licenseIndex : licenseVariants.length - 1
  const variant = licenseVariants[variantIndex]

  logger.info(`Mock: custId=${custId} → ${variant.groupName} (irating=${variant.irating})`)

  return {
    ...MOCK_MEMBER_INFO,
    custId,
    displayName: `Local Dev User ${custId}`,
    licenses: {
      sports_car: {
        ...MOCK_MEMBER_INFO.licenses.sports_car,
        licenseLevel: variant.licenseLevel,
        irating: variant.irating,
        groupName: variant.groupName,
        groupId: 5 - variantIndex,
      },
      formula_car: {
        ...MOCK_MEMBER_INFO.licenses.formula_car,
        licenseLevel: variant.licenseLevel,
        irating: variant.irating,
        groupName: variant.groupName,
        groupId: 5 - variantIndex,
      },
    },
  }
}

const MOCK_EVENTS: IRacingEvent[] = [
  {
    name: 'iRacing Bathurst 12 Hour (Mock)',
    startTime: '2026-02-07T12:00:00Z',
    endTime: '2026-02-08T00:00:00Z',
    track: 'Mount Panorama Circuit',
    trackConfig: '2.195 km Grand Prix',
    description: 'Mock data. Set IRACING_CLIENT_ID/SECRET to sync real data.',
    races: [
      {
        startTime: '2026-02-07T12:00:00Z',
        endTime: '2026-02-08T00:00:00Z',
      },
      {
        startTime: '2026-02-07T18:00:00Z',
        endTime: '2026-02-08T06:00:00Z',
      },
    ],
    carClassIds: [],
    licenseGroup: 4,
    tempValue: 78,
    tempUnits: 0,
    relHumidity: 55,
    skies: 1,
    durationMins: 720,
  },
]

function maskCredential(plain: string, salt: string): string {
  const normalizedSalt = salt.trim().toLowerCase()
  const combined = plain + normalizedSalt
  const hash = crypto.createHash('sha256').update(combined).digest()
  return hash.toString('base64')
}

// Token cache to avoid hitting rate limits
export const IRACING_FETCH_TIMEOUT_MS = 15_000

const AWS_S3_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/

/**
 * Validates signed data-link URLs returned by the iRacing Data API before
 * fetching them, enforcing HTTPS on the default port and restricting hostnames
 * to iRacing and AWS S3 endpoints to prevent SSRF.
 */
export function validateIRacingDataLink(link: string): URL {
  let parsed: URL
  try {
    parsed = new URL(link)
  } catch {
    throw new Error('Invalid iRacing data link URL')
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Disallowed iRacing data link protocol: ${parsed.protocol}`)
  }

  if (parsed.port) {
    throw new Error(`Disallowed iRacing data link port: ${parsed.port}`)
  }

  if (parsed.username || parsed.password) {
    throw new Error('Disallowed credentials in iRacing data link URL')
  }

  const hostname = parsed.hostname.toLowerCase()
  if (!hostname || hostname.startsWith('.') || hostname.endsWith('.')) {
    throw new Error(`Disallowed iRacing data link host: ${hostname}`)
  }

  const isAllowedHost =
    hostname === 'iracing.com' ||
    hostname.endsWith('.iracing.com') ||
    AWS_S3_HOST_PATTERN.test(hostname)

  if (!isAllowedHost) {
    throw new Error(`Disallowed iRacing data link host: ${hostname}`)
  }

  return parsed
}

let cachedToken: string | null = null
let tokenExpiry: number = 0
let inFlightTokenPromise: Promise<string | null> | null = null

async function fetchAccessToken(
  clientId: string,
  clientSecret: string,
  username: string,
  password: string
): Promise<string | null> {
  try {
    const maskedSecret = maskCredential(clientSecret, clientId)
    const maskedPassword = maskCredential(password, username)

    const params = new URLSearchParams()
    params.append('grant_type', 'password_limited')
    params.append('username', username)
    params.append('password', maskedPassword)
    params.append('client_id', clientId)
    params.append('client_secret', maskedSecret)
    params.append('scope', 'iracing.auth')

    const response = await fetch('https://oauth.iracing.com/oauth2/token', {
      method: 'POST',
      body: params,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error({ status: response.status, errorText }, 'iRacing OAuth failed')

      // Parse rate limit error
      try {
        const errorData = JSON.parse(errorText)
        if (
          errorData.error === 'unauthorized_client' &&
          errorData.error_description?.includes('rate limit')
        ) {
          const retryMatch = errorData.error_description.match(/retry after (\d+) seconds/)
          if (retryMatch) {
            logger.error({ retryAfterSeconds: retryMatch[1] }, 'RATE LIMITED')
          }
        }
      } catch {}

      return null
    }
    const data = await response.json()

    if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
      logger.error('iRacing OAuth response missing access_token')
      return null
    }

    // Cache the token with expiry (iRacing tokens typically last 1 hour)
    cachedToken = data.access_token
    tokenExpiry = Date.now() + (data.expires_in || 3600) * 1000
    logger.info({ expiresInSeconds: data.expires_in || 3600 }, 'New token cached')

    return data.access_token
  } catch (error) {
    logger.error({ err: error }, 'Exception during token fetch')
    return null
  }
}

async function getAccessToken(): Promise<string | null> {
  // Return cached token if still valid (with 5 minute buffer)
  if (cachedToken && Date.now() < tokenExpiry - 300000) {
    return cachedToken
  }
  const clientId = process.env.IRACING_CLIENT_ID
  const clientSecret = process.env.IRACING_CLIENT_SECRET
  const username = process.env.IRACING_USERNAME
  const password = process.env.IRACING_PASSWORD

  if (!clientId || !clientSecret || !username || !password) return null

  if (inFlightTokenPromise) {
    return inFlightTokenPromise
  }

  const tokenPromise = fetchAccessToken(clientId, clientSecret, username, password).finally(() => {
    if (inFlightTokenPromise === tokenPromise) {
      inFlightTokenPromise = null
    }
  })

  inFlightTokenPromise = tokenPromise
  return tokenPromise
}

async function fetchFromIRacing(endpoint: string, token: string) {
  const response = await fetch(`https://members-ng.iracing.com${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(`iRacing API Request Failed: ${response.status} ${response.statusText}`)
  }

  const data = await response.json()
  if (data.link) {
    const validatedLink = validateIRacingDataLink(String(data.link))
    const dataResponse = await fetch(validatedLink.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
    })
    if (!dataResponse.ok) {
      throw new Error(
        `iRacing Link Request Failed: ${dataResponse.status} ${dataResponse.statusText}`
      )
    }
    return dataResponse.json()
  }
  return data
}

/**
 * Main entry point for fetching events.
 * Dispatches to real API if credentials are present, otherwise returns mock data.
 */
export async function fetchSpecialEvents(): Promise<IRacingEvent[]> {
  // 1. If no credentials in Dev, use Mock
  const hasCreds =
    process.env.IRACING_CLIENT_ID &&
    process.env.IRACING_CLIENT_SECRET &&
    process.env.IRACING_USERNAME &&
    process.env.IRACING_PASSWORD

  if (!hasCreds) {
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
  const hasCreds =
    process.env.IRACING_CLIENT_ID &&
    process.env.IRACING_CLIENT_SECRET &&
    process.env.IRACING_USERNAME &&
    process.env.IRACING_PASSWORD

  if (!hasCreds) {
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
  if (!data || !Array.isArray(data)) return []

  return (data as { car_class_id: number; name: string; short_name: string }[]).map((item) => ({
    carClassId: item.car_class_id,
    name: item.name,
    shortName: item.short_name,
  }))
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
    const response = await fetchFromIRacing(
      `/data/team/get?team_id=${encodeURIComponent(String(teamId))}`,
      token
    )
    if (!response) return null

    logger.debug(
      { teamId: response.team_id, teamName: response.team_name },
      'Fetched iRacing team info'
    )

    return {
      teamId: response.team_id,
      teamName: response.team_name,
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
    const response = await fetchFromIRacing(
      `/data/team/get?team_id=${encodeURIComponent(String(teamId))}&include_licenses=true`,
      token
    )
    if (!response || !response.roster) return []

    return response.roster.map(
      (member: {
        cust_id: number
        display_name?: string
        name?: string
        owner?: boolean
        admin?: boolean
      }) => ({
        custId: member.cust_id,
        displayName: member.display_name || member.name || `Member ${member.cust_id}`,
        teamName: response.team_name,
        ownerName: response.owner_display_name,
        owner: member.owner || false,
        admin: member.admin || false,
      })
    )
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
  const response = await fetchFromIRacing(
    `/data/member/get?cust_ids=${encodeURIComponent(String(custId))}&include_licenses=true`,
    token
  )
  if (!response || !response.members || !response.members[0]) return null

  const member = response.members[0]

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

async function fetchMockEvents(): Promise<IRacingEvent[]> {
  return [...MOCK_EVENTS]
}

const SPECIAL_KEYWORDS = [
  'special event',
  'roar',
  '24h',
  '12h',
  '10h',
  '6h',
  '1000',
  'endurance',
  'major',
  'petit le mans',
  'sebring 12',
  'bathurst 12',
  'daytona 24',
  'spa 24',
  'nürburgring 24',
]

/**
 * Transforms raw iRacing season data into IRacingEvent objects.
 *
 * `now` is injectable for testing; defaults to the current time.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function transformSeasonsToEvents(seasons: any[], now: Date = new Date()): IRacingEvent[] {
  const thirtyDaysFromNow = new Date(now)
  thirtyDaysFromNow.setDate(now.getDate() + 30)

  const events: IRacingEvent[] = []

  for (const season of seasons) {
    const name = season.season_name || ''
    const lowerName = name.toLowerCase()

    const isTeam = season.driver_changes || (season.max_team_drivers ?? 1) > 1

    if (!isMatch(lowerName, isTeam, SPECIAL_KEYWORDS)) continue
    if (!season.schedules) continue

    for (const week of season.schedules) {
      const weekEnd = new Date(week.week_end_time || week.start_date)
      const weekStart = new Date(week.start_date)

      if (weekEnd > now && weekStart <= thirtyDaysFromNow) {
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
                const externalId = `ir_${season.series_id}_${season.season_id}_w${week.race_week_num}_s${i}`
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
        const maxPgInt = 2_147_483_647
        const seriesId =
          typeof season.series_id === 'number' &&
          Number.isInteger(season.series_id) &&
          season.series_id > 0 &&
          season.series_id <= maxPgInt
            ? season.series_id
            : undefined
        const seasonId =
          typeof season.season_id === 'number' &&
          Number.isInteger(season.season_id) &&
          season.season_id > 0 &&
          season.season_id <= maxPgInt
            ? season.season_id
            : undefined

        events.push({
          externalId: `ir_${season.series_id}_${season.season_id}_w${week.race_week_num}`,
          name: week.race_week_num === 0 ? name : `${name} - Week ${week.race_week_num + 1}`,
          startTime: eventStart,
          endTime: eventEnd,
          track: week.track?.track_name || 'TBA',
          trackConfig: week.track?.config_name || week.track?.track_config_name,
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
        })
      }
    }
  }

  return events.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
}

async function fetchRealEvents(token: string): Promise<IRacingEvent[]> {
  const seasons = await fetchFromIRacing('/data/series/seasons', token)
  if (!seasons || !Array.isArray(seasons)) return []
  if (process.env.NODE_ENV === 'development' && process.env.IRACING_DEBUG_SEASONS === 'true') {
    const dump = JSON.stringify(seasons, null, 2)
    const outPath = path.join(process.cwd(), 'iracing-seasons.json')
    await writeFile(outPath, dump, 'utf-8')
    logger.info('iRacing seasons raw written to: %s', outPath)
  }

  return transformSeasonsToEvents(seasons)
}

function isMatch(name: string, isTeam: boolean, keywords: string[]): boolean {
  if (name.includes('special event') || name.includes('roar before the 24')) return true
  if (!isTeam) return false
  return keywords.some((kw) => name.includes(kw))
}
