import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateOperatingMetrics,calculateHistoricalModeDay} from '../lib/operating-metrics.ts';
const rate=n=>({peak:String(n),high:String(n),flat:String(n),valley:String(n)});
const config={electricityPricesJson:JSON.stringify({'2026年11月1周':rate(.8),'2026年12月1周':rate(1)}),servicePricesJson:JSON.stringify({'2026年11月1周':rate(.2),'2026年12月1周':rate(.3)}),purchaseCostType:'一口价',monthlyCostsJson:JSON.stringify({'2026-11':{'一口价':rate(.4)},'2026-12':{'一口价':rate(.6)}})};
const day=date=>({date,week:'2026年12月1周',charge:10,peak:0,high:0,flat:10,valley:0});
test('November dates retain November revenue within the December reporting week',()=>{
 assert.deepEqual(calculateHistoricalModeDay(day('2026-11-29'),config,{}),{electricityRevenue:8,serviceRevenue:2,profit:6});
 const december=calculateHistoricalModeDay(day('2026-12-01'),config,{}); assert.equal(december.electricityRevenue,10);assert.equal(december.serviceRevenue,3);assert.ok(Math.abs(december.profit-7)<1e-10);
});
test('weekly total sums actual daily quantities at daily revenue and cost rates',()=>{
 const r=calculateOperatingMetrics({week:'2026年12月1周',charge:70,weeklySegments:['2026-11-29','2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05'].map(day)},config,{});
 assert.equal(r.electricityRevenue,66);assert.equal(r.serviceRevenue,19);assert.equal(r.profit,47);
});
