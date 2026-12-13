import test from 'node:test';import assert from 'node:assert/strict';
import {writeSharedState} from '../lib/site-state.ts';
function clientMock({abortWrite=false,confirm=true}={}){
 const reads=[],writes=[];let stamp;
 const table={};
 table.select=fields=>({in:(column,keys)=>{
  reads.push({fields,keys});
  const response=fields==='key,updated_at'
   ?{data:confirm?[{key:'configs_draft',updated_at:stamp},{key:'station_data_draft',updated_at:stamp}]:[],error:null}
   :{data:[{key:'configs_draft',value:{__monthly__:{}}},{key:'station_data_draft',value:[]}],error:null};
  return {then(resolve){return Promise.resolve(response).then(resolve);},abortSignal(){return this;}};
 }});
 table.upsert=rows=>{
  writes.push(rows);stamp=rows[0].updated_at;
  return {abortSignal(){return this;},then(resolve){return Promise.resolve({error:abortWrite?new DOMException('aborted','AbortError'):null}).then(resolve);}};
 };
 const client={from:()=>table};
 return {client,reads,writes};
}
test('save with supplied station data reads only draft configs, not full published history',async()=>{
 const m=clientMock();await writeSharedState(m.client,{configs:{__monthly__:{}},stationData:[]});
 assert.deepEqual(m.reads[0].keys,['configs_draft']);assert.equal(m.writes.length,1);
});
test('aborted response confirmed by matching server write timestamps counts as success',async()=>{
 const m=clientMock({abortWrite:true});await writeSharedState(m.client,{configs:{__monthly__:{}},stationData:[]});assert.equal(m.writes.length,1);assert.equal(m.reads.at(-1).fields,'key,updated_at');
});
test('unconfirmed save failure remains an error and is never retried',async()=>{
 const m=clientMock({abortWrite:true,confirm:false});await assert.rejects(writeSharedState(m.client,{configs:{__monthly__:{}},stationData:[]}));assert.equal(m.writes.length,1);
});
test('canceled saves cannot write after their prerequisite read',async()=>{
 const m=clientMock(),c=new AbortController();c.abort();
 await assert.rejects(writeSharedState(m.client,{configs:{__monthly__:{}},stationData:[]},c.signal));assert.equal(m.writes.length,0);
});
test('config-only saves read only the current draft and still calculate station data',async()=>{
 const m=clientMock();await writeSharedState(m.client,{configs:{__monthly__:{}}});assert.deepEqual(m.reads[0].keys,['configs_draft','station_data_draft']);assert.equal(m.writes[0].length,2);
});
