import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { Session } from 'next-auth'
import { handleProxy } from './proxy'
import { getOnboardingStatus, OnboardingStatus } from '@/lib/onboarding'
import { getMaintenanceState } from '@/lib/maintenance'
import { INACTIVE_MAINTENANCE_STATE } from '@/lib/maintenance-utils'
import { UserRole } from '@/lib/generated/prisma/enums'
import { makeSession } from '@/lib/test-helpers/auth'

vi.mock('next-auth', () => ({
  default: vi.fn(() => ({
    auth: vi.fn((handler) => handler),
  })),
}))

vi.mock('@/lib/maintenance', () => ({
  getMaintenanceState: vi.fn(),
}))

vi.mock('@/lib/onboarding', () => ({
  getOnboardingStatus: vi.fn(),
  OnboardingStatus: {
    NOT_LOGGED_IN: 'NOT_LOGGED_IN',
    NO_EXPECTATIONS: 'NO_EXPECTATIONS',
    NO_CUSTOMER_ID: 'NO_CUSTOMER_ID',
    COMPLETE: 'COMPLETE',
  },
  ONBOARDING_PATHS: {
    NOT_LOGGED_IN: '/login',
    NO_EXPECTATIONS: '/expectations',
    NO_CUSTOMER_ID: '/profile',
    COMPLETE: null,
  },
}))

type ProxyRequest = NextRequest & { auth: Session | null }
type NextRequestInit = ConstructorParameters<typeof NextRequest>[1]

function makeProxyRequest(
  url: string,
  auth: Session | null = null,
  init?: NextRequestInit
): ProxyRequest {
  return Object.assign(new NextRequest(url, init), { auth })
}

function makeStaleSession(): Session {
  return { user: { name: 'Alice' } } as unknown as Session
}

describe('proxy', () => {
  const mockRedirect = vi.fn(
    (url: string | URL) =>
      new Response(null, { status: 302, headers: { Location: url.toString() } })
  )

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getMaintenanceState).mockResolvedValue(INACTIVE_MAINTENANCE_STATE)
    // Spy on Response.redirect while preserving Response.json for NextResponse.json()
    vi.spyOn(Response, 'redirect').mockImplementation(mockRedirect)
  })

  it('returns nothing for public routes and explicit public static assets', async () => {
    const req = makeProxyRequest('http://localhost/login')
    expect(await handleProxy(req)).toBeUndefined()

    const logoReq = makeProxyRequest('http://localhost/logo.png')
    expect(await handleProxy(logoReq)).toBeUndefined()
  })

  it('redirects /maintenance back to / when maintenance mode is inactive', async () => {
    const req = makeProxyRequest('http://localhost/maintenance')
    await handleProxy(req)
    expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/' }))
  })

  it('redirects unauthenticated users on protected routes to /login with callbackUrl', async () => {
    const req = makeProxyRequest('http://localhost/events?tab=upcoming')
    await handleProxy(req)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    const target = mockRedirect.mock.calls[0][0] as URL
    expect(target.pathname).toBe('/login')
    expect(target.searchParams.get('callbackUrl')).toBe('/events?tab=upcoming')
  })

  it('does not bypass auth or onboarding when a protected pathname contains a dot', async () => {
    const unauthReq = makeProxyRequest('http://localhost/events/foo.bar')
    await handleProxy(unauthReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    expect((mockRedirect.mock.calls[0][0] as URL).pathname).toBe('/login')

    mockRedirect.mockClear()
    const onboardingReq = makeProxyRequest(
      'http://localhost/users/foo.bar/registrations',
      makeSession({ user: { id: '123' } })
    )
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)
    await handleProxy(onboardingReq)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )
  })

  it('returns nothing for API routes when maintenance is inactive', async () => {
    const req = makeProxyRequest('http://localhost/api/something')
    const result = await handleProxy(req)
    expect(result).toBeUndefined()
  })

  it('redirects to /login if session exists but missing user.id', async () => {
    const req = makeProxyRequest('http://localhost/dashboard', makeStaleSession())
    const result = await handleProxy(req)
    expect(result).toBeDefined()
    expect(result?.ok).toBeFalsy()
    expect(mockRedirect).toHaveBeenCalled()
    expect(mockRedirect.mock.calls[0][0].toString()).toContain('/login?reason=stale_session')
  })

  it('redirects if onboarding is incomplete', async () => {
    const req = makeProxyRequest('http://localhost/dashboard', makeSession({ user: { id: '123' } }))
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)

    await handleProxy(req)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )
  })

  it('does not redirect if already at target onboarding path', async () => {
    const req = makeProxyRequest(
      'http://localhost/expectations',
      makeSession({ user: { id: '123' } })
    )
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)

    const result = await handleProxy(req)
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it('returns nothing if onboarding is complete', async () => {
    const req = makeProxyRequest('http://localhost/dashboard', makeSession({ user: { id: '123' } }))
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)

    const result = await handleProxy(req)
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it('protects /hall-of-fame and /trophy-room for unauthenticated and onboarding-incomplete users', async () => {
    for (const path of ['/hall-of-fame', '/trophy-room']) {
      mockRedirect.mockClear()
      const unauthReq = makeProxyRequest(`http://localhost${path}`)
      await handleProxy(unauthReq)
      expect(mockRedirect).toHaveBeenCalledTimes(1)
      const loginTarget = mockRedirect.mock.calls[0][0] as URL
      expect(loginTarget.pathname).toBe('/login')
      expect(loginTarget.searchParams.get('callbackUrl')).toBe(path)

      mockRedirect.mockClear()
      const incompleteReq = makeProxyRequest(
        `http://localhost${path}`,
        makeSession({ user: { id: '123', role: UserRole.USER } })
      )
      vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_CUSTOMER_ID)
      await handleProxy(incompleteReq)
      expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/profile' }))

      mockRedirect.mockClear()
      vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)
      expect(await handleProxy(incompleteReq)).toBeUndefined()
      expect(mockRedirect).not.toHaveBeenCalled()
    }
  })

  it('protects /drivers/<id> across signed-out, stale session, onboarding tunnel, dotted IDs, and complete states', async () => {
    const unauthReq = makeProxyRequest(
      'http://localhost/drivers/user_alice?tab=completed&timeframe=all'
    )
    await handleProxy(unauthReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    const loginTarget = mockRedirect.mock.calls[0][0] as URL
    expect(loginTarget.pathname).toBe('/login')
    expect(loginTarget.searchParams.get('callbackUrl')).toBe(
      '/drivers/user_alice?tab=completed&timeframe=all'
    )

    mockRedirect.mockClear()
    const staleReq = makeProxyRequest('http://localhost/drivers/user_alice', makeStaleSession())
    await handleProxy(staleReq)
    expect((mockRedirect.mock.calls[0][0] as URL).toString()).toContain(
      '/login?reason=stale_session'
    )

    mockRedirect.mockClear()
    const dottedExpectationsReq = makeProxyRequest(
      'http://localhost/drivers/alice.smith',
      makeSession({ user: { id: 'user_alice', role: UserRole.USER } })
    )
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)
    await handleProxy(dottedExpectationsReq)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )

    mockRedirect.mockClear()
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_CUSTOMER_ID)
    await handleProxy(dottedExpectationsReq)
    expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/profile' }))

    mockRedirect.mockClear()
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)
    expect(await handleProxy(dottedExpectationsReq)).toBeUndefined()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('protects / across signed-out, stale session, incomplete onboarding, and complete states', async () => {
    // Signed-out visitor redirects to /login without ?callbackUrl=/
    const unauthReq = makeProxyRequest('http://localhost/')
    await handleProxy(unauthReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    const loginTarget = mockRedirect.mock.calls[0][0] as URL
    expect(loginTarget.pathname).toBe('/login')
    expect(loginTarget.searchParams.get('callbackUrl')).toBeNull()
    expect(loginTarget.search).toBe('')

    // Stale session missing user.id redirects to /login?reason=stale_session
    mockRedirect.mockClear()
    const staleReq = makeProxyRequest('http://localhost/', makeStaleSession())
    await handleProxy(staleReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    expect((mockRedirect.mock.calls[0][0] as URL).toString()).toContain(
      '/login?reason=stale_session'
    )

    // NO_EXPECTATIONS redirects to /expectations
    mockRedirect.mockClear()
    const authedReq = makeProxyRequest(
      'http://localhost/',
      makeSession({ user: { id: 'user-1', role: UserRole.USER } })
    )
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)
    await handleProxy(authedReq)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )

    // NO_CUSTOMER_ID redirects to /profile
    mockRedirect.mockClear()
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_CUSTOMER_ID)
    await handleProxy(authedReq)
    expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/profile' }))

    // COMPLETE allows access to /
    mockRedirect.mockClear()
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)
    expect(await handleProxy(authedReq)).toBeUndefined()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  describe('Maintenance Mode enforcement', () => {
    beforeEach(() => {
      vi.mocked(getMaintenanceState).mockResolvedValue({
        enabled: true,
        activatedByUserId: 'admin-activator',
        activatedByName: 'Nathan',
        activatedAt: '2026-12-06T20:00:00.000Z',
        expectedDurationMinutes: 30,
        message: 'Deploying v1.8.0',
      })
      vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)
    })

    it('allows full access to the activating admin and redirects them away from /maintenance', async () => {
      const activatorSession = makeSession({
        user: { id: 'admin-activator', role: UserRole.ADMIN },
      })

      const eventsReq = makeProxyRequest('http://localhost/events', activatorSession)
      expect(await handleProxy(eventsReq)).toBeUndefined()

      const apiReq = makeProxyRequest('http://localhost/api/drivers', activatorSession)
      expect(await handleProxy(apiReq)).toBeUndefined()

      const maintReq = makeProxyRequest('http://localhost/maintenance', activatorSession)
      await handleProxy(maintReq)
      expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/' }))
    })

    it('blocks other admins, regular users, and unauthenticated visitors on page routes', async () => {
      for (const auth of [
        makeSession({ user: { id: 'other-admin', role: UserRole.ADMIN } }),
        makeSession({ user: { id: 'regular-user', role: UserRole.USER } }),
        null,
      ]) {
        mockRedirect.mockClear()
        const req = makeProxyRequest('http://localhost/events', auth)
        await handleProxy(req)
        expect(mockRedirect).toHaveBeenCalledWith(
          expect.objectContaining({ pathname: '/maintenance' })
        )
      }
    })

    it('returns 503 on non-exempt API routes and in-flight Server Actions for blocked users', async () => {
      const apiReq = makeProxyRequest(
        'http://localhost/api/drivers',
        makeSession({ user: { id: 'other-admin', role: UserRole.ADMIN } }),
        { method: 'GET' }
      )
      const apiRes = (await handleProxy(apiReq)) as Response
      expect(apiRes.status).toBe(503)

      const actionReq = makeProxyRequest(
        'http://localhost/events',
        makeSession({ user: { id: 'regular-user', role: UserRole.USER } }),
        {
          method: 'POST',
          headers: new Headers({ 'next-action': 'action-hash-123' }),
        }
      )
      const actionRes = (await handleProxy(actionReq)) as Response
      expect(actionRes.status).toBe(503)
    })

    it('keeps /login (when logged out), /maintenance, /api/health, /api/auth/*, and /api/cron/* accessible', async () => {
      for (const path of [
        '/login',
        '/maintenance',
        '/api/health',
        '/api/auth/session',
        '/api/cron/sync',
      ]) {
        const req = makeProxyRequest(`http://localhost${path}`, null, { method: 'GET' })
        expect(await handleProxy(req)).toBeUndefined()
      }

      // Logged-in non-activator hitting /login redirects to /maintenance
      const loggedInLoginReq = makeProxyRequest(
        'http://localhost/login',
        makeSession({ user: { id: 'other-admin', role: UserRole.ADMIN } }),
        { method: 'GET' }
      )
      await handleProxy(loggedInLoginReq)
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ pathname: '/maintenance' })
      )
    })
  })
})
