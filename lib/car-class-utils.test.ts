import { describe, expect, it } from 'vitest'
import {
  MAX_CAR_CLASS_ALIAS_LENGTH,
  buildCarClassAliasLookup,
  buildGroupedCarClassFilterOptions,
  deduplicateCarClassBadges,
  deduplicateCarClassNames,
  getCarClassDisplayName,
  getCarClassHoverTitle,
  getCarClassOriginalName,
  getCombinedCarClassHoverTitle,
  hasCarClassAliasControlChars,
  normalizeCarClassAlias,
  resolveCarClassFilterSelection,
  resolveRaceResultCarClass,
} from './car-class-utils'

describe('car-class-utils', () => {
  describe('normalizeCarClassAlias & hasCarClassAliasControlChars', () => {
    it('trims whitespace, strips control characters/newlines, and collapses empty strings to null', () => {
      expect(normalizeCarClassAlias(null)).toBeNull()
      expect(normalizeCarClassAlias(undefined)).toBeNull()
      expect(normalizeCarClassAlias('')).toBeNull()
      expect(normalizeCarClassAlias('   \t\n  ')).toBeNull()
      expect(normalizeCarClassAlias('  GT3  ')).toBe('GT3')
      expect(normalizeCarClassAlias('GT3\r\nClass\t\u0000\u007f')).toBe('GT3Class')
    })

    it('detects ASCII control characters and newlines while allowing spaces', () => {
      expect(hasCarClassAliasControlChars('GT3 Class')).toBe(false)
      expect(hasCarClassAliasControlChars('GT3\nClass')).toBe(true)
      expect(hasCarClassAliasControlChars('GT3\rClass')).toBe(true)
      expect(hasCarClassAliasControlChars('GT3\tClass')).toBe(true)
      expect(hasCarClassAliasControlChars('GT3\u0000')).toBe(true)
      expect(hasCarClassAliasControlChars('GT3\u007f')).toBe(true)
    })

    it('enforces MAX_CAR_CLASS_ALIAS_LENGTH at the exact 50/51 boundary', () => {
      const exact50 = 'A'.repeat(MAX_CAR_CLASS_ALIAS_LENGTH)
      const over51 = 'A'.repeat(MAX_CAR_CLASS_ALIAS_LENGTH + 1)
      expect(normalizeCarClassAlias(exact50)).toBe(exact50)
      expect(normalizeCarClassAlias(over51)).toHaveLength(MAX_CAR_CLASS_ALIAS_LENGTH)
    })
  })

  describe('getCarClassDisplayName and getCarClassOriginalName', () => {
    it('prefers trimmed alias, then shortName, then name', () => {
      expect(
        getCarClassDisplayName({ alias: ' GT3 ', shortName: 'IMSA23', name: 'IMSA23 GT3 Class' })
      ).toBe('GT3')
      expect(getCarClassDisplayName({ alias: '   ', shortName: 'GT3', name: 'GT3 Class' })).toBe(
        'GT3'
      )
      expect(getCarClassDisplayName({ alias: null, shortName: '', name: 'Dallara P217' })).toBe(
        'Dallara P217'
      )
      expect(getCarClassDisplayName(null)).toBe('')
    })

    it('returns original full name with shortName fallback', () => {
      expect(getCarClassOriginalName({ name: 'GT3 Class', shortName: 'GT3' })).toBe('GT3 Class')
      expect(getCarClassOriginalName({ name: '  ', shortName: 'IMSA23' })).toBe('IMSA23')
      expect(getCarClassOriginalName(undefined)).toBe('')
    })
  })

  describe('getCarClassHoverTitle and getCombinedCarClassHoverTitle', () => {
    it('returns original full class name when aliased and different from alias', () => {
      expect(getCarClassHoverTitle({ name: 'GT3 Class', shortName: 'GT3', alias: 'GT3' })).toBe(
        'GT3 Class'
      )
      expect(
        getCarClassHoverTitle({ name: 'Dallara P217', shortName: 'P217', alias: 'LMP2' })
      ).toBe('Dallara P217')
    })

    it('returns undefined when not aliased or alias matches original name case-insensitively', () => {
      expect(
        getCarClassHoverTitle({ name: 'GT3 Class', shortName: 'GT3', alias: null })
      ).toBeUndefined()
      expect(getCarClassHoverTitle({ name: 'GT3', shortName: 'GT3', alias: 'gt3' })).toBeUndefined()
      expect(getCarClassHoverTitle(null)).toBeUndefined()
    })

    it('joins multiple distinct original names with em-dash when combined', () => {
      expect(getCombinedCarClassHoverTitle('GT3', ['IMSA23', 'GT3 2025'], true)).toBe(
        'IMSA23 — GT3 2025'
      )
      expect(getCombinedCarClassHoverTitle('GT3', ['IMSA23', 'imsa23'], true)).toBe('IMSA23')
      expect(getCombinedCarClassHoverTitle('GT3', ['GT3 Class'], false)).toBeUndefined()
    })
  })

  describe('deduplicateCarClassBadges and deduplicateCarClassNames', () => {
    it('merges classes sharing the same alias into one badge and preserves combined hover title', () => {
      const badges = deduplicateCarClassBadges([
        { id: 'cc-1', name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
        { id: 'cc-2', name: 'GT3 2025', shortName: 'GT3 25', alias: 'gt3' },
        { id: 'cc-3', name: 'Dallara P217', shortName: 'LMP2', alias: null },
      ])

      expect(badges).toEqual([
        {
          label: 'GT3',
          hoverTitle: 'IMSA23 — GT3 2025',
          carClassIds: ['cc-1', 'cc-2'],
          originalNames: ['IMSA23', 'GT3 2025'],
          isAliased: true,
        },
        {
          label: 'LMP2',
          hoverTitle: undefined,
          carClassIds: ['cc-3'],
          originalNames: ['Dallara P217'],
          isAliased: false,
        },
      ])

      expect(
        deduplicateCarClassNames([
          { name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
          { name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
          { name: 'LMP2 Class', shortName: 'LMP2', alias: null },
        ])
      ).toEqual(['GT3', 'LMP2'])
    })
  })

  describe('buildGroupedCarClassFilterOptions and resolveCarClassFilterSelection', () => {
    const classes = [
      { id: 'cc-b', name: 'GT3 2025', shortName: 'GT3 25', alias: 'GT3' },
      { id: 'cc-a', name: 'IMSA23', shortName: 'IMSA23', alias: 'gt3' },
      { id: 'cc-c', name: 'Dallara P217', shortName: 'LMP2', alias: null },
    ]

    it('groups matching aliases into a single sorted filter option with deterministic canonical value', () => {
      const options = buildGroupedCarClassFilterOptions(classes)
      expect(options).toEqual([
        {
          value: 'cc-a',
          label: 'GT3',
          carClassIds: ['cc-a', 'cc-b'],
          originalNames: ['GT3 2025', 'IMSA23'],
          hoverTitle: 'GT3 2025 — IMSA23',
          isCombined: true,
        },
        {
          value: 'cc-c',
          label: 'LMP2',
          carClassIds: ['cc-c'],
          originalNames: ['Dallara P217'],
          hoverTitle: undefined,
          isCombined: false,
        },
      ])
    })

    it('resolves selection by any member id, alias label, or original class name', () => {
      const bySecondId = resolveCarClassFilterSelection(classes, 'cc-b')
      expect(bySecondId.selectedValue).toBe('cc-a')
      expect(bySecondId.carClassIds).toEqual(['cc-a', 'cc-b'])

      const byLabel = resolveCarClassFilterSelection(classes, 'gt3')
      expect(byLabel.selectedValue).toBe('cc-a')
      expect(byLabel.carClassIds).toEqual(['cc-a', 'cc-b'])

      const byOriginalName = resolveCarClassFilterSelection(classes, 'IMSA23')
      expect(byOriginalName.selectedValue).toBe('cc-a')
      expect(byOriginalName.carClassIds).toEqual(['cc-a', 'cc-b'])

      const unknown = resolveCarClassFilterSelection(classes, 'nonexistent')
      expect(unknown.selectedValue).toBe('nonexistent')
      expect(unknown.carClassIds).toEqual([])
      expect(unknown.matchedOption).toBeNull()
    })
  })

  describe('buildCarClassAliasLookup and resolveRaceResultCarClass', () => {
    const aliasLookup = buildCarClassAliasLookup([
      { name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
      { name: 'GT3 Class', shortName: 'GT3 2025', alias: 'GT3' },
      { name: 'Unaliased Class', shortName: 'UC', alias: null },
    ])

    it('resolves linked carClass with alias and hover title', () => {
      const resolved = resolveRaceResultCarClass(
        {
          carClass: { name: 'IMSA23', shortName: 'IMSA23', alias: 'GT3' },
          carClassName: 'IMSA23',
        },
        aliasLookup
      )
      expect(resolved).toEqual({
        displayName: 'GT3',
        originalName: 'IMSA23',
        hoverTitle: 'IMSA23',
        isAliased: true,
      })
    })

    it('resolves legacy unlinked RaceResult (carClass = null) via carClassName lookup', () => {
      const byFullName = resolveRaceResultCarClass(
        { carClass: null, carClassName: 'imsa23' },
        aliasLookup
      )
      expect(byFullName).toEqual({
        displayName: 'GT3',
        originalName: 'imsa23',
        hoverTitle: 'imsa23',
        isAliased: true,
      })

      const byShortName = resolveRaceResultCarClass(
        { carClass: null, carClassName: 'GT3 2025' },
        aliasLookup
      )
      expect(byShortName).toEqual({
        displayName: 'GT3',
        originalName: 'GT3 2025',
        hoverTitle: 'GT3 2025',
        isAliased: true,
      })
    })

    it('falls back cleanly to raw carClassName when no alias matches', () => {
      const unaliased = resolveRaceResultCarClass(
        { carClass: null, carClassName: 'LMP2' },
        aliasLookup
      )
      expect(unaliased).toEqual({
        displayName: 'LMP2',
        originalName: 'LMP2',
        hoverTitle: undefined,
        isAliased: false,
      })
    })

    it('gives Pass 1 exact full name precedence over Pass 2 shortName on key collisions', () => {
      const collisionLookup = buildCarClassAliasLookup([
        { name: 'Long Prototype Name', shortName: 'GT3', alias: 'FromShortName' },
        { name: 'GT3', shortName: 'GT3 Full', alias: 'FromFullName' },
      ])
      expect(collisionLookup.get('gt3')?.alias).toBe('FromFullName')
    })
  })
})
