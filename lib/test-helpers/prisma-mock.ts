import { vi, type Mock } from 'vitest'

type AsyncFn = (...args: readonly never[]) => Promise<unknown>
type Builtin = Date | RegExp | Error | ((...args: readonly never[]) => unknown)

export type DeepPartial<T> = T extends Builtin
  ? T
  : T extends ReadonlyArray<infer U>
    ? Array<DeepPartial<U>>
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T

/**
 * Sets a persistent resolved value on a mocked async Prisma query (or action),
 * type-checking `value` against `DeepPartial<Awaited<ReturnType<TFn>>>`.
 */
export function mockResolvedPartial<TFn extends AsyncFn>(
  mockFn: TFn,
  value: DeepPartial<Awaited<ReturnType<TFn>>>
): Mock<AsyncFn> {
  const fn: AsyncFn = mockFn
  return vi.mocked(fn).mockResolvedValue(value)
}

/**
 * Queues a one-time resolved value on a mocked async Prisma query (or action),
 * type-checking `value` against `DeepPartial<Awaited<ReturnType<TFn>>>`.
 */
export function mockResolvedPartialOnce<TFn extends AsyncFn>(
  mockFn: TFn,
  value: DeepPartial<Awaited<ReturnType<TFn>>>
): Mock<AsyncFn> {
  const fn: AsyncFn = mockFn
  return vi.mocked(fn).mockResolvedValueOnce(value)
}

/**
 * Sets a persistent resolved value on a mocked async Prisma query using an
 * explicit `Prisma.*GetPayload<...>` type when the query includes relations
 * absent from the delegate's default return type.
 */
export function mockResolvedPayload<TResult extends object | null>(
  mockFn: AsyncFn,
  value: NoInfer<DeepPartial<TResult>>
): Mock<AsyncFn> {
  return vi.mocked(mockFn).mockResolvedValue(value)
}

/**
 * Queues a one-time resolved value on a mocked async Prisma query using an
 * explicit `Prisma.*GetPayload<...>` type when the query includes relations
 * absent from the delegate's default return type.
 */
export function mockResolvedPayloadOnce<TResult extends object | null>(
  mockFn: AsyncFn,
  value: NoInfer<DeepPartial<TResult>>
): Mock<AsyncFn> {
  return vi.mocked(mockFn).mockResolvedValueOnce(value)
}
