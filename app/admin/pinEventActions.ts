'use server'

import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import {
  executePinEvent,
  executeUnpinEvent,
  type PinEventActionResult,
  type UnpinEventActionResult,
} from '@/lib/services/pinned-events-service'

export type { PinEventActionResult, UnpinEventActionResult }

function revalidatePinPaths(paths: readonly string[]): void {
  for (const path of paths) {
    if (path === '/drivers') {
      revalidatePath(path, 'layout')
    } else {
      revalidatePath(path)
    }
  }
}

export async function pinEventAction(
  eventId: string,
  note?: string | null
): Promise<PinEventActionResult> {
  return executePinEvent(eventId, note, {
    verifyAdmin: verifyAdminSession,
    db: prisma,
    revalidate: revalidatePinPaths,
  })
}

export async function unpinEventAction(eventId: string): Promise<UnpinEventActionResult> {
  return executeUnpinEvent(eventId, {
    verifyAdmin: verifyAdminSession,
    db: prisma,
    revalidate: revalidatePinPaths,
  })
}
