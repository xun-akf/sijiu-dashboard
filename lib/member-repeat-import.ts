import { weekLabelFromDateUtc } from "@/lib/weekly-period.mjs";

export type RepeatMode = "all" | "fast" | "slow";
export type RepeatMetrics = { repeat: number | null; returning: number | null; energy: number | null; coverage: number | null; orders: number; members: number };
export type RepeatData = { stations: string[]; scopes: Record<string, { stations: string[]; modes: Record<RepeatMode, Record<string, RepeatMetrics>> }> };
export type ExcelSheet = { name: string; rows: Record<string, string>[] };

const aliases: Record<string, string> = {
  "蔚景云黄埔鱼珠智谷充电站": "黄埔鱼珠智谷充电站",
  "蔚景云雅悦蓝天酒店超充站": "雅悦蓝天酒店超充站",
  "蔚景云雅悦蓝天酒店慢充站（地下室负二）": "雅悦蓝天酒店慢充站（地下室负二）",
  "蔚景云汉城酒店充电站": "蔚景云汉诚酒店充电站",
  "彩虹市场慢充站(充电免停24小时)": "彩虹市场慢充站(充电免停15小时)",
  "蔚景云麦子酒店快充站": "蔚景云麦子酒店充电站",
  "佛山创雄华府充电站": "麦电-佛山创雄华府充电站",
};
const normalize = (name: string) => name.replace(/[\s（）()·—_\-]/g, "").toLowerCase();
const dateValue = (value: string) => {
  if (/^\d{5}(?:\.\d+)?$/.test(value)) return new Date((Number(value) - 25569) * 86400000);
  return new Date(value.replace(/\//g, "-").replace(" ", "T") + (/Z|[+-]\d\d:\d\d$/.test(value) ? "" : "Z"));
};
type Order = { week: string; station: string; member: string | null; energy: number; mode: RepeatMode };

export function analyzeRepeatWorkbook(sheets: ExcelSheet[], previous: RepeatData, stationOperators: Record<string, string>) {
  const next: RepeatData = structuredClone(previous);
  const blankModes = () => ({ all: {}, fast: {}, slow: {} }) as Record<RepeatMode, Record<string, RepeatMetrics>>;
  for (const [name, operator] of Object.entries(stationOperators)) {
    if (!next.stations.includes(name)) next.stations.push(name);
    if (!next.scopes[name]) next.scopes[name] = { stations: [name], modes: blankModes() };
    if (!next.scopes[operator]) next.scopes[operator] = { stations: [], modes: blankModes() };
    if (!next.scopes[operator].stations.includes(name)) next.scopes[operator].stations.push(name);
    if (!next.scopes["全部运营商"].stations.includes(name)) next.scopes["全部运营商"].stations.push(name);
  }
  const known = new Map(next.stations.map((name) => [normalize(name), name]));
  const orders: Order[] = [], dates = new Map<string, Set<string>>(), unmatched = new Set<string>();
  let rejected = 0;
  for (const sheet of sheets) {
    const header = sheet.rows.findIndex((row) => Object.values(row).includes("服务交易号") && Object.values(row).includes("会员手机"));
    if (header < 0) continue;
    const columns = Object.fromEntries(Object.entries(sheet.rows[header]).map(([col, name]) => [name, col]));
    for (const required of ["充电站名称", "充电开始时间", "服务进程", "充电总电量", "充电模式", "会员手机"])
      if (!columns[required]) throw new Error(`订单表缺少「${required}」列`);
    for (const row of sheet.rows.slice(header + 1)) {
      const get = (name: string) => (row[columns[name]] || "").trim();
      const started = dateValue(get("充电开始时间"));
      if (Number.isNaN(started.getTime())) { rejected++; continue; }
      const week = weekLabelFromDateUtc(started);
      if (get("服务进程") !== "已完成" || !(Number(get("充电总电量")) > 0)) { rejected++; continue; }
      const raw = get("充电站名称");
      const station = known.get(normalize(aliases[raw] || raw));
      if (!station) { unmatched.add(raw); continue; }
      const phone = get("会员手机");
      const mode = get("充电模式") === "直流" ? "fast" : get("充电模式") === "交流" ? "slow" : "all";
      const day = started.toISOString().slice(0, 10);
      if (!dates.has(week)) dates.set(week, new Set());
      dates.get(week)!.add(day);
      orders.push({ week, station, member: /^1[3-9]\d{9}$/.test(phone) ? phone : null, energy: Number(get("充电总电量")), mode });
    }
  }
  if (!orders.length) throw new Error("未识别到可匹配场站的有效订单");
  const weeks = [...dates].filter(([, days]) => days.size === 7).map(([week]) => week).sort();
  if (!weeks.length) throw new Error("文件未覆盖完整的周日到周六，请上传整周订单明细");
  const summary: Record<string, RepeatMetrics> = {};
  for (const [scopeName, scope] of Object.entries(next.scopes)) {
    const included = new Set(scope.stations);
    for (const mode of ["all", "fast", "slow"] as const) {
      const selected = orders.filter((order) => included.has(order.station) && (mode === "all" || order.mode === mode));
      for (const week of weeks) {
        const current = selected.filter((order) => order.week === week);
        const byMember = new Map<string, { count: number; energy: number }>();
        for (const order of current) if (order.member) {
          const entry = byMember.get(order.member) || { count: 0, energy: 0 };
          entry.count++; entry.energy += order.energy; byMember.set(order.member, entry);
        }
        const day = [...dates.get(week)!].sort()[0];
        const previousDay = new Date(`${day}T00:00:00Z`); previousDay.setUTCDate(previousDay.getUTCDate() - 7);
        const previousWeek = weekLabelFromDateUtc(previousDay);
        const hasPredecessor = weeks.includes(previousWeek);
        const preceding = new Set(selected.filter((order) => order.week === previousWeek && order.member).map((order) => order.member!));
        const repeaters = [...byMember.values()].filter((entry) => entry.count >= 2);
        const total = current.reduce((sum, order) => sum + order.energy, 0);
        const metrics: RepeatMetrics = {
          repeat: byMember.size ? repeaters.length / byMember.size : null,
          returning: hasPredecessor && preceding.size ? [...byMember.keys()].filter((member) => preceding.has(member)).length / preceding.size : null,
          energy: total ? repeaters.reduce((sum, entry) => sum + entry.energy, 0) / total : null,
          coverage: current.length ? current.filter((order) => order.member).length / current.length : null,
          orders: current.length, members: byMember.size,
        };
        scope.modes[mode][week] = metrics;
        if (scopeName === "全部运营商" && mode === "all") summary[week] = metrics;
      }
    }
  }
  return { next, weeks, summary, unmatched: [...unmatched], rejected,
    matchedOrders: orders.filter((order) => weeks.includes(order.week)).length,
    ignoredPartial: orders.filter((order) => !weeks.includes(order.week)).length };
}
