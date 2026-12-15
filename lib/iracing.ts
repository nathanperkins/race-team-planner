import crypto from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import pRetry, { AbortError } from 'p-retry'
import { createLogger } from '@/lib/logger'
import { extractSportingRulesetFromSeason } from '@/lib/sporting-ruleset'
import { MAX_PG_INT32, parseIRacingTrackId } from '@/lib/track-id-backfill'

export { parseIRacingTrackId }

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
  iracingTrackId?: number | null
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
  sportingRuleset?: string | null
}

export interface IRacingTrackCatalogEntry {
  track_id: number
  track_name: string
  config_name: string | null
  retired?: boolean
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

export interface IRacingChunkInfo {
  base_download_url?: string | null
  chunk_file_names?: string[] | null
  chunk_size?: number
  num_chunks?: number
  rows?: number
}

export interface FetchIRacingChunksOptions {
  concurrency?: number
  maxChunks?: number
  maxRows?: number
}

export interface SearchSeriesResultsParams {
  /** Optional iRacing series ID filter (at least one of seriesId, teamId, or custId is required). */
  seriesId?: number
  startRangeBegin: Date | string
  startRangeEnd: Date | string
  /** Defaults to true (official sessions only). */
  officialOnly?: boolean
  /** Optional iRacing team ID filter (real iRacing team IDs are negative integers). */
  teamId?: number
  /** Optional iRacing customer ID filter (positive integer). */
  custId?: number
}

export interface IRacingSeriesResultSummary {
  subsessionId: number
  sessionId: number | null
  seriesId: number
  seasonId: number
  seriesName: string
  trackName: string
  trackConfig: string | null
  startTime: string
  endTime: string | null
  eventStrengthOfField: number
  officialSession: boolean
  driverChanges: boolean
  eventType: number | null
  /** 1-based race week number (converted from iRacing's 0-based race_week_num). */
  raceWeekNum: number | null
  numDrivers: number | null
  eventLapsComplete: number | null
}

export interface IRacingResultDriver {
  custId: number
  displayName: string
  lapsComplete: number
  incidents: number
}

export interface IRacingTeamResultEntry {
  /** Signed integer iRacing team ID (real iRacing team IDs are negative, e.g. -330963; solo entries use positive custId). */
  iracingTeamId: number
  teamName: string
  carClassId: number
  carClassName: string
  carClassShortName: string | null
  carId: number | null
  carName: string | null
  /** 1-based overall finish position (normalized from iRacing's 0-based finish_position). */
  finishPosition: number
  /** 1-based class finish position (normalized from iRacing's 0-based finish_position_in_class). */
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  lapsComplete: number
  incidents: number
  reasonOut: string | null
  reasonOutId: number | null
  isDisqualified: boolean
  isFinished: boolean
  /** All registered drivers from iRacing driver_results, including 0-lap drivers. */
  driverResults: IRacingResultDriver[]
}

export interface IRacingSubsessionResult {
  subsessionId: number
  sessionId: number | null
  seriesId: number | null
  seasonId: number | null
  seriesName: string
  sessionName: string | null
  seasonName: string | null
  trackName: string
  trackConfig: string | null
  startTime: string
  endTime: string | null
  officialSession: boolean
  isTeamEvent: boolean
  eventStrengthOfField: number
  eventLapsComplete: number
  /** Derived race-only duration in minutes when available from lap stats or session_minutes. */
  raceDurationMins: number | null
  carsOverall: number
  /** Total number of splits in this timeslot (from iRacing `associated_subsession_ids.length`). */
  splitCount: number | null
  /** Class field size keyed by iRacing car_class_id. */
  carsByClass: Record<number, number>
  teamEntries: IRacingTeamResultEntry[]
  /** Solo race entries parsed when cust_id is present and driver_results is absent. */
  soloEntries?: IRacingTeamResultEntry[]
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
    iracingTrackId: 219,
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
    sportingRuleset: 'IMSA',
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
export const IRACING_CHUNK_CONCURRENCY = 4
export const IRACING_MAX_CHUNKS = 50
export const IRACING_MAX_CHUNK_ROWS = 50_000
export const IRACING_RETRY_OPTIONS = {
  retries: 3,
  minTimeout: 500,
  factor: 2,
  maxTimeout: 4_000,
  randomize: true,
} as const
export const IRACING_RETRY_MAX_RETRY_AFTER_MS = 5_000

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504])
const RETRY_AFTER_HTTP_STATUSES = new Set([429, 503])
const NETWORK_TYPE_ERROR_MESSAGES = new Set([
  'fetch failed',
  'terminated',
  'network error',
  'Failed to fetch',
  'Network request failed',
  'NetworkError when attempting to fetch resource.',
  'The Internet connection appears to be offline.',
  'Network connection lost',
])

const IRACING_RACE_EVENT_TYPE = 5
const IRACING_RACE_SIMSESSION_TYPE = 6
const IRACING_LAP_TIME_UNITS_PER_MINUTE = 600_000 // 10,000 units/sec * 60 sec/min
const SAFE_CHUNK_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+$/
const MAX_ALLOWED_CHUNK_CONCURRENCY = 10

const AWS_S3_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/

export class IRacingApiError extends Error {
  readonly status: number
  readonly statusText: string

  constructor(message: string, status: number, statusText: string) {
    super(message)
    this.name = 'IRacingApiError'
    this.status = status
    this.statusText = statusText
  }
}

/**
 * Parses an HTTP `Retry-After` header (delay-seconds or HTTP-date) into
 * milliseconds, capped at `maxMs`. Returns `null` when absent, malformed, or
 * in the past.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  maxMs: number = IRACING_RETRY_MAX_RETRY_AFTER_MS,
  nowMs: number = Date.now()
): number | null {
  if (typeof headerValue !== 'string') return null
  const trimmed = headerValue.trim()
  if (trimmed.length === 0) return null

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed)
    if (!Number.isFinite(seconds) || seconds < 0) return null
    return Math.min(Math.round(seconds * 1000), maxMs)
  }

  // Require letters so numeric strings like "-5" or "+9999" aren't parsed as years by Date.parse
  if (!/[a-zA-Z]/.test(trimmed)) return null

  const parsedDateMs = Date.parse(trimmed)
  if (Number.isNaN(parsedDateMs)) return null

  const deltaMs = parsedDateMs - nowMs
  if (deltaMs <= 0) return null
  return Math.min(Math.round(deltaMs), maxMs)
}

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

function hasDisallowedChunkChars(value: string): boolean {
  if (/\s/.test(value)) return true
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) return true
    const ch = value[i]
    if (ch === '#' || ch === '\\') return true
  }
  return false
}

/**
 * Validates a chunk download URL constructed from `chunk_info.base_download_url`
 * and an individual chunk filename (which may carry an AWS S3 presigned query
 * string such as `?X-Amz-Algorithm=...&X-Amz-Signature=...`). Prevents path
 * traversal, scheme overrides, authority injection, fragment injection, and
 * host/path escapes while enforcing `validateIRacingDataLink` on both the base
 * URL and the resolved chunk URL.
 */
export function validateIRacingChunkUrl(baseDownloadUrl: string, chunkFileName: string): URL {
  if (typeof baseDownloadUrl !== 'string' || baseDownloadUrl.trim().length === 0) {
    throw new Error('Invalid iRacing chunk base_download_url')
  }

  const parsedBase = validateIRacingDataLink(baseDownloadUrl)
  if (parsedBase.search || parsedBase.hash) {
    throw new Error('Disallowed query or fragment in iRacing chunk base_download_url')
  }

  if (
    typeof chunkFileName !== 'string' ||
    chunkFileName.length === 0 ||
    hasDisallowedChunkChars(chunkFileName)
  ) {
    throw new Error('Disallowed iRacing chunk filename')
  }

  const queryIndex = chunkFileName.indexOf('?')
  const filePart = queryIndex === -1 ? chunkFileName : chunkFileName.slice(0, queryIndex)
  const queryPart = queryIndex === -1 ? '' : chunkFileName.slice(queryIndex + 1)

  if (
    filePart.length === 0 ||
    filePart === '.' ||
    filePart === '..' ||
    filePart.includes('..') ||
    !SAFE_CHUNK_FILENAME_PATTERN.test(filePart)
  ) {
    throw new Error('Disallowed iRacing chunk filename')
  }

  if (queryIndex !== -1 && (queryPart.length === 0 || queryPart.includes('?'))) {
    throw new Error('Disallowed iRacing chunk filename')
  }

  const baseHref = parsedBase.toString()
  const normalizedBaseHref = baseHref.endsWith('/') ? baseHref : `${baseHref}/`
  const expectedPrefix = parsedBase.pathname.endsWith('/')
    ? parsedBase.pathname
    : `${parsedBase.pathname}/`

  const candidateUrl = queryPart
    ? `${normalizedBaseHref}${filePart}?${queryPart}`
    : `${normalizedBaseHref}${filePart}`
  const resolved = validateIRacingDataLink(candidateUrl)
  const expectedSearch = queryPart ? `?${queryPart}` : ''

  if (
    resolved.origin !== parsedBase.origin ||
    !resolved.pathname.startsWith(expectedPrefix) ||
    resolved.pathname !== `${expectedPrefix}${filePart}` ||
    resolved.search !== expectedSearch ||
    resolved.hash !== ''
  ) {
    throw new Error('Disallowed iRacing chunk URL outside base download path')
  }

  return resolved
}

function hasIRacingCredentials(): boolean {
  return Boolean(
    process.env.IRACING_CLIENT_ID &&
    process.env.IRACING_CLIENT_SECRET &&
    process.env.IRACING_USERNAME &&
    process.env.IRACING_PASSWORD
  )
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

function isRedirectFetchError(error: Error): boolean {
  const cause = (error as Error & { cause?: unknown }).cause
  if (cause instanceof Error && /redirect/i.test(cause.message)) {
    return true
  }
  return /redirect/i.test(error.message)
}

function isRetryableFetchError(error: unknown, externalSignal?: AbortSignal): boolean {
  if (externalSignal?.aborted) return false
  if (error instanceof AbortError) return false
  if (error instanceof IRacingApiError) {
    return RETRYABLE_HTTP_STATUSES.has(error.status)
  }
  if (error instanceof TypeError) {
    if (isRedirectFetchError(error)) return false
    return (
      NETWORK_TYPE_ERROR_MESSAGES.has(error.message) ||
      error.message.startsWith('Failed to fetch (')
    )
  }
  if (error instanceof Error) {
    return error.name === 'TimeoutError' || error.name === 'AbortError'
  }
  return false
}

function getIRacingRetryConfig() {
  if (process.env.NODE_ENV === 'test') {
    return {
      retries: IRACING_RETRY_OPTIONS.retries,
      minTimeout: 0,
      factor: 1,
      maxTimeout: 0,
      randomize: false,
    }
  }
  return IRACING_RETRY_OPTIONS
}

function sleepWithSignal(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve()
  signal?.throwIfAborted()

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

interface FetchIRacingJsonOptions {
  /** Secret-free target label for retry warning logs (never tokens or presigned queries). */
  logTarget: string
  /** Optional request headers (omitted for S3 link/chunk fetches so no auth header is sent). */
  headers?: HeadersInit
  /** Prefix used in `IRacingApiError` messages on non-OK HTTP responses. */
  errorPrefix: string
  /** When true, HTTP 404 returns `null` without retrying or throwing. */
  allowNotFound?: boolean
  /** Optional external cancellation signal (e.g. sibling chunk abort). */
  signal?: AbortSignal
}

async function fetchIRacingJsonWithRetry(
  resolveUrl: () => string,
  options: FetchIRacingJsonOptions
) {
  const retryConfig = getIRacingRetryConfig()
  let pendingRetryAfterMs: number | null = null

  return pRetry(
    async () => {
      pendingRetryAfterMs = null
      try {
        const url = resolveUrl()
        const timeoutSignal = AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS)
        const requestSignal = options.signal
          ? AbortSignal.any([options.signal, timeoutSignal])
          : timeoutSignal

        const init: RequestInit = {
          redirect: 'error',
          signal: requestSignal,
        }
        if (options.headers !== undefined) {
          init.headers = options.headers
        }

        const response = await fetch(url, init)

        if (options.allowNotFound && response.status === 404) {
          void response.body?.cancel().catch(() => {})
          return null
        }

        if (!response.ok) {
          if (RETRY_AFTER_HTTP_STATUSES.has(response.status)) {
            pendingRetryAfterMs = parseRetryAfterMs(response.headers?.get('Retry-After'))
          }
          void response.body?.cancel().catch(() => {})
          throw new IRacingApiError(
            `${options.errorPrefix}: ${response.status} ${response.statusText}`,
            response.status,
            response.statusText
          )
        }

        return await response.json()
      } catch (error) {
        if (options.signal?.aborted) {
          throw error
        }
        if (isRetryableFetchError(error, options.signal)) {
          throw error
        }
        if (error instanceof AbortError) {
          throw error
        }
        throw new AbortError(error instanceof Error ? error : new Error(String(error)))
      }
    },
    {
      ...retryConfig,
      signal: options.signal,
      onFailedAttempt: async ({ error, attemptNumber, retriesLeft, retryDelay }) => {
        const retryAfterMs = pendingRetryAfterMs
        pendingRetryAfterMs = null

        if (retriesLeft <= 0) {
          return
        }

        const extraDelayMs = retryAfterMs !== null ? Math.max(0, retryAfterMs - retryDelay) : 0
        const totalDelayMs = retryDelay + extraDelayMs

        logger.warn(
          {
            target: options.logTarget,
            attempt: attemptNumber,
            retriesLeft,
            delayMs: totalDelayMs,
            ...(error instanceof IRacingApiError
              ? { status: error.status }
              : { errorName: error.name }),
            ...(retryAfterMs !== null ? { retryAfterMs } : {}),
          },
          'Transient iRacing API error; retrying'
        )

        if (extraDelayMs > 0) {
          await sleepWithSignal(extraDelayMs, options.signal)
        }
      },
    }
  )
}

async function fetchFromIRacing(
  endpoint: string,
  token: string,
  options?: { allowNotFound?: boolean }
) {
  const endpointPath = endpoint.split('?')[0]
  const data = await fetchIRacingJsonWithRetry(() => `https://members-ng.iracing.com${endpoint}`, {
    logTarget: endpointPath,
    headers: { Authorization: `Bearer ${token}` },
    errorPrefix: 'iRacing API Request Failed',
    allowNotFound: options?.allowNotFound,
  })

  if (data && typeof data === 'object' && 'link' in data && data.link) {
    const rawLink = String(data.link)
    const initialValidated = validateIRacingDataLink(rawLink)
    return fetchIRacingJsonWithRetry(() => validateIRacingDataLink(rawLink).toString(), {
      logTarget: `${initialValidated.origin}${initialValidated.pathname}`,
      errorPrefix: 'iRacing Link Request Failed',
    })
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

export interface IRacingRawRaceTimeDescriptor {
  session_minutes?: number | null
  session_times?: string[] | null
}

export interface IRacingRawScheduleWeek {
  race_week_num?: number | null
  start_date: string
  week_end_time?: string | null
  race_time_limit?: number | null
  practice_length?: number | null
  qualify_length?: number | null
  warmup_length?: number | null
  track?: {
    track_id?: number | null
    track_name?: string | null
    config_name?: string | null
    track_config_name?: string | null
  } | null
  weather?: {
    temp_value?: number
    temp_units?: number
    rel_humidity?: number
    skies?: number
    weather_summary?: {
      precip_chance?: number
    } | null
  } | null
  race_time_descriptors?: IRacingRawRaceTimeDescriptor[] | null
}

export interface IRacingRawSeason {
  series_id?: number | null
  season_id?: number | null
  season_name?: string | null
  driver_changes?: boolean | null
  max_team_drivers?: number | null
  car_class_ids?: number[] | null
  license_group?: number
  schedule_description?: string | null
  car_ruleset?: string | null
  schedules?: IRacingRawScheduleWeek[] | null
}

/**
 * Transforms raw iRacing season data into IRacingEvent objects for all team-enabled
 * seasons (`driver_changes` or `max_team_drivers > 1`).
 *
 * `now` is injectable for testing; defaults to the current time.
 */
export function transformSeasonsToEvents(
  seasons: readonly IRacingRawSeason[],
  now: Date = new Date()
): IRacingEvent[] {
  const thirtyDaysFromNow = new Date(now)
  thirtyDaysFromNow.setDate(now.getDate() + 30)

  const events: IRacingEvent[] = []

  for (const season of seasons) {
    const isTeam = Boolean(season.driver_changes) || (season.max_team_drivers ?? 1) > 1
    if (!isTeam) continue
    if (!season.schedules) continue

    const name = season.season_name || ''
    const sportingRuleset = extractSportingRulesetFromSeason(season)

    for (const week of season.schedules) {
      const weekEnd = new Date(week.week_end_time || week.start_date)
      const weekStart = new Date(week.start_date)

      if (weekEnd > now && weekStart <= thirtyDaysFromNow) {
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
  if (!seasons || !Array.isArray(seasons)) return []
  if (process.env.NODE_ENV === 'development' && process.env.IRACING_DEBUG_SEASONS === 'true') {
    const dump = JSON.stringify(seasons, null, 2)
    const outPath = path.join(process.cwd(), 'iracing-seasons.json')
    await writeFile(outPath, dump, 'utf-8')
    logger.info('iRacing seasons raw written to: %s', outPath)
  }

  return transformSeasonsToEvents(seasons)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

function asNonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function asPositiveSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function asNonZeroSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value !== 0 ? value : null
}

function getPositiveFiniteNumber(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return candidate
    }
  }
  return null
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function asValidIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString()
}

function parseDateParam(value: Date | string, paramName: string): Date {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ${paramName}: must be a valid Date or ISO timestamp string`)
  }
  return parsed
}

function toIRacingIsoUtc(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number, signal: AbortSignal) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []

  const results = new Array<R>(items.length)
  const controller = new AbortController()
  let nextIndex = 0
  let firstError: unknown = null
  let hasFailed = false

  const workerCount = Math.min(concurrency, items.length)

  async function runWorker(): Promise<void> {
    while (!hasFailed) {
      const currentIndex = nextIndex
      nextIndex += 1
      if (currentIndex >= items.length) return

      try {
        results[currentIndex] = await worker(items[currentIndex], currentIndex, controller.signal)
      } catch (error) {
        if (!hasFailed) {
          hasFailed = true
          firstError = error
          controller.abort()
        }
        return
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

  if (hasFailed) {
    throw firstError
  }

  return results
}

/**
 * Fetches and merges JSON chunk arrays from an iRacing `chunk_info` manifest.
 *
 * Security & resource bounds:
 * - Validates `base_download_url` and every resolved chunk URL through
 *   `validateIRacingChunkUrl` + `validateIRacingDataLink` before starting any fetches.
 * - Never sends iRacing OAuth bearer tokens to S3 chunk URLs.
 * - Blocks redirects (`redirect: 'error'`) and enforces `IRACING_FETCH_TIMEOUT_MS`.
 * - Bounds concurrent downloads (`IRACING_CHUNK_CONCURRENCY`) and total chunk count
 *   (`IRACING_MAX_CHUNKS`) to prevent abuse and unbounded memory usage.
 */
export async function fetchIRacingChunks<T = unknown>(
  chunkInfo: IRacingChunkInfo | null | undefined,
  options?: FetchIRacingChunksOptions
): Promise<T[]> {
  const concurrency = options?.concurrency ?? IRACING_CHUNK_CONCURRENCY
  const maxChunks = options?.maxChunks ?? IRACING_MAX_CHUNKS
  const maxRows = options?.maxRows ?? IRACING_MAX_CHUNK_ROWS

  if (
    !Number.isSafeInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > MAX_ALLOWED_CHUNK_CONCURRENCY
  ) {
    throw new Error(
      `Invalid chunk concurrency: must be an integer between 1 and ${MAX_ALLOWED_CHUNK_CONCURRENCY}`
    )
  }

  if (!Number.isSafeInteger(maxChunks) || maxChunks < 1) {
    throw new Error('Invalid maxChunks: must be a positive integer')
  }

  if (!Number.isSafeInteger(maxRows) || maxRows < 1) {
    throw new Error('Invalid maxRows: must be a positive integer')
  }

  if (!chunkInfo) {
    return []
  }

  const rawFileNames = chunkInfo.chunk_file_names
  if (rawFileNames != null && !Array.isArray(rawFileNames)) {
    throw new Error('Invalid iRacing chunk_info: chunk_file_names must be an array')
  }

  const chunkFileNames = rawFileNames ?? []

  if (chunkInfo.num_chunks != null) {
    if (!Number.isSafeInteger(chunkInfo.num_chunks) || chunkInfo.num_chunks < 0) {
      throw new Error('Invalid iRacing chunk_info: num_chunks must be a non-negative integer')
    }
    if (chunkInfo.num_chunks > maxChunks) {
      throw new Error(
        `iRacing chunk count (${chunkInfo.num_chunks}) exceeds maximum allowed (${maxChunks})`
      )
    }
    if (chunkInfo.num_chunks !== chunkFileNames.length) {
      throw new Error(
        `Inconsistent iRacing chunk manifest: num_chunks (${chunkInfo.num_chunks}) does not match chunk_file_names length (${chunkFileNames.length})`
      )
    }
  }

  if (chunkFileNames.length > maxChunks) {
    throw new Error(
      `iRacing chunk count (${chunkFileNames.length}) exceeds maximum allowed (${maxChunks})`
    )
  }

  if (typeof chunkInfo.rows === 'number' && chunkInfo.rows > maxRows) {
    throw new Error(
      `iRacing chunk row count (${chunkInfo.rows}) exceeds maximum allowed (${maxRows})`
    )
  }

  if (chunkFileNames.length === 0) {
    if (typeof chunkInfo.rows === 'number' && chunkInfo.rows > 0) {
      throw new Error('Inconsistent iRacing chunk manifest: rows > 0 with no chunk files')
    }
    return []
  }

  const baseDownloadUrl = chunkInfo.base_download_url
  if (typeof baseDownloadUrl !== 'string' || baseDownloadUrl.trim().length === 0) {
    throw new Error('Missing base_download_url in iRacing chunk_info')
  }

  // Validate every chunk URL up front so malformed/malicious manifests never trigger partial fetches.
  const chunkUrls = chunkFileNames.map((fileName) =>
    validateIRacingChunkUrl(baseDownloadUrl, fileName)
  )

  let totalRows = 0
  const chunkArrays = await mapWithConcurrency(
    chunkUrls,
    concurrency,
    async (chunkUrl, index, abortSignal) => {
      const rawChunkUrl = chunkUrl.toString()
      const payload: unknown = await fetchIRacingJsonWithRetry(
        () => validateIRacingDataLink(rawChunkUrl).toString(),
        {
          logTarget: `chunk ${index + 1}/${chunkUrls.length} (${chunkUrl.origin}${chunkUrl.pathname})`,
          errorPrefix: `iRacing Chunk Request Failed (chunk ${index + 1}/${chunkUrls.length})`,
          signal: abortSignal,
        }
      )

      if (!Array.isArray(payload)) {
        throw new Error(
          `Invalid iRacing chunk payload (chunk ${index + 1}/${chunkUrls.length}): expected array`
        )
      }

      totalRows += payload.length
      if (totalRows > maxRows) {
        throw new Error(
          `iRacing chunk row count (${totalRows}) exceeds maximum allowed (${maxRows})`
        )
      }

      return payload as T[]
    }
  )

  const merged: T[] = []
  for (const chunk of chunkArrays) {
    for (const row of chunk) {
      merged.push(row)
    }
  }
  return merged
}

export const IRACING_SEARCH_SERIES_MAX_RANGE_DAYS = 89

function getMockSeriesResults(
  params: SearchSeriesResultsParams,
  begin: Date
): IRacingSeriesResultSummary[] {
  const seedNum = params.seriesId ?? Math.abs(params.teamId ?? params.custId ?? 444)
  const resolvedSeriesId = params.seriesId ?? 444
  const subsessionId = 90_000_000 + (seedNum % 10_000)
  return [
    {
      subsessionId,
      sessionId: subsessionId + 1_000_000,
      seriesId: resolvedSeriesId,
      seasonId: 5_000 + (resolvedSeriesId % 1_000),
      seriesName: 'iRacing Bathurst 12 Hour (Mock)',
      trackName: 'Mount Panorama Circuit',
      trackConfig: '2.195 km Grand Prix',
      startTime: begin.toISOString(),
      endTime: new Date(begin.getTime() + 720 * 60_000).toISOString(),
      eventStrengthOfField: 2450,
      officialSession: params.officialOnly ?? true,
      driverChanges: true,
      eventType: IRACING_RACE_EVENT_TYPE,
      raceWeekNum: 1,
      numDrivers: 42,
      eventLapsComplete: 312,
    },
  ]
}

function getMockSubsessionResult(subsessionId: number): IRacingSubsessionResult {
  return {
    subsessionId,
    sessionId: subsessionId + 1_000_000,
    seriesId: 444,
    seasonId: 5100,
    seriesName: 'iRacing Bathurst 12 Hour (Mock)',
    sessionName: null,
    seasonName: 'iRacing Bathurst 12 Hour (Mock)',
    trackName: 'Mount Panorama Circuit',
    trackConfig: '2.195 km Grand Prix',
    startTime: '2026-02-07T12:00:00.000Z',
    endTime: '2026-02-08T00:00:00.000Z',
    officialSession: true,
    isTeamEvent: true,
    eventStrengthOfField: 2450,
    eventLapsComplete: 312,
    raceDurationMins: 720,
    carsOverall: 42,
    splitCount: 12,
    carsByClass: {
      2708: 22,
      4029: 20,
    },
    teamEntries: [
      {
        iracingTeamId: -330963,
        teamName: 'Mock Racing Blue',
        carClassId: 2708,
        carClassName: 'GT3 Class',
        carClassShortName: 'GT3',
        carId: 169,
        carName: 'Porsche 911 GT3 R (992)',
        finishPosition: 6,
        finishPositionInClass: 2,
        carsInClass: 22,
        carsOverall: 42,
        lapsComplete: 311,
        incidents: 18,
        reasonOut: 'Running',
        reasonOutId: 0,
        isDisqualified: false,
        isFinished: true,
        driverResults: [
          { custId: 123456, displayName: 'Mock Driver 1', lapsComplete: 160, incidents: 8 },
          { custId: 123457, displayName: 'Mock Driver 2', lapsComplete: 151, incidents: 10 },
          { custId: 123458, displayName: 'Mock Driver 3', lapsComplete: 0, incidents: 0 },
        ],
      },
      {
        iracingTeamId: -330964,
        teamName: 'Mock Racing Red',
        carClassId: 4029,
        carClassName: 'GTP Class',
        carClassShortName: 'GTP',
        carId: 159,
        carName: 'BMW M Hybrid V8',
        finishPosition: 7,
        finishPositionInClass: 7,
        carsInClass: 20,
        carsOverall: 42,
        lapsComplete: 310,
        incidents: 42,
        reasonOut: 'Running',
        reasonOutId: 0,
        isDisqualified: false,
        isFinished: true,
        driverResults: [
          { custId: 123459, displayName: 'Mock Driver 4', lapsComplete: 155, incidents: 20 },
          { custId: 123460, displayName: 'Mock Driver 5', lapsComplete: 155, incidents: 22 },
        ],
      },
    ],
    soloEntries: [],
  }
}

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

    const envelope =
      isRecord(response) && isRecord(response.data)
        ? response.data
        : isRecord(response)
          ? response
          : null

    if (!envelope) {
      throw new Error('Invalid iRacing series results search response')
    }

    if (envelope.success === false) {
      throw new Error('iRacing series results search returned unsuccessful response')
    }

    const chunkInfo = isRecord(envelope.chunk_info)
      ? (envelope.chunk_info as IRacingChunkInfo)
      : null
    const rawRows = await fetchIRacingChunks<unknown>(chunkInfo)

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

export interface FetchSeasonsSportingRulesetsOptions {
  seasonYear?: number
  seasonQuarter?: number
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
