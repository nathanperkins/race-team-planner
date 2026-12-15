export const MAX_CAR_CLASS_ALIAS_LENGTH = 50

/**
 * Returns true if the input contains ASCII control characters (including `\r`, `\n`, `\t`,
 * NUL, `0x00-0x1f`, or DEL `0x7f`) that could break Discord markdown or ICS calendar output.
 */
export function hasCarClassAliasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function stripCarClassAliasControlChars(value: string): string {
  let result = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) continue
    result += value[i]
  }
  return result
}

export interface CarClassNameLike {
  alias?: string | null
  shortName?: string | null
  name: string
}

export interface CarClassLike extends CarClassNameLike {
  id: string
  externalId?: number
}

export interface ResolvedCarClassBadge {
  label: string
  hoverTitle?: string
  carClassIds: string[]
  originalNames: string[]
  isAliased: boolean
}

export interface CarClassFilterOption {
  value: string
  label: string
  carClassIds: string[]
  originalNames: string[]
  hoverTitle?: string
  isCombined: boolean
}

export interface ResolvedCarClassFilterSelection {
  selectedValue: string
  carClassIds: string[]
  matchedOption: CarClassFilterOption | null
}

export interface ResolvedRaceResultCarClass {
  displayName: string
  originalName: string
  hoverTitle?: string
  isAliased: boolean
}

/**
 * Normalizes a user-supplied car class alias by stripping control characters/newlines,
 * trimming whitespace, collapsing empty strings to `null`, and enforcing `MAX_CAR_CLASS_ALIAS_LENGTH`.
 */
export function normalizeCarClassAlias(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null
  const sanitized = stripCarClassAliasControlChars(input).trim()
  if (!sanitized) return null
  const clamped = sanitized.slice(0, MAX_CAR_CLASS_ALIAS_LENGTH).trim()
  return clamped || null
}

/**
 * Resolves the display label for a car class:
 * trimmed `alias` -> trimmed `shortName` -> trimmed `name`.
 */
export function getCarClassDisplayName(carClass: CarClassNameLike | null | undefined): string {
  if (!carClass) return ''
  const alias = carClass.alias?.trim()
  if (alias) return alias
  const shortName = carClass.shortName?.trim()
  if (shortName) return shortName
  return carClass.name.trim()
}

/**
 * Returns the original full iRacing class name, falling back to `shortName` if `name` is empty.
 */
export function getCarClassOriginalName(
  carClass: Pick<CarClassNameLike, 'name' | 'shortName'> | null | undefined
): string {
  if (!carClass) return ''
  const name = carClass.name.trim()
  if (name) return name
  return carClass.shortName?.trim() || ''
}

/**
 * Builds a hover title showing the underlying original full class name(s) when an alias is active.
 */
export function getCombinedCarClassHoverTitle(
  displayName: string,
  originalNames: readonly string[],
  isAliased: boolean
): string | undefined {
  if (!isAliased) return undefined

  const uniqueNames: string[] = []
  const seen = new Set<string>()
  for (const raw of originalNames) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    uniqueNames.push(trimmed)
  }

  if (uniqueNames.length === 0) return undefined
  if (uniqueNames.length > 1) {
    return uniqueNames.join(' — ')
  }

  const single = uniqueNames[0]
  if (single.toLowerCase() === displayName.trim().toLowerCase()) {
    return undefined
  }
  return single
}

/**
 * Returns the full original class name to show on hover when a car class has an active alias
 * that differs from its original full name.
 */
export function getCarClassHoverTitle(
  carClass: CarClassNameLike | null | undefined
): string | undefined {
  if (!carClass) return undefined
  const alias = carClass.alias?.trim()
  if (!alias) return undefined
  const originalName = getCarClassOriginalName(carClass)
  if (!originalName || originalName.toLowerCase() === alias.toLowerCase()) {
    return undefined
  }
  return originalName
}

/**
 * Deduplicates car classes that resolve to the same display label (case-insensitive)
 * while preserving underlying original full names for hover tooltips.
 */
export function deduplicateCarClassBadges<T extends CarClassNameLike & { id?: string }>(
  carClasses: readonly T[]
): ResolvedCarClassBadge[] {
  const byKey = new Map<
    string,
    {
      label: string
      carClassIds: string[]
      originalNames: string[]
      seenOriginalKeys: Set<string>
      isAliased: boolean
    }
  >()

  for (const cc of carClasses) {
    const label = getCarClassDisplayName(cc)
    if (!label) continue
    const key = label.toLowerCase()
    const original = getCarClassOriginalName(cc)
    const aliased = Boolean(cc.alias?.trim())

    let group = byKey.get(key)
    if (!group) {
      group = {
        label,
        carClassIds: [],
        originalNames: [],
        seenOriginalKeys: new Set<string>(),
        isAliased: false,
      }
      byKey.set(key, group)
    }

    if (cc.id && !group.carClassIds.includes(cc.id)) {
      group.carClassIds.push(cc.id)
    }
    if (aliased) {
      group.isAliased = true
    }
    if (original) {
      const origKey = original.toLowerCase()
      if (!group.seenOriginalKeys.has(origKey)) {
        group.seenOriginalKeys.add(origKey)
        group.originalNames.push(original)
      }
    }
  }

  return Array.from(byKey.values()).map((group) => ({
    label: group.label,
    hoverTitle: getCombinedCarClassHoverTitle(group.label, group.originalNames, group.isAliased),
    carClassIds: group.carClassIds,
    originalNames: group.originalNames,
    isAliased: group.isAliased,
  }))
}

/**
 * Resolves and deduplicates car class display names (case-insensitively, preserving first-seen casing).
 */
export function deduplicateCarClassNames(carClasses: readonly CarClassNameLike[]): string[] {
  return deduplicateCarClassBadges(carClasses).map((badge) => badge.label)
}

/**
 * Groups `CarClass` rows that resolve to the same display label into a single filter option
 * (preserving all underlying `carClassIds` and original full names).
 */
export function buildGroupedCarClassFilterOptions(
  carClasses: readonly CarClassLike[]
): CarClassFilterOption[] {
  const byKey = new Map<
    string,
    {
      label: string
      carClassIds: string[]
      originalNames: string[]
      seenOriginalKeys: Set<string>
      isAliased: boolean
    }
  >()

  for (const cc of carClasses) {
    const label = getCarClassDisplayName(cc)
    if (!label) continue
    const key = label.toLowerCase()
    const original = getCarClassOriginalName(cc)
    const aliased = Boolean(cc.alias?.trim())

    let group = byKey.get(key)
    if (!group) {
      group = {
        label,
        carClassIds: [],
        originalNames: [],
        seenOriginalKeys: new Set<string>(),
        isAliased: false,
      }
      byKey.set(key, group)
    }

    if (!group.carClassIds.includes(cc.id)) {
      group.carClassIds.push(cc.id)
    }
    if (aliased) {
      group.isAliased = true
    }
    if (original) {
      const origKey = original.toLowerCase()
      if (!group.seenOriginalKeys.has(origKey)) {
        group.seenOriginalKeys.add(origKey)
        group.originalNames.push(original)
      }
    }
  }

  return Array.from(byKey.values())
    .map((group) => {
      const sortedIds = [...group.carClassIds].sort((a, b) => a.localeCompare(b))
      return {
        value: sortedIds[0],
        label: group.label,
        carClassIds: sortedIds,
        originalNames: group.originalNames,
        hoverTitle: getCombinedCarClassHoverTitle(
          group.label,
          group.originalNames,
          group.isAliased
        ),
        isCombined: sortedIds.length > 1,
      }
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
}

/**
 * Resolves a URL `carClass` filter param (either a `CarClass.id`, a resolved display label/alias,
 * or an underlying `shortName`/`name`) into its grouped option and all matching `carClassIds`.
 */
export function resolveCarClassFilterSelection(
  carClasses: readonly CarClassLike[],
  rawParam: string | undefined
): ResolvedCarClassFilterSelection {
  const trimmed = rawParam?.trim() ?? ''
  if (!trimmed) {
    return { selectedValue: '', carClassIds: [], matchedOption: null }
  }

  const options = buildGroupedCarClassFilterOptions(carClasses)

  const byId = options.find((opt) => opt.carClassIds.includes(trimmed))
  if (byId) {
    return { selectedValue: byId.value, carClassIds: byId.carClassIds, matchedOption: byId }
  }

  const lower = trimmed.toLowerCase()

  const byLabel = options.find((opt) => opt.label.toLowerCase() === lower)
  if (byLabel) {
    return {
      selectedValue: byLabel.value,
      carClassIds: byLabel.carClassIds,
      matchedOption: byLabel,
    }
  }

  const matchedClass = carClasses.find(
    (cc) =>
      (cc.shortName?.trim().toLowerCase() ?? '') === lower || cc.name.trim().toLowerCase() === lower
  )
  if (matchedClass) {
    const groupForClass = options.find((opt) => opt.carClassIds.includes(matchedClass.id))
    if (groupForClass) {
      return {
        selectedValue: groupForClass.value,
        carClassIds: groupForClass.carClassIds,
        matchedOption: groupForClass,
      }
    }
  }

  return { selectedValue: trimmed, carClassIds: [], matchedOption: null }
}

export function normalizeCarClassLookupKey(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

/**
 * Builds a case-insensitive lookup map from known aliased `CarClass` rows by their
 * normalized `name` and `shortName`, allowing legacy `RaceResult` rows with `carClassId = null`
 * to resolve configured aliases via `RaceResult.carClassName`.
 */
export function buildCarClassAliasLookup<T extends CarClassNameLike>(
  carClasses: readonly T[]
): Map<string, T> {
  const lookup = new Map<string, T>()

  // Pass 1: index exact full names first so they take precedence over short names
  for (const cc of carClasses) {
    if (!cc.alias?.trim()) continue
    const nameKey = normalizeCarClassLookupKey(cc.name)
    if (nameKey && !lookup.has(nameKey)) {
      lookup.set(nameKey, cc)
    }
  }

  // Pass 2: index shortNames if not already claimed by a full name
  for (const cc of carClasses) {
    if (!cc.alias?.trim()) continue
    const shortKey = normalizeCarClassLookupKey(cc.shortName)
    if (shortKey && !lookup.has(shortKey)) {
      lookup.set(shortKey, cc)
    }
  }

  return lookup
}

/**
 * Resolves display name, original full class name, and hover tooltip for a `RaceResult`,
 * preferring the linked `carClass` relation and falling back to `aliasLookup` by `carClassName`
 * for legacy rows where `carClassId` is `null`.
 */
export function resolveRaceResultCarClass(
  result: {
    carClass?: CarClassNameLike | null
    carClassName: string
  },
  aliasLookup?: ReadonlyMap<string, CarClassNameLike>
): ResolvedRaceResultCarClass {
  const fallbackRaw = result.carClassName.trim()

  if (result.carClass) {
    const displayName = getCarClassDisplayName(result.carClass) || fallbackRaw
    const originalName = getCarClassOriginalName(result.carClass) || fallbackRaw
    const isAliased = Boolean(result.carClass.alias?.trim())
    const hoverTitle =
      isAliased && originalName && originalName.toLowerCase() !== displayName.toLowerCase()
        ? originalName
        : undefined
    return { displayName, originalName, hoverTitle, isAliased }
  }

  if (aliasLookup && fallbackRaw) {
    const matched = aliasLookup.get(normalizeCarClassLookupKey(fallbackRaw))
    if (matched) {
      const displayName = getCarClassDisplayName(matched) || fallbackRaw
      const originalName = fallbackRaw || getCarClassOriginalName(matched)
      const isAliased = Boolean(matched.alias?.trim())
      const hoverTitle =
        isAliased && originalName && originalName.toLowerCase() !== displayName.toLowerCase()
          ? originalName
          : undefined
      return { displayName, originalName, hoverTitle, isAliased }
    }
  }

  return {
    displayName: fallbackRaw,
    originalName: fallbackRaw,
    hoverTitle: undefined,
    isAliased: false,
  }
}
