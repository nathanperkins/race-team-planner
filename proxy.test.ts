import { describe, it, expect, vi, beforeEach } from 'vitest'
import { handleProxy } from './proxy'
import { getOnboardingStatus, OnboardingStatus } from '@/lib/onboarding'

vi.mock('next-auth', () => ({
  default: vi.fn(() => ({
    auth: vi.fn((handler) => handler),
  })),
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

describe('proxy', () => {
  const mockRedirect = vi.fn((url: string | URL) => `redirect to ${url}`)

  beforeEach(() => {
    vi.clearAllMocks()
    // Mock global Response.redirect
    vi.stubGlobal('Response', {
      redirect: mockRedirect,
    })
  })

  it('returns nothing for public routes and explicit public static assets', () => {
    const req = {
      nextUrl: new URL('http://localhost/login'),
      auth: null,
    } as any
    expect(handleProxy(req)).toBeUndefined()

    const logoReq = {
      nextUrl: new URL('http://localhost/logo.png'),
      auth: null,
    } as any
    expect(handleProxy(logoReq)).toBeUndefined()
  })

  it('redirects unauthenticated users on protected routes to /login with callbackUrl', () => {
    const req = {
      nextUrl: new URL('http://localhost/events?tab=upcoming'),
      auth: null,
    } as any
    handleProxy(req)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    const target = mockRedirect.mock.calls[0][0] as URL
    expect(target.pathname).toBe('/login')
    expect(target.searchParams.get('callbackUrl')).toBe('/events?tab=upcoming')
  })

  it('does not bypass auth or onboarding when a protected pathname contains a dot', () => {
    const unauthReq = {
      nextUrl: new URL('http://localhost/events/foo.bar'),
      auth: null,
    } as any
    handleProxy(unauthReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    expect((mockRedirect.mock.calls[0][0] as URL).pathname).toBe('/login')

    mockRedirect.mockClear()
    const onboardingReq = {
      nextUrl: new URL('http://localhost/users/foo.bar/registrations'),
      auth: { user: { id: '123' } },
    } as any
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)
    handleProxy(onboardingReq)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )
  })

  it('returns nothing for API routes', () => {
    const req = {
      nextUrl: { pathname: '/api/something' },
      auth: null,
    } as any
    const result = handleProxy(req)
    expect(result).toBeUndefined()
  })

  it('redirects to /login if session exists but missing user.id', () => {
    const req = {
      nextUrl: new URL('http://localhost/dashboard'),
      auth: { user: { name: 'Alice' } }, // Missing id
    } as any
    const result = handleProxy(req)
    expect(result).toBeDefined()
    expect(result?.ok).toBeFalsy()
    expect(mockRedirect).toHaveBeenCalled()
    expect(mockRedirect.mock.calls[0][0].toString()).toContain('/login?reason=stale_session')
  })

  it('redirects if onboarding is incomplete', () => {
    const req = {
      nextUrl: new URL('http://localhost/dashboard'),
      auth: { user: { id: '123' } },
    } as any
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)

    handleProxy(req)
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/expectations' })
    )
  })

  it('does not redirect if already at target onboarding path', () => {
    const req = {
      nextUrl: new URL('http://localhost/expectations'),
      auth: { user: { id: '123' } },
    } as any
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_EXPECTATIONS)

    const result = handleProxy(req)
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it('returns nothing if onboarding is complete', () => {
    const req = {
      nextUrl: new URL('http://localhost/dashboard'),
      auth: { user: { id: '123' } },
    } as any
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)

    const result = handleProxy(req)
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it('protects /trophy-room for unauthenticated and onboarding-incomplete users', () => {
    const unauthReq = {
      nextUrl: new URL('http://localhost/trophy-room'),
      auth: null,
    } as any
    handleProxy(unauthReq)
    expect(mockRedirect).toHaveBeenCalledTimes(1)
    const loginTarget = mockRedirect.mock.calls[0][0] as URL
    expect(loginTarget.pathname).toBe('/login')
    expect(loginTarget.searchParams.get('callbackUrl')).toBe('/trophy-room')

    mockRedirect.mockClear()
    const incompleteReq = {
      nextUrl: new URL('http://localhost/trophy-room'),
      auth: { user: { id: '123' } },
    } as any
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_CUSTOMER_ID)
    handleProxy(incompleteReq)
    expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/profile' }))

    mockRedirect.mockClear()
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.COMPLETE)
    expect(handleProxy(incompleteReq)).toBeUndefined()
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
