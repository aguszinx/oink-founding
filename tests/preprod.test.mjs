import test from 'node:test';import assert from 'node:assert/strict';import {transactionEvidence,metadataPage} from '../supabase/functions/_shared/preprod.mjs';
const hash='a'.repeat(64);
test('consulta la evidencia y conserva errores del proveedor',async()=>{const seen=[];const mock=async url=>{seen.push(url);return {ok:true,json:async()=>url.endsWith('/utxos')?{hash,outputs:[{address:'test',output_index:0,amount:[{unit:'lovelace',quantity:'2'}]}]}:url.endsWith('/metadata')?[]:url.endsWith('/blocks/123')?{height:123,hash:'b'.repeat(64)}:{hash,block:'b'.repeat(64),block_height:123,valid_contract:true}}};const out=await transactionEvidence(hash,mock);assert.equal(out.canonicalBlock.height,123);assert.equal(seen.length,4);await assert.rejects(transactionEvidence(hash,async()=>({ok:false,status:503})),/503/);await assert.rejects(transactionEvidence('x',mock),/inválido/)});
test('paginación verifica número y formato de respuesta',async()=>{let called='';assert.deepEqual(await metadataPage(2,async url=>(called=url,{ok:true,json:async()=>[]})),[]);assert.match(called,/page=2/);await assert.rejects(metadataPage(0),/inválida/)});
test('Dandelion representa páginas inexistentes con HTTP 404',async()=>{
 const {metadataPage}=await import('../supabase/functions/_shared/preprod.mjs');
 assert.deepEqual(await metadataPage(100,async()=>new Response('',{status:404}),'asc'),[]);
 await assert.rejects(metadataPage(100,async()=>new Response('',{status:503}),'asc'),/503/);
});
test('distingue 404 de transacción frente a salidas o metadatos no disponibles',async()=>{
 for(const missing of ['transaction','utxos','metadata']){
  const mock=async url=>{const type=url.endsWith('/utxos')?'utxos':url.endsWith('/metadata')?'metadata':'transaction';return type===missing?{ok:false,status:404}:{ok:true,json:async()=>type==='transaction'?{hash,block_height:123}:type==='utxos'?{hash,outputs:[]}:[]}};
  await assert.rejects(transactionEvidence(hash,mock),e=>e.status===404&&(e.resource==='transaction')===(missing==='transaction'));
 }
});
