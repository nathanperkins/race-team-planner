import { z } from 'zod'
import { getIRacePlanApiKey } from './config'
import { validateIRacePlanUrl } from './iraceplan-utils'
import { createLogger } from './logger'

const logger = createLogger('iraceplan-api')

export const IRACEPLAN_API_BASE_URL = 'https://iraceplan.com/api/v1'
export const IRACEPLAN_API_TIMEOUT_MS = 15_000
export const IRACEPLAN_DEFAULT_PLANNINGS_LIMIT = 100
export const IRACEPLAN_MAX_PLANNINGS_LIMIT = 100
const MAX_SANITIZED_ERROR_LENGTH = 300

export type IRacePlanPlanningsPeriod = 'upcoming' | 'past' | 'all'

export interface FetchIRacePlanPlanningsOptions {
  period?: IRacePlanPlanningsPeriod
  limit?: number
  /**
   * Positive iRacing team ID to filter plannings.
   * Callers reading DB `Team.iracingTeamId` values (which are negative integers)
   * must pass `Math.abs(team.iracingTeamId)`.
   */
  teamId?: number
}

const VALID_PLANNINGS_PERIODS = new Set<IRacePlanPlanningsPeriod>(['upcoming', 'past', 'all'])

const iraceplanSessionSchema = z.object({
  start_at: z.string().min(1),
  end_at: z.string().nullable().optional(),
  name: z.string(),
})

const iraceplanRegistrableSchema = z.object({
  iracing_id: z.number().int(),
  name: z.string(),
})

const iraceplanTrackSchema = z.object({
  iracing_id: z.number().int(),
  name: z.string(),
})

export const iraceplanPlanningListItemSchema = z.object({
  id: z.number().int().positive(),
  type: z.string(),
  session: iraceplanSessionSchema,
  registrable: iraceplanRegistrableSchema.nullable().optional(),
  track: iraceplanTrackSchema.nullable().optional(),
  roster_size: z.number().int().nonnegative().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
})

export const iraceplanPlanningsResponseSchema = z.object({
  plannings: z.array(iraceplanPlanningListItemSchema),
  meta: z
    .object({
      count: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .optional(),
})

const iraceplanRosterMemberSchema = z.object({
  iracing_id: z.number().int(),
  name: z.string(),
})

const iraceplanStrategySchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  race_start_at: z.string().nullable().optional(),
  stints: z.array(z.unknown()).optional(),
})

export const iraceplanPlanningDetailSchema = iraceplanPlanningListItemSchema.extend({
  roster: z.array(iraceplanRosterMemberSchema).optional(),
  strategies: z.array(iraceplanStrategySchema).optional(),
  result: z.unknown().optional(),
})

export const iraceplanPlanningDetailResponseSchema = z.object({
  planning: iraceplanPlanningDetailSchema,
})

export type IRacePlanPlanningListItem = z.infer<typeof iraceplanPlanningListItemSchema>
export type IRacePlanPlanningsResponse = z.infer<typeof iraceplanPlanningsResponseSchema>
export type IRacePlanPlanningDetail = z.infer<typeof iraceplanPlanningDetailSchema>

/** Maximum safe 32-bit signed timer delay (ms) accepted by Node's `setTimeout`. */
export const MAX_RETRY_AFTER_MS = 2_147_483_647

/**
 * Parses an HTTP `Retry-After` header (delay-seconds or HTTP-date) into milliseconds.
 * Returns `undefined` when missing, empty, overflowing, or invalid; clamps past
 * HTTP-dates to `0` and future HTTP-dates to `MAX_RETRY_AFTER_MS`.
 */
export function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs = Date.now()
): number | undefined {
  const trimmed = header?.trim()
  if (!trimmed) {
    return undefined
  }
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10)
    const ms = seconds * 1000
    return Number.isSafeInteger(ms) && ms >= 0 && ms <= MAX_RETRY_AFTER_MS ? ms : undefined
  }
  // Require letters so non-date numeric fragments (e.g. "-10", "10.", ".5", "10 20", "1-2", "1, 2")
  // aren't misinterpreted as year-2001 past dates by V8's Date.parse.
  if (!/[a-zA-Z]/.test(trimmed)) {
    return undefined
  }
  const parsedMs = Date.parse(trimmed)
  if (!Number.isFinite(parsedMs)) {
    return undefined
  }
  return Math.min(Math.max(0, parsedMs - nowMs), MAX_RETRY_AFTER_MS)
}

export class IRacePlanApiError extends Error {
  readonly status?: number
  readonly retryAfterMs?: number
  readonly isRateLimited: boolean

  constructor(
    message: string,
    options?: { status?: number; retryAfterMs?: number; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'IRacePlanApiError'
    this.status = options?.status
    this.retryAfterMs = options?.retryAfterMs
    this.isRateLimited = options?.status === 429
  }
}

/**
 * Sanitizes an iRacePlan error into a safe admin-facing string, ensuring the
 * configured Bearer token (if any) can never leak into logs, SyncLog rows, or UI.
 */
export function sanitizeIRacePlanError(error: unknown, apiKey?: string | null): string {
  let raw: string
  if (error instanceof IRacePlanApiError) {
    raw = error.message
  } else if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      raw = 'iRacePlan API request timed out'
    } else {
      raw = error.message || 'iRacePlan API request failed'
    }
  } else if (typeof error === 'string' && error.trim().length > 0) {
    raw = error.trim()
  } else {
    raw = 'iRacePlan API request failed'
  }

  let sanitized = raw.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
  const trimmedKey = apiKey?.trim()
  if (trimmedKey) {
    sanitized = sanitized.split(trimmedKey).join('[REDACTED]')
  }

  sanitized = sanitized.replace(/[\r\n\t]+/g, ' ').trim()
  if (!sanitized) {
    return 'iRacePlan API request failed'
  }
  if (sanitized.length > MAX_SANITIZED_ERROR_LENGTH) {
    return `${sanitized.slice(0, MAX_SANITIZED_ERROR_LENGTH - 1)}…`
  }
  return sanitized
}

/**
 * Builds and strictly validates the canonical iRacePlan web URL
 * (`https://iraceplan.com/plannings/<id>`) for a positive integer planning ID.
 */
export function buildIRacePlanPlanningUrl(planningId: number): string | null {
  if (!Number.isSafeInteger(planningId) || planningId <= 0) {
    return null
  }
  const candidate = `https://iraceplan.com/plannings/${planningId}`
  const validation = validateIRacePlanUrl(candidate)
  if (!validation.valid || !validation.url) {
    return null
  }
  return validation.url
}

function resolveRequiredApiKey(explicitApiKey?: string): string {
  const key = explicitApiKey !== undefined ? explicitApiKey.trim() : (getIRacePlanApiKey() ?? '')
  if (!key) {
    throw new IRacePlanApiError('iRacePlan API key is not configured')
  }
  return key
}

function buildHttpStatusError(status: number, retryAfterHeader: string | null): IRacePlanApiError {
  if (status === 401 || status === 403) {
    return new IRacePlanApiError(`iRacePlan API authentication failed (HTTP ${status})`, {
      status,
    })
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader)
    const suffix =
      retryAfterMs !== undefined ? ` (retry after ${Math.ceil(retryAfterMs / 1000)}s)` : ''
    return new IRacePlanApiError(`iRacePlan API rate-limited (HTTP 429)${suffix}`, {
      status,
      retryAfterMs,
    })
  }
  return new IRacePlanApiError(`iRacePlan API request failed (HTTP ${status})`, { status })
}

async function requestIRacePlanJson(
  path: string,
  apiKey: string,
  fetchFn: typeof fetch
): Promise<unknown> {
  let response: Response
  try {
    response = await fetchFn(`${IRACEPLAN_API_BASE_URL}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(IRACEPLAN_API_TIMEOUT_MS),
    })
  } catch (error: unknown) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new IRacePlanApiError('iRacePlan API request timed out', { cause: error })
    }
    throw new IRacePlanApiError(sanitizeIRacePlanError(error, apiKey))
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw buildHttpStatusError(response.status, response.headers?.get?.('retry-after') ?? null)
  }

  try {
    return await response.json()
  } catch {
    throw new IRacePlanApiError('iRacePlan API returned invalid JSON', {
      status: response.status,
    })
  }
}

/**
 * Fetches plannings from the iRacePlan Public API v1 headquarter endpoint
 * (`GET /api/v1/headquarter/plannings`).
 *
 * Requires a Headquarter API key (the legacy `GET /api/v1/plannings` endpoint only accepts
 * Personal keys). Responses are capped at 100 items and are not paginated; a warning is logged
 * when `meta.total > meta.count`.
 */
export async function fetchIRacePlanPlannings(
  apiKey?: string,
  fetchFn: typeof fetch = fetch,
  options?: FetchIRacePlanPlanningsOptions
): Promise<IRacePlanPlanningListItem[]> {
  const period = options?.period ?? 'upcoming'
  if (!VALID_PLANNINGS_PERIODS.has(period)) {
    throw new IRacePlanApiError('Invalid iRacePlan plannings period')
  }

  const limit = options?.limit ?? IRACEPLAN_DEFAULT_PLANNINGS_LIMIT
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > IRACEPLAN_MAX_PLANNINGS_LIMIT) {
    throw new IRacePlanApiError('Invalid iRacePlan plannings limit')
  }

  const teamId = options?.teamId
  if (teamId !== undefined && (!Number.isSafeInteger(teamId) || teamId <= 0)) {
    throw new IRacePlanApiError('Invalid iRacePlan team ID')
  }

  const token = resolveRequiredApiKey(apiKey)
  const params = new URLSearchParams()
  params.set('period', period)
  params.set('limit', String(limit))
  if (teamId !== undefined) {
    params.set('team_id', String(teamId))
  }

  const raw = await requestIRacePlanJson(
    `/headquarter/plannings?${params.toString()}`,
    token,
    fetchFn
  )
  const parsed = iraceplanPlanningsResponseSchema.safeParse(raw)
  if (!parsed.success) {
    throw new IRacePlanApiError('iRacePlan API returned an unexpected plannings payload')
  }

  if (parsed.data.meta && parsed.data.meta.total > parsed.data.meta.count) {
    logger.warn(
      {
        period,
        limit,
        count: parsed.data.meta.count,
        total: parsed.data.meta.total,
        ...(teamId !== undefined ? { teamId } : {}),
      },
      'iRacePlan headquarter plannings response was truncated by the API limit'
    )
  }

  return parsed.data.plannings
}

/**
 * Fetches full planning details (including configured strategies) from the
 * iRacePlan Public API v1 (`GET /api/v1/plannings/<id>`).
 *
 * Accepts both Personal and Headquarter API keys.
 */
export async function fetchIRacePlanPlanningDetail(
  planningId: number,
  apiKey?: string,
  fetchFn: typeof fetch = fetch
): Promise<IRacePlanPlanningDetail> {
  if (!Number.isSafeInteger(planningId) || planningId <= 0) {
    throw new IRacePlanApiError('Invalid iRacePlan planning ID')
  }
  const token = resolveRequiredApiKey(apiKey)
  const raw = await requestIRacePlanJson(`/plannings/${planningId}`, token, fetchFn)
  const parsed = iraceplanPlanningDetailResponseSchema.safeParse(raw)
  if (!parsed.success) {
    throw new IRacePlanApiError('iRacePlan API returned an unexpected planning detail payload')
  }
  return parsed.data.planning
}
