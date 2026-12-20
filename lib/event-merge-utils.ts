import {
  getRaceTeamThreads,
  isPlainRecord,
  normalizeTeamsSnapshot,
  setRaceTeamThreads,
  type NormalizedTeamsSnapshot,
} from './discord-thread-map'
import { resolveRaceWeekNum, resolveSeriesId } from './event-sync-matching'
import { normalizeTrackText } from './track-id-backfill'

export interface MergeRegistrationInput {
  id: string
  userId: string | null
  manualDriverId: string | null
  teamId: string | null
  carClassId: string
  driverName: string
  notes?: string | null
}

export interface MergeRaceInput {
  id: string
  startTime: Date | string
  endTime?: Date | string
  teamsAssigned?: boolean
  maxDriversPerTeam?: number | null
  teamAssignmentStrategy?: string
  registrations?: MergeRegistrationInput[]
}

export interface MergeCarClassInput {
  id: string
  externalId: number
  name: string
  shortName: string
}

export interface MergeEventInput {
  id: string
  name: string
  races: MergeRaceInput[]
  carClasses: MergeCarClassInput[]
  discordTeamsThreadId?: string | null
  discordTeamThreads?: unknown
}

export interface MergeDuplicateConflict {
  driverName: string
  driverKey: string
  sourceRaceId: string
  targetRaceId: string
  conflictType: 'source-target' | 'source-source'
}

export type DiscordEventThreadMergeStatus = 'carry-over' | 'preserve-target' | 'both-exist' | 'none'

export interface MergePreview {
  totalSourceRegistrations: number
  registrationsToMove: number
  duplicateConflicts: MergeDuplicateConflict[]
  duplicateCount: number
  unmappedRaceIds: string[]
  unmappedCarClassIds: string[]
  teamSettingsCarryOverCount: number
  discordEventThreadStatus: DiscordEventThreadMergeStatus
  discordTeamThreadsToCarryOver: number
  discordTeamThreadsColliding: number
  orphanCustomCarClasses: Array<{ id: string; name: string; shortName: string }>
}

function toTimestampMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

function normalizeClassLabel(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

/**
 * Maps each source race ID to the target race ID with minimum absolute time delta.
 * Tie-breaks by earliest target `startTime`, then lexicographically by target `id`.
 * Allows many-to-one mapping when multiple source races are closest to the same target race.
 */
export function computeDefaultRaceMapping(
  sourceRaces: Array<{ id: string; startTime: Date | string }>,
  targetRaces: Array<{ id: string; startTime: Date | string }>
): Record<string, string> {
  const mapping: Record<string, string> = {}

  if (targetRaces.length === 0) {
    for (const sourceRace of sourceRaces) {
      mapping[sourceRace.id] = ''
    }
    return mapping
  }

  const targetEntries = targetRaces.map((race) => ({
    id: race.id,
    startMs: toTimestampMs(race.startTime),
  }))

  for (const sourceRace of sourceRaces) {
    const sourceMs = toTimestampMs(sourceRace.startTime)
    let best = targetEntries[0]
    let bestDelta = Math.abs(best.startMs - sourceMs)

    for (let i = 1; i < targetEntries.length; i++) {
      const candidate = targetEntries[i]
      const candidateDelta = Math.abs(candidate.startMs - sourceMs)

      if (
        candidateDelta < bestDelta ||
        (candidateDelta === bestDelta &&
          (candidate.startMs < best.startMs ||
            (candidate.startMs === best.startMs && candidate.id.localeCompare(best.id) < 0)))
      ) {
        best = candidate
        bestDelta = candidateDelta
      }
    }

    mapping[sourceRace.id] = best.id
  }

  return mapping
}

/**
 * Computes default source-to-target car class mappings in strict priority order:
 * 1. Exact `id` match
 * 2. Exact `externalId` match (when `source.externalId >= 0`)
 * 3. Case-insensitive trimmed `shortName` match
 * 4. Case-insensitive trimmed `name` match or cross-match (`shortName` ↔ `name`)
 * 5. Single-class target fallback (`targetCarClasses.length === 1`)
 * 6. Unmapped (`''`) so the UI requires explicit admin selection
 */
export function computeDefaultCarClassMapping(
  sourceCarClasses: MergeCarClassInput[],
  targetCarClasses: MergeCarClassInput[]
): Record<string, string> {
  const mapping: Record<string, string> = {}

  for (const sourceClass of sourceCarClasses) {
    if (targetCarClasses.length === 0) {
      mapping[sourceClass.id] = ''
      continue
    }

    // 1. Exact id match
    const exactId = targetCarClasses.find((t) => t.id === sourceClass.id)
    if (exactId) {
      mapping[sourceClass.id] = exactId.id
      continue
    }

    // 2. Exact externalId match (only for non-negative synced iRacing externalIds)
    if (sourceClass.externalId >= 0) {
      const exactExternalId = targetCarClasses.find((t) => t.externalId === sourceClass.externalId)
      if (exactExternalId) {
        mapping[sourceClass.id] = exactExternalId.id
        continue
      }
    }

    const srcShort = normalizeClassLabel(sourceClass.shortName)
    const srcName = normalizeClassLabel(sourceClass.name)

    // 3. Case-insensitive trimmed shortName match
    if (srcShort) {
      const shortMatch = targetCarClasses.find((t) => normalizeClassLabel(t.shortName) === srcShort)
      if (shortMatch) {
        mapping[sourceClass.id] = shortMatch.id
        continue
      }
    }

    // 4. Case-insensitive trimmed name match or cross-match (shortName <-> name)
    const nameMatch = srcName
      ? targetCarClasses.find((t) => normalizeClassLabel(t.name) === srcName)
      : undefined
    if (nameMatch) {
      mapping[sourceClass.id] = nameMatch.id
      continue
    }

    const crossMatch = targetCarClasses.find((t) => {
      const targetShort = normalizeClassLabel(t.shortName)
      const targetName = normalizeClassLabel(t.name)
      return (
        (srcShort.length > 0 && targetName === srcShort) ||
        (srcName.length > 0 && targetShort === srcName)
      )
    })
    if (crossMatch) {
      mapping[sourceClass.id] = crossMatch.id
      continue
    }

    // 5. Single-class target fallback
    if (targetCarClasses.length === 1) {
      mapping[sourceClass.id] = targetCarClasses[0].id
      continue
    }

    // 6. Unmapped
    mapping[sourceClass.id] = ''
  }

  return mapping
}

function getDriverKey(
  reg: Pick<MergeRegistrationInput, 'userId' | 'manualDriverId'>
): string | null {
  if (reg.userId) return `user:${reg.userId}`
  if (reg.manualDriverId) return `manual:${reg.manualDriverId}`
  return null
}

/**
 * Computes a complete pre-merge preview for the UI: registrations to move,
 * duplicate driver conflicts (both source↔target and many-to-one source↔source),
 * race team settings carry-over, Discord threads carry-over, and orphan custom
 * negative-`externalId` car classes.
 */
export function computeMergePreview(
  sourceEvent: MergeEventInput,
  targetEvent: MergeEventInput,
  raceMapping: Record<string, string>,
  carClassMapping: Record<string, string>
): MergePreview {
  const targetRaceById = new Map(targetEvent.races.map((r) => [r.id, r]))
  const targetCarClassIds = new Set(targetEvent.carClasses.map((cc) => cc.id))

  const sortedSourceRaces = [...sourceEvent.races].sort((a, b) => {
    const diff = toTimestampMs(a.startTime) - toTimestampMs(b.startTime)
    return diff !== 0 ? diff : a.id.localeCompare(b.id)
  })

  const unmappedRaceIds: string[] = []
  for (const race of sortedSourceRaces) {
    const mapped = Object.hasOwn(raceMapping, race.id) ? raceMapping[race.id] : ''
    if (!mapped || !targetRaceById.has(mapped)) {
      unmappedRaceIds.push(race.id)
    }
  }

  // Distinct car class IDs across sourceEvent.carClasses AND all source registrations
  const requiredSourceClassIds = new Set<string>(sourceEvent.carClasses.map((cc) => cc.id))
  for (const race of sortedSourceRaces) {
    for (const reg of race.registrations ?? []) {
      requiredSourceClassIds.add(reg.carClassId)
    }
  }

  const unmappedCarClassIds: string[] = []
  for (const classId of requiredSourceClassIds) {
    const mapped = Object.hasOwn(carClassMapping, classId) ? carClassMapping[classId] : ''
    if (!mapped || !targetCarClassIds.has(mapped)) {
      unmappedCarClassIds.push(classId)
    }
  }

  // Track existing target drivers and live merged drivers per target race
  const existingTargetDriversByRace = new Map<string, Set<string>>()
  const liveDriversByTargetRace = new Map<string, Set<string>>()
  for (const targetRace of targetEvent.races) {
    const driverKeys = new Set<string>()
    for (const reg of targetRace.registrations ?? []) {
      const key = getDriverKey(reg)
      if (key) driverKeys.add(key)
    }
    existingTargetDriversByRace.set(targetRace.id, new Set(driverKeys))
    liveDriversByTargetRace.set(targetRace.id, driverKeys)
  }

  let totalSourceRegistrations = 0
  let registrationsToMove = 0
  const duplicateConflicts: MergeDuplicateConflict[] = []

  // Group mapped source races by target race to compute race-level settings carry-over
  const mappedSourceRacesByTargetId = new Map<string, MergeRaceInput[]>()

  for (const sourceRace of sortedSourceRaces) {
    const targetRaceId = Object.hasOwn(raceMapping, sourceRace.id) ? raceMapping[sourceRace.id] : ''
    const isValidTarget = Boolean(targetRaceId && targetRaceById.has(targetRaceId))
    if (isValidTarget) {
      const list = mappedSourceRacesByTargetId.get(targetRaceId) ?? []
      list.push(sourceRace)
      mappedSourceRacesByTargetId.set(targetRaceId, list)
    }

    for (const reg of sourceRace.registrations ?? []) {
      totalSourceRegistrations++
      if (!isValidTarget) continue

      const driverKey = getDriverKey(reg)
      const liveSet = liveDriversByTargetRace.get(targetRaceId)
      const targetExistingSet = existingTargetDriversByRace.get(targetRaceId)
      if (!liveSet || !targetExistingSet) continue

      if (driverKey && liveSet.has(driverKey)) {
        duplicateConflicts.push({
          driverName: reg.driverName,
          driverKey,
          sourceRaceId: sourceRace.id,
          targetRaceId,
          conflictType: targetExistingSet.has(driverKey) ? 'source-target' : 'source-source',
        })
      } else {
        if (driverKey) liveSet.add(driverKey)
        registrationsToMove++
      }
    }
  }

  let teamSettingsCarryOverCount = 0
  for (const [targetRaceId, mappedSources] of mappedSourceRacesByTargetId.entries()) {
    const targetRace = targetRaceById.get(targetRaceId)
    if (!targetRace) continue

    const carriesTeamsAssigned =
      !targetRace.teamsAssigned && mappedSources.some((r) => Boolean(r.teamsAssigned))
    const carriesMaxDrivers =
      targetRace.maxDriversPerTeam == null && mappedSources.some((r) => r.maxDriversPerTeam != null)

    if (carriesTeamsAssigned || carriesMaxDrivers) {
      teamSettingsCarryOverCount++
    }
  }

  const hasSourceEventThread = Boolean(sourceEvent.discordTeamsThreadId)
  const hasTargetEventThread = Boolean(targetEvent.discordTeamsThreadId)
  let discordEventThreadStatus: DiscordEventThreadMergeStatus = 'none'
  if (hasSourceEventThread && hasTargetEventThread) {
    discordEventThreadStatus = 'both-exist'
  } else if (hasSourceEventThread) {
    discordEventThreadStatus = 'carry-over'
  } else if (hasTargetEventThread) {
    discordEventThreadStatus = 'preserve-target'
  }

  // Count team threads carried over vs colliding across mapped races
  let discordTeamThreadsToCarryOver = 0
  let discordTeamThreadsColliding = 0
  const liveTeamThreadIdsByTargetRace = new Map<string, Set<string>>()

  for (const sourceRace of sortedSourceRaces) {
    const targetRaceId = Object.hasOwn(raceMapping, sourceRace.id) ? raceMapping[sourceRace.id] : ''
    if (!targetRaceId || !targetRaceById.has(targetRaceId)) continue

    const sourceThreads = getRaceTeamThreads(sourceEvent.discordTeamThreads, sourceRace.id)
    const teamIds = Object.keys(sourceThreads)
    if (teamIds.length === 0) continue

    let liveSet = liveTeamThreadIdsByTargetRace.get(targetRaceId)
    if (!liveSet) {
      liveSet = new Set(
        Object.keys(getRaceTeamThreads(targetEvent.discordTeamThreads, targetRaceId))
      )
      liveTeamThreadIdsByTargetRace.set(targetRaceId, liveSet)
    }

    for (const teamId of teamIds) {
      if (liveSet.has(teamId)) {
        discordTeamThreadsColliding++
      } else {
        liveSet.add(teamId)
        discordTeamThreadsToCarryOver++
      }
    }
  }

  const orphanCustomCarClasses = sourceEvent.carClasses
    .filter((cc) => cc.externalId < 0)
    .map((cc) => ({ id: cc.id, name: cc.name, shortName: cc.shortName }))

  return {
    totalSourceRegistrations,
    registrationsToMove,
    duplicateConflicts,
    duplicateCount: duplicateConflicts.length,
    unmappedRaceIds,
    unmappedCarClassIds,
    teamSettingsCarryOverCount,
    discordEventThreadStatus,
    discordTeamThreadsToCarryOver,
    discordTeamThreadsColliding,
    orphanCustomCarClasses,
  }
}

/**
 * Remaps and merges `Race.discordTeamsSnapshot` entries from one or more source races
 * into a target race snapshot. Remaps deduplicated registration IDs (`regIdRemap`) and
 * car class metadata (`carClassMapping` + `targetCarClassById`), then overlays target's
 * existing snapshot so future Discord roster diffs remain accurate.
 */
export function mergeRaceSnapshots(
  targetSnapshot: unknown,
  sourceSnapshots: unknown[],
  regIdRemap: Record<string, string>,
  carClassMapping: Record<string, string>,
  targetCarClassById: Map<string, { id: string; name: string; shortName: string }>
): NormalizedTeamsSnapshot | null {
  const normalizedTarget = normalizeTeamsSnapshot(targetSnapshot)
  const normalizedSources = sourceSnapshots
    .map((raw) => normalizeTeamsSnapshot(raw))
    .filter((snap): snap is NormalizedTeamsSnapshot => snap !== null)

  if (normalizedTarget === null && normalizedSources.length === 0) {
    return null
  }

  const merged: NormalizedTeamsSnapshot = {}

  for (const srcSnapshot of normalizedSources) {
    for (const [srcRegId, entry] of Object.entries(srcSnapshot)) {
      const finalRegId = Object.hasOwn(regIdRemap, srcRegId) ? regIdRemap[srcRegId] : srcRegId
      const mappedClassId =
        entry.carClassId && Object.hasOwn(carClassMapping, entry.carClassId)
          ? carClassMapping[entry.carClassId]
          : entry.carClassId
      const targetClass = mappedClassId ? targetCarClassById.get(mappedClassId) : undefined
      const mappedClassName = targetClass
        ? targetClass.shortName || targetClass.name
        : entry.carClassName

      const existing = Object.hasOwn(merged, finalRegId) ? merged[finalRegId] : undefined
      if (!existing) {
        merged[finalRegId] = {
          teamId: entry.teamId,
          driverName: entry.driverName,
          ...(mappedClassId !== undefined ? { carClassId: mappedClassId } : {}),
          ...(mappedClassName !== undefined ? { carClassName: mappedClassName } : {}),
        }
      } else {
        const useIncomingClass = !existing.teamId && Boolean(entry.teamId)
        merged[finalRegId] = {
          teamId: existing.teamId ?? entry.teamId,
          driverName: existing.driverName || entry.driverName,
          ...(useIncomingClass
            ? {
                ...(mappedClassId !== undefined ? { carClassId: mappedClassId } : {}),
                ...(mappedClassName !== undefined ? { carClassName: mappedClassName } : {}),
              }
            : {
                ...(existing.carClassId !== undefined ? { carClassId: existing.carClassId } : {}),
                ...(existing.carClassName !== undefined
                  ? { carClassName: existing.carClassName }
                  : {}),
              }),
        }
      }
    }
  }

  if (normalizedTarget) {
    for (const [regId, targetEntry] of Object.entries(normalizedTarget)) {
      const existingMerged = Object.hasOwn(merged, regId) ? merged[regId] : undefined
      if (existingMerged && !targetEntry.teamId && existingMerged.teamId) {
        merged[regId] = {
          teamId: existingMerged.teamId,
          driverName: targetEntry.driverName || existingMerged.driverName,
          ...(existingMerged.carClassId !== undefined
            ? { carClassId: existingMerged.carClassId }
            : targetEntry.carClassId !== undefined
              ? { carClassId: targetEntry.carClassId }
              : {}),
          ...(existingMerged.carClassName !== undefined
            ? { carClassName: existingMerged.carClassName }
            : targetEntry.carClassName !== undefined
              ? { carClassName: targetEntry.carClassName }
              : {}),
        }
      } else {
        merged[regId] = { ...targetEntry }
      }
    }
  }

  return merged
}

/**
 * Merges race-scoped `Event.discordTeamThreads` (`Record<raceId, Record<teamId, threadId>>`)
 * from `sourceRaw` into `targetRaw` using `raceMapping`.
 * Target wins on duplicate `(targetRaceId, teamId)`, while all non-colliding source team
 * threads and all untouched target race threads are preserved.
 */
export function mergeEventDiscordTeamThreads(
  targetRaw: unknown,
  sourceRaw: unknown,
  raceMapping: Record<string, string>
): Record<string, Record<string, string>> {
  let result: Record<string, Record<string, string>> = {}

  if (isPlainRecord(targetRaw)) {
    for (const existingRaceId of Object.keys(targetRaw)) {
      const raceThreads = getRaceTeamThreads(targetRaw, existingRaceId)
      if (Object.keys(raceThreads).length > 0) {
        result = setRaceTeamThreads(result, existingRaceId, raceThreads)
      }
    }
  }

  for (const [sourceRaceId, targetRaceId] of Object.entries(raceMapping)) {
    if (!targetRaceId) continue
    const sourceRaceThreads = getRaceTeamThreads(sourceRaw, sourceRaceId)
    if (Object.keys(sourceRaceThreads).length === 0) continue

    const currentTargetThreads = getRaceTeamThreads(result, targetRaceId)
    const combined: Record<string, string> = {
      ...sourceRaceThreads,
      ...currentTargetThreads,
    }
    result = setRaceTeamThreads(result, targetRaceId, combined)
  }

  return result
}

/**
 * Combines two optional registration notes fields without duplicating identical text.
 */
export function combineDistinctNotes(
  existingNotes: string | null | undefined,
  incomingNotes: string | null | undefined
): string | null {
  const existing = existingNotes?.trim() ?? ''
  const incoming = incomingNotes?.trim() ?? ''

  if (!existing && !incoming) return null
  if (!existing) return incoming
  if (!incoming) return existing
  if (existing === incoming) return existing

  const existingLines = existing.split('\n').map((line) => line.trim())
  if (existingLines.includes(incoming)) return existing

  return `${existing}\n${incoming}`
}

/**
 * Formats a concise human-readable time difference between a source race and a candidate
 * target race (e.g. `exact match`, `+2h`, `-30m`, `+1d 4h`).
 */
export function formatTimeDelta(sourceStart: Date | string, targetStart: Date | string): string {
  const diffMs = toTimestampMs(targetStart) - toTimestampMs(sourceStart)
  if (Number.isNaN(diffMs)) return ''

  const absMinutes = Math.round(Math.abs(diffMs) / 60_000)
  if (absMinutes === 0) return 'exact match'

  const sign = diffMs > 0 ? '+' : '-'
  const days = Math.floor(absMinutes / (60 * 24))
  const hours = Math.floor((absMinutes % (60 * 24)) / 60)
  const minutes = absMinutes % 60

  const parts: string[] = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0) parts.push(`${hours}h`)
  if (minutes > 0 && days === 0) parts.push(`${minutes}m`)

  return `${sign}${parts.join(' ')}`
}

export interface MergeDiscordThreadOption {
  threadId: string
  origin: 'source' | 'target'
  sourceRaceId?: string
  sourceRaceStartTime?: Date | string
}

export interface MergeDiscordTeamThreadGroup {
  /** Stable collision key: `${targetRaceId}:${teamId}` */
  key: string
  targetRaceId: string
  targetRaceStartTime?: Date | string
  teamId: string
  /** Candidate threads ordered source-first (earliest source race first), then target. */
  options: MergeDiscordThreadOption[]
  /** Default kept thread ID (earliest manual thread when present, otherwise target). */
  defaultKeptThreadId: string
  /** True when multiple distinct candidate threads exist for this (targetRaceId, teamId). */
  isCollision: boolean
}

export interface MergeDiscordThreadPlan {
  eventThread: {
    options: MergeDiscordThreadOption[]
    defaultKeptThreadId: string | null
    isCollision: boolean
  }
  teamThreads: MergeDiscordTeamThreadGroup[]
}

export interface DroppedEventThreadRecord {
  droppedThreadId: string
  keptThreadId: string
}

export interface DroppedTeamThreadRecord {
  targetRaceId: string
  teamId: string
  droppedThreadId: string
  keptThreadId: string
}

export interface ResolvedDiscordThreadSelections {
  keptEventThreadId: string | null
  droppedEventThreads: DroppedEventThreadRecord[]
  mergedTeamThreads: Record<string, Record<string, string>>
  droppedTeamThreads: DroppedTeamThreadRecord[]
  invalidSelectionError?: string
}

export function buildTeamThreadCollisionKey(targetRaceId: string, teamId: string): string {
  return `${targetRaceId}:${teamId}`
}

export interface MergeDiscordThreadEventInput {
  races: Array<{ id: string; startTime: Date | string }>
  discordTeamsThreadId?: string | null
  discordTeamThreads?: unknown
}

/**
 * Computes all Discord threads involved in merging `sourceEvent` into `targetEvent`
 * under `raceMapping`, identifying colliding threads and ordering options manual-first
 * so manual event threads are the default when collisions occur.
 */
export function computeDiscordThreadPlan(
  sourceEvent: MergeDiscordThreadEventInput,
  targetEvent: MergeDiscordThreadEventInput,
  raceMapping: Record<string, string>
): MergeDiscordThreadPlan {
  const eventOptions: MergeDiscordThreadOption[] = []
  const seenEventThreadIds = new Set<string>()

  if (sourceEvent.discordTeamsThreadId) {
    seenEventThreadIds.add(sourceEvent.discordTeamsThreadId)
    eventOptions.push({ threadId: sourceEvent.discordTeamsThreadId, origin: 'source' })
  }
  if (
    targetEvent.discordTeamsThreadId &&
    !seenEventThreadIds.has(targetEvent.discordTeamsThreadId)
  ) {
    seenEventThreadIds.add(targetEvent.discordTeamsThreadId)
    eventOptions.push({ threadId: targetEvent.discordTeamsThreadId, origin: 'target' })
  }

  const targetRaceById = new Map(targetEvent.races.map((r) => [r.id, r]))
  const sortedSourceRaces = [...sourceEvent.races].sort((a, b) => {
    const diff = toTimestampMs(a.startTime) - toTimestampMs(b.startTime)
    return diff !== 0 ? diff : a.id.localeCompare(b.id)
  })

  const groupMap = new Map<
    string,
    {
      targetRaceId: string
      targetRaceStartTime?: Date | string
      teamId: string
      options: MergeDiscordThreadOption[]
      seenThreadIds: Set<string>
    }
  >()

  const getOrCreateGroup = (targetRaceId: string, teamId: string) => {
    const key = buildTeamThreadCollisionKey(targetRaceId, teamId)
    let group = groupMap.get(key)
    if (!group) {
      group = {
        targetRaceId,
        targetRaceStartTime: targetRaceById.get(targetRaceId)?.startTime,
        teamId,
        options: [],
        seenThreadIds: new Set<string>(),
      }
      groupMap.set(key, group)
    }
    return group
  }

  // 1. Add source team threads first (earliest source timeslot first -> default winner)
  for (const sourceRace of sortedSourceRaces) {
    const targetRaceId = Object.hasOwn(raceMapping, sourceRace.id) ? raceMapping[sourceRace.id] : ''
    if (!targetRaceId || !targetRaceById.has(targetRaceId)) continue

    const sourceThreads = getRaceTeamThreads(sourceEvent.discordTeamThreads, sourceRace.id)
    for (const [teamId, threadId] of Object.entries(sourceThreads)) {
      const group = getOrCreateGroup(targetRaceId, teamId)
      if (!group.seenThreadIds.has(threadId)) {
        group.seenThreadIds.add(threadId)
        group.options.push({
          threadId,
          origin: 'source',
          sourceRaceId: sourceRace.id,
          sourceRaceStartTime: sourceRace.startTime,
        })
      }
    }
  }

  // 2. Add target team threads (including any untouched target races)
  const targetRaceIds = new Set<string>(targetEvent.races.map((r) => r.id))
  if (isPlainRecord(targetEvent.discordTeamThreads)) {
    for (const raceId of Object.keys(targetEvent.discordTeamThreads)) {
      targetRaceIds.add(raceId)
    }
  }

  for (const targetRaceId of targetRaceIds) {
    const targetThreads = getRaceTeamThreads(targetEvent.discordTeamThreads, targetRaceId)
    for (const [teamId, threadId] of Object.entries(targetThreads)) {
      const group = getOrCreateGroup(targetRaceId, teamId)
      if (!group.seenThreadIds.has(threadId)) {
        group.seenThreadIds.add(threadId)
        group.options.push({
          threadId,
          origin: 'target',
        })
      }
    }
  }

  const teamThreads: MergeDiscordTeamThreadGroup[] = Array.from(groupMap.entries())
    .map(([key, group]) => ({
      key,
      targetRaceId: group.targetRaceId,
      targetRaceStartTime: group.targetRaceStartTime,
      teamId: group.teamId,
      options: group.options,
      defaultKeptThreadId: group.options[0].threadId,
      isCollision: group.options.length > 1,
    }))
    .sort((a, b) => {
      const timeA = a.targetRaceStartTime
        ? toTimestampMs(a.targetRaceStartTime)
        : Number.MAX_SAFE_INTEGER
      const timeB = b.targetRaceStartTime
        ? toTimestampMs(b.targetRaceStartTime)
        : Number.MAX_SAFE_INTEGER
      if (timeA !== timeB) return timeA - timeB
      const raceCmp = a.targetRaceId.localeCompare(b.targetRaceId)
      if (raceCmp !== 0) return raceCmp
      return a.teamId.localeCompare(b.teamId)
    })

  return {
    eventThread: {
      options: eventOptions,
      defaultKeptThreadId: eventOptions[0]?.threadId ?? null,
      isCollision: eventOptions.length > 1,
    },
    teamThreads,
  }
}

/**
 * Validates optional user-selected kept thread IDs against `plan` and produces the final
 * `Event.discordTeamsThreadId`, `Event.discordTeamThreads`, and dropped-thread lists.
 */
export function resolveDiscordThreadSelections(
  plan: MergeDiscordThreadPlan,
  choices?: {
    keptEventThreadId?: string
    keptTeamThreadIds?: Record<string, string>
  }
): ResolvedDiscordThreadSelections {
  let keptEventThreadId = plan.eventThread.defaultKeptThreadId
  if (choices?.keptEventThreadId) {
    const valid = plan.eventThread.options.some((opt) => opt.threadId === choices.keptEventThreadId)
    if (!valid) {
      return {
        keptEventThreadId: null,
        droppedEventThreads: [],
        mergedTeamThreads: {},
        droppedTeamThreads: [],
        invalidSelectionError:
          'Selected event Discord thread does not match either event. Please reload and retry.',
      }
    }
    keptEventThreadId = choices.keptEventThreadId
  }

  const droppedEventThreads: DroppedEventThreadRecord[] = []
  if (keptEventThreadId) {
    for (const opt of plan.eventThread.options) {
      if (opt.threadId !== keptEventThreadId) {
        droppedEventThreads.push({
          droppedThreadId: opt.threadId,
          keptThreadId: keptEventThreadId,
        })
      }
    }
  }

  const groupByKey = new Map(plan.teamThreads.map((g) => [g.key, g]))
  if (choices?.keptTeamThreadIds) {
    for (const [key, selectedThreadId] of Object.entries(choices.keptTeamThreadIds)) {
      const group = groupByKey.get(key)
      if (!group || !group.options.some((opt) => opt.threadId === selectedThreadId)) {
        return {
          keptEventThreadId: null,
          droppedEventThreads: [],
          mergedTeamThreads: {},
          droppedTeamThreads: [],
          invalidSelectionError:
            'One or more selected team Discord threads do not match the mapped events. Please reload and retry.',
        }
      }
    }
  }

  let mergedTeamThreads: Record<string, Record<string, string>> = {}
  const droppedTeamThreads: DroppedTeamThreadRecord[] = []

  for (const group of plan.teamThreads) {
    const explicit =
      choices?.keptTeamThreadIds && Object.hasOwn(choices.keptTeamThreadIds, group.key)
        ? choices.keptTeamThreadIds[group.key]
        : undefined
    const keptThreadId = explicit ?? group.defaultKeptThreadId

    const currentRaceThreads = getRaceTeamThreads(mergedTeamThreads, group.targetRaceId)
    currentRaceThreads[group.teamId] = keptThreadId
    mergedTeamThreads = setRaceTeamThreads(
      mergedTeamThreads,
      group.targetRaceId,
      currentRaceThreads
    )

    for (const opt of group.options) {
      if (opt.threadId !== keptThreadId) {
        droppedTeamThreads.push({
          targetRaceId: group.targetRaceId,
          teamId: group.teamId,
          droppedThreadId: opt.threadId,
          keptThreadId,
        })
      }
    }
  }

  return {
    keptEventThreadId,
    droppedEventThreads,
    mergedTeamThreads,
    droppedTeamThreads,
  }
}

/**
 * Returns true only when an event merge involves at least one kept or dropped
 * Discord event or team thread that requires a post-merge Discord refresh.
 * Non-Discord event metadata carryover (such as pin state or sporting ruleset)
 * never triggers Discord notifications or thread updates.
 */
export function shouldRefreshDiscordThreadsAfterMerge(
  resolution: Pick<
    ResolvedDiscordThreadSelections,
    'keptEventThreadId' | 'mergedTeamThreads' | 'droppedEventThreads' | 'droppedTeamThreads'
  >
): boolean {
  return (
    Boolean(resolution.keptEventThreadId) ||
    Object.keys(resolution.mergedTeamThreads).length > 0 ||
    resolution.droppedEventThreads.length > 0 ||
    resolution.droppedTeamThreads.length > 0
  )
}

export interface SyncedEventDuplicateCandidate {
  id: string
  name: string
  track: string
  trackConfig?: string | null
  startTime: string | Date
  endTime: string | Date
  externalId: string | null
  seriesId?: number | null
  raceWeekNum?: number | null
}

const DUPLICATE_SYNCED_EVENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

function normalizeDuplicateEventName(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Flags synced events (`externalId !== null`) that are likely duplicates caused by
 * iRacing republishing a season/series or two synced events representing the same race.
 * Events are flagged when they share the same normalized `track`, sit within 3 days
 * (or overlap), AND share either `(seriesId, normalizedRaceWeekNum)` or normalized `name`.
 */
export function identifyLikelyDuplicateSyncedEventIds(
  events: readonly SyncedEventDuplicateCandidate[]
): Set<string> {
  const normalized = events
    .filter((ev) => typeof ev.externalId === 'string' && ev.externalId.trim().length > 0)
    .map((ev) => {
      const startMs = new Date(ev.startTime).getTime()
      const endMs = Math.max(startMs, new Date(ev.endTime).getTime())
      return {
        id: ev.id,
        startMs,
        endMs,
        seriesId: resolveSeriesId({ seriesId: ev.seriesId ?? null, externalId: ev.externalId }),
        week: resolveRaceWeekNum({
          raceWeekNum: ev.raceWeekNum ?? null,
          externalId: ev.externalId,
        }),
        normName: normalizeDuplicateEventName(ev.name),
        normTrack: normalizeTrackText(ev.track),
      }
    })
    .filter((entry) => Number.isFinite(entry.startMs) && Number.isFinite(entry.endMs))

  const flagged = new Set<string>()
  for (let i = 0; i < normalized.length; i++) {
    const a = normalized[i]
    for (let j = i + 1; j < normalized.length; j++) {
      const b = normalized[j]
      if (a.id === b.id) continue

      const withinWindow =
        a.startMs <= b.endMs + DUPLICATE_SYNCED_EVENT_WINDOW_MS &&
        b.startMs <= a.endMs + DUPLICATE_SYNCED_EVENT_WINDOW_MS
      if (!withinWindow) continue

      const sameNormalizedTrack = a.normTrack.length > 0 && a.normTrack === b.normTrack
      if (!sameNormalizedTrack) continue

      const matchesBySeriesWeek =
        a.seriesId !== null &&
        b.seriesId !== null &&
        a.seriesId === b.seriesId &&
        a.week !== null &&
        b.week !== null &&
        a.week === b.week
      const matchesByName = a.normName.length > 0 && a.normName === b.normName

      if (matchesBySeriesWeek || matchesByName) {
        flagged.add(a.id)
        flagged.add(b.id)
      }
    }
  }

  return flagged
}
