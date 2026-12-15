import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockPermanentRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_PERMANENT_REDIRECT:${url}`)
})
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

vi.mock('next/navigation', () => ({
  permanentRedirect: (url: string) => mockPermanentRedirect(url),
  notFound: () => mockNotFound(),
}))

import UserRegistrationsPage from './page'

describe('Legacy /users/[userId]/registrations permanent redirect', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('permanently redirects to /drivers/[id] when no query parameters are provided', async () => {
    await expect(
      UserRegistrationsPage({ params: Promise.resolve({ userId: 'user_alice' }) })
    ).rejects.toThrow('NEXT_PERMANENT_REDIRECT:/drivers/user_alice')

    expect(mockPermanentRedirect).toHaveBeenCalledWith('/drivers/user_alice')
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  it('preserves ?filter=upcoming query parameter on permanent redirect', async () => {
    await expect(
      UserRegistrationsPage({
        params: Promise.resolve({ userId: 'user_alice' }),
        searchParams: Promise.resolve({ filter: 'upcoming' }),
      })
    ).rejects.toThrow('NEXT_PERMANENT_REDIRECT:/drivers/user_alice?filter=upcoming')

    expect(mockPermanentRedirect).toHaveBeenCalledWith('/drivers/user_alice?filter=upcoming')
  })

  it('preserves ?filter=all query parameter on permanent redirect', async () => {
    await expect(
      UserRegistrationsPage({
        params: Promise.resolve({ userId: 'user_bob' }),
        searchParams: Promise.resolve({ filter: 'all' }),
      })
    ).rejects.toThrow('NEXT_PERMANENT_REDIRECT:/drivers/user_bob?filter=all')

    expect(mockPermanentRedirect).toHaveBeenCalledWith('/drivers/user_bob?filter=all')
  })

  it('preserves multiple and array query parameters on permanent redirect', async () => {
    await expect(
      UserRegistrationsPage({
        params: Promise.resolve({ userId: 'user-123' }),
        searchParams: Promise.resolve({
          filter: 'completed',
          outcome: 'verified',
          carClass: 'GTP',
          team: 'Blue Motorsports',
          q: ['Sebring', '12hr'],
        }),
      })
    ).rejects.toThrow(
      'NEXT_PERMANENT_REDIRECT:/drivers/user-123?filter=completed&outcome=verified&carClass=GTP&team=Blue+Motorsports&q=Sebring&q=12hr'
    )
  })

  it.each([
    '.',
    '..',
    '../evil',
    'user/1',
    '',
    '   ',
    'user?bad=1',
    'a'.repeat(65),
    'a'.repeat(129),
  ])('calls notFound() and never redirects for malformed userId %j', async (badUserId) => {
    await expect(
      UserRegistrationsPage({
        params: Promise.resolve({ userId: badUserId }),
        searchParams: Promise.resolve({ filter: 'upcoming' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND')

    expect(mockNotFound).toHaveBeenCalledTimes(1)
    expect(mockPermanentRedirect).not.toHaveBeenCalled()
  })
})
