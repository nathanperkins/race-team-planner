import NextAuth, { type Session } from 'next-auth'
import type { NextRequest } from 'next/server'
import { authConfig } from '@/lib/auth.config'
import { getOnboardingStatus, ONBOARDING_PATHS } from '@/lib/onboarding'
import { createLogger } from '@/lib/logger'

const logger = createLogger('proxy')

// Explicit root-level static assets served from public/ (avoid broad pathname.includes('.'))
const PUBLIC_STATIC_PATHS = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/logo.png',
  '/file.svg',
  '/globe.svg',
  '/next.svg',
  '/vercel.svg',
  '/window.svg',
])

// Use the base auth for middleware
const { auth } = NextAuth(authConfig)

export const handleProxy = (req: NextRequest & { auth: Session | null }) => {
  const { nextUrl } = req
  const isLoggedIn = !!req.auth
  const session = req.auth

  const isApiRoute = nextUrl.pathname.startsWith('/api')
  const isPublicRoute =
    nextUrl.pathname === '/' ||
    nextUrl.pathname === '/login' ||
    nextUrl.pathname === '/not-found' ||
    PUBLIC_STATIC_PATHS.has(nextUrl.pathname)

  // Early return for public/api routes
  if (isPublicRoute || isApiRoute) {
    return
  }

  // Enforce authentication for all non-public routes (Auth.js skips its default
  // redirect whenever a custom middleware wrapper is passed to auth(handler)).
  if (!isLoggedIn || !session) {
    const loginUrl = new URL('/login', nextUrl)
    const callbackPath = `${nextUrl.pathname}${nextUrl.search || ''}`
    if (callbackPath && callbackPath !== '/') {
      loginUrl.searchParams.set('callbackUrl', callbackPath)
    }
    return Response.redirect(loginUrl)
  }

  // Session Sanity Check: If the session exists but has NO ID, force a fresh login.
  if (!session.user?.id) {
    logger.info(`Critical: Session missing ID. Redirecting to /login`)
    const loginUrl = new URL('/login', nextUrl)
    loginUrl.searchParams.set('reason', 'stale_session')
    return Response.redirect(loginUrl)
  }

  // Onboarding Tunnel
  const status = getOnboardingStatus(session)
  const targetPath = ONBOARDING_PATHS[status]

  logger.debug(`Path: ${nextUrl.pathname}, Status: ${status}, Target: ${targetPath}`)

  if (targetPath && nextUrl.pathname !== targetPath) {
    logger.info(`Onboarding tunnel: State ${status}. Forcing redirect to ${targetPath}`)
    return Response.redirect(new URL(targetPath, nextUrl))
  }
}

export const proxy = auth(handleProxy)

export const config = {
  // Protect all routes except assets, api, and specific public files
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|robots.txt|logo.png|file.svg|globe.svg|next.svg|vercel.svg|window.svg).*)',
  ],
}
