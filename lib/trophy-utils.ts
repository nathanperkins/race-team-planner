import { getIracingSeasonInfo } from './season-utils'

export type TrophyTier = 'GOLD' | 'SILVER' | 'BRONZE'

export type TrophyKind = 'PODIUM' | 'DENTISTRY'

/**
 * Strict upper bounds (`incidentsPerHour < threshold`) for Dentistry Award tiers.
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
export const DENTISTRY_AWARD_EXPLANATION = `Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold < ${DENTISTRY_THRESHOLDS.GOLD}x/hr · Silver < ${DENTISTRY_THRESHOLDS.SILVER}x/hr · Bronze < ${DENTISTRY_THRESHOLDS.BRONZE}x/hr.`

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
  } | null
}

export interface TrophyRaceResultInput {
  id: string
  subsessionId: number
  eventName: string
  seriesName?: string | null
  trackName: string
  trackConfig?: string | null
  carClassName: string
  teamName?: string | null
  startTime: Date | string
  raceDurationMins: number | null | undefined
  finishPositionInClass: number
  carsInClass: number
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
  name: string
  isRegisteredUser: boolean
}

interface TrophyCardBase {
  cardId: string
  kind: TrophyKind
  tier: TrophyTier
  raceResultId: string
  subsessionId: number
  eventName: string
  trackName: string
  trackConfig: string | null
  carClassName: string
  startTime: Date
  seasonLabel: string
  strengthOfField: number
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
 * Determines whether a team race result qualifies for a clean-driving Dentistry Award.
 * Requires finishing the race without disqualification and a positive race duration.
 * Uses strict `<` thresholds (`< 2` Gold, `< 3` Silver, `< 4` Bronze incidents/hour).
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

  // Compare via integer-preserving cross-multiplication (`incidents * 60 < tier * durationMins`)
  // so exact boundaries like 7x in 105m (4.0x/hr) are not distorted by IEEE 754 rounding.
  const scaledIncidents = incidents * 60
  let tier: TrophyTier | null = null
  if (scaledIncidents < DENTISTRY_THRESHOLDS.GOLD * raceDurationMins) {
    tier = 'GOLD'
  } else if (scaledIncidents < DENTISTRY_THRESHOLDS.SILVER * raceDurationMins) {
    tier = 'SILVER'
  } else if (scaledIncidents < DENTISTRY_THRESHOLDS.BRONZE * raceDurationMins) {
    tier = 'BRONZE'
  }

  if (!tier) {
    return null
  }

  const durationHours = raceDurationMins / 60
  const incidentsPerHour = scaledIncidents / raceDurationMins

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

export function formatDentistryBadge(award: DentistryAward): string {
  return `${TIER_LABELS[award.tier]} Dentistry · ${award.incidentsPerHour.toFixed(2)}x/hr`
}

export function formatDentistrySummary(incidents: number, durationMins: number): string {
  const durationLabel = formatTrophyDuration(durationMins)
  return durationLabel ? `${incidents}x in ${durationLabel}` : `${incidents}x`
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

function resolveDrivers(drivers: readonly TrophyDriverInput[]): TrophyDriverDisplay[] {
  return drivers
    .map((driver) => {
      const plannerName = driver.user?.name?.trim()
      const iracingName = driver.displayName.trim()
      return {
        custId: driver.custId,
        name: plannerName || iracingName || `Driver #${driver.custId}`,
        isRegisteredUser: Boolean(plannerName),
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
    const sharedBase = {
      raceResultId: result.id,
      subsessionId: result.subsessionId,
      eventName: result.eventName,
      trackName: result.trackName,
      trackConfig: result.trackConfig?.trim() ? result.trackConfig.trim() : null,
      carClassName: result.carClassName,
      startTime,
      seasonLabel: getIracingSeasonLabel(startTime),
      strengthOfField: result.strengthOfField,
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

    if (dentistryAward && typeof result.raceDurationMins === 'number') {
      cards.push({
        ...sharedBase,
        cardId: `${result.id}:dentistry`,
        kind: 'DENTISTRY',
        tier: dentistryAward.tier,
        award: dentistryAward,
        raceDurationMins: result.raceDurationMins,
      })
    }
  }

  return cards
}
