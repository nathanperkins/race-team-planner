import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrUpdateTeamThread, createOrUpdateEventThread } from './discord'

describe('discord thread recovery', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubEnv('DISCORD_BOT_TOKEN', 'fake-bot-token')
    vi.stubEnv('DISCORD_NOTIFICATIONS_CHANNEL_ID', 'fake-channel-id')
    vi.stubEnv('DISCORD_EVENTS_FORUM_ID', '')
    vi.stubEnv('DISCORD_GUILD_ID', '')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reuses an existing team thread when it still exists', async () => {
    vi.mocked(fetch)
      // Get existing thread parent info
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ parent_id: 'fake-channel-id' }),
      } as Response)
      // Get bot user ID for extracting Created By
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check for extracting Created By (404 Unknown Message)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Get messages for extracting Created By (empty)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // Get bot user ID for upsertThreadMessage
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // Starter message check for upsertThreadMessage (404 — falls through to after=0)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // Get messages via after=0 for upsertThreadMessage (empty — no existing bot message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // Post new message (no existing message found)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'posted-team-msg-1' }),
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team One',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-11T20:00:00Z'),
      existingThreadId: 'thread-123',
    })

    expect(result).toEqual({ threadId: 'thread-123', mainMessageId: 'posted-team-msg-1' })
    expect(fetch).toHaveBeenCalledTimes(9)
  })

  it('creates a replacement team thread when linked thread is missing and returns replacement mainMessageId', async () => {
    vi.mocked(fetch)
      // Existing thread is missing
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10003, message: 'Unknown Channel' }),
      } as Response)
      // Create new thread
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'new-thread-456', message: { id: 'new-starter-msg-456' } }),
      } as Response)

    const result = await createOrUpdateTeamThread({
      teamName: 'Team One',
      eventName: 'GT3 Challenge',
      raceStartTime: new Date('2026-02-11T20:00:00Z'),
      existingThreadId: 'missing-thread-123',
      existingMainMessageId: 'stale-old-msg-123',
    })

    expect(result).toEqual({ threadId: 'new-thread-456', mainMessageId: 'new-starter-msg-456' })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/channels/fake-channel-id/threads'),
      expect.objectContaining({
        method: 'POST',
      })
    )
  })

  it('creates a replacement event discussion thread when linked thread is missing and returns replacement mainMessageId', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10003, message: 'Unknown Channel' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'new-event-thread-id', message: { id: 'new-event-starter-id' } }),
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'http://localhost:3000/events/event-1',
      carClasses: ['GT3'],
      timeslots: [{ raceStartTime: new Date('2026-02-11T20:00:00Z'), teams: [] }],
      threadId: 'missing-event-thread-id',
      mainMessageId: 'stale-event-msg-id',
    })

    expect(result).toEqual({
      ok: true,
      threadId: 'new-event-thread-id',
      mainMessageId: 'new-event-starter-id',
    })
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/channels/fake-channel-id/threads'),
      expect.objectContaining({
        method: 'POST',
      })
    )
  })

  it('edits existing teams-assigned message instead of posting a new reply', async () => {
    vi.mocked(fetch)
      // get existing thread parent info
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ parent_id: 'fake-channel-id' }),
      } as Response)
      // get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // starter message check (404 — not a forum thread, falls through to after=0)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // list messages via after=0
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'msg-1',
            author: { id: 'bot-user-123', bot: true },
            embeds: [{ title: '🏁 Teams Assigned' }],
          },
        ],
      } as Response)
      // edit existing message
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'http://localhost:3000/events/event-1',
      carClasses: ['GT3'],
      threadId: 'event-thread-id',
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
      mentionRegistrationIds: [],
    })

    expect(result).toEqual({ ok: true, threadId: 'event-thread-id', mainMessageId: 'msg-1' })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/event-thread-id/messages/msg-1'),
      expect.objectContaining({
        method: 'PATCH',
      })
    )
  })

  it('recovers via findBotMessageInThread when stored event mainMessageId returns 404 (10008 Unknown Message)', async () => {
    vi.mocked(fetch)
      // get existing thread parent info
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ parent_id: 'fake-channel-id' }),
      } as Response)
      // direct PATCH with stale stored message ID returns 404 Unknown Message
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // fallback findBotMessageInThread: bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // starter message check returns 404
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ code: 10008, message: 'Unknown Message' }),
      } as Response)
      // after=0 returns actual bot message
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 'recovered-msg-9', author: { id: 'bot-user-123' } }],
      } as Response)
      // PATCH discovered message succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'http://localhost:3000/events/event-1',
      carClasses: ['GT3'],
      threadId: 'event-thread-id',
      mainMessageId: 'stale-msg-0',
      timeslots: [
        {
          raceStartTime: new Date('2026-02-11T20:00:00Z'),
          teams: [{ name: 'Team One', members: [{ name: 'Alice', carClass: 'GT3' }] }],
        },
      ],
    })

    expect(result).toEqual({
      ok: true,
      threadId: 'event-thread-id',
      mainMessageId: 'recovered-msg-9',
    })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/event-thread-id/messages/stale-msg-0'),
      expect.objectContaining({ method: 'PATCH' })
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/event-thread-id/messages/recovered-msg-9'),
      expect.objectContaining({ method: 'PATCH' })
    )
  })

  it('posts a new teams-assigned message when no existing message is found', async () => {
    vi.mocked(fetch)
      // get existing thread parent info
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ parent_id: 'fake-channel-id' }),
      } as Response)
      // get bot user ID
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'bot-user-123' }),
      } as Response)
      // starter message check (404 — not a forum thread, falls through to after=0)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response)
      // list messages via after=0 (empty — no existing bot message)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      // create new post
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ id: 'new-post-msg-1' }),
      } as Response)

    const result = await createOrUpdateEventThread({
      eventName: 'GT3 Challenge',
      raceUrl: 'http://localhost:3000/events/event-1',
      carClasses: ['GT3'],
      threadId: 'event-thread-id',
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
      mentionRegistrationIds: [],
    })

    expect(result).toEqual({
      ok: true,
      threadId: 'event-thread-id',
      mainMessageId: 'new-post-msg-1',
    })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/channels/event-thread-id/messages'),
      expect.objectContaining({
        method: 'POST',
      })
    )
  })
})
