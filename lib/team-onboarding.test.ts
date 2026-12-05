import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockTeamFindMany = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    team: {
      findMany: (...args: unknown[]) => mockTeamFindMany(...args),
    },
  },
}))

import {
  buildTeamInviteRequestMessage,
  formatCooldownDuration,
  getMissingRequiredTeamsForUser,
  getTeamDisplayName,
  getUserTeamMembershipOverview,
  IRACING_MY_TEAMS_URL,
} from './team-onboarding'

describe('team-onboarding helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('getTeamDisplayName', () => {
    it('prefers trimmed alias over official name', () => {
      expect(getTeamDisplayName({ name: 'SRG Endurance Official', alias: '  SRG GT3  ' })).toBe(
        'SRG GT3'
      )
    })

    it('falls back to official name when alias is blank or null', () => {
      expect(getTeamDisplayName({ name: 'SRG Endurance', alias: '   ' })).toBe('SRG Endurance')
      expect(getTeamDisplayName({ name: 'SRG Endurance', alias: null })).toBe('SRG Endurance')
    })
  })

  describe('IRACING_MY_TEAMS_URL', () => {
    it('points to the iRacing My Teams web page', () => {
      expect(IRACING_MY_TEAMS_URL).toBe('https://members-ng.iracing.com/web/racing/teams/my-teams')
    })
  })

  describe('buildTeamInviteRequestMessage', () => {
    it('formats a public Discord message for a single missing team with iRacing name and My Teams URL', () => {
      const msg = buildTeamInviteRequestMessage({
        iracingCustomerId: 123456,
        iracingName: 'Alex Driver',
        missingTeams: [{ id: 't1', name: 'SRG Main', iracingTeamId: -330963 }],
      })

      expect(msg).toBe(
        [
          'Hi admins! Could someone please invite me to the required iRacing team for onboarding?',
          '- iRacing Driver: Alex Driver (Customer ID: 123456)',
          '- Missing team:',
          '  - SRG Main',
          '- iRacing Teams: https://members-ng.iracing.com/web/racing/teams/my-teams',
        ].join('\n')
      )
    })

    it('formats a public Discord message for multiple missing teams without repeating the My Teams URL', () => {
      const msg = buildTeamInviteRequestMessage({
        iracingCustomerId: 654321,
        iracingName: null,
        missingTeams: [
          { id: 't1', name: 'SRG Main', iracingTeamId: -330963 },
          { id: 't2', name: 'SRG Endurance', iracingTeamId: -330964 },
        ],
      })

      expect(msg).toBe(
        [
          'Hi admins! Could someone please invite me to the required iRacing teams for onboarding?',
          '- iRacing Customer ID: 654321',
          '- Missing teams:',
          '  - SRG Main',
          '  - SRG Endurance',
          '- iRacing Teams: https://members-ng.iracing.com/web/racing/teams/my-teams',
        ].join('\n')
      )
      expect(
        msg.match(/https:\/\/members-ng\.iracing\.com\/web\/racing\/teams\/my-teams/g)
      ).toHaveLength(1)
    })

    it('still includes the My Teams URL when a team has no iracingTeamId', () => {
      const msg = buildTeamInviteRequestMessage({
        iracingCustomerId: 123456,
        missingTeams: [{ id: 't1', name: 'SRG Main' }],
      })

      expect(msg).toContain('  - SRG Main')
      expect(msg).toContain(
        '- iRacing Teams: https://members-ng.iracing.com/web/racing/teams/my-teams'
      )
    })
  })

  describe('formatCooldownDuration', () => {
    it('formats seconds-only, exact minutes, and minutes+seconds cleanly', () => {
      expect(formatCooldownDuration(0)).toBe('1s')
      expect(formatCooldownDuration(45)).toBe('45s')
      expect(formatCooldownDuration(60)).toBe('1m')
      expect(formatCooldownDuration(95)).toBe('1m 35s')
      expect(formatCooldownDuration(120)).toBe('2m')
    })
  })

  describe('getMissingRequiredTeamsForUser', () => {
    it('returns display names and iracingTeamId of required teams the user has not joined', async () => {
      mockTeamFindMany.mockResolvedValue([
        { id: 't1', name: 'Official Main Team', alias: 'Main Team', iracingTeamId: -330963 },
        { id: 't2', name: 'Endurance B', alias: null, iracingTeamId: -330964 },
      ])

      const result = await getMissingRequiredTeamsForUser('user-1')

      expect(mockTeamFindMany).toHaveBeenCalledWith({
        where: {
          requiredForOnboarding: true,
          members: { none: { id: 'user-1' } },
        },
        select: { id: true, name: true, alias: true, iracingTeamId: true },
        orderBy: { createdAt: 'asc' },
      })
      expect(result).toEqual([
        { id: 't1', name: 'Main Team', iracingTeamId: -330963 },
        { id: 't2', name: 'Endurance B', iracingTeamId: -330964 },
      ])
    })
  })

  describe('getUserTeamMembershipOverview', () => {
    it('splits required teams into joined vs missing and separates optional joined teams', async () => {
      mockTeamFindMany
        .mockResolvedValueOnce([
          { id: 'req-1', name: 'SRG Main Official', alias: 'SRG Main', iracingTeamId: -330963 },
          { id: 'req-2', name: 'SRG Endurance', alias: null, iracingTeamId: -330964 },
        ])
        .mockResolvedValueOnce([
          {
            id: 'req-1',
            name: 'SRG Main Official',
            alias: 'SRG Main',
            iracingTeamId: -330963,
            requiredForOnboarding: true,
          },
          {
            id: 'opt-1',
            name: 'SRG LMP2',
            alias: null,
            iracingTeamId: -330965,
            requiredForOnboarding: false,
          },
        ])

      const overview = await getUserTeamMembershipOverview('user-1')

      expect(overview).toEqual({
        requiredTeams: [
          { id: 'req-1', name: 'SRG Main', iracingTeamId: -330963, isMember: true },
          { id: 'req-2', name: 'SRG Endurance', iracingTeamId: -330964, isMember: false },
        ],
        missingRequiredTeams: [{ id: 'req-2', name: 'SRG Endurance', iracingTeamId: -330964 }],
        otherJoinedTeams: [{ id: 'opt-1', name: 'SRG LMP2', iracingTeamId: -330965 }],
      })
    })
  })
})
