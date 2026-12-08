'use server'

import { verifyAdminSession } from '@/lib/auth-guards'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { fetchTeamInfo, fetchTeamMembers } from '@/lib/iracing'
import { syncSingleTeamMembers } from '@/lib/services/sync-service'
import { createLogger } from '@/lib/logger'
import { isValidRouteId } from '@/lib/validation'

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
    requiredForOnboarding: team.requiredForOnboarding,
    isManualPlaceholder: Boolean(team.isManualPlaceholder),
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

  revalidatePath('/', 'layout')
  revalidatePath('/admin')
  revalidatePath('/profile')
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
    isManualPlaceholder: Boolean(team.isManualPlaceholder),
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
      isManualPlaceholder: false,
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
      isManualPlaceholder: false,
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

  // Check if team is in use by registrations or canonical race team slots
  const [usageCount, raceTeamCount] = await Promise.all([
    prisma.registration.count({
      where: { teamId: id },
    }),
    typeof prisma.raceTeam?.count === 'function'
      ? prisma.raceTeam.count({
          where: { teamId: id },
        })
      : Promise.resolve(0),
  ])

  if (usageCount > 0) {
    throw new Error(
      `Cannot delete team: It is currently assigned to ${usageCount} registration(s).`
    )
  }

  if (raceTeamCount > 0) {
    throw new Error(
      `Cannot delete team: It is currently assigned to ${raceTeamCount} race team slot(s).`
    )
  }

  await prisma.team.delete({
    where: { id },
  })

  revalidatePath('/', 'layout')
  revalidatePath('/admin')
  revalidatePath('/profile')
}

export async function setTeamRequiredForOnboarding(teamId: string, required: boolean) {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    throw new Error('Unauthorized')
  }

  if (!isValidRouteId(teamId)) {
    throw new Error('Invalid team ID')
  }

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      isManualPlaceholder: true,
    },
  })

  if (!team) {
    throw new Error('Team not found')
  }

  if (required && team.isManualPlaceholder) {
    throw new Error('Manual placeholder teams cannot be marked required for onboarding.')
  }

  const updated = await prisma.team.update({
    where: { id: teamId },
    data: { requiredForOnboarding: required },
    select: {
      id: true,
      requiredForOnboarding: true,
    },
  })

  revalidatePath('/', 'layout')
  revalidatePath('/admin')
  revalidatePath('/profile')

  return updated
}
