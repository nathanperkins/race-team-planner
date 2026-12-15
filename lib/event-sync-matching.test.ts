import { describe, expect, it } from 'vitest'
import {
  findSeasonReplacementMatches,
  parseSeriesIdFromExternalId,
  type ExistingDisappearedEventCandidate,
  type SyncEventIdentityCandidate,
} from './event-sync-matching'

const T1 = Date.parse('2026-12-18T22:00:00.000Z')
const T2 = Date.parse('2026-12-19T07:00:00.000Z')
const T3 = Date.parse('2026-12-19T12:00:00.000Z')
const T4 = Date.parse('2026-12-19T16:00:00.000Z')
const T5 = Date.parse('2026-12-20T00:00:00.000Z')

function makeIncoming(
  overrides: Partial<SyncEventIdentityCandidate> = {}
): SyncEventIdentityCandidate {
  return {
    externalId: 'ir_573_6820_w0',
    seriesId: 573,
    seasonId: 6820,
    raceWeekNum: 1,
    track: 'Virginia International Raceway',
    trackConfig: 'Grand Course',
    iracingTrackId: 400,
    carClassExternalIds: [101, 102, 103, 104],
    raceStartTimesMs: [T1, T2, T3, T4, T5],
    ...overrides,
  }
}

function makeExisting(
  overrides: Partial<ExistingDisappearedEventCandidate> = {}
): ExistingDisappearedEventCandidate {
  return {
    id: 'evt_old_6819',
    externalId: 'ir_573_6819_w0',
    seriesId: 573,
    seasonId: 6819,
    raceWeekNum: 1,
    track: 'Virginia International Raceway',
    trackConfig: 'Grand Course',
    iracingTrackId: 400,
    carClassExternalIds: [101, 102, 103, 104],
    raceStartTimesMs: [T1, T2, T3, T4, T5],
    ...overrides,
  }
}

describe('parseSeriesIdFromExternalId', () => {
  it('extracts valid positive 32-bit seriesId from synced iRacing externalIds', () => {
    expect(parseSeriesIdFromExternalId('ir_573_6819_w0')).toBe(573)
    expect(parseSeriesIdFromExternalId('  ir_444_5123_w12  ')).toBe(444)
    expect(parseSeriesIdFromExternalId('ir_2147483647_1_w0')).toBe(2_147_483_647)
  })

  it('returns null for manual, race, invalid, zero, or overflowing externalIds', () => {
    expect(parseSeriesIdFromExternalId(null)).toBeNull()
    expect(parseSeriesIdFromExternalId(undefined)).toBeNull()
    expect(parseSeriesIdFromExternalId('ir_573_6819_w0_s0')).toBeNull()
    expect(parseSeriesIdFromExternalId('ir_0_6819_w0')).toBeNull()
    expect(parseSeriesIdFromExternalId('ir_2147483648_6819_w0')).toBeNull()
    expect(parseSeriesIdFromExternalId('custom-event')).toBeNull()
  })
})

describe('findSeasonReplacementMatches', () => {
  it('matches an exact seasonId replacement (ir_573_6819_w0 -> ir_573_6820_w0) at Tier 1 exact-timeslots even if car classes changed', () => {
    const incoming = makeIncoming({
      carClassExternalIds: [101, 102, 105], // altered car class in replacement season
    })
    const existing = makeExisting()

    const result = findSeasonReplacementMatches([incoming], [existing])

    expect(result.ambiguousIncomingExternalIds).toEqual([])
    expect(result.matchesByIncomingExternalId.get('ir_573_6820_w0')).toEqual({
      existingId: 'evt_old_6819',
      previousExternalId: 'ir_573_6819_w0',
      newExternalId: 'ir_573_6820_w0',
      matchTier: 'exact-timeslots',
    })
  })

  it('matches Tier 2 majority-timeslots when a slot is added or dropped with identical car classes', () => {
    const incomingAdded = makeIncoming({
      raceStartTimesMs: [T1, T2, T3, T4, T5, T5 + 3600_000],
    })
    const existing = makeExisting()

    const addedResult = findSeasonReplacementMatches([incomingAdded], [existing])
    expect(addedResult.ambiguousIncomingExternalIds).toEqual([])
    expect(addedResult.matchesByIncomingExternalId.get('ir_573_6820_w0')?.matchTier).toBe(
      'majority-timeslots'
    )

    const incomingDropped = makeIncoming({
      raceStartTimesMs: [T1, T2, T3],
    })
    const droppedResult = findSeasonReplacementMatches([incomingDropped], [existing])
    expect(droppedResult.matchesByIncomingExternalId.get('ir_573_6820_w0')?.matchTier).toBe(
      'majority-timeslots'
    )
  })

  it('rejects Tier 2 when car classes differ or overlap is below 50%', () => {
    const differentClasses = makeIncoming({
      raceStartTimesMs: [T1, T2, T3, T4],
      carClassExternalIds: [101, 999],
    })
    const existing = makeExisting()

    expect(
      findSeasonReplacementMatches([differentClasses], [existing]).matchesByIncomingExternalId.size
    ).toBe(0)

    // 1 of 4 slots overlapping = 25% (< 50%)
    const lowOverlap = makeIncoming({
      raceStartTimesMs: [T1, T1 + 86_400_000, T1 + 2 * 86_400_000, T1 + 3 * 86_400_000],
    })
    const existingFour = makeExisting({
      raceStartTimesMs: [T1, T2, T3, T4],
    })

    expect(
      findSeasonReplacementMatches([lowOverlap], [existingFour]).matchesByIncomingExternalId.size
    ).toBe(0)
  })

  it('does not match when seriesId, raceWeekNum, iracingTrackId, or normalized track/config differ', () => {
    const existing = makeExisting()

    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ seriesId: 999, externalId: 'ir_999_6820_w0' })],
        [existing]
      ).matchesByIncomingExternalId.size
    ).toBe(0)

    expect(
      findSeasonReplacementMatches([makeIncoming({ raceWeekNum: 2 })], [existing])
        .matchesByIncomingExternalId.size
    ).toBe(0)

    expect(
      findSeasonReplacementMatches([makeIncoming({ iracingTrackId: 401 })], [existing])
        .matchesByIncomingExternalId.size
    ).toBe(0)

    // Falls back to normalized track + trackConfig when iracingTrackId is null on older row
    const legacyExisting = makeExisting({
      iracingTrackId: null,
      track: '  Virginia   International Raceway ',
      trackConfig: 'Grand   Course',
    })
    expect(
      findSeasonReplacementMatches([makeIncoming()], [legacyExisting]).matchesByIncomingExternalId
        .size
    ).toBe(1)

    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ trackConfig: 'North Course' })],
        [legacyExisting]
      ).matchesByIncomingExternalId.size
    ).toBe(0)
  })

  it('resolves seriesId from externalId and treats null raceWeekNum as week 1', () => {
    const legacyExisting = makeExisting({
      seriesId: null,
      raceWeekNum: null,
      iracingTrackId: null,
    })
    const incoming = makeIncoming({
      seriesId: 573,
      raceWeekNum: null,
    })

    const result = findSeasonReplacementMatches([incoming], [legacyExisting])
    expect(result.matchesByIncomingExternalId.get('ir_573_6820_w0')?.existingId).toBe(
      'evt_old_6819'
    )
  })

  it('fails closed on 1-to-many and many-to-1 ambiguous collisions', () => {
    const existingA = makeExisting({ id: 'evt_a', externalId: 'ir_573_6818_w0' })
    const existingB = makeExisting({ id: 'evt_b', externalId: 'ir_573_6819_w0' })
    const incomingOne = makeIncoming({ externalId: 'ir_573_6820_w0' })

    const oneToMany = findSeasonReplacementMatches([incomingOne], [existingA, existingB])
    expect(oneToMany.matchesByIncomingExternalId.size).toBe(0)
    expect(oneToMany.ambiguousIncomingExternalIds).toEqual(['ir_573_6820_w0'])

    const incomingTwo = makeIncoming({ externalId: 'ir_573_6821_w0' })
    const manyToOne = findSeasonReplacementMatches([incomingOne, incomingTwo], [existingA])
    expect(manyToOne.matchesByIncomingExternalId.size).toBe(0)
    expect(manyToOne.ambiguousIncomingExternalIds).toEqual(['ir_573_6820_w0', 'ir_573_6821_w0'])
  })

  it('lets a unique exact-timeslots match beat a majority-timeslots contender in Pass 2 collision resolution', () => {
    const existing = makeExisting({ raceStartTimesMs: [T1, T2, T3, T4] })
    const exactIncoming = makeIncoming({
      externalId: 'ir_573_6820_w0',
      raceStartTimesMs: [T1, T2, T3, T4],
    })
    const majorityIncoming = makeIncoming({
      externalId: 'ir_573_6821_w0',
      raceStartTimesMs: [T1, T2, T3, T4, T5],
    })

    const result = findSeasonReplacementMatches([exactIncoming, majorityIncoming], [existing])

    expect(result.matchesByIncomingExternalId.get('ir_573_6820_w0')).toEqual({
      existingId: 'evt_old_6819',
      previousExternalId: 'ir_573_6819_w0',
      newExternalId: 'ir_573_6820_w0',
      matchTier: 'exact-timeslots',
    })
    expect(result.ambiguousIncomingExternalIds).toEqual(['ir_573_6821_w0'])
  })

  it('returns empty matches when timeslots are empty or non-finite', () => {
    const emptyIncoming = makeIncoming({ raceStartTimesMs: [Number.NaN] })
    const emptyExisting = makeExisting({ raceStartTimesMs: [] })

    expect(
      findSeasonReplacementMatches([emptyIncoming], [makeExisting()]).matchesByIncomingExternalId
        .size
    ).toBe(0)
    expect(
      findSeasonReplacementMatches([makeIncoming()], [emptyExisting]).matchesByIncomingExternalId
        .size
    ).toBe(0)
  })

  it('prefers Tier 1 exact-timeslots over Tier 2 majority-timeslots in Pass 1 (1 incoming vs 2 existing)', () => {
    const incoming = makeIncoming({
      externalId: 'ir_573_6820_w0',
      raceStartTimesMs: [T1, T2],
    })
    const existingMajority = makeExisting({
      id: 'evt_majority',
      externalId: 'ir_573_6818_w0',
      seasonId: 6818,
      raceStartTimesMs: [T1, T2, T3],
    })
    const existingExact = makeExisting({
      id: 'evt_exact',
      externalId: 'ir_573_6819_w0',
      seasonId: 6819,
      raceStartTimesMs: [T1, T2],
    })

    const result = findSeasonReplacementMatches([incoming], [existingMajority, existingExact])

    expect(result.ambiguousIncomingExternalIds).toEqual([])
    expect(result.matchesByIncomingExternalId.get('ir_573_6820_w0')).toEqual({
      existingId: 'evt_exact',
      previousExternalId: 'ir_573_6819_w0',
      newExternalId: 'ir_573_6820_w0',
      matchTier: 'exact-timeslots',
    })
  })

  it('fails closed when two Tier 2 majority candidates compete for one existing event or two exacts compete alongside a majority', () => {
    const existing = makeExisting({ raceStartTimesMs: [T1, T2, T3] })
    const majA = makeIncoming({ externalId: 'ir_573_6820_w0', raceStartTimesMs: [T1, T2] })
    const majB = makeIncoming({ externalId: 'ir_573_6821_w0', raceStartTimesMs: [T2, T3] })

    const twoMajority = findSeasonReplacementMatches([majB, majA], [existing])
    expect(twoMajority.matchesByIncomingExternalId.size).toBe(0)
    expect(twoMajority.ambiguousIncomingExternalIds).toEqual(['ir_573_6820_w0', 'ir_573_6821_w0'])

    const exactA = makeIncoming({ externalId: 'ir_573_6822_w0', raceStartTimesMs: [T1, T2, T3] })
    const exactB = makeIncoming({ externalId: 'ir_573_6823_w0', raceStartTimesMs: [T1, T2, T3] })
    const mixedExactsAndMaj = findSeasonReplacementMatches([exactA, exactB, majA], [existing])
    expect(mixedExactsAndMaj.matchesByIncomingExternalId.size).toBe(0)
    expect(mixedExactsAndMaj.ambiguousIncomingExternalIds).toEqual([
      'ir_573_6820_w0',
      'ir_573_6822_w0',
      'ir_573_6823_w0',
    ])
  })

  it('enforces >= 50% timeslot overlap boundary and non-empty car class equality for Tier 2', () => {
    const existingFourSlots = makeExisting({
      raceStartTimesMs: [T1, T2, T3, T3 + 3600_000],
      carClassExternalIds: [101, 102],
    })
    const halfMatchReorderedClasses = makeIncoming({
      raceStartTimesMs: [T1, T2],
      carClassExternalIds: [102, 101, 101],
    })
    const resultHalf = findSeasonReplacementMatches(
      [halfMatchReorderedClasses],
      [existingFourSlots]
    )
    expect(resultHalf.matchesByIncomingExternalId.get('ir_573_6820_w0')?.matchTier).toBe(
      'majority-timeslots'
    )

    const belowHalfMatch = makeIncoming({
      raceStartTimesMs: [T1, T2],
      carClassExternalIds: [101, 102],
    })
    const existingFiveSlots = makeExisting({
      raceStartTimesMs: [T1, T2, T3, T3 + 3600_000, T3 + 7200_000],
      carClassExternalIds: [101, 102],
    })
    expect(
      findSeasonReplacementMatches([belowHalfMatch], [existingFiveSlots])
        .matchesByIncomingExternalId.size
    ).toBe(0)

    const emptyClassesIncoming = makeIncoming({
      raceStartTimesMs: [T1],
      carClassExternalIds: [],
    })
    const emptyClassesExisting = makeExisting({
      raceStartTimesMs: [T1, T2],
      carClassExternalIds: [],
    })
    expect(
      findSeasonReplacementMatches([emptyClassesIncoming], [emptyClassesExisting])
        .matchesByIncomingExternalId.size
    ).toBe(0)
  })

  it('validates track matching fallbacks, raceWeekNum asymmetry, and identity guards', () => {
    // Same iracingTrackId overrides minor track label variations
    const labelVariantIncoming = makeIncoming({
      track: 'VIR (Updated Name)',
      trackConfig: null,
      iracingTrackId: 400,
    })
    expect(
      findSeasonReplacementMatches([labelVariantIncoming], [makeExisting({ iracingTrackId: 400 })])
        .matchesByIncomingExternalId.size
    ).toBe(1)

    // Blank track names must not match when iracingTrackId is missing/invalid
    const blankIncoming = makeIncoming({ track: '   ', iracingTrackId: 0 })
    const blankExisting = makeExisting({ track: '', iracingTrackId: 2_147_483_648 })
    expect(
      findSeasonReplacementMatches([blankIncoming], [blankExisting]).matchesByIncomingExternalId
        .size
    ).toBe(0)

    // Null trackConfig matches empty/whitespace trackConfig when iracingTrackId absent
    const wsConfigIncoming = makeIncoming({ iracingTrackId: null, trackConfig: '  ' })
    const nullConfigExisting = makeExisting({ iracingTrackId: null, trackConfig: null })
    expect(
      findSeasonReplacementMatches([wsConfigIncoming], [nullConfigExisting])
        .matchesByIncomingExternalId.size
    ).toBe(1)

    // Identical externalId never reconciles with itself
    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ externalId: 'ir_573_6819_w0' })],
        [makeExisting({ externalId: 'ir_573_6819_w0' })]
      ).matchesByIncomingExternalId.size
    ).toBe(0)

    // Asymmetric null vs 1 week matches (legacy wnull upgrade), while 0 vs null rejects
    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ raceWeekNum: 1 })],
        [makeExisting({ raceWeekNum: null })]
      ).matchesByIncomingExternalId.size
    ).toBe(1)
    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ raceWeekNum: 0 })],
        [makeExisting({ raceWeekNum: null })]
      ).matchesByIncomingExternalId.size
    ).toBe(0)

    // Duplicate timestamps collapse cleanly so exact-timeslots still matches
    expect(
      findSeasonReplacementMatches(
        [makeIncoming({ raceStartTimesMs: [T1, T1, T2] })],
        [makeExisting({ raceStartTimesMs: [T1, T2] })]
      ).matchesByIncomingExternalId.get('ir_573_6820_w0')?.matchTier
    ).toBe('exact-timeslots')
  })
})
