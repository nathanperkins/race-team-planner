import { getIracingSeasonInfo } from '@/lib/season-utils'
import type { RaceResultSource } from '@/lib/generated/prisma/enums'

export type HallOfFameTimeframe = 'all' | 'year' | 'season'

export interface HallOfFameSeasonOption {
  /** URL-friendly slug, e.g. "2026-S4" */
  key: string
  /** Human-readable label, e.g. "2026 S4" */
  label: string
  year: number
  quarter: number
}

export interface HallOfFameRacerStat {
  categoryId: number
  groupName: string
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
  gapToLeader: number
  rank: number
  isTied: boolean
  rankLabel: string
  spotlightBadge: string
  lastRaceDate: Date
  primaryStats: HallOfFameRacerStat | null
}

export interface ResolvedHallOfFameFilter {
  timeframe: HallOfFameTimeframe
  selectedYear: number | null
  selectedSeason: HallOfFameSeasonOption | null
  periodLabel: string
  availableYears: number[]
  availableSeasons: HallOfFameSeasonOption[]
}

export interface HallOfFameRawSearchParams {
  timeframe?: string | string[]
  year?: string | string[]
  season?: string | string[]
}

const SEASON_ANCHOR_MS = Date.UTC(2024, 11, 17, 0, 0, 0) // 2024-12-17T00:00:00Z = 2025 S1
const ANCHOR_YEAR = 2025
const ANCHOR_QUARTER = 1
const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000
const IRACING_RESULT_BASE_URL = 'https://members-ng.iracing.com/web/racing/results-stats/results'

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]
  return value
}

export function buildIRacingResultUrl(subsessionId: number): string {
  return `${IRACING_RESULT_BASE_URL}?subsessionid=${encodeURIComponent(String(subsessionId))}`
}

/**
 * Maps any race start timestamp to an iRacing season option (`YYYY S#`).
 * Delegates on/after the 2025 S1 anchor to `getIracingSeasonInfo`, and extrapolates
 * backwards in 13-week seasons for pre-anchor historical imports so they never throw.
 */
export function getIracingSeasonOption(date: Date | string): HallOfFameSeasonOption {
  const parsed = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid race start timestamp')
  }

  let seasonYear: number
  let seasonQuarter: number

  if (parsed.getTime() >= SEASON_ANCHOR_MS) {
    const info = getIracingSeasonInfo(parsed)
    seasonYear = info.seasonYear
    seasonQuarter = info.seasonQuarter
  } else {
    const diff = parsed.getTime() - SEASON_ANCHOR_MS
    const totalWeeks = Math.floor(diff / MS_PER_WEEK)
    const totalSeasons = Math.floor(totalWeeks / 13)
    const zeroBasedQuarter = ANCHOR_QUARTER - 1 + totalSeasons
    seasonYear = ANCHOR_YEAR + Math.floor(zeroBasedQuarter / 4)
    seasonQuarter = (((zeroBasedQuarter % 4) + 4) % 4) + 1
  }

  return {
    key: `${seasonYear}-S${seasonQuarter}`,
    label: `${seasonYear} S${seasonQuarter}`,
    year: seasonYear,
    quarter: seasonQuarter,
  }
}

export function normalizeSeasonParam(raw: string | undefined): string | null {
  if (!raw) return null
  const match = raw.trim().match(/^(\d{4})[\s-]+S([1-4])$/i)
  if (!match) return null
  return `${match[1]}-S${match[2]}`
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
  rawParams: HallOfFameRawSearchParams = {}
): ResolvedHallOfFameFilter {
  const yearSet = new Set<number>()
  const seasonMap = new Map<string, HallOfFameSeasonOption>()

  for (const entry of participations) {
    if (!entry.userId || !entry.user) continue
    const start = entry.startTime instanceof Date ? entry.startTime : new Date(entry.startTime)
    if (Number.isNaN(start.getTime())) continue

    yearSet.add(start.getUTCFullYear())
    const seasonOption = getIracingSeasonOption(start)
    seasonMap.set(seasonOption.key, seasonOption)
  }

  const availableYears = Array.from(yearSet).sort((a, b) => b - a)
  const availableSeasons = Array.from(seasonMap.values()).sort(
    (a, b) => b.year - a.year || b.quarter - a.quarter
  )

  const rawTimeframe = firstParam(rawParams.timeframe)?.toLowerCase()
  const timeframe: HallOfFameTimeframe =
    rawTimeframe === 'year' || rawTimeframe === 'season' ? rawTimeframe : 'all'

  if (timeframe === 'year') {
    const rawYear = firstParam(rawParams.year)
    const parsedYear = rawYear && /^\d{4}$/.test(rawYear.trim()) ? Number(rawYear.trim()) : null
    const selectedYear =
      parsedYear !== null && availableYears.includes(parsedYear)
        ? parsedYear
        : (availableYears[0] ?? null)

    return {
      timeframe,
      selectedYear,
      selectedSeason: null,
      periodLabel: selectedYear !== null ? String(selectedYear) : 'Year',
      availableYears,
      availableSeasons,
    }
  }

  if (timeframe === 'season') {
    const normalizedSeason = normalizeSeasonParam(firstParam(rawParams.season))
    const selectedSeason =
      (normalizedSeason
        ? availableSeasons.find((option) => option.key === normalizedSeason)
        : undefined) ??
      availableSeasons[0] ??
      null

    return {
      timeframe,
      selectedYear: null,
      selectedSeason,
      periodLabel: selectedSeason ? selectedSeason.label : 'iRacing Season',
      availableYears,
      availableSeasons,
    }
  }

  return {
    timeframe: 'all',
    selectedYear: null,
    selectedSeason: null,
    periodLabel: 'All-Time',
    availableYears,
    availableSeasons,
  }
}

/**
 * Computes participation standings (1 point per tracked race subsession for registered users).
 * Deliberately does NOT filter by lap count, finishing position, DNF, or disqualification.
 */
export function computeHallOfFameStandings(
  participations: HallOfFameParticipationInput[],
  filter: Pick<ResolvedHallOfFameFilter, 'timeframe' | 'selectedYear' | 'selectedSeason'>
): HallOfFameStanding[] {
  interface UserAggregate {
    user: HallOfFameUserSummary
    subsessions: Set<number>
    lastRaceDate: Date
  }

  const aggregates = new Map<string, UserAggregate>()

  for (const entry of participations) {
    // Registered Race Team Planner users only
    if (!entry.userId || !entry.user) continue

    const start = entry.startTime instanceof Date ? entry.startTime : new Date(entry.startTime)
    if (Number.isNaN(start.getTime())) continue

    if (filter.timeframe === 'year') {
      if (filter.selectedYear === null || start.getUTCFullYear() !== filter.selectedYear) {
        continue
      }
    } else if (filter.timeframe === 'season') {
      if (
        !filter.selectedSeason ||
        getIracingSeasonOption(start).key !== filter.selectedSeason.key
      ) {
        continue
      }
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

  const leaderPoints = rows[0]?.points ?? 0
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
      gapToLeader: leaderPoints - row.points,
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
      const teamSwapped = rr.teamId !== null ? rr.teamId !== reg.teamId : reg.teamId === null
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

/**
 * Counts total completed event entries for a driver using the exact same 1-to-1 `raceId`
 * matching rules as `mergeRegistrationsWithVerifiedResults`, so summary badges (e.g. `/roster`)
 * always match the row count rendered on `/users/[userId]/registrations?filter=completed`.
 */
export function countCompletedEvents(
  completedRegistrations: ReadonlyArray<{ raceId: string }>,
  verifiedParticipations: ReadonlyArray<{ raceResult: { raceId: string | null } }>
): number {
  const remainingByRaceId = new Map<string, number>()
  for (const reg of completedRegistrations) {
    remainingByRaceId.set(reg.raceId, (remainingByRaceId.get(reg.raceId) ?? 0) + 1)
  }

  let unmatchedVerifiedCount = 0
  for (const participation of verifiedParticipations) {
    const raceId = participation.raceResult.raceId
    const remaining = raceId ? (remainingByRaceId.get(raceId) ?? 0) : 0
    if (raceId && remaining > 0) {
      remainingByRaceId.set(raceId, remaining - 1)
    } else {
      unmatchedVerifiedCount++
    }
  }

  return completedRegistrations.length + unmatchedVerifiedCount
}
