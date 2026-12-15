'use server'

import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { revalidatePath } from 'next/cache'
import { syncUserStats } from '@/lib/services/sync-service'
import { reconcileDriverLinksForUser } from '@/lib/services/results-sync-service'
import { createLogger } from '@/lib/logger'
import { parseValidIRacingCustomerId } from '@/lib/validation'

const logger = createLogger('update-profile')

export async function updateProfile(formData: FormData) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { success: false, error: 'Not authenticated' }
  }

  const rawCustomerId = formData.get('customerId')
  if (rawCustomerId !== null && typeof rawCustomerId !== 'string') {
    return { success: false, error: 'Invalid iRacing Customer ID. Must be a positive integer.' }
  }

  const customerIdStr = rawCustomerId?.trim() || null
  let customerId: number | null = null
  if (customerIdStr !== null) {
    customerId = parseValidIRacingCustomerId(customerIdStr)
    if (customerId === null) {
      return { success: false, error: 'Invalid iRacing Customer ID. Must be a positive integer.' }
    }
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { iracingCustomerId: true },
    })

    const isChangingId = customerId !== (user?.iracingCustomerId ?? null)
    let resolvedIracingName: string | null | undefined = undefined
    let teamsUpdate: { set: Array<{ id: string }> } | undefined = undefined

    if (isChangingId && customerId !== null) {
      // 1. Check uniqueness BEFORE any external fetch or profile/team mutation
      const existingOwner = await prisma.user.findFirst({
        where: {
          iracingCustomerId: customerId,
          id: { not: session.user.id },
        },
        select: { id: true },
      })

      if (existingOwner) {
        return {
          success: false,
          error: 'That iRacing Customer ID is already linked to another account.',
        }
      }

      // 2. Read-only validation against iRacing API before writing to DB
      const { fetchDriverStats } = await import('@/lib/iracing')
      const memberInfo = await fetchDriverStats(customerId)
      if (!memberInfo) {
        return { success: false, error: 'Failed to validate iRacing Customer ID.' }
      }
      resolvedIracingName = memberInfo.displayName

      // 3. Resolve exact teams matching the new customer ID (replaces stale team links)
      const matchingTeams = await prisma.team.findMany({
        where: {
          teamMembers: {
            some: {
              custId: customerId,
            },
          },
        },
        select: { id: true },
      })
      teamsUpdate = {
        set: matchingTeams.map((team) => ({ id: team.id })),
      }
    } else if (isChangingId && customerId === null) {
      resolvedIracingName = null
      teamsUpdate = { set: [] }
    }

    // 4. Atomically claim iracingCustomerId (DB unique constraint enforces race safety)
    const updatedUser = await prisma.user.update({
      where: { id: session.user.id },
      data: {
        iracingCustomerId: customerId,
        ...(resolvedIracingName !== undefined ? { iracingName: resolvedIracingName } : {}),
        ...(teamsUpdate !== undefined ? { teams: teamsUpdate } : {}),
      },
      select: {
        id: true,
        name: true,
        image: true,
        iracingCustomerId: true,
        iracingName: true,
        expectationsVersion: true,
        onboardedAnnounced: true,
        accounts: {
          where: { provider: 'discord' },
          select: { providerAccountId: true },
        },
      },
    })

    // 5. Sync detailed RacerStats ONLY after iracingCustomerId is safely claimed
    if (isChangingId && customerId !== null) {
      try {
        await syncUserStats(session.user.id, customerId)
      } catch (syncError) {
        logger.error(
          { err: syncError, userId: session.user.id },
          'Failed to sync stats after profile update'
        )
      }
    }

    const { getMissingRequiredTeamsForUser } = await import('@/lib/team-onboarding')
    const missingRequiredTeams = updatedUser.iracingCustomerId
      ? await getMissingRequiredTeamsForUser(session.user.id)
      : []

    // 5b. Retroactively link (or unlink on change/clear) historical race result driver records
    if (isChangingId) {
      try {
        await reconcileDriverLinksForUser(session.user.id, customerId)
      } catch (reconcileError) {
        logger.error(
          { err: reconcileError, userId: session.user.id },
          'Failed to reconcile race result driver links after profile update'
        )
      }
    }

    // Notify of onboarding completion if this was the last step and hasn't been announced
    if (updatedUser.iracingCustomerId && !updatedUser.onboardedAnnounced) {
      try {
        // Attempt to mark as announced atomically to prevent race conditions
        const result = await prisma.user.updateMany({
          where: {
            id: session.user.id,
            onboardedAnnounced: false, // Ensure it hasn't been marked yet
          },
          data: { onboardedAnnounced: true },
        })

        if (result.count > 0) {
          const { sendOnboardingNotification } = await import('@/lib/discord')
          const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'

          await sendOnboardingNotification({
            userName: updatedUser.name || 'Unknown User',
            userAvatarUrl: updatedUser.image || undefined,
            iracingCustomerId: updatedUser.iracingCustomerId.toString(),
            iracingName: updatedUser.iracingName || undefined,
            profileUrl: `${baseUrl}/roster`,
            discordUser: updatedUser.accounts[0]?.providerAccountId
              ? {
                  id: updatedUser.accounts[0].providerAccountId,
                  name: updatedUser.name || 'Unknown',
                }
              : undefined,
            missingRequiredTeams: missingRequiredTeams.map((team) => team.name),
          })
        }
      } catch (notifyError) {
        logger.error({ err: notifyError }, 'Failed to send onboarding notification')
      }
    }

    revalidatePath('/', 'layout')
    revalidatePath('/profile')
    revalidatePath('/roster')
    revalidatePath(`/drivers/${session.user.id}`)
    if (isChangingId) {
      revalidatePath('/hall-of-fame')
      revalidatePath('/trophy-room')
    }
    return {
      success: true,
      data: {
        iracingCustomerId: updatedUser.iracingCustomerId,
        expectationsVersion: updatedUser.expectationsVersion,
        missingRequiredTeams,
      },
    }
  } catch (error) {
    logger.error({ err: error }, 'Update profile error')
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return {
        success: false,
        error: 'That iRacing Customer ID is already linked to another account.',
      }
    }
    return { success: false, error: 'Failed to update profile' }
  }
}

export async function validateCustomerId(customerId: number) {
  const session = await auth()
  if (!session || !session.user?.id) {
    return { success: false, error: 'Not authenticated' }
  }

  const validCustomerId = parseValidIRacingCustomerId(customerId)
  if (validCustomerId === null) {
    return { success: false, error: 'Invalid iRacing Customer ID. Must be a positive integer.' }
  }

  try {
    const { fetchDriverStats } = await import('@/lib/iracing')
    const memberInfo = await fetchDriverStats(validCustomerId)

    if (!memberInfo) {
      return { success: false, error: 'Customer ID not found in iRacing.' }
    }

    return { success: true, name: memberInfo.displayName }
  } catch (error) {
    logger.error({ err: error }, 'Validate customer ID error')
    return { success: false, error: 'Failed to validate iRacing Customer ID.' }
  }
}
