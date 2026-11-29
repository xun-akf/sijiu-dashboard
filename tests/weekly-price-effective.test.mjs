import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateOperatingMetrics, recalculateStationPricesFromWeek, resolveWeeklyPrice } from '../lib/operating-metrics.ts';

const price = (n) => ({ peak: String(n), high: String(n), flat: String(n), valley: String(n) });

test('a weekly price persists until the next import and cannot change earlier weeks', () => {
  const history = JSON.stringify({ '2026年11月1周': price(0.2), '2026年11月3周': price(0.3) });
  assert.equal(resolveWeeklyPrice(history, '2026年10月4周').flat, '');
  assert.equal(resolveWeeklyPrice(history, '2026年11月2周').flat, '0.2');
  assert.equal(resolveWeeklyPrice(history, '2026年11月3周').flat, '0.3');
  assert.equal(resolveWeeklyPrice(history, '2026年11月4周').flat, '0.3');
});

test('import reprices the selected and following weeks while retaining earlier records', () => {
  const record = (week) => ({ week, charge: 10, peak: 0, high: 0, flat: 10, valley: 0, profit: 9 });
  const stations = [{ name: 'A', records: [record('2026年11月1周'), record('2026年11月2周'), record('2026年11月3周')] }, { name: 'B', records: [record('2026年11月3周')] }];
  const configs = { A: { servicePricesJson: JSON.stringify({ '2026年11月1周': price(0.2), '2026年11月2周': price(0.3) }), electricityPricesJson: JSON.stringify({ '2026年11月1周': price(0.8), '2026年11月2周': price(0.7) }) }, __monthly__: { monthlyCostsJson: JSON.stringify({ '2026-11': { '大工业电价': price(0.5) } }) } };
  const result = recalculateStationPricesFromWeek(stations, configs, new Set(['A']), '2026年11月2周');
  assert.equal(result[0].records[0], stations[0].records[0]);
  assert.equal(result[0].records[1].serviceRevenue, 3);
  assert.equal(result[0].records[2].serviceRevenue, 3);
  assert.equal(result[0].records[2].profit, calculateOperatingMetrics(result[0].records[2], configs.A, configs.__monthly__).profit);
  assert.equal(result[1], stations[1]);
});
