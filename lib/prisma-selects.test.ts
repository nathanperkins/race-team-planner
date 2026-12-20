import { describe, expect, it } from 'vitest'
import {
  CAR_CLASS_DISPLAY_SELECT,
  EVENT_DISPLAY_METADATA_SELECT,
  RACE_WITH_TEAMS_SELECT,
  TEAM_LABEL_SELECT,
  TEAM_SUMMARY_SELECT,
  USER_ACCOUNTS_PROVIDER_SELECT,
  USER_DISCORD_ACCOUNTS_SELECT,
} from './prisma-selects'

const FORBIDDEN_OAUTH_FIELDS = [
  'access_token',
  'refresh_token',
  'id_token',
  'expires_at',
  'token_type',
  'scope',
  'session_state',
] as const

describe('prisma-selects projections', () => {
  it('defines expected display projections for car classes and teams', () => {
    expect(CAR_CLASS_DISPLAY_SELECT).toEqual({
      id: true,
      name: true,
      shortName: true,
      alias: true,
    })

    expect(TEAM_LABEL_SELECT).toEqual({
      id: true,
      name: true,
      alias: true,
    })

    expect(TEAM_SUMMARY_SELECT).toEqual({
      id: true,
      name: true,
      alias: true,
      iracingTeamId: true,
      isManualPlaceholder: true,
    })
  })

  it('never selects OAuth token or metadata fields in account projections', () => {
    expect(USER_DISCORD_ACCOUNTS_SELECT).toEqual({
      where: { provider: 'discord' },
      select: { providerAccountId: true },
    })

    expect(USER_ACCOUNTS_PROVIDER_SELECT).toEqual({
      select: { provider: true, providerAccountId: true },
    })

    const discordSelectKeys = Object.keys(USER_DISCORD_ACCOUNTS_SELECT.select)
    const providerSelectKeys = Object.keys(USER_ACCOUNTS_PROVIDER_SELECT.select)
    const nestedRaceAccountKeys = Object.keys(
      RACE_WITH_TEAMS_SELECT.registrations.select.user.select.accounts.select
    )

    for (const field of FORBIDDEN_OAUTH_FIELDS) {
      expect(discordSelectKeys).not.toContain(field)
      expect(providerSelectKeys).not.toContain(field)
      expect(nestedRaceAccountKeys).not.toContain(field)
    }
  })

  it('defines event display metadata and composes it into RACE_WITH_TEAMS_SELECT', () => {
    expect(EVENT_DISPLAY_METADATA_SELECT).toEqual({
      id: true,
      name: true,
      track: true,
      trackConfig: true,
      durationMins: true,
      tempValue: true,
      precipChance: true,
      sportingRuleset: true,
      carClasses: { select: CAR_CLASS_DISPLAY_SELECT },
      customCarClasses: true,
    })

    expect(RACE_WITH_TEAMS_SELECT.raceTeams.select.team.select).toBe(TEAM_LABEL_SELECT)
    expect(RACE_WITH_TEAMS_SELECT.raceTeams.select.carClass.select).toBe(CAR_CLASS_DISPLAY_SELECT)
    expect(RACE_WITH_TEAMS_SELECT.registrations.select.team.select).toBe(TEAM_LABEL_SELECT)
    expect(RACE_WITH_TEAMS_SELECT.registrations.select.carClass.select).toBe(
      CAR_CLASS_DISPLAY_SELECT
    )
    expect(RACE_WITH_TEAMS_SELECT.registrations.select.user.select.accounts).toBe(
      USER_ACCOUNTS_PROVIDER_SELECT
    )
    expect(RACE_WITH_TEAMS_SELECT.event.select).toEqual({
      ...EVENT_DISPLAY_METADATA_SELECT,
      discordTeamsThreadId: true,
      discordMainMessageId: true,
      discordTeamThreads: true,
    })
  })

  it('excludes sensitive user fields from RACE_WITH_TEAMS_SELECT', () => {
    const userSelectKeys = Object.keys(RACE_WITH_TEAMS_SELECT.registrations.select.user.select)

    for (const field of [
      'email',
      'emailVerified',
      'role',
      'iracingCustomerId',
      'expectationsVersion',
    ]) {
      expect(userSelectKeys).not.toContain(field)
    }
  })
})
