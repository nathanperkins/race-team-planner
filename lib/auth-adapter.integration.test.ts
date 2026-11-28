/**
 * Integration tests verifying Prisma 7 (@prisma/adapter-pg) + @auth/prisma-adapter
 * compatibility against a real PostgreSQL database after dropping prisma-field-encryption
 * and removing Account.access_token / refresh_token / id_token (#217).
 *
 * Run with: npm run test:integration
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Prisma, type PrismaClient } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { createAuthAdapter } from './auth-adapter'
import { createTestPrisma, truncateAll } from './test-db'

let testPrisma: PrismaClient

beforeAll(async () => {
  testPrisma = createTestPrisma()
})

beforeEach(async () => {
  await truncateAll(testPrisma)
})

afterAll(async () => {
  await testPrisma.$disconnect()
})

describe('Prisma 7 + Auth.js Account schema integration (#217)', () => {
  it('drops unused OAuth token and metadata columns from Account via migration', async () => {
    const columns = await testPrisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Account'
    `
    const columnNames = columns.map((c) => c.column_name)

    expect(columnNames).not.toContain('access_token')
    expect(columnNames).not.toContain('refresh_token')
    expect(columnNames).not.toContain('id_token')
    expect(columnNames).not.toContain('expires_at')
    expect(columnNames).not.toContain('token_type')
    expect(columnNames).not.toContain('scope')
    expect(columnNames).not.toContain('session_state')
    expect(columnNames).toEqual(
      expect.arrayContaining(['id', 'userId', 'type', 'provider', 'providerAccountId'])
    )
  })

  it('links, resolves, and unlinks Discord accounts via createAuthAdapter without OAuth token columns', async () => {
    const adapter = createAuthAdapter(testPrisma)
    const user = await testPrisma.user.create({
      data: {
        email: 'driver@example.com',
        name: 'Test Driver',
        role: UserRole.USER,
      },
    })

    await adapter.linkAccount({
      userId: user.id,
      type: 'oauth',
      provider: 'discord',
      providerAccountId: 'discord-999888',
      access_token: 'secret-access-token',
      refresh_token: 'secret-refresh-token',
      id_token: 'secret-id-token',
      expires_at: 1799999999,
      token_type: 'bearer',
      scope: 'identify email',
      session_state: 'state-123',
    })

    const persisted = await testPrisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider: 'discord',
          providerAccountId: 'discord-999888',
        },
      },
    })

    expect(persisted).not.toBeNull()
    expect(persisted?.userId).toBe(user.id)
    expect(persisted?.provider).toBe('discord')
    expect(persisted?.providerAccountId).toBe('discord-999888')

    const resolvedUser = await adapter.getUserByAccount!({
      provider: 'discord',
      providerAccountId: 'discord-999888',
    })
    expect(resolvedUser?.id).toBe(user.id)
    expect(resolvedUser?.email).toBe('driver@example.com')

    await adapter.unlinkAccount!({
      provider: 'discord',
      providerAccountId: 'discord-999888',
    })
    const afterUnlink = await adapter.getUserByAccount!({
      provider: 'discord',
      providerAccountId: 'discord-999888',
    })
    expect(afterUnlink).toBeNull()
  })

  it('rejects attempts to persist dropped OAuth token fields at the Prisma schema layer', async () => {
    const user = await testPrisma.user.create({
      data: { email: 'reject-token@example.com', name: 'Token Test' },
    })

    await expect(
      testPrisma.account.create({
        data: {
          userId: user.id,
          type: 'oauth',
          provider: 'discord',
          providerAccountId: 'discord-reject-1',
          access_token: 'should-fail',
        } as never,
      })
    ).rejects.toThrow(/Unknown argument `access_token`/)
  })

  it('throws Prisma.PrismaClientKnownRequestError with code P2002 on unique constraint violation', async () => {
    await testPrisma.user.create({
      data: { email: 'dupe@example.com', name: 'First' },
    })

    let caughtError: unknown
    try {
      await testPrisma.user.create({
        data: { email: 'dupe@example.com', name: 'Duplicate' },
      })
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((caughtError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')
  })

  it('includes foreign key constraint name in P2003 error metadata for stale-session detection', async () => {
    const event = await testPrisma.event.create({
      data: {
        name: 'FK Test Event',
        track: 'Daytona',
        startTime: new Date('2026-07-01T12:00:00Z'),
        endTime: new Date('2026-07-01T15:00:00Z'),
        customCarClasses: [],
      },
    })
    const race = await testPrisma.race.create({
      data: {
        eventId: event.id,
        startTime: new Date('2026-07-01T12:00:00Z'),
        endTime: new Date('2026-07-01T15:00:00Z'),
      },
    })
    const carClass = await testPrisma.carClass.create({
      data: { name: 'GT3', shortName: 'GT3', externalId: 999 },
    })

    let caughtError: unknown
    try {
      await testPrisma.registration.create({
        data: {
          userId: 'nonexistent-user-id',
          raceId: race.id,
          carClassId: carClass.id,
        },
      })
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    const knownError = caughtError as Prisma.PrismaClientKnownRequestError
    expect(knownError.code).toBe('P2003')
    expect(JSON.stringify(knownError.meta ?? {})).toContain('Registration_userId_fkey')
  })
})
