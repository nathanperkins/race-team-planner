import { describe, expect, it } from 'vitest'
import {
  buildTeamThreadCollisionKey,
  combineDistinctNotes,
  computeDefaultCarClassMapping,
  computeDefaultRaceMapping,
  computeDiscordThreadPlan,
  computeMergePreview,
  formatTimeDelta,
  identifyLikelyDuplicateSyncedEventIds,
  mergeEventDiscordTeamThreads,
  mergeRaceSnapshots,
  resolveDiscordThreadSelections,
  type MergeCarClassInput,
  type MergeEventInput,
  type SyncedEventDuplicateCandidate,
} from './event-merge-utils'

describe('computeDefaultRaceMapping', () => {
  it('maps each source race to the closest target race by start time', () => {
    const sourceRaces = [
      { id: 'src-1', startTime: new Date('2026-07-11T12:00:00Z') },
      { id: 'src-2', startTime: new Date('2026-07-11T22:30:00Z') },
    ]
    const targetRaces = [
      { id: 'tgt-1', startTime: new Date('2026-07-11T07:00:00Z') },
      { id: 'tgt-2', startTime: new Date('2026-07-11T12:00:00Z') },
      { id: 'tgt-3', startTime: new Date('2026-07-11T22:00:00Z') },
    ]

    expect(computeDefaultRaceMapping(sourceRaces, targetRaces)).toEqual({
      'src-1': 'tgt-2',
      'src-2': 'tgt-3',
    })
  })

  it('tie-breaks equidistant target races by earliest startTime then lexicographical id', () => {
    const sourceRaces = [
      { id: 'src-mid', startTime: new Date('2026-07-11T12:00:00Z') },
      { id: 'src-same', startTime: new Date('2026-07-11T18:00:00Z') },
    ]
    const targetRaces = [
      { id: 'tgt-late', startTime: new Date('2026-07-11T14:00:00Z') },
      { id: 'tgt-early', startTime: new Date('2026-07-11T10:00:00Z') },
      { id: 'tgt-b', startTime: new Date('2026-07-11T18:00:00Z') },
      { id: 'tgt-a', startTime: new Date('2026-07-11T18:00:00Z') },
    ]

    expect(computeDefaultRaceMapping(sourceRaces, targetRaces)).toEqual({
      'src-mid': 'tgt-early',
      'src-same': 'tgt-a',
    })
  })

  it('allows many-to-one mapping when multiple source races are closest to the same target race', () => {
    const sourceRaces = [
      { id: 'src-1', startTime: new Date('2026-07-11T11:30:00Z') },
      { id: 'src-2', startTime: new Date('2026-07-11T12:30:00Z') },
    ]
    const targetRaces = [
      { id: 'tgt-1', startTime: new Date('2026-07-11T12:00:00Z') },
      { id: 'tgt-2', startTime: new Date('2026-07-12T12:00:00Z') },
    ]

    expect(computeDefaultRaceMapping(sourceRaces, targetRaces)).toEqual({
      'src-1': 'tgt-1',
      'src-2': 'tgt-1',
    })
  })

  it('maps to empty strings when target has no races', () => {
    expect(
      computeDefaultRaceMapping([{ id: 'src-1', startTime: '2026-07-11T12:00:00Z' }], [])
    ).toEqual({
      'src-1': '',
    })
  })
})

describe('computeDefaultCarClassMapping', () => {
  const targetClasses: MergeCarClassInput[] = [
    { id: 'cls-gt3', externalId: 100, name: 'GT3 Class', shortName: 'GT3' },
    { id: 'cls-lmp2', externalId: 200, name: 'Dallara P217', shortName: 'LMP2' },
    { id: 'cls-gtp', externalId: 300, name: 'IMSA GTP', shortName: 'GTP' },
  ]

  it('matches in strict priority order: id -> non-negative externalId -> shortName -> name/cross -> single-class -> empty', () => {
    const sourceClasses: MergeCarClassInput[] = [
      // 1. exact id match
      { id: 'cls-gt3', externalId: -1, name: 'Different', shortName: 'DIFF' },
      // 2. exact non-negative externalId match
      { id: 'src-ext', externalId: 200, name: 'Wrong Name', shortName: 'WRONG' },
      // 3. case-insensitive trimmed shortName match
      { id: 'src-short', externalId: -2, name: 'Custom GT3', shortName: '  gt3  ' },
      // 4. case-insensitive trimmed name match
      { id: 'src-name', externalId: -3, name: '  imsa gtp ', shortName: 'Proto' },
      // 4b. cross-match (source shortName matches target name)
      { id: 'src-cross', externalId: -4, name: 'Custom P2', shortName: 'dallara p217' },
      // 6. unmapped when multi-class target has no match
      { id: 'src-unknown', externalId: -5, name: 'Miata', shortName: 'MX5' },
    ]

    expect(computeDefaultCarClassMapping(sourceClasses, targetClasses)).toEqual({
      'cls-gt3': 'cls-gt3',
      'src-ext': 'cls-lmp2',
      'src-short': 'cls-gt3',
      'src-name': 'cls-gtp',
      'src-cross': 'cls-lmp2',
      'src-unknown': '',
    })
  })

  it('does not match negative custom externalIds against target negative externalIds', () => {
    const sourceClasses: MergeCarClassInput[] = [
      { id: 'src-neg', externalId: -1, name: 'Custom A', shortName: 'A' },
    ]
    const targets: MergeCarClassInput[] = [
      { id: 'tgt-neg', externalId: -1, name: 'Other B', shortName: 'B' },
      { id: 'tgt-c', externalId: 50, name: 'Other C', shortName: 'C' },
    ]

    expect(computeDefaultCarClassMapping(sourceClasses, targets)).toEqual({
      'src-neg': '',
    })
  })

  it('falls back to the sole target class when target has exactly one car class', () => {
    const sourceClasses: MergeCarClassInput[] = [
      { id: 'src-custom', externalId: -1, name: 'Totally Custom', shortName: 'TC' },
    ]
    const singleTarget: MergeCarClassInput[] = [
      { id: 'tgt-only', externalId: 400, name: 'GT3 Challenge', shortName: 'GT3' },
    ]

    expect(computeDefaultCarClassMapping(sourceClasses, singleTarget)).toEqual({
      'src-custom': 'tgt-only',
    })
  })
})

describe('computeMergePreview', () => {
  it('detects both source-target and many-to-one source-source duplicate driver conflicts', () => {
    const sourceEvent: MergeEventInput = {
      id: 'src-evt',
      name: 'Manual Daytona',
      discordTeamsThreadId: 'src-event-thread',
      discordTeamThreads: {
        'src-r1': { 'team-a': 'src-thread-a', 'team-b': 'src-thread-b' },
        'src-r2': { 'team-c': 'src-thread-c' },
      },
      carClasses: [
        { id: 'custom-gt3', externalId: -1, name: 'GT3', shortName: 'GT3' },
        { id: 'synced-gtp', externalId: 300, name: 'GTP', shortName: 'GTP' },
      ],
      races: [
        {
          id: 'src-r1',
          startTime: '2026-07-11T12:00:00Z',
          teamsAssigned: true,
          maxDriversPerTeam: 4,
          registrations: [
            {
              id: 'sreg-1',
              userId: 'u-shared-target',
              manualDriverId: null,
              teamId: 'team-a',
              carClassId: 'custom-gt3',
              driverName: 'Alice',
            },
            {
              id: 'sreg-2',
              userId: 'u-multi-source',
              manualDriverId: null,
              teamId: 'team-b',
              carClassId: 'custom-gt3',
              driverName: 'Bob',
            },
            {
              id: 'sreg-3',
              userId: null,
              manualDriverId: 'm-1',
              teamId: null,
              carClassId: 'synced-gtp',
              driverName: 'Manual Mike',
            },
          ],
        },
        {
          id: 'src-r2',
          startTime: '2026-07-11T13:00:00Z',
          teamsAssigned: false,
          registrations: [
            {
              id: 'sreg-4',
              userId: 'u-multi-source',
              manualDriverId: null,
              teamId: 'team-c',
              carClassId: 'custom-gt3',
              driverName: 'Bob',
            },
          ],
        },
      ],
    }

    const targetEvent: MergeEventInput = {
      id: 'tgt-evt',
      name: 'Daytona 24',
      discordTeamsThreadId: 'tgt-event-thread',
      discordTeamThreads: {
        'tgt-r1': { 'team-a': 'tgt-thread-a' },
      },
      carClasses: [
        { id: 'tgt-gt3', externalId: 100, name: 'GT3 Class', shortName: 'GT3' },
        { id: 'tgt-gtp', externalId: 300, name: 'IMSA GTP', shortName: 'GTP' },
      ],
      races: [
        {
          id: 'tgt-r1',
          startTime: '2026-07-11T12:00:00Z',
          teamsAssigned: false,
          maxDriversPerTeam: null,
          registrations: [
            {
              id: 'treg-1',
              userId: 'u-shared-target',
              manualDriverId: null,
              teamId: null,
              carClassId: 'tgt-gt3',
              driverName: 'Alice',
            },
          ],
        },
      ],
    }

    const preview = computeMergePreview(
      sourceEvent,
      targetEvent,
      { 'src-r1': 'tgt-r1', 'src-r2': 'tgt-r1' },
      { 'custom-gt3': 'tgt-gt3', 'synced-gtp': 'tgt-gtp' }
    )

    expect(preview.totalSourceRegistrations).toBe(4)
    expect(preview.registrationsToMove).toBe(2) // Bob (from src-r1) and Manual Mike
    expect(preview.duplicateCount).toBe(2)
    expect(preview.duplicateConflicts).toEqual([
      {
        driverName: 'Alice',
        driverKey: 'user:u-shared-target',
        sourceRaceId: 'src-r1',
        targetRaceId: 'tgt-r1',
        conflictType: 'source-target',
      },
      {
        driverName: 'Bob',
        driverKey: 'user:u-multi-source',
        sourceRaceId: 'src-r2',
        targetRaceId: 'tgt-r1',
        conflictType: 'source-source',
      },
    ])
    expect(preview.unmappedRaceIds).toEqual([])
    expect(preview.unmappedCarClassIds).toEqual([])
    expect(preview.teamSettingsCarryOverCount).toBe(1)
    expect(preview.discordEventThreadStatus).toBe('both-exist')
    expect(preview.discordTeamThreadsToCarryOver).toBe(2) // team-b and team-c
    expect(preview.discordTeamThreadsColliding).toBe(1) // team-a
    expect(preview.orphanCustomCarClasses).toEqual([
      { id: 'custom-gt3', name: 'GT3', shortName: 'GT3' },
    ])
  })

  it('flags unmapped races and unmapped car classes including registration-only classes', () => {
    const sourceEvent: MergeEventInput = {
      id: 'src-evt',
      name: 'Manual',
      carClasses: [{ id: 'cls-1', externalId: -1, name: 'GT3', shortName: 'GT3' }],
      races: [
        {
          id: 'src-r1',
          startTime: '2026-07-11T12:00:00Z',
          registrations: [
            {
              id: 'reg-1',
              userId: 'u-1',
              manualDriverId: null,
              teamId: null,
              carClassId: 'cls-orphan-reg',
              driverName: 'Driver 1',
            },
          ],
        },
      ],
    }
    const targetEvent: MergeEventInput = {
      id: 'tgt-evt',
      name: 'Synced',
      carClasses: [{ id: 'tgt-cls', externalId: 100, name: 'GT3', shortName: 'GT3' }],
      races: [{ id: 'tgt-r1', startTime: '2026-07-11T12:00:00Z', registrations: [] }],
    }

    const preview = computeMergePreview(sourceEvent, targetEvent, {}, { 'cls-1': 'tgt-cls' })
    expect(preview.unmappedRaceIds).toEqual(['src-r1'])
    expect(preview.unmappedCarClassIds).toEqual(['cls-orphan-reg'])
  })

  it('detects manualDriverId duplicates and reports carry-over, preserve-target, and none event thread statuses', () => {
    const baseTarget: MergeEventInput = {
      id: 'tgt-evt',
      name: 'Synced',
      carClasses: [{ id: 'tgt-cls', externalId: 100, name: 'GT3', shortName: 'GT3' }],
      races: [
        {
          id: 'tgt-r1',
          startTime: '2026-07-11T12:00:00Z',
          registrations: [
            {
              id: 'treg-manual',
              userId: null,
              manualDriverId: 'md-1',
              teamId: null,
              carClassId: 'tgt-cls',
              driverName: 'Manual One',
            },
          ],
        },
      ],
    }

    const baseSource: MergeEventInput = {
      id: 'src-evt',
      name: 'Manual',
      discordTeamsThreadId: 'src-thread',
      carClasses: [{ id: 'src-cls', externalId: -1, name: 'GT3', shortName: 'GT3' }],
      races: [
        {
          id: 'src-r1',
          startTime: '2026-07-11T12:00:00Z',
          registrations: [
            {
              id: 'sreg-m1',
              userId: null,
              manualDriverId: 'md-1',
              teamId: null,
              carClassId: 'src-cls',
              driverName: 'Manual One',
            },
            {
              id: 'sreg-m2a',
              userId: null,
              manualDriverId: 'md-2',
              teamId: null,
              carClassId: 'src-cls',
              driverName: 'Manual Two',
            },
          ],
        },
        {
          id: 'src-r2',
          startTime: '2026-07-11T13:00:00Z',
          registrations: [
            {
              id: 'sreg-m2b',
              userId: null,
              manualDriverId: 'md-2',
              teamId: null,
              carClassId: 'src-cls',
              driverName: 'Manual Two',
            },
          ],
        },
      ],
    }

    const carryOver = computeMergePreview(
      baseSource,
      baseTarget,
      { 'src-r1': 'tgt-r1', 'src-r2': 'tgt-r1' },
      { 'src-cls': 'tgt-cls' }
    )
    expect(carryOver.discordEventThreadStatus).toBe('carry-over')
    expect(carryOver.registrationsToMove).toBe(1)
    expect(carryOver.duplicateConflicts).toEqual([
      {
        driverName: 'Manual One',
        driverKey: 'manual:md-1',
        sourceRaceId: 'src-r1',
        targetRaceId: 'tgt-r1',
        conflictType: 'source-target',
      },
      {
        driverName: 'Manual Two',
        driverKey: 'manual:md-2',
        sourceRaceId: 'src-r2',
        targetRaceId: 'tgt-r1',
        conflictType: 'source-source',
      },
    ])

    const preserveTarget = computeMergePreview(
      { ...baseSource, discordTeamsThreadId: null },
      { ...baseTarget, discordTeamsThreadId: 'tgt-thread' },
      { 'src-r1': 'tgt-r1', 'src-r2': 'tgt-r1' },
      { 'src-cls': 'tgt-cls' }
    )
    expect(preserveTarget.discordEventThreadStatus).toBe('preserve-target')

    const none = computeMergePreview(
      { ...baseSource, discordTeamsThreadId: null },
      { ...baseTarget, discordTeamsThreadId: null },
      { 'src-r1': 'tgt-r1', 'src-r2': 'tgt-r1' },
      { 'src-cls': 'tgt-cls' }
    )
    expect(none.discordEventThreadStatus).toBe('none')
  })
})

describe('mergeRaceSnapshots', () => {
  const targetCarClassById = new Map([
    ['tgt-gt3', { id: 'tgt-gt3', name: 'GT3 Class', shortName: 'GT3' }],
    ['tgt-gtp', { id: 'tgt-gtp', name: 'IMSA GTP', shortName: 'GTP' }],
  ])

  it('returns null when both target and source snapshots are null', () => {
    expect(mergeRaceSnapshots(null, [null], {}, {}, targetCarClassById)).toBeNull()
  })

  it('remaps registration IDs and car classes from source snapshots and overlays target snapshot', () => {
    const targetSnapshot = {
      'treg-1': {
        teamId: 'team-target',
        driverName: 'Alice',
        carClassId: 'tgt-gt3',
        carClassName: 'GT3',
      },
    }
    const sourceSnapshot = {
      // Deduplicated into treg-1 -> target's snapshot entry should win
      'sreg-dupe': {
        teamId: 'team-src',
        driverName: 'Alice',
        carClassId: 'src-gt3',
        carClassName: 'Custom GT3',
      },
      // Moved intact -> car class remapped to tgt-gtp
      'sreg-moved': {
        teamId: 'team-b',
        driverName: 'Bob',
        carClassId: 'src-gtp',
        carClassName: 'Old GTP',
      },
    }

    const merged = mergeRaceSnapshots(
      targetSnapshot,
      [sourceSnapshot],
      { 'sreg-dupe': 'treg-1' },
      { 'src-gt3': 'tgt-gt3', 'src-gtp': 'tgt-gtp' },
      targetCarClassById
    )

    expect(merged).toEqual({
      'treg-1': {
        teamId: 'team-target',
        driverName: 'Alice',
        carClassId: 'tgt-gt3',
        carClassName: 'GT3',
      },
      'sreg-moved': {
        teamId: 'team-b',
        driverName: 'Bob',
        carClassId: 'tgt-gtp',
        carClassName: 'GTP',
      },
    })
  })

  it('preserves inherited source teamId and mapped car class when target snapshot entry has teamId: null', () => {
    const targetSnapshot = {
      'treg-1': {
        teamId: null,
        driverName: 'Alice Target',
        carClassId: 'tgt-gtp',
        carClassName: 'GTP',
      },
      'treg-both-null': {
        teamId: null,
        driverName: 'Charlie',
        carClassId: 'tgt-gtp',
        carClassName: 'GTP',
      },
    }
    const sourceSnapshot = {
      'sreg-alice': {
        teamId: 'team-alpha',
        driverName: 'Alice Source',
        carClassId: 'src-gt3',
        carClassName: 'Custom GT3',
      },
      'sreg-charlie': {
        teamId: null,
        driverName: 'Charlie',
        carClassId: 'src-gt3',
        carClassName: 'Custom GT3',
      },
    }

    const merged = mergeRaceSnapshots(
      targetSnapshot,
      [sourceSnapshot],
      { 'sreg-alice': 'treg-1', 'sreg-charlie': 'treg-both-null' },
      { 'src-gt3': 'tgt-gt3' },
      targetCarClassById
    )

    expect(merged).toEqual({
      'treg-1': {
        teamId: 'team-alpha',
        driverName: 'Alice Target',
        carClassId: 'tgt-gt3',
        carClassName: 'GT3',
      },
      'treg-both-null': {
        teamId: null,
        driverName: 'Charlie',
        carClassId: 'tgt-gtp',
        carClassName: 'GTP',
      },
    })
  })

  it('inherits teamId and mapped car class across many-to-one source snapshots when earlier source entry has teamId: null', () => {
    const firstSourceSnapshot = {
      'sreg-1': {
        teamId: null,
        driverName: 'Bob',
        carClassId: 'src-gtp',
        carClassName: 'Custom GTP',
      },
    }
    const secondSourceSnapshot = {
      'sreg-2': {
        teamId: 'team-beta',
        driverName: 'Bob',
        carClassId: 'src-gt3',
        carClassName: 'Custom GT3',
      },
    }

    const merged = mergeRaceSnapshots(
      null,
      [firstSourceSnapshot, secondSourceSnapshot],
      { 'sreg-2': 'sreg-1' },
      { 'src-gtp': 'tgt-gtp', 'src-gt3': 'tgt-gt3' },
      targetCarClassById
    )

    expect(merged).toEqual({
      'sreg-1': {
        teamId: 'team-beta',
        driverName: 'Bob',
        carClassId: 'tgt-gt3',
        carClassName: 'GT3',
      },
    })
  })
})

describe('mergeEventDiscordTeamThreads', () => {
  it('merges race-scoped team threads by raceMapping, preserving target wins on duplicate teamId and untouched target races', () => {
    const targetRaw = {
      'tgt-r1': { 'team-a': 'target-thread-a' },
      'tgt-untouched': { 'team-z': 'target-thread-z' },
    }
    const sourceRaw = {
      'src-r1': { 'team-a': 'source-thread-a', 'team-b': 'source-thread-b' },
      'src-r2': { 'team-b': 'source-r2-thread-b', 'team-c': 'source-thread-c' },
    }

    const merged = mergeEventDiscordTeamThreads(targetRaw, sourceRaw, {
      'src-r1': 'tgt-r1',
      'src-r2': 'tgt-r1',
    })

    expect(merged).toEqual({
      'tgt-r1': {
        'team-a': 'target-thread-a', // target wins over source
        'team-b': 'source-thread-b', // earlier source race wins over later colliding source race
        'team-c': 'source-thread-c', // non-colliding carried over
      },
      'tgt-untouched': {
        'team-z': 'target-thread-z', // untouched target race preserved
      },
    })
  })

  it('handles null target or source gracefully', () => {
    expect(
      mergeEventDiscordTeamThreads(null, { 'src-r1': { 'team-a': 't-1' } }, { 'src-r1': 'tgt-r1' })
    ).toEqual({
      'tgt-r1': { 'team-a': 't-1' },
    })

    expect(
      mergeEventDiscordTeamThreads({ 'tgt-r1': { 'team-a': 't-1' } }, null, { 'src-r1': 'tgt-r1' })
    ).toEqual({
      'tgt-r1': { 'team-a': 't-1' },
    })
  })
})

describe('combineDistinctNotes', () => {
  it('merges non-empty distinct notes with newline and avoids duplicates', () => {
    expect(combineDistinctNotes(null, null)).toBeNull()
    expect(combineDistinctNotes('  ', '')).toBeNull()
    expect(combineDistinctNotes('Need setup', null)).toBe('Need setup')
    expect(combineDistinctNotes(null, 'Can do night stint')).toBe('Can do night stint')
    expect(combineDistinctNotes('Same note', '  Same note  ')).toBe('Same note')
    expect(combineDistinctNotes('Line 1\nLine 2', 'Line 2')).toBe('Line 1\nLine 2')
    expect(combineDistinctNotes('Target note', 'Source note')).toBe('Target note\nSource note')
  })
})

describe('formatTimeDelta', () => {
  it('formats zero, minutes, hours, and days accurately', () => {
    const base = new Date('2026-07-11T12:00:00Z')
    expect(formatTimeDelta(base, new Date('2026-07-11T12:00:00Z'))).toBe('exact match')
    expect(formatTimeDelta(base, new Date('2026-07-11T12:30:00Z'))).toBe('+30m')
    expect(formatTimeDelta(base, new Date('2026-07-11T10:00:00Z'))).toBe('-2h')
    expect(formatTimeDelta(base, new Date('2026-07-11T14:15:00Z'))).toBe('+2h 15m')
    expect(formatTimeDelta(base, new Date('2026-07-12T15:00:00Z'))).toBe('+1d 3h')
  })

  it('returns an empty string for invalid dates', () => {
    expect(formatTimeDelta('not-a-date', new Date('2026-07-11T12:00:00Z'))).toBe('')
  })
})

describe('computeDiscordThreadPlan & resolveDiscordThreadSelections', () => {
  const sourceEvent = {
    discordTeamsThreadId: 'src-event-thread',
    discordTeamThreads: {
      'src-r1': {
        'team-a': 'src-r1-team-a',
        'team-b': 'src-r1-team-b',
      },
      'src-r2': {
        'team-a': 'src-r2-team-a',
        'team-c': 'src-r2-team-c',
      },
    },
    races: [
      { id: 'src-r2', startTime: '2026-07-11T16:00:00Z' },
      { id: 'src-r1', startTime: '2026-07-11T12:00:00Z' },
    ],
  }

  const targetEvent = {
    discordTeamsThreadId: 'tgt-event-thread',
    discordTeamThreads: {
      'tgt-r1': {
        'team-a': 'tgt-r1-team-a',
      },
      'tgt-r2': {
        'team-z': 'tgt-r2-team-z',
      },
    },
    races: [
      { id: 'tgt-r1', startTime: '2026-07-11T12:00:00Z' },
      { id: 'tgt-r2', startTime: '2026-07-12T12:00:00Z' },
    ],
  }

  const raceMapping = {
    'src-r1': 'tgt-r1',
    'src-r2': 'tgt-r1',
  }

  it('orders manual threads first (earliest manual timeslot first) and defaults to keeping manual threads on collision', () => {
    const plan = computeDiscordThreadPlan(sourceEvent, targetEvent, raceMapping)

    expect(plan.eventThread).toEqual({
      isCollision: true,
      defaultKeptThreadId: 'src-event-thread',
      options: [
        { threadId: 'src-event-thread', origin: 'source' },
        { threadId: 'tgt-event-thread', origin: 'target' },
      ],
    })

    const teamAGroup = plan.teamThreads.find(
      (g) => g.key === buildTeamThreadCollisionKey('tgt-r1', 'team-a')
    )
    expect(teamAGroup).toMatchObject({
      key: 'tgt-r1:team-a',
      targetRaceId: 'tgt-r1',
      teamId: 'team-a',
      defaultKeptThreadId: 'src-r1-team-a',
      isCollision: true,
      options: [
        {
          threadId: 'src-r1-team-a',
          origin: 'source',
          sourceRaceId: 'src-r1',
          sourceRaceStartTime: '2026-07-11T12:00:00Z',
        },
        {
          threadId: 'src-r2-team-a',
          origin: 'source',
          sourceRaceId: 'src-r2',
          sourceRaceStartTime: '2026-07-11T16:00:00Z',
        },
        { threadId: 'tgt-r1-team-a', origin: 'target' },
      ],
    })

    const untouchedGroup = plan.teamThreads.find((g) => g.key === 'tgt-r2:team-z')
    expect(untouchedGroup).toMatchObject({
      defaultKeptThreadId: 'tgt-r2-team-z',
      isCollision: false,
    })

    const defaultResolution = resolveDiscordThreadSelections(plan)
    expect(defaultResolution.invalidSelectionError).toBeUndefined()
    expect(defaultResolution.keptEventThreadId).toBe('src-event-thread')
    expect(defaultResolution.droppedEventThreads).toEqual([
      { droppedThreadId: 'tgt-event-thread', keptThreadId: 'src-event-thread' },
    ])
    expect(defaultResolution.mergedTeamThreads).toEqual({
      'tgt-r1': {
        'team-a': 'src-r1-team-a',
        'team-b': 'src-r1-team-b',
        'team-c': 'src-r2-team-c',
      },
      'tgt-r2': {
        'team-z': 'tgt-r2-team-z',
      },
    })
    expect(defaultResolution.droppedTeamThreads).toEqual([
      {
        targetRaceId: 'tgt-r1',
        teamId: 'team-a',
        droppedThreadId: 'src-r2-team-a',
        keptThreadId: 'src-r1-team-a',
      },
      {
        targetRaceId: 'tgt-r1',
        teamId: 'team-a',
        droppedThreadId: 'tgt-r1-team-a',
        keptThreadId: 'src-r1-team-a',
      },
    ])
  })

  it('honors explicit synced thread selections and computes dropped manual threads accordingly', () => {
    const plan = computeDiscordThreadPlan(sourceEvent, targetEvent, raceMapping)
    const resolution = resolveDiscordThreadSelections(plan, {
      keptEventThreadId: 'tgt-event-thread',
      keptTeamThreadIds: {
        'tgt-r1:team-a': 'tgt-r1-team-a',
      },
    })

    expect(resolution.invalidSelectionError).toBeUndefined()
    expect(resolution.keptEventThreadId).toBe('tgt-event-thread')
    expect(resolution.droppedEventThreads).toEqual([
      { droppedThreadId: 'src-event-thread', keptThreadId: 'tgt-event-thread' },
    ])
    expect(resolution.mergedTeamThreads['tgt-r1']['team-a']).toBe('tgt-r1-team-a')
    expect(resolution.droppedTeamThreads).toEqual([
      {
        targetRaceId: 'tgt-r1',
        teamId: 'team-a',
        droppedThreadId: 'src-r1-team-a',
        keptThreadId: 'tgt-r1-team-a',
      },
      {
        targetRaceId: 'tgt-r1',
        teamId: 'team-a',
        droppedThreadId: 'src-r2-team-a',
        keptThreadId: 'tgt-r1-team-a',
      },
    ])
  })

  it('rejects fabricated or mismatched keptEventThreadId and keptTeamThreadIds', () => {
    const plan = computeDiscordThreadPlan(sourceEvent, targetEvent, raceMapping)

    const badEvent = resolveDiscordThreadSelections(plan, {
      keptEventThreadId: 'arbitrary-thread-id',
    })
    expect(badEvent.invalidSelectionError).toMatch(/event Discord thread/i)

    const badTeam = resolveDiscordThreadSelections(plan, {
      keptTeamThreadIds: { 'tgt-r1:team-a': 'not-a-candidate' },
    })
    expect(badTeam.invalidSelectionError).toMatch(/team Discord threads/i)

    const badKey = resolveDiscordThreadSelections(plan, {
      keptTeamThreadIds: { 'tgt-r1:unknown-team': 'src-r1-team-a' },
    })
    expect(badKey.invalidSelectionError).toMatch(/team Discord threads/i)
  })
})

describe('identifyLikelyDuplicateSyncedEventIds', () => {
  const makeSynced = (
    overrides: Partial<SyncedEventDuplicateCandidate> & { id: string }
  ): SyncedEventDuplicateCandidate => ({
    name: '2026 THE Production Car Challenge',
    track: 'Virginia International Raceway',
    trackConfig: 'Grand Course',
    startTime: '2026-12-18T22:00:00.000Z',
    endTime: '2026-12-19T12:00:00.000Z',
    externalId: 'ir_573_6819_w0',
    seriesId: 573,
    raceWeekNum: 1,
    ...overrides,
  })

  it('flags synced events with matching seriesId and week within 3 days even if externalId seasonId differs', () => {
    const flagged = identifyLikelyDuplicateSyncedEventIds([
      makeSynced({ id: 'evt-6819', externalId: 'ir_573_6819_w0' }),
      makeSynced({ id: 'evt-6820', externalId: 'ir_573_6820_w0', name: 'Renamed PCC' }),
      makeSynced({
        id: 'evt-other',
        externalId: 'ir_999_7000_w0',
        seriesId: 999,
        name: 'Spa 24h',
        track: 'Circuit de Spa-Francorchamps',
      }),
    ])

    expect(Array.from(flagged).sort()).toEqual(['evt-6819', 'evt-6820'])
  })

  it('falls back to parsing seriesId from externalId when seriesId is null and matches normalized name+track', () => {
    const byParsedSeries = identifyLikelyDuplicateSyncedEventIds([
      makeSynced({ id: 'evt-a', seriesId: null, externalId: 'ir_573_6819_w0', name: 'Variant A' }),
      makeSynced({ id: 'evt-b', seriesId: null, externalId: 'ir_573_6820_w0', name: 'Variant B' }),
    ])
    expect(Array.from(byParsedSeries).sort()).toEqual(['evt-a', 'evt-b'])

    const byNameTrack = identifyLikelyDuplicateSyncedEventIds([
      makeSynced({
        id: 'evt-n1',
        seriesId: 100,
        externalId: 'ir_100_1_w0',
        name: '  Sebring   12 Hour ',
        track: 'Sebring International Raceway',
      }),
      makeSynced({
        id: 'evt-n2',
        seriesId: 200,
        externalId: 'ir_200_2_w0',
        name: 'sebring 12 hour',
        track: 'sebring-international raceway',
      }),
    ])
    expect(Array.from(byNameTrack).sort()).toEqual(['evt-n1', 'evt-n2'])
  })

  it('excludes different weeks, events >3 days apart, and manual events with null externalId', () => {
    const flagged = identifyLikelyDuplicateSyncedEventIds([
      makeSynced({ id: 'evt-w1', externalId: 'ir_573_6819_w0', raceWeekNum: 1 }),
      makeSynced({
        id: 'evt-w2',
        externalId: 'ir_573_6819_w1',
        raceWeekNum: 2,
        name: 'Other Week',
      }),
      makeSynced({
        id: 'evt-far',
        externalId: 'ir_573_6820_w0',
        startTime: '2026-12-25T22:00:00.000Z',
        endTime: '2026-12-26T12:00:00.000Z',
      }),
      makeSynced({ id: 'evt-manual', externalId: null }),
      makeSynced({
        id: 'evt-null-week-a',
        externalId: 'ir_seed_nurb_solo',
        seriesId: 520,
        raceWeekNum: null,
        name: '[MOCK] Nürburgring 4hr Solo',
        track: 'Nürburgring Combined',
      }),
      makeSynced({
        id: 'evt-null-week-b',
        externalId: 'ir_seed_zolder_cup',
        seriesId: 520,
        raceWeekNum: null,
        name: '[MOCK] Zolder 4hr Cup',
        track: 'Circuit Zolder',
      }),
      makeSynced({
        id: 'evt-same-week-diff-track-a',
        externalId: 'ir_seed_monza_w12',
        seriesId: 512,
        raceWeekNum: 12,
        name: '[MOCK] Monza 4hr Endurance',
        track: 'Autodromo Nazionale Monza',
      }),
      makeSynced({
        id: 'evt-same-week-diff-track-b',
        externalId: 'ir_seed_suzuka_w12',
        seriesId: 512,
        raceWeekNum: 12,
        name: '[MOCK] Suzuka 4hr Endurance',
        track: 'Suzuka International Racing Course',
      }),
    ])

    expect(flagged.size).toBe(0)
  })

  it('parses zero-based week suffix from externalId when raceWeekNum is null and enforces exact ±3-day boundaries', () => {
    const legacyWeek2A = makeSynced({
      id: 'evt-legacy-w2-a',
      externalId: 'ir_573_6819_w2',
      raceWeekNum: null,
      name: 'Week 3 A',
    })
    const currentWeek2B = makeSynced({
      id: 'evt-curr-w2-b',
      externalId: 'ir_573_6820_w2',
      raceWeekNum: 3,
      name: 'Week 3 B',
    })
    const legacyWeek0 = makeSynced({
      id: 'evt-legacy-w0',
      externalId: 'ir_573_6821_w0',
      raceWeekNum: null,
      name: 'Week 1 C',
    })
    expect(
      Array.from(
        identifyLikelyDuplicateSyncedEventIds([legacyWeek2A, currentWeek2B, legacyWeek0])
      ).sort()
    ).toEqual(['evt-curr-w2-b', 'evt-legacy-w2-a'])

    const anchor = makeSynced({
      id: 'evt-anchor',
      startTime: '2026-12-10T00:00:00.000Z',
      endTime: '2026-12-11T00:00:00.000Z',
    })
    const exactBoundary = makeSynced({
      id: 'evt-edge-in',
      externalId: 'ir_573_6820_w0',
      startTime: '2026-12-14T00:00:00.000Z',
      endTime: '2026-12-15T00:00:00.000Z',
    })
    const justOutside = makeSynced({
      id: 'evt-edge-out',
      externalId: 'ir_573_6821_w0',
      startTime: '2026-12-14T00:00:00.001Z',
      endTime: '2026-12-15T00:00:00.001Z',
    })
    expect(
      Array.from(identifyLikelyDuplicateSyncedEventIds([anchor, exactBoundary])).sort()
    ).toEqual(['evt-anchor', 'evt-edge-in'])
    expect(identifyLikelyDuplicateSyncedEventIds([anchor, justOutside]).size).toBe(0)
  })
})
