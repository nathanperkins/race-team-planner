import crypto from 'node:crypto'
import pRetry, { AbortError } from 'p-retry'
import { createLogger } from '@/lib/logger'
import {
  iracingLinkWrapperSchema,
  iracingOAuthErrorSchema,
  iracingOAuthTokenResponseSchema,
} from './schemas'
import type { FetchIRacingChunksOptions, IRacingChunkInfo } from './types'

const logger = createLogger('iracing')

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

export const IRACING_RACE_EVENT_TYPE = 5
export const IRACING_RACE_SIMSESSION_TYPE = 6
export const IRACING_LAP_TIME_UNITS_PER_MINUTE = 600_000 // 10,000 units/sec * 60 sec/min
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

export function maskCredential(plain: string, salt: string): string {
  const normalizedSalt = salt.trim().toLowerCase()
  const combined = plain + normalizedSalt
  const hash = crypto.createHash('sha256').update(combined).digest()
  return hash.toString('base64')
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

export function hasIRacingCredentials(): boolean {
  return Boolean(
    process.env.IRACING_CLIENT_ID &&
    process.env.IRACING_CLIENT_SECRET &&
    process.env.IRACING_USERNAME &&
    process.env.IRACING_PASSWORD
  )
}

// Token cache to avoid hitting rate limits
let cachedToken: string | null = null
let tokenExpiry: number = 0
let inFlightTokenPromise: Promise<string | null> | null = null

function sanitizeOAuthErrorText(raw: string): string {
  let cleaned = ''
  for (let i = 0; i < raw.length && cleaned.length < 200; i += 1) {
    const code = raw.charCodeAt(i)
    cleaned += code <= 0x1f || code === 0x7f ? ' ' : raw[i]
  }
  return cleaned.trim()
}

export async function fetchAccessToken(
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
      redirect: 'error',
      signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
    })

    if (!response.ok) {
      const errorText = await response.text()
      logger.error(
        { status: response.status, errorText: sanitizeOAuthErrorText(errorText) },
        'iRacing OAuth failed'
      )

      // Parse rate limit error
      try {
        const rawError: unknown = JSON.parse(errorText)
        const parsedError = iracingOAuthErrorSchema.safeParse(rawError)
        if (
          parsedError.success &&
          parsedError.data.error === 'unauthorized_client' &&
          parsedError.data.error_description?.includes('rate limit')
        ) {
          const retryMatch = parsedError.data.error_description.match(/retry after (\d+) seconds/)
          if (retryMatch) {
            logger.error({ retryAfterSeconds: retryMatch[1] }, 'RATE LIMITED')
          }
        }
      } catch {}

      return null
    }
    const rawData: unknown = await response.json()
    const parsedData = iracingOAuthTokenResponseSchema.safeParse(rawData)

    if (!parsedData.success) {
      logger.error(
        { issuePaths: parsedData.error.issues.map((issue) => issue.path.join('.')) },
        'iRacing OAuth response failed schema validation'
      )
      return null
    }

    const rawExpiresIn = parsedData.data.expires_in
    if (rawExpiresIn === 0) {
      cachedToken = null
      tokenExpiry = 0
      logger.info({ expiresInSeconds: 0 }, 'Token received without caching')
      return parsedData.data.access_token
    }

    const expiresInSeconds = rawExpiresIn ?? 3600

    // Cache the token with expiry (iRacing tokens typically last 1 hour)
    cachedToken = parsedData.data.access_token
    tokenExpiry = Date.now() + expiresInSeconds * 1000
    logger.info({ expiresInSeconds }, 'New token cached')

    return parsedData.data.access_token
  } catch (error) {
    logger.error({ err: error }, 'Exception during token fetch')
    return null
  }
}

export async function getAccessToken(): Promise<string | null> {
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

export function isRedirectFetchError(error: Error): boolean {
  const cause = (error as Error & { cause?: unknown }).cause
  if (cause instanceof Error && /redirect/i.test(cause.message)) {
    return true
  }
  return /redirect/i.test(error.message)
}

export function isRetryableFetchError(error: unknown, externalSignal?: AbortSignal): boolean {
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

export function getIRacingRetryConfig() {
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

export function sleepWithSignal(delayMs: number, signal?: AbortSignal): Promise<void> {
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

export interface FetchIRacingJsonOptions {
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

export async function fetchIRacingJsonWithRetry(
  resolveUrl: () => string,
  options: FetchIRacingJsonOptions
): Promise<unknown> {
  const retryConfig = getIRacingRetryConfig()
  let pendingRetryAfterMs: number | null = null

  return pRetry(
    async (): Promise<unknown> => {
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

        const json: unknown = await response.json()
        return json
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

export async function fetchFromIRacing(
  endpoint: string,
  token: string,
  options?: { allowNotFound?: boolean }
): Promise<unknown> {
  if (!endpoint.startsWith('/data/')) {
    throw new Error('Invalid iRacing API endpoint: must start with /data/')
  }
  const resolvedEndpoint = new URL(endpoint, 'https://members-ng.iracing.com')
  if (
    resolvedEndpoint.origin !== 'https://members-ng.iracing.com' ||
    !resolvedEndpoint.pathname.startsWith('/data/')
  ) {
    throw new Error('Invalid iRacing API endpoint: must start with /data/')
  }

  const endpointPath = resolvedEndpoint.pathname
  const data = await fetchIRacingJsonWithRetry(() => resolvedEndpoint.toString(), {
    logTarget: endpointPath,
    headers: { Authorization: `Bearer ${token}` },
    errorPrefix: 'iRacing API Request Failed',
    allowNotFound: options?.allowNotFound,
  })

  if (isRecord(data) && 'link' in data && data.link !== undefined && data.link !== null) {
    const parsedLink = iracingLinkWrapperSchema.safeParse(data)
    if (!parsedLink.success) {
      throw new Error('Invalid iRacing data link URL')
    }
    const rawLink = parsedLink.data.link
    const initialValidated = validateIRacingDataLink(rawLink)
    return fetchIRacingJsonWithRetry(() => validateIRacingDataLink(rawLink).toString(), {
      logTarget: `${initialValidated.origin}${initialValidated.pathname}`,
      errorPrefix: 'iRacing Link Request Failed',
    })
  }
  return data
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

export function asNonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function asPositiveSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function asNonZeroSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value !== 0 ? value : null
}

export function getPositiveFiniteNumber(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return candidate
    }
  }
  return null
}

export function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function asValidIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString()
}

export function parseDateParam(value: Date | string, paramName: string): Date {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ${paramName}: must be a valid Date or ISO timestamp string`)
  }
  return parsed
}

export function toIRacingIsoUtc(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export async function mapWithConcurrency<T, R>(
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

  if (chunkInfo.rows != null) {
    if (!Number.isSafeInteger(chunkInfo.rows) || chunkInfo.rows < 0) {
      throw new Error('Invalid iRacing chunk_info: rows must be a non-negative integer')
    }
    if (chunkInfo.rows > maxRows) {
      throw new Error(
        `iRacing chunk row count (${chunkInfo.rows}) exceeds maximum allowed (${maxRows})`
      )
    }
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
