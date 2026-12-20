import { revalidatePath } from 'next/cache'
import { actionOk, requireAuthenticatedSession } from '@/lib/action-helpers'
import { CURRENT_EXPECTATIONS_VERSION } from '@/lib/config'
import prisma from '@/lib/prisma'

/**
 * Records that the signed-in user has accepted the current team expectations version.
 * Throws `Error('Unauthorized')` when no authenticated session is present.
 */
export async function agreeToExpectationsImpl() {
  const guard = await requireAuthenticatedSession('Unauthorized')
  if (!guard.authorized) {
    throw new Error(guard.error)
  }

  await prisma.user.update({
    where: { id: guard.userId },
    data: { expectationsVersion: CURRENT_EXPECTATIONS_VERSION },
  })

  revalidatePath('/expectations')
  revalidatePath('/profile')
  revalidatePath('/roster')
  revalidatePath('/events/[id]', 'page')

  return actionOk({ expectationsVersion: CURRENT_EXPECTATIONS_VERSION })
}
