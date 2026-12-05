import { z } from 'zod'
import type { DentistryAward, TrophyTier } from '@/lib/trophy-utils'
import { isValidRouteId } from '@/lib/validation'

export const MAX_POSTGRES_INT4 = 2_147_483_647
export const MIN_POSTGRES_INT4 = -2_147_483_648
export const MAX_EVENT_NAME_OVERRIDE_LENGTH = 200
export const MAX_SELECTED_TEAMS_PER_IMPORT = 25

const POSITIVE_DIGITS_PATTERN = /^\d{1,10}$/

/**
 * Strictly parses a Subsession ID string or number into a positive 32-bit signed integer.
 * Rejects partial numeric strings (e.g. "123abc"), negatives, zero, floats, and Int4 overflows.
 */
export function parseSubsessionIdInput(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_POSTGRES_INT4) {
      return null
    }
    return raw
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!POSITIVE_DIGITS_PATTERN.test(trimmed)) {
      return null
    }
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_POSTGRES_INT4) {
      return null
    }
    return parsed
  }

  return null
}

export const previewSubsessionInputSchema = z.object({
  subsessionId: z
    .number()
    .int('Subsession ID must be a whole number.')
    .min(1, 'Subsession ID must be a positive integer.')
    .max(MAX_POSTGRES_INT4, 'Subsession ID is out of range.'),
})

export const importSubsessionInputSchema = z.object({
  subsessionId: z
    .number()
    .int('Subsession ID must be a whole number.')
    .min(1, 'Subsession ID must be a positive integer.')
    .max(MAX_POSTGRES_INT4, 'Subsession ID is out of range.'),
  iracingTeamIds: z
    .array(
      z
        .number()
        .int('Team ID must be a whole number.')
        .min(MIN_POSTGRES_INT4, 'Team ID is out of range.')
        .max(MAX_POSTGRES_INT4, 'Team ID is out of range.')
        .refine((id) => id !== 0, 'Team ID cannot be zero.')
    )
    .min(1, 'Select at least one team entry to import.')
    .max(MAX_SELECTED_TEAMS_PER_IMPORT, 'Too many team entries selected.'),
  eventId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || isValidRouteId(val), 'Invalid planner event selection.'),
  eventNameOverride: z
    .string()
    .trim()
    .max(
      MAX_EVENT_NAME_OVERRIDE_LENGTH,
      `Custom event name must be ${MAX_EVENT_NAME_OVERRIDE_LENGTH} characters or fewer.`
    )
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
})

export type ImportSubsessionInput = z.input<typeof importSubsessionInputSchema>

export interface ImportRaceResultDriverPreview {
  custId: number
  displayName: string
  lapsComplete: number
  incidents: number
  linkedUserId: string | null
  linkedUserName: string | null
}

export interface ImportRaceResultTeamPreview {
  iracingTeamId: number
  teamName: string
  matchedOrgTeamId: string | null
  matchedOrgTeamName: string | null
  carClassId: number
  carClassName: string
  carClassShortName: string | null
  carName: string | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  lapsComplete: number
  incidents: number
  reasonOut: string | null
  isDisqualified: boolean
  isFinished: boolean
  podiumTier: TrophyTier | null
  dentistryAward: DentistryAward | null
  alreadyImported: boolean
  existingEventName: string | null
  existingEventId: string | null
  drivers: ImportRaceResultDriverPreview[]
}

export interface ImportPlannerEventOption {
  id: string
  name: string
  track: string
  startTime: string
  durationMins: number | null
  isSuggestedMatch: boolean
}

export interface SubsessionPreviewData {
  subsessionId: number
  seriesId: number | null
  seriesName: string
  sessionName: string | null
  defaultEventName: string
  trackName: string
  trackConfig: string | null
  startTime: string
  endTime: string | null
  officialSession: boolean
  eventStrengthOfField: number
  eventLapsComplete: number
  raceDurationMins: number | null
  carsOverall: number
  iracingResultUrl: string
  teamEntries: ImportRaceResultTeamPreview[]
  preselectedTeamIds: number[]
  plannerEvents: ImportPlannerEventOption[]
  suggestedEventId: string | null
}

export type PreviewSubsessionResult =
  | {
      success: true
      preview: SubsessionPreviewData
    }
  | {
      success: false
      error: string
    }

export interface ImportedTeamResultSummary {
  iracingTeamId: number
  teamName: string
  created: boolean
  driversCount: number
}

export type ImportSubsessionResult =
  | {
      success: true
      subsessionId: number
      importedCount: number
      createdCount: number
      updatedCount: number
      driversCount: number
      eventName: string
      linkedEventId: string | null
      results: ImportedTeamResultSummary[]
    }
  | {
      success: false
      error: string
    }
