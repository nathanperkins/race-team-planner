'use server'

import type {
  DroppedRegistrationSnapshot,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
} from '@/lib/services/team-notification-service'
import {
  refreshEventDiscordThreadsImpl,
  sendTeamsAssignmentNotificationImpl,
} from './actions/discord-threads'
import { agreeToExpectationsImpl } from './actions/expectations'
import {
  updateRaceTeamIRacePlanUrlImpl,
  type UpdateIRacePlanUrlResult,
} from './actions/iraceplan-url'
import { saveRaceEditsImpl, updateRaceTeamSettingsImpl } from './actions/race-edits'
import {
  adminRegisterDriverImpl,
  deleteRegistrationImpl,
  registerForRaceImpl,
  type RegisterForRaceState,
  type State,
  updateRegistrationCarClassImpl,
  updateRegistrationRaceTimeImpl,
} from './actions/registrations'

export type {
  DroppedRegistrationSnapshot,
  RefreshAllEventDiscordThreadsResult,
  RefreshDiscordThreadFailure,
  RegisterForRaceState,
  State,
  UpdateIRacePlanUrlResult,
}

export async function registerForRace(
  prevState: RegisterForRaceState,
  formData: FormData
): Promise<RegisterForRaceState> {
  return registerForRaceImpl(prevState, formData)
}

export async function deleteRegistration(registrationId: string): Promise<void> {
  return deleteRegistrationImpl(registrationId)
}

export async function updateRegistrationCarClass(prevState: State, formData: FormData) {
  return updateRegistrationCarClassImpl(prevState, formData)
}

export async function updateRegistrationRaceTime(prevState: State, formData: FormData) {
  return updateRegistrationRaceTimeImpl(prevState, formData)
}

export async function updateRaceTeamSettings(formData: FormData) {
  return updateRaceTeamSettingsImpl(formData)
}

export async function saveRaceEdits(formData: FormData) {
  return saveRaceEditsImpl(formData)
}

/**
 * Sets or clears the iRacePlan strategy URL for a canonical `RaceTeam` slot.
 * Authorized for verified admins only.
 * Best-effort syncs the team's Discord thread starter embed and link button when present.
 */
export async function updateRaceTeamIRacePlanUrl(input: {
  raceTeamId: string
  iracePlanUrl: string | null
}): Promise<UpdateIRacePlanUrlResult> {
  return updateRaceTeamIRacePlanUrlImpl(input)
}

/**
 * Orchestration layer for team assignment notifications.
 * This function handles the "Business Logic":
 * 1. Fetches raw data from Prisma (Registrations, Users, RacerStats).
 * 2. Processes logic like calculating average SOF and mapping team compositions.
 * 3. Identifies which users have changed teams (Snapshots) to determine who to mention.
 * 4. Coordinates calls to lib/discord.ts to perform the actual API actions.
 * 5. Persists the resulting Discord IDs (Thread IDs) and Snapshots back to the database.
 */
export async function sendTeamsAssignmentNotification(
  raceId: string,
  options?: { droppedRegistrations?: DroppedRegistrationSnapshot[] }
) {
  return sendTeamsAssignmentNotificationImpl(raceId, options)
}

export async function agreeToExpectations() {
  return agreeToExpectationsImpl()
}

export async function adminRegisterDriver(prevState: State, formData: FormData) {
  return adminRegisterDriverImpl(prevState, formData)
}

export async function refreshEventDiscordThreads(
  eventId: string
): Promise<RefreshAllEventDiscordThreadsResult> {
  return refreshEventDiscordThreadsImpl(eventId)
}
