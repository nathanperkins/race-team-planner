import { describe, expect, it } from 'vitest'
import {
  DENTISTRY_AWARD_EXPLANATION,
  DENTISTRY_THRESHOLDS,
  buildTrophyDisplayItems,
  computeIncidentsPerHour,
  computeTeamTrophyTotals,
  expandTrophyCards,
  formatDentistryBadge,
  formatDentistrySummary,
  formatDiscordTrophySummary,
  formatOrdinal,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyFinishStat,
  formatTrophyTierLabel,
  getDentistryAward,
  getIracingResultUrl,
  getIracingSeasonLabel,
  getPodiumTier,
  groupTrophyDisplayItemsBySeason,
  isMarqueeEnduranceEvent,
  sanitizeAvatarUrl,
  sanitizeEventId,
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

describe('getDentistryAward', () => {
  it('exports inclusive upper bound defaults (<=2, <=3, <=4) and canonical explanation copy', () => {
    expect(DENTISTRY_THRESHOLDS).toEqual({ GOLD: 2, SILVER: 3, BRONZE: 4 })
    expect(DENTISTRY_AWARD_EXPLANATION).toBe(
      'Dentistry Awards celebrate clean driving in finished, non-disqualified team races: Gold ≤ 2x/hr · Silver ≤ 3x/hr · Bronze ≤ 4x/hr (duration rounded up to the nearest 5 min).'
    )
  })

  it('enforces inclusive <= 2, <= 3, <= 4 boundary values and rounds duration up to nearest 5 minutes', () => {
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

    // Exact 2.00x/hr (12x in 6h) must be GOLD (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 12,
        raceDurationMins: 360,
      })
    ).toEqual({
      tier: 'GOLD',
      incidentsPerHour: 2,
      incidents: 12,
      durationHours: 6,
    })

    // 12x in 5h59m (359m) AND 5h56m (356m) both round UP (Math.ceil) to 360m (6h) -> 2.00x/hr -> GOLD
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 12,
        raceDurationMins: 359,
      })
    ).toEqual({
      tier: 'GOLD',
      incidentsPerHour: 2,
      incidents: 12,
      durationHours: 6,
    })

    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 12,
        raceDurationMins: 356,
      })
    ).toEqual({
      tier: 'GOLD',
      incidentsPerHour: 2,
      incidents: 12,
      durationHours: 6,
    })

    // 361m rounds UP to 365m (not 360m)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 12,
        raceDurationMins: 361,
      })?.durationHours
    ).toBeCloseTo(365 / 60, 5)

    // Just over 2.00x/hr -> SILVER
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 13,
        raceDurationMins: 360,
      })?.tier
    ).toBe('SILVER')

    // Exact 3.00x/hr must be SILVER (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 3.0,
        raceDurationMins: 60,
      })
    ).toEqual({
      tier: 'SILVER',
      incidentsPerHour: 3,
      incidents: 3,
      durationHours: 1,
    })

    // Just over 3.00x/hr -> BRONZE
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 3.01,
        raceDurationMins: 60,
      })?.tier
    ).toBe('BRONZE')

    // Exact 4.00x/hr must be BRONZE (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 4.0,
        raceDurationMins: 60,
      })
    ).toEqual({
      tier: 'BRONZE',
      incidentsPerHour: 4,
      incidents: 4,
      durationHours: 1,
    })

    // Over 4.00x/hr must return null (no Dentistry Award)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 4.01,
        raceDurationMins: 60,
      })
    ).toBeNull()
  })

  it('avoids IEEE 754 floating-point boundary bugs on non-integer hour durations', () => {
    // 7 incidents in 105 minutes is exact 4.0x/hr -> BRONZE (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 105,
      })?.tier
    ).toBe('BRONZE')

    // 8 incidents in 105 minutes is 4.57x/hr -> null
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 8,
        raceDurationMins: 105,
      })
    ).toBeNull()

    // 7 incidents in 210 minutes is exact 2.0x/hr -> GOLD (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 210,
      })?.tier
    ).toBe('GOLD')

    // 7 incidents in 140 minutes is exact 3.0x/hr -> SILVER (inclusive <=)
    expect(
      getDentistryAward({
        isFinished: true,
        isDisqualified: false,
        incidents: 7,
        raceDurationMins: 140,
      })?.tier
    ).toBe('SILVER')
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
        incidents: 25,
        raceDurationMins: 360, // 4.17x/hr (> 4.0x/hr Bronze threshold)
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

  it('resolves planner display names and Discord images for linked users, falls back to iRacing displayName, and sorts drivers alphabetically', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'drivers-test',
        incidents: 99,
        drivers: [
          { custId: 300, displayName: 'Marcus Bell', user: null },
          {
            custId: 100,
            displayName: 'N. Perkins',
            user: {
              id: 'u1',
              name: 'Nathan Perkins',
              image: 'https://cdn.discordapp.com/avatars/123/abc.png',
            },
          },
          {
            custId: 200,
            displayName: 'Devon iRacing',
            user: { id: 'u4', name: '   ', image: '   ' },
          },
          { custId: 400, displayName: '   ', user: null },
        ],
      }),
    ])

    expect(cards).toHaveLength(1)
    expect(cards[0].drivers).toEqual([
      { custId: 200, userId: 'u4', name: 'Devon iRacing', isRegisteredUser: true, image: null },
      { custId: 400, userId: null, name: 'Driver #400', isRegisteredUser: false, image: null },
      { custId: 300, userId: null, name: 'Marcus Bell', isRegisteredUser: false, image: null },
      {
        custId: 100,
        userId: 'u1',
        name: 'Nathan Perkins',
        isRegisteredUser: true,
        image: 'https://cdn.discordapp.com/avatars/123/abc.png',
      },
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
        makeResult({ id: 'by-flag', incidents: 50, viewerDrove: true, drivers: [] }),
        makeResult({
          id: 'by-user-id',
          incidents: 50,
          drivers: [
            { custId: 901, displayName: 'Driver', user: { id: 'viewer-1', name: 'Viewer' } },
          ],
        }),
        makeResult({
          id: 'by-cust-id',
          incidents: 50,
          drivers: [{ custId: 412890, displayName: 'Viewer Unlinked', user: null }],
        }),
        makeResult({
          id: 'other-driver',
          incidents: 50,
          drivers: [
            { custId: 999, displayName: 'Someone Else', user: { id: 'other-1', name: 'Other' } },
          ],
        }),
      ],
      { viewerUserId: 'viewer-1', viewerCustomerId: 412890 }
    )

    expect(cards.map((c) => [c.raceResultId, c.viewerDrove])).toEqual([
      ['by-cust-id', true],
      ['by-flag', true],
      ['by-user-id', true],
      ['other-driver', false],
    ])
  })
})

describe('isMarqueeEnduranceEvent', () => {
  it('detects 10h+ races by duration', () => {
    expect(isMarqueeEnduranceEvent({ raceDurationMins: 600, eventName: 'Club Enduro' })).toBe(true)
    expect(isMarqueeEnduranceEvent({ raceDurationMins: 1440, eventName: 'Club Enduro' })).toBe(true)
    expect(isMarqueeEnduranceEvent({ raceDurationMins: 599, eventName: 'Club Enduro' })).toBe(false)
  })

  it('detects iconic endurance specials by event or series name', () => {
    const specials = [
      'Daytona 24hr',
      '24 Hours of Daytona',
      'Sebring 12h',
      '12 Hours of Sebring',
      'Bathurst 12',
      'Spa 24h',
      'Le Mans 24',
      'Nürburgring 24h',
      'Nurburgring 24',
      'Petit Le Mans',
      'Watkins Glen 6h',
      'IMSA Endurance — 6 Hours of the Glen',
      'Suzuka 10h',
    ]

    for (const eventName of specials) {
      expect(isMarqueeEnduranceEvent({ raceDurationMins: 180, eventName })).toBe(true)
    }

    expect(
      isMarqueeEnduranceEvent({
        raceDurationMins: 180,
        eventName: 'Weekly Endurance',
        seriesName: 'Spa 24 Special Event',
      })
    ).toBe(true)

    expect(
      isMarqueeEnduranceEvent({
        raceDurationMins: 180,
        eventName: 'Spa 3hr Endurance',
        seriesName: 'GT Endurance Series',
      })
    ).toBe(false)
  })
})

describe('buildTrophyDisplayItems', () => {
  it('pairs PODIUM and DENTISTRY cards by raceResultId when paired is true and preserves 1:1 when false', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'dual-race',
        eventId: 'evt-dual',
        lapsComplete: 182,
        finishPositionInClass: 2, // SILVER podium
        incidents: 4, // 0.67x/hr -> GOLD dentistry
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'dentistry-only',
        subsessionId: 81490000,
        startTime: new Date('2026-10-10T12:00:00Z'),
        eventName: 'GT Endurance — Monza',
        finishPositionInClass: 6,
        incidents: 10, // 1.67x/hr -> GOLD dentistry
        raceDurationMins: 360,
      }),
    ])

    expect(cards).toHaveLength(3)

    const pairedItems = buildTrophyDisplayItems(cards, { paired: true })
    expect(pairedItems).toHaveLength(2)
    expect(pairedItems[0]).toMatchObject({
      itemId: 'dual-race',
      raceResultId: 'dual-race',
      eventId: 'evt-dual',
      finishPositionInClass: 2,
      lapsComplete: 182,
      isDual: true,
      primaryTier: 'SILVER', // podium tier takes precedence
      primaryKind: 'PODIUM',
      isMarquee: true,
    })
    expect(pairedItems[0].podium?.cardId).toBe('dual-race:podium')
    expect(pairedItems[0].dentistry?.cardId).toBe('dual-race:dentistry')

    expect(pairedItems[1]).toMatchObject({
      itemId: 'dentistry-only',
      finishPositionInClass: 6,
      isDual: false,
      primaryTier: 'GOLD',
      primaryKind: 'DENTISTRY',
      isMarquee: false,
    })
    expect(pairedItems[1].podium).toBeNull()
    expect(pairedItems[1].dentistry?.cardId).toBe('dentistry-only:dentistry')

    const unpairedItems = buildTrophyDisplayItems(cards, { paired: false })
    expect(unpairedItems).toHaveLength(3)
    expect(unpairedItems.map((i) => i.itemId)).toEqual([
      'dual-race:podium',
      'dual-race:dentistry',
      'dentistry-only:dentistry',
    ])
    expect(unpairedItems.map((i) => i.finishPositionInClass)).toEqual([2, 2, 6])
    expect(unpairedItems.every((i) => !i.isDual)).toBe(true)
  })

  it('normalizes invalid finishPositionInClass values to null and preserves finish across DENTISTRY-before-PODIUM merges', () => {
    const invalidCards = expandTrophyCards([
      makeResult({
        id: 'zero-pos',
        finishPositionInClass: 0,
        carsInClass: 0,
        incidents: 4,
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'neg-pos',
        subsessionId: 81490001,
        finishPositionInClass: -2,
        incidents: 4,
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'frac-pos',
        subsessionId: 81490002,
        finishPositionInClass: 0.5,
        incidents: 4,
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'nan-pos',
        subsessionId: 81490003,
        finishPositionInClass: Number.NaN,
        incidents: 4,
        raceDurationMins: 360,
      }),
    ])
    const invalidItems = buildTrophyDisplayItems(invalidCards, { paired: true })
    expect(invalidItems.map((i) => i.finishPositionInClass)).toEqual([null, null, null, null])

    // Reversed card order: DENTISTRY before PODIUM for same raceResultId
    const dualCards = expandTrophyCards([
      makeResult({
        id: 'rev-dual',
        finishPositionInClass: 3,
        carsInClass: 20,
        incidents: 4,
        raceDurationMins: 360,
      }),
    ])
    const [merged] = buildTrophyDisplayItems([...dualCards].reverse(), { paired: true })
    expect(merged.isDual).toBe(true)
    expect(merged.finishPositionInClass).toBe(3)
  })
})

describe('formatTrophyFinishStat', () => {
  it('formats valid finish positions, omits invalid/smaller field sizes (avoiding P7/1), and falls back to FIN', () => {
    expect(formatTrophyFinishStat(7, 22)).toBe('P7/22')
    expect(formatTrophyFinishStat(7, 22, ' / ')).toBe('P7 / 22')
    expect(formatTrophyFinishStat(1, 1)).toBe('P1/1')
    expect(formatTrophyFinishStat(7, 1)).toBe('P7')
    expect(formatTrophyFinishStat(7, 0)).toBe('P7')
    expect(formatTrophyFinishStat(7, null)).toBe('P7')
    expect(formatTrophyFinishStat(0, 22)).toBe('FIN')
    expect(formatTrophyFinishStat(-1, 22)).toBe('FIN')
    expect(formatTrophyFinishStat(0.5, 22)).toBe('FIN')
    expect(formatTrophyFinishStat(Number.NaN, 22)).toBe('FIN')
    expect(formatTrophyFinishStat(Number.POSITIVE_INFINITY, 22)).toBe('FIN')
    expect(formatTrophyFinishStat(null, 22)).toBe('FIN')
  })
})

describe('computeTeamTrophyTotals & groupTrophyDisplayItemsBySeason', () => {
  it('computes team-wide counts across tiers and groups items by season preserving order', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'r1',
        startTime: new Date('2026-11-22T18:00:00Z'), // 2026 S4
        finishPositionInClass: 1,
        incidents: 4, // Gold podium + Gold dentistry
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'r2',
        subsessionId: 80000002,
        startTime: new Date('2026-10-12T18:00:00Z'), // 2026 S4
        finishPositionInClass: 2,
        incidents: 14, // Silver podium + Silver dentistry
        raceDurationMins: 360,
      }),
      makeResult({
        id: 'r3',
        subsessionId: 79000003,
        startTime: new Date('2026-07-12T18:00:00Z'), // 2026 S3
        finishPositionInClass: 3,
        incidents: 21, // Bronze podium + Bronze dentistry
        raceDurationMins: 360,
      }),
    ])

    expect(computeTeamTrophyTotals(cards)).toEqual({
      totalTrophies: 6,
      podiumTotal: 3,
      podiumGold: 1,
      podiumSilver: 1,
      podiumBronze: 1,
      dentistryTotal: 3,
      dentistryGold: 1,
      dentistrySilver: 1,
      dentistryBronze: 1,
      uniqueRaces: 3,
    })

    const pairedItems = buildTrophyDisplayItems(cards, { paired: true })
    const groups = groupTrophyDisplayItemsBySeason(pairedItems)
    expect(groups.map((g) => [g.seasonLabel, g.items.length])).toEqual([
      ['2026 S4', 2],
      ['2026 S3', 1],
    ])
  })
})

describe('formatDiscordTrophySummary', () => {
  it('formats a clean community Discord summary with dual awards, telemetry, and drivers', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'discord-sample',
        lapsComplete: 190,
        teamName: 'SRG Blue',
        finishPositionInClass: 1,
        incidents: 4,
        raceDurationMins: 360,
      }),
    ])
    const [item] = buildTrophyDisplayItems(cards, { paired: true })
    const summary = formatDiscordTrophySummary(item, 'UTC')

    expect(summary).toContain('🥇 **IMSA Endurance — 6 Hours of the Glen** (2026 S4)')
    expect(summary).toContain('📍 Watkins Glen International — Boot · Nov 22, 2026')
    expect(summary).toContain('🏆 Podium: 1st of 18 in GT3')
    expect(summary).toContain('🦷 Dentistry: Gold Dentistry · 0.67x/hr (4x in 6h)')
    expect(summary).toContain('🏎️ Team: SRG Blue · SOF 2,180 · 6h · 190 laps')
    expect(summary).toContain('👥 Drivers: Maya Lin, Nathan Perkins')
    expect(summary).toContain(
      '🔗 https://members-ng.iracing.com/web/racing/results-stats/results?subsessionid=81492031'
    )
  })
})

describe('sanitizeAvatarUrl & sanitizeEventId', () => {
  it('allows only allowlisted Discord CDN and DiceBear HTTPS avatar URLs', () => {
    expect(sanitizeAvatarUrl('https://cdn.discordapp.com/avatars/123456/hash.png')).toBe(
      'https://cdn.discordapp.com/avatars/123456/hash.png'
    )
    expect(sanitizeAvatarUrl('https://cdn.discordapp.com/embed/avatars/3.png')).toBe(
      'https://cdn.discordapp.com/embed/avatars/3.png'
    )
    expect(sanitizeAvatarUrl('https://api.dicebear.com/9.x/avataaars/svg?seed=Nathan')).toBe(
      'https://api.dicebear.com/9.x/avataaars/svg?seed=Nathan'
    )
  })

  it('rejects relative paths, backslash bypasses, arbitrary hosts, ports, userinfo, and traversal', () => {
    const unsafe = [
      null,
      undefined,
      '',
      '   ',
      '/api/auth/signout',
      '/\\evil.com/avatar.png',
      '//cdn.discordapp.com/avatars/123/a.png',
      'http://cdn.discordapp.com/avatars/123/a.png',
      'https://evil.example.com/avatars/123/a.png',
      'https://cdn.discordapp.com/banners/123/a.png',
      'https://api.dicebear.com/8.x/avataaars/svg?seed=x',
      'https://user:pass@cdn.discordapp.com/avatars/123/a.png',
      'https://cdn.discordapp.com:443/avatars/123/a.png',
      'https://cdn.discordapp.com:8443/avatars/123/a.png',
      'https://cdn.discordapp.com/avatars/123/../secret.png',
      'https://cdn.discordapp.com/avatars/%2e%2e/secret.png',
      'https://cdn.discordapp.com/avatars/123/a.png\nX-Injected: 1',
      'https://cdn.discordapp.com/avatars/123/a\\b.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
    ]

    for (const candidate of unsafe) {
      expect(sanitizeAvatarUrl(candidate)).toBeNull()
    }
  })

  it('validates eventId strictly against alphanumeric, hyphen, and underscore bounds', () => {
    expect(sanitizeEventId('evt-glen_6h')).toBe('evt-glen_6h')
    expect(sanitizeEventId('  cm1234567890  ')).toBe('cm1234567890')
    expect(sanitizeEventId('../admin')).toBeNull()
    expect(sanitizeEventId('evt/foo')).toBeNull()
    expect(sanitizeEventId('evt?x=1')).toBeNull()
    expect(sanitizeEventId('a'.repeat(129))).toBeNull()
    expect(sanitizeEventId('')).toBeNull()
    expect(sanitizeEventId(null)).toBeNull()
  })
})

describe('computeIncidentsPerHour & Podium-only incident propagation', () => {
  it('computes incidents per hour using 5-minute ceiling duration rounding even above Dentistry thresholds', () => {
    expect(computeIncidentsPerHour(124, 1440)).toBeCloseTo(124 / 24, 5)
    // 359m rounds up to 360m (6h) -> 30 / 6 = 5.00x/hr
    expect(computeIncidentsPerHour(30, 359)).toBeCloseTo(5, 5)
    expect(computeIncidentsPerHour(0, 360)).toBe(0)
  })

  it('returns null when incidents or duration telemetry is missing or invalid', () => {
    expect(computeIncidentsPerHour(null, 360)).toBeNull()
    expect(computeIncidentsPerHour(undefined, 360)).toBeNull()
    expect(computeIncidentsPerHour(-1, 360)).toBeNull()
    expect(computeIncidentsPerHour(Number.NaN, 360)).toBeNull()
    expect(computeIncidentsPerHour(12, null)).toBeNull()
    expect(computeIncidentsPerHour(12, 0)).toBeNull()
    expect(computeIncidentsPerHour(12, -60)).toBeNull()
  })

  it('propagates incidents onto Podium-only TrophyDisplayItem for Clean Rate display', () => {
    const cards = expandTrophyCards([
      makeResult({
        id: 'n24-podium-only',
        eventName: 'Nürburgring 24 Hours',
        finishPositionInClass: 3,
        carsInClass: 22,
        raceDurationMins: 1440,
        incidents: 124,
      }),
    ])
    expect(cards).toHaveLength(1)
    expect(cards[0].kind).toBe('PODIUM')
    expect(cards[0].incidents).toBe(124)

    const items = buildTrophyDisplayItems(cards, { paired: true })
    expect(items[0].dentistry).toBeNull()
    expect(items[0].incidents).toBe(124)
    expect(computeIncidentsPerHour(items[0].incidents, items[0].raceDurationMins)).toBeCloseTo(
      5.1667,
      3
    )

    const unpaired = buildTrophyDisplayItems(cards, { paired: false })
    expect(unpaired[0].incidents).toBe(124)
  })

  it('backfills incidents across paired merges in either card order when one card omits incidents', () => {
    const dualCards = expandTrophyCards([
      makeResult({
        id: 'dual-incidents-merge',
        eventName: 'Daytona 24 Hours',
        finishPositionInClass: 1,
        carsInClass: 20,
        raceDurationMins: 1440,
        incidents: 24,
      }),
    ])
    const [podiumCard, dentistryCard] = dualCards
    expect(podiumCard.kind).toBe('PODIUM')
    expect(dentistryCard.kind).toBe('DENTISTRY')

    // PODIUM card missing incidents -> backfilled from DENTISTRY card
    const [podiumFirst] = buildTrophyDisplayItems(
      [{ ...podiumCard, incidents: null }, dentistryCard],
      { paired: true }
    )
    expect(podiumFirst.incidents).toBe(24)

    // DENTISTRY-before-PODIUM with invalid dentistry award incidents -> backfilled from PODIUM card
    if (dentistryCard.kind === 'DENTISTRY') {
      const [dentistryFirst] = buildTrophyDisplayItems(
        [
          {
            ...dentistryCard,
            incidents: null,
            award: { ...dentistryCard.award, incidents: -1 },
          },
          podiumCard,
        ],
        { paired: true }
      )
      expect(dentistryFirst.incidents).toBe(24)
    }
  })
})
