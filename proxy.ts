import NextAuth, { type Session } from 'next-auth'
import { NextResponse, type NextRequest } from 'next/server'
import { authConfig, PUBLIC_STATIC_PATHS } from '@/lib/auth.config'
import { getOnboardingStatus, ONBOARDING_PATHS } from '@/lib/onboarding'
import { getMaintenanceState } from '@/lib/maintenance'
import { isMaintenanceBlockingUser } from '@/lib/maintenance-utils'
import { createLogger } from '@/lib/logger'

const logger = createLogger('proxy')

// Use the base auth for middleware
const { auth } = NextAuth(authConfig)

function isMaintenanceExemptApiPath(pathname: string): boolean {
  return (
    pathname === '/api/health' ||
    pathname === '/api/auth' ||
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/cron/')
  )
}

function isServerActionRequest(req: NextRequest): boolean {
  return req.method === 'POST' && Boolean(req.headers?.get?.('next-action'))
}

export const handleProxy = async (req: NextRequest & { auth: Session | null }) => {
  const { nextUrl } = req
  const pathname = nextUrl.pathname
  const isLoggedIn = !!req.auth
  const session = req.auth

  // Static public assets and exempt API routes (health checks, Auth.js, cron) bypass maintenance & onboarding checks
  if (PUBLIC_STATIC_PATHS.has(pathname) || isMaintenanceExemptApiPath(pathname)) {
    return
  }

  const isApiRoute = pathname.startsWith('/api')
  const maintenance = await getMaintenanceState()

  if (maintenance.enabled) {
    const blocked = isMaintenanceBlockingUser(maintenance, session?.user?.id, session?.user?.role)

    if (!blocked) {
      // Activating admin retains full access; redirect away from /maintenance back into the app
      if (pathname === '/maintenance') {
        return Response.redirect(new URL('/', nextUrl))
      }
    } else {
      // Allow logged-out visitors to reach /login (and its sign-in Server Actions) so the
      // activating admin can sign back in after a redeploy or session expiry.
      if (pathname === '/login') {
        if (!isLoggedIn) {
          return
        }
        if (isServerActionRequest(req)) {
          return NextResponse.json(
            { error: 'Application is currently in maintenance mode' },
            { status: 503, headers: { 'Cache-Control': 'no-store' } }
          )
        }
        return Response.redirect(new URL('/maintenance', nextUrl))
      }

      if (isApiRoute || isServerActionRequest(req)) {
        return NextResponse.json(
          { error: 'Application is currently in maintenance mode' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        )
      }

      if (pathname === '/maintenance') {
        return
      }

      return Response.redirect(new URL('/maintenance', nextUrl))
    }
  } else if (pathname === '/maintenance') {
    return Response.redirect(new URL('/', nextUrl))
  }

  const isPublicRoute =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/not-found' ||
    PUBLIC_STATIC_PATHS.has(pathname)

  // Early return for public/api routes
  if (isPublicRoute || isApiRoute) {
    return
  }

  // Enforce authentication for all non-public routes (Auth.js skips its default
  // redirect whenever a custom middleware wrapper is passed to auth(handler)).
  if (!isLoggedIn || !session) {
    const loginUrl = new URL('/login', nextUrl)
    const callbackPath = `${pathname}${nextUrl.search || ''}`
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

  logger.debug(`Path: ${pathname}, Status: ${status}, Target: ${targetPath}`)

  if (targetPath && pathname !== targetPath) {
    logger.info(`Onboarding tunnel: State ${status}. Forcing redirect to ${targetPath}`)
    return Response.redirect(new URL(targetPath, nextUrl))
  }
}

export const proxy = auth(handleProxy)

export const config = {
  // Protect all routes except exempt API routes (health, auth, cron), Next internals, and public static files
  matcher: [
    '/((?!api/health|api/auth|api/cron|_next/static|_next/image|favicon.ico|robots.txt|logo.png|file.svg|globe.svg|next.svg|vercel.svg|window.svg).*)',
  ],
}
