import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BACKFILL_PACE_MS,
  parseIRacePlanBackfillArgs,
  runIRacePlanBackfill,
} from './backfill-iraceplan-links'

describe('parseIRacePlanBackfillArgs', () => {
  it('defaults to dry-run mode with default pace', () => {
    expect(parseIRacePlanBackfillArgs([])).toEqual({
      dryRun: true,
      paceMs: DEFAULT_BACKFILL_PACE_MS,
      help: false,
    })
  })

  it('supports --apply, --dry-run, --pace-ms, and --help', () => {
    expect(parseIRacePlanBackfillArgs(['--apply', '--pace-ms=100'])).toEqual({
      dryRun: false,
      paceMs: 100,
      help: false,
    })
    expect(parseIRacePlanBackfillArgs(['--dry-run'])).toEqual({
      dryRun: true,
      paceMs: DEFAULT_BACKFILL_PACE_MS,
      help: false,
    })
    expect(parseIRacePlanBackfillArgs(['--help']).help).toBe(true)
  })

  it('rejects conflicting flags and invalid arguments', () => {
    expect(() => parseIRacePlanBackfillArgs(['--dry-run', '--apply'])).toThrow(/both/)
    expect(() => parseIRacePlanBackfillArgs(['--pace-ms=-1'])).toThrow(/Invalid --pace-ms/)
    expect(() => parseIRacePlanBackfillArgs(['--unknown'])).toThrow(/Unknown argument/)
  })
})

describe('runIRacePlanBackfill', () => {
  it('runs backfillFn in dry-run mode by default and apply mode with --apply', async () => {
    const backfillFn = vi.fn().mockResolvedValue({
      success: true,
      dryRun: true,
      candidatesChecked: 3,
      skippedAlreadyLinked: 1,
      matchedWithStrategies: 1,
      skippedEmptyShell: 1,
      skippedAmbiguous: 0,
      updatedCount: 0,
      plannedLinks: [],
    })

    expect(await runIRacePlanBackfill([], { backfillFn })).toBe(0)
    expect(backfillFn).toHaveBeenCalledWith({
      dryRun: true,
      paceDelayMs: DEFAULT_BACKFILL_PACE_MS,
    })

    backfillFn.mockClear()
    expect(await runIRacePlanBackfill(['--apply', '--pace-ms=0'], { backfillFn })).toBe(0)
    expect(backfillFn).toHaveBeenCalledWith({
      dryRun: false,
      paceDelayMs: 0,
    })
  })

  it('returns exit code 1 when backfill reports failure', async () => {
    const backfillFn = vi.fn().mockResolvedValue({
      success: false,
      dryRun: true,
      candidatesChecked: 0,
      skippedAlreadyLinked: 0,
      matchedWithStrategies: 0,
      skippedEmptyShell: 0,
      skippedAmbiguous: 0,
      updatedCount: 0,
      plannedLinks: [],
      error: 'IRACEPLAN_API_KEY is not configured',
    })

    expect(await runIRacePlanBackfill([], { backfillFn })).toBe(1)
  })
})
