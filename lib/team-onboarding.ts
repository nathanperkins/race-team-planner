import prisma from '@/lib/prisma'
import {
  getTeamDisplayName,
  type RequiredTeamStatus,
  type TeamSummary,
  type UserTeamMembershipOverview,
} from './team-onboarding-utils'

export {
  buildTeamInviteRequestMessage,
  formatCooldownDuration,
  getTeamDisplayName,
  IRACING_MY_TEAMS_URL,
  type RequiredTeamStatus,
  type TeamInviteRequestMessageParams,
  type TeamSummary,
  type UserTeamMembershipOverview,
} from './team-onboarding-utils'

/**
 * Lightweight query returning required onboarding teams that the user is not
 * yet a member of. Used by the root layout banner and post-onboarding checks.
 */
export async function getMissingRequiredTeamsForUser(userId: string): Promise<TeamSummary[]> {
  const missingTeams = await prisma.team.findMany({
    where: {
      requiredForOnboarding: true,
      members: {
        none: { id: userId },
      },
    },
    select: {
      id: true,
      name: true,
      alias: true,
      iracingTeamId: true,
    },
    orderBy: { createdAt: 'asc' },
  })

  return missingTeams.map((team) => ({
    id: team.id,
    name: getTeamDisplayName(team),
    iracingTeamId: team.iracingTeamId,
  }))
}

/**
 * Returns the full breakdown of required onboarding teams (joined vs. missing)
 * plus any additional non-required teams the user belongs to.
 */
export async function getUserTeamMembershipOverview(
  userId: string
): Promise<UserTeamMembershipOverview> {
  const [requiredTeamRows, joinedTeamRows] = await Promise.all([
    prisma.team.findMany({
      where: { requiredForOnboarding: true },
      select: {
        id: true,
        name: true,
        alias: true,
        iracingTeamId: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.team.findMany({
      where: {
        members: {
          some: { id: userId },
        },
      },
      select: {
        id: true,
        name: true,
        alias: true,
        iracingTeamId: true,
        requiredForOnboarding: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
  ])

  const joinedIds = new Set(joinedTeamRows.map((team) => team.id))

  const requiredTeams: RequiredTeamStatus[] = requiredTeamRows.map((team) => ({
    id: team.id,
    name: getTeamDisplayName(team),
    iracingTeamId: team.iracingTeamId,
    isMember: joinedIds.has(team.id),
  }))

  const missingRequiredTeams: TeamSummary[] = requiredTeams
    .filter((team) => !team.isMember)
    .map(({ id, name, iracingTeamId }) => ({ id, name, iracingTeamId }))

  const otherJoinedTeams: TeamSummary[] = joinedTeamRows
    .filter((team) => !team.requiredForOnboarding)
    .map((team) => ({
      id: team.id,
      name: getTeamDisplayName(team),
      iracingTeamId: team.iracingTeamId,
    }))

  return {
    requiredTeams,
    missingRequiredTeams,
    otherJoinedTeams,
  }
}
