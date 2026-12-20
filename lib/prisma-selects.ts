import type { Prisma } from '@/lib/generated/prisma/client'

/** Car class fields required for display labels and badges. */
export const CAR_CLASS_DISPLAY_SELECT = {
  id: true,
  name: true,
  shortName: true,
  alias: true,
} as const satisfies Prisma.CarClassSelect

export type CarClassDisplayPayload = Prisma.CarClassGetPayload<{
  select: typeof CAR_CLASS_DISPLAY_SELECT
}>

/** Minimal team fields required for display labels and thread headers. */
export const TEAM_LABEL_SELECT = {
  id: true,
  name: true,
  alias: true,
} as const satisfies Prisma.TeamSelect

export type TeamLabelPayload = Prisma.TeamGetPayload<{
  select: typeof TEAM_LABEL_SELECT
}>

/** Team summary fields including iRacing linkage and placeholder metadata. */
export const TEAM_SUMMARY_SELECT = {
  id: true,
  name: true,
  alias: true,
  iracingTeamId: true,
  isManualPlaceholder: true,
} as const satisfies Prisma.TeamSelect

export type TeamSummaryPayload = Prisma.TeamGetPayload<{
  select: typeof TEAM_SUMMARY_SELECT
}>

/**
 * Projection for a user's Discord account ID only.
 * Never selects OAuth token or session metadata columns.
 */
export const USER_DISCORD_ACCOUNTS_SELECT = {
  where: { provider: 'discord' },
  select: { providerAccountId: true },
} as const satisfies Prisma.User$accountsArgs

/**
 * Projection for a user's linked provider identifiers only.
 * Never selects OAuth token or session metadata columns.
 */
export const USER_ACCOUNTS_PROVIDER_SELECT = {
  select: { provider: true, providerAccountId: true },
} as const satisfies Prisma.User$accountsArgs

/** Core event metadata fields shared by schedule cards and Discord embeds. */
export const EVENT_DISPLAY_METADATA_SELECT = {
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
} as const satisfies Prisma.EventSelect

export type EventDisplayMetadataPayload = Prisma.EventGetPayload<{
  select: typeof EVENT_DISPLAY_METADATA_SELECT
}>

/**
 * Canonical `Race` query projection for team rosters, Discord thread refreshes,
 * and `racesWithTeams` transformations.
 */
export const RACE_WITH_TEAMS_SELECT = {
  id: true,
  startTime: true,
  endTime: true,
  eventId: true,
  raceTeams: {
    select: {
      id: true,
      teamId: true,
      carClassId: true,
      discordThreadId: true,
      discordMainMessageId: true,
      iracePlanUrl: true,
      team: { select: TEAM_LABEL_SELECT },
      carClass: { select: CAR_CLASS_DISPLAY_SELECT },
    },
  },
  registrations: {
    select: {
      id: true,
      teamId: true,
      user: {
        select: {
          name: true,
          image: true,
          accounts: USER_ACCOUNTS_PROVIDER_SELECT,
          racerStats: { select: { categoryId: true, category: true, irating: true } },
        },
      },
      manualDriver: { select: { name: true, irating: true } },
      team: { select: TEAM_LABEL_SELECT },
      carClass: { select: CAR_CLASS_DISPLAY_SELECT },
    },
  },
  event: {
    select: {
      ...EVENT_DISPLAY_METADATA_SELECT,
      discordTeamsThreadId: true,
      discordMainMessageId: true,
      discordTeamThreads: true,
    },
  },
} as const satisfies Prisma.RaceSelect

export type RaceWithTeamsPayload = Prisma.RaceGetPayload<{
  select: typeof RACE_WITH_TEAMS_SELECT
}>
