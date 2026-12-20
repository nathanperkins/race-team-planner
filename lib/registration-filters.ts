import {
  ParticipationQualification,
  type RaceResultSource,
  RegistrationOutcome,
  ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  getCarClassDisplayName,
  getCarClassHoverTitle,
  getCarClassOriginalName,
  resolveRaceResultCarClass,
  type CarClassNameLike,
} from '@/lib/car-class-utils'
import { buildIRacingResultUrl } from '@/lib/hall-of-fame-utils'

export type RegistrationsViewFilter = 'recent' | 'upcoming' | 'completed' | 'all'

export type RegistrationsOutcomeFilter =
  'all' | 'verified' | 'non-qualifying' | 'did-not-race' | 'pending'

export type RegistrationRowOutcome =
  'UPCOMING' | 'VERIFIED' | 'SOLO_RACE' | 'NO_SRG_TEAMMATE' | 'DNS' | 'PENDING_SYNC'

export interface RegistrationsRawSearchParams {
  filter?: string | string[]
  showCompleted?: string | string[]
  outcome?: string | string[]
  q?: string | string[]
  carClass?: string | string[]
  team?: string | string[]
}

export interface RegistrationsFilterState {
  view: RegistrationsViewFilter
  outcome: RegistrationsOutcomeFilter
  q: string
  carClass: string
  team: string
}

export interface RegistrationRecordInput {
  id: string
  raceId: string
  carClassId?: string
  teamId: string | null
  resultOutcome?: RegistrationOutcome | null
  carClass: {
    id: string
    name: string
    shortName: string
    alias?: string | null
  }
  team: {
    id: string
    name: string
    alias: string | null
  } | null
  race: {
    id: string
    eventId: string
    startTime: Date | string
    endTime: Date | string
    teamsAssigned: boolean
    resultsSyncStatus?: ResultsSyncStatus
    event: {
      id: string
      name: string
      track: string
      trackConfig: string | null
      discordTeamsThreadId: string | null
      carClasses: Array<{ id: string; name: string; shortName: string; alias?: string | null }>
      races: Array<{ id: string; startTime: Date | string }>
      durationMins: number | null
      tempValue: number | null
      tempUnits: number | null
      relHumidity: number | null
    }
  }
}

export interface ResultParticipationInput {
  id: string
  lapsComplete?: number
  incidents?: number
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
    startTime: Date | string
    source: RaceResultSource
    countsForParticipation: boolean
    qualificationReason: ParticipationQualification
    finishPositionInClass?: number
    carsInClass?: number
    team: {
      name: string
      alias: string | null
    } | null
    carClass: {
      id?: string
      shortName: string
      name: string
      alias?: string | null
    } | null
  }
}

export interface RegistrationOutcomeMeta {
  label: string
  tone: 'verified' | 'non-qualifying' | 'muted' | 'pending'
  tooltip: string
}

export interface ResolvedRegistrationItem<
  TReg extends RegistrationRecordInput = RegistrationRecordInput,
> {
  kind: 'registration' | 'result-only'
  key: string
  sortTime: Date
  outcome: RegistrationRowOutcome
  eventId: string | null
  eventName: string
  trackName: string
  trackConfig: string | null
  carClassName: string
  carClassOriginalName?: string
  carClassHoverTitle?: string
  teamDisplayName: string
  /** Canonical team filter key (null for unassigned or solo entries). */
  teamFilterValue: string | null
  iRacingResultUrl: string | null
  subsessionId: number | null
  teamSwapped: boolean
  teamResolvedFromUnassigned: boolean
  registeredTeamName: string | null
  timeslotSwapped: boolean
  registeredStartTime: Date | null
  collapsedBackupCount: number
  collapsedBackupTimes: Date[]
  withinSyncWindow: boolean
  source: RaceResultSource | null
  registration: TReg | null
}

export interface MergeRegistrationsResult<
  TReg extends RegistrationRecordInput = RegistrationRecordInput,
> {
  items: ResolvedRegistrationItem<TReg>[]
  collapsedBackupCount: number
}

export const SYNC_WINDOW_MS = 25 * 60 * 60 * 1000 // 24h sync + 1h exhaust grace
const TIMESLOT_SWAP_THRESHOLD_MS = 90 * 60 * 1000
const MAX_SEARCH_LENGTH = 200

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function normalizeOutcomeFilterParam(raw: string | undefined): RegistrationsOutcomeFilter {
  if (!raw) return 'all'
  const normalized = raw.trim().toLowerCase()
  if (
    normalized === 'verified' ||
    normalized === 'non-qualifying' ||
    normalized === 'did-not-race' ||
    normalized === 'pending'
  ) {
    return normalized
  }
  return 'all'
}

export function parseRegistrationsSearchParams(
  raw: RegistrationsRawSearchParams = {}
): RegistrationsFilterState {
  const rawFilter = firstParam(raw.filter)?.trim().toLowerCase()
  const rawShowCompleted = firstParam(raw.showCompleted)?.trim().toLowerCase()

  let view: RegistrationsViewFilter = 'recent'
  if (rawFilter === 'completed' || rawFilter === 'upcoming' || rawFilter === 'all') {
    view = rawFilter
  } else if (rawFilter === 'recent') {
    view = 'recent'
  } else if (rawShowCompleted === 'true') {
    view = 'all'
  }

  const outcome = view === 'upcoming' ? 'all' : normalizeOutcomeFilterParam(firstParam(raw.outcome))
  const q = (firstParam(raw.q) ?? '').trim().slice(0, MAX_SEARCH_LENGTH)
  const carClass = (firstParam(raw.carClass) ?? '').trim().slice(0, 80)
  const team = (firstParam(raw.team) ?? '').trim().slice(0, 120)

  return {
    view,
    outcome,
    q,
    carClass,
    team,
  }
}

export function buildRegistrationsHref(
  userId: string,
  state: Partial<RegistrationsFilterState>
): string {
  const basePath = `/users/${encodeURIComponent(userId)}/registrations`
  const params = new URLSearchParams()

  const view = state.view ?? 'recent'
  if (view !== 'recent') {
    params.set('filter', view)
  }

  if (view !== 'upcoming' && state.outcome && state.outcome !== 'all') {
    params.set('outcome', state.outcome)
  }

  const trimmedQ = (state.q ?? '').trim().slice(0, MAX_SEARCH_LENGTH)
  if (trimmedQ) {
    params.set('q', trimmedQ)
  }

  const trimmedClass = (state.carClass ?? '').trim()
  if (trimmedClass) {
    params.set('carClass', trimmedClass)
  }

  const trimmedTeam = (state.team ?? '').trim()
  if (trimmedTeam) {
    params.set('team', trimmedTeam)
  }

  const qs = params.toString()
  return qs ? `${basePath}?${qs}` : basePath
}

function getTeamDisplayFromResult(
  rr: ResultParticipationInput['raceResult'],
  fallbackReg: RegistrationRecordInput | null
): {
  displayName: string
  filterValue: string | null
  teamSwapped: boolean
  teamResolvedFromUnassigned: boolean
  registeredTeamName: string | null
} {
  const regTeamName = fallbackReg?.team ? fallbackReg.team.alias || fallbackReg.team.name : null

  if (rr.qualificationReason === ParticipationQualification.SOLO_ENTRY) {
    const soloTeamName = rr.team?.alias || rr.team?.name || regTeamName
    return {
      displayName: soloTeamName ?? 'Solo Entry',
      filterValue: soloTeamName,
      teamSwapped: false,
      teamResolvedFromUnassigned: false,
      registeredTeamName: regTeamName,
    }
  }

  const resultTeamName = rr.team?.alias || rr.team?.name || rr.teamName
  const resultHasExplicitTeam = rr.teamId !== null || (rr.countsForParticipation && !!rr.teamName)
  const resolvedName = resultHasExplicitTeam
    ? resultTeamName
    : (regTeamName ?? resultTeamName ?? 'Team Unassigned')

  const isDifferentTeamId =
    rr.teamId !== null && fallbackReg?.teamId !== null && rr.teamId !== fallbackReg?.teamId
  const isDifferentImportedTeam =
    rr.teamId === null &&
    fallbackReg?.teamId !== null &&
    Boolean(
      rr.teamName &&
      fallbackReg?.team &&
      rr.teamName !== fallbackReg.team.name &&
      rr.teamName !== fallbackReg.team.alias
    )

  const teamSwapped = Boolean(fallbackReg && (isDifferentTeamId || isDifferentImportedTeam))
  const teamResolvedFromUnassigned = Boolean(
    fallbackReg && fallbackReg.teamId === null && rr.teamId !== null
  )

  return {
    displayName: resolvedName,
    filterValue: resolvedName !== 'Team Unassigned' ? resolvedName : null,
    teamSwapped,
    teamResolvedFromUnassigned,
    registeredTeamName: regTeamName,
  }
}

export function mergeAndCollapseRegistrations<TReg extends RegistrationRecordInput>(
  registrations: readonly TReg[],
  participations: readonly ResultParticipationInput[],
  sortOrder: 'asc' | 'desc',
  now: Date = new Date(),
  carClassAliasLookup?: ReadonlyMap<string, CarClassNameLike>
): MergeRegistrationsResult<TReg> {
  const nowMs = now.getTime()

  // Deduplicate participations by subsessionId if any duplicate driver record appeared
  const dedupedParticipations: ResultParticipationInput[] = []
  const seenSubsessions = new Set<number>()
  for (const p of participations) {
    if (seenSubsessions.has(p.raceResult.subsessionId)) continue
    seenSubsessions.add(p.raceResult.subsessionId)
    dedupedParticipations.push(p)
  }

  const qualifying = dedupedParticipations.filter(
    (p) =>
      p.raceResult.countsForParticipation ||
      p.raceResult.qualificationReason === ParticipationQualification.QUALIFIED
  )
  const nonQualifying = dedupedParticipations.filter(
    (p) =>
      !p.raceResult.countsForParticipation &&
      p.raceResult.qualificationReason !== ParticipationQualification.QUALIFIED
  )

  const consumedParticipationIds = new Set<string>()
  const matchedParticipationByRegId = new Map<
    string,
    { participation: ResultParticipationInput; timeslotSwapped: boolean }
  >()

  const isCompletedReg = (reg: TReg) => toDate(reg.race.endTime).getTime() <= nowMs

  // Pass 1: Exact raceId matching for qualifying participations first
  const qualifyingByRaceId = new Map<string, ResultParticipationInput[]>()
  for (const p of qualifying) {
    if (!p.raceResult.raceId) continue
    const list = qualifyingByRaceId.get(p.raceResult.raceId)
    if (list) list.push(p)
    else qualifyingByRaceId.set(p.raceResult.raceId, [p])
  }

  for (const reg of registrations) {
    if (!isCompletedReg(reg)) continue
    const candidates = qualifyingByRaceId.get(reg.raceId)
    const match = candidates?.find((c) => !consumedParticipationIds.has(c.id))
    if (match) {
      consumedParticipationIds.add(match.id)
      matchedParticipationByRegId.set(reg.id, { participation: match, timeslotSwapped: false })
    }
  }

  // Pass 2: Event-level timeslot-swap matching for unconsumed qualifying participations
  //         against unmatched completed registrations on the same eventId (closest startTime first).
  for (const p of qualifying) {
    if (consumedParticipationIds.has(p.id)) continue
    const evId = p.raceResult.eventId
    if (!evId) continue

    const pStartMs = toDate(p.raceResult.startTime).getTime()
    const eligibleRegs = registrations
      .filter(
        (reg) =>
          reg.race.eventId === evId &&
          isCompletedReg(reg) &&
          !matchedParticipationByRegId.has(reg.id)
      )
      .sort((a, b) => {
        const deltaA = Math.abs(toDate(a.race.startTime).getTime() - pStartMs)
        const deltaB = Math.abs(toDate(b.race.startTime).getTime() - pStartMs)
        if (deltaA !== deltaB) return deltaA - deltaB
        return a.id.localeCompare(b.id)
      })

    const targetReg = eligibleRegs[0]
    if (targetReg) {
      consumedParticipationIds.add(p.id)
      const isSwapped =
        p.raceResult.raceId !== null
          ? p.raceResult.raceId !== targetReg.raceId
          : Math.abs(toDate(targetReg.race.startTime).getTime() - pStartMs) >
            TIMESLOT_SWAP_THRESHOLD_MS
      matchedParticipationByRegId.set(targetReg.id, {
        participation: p,
        timeslotSwapped: isSwapped,
      })
    }
  }

  // Pass 3: Exact raceId, then eventId matching for non-qualifying participations (SOLO / NO_SRG_TEAMMATE)
  const nonQualByRaceId = new Map<string, ResultParticipationInput[]>()
  for (const p of nonQualifying) {
    if (!p.raceResult.raceId) continue
    const list = nonQualByRaceId.get(p.raceResult.raceId)
    if (list) list.push(p)
    else nonQualByRaceId.set(p.raceResult.raceId, [p])
  }

  for (const reg of registrations) {
    if (matchedParticipationByRegId.has(reg.id) || !isCompletedReg(reg)) continue
    const candidates = nonQualByRaceId.get(reg.raceId)
    const match = candidates?.find((c) => !consumedParticipationIds.has(c.id))
    if (match) {
      consumedParticipationIds.add(match.id)
      matchedParticipationByRegId.set(reg.id, { participation: match, timeslotSwapped: false })
    }
  }

  for (const p of nonQualifying) {
    if (consumedParticipationIds.has(p.id)) continue
    const evId = p.raceResult.eventId
    if (!evId) continue

    const pStartMs = toDate(p.raceResult.startTime).getTime()
    const eligibleRegs = registrations
      .filter(
        (reg) =>
          reg.race.eventId === evId &&
          isCompletedReg(reg) &&
          !matchedParticipationByRegId.has(reg.id)
      )
      .sort((a, b) => {
        const deltaA = Math.abs(toDate(a.race.startTime).getTime() - pStartMs)
        const deltaB = Math.abs(toDate(b.race.startTime).getTime() - pStartMs)
        if (deltaA !== deltaB) return deltaA - deltaB
        return a.id.localeCompare(b.id)
      })

    const targetReg = eligibleRegs[0]
    if (targetReg) {
      consumedParticipationIds.add(p.id)
      const isSwapped =
        p.raceResult.raceId !== null
          ? p.raceResult.raceId !== targetReg.raceId
          : Math.abs(toDate(targetReg.race.startTime).getTime() - pStartMs) >
            TIMESLOT_SWAP_THRESHOLD_MS
      matchedParticipationByRegId.set(targetReg.id, {
        participation: p,
        timeslotSwapped: isSwapped,
      })
    }
  }

  // Pass 4: Identify events where the user raced (qualifying VERIFIED or non-qualifying SOLO/NO_SRG_TEAMMATE),
  //         and collapse unused backup completed availability registrations on those events.
  const qualifyingMatchedEventIds = new Set<string>()
  const nonQualifyingMatchedEventIds = new Set<string>()

  for (const reg of registrations) {
    const matched = matchedParticipationByRegId.get(reg.id)
    if (!matched) continue
    const rr = matched.participation.raceResult
    const isQual =
      rr.countsForParticipation || rr.qualificationReason === ParticipationQualification.QUALIFIED
    if (isQual) {
      qualifyingMatchedEventIds.add(reg.race.eventId)
    } else {
      nonQualifyingMatchedEventIds.add(reg.race.eventId)
    }
  }
  for (const p of qualifying) {
    if (p.raceResult.eventId) {
      qualifyingMatchedEventIds.add(p.raceResult.eventId)
    }
  }
  for (const p of nonQualifying) {
    if (p.raceResult.eventId) {
      nonQualifyingMatchedEventIds.add(p.raceResult.eventId)
    }
  }

  const racedEventIds = new Set<string>([
    ...qualifyingMatchedEventIds,
    ...nonQualifyingMatchedEventIds,
  ])

  // Track primary fallback registrations per category when no RaceResult row of that category matched
  const primaryFallbackVerifiedRegByEventId = new Map<string, string>()
  const primaryFallbackNonQualifyingRegByEventId = new Map<string, string>()
  for (const reg of registrations) {
    if (!isCompletedReg(reg)) continue
    if (matchedParticipationByRegId.has(reg.id)) continue

    if (reg.resultOutcome === RegistrationOutcome.VERIFIED) {
      racedEventIds.add(reg.race.eventId)
      if (
        !qualifyingMatchedEventIds.has(reg.race.eventId) &&
        !primaryFallbackVerifiedRegByEventId.has(reg.race.eventId)
      ) {
        primaryFallbackVerifiedRegByEventId.set(reg.race.eventId, reg.id)
      }
    } else if (
      reg.resultOutcome === RegistrationOutcome.SOLO_RACE ||
      reg.resultOutcome === RegistrationOutcome.NO_SRG_TEAMMATE
    ) {
      racedEventIds.add(reg.race.eventId)
      if (
        !nonQualifyingMatchedEventIds.has(reg.race.eventId) &&
        !primaryFallbackNonQualifyingRegByEventId.has(reg.race.eventId)
      ) {
        primaryFallbackNonQualifyingRegByEventId.set(reg.race.eventId, reg.id)
      }
    }
  }

  const collapsedTimesByEventId = new Map<string, Date[]>()
  const collapsedRegIds = new Set<string>()

  for (const reg of registrations) {
    if (!isCompletedReg(reg)) continue
    if (matchedParticipationByRegId.has(reg.id)) continue
    if (!racedEventIds.has(reg.race.eventId)) continue

    if (primaryFallbackVerifiedRegByEventId.get(reg.race.eventId) === reg.id) continue
    if (primaryFallbackNonQualifyingRegByEventId.get(reg.race.eventId) === reg.id) continue

    collapsedRegIds.add(reg.id)
    const times = collapsedTimesByEventId.get(reg.race.eventId) ?? []
    times.push(toDate(reg.race.startTime))
    collapsedTimesByEventId.set(reg.race.eventId, times)
  }

  const items: ResolvedRegistrationItem<TReg>[] = []
  const attachedBackupsToEventIds = new Set<string>()

  const hasVerifiedForEvent = (eventId: string) =>
    qualifyingMatchedEventIds.has(eventId) || primaryFallbackVerifiedRegByEventId.has(eventId)

  const canAttachBackups = (eventId: string, outcome: RegistrationRowOutcome) =>
    !attachedBackupsToEventIds.has(eventId) &&
    (outcome === 'VERIFIED' ||
      ((outcome === 'SOLO_RACE' || outcome === 'NO_SRG_TEAMMATE') && !hasVerifiedForEvent(eventId)))

  for (const reg of registrations) {
    if (collapsedRegIds.has(reg.id)) continue

    const startTime = toDate(reg.race.startTime)
    const endTime = toDate(reg.race.endTime)
    const completed = endTime.getTime() <= nowMs
    const matched = matchedParticipationByRegId.get(reg.id)

    if (!completed) {
      const teamName = reg.team ? reg.team.alias || reg.team.name : 'Team Unassigned'
      const carClassHoverTitle = getCarClassHoverTitle(reg.carClass)
      items.push({
        kind: 'registration',
        key: `reg-${reg.id}`,
        sortTime: startTime,
        outcome: 'UPCOMING',
        eventId: reg.race.eventId,
        eventName: reg.race.event.name,
        trackName: reg.race.event.track,
        trackConfig: reg.race.event.trackConfig,
        carClassName: getCarClassDisplayName(reg.carClass),
        carClassOriginalName: getCarClassOriginalName(reg.carClass),
        ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
        teamDisplayName: teamName,
        teamFilterValue: reg.team ? teamName : null,
        iRacingResultUrl: null,
        subsessionId: null,
        teamSwapped: false,
        teamResolvedFromUnassigned: false,
        registeredTeamName: reg.team ? teamName : null,
        timeslotSwapped: false,
        registeredStartTime: null,
        collapsedBackupCount: 0,
        collapsedBackupTimes: [],
        withinSyncWindow: false,
        source: null,
        registration: reg,
      })
      continue
    }

    if (matched) {
      const rr = matched.participation.raceResult
      const isQualifying =
        rr.countsForParticipation || rr.qualificationReason === ParticipationQualification.QUALIFIED
      const outcome: RegistrationRowOutcome = isQualifying
        ? 'VERIFIED'
        : rr.qualificationReason === ParticipationQualification.SOLO_ENTRY
          ? 'SOLO_RACE'
          : 'NO_SRG_TEAMMATE'
      const teamInfo = getTeamDisplayFromResult(rr, reg)
      const resolvedResultClass = resolveRaceResultCarClass(
        { carClass: rr.carClass, carClassName: rr.carClassName },
        carClassAliasLookup
      )
      const hasResultClass = Boolean(resolvedResultClass.displayName)
      const carClassName = hasResultClass
        ? resolvedResultClass.displayName
        : getCarClassDisplayName(reg.carClass)
      const carClassOriginalName = hasResultClass
        ? resolvedResultClass.originalName
        : getCarClassOriginalName(reg.carClass)
      const carClassHoverTitle = hasResultClass
        ? resolvedResultClass.hoverTitle
        : getCarClassHoverTitle(reg.carClass)

      const backupTimes = canAttachBackups(reg.race.eventId, outcome)
        ? (collapsedTimesByEventId.get(reg.race.eventId) ?? [])
        : []
      if (backupTimes.length > 0) {
        attachedBackupsToEventIds.add(reg.race.eventId)
      }

      const sortTime = matched.timeslotSwapped ? toDate(rr.startTime) : startTime

      items.push({
        kind: 'registration',
        key: `reg-${reg.id}`,
        sortTime,
        outcome,
        eventId: reg.race.eventId,
        eventName: reg.race.event.name,
        trackName: reg.race.event.track,
        trackConfig: reg.race.event.trackConfig,
        carClassName,
        carClassOriginalName,
        ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
        teamDisplayName: teamInfo.displayName,
        teamFilterValue: teamInfo.filterValue,
        iRacingResultUrl: buildIRacingResultUrl(rr.subsessionId),
        subsessionId: rr.subsessionId,
        teamSwapped: teamInfo.teamSwapped,
        teamResolvedFromUnassigned: teamInfo.teamResolvedFromUnassigned,
        registeredTeamName: teamInfo.registeredTeamName,
        timeslotSwapped: matched.timeslotSwapped,
        registeredStartTime: matched.timeslotSwapped ? startTime : null,
        collapsedBackupCount: backupTimes.length,
        collapsedBackupTimes: backupTimes,
        withinSyncWindow: false,
        source: rr.source,
        registration: reg,
      })
      continue
    }

    // Completed registration without a matched RaceResult row
    let outcome: RegistrationRowOutcome
    if (reg.resultOutcome === RegistrationOutcome.VERIFIED) {
      outcome = 'VERIFIED'
    } else if (reg.resultOutcome === RegistrationOutcome.SOLO_RACE) {
      outcome = nonQualifyingMatchedEventIds.has(reg.race.eventId) ? 'DNS' : 'SOLO_RACE'
    } else if (reg.resultOutcome === RegistrationOutcome.NO_SRG_TEAMMATE) {
      outcome = nonQualifyingMatchedEventIds.has(reg.race.eventId) ? 'DNS' : 'NO_SRG_TEAMMATE'
    } else if (reg.resultOutcome === RegistrationOutcome.DNS) {
      outcome = 'DNS'
    } else if (
      reg.race.resultsSyncStatus === ResultsSyncStatus.COMPLETE ||
      reg.race.resultsSyncStatus === ResultsSyncStatus.EXHAUSTED
    ) {
      outcome = 'DNS'
    } else {
      outcome = 'PENDING_SYNC'
    }

    const teamName = reg.team ? reg.team.alias || reg.team.name : 'Team Unassigned'
    const backupTimes = canAttachBackups(reg.race.eventId, outcome)
      ? (collapsedTimesByEventId.get(reg.race.eventId) ?? [])
      : []
    if (backupTimes.length > 0) {
      attachedBackupsToEventIds.add(reg.race.eventId)
    }

    const carClassHoverTitle = getCarClassHoverTitle(reg.carClass)

    items.push({
      kind: 'registration',
      key: `reg-${reg.id}`,
      sortTime: startTime,
      outcome,
      eventId: reg.race.eventId,
      eventName: reg.race.event.name,
      trackName: reg.race.event.track,
      trackConfig: reg.race.event.trackConfig,
      carClassName: getCarClassDisplayName(reg.carClass),
      carClassOriginalName: getCarClassOriginalName(reg.carClass),
      ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
      teamDisplayName: teamName,
      teamFilterValue: reg.team ? teamName : null,
      iRacingResultUrl: null,
      subsessionId: null,
      teamSwapped: false,
      teamResolvedFromUnassigned: false,
      registeredTeamName: reg.team ? teamName : null,
      timeslotSwapped: false,
      registeredStartTime: null,
      collapsedBackupCount: backupTimes.length,
      collapsedBackupTimes: backupTimes,
      withinSyncWindow: nowMs - endTime.getTime() <= SYNC_WINDOW_MS,
      source: null,
      registration: reg,
    })
  }

  // Emit remaining unconsumed participations (standalone / spontaneous / admin-imported results)
  for (const p of dedupedParticipations) {
    if (consumedParticipationIds.has(p.id)) continue
    const rr = p.raceResult
    const isQualifying =
      rr.countsForParticipation || rr.qualificationReason === ParticipationQualification.QUALIFIED
    const outcome: RegistrationRowOutcome = isQualifying
      ? 'VERIFIED'
      : rr.qualificationReason === ParticipationQualification.SOLO_ENTRY
        ? 'SOLO_RACE'
        : 'NO_SRG_TEAMMATE'

    const teamInfo = getTeamDisplayFromResult(rr, null)
    const resolvedResultClass = resolveRaceResultCarClass(
      { carClass: rr.carClass, carClassName: rr.carClassName },
      carClassAliasLookup
    )
    const backupTimes =
      rr.eventId && canAttachBackups(rr.eventId, outcome)
        ? (collapsedTimesByEventId.get(rr.eventId) ?? [])
        : []
    if (rr.eventId && backupTimes.length > 0) {
      attachedBackupsToEventIds.add(rr.eventId)
    }

    items.push({
      kind: 'result-only',
      key: `result-${p.id}`,
      sortTime: toDate(rr.startTime),
      outcome,
      eventId: rr.eventId,
      eventName: rr.eventName,
      trackName: rr.trackName,
      trackConfig: rr.trackConfig,
      carClassName: resolvedResultClass.displayName,
      carClassOriginalName: resolvedResultClass.originalName,
      ...(resolvedResultClass.hoverTitle
        ? { carClassHoverTitle: resolvedResultClass.hoverTitle }
        : {}),
      teamDisplayName: teamInfo.displayName,
      teamFilterValue: teamInfo.filterValue,
      iRacingResultUrl: buildIRacingResultUrl(rr.subsessionId),
      subsessionId: rr.subsessionId,
      teamSwapped: false,
      teamResolvedFromUnassigned: false,
      registeredTeamName: null,
      timeslotSwapped: false,
      registeredStartTime: null,
      collapsedBackupCount: backupTimes.length,
      collapsedBackupTimes: backupTimes,
      withinSyncWindow: false,
      source: rr.source,
      registration: null,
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

  return {
    items,
    collapsedBackupCount: collapsedRegIds.size,
  }
}

export function matchesOutcomeFilter(
  outcome: RegistrationRowOutcome,
  filter: RegistrationsOutcomeFilter
): boolean {
  if (filter === 'all') return true
  if (filter === 'verified') return outcome === 'VERIFIED'
  if (filter === 'non-qualifying') {
    return outcome === 'SOLO_RACE' || outcome === 'NO_SRG_TEAMMATE'
  }
  if (filter === 'did-not-race') {
    return outcome === 'DNS'
  }
  if (filter === 'pending') return outcome === 'PENDING_SYNC'
  return true
}

export function filterRegistrationItems<TReg extends RegistrationRecordInput>(
  items: readonly ResolvedRegistrationItem<TReg>[],
  filters: Pick<RegistrationsFilterState, 'outcome' | 'q' | 'carClass' | 'team'>
): {
  filteredItems: ResolvedRegistrationItem<TReg>[]
  availableCarClasses: string[]
  availableTeams: string[]
  resolvedCarClass: string
  completedItemCount: number
} {
  const carClassByLower = new Map<string, string>()
  const originalClassToCanonical = new Map<string, string>()
  const teamSet = new Set<string>()
  let completedItemCount = 0

  for (const item of items) {
    if (item.outcome !== 'UPCOMING') {
      completedItemCount += 1
    }
    const trimmedClass = item.carClassName.trim()
    if (trimmedClass) {
      const key = trimmedClass.toLowerCase()
      const canonical = carClassByLower.get(key) ?? trimmedClass
      if (!carClassByLower.has(key)) {
        carClassByLower.set(key, canonical)
      }
      const trimmedOriginal = item.carClassOriginalName?.trim()
      if (trimmedOriginal) {
        const origKey = trimmedOriginal.toLowerCase()
        if (!originalClassToCanonical.has(origKey)) {
          originalClassToCanonical.set(origKey, canonical)
        }
      }
    }
    if (item.teamFilterValue) {
      teamSet.add(item.teamFilterValue)
    }
  }

  const availableCarClasses = Array.from(carClassByLower.values()).sort((a, b) =>
    a.localeCompare(b)
  )
  const availableTeams = Array.from(teamSet).sort((a, b) => a.localeCompare(b))

  const searchNeedle = filters.q.trim().toLowerCase()
  const rawCarClass = filters.carClass.trim()
  const rawCarClassLower = rawCarClass.toLowerCase()
  const resolvedCarClass = rawCarClass
    ? (carClassByLower.get(rawCarClassLower) ??
      originalClassToCanonical.get(rawCarClassLower) ??
      rawCarClass)
    : ''
  const targetCarClass = resolvedCarClass.toLowerCase()
  const targetTeam = filters.team.trim().toLowerCase()

  const filteredItems = items.filter((item) => {
    if (!matchesOutcomeFilter(item.outcome, filters.outcome)) {
      return false
    }
    if (targetCarClass && item.carClassName.trim().toLowerCase() !== targetCarClass) {
      return false
    }
    if (targetTeam && (item.teamFilterValue ?? '').toLowerCase() !== targetTeam) {
      return false
    }
    if (searchNeedle) {
      const haystack =
        `${item.eventName} ${item.trackName} ${item.trackConfig ?? ''} ${item.carClassName} ${item.carClassOriginalName ?? ''}`.toLowerCase()
      if (!haystack.includes(searchNeedle)) {
        return false
      }
    }
    return true
  })

  return {
    filteredItems,
    availableCarClasses,
    availableTeams,
    resolvedCarClass,
    completedItemCount,
  }
}

function appendTimeslotAndBackupNotes(
  parts: string[],
  context?: {
    timeslotSwapped?: boolean
    collapsedBackupCount?: number
  }
): void {
  if (context?.timeslotSwapped) {
    parts.push('Ran in a different timeslot than originally registered.')
  }
  if (context?.collapsedBackupCount && context.collapsedBackupCount > 0) {
    const noun = context.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'
    parts.push(
      `${context.collapsedBackupCount} backup availability ${noun} for this event collapsed.`
    )
  }
}

export function getRegistrationOutcomeMeta(
  outcome: Exclude<RegistrationRowOutcome, 'UPCOMING'>,
  context?: {
    teamSwapped?: boolean
    teamResolvedFromUnassigned?: boolean
    registeredTeamName?: string | null
    verifiedTeamName?: string | null
    timeslotSwapped?: boolean
    collapsedBackupCount?: number
    withinSyncWindow?: boolean
    clubName?: string | null
  }
): RegistrationOutcomeMeta {
  const normalizedClub = context?.clubName?.trim() || null
  const participationLabel = normalizedClub
    ? `${normalizedClub} team participation`
    : 'team participation'
  const clubDriversLabel = normalizedClub ? `${normalizedClub} drivers` : 'club drivers'

  switch (outcome) {
    case 'VERIFIED': {
      const parts = [`Eligible team race result — counted toward ${participationLabel}.`]
      if (context?.teamSwapped && context.registeredTeamName && context.verifiedTeamName) {
        parts.push(
          `Team switched from ${context.registeredTeamName} to ${context.verifiedTeamName} in official results.`
        )
      } else if (context?.teamResolvedFromUnassigned && context.verifiedTeamName) {
        parts.push(`Assigned to ${context.verifiedTeamName} in official results.`)
      }
      appendTimeslotAndBackupNotes(parts, context)
      return {
        label: 'Verified Result',
        tone: 'verified',
        tooltip: parts.join(' '),
      }
    }
    case 'SOLO_RACE': {
      const parts = [
        `Not counted toward ${participationLabel} — solo race entry (requires a team race with at least 2 ${clubDriversLabel}).`,
      ]
      appendTimeslotAndBackupNotes(parts, context)
      return {
        label: 'Solo Race',
        tone: 'non-qualifying',
        tooltip: parts.join(' '),
      }
    }
    case 'NO_SRG_TEAMMATE': {
      const parts = [
        `Not counted toward ${participationLabel} — team race had fewer than 2 ${clubDriversLabel} (stored for reference).`,
      ]
      appendTimeslotAndBackupNotes(parts, context)
      return {
        label: normalizedClub ? `No ${normalizedClub} Teammate` : 'No Club Teammate',
        tone: 'non-qualifying',
        tooltip: parts.join(' '),
      }
    }
    case 'DNS':
      return {
        label: 'Did Not Race',
        tone: 'muted',
        tooltip: `Not counted toward ${participationLabel} — expressed interest on a synced event, but did not race in official iRacing results.`,
      }
    case 'PENDING_SYNC':
      return {
        label: 'Pending Sync',
        tone: 'pending',
        tooltip: context?.withinSyncWindow
          ? `Not yet counted toward ${participationLabel} — recently completed and still inside the 24-hour iRacing results sync window.`
          : `Not yet counted toward ${participationLabel} — official iRacing results have not finished syncing for this session yet.`,
      }
  }
}
