import { describe, expect, it } from 'vitest'
import {
  IRACING_SPORTING_RULESETS_DOC_URL,
  KNOWN_SPORTING_RULESET_CODES,
  SPORTING_RULESET_OPTIONS,
  computeMergeSportingRulesetChange,
  extractSportingRulesetFromSeason,
  formatDiscordPitRules,
  getSportingRulesetInfo,
  isNonDefaultSportingRuleset,
  normalizeSportingRuleset,
} from './sporting-ruleset'

describe('sporting-ruleset', () => {
  it('defines metadata and dropdown options for all 11 documented iRacing rulesets', () => {
    expect(KNOWN_SPORTING_RULESET_CODES).toEqual([
      'NONE',
      'IMSA',
      'NEC',
      'DTM',
      'WSC2017',
      'ROOKIE',
      'INDY',
      'PMNA',
      'NOTC',
      'NOABS',
      'NOABSTC',
    ])
    expect(SPORTING_RULESET_OPTIONS.map((o) => o.value)).toEqual(KNOWN_SPORTING_RULESET_CODES)
    expect(IRACING_SPORTING_RULESETS_DOC_URL).toContain('31000179080')
  })

  it('normalizes known codes, case-insensitive aliases, and rejects prototype keys or unsafe values', () => {
    expect(normalizeSportingRuleset('imsa')).toBe('IMSA')
    expect(normalizeSportingRuleset('  NEC  ')).toBe('NEC')
    expect(normalizeSportingRuleset('Global / Default')).toBe('NONE')
    expect(normalizeSportingRuleset('default')).toBe('NONE')
    expect(normalizeSportingRuleset('none')).toBe('NONE')
    expect(normalizeSportingRuleset('no abs/tc')).toBe('NOABSTC')
    expect(normalizeSportingRuleset('')).toBeNull()
    expect(normalizeSportingRuleset('   ')).toBeNull()
    expect(normalizeSportingRuleset(null)).toBeNull()
    expect(normalizeSportingRuleset(undefined)).toBeNull()
    expect(normalizeSportingRuleset('constructor')).toBeNull()
    expect(normalizeSportingRuleset('__proto__')).toBeNull()
    expect(normalizeSportingRuleset('UNKNOWN_NEW')).toBeNull()

    // With allowUnknownApiCode: true, preserves safe uppercase future iRacing API tokens up to 32 chars
    expect(normalizeSportingRuleset('wec_2027', { allowUnknownApiCode: true })).toBe('WEC_2027')
    expect(normalizeSportingRuleset('A'.repeat(32), { allowUnknownApiCode: true })).toBe(
      'A'.repeat(32)
    )
    expect(normalizeSportingRuleset('A'.repeat(33), { allowUnknownApiCode: true })).toBeNull()
    expect(normalizeSportingRuleset('A'.repeat(100), { allowUnknownApiCode: true })).toBeNull()
    expect(
      normalizeSportingRuleset('bad value! <script>', { allowUnknownApiCode: true })
    ).toBeNull()
  })

  it('extracts car_ruleset from live iRacing /data/series/seasons payloads, defaults absent/empty to NONE, and fails closed to null on unparseable values', () => {
    expect(extractSportingRulesetFromSeason({ car_ruleset: 'NEC' })).toBe('NEC')
    expect(extractSportingRulesetFromSeason({ car_ruleset: 'imsa' })).toBe('IMSA')
    expect(extractSportingRulesetFromSeason({ car_ruleset: 'WEC2027' })).toBe('WEC2027')
    // Creventic / standard endurance series omit car_ruleset -> confirmed Global / Default ('NONE')
    expect(extractSportingRulesetFromSeason({})).toBe('NONE')
    expect(extractSportingRulesetFromSeason({ car_ruleset: null })).toBe('NONE')
    expect(extractSportingRulesetFromSeason({ car_ruleset: '   ' })).toBe('NONE')
    // Unparseable non-empty upstream car_ruleset -> fails closed to null (Unknown) instead of asserting NONE
    expect(extractSportingRulesetFromSeason({ car_ruleset: 'GT3 Open!' })).toBeNull()
    expect(extractSportingRulesetFromSeason({ car_ruleset: 'A'.repeat(33) })).toBeNull()
  })

  it('returns rich strategy metadata for known rulesets, unknown future codes, and null', () => {
    const imsa = getSportingRulesetInfo('IMSA')
    expect(imsa.isKnown).toBe(true)
    expect(imsa.isDefault).toBe(false)
    expect(imsa.pitOrder).toBe('simultaneous')
    expect(imsa.fuelRate).toBe('standard')

    const nec = getSportingRulesetInfo('NEC')
    expect(nec.pitOrder).toBe('simultaneous')
    expect(nec.fuelRate).toBe('slow')
    expect(nec.fuelRateLabel).toMatch(/slow/i)

    const globalDefault = getSportingRulesetInfo('NONE')
    expect(globalDefault.isKnown).toBe(true)
    expect(globalDefault.isDefault).toBe(true)
    expect(globalDefault.pitOrder).toBe('sequential')

    const futureCode = getSportingRulesetInfo('WEC_GT3_CUP')
    expect(futureCode.isKnown).toBe(true)
    expect(futureCode.isRecognized).toBe(false)
    expect(futureCode.code).toBe('WEC_GT3_CUP')
    expect(futureCode.label).toBe('WEC_GT3_CUP')
    expect(futureCode.discordPitSummary).toContain('**WEC\\_GT3\\_CUP**')

    const unknown = getSportingRulesetInfo(null)
    expect(unknown.isKnown).toBe(false)
    expect(unknown.label).toBe('Unknown')
    expect(unknown.discordPitSummary).toBeNull()

    const invalid = getSportingRulesetInfo('bad <script>')
    expect(invalid.isKnown).toBe(false)
    expect(invalid.label).toBe('Unknown')
  })

  it('identifies non-default rulesets and formats concise Discord pit rules', () => {
    expect(isNonDefaultSportingRuleset('IMSA')).toBe(true)
    expect(isNonDefaultSportingRuleset('NEC')).toBe(true)
    expect(isNonDefaultSportingRuleset('FUTURE_RULE')).toBe(true)
    expect(isNonDefaultSportingRuleset('NONE')).toBe(false)
    expect(isNonDefaultSportingRuleset(null)).toBe(false)

    expect(formatDiscordPitRules('IMSA')).toContain('Simultaneous fuel & tires')
    expect(formatDiscordPitRules('NEC')).toContain('Slow Nürburgring fuel pumps')
    expect(formatDiscordPitRules('NONE')).toContain('Fuel before tires')
    expect(formatDiscordPitRules(null)).toBeNull()
  })

  it('computes accurate Merge Event ruleset diff states including NONE precedence', () => {
    expect(computeMergeSportingRulesetChange('imsa', 'IMSA')).toMatchObject({
      status: 'unchanged',
      effectiveRuleset: 'IMSA',
      shouldUpdateTarget: false,
    })

    expect(computeMergeSportingRulesetChange('IMSA', null)).toMatchObject({
      status: 'added',
      effectiveRuleset: 'IMSA',
      shouldUpdateTarget: true,
    })

    expect(computeMergeSportingRulesetChange('NONE', 'IMSA')).toMatchObject({
      status: 'changed',
      effectiveRuleset: 'IMSA',
      shouldUpdateTarget: false,
    })

    expect(computeMergeSportingRulesetChange('IMSA', 'NONE')).toMatchObject({
      status: 'changed',
      effectiveRuleset: 'NONE',
      shouldUpdateTarget: false,
    })

    expect(computeMergeSportingRulesetChange(null, 'NEC')).toMatchObject({
      status: 'kept-target',
      effectiveRuleset: 'NEC',
      shouldUpdateTarget: false,
    })

    expect(computeMergeSportingRulesetChange(null, null)).toMatchObject({
      status: 'both-unknown',
      effectiveRuleset: null,
      shouldUpdateTarget: false,
    })
  })
})
