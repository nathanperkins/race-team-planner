import { getIracingSeasonInfo } from './season-utils'

export type TrophyTier = 'GOLD' | 'SILVER' | 'BRONZE'

export type TrophyKind = 'PODIUM' | 'DENTISTRY'

/**
 * Inclusive upper bounds (`incidentsPerHour <= threshold`) for Dentistry Award tiers,
 * evaluated after rounding race duration up to the nearest 5 minutes.
 */
export const DENTISTRY_THRESHOLDS = {
  GOLD: 2,
  SILVER: 3,
  BRONZE: 4,
} as const

/**
 * Canonical user-facing explanation of Dentistry Award eligibility and tier cutoffs.
 * Shared across tooltips and footers so copy never drifts from `DENTISTRY_THRESHOLDS`.
 */
export const DENTISTRY_AWARD_EXPLANATION = `Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ ${DENTISTRY_THRESHOLDS.GOLD}x/hr · Silver ≤ ${DENTISTRY_THRESHOLDS.SILVER}x/hr · Bronze ≤ ${DENTISTRY_THRESHOLDS.BRONZE}x/hr (duration rounded up to the nearest 5 min).`

export interface PodiumEligibilityInput {
  isFinished: boolean
  isDisqualified: boolean
  finishPositionInClass: number
}

export interface DentistryEligibilityInput {
  isFinished: boolean
  isDisqualified: boolean
  incidents: number
  raceDurationMins: number | null | undefined
}

export interface DentistryAward {
  tier: TrophyTier
  incidentsPerHour: number
  incidents: number
  durationHours: number
}

export interface TrophyDriverInput {
  custId: number
  displayName: string
  user?: {
    id?: string
    name: string | null
    image?: string | null
  } | null
}

export interface TrophyRaceResultInput {
  id: string
  subsessionId: number
  eventId?: string | null
  eventName: string
  seriesName?: string | null
  trackName: string
  trackConfig?: string | null
  carClassName: string
  carClassOriginalName?: string | null
  carClassHoverTitle?: string | null
  teamName?: string | null
  startTime: Date | string
  raceDurationMins: number | null | undefined
  lapsComplete?: number | null
  finishPositionInClass: number
  carsInClass: number
  carsOverall?: number | null
  /** Optional split count across the event timeslot (when available from associated_subsession_ids or sample data). */
  splitCount?: number | null
  strengthOfField: number
  incidents: number
  isFinished: boolean
  isDisqualified: boolean
  drivers: readonly TrophyDriverInput[]
  /** Server-evaluated flag indicating whether the currently signed-in viewer drove in this race. */
  viewerDrove?: boolean
}

export interface TrophyDriverDisplay {
  custId: number
  userId: string | null
  name: string
  isRegisteredUser: boolean
  image: string | null
}

export interface TrophyCardBase {
  cardId: string
  kind: TrophyKind
  tier: TrophyTier
  raceResultId: string
  subsessionId: number
  eventId?: string | null
  eventName: string
  seriesName?: string | null
  teamName?: string | null
  trackName: string
  trackConfig: string | null
  carClassName: string
  carClassOriginalName?: string | null
  carClassHoverTitle?: string | null
  startTime: Date
  seasonLabel: string
  strengthOfField: number
  finishPositionInClass?: number | null
  carsInClass?: number
  carsOverall?: number | null
  splitCount?: number | null
  raceDurationMins?: number | null
  lapsComplete?: number | null
  incidents?: number | null
  drivers: TrophyDriverDisplay[]
  viewerDrove: boolean
  iracingResultUrl: string
}

export interface PodiumTrophyCard extends TrophyCardBase {
  kind: 'PODIUM'
  finishPositionInClass: number
  carsInClass: number
}

export interface DentistryTrophyCard extends TrophyCardBase {
  kind: 'DENTISTRY'
  award: DentistryAward
  raceDurationMins: number
}

export type TrophyCard = PodiumTrophyCard | DentistryTrophyCard

export interface MarqueeEnduranceEventInput {
  raceDurationMins?: number | null
  eventName?: string | null
  seriesName?: string | null
}

export interface TrophyDisplayItem {
  itemId: string
  raceResultId: string
  subsessionId: number
  eventId: string | null
  eventName: string
  seriesName: string | null
  teamName: string | null
  trackName: string
  trackConfig: string | null
  carClassName: string
  carClassOriginalName?: string | null
  carClassHoverTitle?: string | null
  startTime: Date
  seasonLabel: string
  strengthOfField: number
  finishPositionInClass: number | null
  carsInClass: number
  carsOverall: number
  splitCount: number | null
  raceDurationMins: number | null
  lapsComplete: number | null
  incidents: number | null
  drivers: TrophyDriverDisplay[]
  viewerDrove: boolean
  iracingResultUrl: string
  podium: PodiumTrophyCard | null
  dentistry: DentistryTrophyCard | null
  isDual: boolean
  primaryTier: TrophyTier
  primaryKind: TrophyKind
  isMarquee: boolean
}

export interface TeamTrophyTotals {
  totalTrophies: number
  podiumTotal: number
  podiumGold: number
  podiumSilver: number
  podiumBronze: number
  dentistryTotal: number
  dentistryGold: number
  dentistrySilver: number
  dentistryBronze: number
  uniqueRaces: number
}

export interface TrophySeasonGroup {
  seasonLabel: string
  items: TrophyDisplayItem[]
}

export interface ExpandTrophyCardsOptions {
  viewerUserId?: string | null
  viewerCustomerId?: number | null
}

const TIER_LABELS: Record<TrophyTier, string> = {
  GOLD: 'Gold',
  SILVER: 'Silver',
  BRONZE: 'Bronze',
}

/**
 * Determines whether a team race result qualifies for a Podium Trophy (P1–P3 in class).
 * Requires finishing the race without disqualification; imposes no minimum class size.
 */
export function getPodiumTier(result: PodiumEligibilityInput): TrophyTier | null {
  if (!result.isFinished || result.isDisqualified) {
    return null
  }

  switch (result.finishPositionInClass) {
    case 1:
      return 'GOLD'
    case 2:
      return 'SILVER'
    case 3:
      return 'BRONZE'
    default:
      return null
  }
}

/**
 * Rounds a positive race duration (in minutes) up to the nearest 5-minute increment
 * (e.g. 359m → 360m, 360m → 360m, 361m → 365m) so short iRacing session finishes
 * don't penalize Dentistry Award clean-driving thresholds.
 */
export function roundUpDurationToFiveMins(durationMins: number): number {
  return Math.ceil(durationMins / 5) * 5
}

/**
 * Computes the team's clean-driving incident rate (`incidents / hr`) using the
 * same 5-minute ceiling duration rounding as Dentistry Awards, regardless of
 * whether the race earned a Dentistry tier. Returns `null` when incidents or
 * race duration telemetry is missing or invalid.
 */
export function computeIncidentsPerHour(
  incidents: number | null | undefined,
  raceDurationMins: number | null | undefined
): number | null {
  if (
    typeof raceDurationMins !== 'number' ||
    !Number.isFinite(raceDurationMins) ||
    raceDurationMins <= 0
  ) {
    return null
  }
  if (typeof incidents !== 'number' || !Number.isFinite(incidents) || incidents < 0) {
    return null
  }
  const effectiveDurationMins = roundUpDurationToFiveMins(raceDurationMins)
  return (incidents * 60) / effectiveDurationMins
}

/**
 * Determines whether a team race result qualifies for a clean-driving Dentistry Award.
 * Requires finishing the race without disqualification and a positive race duration.
 * Rounds race duration up to the nearest 5 minutes and uses inclusive `<=` thresholds
 * (`<= 2` Gold, `<= 3` Silver, `<= 4` Bronze incidents/hour).
 */
export function getDentistryAward(result: DentistryEligibilityInput): DentistryAward | null {
  if (!result.isFinished || result.isDisqualified) {
    return null
  }

  const { raceDurationMins, incidents } = result
  if (
    typeof raceDurationMins !== 'number' ||
    !Number.isFinite(raceDurationMins) ||
    raceDurationMins <= 0
  ) {
    return null
  }

  if (typeof incidents !== 'number' || !Number.isFinite(incidents) || incidents < 0) {
    return null
  }

  const effectiveDurationMins = roundUpDurationToFiveMins(raceDurationMins)

  // Compare via integer-preserving cross-multiplication (`incidents * 60 <= tier * effectiveDurationMins`)
  // so exact boundaries like 12x in 360m (2.00x/hr) are never distorted by IEEE 754 rounding.
  const scaledIncidents = incidents * 60
  let tier: TrophyTier | null = null
  if (scaledIncidents <= DENTISTRY_THRESHOLDS.GOLD * effectiveDurationMins) {
    tier = 'GOLD'
  } else if (scaledIncidents <= DENTISTRY_THRESHOLDS.SILVER * effectiveDurationMins) {
    tier = 'SILVER'
  } else if (scaledIncidents <= DENTISTRY_THRESHOLDS.BRONZE * effectiveDurationMins) {
    tier = 'BRONZE'
  }

  if (!tier) {
    return null
  }

  const durationHours = effectiveDurationMins / 60
  const incidentsPerHour = scaledIncidents / effectiveDurationMins

  return {
    tier,
    incidentsPerHour,
    incidents,
    durationHours,
  }
}

export function formatOrdinal(position: number): string {
  const rounded = Math.trunc(position)
  const mod100 = Math.abs(rounded) % 100
  if (mod100 >= 11 && mod100 <= 13) {
    return `${rounded}th`
  }

  switch (Math.abs(rounded) % 10) {
    case 1:
      return `${rounded}st`
    case 2:
      return `${rounded}nd`
    case 3:
      return `${rounded}rd`
    default:
      return `${rounded}th`
  }
}

export function formatTrophyTierLabel(tier: TrophyTier): string {
  return TIER_LABELS[tier]
}

export function formatTrophyDuration(durationMins: number): string {
  if (!Number.isFinite(durationMins) || durationMins <= 0) {
    return ''
  }

  const totalMins = Math.max(1, Math.round(durationMins))
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60

  if (hours > 0 && mins > 0) {
    return `${hours}h ${mins}m`
  }
  if (hours > 0) {
    return `${hours}h`
  }
  return `${mins}m`
}

export function formatPodiumBadge(
  finishPositionInClass: number,
  carsInClass: number,
  carClassName: string
): string {
  const place = formatOrdinal(finishPositionInClass)
  const trimmedClass = carClassName.trim()
  const hasFieldSize = Number.isFinite(carsInClass) && carsInClass > 0

  if (hasFieldSize && trimmedClass) {
    return `${place} of ${Math.trunc(carsInClass)} in ${trimmedClass}`
  }
  if (hasFieldSize) {
    return `${place} of ${Math.trunc(carsInClass)}`
  }
  if (trimmedClass) {
    return `${place} in ${trimmedClass}`
  }
  return place
}

export function formatPodiumAccessibleLabel(
  finishPositionInClass: number,
  carsInClass: number,
  carClassName: string
): string {
  const place = formatOrdinal(finishPositionInClass)
  const trimmedClass = carClassName.trim()
  const hasFieldSize = Number.isFinite(carsInClass) && carsInClass > 0
  const fieldCount = hasFieldSize ? Math.trunc(carsInClass) : 0
  const carsNoun = fieldCount === 1 ? 'car' : 'cars'

  if (hasFieldSize && trimmedClass) {
    return `${place} out of ${fieldCount} ${carsNoun} in ${trimmedClass}`
  }
  if (hasFieldSize) {
    return `${place} out of ${fieldCount} ${carsNoun}`
  }
  if (trimmedClass) {
    return `${place} in ${trimmedClass}`
  }
  return place
}

export function formatIncidentsPerHour(incidentsPerHour: number): string {
  return `${incidentsPerHour.toFixed(2)}x/hr`
}

export function formatDentistryBadge(award: DentistryAward): string {
  return `${TIER_LABELS[award.tier]} Dentistry · ${formatIncidentsPerHour(award.incidentsPerHour)}`
}

export function formatDentistrySummary(incidents: number, durationMins: number): string {
  const durationLabel = formatTrophyDuration(durationMins)
  return durationLabel ? `${incidents}x in ${durationLabel}` : `${incidents}x`
}

function normalizePositiveInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  const truncated = Math.trunc(value)
  return truncated > 0 ? truncated : null
}

/**
 * Formats a compact race finish stat (e.g. `P7/22` or `P7 / 22`) for marquee hero boxes.
 * Omits the denominator when `carsInClass` is missing or smaller than `finishPositionInClass`
 * (preventing fallback `carsInClass: 1` values from rendering `P7/1`), and falls back to `'FIN'`
 * only when no valid positive finish position is available.
 */
export function formatTrophyFinishStat(
  finishPositionInClass: number | null | undefined,
  carsInClass: number | null | undefined,
  separator = '/'
): string {
  const finishPos = normalizePositiveInt(finishPositionInClass)
  if (finishPos === null) {
    return 'FIN'
  }
  const fieldSize = normalizePositiveInt(carsInClass)
  if (fieldSize !== null && fieldSize >= finishPos) {
    return `P${finishPos}${separator}${fieldSize}`
  }
  return `P${finishPos}`
}

/**
 * Formats a race timestamp into an iRacing season label (e.g., `2026 S4`).
 * Safely falls back to the UTC calendar year for historical dates prior to the
 * 2025 S1 anchor supported by `getIracingSeasonInfo`.
 */
export function getIracingSeasonLabel(startTime: Date | string): string {
  const date = startTime instanceof Date ? startTime : new Date(startTime)
  if (!Number.isFinite(date.getTime())) {
    return ''
  }

  try {
    const info = getIracingSeasonInfo(date)
    return `${info.seasonYear} S${info.seasonQuarter}`
  } catch {
    return String(date.getUTCFullYear())
  }
}

export function getIracingResultUrl(subsessionId: number): string {
  return `https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=${encodeURIComponent(String(subsessionId))}`
}

const MARQUEE_ENDURANCE_PATTERNS: readonly RegExp[] = [
  /\bdaytona\s*24(?:h|hr|hrs|hour|hours)?\b|\b24\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?daytona\b|\brolex\s*24\b/i,
  /\bsebring\s*12(?:h|hr|hrs|hour|hours)?\b|\b12\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?sebring\b/i,
  /\bbathurst\s*12(?:h|hr|hrs|hour|hours)?\b|\b12\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?bathurst\b/i,
  /\bspa\s*24(?:h|hr|hrs|hour|hours)?\b|\b24\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?spa\b/i,
  /\ble\s*mans\s*24(?:h|hr|hrs|hour|hours)?\b|\b24\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+|du\s+)?le\s*mans\b/i,
  /\bn[uü]rburgring\s*24(?:h|hr|hrs|hour|hours)?\b|\b24\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?n[uü]rburgring\b/i,
  /\bpetit\s+le\s+mans\b/i,
  /\bwatkins\s+glen\s*6(?:h|hr|hrs|hour|hours)?\b|\b6\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+(?:the\s+)?)?(?:watkins\s+)?glen\b/i,
  /\bsuzuka\s*10(?:h|hr|hrs|hour|hours)?\b|\b10\s*(?:h|hr|hrs|hour|hours)?\s*(?:of\s+)?suzuka\b/i,
]

/**
 * Identifies marquee endurance races: 10h+ races (`raceDurationMins >= 600`) or iconic
 * special endurance events (Daytona 24, Sebring 12, Bathurst 12, Spa 24, Le Mans 24,
 * Nürburgring 24, Petit Le Mans, Watkins Glen 6, Suzuka 10).
 */
export function isMarqueeEnduranceEvent({
  raceDurationMins,
  eventName,
  seriesName,
}: MarqueeEnduranceEventInput): boolean {
  if (
    typeof raceDurationMins === 'number' &&
    Number.isFinite(raceDurationMins) &&
    raceDurationMins >= 600
  ) {
    return true
  }

  const combined = [eventName ?? '', seriesName ?? ''].join(' ').trim()
  if (!combined) {
    return false
  }

  return MARQUEE_ENDURANCE_PATTERNS.some((pattern) => pattern.test(combined))
}

const DISCORD_AVATAR_PATH_RE = /^\/(?:avatars|embed\/avatars)\//
const DICEBEAR_AVATAR_PATH_RE = /^\/9\.x\/avataaars\//
const UNSAFE_URL_CHARS_RE = /[\u0000-\u001F\u007F\s\\]/
const SAFE_EVENT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/
const MAX_AVATAR_URL_LENGTH = 2048

/**
 * Validates avatar URLs strictly against the allowlisted remote patterns in `next.config.ts`:
 * - `https://cdn.discordapp.com/avatars/...`
 * - `https://cdn.discordapp.com/embed/avatars/...`
 * - `https://api.dicebear.com/9.x/avataaars/...`
 * Rejects relative paths, arbitrary hosts, ports, userinfo, control chars, whitespace,
 * backslashes, and `..` path traversal segments.
 */
export function sanitizeAvatarUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') {
    return null
  }

  const trimmed = url.trim()
  if (!trimmed || trimmed.length > MAX_AVATAR_URL_LENGTH) {
    return null
  }

  if (UNSAFE_URL_CHARS_RE.test(trimmed)) {
    return null
  }

  const authorityMatch = trimmed.match(/^https:\/\/([^/?#]+)(\/[^?#]*)?/i)
  if (!authorityMatch) {
    return null
  }

  const rawAuthority = authorityMatch[1]
  const rawPath = authorityMatch[2] ?? ''
  if (/[:@]/.test(rawAuthority) || rawPath.includes('..')) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:') {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
    return null
  }

  const hostname = parsed.hostname.toLowerCase()
  const pathname = parsed.pathname
  if (pathname.includes('..')) {
    return null
  }

  try {
    const decodedPath = decodeURIComponent(pathname)
    if (decodedPath.includes('..') || UNSAFE_URL_CHARS_RE.test(decodedPath)) {
      return null
    }
  } catch {
    return null
  }

  if (hostname === 'cdn.discordapp.com' && DISCORD_AVATAR_PATH_RE.test(pathname)) {
    return parsed.toString()
  }

  if (hostname === 'api.dicebear.com' && DICEBEAR_AVATAR_PATH_RE.test(pathname)) {
    return parsed.toString()
  }

  return null
}

/**
 * Validates an internal event identifier before rendering `/events/<id>` links.
 */
export function sanitizeEventId(eventId: string | null | undefined): string | null {
  if (typeof eventId !== 'string') {
    return null
  }
  const trimmed = eventId.trim()
  return SAFE_EVENT_ID_RE.test(trimmed) ? trimmed : null
}

/**
 * Builds the canonical deep-link path to open a specific award in the Trophy Room inspect modal.
 */
export function buildTrophyDeepLinkPath(raceResultId: string): string {
  const safeId = sanitizeEventId(raceResultId)
  if (!safeId) {
    return '/trophy-room'
  }
  return `/trophy-room?trophy=${encodeURIComponent(safeId)}`
}

function resolveDrivers(drivers: readonly TrophyDriverInput[]): TrophyDriverDisplay[] {
  return drivers
    .map((driver) => {
      const plannerName = driver.user?.name?.trim()
      const iracingName = driver.displayName.trim()
      const userId = sanitizeEventId(driver.user?.id)
      return {
        custId: driver.custId,
        userId,
        name: plannerName || iracingName || `Driver #${driver.custId}`,
        isRegisteredUser: Boolean(plannerName || userId),
        image: sanitizeAvatarUrl(driver.user?.image),
      }
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.custId - b.custId
    )
}

function toTimestamp(startTime: Date | string): number {
  const date = startTime instanceof Date ? startTime : new Date(startTime)
  const time = date.getTime()
  return Number.isFinite(time) ? time : 0
}

/**
 * Expands eligible `RaceResult` rows into chronological (newest-first) Trophy Room cards.
 * Emits separate cards when a single race earns both a Podium Trophy and a Dentistry Award,
 * placing the Podium card immediately before the Dentistry card for the same race.
 */
export function expandTrophyCards(
  results: readonly TrophyRaceResultInput[],
  options?: ExpandTrophyCardsOptions
): TrophyCard[] {
  const viewerUserId =
    typeof options?.viewerUserId === 'string' && options.viewerUserId.length > 0
      ? options.viewerUserId
      : null
  const viewerCustomerId =
    typeof options?.viewerCustomerId === 'number' && Number.isFinite(options.viewerCustomerId)
      ? options.viewerCustomerId
      : null

  const sortedResults = [...results].sort((a, b) => {
    const timeDiff = toTimestamp(b.startTime) - toTimestamp(a.startTime)
    if (timeDiff !== 0) return timeDiff

    const subsessionDiff = b.subsessionId - a.subsessionId
    if (subsessionDiff !== 0) return subsessionDiff

    return a.id.localeCompare(b.id)
  })

  const cards: TrophyCard[] = []

  for (const result of sortedResults) {
    const podiumTier = getPodiumTier(result)
    const dentistryAward = getDentistryAward(result)

    if (!podiumTier && !dentistryAward) {
      continue
    }

    const viewerDrove =
      Boolean(result.viewerDrove) ||
      result.drivers.some(
        (driver) =>
          (viewerUserId !== null && driver.user?.id === viewerUserId) ||
          (viewerCustomerId !== null && driver.custId === viewerCustomerId)
      )

    const startTime =
      result.startTime instanceof Date ? result.startTime : new Date(result.startTime)
    const raceDurationMins =
      typeof result.raceDurationMins === 'number' &&
      Number.isFinite(result.raceDurationMins) &&
      result.raceDurationMins > 0
        ? result.raceDurationMins
        : null
    const lapsComplete =
      typeof result.lapsComplete === 'number' &&
      Number.isFinite(result.lapsComplete) &&
      result.lapsComplete > 0
        ? Math.trunc(result.lapsComplete)
        : null
    const incidents = normalizeNonNegativeInt(result.incidents)

    const finishPositionInClass = normalizePositiveInt(result.finishPositionInClass)
    const carsInClass =
      typeof result.carsInClass === 'number' &&
      Number.isFinite(result.carsInClass) &&
      result.carsInClass > 0
        ? Math.trunc(result.carsInClass)
        : 1
    const carsOverall =
      typeof result.carsOverall === 'number' &&
      Number.isFinite(result.carsOverall) &&
      result.carsOverall > 0
        ? Math.trunc(result.carsOverall)
        : carsInClass
    const splitCount =
      typeof result.splitCount === 'number' &&
      Number.isFinite(result.splitCount) &&
      result.splitCount > 0
        ? Math.trunc(result.splitCount)
        : null

    const sharedBase = {
      raceResultId: result.id,
      subsessionId: result.subsessionId,
      eventId: sanitizeEventId(result.eventId),
      eventName: result.eventName,
      seriesName: result.seriesName?.trim() ? result.seriesName.trim() : null,
      teamName: result.teamName?.trim() ? result.teamName.trim() : null,
      trackName: result.trackName,
      trackConfig: result.trackConfig?.trim() ? result.trackConfig.trim() : null,
      carClassName: result.carClassName,
      ...(result.carClassOriginalName ? { carClassOriginalName: result.carClassOriginalName } : {}),
      ...(result.carClassHoverTitle ? { carClassHoverTitle: result.carClassHoverTitle } : {}),
      startTime,
      seasonLabel: getIracingSeasonLabel(startTime),
      strengthOfField: result.strengthOfField,
      finishPositionInClass,
      carsInClass,
      carsOverall,
      splitCount,
      raceDurationMins,
      lapsComplete,
      incidents,
      drivers: resolveDrivers(result.drivers),
      viewerDrove,
      iracingResultUrl: getIracingResultUrl(result.subsessionId),
    }

    if (podiumTier) {
      cards.push({
        ...sharedBase,
        cardId: `${result.id}:podium`,
        kind: 'PODIUM',
        tier: podiumTier,
        finishPositionInClass: result.finishPositionInClass,
        carsInClass: result.carsInClass,
      })
    }

    if (dentistryAward && raceDurationMins !== null) {
      cards.push({
        ...sharedBase,
        cardId: `${result.id}:dentistry`,
        kind: 'DENTISTRY',
        tier: dentistryAward.tier,
        award: dentistryAward,
        raceDurationMins,
      })
    }
  }

  return cards
}

function normalizeNonNegativeInt(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null
}

function createDisplayItemFromCard(card: TrophyCard, itemId: string): TrophyDisplayItem {
  const podium = card.kind === 'PODIUM' ? card : null
  const dentistry = card.kind === 'DENTISTRY' ? card : null
  const raceDurationMins =
    card.kind === 'DENTISTRY' ? card.raceDurationMins : (card.raceDurationMins ?? null)
  const finishPositionInClass = normalizePositiveInt(card.finishPositionInClass)
  const incidents =
    card.kind === 'DENTISTRY'
      ? normalizeNonNegativeInt(card.award.incidents)
      : normalizeNonNegativeInt(card.incidents)
  const carsInClass =
    card.kind === 'PODIUM'
      ? card.carsInClass
      : typeof card.carsInClass === 'number' && card.carsInClass > 0
        ? card.carsInClass
        : 1
  const carsOverall =
    typeof card.carsOverall === 'number' && card.carsOverall > 0 ? card.carsOverall : carsInClass

  return {
    itemId,
    raceResultId: card.raceResultId,
    subsessionId: card.subsessionId,
    eventId: sanitizeEventId(card.eventId),
    eventName: card.eventName,
    seriesName: card.seriesName ?? null,
    teamName: card.teamName ?? null,
    trackName: card.trackName,
    trackConfig: card.trackConfig,
    carClassName: card.carClassName,
    ...(card.carClassOriginalName ? { carClassOriginalName: card.carClassOriginalName } : {}),
    ...(card.carClassHoverTitle ? { carClassHoverTitle: card.carClassHoverTitle } : {}),
    startTime: card.startTime,
    seasonLabel: card.seasonLabel,
    strengthOfField: card.strengthOfField,
    finishPositionInClass,
    carsInClass,
    carsOverall,
    splitCount: card.splitCount ?? null,
    raceDurationMins,
    lapsComplete: card.lapsComplete ?? null,
    incidents,
    drivers: card.drivers,
    viewerDrove: card.viewerDrove,
    iracingResultUrl: card.iracingResultUrl,
    podium,
    dentistry,
    isDual: false,
    primaryTier: card.tier,
    primaryKind: card.kind,
    isMarquee: isMarqueeEnduranceEvent({
      raceDurationMins,
      eventName: card.eventName,
      seriesName: card.seriesName,
    }),
  }
}

/**
 * Converts flat `TrophyCard` entries into `TrophyDisplayItem` records for rendering.
 * When `paired` is true, merges a race's PODIUM + DENTISTRY cards by `raceResultId`
 * into a single dual-award item (with `isDual: true` and `primaryTier: podium.tier`).
 */
export function buildTrophyDisplayItems(
  cards: readonly TrophyCard[],
  options: { paired: boolean }
): TrophyDisplayItem[] {
  if (!options.paired) {
    return cards.map((card) => createDisplayItemFromCard(card, card.cardId))
  }

  const items: TrophyDisplayItem[] = []
  const byRaceResultId = new Map<string, TrophyDisplayItem>()

  for (const card of cards) {
    const existing = byRaceResultId.get(card.raceResultId)
    if (!existing) {
      const item = createDisplayItemFromCard(card, card.raceResultId)
      byRaceResultId.set(card.raceResultId, item)
      items.push(item)
      continue
    }

    if (card.kind === 'PODIUM') {
      existing.podium = card
      existing.primaryTier = card.tier
      existing.primaryKind = 'PODIUM'
      const normalizedFinish = normalizePositiveInt(card.finishPositionInClass)
      if (normalizedFinish !== null) {
        existing.finishPositionInClass = normalizedFinish
      }
      if (existing.incidents === null) {
        existing.incidents = normalizeNonNegativeInt(card.incidents)
      }
    } else {
      existing.dentistry = card
      if (existing.raceDurationMins === null) {
        existing.raceDurationMins = card.raceDurationMins
      }
      if (existing.finishPositionInClass === null) {
        existing.finishPositionInClass = normalizePositiveInt(card.finishPositionInClass)
      }
      if (existing.incidents === null) {
        existing.incidents = normalizeNonNegativeInt(card.award.incidents)
      }
    }

    existing.isDual = Boolean(existing.podium && existing.dentistry)
    existing.isMarquee = isMarqueeEnduranceEvent({
      raceDurationMins: existing.raceDurationMins,
      eventName: existing.eventName,
      seriesName: existing.seriesName,
    })
  }

  return items
}

/**
 * Computes strictly team-wide Trophy Room totals across the active card set.
 * Intentionally never computes per-driver counts or rankings.
 */
export function computeTeamTrophyTotals(cards: readonly TrophyCard[]): TeamTrophyTotals {
  const uniqueRaceIds = new Set<string>()
  let podiumGold = 0
  let podiumSilver = 0
  let podiumBronze = 0
  let dentistryGold = 0
  let dentistrySilver = 0
  let dentistryBronze = 0

  for (const card of cards) {
    uniqueRaceIds.add(card.raceResultId)
    if (card.kind === 'PODIUM') {
      if (card.tier === 'GOLD') podiumGold += 1
      else if (card.tier === 'SILVER') podiumSilver += 1
      else podiumBronze += 1
    } else {
      if (card.tier === 'GOLD') dentistryGold += 1
      else if (card.tier === 'SILVER') dentistrySilver += 1
      else dentistryBronze += 1
    }
  }

  const podiumTotal = podiumGold + podiumSilver + podiumBronze
  const dentistryTotal = dentistryGold + dentistrySilver + dentistryBronze

  return {
    totalTrophies: podiumTotal + dentistryTotal,
    podiumTotal,
    podiumGold,
    podiumSilver,
    podiumBronze,
    dentistryTotal,
    dentistryGold,
    dentistrySilver,
    dentistryBronze,
    uniqueRaces: uniqueRaceIds.size,
  }
}

/**
 * Groups display items by `seasonLabel` while preserving their incoming chronological order.
 */
export function groupTrophyDisplayItemsBySeason(
  items: readonly TrophyDisplayItem[]
): TrophySeasonGroup[] {
  const groups: TrophySeasonGroup[] = []
  const bySeason = new Map<string, TrophySeasonGroup>()

  for (const item of items) {
    const label = item.seasonLabel.trim() || 'Other'
    let group = bySeason.get(label)
    if (!group) {
      group = { seasonLabel: label, items: [] }
      bySeason.set(label, group)
      groups.push(group)
    }
    group.items.push(item)
  }

  return groups
}

function formatDiscordDate(date: Date, timeZone: string): string {
  if (!Number.isFinite(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(date)
}

/**
 * Formats a celebratory, community-first Discord message for a Trophy Room item.
 * Includes the award deep link when `trophyUrl` is provided.
 */
export function formatDiscordTrophySummary(
  item: TrophyDisplayItem,
  timeZone: string,
  trophyUrl?: string | null
): string {
  const medal = item.primaryTier === 'GOLD' ? '🥇' : item.primaryTier === 'SILVER' ? '🥈' : '🥉'
  const headerIcon = item.podium ? medal : '🦷'
  const seasonSuffix = item.seasonLabel ? ` (${item.seasonLabel})` : ''
  const trackLabel = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const dateLabel = formatDiscordDate(item.startTime, timeZone)

  const lines: string[] = [
    `${headerIcon} **${item.eventName}**${seasonSuffix}`,
    dateLabel ? `📍 ${trackLabel} · ${dateLabel}` : `📍 ${trackLabel}`,
  ]

  if (item.podium) {
    lines.push(
      `🏆 Podium: ${formatPodiumBadge(
        item.podium.finishPositionInClass,
        item.podium.carsInClass,
        item.podium.carClassName
      )}`
    )
  }

  if (item.dentistry) {
    const cleanSummary = formatDentistrySummary(
      item.dentistry.award.incidents,
      item.dentistry.raceDurationMins
    )
    lines.push(`🦷 Dentistry: ${formatDentistryBadge(item.dentistry.award)} (${cleanSummary})`)
  }

  const telemetryParts: string[] = []
  if (item.teamName) {
    telemetryParts.push(`Team: ${item.teamName}`)
  }
  if (item.strengthOfField > 0) {
    telemetryParts.push(`SOF ${item.strengthOfField.toLocaleString('en-US')}`)
  }
  if (item.raceDurationMins) {
    const dur = formatTrophyDuration(item.raceDurationMins)
    if (dur) telemetryParts.push(dur)
  }
  if (item.lapsComplete) {
    telemetryParts.push(`${item.lapsComplete.toLocaleString('en-US')} laps`)
  }
  if (telemetryParts.length > 0) {
    lines.push(`🏎️ ${telemetryParts.join(' · ')}`)
  }

  if (item.drivers.length > 0) {
    lines.push(`👥 Drivers: ${item.drivers.map((d) => d.name).join(', ')}`)
  }

  const trimmedTrophyUrl = trophyUrl?.trim()
  if (trimmedTrophyUrl) {
    lines.push(`🏅 Trophy Room: ${trimmedTrophyUrl}`)
  }
  lines.push(`🔗 ${item.iracingResultUrl}`)

  return lines.join('\n')
}
