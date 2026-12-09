import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DENTISTRY_THRESHOLDS,
  DENTISTRY_THRESHOLDS,
  expandTrophyCards,
  formatDentistryBadge,
  formatDentistrySummary,
  formatOrdinal,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyTierLabel,
  getDentistryAward,
  getIracingResultUrl,
  getIracingSeasonLabel,
  getPodiumTier,
  validateDentistryThresholds,
  type TrophyRaceResultInput,
} from './trophy-utils'

function makeResult(overrides: Partial<TrophyRaceResultInput> = {}): TrophyRaceResultInput {
  return {
    id: 'res-1',
    subsessionId: 81492031,
    eventName: 'IMSA Endurance — 6 Hours of the Glen',
    seriesName: 'IMSA Endurance Series',
    trackName: 'Watkins Glen International',
    trackConfig: 'Boot',
    carClassName: 'GT3',
    teamName: 'SRG Blue',
    startTime: new Date('2026-11-22T18:00:00Z'),
    raceDurationMins: 360,
    finishPositionInClass: 1,
    carsInClass: 18,
    strengthOfField: 2180,
    incidents: 4, // 0.67x/hr -> Gold Dentistry (< 2x/hr)
    isFinished: true,
    isDisqualified: false,
    drivers: [
      { custId: 412890, displayName: 'Nathan P.', user: { id: 'u1', name: 'Nathan Perkins' } },
      { custId: 520194, displayName: 'Maya Lin', user: { id: 'u3', name: 'Maya Lin' } },
    ],
    ...overrides,
  }
}

describe('getPodiumTier', () => {
  it('maps class finish positions 1, 2, 3 to GOLD, SILVER, BRONZE when finished and not DQ', () => {
    expect(
      getPodiumTier({ isFinished: true, isDisqualified: false, finishPositionInClass: 1 })
    ).toBe('GOLD')
    expect(
      getPodiumTier({ isFinished: true, isDisqualified: false, finishPositionInClass: 2 })
    ).toBe('SILVER')
    expect(
      getPodiumTier({ isFinished: true, isDisqualified: false, finishPositionInClass: 3 })
    ).toBe('BRONZE')
  })

  it('returns null for finishes outside top 3 or invalid positions', () => {
    for (const pos of [4, 10, 0, -1, 1.5, Number.NaN]) {
      expect(
        getPodiumTier({ isFinished: true, isDisqualified: false, finishPositionInClass: pos })
      ).toBeNull()
    }
  })

  it('excludes DNF and disqualified results even for top-3 positions', () => {
    expect(
      getPodiumTier({ isFinished: false, isDisqualified: false, finishPositionInClass: 1 })
    ).toBeNull()
    expect(
      getPodiumTier({ isFinished: true, isDisqualified: true, finishPositionInClass: 1 })
    ).toBeNull()
    expect(
      getPodiumTier({ isFinished: false, isDisqualified: true, finishPositionInClass: 2 })
    ).toBeNull()
  })
})

describe('validateDentistryThresholds', () => {
  it('accepts strictly increasing positive finite thresholds up to 100', () => {
    expect(validateDentistryThresholds({ gold: 2, silver: 3, bronze: 4 })).toEqual({
      valid: true,
      thresholds: { gold: 2, silver: 3, bronze: 4 },
    })
    expect(validateDentistryThresholds({ gold: 0.5, silver: 1.75, bronze: 100 })).toEqual({
      valid: true,
      thresholds: { gold: 0.5, silver: 1.75, bronze: 100 },
    })
  })

  it('rejects non-finite, zero/negative, above-max, and non-increasing thresholds', () => {
    expect(validateDentistryThresholds(null).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: Number.NaN, silver: 3, bronze: 4 }).valid).toBe(
      false
    )
    expect(
      validateDentistryThresholds({ gold: 2, silver: Number.POSITIVE_INFINITY, bronze: 4 }).valid
    ).toBe(false)
    expect(validateDentistryThresholds({ gold: 0, silver: 3, bronze: 4 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: -1, silver: 3, bronze: 4 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: 2, silver: 3, bronze: 100.1 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: 3, silver: 3, bronze: 4 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: 4, silver: 3, bronze: 4 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: 2, silver: 4, bronze: 4 }).valid).toBe(false)
    expect(validateDentistryThresholds({ gold: 2, silver: 5, bronze: 4 }).valid).toBe(false)
  })
})

describe('getDentistryAward', () => {
  it('exports strict upper bound defaults (<2, <3, <4)', () => {
    expect(DENTISTRY_THRESHOLDS).toEqual({ GOLD: 2, SILVER: 3, BRONZE: 4 })
    expect(DEFAULT_DENTISTRY_THRESHOLDS).toEqual({ gold: 2, silver: 3, bronze: 4 })
  })

  it('enforces strict < 2, < 3, < 4 boundary values', () => {
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 0,
        raceDurationMins: 360,
      })
    ).toEqual({
      tier: 'GOLD',
      incidentsPerHour: 0,
      incidents: 0,
      durationHours: 6,
    })

    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 1.99,
        raceDurationMins: 60,
      })?.tier
    ).toBe('GOLD')

    // Exact 2.00x/hr must be SILVER, not GOLD
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 2.0,
        raceDurationMins: 60,
      })
    ).toEqual({
      tier: 'SILVER',
      incidentsPerHour: 2,
      incidents: 2,
      durationHours: 1,
    })

    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 2.99,
        raceDurationMins: 60,
      })?.tier
    ).toBe('SILVER')

    // Exact 3.00x/hr must be BRONZE, not SILVER
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 3.0,
        raceDurationMins: 60,
      })
    ).toEqual({
      tier: 'BRONZE',
      incidentsPerHour: 3,
      incidents: 3,
      durationHours: 1,
    })

    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 3.99,
        raceDurationMins: 60,
      })?.tier
    ).toBe('BRONZE')

    // Exact 4.00x/hr must return null (no Dentistry Award)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 4.0,
        raceDurationMins: 60,
      })
    ).toBeNull()
  })

  it('supports custom thresholds and safely falls back to defaults when invalid thresholds are provided', () => {
    const result = {
      isFinished: true,
      isDisqualified: false,
      incidents: 15,
      raceDurationMins: 360, // 2.50x/hr
    }

    // Default (2/3/4): 2.50x/hr is SILVER
    expect(getDentistryAward(result)?.tier).toBe('SILVER')

    // Custom (3/4/5): 2.50x/hr becomes GOLD
    expect(getDentistryAward(result, { gold: 3, silver: 4, bronze: 5 })?.tier).toBe('GOLD')

    // Stricter custom (1/2/2.5): exact 2.50x/hr -> null
    expect(getDentistryAward(result, { gold: 1, silver: 2, bronze: 2.5 })).toBeNull()

    // Invalid custom thresholds fall back to defaults (2/3/4 -> SILVER)
    expect(getDentistryAward(result, { gold: 5, silver: 3, bronze: 1 })?.tier).toBe('SILVER')
  })

  it('avoids IEEE 754 floating-point boundary bugs on non-integer hour durations', () => {
    // 7 incidents in 105 minutes is exact 4.0x/hr -> null
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 105,
      })
    ).toBeNull()

    // 7 incidents in 210 minutes is exact 2.0x/hr -> SILVER (not GOLD)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 210,
      })?.tier
    ).toBe('SILVER')

    // 7 incidents in 140 minutes is exact 3.0x/hr -> BRONZE (not SILVER)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 140,
      })?.tier
    ).toBe('BRONZE')

    // 7 incidents in 84 minutes is exact 5.0x/hr -> null under custom (1/3/5) too
    expect(
      getDentistryAward(
        {
          isFinished: true,
          isDisqualified: false,
          incidents: 7,
          raceDurationMins: 84,
        },
        { gold: 1, silver: 3, bronze: 5 }
      )
    ).toBeNull()
  })

  it('computes endurance race rates accurately (6h, 12h, 24h)', () => {
    const sixHour = getDentistryAward({
      isFinished: true,
      isDisqualified: false,
      incidents: 5,
      raceDurationMins: 360,
    })
    expect(sixHour?.tier).toBe('GOLD')
    expect(sixHour?.durationHours).toBe(6)
    expect(sixHour?.incidentsPerHour).toBeCloseTo(5 / 6, 10)

    const twentyFourHour = getDentistryAward({
      isFinished: true,
      isDisqualified: false,
      incidents: 88, // 3.67x/hr -> BRONZE (< 4)
      raceDurationMins: 1440,
    })
    expect(twentyFourHour?.tier).toBe('BRONZE')
    expect(twentyFourHour?.durationHours).toBe(24)
    expect(twentyFourHour?.incidentsPerHour).toBeCloseTo(88 / 24, 10)
  })

  it('excludes DNF and disqualified results regardless of low incidents', () => {
    expect(
      getDentistryAward({
        isFinished: false,
        isDisqualified: false,
        incidents: 0,
        raceDurationMins: 600,
      })
    ).toBeNull()

    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: true,
        incidents: 0,
        raceDurationMins: 600,
      })
    ).toBeNull()
  })

  it('returns null when raceDurationMins is null, undefined, 0, negative, or non-finite', () => {
    for (const raceDurationMins of [
      null,
      undefined,
      0,
      -60,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(
        getDentistryAward({
          isFinished: true,
          isDisqualified: false,
          incidents: 0,
          raceDurationMins,
        })
      ).toBeNull()
    }
  })

  it('returns null when incidents is negative or non-finite', () => {
    for (const incidents of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        getDentistryAward({
          isFinished: true,
          isDisqualified: false,
          incidents,
          raceDurationMins: 360,
        })
      ).toBeNull()
    }
  })
})

describe('formatting helpers', () => {
  it('formats ordinals including teens and multi-digit suffixes', () => {
    expect(formatOrdinal(1)).toBe('1st')
    expect(formatOrdinal(2)).toBe('2nd')
    expect(formatOrdinal(3)).toBe('3rd')
    expect(formatOrdinal(4)).toBe('4th')
    expect(formatOrdinal(11)).toBe('11th')
    expect(formatOrdinal(12)).toBe('12th')
    expect(formatOrdinal(13)).toBe('13th')
    expect(formatOrdinal(21)).toBe('21st')
    expect(formatOrdinal(22)).toBe('22nd')
    expect(formatOrdinal(23)).toBe('23rd')
  })

  it('formats race durations cleanly', () => {
    expect(formatTrophyDuration(360)).toBe('6h')
    expect(formatTrophyDuration(1440)).toBe('24h')
    expect(formatTrophyDuration(90)).toBe('1h 30m')
    expect(formatTrophyDuration(45)).toBe('45m')
    expect(formatTrophyDuration(0)).toBe('')
    expect(formatTrophyDuration(-10)).toBe('')
  })

  it('formats podium and dentistry badges and labels', () => {
    expect(formatTrophyTierLabel('GOLD')).toBe('Gold')
    expect(formatTrophyTierLabel('SILVER')).toBe('Silver')
    expect(formatTrophyTierLabel('BRONZE')).toBe('Bronze')

    expect(formatPodiumBadge(1, 18, 'GT3')).toBe('1st of 18 in GT3')
    expect(formatPodiumBadge(1, 1, 'GTP')).toBe('1st of 1 in GTP')
    expect(formatPodiumBadge(2, 0, 'LMP2')).toBe('2nd in LMP2')

    expect(formatPodiumAccessibleLabel(1, 1, 'GTP')).toBe('1st out of 1 car in GTP')
    expect(formatPodiumAccessibleLabel(2, 14, 'LMP2')).toBe('2nd out of 14 cars in LMP2')

    const award = getDentistryAward({
      isFinished: true,
      isDisqualified: false,
      incidents: 4,
      raceDurationMins: 360,
    })!
    expect(formatDentistryBadge(award)).toBe('Gold Dentistry · 0.67x/hr')
    expect(formatDentistrySummary(4, 360)).toBe('4x in 6h')
  })

  it('formats iRacing seasons using season-utils and falls back cleanly for pre-anchor dates', () => {
    expect(getIracingSeasonLabel(new Date('2026-11-22T18:00:00Z'))).toBe('2026 S4')
    expect(getIracingSeasonLabel(new Date('2025-01-18T12:00:00Z'))).toBe('2025 S1')
    // Pre-anchor historical date (before 2024-12-17) falls back to UTC year instead of throwing
    expect(getIracingSeasonLabel(new Date('2024-06-15T12:00:00Z'))).toBe('2024')
    expect(getIracingSeasonLabel('invalid-date')).toBe('')
  })

  it('builds official iRacing result URLs', () => {
    expect(getIracingResultUrl(81492031)).toBe(
      'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031'
    )
  })
})

describe('expandTrophyCards', () => {
  it('emits separate Podium and Dentistry cards for a race earning both, with Podium first', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'double-award',
        finishPositionInClass: 1,
        carsInClass: 18,
        incidents: 4,
        raceDurationMins: 360,
      }),
    ])

    expect(cards).toHaveLength(2)
    expect(cards[0]).toMatchObject({
      cardId: 'double-award:podium',
      kind: 'PODIUM',
      tier: 'GOLD',
      finishPositionInClass: 1,
      carsInClass: 18,
      seasonLabel: '2026 S4',
      iracingResultUrl:
        'https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031',
    })
    expect(cards[1]).toMatchObject({
      cardId: 'double-award:dentistry',
      kind: 'DENTISTRY',
      tier: 'GOLD',
      raceDurationMins: 360,
      award: {
        tier: 'GOLD',
        incidents: 4,
        durationHours: 6,
      },
    })
  })

  it('omits Dentistry cards when includeDentistry is false', () => {
    const cards = expandTrophyCards(
      [
        makeResult({
          id: 'podium-and-clean',
          finishPositionInClass: 1,
          incidents: 3, // 0.5x/hr
          raceDurationMins: 360,
        }),
        makeResult({
          id: 'dentistry-only',
          finishPositionInClass: 7,
          incidents: 3, // 0.5x/hr
          raceDurationMins: 360,
        }),
      ],
      { includeDentistry: false }
    )

    expect(cards).toHaveLength(1)
    expect(cards[0].cardId).toBe('podium-and-clean:podium')
    expect(cards[0].kind).toBe('PODIUM')
  })

  it('applies custom dentistryThresholds when expanding trophy cards', () => {
    const input = [
      makeResult({
        id: 'borderline-race',
        finishPositionInClass: 6,
        incidents: 15, // 2.50x/hr
        raceDurationMins: 360,
      }),
    ]

    const defaultCards = expandTrophyCards(input)
    expect(defaultCards).toHaveLength(1)
    expect(defaultCards[0].tier).toBe('SILVER')

    const generousCards = expandTrophyCards(input, {
      includeDentistry: true,
      dentistryThresholds: { gold: 3, silver: 4, bronze: 5 },
    })
    expect(generousCards).toHaveLength(1)
    expect(generousCards[0].tier).toBe('GOLD')

    const strictCards = expandTrophyCards(input, {
      includeDentistry: true,
      dentistryThresholds: { gold: 1, silver: 2, bronze: 2.5 },
    })
    expect(strictCards).toHaveLength(0)
  })

  it('awards a 1-car class podium with no minimum class size and preserves carsInClass = 1', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'solo-class',
        finishPositionInClass: 1,
        carsInClass: 1,
        incidents: 50,
        raceDurationMins: 360, // 8.33x/hr -> no dentistry
      }),
    ])

    expect(cards).toHaveLength(1)
    expect(cards[0].kind).toBe('PODIUM')
    if (cards[0].kind === 'PODIUM') {
      expect(cards[0].tier).toBe('GOLD')
      expect(cards[0].carsInClass).toBe(1)
      expect(
        formatPodiumBadge(
          cards[0].finishPositionInClass,
          cards[0].carsInClass,
          cards[0].carClassName
        )
      ).toBe('1st of 1 in GT3')
    }
  })

  it('orders cards chronologically newest-first with deterministic tie-breaking', () => {
    const input: TrophyRaceResultInput[] = [
      makeResult({
        id: 'older',
        subsessionId: 70000001,
        startTime: new Date('2026-02-07T12:00:00Z'),
        finishPositionInClass: 3,
        incidents: 90, // 7.5x/hr in 12h -> podium only
        raceDurationMins: 720,
      }),
      makeResult({
        id: 'same-time-b',
        subsessionId: 81492031,
        startTime: new Date('2026-11-22T18:00:00Z'),
        finishPositionInClass: 6,
        incidents: 19, // 3.17x/hr -> bronze dentistry only (< 4)
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'same-time-a',
        subsessionId: 81492104, // higher subsessionId at same startTime comes first
        startTime: new Date('2026-11-22T18:00:00Z'),
        finishPositionInClass: 1,
        incidents: 4, // 0.67x/hr -> gold podium + gold dentistry
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'same-subsession-z',
        subsessionId: 80000000,
        startTime: new Date('2026-07-19T12:00:00Z'),
        finishPositionInClass: 2,
        incidents: 200,
        raceDurationMins: 1440,
      }),
      makeResult({
        id: 'same-subsession-a',
        subsessionId: 80000000,
        startTime: new Date('2026-07-19T12:00:00Z'),
        finishPositionInClass: 1,
        incidents: 200,
        raceDurationMins: 1440,
      }),
    ]

    const originalOrder = input.map((r) => r.id)
    const cards = expandTrophyCards(input)

    // Does not mutate caller array
    expect(input.map((r) => r.id)).toEqual(originalOrder)

    expect(cards.map((c) => c.cardId)).toEqual([
      'same-time-a:podium',
      'same-time-a:dentistry',
      'same-time-b:dentistry',
      'same-subsession-a:podium',
      'same-subsession-z:podium',
      'older:podium',
    ])
  })

  it('skips DNF, DQ, and non-qualifying finishes', () => {
    const cards = expandTrophyCards([
      makeResult({ id: 'dnf', isFinished: false, finishPositionInClass: 1, incidents: 0 }),
      makeResult({ id: 'dq', isDisqualified: true, finishPositionInClass: 1, incidents: 0 }),
      makeResult({
        id: 'non-qualifying',
        finishPositionInClass: 7,
        incidents: 24,
        raceDurationMins: 360, // exact 4.0x/hr
      }),
      makeResult({
        id: 'no-duration-non-podium',
        finishPositionInClass: 5,
        incidents: 0,
        raceDurationMins: null,
      }),
    ])

    expect(cards).toEqual([])
  })

  it('resolves planner display names for linked users, falls back to iRacing displayName, and sorts drivers alphabetically', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'drivers-test',
        incidents: 99,
        drivers: [
          { custId: 300, displayName: 'Marcus Bell', user: null },
          { custId: 100, displayName: 'N. Perkins', user: { id: 'u1', name: 'Nathan Perkins' } },
          { custId: 200, displayName: 'Devon iRacing', user: { id: 'u4', name: '   ' } },
          { custId: 400, displayName: '   ', user: null },
        ],
      }),
    ])

    expect(cards).toHaveLength(1)
    expect(cards[0].drivers).toEqual([
      { custId: 200, name: 'Devon iRacing', isRegisteredUser: false },
      { custId: 400, name: 'Driver #400', isRegisteredUser: false },
      { custId: 300, name: 'Marcus Bell', isRegisteredUser: false },
      { custId: 100, name: 'Nathan Perkins', isRegisteredUser: true },
    ])
  })

  it('emits only a Podium card when a podium race has null or 0 raceDurationMins', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'podium-no-duration',
        finishPositionInClass: 2,
        carsInClass: 10,
        incidents: 0,
        raceDurationMins: null,
      }),
    ])

    expect(cards).toHaveLength(1)
    expect(cards[0].kind).toBe('PODIUM')
    expect(cards[0].tier).toBe('SILVER')
  })

  it('sets viewerDrove from precomputed flag, viewerUserId, or viewerCustomerId', () => {
    const cards = expandTrophyCards(
      [
        makeResult({ id: 'by-flag', viewerDrove: true, drivers: [] }),
        makeResult({
          id: 'by-user-id',
          drivers: [
            { custId: 901, displayName: 'Driver', user: { id: 'viewer-1', name: 'Viewer' } },
          ],
        }),
        makeResult({
          id: 'by-cust-id',
          drivers: [{ custId: 412890, displayName: 'Viewer Unlinked', user: null }],
        }),
        makeResult({
          id: 'other-driver',
          drivers: [
            { custId: 999, displayName: 'Someone Else', user: { id: 'other-1', name: 'Other' } },
          ],
        }),
      ],
      { includeDentistry: false, viewerUserId: 'viewer-1', viewerCustomerId: 412890 }
    )

    expect(cards.map((c) => [c.raceResultId, c.viewerDrove])).toEqual([
      ['by-cust-id', true],
      ['by-flag', true],
      ['by-user-id', true],
      ['other-driver', false],
    ])
  })
})
