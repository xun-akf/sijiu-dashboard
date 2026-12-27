import {checkWeekly,type Builder} from "./weekly-check";
import { linkRecordMetrics } from "./record-linkage";
import { recalculateChangedConfigurations, type EnergyRecord, type MetricConfig } from "./operating-metrics";
import type { AccessRole } from "@/lib/access-control";
import type { SupabaseClient } from "@supabase/supabase-js";

type AuthenticatedClient = SupabaseClient;

export type SharedDashboardState = {
  stationData?: unknown;
  configs?: unknown;
  modeData?: unknown;
  operator?: string;
  operatorName?: string;
  reportName?: string;
  meta?: {
    lastModifiedAt: string | null;
    lastPublishedAt: string | null;
    publishStatus: "published" | "draft";
  };
};

const legacyKeys = { stationData: "station_data", configs: "configs" } as const;
const draftKeys = { stationData: "station_data_draft", configs: "configs_draft" } as const;
// PR #5 has its own draft snapshot. The existing draft is read only as its
// initial baseline; no acceptance import can change main's draft or published data.
const acceptanceKeys = { stationData: "station_data_pr5_acceptance", configs: "configs_pr5_acceptance" } as const;
const acceptanceModeKey = "mode_data_pr5_acceptance";
const publishedModeKey = "mode_data_published";
const publishedKeys = { stationData: "station_data_published", configs: "configs_published" } as const;
export const isAcceptanceDashboard = process.env.NEXT_PUBLIC_DASHBOARD_ACCEPTANCE === "true";

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const meaningfulFieldCount = (value: unknown) => isObject(value)
  ? Object.values(value).reduce<number>((total, item) => total + (isObject(item)
    ? Object.values(item).filter((field) => field !== "" && field !== null && field !== undefined).length
    : 0), 0)
  : 0;
const mergeRecoveredConfigs = (fallback: unknown, draft: unknown) => {
  if (!isObject(fallback) || !isObject(draft)) return draft ?? fallback;
  const fallbackCount = meaningfulFieldCount(fallback);
  const draftCount = meaningfulFieldCount(draft);
  const draftMissingMonthly = !isObject(draft.__monthly__);
  if (!draftMissingMonthly || !fallbackCount || draftCount >= fallbackCount * 0.35) return draft;
  return Object.fromEntries([...new Set([...Object.keys(fallback), ...Object.keys(draft)])].map((key) => {
    const base = isObject(fallback[key]) ? fallback[key] : {};
    const next = isObject(draft[key]) ? draft[key] : {};
    return [key, Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(next)])].map((field) => [
      field,
      next[field] !== "" && next[field] !== null && next[field] !== undefined ? next[field] : base[field],
    ]))];
  }));
};

export async function readSharedState(client: AuthenticatedClient, role: AccessRole): Promise<SharedDashboardState> {
  if (role === "partner") {
    const { data, error } = await client.rpc("read_partner_dashboard_state");
    if (error) throw error;
    return (data ?? {}) as SharedDashboardState;
  }
  const preferred = role === "operator" ? (isAcceptanceDashboard ? acceptanceKeys : draftKeys) : publishedKeys;
  const recoveryKeys = role === "operator" ? [...(isAcceptanceDashboard ? Object.values(draftKeys) : []), ...Object.values(publishedKeys)] : [];
  const modeKey = role === "operator" && isAcceptanceDashboard ? acceptanceModeKey : publishedModeKey;
  const { data: rows, error } = await client
    .from("dashboard_state")
    .select("key,value,updated_at")
    .in("key", [...Object.values(preferred), modeKey, ...recoveryKeys, ...Object.values(legacyKeys)]);
  if (error) throw error;
  const result: SharedDashboardState = {};
  const get = (key: string) => (rows ?? []).find((row) => row.key === key)?.value;
  result.stationData = get(preferred.stationData) ?? (role === "operator" ? get(draftKeys.stationData) : undefined) ?? get(legacyKeys.stationData);
  result.configs = get(preferred.configs) ?? (role === "operator" ? get(draftKeys.configs) : undefined) ?? get(legacyKeys.configs);
  result.modeData = get(modeKey);
  if (role === "operator") {
    const publishedConfigs = (rows ?? []).find((row) => row.key === publishedKeys.configs)?.value;
    const legacyConfigs = (rows ?? []).find((row) => row.key === legacyKeys.configs)?.value;
    result.configs = mergeRecoveredConfigs(publishedConfigs ?? legacyConfigs, result.configs);
  }
  if (role === "operator") {
    const draftTimes = (rows ?? []).filter((row) => Object.values(preferred).includes(row.key as never)).map((row) => row.updated_at).filter(Boolean);
    const publishedTimes = (rows ?? []).filter((row) => Object.values(publishedKeys).includes(row.key as never)).map((row) => row.updated_at).filter(Boolean);
    const lastModifiedAt = draftTimes.sort().at(-1) ?? null;
    const lastPublishedAt = publishedTimes.sort().at(-1) ?? null;
    const publishedStationData = (rows ?? []).find((row) => row.key === publishedKeys.stationData)?.value;
    const publishedConfigs = (rows ?? []).find((row) => row.key === publishedKeys.configs)?.value;
    const hasUnpublishedContent = publishedStationData !== undefined && result.stationData !== undefined
      && JSON.stringify(result.stationData) !== JSON.stringify(publishedStationData)
      || publishedConfigs !== undefined && result.configs !== undefined
      && JSON.stringify(result.configs) !== JSON.stringify(publishedConfigs);
    result.meta = {
      lastModifiedAt,
      lastPublishedAt,
      publishStatus: hasUnpublishedContent || lastModifiedAt && (!lastPublishedAt || lastModifiedAt > lastPublishedAt) ? "draft" : "published",
    };
  }
  return result;
}

export async function writeSharedState(client: AuthenticatedClient, patch: SharedDashboardState, signal?: AbortSignal | null, build?: Builder) {
  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([name, value]) => name in draftKeys && value !== undefined),
  ) as SharedDashboardState;
  if (cleanPatch.configs || cleanPatch.stationData) {
    // Saving needs only the previous draft configuration and (when not supplied)
    // its data. Published/legacy snapshots are for recovery, not every write.
    signal?.throwIfAborted();
    const keys = isAcceptanceDashboard ? acceptanceKeys : draftKeys;
    const readKeys = [keys.configs, ...(build || cleanPatch.stationData === undefined ? [keys.stationData] : [])];
    const read = client.from("dashboard_state").select("key,value").in("key", readKeys);
    const {data: draftRows, error: readError} = await (signal ? read.abortSignal(signal) : read);
    if (readError) throw readError;
    const current: SharedDashboardState = {
      configs: draftRows?.find(row => row.key === keys.configs)?.value,
      stationData: cleanPatch.stationData ?? draftRows?.find(row => row.key === keys.stationData)?.value,
    };
    if (!isObject(current.configs) || !isObject(current.configs.__monthly__) || !Array.isArray(current.stationData)) {
      const recovered = await readSharedState(client, "operator");
      current.configs = recovered.configs;
      current.stationData = cleanPatch.stationData ?? recovered.stationData;
    }
    signal?.throwIfAborted();
    cleanPatch.configs ??= current.configs;
    type Station = {name:string;records:Array<EnergyRecord & Record<string,unknown>>};
    cleanPatch.stationData = recalculateChangedConfigurations(
      (cleanPatch.stationData ?? current.stationData) as Station[],
      current.configs as Record<string,MetricConfig>, cleanPatch.configs as Record<string,MetricConfig>);
    if(build) Object.assign(cleanPatch,checkWeekly(cleanPatch.stationData as Station[],cleanPatch.configs as Record<string,MetricConfig>,build,draftRows?.find(row=>row.key===keys.stationData)?.value || []));
  }
  if (Array.isArray(cleanPatch.stationData)) cleanPatch.stationData = linkRecordMetrics(cleanPatch.stationData);
  const rows = Object.entries(cleanPatch).map(([name, value]) => ({
    key: (isAcceptanceDashboard ? acceptanceKeys : draftKeys)[name as keyof typeof draftKeys], value, updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return;
  signal?.throwIfAborted();
  let writeError: unknown;
  try {
    const request = client.from("dashboard_state").upsert(rows, { onConflict: "key" });
    const { error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throw error;
    return cleanPatch;
  } catch (error) { writeError = error; }
  // A lost response is not proof of a failed commit. Check this exact write's
  // timestamp using a fresh signal; never submit the payload a second time.
  const receiptController = new AbortController();
  const receiptTimer = setTimeout(() => receiptController.abort(), 8000);
  try {
    const {data: receipts, error} = await client.from("dashboard_state")
      .select("key,updated_at").in("key", rows.map(row => row.key)).abortSignal(receiptController.signal);
    if (!error && rows.every(row => receipts?.some(receipt => receipt.key === row.key
      && Date.parse(receipt.updated_at) === Date.parse(row.updated_at)))) return cleanPatch;
  } catch { /* An unavailable receipt must not be treated as a successful save. */ }
  finally { clearTimeout(receiptTimer); }
  throw writeError;
}

export async function publishSharedState(client: AuthenticatedClient) {
  if (isAcceptanceDashboard) throw new Error("PR #5 验收环境禁止发布到正式版");
  const { error } = await client.rpc("publish_dashboard_state");
  if (error) throw error;
}
