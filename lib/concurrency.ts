/**
 * Maps over `items` with at most `concurrency` promises in flight at a time,
 * preserving input order in the returned array.
 *
 * Rejects on the first unhandled error thrown by `fn` (stopping additional
 * items from starting and waiting for already-started in-flight items to
 * settle so no orphan background work leaks past the rejection). Callers
 * that want per-item error isolation should handle errors inside `fn`.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`concurrency must be a positive integer, received ${concurrency}`)
  }

  if (items.length === 0) {
    return []
  }

  const results = new Array<R>(items.length)
  let nextIndex = 0
  let hasError = false
  let firstError: unknown = undefined

  const workerCount = Math.min(concurrency, items.length)

  async function worker(): Promise<void> {
    while (!hasError) {
      const currentIndex = nextIndex
      if (currentIndex >= items.length) {
        return
      }
      nextIndex += 1

      try {
        results[currentIndex] = await fn(items[currentIndex], currentIndex)
      } catch (err) {
        if (!hasError) {
          hasError = true
          firstError = err
        }
        return
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  if (hasError) {
    throw firstError
  }

  return results
}
