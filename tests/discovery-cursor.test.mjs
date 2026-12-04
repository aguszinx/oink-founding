import test from 'node:test';
import assert from 'node:assert/strict';
import {seekPage,scanCursor} from '../supabase/functions/_shared/discovery-cursor.mjs';
const ref='oink:'+'a'.repeat(32),hash=n=>n.toString(16).padStart(64,'0');
function data(count){return Array.from({length:count},(_,i)=>({tx_hash:hash(i+1),json_metadata:{msg:i===204?[ref]:[]}}));}
const attempt={reference:ref,created_at:new Date(1000000).toISOString()};
test('busca fecha y continúa entre ejecuciones sin omitir páginas',async()=>{
 const rows=data(305),page=async n=>rows.slice((n-1)*100,n*100),info=async h=>({block_time:Number.parseInt(h,16)*10}),seen=[];let cursor={next_page:1};
 assert.equal(await seekPage(2050000,page,info),3);
 const opts={attempts:[attempt],page,transactionInfo:info,inspect:async(_a,h)=>seen.push(h),save:async c=>{cursor=c},limit:1};
 let r;do{r=await scanCursor({...opts,cursor})}while(cursor.seek_state);assert.equal(r.complete,false);assert.equal(cursor.next_page,2);
 r=await scanCursor({...opts,cursor});assert.equal(r.complete,false);assert.equal(cursor.next_page,3);
 r=await scanCursor({...opts,cursor});assert.equal(r.complete,false);assert.deepEqual(seen,[hash(205)]);
 r=await scanCursor({...opts,cursor});assert.equal(r.complete,true);assert.equal(cursor.next_page,1);assert.equal(cursor.seek_state.mode,'expand');
 rows.push(...data(310).slice(305));r=await scanCursor({...opts,cursor});assert.equal(r.complete,false);
});
test('si cambia el ancla vuelve a buscar y si falla una página no avanza',async()=>{
 const rows=data(220),page=async n=>rows.slice((n-1)*100,n*100),info=async h=>({block_time:Number.parseInt(h,16)*10});let cursor={next_page:3,anchor_hash:'f'.repeat(64),cutoff:new Date(940000).toISOString(),cycle_start_page:1};
 do{await scanCursor({attempts:[attempt],page,transactionInfo:info,inspect:async()=>{},cursor,save:async c=>{cursor=c},limit:1})}while(cursor.seek_state);assert.equal(cursor.next_page,2);
 const old=cursor;await assert.rejects(scanCursor({attempts:[attempt],page:async()=>{throw Error('offline')},transactionInfo:info,inspect:async()=>{},cursor,save:async c=>{cursor=c}}),/offline/);assert.equal(cursor,old);
});
test('vuelve a inspeccionar páginas antiguas aunque la última referencia no cambie',async()=>{
 const rows=data(250),page=async n=>rows.slice((n-1)*100,n*100),info=async h=>({block_time:Number.parseInt(h,16)*10}),seen=[];
 let cursor={next_page:1,anchor_hash:null,cutoff:new Date(940000).toISOString(),cycle_start_page:1};
 const opts={attempts:[attempt],page,transactionInfo:info,inspect:async(_a,h)=>seen.push(h),save:async c=>{cursor=c},limit:10};
 await scanCursor({...opts,cursor});assert.equal(cursor.next_page,1);
 rows[50]={tx_hash:hash(999),json_metadata:{msg:[ref]}}; // misma cantidad, ancla de página 2 intacta
 await scanCursor({...opts,cursor});assert.ok(seen.includes(hash(999)));
});
test('recalcula la frontera cuando una reorganización desplaza un aporte a una página anterior',async()=>{
 const rows=data(450),seen=[],page=async n=>rows.slice((n-1)*100,n*100),info=async h=>({block_time:Number.parseInt(h,16)*10});
 rows[244]={tx_hash:hash(245),json_metadata:{msg:[ref]}};
 const newer={reference:ref,created_at:new Date(2500000).toISOString()};
 let cursor={next_page:3,cycle_start_page:3,anchor_hash:null,seek_state:null,cutoff:new Date(2440000).toISOString()};
 const opts={attempts:[newer],page,transactionInfo:info,inspect:async(_a,h)=>seen.push(h),save:async c=>{cursor=c},limit:20};
 assert.equal((await scanCursor({...opts,cursor})).complete,true);seen.length=0;
 rows.splice(0,100);
 assert.equal((await scanCursor({...opts,cursor})).complete,true);
 assert.ok(seen.includes(hash(245)));
});

test('verifica páginas anteriores y reinicia si cambian sin alterar el ancla',async()=>{
 const rows=data(205),seen=[],page=async n=>rows.slice((n-1)*100,n*100),info=async h=>({block_time:Number.parseInt(h,16)*10});
 let cursor={next_page:1},result;const opts={verifyStable:true,attempts:[attempt],page,transactionInfo:info,inspect:async(_a,h)=>seen.push(h),save:async c=>{cursor=c},limit:1};
 do{result=await scanCursor({...opts,cursor});assert.equal(result.complete,false)}while(cursor.scan_state?.phase!=='verify');
 rows[50]={tx_hash:hash(999),json_metadata:{msg:[ref]}};
 do{result=await scanCursor({...opts,cursor})}while(cursor.scan_state?.phase==='verify');
 assert.equal(result.complete,false);assert.ok(seen.includes(hash(999)));
 let iterations=0;do{result=await scanCursor({...opts,cursor});assert.ok(++iterations<30)}while(!result.complete);
});
