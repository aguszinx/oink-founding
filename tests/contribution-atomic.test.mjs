import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {processDue} from '../supabase/functions/_shared/reconcile.mjs';
import {instrumentPreprod} from '../supabase/functions/_shared/provider-observability.mjs';

test('acreditación atómica idempotente y protección de salidas y proyectos existentes',async()=>{
 const db=new PGlite();
 const project='59e4c982-2907-4583-b679-0dd43c4751a6',first='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',second='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',user='cccccccc-cccc-4ccc-8ccc-cccccccccccc',hash='a'.repeat(64),block='b'.repeat(64);
 try{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key)');
  for(const file of ['001_recovery.sql','20261130023037_project_publication.sql','20261130023627_contribution_tracking.sql','20261130023954_contribution_atomic.sql','20261130024907_contribution_reconciliation.sql','20261130025804_paginated_discovery.sql','20261130030444_discovery_seek_checkpoint.sql','20261130042824_contribution_version_guard.sql','20261130043245_discovery_rescan_cycles.sql']) await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  await db.query('insert into public.projects(id,receiving_address,edit_token_hash) values ($1,$2,$3)',[project,'test',new Uint8Array(32)]);
  for(const [id,ref] of [[first,'1'],[second,'2']]) await db.query('insert into public.contribution_attempts(id,project_id,requester_user_id,reference) values ($1,$2,$3,$4)',[id,project,user,'oink:'+ref.repeat(32)]);
  const record=(id,outputs)=>db.query('select public.record_verified_contribution($1,$2,$3,$4,now())',[id,hash,block,outputs]);
  await record(first,[0,1]); await record(first,[0,1]);
  assert.equal((await db.query('select count(*)::int n from public.contribution_outputs')).rows[0].n,2);
  await assert.rejects(record(second,[2,0]),/Output already belongs/);
  assert.equal((await db.query('select count(*)::int n from public.contribution_outputs')).rows[0].n,2);
  assert.equal((await db.query('select count(*)::int n from public.contribution_transactions where attempt_id=$1',[second])).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from public.projects')).rows[0].n,1);
  await assert.rejects(record(first,[-1]),/Invalid verified contribution/);
  await db.query("select public.reconcile_contribution($1,$2,'confirm',null,$3,123,array[0,1],now(),now()+interval '1 minute')",[first,hash,block]);
  assert.equal((await db.query("select public.reconcile_contribution($1,$2,'reorganize',$3,null,null,null,now(),now()+interval '1 minute') as changed",[first,hash,'c'.repeat(64)])).rows[0].changed,false);
  assert.equal((await db.query("select public.reconcile_contribution($1,$2,'reorganize',$3,null,null,null,now(),now()+interval '1 minute') as changed",[first,hash,block])).rows[0].changed,true);
  assert.deepEqual((await db.query('select distinct status from public.contribution_outputs')).rows,[{status:'pending'}]);
  const hash2='d'.repeat(64),nextBlock='e'.repeat(64);
  const transition=(action,revision,b=block)=>db.query('select public.reconcile_contribution_v2($1,$2,$3,$4,$5,123,array[0],now(),now()+interval \'1 minute\') as ok',[first,hash2,action,revision,b]);
  assert.equal((await transition('confirm',null)).rows[0].ok,true);
  assert.equal((await transition('reorganize',1)).rows[0].ok,true);
  assert.equal((await transition('confirm',1)).rows[0].ok,false);
  assert.equal((await db.query('select status from public.contribution_outputs where tx_hash=$1',[hash2])).rows[0].status,'pending');
  assert.equal((await transition('confirm',2,nextBlock)).rows[0].ok,true);
  assert.equal((await db.query('select block_hash from public.contribution_transactions where tx_hash=$1',[hash2])).rows[0].block_hash,nextBlock);
  // Ejercita el flujo completo contra Postgres local y compara sus datos
  // persistentes, no solo las llamadas a un store simulado.
  const hash3='f'.repeat(64),now=Date.now();
  await db.query("insert into public.contribution_transactions(attempt_id,tx_hash,status) values($1,$2,'pending')",[first,hash3]);
  const snapshot=async()=>({projects:(await db.query('select * from public.projects order by id')).rows,attempts:(await db.query('select * from public.contribution_attempts order by id')).rows,transactions:(await db.query('select attempt_id,tx_hash,status,confirmed_at,block_hash,block_height,revision from public.contribution_transactions order by tx_hash')).rows,outputs:(await db.query('select * from public.contribution_outputs order by tx_hash,output_index')).rows});
  const before=await snapshot();
  const rows=(await db.query('select * from public.contribution_transactions where tx_hash in ($1,$2)',[hash2,hash3])).rows.map(r=>({...r,address:'test',reference:'oink:'+'1'.repeat(32),search_until:new Date(now-1000).toISOString()}));
  const rpc=async(r,action)=>{const result=await db.query('select public.reconcile_contribution_v2($1,$2,$3,$4,$5,123,array[0],now(),now()+interval \'1 minute\') as ok',[r.attempt_id,r.tx_hash,action,r.revision,nextBlock]);return result.rows[0].ok};
  const store={confirm:r=>rpc(r,'confirm'),reorganize:r=>rpc(r,'reorganize'),expire:r=>rpc(r,'expire'),postpone:async(r,next)=>{await db.query('update public.contribution_transactions set next_check_at=$3 where attempt_id=$1 and tx_hash=$2',[r.attempt_id,r.tx_hash,next])}};
  const {provider,counts}=instrumentPreprod({transactionEvidence:async h=>({tx:{hash:h,block:nextBlock,block_height:123,valid_contract:true},canonicalBlock:{height:123,hash:nextBlock},utxos:null,metadata:null}),blockAt:async()=>({height:123,hash:''})},()=>{});
  const result=await processDue(rows,provider,store,now);
  assert.deepEqual(result,{checked:2,errors:0});assert.deepEqual(await snapshot(),before);assert.equal(counts.provider_errors,3);
  const checks=(await db.query('select next_check_at from public.contribution_transactions where tx_hash in ($1,$2)',[hash2,hash3])).rows;
  assert.equal(checks.length,2);assert.ok(checks.every(r=>new Date(r.next_check_at).getTime()>now));
  const lease='dddddddd-dddd-4ddd-8ddd-dddddddddddd',other='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  assert.equal((await db.query('select * from public.claim_discovery_cursor($1)',[lease])).rows.length,1);
  assert.equal((await db.query('select * from public.claim_discovery_cursor($1)',[other])).rows.length,0);
  assert.equal((await db.query('select public.save_discovery_cursor($1,2,$2,now(),false) as ok',[other,hash])).rows[0].ok,false);
  assert.equal((await db.query('select public.save_discovery_cursor($1,2,$2,now(),true) as ok',[lease,hash])).rows[0].ok,true);
  assert.equal((await db.query('select * from public.claim_discovery_cursor($1)',[other])).rows[0].next_page,2);
  assert.equal((await db.query('select public.save_discovery_cycle($1,5,null,now(),null,3,true) as ok',[other])).rows[0].ok,true);
  assert.equal((await db.query('select cycle_start_page from public.oink_discovery_cursor')).rows[0].cycle_start_page,3);
  assert.equal((await db.query('select count(*)::int n from public.projects')).rows[0].n,1);
 }finally{await db.close()}
});
