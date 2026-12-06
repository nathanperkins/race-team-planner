import { describe, expect, it } from 'vitest'
import {
  buildEventTeamThreadsMap,
  extractSnapshotCarClassByTeamId,
  getRaceTeamThreads,
  isPlainRecord,
  normalizeTeamsSnapshot,
  resolveRaceTeamThreads,
  setRaceTeamThreads,
} from './discord-thread-map'

describe('discord-thread-map', () => {
  describe('isPlainRecord', () => {
    it('returns true for plain objects and false for null, arrays, and primitives', () => {
      expect(isPlainRecord({})).toBe(true)
      expect(isPlainRecord({ a: 1 })).toBe(true)
      expect(isPlainRecord(null)).toBe(false)
      expect(isPlainRecord(undefined)).toBe(false)
      expect(isPlainRecord([])).toBe(false)
      expect(isPlainRecord('string')).toBe(false)
      expect(isPlainRecord(123)).toBe(false)
      expect(isPlainRecord(true)).toBe(false)
    })
  })

  describe('getRaceTeamThreads', () => {
    it('returns an empty object for null, undefined, arrays, primitives, or missing raceId', () => {
      expect(getRaceTeamThreads(null, 'race-1')).toEqual({})
      expect(getRaceTeamThreads(undefined, 'race-1')).toEqual({})
      expect(getRaceTeamThreads([], 'race-1')).toEqual({})
      expect(getRaceTeamThreads('invalid', 'race-1')).toEqual({})
      expect(getRaceTeamThreads({ 'race-2': { 'team-1': 'thread-1' } }, 'race-1')).toEqual({})
    })

    it('returns a fresh cloned map scoped to raceId and filters invalid/empty values', () => {
      const raw = {
        'race-1': {
          'team-a': 'thread-a',
          'team-b': '',
          'team-c': 123,
          'team-d': null,
        },
        'race-2': {
          'team-a': 'thread-a-race2',
        },
      }

      const result = getRaceTeamThreads(raw, 'race-1')
      expect(result).toEqual({ 'team-a': 'thread-a' })

      // Mutating returned object does not mutate raw input
      result['team-x'] = 'mutated'
      expect(raw['race-1']).not.toHaveProperty('team-x')
      expect(getRaceTeamThreads(raw, 'race-2')).toEqual({ 'team-a': 'thread-a-race2' })
    })

    it('returns empty object when race entry is not a plain object', () => {
      expect(getRaceTeamThreads({ 'race-1': 'legacy-string' }, 'race-1')).toEqual({})
      expect(getRaceTeamThreads({ 'race-1': ['a'] }, 'race-1')).toEqual({})
    })
  })

  describe('setRaceTeamThreads', () => {
    it('sets threads for a race without mutating the original object and preserves sibling races', () => {
      const raw = {
        'race-1': { 'team-1': 'thread-10am' },
        'race-2': { 'team-1': 'thread-5pm' },
      }

      const updated = setRaceTeamThreads(raw, 'race-2', {
        'team-1': 'thread-5pm-new',
        'team-2': 'thread-5pm-team2',
      })

      expect(updated).toEqual({
        'race-1': { 'team-1': 'thread-10am' },
        'race-2': {
          'team-1': 'thread-5pm-new',
          'team-2': 'thread-5pm-team2',
        },
      })
      // Original object is untouched
      expect(raw['race-2']).toEqual({ 'team-1': 'thread-5pm' })
      // Sibling entry is cloned
      expect(updated['race-1']).not.toBe(raw['race-1'])
    })

    it('prunes empty race entries when setting an empty map or only empty strings', () => {
      const raw = {
        'race-1': { 'team-1': 'thread-10am' },
        'race-2': { 'team-1': 'thread-5pm' },
      }

      expect(setRaceTeamThreads(raw, 'race-2', {})).toEqual({
        'race-1': { 'team-1': 'thread-10am' },
      })
      expect(setRaceTeamThreads(raw, 'race-2', { 'team-1': '' })).toEqual({
        'race-1': { 'team-1': 'thread-10am' },
      })
    })

    it('handles null or malformed raw input cleanly', () => {
      expect(setRaceTeamThreads(null, 'race-1', { 'team-1': 'thread-1' })).toEqual({
        'race-1': { 'team-1': 'thread-1' },
      })
      expect(setRaceTeamThreads(null, 'race-1', {})).toEqual({})
    })
  })

  describe('resolveRaceTeamThreads & buildEventTeamThreadsMap', () => {
    it('prefers canonical RaceTeam.discordThreadId over legacy Event.discordTeamThreads while preserving legacy fallbacks', () => {
      const legacy = {
        'race-1': {
          'team-1': 'legacy-thread-1',
          'team-2': 'legacy-emptied-thread-2',
        },
      }
      const raceTeams = [
        { teamId: 'team-1', discordThreadId: 'canonical-thread-1' },
        { teamId: 'team-3', discordThreadId: 'canonical-thread-3' },
        { teamId: 'team-4', discordThreadId: null },
        { teamId: '__proto__', discordThreadId: 'bad' },
      ]

      expect(resolveRaceTeamThreads(raceTeams, legacy, 'race-1')).toEqual({
        'team-1': 'canonical-thread-1',
        'team-2': 'legacy-emptied-thread-2',
        'team-3': 'canonical-thread-3',
      })
    })

    it('builds a full race-scoped event map combining RaceTeam rows and legacy JSON across races', () => {
      const legacy = {
        'race-1': { 'team-1': 'legacy-r1-t1' },
        'race-legacy': { 'team-9': 'legacy-only' },
      }
      const races = [
        {
          id: 'race-1',
          raceTeams: [{ teamId: 'team-1', discordThreadId: 'canonical-r1-t1' }],
        },
        {
          id: 'race-2',
          raceTeams: [{ teamId: 'team-2', discordThreadId: 'canonical-r2-t2' }],
        },
      ]

      expect(buildEventTeamThreadsMap(races, legacy)).toEqual({
        'race-1': { 'team-1': 'canonical-r1-t1' },
        'race-2': { 'team-2': 'canonical-r2-t2' },
        'race-legacy': { 'team-9': 'legacy-only' },
      })
    })
  })

  describe('normalizeTeamsSnapshot', () => {
    it('returns null for non-record values and empty object for empty snapshot', () => {
      expect(normalizeTeamsSnapshot(null)).toBeNull()
      expect(normalizeTeamsSnapshot(undefined)).toBeNull()
      expect(normalizeTeamsSnapshot([])).toBeNull()
      expect(normalizeTeamsSnapshot('bad')).toBeNull()
      expect(normalizeTeamsSnapshot({})).toEqual({})
    })

    it('normalizes structured snapshot entries and preserves optional carClass fields', () => {
      expect(
        normalizeTeamsSnapshot({
          'reg-1': {
            teamId: 'team-1',
            driverName: 'Alice',
            carClassId: 'cc-1',
            carClassName: 'GT3',
          },
          'reg-2': {
            teamId: null,
            driverName: 'Bob',
          },
        })
      ).toEqual({
        'reg-1': {
          teamId: 'team-1',
          driverName: 'Alice',
          carClassId: 'cc-1',
          carClassName: 'GT3',
        },
        'reg-2': {
          teamId: null,
          driverName: 'Bob',
        },
      })
    })

    it('normalizes legacy Record<regId, teamId | null> snapshots', () => {
      expect(
        normalizeTeamsSnapshot({
          'reg-1': 'team-1',
          'reg-2': null,
        })
      ).toEqual({
        'reg-1': { teamId: 'team-1', driverName: 'Driver' },
        'reg-2': { teamId: null, driverName: 'Driver' },
      })
    })
  })

  describe('extractSnapshotCarClassByTeamId', () => {
    it('returns empty object for non-record or legacy snapshots', () => {
      expect(extractSnapshotCarClassByTeamId(null)).toEqual({})
      expect(extractSnapshotCarClassByTeamId({ 'reg-1': 'team-1' })).toEqual({})
    })

    it('extracts carClassName per teamId and skips missing or empty values', () => {
      expect(
        extractSnapshotCarClassByTeamId({
          'reg-1': { teamId: 'team-1', driverName: 'Alice', carClassName: 'GT3' },
          'reg-2': { teamId: 'team-2', driverName: 'Bob', carClassName: '' },
          'reg-3': { teamId: null, driverName: 'Carol', carClassName: 'LMP2' },
          'reg-4': { teamId: 'team-3', driverName: 'Dave', carClassName: 'GTP' },
        })
      ).toEqual({
        'team-1': 'GT3',
        'team-3': 'GTP',
      })
    })

    it('ignores unsafe prototype keys across all helpers', () => {
      const poisoned = JSON.parse(
        '{"__proto__":{"team-1":"bad"},"race-1":{"__proto__":"bad","constructor":"bad","team-1":"ok"}}'
      )
      expect(getRaceTeamThreads(poisoned, '__proto__')).toEqual({})
      expect(getRaceTeamThreads(poisoned, 'toString')).toEqual({})
      expect(getRaceTeamThreads(poisoned, 'race-1')).toEqual({ 'team-1': 'ok' })

      const updated = setRaceTeamThreads(poisoned, 'race-1', {
        __proto__: 'bad',
        prototype: 'bad',
        'team-2': 'thread-2',
      })
      expect(Object.keys(updated)).toEqual(['race-1'])
      expect(updated['race-1']).toEqual({ 'team-2': 'thread-2' })

      const snapshot = normalizeTeamsSnapshot(
        JSON.parse('{"__proto__":{"teamId":"t","driverName":"x"},"reg-1":"team-1"}')
      )
      expect(snapshot).toEqual({ 'reg-1': { teamId: 'team-1', driverName: 'Driver' } })
    })
  })
})
