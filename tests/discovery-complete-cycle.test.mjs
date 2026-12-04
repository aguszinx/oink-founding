import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('un ciclo incompleto conserva su avance y solo cierra intentos incluidos al comienzo sin alterar aportes',async()=>{
 const db=new PGlite();
 const project='59e4c982-2907-4583-b679-0dd43c4751a6',one='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',two='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',late='cccccccc-cccc-4ccc-8ccc-cccccccccccc',lease='dddddddd-dddd-4ddd-8ddd-dddddddddddd',other='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
 try{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key)');
  for(const file of ['001_recovery.sql','20261130023037_project_publication.sql','20261130023627_contribution_tracking.sql','20261130023954_contribution_atomic.sql','20261130024907_contribution_reconciliation.sql','20261130025804_paginated_discovery.sql','20261130030444_discovery_seek_checkpoint.sql','20261130042824_contribution_version_guard.sql','20261130043245_discovery_rescan_cycles.sql','20261201002327_complete_discovery_cycles.sql']) await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  await db.query('insert into public.projects(id,receiving_address,edit_token_hash) values ($1,$2,$3)',[project,'test',new Uint8Array(32)]);
  const insert=async(id,ref,deadline)=>db.query('insert into public.contribution_attempts(id,project_id,requester_user_id,reference,search_until) values ($1,$2,$3,$4,$5)',[id,project,lease,'oink:'+ref.repeat(32),deadline]);
  await insert(one,'1',new Date(Date.now()-1000));await insert(two,'2',new Date(Date.now()+3600000));
  await db.query("insert into public.contribution_transactions(attempt_id,tx_hash,status) values($1,$2,'pending')",[one,'a'.repeat(64)]);
  const snapshot=async()=>({projects:(await db.query('select * from public.projects order by id')).rows,transactions:(await db.query('select * from public.contribution_transactions order by tx_hash')).rows,outputs:(await db.query('select * from public.contribution_outputs')).rows});
  const before=await snapshot();
  await db.query('select * from public.claim_discovery_cursor($1)',[lease]);
  const started=(await db.query('select * from public.start_discovery_cycle($1)',[lease])).rows[0];
  await db.query('select public.save_discovery_progress($1,5,null,now(),null,3,$2,true)',[lease,JSON.stringify({phase:'verify',hash:'partial',expected:'expected'})]);
  // A backdated late arrival must not be credited with this already-running scan.
  await insert(late,'3',new Date(Date.now()-1000));
  await db.query('select * from public.claim_discovery_cursor($1)',[other]);
  const resumed=(await db.query('select * from public.start_discovery_cycle($1)',[other])).rows[0];
  assert.equal(resumed.next_page,5);assert.equal(resumed.cycle_id,started.cycle_id);assert.deepEqual(resumed.scan_state,{phase:'verify',hash:'partial',expected:'expected'});
  assert.equal((await db.query('select public.save_discovery_progress($1,6,null,now(),null,3,$2,false) ok',[lease,JSON.stringify({phase:'collect',hash:'wrong'})])).rows[0].ok,false);
  assert.equal((await db.query('select public.finish_discovery_cycle($1,$2) ok',[lease,[one,two,late]])).rows[0].ok,false);
  assert.equal((await db.query('select public.finish_discovery_cycle($1,$2) ok',[other,[one,two,late]])).rows[0].ok,true);
  const rows=(await db.query('select id,discovery_done_at from public.contribution_attempts order by id')).rows;
  assert.ok(rows[0].discovery_done_at);assert.equal(rows[1].discovery_done_at,null);assert.equal(rows[2].discovery_done_at,null);
  assert.deepEqual(await snapshot(),before);
 }finally{await db.close()}
});
