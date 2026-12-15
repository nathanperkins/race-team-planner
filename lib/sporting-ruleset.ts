/**
 * iRacing Series-Specific Sporting Regulations & Branding metadata registry.
 *
 * Source of truth:
 * https://support.iracing.com/support/solutions/articles/31000179080-series-specific-sporting-regulations-branding
 *
 * Live iRacing `/data/series/seasons` API exposes `season.car_ruleset` when a
 * season uses a series-specific sporting ruleset (e.g. `"NEC"`, `"IMSA"`), and
 * omits it when the season uses `None (Global / Default)` rules.
 *
 * Persistence semantics on `Event.sportingRuleset`:
 * - `'NONE'`              -> Confirmed Global / Default pit & sporting regulations
 * - `'IMSA'`, `'NEC'`, .. -> Known (or future API-provided) series-specific ruleset
 * - `null`                -> Unknown / not yet determined (legacy synced events)
 *                            or unset on custom/manual events
 */

export const IRACING_SPORTING_RULESETS_DOC_URL =
  'https://support.iracing.com/support/solutions/articles/31000179080-series-specific-sporting-regulations-branding'

export const MAX_SPORTING_RULESET_LENGTH = 32
export const SPORTING_RULESET_PATTERN = /^[A-Z0-9_-]{1,32}$/

export type KnownSportingRulesetCode =
  | 'NONE'
  | 'IMSA'
  | 'NEC'
  | 'DTM'
  | 'WSC2017'
  | 'ROOKIE'
  | 'INDY'
  | 'PMNA'
  | 'NOTC'
  | 'NOABS'
  | 'NOABSTC'

export type PitOrderMode = 'simultaneous' | 'sequential' | 'standard' | 'unknown'
export type FuelRateMode = 'standard' | 'slow' | 'unknown'
export type RulesetVisualTone = 'default' | 'accent' | 'warning' | 'info' | 'muted'

export interface SportingRulesetInfo {
  /** Normalized code stored on Event.sportingRuleset (or null when unknown). */
  code: string | null
  /** Full human-friendly display name. */
  label: string
  /** Concise label suitable for chips and Event Details stat values. */
  shortLabel: string
  /** True when the ruleset is explicitly known (not null / unknown). */
  isKnown: boolean
  /** True when code === 'NONE' (Global / Default). */
  isDefault: boolean
  /** True when code is one of the 11 documented iRacing rulesets. */
  isRecognized: boolean
  pitOrder: PitOrderMode
  pitOrderLabel: string
  fuelRate: FuelRateMode
  fuelRateLabel: string
  /** Concise one-line summary for tooltips and ruleset details. */
  summary: string
  /** Additional high-signal notes (restrictions, crew speed, power limits, branding). */
  notes: readonly string[]
  /** Supported vehicles summary from the iRacing support doc. */
  supportedVehicles?: string
  /** Concise one-line summary for Discord team thread embeds (null when unknown). */
  discordPitSummary: string | null
  tone: RulesetVisualTone
}

export const KNOWN_SPORTING_RULESETS: Record<KnownSportingRulesetCode, SportingRulesetInfo> = {
  NONE: {
    code: 'NONE',
    label: 'Global / Default',
    shortLabel: 'Global / Default',
    isKnown: true,
    isDefault: true,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Fuel completes before tire service begins; standard fuel rate.',
    notes: [
      'Fuel service completes before tire changes begin.',
      'Aero and sway bar adjustments may not be made while fueling.',
    ],
    supportedVehicles:
      'GTP, GT3, GT4, TCR, BMW M2 Racing, Dallara P217, Ligier JS P320, Porsche 911 Cup (992.2)',
    discordPitSummary: '**Global / Default** — Fuel before tires • Standard fuel rate',
    tone: 'default',
  },
  IMSA: {
    code: 'IMSA',
    label: 'IMSA',
    shortLabel: 'IMSA',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'simultaneous',
    pitOrderLabel: 'Simultaneous (tires while fueling)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Fuel and tire service happen simultaneously; standard fuel rate.',
    notes: [
      'Tire changes run simultaneously while refueling.',
      'IMSA vehicle branding where applicable.',
    ],
    supportedVehicles:
      'GTP, GT3, GT4, TCR, BMW M2 Racing, Dallara P217, Ligier JS P320, Porsche 911 Cup (992.2)',
    discordPitSummary: '**IMSA** — Simultaneous fuel & tires • Standard fuel rate',
    tone: 'accent',
  },
  NEC: {
    code: 'NEC',
    label: 'NEC (Nürburgring)',
    shortLabel: 'NEC',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'simultaneous',
    pitOrderLabel: 'Simultaneous (tires while fueling)',
    fuelRate: 'slow',
    fuelRateLabel: 'Slow Nürburgring fuel pumps',
    summary: 'Simultaneous fuel & tires, with substantially slower Nürburgring fuel pumps.',
    notes: [
      'Fuel and tire service run simultaneously.',
      'Substantially slower fuel flow rate (Nürburgring pit-lane fuel pumps) — plan longer fuel stops.',
    ],
    supportedVehicles: 'GT3, GT4, TCR, BMW M2 Racing, Porsche 911 Cup (992.2)',
    discordPitSummary: '**NEC** — Simultaneous fuel & tires • Slow Nürburgring fuel pumps',
    tone: 'warning',
  },
  DTM: {
    code: 'DTM',
    label: 'DTM',
    shortLabel: 'DTM',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'simultaneous',
    pitOrderLabel: 'Simultaneous + faster tire crew',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary:
      'Simultaneous fuel & tires with additional crew for substantially faster tire changes.',
    notes: [
      'Fuel and tire service run simultaneously.',
      'Additional pit crew enables substantially faster tire changes.',
    ],
    supportedVehicles: 'GT3 Class',
    discordPitSummary:
      '**DTM** — Simultaneous fuel & tires • Faster tire crew • Standard fuel rate',
    tone: 'accent',
  },
  WSC2017: {
    code: 'WSC2017',
    label: 'WSC2017',
    shortLabel: 'WSC2017',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Global pit rules; Dallara P217 runs 600 hp / 8700 rpm limiter + short stack gear.',
    notes: [
      'Global pit stop rules (fuel completes before tire service).',
      'Dallara P217 increased to 600 hp with 8700 rpm limiter and short stack gear option.',
    ],
    supportedVehicles: 'Dallara P217',
    discordPitSummary: '**WSC2017** — Fuel before tires • Dallara P217 600 hp / 8700 rpm',
    tone: 'info',
  },
  ROOKIE: {
    code: 'ROOKIE',
    label: 'ROOKIE',
    shortLabel: 'ROOKIE',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Global pit rules; BMW M2 Racing locked to power class 1 (270 hp).',
    notes: [
      'Global pit stop rules (fuel completes before tire service).',
      'BMW M2 Racing (G87) locked to power class 1 (270 hp).',
    ],
    supportedVehicles: 'BMW M2 Racing (G87)',
    discordPitSummary: '**ROOKIE** — Fuel before tires • BMW M2 locked to 270 hp',
    tone: 'info',
  },
  INDY: {
    code: 'INDY',
    label: 'INDY',
    shortLabel: 'INDY',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'standard',
    pitOrderLabel: 'Standard IndyCar pit rules',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard IndyCar fuel rate',
    summary: 'Standard IndyCar pit rules with Indianapolis 500 tire branding (IMS only).',
    notes: [
      'No changes to standard IndyCar pit stop rules.',
      'Indy 500 tire branding at IMS only.',
    ],
    supportedVehicles: 'Dallara IR18, Dallara DW12, Dallara IR-05',
    discordPitSummary: '**INDY** — Standard IndyCar pit rules • Indy 500 tire branding',
    tone: 'info',
  },
  PMNA: {
    code: 'PMNA',
    label: 'PMNA',
    shortLabel: 'PMNA',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Fuel before tires; Traction Control disabled & Pirelli tires on Porsche 911 Cup.',
    notes: [
      'Fuel service completes before tire changes begin.',
      'Traction Control (TC) is disabled on Porsche 911 Cup (992.2); Pirelli tire branding.',
    ],
    supportedVehicles: 'Porsche 911 Cup (992.2)',
    discordPitSummary: '**PMNA** — Fuel before tires • TC disabled (Porsche 911 Cup)',
    tone: 'warning',
  },
  NOTC: {
    code: 'NOTC',
    label: 'NOTC (No TC)',
    shortLabel: 'NOTC',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Global pit rules with Traction Control disabled on supported cars.',
    notes: [
      'Fuel service completes before tire changes begin.',
      'Traction Control (TC) is disabled on supported vehicles.',
    ],
    supportedVehicles:
      'GTP, GT3, GT4, TCR, BMW M2 Racing, Dallara P217, Ligier JS P320, Porsche 911 Cup (992.2)',
    discordPitSummary: '**NOTC** — Fuel before tires • Traction Control disabled',
    tone: 'warning',
  },
  NOABS: {
    code: 'NOABS',
    label: 'NOABS (No ABS)',
    shortLabel: 'NOABS',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Global pit rules with ABS disabled on supported cars.',
    notes: [
      'Fuel service completes before tire changes begin.',
      'Anti-Lock Braking Systems (ABS) are disabled on supported vehicles.',
    ],
    supportedVehicles: 'GT3, GT4, TCR, BMW M2 Racing, Porsche 911 Cup (992.2)',
    discordPitSummary: '**NOABS** — Fuel before tires • ABS disabled',
    tone: 'warning',
  },
  NOABSTC: {
    code: 'NOABSTC',
    label: 'NOABSTC (No ABS / TC)',
    shortLabel: 'NOABSTC',
    isKnown: true,
    isDefault: false,
    isRecognized: true,
    pitOrder: 'sequential',
    pitOrderLabel: 'Sequential (fuel before tires)',
    fuelRate: 'standard',
    fuelRateLabel: 'Standard fuel rate',
    summary: 'Global pit rules with both ABS and Traction Control disabled on supported cars.',
    notes: [
      'Fuel service completes before tire changes begin.',
      'Both ABS and Traction Control (TC) are disabled on supported vehicles.',
    ],
    supportedVehicles:
      'GTP, GT3, GT4, TCR, BMW M2 Racing, Dallara P217, Ligier JS P320, Porsche 911 Cup (992.2)',
    discordPitSummary: '**NOABSTC** — Fuel before tires • ABS & TC disabled',
    tone: 'warning',
  },
}

export const KNOWN_SPORTING_RULESET_CODES = Object.keys(
  KNOWN_SPORTING_RULESETS
) as KnownSportingRulesetCode[]

export const UNKNOWN_SPORTING_RULESET_INFO: SportingRulesetInfo = {
  code: null,
  label: 'Unknown',
  shortLabel: 'Unknown',
  isKnown: false,
  isDefault: false,
  isRecognized: false,
  pitOrder: 'unknown',
  pitOrderLabel: 'Not yet determined',
  fuelRate: 'unknown',
  fuelRateLabel: 'Not yet determined',
  summary: 'Sporting ruleset has not been synced for this event yet.',
  notes: ['Check iRacing series details before finalizing pit stop and fuel strategy.'],
  discordPitSummary: null,
  tone: 'muted',
}

/** Options list for Admin Add/Edit Custom Event dropdowns. */
export const SPORTING_RULESET_OPTIONS: ReadonlyArray<{
  value: KnownSportingRulesetCode
  label: string
}> = [
  { value: 'NONE', label: 'None (Global / Default — Fuel before tires)' },
  { value: 'IMSA', label: 'IMSA — Simultaneous fuel & tires' },
  { value: 'NEC', label: 'NEC — Simultaneous fuel & tires, slow Nürburgring pumps' },
  { value: 'DTM', label: 'DTM — Simultaneous fuel & tires, faster tire crew' },
  { value: 'WSC2017', label: 'WSC2017 — Global pit rules, Dallara P217 600 hp' },
  { value: 'ROOKIE', label: 'ROOKIE — Global pit rules, BMW M2 270 hp' },
  { value: 'INDY', label: 'INDY — Standard IndyCar pit rules' },
  { value: 'PMNA', label: 'PMNA — Fuel before tires, TC disabled (Porsche Cup)' },
  { value: 'NOTC', label: 'NOTC — Fuel before tires, TC disabled' },
  { value: 'NOABS', label: 'NOABS — Fuel before tires, ABS disabled' },
  { value: 'NOABSTC', label: 'NOABSTC — Fuel before tires, ABS & TC disabled' },
]

const RULESET_ALIASES: Record<string, KnownSportingRulesetCode> = {
  none: 'NONE',
  default: 'NONE',
  global: 'NONE',
  'global / default': 'NONE',
  'global/default': 'NONE',
  'none (global / default)': 'NONE',
  standard: 'NONE',
  imsa: 'IMSA',
  nec: 'NEC',
  'nec (nürburgring)': 'NEC',
  'nec (nurburgring)': 'NEC',
  dtm: 'DTM',
  wsc2017: 'WSC2017',
  rookie: 'ROOKIE',
  indy: 'INDY',
  pmna: 'PMNA',
  notc: 'NOTC',
  'no tc': 'NOTC',
  noabs: 'NOABS',
  'no abs': 'NOABS',
  noabstc: 'NOABSTC',
  'no abs/tc': 'NOABSTC',
  'no abs / tc': 'NOABSTC',
}

export function isKnownSportingRulesetCode(value: string): value is KnownSportingRulesetCode {
  return Object.hasOwn(KNOWN_SPORTING_RULESETS, value)
}

/**
 * Normalizes a raw ruleset string from admin forms, CSV/JSON imports, or the
 * iRacing API into a canonical uppercase code (e.g. `'NONE'`, `'IMSA'`, `'NEC'`).
 *
 * When `allowUnknownApiCode` is `true` (used for live iRacing API sync), any
 * safe alphanumeric/underscore/hyphen token up to 32 chars is preserved verbatim
 * in uppercase so future iRacing rulesets display gracefully without a deploy.
 */
export function normalizeSportingRuleset(
  raw: string | null | undefined,
  options: { allowUnknownApiCode?: boolean } = {}
): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64) return null

  const lower = trimmed.toLowerCase()
  if (Object.hasOwn(RULESET_ALIASES, lower)) {
    return RULESET_ALIASES[lower]
  }

  const upper = trimmed.toUpperCase()
  if (isKnownSportingRulesetCode(upper)) {
    return upper
  }

  if (options.allowUnknownApiCode && SPORTING_RULESET_PATTERN.test(upper)) {
    return upper
  }

  return null
}

/**
 * Extracts the confirmed sporting ruleset from a live `/data/series/seasons`
 * season object. iRacing populates `car_ruleset` for series-specific regulations
 * (e.g. `"NEC"`, `"IMSA"`) and omits it when the series uses `None (Global / Default)`.
 *
 * If iRacing sends a non-empty value that fails safe-token normalization, returns
 * `null` (Unknown) rather than falsely asserting `'NONE'` (Global / Default).
 */
export function extractSportingRulesetFromSeason(season: {
  car_ruleset?: string | null
}): string | null {
  const raw = typeof season.car_ruleset === 'string' ? season.car_ruleset.trim() : ''
  if (!raw) return 'NONE'
  return normalizeSportingRuleset(raw, { allowUnknownApiCode: true })
}

/**
 * Looks up display & strategy metadata for a stored `Event.sportingRuleset`.
 * Handles known rulesets, future unrecognized API codes, and `null` (unknown).
 */
export function getSportingRulesetInfo(code: string | null | undefined): SportingRulesetInfo {
  if (!code || typeof code !== 'string') {
    return UNKNOWN_SPORTING_RULESET_INFO
  }
  const normalized = normalizeSportingRuleset(code, { allowUnknownApiCode: true })
  if (!normalized) {
    return UNKNOWN_SPORTING_RULESET_INFO
  }
  if (isKnownSportingRulesetCode(normalized)) {
    return KNOWN_SPORTING_RULESETS[normalized]
  }

  // Graceful fallback for a future iRacing car_ruleset not yet in our registry
  const discordSafeCode = normalized.replace(/_/g, '\\_')
  return {
    code: normalized,
    label: normalized,
    shortLabel: normalized,
    isKnown: true,
    isDefault: false,
    isRecognized: false,
    pitOrder: 'unknown',
    pitOrderLabel: 'See iRacing regulations',
    fuelRate: 'unknown',
    fuelRateLabel: 'See iRacing regulations',
    summary: `Series-specific iRacing ruleset "${normalized}". Check the iRacing sporting regulations guide for pit stop details.`,
    notes: [
      `iRacing reported ruleset "${normalized}", which is not yet cataloged in Race Team Planner.`,
    ],
    discordPitSummary: `**${discordSafeCode}** — Series-specific iRacing ruleset (check iRacing docs)`,
    tone: 'info',
  }
}

/**
 * Formats a concise one-line pit rules summary for Discord team thread embeds.
 * Returns `null` when `sportingRuleset` is unknown (`null`).
 */
export function formatDiscordPitRules(code: string | null | undefined): string | null {
  return getSportingRulesetInfo(code).discordPitSummary
}

export type MergeSportingRulesetStatus =
  'unchanged' | 'added' | 'changed' | 'kept-target' | 'both-unknown'

export interface MergeSportingRulesetChange {
  status: MergeSportingRulesetStatus
  sourceRuleset: string | null
  targetRuleset: string | null
  /** The ruleset the target event will have after the merge completes. */
  effectiveRuleset: string | null
  /** True when the merge transaction should write `effectiveRuleset` onto the target event. */
  shouldUpdateTarget: boolean
  sourceLabel: string
  targetLabel: string
  effectiveLabel: string
  /** Concise human-readable description for Merge Preview and post-merge feedback. */
  summary: string
}

/**
 * Computes how `sportingRuleset` behaves when merging a manual event into a synced event:
 * - If the synced target already has a known ruleset, it is authoritative and kept.
 * - If the synced target's ruleset is unknown (`null`) and the manual event has one,
 *   the manual ruleset is carried over (`added`) onto the target event.
 */
export function computeMergeSportingRulesetChange(
  sourceRuleset: string | null | undefined,
  targetRuleset: string | null | undefined,
  options?: { allowSyncedSource?: boolean }
): MergeSportingRulesetChange {
  const src = normalizeSportingRuleset(sourceRuleset, { allowUnknownApiCode: true })
  const tgt = normalizeSportingRuleset(targetRuleset, { allowUnknownApiCode: true })
  const syncedSource = Boolean(options?.allowSyncedSource)
  const sourceLabelText = syncedSource ? 'source synced event' : 'manual event'
  const targetLabelText = syncedSource ? 'target synced event' : 'synced event'

  const srcInfo = getSportingRulesetInfo(src)
  const tgtInfo = getSportingRulesetInfo(tgt)

  if (!src && !tgt) {
    return {
      status: 'both-unknown',
      sourceRuleset: null,
      targetRuleset: null,
      effectiveRuleset: null,
      shouldUpdateTarget: false,
      sourceLabel: srcInfo.label,
      targetLabel: tgtInfo.label,
      effectiveLabel: tgtInfo.label,
      summary: 'Unknown on both events (stays Unknown)',
    }
  }

  if (src && !tgt) {
    return {
      status: 'added',
      sourceRuleset: src,
      targetRuleset: null,
      effectiveRuleset: src,
      shouldUpdateTarget: true,
      sourceLabel: srcInfo.label,
      targetLabel: tgtInfo.label,
      effectiveLabel: srcInfo.label,
      summary: `Added ${srcInfo.label} (carried over from ${sourceLabelText})`,
    }
  }

  if (!src && tgt) {
    return {
      status: 'kept-target',
      sourceRuleset: null,
      targetRuleset: tgt,
      effectiveRuleset: tgt,
      shouldUpdateTarget: false,
      sourceLabel: srcInfo.label,
      targetLabel: tgtInfo.label,
      effectiveLabel: tgtInfo.label,
      summary: `Kept ${syncedSource ? 'target' : 'synced'} ${tgtInfo.label} (${sourceLabelText} had none)`,
    }
  }

  // Both src and tgt are non-null
  if (src === tgt) {
    return {
      status: 'unchanged',
      sourceRuleset: src,
      targetRuleset: tgt,
      effectiveRuleset: tgt,
      shouldUpdateTarget: false,
      sourceLabel: srcInfo.label,
      targetLabel: tgtInfo.label,
      effectiveLabel: tgtInfo.label,
      summary: `Unchanged (${tgtInfo.label})`,
    }
  }

  return {
    status: 'changed',
    sourceRuleset: src,
    targetRuleset: tgt,
    effectiveRuleset: tgt,
    shouldUpdateTarget: false,
    sourceLabel: srcInfo.label,
    targetLabel: tgtInfo.label,
    effectiveLabel: tgtInfo.label,
    summary: `Changed from ${srcInfo.label} → ${tgtInfo.label} (${targetLabelText} takes precedence)`,
  }
}
