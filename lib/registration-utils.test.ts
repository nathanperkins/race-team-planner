import { describe, it, expect } from 'vitest'
import {
  doTimeRangesOverlap,
  findOverlappingRegistrations,
  formatOverlapTimeRange,
  type RegisteredRaceWindow,
} from './registration-utils'

describe('doTimeRangesOverlap', () => {
  it('detects partial overlaps in both directions', () => {
    expect(
      doTimeRangesOverlap(
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z',
        '2026-06-01T12:00:00Z',
        '2026-06-01T16:00:00Z'
      )
    ).toBe(true)

    expect(
      doTimeRangesOverlap(
        '2026-06-01T12:00:00Z',
        '2026-06-01T16:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(true)
  })

  it('detects full containment in both directions and identical windows', () => {
    // A fully contains B
    expect(
      doTimeRangesOverlap(
        '2026-06-01T08:00:00Z',
        '2026-06-01T20:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(true)

    // B fully contains A
    expect(
      doTimeRangesOverlap(
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z',
        '2026-06-01T08:00:00Z',
        '2026-06-01T20:00:00Z'
      )
    ).toBe(true)

    // Exact same start and end
    expect(
      doTimeRangesOverlap(
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(true)
  })

  it('treats exact boundary touches (endA === startB or endB === startA) as NOT overlapping', () => {
    expect(
      doTimeRangesOverlap(
        '2026-06-01T10:00:00Z',
        '2026-06-01T12:00:00Z',
        '2026-06-01T12:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(false)

    expect(
      doTimeRangesOverlap(
        '2026-06-01T12:00:00Z',
        '2026-06-01T14:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T12:00:00Z'
      )
    ).toBe(false)
  })

  it('returns false for completely disjoint intervals', () => {
    expect(
      doTimeRangesOverlap(
        '2026-06-01T08:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T12:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(false)
  })

  it('handles timezone offsets consistently via UTC epoch comparison', () => {
    // 14:00-04:00 is 18:00Z; 18:00-04:00 is 22:00Z -> overlaps 17:00Z–19:00Z
    expect(
      doTimeRangesOverlap(
        '2026-06-01T14:00:00-04:00',
        '2026-06-01T18:00:00-04:00',
        '2026-06-01T17:00:00Z',
        '2026-06-01T19:00:00Z'
      )
    ).toBe(true)

    // 14:00-04:00 (18:00Z) touches 16:00Z–18:00Z at exact boundary -> NOT overlapping
    expect(
      doTimeRangesOverlap(
        '2026-06-01T14:00:00-04:00',
        '2026-06-01T18:00:00-04:00',
        '2026-06-01T16:00:00Z',
        '2026-06-01T18:00:00Z'
      )
    ).toBe(false)
  })

  it('returns false for invalid dates or zero/negative duration intervals', () => {
    expect(
      doTimeRangesOverlap(
        'invalid',
        '2026-06-01T12:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(false)

    // Zero duration
    expect(
      doTimeRangesOverlap(
        '2026-06-01T11:00:00Z',
        '2026-06-01T11:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T14:00:00Z'
      )
    ).toBe(false)

    // Inverted range (end < start)
    expect(
      doTimeRangesOverlap(
        '2026-06-01T14:00:00Z',
        '2026-06-01T10:00:00Z',
        '2026-06-01T11:00:00Z',
        '2026-06-01T13:00:00Z'
      )
    ).toBe(false)
  })
})

describe('findOverlappingRegistrations', () => {
  const existing: RegisteredRaceWindow[] = [
    {
      raceId: 'race-sebring-1',
      eventId: 'evt-sebring',
      eventName: 'Sebring 12hr',
      track: 'Sebring International Raceway',
      startTime: new Date('2026-06-01T10:00:00Z'),
      endTime: new Date('2026-06-01T22:00:00Z'),
    },
    {
      raceId: 'race-monza-1',
      eventId: 'evt-monza',
      eventName: 'Monza 3hr Sprint',
      track: 'Monza',
      startTime: '2026-06-01T14:00:00Z',
      endTime: '2026-06-01T17:00:00Z',
    },
    {
      raceId: 'race-touch-after',
      eventId: 'evt-after',
      eventName: 'Post-Sebring Sprint',
      startTime: '2026-06-01T22:00:00Z',
      endTime: '2026-06-02T00:00:00Z',
    },
    {
      raceId: 'race-disjoint',
      eventId: 'evt-disjoint',
      eventName: 'Next Weekend 6hr',
      startTime: '2026-06-08T10:00:00Z',
      endTime: '2026-06-08T16:00:00Z',
    },
  ]

  it('returns all overlapping registrations sorted deterministically by startTime and excludes non-overlapping/boundary races', () => {
    const overlaps = findOverlappingRegistrations(
      {
        raceId: 'race-spa-1',
        startTime: new Date('2026-06-01T12:00:00Z'),
        endTime: new Date('2026-06-01T18:00:00Z'),
      },
      [existing[1], existing[0], existing[2], existing[3]]
    )

    expect(overlaps).toEqual([
      {
        raceId: 'race-sebring-1',
        eventId: 'evt-sebring',
        eventName: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        startTime: '2026-06-01T10:00:00.000Z',
        endTime: '2026-06-01T22:00:00.000Z',
      },
      {
        raceId: 'race-monza-1',
        eventId: 'evt-monza',
        eventName: 'Monza 3hr Sprint',
        track: 'Monza',
        startTime: '2026-06-01T14:00:00.000Z',
        endTime: '2026-06-01T17:00:00.000Z',
      },
    ])
  })

  it('excludes the target race itself (self-race exclusion)', () => {
    const overlaps = findOverlappingRegistrations(
      {
        raceId: 'race-sebring-1',
        startTime: new Date('2026-06-01T10:00:00Z'),
        endTime: new Date('2026-06-01T22:00:00Z'),
      },
      existing
    )

    expect(overlaps.map((o) => o.raceId)).toEqual(['race-monza-1'])
  })

  it('returns empty array when target touches boundaries cleanly without overlap', () => {
    const overlaps = findOverlappingRegistrations(
      {
        raceId: 'race-boundary',
        startTime: new Date('2026-06-01T22:00:00Z'),
        endTime: new Date('2026-06-02T04:00:00Z'),
      },
      [existing[0], existing[1], existing[3]]
    )

    expect(overlaps).toEqual([])
  })

  it('deduplicates duplicate existing registrations for the same raceId', () => {
    const overlaps = findOverlappingRegistrations(
      {
        raceId: 'race-spa-1',
        startTime: '2026-06-01T12:00:00Z',
        endTime: '2026-06-01T15:00:00Z',
      },
      [existing[0], existing[0]]
    )

    expect(overlaps).toHaveLength(1)
    expect(overlaps[0]?.raceId).toBe('race-sebring-1')
  })

  it('handles overlapping timeslots within the same event (different raceId)', () => {
    const sameEventOtherSlot: RegisteredRaceWindow = {
      raceId: 'race-daytona-2',
      eventId: 'evt-daytona',
      eventName: 'Daytona 24hr',
      startTime: '2026-06-01T16:00:00Z',
      endTime: '2026-06-02T10:00:00Z',
    }

    const overlaps = findOverlappingRegistrations(
      {
        raceId: 'race-daytona-1',
        startTime: '2026-06-01T10:00:00Z',
        endTime: '2026-06-01T22:00:00Z',
      },
      [sameEventOtherSlot]
    )

    expect(overlaps).toHaveLength(1)
    expect(overlaps[0]?.raceId).toBe('race-daytona-2')
  })

  it('returns empty array for invalid target intervals', () => {
    expect(
      findOverlappingRegistrations(
        {
          raceId: 'race-bad',
          startTime: 'not-a-date',
          endTime: '2026-06-01T15:00:00Z',
        },
        existing
      )
    ).toEqual([])
  })
})

describe('formatOverlapTimeRange', () => {
  it('formats same-day range concisely in UTC', () => {
    const formatted = formatOverlapTimeRange('2027-01-04T02:00:00Z', '2027-01-04T05:00:00Z', 'UTC')
    expect(formatted).toBe('1/4 • 2:00 AM – 5:00 AM UTC')
  })

  it('formats multi-day overnight range with both dates in UTC', () => {
    const formatted = formatOverlapTimeRange('2027-01-03T22:00:00Z', '2027-01-04T10:00:00Z', 'UTC')
    expect(formatted).toBe('1/3 • 10:00 PM – 1/4 • 10:00 AM UTC')
  })

  it('respects non-UTC timezones when determining same-day vs cross-day formatting', () => {
    // 2027-01-03T22:00Z is 2027-01-03 2:00 PM PST; +6h is 2027-01-03 8:00 PM PST (same day in LA, cross-day in UTC!)
    const formatted = formatOverlapTimeRange(
      '2027-01-03T22:00:00Z',
      '2027-01-04T04:00:00Z',
      'America/Los_Angeles'
    )
    expect(formatted).toBe('1/3 • 2:00 PM – 8:00 PM PST')
  })

  it('displays both timezone abbreviations when a race crosses a DST transition', () => {
    // 2026-11-01 05:00Z is 2026-10-31 10:00 PM PDT; +12h is 2026-11-01 9:00 AM PST
    const formatted = formatOverlapTimeRange(
      '2026-11-01T05:00:00Z',
      '2026-11-01T17:00:00Z',
      'America/Los_Angeles'
    )
    expect(formatted).toBe('10/31 • 10:00 PM PDT – 11/1 • 9:00 AM PST')
  })
})
