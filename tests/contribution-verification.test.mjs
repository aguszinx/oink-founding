import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedOutputs} from '../supabase/functions/_shared/contribution-verification.mjs';
const hash='a'.repeat(64),address='addr_test_example',reference='oink:123';
const target={hash,address,reference};
const valid={tx:{hash,block:'b'.repeat(64),block_height:42,valid_contract:true},canonicalBlock:{hash:'b'.repeat(64),height:42},metadata:[{label:'674',json_metadata:{msg:[reference]}}],utxos:{hash,outputs:[{address,output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
test('exige referencia, inclusión canónica y salida de 2 tADA al destinatario',()=>{
 assert.deepEqual(verifiedOutputs(valid,target),[0]);
 assert.deepEqual(verifiedOutputs({...valid,canonicalBlock:{hash:'c'.repeat(64),height:42}},target),[]);
 assert.deepEqual(verifiedOutputs({...valid,metadata:[]},target),[]);
 assert.deepEqual(verifiedOutputs({...valid,tx:{...valid.tx,valid_contract:false}},target),[]);
 assert.deepEqual(verifiedOutputs({...valid,utxos:{...valid.utxos,outputs:[{...valid.utxos.outputs[0],address:'otro'}]}},target),[]);
 assert.deepEqual(verifiedOutputs({...valid,utxos:{...valid.utxos,outputs:[{...valid.utxos.outputs[0],amount:[{unit:'lovelace',quantity:'2000001'}]}]}},target),[]);
});
