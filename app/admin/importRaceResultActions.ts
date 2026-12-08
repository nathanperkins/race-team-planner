'use server'

import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { RaceResultSource } from '@/lib/generated/prisma/enums'
import { fetchSubsessionResult, type IRacingSubsessionResult } from '@/lib/iracing'
import { createLogger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import {
  evaluateParticipationQualification,
  REAL_TEAM_WHERE,
  refreshFinalizedOutcomesForEvent,
  upsertRaceResultFromSubsession,
} from '@/lib/services/results-sync-service'
import { getDentistryAward, getIracingResultUrl, getPodiumTier } from '@/lib/trophy-utils'
import {
  importSubsessionInputSchema,
  parseSubsessionIdInput,
  previewSubsessionInputSchema,
  type ImportPlannerEventOption,
  type ImportRaceResultTeamPreview,
  type ImportSubsessionInput,
  type ImportSubsessionResult,
  type PreviewSubsessionResult,
} from './importRaceResultSchema'

const logger = createLogger('import-race-result-actions')

const MS_PER_DAY = 24 * 60 * 60 * 1000
const EVENT_SUGGESTION_WINDOW_MS = 7 * MS_PER_DAY
const EVENT_NEARBY_WINDOW_MS = 14 * MS_PER_DAY
const MAX_PLANNER_EVENT_OPTIONS = 50

function formatIRacingFetchError(err: unknown): string {
  const message = err instanceof Error ? err.message : ''
  if (
    message.includes('Missing iRacing credentials') ||
    message.includes('Authentication failed')
  ) {
    return 'Unable to authenticate with the iRacing Data API. Please check iRacing credentials.'
  }
  return 'Unable to fetch subsession from iRacing right now. Please verify the Subsession ID and try again.'
}

function safeRevalidatePath(path: string): void {
  try {
    revalidatePath(path)
  } catch (err) {
    logger.debug({ err, path }, 'Skipped revalidatePath outside Next.js request context')
  }
}

async function fetchSubsessionSafely(
  subsessionId: number,
  actionName: 'preview' | 'import'
): Promise<{ ok: true; subsession: IRacingSubsessionResult } | { ok: false; error: string }> {
  let subsession: IRacingSubsessionResult | null
  try {
    subsession = await fetchSubsessionResult(subsessionId)
  } catch (err) {
    logger.error({ err, subsessionId, actionName }, 'Failed to fetch iRacing subsession result')
    return { ok: false, error: formatIRacingFetchError(err) }
  }

  if (!subsession) {
    return {
      ok: false,
      error: `No race result was found for Subsession #${subsessionId}. Check the ID and ensure the session is a completed race.`,
    }
  }

  if (!subsession.isTeamEvent || subsession.teamEntries.length === 0) {
    return {
      ok: false,
      error: `Subsession #${subsessionId} is not a team race (solo sessions cannot be imported).`,
    }
  }

  return { ok: true, subsession }
}

/**
 * Fetches and previews an iRacing team race subsession for Admin import.
 * Pre-selects team entries matching registered organization teams while allowing
 * admins to select any team entry from the subsession (e.g., historical/unlinked teams).
 */
export async function previewSubsessionResultAction(
  subsessionIdInput: number | string
): Promise<PreviewSubsessionResult> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false, error: guard.error }
  }

  const parsedNumber = parseSubsessionIdInput(subsessionIdInput)
  const parsed = previewSubsessionInputSchema.safeParse({ subsessionId: parsedNumber })
  if (!parsed.success) {
    return {
      success: false,
      error: 'Please enter a valid positive numeric Subsession ID.',
    }
  }

  const { subsessionId } = parsed.data
  const fetched = await fetchSubsessionSafely(subsessionId, 'preview')
  if (!fetched.ok) {
    return { success: false, error: fetched.error }
  }

  const { subsession } = fetched

  try {
    const allDriverCustIds = Array.from(
      new Set(
        subsession.teamEntries.flatMap((entry) =>
          entry.driverResults
            .map((driver) => driver.custId)
            .filter((custId) => Number.isSafeInteger(custId) && custId > 0)
        )
      )
    )

    const subsessionStart = new Date(subsession.startTime)
    const hasValidStartTime = Number.isFinite(subsessionStart.getTime())
    const nearbyStart = hasValidStartTime
      ? new Date(subsessionStart.getTime() - EVENT_NEARBY_WINDOW_MS)
      : null
    const nearbyEnd = hasValidStartTime
      ? new Date(subsessionStart.getTime() + EVENT_NEARBY_WINDOW_MS)
      : null

    const [registeredTeams, existingResults, matchingUsers, nearbyEvents, recentEvents] =
      await Promise.all([
        prisma.team.findMany({
          where: REAL_TEAM_WHERE,
          select: { id: true, iracingTeamId: true, name: true },
        }),
        prisma.raceResult.findMany({
          where: { subsessionId },
          select: { iracingTeamId: true, eventName: true, eventId: true },
        }),
        allDriverCustIds.length > 0
          ? prisma.user.findMany({
              where: { iracingCustomerId: { in: allDriverCustIds } },
              select: { id: true, name: true, iracingCustomerId: true },
            })
          : Promise.resolve([]),
        nearbyStart && nearbyEnd
          ? prisma.event.findMany({
              where: {
                OR: [
                  ...(subsession.seriesId !== null ? [{ seriesId: subsession.seriesId }] : []),
                  {
                    startTime: {
                      gte: nearbyStart,
                      lte: nearbyEnd,
                    },
                  },
                ],
              },
              orderBy: { startTime: 'desc' },
              take: 25,
              select: {
                id: true,
                name: true,
                track: true,
                startTime: true,
                durationMins: true,
                seriesId: true,
              },
            })
          : Promise.resolve([]),
        prisma.event.findMany({
          orderBy: { startTime: 'desc' },
          take: MAX_PLANNER_EVENT_OPTIONS,
          select: {
            id: true,
            name: true,
            track: true,
            startTime: true,
            durationMins: true,
            seriesId: true,
          },
        }),
      ])

    const orgTeamByIracingId = new Map(registeredTeams.map((team) => [team.iracingTeamId, team]))
    const existingByIracingTeamId = new Map(existingResults.map((row) => [row.iracingTeamId, row]))
    const userByCustId = new Map<number, { id: string; name: string | null }>()
    for (const user of matchingUsers) {
      if (user.iracingCustomerId !== null) {
        userByCustId.set(user.iracingCustomerId, { id: user.id, name: user.name })
      }
    }

    // Deduplicate planner events, prioritizing suggested matches first
    const eventMap = new Map<
      string,
      {
        id: string
        name: string
        track: string
        startTime: Date
        durationMins: number | null
        seriesId: number | null
      }
    >()
    for (const ev of nearbyEvents) {
      eventMap.set(ev.id, ev)
    }
    for (const ev of recentEvents) {
      if (!eventMap.has(ev.id)) {
        eventMap.set(ev.id, ev)
      }
    }

    // If an existing imported result is linked to an event not in the top 50, include it too
    const existingLinkedEventId =
      existingResults.find((row) => row.eventId !== null)?.eventId ?? null
    if (existingLinkedEventId && !eventMap.has(existingLinkedEventId)) {
      const linkedEv = await prisma.event.findUnique({
        where: { id: existingLinkedEventId },
        select: {
          id: true,
          name: true,
          track: true,
          startTime: true,
          durationMins: true,
          seriesId: true,
        },
      })
      if (linkedEv) {
        eventMap.set(linkedEv.id, linkedEv)
      }
    }

    // Determine best suggested planner event
    let suggestedEventId: string | null = existingLinkedEventId
    if (!suggestedEventId && hasValidStartTime && subsession.seriesId !== null) {
      let bestDelta = Number.POSITIVE_INFINITY
      for (const ev of eventMap.values()) {
        if (ev.seriesId !== subsession.seriesId) continue
        const delta = Math.abs(ev.startTime.getTime() - subsessionStart.getTime())
        if (delta <= EVENT_SUGGESTION_WINDOW_MS && delta < bestDelta) {
          bestDelta = delta
          suggestedEventId = ev.id
        }
      }
    }

    const plannerEvents: ImportPlannerEventOption[] = Array.from(eventMap.values())
      .map((ev) => {
        const isSuggestedMatch =
          ev.id === suggestedEventId ||
          (hasValidStartTime &&
            subsession.seriesId !== null &&
            ev.seriesId === subsession.seriesId &&
            Math.abs(ev.startTime.getTime() - subsessionStart.getTime()) <=
              EVENT_SUGGESTION_WINDOW_MS)
        return {
          id: ev.id,
          name: ev.name,
          track: ev.track,
          startTime: ev.startTime.toISOString(),
          durationMins: ev.durationMins,
          isSuggestedMatch,
        }
      })
      .sort((a, b) => {
        if (a.id === suggestedEventId) return -1
        if (b.id === suggestedEventId) return 1
        if (a.isSuggestedMatch !== b.isSuggestedMatch) {
          return a.isSuggestedMatch ? -1 : 1
        }
        return b.startTime.localeCompare(a.startTime)
      })
      .slice(0, MAX_PLANNER_EVENT_OPTIONS)

    const suggestedEvent = suggestedEventId ? (eventMap.get(suggestedEventId) ?? null) : null
    const effectiveDurationMins =
      suggestedEvent?.durationMins != null && suggestedEvent.durationMins > 0
        ? suggestedEvent.durationMins
        : subsession.raceDurationMins

    const teamEntries: ImportRaceResultTeamPreview[] = subsession.teamEntries
      .map((entry) => {
        const matchedOrgTeam = orgTeamByIracingId.get(entry.iracingTeamId) ?? null
        const existing = existingByIracingTeamId.get(entry.iracingTeamId) ?? null
        const podiumTier = getPodiumTier({
          isFinished: entry.isFinished,
          isDisqualified: entry.isDisqualified,
          finishPositionInClass: entry.finishPositionInClass,
        })
        const dentistryAward = getDentistryAward({
          isFinished: entry.isFinished,
          isDisqualified: entry.isDisqualified,
          incidents: entry.incidents,
          raceDurationMins: effectiveDurationMins,
        })

        return {
          iracingTeamId: entry.iracingTeamId,
          teamName: entry.teamName,
          matchedOrgTeamId: matchedOrgTeam?.id ?? null,
          matchedOrgTeamName: matchedOrgTeam?.name ?? null,
          carClassId: entry.carClassId,
          carClassName: entry.carClassName,
          carClassShortName: entry.carClassShortName,
          carName: entry.carName,
          finishPosition: entry.finishPosition,
          finishPositionInClass: entry.finishPositionInClass,
          carsInClass: entry.carsInClass,
          carsOverall: entry.carsOverall,
          lapsComplete: entry.lapsComplete,
          incidents: entry.incidents,
          reasonOut: entry.reasonOut,
          isDisqualified: entry.isDisqualified,
          isFinished: entry.isFinished,
          podiumTier,
          dentistryAward,
          alreadyImported: existing !== null,
          existingEventName: existing?.eventName ?? null,
          existingEventId: existing?.eventId ?? null,
          drivers: entry.driverResults.map((driver) => {
            const linkedUser = userByCustId.get(driver.custId) ?? null
            return {
              custId: driver.custId,
              displayName: driver.displayName,
              lapsComplete: driver.lapsComplete,
              incidents: driver.incidents,
              linkedUserId: linkedUser?.id ?? null,
              linkedUserName: linkedUser?.name ?? null,
            }
          }),
        }
      })
      .sort((a, b) => {
        const aMatched = a.matchedOrgTeamId !== null ? 0 : 1
        const bMatched = b.matchedOrgTeamId !== null ? 0 : 1
        if (aMatched !== bMatched) return aMatched - bMatched
        if (a.alreadyImported !== b.alreadyImported) return a.alreadyImported ? -1 : 1
        return a.finishPosition - b.finishPosition
      })

    const preselectedTeamIds = teamEntries
      .filter((entry) => entry.matchedOrgTeamId !== null)
      .map((entry) => entry.iracingTeamId)

    const defaultEventName = subsession.sessionName?.trim() || subsession.seriesName

    return {
      success: true,
      preview: {
        subsessionId: subsession.subsessionId,
        seriesId: subsession.seriesId,
        seriesName: subsession.seriesName,
        sessionName: subsession.sessionName,
        defaultEventName,
        trackName: subsession.trackName,
        trackConfig: subsession.trackConfig,
        startTime: subsession.startTime,
        endTime: subsession.endTime,
        officialSession: subsession.officialSession,
        eventStrengthOfField: subsession.eventStrengthOfField,
        eventLapsComplete: subsession.eventLapsComplete,
        raceDurationMins: subsession.raceDurationMins,
        carsOverall: subsession.carsOverall,
        iracingResultUrl: getIracingResultUrl(subsession.subsessionId),
        teamEntries,
        preselectedTeamIds,
        plannerEvents,
        suggestedEventId,
      },
    }
  } catch (err) {
    logger.error({ err, subsessionId }, 'Unexpected error building subsession preview')
    return {
      success: false,
      error: 'An unexpected error occurred while loading the subsession preview.',
    }
  }
}

/**
 * Authoritatively re-fetches an iRacing subsession server-side and imports the
 * selected team entries via `upsertRaceResultFromSubsession` with `source: ADMIN_IMPORT`.
 */
export async function importSubsessionResultAction(
  input: ImportSubsessionInput
): Promise<ImportSubsessionResult> {
  const guard = await verifyAdminSession()
  if (!guard.authorized) {
    return { success: false, error: guard.error }
  }

  const parsed = importSubsessionInputSchema.safeParse(input)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message
    return {
      success: false,
      error: firstIssue || 'Invalid import parameters.',
    }
  }

  const { subsessionId, eventId, eventNameOverride } = parsed.data
  const uniqueTeamIds = Array.from(new Set(parsed.data.iracingTeamIds))

  // Verify optional planner Event exists before calling iRacing
  let linkedEvent: { id: string; name: string; durationMins: number | null } | null = null
  if (eventId) {
    linkedEvent = await prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, name: true, durationMins: true },
    })
    if (!linkedEvent) {
      return {
        success: false,
        error: 'The selected planner event no longer exists.',
      }
    }
  }

  // Always re-fetch subsession authoritatively server-side
  const fetched = await fetchSubsessionSafely(subsessionId, 'import')
  if (!fetched.ok) {
    return { success: false, error: fetched.error }
  }

  const { subsession } = fetched
  const teamEntryById = new Map(subsession.teamEntries.map((entry) => [entry.iracingTeamId, entry]))

  const selectedEntries = uniqueTeamIds.map((id) => teamEntryById.get(id))
  if (selectedEntries.some((entry) => entry === undefined)) {
    return {
      success: false,
      error: 'One or more selected team entries were not found in this iRacing subsession.',
    }
  }

  const validEntries = selectedEntries.filter(
    (entry): entry is NonNullable<typeof entry> => entry !== undefined
  )

  try {
    const driverCustIds = Array.from(
      new Set(
        validEntries.flatMap((entry) =>
          entry.driverResults
            .map((driver) => driver.custId)
            .filter((custId) => Number.isSafeInteger(custId) && custId > 0)
        )
      )
    )
    const carClassExternalIds = Array.from(new Set(validEntries.map((entry) => entry.carClassId)))

    const [orgTeams, carClasses, matchingUsers, matchingTeamMembers] = await Promise.all([
      prisma.team.findMany({
        where: {
          AND: [REAL_TEAM_WHERE, { iracingTeamId: { in: uniqueTeamIds } }],
        },
        select: { id: true, iracingTeamId: true },
      }),
      prisma.carClass.findMany({
        where: { externalId: { in: carClassExternalIds } },
        select: { id: true, externalId: true },
      }),
      driverCustIds.length > 0
        ? prisma.user.findMany({
            where: { iracingCustomerId: { in: driverCustIds } },
            select: { id: true, iracingCustomerId: true },
          })
        : Promise.resolve([]),
      driverCustIds.length > 0 && typeof prisma.teamMember?.findMany === 'function'
        ? prisma.teamMember.findMany({
            where: {
              custId: { in: driverCustIds },
              teams: { some: REAL_TEAM_WHERE },
            },
            select: { custId: true },
          })
        : Promise.resolve([]),
    ])

    const orgTeamIdByIracingId = new Map(orgTeams.map((t) => [t.iracingTeamId, t.id]))
    const carClassIdByExternalId = new Map(carClasses.map((c) => [c.externalId, c.id]))
    const userIdByCustId = new Map<number, string>()
    const srgCustIds = new Set<number>()
    for (const user of matchingUsers) {
      if (user.iracingCustomerId !== null) {
        userIdByCustId.set(user.iracingCustomerId, user.id)
        if (Number.isSafeInteger(user.iracingCustomerId) && user.iracingCustomerId > 0) {
          srgCustIds.add(user.iracingCustomerId)
        }
      }
    }
    for (const tm of matchingTeamMembers ?? []) {
      if (Number.isSafeInteger(tm.custId) && tm.custId > 0) {
        srgCustIds.add(tm.custId)
      }
    }

    const importedSummaries: Array<{
      iracingTeamId: number
      teamName: string
      created: boolean
      driversCount: number
    }> = []
    let createdCount = 0
    let updatedCount = 0
    let totalDriversCount = 0
    let persistedEventName =
      eventNameOverride ?? linkedEvent?.name ?? subsession.sessionName ?? subsession.seriesName

    for (const teamEntry of validEntries) {
      const matchedTeamId = orgTeamIdByIracingId.get(teamEntry.iracingTeamId)
      const qualification = evaluateParticipationQualification(
        subsession.isTeamEvent,
        teamEntry.driverResults,
        srgCustIds
      )
      const upsertResult = await upsertRaceResultFromSubsession({
        subsession,
        teamEntry,
        event: linkedEvent
          ? {
              id: linkedEvent.id,
              name: linkedEvent.name,
              durationMins: linkedEvent.durationMins,
            }
          : null,
        team: matchedTeamId ? { id: matchedTeamId } : null,
        source: RaceResultSource.ADMIN_IMPORT,
        eventNameOverride,
        countsForParticipation: qualification.countsForParticipation,
        qualificationReason: qualification.qualificationReason,
        userIdByCustId,
        carClassIdByExternalId,
      })

      if (upsertResult.created) {
        createdCount += 1
      } else {
        updatedCount += 1
      }
      totalDriversCount += upsertResult.driversCount
      persistedEventName = upsertResult.raceResult.eventName

      importedSummaries.push({
        iracingTeamId: teamEntry.iracingTeamId,
        teamName: teamEntry.teamName,
        created: upsertResult.created,
        driversCount: upsertResult.driversCount,
      })
    }

    if (linkedEvent) {
      try {
        await refreshFinalizedOutcomesForEvent(linkedEvent.id)
      } catch (outcomeError) {
        logger.error(
          { err: outcomeError, subsessionId, linkedEventId: linkedEvent.id },
          'Failed to refresh finalized registration outcomes after admin import'
        )
      }
    }

    safeRevalidatePath('/hall-of-fame')
    safeRevalidatePath('/trophy-room')
    safeRevalidatePath('/admin')
    if (linkedEvent) {
      safeRevalidatePath('/events')
      safeRevalidatePath(`/events/${linkedEvent.id}`)
    }

    logger.info(
      {
        adminUserId: guard.userId,
        subsessionId,
        importedCount: importedSummaries.length,
        createdCount,
        updatedCount,
        driversCount: totalDriversCount,
        linkedEventId: linkedEvent?.id ?? null,
      },
      'Admin imported iRacing subsession race results'
    )

    return {
      success: true,
      subsessionId,
      importedCount: importedSummaries.length,
      createdCount,
      updatedCount,
      driversCount: totalDriversCount,
      eventName: persistedEventName,
      linkedEventId: linkedEvent?.id ?? null,
      results: importedSummaries,
    }
  } catch (err) {
    logger.error({ err, subsessionId }, 'Failed to import iRacing subsession results')
    return {
      success: false,
      error: 'An unexpected error occurred while importing race results.',
    }
  }
}
