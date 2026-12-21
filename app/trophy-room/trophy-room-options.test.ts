import { describe, expect, it } from 'vitest'
import { DEFAULT_TROPHY_ROOM_FILTERS, parseTrophyRoomFilters } from '@/lib/trophy-room-filters'
import {
  DEFAULT_VIEW_OPTIONS_BY_VIEW,
  buildViewFilterFields,
  extractUrlViewOverrides,
  hasExplicitParam,
  parseSampleQueryParam,
  parseStoredViewOptionsJson,
} from './trophy-room-options'

describe('parseSampleQueryParam', () => {
  it('recognizes truthy and falsy sample param values case-insensitively', () => {
    for (const value of ['1', 'true', 'YES', ' on ', 'sample']) {
      expect(parseSampleQueryParam(value)).toBe(true)
    }
    for (const value of ['0', 'false', 'NO', ' off ', 'live']) {
      expect(parseSampleQueryParam(value)).toBe(false)
    }
  })

  it('uses first array element and returns null for missing or unrecognized values', () => {
    expect(parseSampleQueryParam(['sample', '0'])).toBe(true)
    expect(parseSampleQueryParam(['live', '1'])).toBe(false)
    expect(parseSampleQueryParam(undefined)).toBeNull()
    expect(parseSampleQueryParam('')).toBeNull()
    expect(parseSampleQueryParam('maybe')).toBeNull()
  })
})

describe('hasExplicitParam', () => {
  it('returns true only when string or first array item is non-whitespace', () => {
    expect(hasExplicitParam('plaques')).toBe(true)
    expect(hasExplicitParam([' wall ', ''])).toBe(true)
    expect(hasExplicitParam(undefined)).toBe(false)
    expect(hasExplicitParam('   ')).toBe(false)
    expect(hasExplicitParam(['  ', 'wall'])).toBe(false)
  })
})

describe('extractUrlViewOverrides', () => {
  it('extracts clubhouse overrides and routes style overrides to plaques by default', () => {
    const raw = {
      size: 'in-class',
      dual: 'own-shelf',
      shelf: 'all',
      plaques: 'mixed',
      jitter: 'none',
      labels: 'detailed',
      icon: 'standard',
      surface: 'solid',
    }
    const parsed = parseTrophyRoomFilters(raw)

    expect(extractUrlViewOverrides(raw, parsed)).toEqual({
      clubhouse: {
        sizeMetric: 'in-class',
        dualLayout: 'own-shelf',
        curation: 'all',
        plaqueLayout: 'mixed',
        jitter: 'none',
        labels: 'detailed',
      },
      plaques: {
        iconStyle: 'standard',
        surfaceStyle: 'solid',
      },
    })
  })

  it('routes style overrides to wall when view=wall and normalizes wall specialsLayout', () => {
    const rawWide = { view: 'wall', border: 'ornate', specials: 'wide' }
    expect(extractUrlViewOverrides(rawWide, parseTrophyRoomFilters(rawWide))).toEqual({
      wall: {
        borderStyle: 'ornate',
        specialsLayout: 'none',
      },
    })

    const rawHeroWide = { view: 'wall', specials: 'hero-wide' }
    expect(extractUrlViewOverrides(rawHeroWide, parseTrophyRoomFilters(rawHeroWide))).toEqual({
      wall: {
        specialsLayout: 'hero',
      },
    })
  })

  it('returns empty object when no view option params are explicitly present', () => {
    expect(extractUrlViewOverrides({ mine: '1' }, DEFAULT_TROPHY_ROOM_FILTERS)).toEqual({})
  })
})

describe('buildViewFilterFields', () => {
  const customOptions = {
    clubhouse: {
      ...DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse,
      sizeMetric: 'overall' as const,
      jitter: 'chaotic' as const,
    },
    plaques: {
      ...DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques,
      iconStyle: 'standard' as const,
      specialsLayout: 'hero-wide' as const,
    },
    wall: {
      ...DEFAULT_VIEW_OPTIONS_BY_VIEW.wall,
      surfaceStyle: 'gradient' as const,
      specialsLayout: 'none' as const,
    },
  }

  it('selects clubhouse fields and resets plaque/wall style fields to defaults', () => {
    expect(buildViewFilterFields('clubhouse', customOptions)).toEqual({
      view: 'clubhouse',
      iconStyle: DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques.iconStyle,
      borderStyle: DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques.borderStyle,
      surfaceStyle: DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques.surfaceStyle,
      specialsLayout: DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques.specialsLayout,
      clubhouseSizeMetric: 'overall',
      clubhouseDualLayout: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.dualLayout,
      clubhouseCuration: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.curation,
      clubhousePlaqueLayout: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.plaqueLayout,
      clubhouseJitter: 'chaotic',
      clubhouseLabels: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.labels,
    })
  })

  it('selects plaques or wall fields and resets clubhouse fields to defaults', () => {
    expect(buildViewFilterFields('plaques', customOptions)).toMatchObject({
      view: 'plaques',
      iconStyle: 'standard',
      specialsLayout: 'hero-wide',
      clubhouseSizeMetric: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.sizeMetric,
      clubhouseJitter: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.jitter,
    })
    expect(buildViewFilterFields('wall', customOptions)).toMatchObject({
      view: 'wall',
      surfaceStyle: 'gradient',
      specialsLayout: 'none',
      clubhouseSizeMetric: DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse.sizeMetric,
    })
  })
})

describe('parseStoredViewOptionsJson', () => {
  it('parses valid stored JSON and normalizes wall specialsLayout', () => {
    const parsed = parseStoredViewOptionsJson(
      JSON.stringify({
        clubhouse: { sizeMetric: 'in-class', labels: 'minimal' },
        plaques: { borderStyle: 'ornate', specialsLayout: 'wide' },
        wall: { surfaceStyle: 'solid', specialsLayout: 'wide' },
      })
    )

    expect(parsed).toEqual({
      clubhouse: {
        ...DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse,
        sizeMetric: 'in-class',
        labels: 'minimal',
      },
      plaques: {
        ...DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques,
        borderStyle: 'ornate',
        specialsLayout: 'wide',
      },
      wall: {
        ...DEFAULT_VIEW_OPTIONS_BY_VIEW.wall,
        surfaceStyle: 'solid',
        specialsLayout: 'none',
      },
    })
  })

  it('falls back to defaults on malformed JSON or non-object payloads', () => {
    expect(parseStoredViewOptionsJson('{not json')).toEqual(DEFAULT_VIEW_OPTIONS_BY_VIEW)
    expect(parseStoredViewOptionsJson('null')).toEqual(DEFAULT_VIEW_OPTIONS_BY_VIEW)
    expect(parseStoredViewOptionsJson('[1, 2, 3]')).toEqual(DEFAULT_VIEW_OPTIONS_BY_VIEW)
  })

  it('ignores unknown keys and invalid option values while preserving valid siblings', () => {
    const parsed = parseStoredViewOptionsJson(
      JSON.stringify({
        clubhouse: { sizeMetric: 'bogus', jitter: 'subtle', unknownKey: 123 },
        plaques: { iconStyle: 42, surfaceStyle: 'gradient' },
        wall: 'not-an-object',
      })
    )

    expect(parsed).toEqual({
      clubhouse: {
        ...DEFAULT_VIEW_OPTIONS_BY_VIEW.clubhouse,
        jitter: 'subtle',
      },
      plaques: {
        ...DEFAULT_VIEW_OPTIONS_BY_VIEW.plaques,
        surfaceStyle: 'gradient',
      },
      wall: DEFAULT_VIEW_OPTIONS_BY_VIEW.wall,
    })
  })
})
