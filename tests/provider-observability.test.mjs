import test from 'node:test';
import assert from 'node:assert/strict';
import {instrumentPreprod} from '../supabase/functions/_shared/provider-observability.mjs';
import {processDue} from '../supabase/functions/_shared/reconcile.mjs';
const now=Date.parse('2026-01-01T12:00:00Z'),hash='a'.repeat(64),block='b'.repeat(64);
test('100 fallas del proveedor se cuentan sin cambiar el estado pendiente',async()=>{
 const original={transactionEvidence:async()=>{throw Object.assign(new Error('offline'),{status:503})}};
 const {provider,counts}=instrumentPreprod(original);let postponed=0;
 const rows=Array.from({length:100},()=>({tx_hash:hash,status:'pending',search_until:new Date(now+60000).toISOString()}));
 const result=await processDue(rows,provider,{postpone:async()=>postponed++},now);
 assert.equal(result.checked,100);assert.equal(result.errors,0);assert.equal(counts.provider_errors,100);assert.equal(postponed,100);assert.ok(rows.every(r=>r.status==='pending'));
});
test('distingue transacción ausente de 404 parcial, timeout y falla del bloque',async()=>{
 const errors=[Object.assign(new Error('no tx'),{status:404,resource:'transaction'}),Object.assign(new Error('utxo'),{status:404}),new Error('timeout')];let index=0;
 const {provider,counts}=instrumentPreprod({transactionEvidence:async()=>{throw errors[index++]},blockAt:async()=>{throw Error('offline')}});
 for(let i=0;i<3;i++)await assert.rejects(provider.transactionEvidence(hash));
 await assert.rejects(provider.blockAt(4));assert.deepEqual(counts,{provider_errors:3,transaction_not_found:1});
});
test('registra fallas de búsqueda incluso si una ejecución aborta y no expone detalles',async()=>{
 const {provider,counts}=instrumentPreprod({metadataPage:async()=>{throw Error('dato privado')}});
 await assert.rejects(provider.metadataPage(1));assert.equal(counts.provider_errors,1);assert.equal(JSON.stringify(counts).includes('privado'),false);
});
test('cuenta evidencia incompleta aunque el bloque canónico conserve la confirmación',async()=>{
 const {provider,counts}=instrumentPreprod({transactionEvidence:async()=>{throw Error('offline')},blockAt:async()=>({height:4,hash:block})});
 const row={tx_hash:hash,status:'confirmed',block_hash:block,block_height:4,confirmed_at:new Date(now-1000).toISOString()};let postponed=0;
 await processDue([row],provider,{postpone:async()=>postponed++},now);
 assert.equal(counts.provider_errors,1);assert.equal(postponed,1);assert.equal(row.status,'confirmed');
});
test('publica contadores durante el lote sin esperar que termine y limita los registros',async()=>{
 const events=[];const {provider,counts}=instrumentPreprod({transactionEvidence:async()=>{throw Error('privado')}},snapshot=>events.push(snapshot));
 for(let i=0;i<10;i++)await assert.rejects(provider.transactionEvidence(hash));
 assert.deepEqual(events.map(e=>e.provider_errors),[1,2,4,8]);assert.equal(counts.provider_errors,10);assert.equal(JSON.stringify(events).includes('privado'),false);
});
test('respuesta 200 incompleta se cuenta y conserva pendientes vencidos y confirmados',async()=>{
 const output={address:'a',output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]};
 const full={tx:{hash,block,block_height:4,valid_contract:true},canonicalBlock:{height:4,hash:block},utxos:{hash,outputs:[output]},metadata:[]};
 for(const change of [{utxos:null},{metadata:null},{utxos:{hash,outputs:[]}},{utxos:{hash,outputs:[{address:'a'}]}},{utxos:{hash,outputs:[{...output,amount:[]}]}},{utxos:{hash,outputs:[{...output,amount:[{unit:'lovelace',quantity:''}]}]}},{metadata:[{label:'674',json_metadata:null}]},{metadata:[{label:'674',json_metadata:{msg:[null]}}]}]){
  const events=[];const {provider,counts}=instrumentPreprod({transactionEvidence:async()=>({...full,...change}),blockAt:async()=>({height:4,hash:block})},x=>events.push(x));
  const rows=[{tx_hash:hash,status:'pending',search_until:new Date(now-1000).toISOString()},{tx_hash:hash,status:'confirmed',block_hash:block,block_height:4,confirmed_at:new Date(now-1000).toISOString()}];
  let postponed=0,mutations=0;const store={postpone:async()=>postponed++,expire:async()=>mutations++,reorganize:async()=>mutations++,confirm:async()=>mutations++};
  await processDue(rows,provider,store,now);
  assert.equal(counts.provider_errors,2);assert.equal(events.length,2);assert.equal(postponed,2);assert.equal(mutations,0);assert.deepEqual(rows.map(r=>r.status),['pending','confirmed']);
 }
});
test('bloque malformado se cuenta y no revierte una confirmación',async()=>{
 const events=[];const {provider,counts}=instrumentPreprod({transactionEvidence:async()=>{throw Error('offline')},blockAt:async()=>({height:4,hash:''})},x=>events.push(x));
 let mutations=0,postponed=0;const row={tx_hash:hash,status:'confirmed',block_hash:block,block_height:4,confirmed_at:new Date(now-1000).toISOString()};
 await processDue([row],provider,{postpone:async()=>postponed++,reorganize:async()=>mutations++},now);
 assert.equal(counts.provider_errors,2);assert.equal(mutations,0);assert.equal(postponed,1);
});
