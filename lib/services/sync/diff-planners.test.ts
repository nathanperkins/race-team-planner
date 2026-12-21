import { describe, expect, it } from 'vitest'
import type {
  IRacingCarClass,
  IRacingEvent,
  IRacingLicense,
  IRacingTeamMember,
} from '@/lib/iracing'
import {
  buildUsersByCustomerId,
  hasEventMetadataChanged,
  hasRacerStatsChanged,
  hasSameStringSet,
  hasScalarChanged,
  haveTeamRolesChanged,
  planCarClassSync,
  planTeamMemberRecordsSync,
  planTeamMembershipDiff,
  planTeamSyncCooldown,
  planUserStatsSync,
  reconcileCreatedCarClasses,
  reconcileCreatedTeamMembers,
} from './diff-planners'
import type { ExistingEventSnapshot, RacerStatsSnapshot, TeamMemberRecord } from './types'

function makeLicense(overrides: Partial<IRacingLicense> = {}): IRacingLicense {
  return {
    categoryId: 5,
    category: 'sports_car',
    categoryName: 'Sports Car',
    irating: 2500,
    licenseLevel: 14,
    groupId: 4,
    safetyRating: 3.45,
    cpi: 62.5,
    ttRating: 1350,
    mprNumRaces: 8,
    color: '0153db',
    groupName: 'Class A',
    proPromotable: false,
    seq: 1,
    mprNumTts: 0,
    ...overrides,
  }
}

function makeStatsSnapshot(overrides: Partial<RacerStatsSnapshot> = {}): RacerStatsSnapshot {
  return {
    categoryId: 5,
    category: 'sports_car',
    irating: 2500,
    licenseLevel: 14,
    licenseGroup: 4,
    safetyRating: 3.45,
    cpi: 62.5,
    ttRating: 1350,
    mprNumRaces: 8,
    color: '0153db',
    groupName: 'Class A',
    ...overrides,
  }
}

function makeEvent(overrides: Partial<IRacingEvent> = {}): IRacingEvent {
  return {
    externalId: 's1-2026-w1',
    name: '24 Hours of Daytona',
    startTime: '2026-01-17T12:00:00.000Z',
    endTime: '2026-01-18T12:00:00.000Z',
    track: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    iracingTrackId: 191,
    description: 'Endurance race',
    licenseGroup: 4,
    tempValue: 72,
    tempUnits: 1,
    relHumidity: 50,
    skies: 1,
    precipChance: 10,
    durationMins: 1440,
    raceWeekNum: 0,
    seriesId: 1,
    seasonId: 2026,
    sportingRuleset: 'iRacing Sporting Code',
    carClassIds: [101],
    races: [],
    ...overrides,
  }
}

function makeEventSnapshot(overrides: Partial<ExistingEventSnapshot> = {}): ExistingEventSnapshot {
  return {
    id: 'evt-1',
    externalId: 's1-2026-w1',
    name: '24 Hours of Daytona',
    startTime: new Date('2026-01-17T12:00:00.000Z'),
    endTime: new Date('2026-01-18T12:00:00.000Z'),
    track: 'Daytona International Speedway',
    trackConfig: 'Road Course',
    iracingTrackId: 191,
    description: 'Endurance race',
    licenseGroup: 4,
    tempValue: 72,
    tempUnits: 1,
    relHumidity: 50,
    skies: 1,
    precipChance: 10,
    durationMins: 1440,
    raceWeekNum: 0,
    seriesId: 1,
    seasonId: 2026,
    sportingRuleset: 'iRacing Sporting Code',
    carClasses: [{ id: 'cc-1', externalId: 101 }],
    races: [],
    ...overrides,
  }
}

describe('diff-planners (pure unit tests)', () => {
  describe('hasScalarChanged', () => {
    it('returns false when incomingVal is undefined (Prisma skips undefined on update)', () => {
      expect(hasScalarChanged('abc', undefined)).toBe(false)
      expect(hasScalarChanged(null, undefined)).toBe(false)
      expect(hasScalarChanged(undefined, undefined)).toBe(false)
    })

    it('treats explicit null as a change when existing value is non-null', () => {
      expect(hasScalarChanged('abc', null)).toBe(true)
      expect(hasScalarChanged(191, null)).toBe(true)
      expect(hasScalarChanged(null, null)).toBe(false)
    })

    it('detects scalar value differences accurately', () => {
      expect(hasScalarChanged('a', 'b')).toBe(true)
      expect(hasScalarChanged('a', 'a')).toBe(false)
      expect(hasScalarChanged(0, 1)).toBe(true)
      expect(hasScalarChanged(0, 0)).toBe(false)
    })
  })

  describe('hasSameStringSet', () => {
    it('compares sets ignoring order and duplicates', () => {
      expect(hasSameStringSet(['a', 'b'], ['b', 'a'])).toBe(true)
      expect(hasSameStringSet(['a', 'a', 'b'], ['b', 'a'])).toBe(true)
      expect(hasSameStringSet(['a', 'b'], ['a', 'c'])).toBe(false)
      expect(hasSameStringSet(['a'], ['a', 'b'])).toBe(false)
      expect(hasSameStringSet([], [])).toBe(true)
    })
  })

  describe('hasEventMetadataChanged', () => {
    it('returns false when all metadata matches', () => {
      const existing = makeEventSnapshot()
      const event = makeEvent()
      expect(
        hasEventMetadataChanged(
          existing,
          event,
          new Date(event.startTime),
          new Date(event.endTime as string),
          191
        )
      ).toBe(false)
    })

    it('returns true when startTime or endTime is missing from existing snapshot', () => {
      const existing = makeEventSnapshot({ startTime: undefined })
      const event = makeEvent()
      expect(
        hasEventMetadataChanged(
          existing,
          event,
          new Date(event.startTime),
          new Date(event.endTime as string),
          191
        )
      ).toBe(true)
    })

    it('ignores undefined incoming iracingTrackId and optional fields', () => {
      const existing = makeEventSnapshot({ iracingTrackId: 191, description: 'Saved desc' })
      const event = makeEvent({ description: undefined, iracingTrackId: undefined })
      expect(
        hasEventMetadataChanged(
          existing,
          event,
          new Date(event.startTime),
          new Date(event.endTime as string),
          undefined
        )
      ).toBe(false)
    })

    it('detects explicit null, changed scalar metadata, and startTime/endTime deltas', () => {
      const existing = makeEventSnapshot({
        sportingRuleset: 'iRacing Sporting Code',
        precipChance: 10,
      })
      const event = makeEvent({ sportingRuleset: null, precipChance: 10 })
      expect(
        hasEventMetadataChanged(
          existing,
          event,
          new Date(event.startTime),
          new Date(event.endTime as string),
          191
        )
      ).toBe(true)

      const changedTrack = makeEvent({ iracingTrackId: 202 })
      expect(
        hasEventMetadataChanged(
          existing,
          changedTrack,
          new Date(changedTrack.startTime),
          new Date(changedTrack.endTime as string),
          202
        )
      ).toBe(true)

      expect(
        hasEventMetadataChanged(
          existing,
          makeEvent(),
          new Date('2026-01-17T13:00:00.000Z'),
          new Date(event.endTime as string),
          191
        )
      ).toBe(true)

      expect(
        hasEventMetadataChanged(
          existing,
          makeEvent(),
          new Date(event.startTime),
          new Date('2026-01-18T13:00:00.000Z'),
          191
        )
      ).toBe(true)

      expect(
        hasEventMetadataChanged(
          makeEventSnapshot({ endTime: undefined }),
          makeEvent(),
          new Date(event.startTime),
          new Date(event.endTime as string),
          191
        )
      ).toBe(true)
    })
  })

  describe('hasRacerStatsChanged', () => {
    it('returns false when stats match (including zero and NaN irating normalized to 0)', () => {
      expect(hasRacerStatsChanged(makeStatsSnapshot(), makeLicense())).toBe(false)
      expect(
        hasRacerStatsChanged(makeStatsSnapshot({ irating: 0 }), makeLicense({ irating: 0 }))
      ).toBe(false)
      expect(
        hasRacerStatsChanged(
          makeStatsSnapshot({ irating: 0 }),
          makeLicense({ irating: Number.NaN })
        )
      ).toBe(false)
    })

    it('detects changes across license fields', () => {
      expect(hasRacerStatsChanged(makeStatsSnapshot(), makeLicense({ irating: 2600 }))).toBe(true)
      expect(hasRacerStatsChanged(makeStatsSnapshot(), makeLicense({ safetyRating: 3.46 }))).toBe(
        true
      )
      expect(hasRacerStatsChanged(makeStatsSnapshot(), makeLicense({ groupId: 3 }))).toBe(true)
      expect(hasRacerStatsChanged(makeStatsSnapshot(), makeLicense({ mprNumRaces: 9 }))).toBe(true)
    })
  })

  describe('haveTeamRolesChanged', () => {
    it('returns false when roles match regardless of order', () => {
      expect(
        haveTeamRolesChanged(
          [
            { teamMemberId: 'm2', isOwner: false, isAdmin: true },
            { teamMemberId: 'm1', isOwner: true, isAdmin: false },
          ],
          [
            { teamMemberId: 'm1', isOwner: true, isAdmin: false },
            { teamMemberId: 'm2', isOwner: false, isAdmin: true },
          ]
        )
      ).toBe(false)
    })

    it('returns true when roles are missing, different length, mismatched IDs, or flags differ', () => {
      expect(haveTeamRolesChanged(undefined, [])).toBe(true)
      expect(
        haveTeamRolesChanged([{ teamMemberId: 'm1', isOwner: true, isAdmin: false }], [])
      ).toBe(true)
      expect(
        haveTeamRolesChanged(
          [{ teamMemberId: 'm1', isOwner: true, isAdmin: false }],
          [{ teamMemberId: 'm1', isOwner: true, isAdmin: true }]
        )
      ).toBe(true)
      expect(
        haveTeamRolesChanged(
          [{ teamMemberId: 'm1', isOwner: true, isAdmin: false }],
          [{ teamMemberId: 'm1', isOwner: false, isAdmin: false }]
        )
      ).toBe(true)
      expect(
        haveTeamRolesChanged(
          [{ teamMemberId: 'm1', isOwner: true, isAdmin: false }],
          [{ teamMemberId: 'm2', isOwner: true, isAdmin: false }]
        )
      ).toBe(true)
    })
  })

  describe('buildUsersByCustomerId', () => {
    it('skips null customer IDs and groups multiple users sharing a customer ID', () => {
      const map = buildUsersByCustomerId([
        { id: 'u1', iracingCustomerId: 12345 },
        { id: 'u2', iracingCustomerId: null },
        { id: 'u3', iracingCustomerId: 12345 },
        { id: 'u4', iracingCustomerId: 67890 },
      ])
      expect(map.get(12345)).toEqual(['u1', 'u3'])
      expect(map.get(67890)).toEqual(['u4'])
      expect(map.size).toBe(2)
    })
  })

  describe('planCarClassSync & reconcileCreatedCarClasses', () => {
    it('deduplicates by carClassId with last-entry-wins, preserves aliases, and splits create/update/unchanged', () => {
      const incoming: IRacingCarClass[] = [
        { carClassId: 1, name: 'GT3 Old', shortName: 'GT3O' },
        { carClassId: 1, name: 'GT3 Class', shortName: 'GT3' }, // wins
        { carClassId: 2, name: 'LMP2 Class', shortName: 'LMP2' },
        { carClassId: 3, name: 'GTP New', shortName: 'GTP' },
      ]
      const existing = [
        { id: 'cc-1', externalId: 1, name: 'GT3 Class', shortName: 'GT3', alias: 'GT3 Custom' },
        { id: 'cc-2', externalId: 2, name: 'LMP2 Old', shortName: 'LMP2O', alias: 'P2 Alias' },
      ]

      const plan = planCarClassSync(incoming, existing)

      expect(plan.unchangedCount).toBe(1)
      expect(plan.carClassMap.get(1)).toBe('cc-1')
      expect(plan.carClassNameByExternalId.get(1)).toBe('GT3 Custom')
      expect(plan.carClassNameByExternalId.get(2)).toBe('P2 Alias')
      expect(plan.carClassNameByExternalId.get(3)).toBe('GTP')
      expect(plan.toUpdate).toEqual([{ carClassId: 2, name: 'LMP2 Class', shortName: 'LMP2' }])
      expect(plan.toCreate).toEqual([{ carClassId: 3, name: 'GTP New', shortName: 'GTP' }])
    })

    it('detects single-field name-only and shortName-only car class diffs', () => {
      const plan = planCarClassSync(
        [
          { carClassId: 1, name: 'GT3 Renamed', shortName: 'GT3' },
          { carClassId: 2, name: 'LMP2 Class', shortName: 'P2' },
        ],
        [
          { id: 'cc-1', externalId: 1, name: 'GT3 Class', shortName: 'GT3', alias: null },
          { id: 'cc-2', externalId: 2, name: 'LMP2 Class', shortName: 'LMP2', alias: null },
        ]
      )
      expect(plan.unchangedCount).toBe(0)
      expect(plan.toCreate).toEqual([])
      expect(plan.toUpdate.map((c) => c.carClassId)).toEqual([1, 2])
    })

    it('reconciles created car classes, moving missing, name-stale, or shortName-stale rows to toUpdate while preserving aliases', () => {
      const toCreate: IRacingCarClass[] = [
        { carClassId: 10, name: 'Fresh Class', shortName: 'FRSH' },
        { carClassId: 11, name: 'Updated Class', shortName: 'UPD' },
        { carClassId: 12, name: 'Short Diff', shortName: 'NEW' },
        { carClassId: 13, name: 'Missing Class', shortName: 'MISS' },
      ]
      const createdRows = [
        { id: 'cc-10', externalId: 10, name: 'Fresh Class', shortName: 'FRSH', alias: 'Fresh!' },
        { id: 'cc-11', externalId: 11, name: 'Stale Name', shortName: 'UPD', alias: 'Keep Me' },
        { id: 'cc-12', externalId: 12, name: 'Short Diff', shortName: 'OLD', alias: null },
      ]

      const reconciled = reconcileCreatedCarClasses(
        toCreate,
        createdRows,
        new Map([[1, 'cc-1']]),
        new Map([[1, 'Existing']]),
        [{ carClassId: 2, name: 'Preexisting Update', shortName: 'PRE' }]
      )

      expect(reconciled.createdCount).toBe(1)
      expect(reconciled.carClassMap.get(1)).toBe('cc-1')
      expect(reconciled.carClassMap.get(10)).toBe('cc-10')
      expect(reconciled.carClassMap.has(11)).toBe(false)
      expect(reconciled.carClassMap.has(12)).toBe(false)
      expect(reconciled.carClassNameByExternalId.get(10)).toBe('Fresh!')
      expect(reconciled.carClassNameByExternalId.get(11)).toBe('Keep Me')
      expect(reconciled.toUpdate.map((c) => c.carClassId)).toEqual([2, 11, 12, 13])
    })
  })

  describe('planTeamMemberRecordsSync & reconcileCreatedTeamMembers', () => {
    it('deduplicates by custId (last-entry-wins) and categorizes create/update/unchanged', () => {
      const plan = planTeamMemberRecordsSync(
        [
          { custId: 100, displayName: 'Old Name' },
          { custId: 100, displayName: 'Alice' }, // wins
          { custId: 200, displayName: 'Bob Renamed' },
          { custId: 300, displayName: 'Charlie' },
        ],
        [
          { id: 'tm-100', custId: 100, displayName: 'Alice' },
          { id: 'tm-200', custId: 200, displayName: 'Bob' },
        ]
      )

      expect(plan.resolvedByCustId.get(100)).toEqual({
        id: 'tm-100',
        custId: 100,
        displayName: 'Alice',
      })
      expect(plan.toUpdate).toEqual([{ custId: 200, displayName: 'Bob Renamed' }])
      expect(plan.toCreate).toEqual([{ custId: 300, displayName: 'Charlie' }])
    })

    it('reconciles created team members and routes missing or stale rows to toUpdate', () => {
      const reconciled = reconcileCreatedTeamMembers(
        [
          { custId: 300, displayName: 'Charlie' },
          { custId: 301, displayName: 'Dana New' },
          { custId: 302, displayName: 'Eve Missing' },
        ],
        [
          { id: 'tm-300', custId: 300, displayName: 'Charlie' },
          { id: 'tm-301', custId: 301, displayName: 'Dana Stale' },
        ],
        new Map<number, TeamMemberRecord>([
          [100, { id: 'tm-100', custId: 100, displayName: 'Alice' }],
        ]),
        [{ custId: 200, displayName: 'Bob Renamed' }]
      )

      expect(reconciled.resolvedByCustId.get(100)?.id).toBe('tm-100')
      expect(reconciled.resolvedByCustId.get(300)?.id).toBe('tm-300')
      expect(reconciled.resolvedByCustId.has(301)).toBe(false)
      expect(reconciled.toUpdate.map((m) => m.custId)).toEqual([200, 301, 302])
    })
  })

  describe('planTeamMembershipDiff', () => {
    it('returns hasChanges=false when teamMembers, enrolled users, and roles match (including negative team IDs)', () => {
      const members: IRacingTeamMember[] = [
        { custId: 10, displayName: 'Owner', owner: true, admin: false },
        { custId: 20, displayName: 'Driver', owner: false, admin: true },
      ]
      const teamMemberByCustId = new Map<number, TeamMemberRecord>([
        [10, { id: 'tm-10', custId: 10, displayName: 'Owner' }],
        [20, { id: 'tm-20', custId: 20, displayName: 'Driver' }],
      ])
      const usersByCustId = new Map<number, string[]>([[10, ['u-10']]])

      const plan = planTeamMembershipDiff('team-neg', members, teamMemberByCustId, usersByCustId, {
        id: 'team-neg',
        iracingTeamId: -330963,
        teamMembers: [{ id: 'tm-20' }, { id: 'tm-10' }],
        members: [{ id: 'u-10' }],
        roles: [
          { teamMemberId: 'tm-10', isOwner: true, isAdmin: false },
          { teamMemberId: 'tm-20', isOwner: false, isAdmin: true },
        ],
      })

      expect(plan.hasChanges).toBe(false)
      expect(plan.teamMembersChanged).toBe(false)
      expect(plan.enrolledUsersChanged).toBe(false)
      expect(plan.rolesChanged).toBe(false)
      expect(plan.memberCount).toBe(2)
    })

    it('detects teamMembersChanged-only diff', () => {
      const members: IRacingTeamMember[] = [
        { custId: 10, displayName: 'Owner', owner: true, admin: false },
      ]
      const teamMemberByCustId = new Map<number, TeamMemberRecord>([
        [10, { id: 'tm-10', custId: 10, displayName: 'Owner' }],
      ])
      const plan = planTeamMembershipDiff(
        'team-1',
        members,
        teamMemberByCustId,
        new Map([[10, ['u-10']]]),
        {
          id: 'team-1',
          iracingTeamId: -100,
          teamMembers: [{ id: 'tm-old' }],
          members: [{ id: 'u-10' }],
          roles: [{ teamMemberId: 'tm-10', isOwner: true, isAdmin: false }],
        }
      )

      expect(plan.teamMembersChanged).toBe(true)
      expect(plan.enrolledUsersChanged).toBe(false)
      expect(plan.rolesChanged).toBe(false)
      expect(plan.hasChanges).toBe(true)
    })

    it('detects enrolledUsersChanged-only diff and skips unresolved TeamMember records', () => {
      const members: IRacingTeamMember[] = [
        { custId: 10, displayName: 'Owner', owner: true, admin: false },
        { custId: 99, displayName: 'Unresolved', owner: false, admin: false },
      ]
      const teamMemberByCustId = new Map<number, TeamMemberRecord>([
        [10, { id: 'tm-10', custId: 10, displayName: 'Owner' }],
      ])
      const plan = planTeamMembershipDiff(
        'team-1',
        members,
        teamMemberByCustId,
        new Map([
          [10, ['u-10']],
          [99, ['u-99']],
        ]),
        {
          id: 'team-1',
          iracingTeamId: -100,
          teamMembers: [{ id: 'tm-10' }],
          members: [{ id: 'u-10' }],
          roles: [{ teamMemberId: 'tm-10', isOwner: true, isAdmin: false }],
        }
      )

      expect(plan.memberCount).toBe(2)
      expect(plan.desiredTeamMemberIds).toEqual(['tm-10'])
      expect(plan.desiredUserIds).toEqual(['u-10', 'u-99'])
      expect(plan.teamMembersChanged).toBe(false)
      expect(plan.enrolledUsersChanged).toBe(true)
      expect(plan.rolesChanged).toBe(false)
      expect(plan.hasChanges).toBe(true)
    })

    it('detects rolesChanged-only diff', () => {
      const members: IRacingTeamMember[] = [
        { custId: 10, displayName: 'Owner', owner: true, admin: true },
      ]
      const teamMemberByCustId = new Map<number, TeamMemberRecord>([
        [10, { id: 'tm-10', custId: 10, displayName: 'Owner' }],
      ])
      const plan = planTeamMembershipDiff(
        'team-1',
        members,
        teamMemberByCustId,
        new Map([[10, ['u-10']]]),
        {
          id: 'team-1',
          iracingTeamId: -100,
          teamMembers: [{ id: 'tm-10' }],
          members: [{ id: 'u-10' }],
          roles: [{ teamMemberId: 'tm-10', isOwner: true, isAdmin: false }],
        }
      )

      expect(plan.teamMembersChanged).toBe(false)
      expect(plan.enrolledUsersChanged).toBe(false)
      expect(plan.rolesChanged).toBe(true)
      expect(plan.hasChanges).toBe(true)
    })

    it('handles undefined existingTeam, omitted owner/admin flags, duplicate userIds across custIds, and empty uniqueMembers', () => {
      const members: IRacingTeamMember[] = [
        { custId: 10, displayName: 'Driver A' },
        { custId: 20, displayName: 'Driver B' },
      ]
      const teamMemberByCustId = new Map<number, TeamMemberRecord>([
        [10, { id: 'tm-10', custId: 10, displayName: 'Driver A' }],
        [20, { id: 'tm-20', custId: 20, displayName: 'Driver B' }],
      ])
      const usersByCustId = new Map<number, string[]>([
        [10, ['u-shared', 'u-10']],
        [20, ['u-shared']],
      ])

      const newTeamPlan = planTeamMembershipDiff(
        'team-new',
        members,
        teamMemberByCustId,
        usersByCustId
      )
      expect(newTeamPlan.hasChanges).toBe(true)
      expect(newTeamPlan.teamMembersChanged).toBe(true)
      expect(newTeamPlan.enrolledUsersChanged).toBe(true)
      expect(newTeamPlan.rolesChanged).toBe(true)
      expect(newTeamPlan.desiredUserIds).toEqual(['u-shared', 'u-10'])
      expect(newTeamPlan.desiredRoles).toEqual([
        { teamMemberId: 'tm-10', teamId: 'team-new', isOwner: false, isAdmin: false },
        { teamMemberId: 'tm-20', teamId: 'team-new', isOwner: false, isAdmin: false },
      ])

      const emptyPlan = planTeamMembershipDiff(
        'team-empty',
        [],
        teamMemberByCustId,
        usersByCustId,
        {
          id: 'team-empty',
          iracingTeamId: -200,
          teamMembers: [],
          members: [],
          roles: [],
        }
      )
      expect(emptyPlan.memberCount).toBe(0)
      expect(emptyPlan.desiredTeamMemberIds).toEqual([])
      expect(emptyPlan.desiredUserIds).toEqual([])
      expect(emptyPlan.desiredRoles).toEqual([])
      expect(emptyPlan.hasChanges).toBe(false)
    })
  })

  describe('planUserStatsSync', () => {
    it('returns hasChanges=false when display name and all licenses match', () => {
      const plan = planUserStatsSync(
        'Nathan Perkins',
        'Nathan Perkins',
        [makeLicense()],
        new Map([[5, makeStatsSnapshot()]])
      )
      expect(plan.shouldUpdateName).toBe(false)
      expect(plan.changedLicenses).toEqual([])
      expect(plan.totalLicenses).toBe(1)
      expect(plan.hasChanges).toBe(false)
    })

    it('updates name when existingIracingName is undefined and flags only new or changed licenses', () => {
      const changedLic = makeLicense({ categoryId: 2, category: 'oval', irating: 1800 })
      const plan = planUserStatsSync(
        'Nathan Perkins',
        undefined,
        [makeLicense(), changedLic],
        new Map([[5, makeStatsSnapshot()]])
      )
      expect(plan.shouldUpdateName).toBe(true)
      expect(plan.changedLicenses).toEqual([changedLic])
      expect(plan.totalLicenses).toBe(2)
      expect(plan.hasChanges).toBe(true)
    })

    it('handles existingIracingName: null, name-only change, and empty licenses array', () => {
      const fromNull = planUserStatsSync('Nathan Perkins', null, [], new Map())
      expect(fromNull.shouldUpdateName).toBe(true)
      expect(fromNull.changedLicenses).toEqual([])
      expect(fromNull.totalLicenses).toBe(0)
      expect(fromNull.hasChanges).toBe(true)

      const nameOnly = planUserStatsSync(
        'Nathan New',
        'Nathan Old',
        [makeLicense()],
        new Map([[5, makeStatsSnapshot()]])
      )
      expect(nameOnly.shouldUpdateName).toBe(true)
      expect(nameOnly.changedLicenses).toEqual([])
      expect(nameOnly.hasChanges).toBe(true)

      const emptyNoop = planUserStatsSync('Nathan Perkins', 'Nathan Perkins', [], new Map())
      expect(emptyNoop.shouldUpdateName).toBe(false)
      expect(emptyNoop.changedLicenses).toEqual([])
      expect(emptyNoop.totalLicenses).toBe(0)
      expect(emptyNoop.hasChanges).toBe(false)
    })
  })

  describe('planTeamSyncCooldown', () => {
    const cooldownMs = 2 * 60 * 1000
    const base = Date.parse('2026-06-01T12:00:00.000Z')

    it('allows sync when never completed before or when cooldownMs is 0', () => {
      expect(planTeamSyncCooldown(base, null, cooldownMs)).toEqual({ skip: false })
      expect(planTeamSyncCooldown(base, base, 0)).toEqual({ skip: false })
    })

    it('skips at elapsedMs === 0 and with rounded-up retryAfterSeconds while inside cooldown', () => {
      expect(planTeamSyncCooldown(base, base, cooldownMs)).toEqual({
        skip: true,
        retryAfterSeconds: 120,
        lastSyncedAt: '2026-06-01T12:00:00.000Z',
      })

      const decision = planTeamSyncCooldown(base + 119_200, base, cooldownMs)
      expect(decision).toEqual({
        skip: true,
        retryAfterSeconds: 1,
        lastSyncedAt: '2026-06-01T12:00:00.000Z',
      })

      const half = planTeamSyncCooldown(base + 60_500, base, cooldownMs)
      expect(half).toEqual({
        skip: true,
        retryAfterSeconds: 60,
        lastSyncedAt: '2026-06-01T12:00:00.000Z',
      })
    })

    it('allows sync when cooldown expired or clock skewed backwards (elapsedMs < 0)', () => {
      expect(planTeamSyncCooldown(base + cooldownMs, base, cooldownMs)).toEqual({ skip: false })
      expect(planTeamSyncCooldown(base + cooldownMs + 1, base, cooldownMs)).toEqual({ skip: false })
      expect(planTeamSyncCooldown(base - 5_000, base, cooldownMs)).toEqual({ skip: false })
    })
  })
})
