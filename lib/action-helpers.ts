import type { Session } from 'next-auth'
import type { z } from 'zod'
import { auth } from '@/lib/auth'
import { verifyAdminSession } from '@/lib/auth-guards'
import { UserFacingError } from '@/lib/errors'
import { createLogger } from '@/lib/logger'

const defaultLogger = createLogger('action-helpers')

/** Standard error shape returned by Server Actions when execution fails. */
export type ActionFailure = { success: false; error: string }

/**
 * Standard discriminated union result for Server Actions.
 *
 * When `T` is `void` (default), the success branch is `{ success: true }`.
 * For any other `T`, the success branch is `{ success: true; data: T }`.
 */
export type ActionResult<T = void> =
  (T extends void ? { success: true } : { success: true; data: T }) | ActionFailure

/** Authenticated request context passed to Server Action handlers. */
export interface AuthActionContext {
  session: Session
  userId: string
}

/** Minimal structured logger contract accepted by action execution helpers. */
export type ActionLogger = {
  error: (obj: Record<string, unknown>, msg: string) => void
}

/** Optional configuration shared by `runAuthedAction` and `runAdminAction`. */
export interface ActionExecutionOptions {
  /** Custom error message returned when authentication or authorization fails. */
  unauthorizedError?: string
  /** Generic message returned for unexpected (non-`UserFacingError`) failures. */
  fallbackError?: string
  /** Structured log message emitted when an unexpected error is caught. */
  errorLogMessage?: string
  /** Optional module logger override; defaults to the `action-helpers` logger. */
  logger?: ActionLogger
}

/** Action execution options paired with a Zod schema used to validate raw input. */
export interface ActionExecutionOptionsWithSchema<TInput> extends ActionExecutionOptions {
  schema: z.ZodType<TInput>
  input: unknown
  /** Fallback message when Zod validation fails without a specific issue message. */
  validationError?: string
}

/** Result returned by {@link requireAuthenticatedSession}. */
export type AuthenticatedSessionResult =
  { authorized: true; session: Session; userId: string } | { authorized: false; error: string }

/**
 * Constructs a successful void action result (`{ success: true }`).
 */
export function actionOk(): { success: true }
/**
 * Constructs a successful action result carrying typed payload data.
 */
export function actionOk<T>(data: T): { success: true; data: T }
export function actionOk<T>(...args: [] | [T]): { success: true } | { success: true; data: T } {
  if (args.length === 0) {
    return { success: true }
  }
  return { success: true, data: args[0] }
}

/**
 * Constructs a failed action result (`{ success: false, error }`).
 */
export function actionErr(error: string): ActionFailure {
  return { success: false, error }
}

/**
 * Loads the current Auth.js session and ensures a non-empty `session.user.id` is present.
 */
export async function requireAuthenticatedSession(
  unauthorizedError = 'Not authenticated'
): Promise<AuthenticatedSessionResult> {
  const session = await auth()
  if (!session?.user?.id) {
    return { authorized: false, error: unauthorizedError }
  }

  return { authorized: true, session, userId: session.user.id }
}

function handleActionError(
  error: unknown,
  ctx: AuthActionContext,
  options: ActionExecutionOptions,
  defaultErrorLogMessage: string
): ActionFailure {
  // UserFacingError represents an expected domain/validation refusal, so return it
  // without emitting an error log (which would create Cloud Error Reporting groups).
  if (error instanceof UserFacingError) {
    return actionErr(error.message)
  }

  const log = options.logger ?? defaultLogger
  log.error({ err: error, userId: ctx.userId }, options.errorLogMessage ?? defaultErrorLogMessage)

  return actionErr(options.fallbackError ?? 'Action failed')
}

async function executeActionHandler<TResult, TInput>(
  ctx: AuthActionContext,
  options: ActionExecutionOptions & {
    schema?: z.ZodType<TInput>
    input?: unknown
    validationError?: string
  },
  handler:
    | ((ctx: AuthActionContext, input: TInput) => Promise<TResult>)
    | ((ctx: AuthActionContext) => Promise<TResult>),
  defaultErrorLogMessage: string
): Promise<TResult | ActionFailure> {
  if (options.schema) {
    try {
      const parsed = options.schema.safeParse(options.input)
      if (!parsed.success) {
        return actionErr(
          parsed.error.issues[0]?.message || options.validationError || 'Invalid input'
        )
      }

      return await handler(ctx, parsed.data)
    } catch (error: unknown) {
      return handleActionError(error, ctx, options, defaultErrorLogMessage)
    }
  }

  try {
    return await (handler as (ctx: AuthActionContext) => Promise<TResult>)(ctx)
  } catch (error: unknown) {
    return handleActionError(error, ctx, options, defaultErrorLogMessage)
  }
}

/**
 * Executes a Server Action body after verifying an authenticated session,
 * optionally validating raw input with a Zod schema, and sanitizing unexpected errors.
 *
 * Inside Next.js `'use server'` modules, expose Server Actions as top-level
 * function declarations rather than wrapper factories so Turbopack/SWC action
 * extraction remains reliable:
 *
 * ```ts
 * export async function myAction(rawInput: unknown) {
 *   return runAuthedAction({ schema, input: rawInput }, async (ctx, input) => {
 *     return actionOk({ id: ctx.userId, value: input.value })
 *   })
 * }
 * ```
 */
export async function runAuthedAction<TResult, TInput>(
  options: ActionExecutionOptionsWithSchema<TInput>,
  handler: (ctx: AuthActionContext, input: TInput) => Promise<TResult>
): Promise<TResult | ActionFailure>
export async function runAuthedAction<TResult>(
  options: ActionExecutionOptions & { schema?: never; input?: never },
  handler: (ctx: AuthActionContext) => Promise<TResult>
): Promise<TResult | ActionFailure>
export async function runAuthedAction<TResult, TInput = undefined>(
  options: ActionExecutionOptions & {
    schema?: z.ZodType<TInput>
    input?: unknown
    validationError?: string
  },
  handler:
    | ((ctx: AuthActionContext, input: TInput) => Promise<TResult>)
    | ((ctx: AuthActionContext) => Promise<TResult>)
): Promise<TResult | ActionFailure> {
  const guard = await requireAuthenticatedSession(options.unauthorizedError)
  if (!guard.authorized) {
    return actionErr(guard.error)
  }

  return executeActionHandler(
    { session: guard.session, userId: guard.userId },
    options,
    handler,
    'Authenticated action failed'
  )
}

/**
 * Executes a Server Action body after performing live PostgreSQL `ADMIN` role
 * verification via {@link verifyAdminSession}, optionally validating raw input
 * with a Zod schema, and sanitizing unexpected errors.
 *
 * Inside Next.js `'use server'` modules, expose Server Actions as top-level
 * function declarations rather than wrapper factories so Turbopack/SWC action
 * extraction remains reliable:
 *
 * ```ts
 * export async function myAdminAction(rawInput: unknown) {
 *   return runAdminAction({ schema, input: rawInput }, async (ctx, input) => {
 *     return actionOk({ adminId: ctx.userId, value: input.value })
 *   })
 * }
 * ```
 */
export async function runAdminAction<TResult, TInput>(
  options: ActionExecutionOptionsWithSchema<TInput>,
  handler: (ctx: AuthActionContext, input: TInput) => Promise<TResult>
): Promise<TResult | ActionFailure>
export async function runAdminAction<TResult>(
  options: ActionExecutionOptions & { schema?: never; input?: never },
  handler: (ctx: AuthActionContext) => Promise<TResult>
): Promise<TResult | ActionFailure>
export async function runAdminAction<TResult, TInput = undefined>(
  options: ActionExecutionOptions & {
    schema?: z.ZodType<TInput>
    input?: unknown
    validationError?: string
  },
  handler:
    | ((ctx: AuthActionContext, input: TInput) => Promise<TResult>)
    | ((ctx: AuthActionContext) => Promise<TResult>)
): Promise<TResult | ActionFailure> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return actionErr(options.unauthorizedError ?? 'Unauthorized: Admin role required')
  }

  return executeActionHandler(
    { session: guard.session, userId: guard.userId },
    options,
    handler,
    'Admin action failed'
  )
}
