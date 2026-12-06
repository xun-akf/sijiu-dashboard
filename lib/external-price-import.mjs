const periods = { 尖: "peak", 峰: "high", 平: "flat", 谷: "valley" };
const blank = () => ({ peak: "", high: "", flat: "", valley: "" });
const ranges = (text) => [...text.matchAll(/(\d{1,2}):([0-5]\d)\s*-\s*(\d{1,2}):([0-5]\d)/g)]
  .map((m) => [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])]);

function parsePair(electricText, serviceText) {
  if (/\}\s*[,，]\s*\{/.test(electricText) || /\}\s*[,，]\s*\{/.test(serviceText)) return null;
  const electric = blank(), service = blank(), timeByPeriod = {};
  const labeled = [...electricText.matchAll(/([尖峰平谷])\s*[：:]\s*(\d+(?:\.\d+)?)\s*元\s*[/／]\s*度\s*\(([^)]*)\)/g)];
  if (labeled.length) {
    if (new Set(labeled.map((m) => m[1])).size !== labeled.length) return null;
    for (const m of labeled) {
      electric[periods[m[1]]] = m[2];
      timeByPeriod[periods[m[1]]] = ranges(m[3]);
      if (!timeByPeriod[periods[m[1]]].length) return null;
    }
  } else {
    const uniform = electricText.match(/标准电费\s*[：:]\s*(\d+(?:\.\d+)?)\s*元\s*[/／]\s*度\s*\(([^)]*)\)/);
    if (!uniform || ranges(uniform[2]).length !== 1) return null;
    for (const key of Object.values(periods)) { electric[key] = uniform[1]; timeByPeriod[key] = ranges(uniform[2]); }
  }
  const fees = [...serviceText.matchAll(/(?:^|[,，])\s*(\d+(?:\.\d+)?)\s*元\s*[/／]\s*度\s*\(([^)]*)\)/g)]
    .map((m) => ({ value: m[1], ranges: ranges(m[2]) }));
  if (!fees.length) return null;
  for (const key of Object.values(periods)) {
    if (!electric[key]) continue;
    const values = timeByPeriod[key].map(([start, end]) => {
      const matching = fees.filter((fee) => fee.ranges.some(([a, b]) => a <= start && b >= end));
      return matching.length === 1 ? matching[0].value : null;
    });
    if (values.some((v) => v == null) || new Set(values).size !== 1) return null;
    service[key] = values[0];
  }
  const total = blank();
  for (const key of Object.values(periods)) if (electric[key]) total[key] = (Number(electric[key]) + Number(service[key])).toFixed(4);
  return { electricity: electric, service, total };
}

export function parseExternalPriceRows(sheets) {
  const stations = [], warnings = [];
  for (const sheet of sheets) {
    const rows = sheet.rows || [];
    const headerIndex = rows.findIndex((row) => Object.values(row).includes("充电站名称")
      && Object.values(row).includes("峰平谷电费明细") && Object.values(row).includes("峰平谷服务费明细"));
    if (headerIndex < 0) continue;
    const header = Object.fromEntries(Object.entries(rows[headerIndex]).map(([col, title]) => [String(title).trim(), col]));
    for (const row of rows.slice(headerIndex + 1)) {
      const name = String(row[header["充电站名称"]] || "").trim();
      if (!name) continue;
      const pair = parsePair(String(row[header["峰平谷电费明细"]] || ""), String(row[header["峰平谷服务费明细"]] || ""));
      if (pair) stations.push({ name, ...pair });
      else warnings.push(`${name}：多套计费或分时服务费无法唯一对应，已跳过`);
    }
    return { stations, warnings, sheet: sheet.name };
  }
  throw new Error("未找到“充电站名称 / 峰平谷电费明细 / 峰平谷服务费明细”表头");
}
