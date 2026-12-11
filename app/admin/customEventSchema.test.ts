import { describe, it, expect } from 'vitest'
import { parseCustomCarClassNames, validateCustomEventForm } from './customEventSchema'

describe('parseCustomCarClassNames', () => {
  it('splits, trims, ignores blanks, and deduplicates case-insensitively while preserving casing', () => {
    expect(parseCustomCarClassNames(' GTP, lmp2 , gtp, , GT3 , LMP2 ')).toEqual([
      'GTP',
      'lmp2',
      'GT3',
    ])
  })
})

describe('validateCustomEventForm', () => {
  it('successfully validates a complete well-formed FormData defaulting to UTC', () => {
    const formData = new FormData()
    formData.append('name', 'Sebring 12hr')
    formData.append('track', 'Sebring International Raceway')
    formData.append('carClasses', 'GTP, LMP2')
    formData.append('startTimes', '2027-06-01T10:00:00')
    formData.append('durationMins', '720')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.name).toBe('Sebring 12hr')
      expect(result.data.track).toBe('Sebring International Raceway')
      expect(result.data.carClassIds).toEqual([])
      expect(result.data.carClasses).toBe('GTP, LMP2')
      expect(result.data.timeZone).toBe('UTC')
      expect(result.data.startTimes[0]).toBeInstanceOf(Date)
      expect(result.data.startTimes[0].toISOString()).toBe('2027-06-01T10:00:00.000Z')
      expect(result.data.durationMins).toBe(720)
    }
  })

  it('validates synced carClassIds without requiring custom carClasses text', () => {
    const formData = new FormData()
    formData.append('name', 'Daytona 24h')
    formData.append('track', 'Daytona International Speedway')
    formData.append('carClassIds', 'cc_gtp_1')
    formData.append('carClassIds', 'cc-lmp2-2')
    formData.append('carClasses', '')
    formData.append('startTimes', '2027-01-23T13:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.carClassIds).toEqual(['cc_gtp_1', 'cc-lmp2-2'])
      expect(result.data.carClasses).toBe('')
    }
  })

  it('validates mixed synced carClassIds and custom fallback carClasses', () => {
    const formData = new FormData()
    formData.append('name', 'Special Endurance')
    formData.append('track', 'Spa-Francorchamps')
    formData.append('carClassIds', 'cc-gt3')
    formData.append('carClasses', 'Prototype X')
    formData.append('startTimes', '2027-07-10T12:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.carClassIds).toEqual(['cc-gt3'])
      expect(result.data.carClasses).toBe('Prototype X')
    }
  })

  it('rejects invalid carClassIds that do not match ROUTE_ID_PATTERN', () => {
    const formData = new FormData()
    formData.append('name', 'Rolex 24')
    formData.append('track', 'Daytona')
    formData.append('carClassIds', 'bad id with spaces!')
    formData.append('startTimes', '2027-01-23T13:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Invalid car class ID')
    }
  })

  it('rejects more than 30 combined unique car classes', () => {
    const formData = new FormData()
    formData.append('name', 'Mega Multi-Class')
    formData.append('track', 'Nürburgring')
    for (let i = 0; i < 20; i++) {
      formData.append('carClassIds', `cc-${i}`)
    }
    const customNames = Array.from({ length: 11 }, (_, i) => `Custom${i}`).join(', ')
    formData.append('carClasses', customNames)
    formData.append('startTimes', '2027-06-01T10:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('At most 30 car classes are allowed')
    }
  })

  it('rejects custom car class names longer than 100 characters', () => {
    const formData = new FormData()
    formData.append('name', 'Rolex 24')
    formData.append('track', 'Daytona')
    formData.append('carClasses', 'X'.repeat(101))
    formData.append('startTimes', '2027-01-23T13:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Each car class name must be 100 characters or less')
    }
  })

  it('interprets startTimes in the specified IANA timeZone without drift', () => {
    const formData = new FormData()
    formData.append('name', 'Watkins Glen 6hr')
    formData.append('track', 'Watkins Glen International')
    formData.append('carClasses', 'GTP')
    formData.append('timeZone', 'America/Los_Angeles')
    formData.append('startTimes', '2027-06-26T05:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.timeZone).toBe('America/Los_Angeles')
      // 05:00 PDT (UTC-7) === 12:00 UTC
      expect(result.data.startTimes[0].toISOString()).toBe('2027-06-26T12:00:00.000Z')
    }
  })

  it('keeps raceIds aligned with startTimes when blank timeslot rows are filtered', () => {
    const formData = new FormData()
    formData.append('eventId', 'evt-1')
    formData.append('name', 'Rolex 24')
    formData.append('track', 'Daytona')
    formData.append('carClasses', 'GTP')
    formData.append('timeZone', 'UTC')

    formData.append('startTimes', '')
    formData.append('raceIds', 'race-dropped')

    formData.append('startTimes', '2027-01-23T13:00')
    formData.append('raceIds', 'race-kept')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.startTimes).toHaveLength(1)
      expect(result.data.startTimes[0].toISOString()).toBe('2027-01-23T13:00:00.000Z')
      expect(result.data.raceIds).toEqual(['race-kept'])
    }
  })

  it('fails when an invalid timeZone is provided', () => {
    const formData = new FormData()
    formData.append('name', 'Rolex 24')
    formData.append('track', 'Daytona')
    formData.append('carClasses', 'GTP')
    formData.append('timeZone', 'Not/AZone')
    formData.append('startTimes', '2027-01-23T13:00')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Invalid time zone selected')
      expect(result.error).not.toContain('Invalid date format')
    }
  })

  it('fails when required fields are missing completely', () => {
    const formData = new FormData()

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Event Name is required')
      expect(result.error).toContain('Track is required')
      expect(result.error).toContain('Car Classes are required')
      expect(result.error).toContain('At least one timeslot is required')
    }
  })

  it('fails when required fields are empty strings', () => {
    const formData = new FormData()
    formData.append('name', '')
    formData.append('track', '')
    formData.append('carClasses', '')
    formData.append('startTimes', '')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Event Name is required')
      expect(result.error).toContain('Track is required')
      expect(result.error).toContain('Car Classes are required')
      expect(result.error).toContain('At least one timeslot is required')
    }
  })

  it('fails when timeslot list contains an invalid date', () => {
    const formData = new FormData()
    formData.append('name', 'Rolex 24')
    formData.append('track', 'Daytona')
    formData.append('carClasses', 'GTP')
    formData.append('startTimes', 'not-a-valid-date')

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('Invalid date format')
    }
  })

  it('rejects oversized text fields, too many timeslots, and out-of-range numeric fields', () => {
    const formData = new FormData()
    formData.append('name', 'A'.repeat(201))
    formData.append('track', 'B'.repeat(201))
    formData.append('description', 'C'.repeat(5001))
    formData.append('carClasses', 'GTP')
    formData.append('durationMins', '99999')
    formData.append('licenseGroup', '99')
    formData.append('tempUnits', '5')
    for (let i = 0; i < 51; i++) {
      formData.append('startTimes', '2027-06-01T10:00:00')
    }

    const result = validateCustomEventForm(formData)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error).toContain('200 characters or less')
      expect(result.error).toContain('5000 characters or less')
      expect(result.error).toContain('At most 50 timeslots are allowed')
      expect(result.error).toContain('10080')
    }
  })

  it('validates, normalizes, clears, and rejects invalid sportingRuleset form values', () => {
    const buildForm = (sportingRuleset?: string) => {
      const formData = new FormData()
      formData.append('name', 'Sebring 12hr')
      formData.append('track', 'Sebring')
      formData.append('carClasses', 'GTP')
      formData.append('startTimes', '2027-03-21T13:00')
      if (sportingRuleset !== undefined) {
        formData.append('sportingRuleset', sportingRuleset)
      }
      return formData
    }

    const imsa = validateCustomEventForm(buildForm('imsa'))
    expect(imsa.success).toBe(true)
    if (imsa.success) expect(imsa.data.sportingRuleset).toBe('IMSA')

    const globalDefault = validateCustomEventForm(buildForm('Global / Default'))
    expect(globalDefault.success).toBe(true)
    if (globalDefault.success) expect(globalDefault.data.sportingRuleset).toBe('NONE')

    const blank = validateCustomEventForm(buildForm(''))
    expect(blank.success).toBe(true)
    if (blank.success) expect(blank.data.sportingRuleset).toBeNull()

    const invalid = validateCustomEventForm(buildForm('BOGUS_CODE'))
    expect(invalid.success).toBe(false)
    if (!invalid.success) expect(invalid.error).toContain('Invalid sporting ruleset selected')

    const oversized = validateCustomEventForm(buildForm('A'.repeat(65)))
    expect(oversized.success).toBe(false)
    if (!oversized.success) expect(oversized.error).toContain('Invalid sporting ruleset')
  })
})
