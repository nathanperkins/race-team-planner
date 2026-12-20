import { beforeEach, describe, expect, it, vi } from 'vitest'
import { revalidatePath } from 'next/cache'
import { verifyAdminSession } from '@/lib/auth-guards'
import { ParticipationQualification, RaceResultSource } from '@/lib/generated/prisma/enums'
import { fetchSubsessionResult, type IRacingSubsessionResult } from '@/lib/iracing'
import prisma from '@/lib/prisma'
import {
  refreshFinalizedOutcomesForEvent,
  upsertRaceResultFromSubsession,
} from '@/lib/services/results-sync-service'
import type * as ResultsSyncServiceModule from '@/lib/services/results-sync-service'
import {
  importSubsessionResultAction,
  previewSubsessionResultAction,
} from './importRaceResultActions'

vi.mock('@/lib/auth-guards', () => ({
  verifyAdminSession: vi.fn(),
}))

vi.mock('@/lib/iracing', () => ({
  fetchSubsessionResult: vi.fn(),
}))

vi.mock('@/lib/services/results-sync-service', async (importOriginal) => {
  const actual = await importOriginal<typeof ResultsSyncServiceModule>()
  return {
    REAL_TEAM_WHERE: actual.REAL_TEAM_WHERE,
    evaluateParticipationQualification: actual.evaluateParticipationQualification,
    refreshFinalizedOutcomesForEvent: vi.fn().mockResolvedValue(undefined),
    upsertRaceResultFromSubsession: vi.fn(),
  }
})

vi.mock('@/lib/prisma', () => ({
  default: {
    team: {
      findMany: vi.fn(),
    },
    teamMember: {
      findMany: vi.fn(),
    },
    raceResult: {
      findMany: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    event: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    carClass: {
      findMany: vi.fn(),
    },
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

const SAMPLE_SUBSESSION: IRacingSubsessionResult = {
  subsessionId: 74123456,
  sessionId: 75123456,
  seriesId: 444,
  seasonId: 5100,
  seriesName: 'iRacing Bathurst 12 Hour',
  sessionName: null,
  seasonName: 'iRacing Bathurst 12 Hour',
  trackName: 'Mount Panorama Circuit',
  trackConfig: 'Grand Prix',
  startTime: '2026-02-07T12:00:00.000Z',
  endTime: '2026-02-08T00:00:00.000Z',
  officialSession: true,
  isTeamEvent: true,
  eventStrengthOfField: 2450,
  eventLapsComplete: 312,
  raceDurationMins: 720,
  carsOverall: 42,
  splitCount: 14,
  carsByClass: { 2708: 22, 4029: 20 },
  teamEntries: [
    {
      iracingTeamId: -999001,
      teamName: 'External Rival Racing',
      carClassId: 4029,
      carClassName: 'GTP Class',
      carClassShortName: 'GTP',
      carId: 159,
      carName: 'BMW M Hybrid V8',
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 20,
      carsOverall: 42,
      lapsComplete: 312,
      incidents: 42,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      driverResults: [
        { custId: 888001, displayName: 'Rival Driver', lapsComplete: 156, incidents: 21 },
        { custId: 888002, displayName: 'Rival Teammate', lapsComplete: 156, incidents: 21 },
      ],
    },
    {
      iracingTeamId: -330963,
      teamName: 'Our Org Blue',
      carClassId: 2708,
      carClassName: 'GT3 Class',
      carClassShortName: 'GT3',
      carId: 169,
      carName: 'Porsche 911 GT3 R (992)',
      finishPosition: 6,
      finishPositionInClass: 2,
      carsInClass: 22,
      carsOverall: 42,
      lapsComplete: 311,
      incidents: 18,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      driverResults: [
        { custId: 123456, displayName: 'Alex Racer', lapsComplete: 160, incidents: 8 },
        { custId: 123457, displayName: 'Jamie Stint', lapsComplete: 151, incidents: 10 },
        { custId: 123458, displayName: 'Zero Lap Teammate', lapsComplete: 0, incidents: 0 },
      ],
    },
  ],
}

describe('importRaceResultActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(verifyAdminSession).mockResolvedValue({
      authorized: true,
      userId: 'admin-1',
      session: { user: { id: 'admin-1', role: 'ADMIN' } } as never,
    })
    vi.mocked(fetchSubsessionResult).mockResolvedValue(SAMPLE_SUBSESSION)
    vi.mocked(prisma.team.findMany).mockResolvedValue([
      { id: 'team-blue', iracingTeamId: -330963, name: 'Our Org Blue' },
    ] as never)
    vi.mocked(prisma.raceResult.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'user-alex', name: 'Alex (Planner)', iracingCustomerId: 123456 },
    ] as never)
    vi.mocked(prisma.teamMember.findMany).mockResolvedValue([
      { custId: 123456 },
      { custId: 123457 },
    ] as never)
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      {
        id: 'evt-bathurst',
        name: 'Bathurst 12h 2026',
        track: 'Mount Panorama Circuit',
        startTime: new Date('2026-02-07T11:00:00.000Z'),
        durationMins: 720,
        seriesId: 444,
      },
    ] as never)
    vi.mocked(prisma.carClass.findMany).mockResolvedValue([
      { id: 'cc-gt3', externalId: 2708 },
    ] as never)
  })

  describe('previewSubsessionResultAction', () => {
    it('denies unauthenticated and non-admin callers via verifyAdminSession', async () => {
      vi.mocked(verifyAdminSession).mockResolvedValueOnce({
        authorized: false,
        status: 401,
        error: 'Unauthorized',
      })
      expect(await previewSubsessionResultAction(74123456)).toEqual({
        success: false,
        error: 'Unauthorized',
      })

      vi.mocked(verifyAdminSession).mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })
      expect(await previewSubsessionResultAction(74123456)).toEqual({
        success: false,
        error: 'Forbidden',
      })
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('rejects invalid subsession IDs without calling iRacing', async () => {
      for (const badId of [0, -5, 1.5, 'abc', '123abc', '999999999999', '']) {
        const res = await previewSubsessionResultAction(badId)
        expect(res).toEqual({
          success: false,
          error: 'Please enter a valid positive numeric Subsession ID.',
        })
      }
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('returns a clean error when subsession is not found (null / 404)', async () => {
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce(null)

      const res = await previewSubsessionResultAction(99999999)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('No race result was found')
        expect(res.error).toContain('99999999')
      }
    })

    it('returns a clean error for non-team solo sessions', async () => {
      vi.mocked(fetchSubsessionResult).mockResolvedValueOnce({
        ...SAMPLE_SUBSESSION,
        isTeamEvent: false,
        teamEntries: [],
      })

      const res = await previewSubsessionResultAction(74123456)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('not a team race')
      }
    })

    it('sanitizes unexpected iRacing API errors without leaking internal details', async () => {
      vi.mocked(fetchSubsessionResult).mockRejectedValueOnce(
        new Error('ECONNREFUSED 10.0.0.5:443 internal token=secret')
      )

      const res = await previewSubsessionResultAction(74123456)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).not.toContain('10.0.0.5')
        expect(res.error).not.toContain('secret')
        expect(res.error).toContain('Unable to fetch subsession from iRacing')
      }
    })

    it('pre-selects negative org team IDs, computes Podium & Dentistry awards, flags existing imports, and annotates drivers', async () => {
      vi.mocked(prisma.raceResult.findMany).mockResolvedValueOnce([
        {
          iracingTeamId: -330963,
          eventName: 'Bathurst 12h 2026',
          eventId: 'evt-bathurst',
        },
      ] as never)

      const res = await previewSubsessionResultAction('74123456')
      expect(res.success).toBe(true)
      if (!res.success) return

      const { preview } = res
      expect(preview.subsessionId).toBe(74123456)
      expect(preview.preselectedTeamIds).toEqual([-330963])
      expect(preview.suggestedEventId).toBe('evt-bathurst')

      // Matched org team is sorted first despite finishing P6 vs P1
      expect(preview.teamEntries[0].iracingTeamId).toBe(-330963)
      expect(preview.teamEntries[0].matchedOrgTeamId).toBe('team-blue')
      expect(preview.teamEntries[0].alreadyImported).toBe(true)
      expect(preview.teamEntries[0].podiumTier).toBe('SILVER')
      expect(preview.teamEntries[0].dentistryAward?.tier).toBe('GOLD')
      expect(preview.teamEntries[0].dentistryAward?.incidentsPerHour).toBe(1.5)

      // Drivers preserve 0-lap entries and annotate linked planner users vs unlinked drivers
      expect(preview.teamEntries[0].drivers).toEqual([
        {
          custId: 123456,
          displayName: 'Alex Racer',
          lapsComplete: 160,
          incidents: 8,
          linkedUserId: 'user-alex',
          linkedUserName: 'Alex (Planner)',
        },
        {
          custId: 123457,
          displayName: 'Jamie Stint',
          lapsComplete: 151,
          incidents: 10,
          linkedUserId: null,
          linkedUserName: null,
        },
        {
          custId: 123458,
          displayName: 'Zero Lap Teammate',
          lapsComplete: 0,
          incidents: 0,
          linkedUserId: null,
          linkedUserName: null,
        },
      ])

      // Unlinked team is still available for selection (for historical/unlinked team names)
      expect(preview.teamEntries[1].iracingTeamId).toBe(-999001)
      expect(preview.teamEntries[1].matchedOrgTeamId).toBeNull()
      expect(preview.teamEntries[1].podiumTier).toBe('GOLD')
      expect(preview.teamEntries[1].dentistryAward?.tier).toBe('BRONZE')
    })
  })

  describe('importSubsessionResultAction', () => {
    it('denies non-admin callers via verifyAdminSession', async () => {
      vi.mocked(verifyAdminSession).mockResolvedValueOnce({
        authorized: false,
        status: 403,
        error: 'Forbidden',
      })

      const res = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-330963],
      })
      expect(res).toEqual({ success: false, error: 'Forbidden' })
      expect(fetchSubsessionResult).not.toHaveBeenCalled()
      expect(upsertRaceResultFromSubsession).not.toHaveBeenCalled()
    })

    it('validates input strictly (empty teams, zero teamId, overlong eventNameOverride, invalid eventId)', async () => {
      const emptyTeams = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [],
      })
      expect(emptyTeams.success).toBe(false)

      const zeroTeam = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [0],
      })
      expect(zeroTeam.success).toBe(false)

      const longOverride = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-330963],
        eventNameOverride: 'A'.repeat(201),
      })
      expect(longOverride.success).toBe(false)

      const badEventId = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-330963],
        eventId: '../etc/passwd',
      })
      expect(badEventId.success).toBe(false)

      expect(fetchSubsessionResult).not.toHaveBeenCalled()
    })

    it('rejects when selected iracingTeamId does not exist in the re-fetched subsession', async () => {
      const res = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-111111],
      })

      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('not found in this iRacing subsession')
      }
      expect(upsertRaceResultFromSubsession).not.toHaveBeenCalled()
    })

    it('authoritatively re-fetches subsession, upserts with ADMIN_IMPORT + eventNameOverride + linked Event, and revalidates paths', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValueOnce({
        id: 'evt-bathurst',
        name: 'Bathurst 12h 2026',
        durationMins: 720,
      } as never)
      vi.mocked(upsertRaceResultFromSubsession).mockResolvedValueOnce({
        raceResult: {
          id: 'rr-1',
          eventName: 'League Bathurst Special',
        } as never,
        created: true,
        driversCount: 3,
      })

      const res = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-330963, -330963], // duplicate should be deduplicated
        eventId: 'evt-bathurst',
        eventNameOverride: '  League Bathurst Special  ',
      })

      expect(fetchSubsessionResult).toHaveBeenCalledWith(74123456)
      expect(upsertRaceResultFromSubsession).toHaveBeenCalledTimes(1)
      expect(upsertRaceResultFromSubsession).toHaveBeenCalledWith(
        expect.objectContaining({
          subsession: SAMPLE_SUBSESSION,
          teamEntry: SAMPLE_SUBSESSION.teamEntries[1],
          event: { id: 'evt-bathurst', name: 'Bathurst 12h 2026', durationMins: 720 },
          team: { id: 'team-blue' },
          source: RaceResultSource.ADMIN_IMPORT,
          eventNameOverride: 'League Bathurst Special',
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        })
      )

      expect(res).toEqual({
        success: true,
        subsessionId: 74123456,
        importedCount: 1,
        createdCount: 1,
        updatedCount: 0,
        driversCount: 3,
        eventName: 'League Bathurst Special',
        linkedEventId: 'evt-bathurst',
        results: [
          {
            iracingTeamId: -330963,
            teamName: 'Our Org Blue',
            created: true,
            driversCount: 3,
          },
        ],
      })

      expect(refreshFinalizedOutcomesForEvent).toHaveBeenCalledTimes(1)
      expect(refreshFinalizedOutcomesForEvent).toHaveBeenCalledWith('evt-bathurst')
      expect(revalidatePath).toHaveBeenCalledWith('/hall-of-fame')
      expect(revalidatePath).toHaveBeenCalledWith('/trophy-room')
      expect(revalidatePath).toHaveBeenCalledWith('/admin')
      expect(revalidatePath).toHaveBeenCalledWith('/events')
      expect(revalidatePath).toHaveBeenCalledWith('/events/evt-bathurst')
    })

    it('supports idempotent re-import and unlinked historical teams without event revalidation, marking non-SRG entries INSUFFICIENT_SRG_DRIVERS', async () => {
      vi.mocked(prisma.team.findMany).mockResolvedValueOnce([] as never)
      vi.mocked(upsertRaceResultFromSubsession).mockResolvedValueOnce({
        raceResult: {
          id: 'rr-2',
          eventName: 'iRacing Bathurst 12 Hour',
        } as never,
        created: false,
        driversCount: 2,
      })

      const res = await importSubsessionResultAction({
        subsessionId: 74123456,
        iracingTeamIds: [-999001],
      })

      expect(upsertRaceResultFromSubsession).toHaveBeenCalledWith(
        expect.objectContaining({
          event: null,
          team: null,
          source: RaceResultSource.ADMIN_IMPORT,
          eventNameOverride: null,
          countsForParticipation: false,
          qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        })
      )
      expect(res).toEqual({
        success: true,
        subsessionId: 74123456,
        importedCount: 1,
        createdCount: 0,
        updatedCount: 1,
        driversCount: 2,
        eventName: 'iRacing Bathurst 12 Hour',
        linkedEventId: null,
        results: [
          {
            iracingTeamId: -999001,
            teamName: 'External Rival Racing',
            created: false,
            driversCount: 2,
          },
        ],
      })

      expect(refreshFinalizedOutcomesForEvent).not.toHaveBeenCalled()
      expect(revalidatePath).toHaveBeenCalledWith('/hall-of-fame')
      expect(revalidatePath).toHaveBeenCalledWith('/trophy-room')
      expect(revalidatePath).toHaveBeenCalledWith('/admin')
      expect(revalidatePath).not.toHaveBeenCalledWith('/events')
    })
  })
})
