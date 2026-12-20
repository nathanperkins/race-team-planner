import { deduplicateCarClassNames, getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  extractSnapshotCarClassByTeamId,
  normalizeTeamsSnapshot,
  resolveRaceTeamThreads,
  setRaceTeamThreads,
  type NormalizedTeamsSnapshot,
} from '@/lib/discord-thread-map'
import { buildDiscordWebLink, type RaceTimeslotData, type RosterChange } from '@/lib/discord-utils'
import {
  buildRosterChangesFromTeamChangeDetails,
  buildTeamChangeDetails,
} from '@/lib/team-change-summary'
import { buildEventTimeslots, buildTeamsFromRegistrations } from './roster-planner'
import type {
  DroppedRegistrationSnapshot,
  EventThreadRaceInput,
  EventThreadRaceTeam,
  RaceAssignmentData,
  RaceAssignmentRegistration,
  RosterSnapshot,
  TeamThreadUpdatePayload,
} from './types'

export function buildCurrentSnapshot(registrations: RaceAssignmentRegistration[]): RosterSnapshot {
  const currentSnapshot: RosterSnapshot = {}
  registrations.forEach((reg) => {
    const driverName = reg.user?.name || reg.manualDriver?.name || 'Driver'
    currentSnapshot[reg.id] = {
      teamId: reg.teamId ?? reg.team?.id ?? null,
      driverName,
      carClassId: reg.carClass.id,
      carClassName: getCarClassDisplayName(reg.carClass),
    }
  })
  return currentSnapshot
}

export type PlannedAssignmentTeamThread = {
  teamId: string
  existingThreadId?: string
  memberDiscordIds: string[]
  payload: TeamThreadUpdatePayload
}

export type PlannedAssignmentEmptiedThread = {
  teamId: string
  existingThreadId: string
  payload: TeamThreadUpdatePayload
}

export function planAssignmentTeamThreads(input: {
  data: RaceAssignmentData
  actorName: string
  baseUrl: string
  guildId?: string
}): {
  currentSnapshot: RosterSnapshot
  raceUrl: string
  raceTeamByTeamId: Map<string, EventThreadRaceTeam>
  teamThreads: Record<string, string>
  existingEventThreadId: string | null
  existingEventMainMessageId: string | null
  normalizedPreviousSnapshot: NormalizedTeamsSnapshot | null
  activeTeams: Array<
    [
      string,
      {
        name: string
        alias: string | null
        officialName: string
        members: Array<{
          name: string
          carClass: string
          discordId?: string
          registrationId?: string
          rating: number
        }>
        carClassName?: string
      },
    ]
  >
  activeTeamPlans: PlannedAssignmentTeamThread[]
  emptiedTeamPlans: PlannedAssignmentEmptiedThread[]
} {
  const { data, actorName, baseUrl, guildId } = input
  const { raceWithEvent: race, registrations, allTeams } = data
  const { event } = race
  const raceId = race.id

  const currentSnapshot = buildCurrentSnapshot(registrations)
  const raceUrl = `${baseUrl}/events/${event.id}`

  const raceTeamByTeamId = new Map((race.raceTeams ?? []).map((rt) => [rt.teamId, rt]))
  const teamThreads = resolveRaceTeamThreads(race.raceTeams, event.discordTeamThreads, raceId)

  const existingEventThreadId = event.discordTeamsThreadId ?? null
  const existingEventMainMessageId = event.discordMainMessageId ?? null
  const mainEventThreadUrl =
    guildId && existingEventThreadId
      ? buildDiscordWebLink({ guildId, threadId: existingEventThreadId })
      : undefined

  const { teamsMap } = buildTeamsFromRegistrations(
    registrations,
    teamThreads,
    guildId,
    race.raceTeams
  )

  // Determine previous snapshot before updating threads so legacy emptied team threads
  // without a RaceTeam row can still preserve their last-known car class.
  const normalizedPreviousSnapshot = normalizeTeamsSnapshot(race.discordTeamsSnapshot)
  const snapshotCarClassByTeamId = extractSnapshotCarClassByTeamId(race.discordTeamsSnapshot)

  const allTeamsById = new Map(allTeams.map((t) => [t.id, t]))
  const activeTeams = Array.from(teamsMap.entries()).filter(([, team]) => team.members.length > 0)
  const emptiedTeamThreadEntries = Object.entries(teamThreads).filter(
    ([teamId, existingThreadId]) =>
      Boolean(existingThreadId) &&
      (!teamsMap.has(teamId) || (teamsMap.get(teamId)?.members.length ?? 0) === 0)
  )

  const activeTeamPlans: PlannedAssignmentTeamThread[] = activeTeams.map(([teamId, team]) => {
    const memberDiscordIds = team.members
      .map((member) => member.discordId)
      .filter((id): id is string => Boolean(id))
    const existingThreadId = teamThreads[teamId]
    const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
    const existingMainMessageId =
      existingThreadId && canonicalRaceTeam?.discordThreadId === existingThreadId
        ? (canonicalRaceTeam.discordMainMessageId ?? null)
        : null

    return {
      teamId,
      existingThreadId,
      memberDiscordIds,
      payload: {
        teamName: team.name,
        teamAlias: team.alias,
        teamOfficialName: team.officialName,
        eventName: event.name,
        raceStartTime: race.startTime,
        existingThreadId,
        existingMainMessageId,
        mainEventThreadUrl,
        ...(canonicalRaceTeam?.iracePlanUrl !== undefined
          ? { iracePlanUrl: canonicalRaceTeam.iracePlanUrl }
          : {}),
        memberDiscordIds,
        raceUrl,
        track: event.track ?? undefined,
        trackConfig: event.trackConfig ?? undefined,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
        carClassName: team.carClassName,
        members: team.members.map((m) => m.name),
        actorName,
      },
    }
  })

  const emptiedTeamPlans: PlannedAssignmentEmptiedThread[] = []
  for (const [teamId, existingThreadId] of emptiedTeamThreadEntries) {
    const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
    const teamRecord = canonicalRaceTeam?.team ?? allTeamsById.get(teamId)
    if (!teamRecord) continue
    const canonicalOrLastKnownCarClass =
      getCarClassDisplayName(canonicalRaceTeam?.carClass) || snapshotCarClassByTeamId[teamId]
    const existingMainMessageId =
      canonicalRaceTeam?.discordThreadId === existingThreadId
        ? (canonicalRaceTeam.discordMainMessageId ?? null)
        : null

    emptiedTeamPlans.push({
      teamId,
      existingThreadId,
      payload: {
        teamName: teamRecord.alias || teamRecord.name,
        teamAlias: teamRecord.alias ?? undefined,
        teamOfficialName: teamRecord.name,
        eventName: event.name,
        raceStartTime: race.startTime,
        existingThreadId,
        existingMainMessageId,
        mainEventThreadUrl,
        ...(canonicalRaceTeam?.iracePlanUrl !== undefined
          ? { iracePlanUrl: canonicalRaceTeam.iracePlanUrl }
          : {}),
        memberDiscordIds: [],
        raceUrl,
        track: event.track ?? undefined,
        trackConfig: event.trackConfig ?? undefined,
        tempValue: event.tempValue,
        precipChance: event.precipChance,
        ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
        carClassName: canonicalOrLastKnownCarClass,
        members: [],
        actorName,
      },
    })
  }

  return {
    currentSnapshot,
    raceUrl,
    raceTeamByTeamId,
    teamThreads,
    existingEventThreadId,
    existingEventMainMessageId,
    normalizedPreviousSnapshot,
    activeTeams,
    activeTeamPlans,
    emptiedTeamPlans,
  }
}

export function computeEffectiveDrops(
  registrations: RaceAssignmentRegistration[],
  droppedRegistrations?: DroppedRegistrationSnapshot[]
): DroppedRegistrationSnapshot[] {
  // Exclude any dropped record whose driver was re-added in the same save
  return (droppedRegistrations ?? []).filter(
    (drop) =>
      !registrations.some(
        (reg) =>
          reg.id === drop.id ||
          (drop.userId !== null && reg.userId === drop.userId) ||
          (drop.manualDriverId !== null && reg.manualDriverId === drop.manualDriverId)
      )
  )
}

export function collectDroppedUserIds(effectiveDrops: DroppedRegistrationSnapshot[]): string[] {
  return Array.from(
    new Set(effectiveDrops.map((d) => d.userId).filter((id): id is string => Boolean(id)))
  )
}

export function buildStillRegisteredCountByRegId(
  effectiveDrops: DroppedRegistrationSnapshot[],
  siblingRegsForDropped: Array<{ userId: string | null }> | null | undefined
): Map<string, number> {
  const stillRegisteredCountByRegId = new Map<string, number>()
  const countByUserId = new Map<string, number>()
  for (const row of siblingRegsForDropped ?? []) {
    if (!row.userId) continue
    countByUserId.set(row.userId, (countByUserId.get(row.userId) ?? 0) + 1)
  }
  for (const drop of effectiveDrops) {
    if (drop.userId) {
      stillRegisteredCountByRegId.set(drop.id, countByUserId.get(drop.userId) ?? 0)
    }
  }
  return stillRegisteredCountByRegId
}

export function planAssignmentEventAndNotifications(input: {
  data: RaceAssignmentData
  currentSnapshot: RosterSnapshot
  normalizedPreviousSnapshot: NormalizedTeamsSnapshot | null
  effectiveDrops: DroppedRegistrationSnapshot[]
  stillRegisteredCountByRegId: Map<string, number>
  teamThreads: Record<string, string>
  teamMainMessageIds: Record<string, string | null>
  clearedThreadTeamIds: Set<string>
  raceUrl: string
  guildId?: string
}): {
  teamNameById: Map<string, string>
  teamMentionDiscordIdsRecord: Record<string, string[]>
  isFirstAssignment: boolean
  rosterChangesForNotification: RosterChange[] | undefined
  eventThreadPayload: {
    eventName: string
    raceUrl: string
    track?: string
    trackConfig?: string
    durationMins?: number | null
    tempValue: number | null
    precipChance: number | null
    sportingRuleset?: string | null
    carClasses: string[]
    timeslots: RaceTimeslotData[]
    threadId: string | null
    mainMessageId: string | null
    mentionRegistrationIds: string[]
  }
} {
  const {
    data,
    currentSnapshot,
    normalizedPreviousSnapshot,
    effectiveDrops,
    stillRegisteredCountByRegId,
    teamThreads,
    teamMainMessageIds,
    clearedThreadTeamIds,
    raceUrl,
    guildId,
  } = input
  const {
    raceWithEvent: race,
    registrations,
    allTeams,
    siblingRaces,
    siblingRaceRegistrations,
  } = data
  const { event } = race
  const raceId = race.id

  // Build team name mapping - include ALL teams, not just those with current members
  // This ensures we can look up team names for drivers who moved FROM teams
  const teamNameById = new Map(allTeams.map((team) => [team.id, team.alias || team.name]))
  for (const drop of effectiveDrops) {
    if (drop.teamId && drop.teamName && !teamNameById.has(drop.teamId)) {
      teamNameById.set(drop.teamId, drop.teamName)
    }
  }

  const carClassNameById = new Map<string, string>()
  for (const reg of registrations) {
    if (reg.carClass?.id) {
      carClassNameById.set(reg.carClass.id, getCarClassDisplayName(reg.carClass))
    }
  }
  for (const rt of race.raceTeams ?? []) {
    if (rt.carClass?.id) {
      carClassNameById.set(rt.carClass.id, getCarClassDisplayName(rt.carClass))
    }
  }

  const effectivePreviousSnapshot = normalizedPreviousSnapshot
    ? { ...normalizedPreviousSnapshot }
    : null
  if (effectivePreviousSnapshot) {
    for (const drop of effectiveDrops) {
      if (!(drop.id in effectivePreviousSnapshot)) {
        effectivePreviousSnapshot[drop.id] = {
          teamId: drop.teamId,
          driverName: drop.driverName,
          ...(drop.carClassId ? { carClassId: drop.carClassId } : {}),
          carClassName: drop.carClassName,
        }
      }
    }
  }

  const originalRecords = effectivePreviousSnapshot
    ? Object.entries(effectivePreviousSnapshot).map(([id, snapshot]) => ({
        id,
        driverName: snapshot.driverName || currentSnapshot[id]?.driverName || 'Driver',
        teamId: snapshot.teamId,
        teamName: snapshot.teamId ? (teamNameById.get(snapshot.teamId) ?? null) : null,
        ...(snapshot.carClassId ? { carClassId: snapshot.carClassId } : {}),
        carClassName:
          (snapshot.carClassId ? carClassNameById.get(snapshot.carClassId) : undefined) ||
          snapshot.carClassName ||
          currentSnapshot[id]?.carClassName ||
          'Unknown',
      }))
    : []
  const pendingRecords = Object.entries(currentSnapshot).map(([id, snapshot]) => ({
    id,
    driverName: snapshot.driverName,
    teamId: snapshot.teamId,
    teamName: snapshot.teamId ? (teamNameById.get(snapshot.teamId) ?? null) : null,
    carClassId: snapshot.carClassId,
    carClassName: snapshot.carClassName,
  }))
  const sharedChangeDetails = buildTeamChangeDetails({
    originalRecords,
    pendingRecords,
    teamNameById,
  })
  const rosterChanges = effectivePreviousSnapshot
    ? buildRosterChangesFromTeamChangeDetails(sharedChangeDetails, {
        stillRegisteredCountByRegistrationId: stillRegisteredCountByRegId,
      })
    : []

  // Event-thread mentions: only newly registered drivers (empty on first assignment).
  const mentionRegistrationIds = new Set<string>()
  if (normalizedPreviousSnapshot) {
    Object.entries(currentSnapshot).forEach(([regId]) => {
      if (!(regId in normalizedPreviousSnapshot)) {
        mentionRegistrationIds.add(regId)
      }
    })
  }

  // Team-thread mentions: drivers added/moved into a team during this save.
  const registrationDiscordIdById = new Map<string, string>()
  registrations.forEach((reg) => {
    const discordId = reg.user?.accounts?.[0]?.providerAccountId
    if (discordId) {
      registrationDiscordIdById.set(reg.id, discordId)
    }
  })
  const teamMentionDiscordIdsByTeamId = new Map<string, Set<string>>()
  sharedChangeDetails.forEach((detail) => {
    if (!detail.toTeamId) return
    if (detail.type !== 'added' && detail.type !== 'moved') return
    const discordId = registrationDiscordIdById.get(detail.registrationId)
    if (!discordId) return
    const existing = teamMentionDiscordIdsByTeamId.get(detail.toTeamId) ?? new Set<string>()
    existing.add(discordId)
    teamMentionDiscordIdsByTeamId.set(detail.toTeamId, existing)
  })
  const teamMentionDiscordIdsRecord = Object.fromEntries(
    Array.from(teamMentionDiscordIdsByTeamId.entries()).map(([teamId, ids]) => [
      teamId,
      Array.from(ids),
    ])
  )

  // Build timeslots using the shared helper with updated team threads for this race
  const updatedEventTeamThreads = setRaceTeamThreads(event.discordTeamThreads, raceId, teamThreads)
  const updatedCurrentRaceTeams = race.raceTeams?.map((rt) => ({
    ...rt,
    discordThreadId: clearedThreadTeamIds.has(rt.teamId)
      ? null
      : (teamThreads[rt.teamId] ?? rt.discordThreadId ?? null),
    discordMainMessageId: clearedThreadTeamIds.has(rt.teamId)
      ? null
      : Object.hasOwn(teamMainMessageIds, rt.teamId)
        ? teamMainMessageIds[rt.teamId]
        : (rt.discordMainMessageId ?? null),
  }))
  const siblingRaceInputs: EventThreadRaceInput[] = siblingRaces.map((sibling) => {
    const siblingData = siblingRaceRegistrations.find((sr) => sr.raceId === sibling.id)
    return {
      id: sibling.id,
      startTime: sibling.startTime,
      registrations: sibling.teamsAssigned ? (siblingData?.registrations ?? []) : [],
      raceTeams: sibling.teamsAssigned ? (siblingData?.raceTeams ?? sibling.raceTeams) : undefined,
    }
  })
  const timeslots = buildEventTimeslots(
    [
      {
        id: race.id,
        startTime: race.startTime,
        registrations,
        raceTeams: updatedCurrentRaceTeams,
      },
      ...siblingRaceInputs,
    ],
    updatedEventTeamThreads,
    guildId
  )

  // Combine car classes from relations and custom car classes
  const carClasses = deduplicateCarClassNames([
    ...event.carClasses,
    ...event.customCarClasses.map((name) => ({ name })),
  ])

  const isFirstAssignment = normalizedPreviousSnapshot === null
  const firstSaveDroppedChanges: RosterChange[] =
    isFirstAssignment && effectiveDrops.length > 0
      ? effectiveDrops
          .map((drop) => ({
            type: 'dropped' as const,
            driverName: drop.driverName,
            fromTeam:
              (drop.teamId ? (teamNameById.get(drop.teamId) ?? drop.teamName) : null) ||
              'Unassigned',
            stillRegisteredCount: stillRegisteredCountByRegId.get(drop.id) ?? 0,
            ...(drop.carClassName && drop.carClassName !== 'Unknown'
              ? { carClassName: drop.carClassName }
              : {}),
          }))
          .sort((a, b) => a.driverName.localeCompare(b.driverName))
      : []
  const rosterChangesForNotification = isFirstAssignment
    ? firstSaveDroppedChanges.length > 0
      ? firstSaveDroppedChanges
      : undefined
    : rosterChanges.length > 0
      ? rosterChanges
      : undefined

  return {
    teamNameById,
    teamMentionDiscordIdsRecord,
    isFirstAssignment,
    rosterChangesForNotification,
    eventThreadPayload: {
      eventName: event.name,
      raceUrl,
      track: event.track ?? undefined,
      trackConfig: event.trackConfig ?? undefined,
      ...(event.durationMins !== undefined ? { durationMins: event.durationMins } : {}),
      tempValue: event.tempValue,
      precipChance: event.precipChance,
      ...(event.sportingRuleset !== undefined ? { sportingRuleset: event.sportingRuleset } : {}),
      carClasses,
      timeslots,
      threadId: event.discordTeamsThreadId ?? null,
      mainMessageId: event.discordMainMessageId ?? null,
      mentionRegistrationIds: Array.from(mentionRegistrationIds),
    },
  }
}

export function planAssignmentEventThreadResult(input: {
  existingEventThreadId: string | null
  existingEventMainMessageId: string | null
  resultThreadId: string
  resultMainMessageId?: string | null
}): {
  eventThreadReplaced: boolean
  nextEventMainMessageId: string | null
  eventMainMessageIdChanged: boolean
} {
  const { existingEventThreadId, existingEventMainMessageId, resultThreadId, resultMainMessageId } =
    input
  const eventThreadReplaced = resultThreadId !== existingEventThreadId
  const nextEventMainMessageId =
    resultMainMessageId !== undefined
      ? resultMainMessageId
      : eventThreadReplaced
        ? null
        : existingEventMainMessageId
  const eventMainMessageIdChanged = nextEventMainMessageId !== existingEventMainMessageId
  return {
    eventThreadReplaced,
    nextEventMainMessageId,
    eventMainMessageIdChanged,
  }
}

export function planAssignmentRaceTeamUpdates(input: {
  raceTeamByTeamId: Map<string, EventThreadRaceTeam>
  teamThreads: Record<string, string>
  teamMainMessageIds: Record<string, string | null>
  clearedThreadTeamIds: Set<string>
}): {
  upserts: Array<{
    teamId: string
    data: { discordThreadId: string; discordMainMessageId?: string | null }
  }>
  clears: string[]
} {
  const { raceTeamByTeamId, teamThreads, teamMainMessageIds, clearedThreadTeamIds } = input
  const upserts: Array<{
    teamId: string
    data: { discordThreadId: string; discordMainMessageId?: string | null }
  }> = []

  for (const [teamId, teamThreadId] of Object.entries(teamThreads)) {
    const canonicalRaceTeam = raceTeamByTeamId.get(teamId)
    const hasResolvedMainMessageId = Object.hasOwn(teamMainMessageIds, teamId)
    const nextMainMessageId = hasResolvedMainMessageId
      ? teamMainMessageIds[teamId]
      : (canonicalRaceTeam?.discordMainMessageId ?? null)
    if (
      canonicalRaceTeam &&
      canonicalRaceTeam.discordThreadId === teamThreadId &&
      (canonicalRaceTeam.discordMainMessageId ?? null) === nextMainMessageId
    ) {
      continue
    }
    upserts.push({
      teamId,
      data: {
        discordThreadId: teamThreadId,
        ...(hasResolvedMainMessageId || canonicalRaceTeam?.discordThreadId !== teamThreadId
          ? { discordMainMessageId: nextMainMessageId }
          : {}),
      },
    })
  }

  return {
    upserts,
    clears: Array.from(clearedThreadTeamIds),
  }
}

export function shouldPersistAssignmentSnapshot(
  isFirstAssignment: boolean,
  registrationsLength: number
): boolean {
  return !(isFirstAssignment && registrationsLength === 0)
}
