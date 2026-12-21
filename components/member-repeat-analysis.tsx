import { useEffect, useState } from "react";
import { cachedMemberRepeatData, loadMemberRepeatData } from "@/lib/member-repeat-data";

type Mode = "all" | "fast" | "slow";
type Metrics = {
  repeat: number | null;
  returning: number | null;
  energy: number | null;
  coverage: number | null;
  orders: number;
  members: number;
};

type RepeatData = { stations: string[]; scopes: Record<string, { stations: string[]; modes: Record<Mode, Record<string, Metrics>> }> };
const definitions = [
  ["repeat", "会员复购率", "周内至少充电两次的可识别会员数 ÷ 本周可识别充电会员数"],
  ["returning", "跨周留存率", "上周充电且本周再次充电的可识别会员数 ÷ 上周可识别充电会员数"],
  ["energy", "复购会员电量贡献率", "周内复购会员的充电电量 ÷ 同范围全部有效订单电量"],
] as const;

const percent = (value: number | null | undefined) => value == null ? "暂无数据" : `${(value * 100).toFixed(2)}%`;

export function MemberRepeatAnalysis({ week, previousWeek, operator, station, allowedNames }: {
  week: string;
  previousWeek?: string;
  operator: string;
  station: string;
  allowedNames: string[];
}) {
  const [mode, setMode] = useState<Mode>("all");
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [data, setData] = useState<RepeatData | null>(() => cachedMemberRepeatData() ?? null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(() => cachedMemberRepeatData() === undefined);
  useEffect(() => { setMode("all"); setModeMenuOpen(false); }, [station, operator, week]);
  useEffect(() => {
    let active = true;
    const refresh = () => { void loadMemberRepeatData().then(value => {
      if (active) { setData(value); setLoadError(false); setLoading(false); }
    }).catch(() => { if (active) { setLoadError(true); setLoading(false); } }); };
    refresh();
    window.addEventListener("dashboard-state-changed", refresh);
    window.addEventListener("dashboard-refresh-requested", refresh);
    window.addEventListener("dashboard-remote-configs", refresh);
    return () => { active = false; window.removeEventListener("dashboard-state-changed", refresh); window.removeEventListener("dashboard-refresh-requested", refresh); window.removeEventListener("dashboard-remote-configs", refresh); };
  }, []);
  const scope = data?.scopes[station === "全部场站" ? operator : station];
  const relevant = new Set(allowedNames.filter((name) => data?.stations.includes(name)));
  const permitted = scope && (station === "全部场站"
    ? scope.stations.length === relevant.size && scope.stations.every((name) => relevant.has(name))
    : relevant.has(station));
  const current = permitted ? scope.modes[mode][week] : undefined;
  const previous = permitted && previousWeek ? scope.modes[mode][previousWeek] : undefined;
  const hasData = current?.repeat != null || current?.returning != null || current?.energy != null;

  return <details className="member-repeat-card kpi">
    <summary><span>会员复购{mode === "all" ? "" : mode === "fast" ? "（快充）" : "（慢充）"} <strong className={current?.repeat == null ? "member-repeat-unavailable" : undefined}>{current?.repeat == null ? (loading ? "加载中…" : loadError ? "读取失败" : "暂无数据") : percent(current.repeat)}</strong></span><small>{hasData ? "展开查看留存与电量贡献 ▾" : "查看数据状态 ▾"}</small></summary>
    <div className="member-repeat-detail">
    <div className="member-repeat-mode-picker" onKeyDown={(event) => { if (event.key === "Escape") setModeMenuOpen(false); }}>
      <span>充电模式</span><button type="button" aria-label="选择充电模式" aria-expanded={modeMenuOpen} aria-haspopup="listbox" onClick={() => setModeMenuOpen(!modeMenuOpen)}>
        {mode === "all" ? "全部" : mode === "fast" ? "快充" : "慢充"}<span aria-hidden="true">⌄</span>
      </button>
      {modeMenuOpen && <div className="member-repeat-mode-menu" role="listbox" aria-label="充电模式">
        {([ ["all", "全部"], ["fast", "快充"], ["slow", "慢充"] ] as const).map(([value, label]) =>
          <button key={value} type="button" role="option" aria-selected={mode === value} onClick={() => { setMode(value); setModeMenuOpen(false); }}>{label}</button>)}
      </div>}
    </div>
    {hasData ? <>
    <table style={{ width: "100%", textAlign: "left", marginBlock: "0.75rem" }}>
      <thead><tr><th>指标</th><th>本周</th><th>上周</th><th>环比</th></tr></thead>
      <tbody>{definitions.map(([key, label, formula]) => {
        const now = current?.[key], before = previous?.[key];
        const delta = now == null || before == null ? null : (now - before) * 100;
        return <tr key={key}><th scope="row" title={formula}>{label}</th><td>{percent(now)}</td><td>{percent(before)}</td>
          <td>{delta == null ? "暂无数据" : `${delta > 0 ? "+" : ""}${delta.toFixed(2)} 个百分点`}</td></tr>;
      })}</tbody>
    </table>
    </> : <p className="member-repeat-empty">{loadError ? "会员数据读取失败，请点击页面刷新重试" : current?.orders === 0 ? "该周所选模式无有效订单，无法计算复购率" : current?.members === 0 ? "该周订单无可识别会员，无法计算复购率" : "该周所选范围暂无会员明细"}</p>}
    </div>
  </details>;
}
