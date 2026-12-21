import { describe, it, expect, vi, beforeEach } from 'vitest'
import { backfillDiscordNicknamesAction } from './actions'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { GuildMembershipStatus } from '@/lib/discord'
import type * as DiscordModule from '@/lib/discord'
import type { Prisma } from '@/lib/generated/prisma/client'
import { UserRole } from '@/lib/generated/prisma/enums'
import { asAuthMock, makeSession } from '@/lib/test-helpers/auth'
import { mockResolvedPartial, mockResolvedPayload } from '@/lib/test-helpers/prisma-mock'

type AccountWithUser = Omit<
  Prisma.AccountGetPayload<{ include: { user: true } }>,
  'providerAccountId'
> & {
  providerAccountId: string | null
}

vi.mock('@/lib/prisma', () => ({
  default: {
    account: {
      findMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/discord', async (importOriginal) => {
  const actual = await importOriginal<typeof DiscordModule>()
  return {
    ...actual,
    checkGuildMembership: vi.fn(),
  }
})

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

describe('backfillDiscordNicknamesAction', () => {
  const mockAdminSession = makeSession({ user: { id: 'admin-1', role: UserRole.ADMIN } })

  beforeEach(() => {
    vi.clearAllMocks()
    asAuthMock(auth).mockResolvedValue(mockAdminSession)
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.ADMIN })
    // $transaction receives an array of promises and resolves them
    vi.mocked(prisma.$transaction).mockImplementation((ops) =>
      Array.isArray(ops) ? Promise.all(ops) : Promise.resolve([])
    )
  })

  it('returns unauthorized if session is missing', async () => {
    asAuthMock(auth).mockResolvedValue(null)

    const result = await backfillDiscordNicknamesAction()

    expect(result).toEqual({ success: false, message: 'Unauthorized' })
    expect(prisma.account.findMany).not.toHaveBeenCalled()
  })

  it('returns unauthorized if user is not ADMIN', async () => {
    asAuthMock(auth).mockResolvedValue(makeSession({ user: { id: 'user-1', role: UserRole.USER } }))

    const result = await backfillDiscordNicknamesAction()

    expect(result).toEqual({ success: false, message: 'Unauthorized' })
  })

  it('returns unauthorized if admin was demoted in DB', async () => {
    mockResolvedPartial(prisma.user.findUnique, { role: UserRole.USER })

    const result = await backfillDiscordNicknamesAction()

    expect(result).toEqual({ success: false, message: 'Unauthorized' })
    expect(prisma.account.findMany).not.toHaveBeenCalled()
  })

  it('batches DB updates in a single transaction for users with outdated names', async () => {
    mockResolvedPayload<AccountWithUser[]>(prisma.account.findMany, [
      { providerAccountId: 'discord-1', userId: 'user-1', user: { name: 'OldName' } },
      { providerAccountId: 'discord-2', userId: 'user-2', user: { name: null } },
      { providerAccountId: 'discord-3', userId: 'user-3', user: { name: 'RacerThree' } },
    ])

    const { checkGuildMembership } = await import('@/lib/discord')
    vi.mocked(checkGuildMembership)
      .mockResolvedValueOnce({ status: GuildMembershipStatus.MEMBER, nick: 'RacerOne' }) // differs → update
      .mockResolvedValueOnce({ status: GuildMembershipStatus.MEMBER, nick: null }) // no nick → skip
      .mockResolvedValueOnce({ status: GuildMembershipStatus.MEMBER, nick: 'RacerThree' }) // already current → skip

    mockResolvedPartial(prisma.user.update, {})

    const result = await backfillDiscordNicknamesAction()

    // Only user-1 needs updating
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(prisma.user.update).toHaveBeenCalledTimes(1)
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { name: 'RacerOne' },
    })
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 1, Skipped (no nick or already current): 2, Failed: 0.',
    })
  })

  it('skips users whose name already matches their server nickname', async () => {
    mockResolvedPayload<AccountWithUser[]>(prisma.account.findMany, [
      { providerAccountId: 'discord-1', userId: 'user-1', user: { name: 'RacerNick' } },
    ])

    const { checkGuildMembership } = await import('@/lib/discord')
    vi.mocked(checkGuildMembership).mockResolvedValue({
      status: GuildMembershipStatus.MEMBER,
      nick: 'RacerNick',
    })

    const result = await backfillDiscordNicknamesAction()

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 0, Skipped (no nick or already current): 1, Failed: 0.',
    })
  })

  it('skips accounts with no providerAccountId', async () => {
    mockResolvedPayload<AccountWithUser[]>(prisma.account.findMany, [
      { providerAccountId: null, userId: 'user-1', user: { name: 'SomeName' } },
    ])

    const { checkGuildMembership } = await import('@/lib/discord')

    const result = await backfillDiscordNicknamesAction()

    expect(checkGuildMembership).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 0, Skipped (no nick or already current): 1, Failed: 0.',
    })
  })

  it('counts failures when checkGuildMembership throws', async () => {
    mockResolvedPayload<AccountWithUser[]>(prisma.account.findMany, [
      { providerAccountId: 'discord-1', userId: 'user-1', user: { name: 'SomeName' } },
    ])

    const { checkGuildMembership } = await import('@/lib/discord')
    vi.mocked(checkGuildMembership).mockRejectedValue(new Error('API error'))

    const result = await backfillDiscordNicknamesAction()

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 0, Skipped (no nick or already current): 0, Failed: 1.',
    })
  })

  it('does not call $transaction when no users need updating', async () => {
    mockResolvedPayload<AccountWithUser[]>(prisma.account.findMany, [
      { providerAccountId: 'discord-1', userId: 'user-1', user: { name: 'SomeName' } },
    ])

    const { checkGuildMembership } = await import('@/lib/discord')
    vi.mocked(checkGuildMembership).mockResolvedValue({
      status: GuildMembershipStatus.MEMBER,
      nick: null,
    })

    const result = await backfillDiscordNicknamesAction()

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 0, Skipped (no nick or already current): 1, Failed: 0.',
    })
  })

  it('handles empty account list', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue([])

    const result = await backfillDiscordNicknamesAction()

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: true,
      message: 'Done. Updated: 0, Skipped (no nick or already current): 0, Failed: 0.',
    })
  })
})
