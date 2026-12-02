import type { Session } from 'next-auth'
import { auth } from '@/lib/auth'
import { UserRole } from '@/lib/generated/prisma/enums'
import prisma from '@/lib/prisma'

export type AdminGuardResult =
  | { authorized: true; session: Session; userId: string }
  | { authorized: false; status: 401 | 403; error: 'Unauthorized' | 'Forbidden' }

/**
 * Verifies that an already-loaded session belongs to a user who currently holds
 * the ADMIN role in PostgreSQL. Short-circuits without a DB query when the
 * session is absent or non-admin, while preventing stale JWT cookies from
 * granting admin privileges after role demotion or account deletion.
 */
export async function isVerifiedAdmin(session: Session | null): Promise<boolean> {
  if (!session?.user?.id || session.user.role !== UserRole.ADMIN) {
    return false
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })

  return dbUser?.role === UserRole.ADMIN
}

/**
 * Authenticates the current request and verifies live ADMIN role membership in
 * PostgreSQL. Use this at the entry point of admin-only Server Actions, API
 * Route Handlers, and Server Components.
 */
export async function verifyAdminSession(): Promise<AdminGuardResult> {
  const session = await auth()
  if (!session?.user?.id) {
    return { authorized: false, status: 401, error: 'Unauthorized' }
  }

  if (session.user.role !== UserRole.ADMIN) {
    return { authorized: false, status: 403, error: 'Forbidden' }
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })

  if (dbUser?.role !== UserRole.ADMIN) {
    return { authorized: false, status: 403, error: 'Forbidden' }
  }

  return { authorized: true, session, userId: session.user.id }
}
