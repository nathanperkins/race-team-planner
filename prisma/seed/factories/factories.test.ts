import { beforeEach, describe, expect, it } from 'vitest'
import {
  ParticipationQualification,
  RaceResultSource,
  UserRole,
} from '@/lib/generated/prisma/enums'
import { SEED_IDS } from '../ids'
import {
  buildAccountCreateInput,
  buildCarClassCreateInput,
  buildEventCreateInput,
  buildEventUpsertArgs,
  buildManualDriverCreateInput,
  buildRaceCreateInput,
  buildRaceResultCreateInput,
  buildRaceResultDriverCreateInput,
  buildRaceResultDriverUpsertArgs,
  buildRaceResultUpsertArgs,
  buildRegistrationCreateInput,
  buildRegistrationUpsertArgs,
  buildTeamCreateInput,
  buildTeamMemberCreateInput,
  buildTeamUpsertArgs,
  buildUserCreateInput,
  driverStint,
  fromSeedUser,
  guestDriver,
  resetFactorySequenceForTesting,
} from './index'

beforeEach(() => {
  resetFactorySequenceForTesting()
})

describe('prisma/seed/factories pure builders', () => {
  it('generates unique monotonic defaults across consecutive calls', () => {
    const u1 = buildUserCreateInput()
    const u2 = buildUserCreateInput()
    expect(u1.email).not.toBe(u2.email)
    expect(u1.iracingCustomerId).not.toBe(u2.iracingCustomerId)

    const c1 = buildCarClassCreateInput()
    const c2 = buildCarClassCreateInput()
    expect(c1.externalId).not.toBe(c2.externalId)

    const tm1 = buildTeamMemberCreateInput()
    const tm2 = buildTeamMemberCreateInput()
    expect(tm1.custId).not.toBe(tm2.custId)

    const a1 = buildAccountCreateInput('user_1')
    const a2 = buildAccountCreateInput('user_1')
    expect(a1.providerAccountId).not.toBe(a2.providerAccountId)
    expect(Object.keys(a1).sort()).toEqual(['provider', 'providerAccountId', 'type', 'userId'])

    const e1 = buildEventCreateInput()
    const e2 = buildEventCreateInput()
    expect(e1.externalId).not.toBe(e2.externalId)
    expect(buildEventCreateInput({ externalId: null }).externalId).toBeNull()

    const r1 = buildRaceCreateInput({ eventId: 'evt_1' })
    const r2 = buildRaceCreateInput({ eventId: 'evt_1' })
    expect(r1.externalId).not.toBe(r2.externalId)
    expect(r1.startTime).not.toEqual(r2.startTime)
    expect(buildRaceCreateInput({ eventId: 'evt_1', externalId: null }).externalId).toBeNull()

    const rr1 = buildRaceResultCreateInput()
    const rr2 = buildRaceResultCreateInput()
    expect(rr1.subsessionId).not.toBe(rr2.subsessionId)
    expect(rr1.iracingTeamId).not.toBe(rr2.iracingTeamId)

    const d1 = buildRaceResultDriverCreateInput({ raceResultId: 'rr_1' })
    const d2 = buildRaceResultDriverCreateInput({ raceResultId: 'rr_1' })
    expect(d1.custId).not.toBe(d2.custId)

    const md1 = buildManualDriverCreateInput()
    const md2 = buildManualDriverCreateInput()
    expect(md1.name).not.toBe(md2.name)
  })

  it('defaults Team and RaceResult iracingTeamId to strictly negative integers', () => {
    const teams = Array.from({ length: 5 }, () => buildTeamCreateInput())
    const iracingTeamIds = teams.map((t) => t.iracingTeamId)
    for (const id of iracingTeamIds) {
      expect(id).toBeLessThan(0)
    }
    expect(new Set(iracingTeamIds).size).toBe(5)

    const results = Array.from({ length: 5 }, () => buildRaceResultCreateInput())
    for (const result of results) {
      expect(result.iracingTeamId).toBeLessThan(0)
    }
    expect(new Set(results.map((r) => r.iracingTeamId)).size).toBe(5)
  })

  it('supports optional nested RacerStats and token-free Account on User creation', () => {
    const user = buildUserCreateInput({
      role: UserRole.ADMIN,
      stats: { irating: 3500 },
      account: { providerAccountId: 'discord_123' },
    })

    expect(user.role).toBe(UserRole.ADMIN)
    expect(user.racerStats?.create).toMatchObject({ categoryId: 5, irating: 3500 })
    expect(user.accounts?.create).toEqual({
      type: 'oauth',
      provider: 'discord',
      providerAccountId: 'discord_123',
    })
  })

  it('emits { connect } on create and { set } on update for Team and Event M2M upsert builders', () => {
    const teamUpsert = buildTeamUpsertArgs({
      id: SEED_IDS.teams.red,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      name: '[MOCK] Team Red Racing',
      alias: 'Red Racing',
      requiredForOnboarding: true,
      memberUserIds: [SEED_IDS.users.alice, SEED_IDS.users.bob],
      teamMemberIds: ['tm_1', 'tm_2'],
    })

    expect(teamUpsert.create.members).toEqual({
      connect: [{ id: SEED_IDS.users.alice }, { id: SEED_IDS.users.bob }],
    })
    expect(teamUpsert.create.teamMembers).toEqual({
      connect: [{ id: 'tm_1' }, { id: 'tm_2' }],
    })
    expect(teamUpsert.update.members).toEqual({
      set: [{ id: SEED_IDS.users.alice }, { id: SEED_IDS.users.bob }],
    })
    expect(teamUpsert.update.teamMembers).toEqual({
      set: [{ id: 'tm_1' }, { id: 'tm_2' }],
    })

    const startTime = new Date('2026-10-24T14:00:00.000Z')
    const endTime = new Date('2026-10-24T20:00:00.000Z')
    const eventUpsert = buildEventUpsertArgs({
      id: SEED_IDS.events.petitCompleted,
      name: '[MOCK] Petit Le Mans 6hr',
      track: 'Road Atlanta',
      startTime,
      endTime,
      carClassIds: ['cc_gt3', 'cc_gtp'],
    })

    expect(eventUpsert.create.carClasses).toEqual({
      connect: [{ id: 'cc_gt3' }, { id: 'cc_gtp' }],
    })
    expect(eventUpsert.update.carClasses).toEqual({
      set: [{ id: 'cc_gt3' }, { id: 'cc_gtp' }],
    })
  })

  it('synchronizes raceTeamId, teamId, and carClassId from a RaceTeam handle on Registration', () => {
    const handle = { id: 'rt_red_1', teamId: SEED_IDS.teams.red, carClassId: 'cc_gt3' }

    const created = buildRegistrationCreateInput({
      userId: SEED_IDS.users.alice,
      raceId: SEED_IDS.races.sebring1,
      raceTeam: handle,
      notes: 'Lead stint',
    })
    expect(created).toEqual({
      userId: SEED_IDS.users.alice,
      raceId: SEED_IDS.races.sebring1,
      raceTeamId: 'rt_red_1',
      teamId: SEED_IDS.teams.red,
      carClassId: 'cc_gt3',
      notes: 'Lead stint',
    })

    const upserted = buildRegistrationUpsertArgs({
      userId: SEED_IDS.users.alice,
      raceId: SEED_IDS.races.sebring1,
      raceTeam: handle,
    })
    expect(upserted.where).toEqual({
      userId_raceId: { userId: SEED_IDS.users.alice, raceId: SEED_IDS.races.sebring1 },
    })
    expect(upserted.update).toMatchObject({
      raceTeamId: 'rt_red_1',
      teamId: SEED_IDS.teams.red,
      carClassId: 'cc_gt3',
    })

    // Nullable handle carClassId falls back to explicit carClassId
    const fallback = buildRegistrationCreateInput({
      userId: SEED_IDS.users.bob,
      raceId: SEED_IDS.races.sebring1,
      raceTeam: { id: 'rt_null_class', teamId: SEED_IDS.teams.blue, carClassId: null },
      carClassId: 'cc_gtp',
    })
    expect(fallback).toMatchObject({
      raceTeamId: 'rt_null_class',
      teamId: SEED_IDS.teams.blue,
      carClassId: 'cc_gtp',
    })

    // Manual driver upsert uses manualDriverId_raceId composite key
    const manualUpsert = buildRegistrationUpsertArgs({
      manualDriverId: SEED_IDS.manualDrivers.racer1,
      raceId: SEED_IDS.races.daytona1,
      carClassId: 'cc_gt3',
    })
    expect(manualUpsert.where).toEqual({
      manualDriverId_raceId: {
        manualDriverId: SEED_IDS.manualDrivers.racer1,
        raceId: SEED_IDS.races.daytona1,
      },
    })
    expect(manualUpsert.create).toMatchObject({
      manualDriverId: SEED_IDS.manualDrivers.racer1,
      raceTeamId: null,
      teamId: null,
      carClassId: 'cc_gt3',
    })

    // Rejects mismatched carClassId, teamId, or raceTeamId when handle is supplied
    expect(() =>
      buildRegistrationCreateInput({
        userId: SEED_IDS.users.alice,
        raceId: SEED_IDS.races.sebring1,
        raceTeam: handle,
        carClassId: 'cc_lmp2',
      })
    ).toThrow(/disagrees with RaceTeam/)

    expect(() =>
      buildRegistrationCreateInput({
        userId: SEED_IDS.users.alice,
        raceId: SEED_IDS.races.sebring1,
        raceTeam: handle,
        teamId: SEED_IDS.teams.blue,
      })
    ).toThrow(/teamId.*disagrees with RaceTeam/)

    expect(() =>
      buildRegistrationCreateInput({
        userId: SEED_IDS.users.alice,
        raceId: SEED_IDS.races.sebring1,
        raceTeam: handle,
        raceTeamId: 'rt_other',
      })
    ).toThrow(/raceTeamId.*disagrees with RaceTeam/)

    // Rejects raw raceTeamId without a RaceTeam handle
    expect(() =>
      buildRegistrationCreateInput({
        userId: SEED_IDS.users.alice,
        raceId: SEED_IDS.races.sebring1,
        raceTeamId: 'rt_red_1',
        carClassId: 'cc_gt3',
      })
    ).toThrow(/requires a RaceTeam handle/)

    // Rejects unassigned registration missing carClassId
    expect(() =>
      buildRegistrationCreateInput({
        userId: SEED_IDS.users.alice,
        raceId: SEED_IDS.races.sebring1,
      })
    ).toThrow(/requires explicit carClassId/)
  })

  it('formats user and guest RaceResultDriver entries cleanly without mutating refs', () => {
    const aliceRef = fromSeedUser({
      id: SEED_IDS.users.alice,
      iracingCustomerId: SEED_IDS.iracingCustIds.alice,
      iracingName: 'Alice Anderson',
      name: 'Mock Alice (AI)',
    })
    const guestRef = guestDriver(SEED_IDS.iracingCustIds.unregisteredGuest, 'Guest Ringersmith')
    const aliceSnapshot = { ...aliceRef }
    const guestSnapshot = { ...guestRef }

    const stint1 = driverStint(aliceRef, 142, 2)
    const stint2 = driverStint(guestRef, 38, 3)

    expect(stint1).toEqual({
      custId: SEED_IDS.iracingCustIds.alice,
      userId: SEED_IDS.users.alice,
      displayName: 'Alice Anderson',
      lapsComplete: 142,
      incidents: 2,
    })
    expect(stint2).toEqual({
      custId: SEED_IDS.iracingCustIds.unregisteredGuest,
      userId: null,
      displayName: 'Guest Ringersmith',
      lapsComplete: 38,
      incidents: 3,
    })

    // Driver refs remain untouched across reuse
    expect(aliceRef).toEqual(aliceSnapshot)
    expect(guestRef).toEqual(guestSnapshot)

    expect(() =>
      fromSeedUser({
        id: 'user_no_cust',
        iracingCustomerId: null,
        iracingName: null,
        name: 'No Cust',
      })
    ).toThrow(/missing iracingCustomerId/)

    const driverUpsert = buildRaceResultDriverUpsertArgs('rr_1', stint1)
    expect(driverUpsert.where).toEqual({
      raceResultId_custId: { raceResultId: 'rr_1', custId: SEED_IDS.iracingCustIds.alice },
    })

    const resultUpsert = buildRaceResultUpsertArgs({
      subsessionId: SEED_IDS.subsessions.petitDualGold,
      iracingTeamId: SEED_IDS.iracingTeamIds.red,
      raceId: SEED_IDS.races.petit1,
      eventId: SEED_IDS.events.petitCompleted,
      teamId: SEED_IDS.teams.red,
      carClassId: 'cc_gt3',
      eventName: '[MOCK] Petit Le Mans 6hr',
      seriesName: 'iRacing Endurance Series',
      trackName: 'Road Atlanta',
      trackConfig: 'Full Course',
      carClassName: 'GT3',
      teamName: '[MOCK] Team Red Racing',
      startTime: new Date('2026-10-24T14:00:00.000Z'),
      raceDurationMins: 360,
      finishPosition: 1,
      finishPositionInClass: 1,
      carsInClass: 18,
      carsOverall: 48,
      splitCount: 8,
      strengthOfField: 3120,
      lapsComplete: 415,
      incidents: 4,
      reasonOut: 'Running',
      reasonOutId: 0,
      isDisqualified: false,
      isFinished: true,
      countsForParticipation: true,
      qualificationReason: ParticipationQualification.QUALIFIED,
      source: RaceResultSource.AUTO_SYNC,
    })
    expect(resultUpsert.where).toEqual({
      subsessionId_iracingTeamId: {
        subsessionId: SEED_IDS.subsessions.petitDualGold,
        iracingTeamId: SEED_IDS.iracingTeamIds.red,
      },
    })
    expect(resultUpsert.create.splitCount).toBe(8)
  })
})
