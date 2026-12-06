import type { Prisma } from '@/lib/generated/prisma/client'

export type NormalizedTeamsSnapshotEntry = {
  teamId: string | null
  driverName: string
  carClassId?: string
  carClassName?: string
}

export type NormalizedTeamsSnapshot = Record<string, NormalizedTeamsSnapshotEntry>

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isSafeObjectKey(key: string): boolean {
  return key.length > 0 && !UNSAFE_OBJECT_KEYS.has(key)
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Extracts a fresh cloned `Record<teamId, threadId>` map for a specific `raceId`
 * from `Event.discordTeamThreads` (`Record<raceId, Record<teamId, threadId>>`).
 */
export function getRaceTeamThreads(
  raw: Prisma.JsonValue | unknown,
  raceId: string
): Record<string, string> {
  if (!isPlainRecord(raw) || !isSafeObjectKey(raceId) || !Object.hasOwn(raw, raceId)) return {}
  const raceEntry = raw[raceId]
  if (!isPlainRecord(raceEntry)) return {}

  const result: Record<string, string> = {}
  for (const [teamId, threadId] of Object.entries(raceEntry)) {
    if (isSafeObjectKey(teamId) && typeof threadId === 'string' && threadId.length > 0) {
      result[teamId] = threadId
    }
  }
  return result
}

/**
 * Immutably returns a normalized `Record<raceId, Record<teamId, threadId>>` map
 * with `raceId` set to `threads`, or pruned when `threads` has no valid entries.
 */
export function setRaceTeamThreads(
  raw: Prisma.JsonValue | unknown,
  raceId: string,
  threads: Record<string, string>
): Record<string, Record<string, string>> {
  const next: Record<string, Record<string, string>> = {}

  if (isPlainRecord(raw)) {
    for (const existingRaceId of Object.keys(raw)) {
      if (!isSafeObjectKey(existingRaceId) || existingRaceId === raceId) continue
      const existingThreads = getRaceTeamThreads(raw, existingRaceId)
      if (Object.keys(existingThreads).length > 0) {
        next[existingRaceId] = existingThreads
      }
    }
  }

  if (!isSafeObjectKey(raceId)) {
    return next
  }

  const cleaned: Record<string, string> = {}
  for (const [teamId, threadId] of Object.entries(threads)) {
    if (isSafeObjectKey(teamId) && typeof threadId === 'string' && threadId.length > 0) {
      cleaned[teamId] = threadId
    }
  }

  if (Object.keys(cleaned).length > 0) {
    next[raceId] = cleaned
  }

  return next
}

export interface RaceTeamThreadLike {
  teamId: string
  discordThreadId?: string | null
}

/**
 * Resolves the `Record<teamId, threadId>` map for a single race, preferring canonical
 * `RaceTeam.discordThreadId` entries while falling back to legacy `Event.discordTeamThreads`
 * entries (e.g., emptied legacy team threads or rolling-deploy writes).
 */
export function resolveRaceTeamThreads(
  raceTeams: ReadonlyArray<RaceTeamThreadLike> | null | undefined,
  legacyEventThreads: Prisma.JsonValue | unknown,
  raceId: string
): Record<string, string> {
  const result = getRaceTeamThreads(legacyEventThreads, raceId)
  if (!raceTeams) return result

  for (const raceTeam of raceTeams) {
    if (
      isSafeObjectKey(raceTeam.teamId) &&
      typeof raceTeam.discordThreadId === 'string' &&
      raceTeam.discordThreadId.length > 0
    ) {
      result[raceTeam.teamId] = raceTeam.discordThreadId
    }
  }

  return result
}

/**
 * Builds a normalized `Record<raceId, Record<teamId, threadId>>` map combining
 * canonical `RaceTeam.discordThreadId` values across `races` with any legacy
 * `Event.discordTeamThreads` entries.
 */
export function buildEventTeamThreadsMap(
  races: ReadonlyArray<{ id: string; raceTeams?: ReadonlyArray<RaceTeamThreadLike> | null }>,
  legacyEventThreads: Prisma.JsonValue | unknown
): Record<string, Record<string, string>> {
  let result: Record<string, Record<string, string>> = {}

  if (isPlainRecord(legacyEventThreads)) {
    for (const existingRaceId of Object.keys(legacyEventThreads)) {
      const legacyRaceThreads = getRaceTeamThreads(legacyEventThreads, existingRaceId)
      if (Object.keys(legacyRaceThreads).length > 0) {
        result = setRaceTeamThreads(result, existingRaceId, legacyRaceThreads)
      }
    }
  }

  for (const race of races) {
    const merged = resolveRaceTeamThreads(race.raceTeams, result, race.id)
    if (Object.keys(merged).length > 0) {
      result = setRaceTeamThreads(result, race.id, merged)
    }
  }

  return result
}

/**
 * Normalizes `Race.discordTeamsSnapshot` (handling both current structured entries
 * and legacy `Record<registrationId, teamId | null>` entries).
 * Returns `null` when `raw` is not a plain object (e.g., `null` or `undefined`).
 */
export function normalizeTeamsSnapshot(
  raw: Prisma.JsonValue | unknown
): NormalizedTeamsSnapshot | null {
  if (!isPlainRecord(raw)) return null

  const normalized: NormalizedTeamsSnapshot = {}
  for (const [regId, entry] of Object.entries(raw)) {
    if (!isSafeObjectKey(regId)) continue
    if (typeof entry === 'string' || entry === null) {
      normalized[regId] = {
        teamId: entry,
        driverName: 'Driver',
      }
      continue
    }

    if (isPlainRecord(entry)) {
      const teamId = typeof entry.teamId === 'string' ? entry.teamId : null
      const driverName = typeof entry.driverName === 'string' ? entry.driverName : 'Driver'
      const carClassId = typeof entry.carClassId === 'string' ? entry.carClassId : undefined
      const carClassName = typeof entry.carClassName === 'string' ? entry.carClassName : undefined

      normalized[regId] = {
        teamId,
        driverName,
        ...(carClassId !== undefined ? { carClassId } : {}),
        ...(carClassName !== undefined ? { carClassName } : {}),
      }
    }
  }

  return normalized
}

/**
 * Extracts a `teamId -> carClassName` map from `Race.discordTeamsSnapshot`
 * so emptied team threads can preserve their last-known car class.
 */
export function extractSnapshotCarClassByTeamId(
  raw: Prisma.JsonValue | unknown
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!isPlainRecord(raw)) return result

  for (const entry of Object.values(raw)) {
    if (
      isPlainRecord(entry) &&
      typeof entry.teamId === 'string' &&
      isSafeObjectKey(entry.teamId) &&
      typeof entry.carClassName === 'string' &&
      entry.carClassName
    ) {
      result[entry.teamId] = entry.carClassName
    }
  }

  return result
}
