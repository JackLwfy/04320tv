/** Call only for the automatic entry; a manual choice must never change programme on failure. */
export function nextDefaultChannel(automatic: boolean, pool: readonly string[], failed: ReadonlySet<string>): string | undefined {
  return automatic ? pool.find((url) => !failed.has(url)) : undefined;
}
