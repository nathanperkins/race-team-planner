import {
  type RaceResultSource,
  type RegistrationOutcome,
  type ResultsSyncStatus,
} from '@/lib/generated/prisma/enums'
import {
  getCarClassDisplayName,
  getCarClassHoverTitle,
  getCarClassOriginalName,
  type CarClassNameLike,
} from '@/lib/car-class-utils'
import { buildDiscordLink } from '@/lib/discord-utils'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import {
  buildIRacingResultUrl,
  computeHallOfFameStandings,
  getDriverInitials,
  selectPrimaryRacerStats,
  type HallOfFameParticipationInput,
  type HallOfFameRacerStat,
} from '@/lib/hall-of-fame-utils'
import { validateIRacePlanUrl } from '@/lib/iraceplan-utils'
import {
  matchesOutcomeFilter,
  mergeAndCollapseRegistrations,
  normalizeOutcomeFilterParam,
  type RegistrationRecordInput,
  type RegistrationRowOutcome,
  type RegistrationsOutcomeFilter,
  type ResultParticipationInput,
} from '@/lib/registration-filters'
import {
  findOverlappingRegistrations,
  type OverlappingRaceInfo,
  type RegisteredRaceWindow,
} from '@/lib/registration-utils'
import {
  getIracingSeasonOption,
  getRollingCutoffDate,
  matchesResultsTimeframe,
  normalizeRollingWindowParam,
  normalizeSeasonParam,
  resolveResultsTimeframeFilter,
  type ResolvedResultsTimeframeFilter,
  type ResultsSeasonOption,
  type ResultsTimeframe,
  type RollingWindowKey,
  type RollingWindowOption,
} from '@/lib/results-timeframe-utils'
import { getSportingRulesetInfo, type RulesetVisualTone } from '@/lib/sporting-ruleset'
import { shouldWarnForTeamMembership } from '@/lib/team-membership-warning'
import { buildTrophyRoomHref } from '@/lib/trophy-room-filters'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  buildTrophyDeepLinkPath,
  computeIncidentsPerHour,
  formatTrophyFinishStat,
  getDentistryAward,
  getPodiumTier,
  sanitizeAvatarUrl,
  sanitizeEventId,
  type DentistryAward,
  type TrophyTier,
} from '@/lib/trophy-utils'
import {
  LicenseLevel,
  getLicenseColor,
  getLicenseForGroup,
  getLicenseLevelFromName,
} from '@/lib/utils'
import { isValidRouteId } from '@/lib/validation'

export { DENTISTRY_AWARD_EXPLANATION, DENTISTRY_THRESHOLDS }

export const DRIVER_HUB_OVERVIEW_WINDOW_DAYS = 14
export const DRIVER_HUB_OVERVIEW_WINDOW_MS = DRIVER_HUB_OVERVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000
export const DRIVER_HUB_DEFAULT_ROLLING_WINDOW: RollingWindowKey = '3m'
export const SAFETY_RATING_DEMOTION_WARNING_THRESHOLD = 1.5

export const DRIVER_HUB_ROLLING_WINDOW_OPTIONS: readonly RollingWindowOption[] = [
  { key: '3m', label: 'Last 90 Days', months: 3 },
  { key: '6m', label: 'Last 6 Months', months: 6 },
  { key: '1y', label: 'Last 1 Year', months: 12 },
  { key: '2y', label: 'Last 2 Years', months: 24 },
] as const

const DRIVER_HUB_ROLLING_LABEL_BY_KEY: Record<RollingWindowKey, string> = {
  '3m': 'Last 90 Days',
  '6m': 'Last 6 Months',
  '1y': 'Last 1 Year',
  '2y': 'Last 2 Years',
}

const MAX_SEARCH_LENGTH = 200
const SAFE_DISCORD_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export type DriverHubTab = 'overview' | 'scheduled' | 'completed'

export type DriverHubSourceFilter = 'all' | 'registered' | 'spontaneous'

export type DriverHubCompletedSource = 'REGISTERED' | 'SPONTANEOUS'

export type DriverHubUpcomingStatus = 'CONFIRMED' | 'FORMING' | 'BACKUP'

export type DriverHubReadinessWarningCode =
  'MISSING_TEAM_MEMBERSHIP' | 'NOT_QUALIFIED_LICENSE' | 'LOW_SAFETY_RATING'

export interface DriverHubReadinessWarning {
  code: DriverHubReadinessWarningCode
  severity: 'error' | 'warning'
  label: string
  message: string
}

export interface DriverHubRawSearchParams {
  tab?: string | string[]
  filter?: string | string[]
  showCompleted?: string | string[]
  timeframe?: string | string[]
  rolling?: string | string[]
  year?: string | string[]
  season?: string | string[]
  q?: string | string[]
  source?: string | string[]
  outcome?: string | string[]
  carClass?: string | string[]
  team?: string | string[]
  backups?: string | string[]
  collapseBackups?: string | string[]
}

export interface DriverHubFilterState {
  tab: DriverHubTab
  timeframe: ResultsTimeframe
  rolling: RollingWindowKey
  year: number | null
  season: string | null
  q: string
  source: DriverHubSourceFilter
  outcome: RegistrationsOutcomeFilter
  carClass: string
  team: string
  collapseBackups: boolean
}

export interface DriverHubSeasonOption extends ResultsSeasonOption {
  /** Short label, e.g. "2026 S4" */
  shortLabel: string
}

export interface DriverHubLicenseBadge {
  categoryId: number
  category: string
  groupName: string
  licenseGroup: number
  safetyRating: number
  irating: number
  color: string
}

export interface DriverHubIdentity {
  id: string
  displayName: string
  initials: string
  image: string | null
  iracingCustomerId: number | null
  primaryLicense: DriverHubLicenseBadge | null
  licenses: DriverHubLicenseBadge[]
}

export interface DriverHubHallOfFameKpi {
  rank: number | null
  isTied: boolean
  rankLabel: string | null
  spotlightBadge: string | null
  verifiedRaceCount: number
  totalRankedDrivers: number
  href: string
}

export interface DriverHubPodiumKpi {
  total: number
  gold: number
  silver: number
  bronze: number
  breakdownLabel: string
  doubleAwardCount: number
  href: string
}

export interface DriverHubDentistryKpi {
  total: number
  gold: number
  silver: number
  bronze: number
  breakdownLabel: string
  tooltip: string
  href: string
}

export interface DriverHubKpiSummary {
  hallOfFame: DriverHubHallOfFameKpi
  podiums: DriverHubPodiumKpi
  dentistry: DriverHubDentistryKpi
}

export interface DriverHubCrewMember {
  id: string
  name: string
  image: string | null
  isTargetDriver: boolean
  isManual: boolean
}

export interface DriverHubRulesetBadge {
  code: string
  label: string
  shortLabel: string
  summary: string
  tone: RulesetVisualTone
}

export interface DriverHubUpcomingRegistrationInput extends RegistrationRecordInput {
  raceTeamId?: string | null
  team: {
    id: string
    name: string
    alias: string | null
    iracingTeamId?: number | null
    isManualPlaceholder?: boolean
    teamMembers?: ReadonlyArray<{ custId: number }>
    _count?: {
      teamMembers: number
    }
  } | null
  raceTeam?: {
    id: string
    teamId: string
    discordThreadId?: string | null
    iracePlanUrl?: string | null
    registrations?: ReadonlyArray<{
      id: string
      userId?: string | null
      manualDriverId?: string | null
      user?: {
        id: string
        name: string | null
        iracingName?: string | null
        image?: string | null
      } | null
      manualDriver?: {
        id: string
        name: string
        image?: string | null
      } | null
    }> | null
  } | null
  race: RegistrationRecordInput['race'] & {
    event: RegistrationRecordInput['race']['event'] & {
      licenseGroup?: number | null
      sportingRuleset?: string | null
      discordTeamThreads?: unknown
    }
  }
}

/**
 * Slim registration shape needed for completed/past races (avoids fetching upcoming-only
 * relations like `raceTeam`, `event.carClasses`, `event.races`, or weather fields).
 */
export interface DriverHubCompletedRegistrationInput {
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
    }
  }
}

export interface DriverHubUpcomingEntry {
  registrationId: string
  key: string
  raceId: string
  eventId: string
  eventName: string
  trackName: string
  trackConfig: string | null
  startTime: Date
  endTime: Date
  durationMins: number | null
  tempValue: number | null
  tempUnits: number | null
  relHumidity: number | null
  licenseGroup: number | null
  ruleset: DriverHubRulesetBadge | null
  carClassId: string
  carClassName: string
  carClassOriginalName: string
  carClassHoverTitle?: string
  availableCarClasses: Array<{ id: string; name: string; shortName: string; alias?: string | null }>
  availableRaces: Array<{ id: string; startTime: Date }>
  teamsAssigned: boolean
  status: DriverHubUpcomingStatus
  statusLabel: string
  team: {
    id: string
    name: string
    crew: DriverHubCrewMember[]
  } | null
  discordTeamsThreadId: string | null
  discordThreadHref: string | null
  iracePlanUrl: string | null
  overlaps: OverlappingRaceInfo[]
  readinessWarnings: DriverHubReadinessWarning[]
  season: DriverHubSeasonOption
}

export interface DriverHubRaceResultDriverInput {
  custId: number
  userId?: string | null
  displayName: string
  lapsComplete: number
  incidents: number
  user?: {
    id?: string | null
    name: string | null
    image?: string | null
  } | null
}

export interface DriverHubRaceResultParticipationInput extends ResultParticipationInput {
  custId?: number
  userId?: string | null
  displayName?: string | null
  raceResult: ResultParticipationInput['raceResult'] & {
    seriesName?: string | null
    raceDurationMins?: number | null
    finishPosition?: number | null
    carsOverall?: number | null
    splitCount?: number | null
    strengthOfField?: number | null
    lapsComplete?: number | null
    incidents?: number | null
    reasonOut?: string | null
    isDisqualified?: boolean | null
    isFinished?: boolean | null
    drivers?: ReadonlyArray<DriverHubRaceResultDriverInput>
  }
}

export interface DriverHubFinishTile {
  label: string
  tone: 'gold' | 'silver' | 'bronze' | 'neutral' | 'warning' | 'danger' | 'muted' | 'pending'
}

export interface DriverHubResultDriverTelemetry {
  custId: number
  userId: string | null
  name: string
  image: string | null
  lapsComplete: number
  incidents: number
  isTargetDriver: boolean
}

export interface DriverHubCompletedEntry {
  key: string
  kind: 'registration' | 'result-only'
  entrySource: DriverHubCompletedSource
  isBackupSlot: boolean
  sortTime: Date
  season: DriverHubSeasonOption
  outcome: Exclude<RegistrationRowOutcome, 'UPCOMING'>
  eventId: string | null
  eventName: string
  trackName: string
  trackConfig: string | null
  carClassName: string
  carClassOriginalName: string
  carClassHoverTitle?: string
  teamDisplayName: string
  teamFilterValue: string | null
  teamSwapped: boolean
  teamResolvedFromUnassigned: boolean
  registeredTeamName: string | null
  timeslotSwapped: boolean
  registeredStartTime: Date | null
  collapsedBackupCount: number
  collapsedBackupTimes: Date[]
  withinSyncWindow: boolean
  resultSource: RaceResultSource | null
  raceResultId: string | null
  subsessionId: number | null
  iRacingResultUrl: string | null
  finishTile: DriverHubFinishTile
  finishPositionInClass: number | null
  carsInClass: number | null
  isFinished: boolean | null
  isDisqualified: boolean | null
  reasonOut: string | null
  strengthOfField: number | null
  raceDurationMins: number | null
  lapsComplete: number | null
  incidents: number | null
  incidentsPerHour: number | null
  drivers: DriverHubResultDriverTelemetry[]
  podiumTier: TrophyTier | null
  dentistryAward: DentistryAward | null
  trophyRoomHref: string | null
}

export interface DriverHubOverviewPartition {
  upcomingWithinWindow: DriverHubUpcomingEntry[]
  recentCompletedWithinWindow: DriverHubCompletedEntry[]
  totalScheduledCount: number
  laterScheduledCount: number
  totalCompletedCount: number
}

export interface DriverHubScheduledGroup {
  seasonKey: string
  seasonLabel: string
  year: number
  quarter: number
  count: number
  entries: DriverHubUpcomingEntry[]
}

export interface DriverHubSeasonSummaryCounts {
  races: number
  verified: number
  podiums: number
  dentistry: number
}

export interface DriverHubSeasonGroup {
  seasonKey: string
  seasonLabel: string
  year: number
  quarter: number
  counts: DriverHubSeasonSummaryCounts
  entries: DriverHubCompletedEntry[]
}

export interface DriverHubResolvedTimeframe extends Omit<
  ResolvedResultsTimeframeFilter,
  'availableSeasons' | 'selectedSeason'
> {
  selectedSeason: DriverHubSeasonOption | null
  availableSeasons: DriverHubSeasonOption[]
}

export interface DriverHubFilteredCompletedResult {
  entries: DriverHubCompletedEntry[]
  seasonGroups: DriverHubSeasonGroup[]
  resolvedTimeframe: DriverHubResolvedTimeframe
  totalInTimeframe: number
  matchingCount: number
  collapsedBackupCount: number
  availableCarClasses: string[]
  carClassHoverTitleByDisplayName: Record<string, string>
  availableTeams: string[]
  resolvedCarClass: string
  hasActiveFilters: boolean
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function normalizePositiveInt(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const truncated = Math.trunc(value)
  return truncated > 0 ? truncated : null
}

function normalizeNonNegativeInt(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.trunc(value)
}

function sanitizeIRacePlanUrl(raw: string | null | undefined): string | null {
  const result = validateIRacePlanUrl(raw)
  return result.valid ? result.url : null
}

function buildSafeDiscordThreadHref(
  guildId: string | null | undefined,
  threadId: string | null | undefined,
  userAgent = ''
): string | null {
  const cleanGuild = guildId?.trim() ?? ''
  const cleanThread = threadId?.trim() ?? ''
  if (!SAFE_DISCORD_ID_RE.test(cleanGuild) || !SAFE_DISCORD_ID_RE.test(cleanThread)) {
    return null
  }
  return buildDiscordLink({ guildId: cleanGuild, threadId: cleanThread, userAgent })
}

export function formatIracingSeasonFullLabel(year: number, quarter: number): string {
  return `${year} Season ${quarter}`
}

export function getDriverHubSeasonOption(date: Date | string): DriverHubSeasonOption {
  const base = getIracingSeasonOption(date)
  return {
    ...base,
    shortLabel: base.label,
    label: formatIracingSeasonFullLabel(base.year, base.quarter),
  }
}

export function formatTierBreakdown(gold: number, silver: number, bronze: number): string {
  return `${gold}G·${silver}S·${bronze}B`
}

/**
 * Builds the canonical `/drivers/<id>` redirect URL for legacy `/users/<id>/registrations`
 * and `/users/<id>/signups` routes, preserving all query parameters cleanly.
 * Returns `null` when `userId` fails `isValidRouteId` (preventing path traversal / open redirects).
 */
export function buildLegacyDriverHubRedirectUrl(
  userId: string,
  rawSearchParams?: Record<string, string | string[] | undefined>
): string | null {
  if (!isValidRouteId(userId)) {
    return null
  }
  const basePath = `/drivers/${encodeURIComponent(userId)}`
  if (!rawSearchParams) return basePath

  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(rawSearchParams)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string') {
          params.append(key, entry)
        }
      }
    } else if (typeof value === 'string') {
      params.append(key, value)
    }
  }

  const query = params.toString()
  return query ? `${basePath}?${query}` : basePath
}

export function normalizeDriverHubRollingParam(raw: string | undefined): RollingWindowKey | null {
  if (!raw) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === '90d') return '3m'
  return normalizeRollingWindowParam(normalized)
}

export function normalizeDriverHubSeasonParam(raw: string | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  const fullMatch = trimmed.match(/^(\d{4})\s+season\s+([1-4])$/i)
  if (fullMatch) {
    return `${fullMatch[1]}-S${fullMatch[2]}`
  }
  return normalizeSeasonParam(trimmed)
}

export function normalizeDriverHubSourceParam(raw: string | undefined): DriverHubSourceFilter {
  if (!raw) return 'all'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'registered' || normalized === 'spontaneous') {
    return normalized
  }
  return 'all'
}

export function getDefaultDriverHubCompletedFilters(): Omit<DriverHubFilterState, 'tab'> {
  return {
    timeframe: 'rolling',
    rolling: DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
    year: null,
    season: null,
    q: '',
    source: 'all',
    outcome: 'all',
    carClass: '',
    team: '',
    collapseBackups: true,
  }
}

/**
 * Parses Driver Hub URL query parameters, mapping legacy `/users/<id>/registrations`
 * bookmarks (`?filter=upcoming`, `?filter=all`, `?filter=completed`, `?showCompleted=true`)
 * cleanly to Driver Hub tabs and Completed timeframe settings.
 */
export function parseDriverHubSearchParams(
  raw: DriverHubRawSearchParams = {}
): DriverHubFilterState {
  const rawTab = firstParam(raw.tab)?.trim().toLowerCase()
  const rawFilter = firstParam(raw.filter)?.trim().toLowerCase()
  const rawShowCompleted = firstParam(raw.showCompleted)?.trim().toLowerCase()

  let tab: DriverHubTab = 'overview'
  let legacyForcedAllTime = false

  if (rawTab === 'scheduled' || rawTab === 'upcoming') {
    tab = 'scheduled'
  } else if (rawTab === 'completed') {
    tab = 'completed'
  } else if (rawTab === 'overview' || rawTab === 'recent' || rawTab === 'upcoming-recent') {
    tab = 'overview'
  } else if (rawFilter === 'upcoming') {
    tab = 'scheduled'
  } else if (rawFilter === 'all' || rawShowCompleted === 'true') {
    tab = 'completed'
    legacyForcedAllTime = true
  } else if (rawFilter === 'completed') {
    tab = 'completed'
  } else if (rawFilter === 'recent') {
    tab = 'overview'
  }

  const rawTimeframe = firstParam(raw.timeframe)?.trim().toLowerCase()
  const explicitTimeframe: ResultsTimeframe | null =
    rawTimeframe === 'rolling' ||
    rawTimeframe === 'all' ||
    rawTimeframe === 'year' ||
    rawTimeframe === 'season'
      ? rawTimeframe
      : null

  const timeframe: ResultsTimeframe = explicitTimeframe ?? (legacyForcedAllTime ? 'all' : 'rolling')

  const rolling =
    normalizeDriverHubRollingParam(firstParam(raw.rolling)) ?? DRIVER_HUB_DEFAULT_ROLLING_WINDOW

  const rawYear = firstParam(raw.year)?.trim()
  const year = rawYear && /^\d{4}$/.test(rawYear) ? Number(rawYear) : null
  const season = normalizeDriverHubSeasonParam(firstParam(raw.season))

  const q = (firstParam(raw.q) ?? '').trim().slice(0, MAX_SEARCH_LENGTH)
  const source = normalizeDriverHubSourceParam(firstParam(raw.source))
  const outcome = normalizeOutcomeFilterParam(firstParam(raw.outcome))
  const carClass = (firstParam(raw.carClass) ?? '').trim().slice(0, 80)
  const team = (firstParam(raw.team) ?? '').trim().slice(0, 120)

  const rawBackups = firstParam(raw.backups)?.trim().toLowerCase()
  const rawCollapseBackups = firstParam(raw.collapseBackups)?.trim().toLowerCase()
  const collapseBackups = !(
    rawBackups === 'show' ||
    rawBackups === 'expanded' ||
    rawCollapseBackups === 'false' ||
    rawCollapseBackups === '0'
  )

  if (tab !== 'completed') {
    return {
      tab,
      ...getDefaultDriverHubCompletedFilters(),
    }
  }

  return {
    tab,
    timeframe,
    rolling,
    year,
    season,
    q,
    source,
    outcome,
    carClass,
    team,
    collapseBackups,
  }
}

export function buildDriverHubHref(
  userId: string,
  state: Partial<DriverHubFilterState> = {}
): string {
  if (!isValidRouteId(userId)) {
    throw new RangeError('Invalid driver route ID')
  }
  const basePath = `/drivers/${encodeURIComponent(userId)}`
  const tab: DriverHubTab = state.tab ?? 'overview'

  if (tab === 'overview') {
    return basePath
  }

  const params = new URLSearchParams()
  params.set('tab', tab)

  if (tab === 'completed') {
    const timeframe = state.timeframe ?? 'rolling'
    const rolling = state.rolling ?? DRIVER_HUB_DEFAULT_ROLLING_WINDOW

    if (timeframe === 'rolling') {
      if (rolling !== DRIVER_HUB_DEFAULT_ROLLING_WINDOW) {
        params.set('timeframe', 'rolling')
        params.set('rolling', rolling)
      }
    } else if (timeframe === 'all') {
      params.set('timeframe', 'all')
    } else if (timeframe === 'year') {
      params.set('timeframe', 'year')
      if (state.year != null) {
        params.set('year', String(state.year))
      }
    } else if (timeframe === 'season') {
      params.set('timeframe', 'season')
      if (state.season) {
        params.set('season', state.season)
      }
    }

    const trimmedQ = (state.q ?? '').trim().slice(0, MAX_SEARCH_LENGTH)
    if (trimmedQ) params.set('q', trimmedQ)

    if (state.source && state.source !== 'all') {
      params.set('source', state.source)
    }

    if (state.outcome && state.outcome !== 'all') {
      params.set('outcome', state.outcome)
    }

    const trimmedClass = (state.carClass ?? '').trim()
    if (trimmedClass) params.set('carClass', trimmedClass)

    const trimmedTeam = (state.team ?? '').trim()
    if (trimmedTeam) params.set('team', trimmedTeam)

    if (state.collapseBackups === false) {
      params.set('backups', 'show')
    }
  }

  const qs = params.toString()
  return qs ? `${basePath}?${qs}` : basePath
}

export function resolveDriverLicenseLevel(
  stats: Pick<HallOfFameRacerStat, 'licenseGroup' | 'groupName'> | null | undefined
): LicenseLevel | null {
  if (!stats) return null
  if (
    typeof stats.licenseGroup === 'number' &&
    Number.isInteger(stats.licenseGroup) &&
    stats.licenseGroup >= LicenseLevel.ROOKIE &&
    stats.licenseGroup <= LicenseLevel.PWC
  ) {
    return stats.licenseGroup as LicenseLevel
  }
  return getLicenseLevelFromName(stats.groupName)
}

/**
 * Evaluates informational pre-race readiness and eligibility warnings for an upcoming registration:
 * 1. Missing iRacing team membership (driver assigned to an iRacing-synced team whose synced roster lacks the driver)
 * 2. Not qualified by license (event minimum licenseGroup > driver's synced license in relevant category)
 * 3. Close to losing required license (driver holds the exact required license class above Rookie AND safetyRating < 1.50)
 */
export function evaluateUpcomingReadinessWarnings(params: {
  driverCustomerId: number | null | undefined
  driverPrimaryStats: Pick<
    HallOfFameRacerStat,
    'licenseGroup' | 'groupName' | 'safetyRating'
  > | null
  eventLicenseGroup: number | null | undefined
  assignedTeam: {
    name: string
    alias?: string | null
    iracingTeamId?: number | null
    isManualPlaceholder?: boolean
    teamMemberCustomerIds?: ReadonlySet<number> | null
    syncedTeamMemberCount?: number
    driverIsTeamMember?: boolean
  } | null
}): DriverHubReadinessWarning[] {
  const warnings: DriverHubReadinessWarning[] = []
  const { driverCustomerId, driverPrimaryStats, eventLicenseGroup, assignedTeam } = params

  // 1. Missing iRacing team membership
  if (assignedTeam && !assignedTeam.isManualPlaceholder && assignedTeam.iracingTeamId != null) {
    let memberSet: Set<number> | undefined
    if (assignedTeam.teamMemberCustomerIds && assignedTeam.teamMemberCustomerIds.size > 0) {
      memberSet =
        assignedTeam.teamMemberCustomerIds instanceof Set
          ? assignedTeam.teamMemberCustomerIds
          : new Set(assignedTeam.teamMemberCustomerIds)
    } else if (
      typeof assignedTeam.syncedTeamMemberCount === 'number' &&
      assignedTeam.syncedTeamMemberCount > 0
    ) {
      // O(1) membership projection from Prisma (_count + filtered 1-row lookup)
      if (assignedTeam.driverIsTeamMember && typeof driverCustomerId === 'number') {
        memberSet = new Set([driverCustomerId])
      } else {
        const sentinel = typeof driverCustomerId === 'number' && driverCustomerId === 0 ? 1 : 0
        memberSet = new Set([sentinel])
      }
    }

    if (shouldWarnForTeamMembership(memberSet, driverCustomerId)) {
      const teamLabel =
        assignedTeam.alias?.trim() || assignedTeam.name.trim() || 'the assigned team'
      warnings.push({
        code: 'MISSING_TEAM_MEMBERSHIP',
        severity: 'warning',
        label: 'Missing iRacing team membership',
        message: `Not a member of ${teamLabel} on iRacing.`,
      })
    }
  }

  // 2 & 3. License eligibility and demotion proximity (only when event specifies a valid minimum license and synced stats exist)
  const requiredLicenseGroup =
    typeof eventLicenseGroup === 'number' &&
    Number.isInteger(eventLicenseGroup) &&
    eventLicenseGroup >= LicenseLevel.ROOKIE &&
    eventLicenseGroup <= LicenseLevel.PWC
      ? (eventLicenseGroup as LicenseLevel)
      : null

  const driverLicenseLevel = resolveDriverLicenseLevel(driverPrimaryStats)

  if (requiredLicenseGroup !== null && driverLicenseLevel !== null && driverPrimaryStats) {
    const requiredLabel = getLicenseForGroup(requiredLicenseGroup)
    const currentLabel = getLicenseForGroup(driverLicenseLevel)

    if (driverLicenseLevel < requiredLicenseGroup) {
      warnings.push({
        code: 'NOT_QUALIFIED_LICENSE',
        severity: 'error',
        label: 'Not qualified (license)',
        message: `Requires ${requiredLabel} — current license is ${currentLabel}.`,
      })
    } else if (
      driverLicenseLevel === requiredLicenseGroup &&
      requiredLicenseGroup > LicenseLevel.ROOKIE &&
      Number.isFinite(driverPrimaryStats.safetyRating) &&
      driverPrimaryStats.safetyRating < SAFETY_RATING_DEMOTION_WARNING_THRESHOLD
    ) {
      warnings.push({
        code: 'LOW_SAFETY_RATING',
        severity: 'warning',
        label: 'Close to losing required license',
        message: `${currentLabel} Safety Rating is ${driverPrimaryStats.safetyRating.toFixed(2)} — below ${SAFETY_RATING_DEMOTION_WARNING_THRESHOLD.toFixed(2)} (demotion occurs below 1.00).`,
      })
    }
  }

  return warnings
}

export interface DriverHubKpiRaceResultInput {
  id: string
  subsessionId: number
  countsForParticipation: boolean
  isFinished: boolean
  isDisqualified: boolean
  finishPositionInClass: number
  incidents: number
  raceDurationMins: number | null | undefined
}

/**
 * Computes the three clickable Driver Hub header KPI cards:
 * - Hall of Fame: Rolling 1-Year rank & verified team race count (reusing `computeHallOfFameStandings`)
 * - Podiums: Career Gold/Silver/Bronze totals + double-award count (reusing `getPodiumTier` & `getDentistryAward`)
 * - Dentistry: Career Gold/Silver/Bronze totals + canonical clean-driving cutoff explanation
 */
export function computeDriverHubKpis(params: {
  targetUserId: string
  isOwnProfile: boolean
  hallOfFameParticipations: HallOfFameParticipationInput[]
  driverRaceResults: ReadonlyArray<DriverHubKpiRaceResultInput>
  now?: Date
}): DriverHubKpiSummary {
  const { targetUserId, isOwnProfile, hallOfFameParticipations, driverRaceResults } = params
  const now = params.now ?? new Date()

  // 1. Hall of Fame (Rolling 1-Year, reusing exact HoF ranking & tie-break logic)
  const standings = computeHallOfFameStandings(
    hallOfFameParticipations,
    {
      timeframe: 'rolling',
      selectedRollingWindow: '1y',
      selectedYear: null,
      selectedSeason: null,
    },
    now
  )
  const driverStanding = standings.find((entry) => entry.userId === targetUserId) ?? null

  // 2 & 3. Podiums & Dentistry across eligible club team races (deduplicated by subsessionId)
  let podiumGold = 0
  let podiumSilver = 0
  let podiumBronze = 0
  let dentistryGold = 0
  let dentistrySilver = 0
  let dentistryBronze = 0
  let doubleAwardCount = 0

  const seenSubsessions = new Set<number>()
  for (const result of driverRaceResults) {
    if (!result.countsForParticipation) continue
    if (seenSubsessions.has(result.subsessionId)) continue
    seenSubsessions.add(result.subsessionId)

    const podiumTier = getPodiumTier({
      isFinished: result.isFinished,
      isDisqualified: result.isDisqualified,
      finishPositionInClass: result.finishPositionInClass,
    })
    const dentistryAward = getDentistryAward({
      isFinished: result.isFinished,
      isDisqualified: result.isDisqualified,
      incidents: result.incidents,
      raceDurationMins: result.raceDurationMins,
    })

    if (podiumTier === 'GOLD') podiumGold += 1
    else if (podiumTier === 'SILVER') podiumSilver += 1
    else if (podiumTier === 'BRONZE') podiumBronze += 1

    if (dentistryAward?.tier === 'GOLD') dentistryGold += 1
    else if (dentistryAward?.tier === 'SILVER') dentistrySilver += 1
    else if (dentistryAward?.tier === 'BRONZE') dentistryBronze += 1

    if (podiumTier && dentistryAward) {
      doubleAwardCount += 1
    }
  }

  const podiumTotal = podiumGold + podiumSilver + podiumBronze
  const dentistryTotal = dentistryGold + dentistrySilver + dentistryBronze

  // Trophy Room intentionally forbids cross-driver filtering/search (`matchesTrophySearch`
  // excludes driver names per non-competitive guardrails), so own-hub links pass `mine=1`
  // while teammate-hub links open the filtered Podiums/Dentistry All-Time view directly.
  const podiumHref = buildTrophyRoomHref(
    { timeframe: 'all' },
    {
      mine: isOwnProfile,
      type: 'podium',
      tier: 'all',
      carClass: '',
      search: '',
    }
  )

  const dentistryHref = buildTrophyRoomHref(
    { timeframe: 'all' },
    {
      mine: isOwnProfile,
      type: 'dentistry',
      tier: 'all',
      carClass: '',
      search: '',
    }
  )

  return {
    hallOfFame: {
      rank: driverStanding?.rank ?? null,
      isTied: driverStanding?.isTied ?? false,
      rankLabel: driverStanding?.rankLabel ?? null,
      spotlightBadge: driverStanding?.spotlightBadge ?? null,
      verifiedRaceCount: driverStanding?.points ?? 0,
      totalRankedDrivers: standings.length,
      href: '/hall-of-fame',
    },
    podiums: {
      total: podiumTotal,
      gold: podiumGold,
      silver: podiumSilver,
      bronze: podiumBronze,
      breakdownLabel: formatTierBreakdown(podiumGold, podiumSilver, podiumBronze),
      doubleAwardCount,
      href: podiumHref,
    },
    dentistry: {
      total: dentistryTotal,
      gold: dentistryGold,
      silver: dentistrySilver,
      bronze: dentistryBronze,
      breakdownLabel: formatTierBreakdown(dentistryGold, dentistrySilver, dentistryBronze),
      tooltip: DENTISTRY_AWARD_EXPLANATION,
      href: dentistryHref,
    },
  }
}

export function formatCompletedFinishTile(params: {
  outcome: Exclude<RegistrationRowOutcome, 'UPCOMING'>
  isDisqualified?: boolean | null
  isFinished?: boolean | null
  finishPositionInClass?: number | null
  carsInClass?: number | null
}): DriverHubFinishTile {
  if (params.outcome === 'PENDING_SYNC') {
    return { label: 'Pending', tone: 'pending' }
  }
  if (params.outcome === 'DNS') {
    return { label: 'DNS', tone: 'muted' }
  }
  if (params.isDisqualified) {
    return { label: 'DQ', tone: 'danger' }
  }
  if (params.isFinished === false) {
    return { label: 'DNF', tone: 'warning' }
  }

  const label = formatTrophyFinishStat(params.finishPositionInClass, params.carsInClass)
  const pos = normalizePositiveInt(params.finishPositionInClass)

  if (pos === 1) return { label, tone: 'gold' }
  if (pos === 2) return { label, tone: 'silver' }
  if (pos === 3) return { label, tone: 'bronze' }
  return { label, tone: 'neutral' }
}

function buildUpcomingCrewList(
  crewInputs: NonNullable<DriverHubUpcomingRegistrationInput['raceTeam']>['registrations'],
  targetUserId: string
): DriverHubCrewMember[] {
  if (!crewInputs || crewInputs.length === 0) return []

  const seen = new Set<string>()
  const members: DriverHubCrewMember[] = []

  for (const entry of crewInputs) {
    if (entry.user) {
      const key = `u:${entry.user.id}`
      if (seen.has(key)) continue
      seen.add(key)
      members.push({
        id: entry.user.id,
        name: entry.user.name?.trim() || entry.user.iracingName?.trim() || 'Team Driver',
        image: sanitizeAvatarUrl(entry.user.image),
        isTargetDriver: entry.user.id === targetUserId,
        isManual: false,
      })
    } else if (entry.manualDriver) {
      const key = `m:${entry.manualDriver.id}`
      if (seen.has(key)) continue
      seen.add(key)
      members.push({
        id: entry.manualDriver.id,
        name: entry.manualDriver.name.trim() || 'Guest Driver',
        image: sanitizeAvatarUrl(entry.manualDriver.image),
        isTargetDriver: false,
        isManual: true,
      })
    }
  }

  members.sort((a, b) => {
    if (a.isTargetDriver !== b.isTargetDriver) return a.isTargetDriver ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })

  return members
}

function resolveRulesetBadge(
  sportingRuleset: string | null | undefined
): DriverHubRulesetBadge | null {
  const info = getSportingRulesetInfo(sportingRuleset)
  if (!info.isKnown || info.isDefault || !info.code) {
    return null
  }
  return {
    code: info.code,
    label: info.label,
    shortLabel: info.shortLabel,
    summary: info.summary,
    tone: info.tone,
  }
}

const UPCOMING_STATUS_LABELS: Record<DriverHubUpcomingStatus, string> = {
  CONFIRMED: 'Confirmed',
  FORMING: 'Forming',
  BACKUP: 'Backup',
}

/**
 * Builds enriched upcoming Driver Hub entries sorted soonest-first, complete with
 * status pills (`Confirmed` / `Forming` / `Backup`), schedule overlap flags,
 * pre-race readiness & eligibility warnings, team crew chips, and strategy/Discord links.
 */
export function buildDriverHubUpcomingEntries(
  registrations: ReadonlyArray<DriverHubUpcomingRegistrationInput>,
  options: {
    targetUserId: string
    driverCustomerId: number | null | undefined
    driverPrimaryStats: Pick<
      HallOfFameRacerStat,
      'licenseGroup' | 'groupName' | 'safetyRating'
    > | null
    discordGuildId?: string | null
    userAgent?: string
    now?: Date
  }
): DriverHubUpcomingEntry[] {
  const now = options.now ?? new Date()
  const nowMs = now.getTime()

  const upcomingRegs = registrations
    .filter((reg) => toDate(reg.race.endTime).getTime() > nowMs)
    .sort((a, b) => {
      const startDiff = toDate(a.race.startTime).getTime() - toDate(b.race.startTime).getTime()
      if (startDiff !== 0) return startDiff
      const endDiff = toDate(a.race.endTime).getTime() - toDate(b.race.endTime).getTime()
      if (endDiff !== 0) return endDiff
      return a.id.localeCompare(b.id)
    })

  // Track which events already have a team-assigned upcoming registration for this driver
  const confirmedEventIds = new Set<string>()
  for (const reg of upcomingRegs) {
    if (reg.team) {
      confirmedEventIds.add(reg.race.eventId)
    }
  }

  const raceWindows: RegisteredRaceWindow[] = upcomingRegs.map((reg) => ({
    raceId: reg.raceId,
    eventId: reg.race.eventId,
    eventName: reg.race.event.name,
    track: reg.race.event.track,
    startTime: reg.race.startTime,
    endTime: reg.race.endTime,
  }))

  return upcomingRegs.map((reg) => {
    const startTime = toDate(reg.race.startTime)
    const endTime = toDate(reg.race.endTime)
    const event = reg.race.event
    const assignedTeamId = reg.team?.id ?? reg.teamId ?? null

    let discordThreadHref: string | null = null
    if (assignedTeamId) {
      const resolvedThreads = resolveRaceTeamThreads(
        reg.raceTeam ? [reg.raceTeam] : [],
        event.discordTeamThreads,
        reg.raceId
      )
      const threadId = resolvedThreads[assignedTeamId] ?? null
      discordThreadHref = buildSafeDiscordThreadHref(
        options.discordGuildId,
        threadId,
        options.userAgent
      )
    }

    const status: DriverHubUpcomingStatus = reg.team
      ? 'CONFIRMED'
      : confirmedEventIds.has(reg.race.eventId)
        ? 'BACKUP'
        : 'FORMING'

    const teamMemberCount = reg.team?._count?.teamMembers
    const hasTeamMemberCount = typeof teamMemberCount === 'number'
    const teamMemberIds =
      !hasTeamMemberCount && reg.team?.teamMembers && reg.team.teamMembers.length > 0
        ? new Set(reg.team.teamMembers.map((m) => m.custId))
        : null
    const driverIsTeamMember = Boolean(
      hasTeamMemberCount &&
      typeof options.driverCustomerId === 'number' &&
      reg.team?.teamMembers?.some((m) => m.custId === options.driverCustomerId)
    )

    const readinessWarnings = evaluateUpcomingReadinessWarnings({
      driverCustomerId: options.driverCustomerId,
      driverPrimaryStats: options.driverPrimaryStats,
      eventLicenseGroup: event.licenseGroup,
      assignedTeam: reg.team
        ? {
            name: reg.team.name,
            alias: reg.team.alias,
            iracingTeamId: reg.team.iracingTeamId,
            isManualPlaceholder: reg.team.isManualPlaceholder,
            teamMemberCustomerIds: teamMemberIds,
            ...(hasTeamMemberCount
              ? {
                  syncedTeamMemberCount: teamMemberCount,
                  driverIsTeamMember,
                }
              : {}),
          }
        : null,
    })

    const overlaps = findOverlappingRegistrations(
      { raceId: reg.raceId, startTime, endTime },
      raceWindows
    )

    const carClassHoverTitle = getCarClassHoverTitle(reg.carClass)

    return {
      registrationId: reg.id,
      key: `reg-${reg.id}`,
      raceId: reg.raceId,
      eventId: event.id,
      eventName: event.name,
      trackName: event.track,
      trackConfig: event.trackConfig?.trim() || null,
      startTime,
      endTime,
      durationMins:
        typeof event.durationMins === 'number' && event.durationMins > 0
          ? event.durationMins
          : null,
      tempValue: event.tempValue ?? null,
      tempUnits: event.tempUnits ?? null,
      relHumidity: event.relHumidity ?? null,
      licenseGroup: event.licenseGroup ?? null,
      ruleset: resolveRulesetBadge(event.sportingRuleset),
      carClassId: reg.carClass.id,
      carClassName: getCarClassDisplayName(reg.carClass),
      carClassOriginalName: getCarClassOriginalName(reg.carClass),
      ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
      availableCarClasses: event.carClasses.map((cc) => ({
        id: cc.id,
        name: cc.name,
        shortName: cc.shortName,
        alias: cc.alias ?? null,
      })),
      availableRaces: event.races.map((r) => ({
        id: r.id,
        startTime: toDate(r.startTime),
      })),
      teamsAssigned: reg.race.teamsAssigned,
      status,
      statusLabel: UPCOMING_STATUS_LABELS[status],
      team: reg.team
        ? {
            id: reg.team.id,
            name: reg.team.alias?.trim() || reg.team.name.trim(),
            crew: buildUpcomingCrewList(reg.raceTeam?.registrations, options.targetUserId),
          }
        : null,
      discordTeamsThreadId: event.discordTeamsThreadId ?? null,
      discordThreadHref,
      iracePlanUrl: sanitizeIRacePlanUrl(reg.raceTeam?.iracePlanUrl),
      overlaps,
      readinessWarnings,
      season: getDriverHubSeasonOption(startTime),
    }
  })
}

function buildResultDriverTelemetry(
  drivers: ReadonlyArray<DriverHubRaceResultDriverInput> | undefined,
  targetUserId: string,
  driverCustomerId: number | null | undefined
): DriverHubResultDriverTelemetry[] {
  if (!drivers || drivers.length === 0) return []

  return drivers
    .map((driver) => {
      const safeUserId = sanitizeEventId(driver.user?.id ?? driver.userId)
      const isTargetDriver =
        safeUserId === targetUserId ||
        (typeof driverCustomerId === 'number' && driver.custId === driverCustomerId)

      return {
        custId: driver.custId,
        userId: safeUserId,
        name: driver.user?.name?.trim() || driver.displayName.trim() || `Driver #${driver.custId}`,
        image: sanitizeAvatarUrl(driver.user?.image),
        lapsComplete: normalizeNonNegativeInt(driver.lapsComplete) ?? 0,
        incidents: normalizeNonNegativeInt(driver.incidents) ?? 0,
        isTargetDriver,
      }
    })
    .sort((a, b) => {
      if (a.isTargetDriver !== b.isTargetDriver) return a.isTargetDriver ? -1 : 1
      if (b.lapsComplete !== a.lapsComplete) return b.lapsComplete - a.lapsComplete
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })
}

/**
 * Merges completed registrations with synced/imported race results (reusing `mergeAndCollapseRegistrations`),
 * attaches full telemetry for expandable drawers (for ALL raced outcomes including Solo / No Club Teammate),
 * attaches club Podium/Dentistry awards ONLY for qualifying `VERIFIED` club team races, and preserves
 * collapsed backup registrations separately so users can toggle backup collapsing in the Completed tab.
 */
export function buildDriverHubCompletedEntries(
  completedRegistrations: ReadonlyArray<DriverHubCompletedRegistrationInput>,
  participations: ReadonlyArray<DriverHubRaceResultParticipationInput>,
  options: {
    targetUserId: string
    driverCustomerId: number | null | undefined
    carClassAliasLookup?: ReadonlyMap<string, CarClassNameLike>
    now?: Date
  }
): {
  entries: DriverHubCompletedEntry[]
  backupSlotEntries: DriverHubCompletedEntry[]
  totalCollapsedBackupCount: number
} {
  const now = options.now ?? new Date()
  const nowMs = now.getTime()

  const onlyCompletedRegs: RegistrationRecordInput[] = completedRegistrations
    .filter((reg) => toDate(reg.race.endTime).getTime() <= nowMs)
    .map((reg) => ({
      ...reg,
      race: {
        ...reg.race,
        event: {
          ...reg.race.event,
          discordTeamsThreadId: null,
          carClasses: [],
          races: [],
          durationMins: null,
          tempValue: null,
          tempUnits: null,
          relHumidity: null,
        },
      },
    }))

  const { items, collapsedBackupCount } = mergeAndCollapseRegistrations(
    onlyCompletedRegs,
    participations,
    'desc',
    now,
    options.carClassAliasLookup
  )

  const participationBySubsession = new Map<number, DriverHubRaceResultParticipationInput>()
  for (const p of participations) {
    if (!participationBySubsession.has(p.raceResult.subsessionId)) {
      participationBySubsession.set(p.raceResult.subsessionId, p)
    }
  }

  const emittedRegIds = new Set<string>()
  const entries: DriverHubCompletedEntry[] = []

  for (const item of items) {
    if (item.outcome === 'UPCOMING') continue

    if (item.registration) {
      emittedRegIds.add(item.registration.id)
    }

    const matchedParticipation =
      item.subsessionId !== null ? (participationBySubsession.get(item.subsessionId) ?? null) : null
    const rr = matchedParticipation?.raceResult ?? null

    const isFinished = rr?.isFinished ?? null
    const isDisqualified = rr?.isDisqualified ?? null
    const finishPositionInClass = normalizePositiveInt(rr?.finishPositionInClass)
    const carsInClass = normalizePositiveInt(rr?.carsInClass)
    const strengthOfField = normalizePositiveInt(rr?.strengthOfField)
    const raceDurationMins = normalizePositiveInt(rr?.raceDurationMins)
    const lapsComplete = normalizeNonNegativeInt(rr?.lapsComplete)
    const incidents = normalizeNonNegativeInt(rr?.incidents)
    const incidentsPerHour = computeIncidentsPerHour(incidents, raceDurationMins)

    // Club Podium Trophies & Dentistry Awards apply STRICTLY when countsForParticipation is true
    // (100% parity with computeDriverHubKpis and Trophy Room).
    const isQualifyingClubResult = Boolean(
      item.outcome === 'VERIFIED' && rr && rr.countsForParticipation
    )

    const podiumTier =
      isQualifyingClubResult && rr && finishPositionInClass !== null
        ? getPodiumTier({
            isFinished: Boolean(rr.isFinished),
            isDisqualified: Boolean(rr.isDisqualified),
            finishPositionInClass,
          })
        : null

    const dentistryAward =
      isQualifyingClubResult && rr && incidents !== null
        ? getDentistryAward({
            isFinished: Boolean(rr.isFinished),
            isDisqualified: Boolean(rr.isDisqualified),
            incidents,
            raceDurationMins,
          })
        : null

    const trophyRoomHref =
      (podiumTier || dentistryAward) && rr ? buildTrophyDeepLinkPath(rr.id) : null

    const finishTile = formatCompletedFinishTile({
      outcome: item.outcome,
      isDisqualified,
      isFinished,
      finishPositionInClass,
      carsInClass,
    })

    const drivers = buildResultDriverTelemetry(
      rr?.drivers,
      options.targetUserId,
      options.driverCustomerId
    )

    entries.push({
      key: item.key,
      kind: item.kind,
      entrySource: item.kind === 'registration' ? 'REGISTERED' : 'SPONTANEOUS',
      isBackupSlot: false,
      sortTime: item.sortTime,
      season: getDriverHubSeasonOption(item.sortTime),
      outcome: item.outcome,
      eventId: sanitizeEventId(item.eventId),
      eventName: item.eventName,
      trackName: item.trackName,
      trackConfig: item.trackConfig?.trim() || null,
      carClassName: item.carClassName,
      carClassOriginalName: item.carClassOriginalName ?? item.carClassName,
      ...(item.carClassHoverTitle ? { carClassHoverTitle: item.carClassHoverTitle } : {}),
      teamDisplayName: item.teamDisplayName,
      teamFilterValue: item.teamFilterValue,
      teamSwapped: item.teamSwapped,
      teamResolvedFromUnassigned: item.teamResolvedFromUnassigned,
      registeredTeamName: item.registeredTeamName,
      timeslotSwapped: item.timeslotSwapped,
      registeredStartTime: item.registeredStartTime,
      collapsedBackupCount: item.collapsedBackupCount,
      collapsedBackupTimes: item.collapsedBackupTimes,
      withinSyncWindow: item.withinSyncWindow,
      resultSource: item.source,
      raceResultId: rr?.id ?? null,
      subsessionId: item.subsessionId,
      iRacingResultUrl:
        item.iRacingResultUrl ??
        (item.subsessionId !== null ? buildIRacingResultUrl(item.subsessionId) : null),
      finishTile,
      finishPositionInClass,
      carsInClass,
      isFinished,
      isDisqualified,
      reasonOut: rr?.reasonOut?.trim() || null,
      strengthOfField,
      raceDurationMins,
      lapsComplete,
      incidents,
      incidentsPerHour,
      drivers,
      podiumTier,
      dentistryAward,
      trophyRoomHref,
    })
  }

  // Preserve collapsed backup registrations separately so users can inspect them when toggling collapse off
  const backupSlotEntries: DriverHubCompletedEntry[] = []
  for (const reg of onlyCompletedRegs) {
    if (emittedRegIds.has(reg.id)) continue
    const startTime = toDate(reg.race.startTime)
    const teamName = reg.team ? reg.team.alias || reg.team.name : 'Team Unassigned'
    const carClassHoverTitle = getCarClassHoverTitle(reg.carClass)
    const outcome = 'DNS' as const

    backupSlotEntries.push({
      key: `backup-reg-${reg.id}`,
      kind: 'registration',
      entrySource: 'REGISTERED',
      isBackupSlot: true,
      sortTime: startTime,
      season: getDriverHubSeasonOption(startTime),
      outcome,
      eventId: sanitizeEventId(reg.race.eventId),
      eventName: reg.race.event.name,
      trackName: reg.race.event.track,
      trackConfig: reg.race.event.trackConfig?.trim() || null,
      carClassName: getCarClassDisplayName(reg.carClass),
      carClassOriginalName: getCarClassOriginalName(reg.carClass),
      ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
      teamDisplayName: teamName,
      teamFilterValue: reg.team ? teamName : null,
      teamSwapped: false,
      teamResolvedFromUnassigned: false,
      registeredTeamName: reg.team ? teamName : null,
      timeslotSwapped: false,
      registeredStartTime: null,
      collapsedBackupCount: 0,
      collapsedBackupTimes: [],
      withinSyncWindow: false,
      resultSource: null,
      raceResultId: null,
      subsessionId: null,
      iRacingResultUrl: null,
      finishTile: formatCompletedFinishTile({ outcome: 'DNS' }),
      finishPositionInClass: null,
      carsInClass: null,
      isFinished: null,
      isDisqualified: null,
      reasonOut: null,
      strengthOfField: null,
      raceDurationMins: null,
      lapsComplete: null,
      incidents: null,
      incidentsPerHour: null,
      drivers: [],
      podiumTier: null,
      dentistryAward: null,
      trophyRoomHref: null,
    })
  }

  backupSlotEntries.sort((a, b) => {
    const diff = b.sortTime.getTime() - a.sortTime.getTime()
    return diff !== 0 ? diff : a.key.localeCompare(b.key)
  })

  return {
    entries,
    backupSlotEntries,
    totalCollapsedBackupCount: collapsedBackupCount,
  }
}

/**
 * Partitions entries for the default `Upcoming & Recent` landing view (`now - 14d` through `now + 14d`):
 * - Upcoming Schedule: upcoming registrations starting on or before `now + 14 days` (soonest-first)
 * - Recent Completed: completed/past races from the past 14 days (newest-first)
 */
export function partitionDriverHubOverview(
  upcomingEntries: ReadonlyArray<DriverHubUpcomingEntry>,
  completedEntries: ReadonlyArray<DriverHubCompletedEntry>,
  now: Date = new Date()
): DriverHubOverviewPartition {
  const nowMs = now.getTime()
  const futureCutoffMs = nowMs + DRIVER_HUB_OVERVIEW_WINDOW_MS
  const pastCutoffMs = nowMs - DRIVER_HUB_OVERVIEW_WINDOW_MS

  const upcomingWithinWindow = upcomingEntries
    .filter(
      (entry) => entry.endTime.getTime() > nowMs && entry.startTime.getTime() <= futureCutoffMs
    )
    .sort((a, b) => {
      const diff = a.startTime.getTime() - b.startTime.getTime()
      return diff !== 0 ? diff : a.key.localeCompare(b.key)
    })

  const recentCompletedWithinWindow = completedEntries
    .filter((entry) => !entry.isBackupSlot && entry.sortTime.getTime() >= pastCutoffMs)
    .sort((a, b) => {
      const diff = b.sortTime.getTime() - a.sortTime.getTime()
      return diff !== 0 ? diff : a.key.localeCompare(b.key)
    })

  const totalScheduledCount = upcomingEntries.filter(
    (entry) => entry.endTime.getTime() > nowMs
  ).length

  return {
    upcomingWithinWindow,
    recentCompletedWithinWindow,
    totalScheduledCount,
    laterScheduledCount: Math.max(0, totalScheduledCount - upcomingWithinWindow.length),
    totalCompletedCount: completedEntries.filter((entry) => !entry.isBackupSlot).length,
  }
}

/**
 * Groups all scheduled upcoming registrations soonest-first under iRacing Season dividers
 * (e.g. `2026 Season 4`, `2027 Season 1`).
 */
export function groupScheduledEntriesBySeason(
  upcomingEntries: ReadonlyArray<DriverHubUpcomingEntry>
): DriverHubScheduledGroup[] {
  const sorted = [...upcomingEntries].sort((a, b) => {
    const diff = a.startTime.getTime() - b.startTime.getTime()
    return diff !== 0 ? diff : a.key.localeCompare(b.key)
  })

  const groups: DriverHubScheduledGroup[] = []
  const byKey = new Map<string, DriverHubScheduledGroup>()

  for (const entry of sorted) {
    let group = byKey.get(entry.season.key)
    if (!group) {
      group = {
        seasonKey: entry.season.key,
        seasonLabel: entry.season.label,
        year: entry.season.year,
        quarter: entry.season.quarter,
        count: 0,
        entries: [],
      }
      byKey.set(entry.season.key, group)
      groups.push(group)
    }
    group.entries.push(entry)
    group.count += 1
  }

  return groups
}

/**
 * Groups completed entries newest-first under iRacing Season dividers (`2026 Season 4`, etc.)
 * with per-season counts for races, verified runs, podiums, and dentistry awards.
 */
export function groupCompletedEntriesBySeason(
  entries: ReadonlyArray<DriverHubCompletedEntry>
): DriverHubSeasonGroup[] {
  const sorted = [...entries].sort((a, b) => {
    const diff = b.sortTime.getTime() - a.sortTime.getTime()
    return diff !== 0 ? diff : a.key.localeCompare(b.key)
  })

  const groups: DriverHubSeasonGroup[] = []
  const byKey = new Map<string, DriverHubSeasonGroup>()

  for (const entry of sorted) {
    let group = byKey.get(entry.season.key)
    if (!group) {
      group = {
        seasonKey: entry.season.key,
        seasonLabel: entry.season.label,
        year: entry.season.year,
        quarter: entry.season.quarter,
        counts: {
          races: 0,
          verified: 0,
          podiums: 0,
          dentistry: 0,
        },
        entries: [],
      }
      byKey.set(entry.season.key, group)
      groups.push(group)
    }

    group.entries.push(entry)
    group.counts.races += 1
    if (entry.outcome === 'VERIFIED') group.counts.verified += 1
    if (entry.podiumTier !== null) group.counts.podiums += 1
    if (entry.dentistryAward !== null) group.counts.dentistry += 1
  }

  return groups
}

/**
 * Applies the Completed tab timeframe filter (default `Rolling · Last 90 Days`),
 * backup collapse toggle, secondary filters (Search, Source, Outcome, Car Class, Team),
 * and iRacing Season grouping.
 */
export function filterDriverHubCompletedEntries(
  entries: ReadonlyArray<DriverHubCompletedEntry>,
  backupSlotEntries: ReadonlyArray<DriverHubCompletedEntry>,
  state: Pick<
    DriverHubFilterState,
    | 'timeframe'
    | 'rolling'
    | 'year'
    | 'season'
    | 'q'
    | 'source'
    | 'outcome'
    | 'carClass'
    | 'team'
    | 'collapseBackups'
  >,
  now: Date = new Date()
): DriverHubFilteredCompletedResult {
  const basePool: DriverHubCompletedEntry[] = state.collapseBackups
    ? [...entries]
    : [
        ...entries.map((entry) =>
          entry.collapsedBackupCount > 0
            ? { ...entry, collapsedBackupCount: 0, collapsedBackupTimes: [] }
            : entry
        ),
        ...backupSlotEntries,
      ].sort((a, b) => {
        const diff = b.sortTime.getTime() - a.sortTime.getTime()
        return diff !== 0 ? diff : a.key.localeCompare(b.key)
      })

  const baseResolved = resolveResultsTimeframeFilter(
    basePool.map((entry) => ({ startTime: entry.sortTime })),
    {
      timeframe: state.timeframe,
      rolling: state.rolling,
      year: state.year != null ? String(state.year) : undefined,
      season: state.season ?? undefined,
    },
    now
  )

  const availableSeasons: DriverHubSeasonOption[] = baseResolved.availableSeasons.map((opt) => ({
    ...opt,
    shortLabel: opt.label,
    label: formatIracingSeasonFullLabel(opt.year, opt.quarter),
  }))

  const selectedSeason: DriverHubSeasonOption | null = baseResolved.selectedSeason
    ? {
        ...baseResolved.selectedSeason,
        shortLabel: baseResolved.selectedSeason.label,
        label: formatIracingSeasonFullLabel(
          baseResolved.selectedSeason.year,
          baseResolved.selectedSeason.quarter
        ),
      }
    : null

  const periodLabel =
    baseResolved.timeframe === 'rolling'
      ? DRIVER_HUB_ROLLING_LABEL_BY_KEY[baseResolved.selectedRollingWindow]
      : baseResolved.timeframe === 'season'
        ? (selectedSeason?.label ?? 'iRacing Season')
        : baseResolved.periodLabel

  const resolvedTimeframe: DriverHubResolvedTimeframe = {
    ...baseResolved,
    selectedRollingWindow:
      baseResolved.timeframe === 'rolling'
        ? baseResolved.selectedRollingWindow
        : DRIVER_HUB_DEFAULT_ROLLING_WINDOW,
    selectedSeason,
    availableSeasons,
    periodLabel,
    rollingCutoff:
      baseResolved.timeframe === 'rolling'
        ? getRollingCutoffDate(baseResolved.selectedRollingWindow, now)
        : null,
  }

  // Filter by active timeframe first so Car Class and Team options reflect the active timeframe
  const entriesInTimeframe = basePool.filter((entry) =>
    matchesResultsTimeframe(entry.sortTime, resolvedTimeframe, now)
  )

  const collapsedBackupCount = state.collapseBackups
    ? entriesInTimeframe.reduce((sum, entry) => sum + entry.collapsedBackupCount, 0)
    : 0

  const carClassByLower = new Map<string, string>()
  const originalClassToCanonical = new Map<string, string>()
  const originalNamesByCanonicalClass = new Map<string, Set<string>>()
  const teamByLower = new Map<string, string>()

  for (const entry of entriesInTimeframe) {
    const trimmedClass = entry.carClassName.trim()
    if (trimmedClass) {
      const key = trimmedClass.toLowerCase()
      const canonical = carClassByLower.get(key) ?? trimmedClass
      if (!carClassByLower.has(key)) {
        carClassByLower.set(key, canonical)
      }
      const trimmedOriginal = entry.carClassOriginalName.trim()
      if (trimmedOriginal) {
        const origKey = trimmedOriginal.toLowerCase()
        if (!originalClassToCanonical.has(origKey)) {
          originalClassToCanonical.set(origKey, canonical)
        }
        if (origKey !== key) {
          let originals = originalNamesByCanonicalClass.get(canonical)
          if (!originals) {
            originals = new Set<string>()
            originalNamesByCanonicalClass.set(canonical, originals)
          }
          originals.add(trimmedOriginal)
        }
      }
    }
    const trimmedTeam = entry.teamFilterValue?.trim()
    if (trimmedTeam) {
      const teamKey = trimmedTeam.toLowerCase()
      if (!teamByLower.has(teamKey)) {
        teamByLower.set(teamKey, trimmedTeam)
      }
    }
  }

  const availableCarClasses = Array.from(carClassByLower.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  )
  const carClassHoverTitleByDisplayName: Record<string, string> = {}
  for (const displayName of availableCarClasses) {
    const originals = originalNamesByCanonicalClass.get(displayName)
    if (originals && originals.size > 0) {
      const sortedOriginals = Array.from(originals).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' })
      )
      carClassHoverTitleByDisplayName[displayName] = sortedOriginals.join(', ')
    }
  }
  const availableTeams = Array.from(teamByLower.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  )

  const rawCarClass = state.carClass.trim()
  const rawCarClassLower = rawCarClass.toLowerCase()
  const resolvedCarClass = rawCarClass
    ? (carClassByLower.get(rawCarClassLower) ??
      originalClassToCanonical.get(rawCarClassLower) ??
      rawCarClass)
    : ''
  const targetCarClass = resolvedCarClass.toLowerCase()
  const targetTeam = state.team.trim().toLowerCase()
  const searchNeedle = state.q.trim().toLowerCase()

  const filteredEntries = entriesInTimeframe.filter((entry) => {
    if (state.source === 'registered' && entry.entrySource !== 'REGISTERED') {
      return false
    }
    if (state.source === 'spontaneous' && entry.entrySource !== 'SPONTANEOUS') {
      return false
    }
    if (!matchesOutcomeFilter(entry.outcome, state.outcome)) {
      return false
    }
    if (targetCarClass && entry.carClassName.trim().toLowerCase() !== targetCarClass) {
      return false
    }
    if (targetTeam && (entry.teamFilterValue ?? '').trim().toLowerCase() !== targetTeam) {
      return false
    }
    if (searchNeedle) {
      const driverNames = entry.drivers.map((d) => d.name).join(' ')
      const haystack =
        `${entry.eventName} ${entry.trackName} ${entry.trackConfig ?? ''} ${entry.teamDisplayName} ${entry.registeredTeamName ?? ''} ${driverNames} ${entry.carClassName} ${entry.carClassOriginalName}`.toLowerCase()
      if (!haystack.includes(searchNeedle)) {
        return false
      }
    }
    return true
  })

  const seasonGroups = groupCompletedEntriesBySeason(filteredEntries)

  const isDefaultTimeframe =
    resolvedTimeframe.timeframe === 'rolling' &&
    resolvedTimeframe.selectedRollingWindow === DRIVER_HUB_DEFAULT_ROLLING_WINDOW

  const hasActiveFilters = Boolean(
    !isDefaultTimeframe ||
    searchNeedle ||
    state.source !== 'all' ||
    state.outcome !== 'all' ||
    resolvedCarClass ||
    targetTeam ||
    !state.collapseBackups
  )

  return {
    entries: filteredEntries,
    seasonGroups,
    resolvedTimeframe,
    totalInTimeframe: entriesInTimeframe.length,
    matchingCount: filteredEntries.length,
    collapsedBackupCount,
    availableCarClasses,
    carClassHoverTitleByDisplayName,
    availableTeams,
    resolvedCarClass,
    hasActiveFilters,
  }
}

export function buildDriverHubIdentity(user: {
  id: string
  name: string | null
  image: string | null
  iracingName?: string | null
  iracingCustomerId?: number | null
  racerStats?: ReadonlyArray<{
    categoryId: number
    category: string
    groupName: string
    licenseGroup: number
    safetyRating: number
    irating: number
    color?: string | null
  }>
}): DriverHubIdentity {
  const displayName = user.name?.trim() || user.iracingName?.trim() || 'Driver'
  const rawStats = user.racerStats ?? []
  const licenses: DriverHubLicenseBadge[] = rawStats.map((stat) => {
    const resolvedGroup = resolveDriverLicenseLevel(stat) ?? stat.licenseGroup
    const groupLabel =
      getLicenseForGroup(resolvedGroup) !== 'N/A'
        ? getLicenseForGroup(resolvedGroup)
        : stat.groupName
    return {
      categoryId: stat.categoryId,
      category: stat.category,
      groupName: stat.groupName,
      licenseGroup: resolvedGroup,
      safetyRating: stat.safetyRating,
      irating: stat.irating,
      color: getLicenseColor(groupLabel),
    }
  })

  const primaryStat = selectPrimaryRacerStats(licenses)
  const primaryLicense = primaryStat
    ? (licenses.find((l) => l.categoryId === primaryStat.categoryId) ?? licenses[0] ?? null)
    : null

  return {
    id: user.id,
    displayName,
    initials: getDriverInitials(displayName),
    image: sanitizeAvatarUrl(user.image),
    iracingCustomerId: user.iracingCustomerId ?? null,
    primaryLicense,
    licenses,
  }
}
