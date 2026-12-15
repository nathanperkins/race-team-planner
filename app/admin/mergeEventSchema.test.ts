import { describe, expect, it } from 'vitest'
import { mergeEventSchema } from './mergeEventSchema'

describe('mergeEventSchema', () => {
  const validPayload = {
    sourceEventId: 'evt_manual_1',
    targetEventId: 'evt_synced_2',
    raceMapping: {
      race_src_1: 'race_tgt_1',
    },
    carClassMapping: {
      cls_src_1: 'cls_tgt_1',
    },
  }

  it('accepts a valid merge payload', () => {
    const result = mergeEventSchema.safeParse(validPayload)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toEqual(validPayload)
    }
  })

  it('rejects identical sourceEventId and targetEventId', () => {
    const result = mergeEventSchema.safeParse({
      ...validPayload,
      targetEventId: validPayload.sourceEventId,
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toMatch(/different/i)
    }
  })

  it('rejects invalid event IDs (path traversal, spaces, overly long, empty)', () => {
    for (const badId of ['', '../etc', 'id with space', 'a'.repeat(65), 'id?foo=bar']) {
      expect(mergeEventSchema.safeParse({ ...validPayload, sourceEventId: badId }).success).toBe(
        false
      )
      expect(mergeEventSchema.safeParse({ ...validPayload, targetEventId: badId }).success).toBe(
        false
      )
    }
  })

  it('rejects invalid keys or values in raceMapping and carClassMapping', () => {
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        raceMapping: { 'bad/key': 'race_tgt_1' },
      }).success
    ).toBe(false)

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        raceMapping: { race_src_1: '' },
      }).success
    ).toBe(false)

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        carClassMapping: { cls_src_1: 'bad value' },
      }).success
    ).toBe(false)

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        carClassMapping: { constructor: 'cls_tgt_1' },
      }).success
    ).toBe(false)
  })

  it('rejects mappings exceeding 50 entries', () => {
    const tooManyRaces: Record<string, string> = {}
    for (let i = 0; i < 51; i++) {
      tooManyRaces[`src_${i}`] = `tgt_${i}`
    }

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        raceMapping: tooManyRaces,
      }).success
    ).toBe(false)

    const tooManyClasses: Record<string, string> = {}
    for (let i = 0; i < 51; i++) {
      tooManyClasses[`cls_${i}`] = `tgt_${i}`
    }

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        carClassMapping: tooManyClasses,
      }).success
    ).toBe(false)
  })

  it('accepts optional keptEventThreadId and keptTeamThreadIds with valid keys and IDs', () => {
    const payloadWithThreads = {
      ...validPayload,
      keptEventThreadId: '1400000000000000001',
      keptTeamThreadIds: {
        'race_tgt_1:team_red': '1400000000000000010',
      },
    }
    const result = mergeEventSchema.safeParse(payloadWithThreads)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toEqual(payloadWithThreads)
    }
  })

  it('rejects malformed keptEventThreadId or keptTeamThreadIds entries', () => {
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        keptEventThreadId: 'bad thread id',
      }).success
    ).toBe(false)

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        keptTeamThreadIds: { 'missing-colon': '1400000000000000010' },
      }).success
    ).toBe(false)

    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        keptTeamThreadIds: { 'race_tgt_1:team_red': 'bad/thread' },
      }).success
    ).toBe(false)

    const tooManyThreads: Record<string, string> = {}
    for (let i = 0; i < 51; i++) {
      tooManyThreads[`race_1:team_${i}`] = `thread_${i}`
    }
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        keptTeamThreadIds: tooManyThreads,
      }).success
    ).toBe(false)
  })

  it('accepts optional boolean allowSyncedSource and rejects non-boolean values', () => {
    expect(mergeEventSchema.safeParse(validPayload).success).toBe(true)
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        allowSyncedSource: true,
      }).success
    ).toBe(true)
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        allowSyncedSource: false,
      }).success
    ).toBe(true)
    expect(
      mergeEventSchema.safeParse({
        ...validPayload,
        allowSyncedSource: 'true',
      }).success
    ).toBe(false)
  })
})
