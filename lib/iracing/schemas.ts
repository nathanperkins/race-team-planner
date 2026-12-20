import { z } from 'zod'

const MAX_OAUTH_TOKEN_EXPIRY_SECONDS = 2_592_000 // 30 days

const optionalNumberFromNullish = z
  .number()
  .nullish()
  .transform((value) => value ?? undefined)

const optionalNonNegIntFromNullish = z
  .number()
  .int()
  .nonnegative()
  .nullish()
  .transform((value) => value ?? undefined)

const defaultZeroFromNullish = z
  .number()
  .nullish()
  .transform((value) => value ?? 0)

const defaultFalseFromNullish = z
  .boolean()
  .nullish()
  .transform((value) => value ?? false)

export const iracingOAuthTokenResponseSchema = z.object({
  access_token: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'access_token must not be blank'),
  expires_in: z.number().nonnegative().max(MAX_OAUTH_TOKEN_EXPIRY_SECONDS).nullish(),
  token_type: z.string().nullish(),
  refresh_token: z.string().nullish(),
  refresh_token_expires_in: z.number().nonnegative().max(MAX_OAUTH_TOKEN_EXPIRY_SECONDS).nullish(),
  scope: z.string().nullish(),
})
export type IRacingOAuthTokenResponse = z.infer<typeof iracingOAuthTokenResponseSchema>

export const iracingOAuthErrorSchema = z.object({
  error: z.string().nullish(),
  error_description: z.string().nullish(),
})
export type IRacingOAuthError = z.infer<typeof iracingOAuthErrorSchema>

export const iracingLinkWrapperSchema = z.object({
  link: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'link must not be blank'),
})
export type IRacingLinkWrapper = z.infer<typeof iracingLinkWrapperSchema>

export const iracingChunkInfoSchema = z.object({
  base_download_url: z.string().nullish(),
  chunk_file_names: z.array(z.string()).nullish(),
  chunk_size: optionalNonNegIntFromNullish,
  num_chunks: optionalNonNegIntFromNullish,
  rows: optionalNonNegIntFromNullish,
})
export type IRacingChunkInfoParsed = z.infer<typeof iracingChunkInfoSchema>

export const iracingSearchSeriesEnvelopeSchema = z
  .object({
    success: z.boolean().optional(),
    chunk_info: iracingChunkInfoSchema.nullish(),
  })
  .refine((val) => val.success !== undefined || val.chunk_info !== undefined, {
    message: 'Search series envelope must include success or chunk_info',
  })
  .refine(
    (val) => {
      if (val.chunk_info === undefined || val.chunk_info === null) return true
      return (
        val.chunk_info.num_chunks !== undefined ||
        val.chunk_info.rows !== undefined ||
        val.chunk_info.chunk_file_names !== undefined
      )
    },
    {
      message: 'chunk_info must include num_chunks, rows, or chunk_file_names',
    }
  )
export type IRacingSearchSeriesEnvelope = z.infer<typeof iracingSearchSeriesEnvelopeSchema>

export const iracingCarClassSchema = z.object({
  car_class_id: z.number(),
  name: z.string(),
  short_name: z.string(),
})
export const iracingCarClassListSchema = z.array(iracingCarClassSchema)

export const iracingTeamInfoResponseSchema = z.object({
  // Real iRacing team IDs are negative integers (e.g. -330963), so allow any non-zero safe integer.
  team_id: z
    .number()
    .int()
    .refine((n) => n !== 0, 'team_id must be non-zero'),
  team_name: z.string(),
})
export type IRacingTeamInfoResponse = z.infer<typeof iracingTeamInfoResponseSchema>

export const iracingTeamMemberSchema = z.object({
  cust_id: z.number().int().positive(),
  display_name: z.string().nullish(),
  name: z.string().nullish(),
  owner: z.boolean().nullish(),
  admin: z.boolean().nullish(),
})
export const iracingTeamMembersResponseSchema = z.object({
  team_name: z.string().nullish(),
  owner_display_name: z.string().nullish(),
  roster: z.array(z.unknown()).nullish(),
})
export type IRacingTeamMembersResponse = z.infer<typeof iracingTeamMembersResponseSchema>

export const iracingMemberLicenseSchema = z.object({
  category_id: z.number().int(),
  category_name: z.string(),
  license_level: z.number(),
  safety_rating: z.number(),
  cpi: defaultZeroFromNullish,
  irating: defaultZeroFromNullish,
  tt_rating: defaultZeroFromNullish,
  mpr_num_races: defaultZeroFromNullish,
  color: z.string(),
  group_name: z.string(),
  group_id: z.number(),
  pro_promotable: defaultFalseFromNullish,
  seq: defaultZeroFromNullish,
  mpr_num_tts: defaultZeroFromNullish,
})
export const iracingMemberSchema = z.object({
  cust_id: z.number().int().positive(),
  display_name: z.string(),
  licenses: z.array(iracingMemberLicenseSchema).nullish(),
})
export const iracingMemberGetResponseSchema = z.object({
  members: z.array(iracingMemberSchema).nullish(),
})
export type IRacingMemberGetResponse = z.infer<typeof iracingMemberGetResponseSchema>

export const iracingRawRaceTimeDescriptorSchema = z.object({
  session_minutes: z.number().nullish(),
  session_times: z.array(z.string()).nullish(),
})

export const iracingRawSeasonScheduleSchema = z.object({
  race_week_num: z.number().nullish(),
  start_date: z.string(),
  week_end_time: z.string().nullish(),
  race_time_limit: z.number().nullish(),
  track: z
    .object({
      track_id: z.number().nullish(),
      track_name: z.string().nullish(),
      config_name: z.string().nullish(),
      track_config_name: z.string().nullish(),
    })
    .nullish(),
  weather: z
    .object({
      temp_value: optionalNumberFromNullish,
      temp_units: optionalNumberFromNullish,
      rel_humidity: optionalNumberFromNullish,
      skies: optionalNumberFromNullish,
      weather_summary: z
        .object({
          precip_chance: optionalNumberFromNullish,
        })
        .nullish(),
    })
    .nullish(),
  race_time_descriptors: z.array(iracingRawRaceTimeDescriptorSchema).nullish(),
})

export const iracingRawSeasonSchema = z
  .object({
    series_id: z.number().nullish(),
    season_id: z.number().nullish(),
    season_name: z.string().nullish(),
    driver_changes: z.boolean().nullish(),
    max_team_drivers: z.number().nullish(),
    car_class_ids: z.array(z.number()).nullish(),
    license_group: optionalNumberFromNullish,
    schedule_description: z.string().nullish(),
    car_ruleset: z.unknown().optional(),
    schedules: z.array(z.unknown()).nullish(),
  })
  .refine(
    (val) =>
      val.season_id !== undefined || val.season_name !== undefined || val.schedules !== undefined,
    {
      message: 'Season must include season_id, season_name, or schedules',
    }
  )
