export {
  DEFAULT_APP_BASE_URL,
  buildDiscordAppLink,
  buildDiscordLink,
  buildDiscordWebLink,
  buildHowToSignUpInstructions,
  buildIRacePlanButton,
  buildMainEventThreadButton,
  buildViewEventButton,
  chunkLines,
  formatISODate,
  formatMonthDay,
  formatSafeDiscordErrorMessage,
  getDiscordEmbedCharCount,
  isMobileUserAgent,
  isSafeDiscordId,
  isSafeHttpUrl,
  normalizeSeriesName,
  parseDiscordErrorBody,
  resolveAppBaseUrl,
  resolveDiscordHref,
  type DiscordEmbedLike,
} from './discord-utils/links'

export {
  buildEventThreadName,
  buildRosterChangesEmbed,
  buildStrategyLinkThreadNotification,
  buildTeamThreadButtons,
  buildTeamThreadEmbed,
  buildTeamThreadName,
  buildTeamsAssignedEmbeds,
  collectDiscordIds,
  formatMultiTimeslotTeamLines,
  formatTeamLines,
  resolveStrategyLinkChangeAction,
  resolveTeamThreadLabel,
  type RaceTimeslotData,
  type RosterChange,
  type StrategyLinkChangeAction,
  type StrategyLinkChangeSource,
  type StrategyLinkThreadNotificationData,
  type StrategyLinkThreadNotificationPayload,
  type TeamThreadEmbedData,
  type TeamsAssignedNotificationData,
} from './discord-utils/threads'

export {
  buildEventSpotlightButtons,
  buildEventSpotlightEmbed,
  buildNewEventEmbeds,
  buildWeeklyScheduleEmbeds,
  type EventSpotlightNotificationData,
  type NewEventNotificationData,
  type WeeklyScheduleEvent,
} from './discord-utils/schedule-and-events'

export {
  buildOnboardingEmbed,
  buildRegistrationComponentsV2,
  buildRegistrationEmbed,
  type OnboardingNotificationData,
  type RegistrationNotificationData,
} from './discord-utils/registrations'

export {
  buildRaceResultButtons,
  buildRaceResultEmbed,
  type RaceResultNotificationData,
  type RaceResultNotificationDriver,
} from './discord-utils/race-results'
