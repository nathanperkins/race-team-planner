import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TROPHY_ROOM_FILTERS,
  applyTrophyRoomFilters,
  buildTrophyRoomHref,
  matchesMyTrophies,
  matchesTrophySearch,
  matchesTrophyTier,
  parseTrophyRoomFilters,
  resolveEffectiveTrophyType,
  toTrophyRoomQueryParams,
} from './trophy-room-filters'
import { expandTrophyCards, type TrophyCard, type TrophyRaceResultInput } from './trophy-utils'

function makeSampleCards(): TrophyCard[] {
  const inputs: TrophyRaceResultInput[] = [
    {
      id: 'glen-gt3',
      subsessionId: 81492031,
      eventName: 'IMSA Endurance — 6 Hours of the Glen',
      trackName: 'Watkins Glen International',
      trackConfig: 'Boot',
      carClassName: 'GT3',
      startTime: new Date('2026-11-22T18:00:00Z'),
      raceDurationMins: 360,
      finishPositionInClass: 1, // Gold Podium
      carsInClass: 18,
      strengthOfField: 2180,
      incidents: 14, // 2.33x/hr -> Silver Dentistry
      isFinished: true,
      isDisqualified: false,
      viewerDrove: true,
      drivers: [
        { custId: 100001, displayName: 'Alice Anderson', user: { name: 'Alice' } },
        { custId: 100002, displayName: 'Bob Builder', user: { name: 'Bob' } },
      ],
    },
    {
      id: 'daytona-gtp',
      subsessionId: 81492104,
      eventName: 'Daytona 24hr',
      trackName: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      carClassName: 'GTP',
      startTime: new Date('2026-11-10T18:00:00Z'),
      raceDurationMins: 180,
      finishPositionInClass: 2, // Silver Podium
      carsInClass: 14,
      strengthOfField: 2890,
      incidents: 2, // 0.67x/hr -> Gold Dentistry
      isFinished: true,
      isDisqualified: false,
      viewerDrove: false,
      drivers: [{ custId: 100003, displayName: 'Charlie Chase', user: { name: 'Charlie' } }],
    },
    {
      id: 'spa-lmp2',
      subsessionId: 80100555,
      eventName: 'Spa 3hr Endurance',
      trackName: 'Circuit de Spa-Francorchamps',
      trackConfig: 'Grand Prix Pits',
      carClassName: 'LMP2',
      startTime: new Date('2026-09-06T12:00:00Z'),
      raceDurationMins: 180,
      finishPositionInClass: 3, // Bronze Podium
      carsInClass: 10,
      strengthOfField: 2450,
      incidents: 11, // 3.67x/hr -> Bronze Dentistry
      isFinished: true,
      isDisqualified: false,
      viewerDrove: false,
      drivers: [{ custId: 100004, displayName: 'David Driver', user: null }],
    },
  ]

  return expandTrophyCards(inputs)
}

describe('parseTrophyRoomFilters', () => {
  it('returns defaults when search params are empty or unrecognized', () => {
    expect(parseTrophyRoomFilters({})).toEqual(DEFAULT_TROPHY_ROOM_FILTERS)
    expect(
      parseTrophyRoomFilters({
        mine: 'nope',
        type: 'unknown',
        tier: 'platinum',
        class: 'all',
        q: '   ',
      })
    ).toEqual(DEFAULT_TROPHY_ROOM_FILTERS)
  })

  it('normalizes valid query params including arrays, case, and aliases', () => {
    expect(
      parseTrophyRoomFilters({
        mine: ['1', '0'],
        type: 'PODIUMS',
        tier: 'Silver+',
        class: '  GT3 ',
        q: '  watkins  ',
      })
    ).toEqual({
      mine: true,
      type: 'podium',
      tier: 'silver',
      carClass: 'GT3',
      search: 'watkins',
    })

    expect(
      parseTrophyRoomFilters({
        mine: 'true',
        type: 'dentistry-awards',
        tier: 'gold',
      })
    ).toEqual({
      mine: true,
      type: 'dentistry',
      tier: 'gold',
      carClass: '',
      search: '',
    })
  })
})

describe('individual filter predicates', () => {
  it('enforces cumulative Award Tier filtering (Bronze+, Silver+, Gold only)', () => {
    expect(matchesTrophyTier('GOLD', 'all')).toBe(true)
    expect(matchesTrophyTier('SILVER', 'all')).toBe(true)
    expect(matchesTrophyTier('BRONZE', 'all')).toBe(true)

    expect(matchesTrophyTier('GOLD', 'silver')).toBe(true)
    expect(matchesTrophyTier('SILVER', 'silver')).toBe(true)
    expect(matchesTrophyTier('BRONZE', 'silver')).toBe(false)

    expect(matchesTrophyTier('GOLD', 'gold')).toBe(true)
    expect(matchesTrophyTier('SILVER', 'gold')).toBe(false)
    expect(matchesTrophyTier('BRONZE', 'gold')).toBe(false)
  })

  it('matches My Trophies via viewerDrove flag or viewerCustomerId fallback', () => {
    const cards = makeSampleCards()
    const glenCard = cards.find((c) => c.raceResultId === 'glen-gt3')!
    const spaCard = cards.find((c) => c.raceResultId === 'spa-lmp2')!

    expect(matchesMyTrophies(glenCard, null)).toBe(true)
    expect(matchesMyTrophies(spaCard, null)).toBe(false)
    expect(matchesMyTrophies(spaCard, 100004)).toBe(true)
    expect(matchesMyTrophies(spaCard, 999999)).toBe(false)
  })

  it('matches Event / Track search case-insensitively without matching driver names', () => {
    const cards = makeSampleCards()
    const glenCard = cards.find((c) => c.raceResultId === 'glen-gt3')!

    expect(matchesTrophySearch(glenCard, 'imsa')).toBe(true)
    expect(matchesTrophySearch(glenCard, 'WATKINS GLEN')).toBe(true)
    expect(matchesTrophySearch(glenCard, 'boot')).toBe(true)
    expect(matchesTrophySearch(glenCard, 'watkins glen international — boot')).toBe(true)
    // Intentionally does NOT match driver names
    expect(matchesTrophySearch(glenCard, 'Alice')).toBe(false)
    expect(matchesTrophySearch(glenCard, '   ')).toBe(true)
  })

  it('resolves Trophy Type to all when Dentistry preview is turned off', () => {
    expect(resolveEffectiveTrophyType('dentistry', true)).toBe('dentistry')
    expect(resolveEffectiveTrophyType('dentistry', false)).toBe('all')
    expect(resolveEffectiveTrophyType('podium', false)).toBe('all')
  })
})

describe('applyTrophyRoomFilters', () => {
  it('filters cumulatively across My Trophies, Trophy Type, Award Tier, Car Class, and Search', () => {
    const cards = makeSampleCards()
    expect(cards).toHaveLength(6)

    // My Trophies (glen-gt3 has Gold Podium + Silver Dentistry)
    const mineResult = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      mine: true,
    })
    expect(mineResult.filteredCards.map((c) => c.cardId)).toEqual([
      'glen-gt3:podium',
      'glen-gt3:dentistry',
    ])
    // Only 1 car class (GT3) remains under My Trophies -> disables Car Class dropdown!
    expect(mineResult.availableCarClasses).toEqual(['GT3'])
    expect(mineResult.isCarClassDisabled).toBe(true)
    expect(mineResult.carClassDisabledReason).toContain('Only GT3 trophies')

    // Cumulative Silver & above (excludes Spa Bronze Podium & Bronze Dentistry)
    const silverPlusResult = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      tier: 'silver',
    })
    expect(silverPlusResult.filteredCards.map((c) => c.cardId)).toEqual([
      'glen-gt3:podium',
      'glen-gt3:dentistry',
      'daytona-gtp:podium',
      'daytona-gtp:dentistry',
    ])
    expect(silverPlusResult.availableCarClasses).toEqual(['GT3', 'GTP'])
    expect(silverPlusResult.isCarClassDisabled).toBe(false)

    // Gold only + Dentistry Awards -> daytona-gtp:dentistry only
    const goldDentistryResult = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'dentistry',
      tier: 'gold',
    })
    expect(goldDentistryResult.filteredCards.map((c) => c.cardId)).toEqual([
      'daytona-gtp:dentistry',
    ])
    expect(goldDentistryResult.availableCarClasses).toEqual(['GTP'])
    expect(goldDentistryResult.isCarClassDisabled).toBe(true)
  })

  it('canonicalizes case-insensitive Car Class filter and keeps dropdown enabled while a class is selected', () => {
    const cards = makeSampleCards()

    const lowercaseClass = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      carClass: 'gtp',
    })
    expect(lowercaseClass.resolvedCarClass).toBe('GTP')
    expect(lowercaseClass.filteredCards.map((c) => c.cardId)).toEqual([
      'daytona-gtp:podium',
      'daytona-gtp:dentistry',
    ])

    // Even when narrowing further (e.g. mine=true leaves 0 GTP matches), user isn't trapped in disabled select
    const trappedCheck = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      mine: true,
      carClass: 'GTP',
    })
    expect(trappedCheck.filteredCards).toHaveLength(0)
    expect(trappedCheck.isCarClassDisabled).toBe(false)
    expect(trappedCheck.dropdownCarClasses).toEqual(['GT3', 'GTP'])
  })

  it('disables Car Class cleanly with explanatory text when 0 classes exist', () => {
    const emptyResult = applyTrophyRoomFilters([], DEFAULT_TROPHY_ROOM_FILTERS)
    expect(emptyResult.availableCarClasses).toEqual([])
    expect(emptyResult.isCarClassDisabled).toBe(true)
    expect(emptyResult.carClassDisabledReason).toBe(
      'No car classes available in the active trophies.'
    )
  })

  it('prevents unreachable empty state when type=dentistry is active and Dentistry preview is off', () => {
    const podiumOnlyCards = expandTrophyCards(
      [
        {
          id: 'glen-gt3',
          subsessionId: 81492031,
          eventName: 'Glen 6hr',
          trackName: 'Watkins Glen',
          carClassName: 'GT3',
          startTime: new Date('2026-11-22T18:00:00Z'),
          raceDurationMins: 360,
          finishPositionInClass: 1,
          carsInClass: 18,
          strengthOfField: 2180,
          incidents: 8,
          isFinished: true,
          isDisqualified: false,
          drivers: [],
        },
      ],
      { includeDentistry: false }
    )

    const result = applyTrophyRoomFilters(
      podiumOnlyCards,
      { ...DEFAULT_TROPHY_ROOM_FILTERS, type: 'dentistry' },
      { includeDentistry: false }
    )

    expect(result.effectiveType).toBe('all')
    expect(result.filteredCards).toHaveLength(1)
    expect(result.hasActiveFilters).toBe(false)
  })
})

describe('URL serialization round-trip', () => {
  it('omits default filter values and preserves timeframe params cleanly', () => {
    expect(toTrophyRoomQueryParams(DEFAULT_TROPHY_ROOM_FILTERS)).toEqual({})
    expect(
      buildTrophyRoomHref(
        { timeframe: 'rolling', rollingWindow: '1y' },
        DEFAULT_TROPHY_ROOM_FILTERS
      )
    ).toBe('/trophy-room')

    const custom = {
      mine: true,
      type: 'podium' as const,
      tier: 'silver' as const,
      carClass: 'GT3',
      search: 'Watkins',
    }
    const href = buildTrophyRoomHref({ timeframe: 'all' }, custom)
    expect(href).toBe(
      '/trophy-room?timeframe=all&mine=1&type=podium&tier=silver&class=GT3&q=Watkins'
    )

    const parsedBack = parseTrophyRoomFilters(
      Object.fromEntries(new URLSearchParams(href.split('?')[1]).entries())
    )
    expect(parsedBack).toEqual(custom)

    // Omitting type=dentistry when Dentistry preview is off
    expect(
      toTrophyRoomQueryParams(
        { ...DEFAULT_TROPHY_ROOM_FILTERS, type: 'dentistry', mine: true },
        { includeDentistry: false }
      )
    ).toEqual({ mine: '1' })
  })
})
