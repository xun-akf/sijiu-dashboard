import test from 'node:test';
import assert from 'node:assert/strict';
import {editWeeklyRecord} from '../lib/record-linkage.ts';
import {calculateOperatingMetrics} from '../lib/operating-metrics.ts';
const cfg={servicePricesJson:JSON.stringify({'2026年12月1周':{peak:'.1',high:'.2',flat:'.2',valley:'.2'}}),electricityPricesJson:JSON.stringify({'2026年12月1周':{peak:'.36',high:'1.02',flat:'.69',valley:'.36'}}),purchaseCostType:'一口价',unifiedPrice:'.3'};
const row={week:'2026年12月4周',peak:10,high:20,flat:30,valley:40,charge:100,serviceRevenue:9.5,profit:20,weeklySegments:[{week:'2026年12月4周',date:'2026-12-20',peak:5,high:10,flat:15,valley:20,charge:50}]};
test('incomplete same-month detail cannot override full weekly energy',()=>{const m=calculateOperatingMetrics(row,cfg,{});assert.equal(m.serviceRevenue,19);});
test('saving unchanged energy repairs stale amounts and removes conflicting detail',()=>{const n=editWeeklyRecord(row,{...row},cfg,{});assert.equal(n.serviceRevenue,19);assert.equal(n.weeklySegments,undefined);});
test('complete daily detail retains daily accounting',()=>{const r={...row,peak:5,high:10,flat:15,valley:20,charge:50};assert.equal(calculateOperatingMetrics(r,cfg,{}).serviceRevenue,9.5);});
test('incomplete cross-month detail is rejected instead of estimating',()=>{const r={...row,weeklySegments:[...row.weeklySegments,{...row.weeklySegments[0],date:'2026-11-30',charge:0,peak:0,high:0,flat:0,valley:0}]};assert.throws(()=>calculateOperatingMetrics(r,cfg,{}),/跨月/);});

import {recalculateChangedConfigurations} from '../lib/operating-metrics.ts';
test('unrelated rate update skips an unresolved historical split',()=>{
 const r={...row,weeklySegments:[...row.weeklySegments,{...row.weeklySegments[0],date:'2026-11-30'}],charge:200};
 const stations=[{name:'A',records:[r]}];
 const future={...cfg,servicePricesJson:JSON.stringify({...JSON.parse(cfg.servicePricesJson),'2027年1月1周':{flat:'.5'}})};
 assert.equal(recalculateChangedConfigurations(stations,{A:cfg},{A:future})[0].records[0],r);
 assert.throws(()=>recalculateChangedConfigurations(stations,{A:cfg},{A:{...cfg,unifiedPrice:'.6'}}),/跨月/);
});
