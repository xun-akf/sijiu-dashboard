export type ProfitRecord = { charge?: number | null; profit?: number | null };
export type ProfitPair = { current?: ProfitRecord | null; previous?: ProfitRecord | null };

/** Compare actual recorded profit for the same stations in both weeks. */
export function comparableProfitTotals(pairs: ProfitPair[]) {
  let current = 0, previous = 0, coverage = 0;
  for (const pair of pairs) {
    const now = pair.current?.profit;
    const before = pair.previous?.profit;
    if (now == null || before == null || !Number.isFinite(now) || !Number.isFinite(before)) continue;
    current += now;
    previous += before;
    coverage += 1;
  }
  return { current, previous, coverage,
    change: coverage && previous !== 0 ? (current - previous) / Math.abs(previous) : null };
}
