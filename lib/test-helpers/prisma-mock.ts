import { vi, type Mock } from 'vitest'

type AsyncFn = (...args: readonly never[]) => Promise<unknown>

/**
 * Sets a persistent resolved value on a mocked async Prisma query (or action)
 * without requiring full-model fields when tests mock partial `select` or
 * `include` projections.
 */
export function mockResolvedPartial<TValue>(mockFn: AsyncFn, value: TValue): Mock<AsyncFn> {
  return vi.mocked(mockFn).mockResolvedValue(value)
}

/**
 * Queues a one-time resolved value on a mocked async Prisma query (or action)
 * for partial `select` or `include` projections.
 */
export function mockResolvedPartialOnce<TValue>(mockFn: AsyncFn, value: TValue): Mock<AsyncFn> {
  return vi.mocked(mockFn).mockResolvedValueOnce(value)
}
