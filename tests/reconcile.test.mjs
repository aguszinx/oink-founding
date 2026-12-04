import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileTransaction,nextVerification,discoverPage,scanReferences,processDue} from '../supabase/functions/_shared/reconcile.mjs';
const hash='a'.repeat(64),old='b'.repeat(64),reference='oink:'+'c'.repeat(32),now=Date.parse('2026-01-01T12:00:00Z');
const row={revision:0,tx_hash:hash,address:'addr_test',reference,status:'confirmed',block_hash:old,block_height:4,confirmed_at:new Date(now-120000).toISOString(),search_until:new Date(now+10000).toISOString()};
test('errores del proveedor conservan estado y reorganización demostrada lo revierte',async()=>{
 const calls=[];const store={confirm:async()=>calls.push('confirm'),reorganize:async()=>calls.push('reorg'),expire:async()=>calls.push('expire')};
 assert.equal(await reconcileTransaction(row,{transactionEvidence:async()=>{throw Error()},blockAt:async()=>{throw Error()}},store,now),'unknown');
 assert.deepEqual(calls,[]);
 assert.equal(await reconcileTransaction(row,{transactionEvidence:async()=>{throw Error()},blockAt:async()=>({height:4,hash:'d'.repeat(64)})},store,now),'pending');
 assert.deepEqual(calls,['reorg']);
});
test('búsqueda agrupada termina al superar la fecha y no consulta sin intentos',async()=>{
 let requests=0;const page=async()=>{requests++;return [{tx_hash:hash,json_metadata:{msg:[reference]}}]};const inspect=async()=>{};
 assert.deepEqual(await scanReferences({attempts:[],page,transactionInfo:async()=>{},inspect}),{pages:0,complete:true});assert.equal(requests,0);
 assert.deepEqual(await scanReferences({attempts:[{reference,created_at:new Date(now).toISOString()}],page,transactionInfo:async()=>({block_time:now/1000-1}),inspect}),{pages:1,complete:true});assert.equal(requests,1);
});
test('confirma solo evidencia válida y frecuencia de vigilancia disminuye',async()=>{
 let confirm=0;const store={confirm:async()=>{confirm++;return true},reorganize:async()=>{},expire:async()=>{}};
 const evidence={tx:{hash,block:old,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:old},metadata:[{label:'674',json_metadata:{msg:[reference]}}],utxos:{hash,outputs:[{address:row.address,output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
 assert.equal(await reconcileTransaction(row,{transactionEvidence:async()=>evidence},store,now),'confirmed');assert.equal(confirm,1);
 assert.equal(Date.parse(nextVerification(now-5*60000,now))-now,60000);
 assert.equal(Date.parse(nextVerification(now-20*60000,now))-now,600000);
 assert.equal(Date.parse(nextVerification(now-2*3600000,now))-now,3600000);
});
test('bloque intacto con evidencia incompleta reprograma confirmados sin bloquear la cola',async()=>{
 const rows=Array.from({length:100},(_,i)=>({...row,attempt_id:String(i),next_check_at:new Date(now-1000).toISOString()}));const store={postpone:async(r,next)=>{r.next_check_at=next}};
 await processDue(rows,{transactionEvidence:async()=>{throw Error('offline')},blockAt:async()=>({height:4,hash:old})},store,now);
 assert.ok(rows.every(r=>r.status==='confirmed'&&Date.parse(r.next_check_at)>now));
});
test('vincula por referencia conocida sin aceptar referencias ambiguas',async()=>{
 const checked=[];let n=await discoverPage([{tx_hash:hash,json_metadata:{msg:[reference]}},{tx_hash:hash,json_metadata:{msg:[reference,'oink:'+'d'.repeat(32)]}}],[{id:1,reference},{id:2,reference:'oink:'+'d'.repeat(32)}],async(a,h)=>checked.push([a.id,h]));assert.equal(n,1);assert.equal(checked.length,1);
});
test('un lote de 100 pagos sin evidencia deja lugar al siguiente sin modificar estados',async()=>{
 const rows=Array.from({length:101},(_,i)=>({attempt_id:String(i),tx_hash:hash,status:'pending',next_check_at:new Date(now-1000+i).toISOString(),search_until:new Date(now+3600000).toISOString()}));
 const store={postpone:async(row,next)=>{if(row.status==='pending')row.next_check_at=next}};
 const provider={transactionEvidence:async()=>{throw Error('offline')}};
 const initial=rows.slice().sort((a,b)=>a.next_check_at.localeCompare(b.next_check_at)).slice(0,100);
 await processDue(initial,provider,store,now);
 const due=rows.filter(r=>Date.parse(r.next_check_at)<=now).sort((a,b)=>a.next_check_at.localeCompare(b.next_check_at));
 assert.deepEqual(due.map(r=>r.attempt_id),['100']);assert.ok(rows.every(r=>r.status==='pending'));
});
test('transacción canónica inválida vence al cumplir el plazo, sin acreditarse',async()=>{
 const pending={...row,status:'pending',confirmed_at:null,search_until:new Date(now-1000).toISOString()};let expired=0;
 const e={tx:{hash,block:old,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:old},metadata:[],utxos:{hash,outputs:[{address:'other',output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
 const store={expire:async()=>{expired++;return true},confirm:async()=>{throw Error('no debe acreditar')}};
 assert.equal(await reconcileTransaction(pending,{transactionEvidence:async()=>e},store,now),'unconfirmed');assert.equal(expired,1);
});
test('un 404 parcial no vence un pendiente; solo un 404 de transacción lo hace',async()=>{
 const pending={...row,status:'pending',confirmed_at:null,search_until:new Date(now-1000).toISOString()};let expired=0;
 const store={expire:async()=>{expired++;return true}};
 const provider=resource=>({transactionEvidence:async()=>{throw Object.assign(new Error('404'),{status:404,resource})}});
 assert.equal(await reconcileTransaction(pending,provider(undefined),store,now),'unknown');assert.equal(expired,0);
 assert.equal(await reconcileTransaction(pending,provider('transaction'),store,now),'unconfirmed');assert.equal(expired,1);
});
test('evidencia no canónica no vence un aporte pendiente',async()=>{
 const pending={...row,status:'pending',confirmed_at:null,search_until:new Date(now-1000).toISOString()};let expired=0;
 const e={tx:{hash,block:old,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:'d'.repeat(64)},metadata:[],utxos:{hash,outputs:[{address:'other',output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
 assert.equal(await reconcileTransaction(pending,{transactionEvidence:async()=>e},{expire:async()=>expired++},now),'unknown');assert.equal(expired,0);
});
test('metadatos Cardano válidos sin referencia permiten vencer una transacción ajena',async()=>{
 const pending={...row,status:'pending',confirmed_at:null,search_until:new Date(now-1000).toISOString()};
 for(const value of ['texto',42,['texto'],{otro:'valor'}]){
  let expired=0;const e={tx:{hash,block:old,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:old},metadata:[{label:'674',json_metadata:value}],utxos:{hash,outputs:[{address:'other',output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
  assert.equal(await reconcileTransaction(pending,{transactionEvidence:async()=>e},{expire:async()=>{expired++;return true}},now),'unconfirmed');assert.equal(expired,1);
 }
});

test('referencia ajena vencida sin registro se ignora sin detener búsqueda ni tocar aportes',async()=>{
 const unseen={...row,revision:null,status:'pending',confirmed_at:null,search_until:new Date(now-1000).toISOString()};
 const e={tx:{hash,block:old,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:old},metadata:[{label:'674',json_metadata:{msg:[reference]}}],utxos:{hash,outputs:[{address:'other',output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
 let changed=0;const store={expire:async()=>{changed++;return false},confirm:async()=>{changed++;return false}};
 assert.equal(await reconcileTransaction(unseen,{transactionEvidence:async()=>e},store,now),'invalid');assert.equal(changed,0);
 assert.equal(await reconcileTransaction({...unseen,revision:2},{transactionEvidence:async()=>e},store,now),'unknown');assert.equal(changed,1);
});
