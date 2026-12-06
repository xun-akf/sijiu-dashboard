import test from "node:test";
import assert from "node:assert/strict";
import { monthlyCostCandidates } from "../lib/industrial-cost.ts";

test("佛山创雄沿用广东场站历史价格，不读取四川共享价格", () => {
  const own = { "2026-11": { "大工业电价": { high: "1.2044", flat: "0.7199", valley: "0.2908" } } };
  const shared = { "2026-11": { "大工业电价": { high: "0.901518" } } };
  const config = { costRegion: "广东", location: "佛山三水" };
  assert.equal(monthlyCostCandidates(own, shared, 2026, 11, "大工业电价", config)[0], undefined);
  assert.equal(monthlyCostCandidates(own, shared, 2026, 11, "大工业电价", config).find(Boolean)?.high, "1.2044");
  const changed = { "2026-11": { ...shared["2026-11"], "广东大工业电价": { high: "1.3" } } };
  assert.equal(monthlyCostCandidates(own, changed, 2026, 11, "大工业电价", config).find(Boolean)?.high, "1.3");
});

test("四川沿用原有大工业电价，广东不回退到四川共享价格", () => {
  const shared = { "2026-11": { "大工业电价": { high: "0.901518" } } };
  assert.equal(monthlyCostCandidates({}, shared, 2026, 11, "大工业电价", { costRegion: "四川" }).find(Boolean)?.high, "0.901518");
  assert.equal(monthlyCostCandidates({}, shared, 2026, 11, "大工业电价", { costRegion: "广东" }).find(Boolean), undefined);
});

test("已录入的四川分省价格优先于场站旧模板", () => {
  const own = { "2026-10": { "大工业电价": { peak: "0.845373\t", flat: "0.723618" } } };
  const shared = { "2026-10": { "四川大工业电价": { peak: "0.845373", flat: "0.495329" } } };
  assert.deepEqual(monthlyCostCandidates(own, shared, 2026, 10, "大工业电价", { costRegion: "四川" }).find(Boolean), shared["2026-10"]["四川大工业电价"]);
});
