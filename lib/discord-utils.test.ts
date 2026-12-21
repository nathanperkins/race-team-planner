import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  DEFAULT_APP_BASE_URL,
  resolveAppBaseUrl,
  buildHowToSignUpInstructions,
  buildDiscordAppLink,
  buildDiscordWebLink,
  buildDiscordLink,
  resolveDiscordHref,
  isMobileUserAgent,
  normalizeSeriesName,
  chunkLines,
  formatTeamLines,
  formatMultiTimeslotTeamLines,
  buildWeeklyScheduleEmbeds,
  buildRegistrationEmbed,
  buildRegistrationComponentsV2,
  buildOnboardingEmbed,
  buildEventThreadName,
  resolveTeamThreadLabel,
  buildTeamThreadName,
  buildTeamThreadEmbed,
  buildTeamsAssignedEmbeds,
  collectDiscordIds,
  formatISODate,
  buildRosterChangesEmbed,
  buildViewEventButton,
  buildMainEventThreadButton,
  buildTeamThreadButtons,
  parseDiscordErrorBody,
  buildNewEventEmbeds,
  getDiscordEmbedCharCount,
  isSafeHttpUrl,
  isSafeDiscordId,
  formatSafeDiscordErrorMessage,
  buildRaceResultEmbed,
  buildRaceResultButtons,
  buildEventSpotlightEmbed,
  buildEventSpotlightButtons,
  resolveStrategyLinkChangeAction,
  buildStrategyLinkThreadNotification,
  type NewEventNotificationData,
  type RaceResultNotificationData,
} from './discord-utils'

describe('Discord Utils', () => {
  describe('buildDiscordAppLink', () => {
    it('returns a discord:// deep link', () => {
      expect(buildDiscordAppLink({ guildId: 'g1', threadId: 't1' })).toBe(
        'discord://-/channels/g1/t1'
      )
    })
  })

  describe('buildDiscordWebLink', () => {
    it('returns an https://discord.com link', () => {
      expect(buildDiscordWebLink({ guildId: 'g1', threadId: 't1' })).toBe(
        'https://discord.com/channels/g1/t1'
      )
    })
  })

  describe('isMobileUserAgent', () => {
    it('returns true for Android', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
        )
      ).toBe(true)
    })

    it('returns true for iPhone', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        )
      ).toBe(true)
    })

    it('returns true for iPad', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        )
      ).toBe(true)
    })

    it('returns false for macOS Chrome', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        )
      ).toBe(false)
    })

    it('returns false for Windows Chrome', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        )
      ).toBe(false)
    })

    it('returns false for empty string', () => {
      expect(isMobileUserAgent('')).toBe(false)
    })
  })

  describe('buildDiscordLink', () => {
    const opts = { guildId: 'guild-1', threadId: 'thread-1' }
    const androidUA =
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
    const desktopUA =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

    it('returns discord:// deep link for desktop user agent', () => {
      expect(buildDiscordLink({ ...opts, userAgent: desktopUA })).toBe(
        'discord://-/channels/guild-1/thread-1'
      )
    })

    it('returns https://discord.com link for mobile user agent', () => {
      expect(buildDiscordLink({ ...opts, userAgent: androidUA })).toBe(
        'https://discord.com/channels/guild-1/thread-1'
      )
    })
  })

  describe('resolveDiscordHref', () => {
    const androidUA =
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
    const desktopUA =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

    it('keeps discord://-/ href on desktop', () => {
      expect(resolveDiscordHref('discord://-/channels/guild-1/channel-1', desktopUA)).toBe(
        'discord://-/channels/guild-1/channel-1'
      )
    })

    it('rewrites discord://-/ to https://discord.com on mobile', () => {
      expect(resolveDiscordHref('discord://-/channels/guild-1/channel-1', androidUA)).toBe(
        'https://discord.com/channels/guild-1/channel-1'
      )
    })

    it('rewrites discord://discord.com/ to https://discord.com on mobile', () => {
      expect(
        resolveDiscordHref('discord://discord.com/channels/guild-1/channel-1', androidUA)
      ).toBe('https://discord.com/channels/guild-1/channel-1')
    })

    it('leaves non-discord URLs unchanged', () => {
      expect(resolveDiscordHref('https://example.com/feedback', androidUA)).toBe(
        'https://example.com/feedback'
      )
    })

    it('rejects disallowed URI schemes and malformed URLs', () => {
      expect(resolveDiscordHref('javascript:alert(1)', desktopUA)).toBe('#')
      expect(resolveDiscordHref('data:text/html,<script>alert(1)</script>', androidUA)).toBe('#')
      expect(resolveDiscordHref('not a valid url', desktopUA)).toBe('#')
    })
  })

  describe('normalizeSeriesName', () => {
    it('removes season and week suffix', () => {
      expect(normalizeSeriesName('GT3 Fanatic Series - 2024 Season 1')).toBe('GT3 Fanatic Series')
      expect(normalizeSeriesName('IMSA - Season 2 Week 5')).toBe('IMSA')
      expect(normalizeSeriesName('NASCAR – 2023 S3')).toBe('NASCAR')
      expect(normalizeSeriesName('Global Mazda MX-5 Cup - Week 12')).toBe('Global Mazda MX-5 Cup')
    })

    it('trims whitespace', () => {
      expect(normalizeSeriesName('  My Series  ')).toBe('My Series')
    })
  })

  describe('chunkLines', () => {
    it('splits lines into chunks within maxLength', () => {
      const lines = ['Line 1', 'Line 2', 'Line 3']
      const chunks = chunkLines(lines, 15) // small maxLength
      expect(chunks).toHaveLength(2)
      expect(chunks[0]).toBe('Line 1\nLine 2')
      expect(chunks[1]).toBe('Line 3')
    })

    it('handles lines longer than maxLength by splitting them', () => {
      const lines = ['VeryLongLineThatExceedsMaxLength']
      const chunks = chunkLines(lines, 10)
      expect(chunks).toHaveLength(4)
      expect(chunks[0]).toBe('VeryLongLi')
    })
  })

  describe('formatTeamLines', () => {
    it('formats teams and assigned members correctly', () => {
      const teams = [
        {
          name: 'Team Red',
          members: [
            { name: 'Alice', carClass: 'GT3', discordId: '123' },
            { name: 'Bob', carClass: 'GT3' },
          ],
        },
      ]
      const lines = formatTeamLines(teams, [])
      expect(lines).toContain('**Team Red**')
      expect(lines).toContain('• <@123>')
      expect(lines).toContain('• Bob')
    })

    it('formats unassigned members with class group header', () => {
      const unassigned = [{ name: 'Charlie', carClass: 'GT3' }]
      const lines = formatTeamLines([], unassigned)
      expect(lines).toContain('**Unassigned - GT3**')
      expect(lines).toContain('• Charlie')
      expect(lines).not.toContain('**Unassigned**')
    })

    it('groups unassigned members by car class sorted by class then name', () => {
      const unassigned = [
        { name: 'Victor', carClass: 'LMP2' },
        { name: 'Adam', carClass: 'GTP' },
        { name: 'Steven', carClass: 'GT3' },
        { name: 'Nathan', carClass: 'LMP2' },
        { name: 'John', carClass: 'GTP' },
        { name: 'Kaelan', carClass: 'GT3' },
      ]
      const lines = formatTeamLines([], unassigned)

      // All three group headers present
      expect(lines).toContain('**Unassigned - GT3**')
      expect(lines).toContain('**Unassigned - GTP**')
      expect(lines).toContain('**Unassigned - LMP2**')
      // No generic Unassigned header
      expect(lines).not.toContain('**Unassigned**')

      // Classes appear in alphabetical order
      const gt3Idx = lines.indexOf('**Unassigned - GT3**')
      const gtpIdx = lines.indexOf('**Unassigned - GTP**')
      const lmp2Idx = lines.indexOf('**Unassigned - LMP2**')
      expect(gt3Idx).toBeLessThan(gtpIdx)
      expect(gtpIdx).toBeLessThan(lmp2Idx)

      // Within GT3: Kaelan before Steven
      const kaelanIdx = lines.indexOf('• Kaelan')
      const stevenIdx = lines.indexOf('• Steven')
      expect(kaelanIdx).toBeGreaterThan(gt3Idx)
      expect(kaelanIdx).toBeLessThan(stevenIdx)

      // Within GTP: Adam before John
      const adamIdx = lines.indexOf('• Adam')
      const johnIdx = lines.indexOf('• John')
      expect(adamIdx).toBeGreaterThan(gtpIdx)
      expect(adamIdx).toBeLessThan(johnIdx)

      // Within LMP2: Nathan before Victor
      const nathanIdx = lines.indexOf('• Nathan')
      const victorIdx = lines.indexOf('• Victor')
      expect(nathanIdx).toBeGreaterThan(lmp2Idx)
      expect(nathanIdx).toBeLessThan(victorIdx)
    })

    it('uses discord mention instead of name for unassigned members with discordId', () => {
      const unassigned = [
        { name: 'Alice', carClass: 'GT3', discordId: '111' },
        { name: 'Bob', carClass: 'GT3' },
      ]
      const lines = formatTeamLines([], unassigned)
      expect(lines).toContain('• <@111>')
      expect(lines).toContain('• Bob')
      expect(lines).not.toContain('• Alice')
    })

    it('sorts unassigned by display label (discord mention sorts by ID string, name sorts alphabetically)', () => {
      const unassigned = [
        { name: 'Zara', carClass: 'GT3', discordId: '999' },
        { name: 'Aaron', carClass: 'GT3' },
        { name: 'Mike', carClass: 'GT3' },
      ]
      const lines = formatTeamLines([], unassigned)
      // Aaron (no discord) sorts before Mike (no discord), Zara with discord mention comes after by label
      const aaronIdx = lines.indexOf('• Aaron')
      const mikeIdx = lines.indexOf('• Mike')
      expect(aaronIdx).toBeGreaterThan(0)
      expect(mikeIdx).toBeGreaterThan(aaronIdx)
    })
  })

  describe('formatMultiTimeslotTeamLines', () => {
    it('delegates to formatTeamLines for a single timeslot', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [
            {
              name: 'Team Red',
              members: [{ name: 'Alice', carClass: 'GT3' }],
            },
          ],
        },
      ]
      const lines = formatMultiTimeslotTeamLines(timeslots)
      expect(lines).toContain('**Team Red**')
      // Single timeslot should NOT have a timeslot header
      expect(lines.every((l) => !l.includes('──'))).toBe(true)
    })

    it('adds timeslot headers for multiple timeslots', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [
            {
              name: 'Team Red',
              members: [{ name: 'Alice', carClass: 'GT3' }],
            },
          ],
        },
        {
          raceStartTime: new Date('2026-02-11T22:00:00Z'),
          teams: [
            {
              name: 'Team Blue',
              members: [{ name: 'Bob', carClass: 'GT3' }],
            },
          ],
        },
      ]
      const lines = formatMultiTimeslotTeamLines(timeslots)
      // Should have timeslot dividers with clock emoji
      const timeHeaders = lines.filter((l) => l.includes('⏰'))
      expect(timeHeaders).toHaveLength(2)
      // Should have divider lines
      const dividers = lines.filter((l) => l.includes('━'))
      expect(dividers.length).toBeGreaterThan(0)
      expect(lines).toContain('**Team Red**')
      expect(lines).toContain('**Team Blue**')
    })

    it('includes unassigned members in each timeslot', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [],
          unassigned: [{ name: 'Charlie', carClass: 'GT3' }],
        },
        {
          raceStartTime: new Date('2026-02-11T22:00:00Z'),
          teams: [],
          unassigned: [{ name: 'Dave', carClass: 'GT3' }],
        },
      ]
      const lines = formatMultiTimeslotTeamLines(timeslots)
      expect(lines).toContain('• Charlie')
      expect(lines).toContain('• Dave')
      expect(lines.filter((l) => l === '**Unassigned - GT3**')).toHaveLength(2)
    })
  })

  describe('buildWeeklyScheduleEmbeds', () => {
    it('creates embeds with correct structure', () => {
      const events = [
        {
          name: 'Sunday Cup',
          track: 'Spa',
          durationMins: 160,
          startTime: new Date('2024-01-01T20:00:00Z'),
          endTime: new Date('2024-01-01T22:00:00Z'),
          raceTimes: [new Date('2024-01-01T20:00:00Z')],
          tempValue: 72,
          precipChance: 15,
          carClasses: ['GT3'],
          registeredUsers: [{ name: 'Dave', discordId: '456' }],
          eventUrl: 'http://example.com',
        },
      ]
      const embeds = buildWeeklyScheduleEmbeds(events)
      expect(embeds).toHaveLength(1)
      expect(embeds[0].title).toBe('📅 Sunday Cup')
      expect(embeds[0].description).toContain('**Track:** Spa')
      expect(embeds[0].description).toContain('⏱️ **Duration:** 2h 40m')
      expect(embeds[0].description.indexOf('🏟️ **Track:**')).toBeLessThan(
        embeds[0].description.indexOf('⏱️ **Duration:**')
      )
      expect(embeds[0].description.indexOf('⏱️ **Duration:**')).toBeLessThan(
        embeds[0].description.indexOf('🌤️ **Weather:**')
      )
      expect(embeds[0].description).toContain('<@456>')
    })

    it('formats hour-only and minute-only durations and omits invalid or unset values', () => {
      const baseEvent = {
        name: 'Endurance Test',
        track: 'Watkins Glen',
        startTime: new Date('2024-01-01T20:00:00Z'),
        endTime: new Date('2024-01-01T22:00:00Z'),
        raceTimes: [new Date('2024-01-01T20:00:00Z')],
        carClasses: ['GT3'],
        registeredUsers: [],
        eventUrl: 'http://example.com',
      }

      const [sixHour, sprint] = buildWeeklyScheduleEmbeds([
        { ...baseEvent, durationMins: 360 },
        { ...baseEvent, durationMins: 45 },
      ])
      expect(sixHour.description).toContain('⏱️ **Duration:** 6h')
      expect(sprint.description).toContain('⏱️ **Duration:** 45m')

      const omitted = buildWeeklyScheduleEmbeds([
        { ...baseEvent, durationMins: null },
        { ...baseEvent, durationMins: undefined },
        { ...baseEvent, durationMins: 0 },
        { ...baseEvent, durationMins: -30 },
        { ...baseEvent, durationMins: 0.4 },
        { ...baseEvent, durationMins: Number.NaN },
      ])
      for (const embed of omitted) {
        expect(embed.description).not.toContain('Duration')
        expect(embed.description).not.toContain('⏱️')
      }
    })
  })

  describe('buildRegistrationEmbed', () => {
    const data = {
      userName: 'Alice',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2024-05-01T20:00:00Z'),
      carClassName: 'GT3',
      eventUrl: 'http://example.com',
      discordUser: { id: '123', name: 'alice' },
      threadId: 'thread-123',
      guildId: 'guild-456',
    }
    const appTitle = 'Test App'

    it('creates an embed for a registered Discord user', () => {
      const embed = buildRegistrationEmbed(data, appTitle)
      expect(embed.title).toBe('🏁 New Race Registration')
      expect(embed.description).toBe('<@123> has registered for **GT3 Challenge**')
      expect(embed.fields).toContainEqual({ name: '🏎️ Car Class', value: 'GT3', inline: true })
      expect(embed.fields).toContainEqual({
        name: '🕐 Race Time',
        value: '<t:1714593600:F>',
        inline: true,
      })
      expect(embed.fields).toContainEqual({
        name: '💬 Discussion',
        value: '[View Event Thread](https://discord.com/channels/guild-456/thread-123)',
        inline: true,
      })
      expect(embed.footer.text).toBe(appTitle)
    })

    it('creates an embed for a manual user without Discord ID', () => {
      const manualData = { ...data, discordUser: undefined }
      const embed = buildRegistrationEmbed(manualData, appTitle)
      expect(embed.description).toBe('**Alice** has registered for **GT3 Challenge**')
    })

    it('includes a thumbnail if userAvatarUrl is provided', () => {
      const avatarData = { ...data, userAvatarUrl: 'http://avatar.com' }
      const embed = buildRegistrationEmbed(avatarData, appTitle)
      expect(embed.thumbnail?.url).toBe('http://avatar.com')
    })

    it('does not include registered drivers when not requested', () => {
      const embedWithout = buildRegistrationEmbed(
        {
          ...data,
          otherRegisteredDrivers: [
            { name: 'Driver One', carClassName: 'GT3', discordId: '111' },
            { name: 'Driver Two', carClassName: 'LMP2' },
          ],
        },
        appTitle
      )
      // Without includeRegisteredDrivers, should use legacy format with basic fields
      expect(
        embedWithout.fields.some((field) => String(field.name).includes('Registrations by Class'))
      ).toBe(false)
      expect(embedWithout.title).toBe('🏁 New Race Registration')
      expect(embedWithout.fields.some((field) => field.name === '🏎️ Car Class')).toBe(true)
      expect(embedWithout.fields.some((field) => field.name === '🕐 Race Time')).toBe(true)
    })

    it('uses simplified format with only same-class racers when includeRegisteredDrivers is true', () => {
      const dataWithTrack = {
        ...data,
        track: 'Sebring Motorsports Park',
        trackConfig: 'Grand Prix',
        otherRegisteredDrivers: [
          { name: 'Driver One', carClassName: 'GT3', discordId: '111' },
          { name: 'Driver Two', carClassName: 'GT3' },
          { name: 'Driver Three', carClassName: 'LMP2' }, // Different class, should be excluded
        ],
      }

      const embed = buildRegistrationEmbed(dataWithTrack, appTitle, {
        includeRegisteredDrivers: true,
      })

      // Title should be personalized
      expect(embed.title).toBe('🚦 Alice registered for a race!')

      // Description should contain all info in simplified format
      expect(embed.description).toContain('🏆 GT3 Challenge')
      expect(embed.description).toContain('🏟️ Sebring Motorsports Park - Grand Prix')
      expect(embed.description).toContain('📅')
      expect(embed.description).toContain('🏎️ GT3')
      expect(embed.description).toContain('🧑‍🚀 Racers in Class')

      // Should show only same-class racers (GT3)
      // Alice has Discord ID, so should show as mention
      expect(embed.description).toContain('<@123>')
      expect(embed.description).toContain('<@111>') // Driver One has Discord ID
      expect(embed.description).toContain('Driver Two') // No Discord ID, show plain name
      expect(embed.description).not.toContain('Driver Three') // Different class
      expect(embed.description).not.toContain('LMP2')

      // Should not have fields in the simplified format
      expect(embed.fields).toEqual([])
    })

    it('matches same-class racers by carClassId even when carClassName strings differ', () => {
      const embed = buildRegistrationEmbed(
        {
          ...data,
          carClassId: 'class-gt3',
          carClassName: 'GT3 Class',
          otherRegisteredDrivers: [
            {
              name: 'Team Driver',
              carClassId: 'class-gt3',
              carClassName: 'GT3',
              discordId: '111',
            },
            {
              name: 'Unassigned Driver',
              carClassId: 'class-gt3',
              carClassName: 'GT3',
            },
            {
              name: 'Other Class Driver',
              carClassId: 'class-lmp2',
              carClassName: 'GT3 Class',
            },
          ],
        },
        appTitle,
        { includeRegisteredDrivers: true }
      )

      expect(embed.description).toContain('<@123>')
      expect(embed.description).toContain('<@111>')
      expect(embed.description).toContain('Unassigned Driver')
      expect(embed.description).not.toContain('Other Class Driver')
    })

    it('includes a How to Sign Up section with direct event link by default in simplified format', () => {
      const embed = buildRegistrationEmbed(
        {
          ...data,
          eventUrl: 'https://planner.example.com/events?eventId=evt-42',
        },
        appTitle,
        { includeRegisteredDrivers: true }
      )

      expect(embed.description).toContain('📝 **How to Sign Up**')
      expect(embed.description).toContain(
        '1. Click **View Event** below (or open the [event page](https://planner.example.com/events?eventId=evt-42)) and sign in with Discord.'
      )
      expect(embed.description).toContain(
        '2. First time? Link your iRacing Customer ID and agree to Team Expectations.'
      )
      expect(embed.description).toContain(
        '3. Click **Register** on a timeslot and choose your car class.'
      )
      expect(embed.description).not.toContain('User Guide')
      expect(embed.fields).toEqual([])
      expect(embed.description.length).toBeLessThanOrEqual(4096)
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(6000)
    })

    it('includes optional User Guide link in simplified format when userGuideUrl is valid', () => {
      const embed = buildRegistrationEmbed(
        {
          ...data,
          eventUrl: 'https://planner.example.com/events?eventId=evt-42',
          userGuideUrl: 'https://youtu.be/walkthrough',
        },
        appTitle,
        { includeRegisteredDrivers: true }
      )

      expect(embed.description).toContain(
        '📖 Need a walkthrough? Watch the [User Guide](https://youtu.be/walkthrough).'
      )
    })

    it('omits How to Sign Up in simplified format when includeHowToSignUp is false', () => {
      const embed = buildRegistrationEmbed(data, appTitle, {
        includeRegisteredDrivers: true,
        includeHowToSignUp: false,
      })

      expect(embed.description).not.toContain('How to Sign Up')
    })

    it('falls back gracefully in How to Sign Up when eventUrl is empty or disallowed', () => {
      const emptyUrlEmbed = buildRegistrationEmbed({ ...data, eventUrl: '' }, appTitle, {
        includeRegisteredDrivers: true,
      })
      expect(emptyUrlEmbed.description).toContain(
        '1. Click **View Event** below and sign in with Discord.'
      )
      expect(emptyUrlEmbed.description).not.toContain('[event page](')

      const unsafeUrlEmbed = buildRegistrationEmbed(
        { ...data, eventUrl: 'javascript:alert(1)' },
        appTitle,
        { includeRegisteredDrivers: true }
      )
      expect(unsafeUrlEmbed.description).toContain(
        '1. Click **View Event** below and sign in with Discord.'
      )
      expect(unsafeUrlEmbed.description).not.toContain('javascript:')
    })

    it('includes a View Event link field in legacy format when includeViewEventLink is true', () => {
      const embed = buildRegistrationEmbed(
        {
          ...data,
          eventUrl: 'https://planner.example.com/events?eventId=evt-42',
        },
        appTitle,
        { includeViewEventLink: true }
      )

      expect(embed.fields).toContainEqual({
        name: '🔗 View Event',
        value: '[Open Event Page](https://planner.example.com/events?eventId=evt-42)',
        inline: false,
      })
    })

    it('omits How to Sign Up field in legacy format by default and adds it when requested', () => {
      const defaultLegacy = buildRegistrationEmbed(data, appTitle)
      expect(defaultLegacy.fields.some((f) => f.name.includes('How to Sign Up'))).toBe(false)

      const withSignUpLegacy = buildRegistrationEmbed(
        {
          ...data,
          eventUrl: 'https://planner.example.com/events?eventId=evt-42',
        },
        appTitle,
        { includeHowToSignUp: true }
      )
      const signUpField = withSignUpLegacy.fields.find((f) => f.name === '📝 How to Sign Up')
      expect(signUpField).toBeDefined()
      expect(signUpField?.inline).toBe(false)
      expect(signUpField?.value).toContain(
        '1. Open the [event page](https://planner.example.com/events?eventId=evt-42) and sign in with Discord.'
      )
      expect(signUpField?.value).not.toContain('Click **View Event** below')
    })

    it('renders race duration in simplified and legacy formats and omits invalid or unset values', () => {
      const simplified = buildRegistrationEmbed({ ...data, durationMins: 160 }, appTitle, {
        includeRegisteredDrivers: true,
      })
      expect(simplified.description).toContain('⏱️ 2h 40m')
      expect(simplified.description.indexOf('📅')).toBeLessThan(
        simplified.description.indexOf('⏱️ 2h 40m')
      )
      expect(simplified.description.indexOf('⏱️ 2h 40m')).toBeLessThan(
        simplified.description.indexOf('🏎️ GT3')
      )

      const simplifiedHours = buildRegistrationEmbed({ ...data, durationMins: 360 }, appTitle, {
        includeRegisteredDrivers: true,
      })
      expect(simplifiedHours.description).toContain('⏱️ 6h')

      const simplifiedMinutes = buildRegistrationEmbed({ ...data, durationMins: 45 }, appTitle, {
        includeRegisteredDrivers: true,
      })
      expect(simplifiedMinutes.description).toContain('⏱️ 45m')

      const legacy = buildRegistrationEmbed({ ...data, durationMins: 160 }, appTitle)
      expect(legacy.fields[0]).toEqual({ name: '🏎️ Car Class', value: 'GT3', inline: true })
      expect(legacy.fields[1]).toEqual({
        name: '🕐 Race Time',
        value: '<t:1714593600:F>',
        inline: true,
      })
      expect(legacy.fields[2]).toEqual({
        name: '⏱️ Duration',
        value: '2h 40m',
        inline: true,
      })

      for (const badDuration of [null, undefined, 0, -10, 0.4, Number.NaN]) {
        const omittedSimplified = buildRegistrationEmbed(
          { ...data, durationMins: badDuration },
          appTitle,
          { includeRegisteredDrivers: true }
        )
        expect(omittedSimplified.description).not.toContain('⏱️')

        const omittedLegacy = buildRegistrationEmbed(
          { ...data, durationMins: badDuration },
          appTitle
        )
        expect(omittedLegacy.fields.some((field) => field.name === '⏱️ Duration')).toBe(false)
      }
    })
  })

  describe('buildRegistrationComponentsV2', () => {
    const baseData = {
      userName: 'Alice',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2024-05-01T20:00:00Z'),
      carClassName: 'GT3',
      eventUrl: 'https://planner.example.com/events?eventId=evt-42',
      discordUser: { id: '123', name: 'alice' },
      threadId: 'thread-123',
      guildId: 'guild-456',
    }

    it('uses a View Event link button in the action row when no avatar is present', () => {
      const components = buildRegistrationComponentsV2(baseData)
      const container = components[0] as { components: Array<Record<string, unknown>> }
      const actionRow = container.components.find((c) => c.type === 1) as {
        components: Array<Record<string, unknown>>
      }
      expect(actionRow?.components[0]).toEqual({
        type: 2,
        style: 5,
        label: 'View Event',
        url: baseData.eventUrl,
      })
      expect(actionRow?.components[1]).toEqual({
        type: 2,
        style: 5,
        label: 'View Thread',
        url: 'https://discord.com/channels/guild-456/thread-123',
      })
    })

    it('uses a View Event link button as section accessory when userAvatarUrl is present', () => {
      const components = buildRegistrationComponentsV2({
        ...baseData,
        userAvatarUrl: 'https://cdn.discordapp.com/avatars/123/abc.png',
      })
      const container = components[0] as { components: Array<Record<string, unknown>> }
      const sections = container.components.filter((c) => c.type === 9)
      expect(sections[1]?.accessory).toEqual({
        type: 2,
        style: 5,
        label: 'View Event',
        url: baseData.eventUrl,
      })
      expect(sections[2]?.accessory).toEqual({
        type: 2,
        style: 5,
        label: 'View Thread',
        url: 'https://discord.com/channels/guild-456/thread-123',
      })
    })
  })

  describe('resolveAppBaseUrl', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('returns normalized URL when a valid HTTP(S) base URL is passed', () => {
      expect(resolveAppBaseUrl('https://planner.example.com')).toBe('https://planner.example.com')
      expect(resolveAppBaseUrl('https://planner.example.com/')).toBe('https://planner.example.com')
      expect(resolveAppBaseUrl('  https://planner.example.com///  ')).toBe(
        'https://planner.example.com'
      )
      expect(resolveAppBaseUrl('https://planner.example.com/app/')).toBe(
        'https://planner.example.com/app'
      )
      expect(resolveAppBaseUrl('https://planner.example.com/?foo=bar#hash')).toBe(
        'https://planner.example.com'
      )
      expect(resolveAppBaseUrl('http://localhost:3001/')).toBe('http://localhost:3001')
    })

    it('reads NEXTAUTH_URL by default and falls back to localhost when unset', () => {
      vi.stubEnv('NEXTAUTH_URL', 'https://prod.example.com/')
      expect(resolveAppBaseUrl()).toBe('https://prod.example.com')

      vi.stubEnv('NEXTAUTH_URL', '')
      expect(resolveAppBaseUrl()).toBe(DEFAULT_APP_BASE_URL)
    })

    it('falls back to localhost for blank, malformed, or non-HTTP(S) URLs', () => {
      expect(resolveAppBaseUrl(undefined)).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('')).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('   ')).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('not a url')).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('javascript:alert(1)')).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('discord://-/channels/1/2')).toBe(DEFAULT_APP_BASE_URL)
      expect(resolveAppBaseUrl('https://planner.example.com/bad\nline')).toBe(DEFAULT_APP_BASE_URL)
    })
  })

  describe('buildHowToSignUpInstructions', () => {
    it('formats numbered sign-up steps with View Event hint and event link', () => {
      const text = buildHowToSignUpInstructions({
        eventUrl: 'https://planner.example.com/events?eventId=abc',
        includeViewButtonHint: true,
      })

      expect(text).toBe(
        [
          '1. Click **View Event** below (or open the [event page](https://planner.example.com/events?eventId=abc)) and sign in with Discord.',
          '2. First time? Link your iRacing Customer ID and agree to Team Expectations.',
          '3. Click **Register** on a timeslot and choose your car class.',
        ].join('\n')
      )
    })

    it('falls back cleanly when eventUrl is missing and view button hint is disabled', () => {
      const text = buildHowToSignUpInstructions({
        includeViewButtonHint: false,
      })

      expect(text).toContain('1. Open the planner app and sign in with Discord.')
      expect(text).not.toContain('[event page](')
    })

    it('encodes parentheses and angle brackets in markdown links and rejects unsafe URLs', () => {
      const encoded = buildHowToSignUpInstructions({
        eventUrl: 'https://planner.example.com/events?id=a(1)',
        userGuideUrl: 'https://youtu.be/guide(1)',
      })

      expect(encoded).toContain('[event page](https://planner.example.com/events?id=a%281%29)')
      expect(encoded).toContain('[User Guide](https://youtu.be/guide%281%29)')

      const rejected = buildHowToSignUpInstructions({
        eventUrl: 'data:text/html,hi',
        userGuideUrl: 'discord://-/channels/1/2',
      })
      expect(rejected).not.toContain('data:')
      expect(rejected).not.toContain('discord://')
      expect(rejected).not.toContain('User Guide')
    })
  })

  describe('buildOnboardingEmbed', () => {
    const data = {
      userName: 'Bob',
      iracingCustomerId: '789',
      profileUrl: 'http://profile.com',
      discordUser: { id: '456', name: 'bob' },
    }
    const appTitle = 'Test App'

    it('creates an onboarding embed with Discord ID', () => {
      const embed = buildOnboardingEmbed(data, appTitle)
      expect(embed.title).toBe('👋 New User Onboarded')
      expect(embed.description).toBe('<@456> has completed the onboarding process.')
      expect(embed.fields).toContainEqual({ name: '🆔 iRacing ID', value: '789', inline: true })
    })

    it('includes iRacing name if provided', () => {
      const nameData = { ...data, iracingName: 'Bob Speedy' }
      const embed = buildOnboardingEmbed(nameData, appTitle)
      expect(embed.fields).toContainEqual({
        name: '🏎️ iRacing Name',
        value: 'Bob Speedy',
        inline: true,
      })
    })

    it('handles manual user without Discord ID', () => {
      const manualData = { ...data, discordUser: undefined }
      const embed = buildOnboardingEmbed(manualData, appTitle)
      expect(embed.description).toBe('**Bob** has completed the onboarding process.')
    })

    it('includes an admin reminder field when missingRequiredTeams is non-empty', () => {
      const embed = buildOnboardingEmbed(
        { ...data, missingRequiredTeams: ['SRG Main', 'SRG Endurance'] },
        appTitle
      )
      expect(embed.fields).toContainEqual({
        name: '⚠️ iRacing Team Invites Needed',
        value:
          'Admins: please send this driver an iRacing team invite for **SRG Main**, **SRG Endurance** using their iRacing ID above.',
        inline: false,
      })
    })

    it('omits the admin invite reminder field when missingRequiredTeams is empty', () => {
      const embed = buildOnboardingEmbed({ ...data, missingRequiredTeams: [] }, appTitle)
      expect(embed.fields.find((f) => f.name === '⚠️ iRacing Team Invites Needed')).toBeUndefined()
    })
  })

  describe('collectDiscordIds', () => {
    it('collects Discord IDs from all timeslots', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [
            {
              name: 'Team One',
              members: [
                { name: 'Alice', carClass: 'GT3', discordId: 'disc-1', registrationId: 'reg-1' },
                { name: 'Bob', carClass: 'GT3', discordId: 'disc-2', registrationId: 'reg-2' },
              ],
            },
          ],
        },
        {
          raceStartTime: new Date('2026-02-11T22:00:00Z'),
          teams: [
            {
              name: 'Team Two',
              members: [
                { name: 'Charlie', carClass: 'GT3', discordId: 'disc-3', registrationId: 'reg-3' },
              ],
            },
          ],
        },
      ]

      const ids = collectDiscordIds(timeslots)
      expect(ids.size).toBe(3)
      expect(ids.get('reg-1')).toBe('disc-1')
      expect(ids.get('reg-2')).toBe('disc-2')
      expect(ids.get('reg-3')).toBe('disc-3')
    })

    it('collects Discord IDs from unassigned members', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [],
          unassigned: [
            { name: 'Dave', carClass: 'GT3', discordId: 'disc-4', registrationId: 'reg-4' },
          ],
        },
      ]

      const ids = collectDiscordIds(timeslots)
      expect(ids.size).toBe(1)
      expect(ids.get('reg-4')).toBe('disc-4')
    })

    it('skips members without Discord ID or registration ID', () => {
      const timeslots = [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [
            {
              name: 'Team One',
              members: [
                { name: 'Alice', carClass: 'GT3', discordId: 'disc-1', registrationId: 'reg-1' },
                { name: 'Bob', carClass: 'GT3' }, // No IDs
              ],
            },
          ],
        },
      ]

      const ids = collectDiscordIds(timeslots)
      expect(ids.size).toBe(1)
      expect(ids.get('reg-1')).toBe('disc-1')
    })
  })

  describe('formatISODate', () => {
    it('formats date in ISO format (YYYY-MM-DD)', () => {
      const date = formatISODate(new Date('2026-02-11T20:00:00Z'), {
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
      })
      expect(date).toBe('2026-02-11')
    })

    it('handles single-digit months and days with leading zeros', () => {
      const date = formatISODate(new Date('2026-05-02T20:00:00Z'), {
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
      })
      expect(date).toBe('2026-05-02')
    })

    it('uses defaults for locale and timezone', () => {
      const date = formatISODate(new Date('2026-02-11T20:00:00Z'))
      expect(date).toMatch(/\d{4}-\d{2}-\d{2}/)
    })
  })

  describe('buildEventThreadName', () => {
    it('builds thread name with normalized series and month/day date format', () => {
      const name = buildEventThreadName(
        'GT3 Fanatic Series - 2024 Season 1',
        new Date('2026-02-11T20:00:00Z'),
        { locale: 'en-US', timeZone: 'America/Los_Angeles' }
      )
      expect(name).toBe('GT3 Fanatic Series (2/11)')
    })

    it('builds a date range when lastStartTime is provided', () => {
      const name = buildEventThreadName('IMSA Endurance', new Date('2026-03-20T18:00:00Z'), {
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
        lastStartTime: new Date('2026-03-23T18:00:00Z'),
      })
      expect(name).toBe('IMSA Endurance (3/20-3/23)')
    })

    it('uses defaults for locale and timezone', () => {
      const name = buildEventThreadName('IMSA', new Date('2026-02-11T20:00:00Z'))
      expect(name).toMatch(/IMSA \(\d{1,2}\/\d{1,2}\)/)
    })
  })

  describe('buildTeamsAssignedEmbeds', () => {
    it('builds comprehensive embed with all fields for multi-timeslot event', () => {
      const data = {
        eventName: 'GT3 Challenge - 2026 Season 1',
        raceUrl: 'http://example.com/events/1',
        track: 'Spa-Francorchamps',
        trackConfig: 'Grand Prix',
        tempValue: 75,
        precipChance: 20,
        carClasses: ['GT3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              {
                name: 'Team Red',
                carClassName: 'GT3',
                avgSof: 2500,
                members: [
                  { name: 'Alice', carClass: 'GT3', discordId: 'disc-1', registrationId: 'reg-1' },
                ],
              },
            ],
          },
          {
            raceStartTime: new Date('2026-02-11T22:00:00Z'),
            teams: [
              {
                name: 'Team Blue',
                carClassName: 'GT3',
                avgSof: 2400,
                members: [
                  { name: 'Bob', carClass: 'GT3', discordId: 'disc-2', registrationId: 'reg-2' },
                ],
              },
            ],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')

      expect(embeds).toHaveLength(1)
      const embed = embeds[0]

      // Check title and basic fields
      expect(embed.title).toBe('🏁 Event Thread: GT3 Challenge')
      expect(embed.color).toBe(0x5865f2)
      expect(embed.url).toBe(data.raceUrl)
      expect(embed.footer.text).toBe('Test App')

      // Check that description contains official message
      expect(embed.description).toContain(
        'Official preparation and coordination thread for **GT3 Challenge**'
      )

      // Check that description contains event info at the top
      expect(embed.description).toContain('**🏟️ Track:** Spa-Francorchamps (Grand Prix)')
      expect(embed.description).toContain('**🕐 Race Times:**')
      expect(embed.description).toContain('<t:1770840000:F>')
      expect(embed.description).toContain('<t:1770847200:F>')
      expect(embed.description).toContain('**🌤️ Weather:** 75°F, 20% Rain')

      // Check that description contains team sections with new time dividers
      expect(embed.description).toContain('━━━━━━━━━━━━━━━━━━━━')
      expect(embed.description).toContain('⏰ **<t:1770840000:F>**')
      expect(embed.description).toContain('**Team Red**')
      expect(embed.description).toContain('• GT3')
      expect(embed.description).toContain('• 2500 SOF')
      expect(embed.description).toContain('⏰ **<t:1770847200:F>**')
      expect(embed.description).toContain('**Team Blue**')

      // Verify no fields are used (event info is in description now)
      expect('fields' in embed).toBe(false)
    })

    it('builds single-timeslot embed without time headers', () => {
      const data = {
        eventName: 'GT3 Challenge',
        raceUrl: 'http://example.com/events/1',
        carClasses: ['GT3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              {
                name: 'Team One',
                members: [{ name: 'Alice', carClass: 'GT3' }],
              },
            ],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')
      expect(embeds).toHaveLength(1)

      // Single timeslot should now show time header for consistency
      expect(embeds[0].description).toContain('⏰')
      expect(embeds[0].description).toContain('━━━━━━━━━━━━━━━━━━━━')
      expect(embeds[0].description).toContain('**Team One**')
      expect(embeds[0].description).toContain('• Alice')
    })

    it('handles unassigned drivers', () => {
      const data = {
        eventName: 'GT3 Challenge',
        raceUrl: 'http://example.com/events/1',
        carClasses: ['GT3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [],
            unassigned: [{ name: 'Charlie', carClass: 'GT3' }],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')
      expect(embeds[0].description).toContain('**Unassigned - GT3**')
      expect(embeds[0].description).toContain('• Charlie')
    })

    it('displays all car classes in event info', () => {
      const data = {
        eventName: 'Multi-Class Event',
        raceUrl: 'http://example.com/events/1',
        carClasses: ['GT3', 'GTE', 'LMP2'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              {
                name: 'Team One',
                carClassName: 'GT3',
                members: [
                  { name: 'Alice', carClass: 'GT3' },
                  { name: 'Bob', carClass: 'GTE' },
                ],
              },
            ],
            unassigned: [{ name: 'Charlie', carClass: 'LMP2' }],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')
      expect(embeds[0].description).toContain('**🏎 Classes:**')
      expect(embeds[0].description).toContain('• GT3')
      expect(embeds[0].description).toContain('• GTE')
      expect(embeds[0].description).toContain('• LMP2')
    })

    it('shows empty timeslots with a message', () => {
      const data = {
        eventName: 'Empty Event',
        raceUrl: 'http://example.com/events/1',
        carClasses: [],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [],
          },
          {
            raceStartTime: new Date('2026-02-11T22:00:00Z'),
            teams: [],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')

      expect(embeds[0].description).toContain('⏰ **<t:1770840000:F>**')
      expect(embeds[0].description).toContain('⏰ **<t:1770847200:F>**')
      expect(embeds[0].description).toContain('_No teams or drivers assigned yet._')
    })

    it('shows message for timeslots with no teams or unassigned drivers', () => {
      const data = {
        eventName: 'Mixed Event',
        raceUrl: 'http://example.com/events/1',
        carClasses: ['GT3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              {
                name: 'Team One',
                members: [{ name: 'Alice', carClass: 'GT3' }],
              },
            ],
          },
          {
            // Empty timeslot - no teams, no unassigned
            raceStartTime: new Date('2026-02-11T22:00:00Z'),
            teams: [],
          },
          {
            raceStartTime: new Date('2026-02-12T00:00:00Z'),
            teams: [],
            unassigned: [{ name: 'Bob', carClass: 'GT3' }],
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')

      const desc = embeds[0].description

      // First timeslot has teams
      expect(desc).toContain('⏰ **<t:1770840000:F>**')
      expect(desc).toContain('**Team One**')

      // Second timeslot is empty - should show message
      expect(desc).toContain('⏰ **<t:1770847200:F>**')
      expect(desc).toContain('_No teams or drivers assigned yet._')

      // Third timeslot has unassigned drivers
      expect(desc).toContain('⏰ **<t:1770854400:F>**')
      expect(desc).toContain('**Unassigned - GT3**')
      expect(desc).toContain('• Bob')
    })

    it('shows all car classes even when some have no racers', () => {
      const data = {
        eventName: 'Multi-Class Event',
        raceUrl: 'http://example.com/events/1',
        carClasses: ['GT3', 'GTE', 'LMP2', 'LMP3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-02-11T20:00:00Z'),
            teams: [
              {
                name: 'Team One',
                carClassName: 'GT3',
                members: [{ name: 'Alice', carClass: 'GT3' }],
              },
            ],
            // Only GT3 has racers, but all 4 classes should be shown
          },
        ],
      }

      const embeds = buildTeamsAssignedEmbeds(data, 'Test App')
      expect(embeds[0].description).toContain('**🏎 Classes:**')
      expect(embeds[0].description).toContain('• GT3')
      expect(embeds[0].description).toContain('• GTE')
      expect(embeds[0].description).toContain('• LMP2')
      expect(embeds[0].description).toContain('• LMP3')
    })

    it('includes Pit Rules in the event thread embed when sportingRuleset is known and omits it when null', () => {
      const baseData = {
        eventName: 'Nürburgring Endurance Championship',
        raceUrl: 'http://example.com/events/1',
        track: 'Nürburgring Combined',
        tempValue: 68,
        precipChance: 10,
        carClasses: ['GT3'],
        timeslots: [
          {
            raceStartTime: new Date('2026-06-14T12:00:00Z'),
            teams: [],
          },
        ],
      }

      const necEmbeds = buildTeamsAssignedEmbeds(
        { ...baseData, sportingRuleset: 'NEC' },
        'Test App'
      )
      expect(necEmbeds[0].description).toContain(
        '**🌤️ Weather:** 68°F, 10% Rain\n\n**⛽ Pit Rules:** **NEC** — Simultaneous fuel & tires • Slow Nürburgring fuel pumps'
      )

      const imsaEmbeds = buildTeamsAssignedEmbeds(
        { ...baseData, sportingRuleset: 'IMSA' },
        'Test App'
      )
      expect(imsaEmbeds[0].description).toContain(
        '**⛽ Pit Rules:** **IMSA** — Simultaneous fuel & tires • Standard fuel rate'
      )

      const defaultEmbeds = buildTeamsAssignedEmbeds(
        { ...baseData, sportingRuleset: 'NONE' },
        'Test App'
      )
      expect(defaultEmbeds[0].description).toContain(
        '**⛽ Pit Rules:** **Global / Default** — Fuel before tires • Standard fuel rate'
      )

      const unknownEmbeds = buildTeamsAssignedEmbeds(
        { ...baseData, sportingRuleset: null },
        'Test App'
      )
      expect(unknownEmbeds[0].description).not.toContain('Pit Rules')

      const undefinedEmbeds = buildTeamsAssignedEmbeds(
        { ...baseData, sportingRuleset: undefined },
        'Test App'
      )
      expect(undefinedEmbeds[0].description).not.toContain('Pit Rules')

      const futureCodeWithoutWeather = buildTeamsAssignedEmbeds(
        { ...baseData, tempValue: null, precipChance: null, sportingRuleset: 'WEC_2027' },
        'Test App'
      )
      expect(futureCodeWithoutWeather[0].description).not.toContain('Weather')
      expect(futureCodeWithoutWeather[0].description).toContain(
        '**🏟️ Track:** Nürburgring Combined\n\n**⛽ Pit Rules:** **WEC\\_2027**'
      )
    })

    it('includes Duration after Track when valid, omits invalid values, and keeps team thread embeds unchanged', () => {
      const baseData = {
        eventName: 'IMSA Endurance Series',
        raceUrl: 'http://example.com/events/1',
        track: 'Sebring International Raceway',
        tempValue: 74,
        precipChance: 10,
        carClasses: ['GT3'],
        timeslots: [{ raceStartTime: new Date('2026-06-14T12:00:00Z'), teams: [] }],
      }

      const [withDuration] = buildTeamsAssignedEmbeds(
        { ...baseData, durationMins: 160 },
        'Test App'
      )
      expect(withDuration.description).toContain('**⏱️ Duration:** 2h 40m')
      expect(withDuration.description.indexOf('**🏟️ Track:**')).toBeLessThan(
        withDuration.description.indexOf('**⏱️ Duration:**')
      )
      expect(withDuration.description.indexOf('**⏱️ Duration:**')).toBeLessThan(
        withDuration.description.indexOf('**🌤️ Weather:**')
      )

      for (const badDuration of [null, undefined, 0, -15, 0.4, Number.NaN]) {
        const [omitted] = buildTeamsAssignedEmbeds(
          { ...baseData, durationMins: badDuration },
          'Test App'
        )
        expect(omitted.description).not.toContain('Duration')
        expect(omitted.description).not.toContain('⏱️')
      }

      const teamThreadEmbed = buildTeamThreadEmbed(
        {
          teamName: 'Official Team',
          teamAlias: 'Team Alpha',
          eventName: 'IMSA Endurance Series',
          raceStartTime: new Date('2026-06-14T12:00:00Z'),
          carClassName: 'GT3',
          members: ['Alice'],
          track: 'Sebring International Raceway',
          tempValue: 74,
          precipChance: 10,
        },
        'Test App'
      )
      expect(JSON.stringify(teamThreadEmbed)).not.toContain('Duration')
    })
  })

  describe('buildRosterChangesEmbed', () => {
    const appTitle = 'Test App'
    const adminName = 'John Admin'
    const raceStartTime = new Date('2027-06-14T18:00:00Z')

    it('builds embed with added drivers and admin name', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'added', driverName: 'Alice', teamName: 'Team Alpha' }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.title).toBe('📋 Roster Changes')
      expect(embed.description).toBe('1 change made by **John Admin**')
      expect(embed.color).toBe(0xffa500) // Orange
      expect(embed.fields).toHaveLength(2) // Timeslot + Added
      expect(embed.fields[0].name).toBe('🕐 Timeslot')
      expect(embed.fields[1].name).toBe('✅ Added')
      expect(embed.fields[1].value).toBe('**Alice** → Team Alpha')
      expect(embed.footer.text).toBe(appTitle)
      expect(embed.timestamp).toBeDefined()
    })

    it('includes the race start time as a Discord timestamp in the timeslot field', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'added', driverName: 'Alice', teamName: 'Team Alpha' }],
        appTitle,
        adminName,
        raceStartTime
      )
      const unix = Math.floor(raceStartTime.getTime() / 1000)
      expect(embed.fields[0].name).toBe('🕐 Timeslot')
      expect(embed.fields[0].value).toBe(`<t:${unix}:F>`)
    })

    it('builds embed with dropped drivers (was on a team)', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 0 }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2) // Timeslot + Dropped from Race
      expect(embed.fields[1].name).toBe('🚫 Dropped from Race')
      expect(embed.fields[1].value).toBe('**Bob** (was on Team Alpha)')
    })

    it('builds embed with dropped drivers (was unassigned)', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'dropped', driverName: 'Bob', fromTeam: 'Unassigned', stillRegisteredCount: 0 }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2) // Timeslot + Dropped from Race
      expect(embed.fields[1].name).toBe('🚫 Dropped from Race')
      expect(embed.fields[1].value).toBe('**Bob**')
    })

    it('builds embed with dropped drivers including car class and team', () => {
      const embed = buildRosterChangesEmbed(
        [
          {
            type: 'dropped',
            driverName: 'Bob',
            fromTeam: 'Team Alpha',
            carClassName: 'GT3',
            stillRegisteredCount: 0,
          },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2)
      expect(embed.fields[1].name).toBe('🚫 Dropped from Race')
      expect(embed.fields[1].value).toBe('**Bob** (GT3, was on Team Alpha)')
    })

    it('builds embed with dropped drivers including car class when unassigned', () => {
      const embed = buildRosterChangesEmbed(
        [
          {
            type: 'dropped',
            driverName: 'Bob',
            fromTeam: 'Unassigned',
            carClassName: 'GT3',
            stillRegisteredCount: 0,
          },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2)
      expect(embed.fields[1].name).toBe('🚫 Dropped from Race')
      expect(embed.fields[1].value).toBe('**Bob** (GT3)')
    })

    it('builds embed with dropped drivers combining car class, team, and still-registered note', () => {
      const embed = buildRosterChangesEmbed(
        [
          {
            type: 'dropped',
            driverName: 'Bob',
            fromTeam: 'Team Alpha',
            carClassName: 'GT3',
            stillRegisteredCount: 1,
          },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields[1].value).toBe(
        '**Bob** (GT3, was on Team Alpha) — *still registered in 1 other timeslot*'
      )
    })

    it('ignores blank or Unknown carClassName on dropped drivers', () => {
      const embed = buildRosterChangesEmbed(
        [
          {
            type: 'dropped',
            driverName: 'Bob',
            fromTeam: 'Team Alpha',
            carClassName: 'Unknown',
            stillRegisteredCount: 0,
          },
          {
            type: 'dropped',
            driverName: 'Alice',
            carClassName: '   ',
            stillRegisteredCount: 0,
          },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields[1].value).toBe('**Bob** (was on Team Alpha)\n**Alice**')
    })

    it('appends still-registered note when stillRegisteredCount is 1', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 1 }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields[1].value).toBe(
        '**Bob** (was on Team Alpha) — *still registered in 1 other timeslot*'
      )
    })

    it('appends still-registered note with plural when stillRegisteredCount > 1', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'dropped', driverName: 'Bob', fromTeam: 'Unassigned', stillRegisteredCount: 2 }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields[1].value).toBe('**Bob** — *still registered in 2 other timeslots*')
    })

    it('does not append still-registered note when stillRegisteredCount is 0', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 0 }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields[1].value).toBe('**Bob** (was on Team Alpha)')
    })

    it('builds embed with moved drivers', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'moved', driverName: 'Charlie', fromTeam: 'Team Alpha', toTeam: 'Team Beta' }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2) // Timeslot + Moved
      expect(embed.fields[1].name).toBe('🔄 Moved')
      expect(embed.fields[1].value).toBe('**Charlie**: Team Alpha → Team Beta')
    })

    it('builds embed with unassigned drivers', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'unassigned', driverName: 'Dave', fromTeam: 'Team Alpha' }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2) // Timeslot + Unassigned from Team
      expect(embed.fields[1].name).toBe('⬇️ Unassigned from Team')
      expect(embed.fields[1].value).toBe('**Dave** (from Team Alpha)')
    })

    it('groups multiple changes by type', () => {
      const embed = buildRosterChangesEmbed(
        [
          { type: 'added', driverName: 'Alice', teamName: 'Team Alpha' },
          { type: 'added', driverName: 'Eve', teamName: 'Team Beta' },
          { type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 0 },
          { type: 'moved', driverName: 'Charlie', fromTeam: 'Team Alpha', toTeam: 'Team Beta' },
          { type: 'unassigned', driverName: 'Dave', fromTeam: 'Team Gamma' },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.description).toBe('5 changes made by **John Admin**')
      expect(embed.fields).toHaveLength(5) // Timeslot, Added, Moved, Unassigned from Team, Dropped from Race
      expect(embed.fields[0].name).toBe('🕐 Timeslot')
      expect(embed.fields[1].name).toBe('✅ Added')
      expect(embed.fields[1].value).toContain('**Alice** → Team Alpha')
      expect(embed.fields[1].value).toContain('**Eve** → Team Beta')
      expect(embed.fields[2].name).toBe('🔄 Moved')
      expect(embed.fields[3].name).toBe('⬇️ Unassigned from Team')
      expect(embed.fields[4].name).toBe('🚫 Dropped from Race')
    })

    it('uses plural form in description for multiple changes', () => {
      const embed = buildRosterChangesEmbed(
        [
          { type: 'added', driverName: 'Alice', teamName: 'Team Alpha' },
          { type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 0 },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.description).toBe('2 changes made by **John Admin**')
    })

    it('uses singular form in description for single change', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'added', driverName: 'Alice', teamName: 'Team Alpha' }],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.description).toBe('1 change made by **John Admin**')
    })

    it('shows generic description when adminName is not provided', () => {
      const embed = buildRosterChangesEmbed(
        [
          { type: 'added', driverName: 'Alice', teamName: 'Team Alpha' },
          { type: 'dropped', driverName: 'Bob', fromTeam: 'Team Alpha', stillRegisteredCount: 0 },
        ],
        appTitle,
        undefined,
        raceStartTime
      )
      expect(embed.description).toBe('2 changes to the roster')
      expect(embed.title).toBe('📋 Roster Changes')
      expect(embed.fields).toHaveLength(3) // Timeslot, Added, Dropped
    })

    it('shows singular generic description when adminName is not provided', () => {
      const embed = buildRosterChangesEmbed(
        [{ type: 'added', driverName: 'Alice', teamName: 'Team Alpha' }],
        appTitle,
        undefined,
        raceStartTime
      )
      expect(embed.description).toBe('1 change to the roster')
    })

    it('builds embed with team car class changes', () => {
      const embed = buildRosterChangesEmbed(
        [
          {
            type: 'teamClassChanged',
            teamName: 'Team Alpha',
            fromClass: 'GT3',
            toClass: 'GTE',
            drivers: ['Alice', 'Bob', 'Charlie'],
          },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.fields).toHaveLength(2) // Timeslot + Car Class Changed
      expect(embed.fields[1].name).toBe('🏎️ Car Class Changed')
      expect(embed.fields[1].value).toContain('**Team Alpha**: GT3 → GTE')
      expect(embed.fields[1].value).toContain('• Alice')
      expect(embed.fields[1].value).toContain('• Bob')
      expect(embed.fields[1].value).toContain('• Charlie')
    })

    it('groups team class changes with other changes', () => {
      const embed = buildRosterChangesEmbed(
        [
          { type: 'added', driverName: 'Dave', teamName: 'Team Beta' },
          {
            type: 'teamClassChanged',
            teamName: 'Team Alpha',
            fromClass: 'GT3',
            toClass: 'LMP2',
            drivers: ['Alice', 'Bob'],
          },
          { type: 'dropped', driverName: 'Eve', fromTeam: 'Team Gamma', stillRegisteredCount: 0 },
        ],
        appTitle,
        adminName,
        raceStartTime
      )
      expect(embed.description).toBe('3 changes made by **John Admin**')
      expect(embed.fields).toHaveLength(4) // Timeslot, Added, Car Class Changed, Dropped from Race
      expect(embed.fields[0].name).toBe('🕐 Timeslot')
      expect(embed.fields[1].name).toBe('✅ Added')
      expect(embed.fields[2].name).toBe('🏎️ Car Class Changed')
      expect(embed.fields[3].name).toBe('🚫 Dropped from Race')
    })
  })

  describe('buildViewEventButton', () => {
    it('returns a link button with View Event label', () => {
      const btn = buildViewEventButton('https://example.com/events/1')
      expect(btn).toEqual({
        type: 2,
        style: 5,
        label: 'View Event',
        url: 'https://example.com/events/1',
      })
    })
  })

  describe('buildMainEventThreadButton', () => {
    it('returns a link button with View Main Event Thread label', () => {
      const btn = buildMainEventThreadButton('https://discord.com/channels/123/456')
      expect(btn).toEqual({
        type: 2,
        style: 5,
        label: 'View Main Event Thread',
        url: 'https://discord.com/channels/123/456',
      })
    })
  })

  describe('buildTeamThreadButtons', () => {
    it('orders View Event, View Main Event Thread, and Open iRacePlan when all valid URLs are provided and trims whitespace', () => {
      const buttons = buildTeamThreadButtons({
        eventUrl: '  https://planner.example.com/events/evt-1  ',
        mainEventThreadUrl: ' https://discord.com/channels/guild-1/thread-1 ',
        iracePlanUrl: ' https://app.iraceplan.com/plans/123 ',
      })
      expect(buttons).toEqual([
        {
          type: 2,
          style: 5,
          label: 'View Event',
          url: 'https://planner.example.com/events/evt-1',
        },
        {
          type: 2,
          style: 5,
          label: 'View Main Event Thread',
          url: 'https://discord.com/channels/guild-1/thread-1',
        },
        {
          type: 2,
          style: 5,
          label: 'Open iRacePlan',
          url: 'https://app.iraceplan.com/plans/123',
        },
      ])
    })

    it('supports eventUrl-only and eventUrl + iracePlanUrl combinations', () => {
      expect(
        buildTeamThreadButtons({
          eventUrl: 'https://planner.example.com/events/evt-1',
        })
      ).toEqual([
        {
          type: 2,
          style: 5,
          label: 'View Event',
          url: 'https://planner.example.com/events/evt-1',
        },
      ])

      expect(
        buildTeamThreadButtons({
          eventUrl: 'https://planner.example.com/events/evt-1',
          iracePlanUrl: 'https://iraceplan.com/plans/456',
        })
      ).toEqual([
        {
          type: 2,
          style: 5,
          label: 'View Event',
          url: 'https://planner.example.com/events/evt-1',
        },
        {
          type: 2,
          style: 5,
          label: 'Open iRacePlan',
          url: 'https://iraceplan.com/plans/456',
        },
      ])
    })

    it('omits unsafe, malformed, blank, or null eventUrl values', () => {
      const mainUrl = 'https://discord.com/channels/guild-1/thread-1'
      for (const badUrl of ['javascript:alert(1)', 'not-a-url', '   ', null, undefined]) {
        expect(
          buildTeamThreadButtons({
            eventUrl: badUrl,
            mainEventThreadUrl: mainUrl,
          })
        ).toEqual([
          {
            type: 2,
            style: 5,
            label: 'View Main Event Thread',
            url: mainUrl,
          },
        ])
      }
      expect(buildTeamThreadButtons({ eventUrl: 'javascript:alert(1)' })).toEqual([])
    })
  })

  describe('parseDiscordErrorBody', () => {
    it('parses valid JSON response body', async () => {
      const response = {
        text: async () => '{"code": 50035, "message": "Invalid Form Body"}',
      } as Response
      const result = await parseDiscordErrorBody(response)
      expect(result).toEqual({ code: 50035, message: 'Invalid Form Body' })
    })

    it('returns raw text when response body is not valid JSON', async () => {
      const response = {
        text: async () => 'Internal Server Error',
      } as Response
      const result = await parseDiscordErrorBody(response)
      expect(result).toEqual({ raw: 'Internal Server Error' })
    })
  })

  describe('resolveTeamThreadLabel', () => {
    it('prefers trimmed alias over official name and teamName', () => {
      expect(
        resolveTeamThreadLabel({
          teamName: 'Fallback Name',
          teamOfficialName: 'Official Racing Team',
          teamAlias: '  Blue  Squad  ',
        })
      ).toBe('Blue Squad')
    })

    it('falls back to officialName then teamName when alias is blank or missing', () => {
      expect(
        resolveTeamThreadLabel({
          teamName: 'Fallback Name',
          teamOfficialName: '  Official   Team ',
          teamAlias: '   ',
        })
      ).toBe('Official Team')

      expect(
        resolveTeamThreadLabel({
          teamName: '  Plain   Team ',
          teamOfficialName: null,
          teamAlias: null,
        })
      ).toBe('Plain Team')
    })

    it('truncates team labels longer than 85 characters with ellipsis', () => {
      const longName = 'A'.repeat(100)
      const label = resolveTeamThreadLabel({ teamName: longName })
      expect(label).toBe(`${'A'.repeat(82)}...`)
      expect(label.length).toBe(85)
    })
  })

  describe('buildTeamThreadName', () => {
    it('formats team label, normalized series name, and localized race start time', () => {
      const result = buildTeamThreadName({
        teamName: 'BDR Endurance Blue',
        teamAlias: 'Blue',
        teamOfficialName: 'BDR Endurance Blue',
        eventName: '2026 Daytona 24 - 2026 Season 1',
        raceStartTime: new Date('2026-01-17T17:00:00Z'),
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
      })
      expect(result).toBe('Blue • 2026 Daytona 24 (1/17 9:00 AM)')
    })
  })

  describe('buildNewEventEmbeds', () => {
    const makeEvent = (
      overrides: Partial<NewEventNotificationData> = {}
    ): NewEventNotificationData => ({
      name: '24 Hours of Daytona',
      track: 'Daytona International Speedway',
      trackConfig: 'Road Course',
      startTime: new Date('2027-01-16T13:00:00Z'),
      endTime: new Date('2027-01-17T13:00:00Z'),
      raceTimes: [new Date('2027-01-16T13:00:00Z'), new Date('2027-01-16T01:00:00Z')],
      durationMins: 1440,
      tempValue: 74,
      precipChance: 10,
      carClasses: ['LMP2', 'GT3'],
      eventUrl: 'https://planner.example.com/events?eventId=ev-1',
      ...overrides,
    })

    it('returns an empty array for empty input', () => {
      expect(buildNewEventEmbeds([], 'Test App')).toEqual([])
    })

    it('builds a shortened series-grouped embed even for a single event without timeslot or weather clutter', () => {
      const manyTimes = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2027, 0, 16, i * 2)))
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'Production Endurance Challenge - 2027 Season 1 - Week 5',
            seriesId: 575,
            raceWeekNum: 5,
            track: 'Autodromo Internazionale del Mugello',
            trackConfig: 'Short',
            raceTimes: manyTimes,
            durationMins: 120,
            carClasses: ['Toyota GR86', 'BMW M2', 'Mazda MX-5', 'Renault Clio'],
            eventUrl: 'https://planner.example.com/events?eventId=ev-pec-5',
          }),
        ],
        'Race Team Planner'
      )

      expect(embeds).toHaveLength(1)
      expect(embeds[0].title).toBe('🆕 New Event Discovered')
      expect(embeds[0].url).toBeUndefined()
      expect(embeds[0].color).toBe(0x2ecc71)
      expect(embeds[0].footer).toEqual({ text: 'Race Team Planner' })
      expect(embeds[0].timestamp).toBeDefined()

      const lines = embeds[0].description.split('\n')
      expect(lines[0]).toBe(
        '**Production Endurance Challenge** • 2h • BMW M2, Mazda MX-5, Renault Clio, Toyota GR86'
      )
      expect(lines[1]).toContain(
        '• [Wk 5: Autodromo Internazionale del Mugello (Short)](https://planner.example.com/events?eventId=ev-pec-5)'
      )
      expect(lines[1]).toMatch(/— <t:\d+:D>$/)
      expect(embeds[0].description).not.toMatch(/<t:\d+:F>/)
      expect(embeds[0].description).not.toContain('74°F')
      expect(embeds[0].description).not.toContain('Race Times')
    })

    it('groups events by seriesId or normalized name chronologically without mutating input and supports duration ranges', () => {
      const unsorted = [
        // Later series starting Week 3 (seriesId 300)
        makeEvent({
          name: 'Global Endurance - 2026 Season 4 - Week 3',
          seriesId: 300,
          raceWeekNum: 3,
          track: 'Watkins Glen International',
          trackConfig: 'Boot',
          durationMins: 360,
          carClasses: ['GT3', 'GTP'],
          startTime: new Date('2026-10-03T12:00:00Z'),
          raceTimes: [new Date('2026-10-03T12:00:00Z')],
          eventUrl: 'https://planner.example.com/events?eventId=ges-3',
        }),
        // Earlier series (seriesId 575) with mixed durations (2h & 4h) and renamed week title
        makeEvent({
          name: 'PEC Renamed Special Edition - Week 2',
          seriesId: 575,
          raceWeekNum: 2,
          track: 'Road Atlanta',
          trackConfig: 'Full Course',
          durationMins: 240,
          carClasses: ['GR86', 'BMW M2'],
          startTime: new Date('2026-09-25T12:00:00Z'),
          raceTimes: [],
          eventUrl: 'https://planner.example.com/events?eventId=pec-2',
        }),
        makeEvent({
          name: 'Production Endurance Challenge - 2026 Season 4 - Week 1',
          seriesId: 575,
          raceWeekNum: 1,
          track: 'Sebring International Raceway',
          trackConfig: 'International',
          durationMins: 120,
          carClasses: ['BMW M2', 'Mazda MX-5'],
          startTime: new Date('2026-09-18T12:00:00Z'),
          raceTimes: [new Date('2026-09-19T12:00:00Z'), new Date('2026-09-18T12:00:00Z')],
          eventUrl: 'https://planner.example.com/events?eventId=pec-1',
        }),
        // Fallback name-based grouping when seriesId is null
        makeEvent({
          name: 'Club Prototype Cup - 2026 Season 4 - Week 2',
          seriesId: null,
          raceWeekNum: null,
          track: 'Spa',
          trackConfig: 'GP',
          durationMins: 180,
          carClasses: ['LMP2'],
          startTime: new Date('2026-09-26T12:00:00Z'),
          raceTimes: [new Date('2026-09-26T12:00:00Z')],
          eventUrl: 'https://planner.example.com/events?eventId=cpc-2',
        }),
      ]
      const originalOrder = unsorted.map((e) => e.name)

      const embeds = buildNewEventEmbeds(unsorted, 'Race Team Planner')

      expect(unsorted.map((e) => e.name)).toEqual(originalOrder)
      expect(embeds).toHaveLength(1)
      expect(embeds[0].title).toBe('🆕 4 New Events Discovered')

      const lines = embeds[0].description.split('\n')
      // PEC series header reflects first event name, duration range, deduplicated sorted classes, and 2-week count
      expect(lines[0]).toBe(
        '**Production Endurance Challenge** • 2h–4h • BMW M2, GR86, Mazda MX-5 (2 weeks)'
      )
      expect(lines[1]).toContain('Wk 1: Sebring International Raceway (International)')
      expect(lines[1]).toContain('• 2h')
      expect(lines[2]).toContain('Wk 2: Road Atlanta (Full Course)')
      expect(lines[2]).toContain('• 4h')
      expect(lines[3]).toBe('')
      expect(lines[4]).toBe('**Club Prototype Cup** • 3h • LMP2')
      expect(lines[5]).toContain('Wk 2: Spa (GP)')
      expect(lines[6]).toBe('')
      expect(lines[7]).toBe('**Global Endurance** • 6h • GT3, GTP')
      expect(lines[8]).toContain('Wk 3: Watkins Glen International (Boot)')
    })

    it('derives the week and chronological group order from the earliest race time rather than a later startTime', () => {
      // Earliest raceTimes entry falls in 2026 S4 Week 1 (Sep 21), while startTime falls in Week 2 (Sep 22)
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'Boundary Series - 2026 Season 4',
            raceWeekNum: null,
            startTime: new Date('2026-09-22T02:00:00Z'),
            raceTimes: [new Date('2026-09-22T02:00:00Z'), new Date('2026-09-21T22:00:00Z')],
          }),
        ],
        'Race Team Planner'
      )

      const expectedUnix = Math.floor(Date.parse('2026-09-21T22:00:00Z') / 1000)
      expect(embeds[0].description).toContain('Wk 1: Daytona International Speedway (Road Course)')
      expect(embeds[0].description).toContain(`<t:${expectedUnix}:D>`)
    })

    it('paginates single huge series across chunks with (cont.) headers and never leaves orphaned headers', () => {
      const largeSeriesRollout = Array.from({ length: 42 }, (_, i) =>
        makeEvent({
          name: `Long Season Rollout Endurance Series - 2027 Season 1 - Week ${i + 1}`,
          seriesId: 777,
          raceWeekNum: i + 1,
          track: `Circuit de Spa-Francorchamps Grand Prix Endurance Layout Edition ${String(i + 1).padStart(2, '0')}`,
          startTime: new Date(Date.UTC(2027, 0, 1 + i * 7, 12, 0)),
          raceTimes: [new Date(Date.UTC(2027, 0, 1 + i * 7, 12, 0))],
          eventUrl: `https://planner.example.com/events?eventId=season-ev-${i + 1}`,
        })
      )
      const chunkedEmbeds = buildNewEventEmbeds(largeSeriesRollout, 'Race Team Planner')

      expect(chunkedEmbeds.length).toBeGreaterThan(1)
      expect(chunkedEmbeds[0].title).toBe('🆕 42 New Events Discovered')
      expect(chunkedEmbeds[1].title).toBe('🆕 42 New Events Discovered (cont.)')

      expect(
        chunkedEmbeds[0].description.startsWith('**Long Season Rollout Endurance Series**')
      ).toBe(true)
      expect(
        chunkedEmbeds[1].description.startsWith(
          '**Long Season Rollout Endurance Series (cont.)**\n• '
        )
      ).toBe(true)

      for (const embed of chunkedEmbeds) {
        expect(embed.description.length).toBeLessThanOrEqual(3800)
        expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(6000)
        const nonEmptyLines = embed.description.split('\n').filter((line) => line.length > 0)
        expect(nonEmptyLines[0]).toMatch(/^\*\*/)
        expect(nonEmptyLines[1]).toMatch(/^• /)
        expect(nonEmptyLines[nonEmptyLines.length - 1]).toMatch(/^• /)
      }
    })

    it('moves a new series header to the next chunk instead of leaving it orphaned at the end of a chunk', () => {
      const firstSeriesEvents = Array.from({ length: 19 }, (_, i) =>
        makeEvent({
          name: `Series One Endurance - 2026 Season 4 - Week ${i + 1}`,
          seriesId: 101,
          raceWeekNum: i + 1,
          track: `Circuit de Spa-Francorchamps ${'A'.repeat(72)}`,
          trackConfig: 'Grand Prix',
          startTime: new Date(Date.UTC(2026, 8, 18 + i, 12, 0)),
          raceTimes: [new Date(Date.UTC(2026, 8, 18 + i, 12, 0))],
          eventUrl: `https://planner.example.com/events?eventId=s1-${String(i + 1).padStart(2, '0')}`,
        })
      )
      const secondSeriesEvent = makeEvent({
        name: `Second Series Endurance - 2026 Season 4 - Week 1`,
        seriesId: 202,
        raceWeekNum: 1,
        track: `Sebring International Raceway ${'B'.repeat(80)}`,
        trackConfig: 'International',
        startTime: new Date('2026-11-01T12:00:00Z'),
        raceTimes: [new Date('2026-11-01T12:00:00Z')],
        eventUrl: 'https://planner.example.com/events?eventId=s2-01',
      })

      const embeds = buildNewEventEmbeds(
        [...firstSeriesEvents, secondSeriesEvent],
        'Race Team Planner'
      )

      expect(embeds).toHaveLength(2)
      // Verify chunk 1 actually had space for the bare second header alone, proving naive chunking would orphan it
      const bareSecondHeaderWithSep = '\n\n**Second Series Endurance** • 24h • GT3, LMP2'
      expect(embeds[0].description.length + bareSecondHeaderWithSep.length).toBeLessThanOrEqual(
        3800
      )

      expect(embeds[0].description).not.toContain('**Second Series Endurance**')
      const chunk1Lines = embeds[0].description.split('\n')
      expect(chunk1Lines).toHaveLength(20)
      expect(chunk1Lines[chunk1Lines.length - 1]).toMatch(/^• /)

      const chunk2Lines = embeds[1].description.split('\n')
      expect(chunk2Lines[0]).toBe('**Second Series Endurance** • 24h • GT3, LMP2')
      expect(chunk2Lines[1]).toContain('Wk 1: Sebring International Raceway')
    })

    it('orders pre-anchor, cross-year season rollovers, and invalid-date events cleanly with zero NaN tokens', () => {
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'Broken Date Event',
            startTime: new Date('invalid'),
            raceTimes: [new Date('invalid')],
            eventUrl: 'https://planner.example.com/events?eventId=broken',
          }),
          makeEvent({
            name: 'Winter Endurance - 2027 Season 1 - Week 1',
            seriesId: 500,
            raceWeekNum: 1,
            startTime: new Date('2026-12-18T12:00:00Z'),
            raceTimes: [new Date('2026-12-18T12:00:00Z')],
            eventUrl: 'https://planner.example.com/events?eventId=w-s1w1',
          }),
          makeEvent({
            name: 'Pre-Anchor Classic',
            startTime: new Date('2024-06-15T12:00:00Z'),
            raceTimes: [new Date('2024-06-15T12:00:00Z')],
            eventUrl: 'https://planner.example.com/events?eventId=pre-anchor',
          }),
          makeEvent({
            name: 'Winter Endurance - 2026 Season 4 - Week 13',
            seriesId: 500,
            raceWeekNum: 13,
            startTime: new Date('2026-12-11T12:00:00Z'),
            raceTimes: [new Date('2026-12-11T12:00:00Z')],
            eventUrl: 'https://planner.example.com/events?eventId=w-s4w13',
          }),
        ],
        'Race Team Planner'
      )

      expect(embeds).toHaveLength(1)
      const desc = embeds[0].description
      expect(desc).not.toContain('NaN')

      const preIdx = desc.indexOf('**Pre-Anchor Classic**')
      const winterIdx = desc.indexOf('**Winter Endurance**')
      const s4w13Idx = desc.indexOf('eventId=w-s4w13')
      const s1w1Idx = desc.indexOf('eventId=w-s1w1')
      const brokenIdx = desc.indexOf('**Broken Date Event**')

      expect(preIdx).toBe(0)
      expect(winterIdx).toBeGreaterThan(preIdx)
      expect(s4w13Idx).toBeGreaterThan(winterIdx)
      expect(s1w1Idx).toBeGreaterThan(s4w13Idx)
      expect(brokenIdx).toBeGreaterThan(s1w1Idx)
      expect(desc).toContain('— Unscheduled')
    })

    it('clamps oversized series names, tracks, 120 car classes, and unsafe URLs under Discord limits', () => {
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'N'.repeat(400),
            track: 'T'.repeat(500),
            carClasses: Array.from({ length: 120 }, (_, i) => `Car Class ${i} ${'X'.repeat(50)}`),
            eventUrl: 'javascript:alert(1)',
          }),
        ],
        'Race Team Planner'
      )

      expect(embeds).toHaveLength(1)
      expect(embeds[0].title.length).toBeLessThanOrEqual(256)
      expect(embeds[0].description.length).toBeLessThanOrEqual(3800)
      expect(getDiscordEmbedCharCount(embeds[0])).toBeLessThanOrEqual(6000)
      expect(embeds[0].description).toContain('...and ')
      expect(embeds[0].description).not.toContain('javascript:')
    })

    it('preserves Unscheduled suffix and drops oversized links instead of mid-chopping URLs under tight char budgets', () => {
      const longTitle = 'T'.repeat(2048)
      const longUrl = `https://members.iracing.com/events/${'a'.repeat(3850)}`
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: `Endurance Series ${'Z'.repeat(200)}`,
            track: 'Spa-Francorchamps',
            raceWeekNum: 4,
            startTime: new Date('invalid'),
            raceTimes: [],
            eventUrl: longUrl,
          }),
        ],
        longTitle
      )

      expect(embeds).toHaveLength(1)
      expect(embeds[0].description.length).toBeLessThanOrEqual(3800)
      expect(getDiscordEmbedCharCount(embeds[0])).toBeLessThanOrEqual(6000)
      expect(embeds[0].description).toContain('Unscheduled')
      expect(embeds[0].description).not.toContain('https://members.iracing.com/events/')
      expect(embeds[0].description).not.toMatch(/\]\(https?:\/\/[^)]*$/)
    })

    it('sanitizes markdown metacharacters, handles blank fallbacks, deduplicates classes case-insensitively, and compares unclamped series names', () => {
      const longPrefix = `Series ${'A'.repeat(130)}`
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'IMSA [Special]\r\nEndurance',
            track: '   ',
            trackConfig: '\t',
            carClasses: ['gt3', 'GT3', 'LMP2 [Pro]\nEvo'],
            raceWeekNum: 1,
            eventUrl: 'https://example.com/events/1(test)',
          }),
          makeEvent({
            name: '   ',
            track: 'Watkins [Glen]',
            trackConfig: 'Boot\r\nLayout',
            carClasses: [],
            raceWeekNum: 2,
          }),
          makeEvent({
            seriesId: 999,
            name: longPrefix,
            track: 'Monza',
            carClasses: ['GTP'],
            startTime: new Date('invalid'),
            raceTimes: [],
            raceWeekNum: null,
          }),
          makeEvent({
            seriesId: 999,
            name: 'Special Finale Shootout',
            track: 'Imola',
            carClasses: ['GTP'],
            startTime: new Date('invalid'),
            raceTimes: [],
            raceWeekNum: null,
          }),
        ],
        'Race Team Planner'
      )

      expect(embeds).toHaveLength(1)
      const desc = embeds[0].description
      const imsaHeader = desc.split('\n')[0]
      expect(imsaHeader).toBe('**IMSA [Special] Endurance** • 24h • gt3, LMP2 [Pro] Evo')
      expect(imsaHeader.match(/gt3/gi)).toHaveLength(1)
      expect(desc).toContain('[Wk 1: TBA](https://example.com/events/1%28test%29)')
      expect(desc).toContain('**Untitled Series** • 24h\n')
      expect(desc).toContain('Watkins \\[Glen\\] (Boot Layout)')
      expect(desc).toContain('[Monza (Road Course)]')
      expect(desc).toContain('[Special Finale Shootout: Imola (Road Course)]')
      expect(desc).toContain('Unscheduled')
    })

    it('handles invalid durations, non-positive week numbers, mixed raceTimes, and cross-year week numbers without mutating invalid counts', () => {
      const embeds = buildNewEventEmbeds(
        [
          makeEvent({
            name: 'Mixed Schedule Cup',
            track: 'Sebring',
            durationMins: 0,
            raceWeekNum: 0,
            raceTimes: [new Date('invalid'), new Date('2026-06-14T13:00:00Z')],
          }),
          makeEvent({
            name: 'Mixed Schedule Cup',
            track: 'Daytona',
            durationMins: -60,
            raceWeekNum: -1,
            startTime: new Date('invalid'),
            raceTimes: [new Date('invalid')],
          }),
          makeEvent({
            name: 'Fraction Cup',
            track: 'Interlagos',
            durationMins: 90.4,
            raceWeekNum: 2,
          }),
          makeEvent({
            name: 'Invalid Duration Cup',
            track: 'Suzuka',
            durationMins: Number.NaN,
            raceWeekNum: 3,
          }),
          makeEvent({
            name: 'Cross Year Trophy',
            track: 'Road Atlanta',
            raceWeekNum: null,
            raceTimes: [new Date('2026-12-09T14:00:00Z')],
          }),
          makeEvent({
            name: 'Cross Year Trophy',
            track: 'Brands Hatch',
            raceWeekNum: null,
            raceTimes: [new Date('2026-12-16T14:00:00Z')],
          }),
        ],
        'Race Team Planner'
      )

      const desc = embeds.map((e) => e.description).join('\n')
      expect(desc).toContain('Mixed Schedule Cup')
      expect(desc).toContain('(2 events)')
      expect(desc).toContain('1h 30m')
      expect(desc).not.toContain('NaN')
      expect(desc).not.toContain('Wk 0:')
      expect(desc).not.toContain('Wk -1:')
      expect(desc).toContain('— Unscheduled')
      expect(desc).toContain('Wk 13: Road Atlanta')
      expect(desc).toContain('Wk 1: Brands Hatch')
    })
  })

  describe('getDiscordEmbedCharCount', () => {
    it('sums title, description, footer text, author name, and field names/values', () => {
      expect(
        getDiscordEmbedCharCount({
          title: 'Hello', // 5
          description: 'World!', // 6
          footer: { text: 'Footer' }, // 6
          author: { name: 'Author' }, // 6
          fields: [
            { name: 'F1', value: 'Val1' }, // 2 + 4
            { name: 'F2', value: 'Value2' }, // 2 + 6
          ],
        })
      ).toBe(5 + 6 + 6 + 6 + 6 + 8)
    })
  })

  describe('isSafeHttpUrl', () => {
    it('accepts https and http URLs and rejects unsafe or invalid URLs', () => {
      expect(isSafeHttpUrl('https://planner.example.com/events?eventId=1')).toBe(true)
      expect(isSafeHttpUrl('http://localhost:3000/trophy-room')).toBe(true)
      expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
      expect(isSafeHttpUrl('data:text/html,<h1>x</h1>')).toBe(false)
      expect(isSafeHttpUrl('discord://-/channels/1/2')).toBe(false)
      expect(isSafeHttpUrl('not-a-url')).toBe(false)
      expect(isSafeHttpUrl('https://example.com/\npath')).toBe(false)
      expect(isSafeHttpUrl('https://example.com/has space')).toBe(false)
      expect(isSafeHttpUrl('')).toBe(false)
      expect(isSafeHttpUrl(null)).toBe(false)
    })
  })

  describe('buildRaceResultEmbed & buildRaceResultButtons', () => {
    const makeResultData = (
      overrides: Partial<RaceResultNotificationData> = {}
    ): RaceResultNotificationData => ({
      eventName: 'Watkins Glen 6 Hours',
      trackName: 'Watkins Glen International',
      trackConfig: 'Boot',
      carClassName: 'GT3',
      teamName: 'APEX Blue',
      subsessionId: 80123456,
      startTime: new Date('2026-06-20T12:00:00Z'),
      raceDurationMins: 360,
      finishPosition: 2,
      finishPositionInClass: 1,
      carsInClass: 18,
      carsOverall: 45,
      strengthOfField: 2450,
      lapsComplete: 210,
      incidents: 8,
      isFinished: true,
      isDisqualified: false,
      reasonOut: 'Running',
      drivers: [
        { custId: 1001, displayName: 'Alice iRacing', plannerName: 'Alice Planner' },
        { custId: 1002, displayName: 'Bob Unlinked', plannerName: null },
      ],
      eventUrl: 'https://planner.example.com/events?eventId=ev-1',
      trophyRoomUrl: 'https://planner.example.com/trophy-room',
      ...overrides,
    })

    it('celebrates both Podium Trophy and Dentistry Award with View Trophy Room button', () => {
      const data = makeResultData({ incidents: 2 }) // 0.33x/hr -> Gold Dentistry + Gold Podium
      const embed = buildRaceResultEmbed(data, 'Race Team Planner')
      const buttons = buildRaceResultButtons(data)

      expect(embed.title).toBe('🥇 APEX Blue — Watkins Glen 6 Hours')
      expect(embed.color).toBe(0xf59e0b)
      expect(embed.url).toBe('https://planner.example.com/events?eventId=ev-1')
      expect(embed.description).toContain('Watkins Glen International (Boot)')
      expect(embed.description).toContain('Podium Trophy:')
      expect(embed.description).toContain('1st of 18 in GT3')
      expect(embed.description).toContain('Dentistry Award:')
      expect(embed.description).toContain('Gold Dentistry · 0.33x/hr (2x in 6h)')

      const driversField = embed.fields.find((f) => f.name.includes('Drivers'))
      expect(driversField?.value).toContain('Alice Planner')
      expect(driversField?.value).not.toContain('Alice iRacing')
      expect(driversField?.value).toContain('Bob Unlinked')

      expect(buttons).toHaveLength(1)
      const labels = (buttons![0].components as Array<{ label: string }>).map((b) => b.label)
      expect(labels).toEqual(['iRacing Result', 'View Event', 'View Trophy Room'])
    })

    it('celebrates Podium-only finish with medal emoji, tier color, and View Trophy Room button', () => {
      const data = makeResultData({
        finishPositionInClass: 2,
        incidents: 42,
      })
      const embed = buildRaceResultEmbed(data, 'Race Team Planner')
      const buttons = buildRaceResultButtons(data)

      expect(embed.title).toContain('🥈')
      expect(embed.color).toBe(0x94a3b8)
      expect(embed.description).toContain('Podium Trophy:')
      expect(embed.description).toContain('2nd of 18 in GT3')
      expect(embed.description).not.toContain('Dentistry')
      const labels = (buttons![0].components as Array<{ label: string }>).map((b) => b.label)
      expect(labels).toEqual(['iRacing Result', 'View Event', 'View Trophy Room'])
    })

    it('celebrates Dentistry-only finish with tooth emoji title, emerald color, and View Trophy Room button', () => {
      const data = makeResultData({
        finishPosition: 12,
        finishPositionInClass: 6,
        incidents: 2, // 0.33x/hr -> Gold Dentistry (no Podium)
      })
      const embed = buildRaceResultEmbed(data, 'Race Team Planner')
      const buttons = buildRaceResultButtons(data)

      expect(embed.title).toBe('🦷✨ APEX Blue — Watkins Glen 6 Hours')
      expect(embed.color).toBe(0x10b981)
      expect(embed.description).not.toContain('Podium Trophy:')
      expect(embed.description).toContain(
        '🦷✨ **Dentistry Award:** Gold Dentistry · 0.33x/hr (2x in 6h)'
      )
      const labels = (buttons![0].components as Array<{ label: string }>).map((b) => b.label)
      expect(labels).toEqual(['iRacing Result', 'View Event', 'View Trophy Room'])
    })

    it('renders regular non-award finish cleanly without View Trophy Room button', () => {
      const data = makeResultData({
        finishPosition: 14,
        finishPositionInClass: 7,
        incidents: 40,
      })
      const embed = buildRaceResultEmbed(data, 'Race Team Planner')
      const buttons = buildRaceResultButtons(data)

      expect(embed.title).toBe('🏁 APEX Blue — Watkins Glen 6 Hours')
      expect(embed.color).toBe(0x3b82f6)
      expect(embed.description).not.toContain('Podium Trophy:')
      expect(embed.description).not.toContain('Dentistry')
      const labels = (buttons![0].components as Array<{ label: string }>).map((b) => b.label)
      expect(labels).toEqual(['iRacing Result', 'View Event'])
    })

    it('handles DNF and DQ finishes without awarding trophies or dentistry badges', () => {
      const dnf = makeResultData({
        finishPositionInClass: 1,
        incidents: 0,
        isFinished: false,
        reasonOut: 'Disconnected',
      })
      const dnfEmbed = buildRaceResultEmbed(dnf, 'Race Team Planner')
      const dnfButtons = buildRaceResultButtons(dnf)
      expect(dnfEmbed.color).toBe(0x64748b)
      expect(dnfEmbed.description).toContain('DNF (Disconnected)')
      expect(dnfEmbed.description).not.toContain('Podium Trophy:')
      expect(dnfEmbed.description).not.toContain('Dentistry Award:')
      expect((dnfButtons![0].components as Array<{ label: string }>).map((b) => b.label)).toEqual([
        'iRacing Result',
        'View Event',
      ])

      const dq = makeResultData({
        finishPositionInClass: 1,
        incidents: 0,
        isFinished: true,
        isDisqualified: true,
        reasonOut: 'Incident limit',
      })
      const dqEmbed = buildRaceResultEmbed(dq, 'Race Team Planner')
      const dqButtons = buildRaceResultButtons(dq)
      expect(dqEmbed.color).toBe(0x64748b)
      expect(dqEmbed.description).toContain('Disqualified (Incident limit)')
      expect(dqEmbed.description).not.toContain('Podium Trophy:')
      expect(dqEmbed.description).not.toContain('Dentistry Award:')
      expect((dqButtons![0].components as Array<{ label: string }>).map((b) => b.label)).toEqual([
        'iRacing Result',
        'View Event',
      ])
    })

    it('enforces Discord character limits and filters unsafe URLs', () => {
      const adversarial = makeResultData({
        eventName: 'E'.repeat(400),
        teamName: 'T'.repeat(300),
        trackName: 'R'.repeat(600),
        drivers: Array.from({ length: 80 }, (_, idx) => ({
          custId: 2000 + idx,
          displayName: `Very Long Driver Name ${idx} ${'D'.repeat(40)}`,
        })),
        eventUrl: 'javascript:alert(1)',
        trophyRoomUrl: 'data:text/html,bad',
      })

      const embed = buildRaceResultEmbed(adversarial, 'Race Team Planner')
      const buttons = buildRaceResultButtons(adversarial)

      expect(embed.title.length).toBeLessThanOrEqual(256)
      expect(embed.description.length).toBeLessThanOrEqual(4096)
      for (const field of embed.fields) {
        expect(field.name.length).toBeLessThanOrEqual(256)
        expect(field.value.length).toBeLessThanOrEqual(1024)
      }
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(6000)

      // Unsafe eventUrl falls back to safe iRacing result URL
      expect(embed.url).toContain('https://members-ng.iracing.com/')
      // Only safe iRacing Result button survives
      const labels = (buttons![0].components as Array<{ label: string }>).map((b) => b.label)
      expect(labels).toEqual(['iRacing Result'])
    })
  })

  describe('isSafeDiscordId', () => {
    it('accepts numeric snowflakes and synthetic alphanumeric/underscore/hyphen IDs', () => {
      expect(isSafeDiscordId('123456789012345678')).toBe(true)
      expect(isSafeDiscordId('evt-thread_1')).toBe(true)
    })

    it('rejects path traversal, slashes, query strings, fragments, whitespace, and non-strings', () => {
      expect(isSafeDiscordId('')).toBe(false)
      expect(isSafeDiscordId('   ')).toBe(false)
      expect(isSafeDiscordId('../channels/999')).toBe(false)
      expect(isSafeDiscordId('thread/123')).toBe(false)
      expect(isSafeDiscordId('thread?foo=1')).toBe(false)
      expect(isSafeDiscordId('thread#frag')).toBe(false)
      expect(isSafeDiscordId('thread 123')).toBe(false)
      expect(isSafeDiscordId('a'.repeat(129))).toBe(false)
      expect(isSafeDiscordId(null)).toBe(false)
      expect(isSafeDiscordId(12345)).toBe(false)
    })
  })

  describe('formatSafeDiscordErrorMessage', () => {
    it('maps explicit HTTP status codes to concise safe messages', () => {
      expect(formatSafeDiscordErrorMessage(undefined, 401)).toBe('Discord authentication failed')
      expect(formatSafeDiscordErrorMessage(undefined, 403)).toBe('Missing Discord permissions')
      expect(formatSafeDiscordErrorMessage(undefined, 404)).toBe(
        'Thread or starter message not found in Discord'
      )
      expect(formatSafeDiscordErrorMessage(undefined, 429)).toBe('Discord rate limit exceeded')
      expect(formatSafeDiscordErrorMessage(undefined, 500)).toBe(
        'Discord service temporarily unavailable'
      )
      expect(formatSafeDiscordErrorMessage(undefined, 503)).toBe(
        'Discord service temporarily unavailable'
      )
      expect(formatSafeDiscordErrorMessage(undefined, 400)).toBe('Discord API error (400)')
    })

    it('is idempotent on formatted Discord API error messages and allowlisted messages', () => {
      expect(formatSafeDiscordErrorMessage(new Error('Discord API error (400)'))).toBe(
        'Discord API error (400)'
      )
      expect(formatSafeDiscordErrorMessage(new Error('Invalid Discord thread ID'))).toBe(
        'Invalid Discord thread ID'
      )
      expect(
        formatSafeDiscordErrorMessage(
          new Error('A Discord thread refresh is already in progress for this event.')
        )
      ).toBe('A Discord thread refresh is already in progress for this event.')
      expect(
        formatSafeDiscordErrorMessage(new Error('Thread not found or deleted in Discord'))
      ).toBe('Thread not found or deleted in Discord')
    })

    it('maps TimeoutError and AbortError to timeout message', () => {
      const timeoutErr = new Error('signal timed out')
      timeoutErr.name = 'TimeoutError'
      expect(formatSafeDiscordErrorMessage(timeoutErr)).toBe('Discord request timed out')

      const abortErr = new Error('aborted')
      abortErr.name = 'AbortError'
      expect(formatSafeDiscordErrorMessage(abortErr)).toBe('Discord request timed out')
    })

    it('redacts raw bodies/secrets from error messages and handles non-Error values safely', () => {
      const leaked = new Error(
        'Failed to edit message 123: 403 Forbidden - {"token":"super-secret","code":50013}'
      )
      const sanitized = formatSafeDiscordErrorMessage(leaked)
      expect(sanitized).toBe('Missing Discord permissions')
      expect(sanitized).not.toContain('super-secret')

      expect(
        formatSafeDiscordErrorMessage(new Error('Unexpected secret=abc123 internal failure'))
      ).toBe('Failed to update Discord thread')
      expect(formatSafeDiscordErrorMessage('raw string secret')).toBe(
        'Failed to update Discord thread'
      )
      expect(formatSafeDiscordErrorMessage(null)).toBe('Failed to update Discord thread')
    })
  })

  describe('strategy link team thread notifications', () => {
    it('resolves added, updated, cleared, and unchanged transitions cleanly', () => {
      expect(resolveStrategyLinkChangeAction(null, 'https://iraceplan.com/plannings/10')).toBe(
        'added'
      )
      expect(
        resolveStrategyLinkChangeAction(
          'https://iraceplan.com/plannings/10',
          'https://iraceplan.com/plannings/11'
        )
      ).toBe('updated')
      expect(resolveStrategyLinkChangeAction('https://iraceplan.com/plannings/10', null)).toBe(
        'cleared'
      )
      expect(
        resolveStrategyLinkChangeAction(
          'https://iraceplan.com/plannings/10',
          '  https://iraceplan.com/plannings/10  '
        )
      ).toBeNull()
      expect(resolveStrategyLinkChangeAction(null, '')).toBeNull()
    })

    it('builds silent payloads without @everyone/@here pings and rejects unsafe URLs', () => {
      const synced = buildStrategyLinkThreadNotification({
        action: 'added',
        url: 'https://iraceplan.com/plannings/9412',
        source: 'auto_sync',
        teamName: 'SRG Blue @everyone',
      })
      expect(synced).not.toBeNull()
      expect(synced?.flags).toBe(4096)
      expect(synced?.allowed_mentions).toEqual({ parse: [] })
      expect(synced?.content).toContain('[Open in iRacePlan](https://iraceplan.com/plannings/9412)')
      expect(synced?.content).not.toContain('@everyone')
      expect(synced?.content).not.toContain('@here')

      const cleared = buildStrategyLinkThreadNotification({
        action: 'cleared',
        url: null,
        source: 'admin',
        teamName: 'SRG Blue',
        actorName: 'Alice @here',
      })
      expect(cleared?.flags).toBe(4096)
      expect(cleared?.allowed_mentions).toEqual({ parse: [] })
      expect(cleared?.content).toContain('Cleared')
      expect(cleared?.content).not.toContain('@here')

      expect(
        buildStrategyLinkThreadNotification({
          action: 'added',
          url: 'https://evil.example.com/phish',
          source: 'admin',
        })
      ).toBeNull()
    })
  })

  describe('buildEventSpotlightEmbed & buildEventSpotlightButtons', () => {
    it('builds a rich spotlight embed with sanitized headline, pitch, sorted metadata, and neutralized mentions', () => {
      const embed = buildEventSpotlightEmbed(
        {
          headline: '🏁 Unofficial @everyone <@&999> Special',
          message: 'Join @here for night stints!\nPing <@!12345> to squad up.',
          eventName: 'Spa 24hr @everyone',
          eventUrl: 'https://planner.example.com/events?eventId=evt-spa',
          userGuideUrl: 'https://planner.example.com/guide',
          track: 'Circuit de Spa-Francorchamps',
          trackConfig: 'Grand Prix Pits',
          durationMins: 1440,
          raceTimes: [new Date('2026-08-22T18:00:00.000Z'), new Date('2026-08-22T12:00:00.000Z')],
          carClasses: ['LMP2', 'GT3', 'GTP', 'GT3'],
          tempValue: 68,
          precipChance: 20,
          sportingRuleset: 'IMSA',
          registeredCount: 8,
          announcedByName: 'Alice @here',
        },
        'Race Team Planner'
      )

      expect(embed.author.name).toBe('🏁 Unofficial @\u200beveryone <@\u200b&999> Special')
      expect(embed.title).toBe('🏁 Spa 24hr @\u200beveryone')
      expect(embed.url).toBe('https://planner.example.com/events?eventId=evt-spa')
      expect(embed.footer.text).toBe('Highlighted by Alice @\u200bhere • Race Team Planner')
      expect(embed.description).toContain('> Join @\u200bhere for night stints!')
      expect(embed.description).toContain('> Ping <@\u200b!12345> to squad up.')
      expect(embed.description).toContain(
        '🏟️ **Track:** Circuit de Spa-Francorchamps (Grand Prix Pits)'
      )
      expect(embed.description).toContain('⏱️ **Duration:** 24h')
      expect(embed.description).toContain('🌤️ **Weather:** 68°F, 20% Rain')
      expect(embed.description).toContain('⛽ **Pit Rules:**')
      expect(embed.description).toContain('👥 **Signed Up:** 8 drivers')
      expect(embed.description).toContain('📝 **How to Sign Up**')
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(6000)
      expect(embed.description.length).toBeLessThanOrEqual(4096)

      // Chronological race time order
      const firstTs = Math.floor(new Date('2026-08-22T12:00:00.000Z').getTime() / 1000)
      const secondTs = Math.floor(new Date('2026-08-22T18:00:00.000Z').getTime() / 1000)
      expect(embed.description.indexOf(`<t:${firstTs}:F>`)).toBeLessThan(
        embed.description.indexOf(`<t:${secondTs}:F>`)
      )

      // Deduplicated alphabetically sorted classes
      const gt3Idx = embed.description.indexOf('• GT3')
      const gtpIdx = embed.description.indexOf('• GTP')
      const lmp2Idx = embed.description.indexOf('• LMP2')
      expect(gt3Idx).toBeGreaterThan(-1)
      expect(gt3Idx).toBeLessThan(gtpIdx)
      expect(gtpIdx).toBeLessThan(lmp2Idx)
      expect(embed.description.match(/• GT3/g)).toHaveLength(1)
    })

    it('truncates timeslots past 10 cleanly, omits unknown ruleset/duration, and caps overall embed chars', () => {
      const manyTimeslots = Array.from({ length: 13 }, (_, idx) => {
        return new Date(Date.UTC(2026, 8, 1 + idx, 12, 0, 0))
      })

      const embed = buildEventSpotlightEmbed(
        {
          headline: '   ',
          message: '   ',
          eventName: 'N'.repeat(300),
          eventUrl: 'javascript:alert(1)',
          track: 'Daytona',
          durationMins: null,
          raceTimes: manyTimeslots,
          carClasses: ['Class '.repeat(120)],
          sportingRuleset: null,
          registeredCount: 0,
        },
        'Race Team Planner'
      )

      expect(embed.author.name).toBe('📣 Event Spotlight')
      expect(embed.title.length).toBeLessThanOrEqual(256)
      expect(embed.url).toBeUndefined()
      expect(embed.description).not.toContain('⏱️ **Duration:**')
      expect(embed.description).not.toContain('⛽ **Pit Rules:**')
      expect(embed.description).not.toContain('👥 **Signed Up:**')
      expect(embed.description).not.toMatch(/^>/m)
      expect(embed.description).toContain('...and 3 more timeslots')
      expect(getDiscordEmbedCharCount(embed)).toBeLessThanOrEqual(6000)
    })

    it('builds safe View Event and View Thread action buttons and rejects unsafe URLs or IDs', () => {
      expect(
        buildEventSpotlightButtons({
          eventUrl: 'https://planner.example.com/events?eventId=evt-1',
          guildId: '111222333444555666',
          threadId: '999888777666555444',
        })
      ).toEqual([
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: 'View Event',
              url: 'https://planner.example.com/events?eventId=evt-1',
            },
            {
              type: 2,
              style: 5,
              label: 'View Thread',
              url: 'https://discord.com/channels/111222333444555666/999888777666555444',
            },
          ],
        },
      ])

      // Unsafe thread ID omits View Thread while preserving valid View Event
      expect(
        buildEventSpotlightButtons({
          eventUrl: 'https://planner.example.com/events?eventId=evt-1',
          guildId: '111222333444555666',
          threadId: '../channels/bad',
        })
      ).toEqual([
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: 'View Event',
              url: 'https://planner.example.com/events?eventId=evt-1',
            },
          ],
        },
      ])

      // No safe URLs at all returns undefined
      expect(
        buildEventSpotlightButtons({
          eventUrl: 'javascript:alert(1)',
          guildId: null,
          threadId: null,
        })
      ).toBeUndefined()
    })
  })
})
