export {
  findBotMessageInThread,
  upsertThreadMessage,
  type DiscordThreadActionStatus,
  type TeamThreadResult,
  type UpsertThreadMessageResult,
} from './discord/client'

export {
  GuildMembershipStatus,
  checkGuildMembership,
  verifyAdminRoles,
  verifyBotToken,
  verifyEventsForum,
  verifyGuildAccess,
  verifyNotificationsChannel,
  type GuildMembershipResult,
} from './discord/verification'

export {
  postRosterChangeNotifications,
  sendEventSpotlightNotification,
  sendNewEventsNotification,
  sendOnboardingNotification,
  sendRaceResultNotification,
  sendRegistrationNotification,
  sendWeeklyScheduleNotification,
} from './discord/notifications'

export {
  addUsersToThread,
  archiveAndLockDiscordThread,
  createOrUpdateEventThread,
  createOrUpdateTeamThread,
  postSilentThreadMessage,
  refreshAllTeamThreads,
  renameDiscordThread,
  sendTeamThreadStrategyLinkNotification,
} from './discord/threads'

export {
  buildDiscordAppLink,
  buildDiscordWebLink,
  buildMainEventThreadButton,
  buildViewEventButton,
  parseDiscordErrorBody,
} from './discord-utils'
