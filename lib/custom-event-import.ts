import { z } from 'zod'
import { DEFAULT_TIMEZONE, isValidTimeZone, parseDateTimeInTimeZone } from '@/lib/timezone-utils'
import { ROUTE_ID_PATTERN } from '@/lib/validation'
import {
  MAX_CAR_CLASS_NAME_LENGTH,
  MAX_CUSTOM_EVENT_CAR_CLASSES,
  sportingRulesetFieldSchema,
  type SyncedCarClassOption,
} from '@/app/admin/customEventSchema'
import { KNOWN_SPORTING_RULESET_CODES, normalizeSportingRuleset } from '@/lib/sporting-ruleset'

export type ImportFormat = 'json' | 'csv'
export type ImportFormatSelection = 'auto' | ImportFormat

export const MAX_IMPORT_PAYLOAD_CHARS = 250_000
export const MAX_IMPORT_EVENTS = 50
export const MAX_IMPORT_TIMESLOTS = 50
export const MAX_CSV_COLUMNS = 100
const MAX_ITEM_ERRORS = 12
const MIN_IMPORT_YEAR = 2000
const MAX_IMPORT_YEAR = 2100

const ISO_WITH_OFFSET_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|z|[+-]\d{2}:?\d{2})$/
const NAIVE_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function parseStrictIsoWithOffset(raw: string): Date | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > 64) return null

  const offsetMatch = ISO_WITH_OFFSET_RE.exec(trimmed)
  if (!offsetMatch) return null

  const year = Number(offsetMatch[1])
  const month = Number(offsetMatch[2])
  const day = Number(offsetMatch[3])
  const hour = Number(offsetMatch[4])
  const minute = Number(offsetMatch[5])
  const second = offsetMatch[6] ? Number(offsetMatch[6]) : 0
  const fracRaw = offsetMatch[7]
  const offsetRaw = offsetMatch[8]

  if (
    year < MIN_IMPORT_YEAR ||
    year > MAX_IMPORT_YEAR ||
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null
  }

  // Normalize offset to ECMA-262 canonical Z or ±HH:MM (handles Safari/WebKit colon-less ±HHMM)
  let normalizedOffset = offsetRaw.toUpperCase()
  if (normalizedOffset !== 'Z') {
    const sign = normalizedOffset[0]
    const digits = normalizedOffset.slice(1).replace(':', '')
    const offHour = Number(digits.slice(0, 2))
    const offMin = Number(digits.slice(2, 4))
    if (offHour > 23 || offMin > 59) return null
    normalizedOffset = `${sign}${digits.slice(0, 2)}:${digits.slice(2, 4)}`
  }

  // Truncate sub-millisecond fractional digits (e.g. microseconds from Python/Postgres) to ms
  const msPart = fracRaw ? `.${fracRaw.slice(0, 3).padEnd(3, '0')}` : ''
  const secPart = offsetMatch[6] ? `:${offsetMatch[6]}` : ':00'
  const canonicalIso = `${offsetMatch[1]}-${offsetMatch[2]}-${offsetMatch[3]}T${offsetMatch[4]}:${offsetMatch[5]}${secPart}${msPart}${normalizedOffset}`

  const parsed = new Date(canonicalIso)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

export interface NormalizedImportEvent {
  name: string
  track: string
  trackConfig: string | null
  description: string | null
  carClassIds: string[]
  customCarClasses: string[]
  matchedCarClasses: SyncedCarClassOption[]
  startTimesIso: string[]
  timeZone: string
  durationMins: number | null
  licenseGroup: number | null
  sportingRuleset: string | null
  tempValue: number | null
  tempUnits: number | null
  relHumidity: number | null
  skies: number | null
  precipChance: number | null
}

export interface ParsedImportEventItem {
  index: number
  sourceLabel: string
  valid: boolean
  errors: string[]
  duplicateWarning: boolean
  event: NormalizedImportEvent | null
  rawName: string
  rawTrack: string
}

export interface CustomEventImportParseResult {
  detectedFormat: ImportFormat
  fatalError: string | null
  items: ParsedImportEventItem[]
  validCount: number
  invalidCount: number
}

export interface ParseCustomEventImportOptions {
  format?: ImportFormatSelection
  availableCarClasses?: readonly SyncedCarClassOption[]
  existingEventNames?: readonly string[]
}

/**
 * Server-side submission schema for each event in a bulk import payload.
 * Never trusts client-computed preview objects; every field is strictly validated.
 */
export const importCustomEventSubmissionSchema = z
  .object({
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
      .trim()
      .max(200, 'Track Config must be 200 characters or less')
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    description: z
      .string()
      .trim()
      .max(5000, 'Description must be 5000 characters or less')
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    carClassIds: z
      .array(z.string().trim().regex(ROUTE_ID_PATTERN, 'Invalid car class ID'))
      .max(MAX_CUSTOM_EVENT_CAR_CLASSES, 'At most 30 car classes are allowed')
      .default([]),
    customCarClasses: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'Car class name cannot be blank')
          .max(MAX_CAR_CLASS_NAME_LENGTH, 'Each car class name must be 100 characters or less')
      )
      .max(MAX_CUSTOM_EVENT_CAR_CLASSES, 'At most 30 car classes are allowed')
      .default([]),
    startTimesIso: z
      .array(
        z
          .string()
          .trim()
          .max(64, 'Invalid start time')
          .refine((val) => parseStrictIsoWithOffset(val) !== null, 'Invalid start time')
      )
      .min(1, 'At least one timeslot is required')
      .max(MAX_IMPORT_TIMESLOTS, `At most ${MAX_IMPORT_TIMESLOTS} timeslots are allowed`),
    durationMins: z
      .number()
      .int('Duration must be a whole number')
      .min(1, 'Duration must be at least 1 minute')
      .max(10080, 'Duration must be at most 10080 minutes (7 days)')
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    licenseGroup: z
      .number()
      .int()
      .min(1)
      .max(7)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    sportingRuleset: sportingRulesetFieldSchema,
    tempValue: z
      .number()
      .int()
      .min(-100)
      .max(200)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    tempUnits: z
      .number()
      .int()
      .min(0)
      .max(1)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    relHumidity: z
      .number()
      .int()
      .min(0)
      .max(100)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    skies: z
      .number()
      .int()
      .min(0)
      .max(10)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    precipChance: z
      .number()
      .int()
      .min(0)
      .max(100)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
  })
  .superRefine((data, ctx) => {
    const uniqueIds = new Set(data.carClassIds)
    const uniqueCustom = new Set(data.customCarClasses.map((name) => name.toLowerCase()))
    const total = uniqueIds.size + uniqueCustom.size
    if (total === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['carClassIds'],
        message: 'At least one car class is required',
      })
    } else if (total > MAX_CUSTOM_EVENT_CAR_CLASSES) {
      ctx.addIssue({
        code: 'custom',
        path: ['carClassIds'],
        message: `At most ${MAX_CUSTOM_EVENT_CAR_CLASSES} car classes are allowed`,
      })
    }
  })

export const importCustomEventsBatchSchema = z.object({
  events: z
    .array(importCustomEventSubmissionSchema)
    .min(1, 'Select at least one valid event to import.')
    .max(MAX_IMPORT_EVENTS, `At most ${MAX_IMPORT_EVENTS} events can be imported at once.`),
})

export type ImportCustomEventSubmission = z.input<typeof importCustomEventSubmissionSchema>
export type ValidatedImportCustomEvent = z.output<typeof importCustomEventSubmissionSchema>

const LICENSE_LABELS: Record<number, string> = {
  1: 'Rookie',
  2: 'Class D',
  3: 'Class C',
  4: 'Class B',
  5: 'Class A',
  6: 'Pro',
  7: 'PWC',
}

const LICENSE_ALIASES: Record<string, number> = {
  '1': 1,
  r: 1,
  rookie: 1,
  '2': 2,
  d: 2,
  'class d': 2,
  'd class': 2,
  '3': 3,
  c: 3,
  'class c': 3,
  'c class': 3,
  '4': 4,
  b: 4,
  'class b': 4,
  'b class': 4,
  '5': 5,
  a: 5,
  'class a': 5,
  'a class': 5,
  '6': 6,
  pro: 6,
  '7': 7,
  pwc: 7,
  'pro/wc': 7,
}

const SKIES_LABELS: Record<number, string> = {
  0: 'Clear',
  1: 'Partly Cloudy',
  2: 'Mostly Cloudy',
  3: 'Overcast',
}

const SKIES_ALIASES: Record<string, number> = {
  '0': 0,
  clear: 0,
  sunny: 0,
  '1': 1,
  'partly cloudy': 1,
  'partly-cloudy': 1,
  partlycloudy: 1,
  '2': 2,
  'mostly cloudy': 2,
  'mostly-cloudy': 2,
  mostlycloudy: 2,
  '3': 3,
  overcast: 3,
  cloudy: 3,
}

const TEMP_UNITS_ALIASES: Record<string, number> = {
  '0': 0,
  f: 0,
  '°f': 0,
  fahrenheit: 0,
  imperial: 0,
  '1': 1,
  c: 1,
  '°c': 1,
  celsius: 1,
  metric: 1,
}

const FIELD_ALIASES: Record<string, string> = {
  name: 'name',
  eventname: 'name',
  event: 'name',
  title: 'name',
  track: 'track',
  trackname: 'track',
  circuit: 'track',
  trackconfig: 'trackConfig',
  config: 'trackConfig',
  configuration: 'trackConfig',
  layout: 'trackConfig',
  description: 'description',
  desc: 'description',
  notes: 'description',
  carclasses: 'carClasses',
  classes: 'carClasses',
  carclass: 'carClasses',
  starttimes: 'startTimes',
  timeslots: 'startTimes',
  starttime: 'startTimes',
  races: 'startTimes',
  sessions: 'startTimes',
  timezone: 'timeZone',
  tz: 'timeZone',
  durationmins: 'durationMins',
  durationminutes: 'durationMins',
  duration: 'durationMins',
  licensegroup: 'licenseGroup',
  license: 'licenseGroup',
  licenselevel: 'licenseGroup',
  sportingruleset: 'sportingRuleset',
  ruleset: 'sportingRuleset',
  carruleset: 'sportingRuleset',
  sportingrules: 'sportingRuleset',
  pitrules: 'sportingRuleset',
  pitruleset: 'sportingRuleset',
  tempvalue: 'tempValue',
  temperature: 'tempValue',
  temp: 'tempValue',
  tempunits: 'tempUnits',
  temperatureunits: 'tempUnits',
  relhumidity: 'relHumidity',
  humidity: 'relHumidity',
  skies: 'skies',
  sky: 'skies',
  precipchance: 'precipChance',
  precipitationchance: 'precipChance',
  precipitation: 'precipChance',
  rainchance: 'precipChance',
}

export function formatLicenseGroupLabel(value: number | null | undefined): string | null {
  if (value == null || !Object.hasOwn(LICENSE_LABELS, value)) return null
  return LICENSE_LABELS[value] ?? null
}

export function formatSkiesLabel(value: number | null | undefined): string | null {
  if (value == null || !Object.hasOwn(SKIES_LABELS, value)) return null
  return SKIES_LABELS[value] ?? null
}

export function formatTempUnitsSymbol(value: number | null | undefined): string {
  return value === 1 ? '°C' : '°F'
}

/**
 * Removes UTF-8 BOM, trims whitespace, and unwraps a single surrounding
 * Markdown code fence (e.g. ```json ... ``` or ```csv ... ```) in O(N) time.
 */
export function stripBomAndCodeFences(raw: string): string {
  const withoutBom = raw.replace(/^\uFEFF/, '').trim()
  if (!withoutBom.startsWith('```') || !withoutBom.endsWith('```') || withoutBom.length < 6) {
    return withoutBom
  }
  const firstLf = withoutBom.indexOf('\n')
  const firstCr = withoutBom.indexOf('\r')
  const firstNewline =
    firstLf === -1 ? firstCr : firstCr === -1 ? firstLf : Math.min(firstLf, firstCr)
  if (firstNewline === -1 || firstNewline >= withoutBom.length - 3) {
    return withoutBom
  }
  const header = withoutBom.slice(3, firstNewline).trim()
  if (!/^(?:json|csv|txt)?$/i.test(header)) {
    return withoutBom
  }
  const bodyStart =
    withoutBom[firstNewline] === '\r' && withoutBom[firstNewline + 1] === '\n'
      ? firstNewline + 2
      : firstNewline + 1
  return withoutBom.slice(bodyStart, -3).trim()
}

export function detectImportFormat(raw: string): ImportFormat {
  const cleaned = stripBomAndCodeFences(raw)
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    return 'json'
  }
  return 'csv'
}

/**
 * RFC 4180 compliant CSV parser supporting quoted fields, escaped quotes (`""`),
 * CRLF/LF line endings, and embedded newlines inside quoted fields.
 */
export function parseRfc4180Csv(text: string): { rows: string[][]; error: string | null } {
  const rows: string[][] = []
  let currentRow: string[] = []
  let currentField = ''
  let inQuotes = false
  let fieldStart = true

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        currentField += ch
      }
      continue
    }

    if (ch === '"' && fieldStart) {
      inQuotes = true
      fieldStart = false
      continue
    }

    if (ch === ',') {
      currentRow.push(currentField)
      currentField = ''
      fieldStart = true
      continue
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1
      }
      currentRow.push(currentField)
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow)
      }
      currentRow = []
      currentField = ''
      fieldStart = true
      continue
    }

    currentField += ch
    fieldStart = false
  }

  if (inQuotes) {
    return { rows: [], error: 'Malformed CSV: unclosed double quote.' }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField)
    if (currentRow.some((cell) => cell.trim() !== '')) {
      rows.push(currentRow)
    }
  }

  return { rows, error: null }
}

function truncateToken(value: string, maxLen = 60): string {
  return value.length > maxLen ? `${value.slice(0, maxLen)}…` : value
}

function normalizeHeaderKey(rawKey: string): string | null {
  const normalized = rawKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  return Object.hasOwn(FIELD_ALIASES, normalized) ? FIELD_ALIASES[normalized] : null
}

function normalizeRecordKeys(record: Record<string, unknown>): Record<string, unknown> {
  const out = Object.create(null) as Record<string, unknown>
  for (const [key, value] of Object.entries(record)) {
    const canonical = normalizeHeaderKey(key)
    if (canonical && !Object.hasOwn(out, canonical)) {
      out[canonical] = value
    }
  }
  return out
}

function parseStartTimeToken(raw: string, timeZone: string): Date | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64) return null

  const offsetDate = parseStrictIsoWithOffset(trimmed)
  if (offsetDate) {
    return offsetDate
  }

  const naiveMatch = NAIVE_DATETIME_RE.exec(trimmed)
  if (naiveMatch) {
    const year = Number(naiveMatch[1])
    const month = Number(naiveMatch[2])
    const day = Number(naiveMatch[3])
    const hour = Number(naiveMatch[4])
    const minute = Number(naiveMatch[5])
    const second = naiveMatch[6] ? Number(naiveMatch[6]) : 0

    if (
      year < MIN_IMPORT_YEAR ||
      year > MAX_IMPORT_YEAR ||
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return null
    }

    const secPart = naiveMatch[6] ? `:${naiveMatch[6]}` : ''
    const baseLocal = `${naiveMatch[1]}-${naiveMatch[2]}-${naiveMatch[3]}T${naiveMatch[4]}:${naiveMatch[5]}${secPart}`
    const parsed = parseDateTimeInTimeZone(baseLocal, timeZone)
    return Number.isFinite(parsed.getTime()) ? parsed : null
  }

  return null
}

function parseTextField(raw: unknown, fieldLabel: string): { value: string; error: string | null } {
  if (raw === undefined || raw === null) return { value: '', error: null }
  if (typeof raw === 'string') return { value: raw.trim(), error: null }
  return { value: '', error: `${fieldLabel} must be text` }
}

function parseOptionalInt(
  raw: unknown,
  fieldLabel: string,
  min: number,
  max: number
): { value: number | null; error: string | null } {
  if (raw === undefined || raw === null) return { value: null, error: null }
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return { value: null, error: `${fieldLabel} must be a whole number` }
  }
  if (typeof raw === 'string' && raw.trim() === '') return { value: null, error: null }
  const num = typeof raw === 'number' ? raw : Number(raw.trim())
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { value: null, error: `${fieldLabel} must be a whole number` }
  }
  if (num < min || num > max) {
    return { value: null, error: `${fieldLabel} must be between ${min} and ${max}` }
  }
  return { value: num, error: null }
}

function parseOptionalMappedInt(
  raw: unknown,
  aliases: Record<string, number>,
  fieldLabel: string,
  hint: string
): { value: number | null; error: string | null } {
  if (raw === undefined || raw === null) return { value: null, error: null }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { value: null, error: `Invalid ${fieldLabel} (${hint})` }
  }
  const str = String(raw).trim()
  if (str === '') return { value: null, error: null }
  const key = str.toLowerCase()
  if (!Object.hasOwn(aliases, key)) {
    return { value: null, error: `Invalid ${fieldLabel} "${truncateToken(str)}" (${hint})` }
  }
  return { value: aliases[key], error: null }
}

function parseStringList(
  raw: unknown,
  splitCommas: boolean,
  fieldLabel: string
): { values: string[]; error: string | null } {
  if (raw === undefined || raw === null) return { values: [], error: null }
  if (Array.isArray(raw)) {
    const values: string[] = []
    for (const item of raw) {
      if (item === undefined || item === null) continue
      if (typeof item !== 'string') {
        return { values: [], error: `${fieldLabel} entries must be text strings` }
      }
      const trimmed = item.trim()
      if (trimmed) values.push(trimmed)
    }
    return { values, error: null }
  }
  if (typeof raw !== 'string') {
    return { values: [], error: `${fieldLabel} must be a text string or array of strings` }
  }
  const str = raw.trim()
  if (!str) return { values: [], error: null }
  const delimiter = splitCommas ? /[;|,]/ : /[;|]/
  return {
    values: str
      .split(delimiter)
      .map((part) => part.trim())
      .filter(Boolean),
    error: null,
  }
}

function matchCarClasses(
  rawClassNames: string[],
  availableCarClasses: readonly SyncedCarClassOption[]
): {
  matchedCarClasses: SyncedCarClassOption[]
  carClassIds: string[]
  customCarClasses: string[]
} {
  // Prefer highest externalId when matching synced classes by shortName or full name
  const sortedAvailable = [...availableCarClasses].sort((a, b) => b.externalId - a.externalId)
  const byShortName = new Map<string, SyncedCarClassOption>()
  const byFullName = new Map<string, SyncedCarClassOption>()

  for (const cc of sortedAvailable) {
    const shortKey = cc.shortName.trim().toLowerCase()
    const fullKey = cc.name.trim().toLowerCase()
    if (shortKey && !byShortName.has(shortKey)) byShortName.set(shortKey, cc)
    if (fullKey && !byFullName.has(fullKey)) byFullName.set(fullKey, cc)
  }

  const matchedCarClasses: SyncedCarClassOption[] = []
  const matchedIds = new Set<string>()
  const customCarClasses: string[] = []
  const seenCustom = new Set<string>()
  const seenInputs = new Set<string>()

  for (const rawName of rawClassNames) {
    const trimmed = rawName.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seenInputs.has(key)) continue
    seenInputs.add(key)

    const matched = byShortName.get(key) ?? byFullName.get(key)
    if (matched) {
      if (!matchedIds.has(matched.id)) {
        matchedIds.add(matched.id)
        matchedCarClasses.push(matched)
      }
    } else if (!seenCustom.has(key)) {
      seenCustom.add(key)
      customCarClasses.push(trimmed)
    }
  }

  return {
    matchedCarClasses,
    carClassIds: matchedCarClasses.map((cc) => cc.id),
    customCarClasses,
  }
}

function validateAndNormalizeRecord(
  rawRecord: Record<string, unknown>,
  index: number,
  sourceLabel: string,
  availableCarClasses: readonly SyncedCarClassOption[],
  existingNameSet: ReadonlySet<string>,
  preErrors: string[] = []
): ParsedImportEventItem {
  const record = normalizeRecordKeys(rawRecord)
  const errors: string[] = []
  let overflowErrorCount = 0

  const pushError = (message: string) => {
    if (errors.length < MAX_ITEM_ERRORS) {
      errors.push(message)
    } else {
      overflowErrorCount += 1
    }
  }

  for (const preErr of preErrors) {
    pushError(preErr)
  }

  const nameField = parseTextField(record.name, 'Event Name')
  const trackField = parseTextField(record.track, 'Track')
  const trackConfigField = parseTextField(record.trackConfig, 'Track Config')
  const descriptionField = parseTextField(record.description, 'Description')

  const name = nameField.value
  const track = trackField.value
  const trackConfig = trackConfigField.value.length > 0 ? trackConfigField.value : null
  const description = descriptionField.value.length > 0 ? descriptionField.value : null

  if (nameField.error) pushError(nameField.error)
  else if (!name) pushError('Event Name is required')
  else if (name.length > 200) pushError('Event Name must be 200 characters or less')

  if (trackField.error) pushError(trackField.error)
  else if (!track) pushError('Track is required')
  else if (track.length > 200) pushError('Track must be 200 characters or less')

  if (trackConfigField.error) pushError(trackConfigField.error)
  else if (trackConfig && trackConfig.length > 200) {
    pushError('Track Config must be 200 characters or less')
  }

  if (descriptionField.error) pushError(descriptionField.error)
  else if (description && description.length > 5000) {
    pushError('Description must be 5000 characters or less')
  }

  const timeZoneField = parseTextField(record.timeZone, 'timeZone')
  if (timeZoneField.error) {
    pushError(timeZoneField.error)
  }
  const timeZone = timeZoneField.value || DEFAULT_TIMEZONE
  if (!timeZoneField.error && !isValidTimeZone(timeZone)) {
    pushError(
      `Invalid timeZone "${truncateToken(timeZone)}" (use an IANA timezone like UTC or America/New_York)`
    )
  }
  const effectiveTimeZone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE

  // Car classes
  const carClassList = parseStringList(record.carClasses, true, 'carClasses')
  if (carClassList.error) {
    pushError(carClassList.error)
  } else if (carClassList.values.length === 0) {
    pushError('At least one car class is required')
  }
  if (carClassList.values.some((c) => c.length > MAX_CAR_CLASS_NAME_LENGTH)) {
    pushError(`Each car class name must be ${MAX_CAR_CLASS_NAME_LENGTH} characters or less`)
  }
  const { matchedCarClasses, carClassIds, customCarClasses } = matchCarClasses(
    carClassList.values,
    availableCarClasses
  )
  if (carClassIds.length + customCarClasses.length > MAX_CUSTOM_EVENT_CAR_CLASSES) {
    pushError(`At most ${MAX_CUSTOM_EVENT_CAR_CLASSES} car classes are allowed`)
  }

  // Start times
  const startTimeList = parseStringList(record.startTimes, false, 'startTimes')
  const parsedDates: Date[] = []
  const seenIso = new Set<string>()
  if (startTimeList.error) {
    pushError(startTimeList.error)
  } else if (startTimeList.values.length === 0) {
    pushError('At least one startTime is required')
  } else if (startTimeList.values.length > MAX_IMPORT_TIMESLOTS * 2) {
    // Guard against huge semicolon-delimited payloads before looping
    pushError(`At most ${MAX_IMPORT_TIMESLOTS} timeslots are allowed`)
  } else {
    for (const token of startTimeList.values) {
      const parsed = parseStartTimeToken(token, effectiveTimeZone)
      if (!parsed) {
        pushError(
          `Invalid startTime "${truncateToken(token)}" (use ISO-8601 like 2026-03-21T13:00:00Z)`
        )
      } else {
        const iso = parsed.toISOString()
        if (!seenIso.has(iso)) {
          seenIso.add(iso)
          parsedDates.push(parsed)
        }
      }
    }
    if (parsedDates.length > MAX_IMPORT_TIMESLOTS) {
      pushError(`At most ${MAX_IMPORT_TIMESLOTS} timeslots are allowed`)
    }
  }
  parsedDates.sort((a, b) => a.getTime() - b.getTime())

  // Optional numeric/mapped fields
  const duration = parseOptionalInt(record.durationMins, 'durationMins', 1, 10080)
  if (duration.error) pushError(duration.error)

  const licenseGroup = parseOptionalMappedInt(
    record.licenseGroup,
    LICENSE_ALIASES,
    'licenseGroup',
    'use 1–7 or Rookie, Class D, Class C, Class B, Class A, Pro, PWC'
  )
  if (licenseGroup.error) pushError(licenseGroup.error)

  let sportingRuleset: string | null = null
  const sportingRulesetField = parseTextField(record.sportingRuleset, 'sportingRuleset')
  if (sportingRulesetField.error) {
    pushError(sportingRulesetField.error)
  } else if (sportingRulesetField.value) {
    const normalized = normalizeSportingRuleset(sportingRulesetField.value)
    if (!normalized) {
      pushError(
        `Invalid sportingRuleset "${truncateToken(sportingRulesetField.value)}" (use one of: ${KNOWN_SPORTING_RULESET_CODES.join(', ')})`
      )
    } else {
      sportingRuleset = normalized
    }
  }

  const tempValue = parseOptionalInt(record.tempValue, 'tempValue', -100, 200)
  if (tempValue.error) pushError(tempValue.error)

  const tempUnits = parseOptionalMappedInt(
    record.tempUnits,
    TEMP_UNITS_ALIASES,
    'tempUnits',
    'use 0/F/Fahrenheit or 1/C/Celsius'
  )
  if (tempUnits.error) pushError(tempUnits.error)

  const relHumidity = parseOptionalInt(record.relHumidity, 'relHumidity', 0, 100)
  if (relHumidity.error) pushError(relHumidity.error)

  const skies = parseOptionalMappedInt(
    record.skies,
    SKIES_ALIASES,
    'skies',
    'use 0–3 or Clear, Partly Cloudy, Mostly Cloudy, Overcast'
  )
  if (skies.error) pushError(skies.error)

  const precipChance = parseOptionalInt(record.precipChance, 'precipChance', 0, 100)
  if (precipChance.error) pushError(precipChance.error)

  if (overflowErrorCount > 0) {
    errors.push(`…and ${overflowErrorCount} more validation issue(s).`)
  }

  const duplicateWarning = name.length > 0 && existingNameSet.has(name.toLowerCase())

  if (errors.length > 0) {
    return {
      index,
      sourceLabel,
      valid: false,
      errors,
      duplicateWarning,
      event: null,
      rawName: name,
      rawTrack: track,
    }
  }

  return {
    index,
    sourceLabel,
    valid: true,
    errors: [],
    duplicateWarning,
    event: {
      name,
      track,
      trackConfig,
      description,
      carClassIds,
      customCarClasses,
      matchedCarClasses,
      startTimesIso: parsedDates.map((d) => d.toISOString()),
      timeZone: effectiveTimeZone,
      durationMins: duration.value,
      licenseGroup: licenseGroup.value,
      sportingRuleset,
      tempValue: tempValue.value,
      tempUnits: tempUnits.value,
      relHumidity: relHumidity.value,
      skies: skies.value,
      precipChance: precipChance.value,
    },
    rawName: name,
    rawTrack: track,
  }
}

/**
 * Parses and validates pasted or uploaded JSON/CSV custom event definitions
 * into preview items ready for admin review and confirmation.
 */
export function parseCustomEventImportInput(
  rawInput: string,
  options: ParseCustomEventImportOptions = {}
): CustomEventImportParseResult {
  const { format = 'auto', availableCarClasses = [], existingEventNames = [] } = options
  const existingNameSet = new Set(
    existingEventNames.map((n) => n.trim().toLowerCase()).filter(Boolean)
  )

  if (rawInput.length > MAX_IMPORT_PAYLOAD_CHARS) {
    return {
      detectedFormat: format === 'auto' ? 'json' : format,
      fatalError: `Input is too large (${rawInput.length.toLocaleString()} chars; maximum is ${MAX_IMPORT_PAYLOAD_CHARS.toLocaleString()} characters).`,
      items: [],
      validCount: 0,
      invalidCount: 0,
    }
  }

  const cleaned = stripBomAndCodeFences(rawInput)
  if (!cleaned) {
    return {
      detectedFormat: format === 'auto' ? 'json' : format,
      fatalError: 'Please paste JSON or CSV event details (or upload a file) to preview.',
      items: [],
      validCount: 0,
      invalidCount: 0,
    }
  }

  const detectedFormat: ImportFormat = format === 'auto' ? detectImportFormat(cleaned) : format
  const rawEntries: Array<{
    record: Record<string, unknown>
    label: string
    preErrors?: string[]
  }> = []

  if (detectedFormat === 'json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(cleaned)
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Invalid JSON syntax'
      return {
        detectedFormat,
        fatalError: `Could not parse JSON: ${detail}`,
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    let list: unknown[]
    if (Array.isArray(parsed)) {
      list = parsed
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      if (Array.isArray(obj.events)) {
        list = obj.events
      } else {
        list = [obj]
      }
    } else {
      return {
        detectedFormat,
        fatalError:
          'JSON must be an event object, an array of event objects, or { "events": [...] }.',
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    if (list.length === 0) {
      return {
        detectedFormat,
        fatalError: 'JSON contains 0 events.',
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    if (list.length > MAX_IMPORT_EVENTS) {
      return {
        detectedFormat,
        fatalError: `Too many events (${list.length}). At most ${MAX_IMPORT_EVENTS} events can be imported at once.`,
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    for (let i = 0; i < list.length; i++) {
      const entry = list[i]
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        rawEntries.push({
          record: Object.create(null) as Record<string, unknown>,
          label: `Event #${i + 1}`,
          preErrors: ['Entry must be a JSON object'],
        })
      } else {
        rawEntries.push({ record: entry as Record<string, unknown>, label: `Event #${i + 1}` })
      }
    }
  } else {
    const { rows, error } = parseRfc4180Csv(cleaned)
    if (error) {
      return {
        detectedFormat,
        fatalError: error,
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    if (rows.length < 2) {
      return {
        detectedFormat,
        fatalError: 'CSV must include a header row and at least one event row.',
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    const headers = rows[0]
    if (headers.length > MAX_CSV_COLUMNS) {
      return {
        detectedFormat,
        fatalError: `Too many CSV columns (${headers.length}). At most ${MAX_CSV_COLUMNS} columns are allowed.`,
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    // Pre-map recognized headers once before iterating rows to avoid column × row amplification
    const mappedColumns: Array<{ col: number; canonical: string }> = []
    const seenCanonical = new Set<string>()
    for (let col = 0; col < headers.length; col++) {
      const canonical = normalizeHeaderKey(headers[col] ?? '')
      if (canonical && !seenCanonical.has(canonical)) {
        seenCanonical.add(canonical)
        mappedColumns.push({ col, canonical })
      }
    }

    if (mappedColumns.length === 0) {
      return {
        detectedFormat,
        fatalError:
          'CSV header row did not match any known columns (expected headers like name, track, carClasses, startTimes).',
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    const dataRows = rows.slice(1)
    if (dataRows.length > MAX_IMPORT_EVENTS) {
      return {
        detectedFormat,
        fatalError: `Too many CSV rows (${dataRows.length}). At most ${MAX_IMPORT_EVENTS} events can be imported at once.`,
        items: [],
        validCount: 0,
        invalidCount: 0,
      }
    }

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i]
      const record = Object.create(null) as Record<string, unknown>
      for (const { col, canonical } of mappedColumns) {
        record[canonical] = row[col] ?? ''
      }
      const preErrors: string[] = []
      if (row.length > headers.length && row.slice(headers.length).some((c) => c.trim() !== '')) {
        preErrors.push(
          `Row has ${row.length} columns but header defines ${headers.length} (wrap fields containing commas in double quotes)`
        )
      }
      rawEntries.push({ record, label: `CSV Row ${i + 2}`, preErrors })
    }
  }

  const items = rawEntries.map((entry, index) =>
    validateAndNormalizeRecord(
      entry.record,
      index,
      entry.label,
      availableCarClasses,
      existingNameSet,
      entry.preErrors
    )
  )

  // Also flag intra-batch duplicate event names so admins notice accidental repeats
  const batchNameCounts = new Map<string, number>()
  for (const item of items) {
    const key = (item.event?.name ?? item.rawName).trim().toLowerCase()
    if (key) {
      batchNameCounts.set(key, (batchNameCounts.get(key) ?? 0) + 1)
    }
  }
  for (const item of items) {
    const key = (item.event?.name ?? item.rawName).trim().toLowerCase()
    if (key && (batchNameCounts.get(key) ?? 0) > 1) {
      item.duplicateWarning = true
    }
  }

  const validCount = items.filter((item) => item.valid).length
  const invalidCount = items.length - validCount

  return {
    detectedFormat,
    fatalError: null,
    items,
    validCount,
    invalidCount,
  }
}

export const CSV_TEMPLATE_HEADERS = [
  'name',
  'track',
  'trackConfig',
  'carClasses',
  'startTimes',
  'durationMins',
  'licenseGroup',
  'sportingRuleset',
  'description',
  'tempValue',
  'tempUnits',
  'relHumidity',
  'skies',
  'precipChance',
] as const

export function buildRawImportTemplate(format: ImportFormat): string {
  if (format === 'json') {
    return JSON.stringify(
      [
        {
          name: 'iRacing Sebring 12 Hour',
          track: 'Sebring International Raceway',
          trackConfig: 'International',
          description: 'Official iRacing Special Event — 12 hours of endurance racing.',
          carClasses: ['GT3', 'GTP', 'LMP2'],
          startTimes: ['2026-03-21T01:00:00Z', '2026-03-21T13:00:00Z', '2026-03-21T17:00:00Z'],
          durationMins: 720,
          licenseGroup: 'Class C',
          sportingRuleset: 'IMSA',
          tempValue: 78,
          tempUnits: 'F',
          relHumidity: 62,
          skies: 'Partly Cloudy',
          precipChance: 15,
        },
      ],
      null,
      2
    )
  }

  return [
    CSV_TEMPLATE_HEADERS.join(','),
    '"iRacing Sebring 12 Hour","Sebring International Raceway","International","GT3;GTP;LMP2","2026-03-21T01:00:00Z;2026-03-21T13:00:00Z;2026-03-21T17:00:00Z",720,"Class C","IMSA","Official iRacing Special Event — 12 hours of endurance racing.",78,"F",62,"Partly Cloudy",15',
  ].join('\n')
}

/**
 * Generates a ready-to-paste prompt + field schema + template for an AI agent
 * (ChatGPT, Claude, Gemini) to convert raw iRacing Special Event or league
 * details into clean JSON or CSV ready to paste back into this modal.
 */
export function buildImportPromptTemplate(
  format: ImportFormat,
  availableCarClasses: readonly SyncedCarClassOption[] = []
): string {
  const uniqueShortNames = Array.from(
    new Set(availableCarClasses.map((cc) => cc.shortName.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b))

  const knownClassesLine =
    uniqueShortNames.length > 0
      ? `- Prefer these existing synced car class short names whenever they match: ${uniqueShortNames.join(', ')}`
      : '- Use concise car class short names (e.g., GT3, GTP, LMP2, GT4, TCR).'

  const formatSpecificRules =
    format === 'json'
      ? [
          '- Return ONLY a valid JSON array of event objects (even for 1 event) inside a ```json code block, with no extra commentary.',
          '- `carClasses`: array of strings (e.g. `["GT3", "GTP", "LMP2"]`).',
          '- `startTimes`: array of ISO-8601 UTC timestamps ending in `Z` (e.g. `["2026-03-21T01:00:00Z", "2026-03-21T13:00:00Z"]`).',
        ]
      : [
          '- Return ONLY valid RFC-4180 CSV with the exact header row shown below inside a ```csv code block, with no extra commentary.',
          '- Separate multiple `carClasses` with semicolons (`GT3;GTP;LMP2`) and multiple `startTimes` with semicolons (`2026-03-21T01:00:00Z;2026-03-21T13:00:00Z`).',
          '- Wrap text fields containing commas or quotes in double quotes (escape internal quotes as `""`).',
        ]

  return [
    `Convert the iRacing event details I paste below into ${format.toUpperCase()} matching this Race Team Planner import schema.`,
    '',
    'Rules:',
    ...formatSpecificRules,
    '- Required fields: `name` (<=200 chars), `track` (<=200 chars), `carClasses` (1–30 classes), `startTimes` (1–50 ISO-8601 UTC timestamps).',
    '- Optional fields (omit or leave blank if unknown):',
    '  - `trackConfig` (string, e.g. "Grand Prix", "Boot", "International")',
    '  - `durationMins` (whole minutes, e.g. 720 for 12h, 1440 for 24h)',
    '  - `licenseGroup` ("Rookie", "Class D", "Class C", "Class B", "Class A", "Pro", or "PWC")',
    `  - \`sportingRuleset\` (${KNOWN_SPORTING_RULESET_CODES.map((c) => `"${c}"`).join(', ')})`,
    '  - `description` (concise plain-text summary, <=5000 chars)',
    '  - `tempValue` (integer), `tempUnits` ("F" or "C"), `relHumidity` (0–100), `skies` ("Clear", "Partly Cloudy", "Mostly Cloudy", or "Overcast"), `precipChance` (0–100)',
    knownClassesLine,
    '',
    `Template (${format.toUpperCase()}):`,
    '```' + format,
    buildRawImportTemplate(format),
    '```',
    '',
    'Event details to convert:',
    '[PASTE RAW IRACING EVENT DETAILS HERE]',
  ].join('\n')
}
