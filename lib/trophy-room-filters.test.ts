import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLUBHOUSE_DUAL_LAYOUT,
  DEFAULT_CLUBHOUSE_JITTER,
  DEFAULT_CLUBHOUSE_LABELS,
  DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT,
  DEFAULT_TROPHY_BORDER_STYLE,
  DEFAULT_TROPHY_ICON_STYLE,
  DEFAULT_TROPHY_PLAQUES_SPECIALS,
  DEFAULT_TROPHY_ROOM_FILTERS,
  DEFAULT_TROPHY_ROOM_VIEW,
  DEFAULT_TROPHY_SURFACE_STYLE,
  TROPHY_ROOM_VIEW_OPTIONS,
  applyTrophyDisplayItemFilters,
  applyTrophyRoomFilters,
  buildTrophyRoomHref,
  matchesMyTrophies,
  matchesTrophySearch,
  matchesTrophyTier,
  parseClubhouseDualLayoutParam,
  parseClubhouseJitterParam,
  parseClubhouseLabelsParam,
  parseClubhousePlaqueLayoutParam,
  parseTrophyBorderStyleParam,
  parseTrophyDeepLinkParam,
  parseTrophyIconStyleParam,
  parseTrophyPlaquesSpecialsParam,
  parseTrophyRoomFilters,
  parseTrophyRoomViewParam,
  parseTrophySurfaceStyleParam,
  toTrophyRoomQueryParams,
} from './trophy-room-filters'
import {
  buildTrophyDisplayItems,
  expandTrophyCards,
  type TrophyCard,
  type TrophyRaceResultInput,
} from './trophy-utils'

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
        { custId: 100001, displayName: 'Alice Anderson', user: { id: 'u1', name: 'Alice' } },
        { custId: 100002, displayName: 'Bob Builder', user: { id: 'u2', name: 'Bob' } },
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
      drivers: [
        { custId: 100003, displayName: 'Charlie Chase', user: { id: 'u3', name: 'Charlie' } },
      ],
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
    expect(DEFAULT_TROPHY_ROOM_VIEW).toBe('plaques')
    expect(TROPHY_ROOM_VIEW_OPTIONS.map((o) => o.id)).toEqual(['plaques', 'wall', 'clubhouse'])
    expect(parseTrophyRoomFilters({})).toEqual(DEFAULT_TROPHY_ROOM_FILTERS)
    expect(
      parseTrophyRoomFilters({
        mine: 'nope',
        type: 'unknown',
        tier: 'platinum',
        class: 'all',
        q: '   ',
        view: 'z',
        icon: 'invalid',
        border: 'invalid',
        surface: 'invalid',
        specials: 'invalid',
        size: 'invalid',
        dual: 'invalid',
        shelf: 'invalid',
        plaques: 'invalid',
        jitter: 'invalid',
        labels: 'invalid',
        trophy: 'bad/id..',
      })
    ).toEqual(DEFAULT_TROPHY_ROOM_FILTERS)
  })

  it('normalizes valid query params including arrays, case, aliases, selectors, and deep links', () => {
    expect(
      parseTrophyRoomFilters({
        mine: ['1', '0'],
        type: 'PODIUMS',
        tier: 'Silver+',
        class: '  GT3 ',
        q: '  watkins  ',
        view: 'WALL',
        icon: 'standard',
        border: 'standard',
        surface: 'solid',
        specials: 'wide',
        size: 'overall',
        dual: 'own-shelf',
        shelf: 'shuffle',
        plaques: 'alternating',
        jitter: 'chaotic',
        labels: 'minimal',
        trophy: 'rr_12345',
      })
    ).toEqual({
      mine: true,
      type: 'podium',
      tier: 'silver',
      carClass: 'GT3',
      search: 'watkins',
      view: 'wall',
      iconStyle: 'standard',
      borderStyle: 'standard',
      surfaceStyle: 'solid',
      specialsLayout: 'wide',
      clubhouseSizeMetric: 'overall',
      clubhouseDualLayout: 'own-shelf',
      clubhouseCuration: 'shuffle',
      clubhousePlaqueLayout: 'alternating',
      clubhouseJitter: 'chaotic',
      clubhouseLabels: 'minimal',
      trophy: 'rr_12345',
    })

    // Legacy & clubhouse view aliases map cleanly
    expect(parseTrophyRoomViewParam('clubhouse')).toBe('clubhouse')
    expect(parseTrophyRoomViewParam('shelf')).toBe('clubhouse')
    expect(parseTrophyRoomViewParam('b')).toBe('wall')
    expect(parseTrophyRoomViewParam('c')).toBe('plaques')
    expect(parseTrophyRoomViewParam('invalid')).toBe('plaques')
    expect(parseTrophyIconStyleParam('standard')).toBe('standard')
    expect(parseTrophyIconStyleParam(undefined)).toBe(DEFAULT_TROPHY_ICON_STYLE)
    expect(parseTrophyBorderStyleParam('standard')).toBe('standard')
    expect(parseTrophyBorderStyleParam(undefined)).toBe(DEFAULT_TROPHY_BORDER_STYLE)
    expect(parseTrophySurfaceStyleParam('subtle')).toBe('subtle')
    expect(parseTrophySurfaceStyleParam('solid')).toBe('solid')
    expect(parseTrophySurfaceStyleParam('carbon')).toBe('carbon')
    expect(parseTrophySurfaceStyleParam('flat')).toBe('solid')
    expect(parseTrophySurfaceStyleParam(undefined)).toBe(DEFAULT_TROPHY_SURFACE_STYLE)
    expect(parseTrophyPlaquesSpecialsParam('hero')).toBe('hero')
    expect(parseTrophyPlaquesSpecialsParam('none')).toBe('none')
    expect(parseTrophyPlaquesSpecialsParam('off')).toBe('none')
    expect(parseTrophyPlaquesSpecialsParam(undefined)).toBe(DEFAULT_TROPHY_PLAQUES_SPECIALS)
    expect(DEFAULT_CLUBHOUSE_DUAL_LAYOUT).toBe('paired-full')
    expect(parseClubhouseDualLayoutParam('paired-full')).toBe('paired-full')
    expect(parseClubhouseDualLayoutParam('companion')).toBe('paired-full')
    expect(parseClubhouseDualLayoutParam('separate')).toBe('paired-full')
    expect(parseClubhouseDualLayoutParam('own-shelf')).toBe('own-shelf')
    expect(parseClubhouseDualLayoutParam(undefined)).toBe(DEFAULT_CLUBHOUSE_DUAL_LAYOUT)
    expect(DEFAULT_TROPHY_BORDER_STYLE).toBe('standard')
    expect(DEFAULT_TROPHY_SURFACE_STYLE).toBe('carbon')
    expect(DEFAULT_TROPHY_PLAQUES_SPECIALS).toBe('hero')
    expect(DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT).toBe('nailed-above')
    expect(parseClubhousePlaqueLayoutParam('nailed-above')).toBe('nailed-above')
    expect(parseClubhousePlaqueLayoutParam('mixed')).toBe('mixed')
    expect(parseClubhousePlaqueLayoutParam('top-and-shelf')).toBe('top-and-shelf')
    expect(parseClubhousePlaqueLayoutParam('alternating')).toBe('alternating')
    expect(parseClubhousePlaqueLayoutParam(undefined)).toBe(DEFAULT_CLUBHOUSE_PLAQUE_LAYOUT)
    expect(DEFAULT_CLUBHOUSE_JITTER).toBe('lived-in')
    expect(parseClubhouseJitterParam('none')).toBe('none')
    expect(parseClubhouseJitterParam('aligned')).toBe('none')
    expect(parseClubhouseJitterParam('subtle')).toBe('subtle')
    expect(parseClubhouseJitterParam('lived-in')).toBe('lived-in')
    expect(parseClubhouseJitterParam('chaotic')).toBe('chaotic')
    expect(parseClubhouseJitterParam('packed')).toBe('chaotic')
    expect(parseClubhouseJitterParam(undefined)).toBe(DEFAULT_CLUBHOUSE_JITTER)
    expect(DEFAULT_CLUBHOUSE_LABELS).toBe('hover')
    expect(parseClubhouseLabelsParam('hover')).toBe('hover')
    expect(parseClubhouseLabelsParam('minimal')).toBe('minimal')
    expect(parseClubhouseLabelsParam('detailed')).toBe('detailed')
    expect(parseClubhouseLabelsParam(undefined)).toBe(DEFAULT_CLUBHOUSE_LABELS)
    expect(parseTrophyDeepLinkParam('res_abc-123')).toBe('res_abc-123')
    expect(parseTrophyDeepLinkParam('../etc/passwd')).toBeNull()
  })

  it('caps class and search params at 200 chars and ignores non-string runtime values', () => {
    const longValue = 'x'.repeat(250)
    const parsed = parseTrophyRoomFilters({
      class: longValue,
      q: longValue,
      view: 42 as unknown as string,
      trophy: [] as unknown as string[],
    })

    expect(parsed.carClass).toHaveLength(200)
    expect(parsed.search).toHaveLength(200)
    expect(parsed.view).toBe(DEFAULT_TROPHY_ROOM_VIEW)
    expect(parsed.trophy).toBeNull()
  })
})

describe('individual filter predicates', () => {
  it('enforces exclusive Award Tier filtering (All Tiers, Gold only, Silver only, Bronze only)', () => {
    expect(matchesTrophyTier('GOLD', 'all')).toBe(true)
    expect(matchesTrophyTier('SILVER', 'all')).toBe(true)
    expect(matchesTrophyTier('BRONZE', 'all')).toBe(true)

    expect(matchesTrophyTier('GOLD', 'gold')).toBe(true)
    expect(matchesTrophyTier('SILVER', 'gold')).toBe(false)
    expect(matchesTrophyTier('BRONZE', 'gold')).toBe(false)

    expect(matchesTrophyTier('GOLD', 'silver')).toBe(false)
    expect(matchesTrophyTier('SILVER', 'silver')).toBe(true)
    expect(matchesTrophyTier('BRONZE', 'silver')).toBe(false)

    expect(matchesTrophyTier('GOLD', 'bronze')).toBe(false)
    expect(matchesTrophyTier('SILVER', 'bronze')).toBe(false)
    expect(matchesTrophyTier('BRONZE', 'bronze')).toBe(true)

    expect(parseTrophyRoomFilters({ tier: 'bronze' }).tier).toBe('bronze')
    expect(parseTrophyRoomFilters({ tier: 'bronze-only' }).tier).toBe('bronze')
    expect(parseTrophyRoomFilters({ tier: 'silver-only' }).tier).toBe('silver')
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
    expect(matchesTrophySearch(glenCard, 'Alice')).toBe(false)
    expect(matchesTrophySearch(glenCard, '   ')).toBe(true)
  })
})

describe('applyTrophyDisplayItemFilters', () => {
  it('keeps BOTH podium and dentistry awards on a race when EITHER award matches the selected exclusive tier', () => {
    const items = buildTrophyDisplayItems(makeSampleCards(), { paired: true })
    expect(items).toHaveLength(3)

    // Gold filter matches:
    // - glen-gt3 (Gold Podium + Silver Dentistry) -> keeps BOTH awards intact!
    // - daytona-gtp (Silver Podium + Gold Dentistry) -> keeps BOTH awards intact!
    // Excludes spa-lmp2 (Bronze Podium + Bronze Dentistry).
    const goldResult = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      tier: 'gold',
    })

    expect(goldResult.filteredItems.map((i) => i.raceResultId)).toEqual(['glen-gt3', 'daytona-gtp'])
    expect(goldResult.filteredItems[0].podium?.tier).toBe('GOLD')
    expect(goldResult.filteredItems[0].dentistry?.tier).toBe('SILVER')
    expect(goldResult.filteredItems[1].podium?.tier).toBe('SILVER')
    expect(goldResult.filteredItems[1].dentistry?.tier).toBe('GOLD')
    expect(goldResult.filteredCards).toHaveLength(4)

    // Type = Podium + Tier = Silver -> exclusively Silver Podium (daytona-gtp), NOT Gold Podium (glen-gt3)
    const silverPodium = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'podium',
      tier: 'silver',
    })
    expect(silverPodium.filteredItems.map((i) => i.raceResultId)).toEqual(['daytona-gtp'])

    // Type = Dentistry + Tier = Gold -> only daytona-gtp (which earned Gold Dentistry), keeping both honors
    const goldDentistry = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'dentistry',
      tier: 'gold',
    })
    expect(goldDentistry.filteredItems.map((i) => i.raceResultId)).toEqual(['daytona-gtp'])
    expect(goldDentistry.filteredItems[0].podium?.tier).toBe('SILVER')
    expect(goldDentistry.filteredItems[0].dentistry?.tier).toBe('GOLD')

    // Type = All + Tier = Silver -> races with either Silver Podium or Silver Dentistry (both glen-gt3 & daytona-gtp)
    const allSilver = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'all',
      tier: 'silver',
    })
    expect(allSilver.filteredItems.map((i) => i.raceResultId)).toEqual(['glen-gt3', 'daytona-gtp'])

    // Type = Podium + Tier = Bronze -> exclusively Bronze Podium (spa-lmp2)
    const bronzePodium = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'podium',
      tier: 'bronze',
    })
    expect(bronzePodium.filteredItems.map((i) => i.raceResultId)).toEqual(['spa-lmp2'])

    // Type = Dentistry + Tier = Bronze -> exclusively Bronze Dentistry (spa-lmp2)
    const bronzeDentistry = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'dentistry',
      tier: 'bronze',
    })
    expect(bronzeDentistry.filteredItems.map((i) => i.raceResultId)).toEqual(['spa-lmp2'])
  })

  it('canonicalizes case-insensitive Car Class filter and disables dropdown cleanly when 0-1 classes exist', () => {
    const items = buildTrophyDisplayItems(makeSampleCards(), { paired: true })

    const lowercaseClass = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      carClass: 'gtp',
    })
    expect(lowercaseClass.resolvedCarClass).toBe('GTP')
    expect(lowercaseClass.filteredItems.map((i) => i.raceResultId)).toEqual(['daytona-gtp'])

    const emptyResult = applyTrophyDisplayItemFilters([], DEFAULT_TROPHY_ROOM_FILTERS)
    expect(emptyResult.availableCarClasses).toEqual([])
    expect(emptyResult.isCarClassDisabled).toBe(true)
    expect(emptyResult.carClassDisabledReason).toBe(
      'No car classes available in the active trophies.'
    )
  })

  it('filters to Double Awards (both podium and dentistry in one race) and composes with tier, mine, and search', () => {
    const mixedInputs: TrophyRaceResultInput[] = [
      {
        id: 'dual-gold-silver',
        subsessionId: 82000001,
        eventName: 'Daytona 24 Hours',
        trackName: 'Daytona International Speedway',
        trackConfig: 'Road Course',
        carClassName: 'GTP',
        startTime: new Date('2026-11-22T18:00:00Z'),
        raceDurationMins: 1440,
        finishPositionInClass: 1, // Gold Podium
        carsInClass: 20,
        strengthOfField: 3100,
        incidents: 60, // 2.50x/hr -> Silver Dentistry
        isFinished: true,
        isDisqualified: false,
        viewerDrove: true,
        drivers: [
          { custId: 100001, displayName: 'Alice Anderson', user: { id: 'u1', name: 'Alice' } },
        ],
      },
      {
        id: 'podium-only-gold',
        subsessionId: 82000002,
        eventName: 'Nürburgring 24 Hours',
        trackName: 'Nürburgring Combined',
        trackConfig: '24h',
        carClassName: 'GT3',
        startTime: new Date('2026-11-15T18:00:00Z'),
        raceDurationMins: 1440,
        finishPositionInClass: 1, // Gold Podium only
        carsInClass: 22,
        strengthOfField: 2800,
        incidents: 140, // 5.83x/hr -> No Dentistry
        isFinished: true,
        isDisqualified: false,
        viewerDrove: true,
        drivers: [
          { custId: 100001, displayName: 'Alice Anderson', user: { id: 'u1', name: 'Alice' } },
        ],
      },
      {
        id: 'dentistry-only-gold',
        subsessionId: 82000003,
        eventName: 'Sebring 12 Hours',
        trackName: 'Sebring International Raceway',
        trackConfig: 'International',
        carClassName: 'GT3',
        startTime: new Date('2026-11-08T18:00:00Z'),
        raceDurationMins: 720,
        finishPositionInClass: 7, // No Podium
        carsInClass: 18,
        strengthOfField: 2500,
        incidents: 12, // 1.00x/hr -> Gold Dentistry only
        isFinished: true,
        isDisqualified: false,
        viewerDrove: false,
        drivers: [{ custId: 100002, displayName: 'Bob Builder', user: { id: 'u2', name: 'Bob' } }],
      },
      {
        id: 'dual-bronze-bronze',
        subsessionId: 82000004,
        eventName: 'Spa 6 Hours',
        trackName: 'Circuit de Spa-Francorchamps',
        trackConfig: 'Grand Prix',
        carClassName: 'LMP2',
        startTime: new Date('2026-11-01T18:00:00Z'),
        raceDurationMins: 360,
        finishPositionInClass: 3, // Bronze Podium
        carsInClass: 14,
        strengthOfField: 2300,
        incidents: 22, // 3.67x/hr -> Bronze Dentistry
        isFinished: true,
        isDisqualified: false,
        viewerDrove: false,
        drivers: [{ custId: 100002, displayName: 'Bob Builder', user: { id: 'u2', name: 'Bob' } }],
      },
    ]

    const items = buildTrophyDisplayItems(expandTrophyCards(mixedInputs), { paired: true })
    expect(items).toHaveLength(4)

    // Double Awards + All Tiers -> excludes podium-only and dentistry-only races
    const allDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
    })
    expect(allDoubles.filteredItems.map((i) => i.raceResultId)).toEqual([
      'dual-gold-silver',
      'dual-bronze-bronze',
    ])
    expect(allDoubles.filteredItems.every((i) => i.isDual)).toBe(true)
    expect(allDoubles.filteredCards).toHaveLength(4)
    expect(allDoubles.activeFilterCount).toBe(1)
    expect(allDoubles.hasActiveFilters).toBe(true)

    // Double Awards + Silver only -> keeps dual-gold-silver (Silver Dentistry) with BOTH awards intact
    const silverDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      tier: 'silver',
    })
    expect(silverDoubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-gold-silver'])
    expect(silverDoubles.filteredItems[0].podium?.tier).toBe('GOLD')
    expect(silverDoubles.filteredItems[0].dentistry?.tier).toBe('SILVER')

    // Double Awards + Gold only -> keeps dual-gold-silver, excludes single-award Gold races
    const goldDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      tier: 'gold',
    })
    expect(goldDoubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-gold-silver'])

    // Double Awards + Bronze only -> keeps dual-bronze-bronze
    const bronzeDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      tier: 'bronze',
    })
    expect(bronzeDoubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-bronze-bronze'])

    // Double Awards + My Trophies -> only dual races driven by viewer
    const myDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      mine: true,
    })
    expect(myDoubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-gold-silver'])

    // Double Awards narrows availableCarClasses to dual-only classes (excludes GT3 single-award races)
    expect(allDoubles.availableCarClasses).toEqual(['GTP', 'LMP2'])

    // Double Awards + Car Class -> narrows to matching class
    const lmp2Doubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      carClass: 'LMP2',
    })
    expect(lmp2Doubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-bronze-bronze'])

    // Double Awards + Search -> matches event/track only among dual races
    const searchDoubles = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      search: 'daytona',
    })
    expect(searchDoubles.filteredItems.map((i) => i.raceResultId)).toEqual(['dual-gold-silver'])
    const searchExcludedSingle = applyTrophyDisplayItemFilters(items, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      search: 'sebring',
    })
    expect(searchExcludedSingle.filteredItems).toEqual([])

    // Legacy card-level helper matches the exact same double-award cards
    const flatCards = expandTrophyCards(mixedInputs)
    const flatSilverDoubles = applyTrophyRoomFilters(flatCards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'double',
      tier: 'silver',
    })
    expect(flatSilverDoubles.filteredCards.map((c) => c.cardId)).toEqual([
      'dual-gold-silver:podium',
      'dual-gold-silver:dentistry',
    ])

    // URL param parsing aliases + serialization round-trip
    for (const alias of ['double', 'doubles', 'DUAL', 'double-awards', 'double-honors']) {
      expect(parseTrophyRoomFilters({ type: alias }).type).toBe('double')
    }
    const doubleHref = buildTrophyRoomHref(
      { timeframe: 'all' },
      { ...DEFAULT_TROPHY_ROOM_FILTERS, type: 'double', tier: 'gold' }
    )
    expect(doubleHref).toBe('/trophy-room?timeframe=all&type=double&tier=gold')
  })
})

describe('applyTrophyRoomFilters (legacy card-level)', () => {
  it('filters flat cards across all filter dimensions', () => {
    const cards = makeSampleCards()
    const mineResult = applyTrophyRoomFilters(cards, {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      mine: true,
    })
    expect(mineResult.filteredCards.map((c) => c.cardId)).toEqual([
      'glen-gt3:podium',
      'glen-gt3:dentistry',
    ])
  })
})

describe('URL serialization round-trip', () => {
  it('omits default filter values and preserves selectors, deep links, and timeframe params cleanly', () => {
    expect(toTrophyRoomQueryParams(DEFAULT_TROPHY_ROOM_FILTERS)).toEqual({})
    expect(
      buildTrophyRoomHref(
        { timeframe: 'rolling', rollingWindow: '1y' },
        DEFAULT_TROPHY_ROOM_FILTERS
      )
    ).toBe('/trophy-room')

    const custom = {
      ...DEFAULT_TROPHY_ROOM_FILTERS,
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

    const bronzeHref = buildTrophyRoomHref(
      { timeframe: 'rolling', rollingWindow: '1y' },
      {
        ...DEFAULT_TROPHY_ROOM_FILTERS,
        type: 'dentistry',
        tier: 'bronze',
      }
    )
    expect(bronzeHref).toBe('/trophy-room?type=dentistry&tier=bronze')
    expect(
      parseTrophyRoomFilters(
        Object.fromEntries(new URLSearchParams(bronzeHref.split('?')[1]).entries())
      )
    ).toEqual({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      type: 'dentistry',
      tier: 'bronze',
    })

    const viewHref = buildTrophyRoomHref(
      { timeframe: 'rolling', rollingWindow: '1y' },
      {
        ...DEFAULT_TROPHY_ROOM_FILTERS,
        view: 'wall',
        iconStyle: 'standard',
        borderStyle: 'ornate',
        surfaceStyle: 'gradient',
        specialsLayout: 'wide',
        clubhouseLabels: 'minimal',
        trophy: 'res_42',
      }
    )
    expect(viewHref).toBe(
      '/trophy-room?view=wall&icon=standard&border=ornate&surface=gradient&specials=wide&labels=minimal&trophy=res_42'
    )
    expect(
      parseTrophyRoomFilters(
        Object.fromEntries(new URLSearchParams(viewHref.split('?')[1]).entries())
      )
    ).toEqual({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      view: 'wall',
      iconStyle: 'standard',
      borderStyle: 'ornate',
      surfaceStyle: 'gradient',
      specialsLayout: 'wide',
      clubhouseLabels: 'minimal',
      trophy: 'res_42',
    })

    const clubhouseHref = buildTrophyRoomHref(
      { timeframe: 'rolling', rollingWindow: '1y' },
      {
        ...DEFAULT_TROPHY_ROOM_FILTERS,
        view: 'clubhouse',
        clubhouseSizeMetric: 'overall',
        clubhouseDualLayout: 'own-shelf',
        clubhouseCuration: 'bays',
        clubhousePlaqueLayout: 'top-and-shelf',
        clubhouseJitter: 'chaotic',
        clubhouseLabels: 'minimal',
        trophy: 'res_42',
      }
    )
    expect(clubhouseHref).toBe(
      '/trophy-room?view=clubhouse&size=overall&dual=own-shelf&shelf=bays&plaques=top-and-shelf&jitter=chaotic&labels=minimal&trophy=res_42'
    )
    expect(
      parseTrophyRoomFilters(
        Object.fromEntries(new URLSearchParams(clubhouseHref.split('?')[1]).entries())
      )
    ).toEqual({
      ...DEFAULT_TROPHY_ROOM_FILTERS,
      view: 'clubhouse',
      clubhouseSizeMetric: 'overall',
      clubhouseDualLayout: 'own-shelf',
      clubhouseCuration: 'bays',
      clubhousePlaqueLayout: 'top-and-shelf',
      clubhouseJitter: 'chaotic',
      clubhouseLabels: 'minimal',
      trophy: 'res_42',
    })
  })

  it('matches aliased and original car class names in search and combines identical aliased labels in dropdown', () => {
    const items = buildTrophyDisplayItems(
      expandTrophyCards([
        {
          id: 'res-a',
          subsessionId: 1001,
          eventName: 'Daytona 24h',
          trackName: 'Daytona',
          carClassName: 'gt3',
          carClassOriginalName: 'IMSA23',
          carClassHoverTitle: 'IMSA23',
          startTime: new Date('2026-01-20T12:00:00Z'),
          raceDurationMins: 1440,
          finishPositionInClass: 1,
          carsInClass: 20,
          strengthOfField: 2500,
          incidents: 10,
          isFinished: true,
          isDisqualified: false,
          drivers: [],
        },
        {
          id: 'res-b',
          subsessionId: 1002,
          eventName: 'Spa 24h',
          trackName: 'Spa',
          carClassName: 'GT3',
          carClassOriginalName: 'GT3 2025',
          carClassHoverTitle: 'GT3 2025',
          startTime: new Date('2026-07-20T12:00:00Z'),
          raceDurationMins: 1440,
          finishPositionInClass: 2,
          carsInClass: 22,
          strengthOfField: 2800,
          incidents: 12,
          isFinished: true,
          isDisqualified: false,
          drivers: [],
        },
      ]),
      { paired: true }
    )

    const combined = applyTrophyDisplayItemFilters(items, {
      mine: false,
      type: 'all',
      tier: 'all',
      carClass: 'GT3',
      search: '',
    })
    expect(combined.availableCarClasses).toEqual(['GT3'])
    expect(combined.filteredItems).toHaveLength(2)

    const byOriginal = applyTrophyDisplayItemFilters(items, {
      mine: false,
      type: 'all',
      tier: 'all',
      carClass: '',
      search: 'IMSA23',
    })
    expect(byOriginal.filteredItems).toHaveLength(1)
    expect(byOriginal.filteredItems[0].raceResultId).toBe('res-a')

    // Backward-compatible ?class=IMSA23 bookmark resolves to combined canonical alias 'GT3'
    const byOriginalBookmark = applyTrophyDisplayItemFilters(items, {
      mine: false,
      type: 'all',
      tier: 'all',
      carClass: 'IMSA23',
      search: '',
    })
    expect(byOriginalBookmark.resolvedCarClass).toBe('GT3')
    expect(byOriginalBookmark.dropdownCarClasses).toEqual(['GT3'])
    expect(byOriginalBookmark.filteredItems).toHaveLength(2)
  })
})
