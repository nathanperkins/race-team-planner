import { describe, expect, it } from 'vitest'
import {
  iracingCarClassListSchema,
  iracingCarClassSchema,
  iracingChunkInfoSchema,
  iracingLinkWrapperSchema,
  iracingMemberGetResponseSchema,
  iracingOAuthErrorSchema,
  iracingOAuthTokenResponseSchema,
  iracingRawSeasonScheduleSchema,
  iracingRawSeasonSchema,
  iracingSearchSeriesEnvelopeSchema,
  iracingTeamInfoResponseSchema,
  iracingTeamMemberSchema,
  iracingTeamMembersResponseSchema,
} from './schemas'

describe('iRacing API Zod schemas', () => {
  describe('iracingOAuthTokenResponseSchema', () => {
    it('parses full, minimal, and nullish OAuth token response fields', () => {
      const full = {
        access_token: 'tok-abc-123',
        expires_in: 3600,
        token_type: 'Bearer',
        refresh_token: 'ref-xyz',
        refresh_token_expires_in: 2_592_000,
        scope: 'iracing.auth',
        extra_field: 'ignored',
      }
      expect(iracingOAuthTokenResponseSchema.safeParse(full)).toEqual({
        success: true,
        data: {
          access_token: 'tok-abc-123',
          expires_in: 3600,
          token_type: 'Bearer',
          refresh_token: 'ref-xyz',
          refresh_token_expires_in: 2_592_000,
          scope: 'iracing.auth',
        },
      })

      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok-min' })).toEqual({
        success: true,
        data: { access_token: 'tok-min' },
      })

      expect(
        iracingOAuthTokenResponseSchema.safeParse({
          access_token: 'tok-nulls',
          expires_in: null,
          token_type: null,
          refresh_token: null,
          refresh_token_expires_in: null,
          scope: null,
        })
      ).toEqual({
        success: true,
        data: {
          access_token: 'tok-nulls',
          expires_in: null,
          token_type: null,
          refresh_token: null,
          refresh_token_expires_in: null,
          scope: null,
        },
      })

      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok-zero', expires_in: 0 })
      ).toEqual({
        success: true,
        data: { access_token: 'tok-zero', expires_in: 0 },
      })
    })

    it('rejects missing, blank, or non-string access_token and out-of-range/invalid expires_in', () => {
      expect(iracingOAuthTokenResponseSchema.safeParse({}).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: '' }).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: '   ' }).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: 123 }).success).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: -1 }).success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: 2_592_001 })
          .success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({
          access_token: 'tok',
          refresh_token_expires_in: 2_592_001,
        }).success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: '3600' })
          .success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: Number.NaN })
          .success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({
          access_token: 'tok',
          expires_in: Number.POSITIVE_INFINITY,
        }).success
      ).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse(null).success).toBe(false)
    })
  })

  describe('iracingOAuthErrorSchema', () => {
    it('parses valid, partial, nullish, and empty OAuth error payloads', () => {
      expect(
        iracingOAuthErrorSchema.safeParse({
          error: 'unauthorized_client',
          error_description: 'rate limit exceeded; retry after 60 seconds',
          ignored: true,
        })
      ).toEqual({
        success: true,
        data: {
          error: 'unauthorized_client',
          error_description: 'rate limit exceeded; retry after 60 seconds',
        },
      })
      expect(iracingOAuthErrorSchema.safeParse({ error: null, error_description: null })).toEqual({
        success: true,
        data: { error: null, error_description: null },
      })
      expect(iracingOAuthErrorSchema.safeParse({})).toEqual({ success: true, data: {} })
    })

    it('rejects non-string error fields and non-objects', () => {
      expect(iracingOAuthErrorSchema.safeParse({ error: 401 }).success).toBe(false)
      expect(iracingOAuthErrorSchema.safeParse({ error_description: ['bad'] }).success).toBe(false)
      expect(iracingOAuthErrorSchema.safeParse('error').success).toBe(false)
    })
  })

  describe('iracingLinkWrapperSchema', () => {
    it('parses wrapper objects with a non-blank link string without mutating it', () => {
      const link = 'https://scorpio-assets.s3.amazonaws.com/data.json?sig=abc'
      expect(iracingLinkWrapperSchema.safeParse({ link, expires: '2026-01-01T00:00:00Z' })).toEqual(
        {
          success: true,
          data: { link },
        }
      )
    })

    it('rejects missing, empty, whitespace-only, or non-string link values', () => {
      expect(iracingLinkWrapperSchema.safeParse({}).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: '' }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: '   ' }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: null }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: 123 }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: {} }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse(null).success).toBe(false)
    })
  })

  describe('iracingChunkInfoSchema & iracingSearchSeriesEnvelopeSchema', () => {
    it('parses full, partial, nullish numeric fields transformed to undefined, and valid envelopes', () => {
      const fullChunk = {
        base_download_url: 'https://scorpio-assets.s3.us-east-1.amazonaws.com/cache/',
        chunk_file_names: ['chunk_0.json', 'chunk_1.json'],
        chunk_size: 500,
        num_chunks: 2,
        rows: 750,
      }
      expect(iracingChunkInfoSchema.safeParse(fullChunk)).toEqual({
        success: true,
        data: fullChunk,
      })
      expect(
        iracingChunkInfoSchema.safeParse({
          base_download_url: null,
          chunk_file_names: null,
          chunk_size: null,
          num_chunks: null,
          rows: null,
        })
      ).toEqual({
        success: true,
        data: {
          base_download_url: null,
          chunk_file_names: null,
          chunk_size: undefined,
          num_chunks: undefined,
          rows: undefined,
        },
      })

      expect(
        iracingSearchSeriesEnvelopeSchema.safeParse({ success: true, chunk_info: fullChunk })
      ).toEqual({
        success: true,
        data: { success: true, chunk_info: fullChunk },
      })
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ success: false })).toEqual({
        success: true,
        data: { success: false },
      })
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ success: true })).toEqual({
        success: true,
        data: { success: true },
      })
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ chunk_info: null })).toEqual({
        success: true,
        data: { chunk_info: null },
      })
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ chunk_info: fullChunk })).toEqual({
        success: true,
        data: { chunk_info: fullChunk },
      })
    })

    it('rejects empty envelopes, empty chunk_info objects, and malformed chunk_info values', () => {
      expect(iracingChunkInfoSchema.safeParse({ num_chunks: -1 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ num_chunks: 1.5 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ num_chunks: '2' }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ rows: -5 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ rows: 1.2 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ rows: '5' }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_size: -1 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_size: 10.5 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_size: '500' }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_file_names: 'chunk_0.json' }).success).toBe(
        false
      )
      expect(iracingChunkInfoSchema.safeParse({ chunk_file_names: [123] }).success).toBe(false)

      expect(iracingSearchSeriesEnvelopeSchema.safeParse({}).success).toBe(false)
      expect(
        iracingSearchSeriesEnvelopeSchema.safeParse({ success: true, chunk_info: {} }).success
      ).toBe(false)
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ chunk_info: {} }).success).toBe(false)
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ success: 'true' }).success).toBe(false)
      expect(
        iracingSearchSeriesEnvelopeSchema.safeParse({
          success: true,
          chunk_info: { num_chunks: -2 },
        }).success
      ).toBe(false)
      expect(iracingSearchSeriesEnvelopeSchema.safeParse(null).success).toBe(false)
      expect(iracingSearchSeriesEnvelopeSchema.safeParse([]).success).toBe(false)
    })
  })

  describe('iracingCarClassSchema & iracingCarClassListSchema', () => {
    it('parses valid car class entries and arrays', () => {
      expect(
        iracingCarClassSchema.safeParse({
          car_class_id: 2708,
          name: 'GT3 Class',
          short_name: 'GT3',
          cars_in_class: [],
        })
      ).toEqual({
        success: true,
        data: { car_class_id: 2708, name: 'GT3 Class', short_name: 'GT3' },
      })
      expect(
        iracingCarClassListSchema.safeParse([
          { car_class_id: 2708, name: 'GT3 Class', short_name: 'GT3' },
        ]).success
      ).toBe(true)
      expect(iracingCarClassListSchema.safeParse([]).success).toBe(true)
    })

    it('rejects non-arrays and incomplete entries', () => {
      expect(iracingCarClassListSchema.safeParse({}).success).toBe(false)
      expect(
        iracingCarClassSchema.safeParse({ car_class_id: 2708, name: 'GT3 Class' }).success
      ).toBe(false)
      expect(
        iracingCarClassSchema.safeParse({
          car_class_id: '2708',
          name: 'GT3 Class',
          short_name: 'GT3',
        }).success
      ).toBe(false)
    })
  })

  describe('iracingTeamInfoResponseSchema, iracingTeamMemberSchema & iracingTeamMembersResponseSchema', () => {
    it('accepts non-zero negative/positive team IDs and validates roster entries individually', () => {
      expect(
        iracingTeamInfoResponseSchema.safeParse({
          team_id: -330963,
          team_name: 'Apex Endurance',
          about: 'extra',
        })
      ).toEqual({
        success: true,
        data: { team_id: -330963, team_name: 'Apex Endurance' },
      })

      expect(
        iracingTeamInfoResponseSchema.safeParse({ team_id: 42, team_name: 'Positive ID' }).success
      ).toBe(true)

      expect(
        iracingTeamMemberSchema.safeParse({
          cust_id: 102,
          display_name: null,
          name: 'Bob',
          owner: null,
          admin: null,
        })
      ).toEqual({
        success: true,
        data: {
          cust_id: 102,
          display_name: null,
          name: 'Bob',
          owner: null,
          admin: null,
        },
      })

      expect(
        iracingTeamMembersResponseSchema.safeParse({
          team_name: 'Apex Endurance',
          owner_display_name: null,
          roster: [{ cust_id: 101 }, { bad: true }],
        }).success
      ).toBe(true)
      expect(iracingTeamMembersResponseSchema.safeParse({ roster: null })).toEqual({
        success: true,
        data: { roster: null },
      })
    })

    it('rejects team_id 0, non-integer team_id, and invalid cust_id values', () => {
      expect(
        iracingTeamInfoResponseSchema.safeParse({ team_id: 0, team_name: 'Zero' }).success
      ).toBe(false)
      expect(
        iracingTeamInfoResponseSchema.safeParse({ team_id: 1.5, team_name: 'Bad' }).success
      ).toBe(false)
      expect(iracingTeamInfoResponseSchema.safeParse({ team_id: -330963 }).success).toBe(false)
      expect(iracingTeamMembersResponseSchema.safeParse({ roster: 'not-array' }).success).toBe(
        false
      )
      expect(iracingTeamMemberSchema.safeParse({ cust_id: 0 }).success).toBe(false)
      expect(iracingTeamMemberSchema.safeParse({ cust_id: -10 }).success).toBe(false)
      expect(iracingTeamMemberSchema.safeParse({ cust_id: 1.5 }).success).toBe(false)
      expect(iracingTeamMemberSchema.safeParse({ cust_id: 'abc' }).success).toBe(false)
    })
  })

  describe('iracingMemberGetResponseSchema', () => {
    it('parses members with full licenses, nullish non-essential license fields, and empty/nullish licenses', () => {
      const fullLicense = {
        category_id: 5,
        category_name: 'Sports Car',
        license_level: 19,
        safety_rating: 3.55,
        cpi: 80.5,
        irating: 2500,
        tt_rating: 1350,
        mpr_num_races: 0,
        color: '0153db',
        group_name: 'Class A',
        group_id: 5,
        pro_promotable: false,
        seq: 2,
        mpr_num_tts: 0,
      }
      const sparseLicense = {
        category_id: 6,
        category_name: 'Formula Car',
        license_level: 13,
        safety_rating: 2.5,
        cpi: null,
        irating: null,
        color: '00c702',
        group_name: 'Class B',
        group_id: 4,
      }

      const parsed = iracingMemberGetResponseSchema.safeParse({
        members: [
          { cust_id: 123, display_name: 'Driver One', licenses: [fullLicense, sparseLicense] },
          { cust_id: 456, display_name: 'Driver Two', licenses: [] },
          { cust_id: 789, display_name: 'Driver Three', licenses: null },
        ],
      })
      expect(parsed).toEqual({
        success: true,
        data: {
          members: [
            {
              cust_id: 123,
              display_name: 'Driver One',
              licenses: [
                fullLicense,
                {
                  category_id: 6,
                  category_name: 'Formula Car',
                  license_level: 13,
                  safety_rating: 2.5,
                  cpi: 0,
                  irating: 0,
                  tt_rating: 0,
                  mpr_num_races: 0,
                  color: '00c702',
                  group_name: 'Class B',
                  group_id: 4,
                  pro_promotable: false,
                  seq: 0,
                  mpr_num_tts: 0,
                },
              ],
            },
            { cust_id: 456, display_name: 'Driver Two', licenses: [] },
            { cust_id: 789, display_name: 'Driver Three', licenses: null },
          ],
        },
      })
      expect(iracingMemberGetResponseSchema.safeParse({ members: null })).toEqual({
        success: true,
        data: { members: null },
      })
    })

    it('rejects non-positive/float cust_id, malformed members, and missing core license fields', () => {
      expect(
        iracingMemberGetResponseSchema.safeParse({
          members: [{ cust_id: 0, display_name: 'Zero' }],
        }).success
      ).toBe(false)
      expect(
        iracingMemberGetResponseSchema.safeParse({
          members: [{ cust_id: 12.5, display_name: 'Float' }],
        }).success
      ).toBe(false)
      expect(iracingMemberGetResponseSchema.safeParse({ members: [{}] }).success).toBe(false)
      expect(
        iracingMemberGetResponseSchema.safeParse({
          members: [{ cust_id: 123, display_name: 'Driver', licenses: [{ category_id: 5 }] }],
        }).success
      ).toBe(false)
      expect(iracingMemberGetResponseSchema.safeParse({ members: 'bad' }).success).toBe(false)
    })
  })

  describe('iracingRawSeasonSchema & iracingRawSeasonScheduleSchema', () => {
    it('parses valid seasons, preserves non-string car_ruleset for fail-closed handling, and validates weeks individually', () => {
      const parsedSeason = iracingRawSeasonSchema.safeParse({
        series_id: 444,
        season_id: 5100,
        season_name: 'Endurance Series',
        driver_changes: true,
        max_team_drivers: 4,
        car_class_ids: [2708, 4029],
        license_group: null,
        schedule_description: 'Test',
        car_ruleset: 12345,
        schedules: [{ bad: true }],
      })
      expect(parsedSeason.success).toBe(true)
      if (parsedSeason.success) {
        expect(parsedSeason.data.license_group).toBeUndefined()
        expect(parsedSeason.data.car_ruleset).toBe(12345)
        expect(parsedSeason.data.schedules).toEqual([{ bad: true }])
      }

      const parsedWeek = iracingRawSeasonScheduleSchema.safeParse({
        race_week_num: 0,
        start_date: '2026-01-01T00:00:00Z',
        week_end_time: null,
        race_time_limit: 120,
        practice_length: 'ignored',
        qualify_length: null,
        warmup_length: 5,
        track: { track_id: 192, track_name: 'Daytona', config_name: 'Road Course' },
        weather: {
          temp_value: null,
          temp_units: 0,
          rel_humidity: null,
          skies: 1,
          weather_summary: { precip_chance: null },
        },
        race_time_descriptors: [{ session_minutes: 135, session_times: ['2026-01-03T12:00:00Z'] }],
      })
      expect(parsedWeek.success).toBe(true)
      if (parsedWeek.success) {
        expect(parsedWeek.data.weather?.temp_value).toBeUndefined()
        expect(parsedWeek.data.weather?.rel_humidity).toBeUndefined()
        expect(parsedWeek.data.weather?.weather_summary?.precip_chance).toBeUndefined()
      }
    })

    it('rejects empty season objects, invalid car_class_ids, and schedule weeks missing start_date', () => {
      expect(iracingRawSeasonSchema.safeParse({}).success).toBe(false)
      expect(iracingRawSeasonSchema.safeParse({ driver_changes: true }).success).toBe(false)
      expect(
        iracingRawSeasonSchema.safeParse({ season_name: 'S', car_class_ids: ['2708'] }).success
      ).toBe(false)
      expect(iracingRawSeasonScheduleSchema.safeParse({ race_week_num: 0 }).success).toBe(false)
    })
  })
})
