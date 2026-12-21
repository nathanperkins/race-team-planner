import { getCarClassDisplayName } from '@/lib/car-class-utils'
import type {
  IRacingCarClass,
  IRacingEvent,
  IRacingLicense,
  IRacingTeamMember,
} from '@/lib/iracing'
import type {
  CarClassSyncPlan,
  DesiredTeamRole,
  ExistingCarClassRow,
  ExistingEventSnapshot,
  ExistingTeamSnapshot,
  RacerStatsSnapshot,
  TeamMemberInput,
  TeamMemberRecord,
  TeamMemberRecordsSyncPlan,
  TeamMembershipDiffPlan,
  TeamSyncCooldownDecision,
  UserStatsSyncPlan,
} from './types'

export function hasScalarChanged<T>(
  existingVal: T | null | undefined,
  incomingVal: T | undefined
): boolean {
  // Prisma skips `undefined` fields during `update`, so undefined incoming values
  // do not request a DB mutation.
  if (incomingVal === undefined) return false
  return existingVal !== incomingVal
}

export function hasSameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const item of setA) {
    if (!setB.has(item)) return false
  }
  return true
}

export function hasEventMetadataChanged(
  existing: ExistingEventSnapshot,
  event: IRacingEvent,
  start: Date,
  end: Date,
  incomingIracingTrackId: number | undefined
): boolean {
  if (!(existing.startTime instanceof Date) || !(existing.endTime instanceof Date)) {
    return true
  }

  return (
    existing.startTime.getTime() !== start.getTime() ||
    existing.endTime.getTime() !== end.getTime() ||
    hasScalarChanged(existing.name, event.name) ||
    hasScalarChanged(existing.track, event.track) ||
    hasScalarChanged(existing.trackConfig, event.trackConfig) ||
    hasScalarChanged(existing.iracingTrackId, incomingIracingTrackId) ||
    hasScalarChanged(existing.description, event.description) ||
    hasScalarChanged(existing.licenseGroup, event.licenseGroup) ||
    hasScalarChanged(existing.tempValue, event.tempValue) ||
    hasScalarChanged(existing.tempUnits, event.tempUnits) ||
    hasScalarChanged(existing.relHumidity, event.relHumidity) ||
    hasScalarChanged(existing.skies, event.skies) ||
    hasScalarChanged(existing.precipChance, event.precipChance) ||
    hasScalarChanged(existing.durationMins, event.durationMins) ||
    hasScalarChanged(existing.raceWeekNum, event.raceWeekNum) ||
    hasScalarChanged(existing.seriesId, event.seriesId) ||
    hasScalarChanged(existing.seasonId, event.seasonId) ||
    hasScalarChanged(existing.sportingRuleset, event.sportingRuleset)
  )
}

export function hasRacerStatsChanged(existing: RacerStatsSnapshot, lic: IRacingLicense): boolean {
  return (
    existing.category !== lic.category ||
    existing.irating !== (lic.irating || 0) ||
    existing.licenseLevel !== lic.licenseLevel ||
    existing.licenseGroup !== lic.groupId ||
    existing.safetyRating !== lic.safetyRating ||
    existing.cpi !== lic.cpi ||
    existing.ttRating !== lic.ttRating ||
    existing.mprNumRaces !== lic.mprNumRaces ||
    existing.color !== lic.color ||
    existing.groupName !== lic.groupName
  )
}

export function haveTeamRolesChanged(
  existingRoles:
    ReadonlyArray<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }> | undefined,
  desiredRoles: ReadonlyArray<{ teamMemberId: string; isOwner: boolean; isAdmin: boolean }>
): boolean {
  if (!existingRoles) return true
  if (existingRoles.length !== desiredRoles.length) return true

  const existingByMemberId = new Map(existingRoles.map((r) => [r.teamMemberId, r]))
  for (const desired of desiredRoles) {
    const current = existingByMemberId.get(desired.teamMemberId)
    if (!current || current.isOwner !== desired.isOwner || current.isAdmin !== desired.isAdmin) {
      return true
    }
  }
  return false
}

export function buildUsersByCustomerId(
  users: ReadonlyArray<{ id: string; iracingCustomerId: number | null }>
): Map<number, string[]> {
  const byCustId = new Map<number, string[]>()
  for (const user of users) {
    if (user.iracingCustomerId === null) continue
    const list = byCustId.get(user.iracingCustomerId)
    if (list) {
      list.push(user.id)
    } else {
      byCustId.set(user.iracingCustomerId, [user.id])
    }
  }
  return byCustId
}

export function deduplicateCarClasses(externalCarClasses: readonly IRacingCarClass[]): {
  uniqueByExternalId: Map<number, IRacingCarClass>
  carClassNameByExternalId: Map<number, string>
} {
  // Deduplicate by carClassId (last entry wins, matching sequential upsert semantics)
  const uniqueByExternalId = new Map<number, IRacingCarClass>()
  const carClassNameByExternalId = new Map<number, string>()
  for (const carClass of externalCarClasses) {
    uniqueByExternalId.set(carClass.carClassId, carClass)
    carClassNameByExternalId.set(
      carClass.carClassId,
      getCarClassDisplayName({ shortName: carClass.shortName, name: carClass.name })
    )
  }
  return { uniqueByExternalId, carClassNameByExternalId }
}

export function planCarClassSyncFromMap(
  uniqueByExternalId: Map<number, IRacingCarClass>,
  initialCarClassNames: ReadonlyMap<number, string>,
  existingRows: readonly ExistingCarClassRow[]
): CarClassSyncPlan {
  const carClassNameByExternalId = new Map(initialCarClassNames)
  const carClassMap = new Map<number, string>()
  const existingByExternalId = new Map(existingRows.map((row) => [row.externalId, row]))

  const toCreate: IRacingCarClass[] = []
  const toUpdate: IRacingCarClass[] = []
  let unchangedCount = 0

  for (const carClass of uniqueByExternalId.values()) {
    const existing = existingByExternalId.get(carClass.carClassId)
    if (!existing) {
      toCreate.push(carClass)
    } else {
      carClassNameByExternalId.set(
        carClass.carClassId,
        getCarClassDisplayName({
          alias: existing.alias,
          shortName: carClass.shortName,
          name: carClass.name,
        })
      )
      if (existing.name === carClass.name && existing.shortName === carClass.shortName) {
        carClassMap.set(carClass.carClassId, existing.id)
        unchangedCount += 1
      } else {
        toUpdate.push(carClass)
      }
    }
  }

  return {
    uniqueByExternalId,
    carClassMap,
    carClassNameByExternalId,
    toCreate,
    toUpdate,
    unchangedCount,
  }
}

export function planCarClassSync(
  externalCarClasses: readonly IRacingCarClass[],
  existingRows: readonly ExistingCarClassRow[]
): CarClassSyncPlan {
  const { uniqueByExternalId, carClassNameByExternalId } = deduplicateCarClasses(externalCarClasses)
  return planCarClassSyncFromMap(uniqueByExternalId, carClassNameByExternalId, existingRows)
}

export function reconcileCreatedCarClasses(
  toCreate: readonly IRacingCarClass[],
  createdRows: readonly ExistingCarClassRow[],
  carClassMap: ReadonlyMap<number, string>,
  carClassNameByExternalId: ReadonlyMap<number, string>,
  existingToUpdate: readonly IRacingCarClass[]
): {
  carClassMap: Map<number, string>
  carClassNameByExternalId: Map<number, string>
  toUpdate: IRacingCarClass[]
  createdCount: number
} {
  const nextCarClassMap = new Map(carClassMap)
  const nextNameByExternalId = new Map(carClassNameByExternalId)
  const nextToUpdate = [...existingToUpdate]
  const createdByExternalId = new Map(createdRows.map((row) => [row.externalId, row]))
  let createdCount = 0

  for (const carClass of toCreate) {
    const row = createdByExternalId.get(carClass.carClassId)
    if (row) {
      nextNameByExternalId.set(
        carClass.carClassId,
        getCarClassDisplayName({
          alias: row.alias,
          shortName: carClass.shortName,
          name: carClass.name,
        })
      )
    }
    if (!row || row.name !== carClass.name || row.shortName !== carClass.shortName) {
      // Reconcile if concurrently inserted with stale fields or concurrently deleted
      nextToUpdate.push(carClass)
    } else {
      nextCarClassMap.set(carClass.carClassId, row.id)
      createdCount += 1
    }
  }

  return {
    carClassMap: nextCarClassMap,
    carClassNameByExternalId: nextNameByExternalId,
    toUpdate: nextToUpdate,
    createdCount,
  }
}

export function deduplicateTeamMemberInputs(
  members: readonly TeamMemberInput[]
): Map<number, TeamMemberInput> {
  // Deduplicate by custId (last entry wins, matching sequential upsert semantics)
  const uniqueByCustId = new Map<number, TeamMemberInput>()
  for (const member of members) {
    uniqueByCustId.set(member.custId, member)
  }
  return uniqueByCustId
}

export function planTeamMemberRecordsSyncFromMap(
  uniqueByCustId: Map<number, TeamMemberInput>,
  existingRows: readonly TeamMemberRecord[]
): TeamMemberRecordsSyncPlan {
  const resolvedByCustId = new Map<number, TeamMemberRecord>()
  const existingByCustId = new Map(existingRows.map((row) => [row.custId, row]))

  const toCreate: TeamMemberInput[] = []
  const toUpdate: TeamMemberInput[] = []

  for (const member of uniqueByCustId.values()) {
    const existing = existingByCustId.get(member.custId)
    if (!existing) {
      toCreate.push(member)
    } else if (existing.displayName === member.displayName) {
      resolvedByCustId.set(member.custId, existing)
    } else {
      toUpdate.push(member)
    }
  }

  return {
    uniqueByCustId,
    resolvedByCustId,
    toCreate,
    toUpdate,
  }
}

export function planTeamMemberRecordsSync(
  members: readonly TeamMemberInput[],
  existingRows: readonly TeamMemberRecord[]
): TeamMemberRecordsSyncPlan {
  return planTeamMemberRecordsSyncFromMap(deduplicateTeamMemberInputs(members), existingRows)
}

export function reconcileCreatedTeamMembers(
  toCreate: readonly TeamMemberInput[],
  createdRows: readonly TeamMemberRecord[],
  resolvedByCustId: ReadonlyMap<number, TeamMemberRecord>,
  existingToUpdate: readonly TeamMemberInput[]
): {
  resolvedByCustId: Map<number, TeamMemberRecord>
  toUpdate: TeamMemberInput[]
} {
  const nextResolved = new Map(resolvedByCustId)
  const nextToUpdate = [...existingToUpdate]
  const createdByCustId = new Map(createdRows.map((row) => [row.custId, row]))

  for (const member of toCreate) {
    const row = createdByCustId.get(member.custId)
    if (!row || row.displayName !== member.displayName) {
      nextToUpdate.push(member)
    } else {
      nextResolved.set(member.custId, row)
    }
  }

  return {
    resolvedByCustId: nextResolved,
    toUpdate: nextToUpdate,
  }
}

export function planTeamMembershipDiff(
  teamId: string,
  uniqueMembers: readonly IRacingTeamMember[],
  teamMemberByCustId: ReadonlyMap<number, TeamMemberRecord>,
  usersByCustId: ReadonlyMap<number, string[]>,
  existingTeam?: ExistingTeamSnapshot
): TeamMembershipDiffPlan {
  const resolvedMembers: TeamMemberRecord[] = []
  for (const member of uniqueMembers) {
    const record = teamMemberByCustId.get(member.custId)
    if (record) {
      resolvedMembers.push(record)
    }
  }

  const desiredTeamMemberIds = resolvedMembers.map((tm) => tm.id)

  const matchingUserIdSet = new Set<string>()
  for (const member of uniqueMembers) {
    const userIds = usersByCustId.get(member.custId)
    if (userIds) {
      for (const userId of userIds) {
        matchingUserIdSet.add(userId)
      }
    }
  }
  const desiredUserIds = Array.from(matchingUserIdSet)

  const roleByCustId = new Map(
    uniqueMembers.map((m) => [m.custId, { isOwner: m.owner || false, isAdmin: m.admin || false }])
  )
  const desiredRoles: DesiredTeamRole[] = resolvedMembers.map((tm) => {
    const role = roleByCustId.get(tm.custId)
    return {
      teamMemberId: tm.id,
      teamId,
      isOwner: role?.isOwner ?? false,
      isAdmin: role?.isAdmin ?? false,
    }
  })

  const teamMembersChanged =
    !existingTeam ||
    !Array.isArray(existingTeam.teamMembers) ||
    !hasSameStringSet(
      existingTeam.teamMembers.map((m) => m.id),
      desiredTeamMemberIds
    )

  const enrolledUsersChanged =
    !existingTeam ||
    !Array.isArray(existingTeam.members) ||
    !hasSameStringSet(
      existingTeam.members.map((u) => u.id),
      desiredUserIds
    )

  const rolesChanged = haveTeamRolesChanged(existingTeam?.roles, desiredRoles)

  return {
    memberCount: uniqueMembers.length,
    desiredTeamMemberIds,
    desiredUserIds,
    desiredRoles,
    teamMembersChanged,
    enrolledUsersChanged,
    rolesChanged,
    hasChanges: teamMembersChanged || enrolledUsersChanged || rolesChanged,
  }
}

export function planUserStatsSync(
  displayName: string,
  existingIracingName: string | null | undefined,
  licenses: readonly IRacingLicense[],
  existingStatsMap: ReadonlyMap<number, RacerStatsSnapshot>
): UserStatsSyncPlan {
  const shouldUpdateName = existingIracingName === undefined || existingIracingName !== displayName
  const changedLicenses = licenses.filter((lic) => {
    const existing = existingStatsMap.get(lic.categoryId)
    return !existing || hasRacerStatsChanged(existing, lic)
  })

  return {
    shouldUpdateName,
    changedLicenses,
    totalLicenses: licenses.length,
    hasChanges: shouldUpdateName || changedLicenses.length > 0,
  }
}

export function planTeamSyncCooldown(
  now: number,
  lastTeamSyncCompletedAt: number | null,
  cooldownMs: number
): TeamSyncCooldownDecision {
  if (lastTeamSyncCompletedAt === null) {
    return { skip: false }
  }
  const elapsedMs = now - lastTeamSyncCompletedAt
  if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000))
    return {
      skip: true,
      retryAfterSeconds,
      lastSyncedAt: new Date(lastTeamSyncCompletedAt).toISOString(),
    }
  }
  return { skip: false }
}
