import { RegistrationOutcome, type RaceResultSource } from '@/lib/generated/prisma/enums'
import { getLicenseLevelFromName } from '@/lib/utils'
import {
  DEFAULT_ROLLING_WINDOW,
  ROLLING_WINDOW_OPTIONS,
  buildResultsTimeframeHref,
  getIracingSeasonOption,
  getRollingCutoffDate,
  getRollingWindowOption,
  matchesResultsTimeframe,
  normalizeRollingWindowParam,
  normalizeSeasonParam,
  resolveResultsTimeframeFilter,
  subtractUtcMonths,
  type ResolvedResultsTimeframeFilter,
  type ResultsSeasonOption,
  type ResultsTimeframe,
  type ResultsTimeframeMatchFilter,
  type ResultsTimeframeRawSearchParams,
  type RollingWindowKey,
  type RollingWindowOption,
} from '@/lib/results-timeframe-utils'

export {
  DEFAULT_ROLLING_WINDOW,
  ROLLING_WINDOW_OPTIONS,
  buildResultsTimeframeHref,
  getIracingSeasonOption,
  getRollingCutoffDate,
  getRollingWindowOption,
  matchesResultsTimeframe,
  normalizeRollingWindowParam,
  normalizeSeasonParam,
  resolveResultsTimeframeFilter,
  subtractUtcMonths,
  type RollingWindowKey,
  type RollingWindowOption,
}

export type HallOfFameTimeframe = ResultsTimeframe

export type HallOfFameSeasonOption = ResultsSeasonOption

export interface HallOfFameRacerStat {
  categoryId: number
  groupName: string
  licenseGroup?: number
  safetyRating: number
  irating: number
}

export interface HallOfFameUserSummary {
  id: string
  name: string | null
  image: string | null
  iracingName?: string | null
  racerStats?: HallOfFameRacerStat[]
}

export interface HallOfFameParticipationInput {
  userId: string | null
  raceResultId: string
  subsessionId: number
  startTime: Date | string
  user: HallOfFameUserSummary | null
}

export interface HallOfFameStanding {
  userId: string
  displayName: string
  initials: string
  image: string | null
  points: number
  rank: number
  isTied: boolean
  rankLabel: string
  spotlightBadge: string
  lastRaceDate: Date
  primaryStats: HallOfFameRacerStat | null
}

export type ResolvedHallOfFameFilter = ResolvedResultsTimeframeFilter

export type HallOfFameRawSearchParams = ResultsTimeframeRawSearchParams

export const HALL_OF_FAME_PAGE_SIZE = 12

const IRACING_RESULT_BASE_URL = 'https://members-ng.iracing.com/web/racing/results-stats/results'

export function buildIRacingResultUrl(subsessionId: number): string {
  return `${IRACING_RESULT_BASE_URL}?subsessionid=${encodeURIComponent(String(subsessionId))}`
}

export function getDriverInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase()
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function selectPrimaryRacerStats(
  racerStats: HallOfFameRacerStat[] | undefined
): HallOfFameRacerStat | null {
  if (!racerStats || racerStats.length === 0) return null
  return (
    racerStats.find((s) => s.categoryId === 5) ||
    racerStats.find((s) => s.categoryId === 6) ||
    racerStats.find((s) => s.categoryId === 1) ||
    racerStats[0]
  )
}

export function resolveHallOfFameFilter(
  participations: HallOfFameParticipationInput[],
  rawParams: HallOfFameRawSearchParams = {},
  now: Date = new Date()
): ResolvedHallOfFameFilter {
  const registeredParticipations = participations.filter((entry) => entry.userId && entry.user)
  return resolveResultsTimeframeFilter(registeredParticipations, rawParams, now)
}

function getSafetyRatingLicenseRank(stats: HallOfFameRacerStat): number {
  if (
    typeof stats.licenseGroup === 'number' &&
    Number.isInteger(stats.licenseGroup) &&
    stats.licenseGroup > 0
  ) {
    return stats.licenseGroup
  }
  return getLicenseLevelFromName(stats.groupName) ?? 0
}

function compareSafetyRatingDesc(
  a: HallOfFameRacerStat | null,
  b: HallOfFameRacerStat | null
): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1

  const licenseDiff = getSafetyRatingLicenseRank(b) - getSafetyRatingLicenseRank(a)
  if (licenseDiff !== 0) return licenseDiff

  const srA = Number.isFinite(a.safetyRating) ? a.safetyRating : -1
  const srB = Number.isFinite(b.safetyRating) ? b.safetyRating : -1
  if (srB !== srA) return srB - srA

  return 0
}

/**
 * Computes participation standings (1 point per tracked race subsession for registered users).
 * Deliberately does NOT filter by lap count, finishing position, DNF, or disqualification.
 */
export function computeHallOfFameStandings(
  participations: HallOfFameParticipationInput[],
  filter: ResultsTimeframeMatchFilter,
  now?: Date
): HallOfFameStanding[] {
  interface UserAggregate {
    user: HallOfFameUserSummary
    subsessions: Set<number>
    lastRaceDate: Date
  }

  const windowKey = filter.selectedRollingWindow ?? DEFAULT_ROLLING_WINDOW
  const effectiveFilter: ResultsTimeframeMatchFilter =
    filter.timeframe === 'rolling'
      ? {
          ...filter,
          selectedRollingWindow: windowKey,
          rollingCutoff: now
            ? getRollingCutoffDate(windowKey, now)
            : (filter.rollingCutoff ?? getRollingCutoffDate(windowKey, new Date())),
        }
      : filter

  const aggregates = new Map<string, UserAggregate>()

  for (const entry of participations) {
    // Registered Race Team Planner users only
    if (!entry.userId || !entry.user) continue

    const start = entry.startTime instanceof Date ? entry.startTime : new Date(entry.startTime)
    if (Number.isNaN(start.getTime())) continue

    if (!matchesResultsTimeframe(start, effectiveFilter)) {
      continue
    }

    const existing = aggregates.get(entry.userId)
    if (existing) {
      existing.subsessions.add(entry.subsessionId)
      if (start.getTime() > existing.lastRaceDate.getTime()) {
        existing.lastRaceDate = start
      }
    } else {
      aggregates.set(entry.userId, {
        user: entry.user,
        subsessions: new Set([entry.subsessionId]),
        lastRaceDate: start,
      })
    }
  }

  const rows = Array.from(aggregates.entries())
    .map(([userId, agg]) => {
      const displayName = agg.user.name?.trim() || agg.user.iracingName?.trim() || 'Unknown Driver'
      return {
        userId,
        displayName,
        initials: getDriverInitials(displayName),
        image: agg.user.image,
        points: agg.subsessions.size,
        lastRaceDate: agg.lastRaceDate,
        primaryStats: selectPrimaryRacerStats(agg.user.racerStats),
      }
    })
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points
      const lastRaceDiff = b.lastRaceDate.getTime() - a.lastRaceDate.getTime()
      if (lastRaceDiff !== 0) return lastRaceDiff
      const safetyRatingDiff = compareSafetyRatingDesc(a.primaryStats, b.primaryStats)
      if (safetyRatingDiff !== 0) return safetyRatingDiff
      const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
        sensitivity: 'base',
      })
      if (nameCmp !== 0) return nameCmp
      const exactNameCmp = a.displayName.localeCompare(b.displayName)
      if (exactNameCmp !== 0) return exactNameCmp
      return a.userId.localeCompare(b.userId)
    })

  const pointFreq = new Map<number, number>()
  for (const row of rows) {
    pointFreq.set(row.points, (pointFreq.get(row.points) ?? 0) + 1)
  }

  let currentRank = 0
  let prevPoints: number | null = null

  return rows.map((row, idx) => {
    if (row.points !== prevPoints) {
      currentRank = idx + 1
      prevPoints = row.points
    }
    const isTied = (pointFreq.get(row.points) ?? 0) > 1
    return {
      ...row,
      rank: currentRank,
      isTied,
      rankLabel: isTied ? `=${currentRank}` : String(currentRank),
      spotlightBadge: isTied ? `=P${currentRank}` : `P${currentRank}`,
    }
  })
}

export interface VerifiedParticipationRecord {
  id: string
  raceResult: {
    id: string
    subsessionId: number
    raceId: string | null
    eventId: string | null
    teamId: string | null
    eventName: string
    trackName: string
    trackConfig: string | null
    carClassName: string
    teamName: string
    startTime: Date
    source: RaceResultSource
    team: {
      name: string
      alias: string | null
    } | null
    carClass: {
      shortName: string
      name: string
    } | null
  }
}

export interface VerifiedResultBadgeInfo {
  subsessionId: number
  iRacingResultUrl: string
  verifiedTeamName: string
  verifiedCarClassName: string
  teamSwapped: boolean
  source: RaceResultSource
}

export type MergedRegistrationItem<TReg> =
  | {
      kind: 'registration'
      key: string
      sortTime: Date
      registration: TReg
      verifiedResult: VerifiedResultBadgeInfo | null
    }
  | {
      kind: 'verified-only'
      key: string
      sortTime: Date
      eventId: string | null
      eventName: string
      trackName: string
      trackConfig: string | null
      startTime: Date
      carClassName: string
      teamName: string
      subsessionId: number
      iRacingResultUrl: string
      source: RaceResultSource
    }

export function mergeRegistrationsWithVerifiedResults<
  TReg extends {
    id: string
    raceId: string
    teamId: string | null
    race: { startTime: Date }
  },
>(
  registrations: TReg[],
  verifiedParticipations: VerifiedParticipationRecord[],
  sortOrder: 'asc' | 'desc'
): MergedRegistrationItem<TReg>[] {
  const verifiedByRaceId = new Map<string, VerifiedParticipationRecord[]>()
  for (const participation of verifiedParticipations) {
    const raceId = participation.raceResult.raceId
    if (!raceId) continue
    const list = verifiedByRaceId.get(raceId)
    if (list) {
      list.push(participation)
    } else {
      verifiedByRaceId.set(raceId, [participation])
    }
  }

  const consumedIds = new Set<string>()
  const items: MergedRegistrationItem<TReg>[] = []

  for (const reg of registrations) {
    const candidates = verifiedByRaceId.get(reg.raceId)
    const matched = candidates?.find((candidate) => !consumedIds.has(candidate.id))

    let verifiedResult: VerifiedResultBadgeInfo | null = null
    if (matched) {
      consumedIds.add(matched.id)
      const rr = matched.raceResult
      const verifiedTeamName = rr.team?.alias || rr.team?.name || rr.teamName
      const verifiedCarClassName = rr.carClass?.shortName || rr.carClassName
      const teamSwapped =
        rr.teamId !== null ? reg.teamId !== null && rr.teamId !== reg.teamId : reg.teamId !== null
      verifiedResult = {
        subsessionId: rr.subsessionId,
        iRacingResultUrl: buildIRacingResultUrl(rr.subsessionId),
        verifiedTeamName,
        verifiedCarClassName,
        teamSwapped,
        source: rr.source,
      }
    }

    items.push({
      kind: 'registration',
      key: `reg-${reg.id}`,
      sortTime: reg.race.startTime,
      registration: reg,
      verifiedResult,
    })
  }

  for (const participation of verifiedParticipations) {
    if (consumedIds.has(participation.id)) continue
    const rr = participation.raceResult
    items.push({
      kind: 'verified-only',
      key: `verified-${participation.id}`,
      sortTime: rr.startTime,
      eventId: rr.eventId,
      eventName: rr.eventName,
      trackName: rr.trackName,
      trackConfig: rr.trackConfig,
      startTime: rr.startTime,
      carClassName: rr.carClass?.shortName || rr.carClassName,
      teamName: rr.team?.alias || rr.team?.name || rr.teamName,
      subsessionId: rr.subsessionId,
      iRacingResultUrl: buildIRacingResultUrl(rr.subsessionId),
      source: rr.source,
    })
  }

  items.sort((a, b) => {
    const diff =
      sortOrder === 'desc'
        ? b.sortTime.getTime() - a.sortTime.getTime()
        : a.sortTime.getTime() - b.sortTime.getTime()
    if (diff !== 0) return diff
    return a.key.localeCompare(b.key)
  })

  return items
}

export interface CompletedRegistrationCountInput {
  raceId: string
  resultOutcome?: RegistrationOutcome | null
  eventId?: string | null
  race?: {
    eventId?: string | null
    startTime?: Date | string
  }
}

export interface QualifyingParticipationCountInput {
  raceResult: {
    id?: string
    subsessionId?: number
    raceId: string | null
    eventId?: string | null
    countsForParticipation?: boolean
  }
}

/**
 * Counts qualifying SRG team race finishes for `/roster`, strictly excluding
 * non-qualifying results (`SOLO_RACE`, `NO_SRG_TEAMMATE`), non-races (`DNS`,
 * `NO_TEAM_FORMED`), unfinalized `Pending Sync` registrations, and collapsed backup
 * timeslots while deduplicating matched registrations and counting standalone/imported
 * qualifying results.
 */
export function countCompletedEvents(
  completedRegistrations: ReadonlyArray<CompletedRegistrationCountInput>,
  verifiedParticipations: ReadonlyArray<QualifyingParticipationCountInput>
): number {
  const seenSubsessions = new Set<number>()
  const seenResultIds = new Set<string>()
  const coveredEventIds = new Set<string>()
  const coveredRaceIds = new Set<string>()
  let qualifyingCount = 0

  for (const participation of verifiedParticipations) {
    const rr = participation.raceResult
    if (rr.countsForParticipation === false) continue

    if (typeof rr.subsessionId === 'number') {
      if (seenSubsessions.has(rr.subsessionId)) continue
      seenSubsessions.add(rr.subsessionId)
    } else if (typeof rr.id === 'string') {
      if (seenResultIds.has(rr.id)) continue
      seenResultIds.add(rr.id)
    }

    qualifyingCount += 1
    if (rr.raceId) coveredRaceIds.add(rr.raceId)
    if (rr.eventId) coveredEventIds.add(rr.eventId)
  }

  // Fallback for VERIFIED registrations with no matching RaceResultDriver record
  // (e.g., partial mock fixtures), still collapsing multiple backup slots per event.
  for (const reg of completedRegistrations) {
    if (reg.resultOutcome !== RegistrationOutcome.VERIFIED) continue

    const eventId = reg.eventId ?? reg.race?.eventId ?? null
    if (coveredRaceIds.has(reg.raceId)) continue
    if (eventId && coveredEventIds.has(eventId)) continue

    qualifyingCount += 1
    coveredRaceIds.add(reg.raceId)
    if (eventId) coveredEventIds.add(eventId)
  }

  return qualifyingCount
}
