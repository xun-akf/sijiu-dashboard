import test from 'node:test';
import assert from 'node:assert/strict';
import {checkWeekly,verifyRows} from '../lib/weekly-check.ts';
const r={week:'2026年12月4周',charge:10,flat:10,high:0,peak:0,valley:0,serviceRevenue:2,electricityRevenue:3,profit:4};
const price=v=>JSON.stringify({[r.week]:{flat:v,high:v,peak:v,valley:v}});
const cfg={A:{servicePricesJson:price('.2'),electricityPricesJson:price('.3'),purchaseCostType:'一口价',unifiedPrice:'.1'}};
const run=row=>checkWeekly([{name:'A',records:[row]}],cfg,stations=>stations[0].records[0].servicePerKwh);
test('analysis receives linked amounts and stale profits stop writes',()=>{
 assert.equal(run(r).configs,.2);
 assert.throws(()=>run({...r,profit:1}),/A.*毛利/);
 assert.throws(()=>run({...r,flat:11}),/分时/);
 assert.equal(run({...r,profit:1,manualAmounts:['profit']}).stationData[0].records[0].profit,1);
});
test('readback ignores JSON key order but catches stale data',()=>{
 verifyRows({a:1,b:2},{b:2,a:1});
 assert.throws(()=>verifyRows([r],[{...r,profit:1}]),/profit/);
});
