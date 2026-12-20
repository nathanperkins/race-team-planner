import { describe, expect, it } from 'vitest'
import {
  discordBotUserIdSchema,
  discordBotUserSchema,
  discordChannelInfoSchema,
  discordChannelWithNameSchema,
  discordCreatedThreadSchema,
  discordErrorBodySchema,
  discordGuildMemberSchema,
  discordGuildSchema,
  discordMessageSchema,
  discordMessagesArraySchema,
  discordRolesArraySchema,
  parseDiscordJson,
} from './schemas'

describe('discord REST response schemas', () => {
  describe('discordErrorBodySchema', () => {
    it('parses valid error bodies with numeric code and extra fields', () => {
      expect(discordErrorBodySchema.safeParse({ code: 10003, message: 'Unknown Channel' })).toEqual(
        { success: true, data: { code: 10003 } }
      )
      expect(discordErrorBodySchema.safeParse({})).toEqual({ success: true, data: {} })
    })

    it('rejects non-numeric error codes and non-objects', () => {
      expect(discordErrorBodySchema.safeParse({ code: '10003' }).success).toBe(false)
      expect(discordErrorBodySchema.safeParse(null).success).toBe(false)
    })
  })

  describe('discordMessageSchema & discordMessagesArraySchema', () => {
    it('parses full, partial, empty, and nullish message payloads', () => {
      const full = {
        id: '123456',
        author: { id: 'bot-1', username: 'Bot', bot: true },
        embeds: [
          {
            title: 'Roster',
            fields: [{ name: 'Created By', value: 'Alice' }],
          },
        ],
      }
      expect(discordMessageSchema.safeParse(full)).toEqual({
        success: true,
        data: {
          id: '123456',
          author: { id: 'bot-1' },
          embeds: [{ fields: [{ name: 'Created By', value: 'Alice' }] }],
        },
      })
      const nullishMessage = {
        id: '789',
        author: null,
        embeds: [{ fields: [{ name: null, value: null }] }],
      }
      expect(discordMessageSchema.safeParse(nullishMessage)).toEqual({
        success: true,
        data: nullishMessage,
      })
      expect(discordMessageSchema.safeParse({ embeds: null })).toEqual({
        success: true,
        data: { embeds: null },
      })
      expect(discordMessageSchema.safeParse({ embeds: [{ fields: null }] })).toEqual({
        success: true,
        data: { embeds: [{ fields: null }] },
      })
      expect(discordMessageSchema.safeParse({})).toEqual({ success: true, data: {} })
      expect(discordMessagesArraySchema.safeParse([full, nullishMessage, {}])).toMatchObject({
        success: true,
      })
    })

    it('rejects malformed message shapes and non-arrays', () => {
      expect(discordMessageSchema.safeParse({ id: 123 }).success).toBe(false)
      expect(discordMessageSchema.safeParse({ author: 'not-an-object' }).success).toBe(false)
      expect(discordMessageSchema.safeParse({ embeds: 'not-an-array' }).success).toBe(false)
      expect(discordMessageSchema.safeParse({ embeds: [{ fields: [{ name: 42 }] }] }).success).toBe(
        false
      )
      expect(discordMessagesArraySchema.safeParse({ id: '1' }).success).toBe(false)
    })
  })

  describe('discordChannelInfoSchema & discordChannelWithNameSchema', () => {
    it('parses channel info with nullable parent_id and partial fields', () => {
      expect(
        discordChannelInfoSchema.safeParse({ id: 'c1', name: 'general', parent_id: null })
      ).toEqual({
        success: true,
        data: { id: 'c1', name: 'general', parent_id: null },
      })
      expect(discordChannelInfoSchema.safeParse({ name: 'events-forum' })).toEqual({
        success: true,
        data: { name: 'events-forum' },
      })
      expect(discordChannelInfoSchema.safeParse({ parent_id: 'forum-1' })).toEqual({
        success: true,
        data: { parent_id: 'forum-1' },
      })
    })

    it('requires a non-empty name in discordChannelWithNameSchema', () => {
      expect(discordChannelWithNameSchema.safeParse({ name: 'events-forum' })).toEqual({
        success: true,
        data: { name: 'events-forum' },
      })
      expect(discordChannelWithNameSchema.safeParse({}).success).toBe(false)
      expect(discordChannelWithNameSchema.safeParse({ name: '' }).success).toBe(false)
    })

    it('rejects wrong field types', () => {
      expect(discordChannelInfoSchema.safeParse({ name: 123 }).success).toBe(false)
      expect(discordChannelInfoSchema.safeParse({ parent_id: 999 }).success).toBe(false)
    })
  })

  describe('discordCreatedThreadSchema', () => {
    it('parses created thread with or without starter message', () => {
      expect(
        discordCreatedThreadSchema.safeParse({ id: 'thread-1', message: { id: 'msg-1' } })
      ).toEqual({
        success: true,
        data: { id: 'thread-1', message: { id: 'msg-1' } },
      })
      expect(discordCreatedThreadSchema.safeParse({ id: 'thread-1', message: null })).toEqual({
        success: true,
        data: { id: 'thread-1', message: null },
      })
      expect(discordCreatedThreadSchema.safeParse({ id: 'thread-1' })).toEqual({
        success: true,
        data: { id: 'thread-1' },
      })
    })

    it('rejects malformed message or id fields', () => {
      expect(discordCreatedThreadSchema.safeParse({ id: 1 }).success).toBe(false)
      expect(discordCreatedThreadSchema.safeParse({ message: 'bad' }).success).toBe(false)
    })
  })

  describe('discordBotUserSchema & discordBotUserIdSchema', () => {
    it('validates full bot user and minimal bot user id payloads with non-empty fields', () => {
      expect(discordBotUserSchema.safeParse({ id: 'bot-1', username: 'RaceBot' })).toEqual({
        success: true,
        data: { id: 'bot-1', username: 'RaceBot' },
      })
      expect(discordBotUserSchema.safeParse({ id: 'bot-1' }).success).toBe(false)
      expect(discordBotUserSchema.safeParse({ id: '', username: 'RaceBot' }).success).toBe(false)
      expect(discordBotUserSchema.safeParse({ id: 'bot-1', username: '' }).success).toBe(false)
      expect(discordBotUserIdSchema.safeParse({ id: 'bot-1' })).toEqual({
        success: true,
        data: { id: 'bot-1' },
      })
      expect(discordBotUserIdSchema.safeParse({ id: '' }).success).toBe(false)
    })
  })

  describe('discordGuildSchema', () => {
    it('requires non-empty string name', () => {
      expect(discordGuildSchema.safeParse({ name: 'My Guild' })).toEqual({
        success: true,
        data: { name: 'My Guild' },
      })
      expect(discordGuildSchema.safeParse({}).success).toBe(false)
      expect(discordGuildSchema.safeParse({ name: '' }).success).toBe(false)
      expect(discordGuildSchema.safeParse({ name: 123 }).success).toBe(false)
    })
  })

  describe('discordGuildMemberSchema', () => {
    it('parses full and nullable Discord guild member fields', () => {
      const payload = {
        roles: ['r1', 'r2'],
        nick: null,
        user: {
          id: 'u1',
          username: 'driver1',
          discriminator: '0',
          avatar: null,
          global_name: 'Driver One',
        },
      }
      expect(discordGuildMemberSchema.safeParse(payload)).toEqual({
        success: true,
        data: payload,
      })
    })

    it('rejects empty, missing required fields, empty IDs/usernames, and malformed roles/user', () => {
      expect(discordGuildMemberSchema.safeParse({}).success).toBe(false)
      expect(discordGuildMemberSchema.safeParse({ roles: ['r1'] }).success).toBe(false)
      expect(
        discordGuildMemberSchema.safeParse({ user: { id: 'u1', username: 'driver1' } }).success
      ).toBe(false)
      expect(
        discordGuildMemberSchema.safeParse({ roles: [1, 2], user: { id: 'u1', username: 'd' } })
          .success
      ).toBe(false)
      expect(discordGuildMemberSchema.safeParse({ roles: [], user: { id: 'u1' } }).success).toBe(
        false
      )
      expect(
        discordGuildMemberSchema.safeParse({ roles: [], user: { id: '', username: 'd' } }).success
      ).toBe(false)
      expect(
        discordGuildMemberSchema.safeParse({ roles: [], user: { id: 'u1', username: '' } }).success
      ).toBe(false)
    })
  })

  describe('discordRolesArraySchema', () => {
    it('parses valid role arrays and rejects malformed or empty-string entries', () => {
      expect(
        discordRolesArraySchema.safeParse([
          { id: 'r1', name: 'Admin', color: 123 },
          { id: 'r2', name: 'Driver' },
        ])
      ).toEqual({
        success: true,
        data: [
          { id: 'r1', name: 'Admin' },
          { id: 'r2', name: 'Driver' },
        ],
      })
      expect(discordRolesArraySchema.safeParse([{ id: 'r1' }]).success).toBe(false)
      expect(discordRolesArraySchema.safeParse([{ id: '', name: 'Admin' }]).success).toBe(false)
      expect(discordRolesArraySchema.safeParse([{ id: 'r1', name: '' }]).success).toBe(false)
      expect(discordRolesArraySchema.safeParse('not-array').success).toBe(false)
    })
  })
})

describe('parseDiscordJson', () => {
  it('parses valid JSON from a real Response without consuming the original body', async () => {
    const response = new Response(JSON.stringify({ id: 'bot-1', username: 'RaceBot' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

    const parsed = await parseDiscordJson(response, discordBotUserSchema)
    expect(parsed).toEqual({ id: 'bot-1', username: 'RaceBot' })
    expect(response.bodyUsed).toBe(false)
    expect(await response.json()).toEqual({ id: 'bot-1', username: 'RaceBot' })
  })

  it('works with partial mock Response objects lacking clone()', async () => {
    const response = {
      ok: true,
      status: 200,
      json: async () => ({ name: 'Race Guild' }),
    } as Response

    expect(await parseDiscordJson(response, discordGuildSchema)).toEqual({ name: 'Race Guild' })
  })

  it('returns null without consuming body when schema validation fails', async () => {
    const response = new Response(JSON.stringify({ id: 123 }), { status: 200 })
    expect(await parseDiscordJson(response, discordBotUserSchema)).toBeNull()
    expect(response.bodyUsed).toBe(false)
  })

  it('returns null without consuming body when response body is invalid JSON', async () => {
    const response = new Response('not json', { status: 200 })
    expect(await parseDiscordJson(response, discordErrorBodySchema)).toBeNull()
    expect(response.bodyUsed).toBe(false)
  })

  it('returns null when response.json() rejects', async () => {
    const response = {
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('stream aborted')
      },
    } as unknown as Response

    expect(await parseDiscordJson(response, discordErrorBodySchema)).toBeNull()
  })

  it('returns null when mock response lacks json()', async () => {
    const response = { ok: true, status: 204 } as Response
    expect(await parseDiscordJson(response, discordErrorBodySchema)).toBeNull()
  })
})
