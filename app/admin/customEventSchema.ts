import { z } from 'zod'
import { DEFAULT_TIMEZONE, isValidTimeZone, parseDateTimeInTimeZone } from '@/lib/timezone-utils'
import { normalizeSportingRuleset } from '@/lib/sporting-ruleset'
import { ROUTE_ID_PATTERN } from '@/lib/validation'

export const MAX_CUSTOM_EVENT_CAR_CLASSES = 30
export const MAX_CAR_CLASS_NAME_LENGTH = 100

export interface SyncedCarClassOption {
  id: string
  name: string
  shortName: string
  alias?: string | null
  externalId: number
}

/**
 * Splits a comma-separated custom car classes string into trimmed,
 * case-insensitively deduplicated class names while preserving first-seen casing.
 */
export function parseCustomCarClassNames(raw: string): string[] {
  const seen = new Set<string>()
  const names: string[] = []

  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    names.push(trimmed)
  }

  return names
}

export const sportingRulesetFieldSchema = z
  .string()
  .max(64, 'Invalid sporting ruleset')
  .trim()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    if (!val) return null
    const normalized = normalizeSportingRuleset(val)
    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid sporting ruleset selected',
      })
      return z.NEVER
    }
    return normalized
  })

export const customEventSchema = z
  .object({
    id: z.string().max(64).optional(),
    name: z
      .string()
      .trim()
      .min(1, 'Event Name is required')
      .max(200, 'Event Name must be 200 characters or less'),
    track: z
      .string()
      .trim()
      .min(1, 'Track is required')
      .max(200, 'Track must be 200 characters or less'),
    trackConfig: z
      .string()
      .max(200, 'Track Config must be 200 characters or less')
      .nullable()
      .optional(),
    description: z
      .string()
      .max(5000, 'Description must be 5000 characters or less')
      .nullable()
      .optional(),
    carClassIds: z
      .array(z.string().trim().regex(ROUTE_ID_PATTERN, 'Invalid car class ID'))
      .max(MAX_CUSTOM_EVENT_CAR_CLASSES, 'At most 30 car classes are allowed')
      .default([]),
    carClasses: z
      .string()
      .trim()
      .max(500, 'Car Classes must be 500 characters or less')
      .default(''),
    timeZone: z
      .string()
      .max(100)
      .default(DEFAULT_TIMEZONE)
      .refine((tz) => isValidTimeZone(tz), {
        message: 'Invalid time zone selected.',
      }),
    startTimes: z
      .array(
        z.date({
          message: 'Invalid date format in one of the start times.',
        })
      )
      .min(1, 'At least one timeslot is required')
      .max(50, 'At most 50 timeslots are allowed'),
    raceIds: z.array(z.string().max(64)).max(50, 'At most 50 race IDs are allowed').optional(),
    durationMins: z
      .number()
      .int('Duration must be a whole number')
      .min(1, 'Duration must be at least 1 minute')
      .max(10080, 'Duration must be at most 10080 minutes (7 days)')
      .nullable()
      .optional(),
    licenseGroup: z.number().int().min(1).max(7).nullable().optional(),
    tempValue: z.number().int().min(-100).max(200).nullable().optional(),
    tempUnits: z.number().int().min(0).max(1).nullable().optional(),
    relHumidity: z.number().int().min(0).max(100).nullable().optional(),
    skies: z.number().int().min(0).max(10).nullable().optional(),
    precipChance: z.number().int().min(0).max(100).nullable().optional(),
    sportingRuleset: sportingRulesetFieldSchema,
  })
  .superRefine((data, ctx) => {
    const uniqueCarClassIds = Array.from(new Set(data.carClassIds))
    const rawCustomNames = data.carClasses
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    if (rawCustomNames.some((name) => name.length > MAX_CAR_CLASS_NAME_LENGTH)) {
      ctx.addIssue({
        code: 'custom',
        path: ['carClasses'],
        message: 'Each car class name must be 100 characters or less',
      })
    }

    const uniqueCustomNames = parseCustomCarClassNames(data.carClasses)
    const totalUniqueCount = uniqueCarClassIds.length + uniqueCustomNames.length

    if (totalUniqueCount === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['carClasses'],
        message: 'Car Classes are required',
      })
    } else if (
      data.carClassIds.length <= MAX_CUSTOM_EVENT_CAR_CLASSES &&
      totalUniqueCount > MAX_CUSTOM_EVENT_CAR_CLASSES
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['carClasses'],
        message: 'At most 30 car classes are allowed',
      })
    }
  })

export const customEventFormSchema = customEventSchema

export type ParsedCustomEventData = z.infer<typeof customEventSchema>

// The UI components expect the carClasses to be passed from the DB as an array.
export interface CustomEventData {
  id?: string
  name?: string
  track?: string
  trackConfig?: string | null
  description?: string | null
  durationMins?: number | null
  licenseGroup?: number | null
  tempValue?: number | null
  tempUnits?: number | null
  relHumidity?: number | null
  skies?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  carClasses?: Array<{
    id?: string
    name?: string
    shortName: string
    alias?: string | null
    externalId?: number
  }>
  races?: Array<{
    id: string
    startTime: Date | string
    endTime?: Date | string
  }>
  startTime?: Date | string
  endTime?: Date | string
}

export function validateCustomEventForm(formData: FormData) {
  const rawTimeZone = formData.get('timeZone')?.toString() || DEFAULT_TIMEZONE
  const rawStartTimes = formData.getAll('startTimes').map((val) => val.toString())
  const rawRaceIds = formData.getAll('raceIds').map((val) => val.toString())
  const rawCarClassIds = formData
    .getAll('carClassIds')
    .map((val) => val.toString())
    .filter(Boolean)

  // Pair startTimes and raceIds BEFORE filtering blank rows so indices stay aligned
  const pairedTimeslots = rawStartTimes
    .map((rawTime, index) => ({
      rawTime,
      raceId: rawRaceIds[index] ?? '',
    }))
    .filter((slot) => slot.rawTime !== '')

  const parseTimeZone = isValidTimeZone(rawTimeZone) ? rawTimeZone : DEFAULT_TIMEZONE
  const parsedStartTimes = pairedTimeslots.map((slot) =>
    parseDateTimeInTimeZone(slot.rawTime, parseTimeZone)
  )

  const data = {
    id: formData.get('eventId')?.toString() || undefined,
    name: formData.get('name')?.toString() || '',
    track: formData.get('track')?.toString() || '',
    trackConfig: formData.get('trackConfig')?.toString() || null,
    description: formData.get('description')?.toString() || null,
    carClassIds: rawCarClassIds,
    carClasses: formData.get('carClasses')?.toString() || '',
    timeZone: rawTimeZone,
    startTimes: parsedStartTimes,
    raceIds: rawRaceIds.length > 0 ? pairedTimeslots.map((slot) => slot.raceId) : undefined,
    durationMins: formData.get('durationMins') ? Number(formData.get('durationMins')) : null,
    licenseGroup: formData.get('licenseGroup') ? Number(formData.get('licenseGroup')) : null,
    tempValue: formData.get('tempValue') ? Number(formData.get('tempValue')) : null,
    tempUnits: formData.get('tempUnits') ? Number(formData.get('tempUnits')) : null,
    relHumidity: formData.get('relHumidity') ? Number(formData.get('relHumidity')) : null,
    skies: formData.get('skies') ? Number(formData.get('skies')) : null,
    precipChance: formData.get('precipChance') ? Number(formData.get('precipChance')) : null,
    sportingRuleset: formData.get('sportingRuleset')?.toString() || null,
  }

  const result = customEventSchema.safeParse(data)

  if (!result.success) {
    const errorMessages = result.error.issues.map((err) => `${err.message}`)
    return {
      success: false as const,
      error: `Please fix the following: ${errorMessages.join(', ')}`,
    }
  }

  return { success: true as const, data: result.data, startDates: result.data.startTimes }
}
