import { monthlyCostCandidates } from "./industrial-cost";
export type TouKey = "peak" | "high" | "flat" | "valley";
export type TouPrice = Record<TouKey, string>;

const emptyPrice = (): TouPrice => ({ peak: "", high: "", flat: "", valley: "" });
const parts = (week: string) => {
  const match = week.replace(/\s/g, "").match(/^(?:(\d{4})年)?(\d{1,2})月(?:第)?(\d+)周$/);
  return { year: Number(match?.[1] || 2026), month: Number(match?.[2] || 0), week: Number(match?.[3] || 0) };
};
const order = (week: string) => { const value = parts(week); return value.year * 1000 + value.month * 10 + value.week; };

export function resolveWeeklyPrice(json: string, week: string): TouPrice {
  let prices: Record<string, TouPrice> = {};
  try { prices = json ? JSON.parse(json) : {}; } catch { return emptyPrice(); }
  const short = week.replace(/^\d{4}年/, "");
  if (prices[week]) return { ...emptyPrice(), ...prices[week] };
  if (prices[short]) return { ...emptyPrice(), ...prices[short] };
  const target = order(week);
  const prior = Object.keys(prices)
    .filter((key) => order(key) <= target)
    .sort((a, b) => order(b) - order(a))[0];
  return prior ? { ...emptyPrice(), ...prices[prior] } : emptyPrice();
}

/** Weekly versions become effective on the Sunday of the reporting week,
 * except month week 1, whose monthly change starts on the first calendar day. */
export function priceEffectiveDate(key: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  const p = parts(key);
  if (!p.month || !p.week) return "";
  const first = new Date(Date.UTC(p.year, p.month - 1, 1));
  const wednesday = 1 + (3 - first.getUTCDay() + 7) % 7 + (p.week - 1) * 7;
  const day = p.week === 1 ? 1 : wednesday - 3;
  return new Date(Date.UTC(p.year, p.month - 1, day)).toISOString().slice(0, 10);
}

export function resolveDailyPrice(json: string, date: string): TouPrice {
  let prices: Record<string, TouPrice>;
  try { prices = JSON.parse(json || "{}"); } catch { return emptyPrice(); }
  const key = Object.keys(prices).filter(key => priceEffectiveDate(key) && priceEffectiveDate(key) <= date)
    .sort((a,b) => priceEffectiveDate(b).localeCompare(priceEffectiveDate(a)) || b.localeCompare(a))[0];
  return key ? { ...emptyPrice(), ...prices[key] } : emptyPrice();
}

export function normalizeTouPrice(price: TouPrice): TouPrice {
  return {
    ...price,
    peak: price.peak || price.high,
    high: price.high || price.peak,
  };
}

export type EnergyRecord = { week: string; date?: string; charge?: number | null; peak?: number | null; high?: number | null; flat?: number | null; valley?: number | null; weeklySegments?: EnergyRecord[] };
/** Use the confirmed TOU buckets as the weekly total when every bucket is present. */
export function normalizeTouEnergy<T extends EnergyRecord>(record: T): T {
  const keys: TouKey[] = ["peak", "high", "flat", "valley"];
  if (!keys.every((key) => typeof record[key] === "number" && Number.isFinite(record[key]))) return record;
  const charge = keys.reduce((sum, key) => sum + Number(record[key]), 0);
  return { ...record, charge,
    ...(record.weeklySegments ? { weeklySegments: record.weeklySegments.map((segment) => normalizeTouEnergy(segment)) } : {}),
  } as T;
}
export type MetricConfig = {
  guns?: string;
  billingType?: string; purchaseCostType?: string; costRegion?: string; location?: string; unifiedPrice?: string; servicePricesJson?: string;
  externalPricesJson?: string; marketPricesByPlatformJson?: string; settlementTotalPricesJson?: string;
  electricityPricesJson?: string; monthlyCostsJson?: string; gridFeesJson?: string;
};
type OperatingMetrics = {
  service: TouPrice; electricity: TouPrice; cost: TouPrice; gridFee: number;
  periodService: Record<TouKey, number | null>; periodProfit: Record<TouKey, number | null>;
  serviceRevenue: number | null; electricityRevenue: number | null; profit: number | null;
  servicePerKwh: number | null; electricityProfitPerKwh: number | null;
};

function parseMonthly<T>(json?: string): Record<string, T> {
  try { return json ? JSON.parse(json) as Record<string, T> : {}; } catch { return {}; }
}

export function resolveMonthlyCost(config: MetricConfig, monthly: MetricConfig, year: number, month: number, costType: string): TouPrice {
  const own = parseMonthly<Record<string, TouPrice>>(config.monthlyCostsJson);
  const shared = parseMonthly<Record<string, TouPrice>>(monthly.monthlyCostsJson);
  const yearMonth = `${year}-${month}`;
  const stationMonth = own[yearMonth]?.[costType];
  const sharedMonth = shared[yearMonth]?.[costType];
  // A copied station template can duplicate the high price into peak.
  // Match the other three periods before using the corrected shared peak.
  const copiedPeak = costType === "大工业电价" && stationMonth && sharedMonth
    && (["high", "flat", "valley"] as const).every((key) => stationMonth[key] === sharedMonth[key])
    && stationMonth.peak !== sharedMonth.peak;
  // The shared industrial price can correct an old station template. A station's
  // contracted electricity cost is specific to that station and must win.
  const candidates = monthlyCostCandidates(own, shared, year, month, costType, config);
  return (copiedPeak && !config.costRegion && !shared[yearMonth]?.["四川大工业电价"] ? sharedMonth : undefined) ?? candidates.find((price) => price != null) ?? emptyPrice();
}

export function resolveFixedCost(config: MetricConfig, year: number, month: number): TouPrice {
  const own = parseMonthly<Record<string, TouPrice>>(config.monthlyCostsJson);
  const override = own[`${year}-${month}`]?.["一口价"];
  return override ?? Object.fromEntries((["peak", "high", "flat", "valley"] as TouKey[]).map((key) => [key, config.unifiedPrice || ""])) as TouPrice;
}

export function resolveMonthlyGridFee(config: MetricConfig, monthly: MetricConfig, year: number, month: number): number {
  // Contracted sale-price stations stopped paying the pass-through grid fee in September 2026.
  // Older station templates still contain a monthly fee; respect the effective date.
  if (year > 2026 || (year === 2026 && month >= 9)) return 0;
  const own = parseMonthly<string>(config.gridFeesJson);
  const shared = parseMonthly<string>(monthly.gridFeesJson);
  return Number(own[`${year}-${month}`] ?? shared[`${year}-${month}`] ?? own[String(month)] ?? shared[String(month)] ?? 0);
}

export function missingMetricConfigs(week: string, config: MetricConfig, monthly: MetricConfig): string[] {
  const keys: TouKey[] = ["peak", "high", "flat", "valley"];
  const service = normalizeTouPrice(resolveWeeklyPrice(config.servicePricesJson || "", week));
  const electricity = normalizeTouPrice(resolveWeeklyPrice(config.electricityPricesJson || "", week));
  const settlementTotal = normalizeTouPrice(resolveWeeklyPrice(config.settlementTotalPricesJson || "", week));
  const weekPart = parts(week);
  const costType = config.purchaseCostType || config.billingType || "大工业电价";
  const rawCost = costType === "一口价"
    ? resolveFixedCost(config, weekPart.year, weekPart.month)
    : resolveMonthlyCost(config, monthly, weekPart.year, weekPart.month, costType);
  const cost = normalizeTouPrice({ ...emptyPrice(), ...rawCost });
  const valid = (price: TouPrice) => keys.every((key) => price[key] !== "" && Number.isFinite(Number(price[key])));
  return [
    ...(!valid(service) ? ["服务费价格"] : []),
    ...(!(valid(electricity) || valid(settlementTotal) && valid(service)) ? ["结算售电价格"] : []),
    ...(!valid(cost) ? [costType === "一口价" ? "一口价成本" : `${costType}成本`] : []),
  ];
}

export function hasMismatchedWeeklySegments(record: EnergyRecord): boolean {
  if (!record.weeklySegments?.length) return false;
  return (["peak", "high", "flat", "valley"] as const).some(key =>
    record[key] != null && Math.abs(Number(record[key]) - record.weeklySegments!.reduce((sum, segment) => sum + Number(segment[key] || 0), 0)) > 0.02
  ) || (record.charge != null && Math.abs(Number(record.charge) - record.weeklySegments.reduce((sum, segment) =>
    sum + Number(segment.charge ?? (Number(segment.peak || 0) + Number(segment.high || 0) + Number(segment.flat || 0) + Number(segment.valley || 0))), 0)) > 0.02);
}

export function calculateOperatingMetrics(record: EnergyRecord, config: MetricConfig, monthly: MetricConfig, costPeriod?: { year: number; month: number }): OperatingMetrics {
  const keys: TouKey[] = ["peak", "high", "flat", "valley"];
  if (hasMismatchedWeeklySegments(record)) {
    const months = new Set(record.weeklySegments!.map(item => item.date?.slice(0, 7)).filter(Boolean));
    if (months.size > 1) throw new Error("跨月日明细与周电量不一致，请补齐每日电量后核算");
    record = { ...record, weeklySegments: undefined };
  }
  if (record.weeklySegments?.length) {
    const segments = record.weeklySegments.map((item) => calculateOperatingMetrics({ ...item, weeklySegments: undefined }, config, monthly));
    const sumNullable = (values: (number | null)[]) => values.every((value) => value != null)
      ? values.reduce<number>((sum, value) => sum + Number(value), 0) : null;
    const periodService = Object.fromEntries(keys.map((key) => [key, sumNullable(segments.map((item) => item.periodService[key]))])) as Record<TouKey, number | null>;
    const periodProfit = Object.fromEntries(keys.map((key) => [key, sumNullable(segments.map((item) => item.periodProfit[key]))])) as Record<TouKey, number | null>;
    const serviceRevenue = sumNullable(segments.map((item) => item.serviceRevenue));
    const electricityRevenue = sumNullable(segments.map((item) => item.electricityRevenue));
    const profit = sumNullable(segments.map((item) => item.profit));
    const charge = Number(record.charge || 0);
    return { ...segments[0], periodService, periodProfit, serviceRevenue, electricityRevenue, profit,
      servicePerKwh: charge && serviceRevenue != null ? serviceRevenue / charge : null,
      electricityProfitPerKwh: charge && profit != null && serviceRevenue != null ? (profit - serviceRevenue) / charge : null };
  }
  const service = normalizeTouPrice((record.date ? resolveDailyPrice(config.servicePricesJson || "", record.date) : resolveWeeklyPrice(config.servicePricesJson || "", record.week)));
  const electricity = normalizeTouPrice((record.date ? resolveDailyPrice(config.electricityPricesJson || "", record.date) : resolveWeeklyPrice(config.electricityPricesJson || "", record.week)));
  const settlementTotal = normalizeTouPrice((record.date ? resolveDailyPrice(config.settlementTotalPricesJson || "", record.date) : resolveWeeklyPrice(config.settlementTotalPricesJson || "", record.week)));
  const weekPart = costPeriod ?? (record.date ? {year: Number(record.date.slice(0,4)), month: Number(record.date.slice(5,7))} : parts(record.week));
  const costType = config.purchaseCostType || config.billingType || "大工业电价";
  const rawCost = costType === "一口价"
    ? resolveFixedCost(config, weekPart.year, weekPart.month)
    : resolveMonthlyCost(config, monthly, weekPart.year, weekPart.month, costType);
  const cost = normalizeTouPrice({ ...emptyPrice(), ...rawCost });
  const values = Object.fromEntries(keys.map((key) => [key, Number(record[key] || 0)])) as Record<TouKey, number>;
  const valid = (price: TouPrice) => keys.every((key) => price[key] !== "" && Number.isFinite(Number(price[key])));
  const gridFee = costType === "售电价" ? resolveMonthlyGridFee(config, monthly, weekPart.year, weekPart.month) : 0;
  // Market display prices must never enter operating revenue or gross profit.
  const periodService = Object.fromEntries(keys.map((key) => [key, valid(service) ? values[key] * Number(service[key]) : null])) as Record<TouKey, number | null>;
  const periodElectricityRevenue = Object.fromEntries(keys.map((key) => [key, !valid(electricity) && valid(settlementTotal) && valid(service)
    ? values[key] * (Number(settlementTotal[key]) - Number(service[key]))
    : valid(electricity) ? values[key] * Number(electricity[key]) : null])) as Record<TouKey, number | null>;
  const periodProfit = Object.fromEntries(keys.map((key) => [key,
    valid(service) && (valid(settlementTotal) || valid(electricity)) && valid(cost)
      ? values[key] * ((valid(electricity) ? Number(service[key]) + Number(electricity[key]) : Number(settlementTotal[key])) - Number(cost[key]) - gridFee)
      : null,
  ])) as Record<TouKey, number | null>;
  const sum = (source: Record<TouKey, number | null>) => valid(service) && keys.every((key) => source[key] != null)
    ? keys.reduce((total, key) => total + Number(source[key]), 0) : null;
  const serviceRevenue = sum(periodService);
  const electricityRevenue = keys.every((key) => periodElectricityRevenue[key] != null)
    ? keys.reduce((total, key) => total + Number(periodElectricityRevenue[key]), 0) : null;
  const profit = keys.every((key) => periodProfit[key] != null)
    ? keys.reduce((total, key) => total + Number(periodProfit[key]), 0) : null;
  const charge = Number(record.charge || 0);
  return { service, electricity, cost, gridFee, periodService, periodProfit, serviceRevenue, electricityRevenue, profit,
    servicePerKwh: charge && serviceRevenue != null ? serviceRevenue / charge : null,
    electricityProfitPerKwh: charge && profit != null && serviceRevenue != null ? (profit - serviceRevenue) / charge : null };
}

type DashboardRecord = EnergyRecord & Record<string, unknown>;
export function calculateHistoricalModeDay(record: {date:string;charge:number;peak:number|null;high:number|null;flat:number|null;valley:number|null}, config:MetricConfig, monthly:MetricConfig) {
  if ([record.peak,record.high,record.flat,record.valley].some(x=>x==null)) return {electricityRevenue:null,serviceRevenue:null,profit:null};
  const date=new Date(record.date+'T00:00:00Z');
  const wednesday=new Date(date);
  wednesday.setUTCDate(date.getUTCDate()-date.getUTCDay()+3);
  const first=new Date(Date.UTC(wednesday.getUTCFullYear(),wednesday.getUTCMonth(),1));
  const firstWednesday=1+(3-first.getUTCDay()+7)%7;
  const ordinal=1+Math.floor((wednesday.getUTCDate()-firstWednesday)/7);
  const week=`${wednesday.getUTCFullYear()}年${wednesday.getUTCMonth()+1}月${ordinal}周`;
  const result=calculateOperatingMetrics({...record,week},config,monthly,{year:date.getUTCFullYear(),month:date.getUTCMonth()+1});
  return {electricityRevenue:result.electricityRevenue,serviceRevenue:result.serviceRevenue,profit:result.profit};
}
type DashboardStation = { name?: unknown; records?: unknown } & Record<string, unknown>;

export function recalculateLatestDashboardWeek(input: unknown, rawConfigs: unknown): unknown {
  if (!Array.isArray(input) || !rawConfigs || typeof rawConfigs !== "object" || Array.isArray(rawConfigs)) return input;
  const configs = rawConfigs as Record<string, MetricConfig>;
  const weekOrder = (week: string) => order(week);
  const allWeeks = input.flatMap((station) => {
    const records = Array.isArray((station as DashboardStation)?.records) ? (station as DashboardStation).records as DashboardRecord[] : [];
    return records.map((record) => String(record.week || "")).filter(Boolean);
  });
  const latestWeek = allWeeks.sort((a, b) => weekOrder(a) - weekOrder(b)).at(-1);
  if (!latestWeek) return input;
  return input.map((rawStation) => {
    const station = rawStation as DashboardStation;
    const stationName = String(station.name || "");
    const records = Array.isArray(station.records) ? (station.records as DashboardRecord[]).map((record) => ({ ...record })) : [];
    const index = records.findIndex((record) => record.week === latestWeek);
    if (index < 0) return { ...station, records };
    const current = normalizeTouEnergy(records[index]);
    records[index] = current;
    const stationConfig = configs[stationName] || {};
    const metrics = calculateOperatingMetrics(current, stationConfig, configs.__monthly__ || {});
    if (Number(stationConfig.guns) > 0) current.guns = Number(stationConfig.guns);
    if (metrics.serviceRevenue != null) {
      records[index] = {
        ...current,
        peakServiceRevenue: metrics.periodService.peak,
        highServiceRevenue: metrics.periodService.high,
        flatServiceRevenue: metrics.periodService.flat,
        valleyServiceRevenue: metrics.periodService.valley,
        electricityRevenue: metrics.electricityRevenue,
        serviceRevenue: metrics.serviceRevenue,
        profit: metrics.profit,
        servicePerKwh: metrics.servicePerKwh,
        electricityProfitPerKwh: metrics.electricityProfitPerKwh,
      };
    }
    const previous = records[index - 1];
    const charge = Number(records[index].charge);
    const previousCharge = Number(previous?.charge);
    const serviceRevenue = Number(records[index].serviceRevenue);
    const previousServiceRevenue = Number(previous?.serviceRevenue);
    records[index].chargeChange = Number.isFinite(charge) && Number.isFinite(previousCharge) && previousCharge !== 0 ? charge / previousCharge - 1 : null;
    records[index].serviceChange = Number.isFinite(serviceRevenue) && Number.isFinite(previousServiceRevenue) && previousServiceRevenue !== 0 ? serviceRevenue / previousServiceRevenue - 1 : null;
    return { ...station, records };
  });
}

/** Reprice only affected station records from a new effective week onward. */
export function recalculateStationPricesFromWeek<T extends { name: string; records: Array<EnergyRecord & Record<string, unknown>> }>(
  stations: T[], configs: Record<string, MetricConfig>, names: ReadonlySet<string>, effectiveWeek: string,
): T[] {
  return stations.map((station) => {
    if (!names.has(station.name)) return station;
    const config = configs[station.name] || {};
    return { ...station, records: station.records.map((record) => {
      if (order(record.week) < order(effectiveWeek)) return record;
      const metrics = calculateOperatingMetrics(record, config, configs.__monthly__ || {});
      return { ...record,
        peakServiceRevenue: metrics.periodService.peak, highServiceRevenue: metrics.periodService.high,
        flatServiceRevenue: metrics.periodService.flat, valleyServiceRevenue: metrics.periodService.valley,
        peakProfit: metrics.periodProfit.peak, highProfit: metrics.periodProfit.high,
        flatProfit: metrics.periodProfit.flat, valleyProfit: metrics.periodProfit.valley,
        electricityRevenue: metrics.electricityRevenue, serviceRevenue: metrics.serviceRevenue,
        profit: metrics.profit, servicePerKwh: metrics.servicePerKwh,
        electricityProfitPerKwh: metrics.electricityProfitPerKwh,
      };
    }) } as T;
  });
}

/** Recalculate changed effective rates only; preserve actual revenues on cost-only edits. */
export function recalculateChangedConfigurations<T extends { name: string; records: Array<EnergyRecord & Record<string, unknown>> }>(
  stations:T[], previous:Record<string,MetricConfig>, next:Record<string,MetricConfig>,
):T[] {
  const keys:TouKey[]=["peak","high","flat","valley"];
  // Notes, analysis and other display edits cannot change accounting.
  // Compare rate inputs once per station before parsing every historical week.
  const accountingFields: (keyof MetricConfig)[] = [
    "billingType", "purchaseCostType", "costRegion", "unifiedPrice",
    "servicePricesJson", "settlementTotalPricesJson", "electricityPricesJson",
    "monthlyCostsJson", "gridFeesJson",
  ];
  const sameAccounting = (a: MetricConfig = {}, b: MetricConfig = {}) =>
    accountingFields.every(key => (a[key] || "") === (b[key] || ""));
  const monthlyUnchanged = sameAccounting(previous.__monthly__, next.__monthly__);
  return stations.map(station=>{
    if (monthlyUnchanged && sameAccounting(previous[station.name], next[station.name])) return station;
    let changed=false;
    const records=station.records.map(record=>{
      if (hasMismatchedWeeklySegments(record) && new Set(record.weeklySegments!.map(s=>s.date?.slice(0,7)).filter(Boolean)).size > 1) {
        const affected = record.weeklySegments!.some(day => {
          const a = calculateOperatingMetrics(day,previous[station.name]||{},previous.__monthly__||{});
          const b = calculateOperatingMetrics(day,next[station.name]||{},next.__monthly__||{});
          return JSON.stringify([a.service,a.electricity,a.cost,a.gridFee,a.profit]) !== JSON.stringify([b.service,b.electricity,b.cost,b.gridFee,b.profit]);
        });
        if (!affected) return record;
        throw new Error(station.name+" · "+record.week+" 跨月日明细不一致，请补齐后调价");
      }
      const before=calculateOperatingMetrics(record,previous[station.name]||{},previous.__monthly__||{});
      const after=calculateOperatingMetrics(record,next[station.name]||{},next.__monthly__||{});
      const rateFields=["serviceRevenue","electricityRevenue","profit"] as const;
      if(rateFields.every(k=>before[k]===after[k]))return record;
      changed=true;
      const revenueChanged=before.serviceRevenue!==after.serviceRevenue || before.electricityRevenue!==after.electricityRevenue;
      if(after.profit==null || after.serviceRevenue==null || after.electricityRevenue==null)
        throw new Error(station.name+" · "+record.week+" 缺少完整核算价格，未保存");
      const result={...record};
      if(revenueChanged){
        result.serviceRevenue=after.serviceRevenue;result.electricityRevenue=after.electricityRevenue;
        result.profit=after.profit;
        for(const key of keys){result[key+"ServiceRevenue"]=after.periodService[key];result[key+"Profit"]=after.periodProfit[key];}
      }else{
        const cost = after.serviceRevenue + after.electricityRevenue - after.profit;
        result.profit = record.serviceRevenue != null && record.electricityRevenue != null
          ? Number(record.serviceRevenue) + Number(record.electricityRevenue) - cost : after.profit;
        for(const key of keys)result[key+"Profit"]=record[key+"ServiceRevenue"]!=null
          ? Number(after.periodProfit[key])+Number(record[key+"ServiceRevenue"])-Number(after.periodService[key])
          : after.periodProfit[key];
      }
      const charge=Number(record.charge||0);
      result.servicePerKwh=charge?Number(result.serviceRevenue)/charge:null;
      result.electricityProfitPerKwh=charge?(Number(result.profit)-Number(result.serviceRevenue))/charge:null;
      return result;
    });
    if(!changed)return station;
    return {...station,records:records.map((r,i)=>{
      const p=records[i-1];
      const ratio=(k:string)=>p?.[k]!=null && Number(p[k])!==0 && r[k]!=null?Number(r[k])/Number(p[k])-1:null;
      return {...r,chargeChange:ratio("charge"),serviceChange:ratio("serviceRevenue")};
    })};
  });
}
