import test from 'node:test';
import assert from 'node:assert/strict';
import {comparableMetricTotals,comparableProfitTotals,metricChange} from '../lib/comparable-profit.ts';
const pairs=[
 {current:{charge:2980,profit:1190.689633221},previous:{charge:2921,profit:1492.801885671}},
 {current:{charge:18394,profit:5138.041069487},previous:{charge:19199,profit:4738.149164172999}},
 {current:{charge:38326,profit:10517.725128052},previous:{charge:43401,profit:10692.299919534002}},
];
test('飞凡三站毛利环比与电量环比互不混用',()=>{
 const expected=[-20.2,8.4,-1.6];
 pairs.forEach((pair,index)=>{const change=comparableProfitTotals([pair]).change;assert.equal(Number((change*100).toFixed(1)),expected[index]);assert.notEqual(change,comparableMetricTotals([pair],'charge').change);});
});
test('全场毛利环比按实际金额汇总，单站金额变化会同时更新汇总',()=>{
 const original=comparableProfitTotals(pairs);
 const changed=pairs.map((p,i)=>i===0?{...p,current:{...p.current,profit:p.current.profit+100}}:p);
 const after=comparableProfitTotals(changed);assert.ok(Math.abs(after.current-original.current-100)<1e-8);assert.equal(after.previous,original.previous);assert.notEqual(after.change,original.change);
});
test('收入只在同站两期电费和服务费齐全时参与环比',()=>{
 const r=comparableMetricTotals([{current:{serviceRevenue:20,electricityRevenue:80},previous:{serviceRevenue:10,electricityRevenue:70}},{current:{serviceRevenue:100,electricityRevenue:200},previous:{serviceRevenue:20,electricityRevenue:null}}],'income');
 assert.deepEqual(r,{current:100,previous:80,coverage:1,change:.25});
});
test('缺失与零基期不伪造环比，亏损改善显示正增长',()=>{
 assert.equal(metricChange(10,0),null);assert.equal(metricChange(null,10),null);assert.equal(metricChange(-50,-100),.5);assert.equal(metricChange(-150,-100),-.5);
});
