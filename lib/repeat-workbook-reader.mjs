import { strFromU8, unzipSync } from "fflate";

const decodeXml = (value) => value.replace(/&(?:#(x[\da-f]+|\d+)|amp|lt|gt|quot|apos);/gi, (entity, numeric) => {
  if (numeric) return String.fromCodePoint(numeric[0].toLowerCase() === "x" ? parseInt(numeric.slice(1), 16) : Number(numeric));
  return { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" }[entity.toLowerCase()] || entity;
});
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1])).join("");
const required = ["服务交易号", "充电站名称", "充电开始时间", "服务进程", "充电总电量", "充电模式", "会员手机"];

// Large order exports can contain hundreds of thousands of cells. Read one row at a
// time and keep only the columns used by the member analysis.
/** @param {Uint8Array} bytes @returns {{name: string, rows: Record<string, string>[]}[]} */
export function readRepeatWorkbook(bytes) {
  let zip;
  try { zip = unzipSync(bytes); } catch { throw new Error("无法读取订单 Excel，请上传 .xlsx 文件"); }
  const shared = zip["xl/sharedStrings.xml"]
    ? [...strFromU8(zip["xl/sharedStrings.xml"]).matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((match) => texts(match[1]))
    : [];
  const sheets = [];
  for (const path of Object.keys(zip).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()) {
    const xml = strFromU8(zip[path]);
    /** @type {Record<string, string>[]} */
    const rows = [];
    let columns = null;
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      /** @type {Record<string, string>} */
      const values = {};
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = cell[1].match(/\br="([A-Z]+)\d+"/)?.[1];
        if (!col || columns && !columns.has(col)) continue;
        const raw = cell[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] || "";
        values[col] = /\bt="s"/.test(cell[1]) ? shared[Number(raw)] || "" :
          /\bt="inlineStr"/.test(cell[1]) ? texts(cell[2] || "") : decodeXml(raw);
      }
      if (!columns && required.every((name) => Object.values(values).includes(name))) {
        columns = new Set(Object.entries(values).filter(([, value]) => required.includes(value)).map(([col]) => col));
        rows.push(values);
      } else if (columns) rows.push(values);
    }
    if (columns) sheets.push({ name: path, rows });
  }
  if (!sheets.length) throw new Error("订单表未找到服务交易号、会员手机等必需表头");
  return sheets;
}
