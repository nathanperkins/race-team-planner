import { describe, expect, it } from 'vitest'
import {
  buildTrackCatalogIndex,
  matchEventToTrackId,
  MAX_PG_INT32,
  normalizeTrackText,
  parseIRacingTrackId,
  type TrackCatalogItem,
} from './track-id-backfill'

const SAMPLE_CATALOG: TrackCatalogItem[] = [
  { track_id: 191, track_name: 'Daytona International Speedway', config_name: 'Oval' },
  { track_id: 192, track_name: 'Daytona International Speedway', config_name: 'Road Course' },
  { track_id: 95, track_name: 'Sebring International Raceway', config_name: 'International' },
  { track_id: 96, track_name: 'Sebring International Raceway', config_name: 'Club' },
  { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: null },
  { track_id: 47, track_name: 'WeatherTech Raceway Laguna Seca', config_name: 'Full Course' },
  { track_id: 252, track_name: 'Nürburgring Combined', config_name: '24h' },
  { track_id: 253, track_name: 'Nürburgring Combined', config_name: 'Gesamtstrecke VLN' },
  { track_id: 178, track_name: 'Autódromo José Carlos Pace', config_name: 'Grand Prix' },
  { track_id: 163, track_name: 'Circuit de Spa-Francorchamps', config_name: 'Grand Prix Pits' },
  { track_id: 164, track_name: 'Circuit de Spa-Francorchamps', config_name: 'Endurance' },
]

describe('parseIRacingTrackId', () => {
  it('accepts positive 32-bit safe integers up to MAX_PG_INT32', () => {
    expect(parseIRacingTrackId(1)).toBe(1)
    expect(parseIRacingTrackId(192)).toBe(192)
    expect(parseIRacingTrackId(MAX_PG_INT32)).toBe(MAX_PG_INT32)
  })

  it('rejects missing, zero, negative, fractional, non-numeric, and overflowing values', () => {
    expect(parseIRacingTrackId(undefined)).toBeNull()
    expect(parseIRacingTrackId(null)).toBeNull()
    expect(parseIRacingTrackId(0)).toBeNull()
    expect(parseIRacingTrackId(-192)).toBeNull()
    expect(parseIRacingTrackId(192.5)).toBeNull()
    expect(parseIRacingTrackId(MAX_PG_INT32 + 1)).toBeNull()
    expect(parseIRacingTrackId(Number.NaN)).toBeNull()
    expect(parseIRacingTrackId(Number.POSITIVE_INFINITY)).toBeNull()
    expect(parseIRacingTrackId('192')).toBeNull()
  })
})

describe('normalizeTrackText', () => {
  it('strips diacritics, lowercases, and normalizes punctuation and whitespace', () => {
    expect(normalizeTrackText('Nürburgring Combined')).toBe('nurburgring combined')
    expect(normalizeTrackText('Nurburgring Combined')).toBe('nurburgring combined')
    expect(normalizeTrackText('Autódromo José Carlos Pace')).toBe('autodromo jose carlos pace')
    expect(normalizeTrackText('  Circuit de Spa-Francorchamps  ')).toBe(
      'circuit de spa francorchamps'
    )
    expect(normalizeTrackText('24H')).toBe('24h')
    expect(normalizeTrackText(null)).toBe('')
    expect(normalizeTrackText('   ')).toBe('')
  })
})

describe('buildTrackCatalogIndex & matchEventToTrackId', () => {
  const index = buildTrackCatalogIndex(SAMPLE_CATALOG)

  it('matches exact normalized (track, config) pairs', () => {
    expect(
      matchEventToTrackId(
        { track: 'Daytona International Speedway', trackConfig: 'Road Course' },
        index
      )
    ).toEqual({
      status: 'matched',
      trackId: 192,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Daytona International Speedway',
      matchedConfigName: 'Road Course',
    })
  })

  it('normalizes diacritics, casing, and punctuation when matching (e.g. Nürburgring vs Nurburgring)', () => {
    expect(
      matchEventToTrackId({ track: 'Nurburgring Combined', trackConfig: '24H' }, index)
    ).toEqual({
      status: 'matched',
      trackId: 252,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Nürburgring Combined',
      matchedConfigName: '24h',
    })

    expect(
      matchEventToTrackId({ track: 'autodromo jose carlos pace', trackConfig: 'grand prix' }, index)
    ).toEqual({
      status: 'matched',
      trackId: 178,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Autódromo José Carlos Pace',
      matchedConfigName: 'Grand Prix',
    })

    expect(
      matchEventToTrackId(
        { track: 'Circuit de Spa Francorchamps', trackConfig: 'Grand Prix Pits' },
        index
      )
    ).toEqual({
      status: 'matched',
      trackId: 163,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Circuit de Spa-Francorchamps',
      matchedConfigName: 'Grand Prix Pits',
    })
  })

  it('matches unambiguously when event trackConfig is empty/null and catalog has a single layout for that track', () => {
    expect(
      matchEventToTrackId({ track: 'Mount Panorama Circuit', trackConfig: null }, index)
    ).toEqual({
      status: 'matched',
      trackId: 219,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Mount Panorama Circuit',
      matchedConfigName: null,
    })

    expect(
      matchEventToTrackId({ track: 'WeatherTech Raceway Laguna Seca', trackConfig: '' }, index)
    ).toEqual({
      status: 'matched',
      trackId: 47,
      matchType: 'unambiguous_track_only',
      matchedTrackName: 'WeatherTech Raceway Laguna Seca',
      matchedConfigName: 'Full Course',
    })
  })

  it('matches embedded config strings in Event.track when trackConfig is empty/null', () => {
    expect(
      matchEventToTrackId(
        { track: 'Circuit de Spa-Francorchamps - Endurance', trackConfig: null },
        index
      )
    ).toEqual({
      status: 'matched',
      trackId: 164,
      matchType: 'embedded_track_and_config',
      matchedTrackName: 'Circuit de Spa-Francorchamps',
      matchedConfigName: 'Endurance',
    })

    expect(
      matchEventToTrackId({ track: 'Nurburgring Combined 24h', trackConfig: '' }, index)
    ).toEqual({
      status: 'matched',
      trackId: 252,
      matchType: 'embedded_track_and_config',
      matchedTrackName: 'Nürburgring Combined',
      matchedConfigName: '24h',
    })
  })

  it('disambiguates active vs retired catalog entries deterministically and fails closed when multiple active or multiple retired collide', () => {
    const retiredIndex = buildTrackCatalogIndex([
      // Active + retired pair sharing exact (track, config) -> active wins
      {
        track_id: 100,
        track_name: 'Rescanned Circuit',
        config_name: 'Grand Prix',
        retired: true,
      },
      {
        track_id: 500,
        track_name: 'Rescanned Circuit',
        config_name: 'Grand Prix',
        retired: false,
      },
      // Single retired-only track -> matches retired entry
      { track_id: 77, track_name: 'Classic Legacy Track', config_name: 'Full', retired: true },
      // Two retired entries and zero active -> ambiguous
      { track_id: 81, track_name: 'Double Retired Track', config_name: 'GP', retired: true },
      { track_id: 82, track_name: 'Double Retired Track', config_name: 'GP', retired: true },
      // Embedded config active + retired -> active wins
      {
        track_id: 164,
        track_name: 'Circuit de Spa-Francorchamps',
        config_name: 'Endurance',
        retired: true,
      },
      {
        track_id: 499,
        track_name: 'Circuit de Spa-Francorchamps',
        config_name: 'Endurance',
        retired: false,
      },
    ])

    expect(
      matchEventToTrackId({ track: 'Rescanned Circuit', trackConfig: 'Grand Prix' }, retiredIndex)
    ).toEqual({
      status: 'matched',
      trackId: 500,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Rescanned Circuit',
      matchedConfigName: 'Grand Prix',
    })

    expect(
      matchEventToTrackId({ track: 'Classic Legacy Track', trackConfig: 'Full' }, retiredIndex)
    ).toEqual({
      status: 'matched',
      trackId: 77,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Classic Legacy Track',
      matchedConfigName: 'Full',
    })

    expect(
      matchEventToTrackId({ track: 'Double Retired Track', trackConfig: 'GP' }, retiredIndex)
    ).toEqual({
      status: 'ambiguous',
      candidateTrackIds: [81, 82],
      reason: 'Multiple catalog track_ids matched normalized track and config',
    })

    expect(
      matchEventToTrackId(
        { track: 'Circuit de Spa-Francorchamps - Endurance', trackConfig: null },
        retiredIndex
      )
    ).toEqual({
      status: 'matched',
      trackId: 499,
      matchType: 'embedded_track_and_config',
      matchedTrackName: 'Circuit de Spa-Francorchamps',
      matchedConfigName: 'Endurance',
    })
  })

  it('fails closed as ambiguous when catalog has both empty/undefined config and named Grand Prix for the same track', () => {
    const mixedConfigIndex = buildTrackCatalogIndex([
      { track_id: 301, track_name: 'Silverstone Circuit', config_name: undefined },
      { track_id: 302, track_name: 'Silverstone Circuit', config_name: 'Grand Prix' },
    ])

    expect(
      matchEventToTrackId({ track: 'Silverstone Circuit', trackConfig: null }, mixedConfigIndex)
    ).toEqual({
      status: 'ambiguous',
      candidateTrackIds: [301, 302],
      reason: 'Multiple catalog configurations exist for track name with empty config',
    })

    // Explicit Grand Prix config still matches cleanly
    expect(
      matchEventToTrackId(
        { track: 'Silverstone Circuit', trackConfig: 'Grand Prix' },
        mixedConfigIndex
      )
    ).toEqual({
      status: 'matched',
      trackId: 302,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Silverstone Circuit',
      matchedConfigName: 'Grand Prix',
    })
  })

  it('skips ambiguous multi-config tracks safely when event trackConfig is empty or null', () => {
    const result = matchEventToTrackId(
      { track: 'Daytona International Speedway', trackConfig: null },
      index
    )

    expect(result).toEqual({
      status: 'ambiguous',
      candidateTrackIds: [191, 192],
      reason: 'Multiple catalog configurations exist for track name with empty config',
    })
  })

  it('skips ambiguous colliding active track_ids that share the same normalized (track, config)', () => {
    const collidingIndex = buildTrackCatalogIndex([
      { track_id: 500, track_name: 'Rescanned Circuit', config_name: 'Grand Prix' },
      { track_id: 100, track_name: 'Rescanned Circuit', config_name: 'Grand Prix' },
    ])

    expect(
      matchEventToTrackId({ track: 'Rescanned Circuit', trackConfig: 'Grand Prix' }, collidingIndex)
    ).toEqual({
      status: 'ambiguous',
      candidateTrackIds: [100, 500],
      reason: 'Multiple catalog track_ids matched normalized track and config',
    })
  })

  it('deduplicates repeated track_ids upfront, skips empty config from byTrackAndConfig, and ignores invalid catalog entries', () => {
    const noisyIndex = buildTrackCatalogIndex([
      { track_id: 219, track_name: 'Mount Panorama Circuit', config_name: null },
      // Duplicate track_id with different name/config must be ignored upfront and not pollute another bucket
      { track_id: 219, track_name: 'Other Track Alias', config_name: 'GP' },
      { track_id: 0, track_name: 'Mount Panorama Circuit', config_name: null },
      { track_id: -5, track_name: 'Mount Panorama Circuit', config_name: null },
      { track_id: MAX_PG_INT32 + 1, track_name: 'Mount Panorama Circuit', config_name: null },
      { track_id: 999, track_name: '   ', config_name: 'GP' },
    ])

    expect(noisyIndex.validEntriesCount).toBe(1)
    expect(noisyIndex.byTrackAndConfig.size).toBe(0)
    expect(noisyIndex.byCombinedTrackAndConfig.size).toBe(0)
    expect(
      matchEventToTrackId({ track: 'Mount Panorama Circuit', trackConfig: null }, noisyIndex)
    ).toEqual({
      status: 'matched',
      trackId: 219,
      matchType: 'exact_track_and_config',
      matchedTrackName: 'Mount Panorama Circuit',
      matchedConfigName: null,
    })
    expect(
      matchEventToTrackId({ track: 'Other Track Alias', trackConfig: 'GP' }, noisyIndex)
    ).toMatchObject({ status: 'unmatched' })
  })

  it('returns unmatched when an explicit trackConfig does not match or track is unknown/blank', () => {
    expect(
      matchEventToTrackId(
        { track: 'WeatherTech Raceway Laguna Seca', trackConfig: 'Short Course' },
        index
      )
    ).toMatchObject({ status: 'unmatched' })

    expect(
      matchEventToTrackId({ track: 'Unknown Circuit', trackConfig: 'Grand Prix' }, index)
    ).toMatchObject({ status: 'unmatched' })

    expect(matchEventToTrackId({ track: '   ', trackConfig: null }, index)).toMatchObject({
      status: 'unmatched',
    })
  })
})
