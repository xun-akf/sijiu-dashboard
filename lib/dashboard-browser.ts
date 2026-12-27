"use client";

import { checkWeekly, verifyRows, type Builder } from "./weekly-check";
let builder: Builder | undefined;
export function registerAnalysisBuilder(fn:Builder){ builder=fn; }
import { createClient } from "@supabase/supabase-js";
import type { AccessRole } from "@/lib/access-control";
import { isAcceptanceDashboard, publishSharedState, readSharedState, writeSharedState } from "@/lib/site-state";
import { validateDashboardData } from "@/lib/import-validation";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase-config";

export const SITE_BASE_PATH = process.env.NEXT_PUBLIC_SITE_BASE_PATH === "/" ? "" : "/sijiu-dashboard";
export const siteUrl = (path = "/") => `${SITE_BASE_PATH}${path.startsWith("/") ? path : `/${path}`}`;

export const dashboardClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "sijiu-dashboard-auth" },
});

const accountEmails: Record<string, string> = {
  "sijiu-admin": "dashboard-operator@users.invalid",
  "sijiu-viewer": "dashboard-viewer@users.invalid",
  "sichuan-feifan": "dashboard-sichuan-feifan@users.invalid",
};

const roleOf = (user: { app_metadata?: Record<string, unknown> } | null | undefined): AccessRole | null => {
  const role = user?.app_metadata?.dashboard_role;
  return role === "operator" || role === "viewer" || role === "partner" ? role : null;
};

export async function signInDashboard(account: string, password: string) {
  const loginAccount = account.trim().toLowerCase();
  // This existing partner password has no surrounding whitespace. Mobile copy/paste
  // can add spaces or invisible separators before or after the supplied value.
  const loginPassword = loginAccount === "sichuan-feifan"
    ? password.replace(/^[\s\u200b-\u200d\u2060]+|[\s\u200b-\u200d\u2060]+$/g, "")
    : password;
  let email = accountEmails[loginAccount];
  if (!email && loginAccount) {
    const { data } = await dashboardClient.rpc("resolve_dashboard_partner_login", { p_login_account: loginAccount });
    if (typeof data === "string") email = data;
  }
  if (!email) throw new Error("账号或密码不正确");
  const { data, error } = await dashboardClient.auth.signInWithPassword({ email, password: loginPassword });
  if (error && (error.status === 0 || /fetch|network|timeout/i.test(error.message))) {
    throw new Error("无法连接认证服务，请检查网络后重试");
  }
  const role = roleOf(data.user);
  if (error || !data.session || !role) {
    await dashboardClient.auth.signOut().catch(() => undefined);
    throw new Error("账号或密码不正确");
  }
  return role;
}

type Identity = { role: AccessRole | null; operator: string | null };
let pendingIdentity: Promise<Identity> | undefined;
async function identity(): Promise<Identity> {
  if (pendingIdentity) return pendingIdentity;
  const request = withReadDeadline((async () => {
    const { data, error } = await dashboardClient.auth.getUser();
    if (error || !data.user) return { role: null, operator: null };
    return { role: roleOf(data.user), operator: typeof data.user.app_metadata.operator_slug === "string" ? data.user.app_metadata.operator_slug : null };
  })());
  pendingIdentity = request;
  try { return await request; }
  finally { if (pendingIdentity === request) pendingIdentity = undefined; }
}

async function withReadDeadline<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("读取超时，请重试")), 20000);
    })]);
  } finally { clearTimeout(timer); }
}

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8" },
});

// The page and its configuration hook can request the same snapshot together.
// Share only in-flight reads; a later refresh must always see the latest data.
const pendingStateReads = new Map<AccessRole, Promise<Awaited<ReturnType<typeof readSharedState>>>>();
function readStateOnce(role: AccessRole) {
  const pending = pendingStateReads.get(role);
  if (pending) return pending;
  const request = withReadDeadline(readSharedState(dashboardClient, role));
  pendingStateReads.set(role, request);
  void request.finally(() => {
    if (pendingStateReads.get(role) === request) pendingStateReads.delete(role);
  }).catch(() => undefined);
  return request;
}

export async function dashboardFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  const method = (init?.method || "GET").toUpperCase();
  const auth = await withReadDeadline(identity());

  if (url.includes("/api/access/logout")) {
    await dashboardClient.auth.signOut();
    return jsonResponse({ ok: true });
  }
  if (url.includes("/api/access")) return jsonResponse(auth);
  if (!auth.role) return jsonResponse({ error: "未授权" }, 401);

  if (url.includes("/api/station-import")) {
    if (auth.role !== "operator" || isAcceptanceDashboard) return jsonResponse({ error: "仅正式版主管理员可新增场站" }, 403);
    if (method !== "POST") return jsonResponse({ error: "不支持的请求" }, 405);
    try {
      const body = JSON.parse(String(init?.body || "{}")) as { stations?: unknown[] };
      const { data, error } = await dashboardClient.rpc("import_dashboard_stations", { p_stations: body.stations });
      return error ? jsonResponse({ error: error.message }, 400) : jsonResponse(data);
    } catch { return jsonResponse({ error: "新站数据格式无效" }, 400); }
  }

  if (url.includes("/api/operators")) {
    if (auth.role !== "operator") return jsonResponse({ error: "仅主管理员可管理账号权限" }, 403);
    if (method === "GET") {
      const { data, error } = await dashboardClient.rpc("list_dashboard_operators");
      return error ? jsonResponse({ error: "账号权限读取失败" }, 500) : jsonResponse({ operators: data ?? [] });
    }
    const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    const { error } = await dashboardClient.rpc("save_dashboard_operator", {
      p_slug: body.slug, p_operator_name: body.operatorName, p_report_name: body.reportName,
      p_login_account: body.loginAccount, p_password: body.password || null,
      p_enabled: body.enabled !== false, p_station_names: body.stations,
    });
    return error ? jsonResponse({ error: error.message.includes("password too short") ? "新增账号必须设置至少12位密码" : "账号权限保存失败" }, 400) : jsonResponse({ ok: true });
  }

  if (!url.includes("/api/dashboard-state")) return fetch(input, init);
  if (method === "GET") {
    try { return jsonResponse(await withReadDeadline(readStateOnce(auth.role))); }
    catch { return jsonResponse({ error: "共享数据暂时不可用" }, 503); }
  }
  if (auth.role !== "operator") return jsonResponse({ error: "仅主管理员可保存或发布" }, 403);
  if (method === "PUT") {
    try {
      const body = JSON.parse(String(init?.body || "{}"));
      init?.signal?.throwIfAborted();
      const expected=await writeSharedState(dashboardClient, body, init?.signal,builder);
      pendingStateReads.clear();
      if(expected?.stationData){
        const keys=isAcceptanceDashboard?["station_data_pr5_acceptance","configs_pr5_acceptance"]:["station_data_draft","configs_draft"];
        const {data,error}=await dashboardClient.from("dashboard_state").select("key,value").in("key",keys).abortSignal(AbortSignal.timeout(20000));
        if(error)throw Error("写入后无法回读，请刷新确认");
        const actual={stationData:data.find(row=>row.key===keys[0])?.value,configs:data.find(row=>row.key===keys[1])?.value};
        verifyRows(JSON.parse(JSON.stringify(expected.stationData)),actual.stationData);
        verifyRows(JSON.parse(JSON.stringify(expected.configs)),actual.configs,"分析及配置");
        window.dispatchEvent(new CustomEvent("dashboard-verified",{detail:actual}));
      }
      window.dispatchEvent(new Event("dashboard-refresh-requested"));
      return jsonResponse({ ok: true });
    } catch (error) {
      return jsonResponse({ error: init?.signal?.aborted
        ? "保存响应超时，核对后仍未确认写入；请刷新检查数据后再操作，避免重复提交"
        : `保存失败：${error instanceof Error ? error.message : String(error)}` }, 500);
    }
  }
  if (method === "POST") {
    if (isAcceptanceDashboard) return jsonResponse({ error: "PR #5 验收环境禁止发布到正式版" }, 403);
    try {
      const [draft, published] = await Promise.all([
        readSharedState(dashboardClient, "operator"),
        readSharedState(dashboardClient, "viewer"),
      ]);
      const report = validateDashboardData(draft.stationData, published.stationData, { configs: draft.configs, allowPublishedHistory: true });
      if (report.status === "error") return jsonResponse({ error: "草稿存在严重数据错误，已禁止发布", report }, 422);
      if(builder && Array.isArray(draft.stationData)){
        const checked=checkWeekly(draft.stationData,draft.configs as Parameters<typeof checkWeekly>[1],builder);
        verifyRows(JSON.parse(JSON.stringify(checked.stationData)),draft.stationData);
        const generated=checked.configs as Record<string,{analysis?:string}>;
        const saved=draft.configs as typeof generated;
        if(Object.keys(generated).some(k=>generated[k].analysis!==saved[k]?.analysis)){
          await writeSharedState(dashboardClient,{configs:checked.configs,stationData:checked.stationData},undefined,builder);
          draft.configs=checked.configs;
          pendingStateReads.clear();
          window.dispatchEvent(new Event("dashboard-refresh-requested"));
        }
      }
      await publishSharedState(dashboardClient);
      pendingStateReads.clear();
      const actual=await readSharedState(dashboardClient,"viewer");
      verifyRows(draft.stationData,actual.stationData);
      verifyRows(draft.configs,actual.configs,"分析及配置");
      return jsonResponse({ ok: true, report });
    } catch (error) {
      return jsonResponse({ error: `发布失败：${error instanceof Error ? error.message : String(error)}` }, 500);
    }
  }
  return jsonResponse({ error: "不支持的请求" }, 405);
}
