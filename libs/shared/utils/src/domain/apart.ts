/**
 * Do the same for each, one after another, where one that fails must not keep the others from their turn. The first
 * failure is thrown when all had theirs, so that it is still seen.
 */
export async function eachApart<T>(items: Iterable<T>, work: (item: T) => Promise<void>): Promise<void> {
  let failed: { readonly error: unknown } | undefined;
  for (const item of items)
    try {
      await work(item);
    } catch (error) {
      failed ??= { error };
    }
  if (failed) throw failed.error;
}
