export type ProfitRecord = { charge?: number | null; profit?: number | null; serviceRevenue?: number | null; electricityRevenue?: number | null };
export type ProfitPair = { current?: ProfitRecord | null; previous?: ProfitRecord | null };
export type ComparableMetric = 'charge' | 'serviceRevenue' | 'profit' | 'income';

/** Zero/missing prior values are not percentage comparisons; losses use an absolute base. */
export function metricChange(current: number | null | undefined, previous: number | null | undefined): number | null {
  return current != null && previous != null && Number.isFinite(current) && Number.isFinite(previous) && previous !== 0
    ? (current - previous) / Math.abs(previous) : null;
}
export function metricValue(record: ProfitRecord | null | undefined, metric: ComparableMetric): number | null {
  if (!record) return null;
  const value = metric === 'income'
    ? record.electricityRevenue != null && record.serviceRevenue != null ? record.electricityRevenue + record.serviceRevenue : null
    : record[metric];
  return value != null && Number.isFinite(value) ? value : null;
}
/** Same metric, same station set and same actual reporting periods throughout the dashboard. */
export function comparableMetricTotals(pairs: ProfitPair[], metric: ComparableMetric) {
  let current = 0, previous = 0, coverage = 0;
  for (const pair of pairs) {
    const now = metricValue(pair.current, metric), before = metricValue(pair.previous, metric);
    if (now == null || before == null) continue;
    current += now; previous += before; coverage += 1;
  }
  return { current, previous, coverage, change: coverage ? metricChange(current, previous) : null };
}
export function comparableProfitTotals(pairs: ProfitPair[]) { return comparableMetricTotals(pairs, 'profit'); }
