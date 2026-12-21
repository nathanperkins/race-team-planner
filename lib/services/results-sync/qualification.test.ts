import { describe, expect, it } from 'vitest'
import { ParticipationQualification, RegistrationOutcome } from '@/lib/generated/prisma/enums'
import { MAX_PG_INT32 } from './constants'
import {
  computeRegistrationOutcome,
  evaluateParticipationQualification,
  isTrophySplitBackfillCandidate,
  normalizeSplitCount,
  planExistingReconciliation,
  planQualificationReconciliation,
  planRegistrationOutcomeUpdates,
  planSplitCountBackfillQueue,
} from './qualification'
import type { OutcomeRaceResultRef } from './types'

describe('results-sync/qualification', () => {
  describe('evaluateParticipationQualification', () => {
    const srg = new Set([101, 102, 103])

    it('classifies non-team events as SOLO_ENTRY', () => {
      expect(
        evaluateParticipationQualification(false, [{ custId: 101 }, { custId: 102 }], srg)
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      })
    })

    it('classifies single-driver entries in team-enabled series as SOLO_ENTRY', () => {
      expect(
        evaluateParticipationQualification(
          true,
          [{ custId: 101 }, { custId: 101 }, { custId: 0 }],
          srg
        )
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.SOLO_ENTRY,
      })
    })

    it('qualifies multi-driver team entries with >= 2 distinct SRG drivers (including 0-lap entries)', () => {
      expect(
        evaluateParticipationQualification(true, [{ custId: 101 }, { custId: 102 }], srg)
      ).toEqual({
        countsForParticipation: true,
        qualificationReason: ParticipationQualification.QUALIFIED,
      })
    })

    it('marks multi-driver team entries with < 2 distinct SRG drivers as INSUFFICIENT_SRG_DRIVERS', () => {
      expect(
        evaluateParticipationQualification(true, [{ custId: 101 }, { custId: 999 }], srg)
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })
    })

    it('ignores invalid non-positive or non-integer custIds', () => {
      expect(
        evaluateParticipationQualification(
          true,
          [{ custId: -1 }, { custId: 0 }, { custId: 1.5 }],
          srg
        )
      ).toEqual({
        countsForParticipation: false,
        qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      })
    })
  })

  describe('computeRegistrationOutcome', () => {
    const baseResult = (overrides: Partial<OutcomeRaceResultRef> = {}): OutcomeRaceResultRef => ({
      id: 'rr-1',
      raceId: 'race-1',
      eventId: 'event-1',
      countsForParticipation: false,
      qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
      drivers: [{ userId: 'u-1', custId: 101 }],
      ...overrides,
    })

    it('ranks VERIFIED > SOLO_RACE > NO_SRG_TEAMMATE > DNS and matches by userId or custId', () => {
      expect(
        computeRegistrationOutcome({
          raceId: 'race-1',
          eventId: 'event-1',
          userId: 'u-1',
          iracingCustomerId: 101,
          eventRaceResults: [
            baseResult({
              id: 'rr-solo',
              qualificationReason: ParticipationQualification.SOLO_ENTRY,
            }),
            baseResult({
              id: 'rr-qual',
              raceId: null,
              countsForParticipation: true,
              qualificationReason: ParticipationQualification.QUALIFIED,
              drivers: [{ userId: null, custId: 101 }],
            }),
          ],
        })
      ).toBe(RegistrationOutcome.VERIFIED)

      expect(
        computeRegistrationOutcome({
          raceId: 'race-1',
          eventId: 'event-1',
          userId: 'u-1',
          iracingCustomerId: null,
          eventRaceResults: [
            baseResult({ qualificationReason: ParticipationQualification.SOLO_ENTRY }),
            baseResult({
              id: 'rr-2',
              qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            }),
          ],
        })
      ).toBe(RegistrationOutcome.SOLO_RACE)

      expect(
        computeRegistrationOutcome({
          raceId: 'race-1',
          eventId: 'event-1',
          userId: 'u-1',
          iracingCustomerId: null,
          eventRaceResults: [baseResult()],
        })
      ).toBe(RegistrationOutcome.NO_SRG_TEAMMATE)

      expect(
        computeRegistrationOutcome({
          raceId: 'race-1',
          eventId: 'event-1',
          userId: 'u-999',
          iracingCustomerId: 999,
          eventRaceResults: [baseResult()],
        })
      ).toBe(RegistrationOutcome.DNS)
    })

    it('ignores QUALIFIED results from a different raceId and eventId', () => {
      expect(
        computeRegistrationOutcome({
          raceId: 'race-1',
          eventId: 'event-1',
          userId: 'u-1',
          iracingCustomerId: 101,
          eventRaceResults: [
            baseResult({
              id: 'rr-other',
              raceId: 'race-other',
              eventId: 'event-other',
              countsForParticipation: true,
              qualificationReason: ParticipationQualification.QUALIFIED,
            }),
          ],
        })
      ).toBe(RegistrationOutcome.DNS)
    })
  })

  describe('planRegistrationOutcomeUpdates', () => {
    it('applies resultOverrides so dry-run plans match live outcomes and skips unchanged rows', () => {
      const plan = planRegistrationOutcomeUpdates({
        finalizedRaces: [{ id: 'race-1', eventId: 'event-1' }],
        raceRegistrations: [
          {
            id: 'reg-1',
            raceId: 'race-1',
            userId: 'u-1',
            resultOutcome: RegistrationOutcome.NO_SRG_TEAMMATE,
            user: { iracingCustomerId: 101 },
          },
          {
            id: 'reg-2',
            raceId: 'race-1',
            userId: 'u-2',
            resultOutcome: RegistrationOutcome.DNS,
            user: { iracingCustomerId: 202 },
          },
          {
            id: 'reg-3',
            raceId: 'race-1',
            userId: null,
            resultOutcome: null,
            user: null,
          },
        ],
        eventRaceResults: [
          {
            id: 'rr-1',
            raceId: 'race-1',
            eventId: 'event-1',
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ userId: 'u-1', custId: 101 }],
          },
          {
            id: 'rr-other',
            raceId: 'race-other',
            eventId: 'event-other',
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [{ userId: 'u-2', custId: 202 }],
          },
        ],
        resultOverrides: new Map([
          [
            'rr-1',
            {
              countsForParticipation: true,
              qualificationReason: ParticipationQualification.QUALIFIED,
            },
          ],
        ]),
      })

      expect(plan.updatedCount).toBe(1)
      expect(plan.countsByOutcome).toEqual({ [RegistrationOutcome.VERIFIED]: 1 })
      expect(plan.regIdsByOutcome.get(RegistrationOutcome.VERIFIED)).toEqual(['reg-1'])
    })
  })

  describe('planQualificationReconciliation', () => {
    const srg = new Set([101, 102])

    it('skips SOLO_ENTRY rows and tracks affected events/races', () => {
      const plan = planQualificationReconciliation(
        [
          {
            id: 'rr-solo',
            eventId: 'ev-solo',
            raceId: 'r-solo',
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.SOLO_ENTRY,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
          {
            id: 'rr-up',
            eventId: 'ev-up',
            raceId: 'r-up',
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
          {
            id: 'rr-down',
            eventId: 'ev-down',
            raceId: 'r-down',
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [{ custId: 101 }, { custId: 999 }],
          },
        ],
        srg
      )

      expect(plan.updates.map((u) => u.id)).toEqual(['rr-up', 'rr-down'])
      expect(plan.upgradedCount).toBe(1)
      expect(Array.from(plan.affectedEventIds)).toEqual(['ev-up', 'ev-down'])
      expect(Array.from(plan.affectedRaceIds)).toEqual(['r-up', 'r-down'])
    })

    it('respects onlyUpgrades and refreshOutcomesForAll options', () => {
      const plan = planQualificationReconciliation(
        [
          {
            id: 'rr-up',
            eventId: 'ev-up',
            raceId: 'r-up',
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
          {
            id: 'rr-down',
            eventId: 'ev-down',
            raceId: 'r-down',
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [{ custId: 101 }, { custId: 999 }],
          },
        ],
        srg,
        { onlyUpgrades: true, refreshOutcomesForAll: true }
      )

      expect(plan.updates).toEqual([
        {
          id: 'rr-up',
          eventId: 'ev-up',
          raceId: 'r-up',
          countsForParticipation: true,
          qualificationReason: ParticipationQualification.QUALIFIED,
        },
      ])
      expect(plan.upgradedCount).toBe(1)
      expect(Array.from(plan.affectedEventIds)).toEqual(['ev-up', 'ev-down'])
      expect(Array.from(plan.affectedRaceIds)).toEqual(['r-up', 'r-down'])
    })
  })

  describe('planExistingReconciliation', () => {
    it('treats negative iracingTeamId (non-SOLO_ENTRY) as team event and classifies upgrades/downgrades/reclassifications', () => {
      const startTime = new Date('2026-06-01T14:00:00.000Z')
      const plan = planExistingReconciliation(
        [
          {
            id: 'rr-upgrade',
            subsessionId: 1,
            iracingTeamId: -330963,
            eventName: 'Event 1',
            startTime,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
          {
            id: 'rr-downgrade',
            subsessionId: 2,
            iracingTeamId: -330964,
            eventName: 'Event 2',
            startTime,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [{ custId: 101 }, { custId: 999 }],
          },
          {
            id: 'rr-downgrade-solo',
            subsessionId: 5,
            iracingTeamId: 101, // positive synthetic solo ID
            eventName: 'Event 5',
            startTime,
            countsForParticipation: true,
            qualificationReason: ParticipationQualification.QUALIFIED,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
          {
            id: 'rr-reclassify',
            subsessionId: 3,
            iracingTeamId: 101, // positive synthetic solo ID
            eventName: 'Event 3',
            startTime,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
            drivers: [{ custId: 101 }],
          },
          {
            id: 'rr-unchanged-solo',
            subsessionId: 4,
            iracingTeamId: -330965,
            eventName: 'Event 4',
            startTime,
            countsForParticipation: false,
            qualificationReason: ParticipationQualification.SOLO_ENTRY,
            drivers: [{ custId: 101 }, { custId: 102 }],
          },
        ],
        new Set([101, 102])
      )

      expect(plan.resultsUpgraded).toBe(1)
      expect(plan.resultsDowngraded).toBe(2)
      expect(plan.resultsReclassified).toBe(1)
      expect(plan.resultOverrides.get('rr-upgrade')?.qualificationReason).toBe(
        ParticipationQualification.QUALIFIED
      )
      expect(plan.resultOverrides.get('rr-downgrade')?.qualificationReason).toBe(
        ParticipationQualification.INSUFFICIENT_SRG_DRIVERS
      )
      expect(plan.resultOverrides.get('rr-downgrade-solo')?.qualificationReason).toBe(
        ParticipationQualification.SOLO_ENTRY
      )
      expect(plan.resultOverrides.get('rr-reclassify')?.qualificationReason).toBe(
        ParticipationQualification.SOLO_ENTRY
      )
      expect(plan.resultOverrides.has('rr-unchanged-solo')).toBe(false)
      expect(plan.resultIdsByTarget.get(ParticipationQualification.QUALIFIED)).toEqual([
        'rr-upgrade',
      ])
      expect(
        plan.resultIdsByTarget.get(ParticipationQualification.INSUFFICIENT_SRG_DRIVERS)
      ).toEqual(['rr-downgrade'])
      expect(plan.resultIdsByTarget.get(ParticipationQualification.SOLO_ENTRY)).toEqual([
        'rr-downgrade-solo',
        'rr-reclassify',
      ])
      expect(plan.changes).toEqual([
        {
          id: 'rr-upgrade',
          subsessionId: 1,
          eventName: 'Event 1',
          startTime,
          fromReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
          toReason: ParticipationQualification.QUALIFIED,
        },
        {
          id: 'rr-downgrade',
          subsessionId: 2,
          eventName: 'Event 2',
          startTime,
          fromReason: ParticipationQualification.QUALIFIED,
          toReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
        },
        {
          id: 'rr-downgrade-solo',
          subsessionId: 5,
          eventName: 'Event 5',
          startTime,
          fromReason: ParticipationQualification.QUALIFIED,
          toReason: ParticipationQualification.SOLO_ENTRY,
        },
        {
          id: 'rr-reclassify',
          subsessionId: 3,
          eventName: 'Event 3',
          startTime,
          fromReason: ParticipationQualification.INSUFFICIENT_SRG_DRIVERS,
          toReason: ParticipationQualification.SOLO_ENTRY,
        },
      ])
    })
  })

  describe('normalizeSplitCount, isTrophySplitBackfillCandidate, and planSplitCountBackfillQueue', () => {
    it('accepts only positive safe int32 values for splitCount', () => {
      expect(normalizeSplitCount(1)).toBe(1)
      expect(normalizeSplitCount(MAX_PG_INT32)).toBe(MAX_PG_INT32)
      expect(normalizeSplitCount(0)).toBeNull()
      expect(normalizeSplitCount(-2)).toBeNull()
      expect(normalizeSplitCount(MAX_PG_INT32 + 1)).toBeNull()
      expect(normalizeSplitCount(2.5)).toBeNull()
      expect(normalizeSplitCount(null)).toBeNull()
    })

    it('uses inclusive 5-minute-ceiled Dentistry rule and podium eligibility', () => {
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: false,
          isDisqualified: false,
          finishPositionInClass: 1,
          incidents: 0,
          raceDurationMins: 120,
        })
      ).toBe(false)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: true,
          finishPositionInClass: 1,
          incidents: 0,
          raceDurationMins: 120,
        })
      ).toBe(false)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 2,
          incidents: 99,
          raceDurationMins: null,
        })
      ).toBe(true)
      // 116m rounds up to 120m (2h) -> BRONZE (4/hr) allows <= 8 incidents inclusively (9 fails)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 8,
          incidents: 8,
          raceDurationMins: 116,
        })
      ).toBe(true)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 8,
          incidents: 9,
          raceDurationMins: 116,
        })
      ).toBe(false)
      expect(
        isTrophySplitBackfillCandidate({
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 8,
          incidents: 50,
          raceDurationMins: 60,
        })
      ).toBe(false)
    })

    it('filters and deduplicates backfill queue by subsessionId preserving encounter order', () => {
      const { trophyCandidates, queue } = planSplitCountBackfillQueue([
        {
          subsessionId: 200,
          eventName: 'Spa',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 1,
          incidents: 2,
          raceDurationMins: 120,
        },
        {
          subsessionId: 200,
          eventName: 'Spa',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 3,
          incidents: 4,
          raceDurationMins: 120,
        },
        {
          subsessionId: 201,
          eventName: 'Skip DQ',
          isFinished: true,
          isDisqualified: true,
          finishPositionInClass: 1,
          incidents: 0,
          raceDurationMins: 120,
        },
        {
          subsessionId: 202,
          eventName: 'Monza',
          isFinished: true,
          isDisqualified: false,
          finishPositionInClass: 2,
          incidents: 5,
          raceDurationMins: 180,
        },
      ])

      expect(trophyCandidates).toHaveLength(3)
      expect(queue).toEqual([
        { subsessionId: 200, rowCount: 2, eventName: 'Spa' },
        { subsessionId: 202, rowCount: 1, eventName: 'Monza' },
      ])
    })
  })
})
