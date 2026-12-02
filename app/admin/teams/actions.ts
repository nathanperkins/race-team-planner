'use server'

import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { fetchTeamInfo, fetchTeamMembers } from '@/lib/iracing'
import { syncSingleTeamMembers } from '@/lib/services/sync-service'
import { createLogger } from '@/lib/logger'

const logger = createLogger('admin-teams-actions')

export async function getTeams() {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  const teams = await prisma.team.findMany({
    orderBy: { createdAt: 'asc' },
    include: {
      teamMembers: {
        select: {
          id: true,
        },
      },
    },
  })

  // Return teams with member counts from database (teamMembers, not User members)
  return teams.map((team) => ({
    id: team.id,
    name: team.name,
    alias: team.alias,
    iracingTeamId: team.iracingTeamId,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
    memberCount: team.teamMembers.length,
  }))
}

export async function syncTeamMembers(teamId: string) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  const team = await prisma.team.findUnique({
    where: { id: teamId },
  })

  if (!team) {
    throw new Error('Team not found')
  }

  const result = await syncSingleTeamMembers(team.id, team.iracingTeamId)
  if (!result.synced) {
    throw new Error(
      'Could not fetch team members from iRacing. Existing cached roster was preserved.'
    )
  }

  revalidatePath('/admin')
  revalidatePath('/roster')
  revalidatePath('/events')

  return { success: true, memberCount: result.memberCount }
}

export async function getTeamMembers(teamId: string) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      teamMembers: {
        include: {
          roles: {
            where: {
              teamId: teamId,
            },
          },
        },
      },
    },
  })

  if (!team) {
    throw new Error('Team not found')
  }

  // Sort members by role and name
  const sortedMembers = team.teamMembers
    .map((member) => ({
      ...member,
      role: member.roles[0], // Get the role for this specific team
    }))
    .sort((a, b) => {
      // Sort by owner first, then admin, then name
      if (a.role?.isOwner !== b.role?.isOwner) return a.role?.isOwner ? -1 : 1
      if (a.role?.isAdmin !== b.role?.isAdmin) return a.role?.isAdmin ? -1 : 1
      return a.displayName.localeCompare(b.displayName)
    })

  // Check which members are enrolled in the app
  const enrolledUsers = await prisma.user.findMany({
    where: {
      iracingCustomerId: {
        in: sortedMembers.map((m) => m.custId),
      },
    },
    select: {
      id: true,
      iracingCustomerId: true,
      name: true,
    },
  })

  // Create a map for quick lookup
  const enrolledMap = new Map(enrolledUsers.map((u) => [u.iracingCustomerId, u]))

  const membersWithEnrollment = sortedMembers.map((member) => {
    const enrolledUser = enrolledMap.get(member.custId)
    return {
      custId: member.custId,
      displayName: member.displayName,
      isOwner: member.role?.isOwner || false,
      isAdmin: member.role?.isAdmin || false,
      isEnrolled: !!enrolledUser,
      userId: enrolledUser?.id,
      appName: enrolledUser?.name,
    }
  })

  const enrolledCount = membersWithEnrollment.filter((m) => m.isEnrolled).length

  return {
    teamName: team.alias || team.name,
    iracingTeamId: team.iracingTeamId,
    members: membersWithEnrollment,
    enrolledCount,
    totalCount: team.teamMembers.length,
  }
}

export async function createTeam(iracingTeamId: number) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  logger.debug(
    '[createTeam] Input iracingTeamId: %d, Type: %s',
    iracingTeamId,
    typeof iracingTeamId
  )

  if (!iracingTeamId) {
    throw new Error('iRacing Team ID is required')
  }

  // Check if team already exists
  const existing = await prisma.team.findUnique({
    where: { iracingTeamId },
  })

  if (existing) {
    throw new Error('This iRacing Team ID is already registered')
  }

  // Fetch team info from iRacing API
  logger.info('[createTeam] Fetching team info for ID: %d', iracingTeamId)
  const teamInfo = await fetchTeamInfo(iracingTeamId)
  logger.info('[createTeam] Team info received: %o', teamInfo)

  if (!teamInfo) {
    throw new Error(
      'Could not fetch team information from iRacing. Please verify the Team ID is correct.'
    )
  }

  // Fetch team members to check against our users
  logger.info('[createTeam] Fetching team members for ID: %d', iracingTeamId)
  const teamMembers = await fetchTeamMembers(iracingTeamId)
  logger.info('[createTeam] Team members count: %d', teamMembers.length)

  // Get all users with iRacing customer IDs
  const users = await prisma.user.findMany({
    where: {
      iracingCustomerId: {
        not: null,
      },
    },
    select: {
      id: true,
      iracingCustomerId: true,
    },
  })
  logger.info('[createTeam] Found %d users with iRacing IDs', users.length)

  // Find which users are members of this team
  const memberCustomerIds = new Set(teamMembers.map((m) => m.custId))
  const matchingUserIds = users
    .filter(
      (user) => user.iracingCustomerId !== null && memberCustomerIds.has(user.iracingCustomerId)
    )
    .map((user) => ({ id: user.id }))
  logger.info('[createTeam] Matched %d users to team members', matchingUserIds.length)

  logger.info(
    '[createTeam] Creating team with iracingTeamId: %d, Type: %s',
    teamInfo.teamId,
    typeof teamInfo.teamId
  )

  // Create or connect TeamMembers and their roles
  const teamMemberOperations = []
  const roleOperations = []

  for (const member of teamMembers) {
    // Find or create the TeamMember
    const teamMember = await prisma.teamMember.upsert({
      where: { custId: member.custId },
      create: {
        custId: member.custId,
        displayName: member.displayName,
      },
      update: {
        displayName: member.displayName,
      },
    })

    teamMemberOperations.push({ id: teamMember.id })
    roleOperations.push({
      teamMemberId: teamMember.id,
      isOwner: member.owner || false,
      isAdmin: member.admin || false,
    })
  }

  // Create the team with team members and roles
  const team = await prisma.team.create({
    data: {
      name: teamInfo.teamName,
      iracingTeamId: teamInfo.teamId,
      members: {
        connect: matchingUserIds,
      },
      teamMembers: {
        connect: teamMemberOperations,
      },
      roles: {
        create: roleOperations,
      },
    },
  })

  logger.info(
    '[createTeam] Team created successfully with DB iracingTeamId: %d',
    team.iracingTeamId
  )
  revalidatePath('/admin')
  revalidatePath('/roster')
  return team
}

export async function updateTeam(id: string, iracingTeamId: number, alias?: string | null) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  if (!iracingTeamId) {
    throw new Error('iRacing Team ID is required')
  }

  // Check if another team has this ID
  const existing = await prisma.team.findFirst({
    where: {
      iracingTeamId,
      id: { not: id },
    },
  })

  if (existing) {
    throw new Error('This iRacing Team ID is already used by another team')
  }

  // Fetch team info from iRacing API
  const teamInfo = await fetchTeamInfo(iracingTeamId)

  if (!teamInfo) {
    throw new Error(
      'Could not fetch team information from iRacing. Please verify the Team ID is correct.'
    )
  }

  const team = await prisma.team.update({
    where: { id },
    data: {
      name: teamInfo.teamName,
      iracingTeamId: teamInfo.teamId,
      alias: alias?.trim() ? alias.trim() : null,
    },
  })

  revalidatePath('/admin')
  return team
}

export async function deleteTeam(id: string) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  // Check if team is in use
  const usageCount = await prisma.registration.count({
    where: { teamId: id },
  })

  if (usageCount > 0) {
    throw new Error(
      `Cannot delete team: It is currently assigned to ${usageCount} registration(s).`
    )
  }

  await prisma.team.delete({
    where: { id },
  })

  revalidatePath('/admin')
}

export async function batchAssignTeams(
  assignments: {
    registrationId?: string
    manualName?: string
    manualIR?: number
    teamId: string | null
  }[],
  raceId: string,
  carClassId: string
) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  // Fetch race to check for Discord threads
  const race = await prisma.race.findUnique({
    where: { id: raceId },
    select: { discordTeamThreads: true },
  })
  const threadMap = race?.discordTeamThreads as Record<string, string> | null

  // Use a transaction for reliability
  await prisma.$transaction(async (tx) => {
    for (const a of assignments) {
      if (a.registrationId && !a.registrationId.startsWith('M-')) {
        // Verify registration belongs to this race and check Discord thread before updating
        const currentReg = await tx.registration.findUnique({
          where: { id: a.registrationId },
          select: { teamId: true, raceId: true },
        })

        if (!currentReg || currentReg.raceId !== raceId) {
          throw new Error('Registration does not belong to this race')
        }

        if (
          currentReg.teamId &&
          currentReg.teamId !== a.teamId &&
          threadMap &&
          threadMap[currentReg.teamId]
        ) {
          throw new Error(
            'Cannot change team assignment: Discord thread already exists for this team'
          )
        }

        // Update existing registration (User or existing manual)
        // Only update the team assignment, don't change raceId or carClassId
        await tx.registration.update({
          where: { id: a.registrationId },
          data: {
            teamId: a.teamId,
          },
        })
      } else if (a.manualName) {
        const trimmedName = a.manualName.trim().slice(0, 100)
        if (!trimmedName) continue

        // Find or create manual driver
        let manualDriver = await tx.manualDriver.findFirst({
          where: { name: trimmedName },
        })

        if (!manualDriver) {
          manualDriver = await tx.manualDriver.create({
            data: {
              name: trimmedName,
              irating: a.manualIR || 1350,
              image: `https://api.dicebear.com/9.x/avataaars/png?seed=${encodeURIComponent(trimmedName)}`,
            },
          })
        } else if (a.manualIR !== undefined && manualDriver.irating !== a.manualIR) {
          // Update iR if it changed
          await tx.manualDriver.update({
            where: { id: manualDriver.id },
            data: { irating: a.manualIR },
          })
        }

        // Determine car class from team's existing registrations
        // If team has existing members, use their car class
        // Otherwise fall back to the provided carClassId
        let targetCarClassId = carClassId
        if (a.teamId) {
          const teamRegistration = await tx.registration.findFirst({
            where: {
              raceId,
              teamId: a.teamId,
            },
            select: { carClassId: true },
          })
          if (teamRegistration) {
            targetCarClassId = teamRegistration.carClassId
          }
        }

        // Create new manual registration
        await tx.registration.create({
          data: {
            manualDriverId: manualDriver.id,
            teamId: a.teamId,
            raceId,
            carClassId: targetCarClassId,
          },
        })
      }
    }
  })

  revalidatePath('/events')
  revalidatePath('/events/[id]', 'layout')

  // Mark teams as assigned so roster change notifications are sent
  await prisma.race.update({
    where: { id: raceId },
    data: { teamsAssigned: true },
  })

  // Send Discord notification
  try {
    const { sendTeamsAssignmentNotification } = await import('@/app/actions')
    await sendTeamsAssignmentNotification(raceId)
  } catch (error) {
    logger.error({ err: error }, 'Failed to send Discord notification after batch assign')
    // Don't throw - the team assignment succeeded, notification failure is non-fatal
  }
}
