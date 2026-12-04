import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverContribution} from '../supabase/functions/_shared/recover-contribution.mjs';
const hash='a'.repeat(64),reference='oink:'+'b'.repeat(32),address='addr_test_example';
const evidence={tx:{hash,block:'c'.repeat(64),block_height:1,valid_contract:true},canonicalBlock:{hash:'c'.repeat(64),height:1},metadata:[{label:'674',json_metadata:{msg:[reference]}}],utxos:{hash,outputs:[{address,output_index:0,amount:[{unit:'lovelace',quantity:'2000000'}]}]}};
test('recupera solo aportes verificados vinculados al proyecto',async()=>{
 const recorded=[];const store={snapshots:async()=>[{attempt_id:'attempt',revision:3}],attempts:async(project,refs)=>project==='project'&&refs.includes(reference)?[{id:'attempt',reference,address}]:[],record:async(...args)=>{recorded.push(args);return true}};
 assert.equal((await recoverContribution({projectId:'project',hash},store,async()=>evidence)).status,200);assert.deepEqual(recorded[0],['attempt',hash,evidence.tx.block,1,[0],3]);
 assert.equal((await recoverContribution({projectId:'otro',hash},store,async()=>evidence)).status,404);
 assert.equal((await recoverContribution({projectId:'project',hash},store,async()=>({...evidence,canonicalBlock:{height:1,hash:'d'.repeat(64)}}))).status,404);
 assert.equal((await recoverContribution({projectId:'project',hash},store,async()=>{throw Error('offline')})).status,503);
 assert.equal(recorded.length,1);
 store.record=async()=>false;assert.equal((await recoverContribution({projectId:'project',hash},store,async()=>evidence)).status,409);
});
