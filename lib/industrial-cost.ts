export type MonthlyPrices<T> = Record<string, Record<string, T>>;
type RegionalConfig = { costRegion?: string; location?: string };

export function industrialRegion(config: RegionalConfig, stationName = ""): "广东" | "四川" {
  const location = `${config.costRegion || ""} ${config.location || ""} ${stationName}`;
  return /广东|佛山/.test(location) ? "广东" : "四川";
}

export function industrialCostKey(config: RegionalConfig, costType: string, stationName = ""): string {
  return costType === "大工业电价" ? `${industrialRegion(config, stationName)}大工业电价` : costType;
}

export function monthlyCostCandidates<T>(own: MonthlyPrices<T>, shared: MonthlyPrices<T>, year: number, month: number, type: string, config: RegionalConfig, stationName = ""): (T | undefined)[] {
  const ym = `${year}-${month}`, m = String(month);
  const key = industrialCostKey(config, type, stationName);
  if (type !== "大工业电价") return [own[ym]?.[key], own[m]?.[key], shared[ym]?.[key], shared[m]?.[key]];
  if (key === "广东大工业电价") return [own[ym]?.[key], shared[ym]?.[key], own[ym]?.[type], own[m]?.[key], shared[m]?.[key], own[m]?.[type]];
  return [own[ym]?.[key], shared[ym]?.[key], own[ym]?.[type], shared[ym]?.[type], own[m]?.[key], shared[m]?.[key], own[m]?.[type], shared[m]?.[type]];
}
