'use server'

import prisma from '@/lib/prisma'
import { actionOk, runAuthedAction, type ActionResult } from '@/lib/action-helpers'
import { createLogger } from '@/lib/logger'

const logger = createLogger('delete-account')

export async function deleteAccount(): Promise<ActionResult> {
  return runAuthedAction(
    {
      unauthorizedError: 'Not authenticated',
      fallbackError: 'Failed to delete account',
      errorLogMessage: 'Delete account error',
      logger,
    },
    async (ctx) => {
      await prisma.user.delete({
        where: { id: ctx.userId },
      })

      return actionOk()
    }
  )
}
