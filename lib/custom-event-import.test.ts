import { describe, expect, it } from 'vitest'
import {
  MAX_CSV_COLUMNS,
  MAX_IMPORT_EVENTS,
  MAX_IMPORT_PAYLOAD_CHARS,
  MAX_IMPORT_TIMESLOTS,
  buildImportPromptTemplate,
  buildRawImportTemplate,
  detectImportFormat,
  formatLicenseGroupLabel,
  formatSkiesLabel,
  formatTempUnitsSymbol,
  importCustomEventsBatchSchema,
  parseCustomEventImportInput,
  parseRfc4180Csv,
  stripBomAndCodeFences,
} from './custom-event-import'
import type { SyncedCarClassOption } from '@/app/admin/customEventSchema'

const AVAILABLE_CLASSES: SyncedCarClassOption[] = [
  { id: 'cc-gt3-old', name: 'GT3 Old', shortName: 'GT3', externalId: 100 },
  { id: 'cc-gt3', name: 'GT3 Class', shortName: 'GT3', externalId: 4011 },
  { id: 'cc-gtp', name: 'GTP Class', shortName: 'GTP', externalId: 4029 },
  { id: 'cc-lmp2', name: 'Dallara P217 LMP2', shortName: 'LMP2', externalId: 2523 },
]

describe('custom-event-import', () => {
  describe('stripBomAndCodeFences & detectImportFormat', () => {
    it('strips UTF-8 BOM and unwraps json/csv/bare markdown code fences', () => {
      const jsonFenced = '\uFEFF```json\n[{"name":"Daytona 24h"}]\n```'
      expect(stripBomAndCodeFences(jsonFenced)).toBe('[{"name":"Daytona 24h"}]')
      expect(detectImportFormat(jsonFenced)).toBe('json')

      const csvFenced = '```csv\r\nname,track\r\nDaytona,Daytona\r\n```'
      expect(stripBomAndCodeFences(csvFenced)).toBe('name,track\r\nDaytona,Daytona')
      expect(detectImportFormat(csvFenced)).toBe('csv')

      const bareFence = '```\n{"name":"Bare"}\n```'
      expect(stripBomAndCodeFences(bareFence)).toBe('{"name":"Bare"}')
    })

    it('handles adversarial unclosed fences in linear time (no ReDoS)', () => {
      const adversarial = '```json' + '\n'.repeat(100_000) + 'x'
      const start = performance.now()
      const result = stripBomAndCodeFences(adversarial)
      const elapsedMs = performance.now() - start
      expect(result).toBe(adversarial)
      expect(elapsedMs).toBeLessThan(200)
    })

    it('auto-detects JSON objects/arrays vs CSV', () => {
      expect(detectImportFormat('{"name":"Test"}')).toBe('json')
      expect(detectImportFormat('[{"name":"Test"}]')).toBe('json')
      expect(
        detectImportFormat('name,track,carClasses,startTimes\nA,B,GT3,2026-03-21T01:00:00Z')
      ).toBe('csv')
    })
  })

  describe('parseRfc4180Csv', () => {
    it('parses quoted fields, escaped quotes, embedded commas/newlines, CRLF, and skips blank lines', () => {
      const csv = [
        'name,description,track',
        '"Sebring ""12hr""","Line 1, with comma\nLine 2","Sebring International Raceway"',
        '',
        '   ',
        'Spa 24h,"Plain description",Spa-Francorchamps',
      ].join('\r\n')

      const { rows, error } = parseRfc4180Csv(csv)
      expect(error).toBeNull()
      expect(rows).toEqual([
        ['name', 'description', 'track'],
        ['Sebring "12hr"', 'Line 1, with comma\nLine 2', 'Sebring International Raceway'],
        ['Spa 24h', 'Plain description', 'Spa-Francorchamps'],
      ])
    })

    it('returns an error for unclosed double quotes', () => {
      const { rows, error } = parseRfc4180Csv('name,track\n"Unclosed,Daytona')
      expect(rows).toEqual([])
      expect(error).toMatch(/unclosed double quote/i)
    })
  })

  describe('parseCustomEventImportInput — JSON', () => {
    it('parses a single JSON object, JSON array, and { events: [...] } wrapper', () => {
      const single = JSON.stringify({
        name: 'Sebring 12hr',
        track: 'Sebring International Raceway',
        trackConfig: 'International',
        carClasses: ['gt3', 'Dallara P217 LMP2', 'Porsche Cup Custom'],
        startTimes: ['2026-03-21T13:00:00Z', '2026-03-21T01:00:00Z'],
        durationMins: 720,
        licenseGroup: 'Class C',
        tempValue: 0,
        tempUnits: 'F',
        relHumidity: 0,
        skies: 'Clear',
        precipChance: 0,
      })

      const res1 = parseCustomEventImportInput(single, {
        availableCarClasses: AVAILABLE_CLASSES,
        existingEventNames: ['sebring 12hr'],
      })
      expect(res1.fatalError).toBeNull()
      expect(res1.detectedFormat).toBe('json')
      expect(res1.validCount).toBe(1)
      expect(res1.invalidCount).toBe(0)
      expect(res1.items[0].duplicateWarning).toBe(true)

      const ev = res1.items[0].event!
      // Matched GT3 should prefer highest externalId (4011 over 100); LMP2 matched by full name
      expect(ev.carClassIds).toEqual(['cc-gt3', 'cc-lmp2'])
      expect(ev.customCarClasses).toEqual(['Porsche Cup Custom'])
      // Start times should be chronologically sorted
      expect(ev.startTimesIso).toEqual(['2026-03-21T01:00:00.000Z', '2026-03-21T13:00:00.000Z'])
      expect(ev.licenseGroup).toBe(3)
      // Falsy zero numeric values preserved
      expect(ev.tempValue).toBe(0)
      expect(ev.tempUnits).toBe(0)
      expect(ev.relHumidity).toBe(0)
      expect(ev.skies).toBe(0)
      expect(ev.precipChance).toBe(0)

      const wrapped = JSON.stringify({ events: [JSON.parse(single)] })
      const res2 = parseCustomEventImportInput(wrapped, { availableCarClasses: AVAILABLE_CLASSES })
      expect(res2.fatalError).toBeNull()
      expect(res2.validCount).toBe(1)
    })

    it('supports field aliases, naive datetimes in DST with seconds, colon-less offsets, and fractional microseconds', () => {
      const payload = JSON.stringify([
        {
          eventName: 'Bathurst 12hr',
          circuit: 'Mount Panorama',
          layout: 'Grand Prix',
          classes: 'GTP; GT3',
          timeslots: [
            '2026-07-18T08:00:45', // America/New_York EDT (UTC-4) -> 12:00:45Z
            '2026-07-18T12:00:45.000000Z', // Microseconds + deduplicates with above
            '2026-07-18 14:30:00+0200', // Space separator + colon-less offset -> 12:30:00Z
          ],
          tz: 'America/New_York',
          duration: 720,
          license: 'D',
          temperature: 22,
          temperatureUnits: 'Celsius',
          humidity: 50,
          sky: 'overcast',
          rainChance: 40,
        },
      ])

      const result = parseCustomEventImportInput(payload, {
        availableCarClasses: AVAILABLE_CLASSES,
      })
      expect(result.fatalError).toBeNull()
      expect(result.validCount).toBe(1)

      const ev = result.items[0].event!
      expect(ev.name).toBe('Bathurst 12hr')
      expect(ev.track).toBe('Mount Panorama')
      expect(ev.trackConfig).toBe('Grand Prix')
      expect(ev.startTimesIso).toEqual(['2026-07-18T12:00:45.000Z', '2026-07-18T12:30:00.000Z'])
      expect(ev.licenseGroup).toBe(2)
      expect(ev.tempUnits).toBe(1)
      expect(ev.skies).toBe(3)
      expect(ev.precipChance).toBe(40)
    })

    it('rejects impossible calendar dates and non-leap Feb 29, while accepting leap-year Feb 29', () => {
      const invalidPayload = JSON.stringify([
        {
          name: 'Invalid Dates',
          track: 'Daytona',
          carClasses: ['GT3'],
          startTimes: ['2026-02-30T13:00:00Z', '2026-02-29T12:00:00', '2026-03-21T13:00:00+99:00'],
        },
      ])
      const invalidRes = parseCustomEventImportInput(invalidPayload)
      expect(invalidRes.validCount).toBe(0)
      expect(invalidRes.items[0].errors).toHaveLength(3)

      const leapPayload = JSON.stringify([
        {
          name: 'Leap Day Race',
          track: 'Daytona',
          carClasses: ['GT3'],
          startTimes: ['2024-02-29T12:00:00Z'],
        },
      ])
      const leapRes = parseCustomEventImportInput(leapPayload)
      expect(leapRes.validCount).toBe(1)
    })

    it('rejects prototype keys and non-primitive JSON values without throwing or coercing to [object Object]', () => {
      const payload = JSON.stringify([
        {
          name: { toString: null, valueOf: null },
          track: { name: 'Sebring' },
          carClasses: [{ name: 'GT3' }],
          startTimes: ['2026-03-21T13:00:00Z'],
          licenseGroup: 'constructor',
          skies: '__proto__',
          tempUnits: 'toString',
          precipChance: [],
        },
      ])

      const result = parseCustomEventImportInput(payload)
      expect(result.fatalError).toBeNull()
      expect(result.validCount).toBe(0)
      expect(result.invalidCount).toBe(1)
      const errs = result.items[0].errors
      expect(errs).toContain('Event Name must be text')
      expect(errs).toContain('Track must be text')
      expect(errs).toContain('carClasses entries must be text strings')
      expect(errs.some((e) => e.includes('Invalid licenseGroup "constructor"'))).toBe(true)
      expect(errs.some((e) => e.includes('Invalid skies "__proto__"'))).toBe(true)
      expect(errs.some((e) => e.includes('Invalid tempUnits "toString"'))).toBe(true)
      expect(errs).toContain('precipChance must be a whole number')
    })

    it('flags intra-batch duplicate event names and isolates valid vs invalid items with exact errors', () => {
      const payload = JSON.stringify([
        {
          name: 'Good Event',
          track: 'Spa',
          carClasses: ['GT3'],
          startTimes: ['2026-07-18T12:00:00Z'],
        },
        {
          name: 'good event',
          track: 'Spa',
          carClasses: ['GT3'],
          startTimes: ['2026-07-19T12:00:00Z'],
        },
        {
          name: '',
          track: '',
          carClasses: [],
          startTimes: ['not-a-date'],
          timeZone: 'Mars/Olympus_Mons',
          durationMins: 0,
          licenseGroup: 'Super License',
          tempUnits: 'Kelvin',
          skies: 'Tornado',
        },
      ])

      const result = parseCustomEventImportInput(payload)
      expect(result.fatalError).toBeNull()
      expect(result.validCount).toBe(2)
      expect(result.invalidCount).toBe(1)
      expect(result.items[0].duplicateWarning).toBe(true)
      expect(result.items[1].duplicateWarning).toBe(true)
      expect(result.items[2].valid).toBe(false)
      expect(result.items[2].errors).toEqual([
        'Event Name is required',
        'Track is required',
        'Invalid timeZone "Mars/Olympus_Mons" (use an IANA timezone like UTC or America/New_York)',
        'At least one car class is required',
        'Invalid startTime "not-a-date" (use ISO-8601 like 2026-03-21T13:00:00Z)',
        'durationMins must be between 1 and 10080',
        'Invalid licenseGroup "Super License" (use 1–7 or Rookie, Class D, Class C, Class B, Class A, Pro, PWC)',
        'Invalid tempUnits "Kelvin" (use 0/F/Fahrenheit or 1/C/Celsius)',
        'Invalid skies "Tornado" (use 0–3 or Clear, Partly Cloudy, Mostly Cloudy, Overcast)',
      ])
    })

    it('enforces payload character cap, max event count, max timeslot count, and prevents error-list DoS', () => {
      const oversized = 'a'.repeat(MAX_IMPORT_PAYLOAD_CHARS + 1)
      expect(parseCustomEventImportInput(oversized).fatalError).toMatch(/too large/i)

      const tooManyEvents = JSON.stringify(
        Array.from({ length: MAX_IMPORT_EVENTS + 1 }, (_, i) => ({
          name: `Event ${i}`,
          track: 'Spa',
          carClasses: ['GT3'],
          startTimes: ['2026-07-18T12:00:00Z'],
        }))
      )
      expect(parseCustomEventImportInput(tooManyEvents).fatalError).toMatch(/Too many events/i)

      const hugeInvalidSlots = JSON.stringify([
        {
          name: 'Slot Storm',
          track: 'Spa',
          carClasses: ['GT3'],
          startTimes: 'bad;'.repeat(5000),
        },
      ])
      const stormRes = parseCustomEventImportInput(hugeInvalidSlots)
      expect(stormRes.invalidCount).toBe(1)
      expect(stormRes.items[0].errors).toEqual([
        `At most ${MAX_IMPORT_TIMESLOTS} timeslots are allowed`,
      ])
    })

    it('returns clear fatal errors on invalid JSON, primitive roots, empty array, or non-object array entries', () => {
      expect(parseCustomEventImportInput('{bad json').fatalError).toMatch(/Could not parse JSON/i)
      expect(parseCustomEventImportInput('[]').fatalError).toMatch(/0 events/i)
      expect(parseCustomEventImportInput('42', { format: 'json' }).fatalError).toMatch(
        /must be an event object/i
      )
      expect(parseCustomEventImportInput('   ').fatalError).toMatch(/paste JSON or CSV/i)

      const nonObj = parseCustomEventImportInput('[null, "bad"]')
      expect(nonObj.invalidCount).toBe(2)
      expect(nonObj.items[0].errors).toContain('Entry must be a JSON object')
    })
  })

  describe('parseCustomEventImportInput — CSV', () => {
    it('parses multi-row CSV with semicolon-delimited classes and timeslots', () => {
      const csv = [
        'Event Name,Track,Track Config,Car_Classes,startTimes,durationMins,licenseGroup,description',
        '"Daytona 24h","Daytona International Speedway","Road Course","GTP;LMP2;GT3","2026-01-17T01:00:00Z;2026-01-17T13:00:00Z",1440,"Class D","24 hours at Daytona, Florida"',
        '"Nürburgring 24h","Nürburgring Combined","Gesamtstrecke 24h","GT3;Porsche Cup","2026-05-16T12:00:00Z",1440,"Class C","Green Hell"',
      ].join('\n')

      const result = parseCustomEventImportInput(csv, { availableCarClasses: AVAILABLE_CLASSES })
      expect(result.fatalError).toBeNull()
      expect(result.detectedFormat).toBe('csv')
      expect(result.validCount).toBe(2)
      expect(result.items[0].sourceLabel).toBe('CSV Row 2')
      expect(result.items[0].event?.carClassIds).toEqual(['cc-gtp', 'cc-lmp2', 'cc-gt3'])
      expect(result.items[0].event?.startTimesIso).toHaveLength(2)
      expect(result.items[1].event?.customCarClasses).toEqual(['Porsche Cup'])
    })

    it('flags rows with extra unquoted columns and rejects prototype-only headers or excessive columns', () => {
      const extraColCsv = [
        'name,track,carClasses,startTimes,description',
        'Daytona 24h,Daytona,GT3,2026-01-17T01:00:00Z,Unquoted, extra column here',
      ].join('\n')
      const extraRes = parseCustomEventImportInput(extraColCsv, { format: 'csv' })
      expect(extraRes.invalidCount).toBe(1)
      expect(extraRes.items[0].errors[0]).toMatch(/wrap fields containing commas in double quotes/i)

      expect(parseCustomEventImportInput('constructor\nval', { format: 'csv' }).fatalError).toMatch(
        /did not match any known columns/i
      )
      expect(
        parseCustomEventImportInput('name,track,carClasses,startTimes', { format: 'csv' })
          .fatalError
      ).toMatch(/header row and at least one event row/i)

      const manyHeaders = Array.from({ length: MAX_CSV_COLUMNS + 1 }, (_, i) => `c${i}`).join(',')
      expect(
        parseCustomEventImportInput(`${manyHeaders}\n${'1,'.repeat(MAX_CSV_COLUMNS)}1`, {
          format: 'csv',
        }).fatalError
      ).toMatch(/Too many CSV columns/i)
    })
  })

  describe('templates, prompt helper & formatters', () => {
    it('round-trips both built-in JSON and CSV raw templates cleanly through the parser', () => {
      for (const format of ['json', 'csv'] as const) {
        const template = buildRawImportTemplate(format)
        const parsed = parseCustomEventImportInput(template, {
          availableCarClasses: AVAILABLE_CLASSES,
        })
        expect(parsed.fatalError).toBeNull()
        expect(parsed.detectedFormat).toBe(format)
        expect(parsed.validCount).toBe(1)
        expect(parsed.invalidCount).toBe(0)
        expect(parsed.items[0].event?.name).toBe('iRacing Sebring 12 Hour')
        expect(parsed.items[0].event?.sportingRuleset).toBe('IMSA')
        expect(parsed.items[0].event?.carClassIds).toEqual(['cc-gt3', 'cc-gtp', 'cc-lmp2'])
        expect(parsed.items[0].event?.startTimesIso).toHaveLength(3)
      }
    })

    it('parses sportingRuleset aliases and rejects unknown sportingRuleset codes in import input', () => {
      const parsed = parseCustomEventImportInput(
        JSON.stringify([
          {
            name: 'NEC 4h',
            track: 'Nürburgring',
            carClasses: ['GT3'],
            startTimes: ['2026-07-11T13:00:00Z'],
            ruleset: 'nec',
          },
          {
            name: 'Global Sprint',
            track: 'Spa',
            carClasses: ['GT3'],
            startTimes: ['2026-07-12T13:00:00Z'],
            sportingRuleset: 'Global / Default',
          },
          {
            name: 'Invalid Ruleset',
            track: 'Monza',
            carClasses: ['GT3'],
            startTimes: ['2026-07-13T13:00:00Z'],
            sportingRuleset: 'NOT_A_RULESET',
          },
        ]),
        { availableCarClasses: AVAILABLE_CLASSES }
      )

      expect(parsed.fatalError).toBeNull()
      expect(parsed.validCount).toBe(2)
      expect(parsed.invalidCount).toBe(1)
      expect(parsed.items[0].event?.sportingRuleset).toBe('NEC')
      expect(parsed.items[1].event?.sportingRuleset).toBe('NONE')
      expect(parsed.items[2].valid).toBe(false)
      expect(parsed.items[2].errors[0]).toMatch(/Invalid sportingRuleset "NOT_A_RULESET"/i)
    })

    it('includes synced car class short names in buildImportPromptTemplate and handles empty list', () => {
      const jsonPrompt = buildImportPromptTemplate('json', AVAILABLE_CLASSES)
      expect(jsonPrompt).toContain('GT3, GTP, LMP2')
      expect(jsonPrompt).toContain('`sportingRuleset`')
      expect(jsonPrompt).toContain('```json')
      expect(jsonPrompt).toContain('[PASTE RAW IRACING EVENT DETAILS HERE]')

      const emptyPrompt = buildImportPromptTemplate('csv', [])
      expect(emptyPrompt).toContain('```csv')
      expect(emptyPrompt).toContain('concise car class short names')
    })

    it('formats license, skies, and temperature symbols safely', () => {
      expect(formatLicenseGroupLabel(3)).toBe('Class C')
      expect(formatLicenseGroupLabel(null)).toBeNull()
      expect(formatSkiesLabel(1)).toBe('Partly Cloudy')
      expect(formatSkiesLabel(99)).toBeNull()
      expect(formatTempUnitsSymbol(1)).toBe('°C')
      expect(formatTempUnitsSymbol(0)).toBe('°F')
    })

    it('strictly validates importCustomEventsBatchSchema at the server boundary', () => {
      const validBatch = importCustomEventsBatchSchema.safeParse({
        events: [
          {
            name: 'Sebring 12hr',
            track: 'Sebring',
            trackConfig: '  ',
            description: '',
            sportingRuleset: 'imsa',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2026-03-21T13:00:00.000Z'],
            tempUnits: 0,
            skies: 0,
            relHumidity: 0,
            precipChance: 0,
          },
        ],
      })
      expect(validBatch.success).toBe(true)
      if (validBatch.success) {
        expect(validBatch.data.events[0].trackConfig).toBeNull()
        expect(validBatch.data.events[0].description).toBeNull()
        expect(validBatch.data.events[0].sportingRuleset).toBe('IMSA')
        expect(validBatch.data.events[0].tempUnits).toBe(0)
        expect(validBatch.data.events[0].skies).toBe(0)
      }

      const invalidRulesetBatch = importCustomEventsBatchSchema.safeParse({
        events: [
          {
            name: 'Bad Ruleset',
            track: 'Sebring',
            sportingRuleset: 'BOGUS_CODE',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2026-03-21T13:00:00.000Z'],
          },
        ],
      })
      expect(invalidRulesetBatch.success).toBe(false)

      // Rejects impossible date rollover, naive timestamps, and out-of-range overflow dates
      for (const badTs of [
        '2026-02-30T13:00:00Z',
        '2026-03-21T13:00:00',
        '+275760-09-13T00:00:00.000Z',
        '1',
      ]) {
        const res = importCustomEventsBatchSchema.safeParse({
          events: [
            {
              name: 'Bad TS',
              track: 'Sebring',
              carClassIds: ['cc-gt3'],
              customCarClasses: [],
              startTimesIso: [badTs],
            },
          ],
        })
        expect(res.success).toBe(false)
      }

      // Rejects missing car classes, >30 combined car classes, invalid IDs, and >50 events
      expect(
        importCustomEventsBatchSchema.safeParse({
          events: [
            {
              name: 'No Classes',
              track: 'Sebring',
              carClassIds: [],
              customCarClasses: [],
              startTimesIso: ['2026-03-21T13:00:00.000Z'],
            },
          ],
        }).success
      ).toBe(false)

      expect(
        importCustomEventsBatchSchema.safeParse({
          events: [
            {
              name: 'Too Many Classes',
              track: 'Sebring',
              carClassIds: Array.from({ length: 16 }, (_, i) => `cc-${i}`),
              customCarClasses: Array.from({ length: 15 }, (_, i) => `Custom ${i}`),
              startTimesIso: ['2026-03-21T13:00:00.000Z'],
            },
          ],
        }).success
      ).toBe(false)

      expect(
        importCustomEventsBatchSchema.safeParse({
          events: [
            {
              name: 'Bad ID',
              track: 'Sebring',
              carClassIds: ['../bad id!'],
              customCarClasses: [],
              startTimesIso: ['2026-03-21T13:00:00.000Z'],
            },
          ],
        }).success
      ).toBe(false)

      expect(
        importCustomEventsBatchSchema.safeParse({
          events: Array.from({ length: MAX_IMPORT_EVENTS + 1 }, (_, i) => ({
            name: `Ev ${i}`,
            track: 'Sebring',
            carClassIds: ['cc-gt3'],
            customCarClasses: [],
            startTimesIso: ['2026-03-21T13:00:00.000Z'],
          })),
        }).success
      ).toBe(false)
    })
  })
})
