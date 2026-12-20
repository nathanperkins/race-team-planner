import { describe, expect, it } from 'vitest'
import {
  iracingCarClassListSchema,
  iracingChunkInfoSchema,
  iracingLinkWrapperSchema,
  iracingMemberGetResponseSchema,
  iracingOAuthErrorSchema,
  iracingOAuthTokenResponseSchema,
  iracingRawSeasonSchema,
  iracingSearchSeriesEnvelopeSchema,
  iracingSeasonsArraySchema,
  iracingTeamInfoResponseSchema,
  iracingTeamMembersResponseSchema,
} from './schemas'

describe('iRacing API Zod schemas', () => {
  describe('iracingOAuthTokenResponseSchema', () => {
    it('parses full, minimal, and nullish expires_in token responses', () => {
      const full = {
        access_token: 'tok-abc-123',
        expires_in: 3600,
        token_type: 'Bearer',
        refresh_token: 'ref-xyz',
        refresh_token_expires_in: 86400,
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
          refresh_token_expires_in: 86400,
          scope: 'iracing.auth',
        },
      })

      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok-min' })).toEqual({
        success: true,
        data: { access_token: 'tok-min' },
      })

      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok-null', expires_in: null })
      ).toEqual({
        success: true,
        data: { access_token: 'tok-null', expires_in: null },
      })

      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok-zero', expires_in: 0 })
      ).toEqual({
        success: true,
        data: { access_token: 'tok-zero', expires_in: 0 },
      })
    })

    it('rejects missing, blank, or non-string access_token and invalid expires_in', () => {
      expect(iracingOAuthTokenResponseSchema.safeParse({}).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: '' }).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: '   ' }).success).toBe(false)
      expect(iracingOAuthTokenResponseSchema.safeParse({ access_token: 123 }).success).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: -1 }).success
      ).toBe(false)
      expect(
        iracingOAuthTokenResponseSchema.safeParse({ access_token: 'tok', expires_in: '3600' })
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
    it('parses valid, partial, and empty OAuth error payloads', () => {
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
      expect(iracingOAuthErrorSchema.safeParse({})).toEqual({ success: true, data: {} })
    })

    it('rejects non-string error fields and non-objects', () => {
      expect(iracingOAuthErrorSchema.safeParse({ error: 401 }).success).toBe(false)
      expect(iracingOAuthErrorSchema.safeParse({ error_description: ['bad'] }).success).toBe(false)
      expect(iracingOAuthErrorSchema.safeParse('error').success).toBe(false)
    })
  })

  describe('iracingLinkWrapperSchema', () => {
    it('parses wrapper objects with a non-empty link string', () => {
      expect(
        iracingLinkWrapperSchema.safeParse({
          link: 'https://scorpio-assets.s3.amazonaws.com/data.json?sig=abc',
          expires: '2026-01-01T00:00:00Z',
        })
      ).toEqual({
        success: true,
        data: { link: 'https://scorpio-assets.s3.amazonaws.com/data.json?sig=abc' },
      })
    })

    it('rejects missing, empty, or non-string link values', () => {
      expect(iracingLinkWrapperSchema.safeParse({}).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: '' }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: null }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse({ link: 123 }).success).toBe(false)
      expect(iracingLinkWrapperSchema.safeParse(null).success).toBe(false)
    })
  })

  describe('iracingChunkInfoSchema & iracingSearchSeriesEnvelopeSchema', () => {
    it('parses full, partial, nullish, and empty chunk_info and search envelopes', () => {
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
        iracingChunkInfoSchema.safeParse({ base_download_url: null, chunk_file_names: null })
      ).toEqual({
        success: true,
        data: { base_download_url: null, chunk_file_names: null },
      })
      expect(iracingChunkInfoSchema.safeParse({})).toEqual({ success: true, data: {} })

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
      expect(iracingSearchSeriesEnvelopeSchema.safeParse({ chunk_info: null })).toEqual({
        success: true,
        data: { chunk_info: null },
      })
    })

    it('rejects malformed chunk_info and search envelopes', () => {
      expect(iracingChunkInfoSchema.safeParse({ num_chunks: -1 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ num_chunks: 1.5 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ rows: -5 }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_size: '500' }).success).toBe(false)
      expect(iracingChunkInfoSchema.safeParse({ chunk_file_names: 'chunk_0.json' }).success).toBe(
        false
      )
      expect(iracingChunkInfoSchema.safeParse({ chunk_file_names: [123] }).success).toBe(false)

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

  describe('iracingCarClassListSchema', () => {
    it('parses valid car class arrays and empty arrays', () => {
      expect(
        iracingCarClassListSchema.safeParse([
          { car_class_id: 2708, name: 'GT3 Class', short_name: 'GT3', cars_in_class: [] },
        ])
      ).toEqual({
        success: true,
        data: [{ car_class_id: 2708, name: 'GT3 Class', short_name: 'GT3' }],
      })
      expect(iracingCarClassListSchema.safeParse([])).toEqual({ success: true, data: [] })
    })

    it('rejects non-arrays and incomplete entries', () => {
      expect(iracingCarClassListSchema.safeParse({}).success).toBe(false)
      expect(
        iracingCarClassListSchema.safeParse([{ car_class_id: 2708, name: 'GT3 Class' }]).success
      ).toBe(false)
      expect(
        iracingCarClassListSchema.safeParse([
          { car_class_id: '2708', name: 'GT3 Class', short_name: 'GT3' },
        ]).success
      ).toBe(false)
    })
  })

  describe('iracingTeamInfoResponseSchema & iracingTeamMembersResponseSchema', () => {
    it('accepts negative real iRacing team IDs and nullish roster member fields', () => {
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
        iracingTeamMembersResponseSchema.safeParse({
          team_name: 'Apex Endurance',
          owner_display_name: null,
          roster: [
            { cust_id: 101, display_name: 'Alice', owner: true, admin: false },
            { cust_id: 102, display_name: null, name: 'Bob', owner: null, admin: null },
            { cust_id: 103 },
          ],
        })
      ).toEqual({
        success: true,
        data: {
          team_name: 'Apex Endurance',
          owner_display_name: null,
          roster: [
            { cust_id: 101, display_name: 'Alice', owner: true, admin: false },
            { cust_id: 102, display_name: null, name: 'Bob', owner: null, admin: null },
            { cust_id: 103 },
          ],
        },
      })
      expect(iracingTeamMembersResponseSchema.safeParse({ roster: null })).toEqual({
        success: true,
        data: { roster: null },
      })
    })

    it('rejects malformed team payloads', () => {
      expect(
        iracingTeamInfoResponseSchema.safeParse({ team_id: 1.5, team_name: 'Bad' }).success
      ).toBe(false)
      expect(iracingTeamInfoResponseSchema.safeParse({ team_id: -330963 }).success).toBe(false)
      expect(iracingTeamMembersResponseSchema.safeParse({ roster: 'not-array' }).success).toBe(
        false
      )
      expect(
        iracingTeamMembersResponseSchema.safeParse({ roster: [{ cust_id: 'abc' }] }).success
      ).toBe(false)
    })
  })

  describe('iracingMemberGetResponseSchema', () => {
    it('parses members with full licenses, empty licenses, or nullish licenses', () => {
      const license = {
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
      expect(
        iracingMemberGetResponseSchema.safeParse({
          members: [
            { cust_id: 123, display_name: 'Driver One', licenses: [license] },
            { cust_id: 456, display_name: 'Driver Two', licenses: [] },
            { cust_id: 789, display_name: 'Driver Three', licenses: null },
          ],
        })
      ).toEqual({
        success: true,
        data: {
          members: [
            { cust_id: 123, display_name: 'Driver One', licenses: [license] },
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

    it('rejects malformed members and incomplete license entries', () => {
      expect(iracingMemberGetResponseSchema.safeParse({ members: [{}] }).success).toBe(false)
      expect(
        iracingMemberGetResponseSchema.safeParse({
          members: [{ cust_id: 123, display_name: 'Driver', licenses: [{ category_id: 5 }] }],
        }).success
      ).toBe(false)
      expect(iracingMemberGetResponseSchema.safeParse({ members: 'bad' }).success).toBe(false)
    })
  })

  describe('iracingRawSeasonSchema & iracingSeasonsArraySchema', () => {
    it('parses complete and nullish seasons and normalizes nullish optional numbers to undefined', () => {
      const season = {
        series_id: 444,
        season_id: 5100,
        season_name: 'Endurance Series',
        driver_changes: true,
        max_team_drivers: 4,
        car_class_ids: [2708, 4029],
        license_group: null,
        schedule_description: 'Test',
        car_ruleset: 'IMSA',
        schedules: [
          {
            race_week_num: 0,
            start_date: '2026-01-01T00:00:00Z',
            week_end_time: null,
            race_time_limit: 120,
            track: { track_id: 192, track_name: 'Daytona', config_name: 'Road Course' },
            weather: {
              temp_value: null,
              temp_units: 0,
              rel_humidity: null,
              skies: 1,
              weather_summary: { precip_chance: null },
            },
            race_time_descriptors: [
              { session_minutes: 135, session_times: ['2026-01-03T12:00:00Z'] },
            ],
          },
        ],
      }

      const parsed = iracingRawSeasonSchema.safeParse(season)
      expect(parsed.success).toBe(true)
      if (parsed.success) {
        expect(parsed.data.license_group).toBeUndefined()
        expect(parsed.data.schedules?.[0].weather?.temp_value).toBeUndefined()
        expect(parsed.data.schedules?.[0].weather?.rel_humidity).toBeUndefined()
        expect(parsed.data.schedules?.[0].weather?.weather_summary?.precip_chance).toBeUndefined()
      }

      expect(iracingSeasonsArraySchema.safeParse([{}, season]).success).toBe(true)
    })

    it('rejects schedule weeks missing start_date and malformed season shapes', () => {
      expect(
        iracingRawSeasonSchema.safeParse({
          schedules: [{ race_week_num: 0 }],
        }).success
      ).toBe(false)
      expect(iracingRawSeasonSchema.safeParse({ car_class_ids: ['2708'] }).success).toBe(false)
      expect(iracingSeasonsArraySchema.safeParse('not-array').success).toBe(false)
    })
  })
})
