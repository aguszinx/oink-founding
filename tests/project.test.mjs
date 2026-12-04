import test from 'node:test';
import assert from 'node:assert/strict';
import { googleOwner, projectAction } from '../supabase/functions/_shared/project.mjs';
const address='addr_test1qzrhurruk2rpympcgnln6t55dyp0ntewaxrja67f9fjskh9dqwj2u3djrag0mene2cm9elu5mdqmcz9zc2rzgq7c5g6qzq6du0';
const id='59e4c982-2907-4583-b679-0dd43c4751a6';
test('solo admite una identidad Google verificada por el servidor y no metadatos editables',()=>{
 assert.equal(googleOwner({id,is_anonymous:false,identities:[{provider:'google'}]}),id);
 assert.equal(googleOwner({id,is_anonymous:true,identities:[{provider:'google'}]}),null);
 assert.equal(googleOwner({id,is_anonymous:false,identities:[],user_metadata:{provider:'google'}}),null);
 assert.equal(googleOwner({id,is_anonymous:false,identities:[{provider:'email'}]}),null);
 assert.equal(googleOwner(null),null);
});
test('propietario de Google crea, lista y edita solo sus proyectos',async()=>{
 const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 let row;const store={create:async input=>{row={...input,id};return {id,name:input.name,description:input.description,goal_lovelace:input.goal_lovelace,receiving_address:input.receiving_address}},list:async user=>row?.owner_user_id===user?[{id,name:row.name}]:[],edit:async(pid,user,name,description)=>{if(pid!==id||user!==row.owner_user_id)return null;row={...row,name,description};return {id,name,description}}};
 const create={action:'create',name:' P ',description:' D ',goalLovelace:2000000,address};
 assert.equal((await projectAction(create,store,'https://example.com')).status,401);
 assert.equal((await projectAction({...create,address:'addr1bad'},store,'https://example.com',owner)).status,400);
 const created=await projectAction(create,store,'https://example.com',owner);assert.equal(created.status,201);assert.equal(created.body.editUrl,undefined);assert.equal(row.owner_user_id,owner);
 assert.equal((await projectAction({action:'list'},store,'https://example.com',owner)).body.projects.length,1);
 assert.equal((await projectAction({action:'list'},store,'https://example.com',other)).body.projects.length,0);
 const edit={action:'edit',projectId:id,name:'Nuevo',description:'Uso',goalLovelace:1,address:'cambio'};
 assert.equal((await projectAction(edit,store,'https://example.com')).status,401);
 assert.equal((await projectAction(edit,store,'https://example.com',other)).status,403);
 assert.equal((await projectAction(edit,store,'https://example.com',owner)).status,200);
 assert.equal(row.goal_lovelace,2000000);assert.equal(row.receiving_address,address);
});

test('restricciones de publicación conservan proyectos anteriores y rechazan datos incompletos',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const {readFile}=await import('node:fs/promises');const db=new PGlite();
 try{await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key)');await db.exec(await readFile('supabase/migrations/001_recovery.sql','utf8'));await db.query('insert into public.projects(id,receiving_address,edit_token_hash) values ($1,$2,$3)',[id,address,new Uint8Array(32)]);await db.exec(await readFile('supabase/migrations/20261130023037_project_publication.sql','utf8'));await assert.rejects(db.query('update public.projects set name=$1 where id=$2',['parcial',id]),/check constraint/);assert.equal((await db.query('select count(*)::int as n from public.projects')).rows[0].n,1)}finally{await db.close()}
});

test('propietario asociado a cuenta impide borrado de usuario y mantiene acceso directo restringido',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const {readFile}=await import('node:fs/promises');const db=new PGlite();
 const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 try{
  await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key)');
  for(const file of ['001_recovery.sql','20261130023037_project_publication.sql','20261130194000_google_project_ownership.sql'])await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
  await db.query('insert into auth.users(id) values($1)',[owner]);
  await db.query('insert into public.projects(id,receiving_address,name,description,goal_lovelace,owner_user_id) values($1,$2,$3,$4,$5,$6)',[id,address,'P','D',2000000,owner]);
  await assert.rejects(db.query('delete from auth.users where id=$1',[owner]),/foreign key/);
  assert.equal((await db.query('select owner_user_id from public.projects where id=$1',[id])).rows[0].owner_user_id,owner);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.projects'),/permission denied/);
 }finally{await db.close()}
});
