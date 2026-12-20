"use client";
import "./diagnosis.css";
import "./charging-mode.css";
import { calculateDiscountedPeriods, deriveActivityComponents } from "./market-discount";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { strFromU8, unzipSync } from "fflate";
import {
  Activity,
  BatteryCharging,
  Building2,
  ChevronDown,
  CircleDollarSign,
  Download,
  Gauge,
  LayoutDashboard,
  MapPin,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import data from "./dashboard-data.json";
import { MemberRepeatAnalysis } from "@/components/member-repeat-analysis";
import { analyzeRepeatWorkbook, type RepeatData, type RepeatMetrics } from "@/lib/member-repeat-import";
import { readRepeatWorkbook } from "@/lib/repeat-workbook-reader.mjs";
import { subscribeToDashboardChanges } from "@/lib/dashboard-realtime";
import { parseImportNumber, validateDashboardData, type ValidationReport } from "@/lib/import-validation";
import { weekLabelFromDateUtc } from "@/lib/weekly-period.mjs";
import { matchStationNames, type StationMatch } from "@/lib/station-matching";
import { parseStationDetailRows } from "@/lib/station-profile-import.mjs";
import { parseExternalPriceRows } from "@/lib/external-price-import.mjs";
import { calculateOperatingMetrics, missingMetricConfigs, normalizeTouEnergy, recalculateStationPricesFromWeek, resolveFixedCost, resolveMonthlyCost, resolveWeeklyPrice, type EnergyRecord } from "@/lib/operating-metrics";
import { industrialRegion } from "@/lib/industrial-cost";
import ChargingModePage from "@/components/charging-mode-page";
import PeriodViews from "@/components/period-views";
import { ModeImportPanel } from "@/components/mode-import-panel";
import { loadModeData } from "@/lib/mode-data";
import { sundaySaturdayRange } from "@/lib/charging-mode";
import stationCatalog from "@/data/station-catalog-20261018.json";
import { operatorChoices, reportingStationNames, scopedStationNames, type StoredWeeklyResult } from "@/lib/weekly-display";
import { isAcceptanceDashboard } from "@/lib/site-state";
import { dashboardClient } from "@/lib/dashboard-browser";
import { withCompetitorWorkbook, competitorWorkbookVersion } from "@/lib/competitor-workbook";
import { compareCompetitorWeeks, competitorAdvantageChange, knownCompetitorDistance, numericPrice, pricePeriods, readCompetitorHistory, saveCompetitorWeek } from "@/lib/competitor-history";
import { competitorIdentity, mergeCompetitorWeek, parseCompetitorRows, proposeCompetitorMatches, weekFromCompetitorFilename, type ImportDecision } from "@/lib/competitor-import";
import { buildCompetitorOverview } from "@/lib/competitor-overview";
import { chartScale, visibleTrendCount } from "@/lib/chart-presentation.mjs";
import { comparableProfitTotals, comparableMetricTotals, metricChange } from "@/lib/comparable-profit";
// Keep overview and trend profit comparisons on the same filtered, common-basis period.

import { dashboardFetch, siteUrl } from "@/lib/dashboard-browser";
const isHistoricalActualWeek = (week: string) => weekOrderValue(week) <= weekOrderValue("2026年9月2周");
type R = {
  week: string;
  charge: number | null;
  chargeChange: number | null;
  serviceRevenue: number | null;
  peakServiceRevenue?: number | null;
  highServiceRevenue?: number | null;
  flatServiceRevenue?: number | null;
  valleyServiceRevenue?: number | null;
  peakProfit?: number | null;
  highProfit?: number | null;
  flatProfit?: number | null;
  valleyProfit?: number | null;
  electricityRevenue?: number | null;
  serviceChange: number | null;
  servicePerKwh: number | null;
  electricityProfitPerKwh: number | null;
  profit: number | null;
  partialProfit?: number | null;
  partialCharge?: number | null;
  peak: number | null;
  high: number | null;
  flat: number | null;
  valley: number | null;
  guns?: number | null;
  weeklySegments?: EnergyRecord[];
};
type S = { name: string; records: R[] };
type View = "overview" | "station" | "business" | "mode" | "config";
type AdminMeta = { lastModifiedAt: string | null; lastPublishedAt: string | null; publishStatus: "published" | "draft" };
type PartnerBrand = { operator?: string; operatorName?: string; reportName?: string };
const OperatorContext = createContext(false);
const removedStations = new Set([
  "蔚景云创新中心充电站",
  "蔚景云华阳物流园一期",
  "蔚景云华阳物流园二期",
  "蔚景云中和执法大队充电站",
  "蔚景云浮生半日闲清居充电站",
  "蔚景云迎宾路慢充站",
  "蔚景云阿嘎山居民宿充电站",
  "宜宾市生态环境局充电站",
]);
const baseStations = (data.stations as S[]).filter(
  (s) => !removedStations.has(s.name),
);
let stations = baseStations;
const num = (v: number | null | undefined) => v ?? 0,
  money = (v: number) =>
    `¥${v.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`,
  qty = (v: number) => v.toLocaleString("zh-CN", { maximumFractionDigits: 0 }),
  chartWan = (v: number) => `${Math.round(v).toLocaleString("zh-CN")}`,
  pct = (v: number | null) =>
    v == null ? "—" : `${v >= 0 ? "↑" : "↓"} ${Math.abs(v * 100).toFixed(1)}%`;
const importValue = (value: number | null | undefined) => value == null
  ? "—"
  : value.toLocaleString("zh-CN", { useGrouping: true, maximumFractionDigits: 12 });
const nav = [
  { id: "overview" as View, label: "运营总览", icon: LayoutDashboard },
  { id: "station" as View, label: "场站分析", icon: MapPin },
  { id: "business" as View, label: "趋势洞察", icon: Activity },
  { id: "mode" as View, label: "充电模式", icon: BatteryCharging },
  { id: "config" as View, label: "数据中心", icon: Settings2 },
];
type StationConfig = {
  operator: string;
  guns: string;
  billingType: string;
  purchaseCostType: string;
  costRegion: string;
  location: string;
  customers: string;
  weather: string;
  event: string;
  weatherByWeekJson: string;
  eventByWeekJson: string;
  industryPrice: string;
  salePrice: string;
  unifiedPrice: string;
  externalElectricity: string;
  externalService: string;
  weeklyPeak: string;
  weeklyHigh: string;
  weeklyFlat: string;
  weeklyValley: string;
  monthlyCostsJson: string;
  gridFeesJson: string;
  externalPricesJson: string;
  marketPricesByPlatformJson: string;
  ownOriginalPricesJson: string;
  ownOriginalServicePricesJson: string;
  marketActivityDiscountsJson: string;
  originalPriceObservedAtJson: string;
  settlementTotalPricesJson: string;
  electricityPricesJson: string;
  servicePricesJson: string;
  competitorsJson: string;
  competitorsByWeekJson: string;
  analysis: string;
  analysisByWeekJson: string;
  stationAliasesJson: string;
};
const emptyConfig: StationConfig = {
  operator: "",
  guns: "",
  billingType: "大工业电价",
  purchaseCostType: "",
  costRegion: "",
  location: "",
  customers: "",
  weather: "",
  event: "",
  weatherByWeekJson: "",
  eventByWeekJson: "",
  industryPrice: "",
  salePrice: "",
  unifiedPrice: "",
  externalElectricity: "",
  externalService: "",
  weeklyPeak: "",
  weeklyHigh: "",
  weeklyFlat: "",
  weeklyValley: "",
  monthlyCostsJson: "",
  gridFeesJson: "",
  externalPricesJson: "",
  marketPricesByPlatformJson: "",
  ownOriginalPricesJson: "",
  ownOriginalServicePricesJson: "",
  marketActivityDiscountsJson: "",
  originalPriceObservedAtJson: "",
  settlementTotalPricesJson: "",
  electricityPricesJson: "",
  servicePricesJson: "",
  competitorsJson: "",
  competitorsByWeekJson: "",
  analysis: "",
  analysisByWeekJson: "",
  stationAliasesJson: "",
};
type PeriodPrice = { peak: string; high: string; flat: string; valley: string };
const blankPrice = (): PeriodPrice => ({
  peak: "",
  high: "",
  flat: "",
  valley: "",
});
const safeJson = <T,>(value: string, fallback: T): T => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};
const externalNameKey = (name: string) => name.replace(/[\s\-—_（）()【】\[\]·]/g, "").toLowerCase();
const matchExternalPriceStation = (name: string, stations: S[], configs: Record<string, StationConfig>) =>
  stations.find((station) => [station.name, ...safeJson<string[]>(configs[station.name]?.stationAliasesJson, [])]
    .some((candidate) => externalNameKey(candidate) === externalNameKey(name)))?.name;
const weekOrderValue = (week: string) => {
  const match = week.replace(/\s/g, "").match(/^(?:(\d{4})年)?(\d{1,2})月(?:第)?(\d+)周$/);
  return Number(match?.[1] || 2026) * 1000 + Number(match?.[2] || 0) * 10 + Number(match?.[3] || 0);
};
const weekCache = new WeakMap<S[], string[]>();
const allWeeks = () => {
  let weeks = weekCache.get(stations);
  if (!weeks) {
    weeks = [...new Set(stations.flatMap((station) => station.records.map((record) => record.week)))]
      .sort((left, right) => weekOrderValue(left) - weekOrderValue(right));
    weekCache.set(stations, weeks);
  }
  return weeks;
};
const recordAt = (station: S, index: number) => station.records.find((record) => record.week === allWeeks()[index]);
const round3 = (value: number | null | undefined) =>
  value == null ? null : Number(value.toFixed(3));
const weekParts = (week: string) => {
  const match = week.replace(/\s/g, "").match(/^(?:(\d{4})年)?(\d{1,2})月(?:第)?(\d+)周$/);
  return {
    year: Number(match?.[1] || 2026),
    month: Number(match?.[2] || 0),
    week: Number(match?.[3] || 0),
  };
};
const weekDateRange = (label: string): string => {
  const match = label.replace(/\s/g, "").match(/^(\d{4})年(\d{1,2})月(?:第)?(\d+)周$/);
  if (!match) return "";
  const year = Number(match[1]), month = Number(match[2]), ordinal = Number(match[3]);
  if (month < 1 || month > 12 || ordinal < 1 || ordinal > 5) return "";
  const wednesday = new Date(Date.UTC(year, month - 1, 1 + 7 * (ordinal - 1)));
  wednesday.setUTCDate(wednesday.getUTCDate() + (3 - wednesday.getUTCDay() + 7) % 7);
  // Legacy labels can contain a fifth week even when the month has only four Wednesdays.
  // Keep the saved label but do not invent a range that overlaps the next month's week.
  if (wednesday.getUTCMonth() !== month - 1) return "";
  const sunday = new Date(wednesday);
  sunday.setUTCDate(wednesday.getUTCDate() - 3);
  const saturday = new Date(sunday);
  saturday.setUTCDate(sunday.getUTCDate() + 6);
  const date = (value: Date) => `${value.getUTCMonth() + 1}.${value.getUTCDate()}`;
  return `${date(sunday)}–${date(saturday)}`;
};
const displayWeek = (label: string) => {
  const range = weekDateRange(label);
  return range ? `${label}（${range}）` : label;
};
const colIndex = (col: string) =>
  [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const DEFAULT_COSTS: Record<string, Record<string, PeriodPrice>> = {};
const DEFAULT_GRID_FEES: Record<string, string> = {};
let initialSharedConfigs: Record<string, StationConfig> | null = null;
function useConfigs() {
  const isOperator = useContext(OperatorContext);
  const [cfg, setCfg] = useState<Record<string, StationConfig>>(() =>
    initialSharedConfigs ? (isOperator ? withCompetitorWorkbook(initialSharedConfigs) : initialSharedConfigs) : {});
  const [loaded, setLoaded] = useState(Boolean(initialSharedConfigs));
  const lastLoadedConfig = useRef<string | null>(null);
  const savedConfig = useRef(cfg);
  const operatorDraft = useRef(isOperator);
  useEffect(() => {
    let live = true;
    const refresh = () => Promise.all([
      dashboardFetch("/api/access", { cache: "no-store" }),
      dashboardFetch("/api/dashboard-state", { cache: "no-store" }),
    ])
      .then(async ([access, response]) => {
        if (!response.ok) throw new Error("共享配置读取失败");
        operatorDraft.current = access.ok && (await access.json()).role === "operator";
        return response.json() as Promise<{ configs?: Record<string, StationConfig> }>;
      })
      .then((shared) => {
        if (live && shared.configs && Object.keys(shared.configs).length) {
          const configs = operatorDraft.current ? withCompetitorWorkbook(shared.configs) : shared.configs;
          const serialized = JSON.stringify(configs);
          if (serialized !== lastLoadedConfig.current) {
            lastLoadedConfig.current = serialized;
            savedConfig.current = configs;
            setCfg(configs);
          }
        }
        if (live) setLoaded(Boolean(shared.configs));
      })
      .catch((error) => {
        console.warn("暂时使用内置配置", error);
        if (live && !initialSharedConfigs) setLoaded(false);
      });
    if (!initialSharedConfigs) void refresh();
    const handleRealtimeChange = () => void refresh();
    const handleRemoteState = (event: Event) => {
      const configs = (event as CustomEvent<Record<string, StationConfig>>).detail;
      if (!configs) return;
      initialSharedConfigs = configs;
      const next = operatorDraft.current ? withCompetitorWorkbook(configs) : configs;
      const serialized = JSON.stringify(next);
      if (serialized !== lastLoadedConfig.current) {
        lastLoadedConfig.current = serialized;
        savedConfig.current = next;
        setCfg(next);
      }
      setLoaded(true);
    };
    window.addEventListener("dashboard-state-changed", handleRealtimeChange);
    window.addEventListener("dashboard-remote-configs", handleRemoteState);
    return () => {
      live = false;
      window.removeEventListener("dashboard-state-changed", handleRealtimeChange);
      window.removeEventListener("dashboard-remote-configs", handleRemoteState);
    };
  }, []);
  const update = (name: string, key: keyof StationConfig, value: string) =>
    setCfg((prev) => ({
      ...prev,
      [name]: { ...emptyConfig, ...prev[name], [key]: value },
    }));
  const save = async (nextCfg: Record<string, StationConfig> = cfg, stationData?: S[]) => {
    if (!loaded) throw new Error("价格成本配置仍在加载，请稍后再保存，避免覆盖现有配置");
    await saveDashboardPatch({ configs: nextCfg, ...(stationData ? { stationData } : {}) });
    savedConfig.current = nextCfg;
    setCfg(nextCfg);
    return true;
  };
  const reset = () => setCfg(savedConfig.current);
  return { cfg, update, save, loaded, reset };
}
async function saveDashboardPatch(patch: { stationData?: S[]; configs?: Record<string, StationConfig> }) {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    // The write observes this signal through its prerequisite read and commit.
    // Let it finish its independent receipt check if the response is lost.
    timeout = setTimeout(() => controller.abort(), 90000);
    const response = await dashboardFetch("/api/dashboard-state", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) {
      if (response.status === 401 || response.status === 403)
        throw new Error(body.error || "管理员登录已失效，请重新登录后再保存");
      throw new Error(body.error || `保存请求失败（HTTP ${response.status}）`);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw new Error("保存请求超时，请检查网络后重试；系统未确认写入成功");
    if (error instanceof TypeError)
      throw new Error("无法连接保存接口，请刷新页面确认登录状态和网络后重试");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
async function saveManualStationAnalysis(station: string, week: string, analysis: string) {
  const response = await dashboardFetch("/api/dashboard-state", { cache: "no-store" });
  if (!response.ok) throw new Error("无法读取最新配置，请刷新后重试");
  const shared = await response.json() as { configs?: Record<string, StationConfig> };
  if (!shared.configs) throw new Error("站点配置尚未加载，无法保存分析");
  const config = { ...emptyConfig, ...shared.configs[station] };
  const updatedConfigs = {
    ...shared.configs, [station]: withManualAnalysis(config, week, analysis),
  };
  await saveDashboardPatch({ configs: updatedConfigs });
  window.dispatchEvent(new CustomEvent("dashboard-remote-configs", { detail: updatedConfigs }));
  window.dispatchEvent(new Event("dashboard-state-changed"));
}
type CoreImportField = "station" | "period" | "peak" | "high" | "flat" | "valley" | "charge";
type ImportRecognition = {
  sheet: string;
  headerRow: number;
  fields: Record<CoreImportField, string>;
  ignoredColumns: string[];
};
type WorkbookParseResult = { parsed: S[]; recognition: ImportRecognition };

async function readWorkbookSheets(file: File) {
  let zip: Record<string, Uint8Array>;
  try { zip = unzipSync(new Uint8Array(await file.arrayBuffer())); }
  catch { throw new Error("无法读取 Excel，请上传 .xlsx 文件"); }
  const parser = new DOMParser();
  const shared = zip["xl/sharedStrings.xml"]
    ? [...parser.parseFromString(strFromU8(zip["xl/sharedStrings.xml"]), "text/xml").querySelectorAll("si")]
      .map((si) => [...si.querySelectorAll("t")].map((node) => node.textContent || "").join(""))
    : [];
  const sheets = Object.keys(zip).filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
    .sort((a, b) => Number(a.match(/sheet(\d+)/)?.[1]) - Number(b.match(/sheet(\d+)/)?.[1]))
    .map((path) => {
      const rows: Record<string, string>[] = [];
      parser.parseFromString(strFromU8(zip[path]), "text/xml").querySelectorAll("row").forEach((row) => {
        const values: Record<string, string> = {};
        row.querySelectorAll("c").forEach((cell) => {
          const col = (cell.getAttribute("r") || "").match(/[A-Z]+/)?.[0] || "";
          const raw = cell.querySelector("v")?.textContent || "";
          const inline = [...cell.querySelectorAll("is t")].map((node) => node.textContent || "").join("");
          values[col] = cell.getAttribute("t") === "s" && raw ? shared[Number(raw)] || "" : inline || raw;
        });
        rows.push(values);
      });
      return { name: path, rows };
    });
  return sheets;
}

async function parseCompetitorWorkbook(file: File) {
  return parseCompetitorRows(await readWorkbookSheets(file));
}

async function parseLegacyWeeklyWorkbook(file: File): Promise<S[]> {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer())),
    dec = (path: string) => strFromU8(zip[path]);
  if (!zip["xl/worksheets/sheet1.xml"]) throw new Error("未找到周报工作表");
  const parser = new DOMParser(),
    sharedDoc = parser.parseFromString(dec("xl/sharedStrings.xml"), "text/xml"),
    shared = [...sharedDoc.querySelectorAll("si")].map((si) =>
      [...si.querySelectorAll("t")].map((t) => t.textContent || "").join(""),
    );
  const sheet = parser.parseFromString(
      dec("xl/worksheets/sheet1.xml"),
      "text/xml",
    ),
    rows = new Map<number, Record<string, string>>();
  sheet.querySelectorAll("row").forEach((row) => {
    const values: Record<string, string> = {};
    row.querySelectorAll("c").forEach((cell) => {
      const ref = cell.getAttribute("r") || "",
        col = (ref.match(/[A-Z]+/) || [""])[0],
        raw = cell.querySelector("v")?.textContent || "",
        inline = cell.querySelector("is t")?.textContent || "";
      values[col] =
        cell.getAttribute("t") === "s" && raw
          ? shared[Number(raw)] || ""
          : inline || raw;
    });
    rows.set(Number(row.getAttribute("r")), values);
  });
  if (rows.get(1)?.A === "日期") {
    const aliases: Record<string, string> = {
        黄埔鱼珠智谷充电站: "蔚景云黄埔鱼珠智谷充电站",
        "麦电-佛山创雄华府充电站": "佛山创雄华府充电站",
        "阳充-天鹏酒店充电站": "阳充天鹏酒店充电站",
        雅悦蓝天酒店超充站: "蔚景云雅悦蓝天酒店超充站",
      },
      sum: Record<string, Record<string, number>> = {};
    rows.forEach((r, i) => {
      if (i === 1 || !r.B) return;
      const a = (sum[r.B] ??= {});
      for (const [key, col] of Object.entries({
        charge: "D",
        peak: "E",
        high: "F",
        flat: "G",
        valley: "H",
      }))
        a[key] = (a[key] || 0) + (Number(r[col]) || 0);
    });
    const nextWeek = "8月4周";
    return baseStations.map((station) => {
      const raw = sum[aliases[station.name] || station.name] || {},
        prev = station.records.at(-1)!,
        charge =
          (raw.peak || 0) +
          (raw.high || 0) +
          (raw.flat || 0) +
          (raw.valley || 0),
        record: R = {
          week: nextWeek,
          charge,
          chargeChange: num(prev.charge) ? charge / num(prev.charge) - 1 : null,
          serviceRevenue: null,
          serviceChange: null,
          servicePerKwh: null,
          electricityProfitPerKwh: null,
          profit: null,
          peak: raw.peak || 0,
          high: raw.high || 0,
          flat: raw.flat || 0,
          valley: raw.valley || 0,
        };
      return {
        ...station,
        records: [
          ...station.records.filter((r) => r.week !== nextWeek),
          record,
        ],
      };
    });
  }
  const weekPattern = /^(?:(\d{4})年)?(\d{1,2})月(?:第)?(\d+)周$/,
    headerRow = [...rows.entries()].map(([index, row]) => ({
      index,
      matches: Object.values(row).filter((text) => weekPattern.test(text.replace(/\s/g, ""))).length,
    })).sort((a, b) => b.matches - a.matches)[0]?.index || 1,
    weekByCol = new Map<string, string>();
  Object.entries(rows.get(headerRow) || {}).forEach(([col, text]) => {
      const clean = text.replace(/\s/g, ""),
        match = clean.match(weekPattern);
      if (match)
        weekByCol.set(col, `${match[1] ? `${match[1]}年` : ""}${Number(match[2])}月${Number(match[3])}周`);
    });
  const discovered = [...weekByCol.keys()].sort(
      (a, b) => colIndex(a) - colIndex(b),
    ),
    cols = discovered.length ? discovered : ["AK", "AL", "AM", "AN", "AO", "AP", "AQ", "AR"],
    rawWeeks = cols.map((col, i) => weekByCol.get(col) || data.weeks[i] || `第${i + 1}周`),
    months = rawWeeks.map((week) => weekParts(week).month),
    hasRollover = months.some((month, i) => i > 0 && month < months[i - 1]),
    weeks = rawWeeks.reduce<string[]>((result, week, i) => {
      const parts = weekParts(week);
      const previous = result[i - 1] ? weekParts(result[i - 1]) : null;
      const year = /^\d{4}年/.test(week)
        ? parts.year
        : previous && parts.month < previous.month
          ? previous.year + 1
          : previous?.year || (hasRollover ? 2025 : 2026);
      result.push(`${year}年${parts.month}月${parts.week}周`);
      return result;
    }, []),
    value = (r: number, c: string) => {
      const v = rows.get(r)?.[c];
      const parsed = Number(v);
      return v == null || v === "" || !Number.isFinite(parsed) ? null : parsed;
    },
    result: S[] = [];
  const stationStarts = [...rows.entries()].filter(([, row]) =>
    Object.values(row).some((value) => value.includes("总览")) && Boolean(row.A),
  ).map(([index]) => index);
  rows.forEach((row, start) => {
    if (
      row.A &&
      Object.values(row).some((value) => value.includes("总览")) &&
      !removedStations.has(
        row.A.replace(/\s*[（(]售电[）)]\s*/g, "")
          .replace(/\n/g, " ")
          .trim(),
      )
    ) {
      const name = row.A.replace(/\s*[（(]售电[）)]\s*/g, "")
        .replace(/\n/g, " ")
        .trim(),
        nextStart = stationStarts.find((index) => index > start) || start + 30,
        block = [...rows.entries()].filter(([index]) => index >= start && index < nextStart),
        findMetricRow = (patterns: RegExp[], fallback: number) => {
          const found = block.find(([, candidate]) => {
            const label = Object.values(candidate).slice(0, 8).join("").replace(/\s/g, "");
            return patterns.some((pattern) => pattern.test(label));
          });
          return found?.[0] ?? (fallback < 0 ? -1 : start + fallback);
        },
        metricRows = {
          peak: findMetricRow([/尖.*电量/, /尖时段/], 0),
          high: findMetricRow([/峰.*电量/, /峰时段/], 2),
          flat: findMetricRow([/平.*电量/, /平时段/], 4),
          valley: findMetricRow([/谷.*电量/, /谷时段/], 6),
          charge: findMetricRow([/总充电量/, /充电量合计/, /^充电量$/], 8),
        };
      result.push({
        name,
        records: cols.map((col, i) => ({
          week: weeks[i],
          peak: value(metricRows.peak, col),
          high: value(metricRows.high, col),
          flat: value(metricRows.flat, col),
          valley: value(metricRows.valley, col),
          charge: value(metricRows.charge, col),
          chargeChange: null,
          electricityRevenue: null,
          peakServiceRevenue: null,
          highServiceRevenue: null,
          flatServiceRevenue: null,
          valleyServiceRevenue: null,
          serviceRevenue: null,
          serviceChange: null,
          servicePerKwh: null,
          electricityProfitPerKwh: null,
          profit: null,
        })),
      });
    }
  });
  if (result.length < 1) throw new Error("没有识别到场站数据");
  return result;
}

const normalizeImportHeader = (value: string) => value
  .replace(/[\s\n\r_\-—/（）()【】\[\]]/g, "")
  .replace(/千瓦时|kwh|KWH|元|数值/g, "")
  .trim();
const importAliases: Record<CoreImportField, string[]> = {
  station: ["站点名称", "场站名称", "站场名称", "充电站名称", "站点", "场站", "站场"],
  period: ["周次", "周期", "数据周次", "统计周次", "日期", "数据日期", "统计日期", "时间"],
  peak: ["尖电量", "尖段电量", "尖时段电量", "尖充电量"],
  high: ["峰电量", "峰段电量", "峰时段电量", "峰充电量"],
  flat: ["平电量", "平段电量", "平时段电量", "平充电量"],
  valley: ["谷电量", "谷段电量", "谷时段电量", "谷充电量"],
  charge: ["总充电量", "充电量合计", "合计充电量", "总电量", "充电量"],
};
const importDate = (value: string) => {
  const clean = value.trim().replace(/\s/g, "");
  let date: Date | null = null;
  const serial = Number(clean);
  if (/^\d{5}(?:\.\d+)?$/.test(clean) && Number.isFinite(serial))
    date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
  else {
    const match = clean.match(/(20\d{2})[年/.\-](\d{1,2})[月/.\-](\d{1,2})/);
    if (match) date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  }
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
const importWeek = (value: string) => {
  const clean = value.trim().replace(/\s/g, "");
  const direct = clean.match(/^(?:(\d{4})年)?(\d{1,2})月(?:第)?(\d+)周$/);
  if (direct) return `${direct[1] || 2026}年${Number(direct[2])}月${Number(direct[3])}周`;
  const date = importDate(value);
  return date ? weekLabelFromDateUtc(date) : "";
};
const importCalendarWeek = (date: Date) => {
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate();
  const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return `${year}年${month}月${Math.floor((day + firstDay - 1) / 7) + 1}周`;
};

async function parseWeeklyWorkbook(file: File): Promise<WorkbookParseResult> {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer())), parser = new DOMParser();
  const sharedFile = zip["xl/sharedStrings.xml"];
  const shared = sharedFile
    ? [...parser.parseFromString(strFromU8(sharedFile), "text/xml").querySelectorAll("si")].map((si) => [...si.querySelectorAll("t")].map((t) => t.textContent || "").join(""))
    : [];
  const worksheets = Object.keys(zip).filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path)).sort();
  for (const [sheetIndex, path] of worksheets.entries()) {
    const rows = new Map<number, Record<string, string>>();
    parser.parseFromString(strFromU8(zip[path]), "text/xml").querySelectorAll("row").forEach((row) => {
      const values: Record<string, string> = {};
      row.querySelectorAll("c").forEach((cell) => {
        const ref = cell.getAttribute("r") || "", col = (ref.match(/[A-Z]+/) || [""])[0], raw = cell.querySelector("v")?.textContent || "", inline = [...cell.querySelectorAll("is t")].map((node) => node.textContent || "").join("");
        values[col] = cell.getAttribute("t") === "s" && raw ? shared[Number(raw)] || "" : inline || raw;
      });
      rows.set(Number(row.getAttribute("r")), values);
    });
    const candidates = [...rows.entries()].map(([rowNumber, row]) => {
      const mapped = {} as Partial<Record<CoreImportField, string>>;
      Object.entries(row).forEach(([col, label]) => {
        const normalized = normalizeImportHeader(label);
        (Object.keys(importAliases) as CoreImportField[]).forEach((field) => {
          if (!mapped[field] && importAliases[field].some((alias) => normalizeImportHeader(alias) === normalized)) mapped[field] = col;
        });
      });
      return { rowNumber, row, mapped, score: Object.keys(mapped).length };
    }).sort((a, b) => b.score - a.score);
    const header = candidates[0];
    if (!header || header.score < 5 || !header.mapped.station || !header.mapped.period) continue;
    const required: CoreImportField[] = ["station", "period", "peak", "high", "flat", "valley"];
    const missing = required.filter((field) => !header.mapped[field]);
    if (missing.length) throw new Error(`核心字段无法识别：${missing.map((field) => ({ station: "站点名称", period: "周次/日期", peak: "尖电量", high: "峰电量", flat: "平电量", valley: "谷电量", charge: "总充电量" }[field])).join("、")}`);
    type ImportGroup = { name: string; week: string; values: Record<string, number>; present: Set<string>; segments: Map<string, { values: Record<string, number>; present: Set<string> }> };
    const groups = new Map<string, ImportGroup>();
    [...rows.entries()].filter(([number]) => number > header.rowNumber).forEach(([, row]) => {
      const name = String(row[header.mapped.station!] || "").replace(/\s*[（(]售电[）)]\s*/g, "").trim();
      const period = String(row[header.mapped.period!] || "");
      const week = importWeek(period);
      if (!name && !week) return;
      if (!name || !week) return;
      const key = `${name}\u0000${week}`, group: ImportGroup = groups.get(key) || { name, week, values: {}, present: new Set<string>(), segments: new Map() };
      const date = importDate(period);
      const segmentWeek = date ? date.toISOString().slice(0, 10) : week;
      const segment = group.segments.get(segmentWeek) || { values: {} as Record<string, number>, present: new Set<string>() };
      (["peak", "high", "flat", "valley", "charge"] as const).forEach((field) => {
        const column = header.mapped[field];
        if (!column) return;
        const value = parseImportNumber(row[column]);
        if (value !== null) {
          group.values[field] = (group.values[field] || 0) + value; group.present.add(field);
          segment.values[field] = (segment.values[field] || 0) + value; segment.present.add(field);
        }
      });
      group.segments.set(segmentWeek, segment);
      groups.set(key, group);
    });
    if (!groups.size) throw new Error("已识别字段，但没有读取到有效的场站与周次数据");
    const byStation = new Map<string, R[]>();
    groups.forEach((group) => {
      const list = byStation.get(group.name) || [];
      const tou = ["peak", "high", "flat", "valley"].every((field) => group.present.has(field));
      const weeklySegments = [...group.segments].map(([segmentKey, segment]) => ({ week: group.week, ...(/^\d{4}-\d{2}-\d{2}$/.test(segmentKey) ? { date: segmentKey } : {}), peak: segment.present.has("peak") ? segment.values.peak : null, high: segment.present.has("high") ? segment.values.high : null, flat: segment.present.has("flat") ? segment.values.flat : null, valley: segment.present.has("valley") ? segment.values.valley : null, charge: segment.present.has("charge") ? segment.values.charge : null }));
      list.push({ week: group.week, peak: group.present.has("peak") ? group.values.peak : null, high: group.present.has("high") ? group.values.high : null, flat: group.present.has("flat") ? group.values.flat : null, valley: group.present.has("valley") ? group.values.valley : null, charge: group.present.has("charge") ? group.values.charge : tou ? group.values.peak + group.values.high + group.values.flat + group.values.valley : null, chargeChange: null, serviceRevenue: null, serviceChange: null, servicePerKwh: null, electricityProfitPerKwh: null, profit: null, ...(weeklySegments.some(segment => segment.date) ? { weeklySegments } : {}) });
      byStation.set(group.name, list);
    });
    const parsed = [...byStation].map(([name, records]) => ({ name, records: records.sort((a, b) => { const x = weekParts(a.week), y = weekParts(b.week); return x.year - y.year || x.month - y.month || x.week - y.week; }) }));
    const used = new Set(Object.values(header.mapped));
    return {
      parsed,
      recognition: { sheet: `工作表${sheetIndex + 1}`, headerRow: header.rowNumber, fields: { ...header.mapped, charge: header.mapped.charge || "未提供，将按尖峰平谷计算" } as Record<CoreImportField, string>, ignoredColumns: Object.entries(header.row).filter(([col]) => !used.has(col)).map(([, label]) => label).filter(Boolean) },
    };
  }
  const parsed = await parseLegacyWeeklyWorkbook(file);
  return { parsed: parsed.map((station) => ({ name: station.name, records: station.records.map((record) => ({ ...record, electricityRevenue: null, peakServiceRevenue: null, highServiceRevenue: null, flatServiceRevenue: null, valleyServiceRevenue: null, serviceRevenue: null, profit: null, servicePerKwh: null, electricityProfitPerKwh: null })) })), recognition: { sheet: "原周报结构", headerRow: 0, fields: { station: "自动识别", period: "自动识别", peak: "自动识别", high: "自动识别", flat: "自动识别", valley: "自动识别", charge: "自动识别" }, ignoredColumns: [] } };
}
export default function Home() {
  const [view, setView] = useState<View>("overview"),
    [wi, setWi] = useState(baseStations[0]?.records.length - 1 || 0),
    [sn, setSn] = useState("全部场站"),
    [operatorFilter,setOperatorFilter]=useState("全部运营商"),
    [stationOperators,setStationOperators]=useState<Record<string,string>>({}),
    [chargingMode, setChargingMode] = useState<"all" | "fast" | "slow">("all"),
    [periodType, setPeriodType] = useState<"week" | "month">("week"),
    [stationData, setStationData] = useState<S[]>(baseStations),
    [exporting, setExporting] = useState(false),
    [admin, setAdmin] = useState(false),
    [accessRole, setAccessRole] = useState<"viewer" | "operator" | "partner" | null>(null),
    [adminMeta, setAdminMeta] = useState<AdminMeta | null>(null),
    [partnerBrand, setPartnerBrand] = useState<PartnerBrand>({}),
    [publishing, setPublishing] = useState(false),
    [publishReport, setPublishReport] = useState<ValidationReport | null>(null),
    [showPublishIssues, setShowPublishIssues] = useState(false),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [refreshMessage, setRefreshMessage] = useState(""),
    [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const lastLoadedData = useRef<string | null>(null);
  const lastLoadedSharedConfigs = useRef<string | null>(null);
  // Legacy dashboard helpers synchronously read this snapshot during render.
  // eslint-disable-next-line react-hooks/globals
  const catalogOperators = Object.fromEntries(stationCatalog.map((item) => [item.name,item.operator]));
  const visibleStationData = stationData.filter((item) => !removedStations.has(item.name));
  const scopedNames = new Set(scopedStationNames(visibleStationData.map((item) => item.name),operatorFilter,catalogOperators,stationOperators));
  stations = visibleStationData.filter((item) => scopedNames.has(item.name));
  const reportingNames=reportingStationNames(stations,allWeeks()[wi] || allWeeks().at(-1) || "2026年10月1周",periodType);
  const noWeeklyHistory=sn!=="全部场站" && visibleStationData.some((item)=>item.name===sn && item.records.length===0);
  const openStationAnalysis=(name:string)=>{setSn(name);setPeriodType("week");setView("station");window.scrollTo({top:0,behavior:"smooth"});};
  useEffect(()=>{
    if(!accessRole)return;
    let live=true;
    void Promise.resolve(dashboardClient.from("dashboard_station_profiles").select("station_name,operator_name")).then(({data,error})=>{
      if(live && !error && data)setStationOperators(Object.fromEntries(data.filter((p)=>p.operator_name).map((p)=>[p.station_name,p.operator_name])));
    }).catch(()=>{});
    return ()=>{live=false;};
  },[accessRole]);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const stateRequest = dashboardFetch("/api/dashboard-state", { cache: "no-store" });
        void stateRequest.catch(() => undefined);
        const session = await dashboardFetch("/api/access", { cache: "no-store" });
        const access = (await session.json()) as { role: "viewer" | "operator" | "partner" | null };
        if (!access.role) {
          window.location.replace(siteUrl("/access"));
          return;
        }
        if (live) {
          setAccessRole(access.role);
          setAdmin(access.role === "operator");
        }
        const stateResponse = await stateRequest;
        if (!stateResponse.ok) throw new Error("共享数据读取失败");
        const shared = await stateResponse.json() as { stationData?: S[]; configs?: Record<string, StationConfig>; meta?: AdminMeta } & PartnerBrand;
        if (!shared.stationData?.length || !shared.configs) throw new Error("共享数据不完整");
        initialSharedConfigs = shared.configs;
        if (live && shared.stationData?.length) {
          lastLoadedData.current = JSON.stringify(shared.stationData);
          setStationData(shared.stationData);
          setWi(Math.max(0, shared.stationData[0].records.length - 1));
        }
        if (live && shared.meta) setAdminMeta(shared.meta);
        if (live && "configs" in shared) lastLoadedSharedConfigs.current = JSON.stringify(shared.configs);
        if (live && shared.reportName) setPartnerBrand({ operator: shared.operator, operatorName: shared.operatorName, reportName: shared.reportName });
      } catch (error) {
        console.warn("数据库暂不可用", error);
        if (live) setLoadError(true);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!accessRole) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshInFlight = false;
    let queuedRefresh = false;
    const refreshSharedData = (event?: Event) => {
      if (refreshInFlight) { queuedRefresh = true; return; }
      const manual = event?.type === "dashboard-refresh-requested";
      if (manual) { setRefreshing(true); setRefreshMessage("正在刷新…"); }
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        refreshInFlight = true;
        try {
          const response = await dashboardFetch("/api/dashboard-state", { cache: "no-store" });
          if (!response.ok) throw new Error("数据读取失败，请重试");
          const shared = (await response.json()) as { stationData?: S[]; configs?: Record<string, StationConfig>; meta?: AdminMeta } & PartnerBrand;
          let changed = false;
          if (shared.stationData?.length) {
            const serialized = JSON.stringify(shared.stationData);
            if (serialized !== lastLoadedData.current) {
              lastLoadedData.current = serialized;
              changed = true;
              setStationData(shared.stationData);
              setWi((current) => Math.min(current, shared.stationData![0].records.length - 1));
            }
          }
          if (shared.configs) {
            const serialized = JSON.stringify(shared.configs);
            if (serialized !== lastLoadedSharedConfigs.current) {
              lastLoadedSharedConfigs.current = serialized;
              changed = true;
            }
          }
          if (shared.meta) setAdminMeta((current) => JSON.stringify(current) === JSON.stringify(shared.meta) ? current : shared.meta!);
          if (shared.reportName) setPartnerBrand((current) => current.reportName === shared.reportName && current.operator === shared.operator && current.operatorName === shared.operatorName ? current : { operator: shared.operator, operatorName: shared.operatorName, reportName: shared.reportName });
          if (manual) setRefreshMessage(changed ? "已更新到最新数据" : "已是最新数据");
          if (changed && shared.configs) window.dispatchEvent(new CustomEvent("dashboard-remote-configs", { detail: shared.configs }));
        } catch (error) {
          console.warn("实时数据刷新失败", error);
          if (manual) setRefreshMessage(error instanceof Error ? error.message : "刷新失败，请重试");
        } finally {
          refreshInFlight = false;
          setRefreshing(false);
          if (queuedRefresh) { queuedRefresh = false; refreshSharedData(new Event("dashboard-refresh-requested")); }
        }
      }, 180);
    };
    window.addEventListener("dashboard-refresh-requested", refreshSharedData);
    const unsubscribe = subscribeToDashboardChanges(refreshSharedData, setRealtimeStatus);
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener("dashboard-refresh-requested", refreshSharedData);
      unsubscribe();
    };
  }, [accessRole]);
  const applyImport = async (parsed: S[], _week: string, deferSave = false, commitLocal = !deferSave) => {
    const importedByName = new Map(parsed.map((station) => [station.name, station]));
    const currentByName = new Map(stationData.map((station) => [station.name, station]));
    const names = [...new Set([...currentByName.keys(), ...importedByName.keys()])];
    const merged = names.map((name) => {
      const current = currentByName.get(name);
      const imported = importedByName.get(name);
      const records = [...(current?.records ?? [])];
      (imported?.records ?? []).forEach((incoming) => {
        const index = records.findIndex((record) => record.week === incoming.week);
        if (index >= 0) records[index] = { ...records[index], ...incoming };
        else records.push({ ...incoming });
      });
      records.sort((a, b) => {
        const x = weekParts(a.week), y = weekParts(b.week);
        return x.year - y.year || x.month - y.month || x.week - y.week;
      });
      return { name, records };
    });
    if (!deferSave) await saveDashboardPatch({ stationData: merged });
    if (commitLocal) {
      const mergedWeeks = [...new Set(merged.flatMap((station) => station.records.map((record) => record.week)))];
      setStationData(merged);
      setWi(Math.max(0, mergedWeeks.length - 1));
    }
    return merged;
  };
  const updateWeeklyRecord = async (stationName: string, week: string, patch: Partial<R>, deferSave = false) => {
    const merged = stationData.map((station) => {
      if (station.name !== stationName) return station;
      const records = station.records.map((record) => ({ ...record }));
      const index = records.findIndex((record) => record.week === week);
      if (index < 0) throw new Error("没有找到该周数据");
      records[index] = { ...records[index], ...patch };
      // A manual weekly correction supersedes imported daily detail.
      // Keeping the old detail silently restores the old amounts on recalculation.
      delete records[index].weeklySegments;
      const edited = records[index];
      edited.charge = num(edited.peak) + num(edited.high) + num(edited.flat) + num(edited.valley);
      records.forEach((record, recordIndex) => {
        const previous = records[recordIndex - 1];
        record.chargeChange = previous && num(previous.charge)
          ? num(record.charge) / num(previous.charge) - 1
          : null;
        record.serviceChange = previous && num(previous.serviceRevenue)
          ? num(record.serviceRevenue) / num(previous.serviceRevenue) - 1
          : null;
        record.servicePerKwh = num(record.charge)
          ? num(record.serviceRevenue) / num(record.charge)
          : null;
        record.electricityProfitPerKwh = num(record.charge)
          ? (num(record.profit) - num(record.serviceRevenue)) / num(record.charge)
          : null;
      });
      return { ...station, records };
    });
    if (!deferSave) await saveDashboardPatch({ stationData: merged });
    setStationData(merged);
    return merged;
  };
  const logout = async () => {
    await dashboardFetch("/api/access/logout", { method: "POST" });
    window.location.href = siteUrl("/access");
  };
  const publishDashboard = async () => {
    if (!window.confirm("确认将当前草稿发布给所有只读端？")) return;
    setPublishing(true);
    try {
      const response = await dashboardFetch("/api/dashboard-state", { method: "POST" });
      const body = await response.json().catch(() => ({})) as { error?: string; report?: ValidationReport };
      if (body.report) setPublishReport(body.report);
      if (!response.ok) {
        if (response.status === 422 && body.report) {
          setShowPublishIssues(true);
          throw new Error(`发布已拦截：发现${body.report.issues.filter((issue) => issue.level === "error").length}项必须处理的问题，请查看错误详情`);
        }
        throw new Error(body.error || "发布失败，请重试");
      }
      setPublishReport(null);
      setShowPublishIssues(false);
      setAdminMeta((current) => ({ lastModifiedAt: current?.lastModifiedAt ?? new Date().toISOString(), lastPublishedAt: new Date().toISOString(), publishStatus: "published" }));
      window.alert("已发布：所有只读端将自动同步最新正式数据");
    } catch (error) {
      if (error instanceof TypeError) window.alert("无法连接发布接口，请刷新页面确认管理员登录和网络状态后重试");
      else window.alert(error instanceof Error ? error.message : "发布失败，请重试");
    } finally {
      setPublishing(false);
    }
  };
  const partner = accessRole === "partner";
  const visibleNav = admin ? nav : nav.filter((x) => x.id !== "config");
  if (loading) {
    return (
      <main className="min-h-screen bg-[#061c16] text-[#b6d0c6] flex items-center justify-center">
        <div className="text-center"><RefreshCw className="mx-auto mb-3 animate-spin text-[#35d7a5]" /><p>正在读取周报数据…</p></div>
      </main>
    );
  }
  if (loadError) {
    return <main className="min-h-screen bg-[#061c16] text-[#b6d0c6] flex items-center justify-center px-6">
      <div className="text-center"><p className="mb-4">暂时无法读取已保存的看板数据，请重试。</p>
        <button className="rounded-lg bg-[#1b7158] px-5 py-2 text-white" onClick={() => window.location.reload()}>重新读取</button>
      </div>
    </main>;
  }
  return (
    <OperatorContext.Provider value={admin}>
    <main className={`dashboard-shell ${admin ? "operator-mode" : "viewer-mode"}`}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <Zap size={19} fill="currentColor" />
          </span>
          <div>
            <strong>{partner ? partnerBrand.reportName || "运营周报" : "四九实业周报"}</strong>
            <small>{admin ? "运营管理端" : "只读端"}</small>
          </div>
        </div>
        <nav>
          {visibleNav.map((x) => {
            const I = x.icon;
            return (
              <button
                key={x.id}
                className={view === x.id ? "active" : ""}
                onClick={() => { setView(x.id); if (x.id === "station" || x.id === "business") setPeriodType("week"); if (x.id === "business") setSn("全部场站"); }}
              >
                <I />
                {x.label}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <span className="status-dot" />
          {realtimeStatus === "connecting" ? "正在连接数据同步" : "已开启自动同步"}
          <small>更新至 {allWeeks().at(-1)}</small>
        </div>
      </aside>
      <section className="workspace">
        <header className="topbar">
          <div>
            <h1>{nav.find((x) => x.id === view)?.label}</h1>
            {view === "overview" && <p>{admin ? "四九实业周报 · 运营管理端" : partner ? `${partnerBrand.reportName || "运营周报"} · 只读端` : "四九实业周报 · 只读端"} · 2025年11月至最新一周</p>}
          </div>
          <div className="actions">
            <button
              className="ghost refresh-button"
              onClick={() => {
                const editing = Boolean(document.querySelector(".config-actions .save-button:not([disabled])"));
                if (editing && !window.confirm("当前可能有未保存的修改，刷新将重新读取已保存数据。确认刷新？")) return;
                window.location.reload();
              }}
              title="重新读取已保存的看板数据"
            >
              <RefreshCw />
              <span>刷新</span>
            </button>
            {refreshMessage && <span role="status" aria-live="polite">{refreshMessage}</span>}
            <button className="primary" onClick={() => setExporting(true)}>
              <Download />
              导出周报
            </button>
            {admin ? (
              <button className="primary" disabled={isAcceptanceDashboard || publishing} onClick={publishDashboard} title={isAcceptanceDashboard ? "PR #5 验收草稿与正式版隔离，禁止发布" : undefined}>
                {isAcceptanceDashboard ? "验收草稿" : publishing ? "发布中…" : "发布更新"}
              </button>
            ) : null}
            <button
              className="ghost"
              onClick={() =>
                admin ? logout() : logout()
              }
            >
              {admin ? "退出运营管理端" : "切换权限"}
            </button>
          </div>
        </header>
        {publishReport?.issues.length ? (
          <section className={`publish-validation-banner ${publishReport.status}`}>
            <div>
              <b>{publishReport.status === "error" ? "发布已拦截" : "发布前有校验提醒"}</b>
              <span>错误 {publishReport.issues.filter((issue) => issue.level === "error").length} 项 · 警告 {publishReport.issues.filter((issue) => issue.level === "warning").length} 项</span>
            </div>
            <button onClick={() => setShowPublishIssues((current) => !current)}>{showPublishIssues ? "收起错误详情" : "查看错误详情"}</button>
            {showPublishIssues ? <div className="publish-issue-table">
              <table>
                <thead><tr><th>站点名称</th><th>错误字段</th><th>当前值</th><th>错误原因</th><th>处理建议</th></tr></thead>
                <tbody>{publishReport.issues.map((issue, index) => <tr key={`${issue.station}-${issue.week}-${issue.field}-${index}`} className={issue.level}>
                  <td>{issue.station}<small>{issue.week !== "—" ? issue.week : ""}</small></td>
                  <td>{issue.field}</td><td>{issue.currentValue}</td><td>{issue.reason}</td><td>{issue.suggestion}</td>
                </tr>)}</tbody>
              </table>
            </div> : null}
          </section>
        ) : null}
        {view !== "config" && (
          <Filters wi={wi} setWi={setWi} sn={sn} setSn={setSn} periodType={periodType} operatorFilter={operatorFilter} setOperatorFilter={(value)=>{const visible=new Set(scopedStationNames(visibleStationData.map((item)=>item.name),value,catalogOperators,stationOperators));const weeks=[...new Set(visibleStationData.filter((item)=>visible.has(item.name)).flatMap((item)=>item.records.map((r)=>r.week)))].sort((a,b)=>weekOrderValue(a)-weekOrderValue(b));setOperatorFilter(value);setSn("全部场站");setWi(Math.max(0,weeks.length-1));}} operatorOptions={operatorChoices(visibleStationData.map((item)=>item.name),catalogOperators,stationOperators)} />
        )}{" "}
        {view !== "config" && view !== "station" && view !== "business" && <div className="mode-switchbar">
          <div className="metric-switch">{(["week","month"] as const).map((value)=><button key={value} className={periodType===value?"active":""} onClick={()=>setPeriodType(value)}>{value==="week"?"周度":"月度"}</button>)}</div>
          {view === "mode" && <div className="metric-switch">{(["all","fast","slow"] as const).map((value)=><button key={value} className={chargingMode===value?"active":""} onClick={()=>setChargingMode(value)}>{value==="all"?"全部":value==="fast"?"快充":"慢充"}</button>)}</div>}
        </div>}
        {view !== "config" && view !== "mode" && periodType === "week" && noWeeklyHistory && <p className="empty-note">该场站暂无周报经营数据，后续导入真实数据后显示。</p>}
        {view === "overview" && periodType === "week" && !noWeeklyHistory && <Overview key={operatorFilter} wi={wi} sn={sn} />}{" "}
        {view === "station" && periodType === "week" && (
          <>
            <StationAnalysis key={operatorFilter} wi={wi} sn={sn} setSn={setSn} operatorFilter={operatorFilter} onRecordSave={updateWeeklyRecord} />
          </>
        )}{" "}
        {view === "business" && periodType === "week" && !noWeeklyHistory && <Business key={operatorFilter} wi={wi} sn={sn} onStationSelect={openStationAnalysis} />}{" "}
        {view === "mode" && <ChargingModePage week={allWeeks()[wi] || allWeeks().at(-1) || "2026年10月1周"} station={sn} operator={operatorFilter} selectedMode={chargingMode} periodType={periodType} reportingNames={reportingNames} stationTotals={Object.fromEntries(stations.map((item)=>[item.name,recordAt(item,wi)?.charge ?? null]))} stationRecords={Object.fromEntries(stations.map((item)=>[item.name,recordAt(item,wi) as StoredWeeklyResult|undefined]))} previousStationRecords={Object.fromEntries(stations.map((item)=>[item.name,wi>0?recordAt(item,wi-1) as StoredWeeklyResult|undefined:undefined]))} />}
        {view !== "mode" && view !== "config" && periodType === "month" && <PeriodViews view={view} week={allWeeks()[wi] || allWeeks().at(-1) || "2026年10月1周"} station={sn} selectedMode="all" periodType={periodType} reportingNames={reportingNames} stationTotals={Object.fromEntries(stations.map((item)=>[item.name,recordAt(item,wi)?.charge ?? null]))} stationRecords={Object.fromEntries(stations.map((item)=>[item.name,recordAt(item,wi) as StoredWeeklyResult|undefined]))} />}
        {view === "config" && admin && (
          <Config onImport={applyImport} onRecordSave={updateWeeklyRecord} adminMeta={adminMeta} />
        )}{" "}
        {exporting && (
          <ExportDialog
            stations={scope(sn)}
            onClose={() => setExporting(false)}
          />
        )}{" "}
      </section>
    </main>
    </OperatorContext.Provider>
  );
}
function Filters({
  wi,
  setWi,
  sn,
  setSn,
  periodType,
  operatorFilter,
  setOperatorFilter,
  operatorOptions,
}: {
  wi: number;
  setWi: (v: number) => void;
  sn: string;
  setSn: (v: string) => void;
  periodType: "week" | "month";
  operatorFilter:string;
  setOperatorFilter:(value:string)=>void;
  operatorOptions:string[];
}) {
  const [stationSearchOpen, setStationSearchOpen] = useState(false);
  const [stationQuery, setStationQuery] = useState("");
  useEffect(() => { setStationQuery(sn === "全部场站" ? "" : sn); }, [sn]);
  const matchingStations = stations.filter((station) => station.name.includes(stationQuery.trim()));
  const chooseStation = (name: string) => { setSn(name); setStationQuery(name === "全部场站" ? "" : name); setStationSearchOpen(false); };
  const weeks=allWeeks();
  const months=[...new Set(weeks.map((w)=>w.match(/^(\d{4}年\d{1,2}月)/)?.[1]).filter((x):x is string=>Boolean(x)))];
  const selectedMonth=weeks[wi]?.match(/^(\d{4}年\d{1,2}月)/)?.[1] || months.at(-1) || "";
  return (
    <div className="filterbar">
      <label>
        <span>统计周期</span>
        {periodType==="month" ? <select value={selectedMonth} onChange={(e)=>setWi(weeks.findIndex((w)=>w.startsWith(e.target.value)))}>
          {months.map((month)=><option key={month} value={month}>{month}</option>)}
        </select> : <select value={wi} onChange={(e) => setWi(+e.target.value)}>
          {weeks.map((w, i) => (
            <option key={w} value={i}>
              {displayWeek(w)}
            </option>
          ))}
        </select>}
        <ChevronDown />
      </label>
      <label>
        <span>运营商</span>
        <select value={operatorFilter} onChange={(e)=>setOperatorFilter(e.target.value)}><option>全部运营商</option>{operatorOptions.map((name)=><option key={name}>{name}</option>)}</select>
        <ChevronDown />
      </label>
      <div className="station-filter-label">
        <span>场站范围</span>
        <div className="station-search-control" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setStationSearchOpen(false); }}>
          <Search aria-hidden="true" />
          <input aria-label="搜索或选择场站" role="combobox" aria-expanded={stationSearchOpen} aria-controls="station-search-options" value={stationQuery} onFocus={() => setStationSearchOpen(true)} onChange={(e) => { setStationQuery(e.target.value); setStationSearchOpen(true); }} onKeyDown={(e) => { if (e.key === "Enter" && matchingStations.length) chooseStation(matchingStations[0].name); if (e.key === "Escape") setStationSearchOpen(false); }} placeholder="全部场站 · 输入站名搜索" />
          {sn !== "全部场站" && <button type="button" aria-label="清除场站选择" onClick={() => chooseStation("全部场站")}>×</button>}
          {stationSearchOpen && <div className="station-search-options" id="station-search-options" role="listbox">
            <button type="button" role="option" aria-selected={sn === "全部场站"} onClick={() => chooseStation("全部场站")}>全部场站</button>
            {matchingStations.map((station) => <button type="button" role="option" aria-selected={sn === station.name} key={station.name} onClick={() => chooseStation(station.name)}>{station.name}</button>)}
            {!matchingStations.length && <small>没有匹配的场站</small>}
          </div>}
        </div>
      </div>
      <div className="data-note">
        <Sparkles />
        曲线支持鼠标悬停查看数值
      </div>
    </div>
  );
}
function scope(sn: string) {
  return sn === "全部场站" ? stations : stations.filter((s) => s.name === sn);
}
function series(sn: string, key: keyof R) {
  return allWeeks().map((week, i) => ({
    week,
    value: scope(sn).reduce(
      (a, s) => a + num(recordAt(s, i)?.[key] as number | null),
      0,
    ),
  }));
}
function totals(sn: string, wi: number) {
  const ss = scope(sn),
    pairs = ss.map((station) => ({
      current: recordAt(station, wi),
      previous: wi > 0 ? recordAt(station, wi - 1) : undefined,
    })),
    cur = pairs.map(({ current }) => current).filter((record): record is R => Boolean(record)),
    prev = pairs.map(({ previous }) => previous).filter((record): record is R => Boolean(record)),
    sum = (rs: R[], k: keyof R) =>
      rs.reduce((a, r) => a + num(r[k] as number | null), 0),
    charge = sum(cur, "charge"),
    revenue = sum(cur, "serviceRevenue"),
    profit = sum(cur, "profit"),
    previousCharge = sum(prev, "charge"),
    previousRevenue = sum(prev, "serviceRevenue"),
    comparableProfit = comparableProfitTotals(pairs);
  return {
    charge,
    income: cur.filter(r=>r.electricityRevenue!=null && r.serviceRevenue!=null).reduce((n,r)=>n+Number(r.electricityRevenue)+Number(r.serviceRevenue),0),
    incomeChange: comparableMetricTotals(pairs, "income").change,
    incomeCoverage: cur.filter(r=>r.electricityRevenue!=null && r.serviceRevenue!=null).length,
    revenue,
    profit,
    chargeCoverage:cur.filter(r=>r.charge!=null).length,
    serviceCoverage:cur.filter(r=>r.serviceRevenue!=null).length,
    profitCoverage:cur.filter(r=>r.profit!=null).length,
    profitComparisonCoverage: comparableProfit.coverage,
    previousComparableProfit: comparableProfit.previous,
    stationCount:ss.length,
    active: cur.filter((r) => num(r.charge) > 0).length,
    cc: comparableMetricTotals(pairs, "charge").change,
    rc: comparableMetricTotals(pairs, "serviceRevenue").change,
    pc: comparableProfit.change,
  };
}
function Overview({ wi, sn }: { wi: number; sn: string }) {
  const { cfg } = useConfigs();
  const t = totals(sn, wi),
    charge = series(sn, "charge"),
    profit = series(sn, "profit"),
    selected = scope(sn).map((s) => ({ station: s, record: recordAt(s, wi) })).filter((item): item is { station: S; record: R } => Boolean(item.record)),
    sumMix = (index: number) =>
      scope(sn).reduce(
        (a, s) => ({
          peak: a.peak + num(recordAt(s, index)?.peak),
          high: a.high + num(recordAt(s, index)?.high),
          flat: a.flat + num(recordAt(s, index)?.flat),
          valley: a.valley + num(recordAt(s, index)?.valley),
        }),
        { peak: 0, high: 0, flat: 0, valley: 0 },
      ),
    mix = sumMix(wi),
    prevMix = sumMix(Math.max(0, wi - 1));
  return (
    <>
      <div className="kpi-grid overview-kpi-grid">
        <Kpi
          icon={<BatteryCharging />}
          label="总充电量"
          value={t.chargeCoverage?`${qty(t.charge)} kWh`:"暂无经营记录"}
          change={t.cc}
          sub={`有记录 ${t.chargeCoverage}/${t.stationCount} 站`}
        />
        <Kpi icon={<CircleDollarSign />} label={t.incomeCoverage<t.stationCount ? "总收入（可核算小计）" : "总收入"}
          value={t.incomeCoverage ? money(t.income) : "金额待核算"} change={t.incomeChange} sub="电费＋服务费" />
        <Kpi
          icon={<CircleDollarSign />}
          label={t.serviceCoverage<t.stationCount?"服务费收入（可核算小计）":"服务费收入"}
          value={t.serviceCoverage?money(t.revenue):"金额待核算"}
          change={t.rc}
          sub={`可核算 ${t.serviceCoverage}/${t.stationCount} 站`}
        />
        <Kpi
          icon={<Gauge />}
          label={t.profitCoverage<t.stationCount?"毛利（可核算小计）":"毛利"}
          value={t.profitCoverage?money(t.profit):"金额待核算"}
          change={t.pc}
          sub={`可核算 ${t.profitCoverage}/${t.stationCount} 站`}
        />
        {sn === "全部场站" ? (
          <Kpi
            icon={<Building2 />}
            label="有电量场站"
            value={`${t.chargeCoverage} / ${t.stationCount}`}
            sub={`其中 ${t.active} 站电量大于 0；毛利可核算 ${t.profitCoverage} 站`}
          />
        ) : (
          <GunCard station={sn} />
        )}
      </div>
      <WeeklySummary
        wi={wi}
        sn={sn}
        totalsData={t}
        generatedAnalysis={(() => {
          const week = allWeeks()[wi];
          if (!week) return undefined;
          return sn === "全部场站"
            ? generateWeeklyAnalyses(scope(sn), week, cfg).__summary__?.analysis
            : stationAnalysis(scope(sn)[0], week, { ...emptyConfig, ...cfg[sn] });
        })()}
      />
      <OverviewTrends
        sn={sn}
        wi={wi}
        currentMix={mix}
        previousMix={prevMix}
        configs={cfg}
      />
      <details className="data-disclosure weekly-overview-disclosure"><summary>全部场站经营结果 <span>展开查看 {selected.length} 站</span></summary><Panel
        title="18站完整经营结果"
        sub={`${displayWeek(allWeeks()[wi])} · 尖峰平谷、收入、每度利润、当周利润同屏`}
        extra="ranking"
      >
        <StationTable
          rows={[...selected].sort(
            (a, b) => num(b.record.profit) - num(a.record.profit),
          )}
          detailed
        />
      </Panel></details>
    </>
  );
}
function WeeklySummary({
  wi,
  sn,
  totalsData,
  generatedAnalysis,
}: {
  wi: number;
  sn: string;
  totalsData: ReturnType<typeof totals>;
  generatedAnalysis?: string;
}) {
  const attention = scope(sn)
    .map((station) => ({ station, record: recordAt(station, wi) }))
    .filter((item): item is { station: S; record: R } => Boolean(item.record && num(item.record.chargeChange) < 0))
    .sort((a, b) => num(a.record.chargeChange) - num(b.record.chargeChange))
    .slice(0, 3);
  const status =
    num(totalsData.cc) < -0.05 || num(totalsData.pc) < -0.05
      ? "需关注"
      : num(totalsData.cc) > 0.05 && num(totalsData.pc) > 0
        ? "表现良好"
        : "整体平稳";
  const positive = scope(sn)
    .map((station) => ({ station, record: recordAt(station, wi) }))
    .filter((item): item is { station: S; record: R } => Boolean(item.record && num(item.record.chargeChange) > 0))
    .sort((a, b) => num(b.record.chargeChange) - num(a.record.chargeChange))
    .slice(0, 2);
  const summaryText = generatedAnalysis || `全场充电量${pct(totalsData.cc)}，服务费收入${pct(totalsData.rc)}，毛利${pct(totalsData.pc)}。${positive.length ? `增长较快：${positive.map((x) => x.station.name.replace("充电站", "")).join("、")}；` : ""}${attention.length ? `重点关注：${attention.map((x) => x.station.name.replace("充电站", "")).join("、")}。` : "暂无明显下降站点。"}`;
  return (
    <section
      className={`weekly-summary ${status === "需关注" ? "warning" : ""}`}
    >
      <div className="weekly-summary-status">
        <span>本周运营</span>
        <b>{status}</b>
      </div>
      <div className="weekly-summary-metrics">
        <span>
          充电量{" "}
          <b className={num(totalsData.cc) >= 0 ? "up" : "down"}>
            {pct(totalsData.cc)}
          </b>
        </span>
        <span>
          服务费{" "}
          <b className={num(totalsData.rc) >= 0 ? "up" : "down"}>
            {pct(totalsData.rc)}
          </b>
        </span>
        <span>
          毛利{" "}
          <b className={num(totalsData.pc) >= 0 ? "up" : "down"}>
            {pct(totalsData.pc)}
          </b>
        </span>
      </div>
      <div className="weekly-summary-focus">
        <span>重点关注</span>
        {attention.length ? (
          attention.map(({ station, record }) => (
            <b key={station.name}>
              {station.name.replace("充电站", "")}{" "}
              <em>{pct(record.chargeChange)}</em>
            </b>
          ))
        ) : (
          <b>暂无明显下降站点</b>
        )}
      </div>
      <p className="weekly-summary-conclusion">{summaryText}</p>
    </section>
  );
}
function OverviewTrends({
  sn,
  wi,
  currentMix,
  previousMix,
  configs,
}: {
  sn: string;
  wi: number;
  currentMix: Record<keyof PeriodPrice, number>;
  previousMix: Record<keyof PeriodPrice, number>;
  configs: Record<string, StationConfig>;
}) {
  const [mode, setMode] = useState<"week" | "month">("week"),
    [offset, setOffset] = useState(0),
    [dragStart, setDragStart] = useState<number | null>(null),
    periods: [keyof PeriodPrice, string, string][] = [
      ["peak", "尖段", "#ff6b6b"],
      ["high", "峰段", "#ffb454"],
      ["flat", "平段", "#59d7b4"],
      ["valley", "谷段", "#6f8cff"],
    ],
    aggregate = (points: { week: string; value: number }[]) => {
      if (mode === "week") return points;
      const grouped = new Map<string, number>();
      points.forEach((x) => {
        if (!Number.isFinite(x.value)) {
          const parts = weekParts(x.week), m = `${parts.year}年${parts.month}月`;
          if (!grouped.has(m)) grouped.set(m, NaN);
          return;
        }
        const parts = weekParts(x.week), m = `${parts.year}年${parts.month}月`;
        grouped.set(m, (Number.isFinite(grouped.get(m)) ? grouped.get(m)! : 0) + x.value);
      });
      return [...grouped].map(([week, value]) => ({ week, value }));
    },
    aggregateAverage = (points: { week: string; value: number }[]) => {
      if (mode === "week") return points;
      const grouped = new Map<string, { total: number; count: number }>();
      points.forEach((x) => {
        const parts = weekParts(x.week), m = `${parts.year}年${parts.month}月`;
        const current = grouped.get(m) || { total: 0, count: 0 };
        grouped.set(m, Number.isFinite(x.value) ? { total: current.total + x.value, count: current.count + 1 } : current);
      });
      return [...grouped].map(([week, value]) => ({
        week,
        value: value.count ? value.total / value.count : NaN,
      }));
    },
    raw = (key: keyof R) =>
      allWeeks().map((week, i) => ({
        week,
        value: scope(sn).some((station) => typeof recordAt(station, i)?.[key] === "number") ? scope(sn).reduce(
          (a, s) => a + num(recordAt(s, i)?.[key] as number | null),
          0,
        ) : NaN,
      })),
    chargeTotal = aggregate(raw("charge")),
    profitTotal = aggregate(raw("profit")),
    serviceTotal = aggregate(raw("serviceRevenue")),
    gunUtilization = aggregateAverage(
      allWeeks().map((week, i) => {
        const selectedStations = scope(sn);
        const gunCount = selectedStations.reduce((total, station) => {
          return total + Number(recordAt(station, i)?.guns || configs[station.name]?.guns || 0);
        }, 0);
        const charge = selectedStations.reduce(
          (total, station) => total + num(recordAt(station, i)?.charge),
          0,
        );
        const capacity = gunCount * 25 * 24 * 7;
        return { week, value: capacity && selectedStations.some((station) => typeof recordAt(station, i)?.charge === "number") ? (charge / capacity) * 100 : NaN };
      }),
    ),
    chargeParts = periods.map(([key, label, color]) => ({
      name: label,
      color,
      data: aggregate(raw(key)),
    })),
    savedPeriodProfit = (record: R) => {
      const values = { peak: record.peakProfit, high: record.highProfit, flat: record.flatProfit, valley: record.valleyProfit };
      return record.profit != null &&
        Object.values(values).every((value) => typeof value === "number" && Number.isFinite(value)) &&
        Math.abs(Object.values(values).reduce<number>((sum, value) => sum + Number(value), 0) - record.profit) <= 0.02
        ? values : null;
    },
    periodProfitAt = (index: number, key: keyof PeriodPrice) => scope(sn).reduce((total, station) => {
      const record = recordAt(station, index);
      if (!record) return total;
      const saved = savedPeriodProfit(record);
      if (saved) return total + Number(saved[key]);
      if (isHistoricalActualWeek(allWeeks()[index] || "")) return total;
      const metrics = calculateOperatingMetrics(record, { ...emptyConfig, ...configs[station.name] }, { ...emptyConfig, ...configs.__monthly__ });
      if (record.profit == null || metrics.profit == null ||
          [record.peak, record.high, record.flat, record.valley].some((value) => value == null) ||
          Math.abs(metrics.profit - record.profit) > 0.02) return total;
      return total + num(metrics.periodProfit[key]);
    }, 0),
    periodProfitCoverage = (index: number) => {
      const records = scope(sn).map((station) => ({ station, record: recordAt(station, index) }))
        .filter((item): item is { station: S; record: R } => Boolean(item.record && num(item.record.charge) > 0));
      const matched = records.filter(({ station, record }) => {
        if (savedPeriodProfit(record)) return true;
        if (isHistoricalActualWeek(allWeeks()[index] || "") ||
            record.profit == null || [record.peak, record.high, record.flat, record.valley].some((v) => v == null)) return false;
        const metrics = calculateOperatingMetrics(record, { ...emptyConfig, ...configs[station.name] }, { ...emptyConfig, ...configs.__monthly__ });
        return metrics.profit != null && Math.abs(metrics.profit - record.profit) <= 0.02;
      }).length;
      return { matched, total: records.length };
    },
    periodProfitMatches = (index: number) => {
      const coverage = periodProfitCoverage(index);
      return coverage.total > 0 && coverage.matched === coverage.total;
    },
    profitParts = periods.map(([key, label, color]) => ({
      name: label,
      color,
      data: aggregate(
        allWeeks().map((week, i) => ({
          week,
          value: periodProfitAt(i, key),
        })),
      ),
    })),
    endIndex = Math.max(0, chargeTotal.length - 1 - offset),
    size = visibleTrendCount(chargeTotal.map((point) => point.value), mode, endIndex),
    maxOffset = Math.max(0, chargeTotal.length - 1),
    start = Math.max(0, endIndex - size + 1),
    slice = <T,>(x: T[]) => x.slice(start, endIndex + 1),
    visibleLabels = chargeTotal.map((x) => x.week),
    move = (older: boolean) =>
      setOffset((v) => Math.max(0, Math.min(maxOffset, v + (older ? 1 : -1)))),
    handleUp = (x: number) => {
      if (dragStart !== null && Math.abs(x - dragStart) > 38)
        move(x < dragStart);
      setDragStart(null);
    },
    profitMix = {
      peak: periodProfitAt(wi, "peak"),
      high: periodProfitAt(wi, "high"),
      flat: periodProfitAt(wi, "flat"),
      valley: periodProfitAt(wi, "valley"),
    },
    prevProfitMix = {
      peak: periodProfitAt(Math.max(0, wi - 1), "peak"),
      high: periodProfitAt(Math.max(0, wi - 1), "high"),
      flat: periodProfitAt(Math.max(0, wi - 1), "flat"),
      valley: periodProfitAt(Math.max(0, wi - 1), "valley"),
    },
    chargeLines = [
      { name: "总量", color: "#e8fff7", data: slice(chargeTotal) },
      ...chargeParts.map((x) => ({ ...x, data: slice(x.data) })),
    ],
    profitLines = [
      { name: "毛利总额", color: "#e8fff7", data: slice(profitTotal) },
      ...(slice(profitTotal).some((point) => {
        const indexes = allWeeks().map((week, index) => ({ week, index })).filter(({ week }) =>
          mode === "week" ? week === point.week : `${weekParts(week).year}年${weekParts(week).month}月` === point.week);
        return !indexes.length || indexes.some(({ index }) => !periodProfitMatches(index));
      })
        ? [] : profitParts.map((x) => ({ ...x, data: slice(x.data) }))),
    ];
  return (
    <div className="overview-trends">
      <div className="trend-toolbar">
        <div>
          <button
            className={mode === "week" ? "active" : ""}
            onClick={() => {
              setMode("week");
              setOffset(0);
            }}
          >
            周度
          </button>
          <button
            className={mode === "month" ? "active" : ""}
            onClick={() => {
              setMode("month");
              setOffset(0);
            }}
          >
            月度
          </button>
        </div>
        <span>
          默认显示最近{size}{mode === "week" ? "周" : "个月"} ·
          在图表上按住鼠标向左拖动查看历史
        </span>
        <label>
          时间
          <select
            value={visibleLabels[endIndex] || ""}
            onChange={(e) => {
              const i = visibleLabels.indexOf(e.target.value),
                desired = Math.max(0, i);
              setOffset(Math.max(0, maxOffset - desired));
            }}
          >
            {visibleLabels.map((label) => (
              <option key={label} value={label}>{mode === "week" ? displayWeek(label) : label}</option>
            ))}
          </select>
        </label>
      </div>
      <div
        className="trend-pair drag-surface"
        onPointerDown={(e) => setDragStart(e.clientX)}
        onPointerUp={(e) => handleUp(e.clientX)}
        onPointerCancel={() => setDragStart(null)}
      >
        <Panel
          title="充电量趋势图"
          sub="左轴总量、右轴尖峰平谷；点击某周查看明细"
        >
          <InteractiveChart
            lines={chargeLines}
            showWeekDateRange
            showPrimaryLabels
            showWeeklyChange
            comparisonData={chargeTotal}
            valueFormatter={(value) => `${Math.round(value).toLocaleString("zh-CN")} kWh`}
          />
        </Panel>
        <Panel
          title="尖峰平谷 · 电量"
          sub={(allWeeks()[wi] || "最新周") + " · 本周、上周及环比"}
        >
          <MixComparison current={currentMix} previous={previousMix} />
        </Panel>
      </div>
      <div
        className="trend-pair drag-surface"
        onPointerDown={(e) => setDragStart(e.clientX)}
        onPointerUp={(e) => handleUp(e.clientX)}
        onPointerCancel={() => setDragStart(null)}
      >
        <Panel
          title="毛利额趋势图"
          sub="纵轴按毛利区间显示；点击某周查看尖峰平谷明细"
        >
          <InteractiveChart
            lines={profitLines}
            showWeekDateRange
            showPrimaryLabels
            valueFormatter={(value) => `¥${Math.round(value).toLocaleString("zh-CN")}`}
          />
        </Panel>
        <Panel title="尖峰平谷 · 毛利额" sub="分时毛利额及占比">
          {periodProfitCoverage(wi).matched === 0
            ? <p className="empty-note">该周尚无可核对的分时毛利；毛利总额仍按已保存的经营记录统计。</p>
            : <>
                <p className="compact-config-summary">分时图覆盖 {periodProfitCoverage(wi).matched}/{periodProfitCoverage(wi).total} 个有电量站；其余站的分时数据或计费结果待核对。</p>
                <MoneyMixComparison current={profitMix} previous={prevProfitMix} />
              </>}
        </Panel>
      </div>
      <div className="trend-pair">
        <Panel
          title="服务费收入趋势图"
          sub="按周展示服务费收入变化；悬停查看具体数值"
          extra="trend-service-panel"
        >
          <InteractiveChart
            lines={[
              {
                name: "服务费收入",
                color: "#36d399",
                data: slice(serviceTotal),
              },
            ]}
            showPrimaryLabels
            valueFormatter={(value) => `¥${Math.round(value).toLocaleString("zh-CN")}`}
          />
        </Panel>
        <Panel
          title="枪利用率趋势图"
          sub="实际充电量 ÷ 理论最大充电量；悬停查看具体数值"
          extra="trend-utilization-panel"
        >
          <InteractiveChart
            lines={[
              {
                name: "枪利用率",
                color: "#36d399",
                data: slice(gunUtilization),
              },
            ]}
            showPrimaryLabels
            valueFormatter={(value) => `${Math.round(value)}%`}
            primaryLabelFormatter={(value) => `${Math.round(value)}%`}
          />
        </Panel>
      </div>
    </div>
  );
}
function MoneyMixComparison({
  current,
  previous,
}: {
  current: Record<keyof PeriodPrice, number>;
  previous: Record<keyof PeriodPrice, number>;
}) {
  const [active, setActive] = useState<keyof PeriodPrice>("flat"),
    total = Object.values(current).reduce((a, b) => a + b, 0) || 1,
    items: [keyof PeriodPrice, string, string][] = [
      ["peak", "尖段", "#ff6b6b"],
      ["high", "峰段", "#ffb454"],
      ["flat", "平段", "#59d7b4"],
      ["valley", "谷段", "#6f8cff"],
    ],
    change = previous[active] ? current[active] / previous[active] - 1 : null;
  return (
    <div className="money-mix">
      <div className="money-mix-total">
        <span>{items.find((x) => x[0] === active)?.[1]}毛利额</span>
        <strong>{money(current[active])}</strong>
        <small className={num(change) >= 0 ? "up" : "down"}>
          {change == null ? "无上期数据" : `环比 ${pct(change)}`}
        </small>
      </div>
      {items.map(([key, label, color]) => (
        <button
          key={key}
          className={active === key ? "active" : ""}
          onMouseEnter={() => setActive(key)}
          onFocus={() => setActive(key)}
        >
          <i style={{ background: color }} />
          <span>{label}</span>
          <b>{money(current[key])}</b>
          <small>{((current[key] / total) * 100).toFixed(1)}%</small>
        </button>
      ))}
    </div>
  );
}
function StationAnalysis({
  wi,
  sn,
  setSn,
  onRecordSave,
  operatorFilter,
}: {
  wi: number;
  sn: string;
  operatorFilter: string;
  setSn: (v: string) => void;
  onRecordSave: (station: string, week: string, patch: Partial<R>, deferSave?: boolean) => Promise<S[]>;
}) {
  const { cfg, update, save, reset } = useConfigs(),
    isAll = sn === "全部场站",
    selected = stations.find((s) => s.name === sn) || stations[0],
    chosen = useMemo(() => {
      if (!isAll) return selected;
      const weeks = allWeeks();
      const records = weeks.map((week, index) => {
        const rows = stations
          .map((station) => station.records.find((record) => record.week === week))
          .filter((record): record is R => Boolean(record));
        const sum = (key: keyof R) => rows.reduce((total, row) => {
          const value = row[key];
          return total + (typeof value === "number" ? value : 0);
        }, 0),
          periodService = (period: "peak" | "high" | "flat" | "valley") => stations.reduce<number | null>((total, station) => {
            const record = station.records.find((item) => item.week === week);
            if (!record) return total;
            const storedKey = `${period}ServiceRevenue` as keyof R,
              stored = record[storedKey];
            if (typeof stored === "number") return total == null ? null : total + stored;
            if (isHistoricalActualWeek(week)) return null;
            const config = { ...emptyConfig, ...cfg[station.name] },
              weekPrices = resolveWeeklyPrice(config.servicePricesJson, week),
              price = Number(weekPrices[period] || 0);
            if (total == null) return null;
            if (price) return total + num(record[period]) * price;
            return total + (num(record.charge)
              ? num(record.serviceRevenue) * num(record[period]) / num(record.charge)
              : 0);
          }, 0);
        const charge = sum("charge"), serviceRevenue = sum("serviceRevenue"),
          profit = sum("profit"), previousWeek = weeks[index - 1],
          previousRows = previousWeek ? stations
            .map((station) => station.records.find((record) => record.week === previousWeek))
            .filter((record): record is R => Boolean(record)) : [],
          previousCharge = previousRows.reduce((total, row) => total + num(row.charge), 0),
          previousService = previousRows.reduce((total, row) => total + num(row.serviceRevenue), 0);
        return {
          week,
          charge,
          chargeChange: previousCharge ? charge / previousCharge - 1 : null,
          serviceRevenue,
          peakServiceRevenue: periodService("peak"),
          highServiceRevenue: periodService("high"),
          flatServiceRevenue: periodService("flat"),
          valleyServiceRevenue: periodService("valley"),
          electricityRevenue: sum("electricityRevenue"),
          serviceChange: previousService ? serviceRevenue / previousService - 1 : null,
          servicePerKwh: charge ? serviceRevenue / charge : null,
          electricityProfitPerKwh: charge ? (profit - serviceRevenue) / charge : null,
          profit,
          peak: sum("peak"), high: sum("high"), flat: sum("flat"), valley: sum("valley"),
        } satisfies R;
      });
      return { name: "全部场站", records };
    }, [cfg, isAll, selected]),
    r = isAll ? chosen.records.find((record) => record.week === allWeeks()[wi]) || chosen.records.at(-1) : recordAt(chosen, wi) || chosen.records.at(-1),
    c = { ...emptyConfig, ...cfg[selected.name] },
    selectedWeek = allWeeks()[wi] ?? r?.week ?? "",
    weatherByWeek = safeJson<Record<string, string>>(c.weatherByWeekJson, {}),
    eventByWeek = safeJson<Record<string, string>>(c.eventByWeekJson, {}),
    [editing, setEditing] = useState(false),
    [originalCompetitors, setOriginalCompetitors] = useState<string | null>(null),
    [originalCompetitorHistory, setOriginalCompetitorHistory] = useState<string | null>(null),
    [totalChargeOnly, setTotalChargeOnly] = useState(false),
    [showAllCompetitorChanges, setShowAllCompetitorChanges] = useState(false),
    [jumpToCompetitor, setJumpToCompetitor] = useState(""),
    [saved, setSaved] = useState(false),
    [profileSaving, setProfileSaving] = useState(false),
    [profileSaveError, setProfileSaveError] = useState("");
  const competitorOverview = useMemo(() => buildCompetitorOverview(
    cfg, stations.map((station) => station.name), allWeeks(), selectedWeek,
  ), [cfg, isAll, selectedWeek]);
  const changedCompetitors = competitorOverview.items.filter((item) =>
    item.status === "rising" || item.status === "falling" || item.status === "mixed");
  useEffect(() => {
    if (isAll || !jumpToCompetitor || jumpToCompetitor !== sn) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById("station-competitor-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
      setJumpToCompetitor("");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isAll, jumpToCompetitor, sn]);
  const openCompetitorStation = (name: string) => {
    setJumpToCompetitor(name);
    setSn(name);
  };
  const updateWeekContext = (field: "weatherByWeekJson" | "eventByWeekJson", values: Record<string, string>, value: string) => {
    update(selected.name, field, JSON.stringify({ ...values, [selectedWeek]: value }));
  };
  const doSave = async () => {
    if (profileSaving) return;
    setProfileSaving(true);
    setProfileSaveError("");
    try {
      await save({ ...cfg, [selected.name]: { ...c } });
      setEditing(false);
      setOriginalCompetitors(null);
      setOriginalCompetitorHistory(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (error) {
      setProfileSaveError(error instanceof Error ? error.message : "保存失败，请重试");
    } finally {
      setProfileSaving(false);
    }
  };
  return (
    <>
      <div className="page-heading station-heading">
        <div>
          <span className="eyebrow">{isAll ? "全场站经营汇总" : "单站经营画像"}</span>
          <h2>{isAll ? `全部场站（${stations.length}个有效场站）` : selected.name}</h2>
          {isAll ? (
            <section className="all-competitor-overview" aria-label="周边竞站价格变化">
              <div className="all-competitor-overview-head">
                <b>周边竞站价格变化</b>
                <small>{competitorOverview.week ? `${competitorOverview.week} 对比 ${competitorOverview.previousWeek || "上周"}` : "暂无竞站周度记录"}</small>
                <span className="up">↑ 涨价 {competitorOverview.rising}</span>
                <span className="down">↓ 降价 {competitorOverview.falling}</span>
                <span>→ 持平 {competitorOverview.steady}</span>
                {competitorOverview.mixed > 0 && <span>↕ 双向调整 {competitorOverview.mixed}</span>}
              </div>
              {changedCompetitors.length ? <>
                <div className="all-competitor-change-list">
                  {(showAllCompetitorChanges ? changedCompetitors : changedCompetitors.slice(0, 4)).map((item) =>
                    <button type="button" key={item.name} onClick={() => openCompetitorStation(item.stations[0])}
                      title={`查看 ${item.stations.join("、")} 的竞站详情`}>
                      <span className="station-label">{item.stations.join("、")}</span>
                      <strong>{item.name}</strong>
                      <span className="period-deltas">{pricePeriods.flatMap((period) => {
                        const delta = item.periods[period];
                        if (delta == null || Math.abs(delta) <= 0.00005) return [];
                        const label = { peak: "尖", high: "峰", flat: "平", valley: "谷" }[period];
                        return [<em key={period} className={delta > 0 ? "up" : "down"}>
                          {label}{delta > 0 ? "↑" : "↓"}{Math.abs(delta).toFixed(4)} 元/度
                        </em>];
                      })}</span>
                    </button>)}
                </div>
                {changedCompetitors.length > 4 && <button type="button" className="all-competitor-expand"
                  onClick={() => setShowAllCompetitorChanges((value) => !value)}>
                  {showAllCompetitorChanges ? "收起" : `展开其余 ${changedCompetitors.length - 4} 个变化`}
                </button>}
              </> : <span className="all-competitor-empty">{competitorOverview.week && competitorOverview.previousWeek
                ? "本周暂无可核实的竞站调价" : "暂无可比数据"}</span>}
              {(competitorOverview.unavailable > 0 || competitorOverview.conflict > 0) &&
                <small className="all-competitor-note">
                  {competitorOverview.unavailable > 0 && `${competitorOverview.unavailable} 个竞站暂无可比数据`}
                  {competitorOverview.unavailable > 0 && competitorOverview.conflict > 0 && " · "}
                  {competitorOverview.conflict > 0 && `${competitorOverview.conflict} 个同名竞站价格记录不一致，待核对`}
                </small>}
            </section>
          ) : editing ? (
            <div className="inline-edit">
              <input
                value={c.location}
                onChange={(e) =>
                  update(selected.name, "location", e.target.value)
                }
                placeholder="填写站场位置"
              />
              <input
                value={c.customers}
                onChange={(e) =>
                  update(selected.name, "customers", e.target.value)
                }
                placeholder="填写主要充电人群"
              />
            </div>
          ) : (
            <div className="station-meta">
              <span>{c.location || "场站位置暂未填写"}</span>
              <span>{c.customers || "主要充电人群暂未填写"}</span>
            </div>
          )}
          {!isAll && <div className="station-context-inline">
        {editing ? (
          <>
            <label>
              {displayWeek(selectedWeek)}天气
              <input
                value={weatherByWeek[selectedWeek] ?? ""}
                onChange={(e) => updateWeekContext("weatherByWeekJson", weatherByWeek, e.target.value)}
                placeholder="填写该周实际天气"
              />
            </label>
            <label>
              {displayWeek(selectedWeek)}特殊事件
              <input
                value={eventByWeek[selectedWeek] ?? ""}
                onChange={(e) => updateWeekContext("eventByWeekJson", eventByWeek, e.target.value)}
                placeholder="填写该周实际事件"
              />
            </label>
          </>
        ) : (
          <>
            <div className="context-readonly">
              <span>{displayWeek(selectedWeek)}天气</span>
              <b>{weatherByWeek[selectedWeek] || "该周暂无记录"}</b>
            </div>
            <div className="context-readonly">
              <span>{displayWeek(selectedWeek)}特殊事件</span>
              <b>{eventByWeek[selectedWeek] || "该周暂无记录"}</b>
            </div>
          </>
        )}
          </div>}
        </div>
        {!isAll && <div className="config-actions">
          {editing && (
            <button className="ghost" onClick={() => {
              reset();
              setEditing(false);
              setOriginalCompetitors(null);
              setOriginalCompetitorHistory(null);
            }}>
              取消
            </button>
          )}
          <button disabled={profileSaving} aria-busy={profileSaving} onClick={() => editing ? void doSave() : (setOriginalCompetitors(c.competitorsJson), setOriginalCompetitorHistory(c.competitorsByWeekJson), setEditing(true))}>
            {profileSaving ? "保存中…" : saved ? "已保存 ✓" : editing ? "保存" : "编辑资料"}
          </button>
        </div>}
      </div>
      {profileSaveError && <p role="alert" className="import-status">{profileSaveError}</p>}
      <div className={`kpi-grid${isAll ? "" : " station-kpi-grid"}`}>
        <Kpi
          icon={<BatteryCharging />}
          label="本周充电量"
          value={`${qty(num(r?.charge))} kWh`}
          change={r?.chargeChange ?? null}
        />
        {!isAll && <Kpi
          icon={<Gauge />}
          label="单枪日均充电量"
          value={r && Number(c.guns) > 0 ? `${(num(r.charge) / Number(c.guns) / 7).toFixed(2)} kWh` : "待补充枪数"}
          sub={Number(c.guns) > 0 ? `${Number(c.guns)}枪 · 本周7天` : "需配置本站枪数"}
        />}
        <MemberRepeatAnalysis week={allWeeks()[wi]} previousWeek={allWeeks()[wi - 1]} operator={operatorFilter} station={sn} allowedNames={stations.map(({name}) => name)} />
        <Kpi
          icon={<CircleDollarSign />}
          label="每度服务费"
          value={`¥${num(r?.servicePerKwh).toFixed(3)}`}
          sub="服务费收入 / kWh"
        />
        <Kpi
          icon={<Zap />}
          label="每度电费利润"
          value={`¥${num(r?.electricityProfitPerKwh).toFixed(3)}`}
          sub="电费利润 / kWh"
        />
        <article className="kpi emphasis">
          <div className="kpi-top">
            <span className="kpi-icon">
              <Gauge />
            </span>
            <span>当周毛利</span>
          </div>
          <div className="kpi-body">
            <strong>{money(num(r?.profit))}</strong>
          </div>
          <div className="kpi-foot">
            <small>重点指标 · 毛利口径</small>
          </div>
        </article>
      </div>
      <div className="content-grid equal">
        <Panel title={isAll ? "全站充电量趋势" : "单站充电量趋势"} sub="尖峰平谷与总充电量；点击总充电量可单独查看">
          <FilteredInteractiveChart
            lines={[
              {
                name: "总充电量",
                color: "#e8fff7",
                data: chosen.records.map((x) => ({
                  week: x.week,
                  value: num(x.charge),
                })),
              },
              ...([ ["peak", "尖段", "#ff6b6b"], ["high", "峰段", "#ffb454"], ["flat", "平段", "#36d399"], ["valley", "谷段", "#6f8cff"] ] as const).map(([key, name, color]) => ({
                name, color,
                data: chosen.records.map((x) => ({ week: x.week, value: num(x[key]) })),
              })),
            ]}
            focusedLine={totalChargeOnly ? "总充电量" : null}
            onFocusLine={(name) => setTotalChargeOnly(name === "总充电量")}
            isolateFocusedLine
            showPrimaryLabels
            showWeeklyChange
            valueFormatter={(value) => `${Math.round(value).toLocaleString("zh-CN")} kWh`}
          />
        </Panel>
        <Panel title={isAll ? "全站毛利趋势" : "单站毛利趋势"} sub="服务费利润与电费利润汇总">
          <FilteredInteractiveChart
            lines={[
              {
                name: "毛利",
                color: "#ffb454",
                data: chosen.records.map((x) => ({
                  week: x.week,
                  value: num(x.profit),
                })),
              },
            ]}
            showPrimaryLabels
            valueFormatter={(value) => `¥${Math.round(value).toLocaleString("zh-CN")}`}
          />
        </Panel>
      </div>
      {!isAll && r && <Panel title="当周运营分析" sub={displayWeek(r.week)}>
        <p>{stationAnalysis(selected, r.week, c)}</p>
      </Panel>}
      <StationHistoryTable station={chosen} onRecordSave={onRecordSave} aggregate={isAll} />
      {!isAll && <div id="station-competitor-detail"><StationCompetitorSection station={selected} week={selectedWeek} editing={editing} cfg={c} update={update} startEditing={() => { if (!editing) { setOriginalCompetitors(c.competitorsJson); setOriginalCompetitorHistory(c.competitorsByWeekJson); setEditing(true); } }} /></div>}
    </>
  );
}
function Business({ wi, sn, onStationSelect }: { wi: number; sn: string; onStationSelect:(name:string)=>void }) {
  const week = allWeeks()[wi],
    [analysisView, setAnalysisView] = useState<"contribution" | "diagnosis">("contribution"),
    [diagnosisMode, setDiagnosisMode] = useState<"fast" | "slow" | "mixed" | "unknown" | null>(null),
    [classified, setClassified] = useState<Awaited<ReturnType<typeof loadModeData>> | null>(null),
    [classificationError, setClassificationError] = useState(""),
    canEdit = useContext(OperatorContext),
    { cfg } = useConfigs(),
    [editingStation, setEditingStation] = useState<string | null>(null),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false),
    [savedStation, setSavedStation] = useState<string | null>(null),
    editorRef = useRef<HTMLParagraphElement | null>(null),
    rows = scope(sn)
      .map((s) => ({ station: s, record: recordAt(s, wi) }))
      .filter((item): item is { station: S; record: R } => Boolean(item.record))
      .sort((a, b) => (b.record.profit ?? -Infinity) - (a.record.profit ?? -Infinity)),
    attention = rows
      .filter((x) => num(x.record.chargeChange) < -0.12)
      .sort((a, b) => num(a.record.chargeChange) - num(b.record.chargeChange)),
    changes = rows.flatMap((item) => {
      const previous = recordAt(item.station, wi - 1);
      if (!previous || wi <= 0 || item.record.charge == null || previous.charge == null) return [];
      const priorCharge = num(previous.charge);
      if (priorCharge <= 0) return [];
      return [{ ...item, delta: num(item.record.charge) - priorCharge, rate: num(item.record.charge) / priorCharge - 1 }];
    }).sort((a, b) => Math.abs(b.rate) - Math.abs(a.rate)).slice(0, 5),
    range = week ? sundaySaturdayRange(week) : null,
    priorStart = range ? new Date(Date.parse(range.start + "T00:00:00Z") - 7 * 86400000).toISOString().slice(0, 10) : "",
    doSave = async (name: string) => {
      if (!canEdit || saving || !week) return;
      setSaving(true);
      setSaveError("");
      try {
        await saveManualStationAnalysis(name, week, editorRef.current?.innerText.trim() ?? "");
        setEditingStation(null);
        setSavedStation(name);
        setTimeout(() => setSavedStation(null), 1500);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "分析保存失败，请重试");
      } finally {
        setSaving(false);
      }
    };
  useEffect(() => {
    if (!range) return;
    let live = true;
    setClassified(null);
    loadModeData(priorStart, range.end).then((result) => {
      if (live) { setClassified(result); setClassificationError(""); }
    }).catch(() => { if (live) setClassificationError("分类数据读取失败，请稍后重试"); });
    return () => { live = false; };
  }, [priorStart, range?.end]);
  const renderAnalysisBlock = (item: (typeof rows)[number]) => {
    const name = item.station.name,
      value = conciseStationDiagnosis(item.station, week, { ...emptyConfig, ...cfg[name] }),
      editing = editingStation === name;
    return (
      <div className="analysis-view">
        <p
          key={`${name}-${week}-${editing ? "editing" : "view"}`}
          ref={editing ? editorRef : undefined}
          contentEditable={editing && canEdit}
          suppressContentEditableWarning
          aria-label={`${name}运营分析`}
        >{value || "暂未填写运营分析"}</p>
        {canEdit && <div className="analysis-actions">
          {editing ? <>
            <button className="ghost" disabled={saving} onClick={() => setEditingStation(null)}>取消</button>
            <button className="save-button" disabled={saving} onClick={() => doSave(name)}>
              {saving ? "保存中…" : "保存"}
            </button>
          </> : <button onClick={() => { setSaveError(""); setEditingStation(name); }}>
            {value ? "编辑" : "添加分析"}
          </button>}
          {savedStation === name && !editing && <small className="up">已保存 ✓</small>}
        </div>}
        {editing && saveError && <small className="down">{saveError}</small>}
      </div>
    );
  };
  const modeDiagnosis = (analysisMode: "fast" | "slow") => {
    if (classificationError) return classificationError;
    if (!classified) return "正在读取分类记录…";
    const classifiedRows = scope(sn).map((station) => {
      const facts = classified.facts.filter((fact) => fact.stationName === station.name && fact.mode === analysisMode);
      const current = facts.filter((fact) => range && fact.date >= range.start && fact.date <= range.end);
      const previous = facts.filter((fact) => range && fact.date >= priorStart && fact.date < range.start);
      return { name: station.name, charge: current.length ? current.reduce((sum, fact) => sum + fact.charge, 0) : null,
        previous: previous.length ? previous.reduce((sum, fact) => sum + fact.charge, 0) : null };
    });
    const recorded = classifiedRows.filter((item) => item.charge != null);
    if (!recorded.length) return `本周${analysisMode === "fast" ? "快充" : "慢充"}待导入分类数据，暂无可核实的经营结论。`;
    const comparable = recorded.filter((item) => item.previous != null);
    const charge = recorded.reduce((sum, item) => sum + Number(item.charge), 0);
    const changes = comparable.map((item) => ({ name: item.name, delta: Number(item.charge) - Number(item.previous) })).sort((a, b) => b.delta - a.delta);
    const highest = changes[0], lowest = changes.at(-1);
    const leader = highest && highest.delta > 0 ? `主要增长来自${highest.name}（+${highest.delta.toLocaleString("zh-CN", { maximumFractionDigits: 1 })}度）。` : "";
    const laggard = lowest && lowest.delta < 0 ? `主要下降来自${lowest.name}（${lowest.delta.toLocaleString("zh-CN", { maximumFractionDigits: 1 })}度）。` : "";
    return `本周${analysisMode === "fast" ? "快充" : "慢充"}有${recorded.length}站录入真实分类电量，合计${charge.toLocaleString("zh-CN", { maximumFractionDigits: 1 })}度；其中${comparable.length}站有上周同模式记录可比较。${leader}${laggard}${recorded.length < scope(sn).length ? `其余${scope(sn).length - recorded.length}站分类待补充，未按零值处理。` : ""}`;
  };
  const modeGroups = { fast: [] as typeof rows, slow: [] as typeof rows, mixed: [] as typeof rows, unknown: [] as typeof rows };
  for (const item of rows) {
    const profile = stationCatalog.find((station) => station.name === item.station.name);
    const hasFast = Number(profile?.fastGuns) > 0;
    const hasSlow = Number(profile?.slowGuns) > 0;
    modeGroups[hasFast && hasSlow ? "mixed" : hasFast ? "fast" : hasSlow ? "slow" : "unknown"].push(item);
  }
  const renderStationDiagnosis = (item: (typeof rows)[number]) => (
    <div key={item.station.name} className={num(item.record.chargeChange) < 0 ? "negative" : "positive"}>
      <header><b>{item.station.name}</b><span>电量 {pct(item.record.chargeChange)}</span></header>
      <p>充电量 {qty(num(item.record.charge))} kWh · 毛利 {item.record.profit == null ? "待核算" : money(item.record.profit)} · 毛利环比 {pct(rowProfitChange(item))}</p>
      {renderAnalysisBlock(item)}
    </div>
  );
  return (
    <>
      <div className="page-heading business-head">
        <div>
          <span className="eyebrow">当周经营诊断</span>
          <h2>{displayWeek(week)} 全场站分析</h2>
          <p>优先关注严重下降站点，再查看完整毛利排名与全场诊断。</p>
        </div>
        <span className="attention-count">重点关注 {attention.length} 个</span>
      </div>
      <div className="business-analysis-controls">
        <div className="metric-switch"><button className={analysisView === "contribution" ? "active" : ""} onClick={() => setAnalysisView("contribution")}>各站毛利排名</button><button className={analysisView === "diagnosis" ? "active" : ""} onClick={() => { setAnalysisView("diagnosis"); setDiagnosisMode(null); }}>全场站数据诊断分析</button></div>
        {analysisView === "diagnosis" && <div className="business-mode-tabs" aria-label="选择逐站分析类型">
          {(["fast", "slow", "mixed", "unknown"] as const).filter((mode) => mode !== "unknown" || modeGroups.unknown.length > 0).map((mode) => (
            <button key={mode} className={diagnosisMode === mode ? "active" : ""} onClick={() => setDiagnosisMode(mode)}>
              {mode === "fast" ? "快充" : mode === "slow" ? "慢充" : mode === "mixed" ? "混合站" : "模式待补充"}
              <small>{modeGroups[mode].length}站</small>
            </button>
          ))}
        </div>}
      </div>
      {analysisView === "contribution" && <div className="business-ranking-grid">
        <Panel title="毛利排名" sub="金额与箭头均为毛利；对比上周实际毛利" extra="business-rank-panel"><BarList rows={rows} scrollable onStationSelect={onStationSelect} /></Panel>
        <Panel title="充电量环比变化最大的5站" sub="本周对比上周，按环比变化幅度排序" extra="business-rank-panel">
          <div className="business-change-list">{changes.length ? changes.map((x) => <button type="button" onClick={()=>onStationSelect(x.station.name)} aria-label={`查看${x.station.name}场站分析`} key={x.station.name}>
            <b>{x.station.name}</b><strong className={x.rate >= 0 ? "up" : "down"}>{x.rate >= 0 ? "↑" : "↓"} {Math.abs(x.rate * 100).toFixed(1)}%</strong><small>{x.delta >= 0 ? "+" : ""}{qty(x.delta)} kWh</small>
          </button>) : <p className="empty-note">暂无可比较的上周电量</p>}</div>
        </Panel>
        <Panel title="下降最严重的3站" sub="充电量环比下降超过12%，按降幅排序" extra="business-rank-panel">
          <div className="business-change-list">{attention.length ? attention.slice(0, 3).map((x) => <button type="button" onClick={()=>onStationSelect(x.station.name)} aria-label={`查看${x.station.name}场站分析`} key={x.station.name}>
            <b>{x.station.name}</b><strong className="down">{pct(x.record.chargeChange)}</strong>
          </button>) : <p className="empty-note">本周暂无符合条件的场站</p>}</div>
        </Panel>
      </div>}
      {analysisView === "diagnosis" && diagnosisMode && <section className="business-mode-diagnoses">
        {(diagnosisMode === "fast" || diagnosisMode === "slow") && <p className="business-diagnosis-summary">{modeDiagnosis(diagnosisMode)}</p>}
        {diagnosisMode === "mixed" && <p className="business-diagnosis-summary">以下为站点总体经营分析，快慢充分类电量不在此重复累计。</p>}
        <div className="diagnosis-grid">{modeGroups[diagnosisMode].map(renderStationDiagnosis)}</div>
      </section>}
    </>
  );
}
function StationCompetitorSection({ station, week, editing, cfg, update, startEditing }: {
  station: S;
  week: string;
  editing: boolean;
  cfg: StationConfig;
  update: (n: string, k: keyof StationConfig, v: string) => void;
  startEditing: () => void;
}) {
  return (
      <CompetitorEditor
        station={station}
        week={week}
        editing={editing}
        cfg={cfg}
        update={update}
        startEditing={startEditing}
      />
  );
}
type Competitor = {
  name: string;
  distance: string;
  guns: string;
  peak: string;
  high: string;
  flat: string;
  valley: string;
  electricity?: PeriodPrice;
  service?: PeriodPrice;
  total?: PeriodPrice;
  platform?: string;
  effectiveDate?: string;
};
function CompetitorEditor({
  station,
  week: stationWeek,
  editing,
  cfg,
  update,
  startEditing,
}: {
  station: S;
  week: string;
  editing: boolean;
  cfg: StationConfig;
  update: (n: string, k: keyof StationConfig, v: string) => void;
  startEditing: () => void;
}) {
  const history = readCompetitorHistory(cfg.competitorsByWeekJson);
  const ownMarketWeeks = safeJson<Record<string, Record<string, PeriodPrice>>>(cfg.marketPricesByPlatformJson, {});
  const ownOriginalWeeks = safeJson<Record<string, PeriodPrice>>(cfg.ownOriginalPricesJson, {});
  const ownElectricityWeeks = safeJson<Record<string, PeriodPrice>>(cfg.electricityPricesJson, {});
  const ownServiceWeeks = safeJson<Record<string, PeriodPrice>>(cfg.servicePricesJson, {});
  const availableWeeks = [...new Set([
    ...allWeeks(), ...Object.keys(history),
    ...Object.keys(ownElectricityWeeks), ...Object.keys(ownServiceWeeks),
    ...Object.values(ownMarketWeeks).flatMap((prices) => Object.keys(prices)),
    ...Object.keys(ownOriginalWeeks),
  ])].sort((left, right) => weekOrderValue(left) - weekOrderValue(right));
  const [chosenWeek, setChosenWeek] = useState<{ base: string; station: string; value: string }>({ base: "", station: "", value: "" });
  const week = chosenWeek.base === stationWeek && chosenWeek.station === station.name && availableWeeks.includes(chosenWeek.value)
    ? chosenWeek.value : stationWeek;
  const latestWeek = availableWeeks.at(-1) || station.records.at(-1)?.week || "";
  const legacyCompetitors = safeJson<Competitor[]>(cfg.competitorsJson, []);
  const emptyCompetitorPrices = (c: Competitor): Competitor => ({
    ...c, peak: "", high: "", flat: "", valley: "",
    electricity: blankPrice(), service: blankPrice(), total: blankPrice(),
  });
  const competitorPriceWeek = Object.keys(history)
    .filter((candidate) => weekOrderValue(candidate) <= weekOrderValue(week))
    .sort((a, b) => weekOrderValue(b) - weekOrderValue(a))[0];
  const competitors = (history[week] || (competitorPriceWeek
    ? history[competitorPriceWeek]
    : week === latestWeek ? legacyCompetitors : editing ? legacyCompetitors.map(emptyCompetitorPrices) : []))
    .map((row) => ({ ...row, distance: row.distance || knownCompetitorDistance(history, row.name, legacyCompetitors) }));
  const priorWeek = availableWeeks[availableWeeks.indexOf(week) - 1];
  const previousCompetitors = history[week] && priorWeek ? history[priorWeek] : undefined;
  const changes = compareCompetitorWeeks(history[week] || [], previousCompetitors);
  const keys = ["peak", "high", "flat", "valley"] as const;
  const labels = { peak: "尖", high: "峰", flat: "平", valley: "谷" };
  const [marketPlatform, setMarketPlatform] = useState("已导入");
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountInput, setDiscountInput] = useState("100");
  const [serviceInput, setServiceInput] = useState<PeriodPrice>(blankPrice());
  const originalServices = safeJson<Record<string, PeriodPrice>>(cfg.ownOriginalServicePricesJson, {});
  const activityDiscounts = safeJson<Record<string, Record<string, number>>>(cfg.marketActivityDiscountsJson, {});
  // Station platform prices are effective versions, usually monthly. Competitor
  // observations remain weekly. An entry collected later in the same month can
  // supply that month's base price when no earlier version exists.
  const effectiveVersion = (versions: Record<string, PeriodPrice>, target: string) =>
    Object.keys(versions).filter((candidate) => weekOrderValue(candidate) <= weekOrderValue(target))
      .sort((left, right) => weekOrderValue(right) - weekOrderValue(left))[0]
    || Object.keys(versions).filter((candidate) => candidate.slice(0, candidate.indexOf("月") + 1) === target.slice(0, target.indexOf("月") + 1))
      .sort((left, right) => weekOrderValue(left) - weekOrderValue(right))[0];
  const platformBreakdownFor = (target: string) => {
    const originalWeek = effectiveVersion(ownOriginalWeeks, target);
    const original = originalWeek ? { ...blankPrice(), ...ownOriginalWeeks[originalWeek] } : blankPrice();
    const explicitWeek = effectiveVersion(originalServices, target);
    const explicit = explicitWeek ? { ...blankPrice(), ...originalServices[explicitWeek] } : blankPrice();
    const electricityWeek = effectiveVersion(ownElectricityWeeks, target);
    const electricity = electricityWeek ? ownElectricityWeeks[electricityWeek] : undefined;
    const service = { ...explicit };
    for (const key of keys) {
      if (service[key] !== "" || !electricity) continue;
      const total = numericPrice(original[key]);
      const power = numericPrice(electricity[key]);
      if (total != null && power != null && total >= power) service[key] = (total - power).toFixed(4);
    }
    return { original, service, originalWeek };
  };
  const { original: ownOriginal, service: ownOriginalService, originalWeek: originalDisplayWeek } = platformBreakdownFor(week);
  const originalBreakdown = calculateDiscountedPeriods(ownOriginal, ownOriginalService, 100);
  const marketForWeek = (selectedWeek: string) =>
    resolveWeeklyPrice(ownMarketWeeks[marketPlatform]
      ? JSON.stringify(ownMarketWeeks[marketPlatform])
      : marketPlatform === "已导入" ? cfg.externalPricesJson : "", selectedWeek);
  const effectiveOwnPrice = (selectedWeek: string): PeriodPrice | null => {
    const market = marketForWeek(selectedWeek);
    const rate = activityDiscounts[marketPlatform]?.[selectedWeek];
    const { original, service } = platformBreakdownFor(selectedWeek);
    const discounted = rate == null ? null : calculateDiscountedPeriods(original, service, rate).total;
    const result = discounted && Object.values(discounted).some((value) => value !== "")
      ? { ...market, ...Object.fromEntries(Object.entries(discounted).filter(([, value]) => value !== "")) } as PeriodPrice
      : market;
    return Object.values(result).some((value) => value !== "") ? result : null;
  };
  const ownT = effectiveOwnPrice(week) || blankPrice();
  const ownActivityBreakdown = deriveActivityComponents(ownOriginal, ownOriginalService, ownT);
  const validDiscount = discountInput.trim() !== "" && Number.isFinite(Number(discountInput))
    && Number(discountInput) >= 0 && Number(discountInput) <= 100;
  const draftBreakdown = validDiscount
    ? calculateDiscountedPeriods(ownOriginal, serviceInput, Number(discountInput))
    : null;
  // The selected comparison week owns its activity discount, independently of
  // the platform tariff version that supplies the monthly base price.
  const discountWeek = week;
  const canApplyDiscount = editing && !!discountWeek && Object.values(ownOriginal).some(Boolean) && validDiscount
    && (["peak", "high", "flat", "valley"] as const).every((key) =>
      ownOriginal[key] === "" || draftBreakdown?.total[key] !== "");
  const openDiscount = () => {
    setServiceInput(ownOriginalService);
    setDiscountInput(String(activityDiscounts[marketPlatform]?.[discountWeek || ""] ?? 100));
    setDiscountOpen(true);
  };
  const applyDiscount = () => {
    if (!canApplyDiscount || !discountWeek) return;
    update(station.name, "marketActivityDiscountsJson", JSON.stringify({
      ...activityDiscounts,
      [marketPlatform]: { ...activityDiscounts[marketPlatform], [discountWeek]: Number(discountInput) },
    }));
    setDiscountOpen(false);
    setChosenWeek({ base: stationWeek, station: station.name, value: discountWeek });
  };
  const advantageChange = competitorAdvantageChange(
    history[week] || [], previousCompetitors, effectiveOwnPrice(week), priorWeek ? effectiveOwnPrice(priorWeek) : null,
  );
  const [sortBy, setSortBy] = useState<"distance" | "low" | "high" | "diff">(
    "distance",
  );
  const [threatOnly, setThreatOnly] = useState(false);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [ownExpanded, setOwnExpanded] = useState(false);
  const validPrice = numericPrice;
  const price = (value: string | number | undefined, digits = 2) => {
    const n = validPrice(value);
    return n != null ? `¥${n.toFixed(digits)}` : "—";
  };
  const composite = (p: PeriodPrice) => {
    const values = keys
      .map((k) => validPrice(p[k]))
      .filter((v): v is number => v != null);
    return values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
  };
  const distanceValue = (value: string) => {
    const n = Number((value || "").match(/[\d.]+/)?.[0]);
    return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
  };
  const ownAverage = composite(ownT);
  const rows = competitors
    .map((c, index) => {
      const hasSplit = Boolean(c.electricity || c.service),
        total = Object.fromEntries(keys.map((key) => {
          const electricity = validPrice(c.electricity?.[key]),
            service = validPrice(c.service?.[key]),
            legacy = validPrice(c.total?.[key] ?? c[key]);
          return [key, legacy != null
            ? String(legacy)
            : hasSplit && electricity != null && service != null
              ? String(electricity + service)
              : ""];
        })) as PeriodPrice,
        average = composite(total),
        comparableDiffs = keys.flatMap((key) => {
          const own = validPrice(ownT[key]), competitor = validPrice(total[key]);
          return own == null || competitor == null ? [] : [competitor - own];
        }),
        diff = comparableDiffs.length
          ? comparableDiffs.reduce((sum, value) => sum + value, 0) / comparableDiffs.length
          : null;
      return {
        c,
        index,
        total,
        average,
        diff,
        distance: distanceValue(c.distance),
      };
    })
    .filter((x) => x.c.name);
  const pricedRows = rows.filter((row) => row.average != null);
  const rankValues = [ownAverage, ...rows.map((row) => row.average)]
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b);
  const ranking =
    ownAverage != null ? rankValues.findIndex((v) => v === ownAverage) + 1 : 0;
  const lowestRow = [...rows]
    .filter((row): row is typeof row & { average: number } => row.average != null)
    .sort((a, b) => a.average - b.average)[0];
  const nearestRow = [...rows]
    .filter((row) => Number.isFinite(row.distance))
    .sort((a, b) => a.distance - b.distance)[0];
  const comparableRows = rows.filter((row): row is typeof row & { diff: number } => row.diff != null);
  const advantage = comparableRows.length
    ? comparableRows.reduce((sum, row) => sum + row.diff, 0) / comparableRows.length : null;
  const cheaperThan = comparableRows.filter((row) => row.diff > 0.00005).length;
  const dearerThan = comparableRows.filter((row) => row.diff < -0.00005).length;
  const nearPrice = comparableRows.length - cheaperThan - dearerThan;
  const competition =
    advantage == null ? "待补充价格" : advantage > 0.05 ? "较强" : advantage < -0.03 ? "较弱" : "接近";
  const sorted = [...rows]
    .filter((row) => !threatOnly || (row.diff != null && row.diff < -0.03))
    .sort((a, b) =>
      sortBy === "distance"
        ? a.distance - b.distance
        : sortBy === "low"
          ? (a.average ?? Number.POSITIVE_INFINITY) - (b.average ?? Number.POSITIVE_INFINITY)
          : sortBy === "high"
            ? (b.average ?? Number.NEGATIVE_INFINITY) - (a.average ?? Number.NEGATIVE_INFINITY)
            : Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0),
    );
  const judgment = (diff: number | null) =>
    diff == null
      ? { label: "待补充价格", cls: "near" }
      : diff > 0.03
      ? { label: "本站便宜", cls: "safe" }
      : diff < -0.03
        ? { label: "竞站便宜", cls: "threat" }
        : { label: "价格接近", cls: "near" };
  const setOwn = (key: keyof PeriodPrice, value: string) =>
    update(
      station.name,
      (
        {
          peak: "weeklyPeak",
          high: "weeklyHigh",
          flat: "weeklyFlat",
          valley: "weeklyValley",
        } as const
      )[key],
      value,
    );
  const updateCompetitors = (next: Competitor[]) => {
    update(station.name, "competitorsByWeekJson", JSON.stringify(saveCompetitorWeek(history, week, next)));
    if (week === latestWeek) update(station.name, "competitorsJson", JSON.stringify(next));
  };
  const change = (
    i: number,
    group: "electricity" | "service",
    key: keyof PeriodPrice,
    value: string,
  ) => {
    const next = competitors.map((c, index) =>
      index === i
        ? {
            ...c,
            [group]: { ...blankPrice(), ...c[group], [key]: value },
            total: {
              ...blankPrice(),
              ...c.total,
              [key]: (() => {
                const own = validPrice(value),
                  other = validPrice((group === "electricity" ? c.service : c.electricity)?.[key]);
                return own == null || other == null ? "" : String(own + other);
              })(),
            },
            [key]: (() => {
              const own = validPrice(value),
                other = validPrice((group === "electricity" ? c.service : c.electricity)?.[key]);
              return own == null || other == null ? "" : String(own + other);
            })(),
          }
        : c,
    );
    updateCompetitors(next);
  };
  const changeBase = (i: number, key: "name" | "distance" | "guns" | "platform" | "effectiveDate", value: string) =>
    updateCompetitors(competitors.map((competitor, index) =>
      index === i ? { ...competitor, [key]: value } : competitor,
    ));
  const addCompetitor = () => {
    const next = [
      ...competitors,
      {
        name: "新竞站",
        distance: "",
        guns: "",
        peak: "",
        high: "",
        flat: "",
        valley: "",
        electricity: blankPrice(),
        service: blankPrice(),
        total: blankPrice(),
      },
    ];
    updateCompetitors(next);
    setExpanded((current) => [...current, next.length - 1]);
  };
  const removeCompetitor = (i: number) => {
    if (!window.confirm(`确定删除“${competitors[i]?.name || "该竞站"}”吗？保存后生效。`)) return;
    updateCompetitors(competitors.filter((_, index) => index !== i));
    setExpanded((current) => current.filter((index) => index !== i).map((index) => index > i ? index - 1 : index));
  };
  const renderPriceRows = ({
    e,
    s,
    t,
    editableIndex,
  }: {
    e: PeriodPrice;
    s: PeriodPrice;
    t: PeriodPrice;
    editableIndex?: number;
  }) => (
    <div className="compact-fee-details">
      {(
        [
          ["电费", e],
          ["服务费", s],
          ["总费用", t],
        ] as [string, PeriodPrice][]
      ).map(([label, p]) => (
        <div key={label} className={label === "总费用" ? "total-fee" : ""}>
          <b>{label}</b>
          {keys.map((k) => (
            <span key={k}>
              <small>{labels[k]}</small>
              {editing && editableIndex !== undefined && label !== "总费用" ? (
                <input
                  value={p[k] || ""}
                  onChange={(event) =>
                    change(
                      editableIndex,
                      label === "电费" ? "electricity" : "service",
                      k,
                      event.target.value,
                    )
                  }
                />
              ) : (
                price(p[k], 4)
              )}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <Panel
      title="本站与周边竞站"
      sub="活动价用于竞站对比"
      extra="ranking compact-competitor-panel"
      actions={<div className="competitor-tools">
        <select value={week} onChange={(event) => setChosenWeek({ base: stationWeek, station: station.name, value: event.target.value })} aria-label="竞站价格周次">
          {availableWeeks.map((value) => <option value={value} key={value}>{displayWeek(value)}</option>)}
        </select>
        <select value={marketPlatform} onChange={(event) => setMarketPlatform(event.target.value)} aria-label="外显价平台">
          {[...new Set(["已导入", "新电途", "快电", ...Object.keys(ownMarketWeeks)])].map((platform) => <option key={platform}>{platform}</option>)}
        </select>
        <select value={sortBy} onChange={(event) => setSortBy(event.target.value as typeof sortBy)} aria-label="竞站排序">
          <option value="distance">距离最近</option>
          <option value="low">价格最低</option>
          <option value="high">价格最高</option>
          <option value="diff">与本站差价最大</option>
        </select>
        <label><input type="checkbox" checked={threatOnly} onChange={(event) => setThreatOnly(event.target.checked)} />只看比本站便宜的竞站</label>
        {editing && <button className="add-competitor-button" onClick={addCompetitor}>新增竞站</button>}
      </div>}
    >
      <div
        className={
          "competitor-summary " + (competition === "较弱" ? "weak" : "")
        }
      >
        <div>
          <span>价格竞争力</span>
          <b>{competition}</b>
        </div>
        <div>
          <span>周边竞站</span>
          <b>{rows.length}个</b>
        </div>
        <div>
          <span>本站价格排名</span>
          <b>
            {ranking || "—"}/{pricedRows.length + 1}
          </b>
        </div>
        <div>
          <span>{advantage == null ? "与周边均价" : advantage >= 0 ? "低于周边均价" : "高于周边均价"}</span>
          <b>{advantage == null ? "待补充价格" : `${price(Math.abs(advantage))}/kWh`}</b>
        </div>
        <div>
          <span>最低价竞站</span>
          <b>{lowestRow?.c.name || "—"}</b>
        </div>
        <div>
          <span>最近竞站</span>
          <b>{nearestRow?.c.name || "待补充距离"}</b>
        </div>
        <p>
          {competition === "较弱"
            ? "⚠ 本站价格高于周边平均水平"
            : competition === "较强"
              ? "✓ 本站价格具备竞争优势"
              : "≈ 本站价格与周边平均水平接近"}
        </p>
      </div>
      <div className="competitor-week-change" aria-label="当前价格优势">
        <b>本站活动价 vs ${competitorPriceWeek && competitorPriceWeek !== week ? displayWeek(competitorPriceWeek) : "本周"}竞站价</b>
        <span>{advantage == null ? "暂无可比数据" :
          `本站低于 ${cheaperThan} 家、高于 ${dearerThan} 家、同价 ${nearPrice} 家；${advantage >= 0 ? "平均低" : "平均高"} ${Math.abs(advantage).toFixed(4)} 元/度`}</span>

      </div>
      <div className="competitor-week-change" aria-label="竞站价格周度变化">
        <b>本周对比上周 · 可比时段均价</b>
        {changes.comparable ? <>
          <span className="up">↑ 涨价 {changes.rising}</span>
          <span className="down">↓ 降价 {changes.falling}</span>
          <span>→ 持平 {changes.steady}</span>
          <span>变化最大：{changes.largest && Math.abs(changes.largest.delta) > 0.00005
            ? `${changes.largest.name}（${changes.largest.delta > 0 ? "↑" : "↓"}${Math.abs(changes.largest.delta).toFixed(4)} 元/度）`
            : "无变动"}</span>
        </> : <span>暂无可比数据</span>}
        {!history[week] && week === latestWeek && <span>现有价格尚未记录周次，编辑价格后建立本周记录</span>}
        <span className={advantageChange == null ? "" : advantageChange > 0.00005 ? "up" : advantageChange < -0.00005 ? "down" : ""}>
          优势较上周：{advantageChange == null ? "暂无可比数据" : advantageChange > 0.00005 ? `增强 ${advantageChange.toFixed(4)} 元/度` : advantageChange < -0.00005 ? `减弱 ${Math.abs(advantageChange).toFixed(4)} 元/度` : "基本持平"}
        </span>
      </div>
      <div className="competitor-table">
        <div className="competitor-table-head">
          <span>站点名称</span>
          <span>枪数</span>
          <span>距离</span>
          {keys.map((k) => (
            <span key={k}>{labels[k]}</span>
          ))}
          <span>与本站差价</span>
          <span>价格判断</span>
          <span>详情</span>
        </div>
        <div className="competitor-entry own-entry">
          <div className="competitor-row own-row">
            <b>本站 · {station.name}<small>活动价 · {marketPlatform}</small></b>
            <span>{cfg.guns ? `${cfg.guns}枪` : "—"}</span>
            <span>本站</span>
            {keys.map((k) => (
              <span key={k}>{price(ownT[k])}</span>
            ))}
            <span>—</span>
            <em>本站</em>
            <button onClick={() => setOwnExpanded((value) => !value)}>
              {ownExpanded ? "收起详情" : "价格详情"}
            </button>
          </div>
          {ownExpanded && <div className="own-price-detail own-card-detail">
            <div className="own-card-detail-head"><b>本站价格详情</b><button type="button" onClick={() => setOwnExpanded(false)}>收起 ×</button></div>
            <div className="own-compare-scroll">
              <div className="own-compare-table" role="table" aria-label="本站平台原价与活动价对照">
                <div className="own-compare-heading" role="row"><span>价格</span><span>费用</span>{keys.map((key) => <span key={key}>{labels[key]}</span>)}<span aria-hidden="true" /></div>
                <div className="own-compare-body" role="rowgroup">
                  <div className="own-compare-group original"><b>平台原价</b><small>经营基础价</small></div>
                  <div className="own-compare-label">电费</div>{keys.map((key) => <span key={key}>{price(originalBreakdown.electricity[key], 4)}</span>)}<span className="own-compare-spacer" aria-hidden="true" />
                  <div className="own-compare-label">服务费</div>{keys.map((key) => <span key={key}>{price(ownOriginalService[key], 4)}</span>)}<span className="own-compare-spacer" aria-hidden="true" />
                  <div className="own-compare-label total">总价</div>{keys.map((key) => <strong key={key}>{price(ownOriginal[key], 4)}</strong>)}<span className="own-compare-spacer" aria-hidden="true" />
                </div>
                <div className="own-compare-body activity" role="rowgroup">
                  <div className="own-compare-group activity"><b>活动价</b><small>竞站比价</small><button type="button" onClick={() => { if (!editing) startEditing(); openDiscount(); }}>编辑折扣 ✎</button></div>
                  <div className="own-compare-label">电费</div>{keys.map((key) => <span key={key}>{price(ownActivityBreakdown.electricity[key], 4)}</span>)}<span className="own-compare-spacer" aria-hidden="true" />
                  <div className="own-compare-label">服务费</div>{keys.map((key) => <span key={key}>{price(ownActivityBreakdown.service[key], 4)}</span>)}<span className="own-compare-spacer" aria-hidden="true" />
                  <div className="own-compare-label total">总价</div>{keys.map((key) => <strong key={key}>{price(ownT[key], 4)}</strong>)}<span className="own-compare-spacer" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>}
          {discountOpen && <div className="own-discount-overlay" role="dialog" aria-modal="true" aria-label="编辑活动服务费折扣" onMouseDown={(event) => { if (event.target === event.currentTarget) setDiscountOpen(false); }}>
            <div className="own-discount-dialog">
              <div className="own-discount-head"><b>编辑活动服务费折扣{discountWeek ? ` · ${discountWeek}` : ""}</b><button type="button" onClick={() => setDiscountOpen(false)} aria-label="关闭">×</button></div>
              <label>服务费折扣 <input type="number" min="0" max="100" step="0.01" value={discountInput} onChange={(event) => setDiscountInput(event.target.value)} /> %</label>
              <div className="own-discount-presets">{[70, 75, 80, 85, 100].map((rate) => <button type="button" className={Number(discountInput) === rate ? "active" : ""} key={rate} onClick={() => setDiscountInput(String(rate))}>{rate === 100 ? "不打折" : `${rate / 10} 折`}</button>)}</div>
              {keys.some((key) => ownOriginal[key] !== "" && ownOriginalService[key] === "") && <div className="own-service-inputs"><b>该时段平台原价缺少可核对的电费/服务费构成，请先在价格管理中补齐。</b></div>}
              <div className="own-discount-preview">{keys.filter((key) => ownOriginal[key] !== "").map((key) => <div key={key}><span>{labels[key]}段活动总价</span><b>{price(draftBreakdown?.total[key], 4)}</b></div>)}</div>
              {!canApplyDiscount && <small>请检查折扣和平台原价构成。</small>}
              <footer><button type="button" onClick={() => setDiscountOpen(false)}>取消</button><button type="button" disabled={!canApplyDiscount} onClick={applyDiscount}>应用折扣</button></footer>
            </div>
          </div>}
        </div>
        {sorted.map(({ c, index, total, diff }) => {
          const state = judgment(diff),
            isLowest = lowestRow?.index === index,
            isOpen = expanded.includes(index),
            weeklyChange = changes.changes.get(c.name.trim().replace(/\s+/g, " "));
          return (
            <div className={"competitor-entry " + state.cls} key={index}>
              <div className="competitor-row">
                {editing ? (
                  <input className="competitor-base-input" value={c.name} onChange={(event) => changeBase(index, "name", event.target.value)} aria-label="竞站名称" />
                ) : (
                  <b>
                    {c.name}
                    {isLowest && <small className="lowest-tag">最低价</small>}
                  </b>
                )}
                {editing ? (
                  <input className="competitor-base-input" value={c.guns || ""} onChange={(event) => changeBase(index, "guns", event.target.value)} placeholder="如 12" aria-label="竞站枪数" />
                ) : <span>{c.guns ? `${c.guns}枪` : "待补充"}</span>}
                {editing ? (
                  <input className="competitor-base-input" value={c.distance} onChange={(event) => changeBase(index, "distance", event.target.value)} placeholder="如 1.2km" aria-label="竞站距离" />
                ) : <span>{c.distance || "待补充距离"}</span>}
                {keys.map((k) => {
                  const delta = weeklyChange?.periods[k];
                  return <span className="competitor-period-price" key={k}>{price(total[k])}
                    {delta == null ? <small>暂无可比数据</small> : Math.abs(delta) > 0.00005 ? <small className={delta > 0 ? "up" : "down"}>
                      {delta > 0 ? "↑" : "↓"} {Math.abs(delta).toFixed(4)} 元/度
                    </small> : null}
                  </span>;
                })}
                <span className={state.cls}>
                  {diff == null ? "—" : `${diff >= 0 ? "+" : "-"}${price(Math.abs(diff))}/kWh`}
                </span>
                <em className={state.cls}>{state.label}</em>
                <div className="competitor-row-actions">
                  <button
                    onClick={() =>
                      setExpanded((v) =>
                        v.includes(index)
                          ? v.filter((x) => x !== index)
                          : [...v, index],
                      )
                    }
                  >
                    {isOpen ? "收起" : "详情"}
                  </button>
                  {editing && <button className="delete-competitor-button" onClick={() => removeCompetitor(index)}>删除</button>}
                </div>
              </div>
              {isOpen && editing && <div className="compact-fee-details"><b>平台与日期</b><input value={c.platform || ""} placeholder="新电途 / 快电" onChange={(event) => changeBase(index, "platform", event.target.value)} /><input type="date" value={c.effectiveDate || ""} onChange={(event) => changeBase(index, "effectiveDate", event.target.value)} /></div>}
              {isOpen && (
                renderPriceRows({
                  e: c.electricity || blankPrice(),
                  s: c.service || blankPrice(),
                  t: total,
                  editableIndex: index,
                })
              )}
            </div>
          );
        })}
        {sorted.length === 0 && (
          <div className="competitor-empty">暂无符合条件的竞站</div>
        )}
      </div>
    </Panel>
  );
}
const metricChangeText = (label: string, current: number | null, previous: number | null) => {
  if (current == null) return `${label}待核算`;
  const change = metricChange(current, previous);
  if (change == null) return `${label}暂无可比上期`;
  return `${label}${change >= 0 ? "增长" : "下降"}${Math.abs(change * 100).toFixed(1)}%`;
};
function generateStationAnalysis(station: S, week: string, cfg: StationConfig) {
  const index = station.records.findIndex((record) => record.week === week),
    current = station.records[index],
    preceding = allWeeks().filter((candidate) => weekOrderValue(candidate) < weekOrderValue(week)).sort((a, b) => weekOrderValue(b) - weekOrderValue(a))[0],
    previous = station.records.find((record) => record.week === preceding);
  if (!current) return "该周期暂无数据，暂不生成分析。";
  const periods: [keyof Pick<R, "peak" | "high" | "flat" | "valley">, string][] = [
      ["peak", "尖"], ["high", "峰"], ["flat", "平"], ["valley", "谷"],
    ],
    periodChanges = periods.map(([key, label]) => ({
      label,
      value: previous && num(previous[key])
        ? num(current[key]) / num(previous[key]) - 1
        : null,
    })).filter((item) => item.value != null),
    weakest = [...periodChanges].sort((a, b) => num(a.value) - num(b.value))[0],
    strongest = [...periodChanges].sort((a, b) => num(b.value) - num(a.value))[0],
    competitors = safeJson<Competitor[]>(cfg.competitorsJson, []),
    resolvedOwnPrices = resolveWeeklyPrice(safeJson<Record<string, Record<string, PeriodPrice>>>(cfg.marketPricesByPlatformJson, {})["已导入"] ? JSON.stringify(safeJson<Record<string, Record<string, PeriodPrice>>>(cfg.marketPricesByPlatformJson, {})["已导入"]) : cfg.externalPricesJson, week),
    ownPrices = Object.values(resolvedOwnPrices).some(Boolean) ? resolvedOwnPrices
      : { peak: cfg.weeklyPeak, high: cfg.weeklyHigh, flat: cfg.weeklyFlat, valley: cfg.weeklyValley },
    validPrice = (value: string | number | undefined) => {
      if (value === "" || value == null) return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    },
    priceDiffs = periods.flatMap(([key]) => {
      const own = validPrice(ownPrices[key]),
        values = competitors.map((competitor) => validPrice((competitor.total || competitor)[key]))
          .filter((value): value is number => value != null);
      if (own == null || !values.length) return [];
      return [own - values.reduce((sum, value) => sum + value, 0) / values.length];
    }),
    averagePriceDiff = priceDiffs.length
      ? priceDiffs.reduce((sum, value) => sum + value, 0) / priceDiffs.length
      : null,
    validDistances = competitors.map((competitor) => ({
      name: competitor.name,
      value: Number((competitor.distance || "").match(/[\d.]+/)?.[0]),
    })).filter((item) => Number.isFinite(item.value)),
    nearest = [...validDistances].sort((a, b) => a.value - b.value)[0],
    // Weather is a station-level note without a week/date key. Reusing it for
    // each weekly report can attach an old day's conditions to new data.
    context = [cfg.location, cfg.customers].filter(Boolean).join("；"),
    cause = num(current.chargeChange) < -0.05
      ? `${weakest ? `${weakest.label}段降幅最大（${pct(weakest.value)}）` : "分时段需继续核验"}`
      : `${strongest ? `${strongest.label}段表现较好（${pct(strongest.value)}）` : "各时段总体平稳"}`,
    action = competitors.length
      ? `${averagePriceDiff == null ? "竞站分时价格待补充" : `本站有效时段均价较周边${averagePriceDiff >= 0 ? "高" : "低"}${Math.abs(averagePriceDiff).toFixed(3)}元/度`}${nearest ? `，最近竞站为${nearest.name}` : "，距离待补充"}；建议优先核查下降时段的客流与设备状态。`
      : "竞站价格暂未完整核验，先核查客流、设备在线情况与分时结构，不对原因作主观判断。";
  return `${metricChangeText("充电量", current.charge, previous?.charge ?? null)}，${metricChangeText("服务费收入", current.serviceRevenue, previous?.serviceRevenue ?? null)}，${current.profit == null ? "毛利待核算" : `毛利${money(current.profit)}`}；${cause}。${context ? `场景核验：${context}。` : ""}${action}`;
}
// Manual text is stored by station AND week in the published/draft configs JSON.
// The legacy `analysis` field remains a generated/latest-week compatibility value.
function manualAnalysis(config: StationConfig, week: string): string | undefined {
  const entries = safeJson<Record<string, unknown>>(config.analysisByWeekJson, {});
  return Object.prototype.hasOwnProperty.call(entries, week) && typeof entries[week] === "string"
    ? entries[week] as string : undefined;
}
function stationAnalysis(station: S, week: string, config: StationConfig): string {
  return manualAnalysis(config, week) ?? generateStationAnalysis(station, week, config);
}
function conciseStationDiagnosis(station: S, week: string, config: StationConfig): string {
  const manual = manualAnalysis(config, week);
  if (manual !== undefined) return manual;
  const generated = generateStationAnalysis(station, week, config);
  const detail = generated.split("；").slice(1).join("；");
  if (!detail) return generated;
  const sentences = detail.split("。").map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !sentence.startsWith("场景核验："));
  return sentences.slice(0, 2).join("。") + (sentences.length ? "。" : "");
}
function withManualAnalysis(config: StationConfig, week: string, text: string): StationConfig {
  return { ...config, analysisByWeekJson: JSON.stringify({
    ...safeJson<Record<string, string>>(config.analysisByWeekJson, {}), [week]: text,
  }) };
}
function generateWeeklyAnalyses(source: S[], week: string, configs: Record<string, StationConfig>) {
  const next = { ...configs };
  const earlierWeeks = [...new Set(source.flatMap((station) => station.records.map((record) => record.week)))]
    .filter((candidate) => weekOrderValue(candidate) < weekOrderValue(week))
    .sort((a, b) => weekOrderValue(b) - weekOrderValue(a));
  source.forEach((station) => {
    const stationCfg = { ...emptyConfig, ...configs[station.name] };
    next[station.name] = {
      ...stationCfg,
      analysis: stationAnalysis(station, week, stationCfg),
    };
  });
  const recordPair = (station: S) => ({
      current: station.records.find((record) => record.week === week),
      previous: station.records.find((record) => record.week === earlierWeeks[0]),
      beforePrevious: station.records.find((record) => record.week === earlierWeeks[1]),
    }),
    totalCurrent = source.reduce((sum, station) => sum + num(recordPair(station).current?.charge), 0),
    totalPrevious = source.reduce((sum, station) => sum + num(recordPair(station).previous?.charge), 0),
    serviceCurrent = source.reduce((sum, station) => sum + num(recordPair(station).current?.serviceRevenue), 0),
    servicePrevious = source.reduce((sum, station) => sum + num(recordPair(station).previous?.serviceRevenue), 0),
    profitCurrent = source.reduce((sum, station) => sum + num(recordPair(station).current?.profit), 0),
    comparableProfit = comparableProfitTotals(source.map((station) => recordPair(station))),
    moneyCoverage = source.filter((station) => recordPair(station).current?.profit != null).length,
    stationMoves = source.filter((station) => recordPair(station).current?.charge != null).map((station) => {
      const { current, previous, beforePrevious } = recordPair(station);
      return {
        name: station.name.replace("充电站", ""),
        change: current?.chargeChange,
        contribution: num(current?.charge) - num(previous?.charge),
        consecutiveDown: Boolean(current && previous && beforePrevious
          && num(current.charge) < num(previous.charge)
          && num(previous.charge) < num(beforePrevious.charge)),
      };
    }),
    growth = [...stationMoves].filter((item) => item.contribution > 0).sort((a, b) => b.contribution - a.contribution).slice(0, 2),
    attention = [...stationMoves].filter((item) => item.contribution < 0).sort((a, b) => a.contribution - b.contribution).slice(0, 3),
    continuous = stationMoves.filter((item) => item.consecutiveDown).slice(0, 3),
    pressure = source.flatMap((station) => {
      const stationCfg = { ...emptyConfig, ...configs[station.name] },
        own = resolveWeeklyPrice(safeJson<Record<string, Record<string, PeriodPrice>>>(stationCfg.marketPricesByPlatformJson, {})["已导入"] ? JSON.stringify(safeJson<Record<string, Record<string, PeriodPrice>>>(stationCfg.marketPricesByPlatformJson, {})["已导入"]) : stationCfg.externalPricesJson, week),
        competitors = safeJson<Competitor[]>(stationCfg.competitorsJson, []);
      if (!Object.values(own).some(Boolean) || !competitors.length) return [];
      const diffs = (["peak", "high", "flat", "valley"] as const).flatMap((key) => {
        const ownValue = Number(own[key]), values = competitors.map((item) => Number((item.total || item)[key])).filter((value) => Number.isFinite(value) && value > 0);
        return Number.isFinite(ownValue) && values.length ? [ownValue - Math.min(...values)] : [];
      });
      return diffs.length && diffs.reduce((sum, value) => sum + value, 0) / diffs.length > 0.03
        ? [station.name.replace("充电站", "")] : [];
    }).slice(0, 3);
  next.__summary__ = {
    ...emptyConfig,
    ...configs.__summary__,
    analysis: `${metricChangeText("全场充电量", totalCurrent, totalPrevious)}，${moneyCoverage < source.length ? `服务费收入可核算小计${money(serviceCurrent)}、毛利可核算小计${money(profitCurrent)}，覆盖${moneyCoverage}/${source.length}站` : `${metricChangeText("服务费收入", serviceCurrent, servicePrevious)}，${comparableProfit.change == null ? "毛利暂无可比上期" : `毛利${comparableProfit.change >= 0 ? "增长" : "下降"}${Math.abs(comparableProfit.change * 100).toFixed(1)}%`}`}。${growth.length ? `主要增长贡献：${growth.map((item) => `${item.name}+${qty(item.contribution)}kWh`).join("、")}；` : "本周暂无明显增长贡献站；"}${attention.length ? `主要拖累：${attention.map((item) => `${item.name}${qty(item.contribution)}kWh`).join("、")}。` : "暂无明显拖累站。"}${continuous.length ? `连续下降需关注：${continuous.map((item) => item.name).join("、")}；` : ""}${pressure.length ? `价格压力站：${pressure.join("、")}。` : "竞站价格不足以证明明显价格压力，建议继续核验。"}`,
  };
  return next;
}
type SuboperatorAccount = {
  slug: string;
  operatorName: string;
  reportName: string;
  loginAccount: string;
  enabled: boolean;
  stations: string[];
  updatedAt?: string;
};
type SuboperatorDraft = SuboperatorAccount & { password: string };
const emptySuboperator = (): SuboperatorDraft => ({
  slug: "", operatorName: "", reportName: "", loginAccount: "", password: "", enabled: true, stations: [],
});

function SuboperatorManager({ stationNames, onStatus }: { stationNames: string[]; onStatus: (message: string) => void }) {
  const [accounts, setAccounts] = useState<SuboperatorAccount[]>([]),
    [expanded, setExpanded] = useState(false),
    [draft, setDraft] = useState<SuboperatorDraft | null>(null),
    [stationSearch, setStationSearch] = useState(""),
    [saving, setSaving] = useState(false);
  const loadAccounts = async () => {
    const response = await dashboardFetch("/api/operators", { cache: "no-store" });
    if (!response.ok) return;
    const body = await response.json() as { operators?: SuboperatorAccount[] };
    setAccounts(body.operators ?? []);
  };
  useEffect(() => {
    let active = true;
    void dashboardFetch("/api/operators", { cache: "no-store" })
      .then(async (response): Promise<{ operators?: SuboperatorAccount[] }> => response.ok ? response.json() : {})
      .then((body) => {
        if (active) setAccounts(body.operators ?? []);
      });
    return () => { active = false; };
  }, []);
  const edit = (account?: SuboperatorAccount) => {
    setDraft(account ? { ...account, stations: [...account.stations], password: "" } : emptySuboperator());
    setStationSearch("");
    setExpanded(true);
  };
  const cancel = () => { setDraft(null); setExpanded(false); setStationSearch(""); };
  const saveAccount = async () => {
    if (!draft) return;
    const slug = draft.slug || draft.loginAccount.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    setSaving(true);
    try {
      const response = await dashboardFetch("/api/operators", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...draft, slug }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "账号权限保存失败");
      await loadAccounts();
      cancel();
      onStatus(`${draft.operatorName}账号及授权场站已保存，立即按最新权限生效`);
    } catch (error) {
      onStatus(error instanceof Error ? error.message : "账号权限保存失败");
    } finally { setSaving(false); }
  };
  const visibleStations = stationNames.filter((name) => name.includes(stationSearch.trim()));
  return (
    <div className="cost-panel suboperator-manager" id="partner-account">
      <div className="section-head">
        <div><h3>账号/权限管理</h3><p>新增子运营商并配置周报名称、登录账号、启停状态和授权场站；所有账号只读正式数据。</p></div>
        <div className="config-actions"><button className="panel-toggle" onClick={() => expanded ? cancel() : setExpanded(true)}>{expanded ? "收起" : "详情"}</button><button className="save-button" onClick={() => edit()}>新增子运营商</button></div>
      </div>
      {!expanded ? (
        <div className="compact-config-summary"><span>子运营商 <b>{accounts.length}个</b></span><span>已启用 <b>{accounts.filter((item) => item.enabled).length}个</b></span><span>权限 <b>授权场站 · 只读正式数据</b></span></div>
      ) : (
        <>
          <div className="suboperator-list">
            {accounts.map((account) => <div key={account.slug}>
              <span className={account.enabled ? "account-state enabled" : "account-state"}>{account.enabled ? "已启用" : "已停用"}</span>
              <b>{account.operatorName}</b><span>{account.reportName}</span><code>{account.loginAccount}</code><span>{account.stations.length}个场站</span>
              <button onClick={() => edit(account)}>编辑</button>
            </div>)}
            {!accounts.length ? <p className="empty-note">暂无子运营商账号</p> : null}
          </div>
          {draft ? <div className="suboperator-editor">
            <div className="suboperator-fields">
              <label>运营商名称<input value={draft.operatorName} onChange={(event) => setDraft({ ...draft, operatorName: event.target.value })} placeholder="例如：四川飞凡" /></label>
              <label>登录后的周报名称<input value={draft.reportName} onChange={(event) => setDraft({ ...draft, reportName: event.target.value })} placeholder="例如：四川飞凡周报" /></label>
              <label>登录账号<input value={draft.loginAccount} disabled={Boolean(draft.slug)} onChange={(event) => setDraft({ ...draft, loginAccount: event.target.value.toLowerCase() })} placeholder="英文、数字、短横线" /></label>
              <label>{draft.slug ? "重置密码（留空则不变）" : "初始密码（至少12位）"}<input type="password" autoComplete="new-password" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} /></label>
              <label className="account-enabled"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />启用账号</label>
            </div>
            <div className="station-permission-picker">
              <header><div><b>授权场站</b><span>已选 {draft.stations.length} 个</span></div><input value={stationSearch} onChange={(event) => setStationSearch(event.target.value)} placeholder="搜索场站" /></header>
              <div>{visibleStations.map((name) => <label key={name}><input type="checkbox" checked={draft.stations.includes(name)} onChange={(event) => setDraft({ ...draft, stations: event.target.checked ? [...draft.stations, name] : draft.stations.filter((item) => item !== name) })} /><span>{name}</span></label>)}</div>
            </div>
            <div className="config-actions suboperator-actions"><button className="ghost" onClick={cancel}>取消</button><button className="save-button" disabled={saving} onClick={saveAccount}>{saving ? "保存中…" : "保存账号与权限"}</button></div>
          </div> : null}
        </>
      )}
    </div>
  );
}

function Config({
  onImport,
  onRecordSave,
  adminMeta,
}: {
  onImport: (stations: S[], week: string, deferSave?: boolean, commitLocal?: boolean) => Promise<S[]>;
  onRecordSave: (station: string, week: string, patch: Partial<R>, deferSave?: boolean) => Promise<S[]>;
  adminMeta: AdminMeta | null;
}) {
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState(""),
    [editing, setEditing] = useState(false),
    [savingConfig, setSavingConfig] = useState(false),
    [savingImport, setSavingImport] = useState(false),
    [preview, setPreview] = useState<{
      parsed: S[];
      week: string;
      exists: boolean;
      report: ValidationReport;
      recognition: ImportRecognition;
      matches: StationMatch[];
      source: S[];
    } | null>(null),
    [newStationImport, setNewStationImport] = useState<{ stations: ReturnType<typeof parseStationDetailRows>["stations"]; week: string; filename: string } | null>(null),
    [externalPriceImport, setExternalPriceImport] = useState<{ stations: ReturnType<typeof parseExternalPriceRows>["stations"]; warnings: string[]; week: string; filename: string } | null>(null),
    [competitorImport, setCompetitorImport] = useState<{ sites: ReturnType<typeof parseCompetitorRows>; week: string; filename: string } | null>(null),
    [repeatImport, setRepeatImport] = useState<{ next: RepeatData; weeks: string[]; summary: Record<string, RepeatMetrics>; unmatched: string[]; rejected: number; matchedOrders: number; ignoredPartial: number } | null>(null),
    [competitorSiteMatches, setCompetitorSiteMatches] = useState<Record<string, string>>({}),
    [competitorNameMatches, setCompetitorNameMatches] = useState<Record<string, string>>({}),
    [clearCompetitorBlanks, setClearCompetitorBlanks] = useState(false),
    [confirmedCompetitorWarnings, setConfirmedCompetitorWarnings] = useState(false),
    [month, setMonth] = useState(() => String(weekParts(allWeeks().at(-1) || "").month || 10)),
    [dataStation, setDataStation] = useState(stations[0]?.name || ""),
    [stationQuery, setStationQuery] = useState(stations[0]?.name || ""),
    [stationPickerOpen, setStationPickerOpen] = useState(false),
    [dataWeek, setDataWeek] = useState(allWeeks().at(-1) || ""),
    [configSection, setConfigSection] = useState<"weekly" | "mode" | "record" | "analysis" | "cost" | "price" | "profiles" | "accounts" | "newStation">("weekly"),
    [openPanels, setOpenPanels] = useState<Record<string, boolean>>({}),
    [dataDraft, setDataDraft] = useState<Partial<R>>({}),
    [analysisPreview, setAnalysisPreview] = useState<Record<string, StationConfig> | null>(null),
    { cfg, update, save, reset } = useConfigs(),
    monthly = { ...emptyConfig, ...cfg.__monthly__ },
    stationOptions = stations.filter((station) => station.name.includes(stationQuery.trim())),
    list = stations.filter((s) => s.name.includes(search)),
    storedCosts = safeJson<Record<string, Record<string, PeriodPrice>>>(
      monthly.monthlyCostsJson,
      {},
    ),
    costYear = weekParts(dataWeek).year,
    costs = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => {
        const m = String(i + 1);
        return [m, { ...DEFAULT_COSTS[m], ...(storedCosts[`${costYear}-${m}`] || storedCosts[m]) }];
      }),
    ) as Record<string, Record<string, PeriodPrice>>,
    storedGridFees = safeJson<Record<string, string>>(monthly.gridFeesJson, {}),
    gridFees = Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
      const m = String(i + 1);
      return [m, storedGridFees[`${costYear}-${m}`] ?? storedGridFees[m] ?? DEFAULT_GRID_FEES[m] ?? ""];
    })) as Record<string, string>,
    priceStation = dataStation,
    priceWeek = dataWeek,
    stationCfg = { ...emptyConfig, ...cfg[priceStation] },
    marketByPlatform = safeJson<Record<string, Record<string, PeriodPrice>>>(stationCfg.marketPricesByPlatformJson, {}),
    originalPrices = safeJson<Record<string, PeriodPrice>>(stationCfg.ownOriginalPricesJson, {}),
    originalObservedDates = safeJson<Record<string, string>>(stationCfg.originalPriceObservedAtJson, {}),
    displayOriginalPrices = originalPrices[priceWeek] || resolveWeeklyPrice(stationCfg.ownOriginalPricesJson, priceWeek),
    external = safeJson<Record<string, PeriodPrice>>(
      stationCfg.externalPricesJson,
      {},
    ),
    electricityPrices = safeJson<Record<string, PeriodPrice>>(
      stationCfg.electricityPricesJson,
      {},
    ),
    servicePrices = safeJson<Record<string, PeriodPrice>>(
      stationCfg.servicePricesJson,
      {},
    ),
    displayElectricityPrices = electricityPrices[priceWeek] || resolveWeeklyPrice(stationCfg.electricityPricesJson, priceWeek),
    displayServicePrices = servicePrices[priceWeek] || resolveWeeklyPrice(stationCfg.servicePricesJson, priceWeek),
    displayExternalPrices = external[priceWeek] || resolveWeeklyPrice(stationCfg.externalPricesJson, priceWeek),
    displayMarketPrices = resolveWeeklyPrice(marketByPlatform["已导入"] ? JSON.stringify(marketByPlatform["已导入"]) : stationCfg.externalPricesJson, priceWeek),
    periods: [keyof PeriodPrice, string][] = [
      ["peak", "尖段"],
      ["high", "峰段"],
      ["flat", "平段"],
      ["valley", "谷段"],
    ],
    types = ["广东大工业电价", "四川大工业电价", "售电价"],
    billingTypes = ["大工业电价", "售电价", "一口价"],
    togglePanel = (key: string) => setOpenPanels((current) => ({ ...current, [key]: !current[key] })),
    toggleEditablePanel = (key: string) => {
      if (!openPanels[key]) setEditing(true);
      togglePanel(key);
    },
    setCost = (type: string, key: keyof PeriodPrice, value: string) => {
      update(
        "__monthly__",
        "monthlyCostsJson",
        JSON.stringify({
          ...storedCosts,
          [`${costYear}-${month}`]: {
            ...costs[month],
            [type]: { ...blankPrice(), ...(type === "广东大工业电价" ? safeJson<Record<string, Record<string, PeriodPrice>>>(cfg["麦电-佛山创雄华府充电站"]?.monthlyCostsJson, {})[`${costYear}-${month}`]?.["大工业电价"] : type === "四川大工业电价" ? costs[month]?.["大工业电价"] : undefined), ...costs[month]?.[type], [key]: value },
          },
        }),
      );
      if (type === "售电价") {
        for (const name of ["飞凡龙泉万达充电站", "飞凡金堂万达充电站", "飞凡都江堰充电站"]) {
          const own = safeJson<Record<string, Record<string, PeriodPrice>>>(cfg[name]?.monthlyCostsJson, {});
          const ym = `${costYear}-${month}`;
          update(name, "monthlyCostsJson", JSON.stringify({...own, [ym]: {...own[ym],
            [type]: {...blankPrice(), ...costs[month]?.[type], ...own[ym]?.[type], [key]: value}}}));
        }
      }
    },
    setGridFee = (value: string) =>
      update(
        "__monthly__",
        "gridFeesJson",
        JSON.stringify({ ...storedGridFees, [`${costYear}-${month}`]: value }),
      ),
    setOriginalPrice = (key: keyof PeriodPrice, value: string) => {
      update(priceStation, "ownOriginalPricesJson", JSON.stringify({ ...originalPrices, [priceWeek]: { ...blankPrice(), ...displayOriginalPrices, [key]: value } }));
      update(priceStation, "originalPriceObservedAtJson", JSON.stringify({ ...originalObservedDates, [priceWeek]: new Date().toISOString().slice(0, 10) }));
    },
    setMarketPrice = (platform: string, key: keyof PeriodPrice, value: string) => {
      const previous = marketByPlatform[platform] || (platform === "已导入" ? external : {});
      const current = previous[priceWeek] || resolveWeeklyPrice(JSON.stringify(previous), priceWeek);
      update(priceStation, "marketPricesByPlatformJson", JSON.stringify({
        ...marketByPlatform, [platform]: { ...previous, [priceWeek]: { ...blankPrice(), ...current, [key]: value } },
      }));
    },
    setWeeklyPrice = (
      group: "electricity" | "service",
      key: keyof PeriodPrice,
      value: string,
    ) => {
      const own = group === "electricity" ? electricityPrices : servicePrices,
        nextOwn = {
          ...blankPrice(),
          ...(group === "electricity" ? displayElectricityPrices : displayServicePrices),
          [key]: value,
        },
        totalValue = String(Number(value || 0) + Number((group === "electricity" ? displayServicePrices : displayElectricityPrices)[key] || 0)),
        nextTotal = {
          ...blankPrice(),
          ...displayExternalPrices,
          [key]: totalValue,
        };
      update(
        priceStation,
        group === "electricity" ? "electricityPricesJson" : "servicePricesJson",
        JSON.stringify({ ...own, [priceWeek]: nextOwn }),
      );


    },
    doSave = async () => {
      if (savingConfig) return;
      setSavingConfig(true);
      setStatus("保存中…");
      try {
        await save();
        setEditing(false);
        setOpenPanels({});
        setStatus("配置已保存到草稿，发布更新后同步到正式看板");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "保存失败");
      } finally {
        setSavingConfig(false);
      }
    },
    calculateImportedMetrics = (input: S[], resolvedNames: Record<string, string>) => input.map((importedStation) => {
      const stationName = resolvedNames[importedStation.name] || importedStation.name;
      const stationConfig = { ...emptyConfig, ...cfg[stationName] };
      const historical = stations.find((station) => station.name === stationName)?.records || [];
      const records = importedStation.records.map((record) => ({ ...record }));
      records.forEach((record, index) => {
        const week = record.week;
        if (isHistoricalActualWeek(week)) {
          const original = historical.find((item) => item.week === week);
          if (original) Object.assign(record, {
            serviceRevenue: original.serviceRevenue,
            profit: original.profit,
            electricityRevenue: original.electricityRevenue,
            peakServiceRevenue: original.peakServiceRevenue,
            highServiceRevenue: original.highServiceRevenue,
            flatServiceRevenue: original.flatServiceRevenue,
            valleyServiceRevenue: original.valleyServiceRevenue,
            peakProfit: original.peakProfit,
            highProfit: original.highProfit,
            flatProfit: original.flatProfit,
            valleyProfit: original.valleyProfit,
            servicePerKwh: original.serviceRevenue != null && num(record.charge) ? original.serviceRevenue / num(record.charge) : null,
            electricityProfitPerKwh: original.profit != null && original.serviceRevenue != null && num(record.charge) ? (original.profit - original.serviceRevenue) / num(record.charge) : null,
          });
          return;
        }
        Object.assign(record, normalizeTouEnergy(record));
        const metrics = calculateOperatingMetrics(record, stationConfig, monthly);
        record.guns = Number(stationConfig.guns) > 0 ? Number(stationConfig.guns) : null;
        record.peakServiceRevenue = metrics.periodService.peak;
        record.highServiceRevenue = metrics.periodService.high;
        record.flatServiceRevenue = metrics.periodService.flat;
        record.valleyServiceRevenue = metrics.periodService.valley;
        record.peakProfit = metrics.periodProfit.peak;
        record.highProfit = metrics.periodProfit.high;
        record.flatProfit = metrics.periodProfit.flat;
        record.valleyProfit = metrics.periodProfit.valley;
        record.electricityRevenue = metrics.electricityRevenue;
        record.serviceRevenue = metrics.serviceRevenue;
        record.profit = metrics.profit;
        record.servicePerKwh = metrics.servicePerKwh;
        record.electricityProfitPerKwh = metrics.electricityProfitPerKwh;
        const previous = records[index - 1] || [...historical].reverse().find((item) => {
          const current = weekParts(week), candidate = weekParts(item.week);
          return candidate.year < current.year || candidate.year === current.year && (candidate.month < current.month || candidate.month === current.month && candidate.week < current.week);
        });
        record.chargeChange = previous && num(previous.charge) ? num(record.charge) / num(previous.charge) - 1 : null;
        record.serviceChange = previous && num(previous.serviceRevenue) && record.serviceRevenue != null ? record.serviceRevenue / num(previous.serviceRevenue) - 1 : null;
      });
      return { name: stationName, records };
    }),
    importFile = async (file?: File) => {
      if (!file) return;
      setStatus("正在读取并分析…");
      try {
        const result = await parseWeeklyWorkbook(file);
        const savedAliases = Object.fromEntries(stations.flatMap((station) =>
          safeJson<string[]>(({ ...emptyConfig, ...cfg[station.name] }).stationAliasesJson, []).map((alias) => [alias, station.name])));
        const builtInAliases: Record<string, string> = {
          "蔚景云麦子酒店快充站": "蔚景云麦子酒店充电站",
          "蔚景云黄埔鱼珠智谷充电站": "黄埔鱼珠智谷充电站",
          "佛山创雄华府充电站": "麦电-佛山创雄华府充电站",
          "阳充天鹏酒店充电站": "阳充-天鹏酒店充电站",
          "蔚景云雅悦蓝天酒店超充站": "雅悦蓝天酒店超充站",
        };
        const matches = matchStationNames(result.parsed.map((station) => station.name), stations.map((station) => station.name), { ...builtInAliases, ...savedAliases });
        const resolvedNames = Object.fromEntries(matches.filter((match) => match.status === "matched").map((match) => [match.excelName, match.dashboardName]));
        const matchedSource = result.parsed.filter((station) => resolvedNames[station.name]);
        const parsed = calculateImportedMetrics(matchedSource, resolvedNames);
        const week = parsed[0]?.records.at(-1)?.week;
        if (!week) throw new Error("没有自动匹配到看板已有站点；请先确认待匹配站点");
        const exists = stations.some((station) => station.records.some((record) => record.week === week));
        const report = validateDashboardData(parsed, undefined, { importEnergyOnly: true });
        parsed.forEach((station) => station.records.forEach((record) => {
          if (record.serviceRevenue != null && record.profit != null) return;
          const missing = missingMetricConfigs(record.week, { ...emptyConfig, ...cfg[station.name] }, cfg.__monthly__ || {});
          report.issues.push({
            level: "warning",
            station: station.name,
            week: record.week,
            field: "经营指标",
            currentValue: "缺失",
            reason: missing.length
              ? `缺少${missing.join("、")}配置，暂不计算经营指标`
              : "价格成本配置已齐，但经营指标尚未生成",
            suggestion: missing.length
              ? "补全缺失配置后重新导入并重算"
              : "重新导入或保存并重算；如仍异常请检查原始电量",
          });
        }));
        if (report.issues.some((issue) => issue.level === "error")) report.status = "error";
        setPreview({ parsed, week, exists, report, recognition: result.recognition, matches, source: result.parsed });
        setStatus(`已读取 ${result.parsed.length} 个Excel站点 · 自动匹配 ${parsed.length} 个 · 待确认 ${matches.filter((match) => match.status === "pending").length} 个`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "导入失败");
      }
    },
    confirmStationMatch = (excelName: string, dashboardName: string) => {
      setPreview((current) => {
        if (!current) return current;
        const matches = current.matches.map((match) => match.excelName === excelName ? { status: "matched", excelName, dashboardName, method: "alias" } as StationMatch : match);
        const resolved = Object.fromEntries(matches.filter((match) => match.status === "matched").map((match) => [match.excelName, match.dashboardName]));
        const parsed = calculateImportedMetrics(current.source.filter((station) => resolved[station.name]), resolved);
        return { ...current, matches, parsed, report: validateDashboardData(parsed, undefined, { importEnergyOnly: true }) };
      });
    },
    confirmImport = async () => {
      if (!preview) return;
      if (preview.report.status === "error") { setStatus("存在严重错误，禁止写入草稿；请修正Excel后重新导入"); return; }
      if (preview.report.status === "warning" && !window.confirm(`发现${preview.report.issues.length}项警告。确认原始数据无误并继续写入草稿？`)) return;
      setSavingImport(true);
      setStatus("正在写入数据库…");
      try {
        const merged = await onImport(preview.parsed, preview.week, true);
        const generated = generateWeeklyAnalyses(merged, preview.week, cfg);
        const nextCfg = { ...generated };
        preview.matches.filter((match): match is Extract<StationMatch, { status: "matched" }> => match.status === "matched" && match.method === "alias").forEach((match) => {
          const current = { ...emptyConfig, ...nextCfg[match.dashboardName] };
          const aliases = safeJson<string[]>(current.stationAliasesJson, []);
          nextCfg[match.dashboardName] = { ...current, stationAliasesJson: JSON.stringify([...new Set([...aliases, match.excelName])]) };
        });
        await save(nextCfg, merged);
        await onImport(preview.parsed, preview.week, true, true);
        setPreview(null);
        setAnalysisPreview(null);
        setStatus(`更新成功：${preview.week} · ${merged.length} 个场站，整体及逐站分析已自动生成`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "数据库更新失败");
      } finally {
        setSavingImport(false);
      }
    },
    chosen = stations.find((s) => s.name === priceStation),
    record = chosen?.records.find((r) => r.week === priceWeek),
    monthKey = String(weekParts(priceWeek).month),
    purchaseCostType = stationCfg.purchaseCostType || stationCfg.billingType,
    costPrice =
      purchaseCostType === "一口价"
        ? resolveFixedCost(stationCfg, weekParts(priceWeek).year, Number(monthKey))
        : resolveMonthlyCost(stationCfg, monthly, weekParts(priceWeek).year, Number(monthKey), purchaseCostType),
    salePrice = {
      peak: String(Number(displayElectricityPrices.peak || 0) + Number(displayServicePrices.peak || 0)),
      high: String(Number(displayElectricityPrices.high || 0) + Number(displayServicePrices.high || 0)),
      flat: String(Number(displayElectricityPrices.flat || 0) + Number(displayServicePrices.flat || 0)),
      valley: String(Number(displayElectricityPrices.valley || 0) + Number(displayServicePrices.valley || 0)),
    },
    complete = periods.every(
      ([k]) => Number(costPrice[k]) > 0 && Number(salePrice[k]) > 0,
    ),
    estimate =
      record && complete
        ? periods.reduce(
            (sum, [k]) =>
              sum +
              num(record[k]) *
                (Number(salePrice[k]) -
                  Number(costPrice[k]) -
                  (purchaseCostType === "售电价"
                    ? Number(gridFees[monthKey] || 0)
                    : 0)),
            0,
          )
        : null,
    editableStation = stations.find((station) => station.name === dataStation),
    editableRecord = editableStation?.records.find((item) => item.week === dataWeek),
    editFields: [keyof R, string][] = [
      ["peak", "尖段电量"], ["high", "峰段电量"], ["flat", "平段电量"],
      ["valley", "谷段电量"], ["serviceRevenue", "服务费收入"], ["profit", "毛利"],
    ],
    openRecordEditor = () => setDataDraft(editableRecord ? Object.fromEntries(
      Object.entries(editableRecord).map(([key, value]) => [key, typeof value === "number" ? round3(value) : value]),
    ) as Partial<R> : {}),
    saveRecordEditor = async () => {
      setStatus("正在保存历史数据并重算环比…");
      try {
        const charge = num(dataDraft.peak) + num(dataDraft.high) + num(dataDraft.flat) + num(dataDraft.valley);
        const metrics = calculateOperatingMetrics({ ...editableRecord, ...dataDraft, weeklySegments: undefined, week: dataWeek, charge }, stationCfg, monthly);
        const energyChanged = (["peak", "high", "flat", "valley"] as const).some(key => dataDraft[key] !== editableRecord?.[key]);
        const manualService = dataDraft.serviceRevenue !== editableRecord?.serviceRevenue;
        const manualProfit = dataDraft.profit !== editableRecord?.profit;
        const merged = await onRecordSave(dataStation, dataWeek, {
          ...dataDraft, charge,
          peakServiceRevenue: energyChanged ? metrics.periodService.peak : editableRecord?.peakServiceRevenue ?? metrics.periodService.peak,
          highServiceRevenue: energyChanged ? metrics.periodService.high : editableRecord?.highServiceRevenue ?? metrics.periodService.high,
          flatServiceRevenue: energyChanged ? metrics.periodService.flat : editableRecord?.flatServiceRevenue ?? metrics.periodService.flat,
          valleyServiceRevenue: energyChanged ? metrics.periodService.valley : editableRecord?.valleyServiceRevenue ?? metrics.periodService.valley,
          peakProfit: energyChanged ? metrics.periodProfit.peak : editableRecord?.peakProfit ?? metrics.periodProfit.peak,
          highProfit: energyChanged ? metrics.periodProfit.high : editableRecord?.highProfit ?? metrics.periodProfit.high,
          flatProfit: energyChanged ? metrics.periodProfit.flat : editableRecord?.flatProfit ?? metrics.periodProfit.flat,
          valleyProfit: energyChanged ? metrics.periodProfit.valley : editableRecord?.valleyProfit ?? metrics.periodProfit.valley,
          electricityRevenue: energyChanged ? metrics.electricityRevenue : editableRecord?.electricityRevenue ?? metrics.electricityRevenue,
          serviceRevenue: manualService ? dataDraft.serviceRevenue : energyChanged ? metrics.serviceRevenue : editableRecord?.serviceRevenue,
          profit: manualProfit ? dataDraft.profit : energyChanged ? metrics.profit : editableRecord?.profit,
          servicePerKwh: energyChanged ? metrics.servicePerKwh : editableRecord?.servicePerKwh ?? metrics.servicePerKwh,
          electricityProfitPerKwh: energyChanged ? metrics.electricityProfitPerKwh : editableRecord?.electricityProfitPerKwh ?? metrics.electricityProfitPerKwh,
        }, true);
        const latestWeek = [...new Set(merged.flatMap((station) => station.records.map((item) => item.week)))]
          .sort((left, right) => weekOrderValue(left) - weekOrderValue(right)).at(-1) || dataWeek;
        await save(generateWeeklyAnalyses(merged, latestWeek, cfg), merged);
        setDataDraft({});
        setOpenPanels((current) => ({ ...current, record: false }));
        setStatus(`${dataStation} · ${dataWeek} 已保存，相关环比及最新周分析已自动重算`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "历史数据保存失败");
      }
    },
    previewAnalyses = () => {
      const week = allWeeks().at(-1) || "";
      setAnalysisPreview(generateWeeklyAnalyses(stations, week, cfg));
      setStatus(`已生成 ${week} 整体及 ${stations.length} 个场站分析，请预览后确认发布`);
    },
    publishAnalyses = async () => {
      if (!analysisPreview) return;
      setStatus("正在发布本周分析…");
      try {
        await save(analysisPreview);
        setAnalysisPreview(null);
        setOpenPanels((current) => ({ ...current, analysis: false }));
        setStatus("本周整体及逐站分析已保存为草稿；点击顶部“发布更新”后同步到所有只读端");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "分析发布失败");
      }
    };
  const readNewStationFile = async (file?: File) => {
    if (!file) return;
    setStatus("正在识别新站明细…");
    try {
      const chinaDate = new Date(Date.now() + 8 * 60 * 60 * 1000);
      const week = weekLabelFromDateUtc(chinaDate);
      const parsed = parseStationDetailRows(await readWorkbookSheets(file), week);
      setNewStationImport({ stations: parsed.stations, week, filename: file.name });
      setStatus(`识别到 ${parsed.stations.length} 个场站；请核对价格和站点资料后确认`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "新站明细读取失败"); }
  };
  const readExternalPriceFile = async (file?: File) => {
    if (!file) return;
    setStatus("正在识别对外电价…");
    try {
      const parsed = parseExternalPriceRows(await readWorkbookSheets(file));
      setExternalPriceImport({ stations: parsed.stations, warnings: parsed.warnings, week: dataWeek, filename: file.name });
      setStatus(`识别到 ${parsed.stations.length} 个唯一价格场站，另有 ${parsed.warnings.length} 行需单独核对；请确认生效周次`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "对外电价读取失败"); }
  };
  const confirmExternalPriceImport = async () => {
    if (!externalPriceImport) return;
    const response = await dashboardFetch("/api/dashboard-state", { cache: "no-store" });
    if (!response.ok) { setStatus("无法读取最新配置，价格未保存"); return; }
    setSavingImport(true);
    try {
      const shared = await response.json() as { configs?: Record<string, StationConfig>; stationData?: S[] };
      if (!shared.configs || !shared.stationData?.length) throw new Error("最新配置或周报数据为空，价格未保存");
      const next = { ...shared.configs };
      let count = 0;
      const affected = new Set<string>();
      for (const item of externalPriceImport.stations) {
        const name = matchExternalPriceStation(item.name, stations, next);
        if (!name) continue;
        const current = { ...emptyConfig, ...next[name] };
        for (const [field, price] of [["electricityPricesJson", item.electricity], ["servicePricesJson", item.service], ["externalPricesJson", item.total]] as const) {
          const oldPrices = safeJson<Record<string, PeriodPrice>>(current[field], {});
          current[field] = JSON.stringify({ ...oldPrices, [externalPriceImport.week]: price });
        }
        next[name] = current;
        affected.add(name);
        count++;
      }
      if (!count) throw new Error("没有匹配且价格完整的场站，价格未保存");
      const repriced = recalculateStationPricesFromWeek(shared.stationData, next, affected, externalPriceImport.week);
      await saveDashboardPatch({ configs: next, stationData: repriced });
      window.dispatchEvent(new CustomEvent("dashboard-remote-configs", { detail: next }));
      window.dispatchEvent(new Event("dashboard-refresh-requested"));
      setExternalPriceImport(null);
      setStatus(`${externalPriceImport.week} 对外电价已更新 ${count} 站；后续未导入的周次沿用本次价格，历史周次不变。请核对后发布更新`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "对外电价保存失败"); }
    finally { setSavingImport(false); }
  };
  const confirmNewStations = async () => {
    if (!newStationImport) return;
    const fresh = newStationImport.stations.filter((item) => !stations.some((station) => station.name === item.name));
    if (!fresh.length) { setStatus("表内场站均已存在，没有新增内容"); return; }
    setSavingImport(true);
    try {
      const response = await dashboardFetch("/api/station-import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stations: fresh }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "新站保存失败");
      setNewStationImport(null);
      window.dispatchEvent(new Event("dashboard-state-changed"));
      setStatus(`已新增 ${result.added} 个场站到草稿；后续周报、竞站表可按站名匹配。请检查后点击“发布更新”`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "新站保存失败"); }
    finally { setSavingImport(false); }
  };
  const readCompetitorFile = async (file?: File) => {
    if (!file) return;
    setStatus("正在识别竞站表…");
    try {
      const sites = await parseCompetitorWorkbook(file);
      setCompetitorImport({ sites, week: weekFromCompetitorFilename(file.name), filename: file.name });
      setCompetitorSiteMatches({});
      setCompetitorNameMatches({});
      setClearCompetitorBlanks(false);
      setConfirmedCompetitorWarnings(false);
      setStatus(`已识别 ${sites.length} 个场站，${sites.reduce((sum, site) => sum + site.competitors.length, 0)} 条竞站记录；请核对周次和预览`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "竞站表读取失败"); }
  };
  const savedAliases = Object.fromEntries(stations.flatMap((station) =>
    safeJson<string[]>(({ ...emptyConfig, ...cfg[station.name] }).stationAliasesJson, []).map((alias) => [competitorIdentity(alias), station.name])));
  const competitorSiteOptions = [...new Set([...stations.map((station) => station.name), ...Object.keys(cfg).filter((name) => !name.startsWith("__"))])];
  const resolvedCompetitorSites = competitorImport?.sites.map((site) => {
    const exact = competitorSiteOptions.find((name) => competitorIdentity(name) === competitorIdentity(site.name));
    const builtIn = competitorIdentity(site.name) === competitorIdentity("蔚景云汉城酒店充电站") ? "蔚景云汉诚酒店充电站" : "";
    const target = competitorSiteMatches[site.name] || exact || savedAliases[competitorIdentity(site.name)] || builtIn;
    const suggested = target ? undefined : matchStationNames([site.name], competitorSiteOptions)[0];
    return { ...site, target: competitorSiteOptions.includes(target) ? target : "", suggested: suggested?.status === "pending" ? suggested.dashboardName : "" };
  }) || [];
  const competitorDecisions = resolvedCompetitorSites.flatMap((site) => {
    if (!site.target) return [];
    const config = { ...emptyConfig, ...cfg[site.target] };
    const stored = readCompetitorHistory(config.competitorsByWeekJson)[competitorImport?.week || ""];
    const roster = stored || safeJson<Competitor[]>(config.competitorsJson, []);
    return proposeCompetitorMatches(site.target, site.competitors, roster).map((decision) => {
      const override = competitorNameMatches[`${site.name}\u0000${decision.source.name}`];
      return override === "__new__" ? { ...decision, kind: "new" as const, targetName: decision.source.name }
        : override ? { ...decision, kind: "matched" as const, targetName: override } : decision;
    });
  });
  const duplicateCompetitors = new Map<string, ImportDecision>();
  const competitorWarnings = [
    ...resolvedCompetitorSites.flatMap((site) => site.warnings.map((warning) => `${site.name}：${warning}`)),
    ...competitorDecisions.flatMap((decision) => {
      const key = `${decision.site}\u0000${competitorIdentity(decision.targetName)}`;
      const earlier = duplicateCompetitors.get(key);
      duplicateCompetitors.set(key, decision);
      return earlier && (earlier.source.guns !== decision.source.guns ||
        ["peak", "high", "flat", "valley"].some((period) => earlier.source.total?.[period as keyof PeriodPrice] !== decision.source.total?.[period as keyof PeriodPrice]))
        ? [`${decision.site} · ${decision.source.name} 在表中重复且枪数或价格不同；将按后出现的记录更新，请确认`] : [];
    }),
  ];
  const saveCompetitorImport = async () => {
    if (!competitorImport) return;
    if (!/^(?:20\d{2})年(?:[1-9]|1[0-2])月[1-5]周$/.test(competitorImport.week)) { setStatus("请先选择正确的导入周次"); return; }
    if (resolvedCompetitorSites.some((site) => !site.target) || competitorDecisions.some((decision) => decision.kind === "pending")) {
      setStatus("请先确认所有场站和名称相近的竞站"); return;
    }
    if (competitorWarnings.length && !confirmedCompetitorWarnings) { setStatus("请核对异常数据并勾选确认"); return; }
    setSavingImport(true);
    setStatus("正在保存竞站价格草稿…");
    try {
      const response = await dashboardFetch("/api/dashboard-state", { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取最新草稿，请刷新后重试");
      const shared = await response.json() as { configs?: Record<string, StationConfig> };
      if (!shared.configs) throw new Error("草稿配置尚未加载");
      const next = { ...shared.configs };
      const grouped = new Map<string, ImportDecision[]>();
      for (const decision of competitorDecisions) grouped.set(decision.site, [...(grouped.get(decision.site) || []), decision]);
      for (const [site, decisions] of grouped) {
        const config = { ...emptyConfig, ...next[site] };
        const history = readCompetitorHistory(config.competitorsByWeekJson);
        const oldRoster = safeJson<Competitor[]>(config.competitorsJson, []);
        const updated = mergeCompetitorWeek(history, competitorImport.week, decisions, clearCompetitorBlanks, oldRoster);
        const latest = [...Object.keys(updated), ...allWeeks()].sort((a, b) => weekOrderValue(a) - weekOrderValue(b)).at(-1);
        const aliases = safeJson<string[]>(config.stationAliasesJson, []);
        const incomingAliases = resolvedCompetitorSites.filter((row) => row.target === site && row.name !== site).map((row) => row.name);
        next[site] = { ...config, competitorsByWeekJson: JSON.stringify(updated),
          competitorsJson: competitorImport.week === latest ? JSON.stringify(updated[competitorImport.week]) : config.competitorsJson,
          stationAliasesJson: JSON.stringify([...new Set([...aliases, ...incomingAliases])]) };
      }
      next.__summary__ = { ...emptyConfig, ...next.__summary__, competitorWorkbookVersion } as StationConfig;
      await save(next);
      window.dispatchEvent(new Event("dashboard-state-changed"));
      setCompetitorImport(null);
      setStatus(`${competitorImport.week}竞站价格已保存至草稿，刷新后可在场站分析查看`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "竞站价格保存失败"); }
    finally { setSavingImport(false); }
  };
  const readRepeatFile = async (file?: File) => {
    if (!file) return;
    setStatus("正在核对会员订单…"); setRepeatImport(null);
    try {
      const { data: row, error } = await dashboardClient.from("dashboard_state").select("value").eq("key", "member_repeat_published").single();
      if (error || !row?.value) throw new Error("无法读取现有复购数据，请刷新后重试");
      const operators = Object.fromEntries(stations.map(({ name }) => [name, cfg[name]?.operator || stationCatalog.find((item) => item.name === name)?.operator || "四九实业"]));
      const result = analyzeRepeatWorkbook(readRepeatWorkbook(new Uint8Array(await file.arrayBuffer())), row.value as RepeatData, operators);
      setRepeatImport(result);
      setStatus(`已核对 ${result.matchedOrders.toLocaleString("zh-CN")} 笔有效订单；请确认周次和复购率后更新`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "订单分析失败"); }
  };
  const saveRepeatImport = async () => {
    if (!repeatImport || savingImport) return;
    setSavingImport(true);
    try {
      // Refresh before saving so another administrator's more recent weeks stay intact.
      const { data: row, error: readError } = await dashboardClient.from("dashboard_state").select("value").eq("key", "member_repeat_published").single();
      if (readError || !row?.value) throw new Error("无法读取最新复购数据");
      const merged = structuredClone(row.value as RepeatData);
      merged.stations = [...new Set([...merged.stations, ...repeatImport.next.stations])];
      for (const [name, scope] of Object.entries(repeatImport.next.scopes)) {
        if (!merged.scopes[name]) merged.scopes[name] = { stations: scope.stations, modes: { all: {}, fast: {}, slow: {} } };
        else merged.scopes[name].stations = [...new Set([...merged.scopes[name].stations, ...scope.stations])];
        for (const mode of ["all", "fast", "slow"] as const)
          for (const week of repeatImport.weeks) merged.scopes[name].modes[mode][week] = scope.modes[mode][week];
      }
      const { error } = await dashboardClient.from("dashboard_state").update({ value: merged, updated_at: new Date().toISOString() }).eq("key", "member_repeat_published");
      if (error) throw error;
      window.dispatchEvent(new Event("dashboard-state-changed"));
      setStatus(`${repeatImport.weeks.join("、")}复购分析已更新`); setRepeatImport(null);
    } catch (error) { setStatus(error instanceof Error ? error.message : "复购分析保存失败"); }
    finally { setSavingImport(false); }
  };
  return (
    <>
      <div className="page-heading config-head">
        <div>
          <span className="eyebrow">自动化数据中心</span>
          <h2>导入周报，自动更新与分析</h2>
          <p>月度成本按月份自动匹配；对外电费按场站、按周匹配并重算利润。</p>
        </div>
        <div className="config-actions">
          {configSection === "newStation" && <label className="upload-button"><input type="file" accept=".xlsx" onChange={(event) => { void readNewStationFile(event.target.files?.[0]); event.target.value = ""; }} />导入新站明细 Excel</label>}
          {configSection === "weekly" && <label className="upload-button"><input type="file" accept=".xlsx" onChange={(event) => { void readExternalPriceFile(event.target.files?.[0]); event.target.value = ""; }} />导入对外电价</label>}
          {configSection === "weekly" && <label className="upload-button">
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => importFile(e.target.files?.[0])}
            />
            导入周报 Excel
          </label>}
          {configSection === "weekly" && <label className="upload-button">
            <input type="file" accept=".xlsx" onChange={(event) => { void readCompetitorFile(event.target.files?.[0]); event.target.value = ""; }} />
            导入竞站价格
          </label>}
          {configSection === "weekly" && <label className="upload-button">
            <input type="file" accept=".xlsx" onChange={(event) => { void readRepeatFile(event.target.files?.[0]); event.target.value = ""; }} />
            数据分析导入
          </label>}
          {(configSection === "cost" || configSection === "price" || configSection === "profiles") && <button
            className="ghost edit-toggle"
            disabled={savingConfig}
            onClick={() => {
              if (editing) { reset(); setOpenPanels({}); }
              setEditing((v) => !v);
            }}
          >
            {editing ? "取消修改" : "修改"}
          </button>}
          {editing && (configSection === "cost" || configSection === "price" || configSection === "profiles") && (
            <button className="save-button" disabled={savingConfig} aria-busy={savingConfig} onClick={doSave}>
              {savingConfig ? "保存中…" : "保存并锁定"}
            </button>
          )}
        </div>
      </div>
      {status && (
        <div className="import-status">
          <Sparkles />
          {status}
        </div>
      )}
      <div className="admin-meta-strip" aria-label="管理员管理信息">
        <span>最后修改时间 <b>{adminMeta?.lastModifiedAt ? new Date(adminMeta.lastModifiedAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</b></span>
        <span>最后发布时间 <b>{adminMeta?.lastPublishedAt ? new Date(adminMeta.lastPublishedAt).toLocaleString("zh-CN", { hour12: false }) : "尚未发布"}</b></span>
        <span>当前发布状态 <b className={adminMeta?.publishStatus === "draft" ? "pending" : "published"}>{adminMeta?.publishStatus === "draft" ? "有未发布修改" : "已发布"}</b></span>
      </div>
      <nav className="data-center-shortcuts" aria-label="数据中心板块">
        {([
          ["weekly", "周报导入"], ["newStation", "新站导入"], ["mode", "充电模式导入"], ["record", "历史数据修改"],
          ["analysis", "本周分析"], ["cost", "月度电费成本"], ["price", "场站对外价格"],
          ["profiles", "场站资料"], ["accounts", "账号权限"],
        ] as const).map(([section, title]) => <button key={section} type="button" className={[configSection === section ? "active" : "", section === "cost" || section === "price" ? "pricing-shortcut" : ""].filter(Boolean).join(" ")} aria-current={configSection === section ? "page" : undefined} onClick={() => setConfigSection(section)}>{title}</button>)}
      </nav>
      {configSection === "weekly" && externalPriceImport && <section className="repeat-import-preview" aria-label="对外电价导入预览">
        <div><strong>对外电价导入预览 · {externalPriceImport.filename}</strong><span>仅更新所选周次；之后沿用至下一次导入</span></div>
        <label>生效周次 <select value={externalPriceImport.week} onChange={(event) => setExternalPriceImport({ ...externalPriceImport, week: event.target.value })}>{allWeeks().map((week) => <option key={week} value={week}>{week}</option>)}</select></label>
        <table><thead><tr><th>文件场站</th><th>匹配结果</th><th>尖 / 峰 / 平 / 谷总价</th></tr></thead><tbody>{externalPriceImport.stations.map((item) => {
          const name = matchExternalPriceStation(item.name, stations, cfg);
          const total = item.total;
          return <tr key={item.name}><td>{item.name}</td><td>{name || "未匹配，跳过"}</td><td>{[total.peak, total.high, total.flat, total.valley].map((value) => value || "—").join(" / ")}</td></tr>;
        })}</tbody></table>
        {!!externalPriceImport.warnings.length && <p>需单独核对：{externalPriceImport.warnings.join("；")}</p>}
        <div className="repeat-import-actions"><button type="button" onClick={() => setExternalPriceImport(null)}>取消</button><button type="button" disabled={savingImport} onClick={() => void confirmExternalPriceImport()}>{savingImport ? "保存中…" : "确认导入对外电价"}</button></div>
      </section>}
      {configSection === "weekly" && repeatImport && <section className="repeat-import-preview" aria-label="复购率导入预览">
        <div><strong>会员复购分析预览</strong><span>有效订单 {repeatImport.matchedOrders.toLocaleString("zh-CN")} 笔 · 排除无效订单 {repeatImport.rejected.toLocaleString("zh-CN")} 笔</span></div>
        <table><thead><tr><th>周次</th><th>复购率</th><th>跨周留存</th><th>可识别会员</th></tr></thead><tbody>{repeatImport.weeks.map((week) => {
          const metrics = repeatImport.summary[week];
          return <tr key={week}><td>{week}</td><td>{metrics.repeat == null ? "暂无数据" : `${(metrics.repeat * 100).toFixed(2)}%`}</td><td>{metrics.returning == null ? "缺少前一周明细" : `${(metrics.returning * 100).toFixed(2)}%`}</td><td>{metrics.members.toLocaleString("zh-CN")} 人</td></tr>;
        })}</tbody></table>
        {repeatImport.unmatched.length > 0 && <p>未匹配场站（未纳入计算）：{repeatImport.unmatched.join("、")}</p>}
        {repeatImport.ignoredPartial > 0 && <p>其他未覆盖完整周次的订单 {repeatImport.ignoredPartial.toLocaleString("zh-CN")} 笔未更新。</p>}
        <div className="repeat-import-actions"><button type="button" onClick={() => setRepeatImport(null)}>取消</button><button type="button" disabled={savingImport} onClick={() => void saveRepeatImport()}>{savingImport ? "更新中…" : "确认更新复购率"}</button></div>
      </section>}
      {(configSection === "record" || configSection === "price" || configSection === "profiles") && <div className="data-center-scope">
        <div>
          <span>当前编辑范围</span>
          <b>{dataStation} · {displayWeek(dataWeek)}</b>
        </div>
        <div className="station-search-select">
          <Search />
          <input
            value={stationQuery}
            onFocus={() => setStationPickerOpen(true)}
            onChange={(event) => {
              const value = event.target.value;
              setStationQuery(value);
              setStationPickerOpen(true);
              setDataDraft({});
            }}
            onBlur={() => window.setTimeout(() => setStationPickerOpen(false), 120)}
            placeholder="搜索或选择场站"
          />
          <ChevronDown />
          {stationPickerOpen && <div className="station-picker-menu">
            {stationOptions.length ? stationOptions.map((station) => <button type="button" key={station.name} onMouseDown={(event) => event.preventDefault()} onClick={() => {
              setDataStation(station.name);
              setStationQuery(station.name);
              setStationPickerOpen(false);
              setDataDraft({});
            }}>{station.name}</button>) : <span>没有匹配场站</span>}
          </div>}
        </div>
        <select value={dataWeek} onChange={(event) => { setDataWeek(event.target.value); setMonth(String(weekParts(event.target.value).month)); setDataDraft({}); }}>
          {allWeeks().map((week) => <option key={week} value={week}>{displayWeek(week)}</option>)}
        </select>
      </div>}
      <section className="data-center-section" hidden={configSection !== "newStation"}>
        <div className="cost-panel">
          <div className="section-head"><div><h3>新站导入</h3><p>上传“充电站明细”表，核对后建立场站。周报电量和竞站价格之后按站名自动匹配；没有上传的数据保持空白。</p></div></div>
          {newStationImport ? <>
            <div className="import-counts"><span>文件 <b>{newStationImport.filename}</b></span><span>识别 <b>{newStationImport.stations.length}</b></span><span>新增 <b>{newStationImport.stations.filter((item) => !stations.some((station) => station.name === item.name)).length}</b></span></div>
            <div className="form-row"><label>新站对外价格归属周次 <input value={newStationImport.week} onChange={(event) => setNewStationImport({ ...newStationImport, week: event.target.value, stations: newStationImport.stations.map((item) => {
              const remap = (json: string) => { if (!json) return ""; const original = Object.values(JSON.parse(json))[0]; return JSON.stringify({ [event.target.value]: original }); };
              return { ...item, config: { ...item.config, electricityPricesJson: remap(item.config.electricityPricesJson), servicePricesJson: remap(item.config.servicePricesJson), externalPricesJson: remap(item.config.externalPricesJson) } };
            }) })} /></label></div>
            <div className="import-preview-list">{newStationImport.stations.map((item) => {
              const exists = stations.some((station) => station.name === item.name);
              const prices = item.config.externalPricesJson ? Object.values(JSON.parse(item.config.externalPricesJson))[0] as PeriodPrice : null;
              return <div className="compact-config-summary" key={item.profile.source_station_id}>
                <span><b>{item.name}</b> · ID {item.profile.source_station_id} · {item.profile.operator_name || "运营商待补"}</span>
                <span>{item.profile.region || item.profile.address || "地址待补"} · {item.profile.guns ?? "—"} 枪</span>
                <span>{exists ? "已存在：不会覆盖历史" : "待新增"} · 对外价格 尖/峰/平/谷 {prices ? [prices.peak, prices.high, prices.flat, prices.valley].map((v) => v || "—").join(" / ") : "待补"}</span>
                {item.warnings.map((warning) => <span key={warning} className="pending">{warning}</span>)}
              </div>;
            })}</div>
            <div className="config-actions"><button type="button" className="ghost" onClick={() => setNewStationImport(null)}>取消</button><button type="button" className="save-button" disabled={savingImport || !newStationImport.stations.some((item) => !stations.some((station) => station.name === item.name))} onClick={() => void confirmNewStations()}>{savingImport ? "保存中…" : "确认新增场站"}</button></div>
          </> : <p>点击右上角“导入新站明细 Excel”选择文件，先预览再保存。</p>}
        </div>
      </section>
      <section className="data-center-section" hidden={configSection !== "accounts"}>
      <SuboperatorManager stationNames={stations.map((station) => station.name)} onStatus={setStatus} />
      </section>
      <section className="data-center-section" hidden={configSection !== "mode"}>
      <ModeImportPanel />
      </section>
      <section className="data-center-section" hidden={configSection !== "record"}>
      <div className="cost-panel record-editor" id="record-editor">
        <div className="section-head">
          <div>
            <h3>历史经营数据修改</h3>
            <p>用于纠正单站单周数据；充电量由尖、峰、平、谷自动合计，保存后本周及下一周环比自动重算。</p>
          </div>
          <button className="panel-toggle" onClick={() => togglePanel("record")}>{openPanels.record ? "收起" : "详情/编辑"}</button>
        </div>
        {!openPanels.record ? (
          <div className="compact-config-summary">
            {editableRecord ? <><span>充电量 <b>{qty(num(editableRecord.charge))} kWh</b></span><span>服务费 <b>{money(num(editableRecord.serviceRevenue))}</b></span><span>毛利 <b>{money(num(editableRecord.profit))}</b></span></> : <span>该场站本周暂无数据</span>}
          </div>
        ) : Object.keys(dataDraft).length ? (
          <>
            <div className="record-edit-grid">
              {editFields.map(([key, label]) => (
                <label key={key}>{label}<input type="number" step="0.001" value={(dataDraft[key] as number | null | undefined) ?? ""} onChange={(event) => setDataDraft((current) => ({ ...current, [key]: event.target.value === "" ? null : Number(event.target.value) }))} /></label>
              ))}
            </div>
            <div className="record-edit-summary">
              修正后充电量：<b>{qty(num(dataDraft.peak) + num(dataDraft.high) + num(dataDraft.flat) + num(dataDraft.valley))} kWh</b>
              <div className="config-actions"><button className="ghost" onClick={() => { setDataDraft({}); setOpenPanels((current) => ({ ...current, record: false })); }}>取消</button><button className="save-button" onClick={saveRecordEditor}>保存并重算环比</button></div>
            </div>
          </>
        ) : (
          <div className="record-readonly">
            {editableRecord ? <>
              <span>充电量 <b>{qty(num(editableRecord.charge))} kWh</b></span>
              <span>尖/峰/平/谷 <b>{[editableRecord.peak, editableRecord.high, editableRecord.flat, editableRecord.valley].map((value) => qty(num(value))).join(" / ")}</b></span>
              <span>服务费收入 <b>{money(num(editableRecord.serviceRevenue))}</b></span>
              <span>毛利 <b>{money(num(editableRecord.profit))}</b></span>
              <button onClick={openRecordEditor}>修改本周数据</button>
            </> : <span>该场站本周暂无数据</span>}
          </div>
        )}
      </div>
      </section>
      <section className="data-center-section" hidden={configSection !== "analysis"}>
      <div className="cost-panel auto-analysis-panel" id="auto-analysis">
        <div className="section-head">
          <div><h3>自动生成本周分析</h3><p>基于环比、尖峰平谷、服务费收入、利润、场景客群和已有竞站数据生成；待核验内容不会猜测。</p></div>
          <div className="config-actions"><button className="panel-toggle" onClick={() => togglePanel("analysis")}>{openPanels.analysis ? "收起" : "详情/生成"}</button>{openPanels.analysis && <button onClick={previewAnalyses}>重新生成</button>}{analysisPreview && <button className="save-button" onClick={publishAnalyses}>确认发布</button>}</div>
        </div>
        {!openPanels.analysis ? (
          <div className="compact-config-summary"><span>当前整体分析 <b>{cfg.__summary__?.analysis ? "草稿已生成" : "尚未生成"}</b></span><span>导入新周报后自动重算全部场站分析</span></div>
        ) : analysisPreview ? (
          <div className="analysis-preview-list">
            <article><b>整体分析</b><p>{analysisPreview.__summary__?.analysis}</p></article>
            {stations.map((station) => <article key={station.name}><b>{station.name}</b><p>{analysisPreview[station.name]?.analysis}</p></article>)}
          </div>
        ) : (
          <div className="record-readonly"><span>当前已发布分析：<b>{cfg.__summary__?.analysis ? "已生成" : "尚未生成"}</b></span><span>导入新周报并确认后，也会自动生成并发布最新一周分析。</span></div>
        )}
      </div>
      </section>
      <section className="data-center-section" hidden={configSection !== "weekly"}>
      {competitorImport && <div className="cost-panel import-preview competitor-import-preview">
        <div className="section-head">
          <div><h3>竞站价格导入预览</h3><p>{competitorImport.filename} · 保存到草稿后，在场站分析按周查看</p></div>
          <div className="config-actions">
            <button className="ghost" onClick={() => setCompetitorImport(null)}>取消</button>
            <button className="save-button" disabled={savingImport || !competitorImport.week ||
              resolvedCompetitorSites.some((site) => !site.target) ||
              competitorDecisions.some((row) => row.kind === "pending") ||
              (competitorWarnings.length > 0 && !confirmedCompetitorWarnings)}
              onClick={() => void saveCompetitorImport()}>{savingImport ? "保存中…" : "确认保存竞站价格"}</button>
          </div>
        </div>
        <div className="import-counts">
          <span>场站 <b>{resolvedCompetitorSites.length}</b></span>
          <span>匹配 <b>{competitorDecisions.filter((row) => row.kind === "matched").length}</b></span>
          <span>新增 <b>{competitorDecisions.filter((row) => row.kind === "new").length}</b></span>
          <span className="pending">待确认 <b>{resolvedCompetitorSites.filter((site) => !site.target).length + competitorDecisions.filter((row) => row.kind === "pending").length}</b></span>
          <span className={competitorWarnings.length ? "abnormal" : ""}>异常 <b>{competitorWarnings.length}</b></span>
        </div>
        <div className="competitor-import-controls">
          <label>导入周次 <input value={competitorImport.week} placeholder="如 2026年10月3周" onChange={(event) =>
            setCompetitorImport({ ...competitorImport, week: event.target.value.trim() })} /></label>
          <label><input type="checkbox" checked={clearCompetitorBlanks} onChange={(event) => setClearCompetitorBlanks(event.target.checked)} />明确清空本次表中留白的已有字段</label>
        </div>
        {resolvedCompetitorSites.filter((site) => !site.target).map((site) => <div className="competitor-import-match" key={site.name}>
          <b>{site.name}</b><span>请选择对应本站{site.suggested ? `（建议：${site.suggested}）` : ""}</span>
          <select value={competitorSiteMatches[site.name] || ""} onChange={(event) => setCompetitorSiteMatches((current) => ({ ...current, [site.name]: event.target.value }))}>
            <option value="">待确认</option>{competitorSiteOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>)}
        {competitorDecisions.filter((row) => row.kind === "pending").map((row) => {
          const sourceSite = resolvedCompetitorSites.find((site) => site.target === row.site && site.competitors.includes(row.source));
          const key = `${sourceSite?.name || row.site}\u0000${row.source.name}`;
          const options = readCompetitorHistory(cfg[row.site]?.competitorsByWeekJson)[competitorImport.week]
            || safeJson<Competitor[]>(cfg[row.site]?.competitorsJson, []);
          return <div className="competitor-import-match" key={key}>
            <b>{row.site} · {row.source.name}</b><span>{row.note}</span>
            <select value={competitorNameMatches[key] || ""} onChange={(event) => setCompetitorNameMatches((current) => ({ ...current, [key]: event.target.value }))}>
              <option value="">待确认</option><option value="__new__">作为新竞站</option>
              {options.map((option) => <option key={option.name} value={option.name}>匹配：{option.name}</option>)}
            </select>
          </div>;
        })}
        {competitorWarnings.length > 0 && <div className="validation-report">
          <div className="validation-report-head"><b>异常数据 · {competitorWarnings.length}</b></div>
          <div className="validation-issues">{competitorWarnings.map((warning, index) => <div className="warning" key={index}>{warning}</div>)}</div>
          <label><input type="checkbox" checked={confirmedCompetitorWarnings} onChange={(event) => setConfirmedCompetitorWarnings(event.target.checked)} />已核对异常，仍保存可识别数据</label>
        </div>}
        <details className="data-disclosure" open><summary>更新明细 <span>点击收起或展开</span></summary>
          <div className="import-preview-table"><table><thead><tr><th>本站 / 周边竞站</th><th>状态</th><th>枪数 / 距离</th><th>尖 / 峰 / 平 / 谷总价（元/度）</th><th>价格变化</th></tr></thead><tbody>
          {competitorDecisions.map((decision, index) => {
            const history = readCompetitorHistory(cfg[decision.site]?.competitorsByWeekJson);
            const weeks = [...new Set([...allWeeks(), ...Object.keys(history), competitorImport.week])].sort((a, b) => weekOrderValue(a) - weekOrderValue(b));
            const previous = history[weeks[weeks.indexOf(competitorImport.week) - 1]] || [];
            const sameWeek = history[competitorImport.week] || [];
            const basis = sameWeek.find((row) => competitorIdentity(row.name) === competitorIdentity(decision.targetName))
              || previous.find((row) => competitorIdentity(row.name) === competitorIdentity(decision.targetName));
            const effective = decision.kind === "pending" ? undefined : mergeCompetitorWeek(
              history, competitorImport.week, [decision], clearCompetitorBlanks,
              safeJson<Competitor[]>(cfg[decision.site]?.competitorsJson, []),
            )[competitorImport.week].find((row) => competitorIdentity(row.name) === competitorIdentity(decision.targetName));
            const imported = effective || decision.source;
            const priceChanges = (["peak", "high", "flat", "valley"] as const).map((period) => {
              const now = numericPrice(imported.total?.[period]), then = basis ? numericPrice(basis.total?.[period] ?? basis[period]) : null;
              return now == null || then == null ? "—" : `${now > then ? "↑" : now < then ? "↓" : "→"}${Math.abs(now - then).toFixed(4)}`;
            });
            return <tr key={index}><td><b>{decision.site}</b><br />{imported.name}</td>
              <td>{decision.kind === "matched" ? "匹配更新" : decision.kind === "new" ? "新增" : "待确认"}</td>
              <td>{imported.guns || "—"}枪 / {imported.distance || "待补充距离"}</td>
              <td>{(["peak", "high", "flat", "valley"] as const).map((period) => imported.total?.[period] || "—").join(" / ")}</td>
              <td>{priceChanges.join(" / ")}</td></tr>;
          })}</tbody></table></div>
        </details>
      </div>}
      {!preview && <div className="cost-panel"><h3>周报数据导入</h3><p>点击右上角“导入周报 Excel”，核对字段、场站及异常后保存草稿。</p></div>}
      {preview && (
        <div className="cost-panel import-preview" id="weekly-data">
          <div className="section-head">
            <div>
              <h3>导入预览 · {preview.week}</h3>
              <div className="import-counts">
                <span>Excel站点数 <b>{preview.matches.length}</b></span>
                <span>成功匹配 <b>{preview.matches.filter((match) => match.status === "matched").length}</b></span>
                <span className="pending">待确认 <b>{preview.matches.filter((match) => match.status === "pending").length}</b></span>
                <span>已忽略 <b>{preview.matches.filter((match) => match.status === "ignored").length}</b></span>
                <span className={preview.report.issues.length ? "abnormal" : ""}>异常 <b>{preview.report.issues.length}</b></span>
              </div>
              {preview.exists && <p>该周已存在，确认后仅更新本周</p>}
            </div>
            <div className="config-actions">
              <button className="ghost" onClick={() => setPreview(null)}>
                取消
              </button>
              <button
                className="save-button"
                onClick={confirmImport}
                disabled={savingImport || preview.report.status === "error"}
              >
                {savingImport
                  ? "更新中…"
                  : preview.exists
                    ? "更新本周"
                    : "确认更新"}
              </button>
            </div>
          </div>
          <div className="field-recognition">
            <div>
              <b>字段识别结果</b>
              <span>{preview.recognition.sheet}{preview.recognition.headerRow ? ` · 表头第${preview.recognition.headerRow}行` : ""}</span>
            </div>
            <div className="recognized-fields">
              {([
                ["station", "站点名称"], ["period", "周次/日期"], ["peak", "尖电量"],
                ["high", "峰电量"], ["flat", "平电量"], ["valley", "谷电量"], ["charge", "总充电量"],
              ] as [CoreImportField, string][]).map(([key, label]) => (
                <span key={key}><small>{label}</small><b>{preview.recognition.fields[key]}</b></span>
              ))}
            </div>
            <p>
              仅读取站名、尖峰平谷和总充电量；{preview.recognition.ignoredColumns.length ? `金额、价格、成本等其他${preview.recognition.ignoredColumns.length}列已忽略。` : "未读取其他业务字段。"}
            </p>
          </div>
          {preview.matches.some((match) => match.status === "pending") && <div className="pending-matches">
            <b>待确认匹配</b>
            {preview.matches.filter((match): match is Extract<StationMatch, { status: "pending" }> => match.status === "pending").map((match) => (
              <div key={match.excelName}><span>Excel：{match.excelName}</span><span>建议：{match.dashboardName}</span><small>相似度 {(match.score * 100).toFixed(0)}%</small><button onClick={() => confirmStationMatch(match.excelName, match.dashboardName)}>确认并记住</button></div>
            ))}
          </div>}
          {preview.report.issues.length > 0 && (
            <div className="validation-report">
              <div className="validation-report-head"><b>发布前数据校验</b><span>错误会阻止导入和发布；警告需主管理员确认</span></div>
              <div className="validation-issues">{preview.report.issues.map((issue, index) => (
                <div key={`${issue.station}-${issue.week}-${issue.field}-${index}`} className={issue.level}><span>{issue.level === "error" ? "错误" : "警告"}</span><b>{issue.station}</b><em>{issue.week}</em><strong>{issue.field}</strong><p>{issue.reason}</p></div>
              ))}</div>
            </div>
          )}
          <details className="data-disclosure" open><summary>导入数据预览 <span>点击收起或展开</span></summary><div className="import-preview-table">
            <table>
              <thead>
                <tr>
                  <th>状态</th>
                  <th>看板站名</th>
                  <th>Excel站名</th>
                  <th>尖电量</th>
                  <th>峰电量</th>
                  <th>平电量</th>
                  <th>谷电量</th>
                  <th>总电量</th>
                </tr>
              </thead>
              <tbody>
                {preview.matches.filter((match): match is Exclude<StationMatch, { status: "ignored" }> => match.status !== "ignored").map((match) => {
                  const station = match.status === "matched" ? preview.parsed.find((item) => item.name === match.dashboardName) : undefined;
                  const row = station?.records.find(
                    (record) => record.week === preview.week,
                  );
                  return (
                    <tr key={match.excelName} className={match.status}>
                      <td>{match.status === "matched" ? "✓ 已匹配" : "待确认"}</td>
                      <td>{match.dashboardName}</td>
                      <td>{match.excelName}</td>
                      <td>{importValue(row?.peak)}</td>
                      <td>{importValue(row?.high)}</td>
                      <td>{importValue(row?.flat)}</td>
                      <td>{importValue(row?.valley)}</td>
                      <td>{importValue(row?.charge)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div></details>
          <details className="ignored-stations"><summary>已忽略 {preview.matches.filter((match) => match.status === "ignored").length} 个非看板站点</summary><p>{preview.matches.filter((match) => match.status === "ignored").map((match) => match.excelName).join("、") || "无"}</p></details>
        </div>
      )}
      </section>
      <section className="data-center-section" hidden={configSection !== "cost"}>
      <div className="cost-panel matrix-panel" id="price-cost">
        <div className="section-head">
          <div>
            <h3>{weekParts(dataWeek).year}年1–12月电费成本</h3>
            <p>广东、四川大工业电价分别按月配置；佛山创雄使用广东成本。一口价在下方按场站单独设置。</p>
          </div>
          <div className="config-actions"><select value={month} onChange={(e) => setMonth(e.target.value)}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{weekParts(dataWeek).year}年{i + 1}月</option>)}</select><button className="panel-toggle" onClick={() => toggleEditablePanel("cost")}>{openPanels.cost ? "收起" : "详情/编辑"}</button></div>
        </div>
        {!openPanels.cost ? <div className="compact-config-summary"><span>{weekParts(dataWeek).year}年{month}月成本配置</span><span>广东、四川大工业电价及售电价</span><b>广东 {Object.values(costs[month]?.["广东大工业电价"] || {}).filter(Boolean).length}/4 · 四川 {Object.values(costs[month]?.["四川大工业电价"] || costs[month]?.["大工业电价"] || {}).filter(Boolean).length}/4</b></div> : <><div className="price-matrix">
          <div className="matrix-row header">
            <b>计费类型</b>
            {periods.map(([, label]) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          {types.map((type) => (
            <div className="matrix-row" key={type}>
              <b>{type}</b>
              {periods.map(([key]) => (
                <input
                  key={key}
                  disabled={!editing}
                  value={(costs[month]?.[type] || (type === "四川大工业电价" ? costs[month]?.["大工业电价"] : undefined) || (type === "广东大工业电价" ? safeJson<Record<string, Record<string, PeriodPrice>>>(cfg["麦电-佛山创雄华府充电站"]?.monthlyCostsJson, {})[`${costYear}-${month}`]?.["大工业电价"] : undefined))?.[key] || ""}
                  onChange={(e) => setCost(type, key, e.target.value)}
                  placeholder="元/kWh"
                />
              ))}
            </div>
          ))}
        </div>
        {costYear === 2026 && month === "10" && (costs[month]?.["四川大工业电价"] || costs[month]?.["大工业电价"])?.flat === "0.723618" && <p className="cost-check-note">四川10月平段成本请核对：草稿现存 0.723618 元/度，您此前提供的参考值为 0.495329 元/度。此处仅提示，未自动改价。</p>}
        <label className="grid-fee-field">
          售电价电网过路费
          <input
            disabled={!editing}
            value={gridFees[month] || ""}
            onChange={(e) => setGridFee(e.target.value)}
            placeholder="元/kWh"
          />
        </label>
        <small className="cost-source">
          历史大工业电价按四川价格显示；广东价格优先使用本板块配置，佛山创雄已有的场站价格保留。源表空白月份保持空白。
        </small>
        </>}
      </div>
      </section>
      <section className="data-center-section" hidden={configSection !== "price"}>
      <div className="cost-panel matrix-panel">
        <div className="section-head">
          <div>
            <h3>每周、每站对外价格</h3>
            <p>
              经营结算电费和服务费按场站、周次保存，修改后同步重算生效周及后续周。市场外显活动价独立维护，仅用于竞站对比。
            </p>
            {(!electricityPrices[priceWeek]||!servicePrices[priceWeek])&&<small>本周未单独配置的价格显示最近已生效周次；编辑后才保存为本周价格。</small>}
          </div>
          <button className="panel-toggle" onClick={() => toggleEditablePanel("weeklyPrice")}>{openPanels.weeklyPrice ? "收起" : "详情/编辑"}</button>
        </div>
        {!openPanels.weeklyPrice ? <div className="compact-config-summary"><span>当前总价</span>{periods.map(([key, label]) => <span key={key}>{label} <b>{salePrice[key] ? `¥${Number(salePrice[key]).toFixed(3)}` : "—"}</b></span>)}</div> : <><div className="weekly-price-groups">
          {(["electricity", "service"] as const).map((group) => (
            <div className="weekly-price-group" key={group}>
              <b>{group === "electricity" ? "电费" : "服务费"}</b>
              <div className="weekly-grid">
                {periods.map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      disabled={!editing}
                      value={(group === "electricity" ? displayElectricityPrices : displayServicePrices)[key] || ""}
                      onChange={(event) => setWeeklyPrice(group, key, event.target.value)}
                      placeholder="元/kWh"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="weekly-price-group"><b>本站平台计费原价（采集日期 {originalObservedDates[priceWeek] || "待补充"}；实际生效日期待核对）</b>{!Object.values(displayOriginalPrices).some(Boolean) && <small>此项尚未采集；上方结算电费和服务费仍按最近已生效周次延续。</small>}<div className="weekly-grid">{periods.map(([key, label]) => <label key={key}>{label}<input disabled={!editing} value={displayOriginalPrices[key] || ""} onChange={(event) => setOriginalPrice(key, event.target.value)} placeholder="待补充 元/kWh" /></label>)}</div></div>
        <div className="weekly-price-group"><b>已导入活动外显价（平台待标注，仅竞站对比）</b><div className="weekly-grid">{periods.map(([key, label]) => <label key={key}>{label}<input disabled={!editing} value={displayMarketPrices[key] || ""} onChange={(event) => setMarketPrice("已导入", key, event.target.value)} placeholder="元/kWh" /></label>)}</div></div>
        <div className="weekly-price-group"><b>市场外显活动价 · 新电途（仅竞站对比）</b><div className="weekly-grid">{periods.map(([key, label]) => <label key={key}>{label}<input disabled={!editing} value={resolveWeeklyPrice(marketByPlatform["新电途"] ? JSON.stringify(marketByPlatform["新电途"]) : "", priceWeek)[key] || ""} onChange={(event) => setMarketPrice("新电途", key, event.target.value)} placeholder="元/kWh" /></label>)}</div></div>
        <div className="weekly-price-group"><b>市场外显活动价 · 快电（仅竞站对比）</b><div className="weekly-grid">{periods.map(([key, label]) => <label key={key}>{label}<input disabled={!editing} value={resolveWeeklyPrice(marketByPlatform["快电"] ? JSON.stringify(marketByPlatform["快电"]) : "", priceWeek)[key] || ""} onChange={(event) => setMarketPrice("快电", key, event.target.value)} placeholder="元/kWh" /></label>)}</div></div>
        <div className="profit-preview">
          <b>结算价格利润测算</b>
          <span>
            {estimate == null ? "待补全该周成本和对外电费" : money(estimate)}
          </span>
          <small>
            按当周结算电费、服务费和成本测算；已导入周报保持原核算快照。
          </small>
        </div>
        </>}
      </div>
      </section>
      <section className="data-center-section" hidden={configSection !== "profiles"}>
      <div className="config-card" id="station-profile">
        <div className="table-tools">
          <div className="search">
            <Search />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索场站"
            />
          </div>
          <span>{list.length} 个场站</span><button className="panel-toggle" onClick={() => toggleEditablePanel("profiles")}>{openPanels.profiles ? "收起" : "详情/编辑"}</button>
        </div>
        {!openPanels.profiles ? <div className="compact-config-summary"><span>场站资料</span><span>运营商、计费类型、一口价成本及枪数量</span><b>{stations.length} 个运营场站</b></div> : <div className="table-scroll config-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>场站名称</TableHead>
                <TableHead>运营状态</TableHead>
                <TableHead>最新周期</TableHead>
                <TableHead>运营商</TableHead>
                <TableHead>计费类型</TableHead>
                <TableHead>购电成本口径</TableHead>
                <TableHead>一口价成本</TableHead>
                <TableHead>枪数量</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((s) => {
                const c = { ...emptyConfig, ...cfg[s.name] };
                return (
                  <TableRow key={s.name}>
                    <TableCell>{s.name}</TableCell>
                    <TableCell>
                      <span className="online">
                        <i />
                        运营中
                      </span>
                    </TableCell>
                    <TableCell>
                      {s.records.findLast((r) => r.charge != null)?.week ?? "—"}
                    </TableCell>
                    <TableCell>
                      <input
                        disabled={!editing}
                        className="config-input"
                        value={c.operator}
                        onChange={(e) =>
                          update(s.name, "operator", e.target.value)
                        }
                        placeholder="运营商"
                      />
                    </TableCell>
                    <TableCell>
                      <select
                        disabled={!editing}
                        className="config-input"
                        value={c.billingType}
                        onChange={(e) =>
                          update(s.name, "billingType", e.target.value)
                        }
                      >
                        {billingTypes.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell>
                      <select
                        disabled={!editing}
                        className="config-input"
                        value={(c.purchaseCostType || c.billingType) === "大工业电价"
                          ? (!c.costRegion && /广州|黄埔|番禺/.test(`${c.location} ${s.name}`)
                            ? "大工业电价" : `${industrialRegion(c, s.name)}大工业电价`)
                          : c.purchaseCostType || c.billingType}
                        onChange={(e) => {
                          const selected = e.target.value;
                          if (selected === "广东大工业电价" || selected === "四川大工业电价") {
                            update(s.name, "costRegion", selected.slice(0, 2));
                            if (c.purchaseCostType || c.billingType !== "大工业电价") update(s.name, "purchaseCostType", "大工业电价");
                          } else update(s.name, "purchaseCostType", selected);
                        }}
                        aria-label={`${s.name}购电成本口径`}
                      >
                        <option value="大工业电价" disabled>大工业电价（地区待核对）</option>
                        <option value="广东大工业电价">广东大工业电价</option>
                        <option value="四川大工业电价">四川大工业电价</option>
                        <option value="售电价">售电价</option>
                        <option value="一口价">一口价</option>
                      </select>
                    </TableCell>
                    <TableCell>
                      <input
                        disabled={!editing}
                        className="config-input"
                        value={c.unifiedPrice}
                        onChange={(e) =>
                          update(s.name, "unifiedPrice", e.target.value)
                        }
                        placeholder="元/kWh"
                      />
                    </TableCell>
                    <TableCell>
                      <input
                        disabled={!editing}
                        className="config-input short"
                        value={c.guns}
                        onChange={(e) => update(s.name, "guns", e.target.value)}
                        type="number"
                        placeholder="—"
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        }
      </div>
      </section>
    </>
  );
}
function MixComparison({
  current,
  previous,
}: {
  current: Record<keyof PeriodPrice, number>;
  previous: Record<keyof PeriodPrice, number>;
}) {
  const [active, setActive] = useState<keyof PeriodPrice>("flat"),
    total = Object.values(current).reduce((a, b) => a + b, 0) || 1,
    items: [keyof PeriodPrice, string, string][] = [
      ["peak", "尖段", "#ff6b6b"],
      ["high", "峰段", "#ffb454"],
      ["flat", "平段", "#59d7b4"],
      ["valley", "谷段", "#6f8cff"],
    ],
    change = previous[active] ? current[active] / previous[active] - 1 : null;
  return (
    <div className="donut-row interactive-mix">
      <div
        className="donut"
        style={{
          background: `conic-gradient(#ff6b6b 0 ${(current.peak / total) * 100}%,#ffb74d 0 ${((current.peak + current.high) / total) * 100}%,#59d7b4 0 ${((current.peak + current.high + current.flat) / total) * 100}%,#6f8cff 0 100%)`,
        }}
      >
        <div>
          <strong>{qty(current[active])}</strong>
          <span>{items.find((x) => x[0] === active)?.[1]} · kWh</span>
          <small className={num(change) >= 0 ? "up" : "down"}>
            {change == null ? "无上周数据" : `环比 ${pct(change)}`}
          </small>
        </div>
      </div>
      <div className="mix-list">
        {items.map(([key, label, color]) => (
          <button
            key={key}
            className={active === key ? "active" : ""}
            onMouseEnter={() => setActive(key)}
            onFocus={() => setActive(key)}
          >
            <span>
              <i style={{ background: color }} />
              {label}
            </span>
            <strong>{((current[key] / total) * 100).toFixed(1)}%</strong>
            <small>本周 {qty(current[key])}</small>
            <small>上周 {qty(previous[key])}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
function GunCard({ station }: { station: string }) {
  const { cfg, update, save, reset } = useConfigs(),
    c = { ...emptyConfig, ...cfg[station] },
    canEdit = useContext(OperatorContext);
  return (
    <article className="kpi">
      <div className="kpi-top">
        <span className="kpi-icon">
          <Building2 />
        </span>
        <span>充电枪数</span>
      </div>
      <div className="kpi-body">
        {canEdit ? (
          <input
            className="gun-input"
            type="number"
            value={c.guns}
            onChange={(e) => update(station, "guns", e.target.value)}
            onBlur={() => void save()}
            placeholder="填写枪数"
          />
        ) : (
          <strong>{c.guns || "—"}</strong>
        )}
      </div>
      <div className="kpi-foot">
        <small>按场站保存，用于竞站效率对比</small>
      </div>
    </article>
  );
}
function StationHistoryTable({
  station,
  onRecordSave,
  aggregate = false,
}: {
  station: S;
  onRecordSave: (station: string, week: string, patch: Partial<R>, deferSave?: boolean) => Promise<S[]>;
  aggregate?: boolean;
}) {
  const admin = useContext(OperatorContext),
    scrollRef = useRef<HTMLDivElement>(null),
    { cfg, save } = useConfigs(),
    stationCfg = { ...emptyConfig, ...cfg[station.name] },
    [editingWeek, setEditingWeek] = useState<string | null>(null),
    [fullHistory, setFullHistory] = useState(false),
    [draft, setDraft] = useState<Partial<R>>({}),
    [status, setStatus] = useState(""),
    serviceKeys = {
      peak: "peakServiceRevenue",
      high: "highServiceRevenue",
      flat: "flatServiceRevenue",
      valley: "valleyServiceRevenue",
    } as const,
    priceForWeek = resolveWeeklyPrice,
    calculatedRevenue = (record: R, kind: "electricity" | "service") => {
      if (kind === "electricity" && record.electricityRevenue != null)
        return record.electricityRevenue;
      const source = kind === "electricity"
          ? stationCfg.electricityPricesJson
          : stationCfg.servicePricesJson,
        prices = priceForWeek(source, record.week),
        value = num(record.peak) * Number(prices.peak || 0)
          + num(record.high) * Number(prices.high || 0)
          + num(record.flat) * Number(prices.flat || 0)
          + num(record.valley) * Number(prices.valley || 0);
      return value || (kind === "service" ? num(record.serviceRevenue) : 0);
    },
    periodServiceRevenue = (record: R, period: keyof typeof serviceKeys): number | null => {
      const stored = record[serviceKeys[period]];
      if (stored != null) return num(stored);
      if (isHistoricalActualWeek(record.week)) return null;
      const prices = priceForWeek(stationCfg.servicePricesJson, record.week),
        priceValue = Number(prices[period] || 0);
      if (priceValue > 0) return num(record[period]) * priceValue;
      return num(record.charge)
        ? num(record.serviceRevenue) * num(record[period]) / num(record.charge)
        : 0;
    },
    metricValue = (current: number, previous: number, index: number, currency = false) => (
      <>
        <b>{currency ? money(current) : qty(current)}</b>
        <small>上周 {index ? (currency ? money(previous) : qty(previous)) : "—"}</small>
        <em className={index && previous ? current >= previous ? "up" : "down" : ""}>
          {index && previous ? pct(current / previous - 1) : "—"}
        </em>
      </>
    ),
    draftElectricityRevenue = (next: Partial<R>, week: string) => {
      const prices = priceForWeek(
        stationCfg.electricityPricesJson,
        week,
      );
      return num(next.peak) * Number(prices.peak || 0)
        + num(next.high) * Number(prices.high || 0)
        + num(next.flat) * Number(prices.flat || 0)
        + num(next.valley) * Number(prices.valley || 0);
    },
    beginEdit = (record: R) => {
      setEditingWeek(record.week);
      setDraft({
        ...Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === "number" ? round3(value) : value])) as R,
        ...(!isHistoricalActualWeek(record.week) ? {
          electricityRevenue: round3(calculatedRevenue(record, "electricity")),
          peakServiceRevenue: round3(num(periodServiceRevenue(record, "peak"))),
          highServiceRevenue: round3(num(periodServiceRevenue(record, "high"))),
          flatServiceRevenue: round3(num(periodServiceRevenue(record, "flat"))),
          valleyServiceRevenue: round3(num(periodServiceRevenue(record, "valley"))),
        } : {}),
      });
      setStatus("");
    },
    saveEdit = async () => {
      if (!editingWeek) return;
      setStatus("保存中…");
      try {
        if (isHistoricalActualWeek(editingWeek)) {
          const charge = num(draft.peak) + num(draft.high) + num(draft.flat) + num(draft.valley);
          const serviceRevenue = draft.serviceRevenue == null ? null : num(draft.serviceRevenue);
          const profit = draft.profit == null ? null : num(draft.profit);
          const merged = await onRecordSave(station.name, editingWeek, {
            ...draft, charge, serviceRevenue, profit,
            servicePerKwh: serviceRevenue != null && charge ? serviceRevenue / charge : null,
            electricityProfitPerKwh: serviceRevenue != null && profit != null && charge ? (profit - serviceRevenue) / charge : null,
          }, true);
          const latestWeek = [...new Set(merged.flatMap((item) => item.records.map((record) => record.week)))]
            .sort((left, right) => weekOrderValue(left) - weekOrderValue(right)).at(-1) || editingWeek;
          await save(generateWeeklyAnalyses(merged, latestWeek, cfg), merged);
          setEditingWeek(null);
          setDraft({});
          setStatus("历史原表数值已保存，未按现价重算");
          return;
        }
        const serviceRevenue = num(draft.peakServiceRevenue)
          + num(draft.highServiceRevenue)
          + num(draft.flatServiceRevenue)
          + num(draft.valleyServiceRevenue),
          charge = num(draft.peak) + num(draft.high) + num(draft.flat) + num(draft.valley),
          metrics = calculateOperatingMetrics({ ...station.records.find((item) => item.week === editingWeek), ...draft, weeklySegments: undefined, week: editingWeek, charge }, stationCfg, { ...emptyConfig, ...cfg.__monthly__ }),
          merged = await onRecordSave(station.name, editingWeek, {
            ...draft, charge,
            peakServiceRevenue: metrics.periodService.peak,
            highServiceRevenue: metrics.periodService.high,
            flatServiceRevenue: metrics.periodService.flat,
            valleyServiceRevenue: metrics.periodService.valley,
            peakProfit: metrics.periodProfit.peak,
            highProfit: metrics.periodProfit.high,
            flatProfit: metrics.periodProfit.flat,
            valleyProfit: metrics.periodProfit.valley,
            electricityRevenue: metrics.electricityRevenue,
            serviceRevenue: metrics.serviceRevenue ?? serviceRevenue,
            profit: metrics.profit,
            servicePerKwh: metrics.servicePerKwh,
            electricityProfitPerKwh: metrics.electricityProfitPerKwh,
          }, true);
        const latestWeek = [...new Set(merged.flatMap((item) => item.records.map((record) => record.week)))]
          .sort((left, right) => weekOrderValue(left) - weekOrderValue(right)).at(-1) || editingWeek;
        await save(generateWeeklyAnalyses(merged, latestWeek, cfg), merged);
        setEditingWeek(null);
        setDraft({});
        setStatus("已保存，电量、环比和最新周分析已重新计算");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "保存失败");
      }
    };
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollLeft = element.scrollWidth;
    });
    return () => cancelAnimationFrame(frame);
  }, [station.name, station.records.length]);
  const changeFor = (current: number, previous: number, index: number) =>
      index ? metricChange(current, previous) : null,
    cell = (value: number | null, previous: number | null, index: number, format: "qty" | "money" | "decimal" = "qty") => {
      if (value == null) return <span className="history-value-change"><b>—</b><em>—</em></span>;
      const display = format === "money" ? money(value)
        : format === "decimal" ? `¥${value.toFixed(3)}` : qty(value),
        change = previous == null ? null : changeFor(value, previous, index);
      return <span className="history-value-change"><b>{display}</b><em className={change == null ? "" : change >= 0 ? "up" : "down"}>{pct(change)}</em></span>;
    },
    editableValue = (record: R, key: keyof R, service = false) => {
      if (editingWeek !== record.week || service && isHistoricalActualWeek(record.week) || (key === "serviceRevenue" || key === "profit") && !isHistoricalActualWeek(record.week)) return null;
      const draftKey = service ? serviceKeys[key as keyof typeof serviceKeys] : key;
      return <input type="number" step="0.001" value={(draft[draftKey] as number | null | undefined) ?? ""} onChange={(event) => setDraft((value) => ({
        ...value,
        [draftKey]: event.target.value === "" ? null : Number(event.target.value),
      }))} />;
    },
    rows: Array<{ section?: string; label?: string; value?: (record: R) => number | null; format?: "qty" | "money" | "decimal"; editKey?: keyof R; service?: boolean }> = [
      { section: "充电量" },
      { label: "尖", value: (record) => num(record.peak), editKey: "peak" },
      { label: "峰", value: (record) => num(record.high), editKey: "high" },
      { label: "平", value: (record) => num(record.flat), editKey: "flat" },
      { label: "谷", value: (record) => num(record.valley), editKey: "valley" },
      { label: "总充电量", value: (record) => num(record.charge) },
      { section: "服务费收入" },
      { label: "尖", value: (record) => periodServiceRevenue(record, "peak"), format: "money", editKey: "peak", service: true },
      { label: "峰", value: (record) => periodServiceRevenue(record, "high"), format: "money", editKey: "high", service: true },
      { label: "平", value: (record) => periodServiceRevenue(record, "flat"), format: "money", editKey: "flat", service: true },
      { label: "谷", value: (record) => periodServiceRevenue(record, "valley"), format: "money", editKey: "valley", service: true },
      { label: "总服务费收入", value: (record) => record.serviceRevenue, format: "money", editKey: "serviceRevenue" },
      { section: "总计" },
      { label: "每度服务费", value: (record) => num(record.servicePerKwh), format: "decimal" },
      { label: "每度电费利润", value: (record) => num(record.electricityProfitPerKwh), format: "decimal" },
      { label: "毛利", value: (record) => record.profit, format: "money", editKey: "profit" },
    ],
    visibleRows = fullHistory ? rows : rows.filter((_, index) => index >= 1 && index <= 5);
  return (
    <Panel
      title={aggregate ? "全部场站完整历史数据" : "单站完整历史数据"}
      sub="2025年至今；默认只展示尖峰平谷与总充电量，收入利润等完整明细可展开"
      extra="ranking station-history-panel"
      actions={<button className="history-detail-toggle" type="button" onClick={() => setFullHistory((value) => !value)} aria-expanded={fullHistory}>{fullHistory ? "收起经营明细" : "展开收入利润明细与编辑"}</button>}
    >
      {status && <div className="history-edit-status">{status}</div>}
      <div ref={scrollRef} className="table-scroll history-table history-matrix-scroll">
        <table className="history-matrix">
          <thead>
            <tr>
              <th className="metric-col">经营指标</th>
              {station.records.map((record, index) => <th className={index === station.records.length - 1 ? "latest-week" : ""} key={record.week}>{displayWeek(record.week)}{index === station.records.length - 1 && <small className="latest-badge">最新</small>}</th>)}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rowIndex) => row.section ? (
              <tr className="history-section-row" key={row.section}><th className="metric-col">{row.section}</th><td colSpan={station.records.length} /></tr>
            ) : (
              <tr key={`${row.label}-${rowIndex}`}>
                <th className="metric-col">{row.label}</th>
                {station.records.map((record, index) => {
                  const previous = station.records[Math.max(0, index - 1)], value = row.value!(record), previousValue = row.value!(previous),
                    input = !aggregate && row.editKey ? editableValue(record, row.editKey, row.service) : null;
                  return <td className={index === station.records.length - 1 ? "latest-week" : ""} key={record.week}>{input || cell(value, previousValue, index, row.format)}</td>;
                })}
              </tr>
            ))}
            {fullHistory && admin && !aggregate && <tr className="history-actions-row">
              <th className="metric-col">操作</th>
              {station.records.map((record, index) => <td className={index === station.records.length - 1 ? "latest-week" : ""} key={record.week}>{editingWeek === record.week ? <div className="history-row-actions"><button className="ghost" onClick={() => setEditingWeek(null)}>取消</button><button className="save-button" onClick={saveEdit}>保存</button></div> : <button className="history-edit-button" onClick={() => beginEdit(record)}>修改</button>}</td>)}
            </tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
function ExportDialog({
  stations: onStations,
  onClose,
}: {
  stations: S[];
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(onStations.map((s) => s.name)),
    toggle = (name: string) =>
      setSelected((v) =>
        v.includes(name) ? v.filter((x) => x !== name) : [...v, name],
      ),
    download = () => {
      const rows = [
          [
            "场站",
            "周次",
            "充电量",
            "尖",
            "峰",
            "平",
            "谷",
            "服务费收入",
            "总收入",
            "售电收入",
            "毛利",
          ],
          ...onStations
            .filter((s) => selected.includes(s.name))
            .flatMap((s) =>
              s.records.map((r) => [
                s.name,
                r.week,
                r.charge,
                r.peak,
                r.high,
                r.flat,
                r.valley,
                r.serviceRevenue,
                r.electricityRevenue != null && r.serviceRevenue != null ? r.electricityRevenue + r.serviceRevenue : null,
                r.electricityRevenue,
                r.profit,
              ]),
            ),
        ],
        blob = new Blob(["\ufeff" + rows.map((r) => r.join(",")).join("\n")], {
          type: "text/csv;charset=utf-8",
        }),
        a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "充电站运营周报.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    };
  return (
    <div className="modal-backdrop">
      <div className="export-dialog">
        <h3>导出周报</h3>
        <p>选择单站或多站，并选择导出格式。</p>
        <div className="export-stations">
          {onStations.map((s) => (
            <label key={s.name}>
              <input
                type="checkbox"
                checked={selected.includes(s.name)}
                onChange={() => toggle(s.name)}
              />
              {s.name}
            </label>
          ))}
        </div>
        <div className="export-buttons">
          <button onClick={download}>导出 CSV（Excel 可打开）</button>
          <button onClick={() => window.print()}>导出 PDF / 打印</button>
          <button className="ghost" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
function Kpi({
  icon,
  label,
  value,
  change,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  change?: number | null;
  sub?: string;
}) {
  return (
    <article className="kpi">
      <div className="kpi-top">
        <span className="kpi-icon">{icon}</span>
        <span>{label}</span>
      </div>
      <div className="kpi-body">
        <strong>{value}</strong>
      </div>
      <div className="kpi-foot">
        {change != null ? (
          <>
            <span className={change >= 0 ? "up" : "down"}>
              {change >= 0 ? <TrendingUp /> : <TrendingDown />}
              {pct(change)}
            </span>
            <small>较上周{sub?` · ${sub}`:""}</small>
          </>
        ) : (
          <small>{sub}</small>
        )}
      </div>
    </article>
  );
}
function Panel({
  title,
  sub,
  children,
  extra = "",
  actions,
}: {
  title: string;
  sub: string;
  children: React.ReactNode;
  extra?: string;
  actions?: React.ReactNode;
}) {
  return (
    <article className={`panel ${extra}`}>
      <div className="panel-title">
        <div>
          <h2>{title}</h2>
          <p>{sub}</p>
        </div>
        {actions}
      </div>
      {children}
    </article>
  );
}
function FilteredInteractiveChart({
  lines,
  large = false,
  focusedLine = null,
  onFocusLine,
  isolateFocusedLine = false,
  rankedTooltip = false,
  valueFormatter = chartWan,
  showPrimaryLabels = true,
  tooltipRequiresPin = false,
  showWeeklyChange = false,
  primaryLabelFormatter = valueFormatter,
}: {
  lines: { name: string; color: string; data: { week: string; value: number }[] }[];
  showWeeklyChange?: boolean;
  large?: boolean;
  focusedLine?: string | null;
  onFocusLine?: (name: string | null) => void;
  isolateFocusedLine?: boolean;
  rankedTooltip?: boolean;
  valueFormatter?: (value: number) => string;
  showPrimaryLabels?: boolean;
  tooltipRequiresPin?: boolean;
  primaryLabelFormatter?: (value: number) => string;
}) {
  const [mode, setMode] = useState<"week" | "month">("week");
  const [endLabel, setEndLabel] = useState("");
  const aggregate = (data: { week: string; value: number }[]) => {
    if (mode === "week") return data;
    const grouped = new Map<string, number>();
    data.forEach((point) => {
      const parts = weekParts(point.week);
      const label = `${parts.year}年${parts.month}月`;
      grouped.set(label, (grouped.get(label) || 0) + point.value);
    });
    return [...grouped].map(([week, value]) => ({ week, value }));
  };
  const aggregated = lines.map((line) => ({ ...line, data: aggregate(line.data) }));
  const labels = aggregated[0]?.data.map((point) => point.week) || [];
  const selectedEnd = labels.includes(endLabel) ? labels.indexOf(endLabel) : labels.length - 1;
  const count = visibleTrendCount(aggregated[0]?.data.map((point) => point.value) ?? [], mode, selectedEnd);
  const start = Math.max(0, selectedEnd - count + 1);
  const visible = aggregated.map((line) => ({
    ...line,
    data: line.data.slice(start, selectedEnd + 1),
  }));
  return (
    <>
      <div className="trend-toolbar chart-filter-toolbar">
        <div>
          <button className={mode === "week" ? "active" : ""} onClick={() => { setMode("week"); setEndLabel(""); }}>周度</button>
          <button className={mode === "month" ? "active" : ""} onClick={() => { setMode("month"); setEndLabel(""); }}>月度</button>
        </div>
        <label>
          时间
          <select value={labels[selectedEnd] || ""} onChange={(event) => setEndLabel(event.target.value)}>
            {labels.map((label) => <option key={label} value={label}>{mode === "week" ? displayWeek(label) : label}</option>)}
          </select>
        </label>
      </div>
      <InteractiveChart
        lines={visible}
        showWeeklyChange={showWeeklyChange && mode === "week"}
        comparisonData={aggregated[0]?.data}
        large={large}
        focusedLine={focusedLine}
        onFocusLine={onFocusLine}
        isolateFocusedLine={isolateFocusedLine}
        rankedTooltip={rankedTooltip}
        valueFormatter={valueFormatter}
        showPrimaryLabels={showPrimaryLabels}
        tooltipRequiresPin={tooltipRequiresPin}
        primaryLabelFormatter={primaryLabelFormatter}
      />
    </>
  );
}
function InteractiveChart({
  lines,
  large = false,
  focusedLine = null,
  onFocusLine,
  isolateFocusedLine = false,
  rankedTooltip = false,
  valueFormatter = chartWan,
  showPrimaryLabels = false,
  tooltipRequiresPin = false,
  showWeekDateRange = false,
  showWeeklyChange = false,
  comparisonData,
  primaryLabelFormatter = valueFormatter,
}: {
  lines: {
    name: string;
    color: string;
    data: { week: string; value: number }[];
  }[];
  large?: boolean;
  focusedLine?: string | null;
  onFocusLine?: (name: string | null) => void;
  isolateFocusedLine?: boolean;
  rankedTooltip?: boolean;
  valueFormatter?: (value: number) => string;
  showPrimaryLabels?: boolean;
  tooltipRequiresPin?: boolean;
  showWeekDateRange?: boolean;
  showWeeklyChange?: boolean;
  comparisonData?: { week: string; value: number }[];
  primaryLabelFormatter?: (value: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const visibleLines = lines.filter((line) => !hidden.includes(line.name) && (!isolateFocusedLine || !focusedLine || line.name === focusedLine));
  const tooltipLines = rankedTooltip && visibleLines.length > 6
    ? focusedLine
      ? visibleLines.filter((line) => line.name === focusedLine)
      : [...visibleLines].sort((a, b) => (b.data[pinned ?? hover ?? 0]?.value || 0) - (a.data[pinned ?? hover ?? 0]?.value || 0)).slice(0, 6)
    : visibleLines;
  const weeks = lines[0]?.data.map((point) => point.week) ?? [];
  const weeklyCharge = comparisonData || lines[0]?.data || [];
  const weeklyChanges = new Map(weeklyCharge.map((point, index) => {
    const previous = weeklyCharge[index - 1];
    return [point.week, previous && Number.isFinite(previous.value) && previous.value > 0 && Number.isFinite(point.value)
      ? (point.value / previous.value - 1) * 100 : null] as const;
  }));
  const sameYear = new Set(weeks.map((week) => week.match(/^\d{4}年/)?.[0])).size === 1;
  const activePoint = pinned ?? hover;
  const all = visibleLines.flatMap((line) =>
    line.data.map((point) => point.value),
  );
  const primaryValues = visibleLines[0]?.data.map(point => point.value) ?? all;
  const { max, ticks: axisTicks } = chartScale(primaryValues);
  const secondaryValues = visibleLines.slice(1).flatMap(line => line.data.map(point => point.value));
  const { max: secondaryMax, ticks: secondaryTicks } = chartScale(secondaryValues);
  const isUtilization = lines[0]?.name.includes("利用率");
  const isCharge = lines[0]?.name.includes("充电量") || lines[0]?.name === "总量";
  const axisUnit = isUtilization ? "%" : isCharge ? (max >= 10000 ? "万kWh" : "kWh") : (max >= 10000 ? "万元" : "元");
  const axisText = (value:number) => isUtilization ? Number(value.toFixed(2)).toString()
    : max >= 10000 ? Number((value / 10000).toFixed(2)).toString()
    : Number(value.toFixed(2)).toLocaleString("zh-CN");
  const secondaryUnit = isCharge ? (secondaryMax >= 10000 ? "万kWh" : "kWh") : (secondaryMax >= 10000 ? "万元" : "元");
  const secondaryAxisText = (value:number) => secondaryMax >= 10000
    ? Number((value / 10000).toFixed(2)).toString() : Number(value.toFixed(2)).toLocaleString("zh-CN");
  const x = (index: number) => 8 + (index * 84) / Math.max(weeks.length - 1, 1);
  const y = (value: number, lineIndex = 0) =>
    145 - (lineIndex > 0
      ? value / secondaryMax
      : value / max) * 112;
  const chartPct = (change: number) => `${change >= 0 ? "↑" : "↓"} ${Math.round(Math.abs(change * 100))}%`;
  const toggleLine = (line: { name: string }, index: number) => {
    if (onFocusLine && index === 0) {
      onFocusLine(focusedLine === line.name ? null : line.name);
      return;
    }
    if (onFocusLine && focusedLine) onFocusLine(null);
    setHidden((current) => {
      if (current.includes(line.name)) return current.filter((name) => name !== line.name);
      return lines.length - current.length <= 1 ? current : [...current, line.name];
    });
  };
  return (
    <div className={`interactive-chart ${large ? "large" : ""}`}>
      {rankedTooltip && lines.length > 8 ? <details className="chart-legend-details"><summary>选择场站（{lines.length}）{focusedLine ? ` · ${focusedLine}` : ""}</summary><div className="chart-legend">
        {lines.map((line) => (
          <button
            key={line.name}
            className={`${hidden.includes(line.name) ? "hidden" : ""} ${focusedLine === line.name ? "focused" : ""} ${focusedLine && focusedLine !== line.name ? "muted" : ""}`}
            onClick={() => toggleLine(line, lines.indexOf(line))}
          >
            <i style={{ background: line.color }} />
            {line.name}
          </button>
        ))}
      </div></details> : <div className="chart-legend">{lines.map((line, index) => <button key={line.name} aria-pressed={!hidden.includes(line.name) && (!isolateFocusedLine || !focusedLine || line.name === focusedLine)} className={`${focusedLine === line.name ? "focused" : ""} ${hidden.includes(line.name) || (isolateFocusedLine && focusedLine && line.name !== focusedLine) ? "hidden" : ""}`} onClick={() => toggleLine(line, index)}><i style={{ background: line.color }} />{line.name}</button>)}</div>}
      <div className="chart-plot" style={{height:large ? 255 : 184}}>
      <span className="chart-axis-unit left">{axisUnit}</span>
      {secondaryValues.length > 0 && <span className="chart-axis-unit right">{secondaryUnit}</span>}
      <svg
        viewBox="0 0 100 170"
        preserveAspectRatio="none"
        aria-label="趋势图；点击可固定或取消当前周数据"
        onMouseLeave={() => pinned === null && setHover(null)}
        onMouseMove={(event) => {
          if (pinned !== null) return;
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * 100;
          setHover(
            Math.max(
              0,
              Math.min(
                weeks.length - 1,
                Math.round(((px - 8) / 84) * Math.max(weeks.length - 1, 1)),
              ),
            ),
          );
        }}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * 100;
          const index = Math.max(
            0,
            Math.min(
              weeks.length - 1,
              Math.round(((px - 8) / 84) * Math.max(weeks.length - 1, 1)),
            ),
          );
          setPinned((current) => (current === index ? null : index));
          setHover(index);
        }}
      >
        {axisTicks.map((value) => (
          <line key={value} x1="8" x2="92" y1={y(value)} y2={y(value)} className="gridline" />
        ))}
        {visibleLines.flatMap((line, lineIndex) => {
          const segments: string[] = [];
          let current: string[] = [];
          line.data.forEach((point, index) => {
            if (Number.isFinite(point.value)) current.push(`${x(index)},${y(point.value, lineIndex)}`);
            else if (current.length) { segments.push(current.join(" ")); current = []; }
          });
          if (current.length) segments.push(current.join(" "));
          return segments.map((points, segment) => <polyline key={`${line.name}-${segment}`} points={points}
            fill="none" stroke={line.color}
            strokeWidth={focusedLine === line.name ? "3.6" : lineIndex === 0 ? "3" : "2.4"}
            opacity={focusedLine && focusedLine !== line.name ? 0.18 : 1}
            vectorEffect="non-scaling-stroke" />);
        })}
        {activePoint !== null && (
          <line
            x1={x(activePoint)}
            x2={x(activePoint)}
            y1="24"
            y2="146"
            className="hover-line"
          />
        )}
        {weeks.map((_, index) => (
          <rect
            key={index}
            x={x(index) - 6}
            y="20"
            width="12"
            height="130"
            fill="transparent"
            onMouseEnter={() => setHover(index)}
          />
        ))}
      </svg>
      {axisTicks.map((value) => (
        <span key={value} className="chart-y-label left" style={{top:`${y(value) / 170 * 100}%`}}>
          {axisText(value)}
        </span>
      ))}
      {secondaryValues.length > 0 && secondaryTicks.map((value) => (
        <span key={value} className="chart-y-label right" style={{top:`${y(value, 1) / 170 * 100}%`}}>
          {secondaryAxisText(value)}
        </span>
      ))}
      {visibleLines.flatMap((line, lineIndex) => line.data.map((point, index) => Number.isFinite(point.value) && (
        <i key={`${line.name}-${index}`} className={`chart-active-point${activePoint === index ? " active" : ""}`} style={{left:`${x(index)}%`,top:`${y(point.value,lineIndex) / 170 * 100}%`,background:line.color,opacity:focusedLine && focusedLine !== line.name ? 0.18 : 1}} />
      )))}
      </div>
      <div className="xlabels" style={{ gridTemplateColumns: `repeat(${Math.max(weeks.length, 1)}, minmax(0, 1fr))` }}>
        {weeks.map((week) => {
          const change = weeklyChanges.get(week);
          return <span key={week} title={week}>{sameYear ? week.replace(/^\d{4}年/, "") : week}{showWeekDateRange && weekDateRange(week) && <small style={{ display: "block", fontSize: "0.82em" }}>{weekDateRange(week)}</small>}{showWeeklyChange && <small className={`weekly-charge-change ${change == null ? "unavailable" : change > 0.05 ? "up" : change < -0.05 ? "down" : "flat"}`}>{change == null ? "—" : `${change > 0.05 ? "↑" : change < -0.05 ? "↓" : "→"}${Math.abs(change).toFixed(1)}%`}</small>}</span>;
        })}
      </div>
      {activePoint !== null &&
        weeks[activePoint] &&
        (!tooltipRequiresPin || pinned !== null) && (
        <div
          className={`chart-tooltip ${rankedTooltip ? "ranked" : ""}`}
          style={x(activePoint) < 30
            ? { left: 0, transform: "none" }
            : x(activePoint) > 70
              ? { left: "auto", right: 0, transform: "none" }
              : { left: `${x(activePoint)}%` }}
        >
          <b>{weeks[activePoint]}{pinned !== null ? " · 已固定" : ""}</b>
          {tooltipLines.map((line) => {
            const current = line.data[activePoint]?.value;
            const previous = activePoint > 0 ? line.data[activePoint - 1]?.value : undefined;
            const showComparison = activePoint > 0 && activePoint >= Math.max(0, weeks.length - 4);
            const change = typeof current === "number" && Number.isFinite(current) && typeof previous === "number" && Number.isFinite(previous) && previous !== 0
              ? current / previous - 1 : null;
            const rank = rankedTooltip ? visibleLines
              .filter((item) => item.name !== "全场趋势")
              .sort((a, b) => (b.data[activePoint]?.value || 0) - (a.data[activePoint]?.value || 0))
              .findIndex((item) => item.name === line.name) + 1 : 0;
            return <span key={line.name}>
              <i style={{ background: line.color }} />
              {line.name}
              <strong>
                {Number.isFinite(current) ? valueFormatter(current) : "无数据"}
                {showComparison && <>
                  {` · 上周 ${typeof previous === "number" && Number.isFinite(previous) ? valueFormatter(previous) : "无数据"} · `}
                  <em className={change === null || Math.round(change * 100) === 0 ? "flat" : change > 0 ? "up" : "down"}>
                    {change === null ? "—" : chartPct(change)}
                  </em>
                  {rankedTooltip && line.name !== "全场趋势" && rank > 0 ? ` · 第${rank}名` : ""}
                </>}
              </strong>
            </span>;
          })}
          {rankedTooltip && visibleLines.length > tooltipLines.length && <small>显示前 6 站；选择场站可查看单站明细</small>}
        </div>
      )}
    </div>
  );
}
function rowProfitChange(row: {station:S;record:R}) {
  const index=allWeeks().indexOf(row.record.week);
  return comparableProfitTotals([{current:row.record,previous:index>0?recordAt(row.station,index-1):undefined}]).change;
}
function BarList({
  rows,
  danger = false,
  scrollable = false,
  onStationSelect,
}: {
  rows: { station: S; record: R }[];
  danger?: boolean;
  scrollable?: boolean;
  onStationSelect?: (name:string)=>void;
}) {
  const [showAll, setShowAll] = useState(false);
  const rankedRows = rows.filter((x) => x.record.profit != null);
  const pendingRows = rows.filter((x) => x.record.profit == null);
  const max = Math.max(...rankedRows.map((x) => num(x.record.profit)), 1);
  return (
    <>
    <div className={`bar-list${scrollable ? " ranking-scroll" : ""}`}>
      {(scrollable || showAll ? rankedRows : rankedRows.slice(0, 5)).map((x, i) => (
        <div key={x.station.name} className={i < 3 ? "top-three" : ""}>
          <span>{i + 1}</span>
          <div>
            {onStationSelect?<button type="button" className="ranking-station-link" onClick={()=>onStationSelect(x.station.name)} title={`查看${x.station.name}场站分析`}>{x.station.name}</button>:<b>{x.station.name}</b>}
            <i>
              <em
                style={{
                  width: `${Math.max(3, (num(x.record.profit) / max) * 100)}%`,
                  background: danger ? "#ff7474" : "#36d399",
                }}
              />
            </i>
          </div>
          <strong>{money(num(x.record.profit))}</strong>
          <small className={rowProfitChange(x) == null ? "" : rowProfitChange(x)! >= 0 ? "up" : "down"} title="毛利较上周实际毛利">
            {pct(rowProfitChange(x))}
          </small>
        </div>
      ))}
    </div>
    {pendingRows.length > 0 && <details className="ranking-pending"><summary>{pendingRows.length} 站整站毛利待核算（不参与排名）</summary>{pendingRows.map((x) => <p key={x.station.name}>{onStationSelect?<button type="button" className="ranking-station-link" onClick={()=>onStationSelect(x.station.name)}>{x.station.name}</button>:<b>{x.station.name}</b>}：{x.record.partialProfit != null ? `${money(x.record.partialProfit)} 为已核算 ${qty(x.record.partialCharge || 0)} / ${qty(num(x.record.charge))} kWh 的部分毛利；其余快充电量缺分时明细` : "毛利待核算"}</p>)}</details>}
    {!scrollable && rankedRows.length > 5 && <button className="ranking-expand" type="button" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>{showAll ? "收起排名" : `查看全部 ${rankedRows.length} 站`}</button>}
    </>
  );
}
function StationTable({
  rows,
  detailed = false,
}: {
  rows: { station: S; record: R }[];
  detailed?: boolean;
}) {
  const [q, setQ] = useState("");
  const filtered = rows.filter((x) => x.station.name.includes(q));
  return (
    <>
      <div className="table-tools">
        <div className="search">
          <Search />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索场站"
          />
        </div>
        <span>共 {filtered.length} 个场站</span>
      </div>
      <div className="table-scroll">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>排名 / 场站</TableHead>
              <TableHead className="num">充电量(kWh)</TableHead>
              {detailed && (
                <>
                  <TableHead className="num">尖(kWh)</TableHead>
                  <TableHead className="num">峰(kWh)</TableHead>
                  <TableHead className="num">平(kWh)</TableHead>
                  <TableHead className="num">谷(kWh)</TableHead>
                </>
              )}
              <TableHead className="num">服务费收入</TableHead>
              {detailed && (
                <>
                  <TableHead className="num">每度服务费</TableHead>
                  <TableHead className="num">每度电费利润</TableHead>
                </>
              )}
              <TableHead className="num">毛利</TableHead>
              <TableHead className="num">电量环比</TableHead>
              <TableHead className="num">毛利环比</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((x, i) => (
              <TableRow key={x.station.name}>
                <TableCell>
                  <div className="station-cell">
                    <b>{String(i + 1).padStart(2, "0")}</b>
                    <span>{x.station.name}</span>
                  </div>
                </TableCell>
                <TableCell className="num">
                  {x.record.charge == null ? "—" : qty(x.record.charge)}
                </TableCell>
                {detailed && (
                  <>
                    <TableCell className="num">
                      {x.record.peak == null ? "—" : qty(x.record.peak)}
                    </TableCell>
                    <TableCell className="num">
                      {x.record.high == null ? "—" : qty(x.record.high)}
                    </TableCell>
                    <TableCell className="num">
                      {x.record.flat == null ? "—" : qty(x.record.flat)}
                    </TableCell>
                    <TableCell className="num">
                      {x.record.valley == null ? "—" : qty(x.record.valley)}
                    </TableCell>
                  </>
                )}
                <TableCell className="num">
                  {x.record.serviceRevenue == null
                    ? "—"
                    : money(x.record.serviceRevenue)}
                </TableCell>
                {detailed && (
                  <>
                    <TableCell className="num">
                      {x.record.servicePerKwh == null
                        ? "—"
                        : `¥${x.record.servicePerKwh.toFixed(3)}`}
                    </TableCell>
                    <TableCell className="num">
                      {x.record.electricityProfitPerKwh == null
                        ? "—"
                        : `¥${x.record.electricityProfitPerKwh.toFixed(3)}`}
                    </TableCell>
                  </>
                )}
                <TableCell className="num profit">
                  {x.record.profit == null ? "—" : money(x.record.profit)}
                </TableCell>
                <TableCell
                  className={`num ${num(x.record.chargeChange) >= 0 ? "up" : "down"}`}
                >
                  {pct(x.record.chargeChange)}
                </TableCell>
                <TableCell className={`num ${rowProfitChange(x) == null ? "" : rowProfitChange(x)! >= 0 ? "up" : "down"}`}>
                  {pct(rowProfitChange(x))}
                </TableCell>
              </TableRow>
            ))}
            {!filtered.length && (
              <TableRow>
                <TableCell colSpan={detailed ? 12 : 6} className="empty-cell">
                  暂无数据
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
