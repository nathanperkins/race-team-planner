import { describe, expect, it } from 'vitest'
import {
  buildRosterChangesFromTeamChangeDetails,
  buildTeamChangeDetails,
  buildTeamChangeSummary,
} from './team-change-summary'

// Regression tests for GitHub issue #133:
// When a new driver was added as unassigned (no previous snapshot),
// buildTeamChangeDetails returned early without creating a change record.
// This caused the team picker confirmation dialog to show "No changes detected"
// and prevented Discord notifications from firing.
describe('buildTeamChangeDetails - new unassigned registration (issue #133)', () => {
  it('detects new unassigned driver as an added change', () => {
    const details = buildTeamChangeDetails({
      originalRecords: [],
      pendingRecords: [
        { id: 'reg-1', driverName: 'User 1', teamId: null, teamName: null, carClassName: 'GT3' },
      ],
      teamNameById: new Map(),
    })

    expect(details).toHaveLength(1)
    expect(details[0]).toMatchObject({
      type: 'added',
      driverName: 'User 1',
      toTeamId: null,
      toTeamName: 'Unassigned',
      destructive: false,
    })
  })

  it('shows new unassigned driver in buildTeamChangeSummary teamChanges', () => {
    const summary = buildTeamChangeSummary({
      originalRecords: [],
      pendingRecords: [
        { id: 'reg-1', driverName: 'User 1', teamId: null, teamName: null, carClassName: 'GT3' },
      ],
      existingThreads: null,
      teamNameById: new Map(),
      newlyFormedTeamNames: [],
    })

    // Should NOT say "No changes detected"
    expect(
      summary.teamChanges.length === 0 &&
        summary.newlyFormedTeams.length === 0 &&
        summary.destructiveChanges.length === 0 &&
        summary.discordThreadsToCreate.length === 0
    ).toBe(false)
    // Should mention the driver name in teamChanges
    expect(summary.teamChanges.some((line) => line.includes('User 1'))).toBe(true)
  })
})

describe('buildTeamChangeSummary', () => {
  it('includes dropped unassigned drivers as destructive changes', () => {
    const summary = buildTeamChangeSummary({
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Steven',
          teamId: null,
          teamName: null,
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [],
      existingThreads: null,
      teamNameById: new Map(),
      newlyFormedTeamNames: [],
    })

    expect(summary.destructiveChanges).toContain('Dropped Steven from Unassigned.')
  })

  it('builds roster changes from the same detail set', () => {
    const teamNameById = new Map([
      ['team-1', 'Carbon'],
      ['team-2', 'Cobalt'],
    ])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Steven',
          teamId: null,
          teamName: null,
          carClassName: 'GT3',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Steven',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassName: 'GT3',
        },
      ],
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)

    expect(rosterChanges).toEqual(
      expect.arrayContaining([
        { type: 'added', driverName: 'Steven', teamName: 'Carbon' },
        { type: 'moved', driverName: 'Bob', fromTeam: 'Carbon', toTeam: 'Cobalt' },
      ])
    )
  })

  it('unassigning a driver from a team produces unassigned detail and roster change', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        { id: 'reg-1', driverName: 'Alice', teamId: null, teamName: null, carClassName: 'GT3' },
      ],
    })

    expect(details).toHaveLength(1)
    expect(details[0]).toMatchObject({
      type: 'unassigned',
      driverName: 'Alice',
      fromTeamName: 'Carbon',
      destructive: true,
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)
    expect(rosterChanges).toEqual([{ type: 'unassigned', driverName: 'Alice', fromTeam: 'Carbon' }])
  })

  it('removing a driver entirely from the race produces dropped detail and roster change', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [],
    })

    expect(details).toHaveLength(1)
    expect(details[0]).toMatchObject({
      type: 'dropped',
      driverName: 'Bob',
      fromTeamName: 'Carbon',
      fromCarClassName: 'GT3',
      destructive: true,
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)
    expect(rosterChanges).toEqual([
      {
        type: 'dropped',
        driverName: 'Bob',
        fromTeam: 'Carbon',
        carClassName: 'GT3',
        stillRegisteredCount: 0,
      },
    ])
  })

  it('omits Unknown fallback carClassName when building dropped roster changes', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'Unknown',
        },
      ],
      pendingRecords: [],
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)
    expect(rosterChanges).toEqual([
      {
        type: 'dropped',
        driverName: 'Bob',
        fromTeam: 'Carbon',
        stillRegisteredCount: 0,
      },
    ])
  })

  it('populates stillRegisteredCount from options when building dropped roster changes', () => {
    const teamNameById = new Map<string, string>()
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: null,
          teamName: null,
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [],
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details, {
      stillRegisteredCountByRegistrationId: new Map([['reg-1', 2]]),
    })
    expect(rosterChanges).toEqual([
      {
        type: 'dropped',
        driverName: 'Alice',
        fromTeam: 'Unassigned',
        carClassName: 'GT3',
        stillRegisteredCount: 2,
      },
    ])
  })

  it('groups team class changes with affected drivers', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'LMP2',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GTP',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GTP',
        },
      ],
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)
    expect(rosterChanges).toContainEqual({
      type: 'teamClassChanged',
      teamName: 'Carbon',
      fromClass: 'LMP2',
      toClass: 'GTP',
      drivers: ['Alice', 'Bob'],
    })
  })

  it('does not emit team_class_changed or class_changed when only carClassName changes due to alias edit (same carClassId)', () => {
    const teamNameById = new Map([
      ['team-1', 'Carbon'],
      ['team-2', 'Cobalt'],
    ])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        // Stable team (Carbon): same members, same carClassId, renamed display via alias
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'Dallara P217',
        },
        // Non-stable team (Cobalt): existing driver has same carClassId with new alias, plus new driver added
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-gt3',
          carClassName: 'GT3 Class',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
        {
          id: 'reg-3',
          driverName: 'Charlie',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      ],
    })

    expect(
      details.filter((d) => d.type === 'team_class_changed' || d.type === 'class_changed')
    ).toEqual([])
    expect(details).toHaveLength(1)
    expect(details[0]).toMatchObject({
      type: 'added',
      driverName: 'Charlie',
      toTeamName: 'Cobalt',
    })

    const rosterChanges = buildRosterChangesFromTeamChangeDetails(details)
    expect(rosterChanges).toEqual([{ type: 'added', driverName: 'Charlie', teamName: 'Cobalt' }])
  })

  it('emits team_class_changed and class_changed when carClassId actually changes', () => {
    const teamNameById = new Map([
      ['team-1', 'Carbon'],
      ['team-2', 'Cobalt'],
    ])
    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gtp',
          carClassName: 'GTP',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-3',
          driverName: 'Charlie',
          teamId: 'team-2',
          teamName: 'Cobalt',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
      ],
    })

    expect(details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'team_class_changed',
          toTeamName: 'Carbon',
          fromCarClassName: 'LMP2',
          toCarClassName: 'GTP',
        }),
        expect.objectContaining({
          type: 'class_changed',
          driverName: 'Bob',
          toTeamName: 'Cobalt',
          fromCarClassName: 'GT3',
          toCarClassName: 'LMP2',
        }),
      ])
    )
  })

  it('falls back to carClassName comparison for legacy records without carClassId', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])

    const unchangedDetails = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      ],
    })
    expect(unchangedDetails).toEqual([])

    const changedDetails = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
      ],
    })
    expect(changedDetails).toHaveLength(1)
    expect(changedDetails[0]).toMatchObject({
      type: 'team_class_changed',
      fromCarClassName: 'GT3',
      toCarClassName: 'LMP2',
    })
  })

  it('falls back to carClassName comparison for mixed carClassId presence on non-stable teams', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])

    const unchangedDetails = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gt3',
          carClassName: 'GT3',
        },
      ],
    })
    expect(unchangedDetails.filter((d) => d.type === 'class_changed')).toEqual([])

    const changedDetails = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
      ],
    })
    expect(changedDetails).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'class_changed',
          driverName: 'Alice',
          fromCarClassName: 'GT3',
          toCarClassName: 'LMP2',
        }),
      ])
    )
  })

  it('emits team_class_changed when a stable team with multiple carClassIds sharing an alias changes to a new class', () => {
    const teamNameById = new Map([['team-1', 'Carbon']])

    const details = buildTeamChangeDetails({
      teamNameById,
      originalRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gt3-a',
          carClassName: 'GT3',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-gt3-b',
          carClassName: 'GT3',
        },
      ],
      pendingRecords: [
        {
          id: 'reg-1',
          driverName: 'Alice',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
        {
          id: 'reg-2',
          driverName: 'Bob',
          teamId: 'team-1',
          teamName: 'Carbon',
          carClassId: 'cc-lmp2',
          carClassName: 'LMP2',
        },
      ],
    })

    expect(details).toHaveLength(1)
    expect(details[0]).toMatchObject({
      type: 'team_class_changed',
      fromTeamName: 'Carbon',
      toTeamName: 'Carbon',
      fromCarClassName: 'GT3',
      toCarClassName: 'LMP2',
      drivers: ['Alice', 'Bob'],
    })
  })
})
