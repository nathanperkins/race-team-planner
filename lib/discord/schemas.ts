import { z } from 'zod'

export const discordErrorBodySchema = z.object({
  code: z.number().optional(),
})
export type DiscordErrorBody = z.infer<typeof discordErrorBodySchema>

export const discordEmbedFieldSchema = z.object({
  name: z.string().nullish(),
  value: z.string().nullish(),
})

export const discordMessageEmbedSchema = z.object({
  fields: z.array(discordEmbedFieldSchema).nullish(),
})

export const discordMessageAuthorSchema = z.object({
  id: z.string().optional(),
})
export type DiscordMessageAuthor = z.infer<typeof discordMessageAuthorSchema>

export const discordMessageSchema = z.object({
  id: z.string().optional(),
  author: discordMessageAuthorSchema.nullish(),
  embeds: z.array(discordMessageEmbedSchema).nullish(),
})
export type DiscordMessage = z.infer<typeof discordMessageSchema>

export const discordMessagesArraySchema = z.array(discordMessageSchema)

export const discordChannelInfoSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  parent_id: z.string().nullish(),
})
export type DiscordChannelInfo = z.infer<typeof discordChannelInfoSchema>

export const discordChannelWithNameSchema = discordChannelInfoSchema.extend({
  name: z.string().min(1),
})
export type DiscordChannelWithName = z.infer<typeof discordChannelWithNameSchema>

export const discordCreatedThreadSchema = z.object({
  id: z.string().optional(),
  message: z.object({ id: z.string().optional() }).nullish(),
})
export type DiscordCreatedThread = z.infer<typeof discordCreatedThreadSchema>

export const discordBotUserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
})
export type DiscordBotUser = z.infer<typeof discordBotUserSchema>

export const discordBotUserIdSchema = z.object({
  id: z.string().min(1),
})
export type DiscordBotUserId = z.infer<typeof discordBotUserIdSchema>

export const discordGuildSchema = z.object({
  name: z.string().min(1),
})
export type DiscordGuild = z.infer<typeof discordGuildSchema>

export const discordUserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  discriminator: z.string().optional(),
  avatar: z.string().nullish(),
  global_name: z.string().nullish(),
})
export type DiscordUser = z.infer<typeof discordUserSchema>

export const discordGuildMemberSchema = z.object({
  roles: z.array(z.string()),
  nick: z.string().nullish(),
  user: discordUserSchema,
})
export type DiscordGuildMember = z.infer<typeof discordGuildMemberSchema>

export const discordRoleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
})
export type DiscordRole = z.infer<typeof discordRoleSchema>

export const discordRolesArraySchema = z.array(discordRoleSchema)

/**
 * Safely parses a Discord API JSON response against a Zod schema without throwing.
 * Clones the response when supported so callers can still inspect or return the original response.
 * Returns `null` if JSON parsing fails, the mock omits `json()`, or validation fails.
 */
export async function parseDiscordJson<T>(
  response: Response,
  schema: z.ZodType<T>
): Promise<T | null> {
  try {
    const readable = typeof response.clone === 'function' ? response.clone() : response
    if (typeof readable.json !== 'function') {
      return null
    }
    const raw: unknown = await readable.json()
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      return null
    }
    return parsed.data
  } catch {
    return null
  }
}
