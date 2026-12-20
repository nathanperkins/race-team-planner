import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { getCarClassDisplayName } from '@/lib/car-class-utils'
import {
  buildDiscordWebLink,
  createOrUpdateTeamThread,
  sendTeamThreadStrategyLinkNotification,
} from '@/lib/discord'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import { resolveStrategyLinkChangeAction } from '@/lib/discord-utils'
import { validateIRacePlanUrl } from '@/lib/iraceplan-utils'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  CAR_CLASS_DISPLAY_SELECT,
  TEAM_LABEL_SELECT,
  USER_DISCORD_ACCOUNTS_SELECT,
} from '@/lib/prisma-selects'
import { isValidRouteId } from '@/lib/validation'

const logger = createLogger('actions/iraceplan-url')

export type UpdateIRacePlanUrlResult =
  { success: true; iracePlanUrl: string | null } | { success: false; error: string }

/**
 * Sets or clears the iRacePlan strategy URL for a canonical `RaceTeam` slot.
 * Authorized for verified admins only.
 * Best-effort syncs the team's Discord thread starter embed and link button when present.
 */
export async function updateRaceTeamIRacePlanUrlImpl(input: {
  raceTeamId: string
  iracePlanUrl: string | null
}): Promise<UpdateIRacePlanUrlResult> {
  try {
    const guard = await verifyAdminSession()
    if (!guard.authorized) {
      return {
        success: false,
        error: guard.status === 401 ? 'Unauthorized' : 'Only admins can update the iRacePlan link.',
      }
    }
    const { session } = guard

    const raceTeamId = typeof input?.raceTeamId === 'string' ? input.raceTeamId.trim() : ''
    if (!isValidRouteId(raceTeamId)) {
      return { success: false, error: 'Invalid race team ID.' }
    }

    const validation = validateIRacePlanUrl(input?.iracePlanUrl)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    const raceTeam = await prisma.raceTeam.findUnique({
      where: { id: raceTeamId },
      select: {
        id: true,
        raceId: true,
        teamId: true,
        iracePlanUrl: true,
        discordThreadId: true,
        discordMainMessageId: true,
        team: { select: TEAM_LABEL_SELECT },
        carClass: { select: CAR_CLASS_DISPLAY_SELECT },
        race: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            eventId: true,
            event: {
              select: {
                id: true,
                name: true,
                track: true,
                trackConfig: true,
                tempValue: true,
                precipChance: true,
                sportingRuleset: true,
                discordTeamsThreadId: true,
                discordTeamThreads: true,
              },
            },
            registrations: {
              select: {
                id: true,
                userId: true,
                teamId: true,
                raceTeamId: true,
                user: {
                  select: {
                    name: true,
                    accounts: USER_DISCORD_ACCOUNTS_SELECT,
                  },
                },
                manualDriver: { select: { name: true } },
              },
            },
          },
        },
      },
    })

    if (!raceTeam || !raceTeam.race?.event) {
      return { success: false, error: 'Team slot not found.' }
    }

    if (new Date() > raceTeam.race.endTime) {
      return { success: false, error: 'Cannot update iRacePlan link for a completed race.' }
    }

    const changeAction = resolveStrategyLinkChangeAction(raceTeam.iracePlanUrl, validation.url)

    const teamRegistrations = raceTeam.race.registrations.filter(
      (reg) => reg.raceTeamId === raceTeam.id || reg.teamId === raceTeam.teamId
    )

    await prisma.raceTeam.update({
      where: { id: raceTeam.id },
      data: { iracePlanUrl: validation.url },
    })

    // Best-effort refresh of the Discord team thread starter embed & Open iRacePlan link button
    const resolvedThreads = resolveRaceTeamThreads(
      [{ teamId: raceTeam.teamId, discordThreadId: raceTeam.discordThreadId }],
      raceTeam.race.event.discordTeamThreads,
      raceTeam.raceId
    )
    const existingThreadId = resolvedThreads[raceTeam.teamId]
    if (existingThreadId) {
      try {
        const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
        const guildId = process.env.DISCORD_GUILD_ID
        const event = raceTeam.race.event
        const teamDisplayName = raceTeam.team.alias || raceTeam.team.name
        const actorName = session.user.name || 'Admin'
        const mainEventThreadUrl =
          guildId && event.discordTeamsThreadId
            ? buildDiscordWebLink({ guildId, threadId: event.discordTeamsThreadId })
            : undefined
        const memberNames = teamRegistrations
          .map((reg) => reg.user?.name || reg.manualDriver?.name || 'Driver')
          .sort((a, b) => a.localeCompare(b))
        const memberDiscordIds = teamRegistrations
          .map((reg) => reg.user?.accounts?.[0]?.providerAccountId)
          .filter((id): id is string => Boolean(id))
        const existingMainMessageId =
          existingThreadId === raceTeam.discordThreadId
            ? (raceTeam.discordMainMessageId ?? null)
            : null

        const threadResult = await createOrUpdateTeamThread({
          teamName: teamDisplayName,
          teamAlias: raceTeam.team.alias,
          teamOfficialName: raceTeam.team.name,
          eventName: event.name,
          raceStartTime: raceTeam.race.startTime,
          existingThreadId,
          existingMainMessageId,
          mainEventThreadUrl,
          iracePlanUrl: validation.url,
          memberDiscordIds,
          raceUrl: `${baseUrl}/events/${event.id}`,
          track: event.track ?? undefined,
          trackConfig: event.trackConfig ?? undefined,
          tempValue: event.tempValue,
          precipChance: event.precipChance,
          ...(event.sportingRuleset !== undefined
            ? { sportingRuleset: event.sportingRuleset }
            : {}),
          carClassName: getCarClassDisplayName(raceTeam.carClass),
          members: memberNames,
          actorName,
        })

        if (
          threadResult &&
          (threadResult.threadId !== raceTeam.discordThreadId ||
            threadResult.mainMessageId !== (raceTeam.discordMainMessageId ?? null))
        ) {
          await prisma.raceTeam.update({
            where: { id: raceTeam.id },
            data: {
              ...(threadResult.threadId !== raceTeam.discordThreadId
                ? { discordThreadId: threadResult.threadId }
                : {}),
              ...(threadResult.mainMessageId !== (raceTeam.discordMainMessageId ?? null)
                ? { discordMainMessageId: threadResult.mainMessageId }
                : {}),
            },
          })
        }

        const targetThreadId = threadResult?.threadId ?? existingThreadId
        if (changeAction && targetThreadId) {
          await sendTeamThreadStrategyLinkNotification(targetThreadId, {
            action: changeAction,
            url: validation.url,
            source: 'admin',
            teamName: teamDisplayName,
            actorName,
          })
        }
      } catch (discordError) {
        logger.warn(
          { err: discordError, raceTeamId: raceTeam.id, existingThreadId },
          'Failed to sync iRacePlan URL update to Discord team thread'
        )
      }
    }

    revalidatePath('/events')
    revalidatePath(`/events/${raceTeam.race.eventId}`)

    return { success: true, iracePlanUrl: validation.url }
  } catch (error) {
    logger.error({ err: error }, 'Failed to update RaceTeam iRacePlan URL')
    return { success: false, error: 'Failed to save iRacePlan URL. Please try again.' }
  }
}
