import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { UserFacingError } from '@/lib/errors'

const mockAuth = vi.fn()
const mockVerifyAdminSession = vi.fn()
const mockDefaultLoggerError = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: () => mockVerifyAdminSession(),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockDefaultLoggerError(...args),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}))

import {
  actionErr,
  actionOk,
  requireAuthenticatedSession,
  runAdminAction,
  runAuthedAction,
} from './action-helpers'

describe('actionOk and actionErr', () => {
  it('builds a void success result with no data property', () => {
    const result = actionOk()

    expect(result).toEqual({ success: true })
    expect('data' in result).toBe(false)
  })

  it('builds a success result carrying data', () => {
    expect(actionOk({ id: 'race-1', count: 3 })).toEqual({
      success: true,
      data: { id: 'race-1', count: 3 },
    })
  })

  it('preserves explicit undefined data when passed as an argument', () => {
    const result = actionOk(undefined)

    expect(result).toEqual({ success: true, data: undefined })
    expect('data' in result).toBe(true)
  })

  it('builds a standardized failure result', () => {
    expect(actionErr('Something went wrong')).toEqual({
      success: false,
      error: 'Something went wrong',
    })
  })
})

describe('requireAuthenticatedSession', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects null sessions with default error message', async () => {
    mockAuth.mockResolvedValue(null)

    const result = await requireAuthenticatedSession()

    expect(result).toEqual({ authorized: false, error: 'Not authenticated' })
  })

  it('rejects sessions missing user.id with custom error message', async () => {
    mockAuth.mockResolvedValue({ user: { name: 'Driver' } })

    const result = await requireAuthenticatedSession('Please sign in.')

    expect(result).toEqual({ authorized: false, error: 'Please sign in.' })
  })

  it('returns session and userId when authenticated', async () => {
    const session = { user: { id: 'user-123', name: 'Driver' } }
    mockAuth.mockResolvedValue(session)

    const result = await requireAuthenticatedSession()

    expect(result).toEqual({ authorized: true, session, userId: 'user-123' })
  })
})

describe('runAuthedAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('short-circuits without invoking handler when unauthenticated', async () => {
    mockAuth.mockResolvedValue(null)
    const handler = vi.fn()

    const result = await runAuthedAction({ unauthorizedError: 'Sign in required' }, handler)

    expect(result).toEqual({ success: false, error: 'Sign in required' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('passes parsed schema output to handler when input is valid', async () => {
    const session = { user: { id: 'user-1' } }
    mockAuth.mockResolvedValue(session)
    const schema = z.object({
      name: z.string().trim().min(1, 'Name is required'),
      laps: z.coerce.number().int().positive(),
    })

    const result = await runAuthedAction(
      { schema, input: { name: '  Daytona  ', laps: '24' } },
      async (ctx, input) => {
        expect(ctx).toEqual({ session, userId: 'user-1' })
        return actionOk(input)
      }
    )

    expect(result).toEqual({ success: true, data: { name: 'Daytona', laps: 24 } })
  })

  it('returns the first Zod validation issue without calling handler', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    const handler = vi.fn()
    const schema = z.object({
      name: z.string().trim().min(2, 'Name must be at least 2 characters'),
    })

    const result = await runAuthedAction(
      { schema, input: { name: 'a' }, validationError: 'Bad payload' },
      handler
    )

    expect(result).toEqual({ success: false, error: 'Name must be at least 2 characters' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('surfaces UserFacingError messages safely and logs with provided logger', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    const customLogger = { error: vi.fn() }
    const err = new UserFacingError('You are already registered for this race.')

    const result = await runAuthedAction(
      {
        logger: customLogger,
        errorLogMessage: 'Register error',
        fallbackError: 'Generic fallback',
      },
      async () => {
        throw err
      }
    )

    expect(result).toEqual({ success: false, error: 'You are already registered for this race.' })
    expect(customLogger.error).toHaveBeenCalledWith({ err, userId: 'user-1' }, 'Register error')
    expect(mockDefaultLoggerError).not.toHaveBeenCalled()
  })

  it('logs and masks unexpected Error instances behind fallbackError', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
    const err = new Error('FATAL: password authentication failed')

    const result = await runAuthedAction({ fallbackError: 'Could not save profile.' }, async () => {
      throw err
    })

    expect(result).toEqual({ success: false, error: 'Could not save profile.' })
    expect(mockDefaultLoggerError).toHaveBeenCalledWith(
      { err, userId: 'user-1' },
      'Authenticated action failed'
    )
  })

  it('masks non-Error thrown values behind default fallback error', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-1' } })

    const result = await runAuthedAction({}, async () => {
      throw 'raw string failure'
    })

    expect(result).toEqual({ success: false, error: 'Action failed' })
    expect(mockDefaultLoggerError).toHaveBeenCalledWith(
      { err: 'raw string failure', userId: 'user-1' },
      'Authenticated action failed'
    )
  })
})

describe('runAdminAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fails closed on 401 unauthenticated responses without calling handler', async () => {
    mockVerifyAdminSession.mockResolvedValue({
      authorized: false,
      status: 401,
      error: 'Unauthorized',
    })
    const handler = vi.fn()

    const result = await runAdminAction({}, handler)

    expect(result).toEqual({ success: false, error: 'Unauthorized: Admin role required' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('fails closed on 403 non-admin responses with custom message without calling handler', async () => {
    mockVerifyAdminSession.mockResolvedValue({
      authorized: false,
      status: 403,
      error: 'Forbidden',
    })
    const handler = vi.fn()

    const result = await runAdminAction(
      { unauthorizedError: 'Admin access required to sync.' },
      handler
    )

    expect(result).toEqual({ success: false, error: 'Admin access required to sync.' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('runs handler with verified admin context and validated input', async () => {
    const session = { user: { id: 'admin-1', role: 'ADMIN' } }
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      session,
      userId: 'admin-1',
    })
    const schema = z.object({ eventId: z.string().trim().min(1) })

    const result = await runAdminAction(
      { schema, input: { eventId: ' evt-42 ' } },
      async (ctx, input) => {
        expect(ctx).toEqual({ session, userId: 'admin-1' })
        return actionOk({ eventId: input.eventId, actorId: ctx.userId })
      }
    )

    expect(result).toEqual({
      success: true,
      data: { eventId: 'evt-42', actorId: 'admin-1' },
    })
  })

  it('returns validation failure before running admin handler', async () => {
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      session: { user: { id: 'admin-1', role: 'ADMIN' } },
      userId: 'admin-1',
    })
    const handler = vi.fn()
    const schema = z.object({ eventId: z.string().min(1, 'Event ID is required') })

    const result = await runAdminAction({ schema, input: { eventId: '' } }, handler)

    expect(result).toEqual({ success: false, error: 'Event ID is required' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('surfaces UserFacingError and masks unexpected errors for admins', async () => {
    mockVerifyAdminSession.mockResolvedValue({
      authorized: true,
      session: { user: { id: 'admin-1', role: 'ADMIN' } },
      userId: 'admin-1',
    })

    const userFacingResult = await runAdminAction({}, async () => {
      throw new UserFacingError('Event cannot be pinned.')
    })
    expect(userFacingResult).toEqual({ success: false, error: 'Event cannot be pinned.' })

    const unexpectedErr = new Error('DB connection dropped')
    const maskedResult = await runAdminAction(
      { fallbackError: 'Admin operation failed.' },
      async () => {
        throw unexpectedErr
      }
    )
    expect(maskedResult).toEqual({ success: false, error: 'Admin operation failed.' })
    expect(mockDefaultLoggerError).toHaveBeenLastCalledWith(
      { err: unexpectedErr, userId: 'admin-1' },
      'Admin action failed'
    )
  })
})
