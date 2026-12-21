import {
  formatDentistryBadge,
  formatDentistrySummary,
  formatOrdinal,
  formatPodiumBadge,
  formatTrophyDuration,
  getDentistryAward,
  getIracingResultUrl,
  getPodiumTier,
  type TrophyTier,
} from '../trophy-utils'
import {
  DISCORD_MAX_EMBED_DESCRIPTION_LENGTH,
  DISCORD_MAX_EMBED_FIELD_NAME_LENGTH,
  DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH,
  DISCORD_MAX_EMBED_FOOTER_LENGTH,
  DISCORD_MAX_EMBED_TITLE_LENGTH,
  buildViewEventButton,
  clampDiscordText,
  isSafeHttpUrl,
  type DiscordMessageComponent,
} from './links'

export interface RaceResultNotificationDriver {
  custId: number
  displayName: string
  plannerName?: string | null
  lapsComplete?: number
  incidents?: number
}

export interface RaceResultNotificationData {
  eventName: string
  trackName: string
  trackConfig?: string | null
  carClassName: string
  teamName: string
  subsessionId: number
  startTime: Date
  raceDurationMins?: number | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  strengthOfField: number
  lapsComplete: number
  incidents: number
  isFinished: boolean
  isDisqualified: boolean
  reasonOut?: string | null
  drivers: RaceResultNotificationDriver[]
  eventUrl?: string | null
  trophyRoomUrl?: string | null
}

const PODIUM_MEDAL_EMOJI: Record<TrophyTier, string> = {
  GOLD: '🥇',
  SILVER: '🥈',
  BRONZE: '🥉',
}

const PODIUM_EMBED_COLORS: Record<TrophyTier, number> = {
  GOLD: 0xf59e0b,
  SILVER: 0x94a3b8,
  BRONZE: 0xd97706,
}

function formatRaceResultDriversField(drivers: readonly RaceResultNotificationDriver[]): string {
  if (drivers.length === 0) {
    return '_No drivers recorded_'
  }

  const resolved = drivers
    .map((driver) => {
      const plannerName = driver.plannerName?.trim()
      const iracingName = driver.displayName.trim()
      return {
        custId: driver.custId,
        name: plannerName || iracingName || `Driver #${driver.custId}`,
      }
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.custId - b.custId
    )

  const lines: string[] = []
  let currentLength = 0
  const maxContentBudget = DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH - 32 // reserve room for overflow line

  for (let i = 0; i < resolved.length; i += 1) {
    const entryLine = clampDiscordText(`• ${resolved[i].name}`, 200)
    const addedLength = lines.length > 0 ? entryLine.length + 1 : entryLine.length
    if (lines.length > 0 && currentLength + addedLength > maxContentBudget) {
      const remaining = resolved.length - i
      lines.push(`• ...and ${remaining} more`)
      break
    }
    lines.push(entryLine)
    currentLength += addedLength
  }

  return clampDiscordText(lines.join('\n'), DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH)
}

/**
 * Builds a celebratory post-race result Discord embed for the main notifications channel.
 * Celebrates Podium Trophies and clean-driving Dentistry Awards using `lib/trophy-utils.ts`
 * and handles regular finishes, DNF, and DQ cleanly while respecting Discord embed character limits.
 */
export function buildRaceResultEmbed(
  data: RaceResultNotificationData,
  appTitle: string
): {
  title: string
  url?: string
  description: string
  color: number
  fields: Array<{ name: string; value: string; inline: boolean }>
  footer: { text: string }
  timestamp: string
} {
  const podiumTier = getPodiumTier(data)
  const dentistryAward = getDentistryAward({
    ...data,
    raceDurationMins: data.raceDurationMins ?? null,
  })

  const titlePrefix = podiumTier ? PODIUM_MEDAL_EMOJI[podiumTier] : dentistryAward ? '🦷✨' : '🏁'
  const title = clampDiscordText(
    `${titlePrefix} ${data.teamName} — ${data.eventName}`,
    DISCORD_MAX_EMBED_TITLE_LENGTH
  )

  let color = 0x3b82f6 // Blue for completed regular finishes
  if (podiumTier) {
    color = PODIUM_EMBED_COLORS[podiumTier]
  } else if (dentistryAward) {
    color = 0x10b981 // Emerald for clean-driving Dentistry Awards
  } else if (data.isDisqualified || !data.isFinished) {
    color = 0x64748b // Slate for DNF / DQ
  }

  const trimmedConfig = data.trackConfig?.trim()
  const trackLabel = trimmedConfig ? `${data.trackName} (${trimmedConfig})` : data.trackName

  const descriptionLines: string[] = [
    `🏟️ **Track:** ${trackLabel}`,
    `🏎️ **Class:** ${data.carClassName} • **Split SOF:** ${data.strengthOfField.toLocaleString('en-US')}`,
  ]

  if (typeof data.raceDurationMins === 'number' && data.raceDurationMins > 0) {
    const durationLabel = formatTrophyDuration(data.raceDurationMins)
    if (durationLabel) {
      descriptionLines.push(`⏱️ **Duration:** ${durationLabel}`)
    }
  }

  if (data.isDisqualified) {
    const reason = data.reasonOut?.trim()
    descriptionLines.push(`⚠️ **Status:** Disqualified${reason ? ` (${reason})` : ''}`)
  } else if (!data.isFinished) {
    const reason = data.reasonOut?.trim()
    descriptionLines.push(`⚠️ **Status:** DNF${reason ? ` (${reason})` : ''}`)
  }

  if (podiumTier || dentistryAward) {
    descriptionLines.push('')
    if (podiumTier) {
      descriptionLines.push(
        `${PODIUM_MEDAL_EMOJI[podiumTier]} **Podium Trophy:** ${formatPodiumBadge(
          data.finishPositionInClass,
          data.carsInClass,
          data.carClassName
        )}`
      )
    }
    if (dentistryAward && typeof data.raceDurationMins === 'number') {
      descriptionLines.push(
        `🦷✨ **Dentistry Award:** ${formatDentistryBadge(dentistryAward)} (${formatDentistrySummary(
          data.incidents,
          data.raceDurationMins
        )})`
      )
    }
  }

  const classFinishValue = formatPodiumBadge(
    data.finishPositionInClass,
    data.carsInClass,
    data.carClassName
  )
  const overallFinishValue =
    data.carsOverall > 0
      ? `${formatOrdinal(data.finishPosition)} of ${data.carsOverall}`
      : formatOrdinal(data.finishPosition)

  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    {
      name: clampDiscordText('🏁 Class Finish', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(classFinishValue, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('📊 Overall', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(overallFinishValue, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('📈 Split SOF', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(
        data.strengthOfField.toLocaleString('en-US'),
        DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH
      ),
      inline: true,
    },
    {
      name: clampDiscordText('🔄 Laps', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(String(data.lapsComplete), DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('⚠️ Incidents', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(`${data.incidents}x`, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('👥 Drivers', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: formatRaceResultDriversField(data.drivers),
      inline: false,
    },
  ]

  const iracingResultUrl = getIracingResultUrl(data.subsessionId)
  const embedUrl = isSafeHttpUrl(data.eventUrl)
    ? data.eventUrl.trim()
    : isSafeHttpUrl(iracingResultUrl)
      ? iracingResultUrl
      : undefined

  return {
    title,
    ...(embedUrl ? { url: embedUrl } : {}),
    description: clampDiscordText(
      descriptionLines.join('\n'),
      Math.min(DISCORD_MAX_EMBED_DESCRIPTION_LENGTH, 2000)
    ),
    color,
    fields,
    footer: { text: clampDiscordText(appTitle, DISCORD_MAX_EMBED_FOOTER_LENGTH) },
    timestamp: new Date().toISOString(),
  }
}

/**
 * Builds action-row link buttons for a post-race result Discord notification.
 * Validates all target URLs with `isSafeHttpUrl` before emitting components.
 * Emits a View Trophy Room link button when the result earned a Podium Trophy or Dentistry Award.
 */
export function buildRaceResultButtons(
  data: RaceResultNotificationData
): DiscordMessageComponent[] | undefined {
  const buttons: Array<{ type: 2; style: 5; label: string; url: string }> = []

  const iracingResultUrl = getIracingResultUrl(data.subsessionId)
  if (isSafeHttpUrl(iracingResultUrl)) {
    buttons.push({
      type: 2,
      style: 5,
      label: 'iRacing Result',
      url: iracingResultUrl,
    })
  }

  if (isSafeHttpUrl(data.eventUrl)) {
    buttons.push(buildViewEventButton(data.eventUrl.trim()))
  }

  const hasAward = Boolean(
    getPodiumTier(data) ||
    getDentistryAward({
      ...data,
      raceDurationMins: data.raceDurationMins ?? null,
    })
  )
  if (hasAward && isSafeHttpUrl(data.trophyRoomUrl)) {
    buttons.push({
      type: 2,
      style: 5,
      label: 'View Trophy Room',
      url: data.trophyRoomUrl.trim(),
    })
  }

  if (buttons.length === 0) {
    return undefined
  }

  return [{ type: 1, components: buttons }]
}
