import test from 'node:test';
import assert from 'node:assert/strict';
import {createSnapshotCache} from '../lib/snapshot-cache.ts';
test('card and analysis share one request and switching stations reuses snapshot',async()=>{
 let calls=0; let resolve;
 const cache=createSnapshotCache(()=>{calls++;return new Promise(r=>resolve=r)});
 const a=cache.load(),b=cache.load();assert.equal(a,b);assert.equal(calls,1);
 resolve({station:'A',repeat:.32});await a;
 assert.equal(cache.peek().repeat,.32);await cache.load();assert.equal(calls,1);
});
test('refresh replaces snapshot and failed reads can retry',async()=>{
 let calls=0;const cache=createSnapshotCache(async()=>{calls++;if(calls===2)throw Error('offline');return calls});
 await cache.load();cache.invalidate();await assert.rejects(cache.load());assert.equal(cache.peek(),1);
 assert.equal(await cache.load(),3);
});
test('old in-flight read cannot overwrite a newer refreshed snapshot',async()=>{
 const resolvers=[];const cache=createSnapshotCache(()=>new Promise(r=>resolvers.push(r)));
 const old=cache.load();cache.invalidate();const fresh=cache.load();
 resolvers[1](2);await fresh;resolvers[0](1);await old;assert.equal(cache.peek(),2);
});
