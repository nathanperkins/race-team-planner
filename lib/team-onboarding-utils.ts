export interface TeamSummary {
  id: string
  name: string
  iracingTeamId?: number
}

export interface RequiredTeamStatus {
  id: string
  name: string
  iracingTeamId?: number
  isMember: boolean
}

export interface UserTeamMembershipOverview {
  requiredTeams: RequiredTeamStatus[]
  missingRequiredTeams: TeamSummary[]
  otherJoinedTeams: TeamSummary[]
}

/**
 * Returns the display name for a team (preferring its admin-configured alias).
 */
export function getTeamDisplayName(team: { name: string; alias?: string | null }): string {
  return team.alias?.trim() || team.name
}

/**
 * iRacing Web does not expose direct per-team URLs, so invite requests link
 * admins to the iRacing "My Teams" page where invites can be sent.
 */
export const IRACING_MY_TEAMS_URL = 'https://members-ng.iracing.com/web/racing/teams/my-teams'

export interface TeamInviteRequestMessageParams {
  iracingCustomerId: number
  iracingName?: string | null
  missingTeams: ReadonlyArray<TeamSummary>
}

/**
 * Builds a ready-to-post public Discord message asking admins to send iRacing
 * team invite(s) for onboarding, including the driver's iRacing Customer ID,
 * each missing required team's name, and the iRacing My Teams URL.
 */
export function buildTeamInviteRequestMessage({
  iracingCustomerId,
  iracingName,
  missingTeams,
}: TeamInviteRequestMessageParams): string {
  const teamWord = missingTeams.length === 1 ? 'team' : 'teams'
  const trimmedName = iracingName?.trim()
  const lines = [
    `Hi admins! Could someone please invite me to the required iRacing ${teamWord} for onboarding?`,
    trimmedName
      ? `- iRacing Driver: ${trimmedName} (Customer ID: ${iracingCustomerId})`
      : `- iRacing Customer ID: ${iracingCustomerId}`,
  ]

  if (missingTeams.length > 0) {
    lines.push(`- Missing ${teamWord}:`)
    for (const team of missingTeams) {
      lines.push(`  - ${team.name}`)
    }
  }

  lines.push(`- iRacing Teams: ${IRACING_MY_TEAMS_URL}`)

  return lines.join('\n')
}

/**
 * Formats a cooldown duration in seconds into a concise human-readable string
 * (e.g., "1m 30s" or "45s").
 */
export function formatCooldownDuration(totalSeconds: number): string {
  const clamped = Math.max(1, Math.ceil(totalSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  if (minutes === 0) {
    return `${seconds}s`
  }
  if (seconds === 0) {
    return `${minutes}m`
  }
  return `${minutes}m ${seconds}s`
}
