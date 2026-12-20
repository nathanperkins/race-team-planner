import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockUserDelete = vi.fn()
const mockLoggerError = vi.fn()

vi.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      delete: (...args: unknown[]) => mockUserDelete(...args),
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}))

import { deleteAccount } from './delete-account'

describe('deleteAccount server action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects null sessions without deleting any user', async () => {
    mockAuth.mockResolvedValue(null)

    const result = await deleteAccount()

    expect(result).toEqual({ success: false, error: 'Not authenticated' })
    expect(mockUserDelete).not.toHaveBeenCalled()
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('rejects sessions with an empty user.id without deleting any user', async () => {
    mockAuth.mockResolvedValue({ user: { id: '' } })

    const result = await deleteAccount()

    expect(result).toEqual({ success: false, error: 'Not authenticated' })
    expect(mockUserDelete).not.toHaveBeenCalled()
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('deletes the authenticated user scoped by session user id and returns void success', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-42' } })
    mockUserDelete.mockResolvedValue({ id: 'user-42' })

    const result = await deleteAccount()

    expect(mockUserDelete).toHaveBeenCalledWith({ where: { id: 'user-42' } })
    expect(result).toEqual({ success: true })
    expect('data' in result).toBe(false)
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('logs and masks unexpected database errors', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-42' } })
    const dbError = new Error('Connection terminated unexpectedly')
    mockUserDelete.mockRejectedValue(dbError)

    const result = await deleteAccount()

    expect(result).toEqual({ success: false, error: 'Failed to delete account' })
    expect(mockLoggerError).toHaveBeenCalledWith(
      { err: dbError, userId: 'user-42' },
      'Delete account error'
    )
  })
})
