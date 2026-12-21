import type {
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeamResultEntry,
} from '@/lib/iracing'
import {
  GENERIC_TRACK_TOKENS,
  MS_PER_MINUTE,
  RESULTS_WINDOW_AFTER_MINS,
  RESULTS_WINDOW_BEFORE_MINS,
} from './constants'
import { evaluateParticipationQualification } from './qualification'
import type {
  CandidateRace,
  EventTimeslotRef,
  MatchedTeamEntry,
  PlannerRaceMatchRef,
  RegisteredTeamRef,
} from './types'

/** Normalizes a track name for fuzzy comparison across manual and iRacing names. */
export function normalizeTrackName(trackName: string): string {
  return trackName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeTrackName(normalized: string): string[] {
  return normalized.length === 0 ? [] : normalized.split(' ')
}

function isTokenSubset(shorterTokens: readonly string[], longerSet: ReadonlySet<string>): boolean {
  if (shorterTokens.length === 0) return false
  let hasDistinctiveToken = false
  for (const token of shorterTokens) {
    if (!longerSet.has(token)) return false
    if (token.length >= 3 && !GENERIC_TRACK_TOKENS.has(token)) {
      hasDistinctiveToken = true
    }
  }
  return hasDistinctiveToken
}

/**
 * Checks whether an iRacing subsession track matches a planner manual Event track
 * (handling abbreviations such as "Spa" vs "Circuit de Spa-Francorchamps" or
 * "Daytona Road Course" vs "Daytona International Speedway" + "Road Course" config).
 */
export function doesTrackMatch(
  subsessionTrackName: string,
  eventTrackName: string,
  subsessionTrackConfig?: string | null
): boolean {
  const normSub = normalizeTrackName(subsessionTrackName)
  const normEvent = normalizeTrackName(eventTrackName)
  if (!normSub || !normEvent) return false
  if (normSub === normEvent) return true

  const subTokens = tokenizeTrackName(normSub)
  const eventTokens = tokenizeTrackName(normEvent)
  const subSet = new Set(subTokens)
  const eventSet = new Set(eventTokens)

  if (isTokenSubset(eventTokens, subSet) || isTokenSubset(subTokens, eventSet)) {
    return true
  }

  if (subsessionTrackConfig) {
    const combinedSub = normalizeTrackName(`${subsessionTrackName} ${subsessionTrackConfig}`)
    const combinedTokens = tokenizeTrackName(combinedSub)
    const combinedSet = new Set(combinedTokens)
    if (
      isTokenSubset(eventTokens, combinedSet) &&
      eventTokens.some((t) => subSet.has(t) && t.length >= 3 && !GENERIC_TRACK_TOKENS.has(t))
    ) {
      return true
    }
  }

  return false
}

/**
 * Checks duration compatibility between a manual planner Event and a discovered
 * subsession so unrelated daily sprint sessions cannot attach to endurance events.
 */
export function isDurationCompatible(
  eventDurationMins: number | null | undefined,
  subsessionDurationMins: number | null | undefined
): boolean {
  if (
    eventDurationMins == null ||
    eventDurationMins <= 0 ||
    subsessionDurationMins == null ||
    subsessionDurationMins <= 0
  ) {
    return true
  }
  const toleranceMins = Math.max(45, eventDurationMins * 0.5)
  return Math.abs(subsessionDurationMins - eventDurationMins) <= toleranceMins
}

export function isClosestRaceInEvent(
  targetRace: EventTimeslotRef,
  subsessionStartMs: number,
  eventRaces: readonly EventTimeslotRef[]
): boolean {
  const targetDelta = Math.abs(subsessionStartMs - targetRace.startTime.getTime())
  for (const other of eventRaces) {
    if (other.id === targetRace.id) continue
    const otherDelta = Math.abs(subsessionStartMs - other.startTime.getTime())
    if (otherDelta < targetDelta) return false
    if (
      otherDelta === targetDelta &&
      (other.startTime.getTime() < targetRace.startTime.getTime() ||
        (other.startTime.getTime() === targetRace.startTime.getTime() && other.id < targetRace.id))
    ) {
      return false
    }
  }
  return true
}

export function isWithinTimeslotWindow(subsessionStartMs: number, raceStartTime: Date): boolean {
  const minStartMs = raceStartTime.getTime() - RESULTS_WINDOW_BEFORE_MINS * MS_PER_MINUTE
  const maxStartMs = raceStartTime.getTime() + RESULTS_WINDOW_AFTER_MINS * MS_PER_MINUTE
  return subsessionStartMs >= minStartMs && subsessionStartMs <= maxStartMs
}

/**
 * Safety guard for linking a discovered subsession to a manual planner Event (`seriesId === null`).
 * Requires timeslot window match (`[-30m, +60m]`), closest race on event, normalized track match,
 * and compatible race duration when both durations are known.
 */
export function matchesManualEventGuards(
  subsession: {
    startTime: string
    trackName: string
    trackConfig?: string | null
    raceDurationMins: number | null
  },
  race: {
    id: string
    startTime: Date
    event: {
      track: string
      durationMins: number | null
    }
  },
  eventRaces: readonly EventTimeslotRef[]
): boolean {
  const subStartMs = new Date(subsession.startTime).getTime()
  if (Number.isNaN(subStartMs)) return false
  if (!isWithinTimeslotWindow(subStartMs, race.startTime)) return false
  if (!isClosestRaceInEvent(race, subStartMs, eventRaces)) return false
  if (!doesTrackMatch(subsession.trackName, race.event.track, subsession.trackConfig)) return false
  if (!isDurationCompatible(race.event.durationMins, subsession.raceDurationMins)) return false
  return true
}

export function toPlannerRaceMatchRefs(races: readonly CandidateRace[]): PlannerRaceMatchRef[] {
  return races.map((race) => ({
    id: race.id,
    startTime: race.startTime,
    endTime: race.endTime,
    event: {
      id: race.event.id,
      name: race.event.name,
      track: race.event.track ?? '',
      trackConfig: race.event.trackConfig ?? null,
      seriesId: race.event.seriesId,
      seasonId: race.event.seasonId,
      durationMins: race.event.durationMins,
      races:
        race.event.races && race.event.races.length > 0
          ? race.event.races.map((r) => ({ id: r.id, startTime: r.startTime }))
          : [{ id: race.id, startTime: race.startTime }],
    },
  }))
}

export function findMatchingPlannerRaceForSummary(
  summary: IRacingSeriesResultSummary,
  plannerRaces: readonly PlannerRaceMatchRef[]
): PlannerRaceMatchRef | null {
  const subStartMs = new Date(summary.startTime).getTime()
  if (Number.isNaN(subStartMs)) return null

  let bestSynced: { race: PlannerRaceMatchRef; delta: number } | null = null
  let bestManual: { race: PlannerRaceMatchRef; delta: number } | null = null

  for (const race of plannerRaces) {
    if (!isWithinTimeslotWindow(subStartMs, race.startTime)) continue
    if (!isClosestRaceInEvent(race, subStartMs, race.event.races)) continue
    const delta = Math.abs(subStartMs - race.startTime.getTime())

    if (race.event.seriesId !== null) {
      if (summary.seriesId > 0 && summary.seriesId !== race.event.seriesId) continue
      if (
        race.event.seasonId !== null &&
        summary.seasonId > 0 &&
        summary.seasonId !== race.event.seasonId
      ) {
        continue
      }
      if (!bestSynced || delta < bestSynced.delta) {
        bestSynced = { race, delta }
      }
    } else if (doesTrackMatch(summary.trackName, race.event.track, summary.trackConfig)) {
      if (!bestManual || delta < bestManual.delta) {
        bestManual = { race, delta }
      }
    }
  }

  return bestSynced?.race ?? bestManual?.race ?? null
}

export function findMatchingPlannerRaceForSubsession(
  subsession: IRacingSubsessionResult,
  plannerRaces: readonly PlannerRaceMatchRef[]
): PlannerRaceMatchRef | null {
  const subStartMs = new Date(subsession.startTime).getTime()
  if (Number.isNaN(subStartMs)) return null

  let bestSynced: { race: PlannerRaceMatchRef; delta: number } | null = null
  let bestManual: { race: PlannerRaceMatchRef; delta: number } | null = null

  for (const race of plannerRaces) {
    if (!isWithinTimeslotWindow(subStartMs, race.startTime)) continue
    if (!isClosestRaceInEvent(race, subStartMs, race.event.races)) continue
    const delta = Math.abs(subStartMs - race.startTime.getTime())

    if (race.event.seriesId !== null) {
      if (
        subsession.seriesId !== null &&
        subsession.seriesId > 0 &&
        subsession.seriesId !== race.event.seriesId
      ) {
        continue
      }
      if (
        race.event.seasonId !== null &&
        subsession.seasonId !== null &&
        subsession.seasonId > 0 &&
        subsession.seasonId !== race.event.seasonId
      ) {
        continue
      }
      if (!bestSynced || delta < bestSynced.delta) {
        bestSynced = { race, delta }
      }
    } else if (matchesManualEventGuards(subsession, race, race.event.races)) {
      if (!bestManual || delta < bestManual.delta) {
        bestManual = { race, delta }
      }
    }
  }

  return bestSynced?.race ?? bestManual?.race ?? null
}

/**
 * Pass 1 entry filter: store a team entry whenever it belongs to a synced SRG team
 * OR qualifies with >= 2 distinct SRG drivers.
 */
export function filterPass1TeamEntries(
  subsession: IRacingSubsessionResult,
  registeredTeamsByIracingId: ReadonlyMap<number, RegisteredTeamRef>,
  srgCustIds: ReadonlySet<number>
): MatchedTeamEntry[] {
  if (!subsession.isTeamEvent || subsession.teamEntries.length === 0) {
    return []
  }

  const matched: MatchedTeamEntry[] = []
  for (const teamEntry of subsession.teamEntries) {
    const matchedTeam = registeredTeamsByIracingId.get(teamEntry.iracingTeamId) ?? null
    const qualification = evaluateParticipationQualification(
      true,
      teamEntry.driverResults,
      srgCustIds
    )

    if (!matchedTeam && !qualification.countsForParticipation) {
      continue
    }

    matched.push({ teamEntry, matchedTeam, qualification })
  }

  return matched
}

/**
 * Pass 2 summary selector: deduplicates candidate subsession IDs across driver
 * searches and filters by series/season (or manual track match), timeslot window,
 * and closest race on the event.
 */
export function selectPass2CandidateSubsessionIds(params: {
  driverSearches: ReadonlyArray<{ summaries: readonly IRacingSeriesResultSummary[] }>
  race: Pick<CandidateRace, 'id' | 'startTime' | 'event'>
  eventRaces: readonly EventTimeslotRef[]
  windowStartMs: number
  windowEndMs: number
}): number[] {
  const { driverSearches, race, eventRaces, windowStartMs, windowEndMs } = params
  const seriesId = race.event.seriesId
  const candidateSubsessionIds: number[] = []
  const seenSubsessionIds = new Set<number>()

  for (const { summaries } of driverSearches) {
    for (const summary of summaries) {
      if (seenSubsessionIds.has(summary.subsessionId)) continue
      if (seriesId !== null) {
        if (summary.seriesId > 0 && summary.seriesId !== seriesId) continue
        if (
          race.event.seasonId !== null &&
          summary.seasonId > 0 &&
          summary.seasonId !== race.event.seasonId
        ) {
          continue
        }
      } else if (!doesTrackMatch(summary.trackName, race.event.track ?? '', summary.trackConfig)) {
        continue
      }

      const summaryStartMs = new Date(summary.startTime).getTime()
      if (
        Number.isNaN(summaryStartMs) ||
        summaryStartMs < windowStartMs ||
        summaryStartMs > windowEndMs
      ) {
        continue
      }
      if (!isClosestRaceInEvent(race, summaryStartMs, eventRaces)) {
        continue
      }
      seenSubsessionIds.add(summary.subsessionId)
      candidateSubsessionIds.push(summary.subsessionId)
    }
  }

  return candidateSubsessionIds
}

/**
 * Pass 2 subsession guard: validates manual event guards for manual events, or
 * timeslot window, closest race, and series/season compatibility for synced events.
 */
export function passesPass2EventGuard(params: {
  subsession: IRacingSubsessionResult
  race: Pick<CandidateRace, 'id' | 'startTime' | 'event'>
  eventRaces: readonly EventTimeslotRef[]
}): boolean {
  const { subsession, race, eventRaces } = params
  const seriesId = race.event.seriesId
  if (seriesId === null) {
    return matchesManualEventGuards(
      subsession,
      {
        id: race.id,
        startTime: race.startTime,
        event: {
          track: race.event.track ?? '',
          durationMins: race.event.durationMins,
        },
      },
      eventRaces
    )
  }

  const subStartMs = new Date(subsession.startTime).getTime()
  return (
    !Number.isNaN(subStartMs) &&
    isWithinTimeslotWindow(subStartMs, race.startTime) &&
    isClosestRaceInEvent(race, subStartMs, eventRaces) &&
    (subsession.seriesId === null ||
      subsession.seriesId === 0 ||
      subsession.seriesId === seriesId) &&
    (race.event.seasonId === null ||
      subsession.seasonId === null ||
      subsession.seasonId === 0 ||
      subsession.seasonId === race.event.seasonId)
  )
}

/**
 * Pass 2 subsession entry filter: selects team entries belonging to a registered SRG
 * team or containing a registered event driver, and solo entries matching a registered
 * event driver's `custId` (stored in synthetic `iracingTeamId`).
 */
export function filterPass2SubsessionEntries(params: {
  subsession: IRacingSubsessionResult | null
  race: Pick<CandidateRace, 'id' | 'startTime' | 'event'>
  eventRaces: readonly EventTimeslotRef[]
  registeredTeamsByIracingId: ReadonlyMap<number, RegisteredTeamRef>
  registeredEventCustIdSet: ReadonlySet<number>
  srgCustIds: ReadonlySet<number>
}): {
  matchedTeamEntries: MatchedTeamEntry[]
  matchedSoloEntries: IRacingTeamResultEntry[]
} {
  const {
    subsession,
    race,
    eventRaces,
    registeredTeamsByIracingId,
    registeredEventCustIdSet,
    srgCustIds,
  } = params

  const matchedTeamEntries: MatchedTeamEntry[] = []
  const matchedSoloEntries: IRacingTeamResultEntry[] = []

  if (!subsession || !passesPass2EventGuard({ subsession, race, eventRaces })) {
    return { matchedTeamEntries, matchedSoloEntries }
  }

  if (subsession.isTeamEvent && subsession.teamEntries.length > 0) {
    for (const teamEntry of subsession.teamEntries) {
      const matchedTeam = registeredTeamsByIracingId.get(teamEntry.iracingTeamId) ?? null
      const hasRegisteredDriver = teamEntry.driverResults.some((d) =>
        registeredEventCustIdSet.has(d.custId)
      )
      if (!matchedTeam && !hasRegisteredDriver) continue

      const qualification = evaluateParticipationQualification(
        true,
        teamEntry.driverResults,
        srgCustIds
      )
      matchedTeamEntries.push({ teamEntry, matchedTeam, qualification })
    }
  }

  for (const soloEntry of subsession.soloEntries ?? []) {
    if (registeredEventCustIdSet.has(soloEntry.iracingTeamId)) {
      matchedSoloEntries.push(soloEntry)
    }
  }

  return { matchedTeamEntries, matchedSoloEntries }
}
