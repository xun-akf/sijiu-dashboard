import test from "node:test";
import assert from "node:assert/strict";
import { parseExternalPriceRows } from "../lib/external-price-import.mjs";

const header = { A: "充电站名称", B: "峰平谷电费明细", C: "峰平谷服务费明细" };
test("五列表格无需站点ID，分时服务费按时间匹配", () => {
  const rows = [header, { A: "飞凡都江堰充电站",
    B: "{计费名称：都江堰，峰：0.8734元/度 (10:00-12:00、16:00-22:00)、平：0.6714元/度 (8:00-10:00、12:00-16:00、22:00-24:00)、谷：0.4316元/度 (0:00-8:00)}",
    C: "{计费名称：都江堰, 0.2342元/度 (0:00-8:00),0.2545元/度 (8:00-10:00,12:00-16:00,22:00-24:00),0.2625元/度 (10:00-12:00,16:00-22:00)}" }];
  const result = parseExternalPriceRows([{ name: "Sheet1", rows }]);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.stations[0].total, { peak: "", high: "1.1359", flat: "0.9259", valley: "0.6658" });
});

test("同站快慢两套价格不误选第一套", () => {
  const result = parseExternalPriceRows([{ name: "Sheet1", rows: [header, { A: "混合站", B: "{计费名称：快充，峰：1元/度 (10:00-12:00)},{计费名称：慢充，峰：2元/度 (10:00-12:00)}", C: "{计费名称：快充, 0.1元/度 (10:00-12:00)},{计费名称：慢充, 0.1元/度 (10:00-12:00)}" }] }]);
  assert.equal(result.stations.length, 0);
  assert.equal(result.warnings.length, 1);
});
