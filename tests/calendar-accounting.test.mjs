import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateCalendarDay} from '../lib/calendar-metrics.ts';
import {calculateHistoricalModeDay,recalculateChangedConfigurations} from '../lib/operating-metrics.ts';
import {comparableProfitTotals} from '../lib/comparable-profit.ts';
const rate=x=>({peak:String(x),high:String(x),flat:String(x),valley:String(x)});
const config={purchaseCostType:'一口价',unifiedPrice:'.4',servicePricesJson:JSON.stringify({'2026年11月1周':rate(.2)}),electricityPricesJson:JSON.stringify({'2026年11月1周':rate(.8)}),externalPricesJson:JSON.stringify({'2026年11月1周':rate(9)})};
test('日历收入不读市场展示价格，和分类经营核算一致',()=>{
 const row={station_name:'站',period_start:'2026-11-01',granularity:'day',peak_kwh:0,high_kwh:0,flat_kwh:10,valley_kwh:0,total_kwh:10};
 const a=calculateCalendarDay(row,config,{}),b=calculateHistoricalModeDay({date:row.period_start,charge:10,peak:0,high:0,flat:10,valley:0},config,{});
 assert.deepEqual(a,b);assert.equal(a.electricityRevenue,8);assert.equal(a.serviceRevenue,2);assert.ok(Math.abs(a.profit-6)<1e-8);
});
test('改成本保留实收收入，重算毛利和下周服务费比较基数',()=>{
 const station={name:'站',records:[{week:'2026年11月1周',charge:10,peak:0,high:0,flat:10,valley:0,serviceRevenue:3,electricityRevenue:8,profit:7},{week:'2026年11月2周',charge:20,peak:0,high:0,flat:20,valley:0,serviceRevenue:4,electricityRevenue:16,profit:12}]};
 const [r]=recalculateChangedConfigurations([station],{'站':config},{'站':{...config,unifiedPrice:'.5'}});
 assert.equal(r.records[0].serviceRevenue,3);assert.equal(r.records[0].electricityRevenue,8);assert.equal(r.records[0].profit,6);assert.equal(r.records[1].profit,10);assert.equal(r.records[1].serviceChange,4/3-1);
});
test('毛利环比使用实际金额，与电量涨跌独立',()=>{
 const r=comparableProfitTotals([{current:{charge:2980,profit:1191},previous:{charge:2921,profit:1493}}]);assert.ok(Math.abs(r.change-(1191/1493-1))<1e-10);
});
