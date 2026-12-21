import {
  DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH,
  buildDiscordWebLink,
  buildHowToSignUpInstructions,
  buildViewEventButton,
  clampDiscordText,
  formatOptionalEventDuration,
  type DiscordMessageComponent,
} from './links'

export interface RegistrationNotificationData {
  userName: string
  userAvatarUrl?: string
  eventName: string
  raceStartTime: Date
  durationMins?: number | null
  carClassId?: string
  carClassName: string
  eventUrl: string
  userGuideUrl?: string
  discordUser?: { id: string; name: string }
  otherRegisteredDrivers?: Array<{
    name: string
    carClassId?: string
    carClassName: string
    discordId?: string
  }>
  threadId: string
  guildId: string
  track?: string
  trackConfig?: string
}

export interface OnboardingNotificationData {
  userName: string
  userAvatarUrl?: string
  iracingCustomerId: string
  iracingName?: string
  profileUrl: string
  discordUser?: { id: string; name: string }
  missingRequiredTeams?: string[]
}

function buildRegisteredByClassGroups(
  entries: Array<{ name: string; carClassName: string; discordId?: string }>,
  maxDrivers = 16
) {
  const grouped = new Map<string, string[]>()

  entries.slice(0, maxDrivers).forEach((entry) => {
    const className = entry.carClassName || 'Unknown Class'
    const list = grouped.get(className) ?? []
    list.push(entry.discordId ? `<@${entry.discordId}>` : entry.name)
    grouped.set(className, list)
  })

  return {
    grouped,
    truncatedCount: Math.max(entries.length - maxDrivers, 0),
  }
}

function formatRegisteredByClass(
  entries: Array<{ name: string; carClassName: string; discordId?: string }>,
  maxDrivers = 16
): string {
  const { grouped, truncatedCount } = buildRegisteredByClassGroups(entries, maxDrivers)

  const lines: string[] = []
  grouped.forEach((drivers, className) => {
    lines.push(`**${className}**`)
    lines.push(...drivers)
  })

  if (truncatedCount > 0) {
    lines.push(`...and ${truncatedCount} more`)
  }

  return lines.length > 0 ? lines.join('\n') : 'No one else yet.'
}

export function buildRegistrationEmbed(
  data: RegistrationNotificationData,
  appTitle: string,
  options?: {
    includeRegisteredDrivers?: boolean
    includeViewEventLink?: boolean
    includeDiscussionLink?: boolean
    includeHowToSignUp?: boolean
  }
) {
  const unixTimestamp = Math.floor(data.raceStartTime.getTime() / 1000)
  const discordTimestamp = `<t:${unixTimestamp}:F>`
  const durationLabel = formatOptionalEventDuration(data.durationMins)

  const threadUrl = buildDiscordWebLink({ guildId: data.guildId, threadId: data.threadId })

  // Use simplified format when includeRegisteredDrivers is true
  if (options?.includeRegisteredDrivers) {
    const newRegistrant = {
      name: data.userName,
      carClassId: data.carClassId,
      carClassName: data.carClassName,
      discordId: data.discordUser?.id,
    }
    const others = (data.otherRegisteredDrivers ?? []).filter(
      (entry) => entry.name.trim().length > 0 && entry.carClassName.trim().length > 0
    )

    // Only include racers in the same class (prefer exact ID match when available)
    const sameClassRacers = [newRegistrant, ...others].filter((racer) =>
      data.carClassId && racer.carClassId
        ? racer.carClassId === data.carClassId
        : racer.carClassName === data.carClassName
    )

    const descriptionLines: string[] = []
    descriptionLines.push(`🏆 ${data.eventName}`)

    if (data.track) {
      const trackLine = data.trackConfig ? `${data.track} - ${data.trackConfig}` : data.track
      descriptionLines.push(`🏟️ ${trackLine}`)
    }

    descriptionLines.push(`📅 ${discordTimestamp}`)
    if (durationLabel) {
      descriptionLines.push(`⏱️ ${durationLabel}`)
    }
    descriptionLines.push(`🏎️ ${data.carClassName}`)
    descriptionLines.push('')
    descriptionLines.push('🧑‍🚀 Racers in Class')

    sameClassRacers.forEach((racer) => {
      const label = racer.discordId ? `<@${racer.discordId}>` : racer.name
      descriptionLines.push(`- ${label}`)
    })

    if (options?.includeHowToSignUp ?? true) {
      descriptionLines.push('')
      descriptionLines.push('📝 **How to Sign Up**')
      descriptionLines.push(
        buildHowToSignUpInstructions({
          eventUrl: data.eventUrl,
          userGuideUrl: data.userGuideUrl,
          includeViewButtonHint: true,
        })
      )
    }

    const embed: {
      title: string
      description: string
      color: number
      fields: Array<{ name: string; value: string; inline: boolean }>
      url: string
      timestamp: string
      footer: { text: string }
      thumbnail?: { url: string }
    } = {
      title: `🚦 ${data.userName} registered for a race!`,
      description: descriptionLines.join('\n'),
      color: 0x5865f2, // Discord blurple color
      fields: [],
      url: data.eventUrl,
      timestamp: new Date().toISOString(),
      footer: {
        text: appTitle,
      },
    }

    if (data.userAvatarUrl) {
      embed.thumbnail = {
        url: data.userAvatarUrl,
      }
    }

    return embed
  }

  // Legacy format for backward compatibility
  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    {
      name: '🏎️ Car Class',
      value: data.carClassName,
      inline: true,
    },
    {
      name: '🕐 Race Time',
      value: discordTimestamp,
      inline: true,
    },
    ...(durationLabel
      ? [
          {
            name: '⏱️ Duration',
            value: durationLabel,
            inline: true,
          },
        ]
      : []),
  ]

  if (options?.includeDiscussionLink ?? true) {
    fields.push({
      name: '💬 Discussion',
      value: `[View Event Thread](${threadUrl})`,
      inline: true,
    })
  }

  if (options?.includeViewEventLink) {
    fields.push({
      name: '🔗 View Event',
      value: `[Open Event Page](${data.eventUrl})`,
      inline: false,
    })
  }

  if (options?.includeHowToSignUp) {
    fields.push({
      name: '📝 How to Sign Up',
      value: buildHowToSignUpInstructions({
        eventUrl: data.eventUrl,
        userGuideUrl: data.userGuideUrl,
        includeViewButtonHint: false,
      }),
      inline: false,
    })
  }

  const embed: {
    title: string
    description: string
    color: number
    fields: Array<{ name: string; value: string; inline: boolean }>
    url: string
    timestamp: string
    footer: { text: string }
    thumbnail?: { url: string }
  } = {
    title: '🏁 New Race Registration',
    description: data.discordUser
      ? `<@${data.discordUser.id}> has registered for **${data.eventName}**`
      : `**${data.userName}** has registered for **${data.eventName}**`,
    color: 0x5865f2, // Discord blurple color
    fields,
    url: data.eventUrl,
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }

  if (data.userAvatarUrl) {
    embed.thumbnail = {
      url: data.userAvatarUrl,
    }
  }

  return embed
}

export function buildRegistrationComponentsV2(
  data: RegistrationNotificationData
): DiscordMessageComponent[] {
  const unixTimestamp = Math.floor(data.raceStartTime.getTime() / 1000)
  const discussionUrl = buildDiscordWebLink({ guildId: data.guildId, threadId: data.threadId })
  const actor = data.discordUser ? `<@${data.discordUser.id}>` : `**${data.userName}**`
  const others = (data.otherRegisteredDrivers ?? []).filter(
    (entry) => entry.name.trim().length > 0 && entry.carClassName.trim().length > 0
  )

  const headerSummary = [
    '\uD83C\uDFC1 **New Race Registration**',
    `${actor} has registered for **${data.eventName}**`,
  ].join('\n')
  const rosterSummary = [
    '\uD83D\uDC65 **Already Registered By Class**',
    formatRegisteredByClass(others),
  ].join('\n')
  const carClassLine = `\uD83C\uDFCE\uFE0F **Car Class:** ${data.carClassName}`
  const raceTimeLine = `\uD83D\uDD52 **Race Time:** <t:${unixTimestamp}:F>`

  const viewEventButton = buildViewEventButton(data.eventUrl)
  const viewThreadButton = {
    type: 2,
    style: 5,
    label: 'View Thread',
    url: discussionUrl,
  }

  const headerComponent = data.userAvatarUrl
    ? {
        type: 9,
        components: [
          {
            type: 10,
            content: headerSummary,
          },
        ],
        accessory: {
          type: 11,
          media: {
            url: data.userAvatarUrl,
          },
        },
      }
    : {
        type: 10,
        content: headerSummary,
      }

  if (data.userAvatarUrl) {
    return [
      {
        type: 17,
        components: [
          headerComponent,
          {
            type: 9,
            components: [{ type: 10, content: carClassLine }],
            accessory: viewEventButton,
          },
          {
            type: 9,
            components: [{ type: 10, content: raceTimeLine }],
            accessory: viewThreadButton,
          },
          {
            type: 10,
            content: rosterSummary,
          },
        ],
      },
    ]
  }

  return [
    {
      type: 17,
      components: [
        headerComponent,
        {
          type: 10,
          content: [carClassLine, raceTimeLine].join('\n'),
        },
        {
          type: 10,
          content: rosterSummary,
        },
        {
          type: 1,
          components: [viewEventButton, viewThreadButton],
        },
      ],
    },
  ]
}

export function buildOnboardingEmbed(data: OnboardingNotificationData, appTitle: string) {
  const embed: {
    title: string
    description: string
    color: number
    fields: Array<{ name: string; value: string; inline: boolean }>
    url: string
    timestamp: string
    footer: { text: string }
    thumbnail?: { url: string }
  } = {
    title: '👋 New User Onboarded',
    description: data.discordUser
      ? `<@${data.discordUser.id}> has completed the onboarding process.`
      : `**${data.userName}** has completed the onboarding process.`,
    color: 0x00ff00, // Green
    fields: [
      {
        name: '🆔 iRacing ID',
        value: data.iracingCustomerId,
        inline: true,
      },
    ],
    url: data.profileUrl,
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }

  if (data.iracingName) {
    embed.fields.push({
      name: '🏎️ iRacing Name',
      value: data.iracingName,
      inline: true,
    })
  }

  if (data.missingRequiredTeams && data.missingRequiredTeams.length > 0) {
    const teamList = data.missingRequiredTeams.map((team) => `**${team}**`).join(', ')
    embed.fields.push({
      name: '⚠️ iRacing Team Invites Needed',
      value: clampDiscordText(
        `Admins: please send this driver an iRacing team invite for ${teamList} using their iRacing ID above.`,
        DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH
      ),
      inline: false,
    })
  }

  if (data.userAvatarUrl) {
    embed.thumbnail = {
      url: data.userAvatarUrl,
    }
  }

  return embed
}
