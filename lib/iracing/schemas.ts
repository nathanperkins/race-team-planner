import { z } from 'zod'

export const iracingOAuthTokenResponseSchema = z.object({
  access_token: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'access_token must not be blank'),
  expires_in: z.number().finite().nonnegative().nullish(),
  token_type: z.string().optional(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().finite().nonnegative().nullish(),
  scope: z.string().optional(),
})
export type IRacingOAuthTokenResponse = z.infer<typeof iracingOAuthTokenResponseSchema>

export const iracingOAuthErrorSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
})
export type IRacingOAuthError = z.infer<typeof iracingOAuthErrorSchema>

export const iracingLinkWrapperSchema = z.object({
  link: z.string().min(1),
})
export type IRacingLinkWrapper = z.infer<typeof iracingLinkWrapperSchema>

export const iracingChunkInfoSchema = z.object({
  base_download_url: z.string().nullish(),
  chunk_file_names: z.array(z.string()).nullish(),
  chunk_size: z.number().int().nonnegative().optional(),
  num_chunks: z.number().int().nonnegative().optional(),
  rows: z.number().int().nonnegative().optional(),
})
export type IRacingChunkInfoParsed = z.infer<typeof iracingChunkInfoSchema>

export const iracingSearchSeriesEnvelopeSchema = z.object({
  success: z.boolean().optional(),
  chunk_info: iracingChunkInfoSchema.nullish(),
})
export type IRacingSearchSeriesEnvelope = z.infer<typeof iracingSearchSeriesEnvelopeSchema>

export const iracingCarClassItemSchema = z.object({
  car_class_id: z.number(),
  name: z.string(),
  short_name: z.string(),
})
export const iracingCarClassListSchema = z.array(iracingCarClassItemSchema)

export const iracingTeamInfoResponseSchema = z.object({
  // Real iRacing team IDs are negative integers (e.g. -330963), so allow any safe integer.
  team_id: z.number().int(),
  team_name: z.string(),
})
export type IRacingTeamInfoResponse = z.infer<typeof iracingTeamInfoResponseSchema>

export const iracingTeamRosterMemberSchema = z.object({
  cust_id: z.number().int(),
  display_name: z.string().nullish(),
  name: z.string().nullish(),
  owner: z.boolean().nullish(),
  admin: z.boolean().nullish(),
})
export const iracingTeamMembersResponseSchema = z.object({
  team_name: z.string().nullish(),
  owner_display_name: z.string().nullish(),
  roster: z.array(iracingTeamRosterMemberSchema).nullish(),
})
export type IRacingTeamMembersResponse = z.infer<typeof iracingTeamMembersResponseSchema>

export const iracingMemberLicenseSchema = z.object({
  category_id: z.number().int(),
  category_name: z.string(),
  license_level: z.number(),
  safety_rating: z.number(),
  cpi: z.number(),
  irating: z.number(),
  tt_rating: z.number(),
  mpr_num_races: z.number(),
  color: z.string(),
  group_name: z.string(),
  group_id: z.number(),
  pro_promotable: z.boolean(),
  seq: z.number(),
  mpr_num_tts: z.number(),
})
export const iracingMemberSchema = z.object({
  cust_id: z.number().int(),
  display_name: z.string(),
  licenses: z.array(iracingMemberLicenseSchema).nullish(),
})
export const iracingMemberGetResponseSchema = z.object({
  members: z.array(iracingMemberSchema).nullish(),
})
export type IRacingMemberGetResponse = z.infer<typeof iracingMemberGetResponseSchema>

const optionalNumberFromNullish = z
  .number()
  .nullish()
  .transform((value) => value ?? undefined)

export const iracingRawRaceTimeDescriptorSchema = z.object({
  session_minutes: z.number().nullish(),
  session_times: z.array(z.string()).nullish(),
})

export const iracingRawScheduleWeekSchema = z.object({
  race_week_num: z.number().nullish(),
  start_date: z.string(),
  week_end_time: z.string().nullish(),
  race_time_limit: z.number().nullish(),
  practice_length: z.number().nullish(),
  qualify_length: z.number().nullish(),
  warmup_length: z.number().nullish(),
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

export const iracingRawSeasonSchema = z.object({
  series_id: z.number().nullish(),
  season_id: z.number().nullish(),
  season_name: z.string().nullish(),
  driver_changes: z.boolean().nullish(),
  max_team_drivers: z.number().nullish(),
  car_class_ids: z.array(z.number()).nullish(),
  license_group: optionalNumberFromNullish,
  schedule_description: z.string().nullish(),
  car_ruleset: z.string().nullish(),
  schedules: z.array(iracingRawScheduleWeekSchema).nullish(),
})

export const iracingSeasonsArraySchema = z.array(iracingRawSeasonSchema)
